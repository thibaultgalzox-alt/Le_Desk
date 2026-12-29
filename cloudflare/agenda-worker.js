// TRADY : serveur « Agenda en direct » (Cloudflare Worker gratuit, déclenché chaque minute ; dans les 15 min qui suivent
// une annonce sans chiffre, il relit toutes les 3 s, une source à la fois). Seule dépense possible : l'analyse Claude (clé facultative, plafonnée).
// Sources des chiffres : TradingView, Nasdaq, et les sources officielles quand elles ont un flux ouvert (BLS pour l'emploi,
// le chômage, l'inflation et les prix à la production aux États-Unis ; ministère du Travail (DOL) pour les inscriptions hebdomadaires
// au chômage ; Census pour les ventes au détail, les biens durables, les mises en chantier, les ventes de logements neufs et la
// balance commerciale ; Fed et BCE pour leurs décisions de taux ; Eurostat pour le chômage de la zone euro). Recoupées entre elles.
// Notifications : à chaque chiffre puis à chaque analyse, une notification part vers les téléphones abonnés (Réglages de l'appli).
// Juste après l'heure de chaque annonce de l'agenda (briefs/latest du dépôt le_desk_data) :
//  - macro : lit le chiffre publié, l'attendu et le précédent dans le calendrier économique public de TradingView ;
//  - résultats d'entreprise de la watchlist : lit le BPA et le chiffre d'affaires publiés chez Finnhub (clé gratuite, facultative) ;
//  - écrit le bloc « Résultat » : le chiffre, le sens (plus haut, plus bas, conforme) et la lecture préparée le matin
//    pour ce cas (« si plus haut que prévu » / « si plus bas que prévu »). L'appli l'affiche dans les 30 secondes.
//  - depuis le 8 déc. 2026, ces scénarios sont écrits ici par IA gratuite (voir « Scénarios de l'Agenda » en bas), plus par le brief.
// L'analyse détaillée et la réaction du marché arrivent plus tard par les tâches planifiées de l'abonnement Claude.
// Variables à créer dans Cloudflare (Settings > Variables and Secrets) :
//   GH_TOKEN     (secret) le même jeton GitHub que dans les Réglages de l'appli (accès au dépôt le_desk_data)
//   FINNHUB_KEY  (secret, facultatif) ta clé Finnhub gratuite, pour les résultats d'entreprises
//   GH_REPO      (texte, facultatif) par défaut thibaultgalzox-alt/le_desk_data
//   ANTHROPIC_KEY (secret, facultatif) clé API Claude (console Anthropic) : analyse écrite juste après le chiffre.
//                 Sans elle, la lecture reste celle préparée le matin et l'analyse arrive par la tâche de 22h37.
//   FCM_SA       (secret, facultatif) fichier JSON du « compte de service » Firebase, collé en entier : notifications de l'appli Android.
//   GEMINI_KEY   (secret, facultatif) clé gratuite Google AI Studio : assistant IA de l'appli (voir « Assistant IA gratuit » en bas).
//   GROQ_KEY     (secret, facultatif) clé gratuite Groq : secours de l'assistant quand le quota Gemini est atteint.
//   BLS_KEY      (secret, facultatif) clé gratuite du BLS (https://data.bls.gov/registrationEngine/) : relecture plus fréquente du BLS.
//   BEA_KEY      (secret, facultatif) clé gratuite du BEA (https://apps.bea.gov/API/signup/) : PIB et inflation PCE américains à la source.
// Les clés des notifications (VAPID) sont créées par le serveur lui-même et gardées dans le dépôt privé (data/meta/vapid.json).

const PATH = "data/briefs/latest.json";
const IMPORTANCE_MIN = 1;   // toutes les annonces (le serveur ne coûte rien)
const PAYS = { "états-unis": "US", "etats-unis": "US", "usa": "US", "zone euro": "EU", "france": "FR", "allemagne": "DE", "royaume-uni": "GB",
  "chine": "CN", "japon": "JP", "canada": "CA", "suisse": "CH", "italie": "IT", "espagne": "ES", "australie": "AU" };
// Mots du nom français de l'annonce -> mots des titres anglais du calendrier
const MOTS = [
  [/inflation|ipc|cpi|prix à la consommation|hicp|ipch/i, /inflation|cpi|hicp/i],
  [/pce/i, /pce/i], [/ppi|prix à la production/i, /ppi|producer price/i],
  [/emplois non agricoles|nfp|non farm|rapport sur l'emploi|emploi américain/i, /non farm payrolls/i],
  [/adp/i, /adp/i], [/jolts|offres d'emploi/i, /jolts/i], [/inscriptions|demandes d'allocations|chômage hebdo/i, /jobless claims/i],
  [/taux de chômage|chômage/i, /unemployment rate/i], [/salaire|rémunération horaire/i, /average hourly earnings/i],
  [/ism/i, /ism/i], [/pmi/i, /pmi/i], [/pib|gdp|croissance/i, /gdp/i], [/ventes au détail|consommation des ménages/i, /retail sales/i],
  [/production industrielle/i, /industrial production/i], [/biens durables|commandes durables/i, /durable goods/i],
  [/confiance|moral|sentiment|michigan|ifo|zew/i, /confidence|sentiment|michigan|ifo|zew/i],
  [/logement|mises en chantier|permis de construire|ventes de maisons/i, /housing|building permits|home sales|starts/i],
  [/taux directeur|décision.*taux|fed|fomc|bce|ecb|banque centrale/i, /interest rate decision|fed interest|deposit facility|refinancing/i],
  [/balance commerciale/i, /balance of trade|trade balance/i], [/pétrole|stocks de brut|eia/i, /crude oil/i],
];

export default {
  async scheduled(event, env, ctx) {
    // Réveil dédié aux alertes de prix : toute la minute pour elles seules (voir alertes)
    CPJ.req++;
    // Réveil dédié au « Pourquoi ça bouge » : sa propre minute et son propre budget de requêtes (11 déc. 2026 : en fin de minute partagée, il se figeait)
    if (event.cron === PQ_CRON) { ctx.waitUntil((async () => { NREQ = 0; PQ_T = Date.now(); try { PQ_DER = await pourquoi(env, Date.now(), { force: true }); } catch (x) { PQ_DER = { erreur: String(x).slice(0, 200) }; } })()); return; }
    if (event.cron === ALERTES_CRON) { ALC_A = Date.now(); ctx.waitUntil(alertes(env, Date.now(), false, 55000).catch(() => {}).then(() => compteursFlush(env))); return; }
    ctx.waitUntil((async () => {
      // Brief de secours (15 déc. 2026) : si le brief Claude n'est pas arrivé à 8h30 Paris, un brief écrit par les IA gratuites prend la place (minute entière pour lui)
      if (Date.now() - BS_A >= 5 * 60e3 && bsFenetre(Date.now())) { BS_A = Date.now(); NREQ = 0; try { if (await briefSecours(env, Date.now())) return; } catch (x) { BS_DER = { erreur: String(x).slice(0, 200) }; } }
      // Tant qu'une annonce récente attend son chiffre (ou tombe dans la minute) : un tour toutes les 3 s pendant 54 s.
      // Chaque tour relit UNE source (TradingView, puis la source officielle, Nasdaq un tour sur 4) et garde les autres en mémoire :
      // chaque source est relue toutes les 6 à 12 s, et on reste sous la limite gratuite de 50 requêtes par minute.
      NREQ = 0;
      const t0 = Date.now(), st = { k: 0 };
      for (;;) {
        const d = await tour(env, Date.now(), true, false, st);
        st.k++;
        if (!d.chaud || Date.now() - t0 > 51000 || NREQ > 38) break;
        await new Promise(z => setTimeout(z, 3000));
      }
      // Alertes personnalisées : chaque minute (cours relu toutes les 3 à 8 s), seulement quand l'agenda n'occupe pas la minute
      // Veille événements : le soir après la clôture de New York, une vingtaine de requêtes par minute jusqu'à la fin du relevé
      // Graphiques du soir d'abord (dès 16h08 à New York, une dizaine de minutes), puis la veille (au plus tard dès 16h45)
      // Vigie (avant la veille du soir, qui occupe la minute) : relance les cartes publiées sans vraie analyse, signale le reste
      // Pourquoi ça bouge (10 déc. 2026) : une minute sur deux, en premier (11 déc. : placé après les autres tâches, il ne trouvait plus de budget
      // de requêtes la nuit et restait figé) ; un mouvement ou la cause du marché par passage
      if (st.k <= 1 && NREQ < 10 && Date.now() - PQ_T >= 5 * 60e3) { PQ_T = Date.now(); try { PQ_DER = await pourquoi(env, Date.now()); } catch (x) { PQ_DER = { erreur: String(x).slice(0, 200) }; } }
      if (st.k <= 1 && NREQ < 20 && Date.now() - VG_A >= 3 * 60e3) { VG_A = Date.now(); try { await vigie(env, Date.now()); } catch (x) {} }
      const sea = seanceUS(Date.now()), nmn = nyMinutes(Date.now()), gCle = sea + (nmn >= 20 * 60 || nmn < 9 * 60 ? ":nuit" : ":soir");
      const gOk = String(G_FINI).startsWith(sea + ":") || nmn >= 16 * 60 + 45;
      if (st.k <= 1 && NREQ < 12 && gOk && V_FINI !== sea) { try { const v = await veille(env, Date.now()); if (v.etape === "fini" || /déjà fait/.test(v.saute || "")) V_FINI = seanceUS(Date.now()); } catch (x) {} }
      // secours seulement si le réveil dédié des alertes ne tourne pas sur cette copie du serveur depuis 3 min
      if (st.k <= 1 && NREQ < 12 && Date.now() - ALC_A > 180e3) { try { await alertes(env, Date.now()); } catch (x) {} }
      // Analyses écrites des annonces 1/3 et 2/3 (IA gratuites, relues) : une par minute au plus, dès que la minute le permet
      if (NREQ < 20) { let fait = null; try { fait = await analysesLibres(env, Date.now(), st); } catch (x) {}
        // 22 déc. 2026 : une carte du brief en attente de quota renvoyait « bloque » chaque minute et empêchait TOUTES les analyses du journal (17 déc. de 13h à 9h le lendemain)
        if ((!fait || fait.bloque || fait.quota) && NREQ < 16) { try { const jr = await journalAnalyses(env, Date.now());
          // rien à faire aujourd'hui : cartes d'hier restées sans analyse (quota épuisé la veille au soir), 30 h au plus
          if (jr && jr.rien && !jr.quota && NREQ < 14) await journalAnalyses(env, Date.now(), { jour: parisJour(Date.now() - 864e5), rattrape: true }); } catch (x) {} } }
      // Scénarios de l'Agenda (IA gratuite, relue par un autre modèle) : un lot toutes les 12 minutes au plus, quand la minute est calme
      if (st.k <= 1 && NREQ < 10 && Date.now() - SC_A >= SC_PAS) { SC_A = Date.now(); try { await scenarios(env, Date.now()); } catch (x) {} }
      // Lecture rédigée du bloc macro (IA gratuite, relue) : quand les chiffres ont bougé, 30 min d'écart au plus
      if (st.k <= 1 && NREQ < 10 && Date.now() - ML_A >= 30 * 60e3) { ML_A = Date.now(); try { await macroLecture(env, Date.now()); } catch (x) {} }
      // 10 déc. 2026 : en plus du passage du soir, un rattrapage toutes les 15 min (titre ajouté à la watchlist dans la journée ou le week-end)
      if (st.k <= 1 && NREQ < 22 && ((sea && G_FINI !== gCle) || Date.now() - G_RATT > 15 * 60e3)) { G_RATT = Date.now(); try { const g = await graphiquesSoir(env, Date.now()); if (g.etape === "fini") G_FINI = gCle; } catch (x) {} }
      // Météo du marché : toutes les 30 min au plus, quand la minute est calme (le fichier dit lui-même s'il est à jour)
      if (st.k <= 1 && NREQ < 12 && Date.now() - MT_A >= 10 * 60e3) { MT_A = Date.now(); try { await meteo(env, Date.now()); } catch (x) {} }
      // Fondations : horloge des tâches GitHub Actions (même pendant une annonce), puis journal et santé quand la minute est calme
      try { await fondations(env, Date.now(), st.k > 1); } catch (x) {}
    })());
  },
  // Diagnostic : https://<worker>.workers.dev/?test=1 (aucune écriture)
  async fetch(req, env, ctx) {
    CPJ.req++; if (Date.now() - CPT_A > CPT_PAS) ctx.waitUntil(compteursFlush(env));
    const url = new URL(req.url);
    // /ia sert l'appli du propriétaire (GitHub Pages) ; l'édition des stores passe par /pub/ia, qui vérifie l'offre
    if (url.pathname === "/ia") return req.method === "POST" && req.headers.get("Origin") !== IA_ORIG[0] ? Response.json({ erreur: "niveau", requis: "pro", message: "L'assistant fait partie de TRADY Pro." }, { status: 402, headers: iaCors(req, env).h }) : assistantIA(req, env, ctx);
    if (url.pathname.startsWith("/pub/")) return editionPublique(req, env, ctx, url);
    if (url.pathname === "/essai" || url.pathname.startsWith("/essai/")) return essaiStores(url, ctx, env);
    if (req.method !== "OPTIONS") { const refus = await accesRefuse(req, env, url); if (refus) return refus; }
    if (url.pathname === "/brief-secours-test" || url.pathname === "/brief-secours-go") { try { NREQ = 0; return Response.json(await briefSecours(env, Date.now(), { force: true, ecrire: url.pathname === "/brief-secours-go" }) || BS_DER, { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (url.pathname === "/fh") return chiffresFinnhub(url, env);
    if (url.pathname === "/cal-res") return calendrierResultats(url, env);
    if (url.pathname === "/fond") return fondamentauxDirect(url, env);
    if (url.pathname === "/yq") return coursYahoo(url);
    if (url.pathname === "/ys") return rechercheYahoo(url);
    if (url.pathname === "/yh") return historiqueYahoo(url);
    if (url.pathname === "/fred") return serieFred(url);
    if (url.pathname === "/meteo-test" || url.pathname === "/meteo-go") { try { NREQ = 0; return Response.json(await meteo(env, Date.now(), { force: true, ecrire: url.pathname === "/meteo-go" }), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (url.pathname === "/vapid") { try { const c = await clesVapid(env); return Response.json({ cle: c.pub }, { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (url.pathname === "/graphiques-test" || url.pathname === "/graphiques-go") {
      try { NREQ = 0; return Response.json(await graphiquesSoir(env, Date.now(), { force: true, ecrire: url.pathname === "/graphiques-go", lot: url.pathname === "/graphiques-go" ? G_LOT : 1 }), { headers: CORS }); }
      catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); }
    }
    // Événements sans chiffre de la watchlist : /evenement-test montre ce que lit le serveur (sources, dépêches, cours), sans écrire ni appeler Claude
    //   ?q=LLY pour un événement précis (même passé), sinon ceux du jour
    if (url.pathname === "/evenement-test") {
      try {
        NREQ = 0; const now = Date.now(), { doc } = await lire(env), q = (url.searchParams.get("q") || "").toLowerCase();
        const L = ((doc && doc.semaine) || []).filter(e => estSansChiffre(e) && (q ? (e.nom || "").toLowerCase().includes(q) : evAtSC(e, now) && Math.abs(now - evAtSC(e, now)) < 864e5));
        const out = []; for (const e of L.slice(0, 3)) out.push(Object.assign(await evenement(env, e, doc, now, false), { resultatActuel: e.resultat || null }));
        return Response.json({ maintenant: new Date(now).toISOString(), evenements: out }, { headers: CORS });
      } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); }
    }
    if (url.pathname === "/analyse-go" || url.pathname === "/analyse-annuler") { try { NREQ = 0; return Response.json(await analyseEssaiAffiche(env, url), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (url.pathname === "/journal-analyses-go") { try { NREQ = 0; const out = []; for (let k = 0; k < Math.min(3, Number(url.searchParams.get("n")) || 1); k++) { const x = await journalAnalyses(env, Date.now(), { jour: url.searchParams.get("jour") || undefined }); out.push(x); if (!x || x.rien) break; } return Response.json(out, { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (url.pathname === "/analyse-test") { try { NREQ = 0; return Response.json(await analyseTest(env, url), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (url.pathname === "/cerebras-modeles" || url.pathname === "/mistral-modeles") { try { const F = AN_FOURN[url.pathname.slice(1, -8)]; const r = await fetch(F.url.replace("/chat/completions", "/models"), { headers: { Authorization: "Bearer " + env[F.cle] } }); const j = await r.json(); return Response.json(j.data ? j.data.map(m => m.id).sort() : j, { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (url.pathname === "/groq-modeles") { try { const r = await fetch("https://api.groq.com/openai/v1/models", { headers: { Authorization: "Bearer " + env.GROQ_KEY } }); const j = await r.json(); return Response.json((j.data || []).map(m => m.id).sort(), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (url.pathname === "/macro-lecture-test" || url.pathname === "/macro-lecture-go") {
      try { NREQ = 0; return Response.json(await macroLecture(env, Date.now(), { force: true, ecrire: url.pathname === "/macro-lecture-go" }), { headers: CORS }); }
      catch (e) { return Response.json({ erreur: String(e).slice(0, 300) }, { status: 500, headers: CORS }); }
    }
    if (url.pathname === "/scenarios-test" || url.pathname === "/scenarios-go") {
      try { NREQ = 0; return Response.json(await scenarios(env, Date.now(), { force: true, ecrire: url.pathname === "/scenarios-go" }), { headers: CORS }); }
      catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); }
    }
    if (url.pathname === "/alertes-test") { try { return Response.json(await alertes(env, Date.now(), true), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    // Veille : /veille-test montre ce que ferait le prochain passage (sans écrire) ; /veille-go fait un passage tout de suite
    if (url.pathname === "/veille-test" || url.pathname === "/veille-go") {
      try { NREQ = 0; const r = await veille(env, Date.now(), { force: true, ecrire: url.pathname === "/veille-go", budget: 15 });
        const ap = r.apercu; delete r.apercu; if (ap) r.etat = Object.assign({}, ap.etat, { univ: (ap.etat.univ || []).length, qIns: (ap.etat.qIns || []).length, qNews: (ap.etat.qNews || []).length });
        if (ap) r.exemples = { res: Object.entries(ap.res || {}).slice(0, 3), ins: Object.entries(ap.ins || {}).slice(0, 3), news: Object.entries(ap.news || {}).slice(0, 2) };
        return Response.json(r, { headers: CORS }); }
      catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); }
    }
    // Initiés groupés : appelé par GitHub Actions (scripts/inities.py) après l'écriture de data/meta/inities.json ;
    // notifie une seule fois chaque nouvelle grappe (liste des envois dans data/meta/inities_notif.json)
    // Mesure honnête (scripts/mesure.py, GitHub Actions) : lecture des signaux et des idées, puis recopie du résultat
    if (url.pathname === "/mesure-donnees") { try { return Response.json(await donneesMesure(env), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (url.pathname === "/mesure-copier") { try { return Response.json(await copierMesure(env), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    // Pourquoi ça bouge : /pourquoi-test?id=mvt:MU:2026-12-09&jour=2026-12-09 analyse un mouvement sans rien écrire ; /pourquoi-go fait un passage et écrit
    if (url.pathname === "/pourquoi-test") { try { NREQ = 0; const jour = url.searchParams.get("jour"), id = url.searchParams.get("id"); const v = await ghBrut(env, "data/journal/" + jour + ".json").then(r => r.json());
      const J = { [jour]: v.evenements || [] }, mv = new Map(J[jour].filter(e => e.type === "mouvement").map(e => [e.id, e])); const e = mv.get(id); if (!e) return Response.json({ erreur: "mouvement absent" }, { headers: CORS });
      return Response.json(await pqAnalyser(env, e, J, mv, Date.now()), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e).slice(0, 300) }, { headers: CORS }); } }
    if (url.pathname === "/pourquoi-go") { try { NREQ = 0; return Response.json(await pourquoi(env, Date.now(), { force: true, jour: url.searchParams.get("jour") || undefined }), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e).slice(0, 300) }, { headers: CORS }); } }
    if (url.pathname === "/inities-notifier") { try { return Response.json(await notifierInities(env), { headers: CORS }); } catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); } }
    if (url.pathname === "/push-test") {
      // n'envoie qu'à l'appareil qui le demande (identifiant connu), avec un texte fixe
      try { const err = []; const n = await pousser(env, { title: "TRADY", body: "Notifications activées : tu seras prévenu à chaque chiffre de l'Agenda, puis à chaque analyse.", tag: "desk-test" }, url.searchParams.get("id") || "-", err);
        return Response.json({ envoyes: n, fcmConfigure: !!env.FCM_SA, erreurs: err }, { headers: CORS }); }
      catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); }
    }
    // Horloge : /horloge-go lance tout de suite la mesure honnête (sans effet de bord), pour vérifier le droit Actions du jeton
    if (url.pathname === "/horloge-go") {
      try { const d = await fGhApi(env, "/actions/workflows/mesure.yml/dispatches", { method: "POST", body: JSON.stringify({ ref: "main" }) });
        const lu = await fGhApi(env, "/actions/workflows?per_page=1");
        return Response.json({ jeton: env.GH_ACTIONS_TOKEN ? "GH_ACTIONS_TOKEN" : "GH_TOKEN", lectureActions: lu.status, permissionsAccordees: d.headers.get("x-accepted-github-permissions"), statut: d.status, ok: d.status === 204, detail: d.status === 204 ? "lancé : le jeton a bien le droit Actions sur Le_Desk" : (await d.text()).slice(0, 300) }, { headers: CORS }); }
      catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); }
    }
    // Veilleur du journal (scripts/journal.py, GitHub Actions) : lecture et écriture du journal dans le dépôt de données,
    // seulement pour un jeton OIDC signé par GitHub pour le workflow journal.yml de Le_Desk
    if (url.pathname === "/relais-gh") { try { return await relaisGh(req, env, url); } catch (e) { return Response.json({ erreur: String(e).slice(0, 200) }, { status: 500 }); } }
    // Tableau de santé : /sante montre le contrôle sans écrire ; /sante-go l'écrit (et notifie les retards)
    if (url.pathname === "/sante" || url.pathname === "/sante-go") {
      try { NREQ = 0; const now = Date.now(); return Response.json(await sante(env, now, { ecrire: url.pathname === "/sante-go", force: true }), { headers: CORS }); }
      catch (e) { return Response.json({ erreur: String(e) }, { status: 500, headers: CORS }); }
    }
    if (!["1", "2"].includes(url.searchParams.get("test"))) return new Response("TRADY : serveur de l'agenda et des cours. Ajoute ?test=1 pour un diagnostic.");
    try {
      const d = await tour(env, Date.now(), false, url.searchParams.get("test") === "2");
      d.adresse = url.origin;
      d.yahoo = await testYahoo();
      d.adresseEnregistree = await enregistrerAdresse(env, url.origin);
      if (env.ANTHROPIC_KEY) { const c = await lireCompteur(env); d.compteurClaude = c.data; }
      return Response.json(d);
    } catch (e) { return Response.json({ ok: false, erreur: String(e) }, { status: 500 }); }
  }
};

// ---------- Cours de la watchlist (Yahoo Finance, gratuit) ----------
// L'appli demande /yq?s=SYM1,SYM2 (symboles Yahoo, 25 au plus). Le serveur relaie les graphiques du jour
// (cours, clôture de la veille, pré-marché et après-Bourse, points toutes les 5 min) sans les décoder,
// avec un cache de 8 s partagé entre tes appareils.
const CORS = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, OPTIONS" };
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36";
const SYM_OK = /^[A-Za-z0-9^=.\-]{1,24}$/;
async function graphique(sym) {
  try {
    const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(sym) + "?range=1d&interval=5m&includePrePost=true",
      { headers: { "User-Agent": UA, Accept: "application/json" }, cf: { cacheTtl: 8, cacheEverything: true } });
    const t = await r.text();
    if (!r.ok || t[0] !== "{") return JSON.stringify({ s: sym, err: r.status });
    return '{"s":' + JSON.stringify(sym) + ',"d":' + t + "}";
  } catch (e) { return JSON.stringify({ s: sym, err: String(e) }); }
}
async function coursYahoo(url) {
  const s = [...new Set((url.searchParams.get("s") || "").split(","))].filter(x => SYM_OK.test(x)).slice(0, 25);
  const corps = await Promise.all(s.map(graphique));
  return new Response("[" + corps.join(",") + "]", { headers: Object.assign({ "Content-Type": "application/json", "Cache-Control": "no-store" }, CORS) });
}
async function rechercheYahoo(url) {
  const q = (url.searchParams.get("q") || "").slice(0, 60);
  try {
    const r = await fetch("https://query2.finance.yahoo.com/v1/finance/search?quotesCount=5&newsCount=0&q=" + encodeURIComponent(q),
      { headers: { "User-Agent": UA }, cf: { cacheTtl: 86400, cacheEverything: true } });
    const j = await r.json();
    return Response.json({ q: (j.quotes || []).map(x => ({ s: x.symbol, n: x.shortname || x.longname || "", x: x.exchange || "", t: x.quoteType || "" })) }, { headers: CORS });
  } catch (e) { return Response.json({ q: [], erreur: String(e) }, { headers: CORS }); }
}
// Testeur de règles : historique journalier d'un symbole (Yahoo, gratuit), relayé tel quel (aucun décodage, presque pas de temps de calcul).
// /yh?s=QQQ&d=946684800 (début en secondes, 1er janv. 2000 par défaut). Fin arrondie au jour : une même demande reste en cache 6 h.
async function historiqueYahoo(url) {
  const s = url.searchParams.get("s") || "";
  if (!SYM_OK.test(s)) return Response.json({ err: "symbole invalide" }, { status: 400, headers: CORS });
  const d = Math.max(0, parseInt(url.searchParams.get("d") || "946684800", 10) || 0);
  const fin = Math.floor(Date.now() / 86400000) * 86400 + 86400;
  // Mode intraday (courbes macro 1J / 5J) : /yh?s=^VIX&r=1d&iv=5m ou r=5d&iv=15m, cache 60 s
  const rg = url.searchParams.get("r"), iv = url.searchParams.get("iv");
  const intra = (rg === "1d" || rg === "5d") && (iv === "5m" || iv === "15m");
  try {
    const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s) + (intra ? "?range=" + rg + "&interval=" + iv : "?period1=" + d + "&period2=" + fin + "&interval=1d"),
      { headers: { "User-Agent": UA, Accept: "application/json" }, cf: { cacheTtl: intra ? 60 : 21600, cacheEverything: true } });
    const t = await r.text();
    if (!r.ok || t[0] !== "{") return Response.json({ s, err: r.status }, { headers: CORS });
    return new Response(t, { headers: Object.assign({ "Content-Type": "application/json", "Cache-Control": "public, max-age=" + (intra ? 60 : 21600) }, CORS) });
  } catch (e) { return Response.json({ s, err: String(e) }, { headers: CORS }); }
}
// Séries FRED (Fed de Saint-Louis, gratuites, sans clé) relayées à la demande (servaient à l'ancienne météo du marché, retirée le 7 déc. 2026) : GitHub Actions n'y accède pas.
async function serieFred(url) {
  const id = url.searchParams.get("id") || "", cosd = url.searchParams.get("cosd") || "2020-01-01";
  if (!/^[A-Z0-9]{2,24}$/.test(id) || !/^\d{4}-\d{2}-\d{2}$/.test(cosd)) return new Response("paramètres invalides", { status: 400, headers: CORS });
  try {
    const r = await fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=" + id + "&cosd=" + cosd,
      { headers: { "User-Agent": UA, Accept: "text/csv,*/*" }, cf: { cacheTtl: 10800, cacheEverything: true } });
    const t = await r.text();
    return new Response(t, { status: r.ok ? 200 : r.status, headers: Object.assign({ "Content-Type": "text/csv; charset=utf-8", "Cache-Control": "public, max-age=10800" }, CORS) });
  } catch (e) { return new Response("erreur " + e, { status: 502, headers: CORS }); }
}
async function testYahoo() {
  const t = JSON.parse("[" + (await Promise.all(["AAPL", "^OMXC25", "SI=F"].map(graphique))).join(",") + "]");
  return t.map(x => { const m = x.d && x.d.chart && x.d.chart.result && x.d.chart.result[0] && x.d.chart.result[0].meta; return { s: x.s, ok: !!m, cours: m ? m.regularMarketPrice : null, erreur: x.err || null }; });
}
// L'appli retrouve l'adresse du serveur dans le dépôt de données (data/meta/serveur.json)
async function enregistrerAdresse(env, origin) {
  if (!env.GH_TOKEN) return false;
  const P = "data/meta/serveur.json";
  const r = await gh(env, P);
  let sha;
  if (r.ok) { const j = await r.json(); sha = j.sha; try { if (JSON.parse(b64d(j.content)).url === origin) return true; } catch (e) {} }
  const w = await gh(env, P, { method: "PUT", body: JSON.stringify({ message: "Adresse du serveur", content: b64e(JSON.stringify({ url: origin, majA: new Date().toISOString() }) + "\n"), sha }) });
  return w.ok;
}

async function tour(env, now, ecrire, essaiClaude = false, st = { k: 0 }) {
  // le fichier de l'agenda est lu une fois par minute (puis gardé en mémoire et tenu à jour après chaque écriture)
  if (!st.doc) { NREQ++; st.doc = (await lire(env)).doc; }
  const doc = st.doc;
  const ev = (doc && doc.semaine) || [];
  ev.forEach(impWatch);
  await impBrief(env, ev, now);
  const dus = ev.filter(e => aTraiter(e, now));
  const diag = { ok: true, maintenant: new Date(now).toISOString(), jeton: !!env.GH_TOKEN, finnhub: !!env.FINNHUB_KEY, claude: !!env.ANTHROPIC_KEY, fcm: !!env.FCM_SA, bls: env.BLS_KEY ? "clé" : "sans clé",
    evenements: ev.map(e => ({ nom: e.nom, jour: e.jour, heure: e.heure, a: evAtSC(e, now) && new Date(evAtSC(e, now)).toISOString(), importance: e.importance, resultat: !!(e.resultat && e.resultat.valeur) })), essais: [] };
  // En diagnostic, on essaie aussi la dernière annonce passée, pour vérifier la correspondance avec le calendrier
  const essai = ecrire ? dus : ev.filter(e => evAt(e, now) && evAt(e, now) < now && (e.importance || 1) >= IMPORTANCE_MIN).slice(-3)
    .concat(ev.filter(e => { const h = estDepot(e) && depotEcheance(e, now); return h && now > h - 11 * 36e5 && now < h + DEPOT_FIN * 60000; }))
    .concat(ev.filter(e => { if (!estSansChiffre(e) || evAt(e, now)) return false; const t = evAtSC(e, now); return t && now > t && now < t + SC_FIN(e) * 60000; }));
  // Une seule source relue par tour (en diagnostic : toutes)
  const macros = essai.filter(estMacro);
  const offs = macros.map(e => specOfficielle(e)).filter(Boolean);
  const tourOff = !ecrire || (offs.length && st.k % 2 === 1);
  if (macros.length) {
    if (!ecrire || !st.cal || !tourOff) {
      const age = Math.max(0, ...macros.map(e => (now - (evAt(e, now) || now)) / 60000));
      try { NREQ++; st.cal = await calendrier(now, ecrire ? Math.min(1500, Math.ceil(age) + 15) : 240); } catch (x) { st.cal = st.cal || []; diag.tvErreur = String(x); }
    }
    if (!ecrire || st.nas === undefined || st.k % 4 === 2) {
      try { NREQ++; st.nas = await nasdaqCal(now); } catch (x) { st.nas = st.nas || []; diag.nasdaqErreur = String(x); }
    }
  }
  st.off = st.off || {};
  if (tourOff) for (const sp of offs) {
    if (sp.cle && !env.BEA_KEY) { diag.bea = "clé BEA_KEY absente"; continue; }
    const e = macros.find(x => specOfficielle(x) === sp);
    const t = evAt(e, now);
    if (ecrire && now - t > 20 * 60000) continue;             // la source officielle n'est relue que 20 min après l'heure
    const g = st.off[sp.groupe];
    const pas = sp.groupe.startsWith("bls") && !env.BLS_KEY ? 55000 : 0;   // sans clé BLS : 1 lecture par minute au plus
    if (g && g.at && Date.now() - g.at < pas) continue;
    try { NREQ++; st.off[sp.groupe] = { at: Date.now(), d: await lireOfficiel(env, sp, t) }; }
    catch (x) { st.off[sp.groupe] = { at: Date.now(), d: null }; diag.officielErreur = String(x); }
  }
  for (const e of essai) {
    try {
      const watch = e.type ? e.type === "resultats" : /watchlist/i.test(e.zone || "");
      // Événement sans chiffre (audition, conférence, discours d'un dirigeant) : dépêches et mouvement du cours, puis analyse Claude
      // Dépôt réglementaire attendu (10-Q, 10-K, 20-F) : vérifié sur EDGAR, pas de chiffre ni d'heure précise
      // (une seule fois par minute : les tours rapprochés de 3 s ne servent qu'aux chiffres macro)
      if (estDepot(e)) { if (ecrire && st.k > 0) continue; diag.essais.push(await depot(env, e, doc, now, ecrire)); continue; }
      if (estSansChiffre(e)) { if (ecrire && st.k > 0) continue; diag.essais.push(await evenement(env, e, doc, now, ecrire)); continue; }
      let r;
      if (watch) { NREQ += 2; r = await resultatsEntreprise(env, e, doc, now); }
      else {
        const sp = specOfficielle(e);
        const off = sp && st.off[sp.groupe] && st.off[sp.groupe].d ? chiffresOfficiels(sp, st.off[sp.groupe].d) : null;
        r = macro(e, st.cal || [], st.nas || [], now, off);
      }
      const d = { nom: e.nom, trouve: r || null };
      diag.essais.push(d);
      // Chiffre trouvé dans un calendrier alors que la source officielle n'a pas encore été lue dans cette minute :
      // on attend un tour (3 s) pour pouvoir recouper avant d'écrire (le chiffre ne s'écrit qu'une fois).
      const spx = !watch && specOfficielle(e);
      if (r && ecrire && spx && !st.off[spx.groupe] && now - evAt(e, now) < 20 * 60000 && NREQ < 36) { d.attente = "recoupement officiel au tour suivant"; d.trouve = null; continue; }
      if (r && ecrire) {
        NREQ += 2;
        if (await ecrireRes(env, e, r, now)) {
          e.resultat = Object.assign({}, r, { par: "serveur", chiffreA: new Date(now).toISOString() });   // complet : la passe des IA gratuites le reprend
          await notifier(env, e, r, "chiffre");
        }
        // 3/3 : analyse Claude (payante, plafonnée) ; 1/3 et 2/3 : IA gratuites, dans la passe analysesLibres() après le tour
        if (env.ANTHROPIC_KEY && !r.divergence && NREQ < 42 && (e.importance || 1) >= 3) {
          NREQ += 6;
          const a = await analyseSure(env, e, r, doc, "annonce");
          diag.claude = a;
          if (a.texte) {
            const r2 = Object.assign({}, r, { lecture: a.texte, source: r.source + " ; analyse Claude" });
            if (await ecrireRes(env, e, r2, Date.now(), "ia")) { e.resultat = Object.assign({}, r2, { par: "ia" }); await notifier(env, e, r2, "analyse"); }
          }
        }
      } else if (r && essaiClaude && env.ANTHROPIC_KEY && !diag.claudeEssai) {
        diag.claudeEssai = await analyseSure(env, e, r, doc, "essai");   // ?test=2 : un appel réel, sans écriture, 2 par jour au plus
      }
    } catch (err) { diag.essais.push({ nom: e.nom, erreur: String(err) }); }
  }
  diag.nasdaq = st.nas ? st.nas.length : null;
  diag.officiel = Object.fromEntries(Object.entries(st.off).map(([k, v]) => [k, v.d ? (v.d.ref || "lu") : "rien"]));
  // « chaud » : une annonce de moins de 15 min attend encore son chiffre, ou une annonce tombe dans la minute
  const sansChiffre = e => estSansChiffre(e) || estDepot(e);   // pas besoin de relire toutes les 3 s
  diag.chaud = ecrire && (dus.some(e => { if (sansChiffre(e)) return false; const t = evAt(e, now); const d = diag.essais.find(x => x.nom === e.nom); return t && now - t < 15 * 60000 && !(d && d.trouve); })
    || ev.some(e => { const t = evAt(e, now); return t && !sansChiffre(e) && !(e.resultat && e.resultat.valeur) && (e.importance || 1) >= IMPORTANCE_MIN && t - now > 0 && t - now < 70000; }));
  return diag;
}
const ALERTES_CRON = "*/1 * * * *";
const PQ_CRON = "*/2 * * * *";   // réveil du pourquoi ça bouge, ajouté par preparer-deploiement.mjs   // second réveil chaque minute, ajouté par preparer-deploiement.mjs
let ALC_A = 0;   // dernier passage de ce réveil sur cette copie du serveur
// Compteurs du jour (UTC, comme le quota Cloudflare) : requêtes reçues par le Worker (quota gratuit 100 000 par jour, réveils compris)
// et appels Yahoo, dont les refus 429. Chaque copie du serveur compte en mémoire.
// 15 déc. 2026 (audit : 1 492 envois GitHub « Compteurs du jour » en un jour, car chaque copie versait toutes les 15 min) :
// une copie relit le fichier au plus toutes les 15 min, mais n'écrit que si la dernière écriture, toutes copies confondues,
// date d'au moins CPT_ECRIT (1 h) ou d'un autre jour. Sinon elle garde ses chiffres en mémoire et réessaie plus tard.
// Coût : environ 24 envois par jour au lieu de 1 500 ; une copie arrêtée avant son versement fait sous compter un peu.
let CPJ = { req: 0, yreq: 0, y429: 0 }, CPT_A = Date.now();
const CPT_PAS = 15 * 60e3, CPT_ECRIT = 60 * 60e3;
const FETCH0 = globalThis.fetch;
globalThis.fetch = async (u, i) => {
  const s = typeof u === "string" ? u : (u && u.url) || String(u || "");
  const y = s.includes("yahoo.com");
  if (y) CPJ.yreq++;
  const r = await FETCH0(u, i);
  if (y && r.status === 429) CPJ.y429++;
  return r;
};
async function compteursFlush(env) {
  if (Date.now() - CPT_A < CPT_PAS || !env.GH_TOKEN) return;
  CPT_A = Date.now();
  if (!CPJ.req && !CPJ.yreq) return;
  try {
    for (let k = 0; k < 2; k++) {
      const { v, sha } = await lireJson(env, "data/meta/compteurs.json");
      const jour = new Date().toISOString().slice(0, 10);
      const recent = v && v.jour === jour && v.maj && Date.now() - Date.parse(v.maj) < CPT_ECRIT;
      if (recent) return;   // une autre copie a écrit il y a moins d'une heure : chiffres gardés en mémoire
      const d = CPJ; CPJ = { req: 0, yreq: 0, y429: 0 };
      const doc = v && v.jour === jour ? v : { jour, req: 0, yreq: 0, y429: 0, hier: v ? (v.jour !== jour ? { jour: v.jour, req: v.req, yreq: v.yreq, y429: v.y429 } : v.hier || null) : null };
      doc.req += d.req; doc.yreq = (doc.yreq || 0) + d.yreq; doc.y429 = (doc.y429 || 0) + d.y429; doc.maj = new Date().toISOString();
      const w = await gh(env, "data/meta/compteurs.json", { method: "PUT", body: JSON.stringify({ message: "Compteurs du jour", content: b64e(JSON.stringify(doc) + "\n"), sha }) });
      if (w.ok) return;
      CPJ.req += d.req; CPJ.yreq += d.yreq; CPJ.y429 += d.y429;   // écriture refusée : on remet les chiffres
    }
  } catch (x) {}
}
let NREQ = 0;   // requêtes sortantes de la minute en cours (limite gratuite Cloudflare : 50)
let V_FINI = null;   // séance dont la veille est terminée (évite de relire le fichier chaque minute)

// Chaque minute pendant 30 min après l'heure, puis toutes les 5 min jusqu'à 3 h après.
function aTraiter(e, now) {
  if (e.resultat && e.resultat.valeur && !e.resultat.provisoire) return false;
  if ((e.importance || 1) < IMPORTANCE_MIN) return false;
  if (estDepot(e)) {
    // Dépôt SEC : pas d'heure. Relu toutes les 10 min de 11 h avant la date limite (17h30 à New York, 23h30 à Paris),
    // puis toutes les 2 min de 3 h avant à 4 h 30 après (EDGAR accepte les dépôts jusqu'à 22h à New York, 4h à Paris).
    // 9 déc. 2026 (NVDA) : une échéance passée sans dépôt est signalée tout de suite (résultat « en cours », notifié),
    // et la veille continue : un dépôt tardif est notifié dans les 2 min ; conclusion définitive à 22h à New York.
    const h = depotEcheance(e, now); if (!h) return false;
    const m = Math.floor((now - h) / 60000);
    return m >= -660 && m <= DEPOT_FIN && (m >= -180 ? m % 2 === 0 || m === DEPOT_FIN : m % 10 === 0);
  }
  if (estSansChiffre(e)) {
    // Événement sans chiffre : suivi dès le début, toutes les 5 min pendant 1 h 30, puis toutes les 10 min jusqu'à la fin du suivi
    const t = evAtSC(e, now); if (!t) return false;
    const m = Math.floor((now - t) / 60000), fin = SC_FIN(e);
    // 10 déc. 2026 (audition de NVDA restée « en cours » sans contenu) : suivi prolongé dans la soirée et la nuit, toutes les 20 min après 6 h
    return m >= 0 && m <= fin + 40 && (m <= 90 ? m % 5 === 0 : m <= 360 ? m % 10 === 0 : m % 20 === 0);
  }
  const t = evAt(e, now); if (!t) return false;
  const min = Math.floor((now - t) / 60000);
  // 15 déc. 2026 (FDI chinois sans chiffre) : un chiffre publié en retard ou à une heure décalée n'était plus cherché après 3 h ; suivi prolongé jusqu'à 24 h, toutes les 20 min
  return (min >= 0 && min <= 30) || (min > 30 && min <= 180 && min % 5 === 0) || (min > 180 && min <= 1440 && min % 20 === 0);
}

// Heure d'un événement : jour « Mer 2 déc » et heure « 14:30 » (heure de Paris) -> millisecondes
const MOIS = { jan: 0, "fév": 1, fev: 1, mar: 2, avr: 3, mai: 4, juin: 5, juil: 6, "aoû": 7, aou: 7, sep: 8, oct: 9, nov: 10, "déc": 11, dec: 11 };
function evAt(e, now) {
  const m = String(e.jour || "").toLowerCase().match(/(\d{1,2})\s+([a-zéû]+)/);
  // Publications de résultats sans heure précise : après la clôture US vers 22h05, avant l'ouverture vers 12h30 (heure de Paris)
  const hs = String(e.heure || "");
  const h = hs.match(/(\d{1,2})[:h](\d{2})/) || (/apr[eè]s/i.test(hs) ? [0, "22", "05"] : /avant/i.test(hs) ? [0, "12", "30"] : null);
  if (!m || !h) return null;
  const k = Object.keys(MOIS).find(x => m[2].startsWith(x)); if (k == null) return null;
  const d = new Date(now); let y = d.getUTCFullYear(); const mo = MOIS[k];
  if (mo < d.getUTCMonth() - 6) y++; else if (mo > d.getUTCMonth() + 6) y--;
  const guess = Date.UTC(y, mo, +m[1], +h[1], +h[2]);
  const off = new Date(guess).toLocaleString("en-US", { timeZone: "Europe/Paris", hour12: false, hour: "2-digit", minute: "2-digit" });
  const [oh, om] = off.split(":").map(Number);
  const diff = (oh % 24) * 60 + om - (+h[1] * 60 + +h[2]);
  return guess - ((((diff + 720) % 1440) + 1440) % 1440 - 720) * 60000;
}

// Événement sans chiffre de la watchlist (audition, conférence, journée investisseurs, discours, salon)
const estSansChiffre = e => e.type ? e.type === "evenement_societe" || e.type === "conference" || (e.type === "depot_reglementaire" && !estDepot(e)) : /watchlist/i.test(e.zone || "") && !/r[ée]sultat/i.test(e.nom || "") && !estDepot(e);
const estMacro = e => e.type ? e.type === "chiffre_macro" || e.type === "banque_centrale" : !/watchlist/i.test(e.zone || "");
// Sans heure précise : traité comme un événement de la journée, à partir de l'ouverture de Wall Street (15h30 à Paris)
function evAtSC(e, now) { return evAt(e, now) || (estSansChiffre(e) ? evAt(Object.assign({}, e, { heure: "15:30" }), now) : null); }
// Durée du suivi en minutes : 10 h après le début ; 16 h pour un événement d'une journée sans heure (de 15h30 à 7h30 à Paris le lendemain,
// avant le brief du matin) : les fuites d'une audition à huis clos et les comptes rendus arrivent souvent le soir à New York
const SC_FIN = e => /\d{1,2}[:h]\d{2}/.test(e.heure || "") ? 600 : 960;

// ---------- Macro : calendrier économique public de TradingView ----------
async function calendrier(now, minutes = 240) {
  const f = new Date(now - minutes * 60000).toISOString(), t = new Date(now + 36e5).toISOString();
  const r = await fetch(`https://economic-calendar.tradingview.com/events?from=${f}&to=${t}&countries=US,EU,FR,DE,GB,CN,JP,CA,CH,IT,ES,AU`, {
    headers: { Origin: "https://www.tradingview.com", Referer: "https://www.tradingview.com/", "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error("Calendrier " + r.status);
  const j = await r.json(); return j.result || j;
}
const nf = (v, u, sc) => v == null ? null : String(v).replace(".", ",") + (sc ? " " + sc : "") + (u === "%" ? " %" : u ? " " + u : "");
// 2e source : calendrier économique public de Nasdaq (heure de New York, gratuit, sans clé).
// Particularité constatée le 2 déc. 2026 : la page « date=J+1 » contient les annonces du jour J. On ne lit que celle-là,
// et seulement les lignes déjà publiées (chiffre présent), pour ne jamais prendre une annonce d'un autre jour.
const PAYS_NAS = { US: "United States", EU: "Euro Zone", FR: "France", DE: "Germany", GB: "United Kingdom", CN: "China", JP: "Japan", CA: "Canada", CH: "Switzerland", IT: "Italy", ES: "Spain", AU: "Australia" };
function nyJour(t) { return new Date(t).toLocaleDateString("en-CA", { timeZone: "America/New_York" }); }
function nyVersUtc(jour, hm) {
  const [y, mo, d] = jour.split("-").map(Number), [h, mi] = hm.split(":").map(Number);
  const guess = Date.UTC(y, mo - 1, d, h, mi);
  const off = new Date(guess).toLocaleString("en-US", { timeZone: "America/New_York", hour12: false, hour: "2-digit", minute: "2-digit" });
  const [oh, om] = off.split(":").map(Number); const diff = (oh % 24) * 60 + om - (h * 60 + mi);
  return guess - ((((diff + 720) % 1440) + 1440) % 1440 - 720) * 60000;
}
async function nasdaqCal(now) {
  const jour = nyJour(now), demain = nyJour(now + 864e5);
  const r = await fetch("https://api.nasdaq.com/api/calendar/economicevents?date=" + demain, {
    headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" } });
  if (!r.ok) throw new Error("Nasdaq " + r.status);
  const rows = ((await r.json()).data || {}).rows || [];
  const propre = v => { const x = String(v == null ? "" : v).replace(/&nbsp;/g, "").trim(); return x || null; };
  return rows.filter(x => /^\d{1,2}:\d{2}$/.test(x.gmt || "")).map(x => ({ date: nyVersUtc(jour, x.gmt), pays: x.country, titre: x.eventName,
    actual: propre(x.actual), consensus: propre(x.consensus), previous: propre(x.previous) })).filter(x => x.actual);
}
const num = v => { if (v == null) return null; const m = String(v).replace(",", ".").match(/-?\d+(\.\d+)?/); return m ? parseFloat(m[0]) : null; };
const proches = (a, b) => a != null && b != null && Math.abs(a - b) <= Math.max(Math.abs(a), Math.abs(b)) * 0.005 + 0.051;
function macro(e, cal, nas, now, off = null) {
  const t = evAt(e, now); const zone = String(e.zone || "").toLowerCase();
  const pays = Object.keys(PAYS).filter(k => zone.includes(k)).map(k => PAYS[k]);
  const regle = MOTS.find(([fr]) => fr.test((e.nom || "") + " " + (e.tv || "")));
  const filtre = (liste, titre) => {
    if (e.tv) { const tv = String(e.tv).toLowerCase(); const exact = liste.filter(x => titre(x).toLowerCase().includes(tv)); if (exact.length) return exact; return regle ? liste.filter(x => regle[1].test(titre(x))) : liste; }
    return regle ? liste.filter(x => regle[1].test(titre(x))) : liste;
  };
  // TradingView
  let cands = filtre(cal.filter(x => Math.abs(Date.parse(x.date) - t) <= 5 * 60000 && (!pays.length || pays.includes(x.country))), x => String(x.title));
  cands = cands.filter(x => x.actual != null).sort((a, b) => (b.importance || 0) - (a.importance || 0));
  // Nasdaq
  const nomsPays = pays.map(p => PAYS_NAS[p]).filter(Boolean);
  const nq = regle || e.tv ? filtre((nas || []).filter(x => Math.abs(x.date - t) <= 5 * 60000 && (!nomsPays.length || nomsPays.includes(x.pays))), x => String(x.titre)) : [];
  // Recoupement avec la source officielle : on compare chaque chiffre officiel au titre correspondant des calendriers
  const recoupe = (liste, titre, valeur) => {
    if (!off) return null;
    let accord = 0, desaccord = null;
    for (const f of off.figs) for (const x of liste) if (f.tv.test(titre(x))) {
      const v = valeur(x); if (v == null) continue;
      // TradingView peut donner un chiffre en milliers (181) ou en unités (181000) : on accepte les deux pour les séries en milliers
      if (Math.abs(v - f.v) <= f.tol || (f.unite === "K" && Math.abs(v / 1000 - f.v) <= f.tol)) accord++; else desaccord = desaccord || f.label + " : " + f.txt;
    }
    return { accord, desaccord };
  };
  if (!cands.length && !nq.length && !off) return null;
  if (cands.length) {
    const p = cands[0];
    const valeur = cands.slice(0, 3).map(x => `${x.title} : ${nf(x.actual, x.unit, x.scale)}${x.forecast != null ? " (attendu " + nf(x.forecast, x.unit, x.scale) + ")" : ""}${x.previous != null ? ", précédent " + nf(x.previous, x.unit, x.scale) : ""}`).join(" ; ");
    let sens = null;
    if (p.forecast != null) { const d = p.actual - p.forecast; const tol = Math.max(Math.abs(p.forecast) * 0.005, 1e-9); sens = Math.abs(d) <= tol ? "conforme" : d > 0 ? "haut" : "bas"; }
    let source = "Calendrier économique TradingView", divergence = false; const conf = [];
    if (nq.length) {
      if (nq.some(x => proches(num(x.actual), p.actual))) conf.push("Nasdaq");
      else { divergence = true; source += " ; Nasdaq indique " + nq[0].actual + " : sources en désaccord, à vérifier"; }
    }
    const ro = recoupe(cands, x => String(x.title), x => x.actual);
    if (ro && ro.desaccord) { divergence = true; source += " ; source officielle (" + off.nom + ") : " + ro.desaccord + ", à vérifier"; }
    else if (ro && ro.accord) conf.push(off.nom + " (source officielle)");
    if (conf.length) source += ", confirmé par " + conf.join(" et ");
    else if (!divergence) source += " (non recoupé)";
    return { valeur, sens, lecture: divergence ? "Les sources ne donnent pas le même chiffre : prudence, l'analyse attend une vérification." : lecture(e, sens), source, divergence };
  }
  if (off) {
    // Source officielle seule (souvent la plus rapide) : chiffres officiels, attendu repris du brief du matin
    const valeur = off.figs.filter(f => !f.cache).map(f => f.label + " : " + f.txt + (f.prev ? " (précédent " + f.prev + ")" : "")).join(" ; ") + (e.consensus ? " ; attendu : " + e.consensus : "");
    const sens = sensAttendu(off.figs[0], e.consensus);
    let source = off.nom + " (source officielle)", divergence = false;
    const ro = recoupe(nq, x => String(x.titre), x => num(x.actual));
    if (ro && ro.desaccord) { divergence = true; source += " ; Nasdaq diffère (" + ro.desaccord + "), à vérifier"; }
    else if (ro && ro.accord) source += ", confirmé par Nasdaq";
    else source += ", calendriers pas encore à jour";
    const lec = divergence ? "Les sources ne donnent pas le même chiffre : prudence, l'analyse attend une vérification."
      : sens ? lecture(e, sens) : "Chiffre officiel publié ; compare-le à l'attendu indiqué. L'analyse écrite à partir du chiffre suit en général dans la minute.";
    return { valeur, sens, lecture: lec, source, divergence };
  }
  const p = nq[0];
  const valeur = nq.slice(0, 3).map(x => `${x.titre} : ${x.actual}${x.consensus ? " (attendu " + x.consensus + ")" : ""}${x.previous ? ", précédent " + x.previous : ""}`).join(" ; ").replace(/(\d)\.(\d)/g, "$1,$2");
  let sens = null; const a = num(p.actual), f = num(p.consensus);
  if (a != null && f != null) { const d = a - f; sens = Math.abs(d) <= Math.max(Math.abs(f) * 0.005, 1e-9) ? "conforme" : d > 0 ? "haut" : "bas"; }
  return { valeur, sens, lecture: lecture(e, sens), source: "Calendrier économique Nasdaq (TradingView pas encore à jour, non recoupé)" };
}
// Sens par rapport à l'attendu écrit le matin (texte libre) : seulement s'il contient un seul nombre d'unité compatible
function sensAttendu(f, consensus) {
  if (!f || !consensus) return null;
  const c = String(consensus).replace(/(\d)[\s  ](?=\d{3}\b)/g, "$1");
  const ns = c.match(/[-+]?\d+(?:[.,]\d+)?/g) || [];
  if (ns.length !== 1) return null;
  let x = parseFloat(ns[0].replace(",", "."));
  if (f.unite === "K") { if (/\d\s*(k|000)\b/i.test(c) || x >= 1000) x = x >= 1000 ? x / 1000 : x; }
  else if (f.unite === "%" && !/%/.test(c)) return null;
  if (!isFinite(x)) return null;
  const d = f.v - x; const tol = Math.max(Math.abs(x) * 0.005, f.unite === "%" ? 0.049 : 0.5);
  return Math.abs(d) <= tol ? "conforme" : d > 0 ? "haut" : "bas";
}

// ---------- Sources officielles (gratuites, sans clé obligatoire) ----------
// BLS (Bureau of Labor Statistics, États-Unis) : API publique, 25 lectures par jour sans clé, 500 avec la clé gratuite BLS_KEY.
// Eurostat : API publique sans limite. On ne garde un chiffre que s'il porte sur la bonne période (ou vient d'être mis à jour).
function specOfficielle(e) {
  const n = String(e.nom || "") + " " + String(e.tv || ""), z = String(e.zone || "").toLowerCase();
  const us = /[ée]tats-unis|usa|us\b/.test(z), ez = /zone euro/.test(z);
  if (us && /inscriptions|demandes d'allocations|jobless claims|ch[ôo]mage hebdo/i.test(n)) return SPECS.claimsUS;
  if (us && /\bpib\b|\bgdp\b|croissance du pib|croissance am[ée]ricaine/i.test(n)) return SPECS.pibUS;
  if (us && /\bpce\b|d[ée]penses de consommation|revenus et d[ée]penses/i.test(n)) return SPECS.pceUS;
  if (us && /d[ée]cision.*fed|fed\b.*taux|fomc|taux directeur/i.test(n)) return SPECS.fed;
  if (ez && /d[ée]cision.*bce|bce\b.*taux|ecb|taux directeur/i.test(n)) return SPECS.bce;
  if (us) for (const c of CENSUS) if (c.fr.test(n)) return c;
  if (us && !/adp|inscriptions|hebdo|jolts|pce/i.test(n)) {
    if (/rapport sur l'emploi|emplois? non agricoles|nfp|non farm|emploi am[ée]ricain|cr[ée]ations d'emplois/i.test(n)) return SPECS.emploiUS;
    if (/taux de ch[ôo]mage/i.test(n)) return SPECS.chomageUS;
    if (/inflation|cpi\b|ipc\b|prix [àa] la consommation/i.test(n)) return SPECS.cpiUS;
    if (/ppi\b|prix [àa] la production/i.test(n)) return SPECS.ppiUS;
  }
  if (ez && /taux de ch[ôo]mage|ch[ôo]mage/i.test(n) && !/inscriptions|hebdo/i.test(n)) return SPECS.chomageEZ;
  return null;
}
const SPECS = {
  emploiUS: { groupe: "blsEmploi", nom: "BLS", series: ["CES0000000001", "LNS14000000", "CES0500000003"], quoi: "emploi" },
  chomageUS: { groupe: "blsEmploi", nom: "BLS", series: ["CES0000000001", "LNS14000000", "CES0500000003"], quoi: "chomage" },
  cpiUS: { groupe: "blsCpi", nom: "BLS", series: ["CUSR0000SA0", "CUUR0000SA0", "CUSR0000SA0L1E", "CUUR0000SA0L1E"], quoi: "cpi" },
  ppiUS: { groupe: "blsPpi", nom: "BLS", series: ["WPSFD4"], quoi: "ppi" },
  chomageEZ: { groupe: "eurostatChomage", nom: "Eurostat", quoi: "chomageEZ" },
  pibUS: { groupe: "beaPib", nom: "BEA (source officielle du PIB)", quoi: "pib", table: "T10101", freq: "Q", cle: true },
  pceUS: { groupe: "beaPce", nom: "BEA (source officielle des prix PCE)", quoi: "pce", table: "T20804", freq: "M", cle: true },
  claimsUS: { groupe: "dolClaims", nom: "ministère du Travail américain (DOL)", quoi: "claims" },
  fed: { groupe: "fed", nom: "Réserve fédérale", quoi: "fed" },
  bce: { groupe: "bce", nom: "BCE", quoi: "bce" },
};
// Census : la page publique des indicateurs contient, en JSON, le dernier chiffre de chaque enquête et sa date de publication
const JAMAIS = /(?!)/;
const CENSUS = [
  { fr: /ventes au d[ée]tail/i, titre: /advance retail and food services/i, label: "Ventes au détail sur un mois", pct: true, tv: /^retail sales mom/i },
  { fr: /biens durables|commandes durables/i, titre: /advance new orders for manufactured durable/i, label: "Commandes de biens durables sur un mois", pct: true, tv: /^durable goods orders mom/i },
  { fr: /mises en chantier/i, titre: /^housing starts/i, label: "Mises en chantier (rythme annuel)", unites: true, tv: JAMAIS },
  { fr: /logements neufs|maisons neuves|new home/i, titre: /new single-family houses sold/i, label: "Ventes de logements neufs (rythme annuel)", unites: true, tv: JAMAIS },
  { fr: /balance commerciale/i, titre: /deficit in goods (&|and) services/i, label: "Déficit commercial biens et services", milliards: true, tv: JAMAIS },
].map(c => Object.assign(c, { groupe: "census", nom: "Census", quoi: "census" }));
const MOIS_EN = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const enFr = x => String(x || "").replace(/[A-Za-z]+/g, m => MOIS_EN.includes(m.toLowerCase()) ? MOIS_FR[MOIS_EN.indexOf(m.toLowerCase())] : m).replace(/^(\D+) (\d{1,2})$/, "$2 $1");
// « 3-3/4 » -> 3,75
const frac = x => { const m = String(x).match(/^(\d+)(?:-(\d+)\/(\d+))?$/); return m ? +m[1] + (m[2] ? m[2] / m[3] : 0) : null; };
// Texte d'un PDF (flux compressés, opérateurs TJ) : suffit pour la première page du communiqué du DOL
async function textePdf(b) {
  const s = new TextDecoder("latin1").decode(b); const re = /<<([^>]*?)>>\s*stream\r?\n/g; let m, tout = "";
  while ((m = re.exec(s))) {
    const d = m[1], L = +((d.match(/\/Length (\d+)/) || [])[1]);
    if (!L || !/FlateDecode/.test(d) || /Subtype|Length1|ObjStm|XRef|BitsPer|DecodeParms|\/S \d/.test(d)) continue;
    const st = m.index + m[0].length; if (st + L > b.length) break;
    try { tout += new TextDecoder("latin1").decode(await new Response(new Blob([b.slice(st, st + L)]).stream().pipeThrough(new DecompressionStream("deflate"))).arrayBuffer()); } catch (x) {}
    if (/advance figure/i.test(tout) && /insured unemployment during/i.test(tout)) break;
  }
  return [...tout.matchAll(/\[((?:\\.|[^\]\\])*)\]\s*TJ/g)].map(x => [...x[1].matchAll(/\(((?:\\.|[^)\\])*)\)/g)].map(y => y[1]).join("")).join("").replace(/\\(.)/g, "$1").replace(/\s+/g, " ");
}
const MOIS_FR = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
async function lireOfficiel(env, sp, t) {
  const jour = nyJour(t);
  if (sp.groupe.startsWith("bea")) {
    // API du BEA (clé gratuite). Le chiffre n'est gardé que si la table a été révisée ce jour-là (notes « Last Revised »),
    // sinon, pour le PIB, si le trimestre attendu est présent et, pour le PCE, si le mois attendu est présent.
    const [y, m] = jour.split("-").map(Number);
    const r = await fetch(`https://apps.bea.gov/api/data?UserID=${env.BEA_KEY}&method=GetData&datasetname=NIPA&TableName=${sp.table}&Frequency=${sp.freq}&Year=${y - 1},${y}&ResultFormat=JSON`, { headers: { "User-Agent": UA } });
    if (!r.ok) throw new Error("BEA " + r.status);
    const res = ((await r.json()).BEAAPI || {}).Results || {};
    if (res.Error || !res.Data) throw new Error("BEA : " + JSON.stringify(res.Error || "pas de données").slice(0, 160));
    const notes = JSON.stringify(res.Notes || "");
    const dates = [...notes.matchAll(/(January|February|March|April|May|June|July|August|September|October|November|December) (\d{1,2}), (\d{4})/g)]
      .map(x => x[3] + "-" + String(MOIS_EN.indexOf(x[1].toLowerCase()) + 1).padStart(2, "0") + "-" + x[2].padStart(2, "0"));
    const serie = re => { const o = {}; for (const d of res.Data) if (re.test(d.LineDescription || "") && !o[d.TimePeriod]) o[d.TimePeriod] = parseFloat(String(d.DataValue).replace(/,/g, "")); return o; };
    if (sp.quoi === "pib") {
      const g = serie(/^Gross domestic product/i), per = Object.keys(g).sort(), der = per[per.length - 1];
      const attendu = (m <= 3 ? (y - 1) + "Q4" : y + "Q" + Math.floor((m - 1) / 3));
      if (!der || (dates.length ? !dates.includes(jour) : der !== attendu)) return null;
      const q = der.slice(-1);
      return { bea: { quoi: "pib", v: g[der], prev: g[per[per.length - 2]] }, ref: q + (q === "1" ? "er" : "e") + " trimestre " + der.slice(0, 4) };
    }
    const a = serie(/^Personal consumption expenditures(?! excluding)/i), c = serie(/excluding food and energy/i), per = Object.keys(a).sort(), der = per[per.length - 1];
    const mAtt = m === 1 ? (y - 1) + "M12" : y + "M" + String(m - 1).padStart(2, "0");
    if (!der || (dates.length ? !dates.includes(jour) : der !== mAtt)) return null;
    const dec = (p, n) => { let [yy, mm] = p.split("M").map(Number); mm -= n; while (mm < 1) { mm += 12; yy--; } return yy + "M" + String(mm).padStart(2, "0"); };
    const ch = (s2, n) => s2[der] != null && s2[dec(der, n)] != null ? Math.round((s2[der] / s2[dec(der, n)] - 1) * 1000) / 10 : null;
    return { bea: { quoi: "pce", aM: ch(a, 1), aA: ch(a, 12), cM: ch(c, 1), cA: ch(c, 12) }, ref: MOIS_FR[+der.slice(5) - 1] + " " + der.slice(0, 4) };
  }
  if (sp.groupe === "dolClaims") {
    // Communiqué du jeudi (PDF), mis en ligne à 8h30:00 heure de New York pile ; la première page suffit (60 Ko)
    const r = await fetch("https://www.dol.gov/ui/data.pdf?t=" + Date.now(), { headers: { "User-Agent": UA, Range: "bytes=0-60000" } });
    if (!r.ok) throw new Error("DOL " + r.status);
    if (!(Date.parse(r.headers.get("last-modified") || "") >= t - 10 * 60000)) { try { await r.body.cancel(); } catch (x) {} return null; }
    const txt = await textePdf(new Uint8Array(await r.arrayBuffer()));
    const g = txt.match(/week ending (\w+ \d+), the advance figure for seasonally adjusted initial claims was ([\d,]+), (?:an? (increase|decrease) of ([\d,]+)|unchanged) from the previous week's (?:revised|unrevised) level\. (?:The previous week's level was (?:revised (?:up|down) by [\d,]+ from [\d,]+ to ([\d,]+)|unrevised at ([\d,]+)))?/i);
    if (!g) return null;
    const k = x => x ? +x.replace(/,/g, "") / 1000 : null;
    const moy = txt.match(/initial claims[^.]*?\. [^.]*?\. The 4-week moving average was ([\d,]+)/i);
    const cont = txt.match(/insured unemployment during the week ending (\w+ \d+) was ([\d,]+)/i);
    return { claims: { init: k(g[2]), prev: k(g[5] || g[6]), moy4: moy ? k(moy[1]) : null, cont: cont ? k(cont[2]) : null, semCont: cont && enFr(cont[1]) }, ref: enFr(g[1]) };
  }
  if (sp.groupe === "census") {
    const r = await fetch("https://www.census.gov/economic-indicators/?t=" + Date.now(), { headers: { "User-Agent": UA, "Cache-Control": "no-cache" } });
    if (!r.ok) throw new Error("Census " + r.status);
    const h = await r.text(), out = {};
    for (const m of h.matchAll(/"[A-Z0-9_]+":(\{"import_file"[^{}]*\})/g)) {
      try {
        const o = JSON.parse(m[1]); const d = String(o.relDate || "").toLowerCase().match(/([a-z]+) (\d+)\w*, (\d{4})/);
        if (!d || MOIS_EN.indexOf(d[1]) < 0) continue;
        if (d[3] + "-" + String(MOIS_EN.indexOf(d[1]) + 1).padStart(2, "0") + "-" + d[2].padStart(2, "0") !== jour) continue;   // publié ce jour-là seulement
        out[o.brTitle || o.programAnnotation] = o;
      } catch (x) {}
    }
    const cle = Object.keys(out).find(x => sp.titre.test(x));
    if (cle) out[cle].statPeriod = enFr(out[cle].statPeriod);
    return cle ? { census: out[cle], ref: out[cle].statPeriod } : null;
  }
  if (sp.groupe === "fed") {
    // Communiqué du FOMC : adresse fixe selon la date (absente avant 14h00 heure de New York)
    const r = await fetch("https://www.federalreserve.gov/newsevents/pressreleases/monetary" + jour.replace(/-/g, "") + "a.htm", { headers: { "User-Agent": UA } });
    if (r.status === 404) return null;
    if (!r.ok) throw new Error("Fed " + r.status);
    const h = (await r.text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const m = h.match(/target range for the federal funds rate(?: by [^.]{0,40}? points?)? (?:at|to) (\d+(?:-\d\/\d)?) to (\d+(?:-\d\/\d)?) percent/i);
    if (!m) return null;
    const vote = h.match(/by a (\d+\s*[-–]\s*\d+) vote/i);
    return { fed: { bas: frac(m[1]), haut: frac(m[2]), vote: vote && vote[1].replace(/\s/g, "") }, ref: jour };
  }
  if (sp.groupe === "bce") {
    const r = await fetch("https://www.ecb.europa.eu/rss/press.html", { headers: { "User-Agent": UA } });
    if (!r.ok) throw new Error("BCE " + r.status);
    const id = "ecb.mp" + new Date(t).toLocaleDateString("en-CA", { timeZone: "Europe/Paris" }).slice(2).replace(/-/g, "");
    const l = ((await r.text()).match(new RegExp("<link>([^<]*" + id.replace(".", "\\.") + "[^<]*)</link>")) || [])[1];
    if (!l) return null;
    const r2 = await fetch(l.replace("europa.eu//", "europa.eu/"), { headers: { "User-Agent": UA } });
    if (!r2.ok) throw new Error("BCE " + r2.status);
    const h = (await r2.text()).replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");
    const i = h.search(/deposit facility, the main refinancing operations and the marginal lending facility/i);
    if (i < 0) return null;
    const v = [...h.slice(i, i + 400).matchAll(/(-?\d+[.,]\d+)\s?%/g)].map(x => parseFloat(x[1].replace(",", ".")));
    if (v.length < 3) return null;
    return { bce: { depot: v[0], mro: v[1], mlf: v[2] }, ref: jour };
  }
  if (sp.groupe.startsWith("bls")) {
    // mois attendu : le mois qui précède celui de l'annonce (heure de New York)
    const [y, m] = nyJour(t).split("-").map(Number);
    const ref = m === 1 ? { y: y - 1, m: 12 } : { y, m: m - 1 };
    const corps = { seriesid: sp.series, startyear: String(ref.y - 1), endyear: String(ref.y) };
    if (env.BLS_KEY) corps.registrationkey = env.BLS_KEY;
    const r = await fetch("https://api.bls.gov/publicAPI/" + (env.BLS_KEY ? "v2" : "v1") + "/timeseries/data/", {
      method: "POST", headers: { "Content-Type": "application/json", "User-Agent": UA }, body: JSON.stringify(corps) });
    if (!r.ok) throw new Error("BLS " + r.status);
    const j = await r.json();
    if (j.status !== "REQUEST_SUCCEEDED") throw new Error("BLS : " + [].concat(j.message || []).join(" ").slice(0, 160));
    const series = {};
    for (const x of (j.Results && j.Results.series) || []) {
      const pts = {};
      for (const d of x.data || []) if (/^M(0[1-9]|1[0-2])$/.test(d.period) && d.value !== "-") pts[d.year + "-" + d.period.slice(1)] = parseFloat(d.value);
      series[x.seriesID] = pts;
    }
    const cle = ref.y + "-" + String(ref.m).padStart(2, "0");
    if (!sp.series.every(id => series[id] && series[id][cle] != null)) return null;   // pas encore publié
    return { series, ref: cle, mois: MOIS_FR[ref.m - 1] };
  }
  // Eurostat : chômage de la zone euro (EA21 depuis l'entrée de la Bulgarie, sinon EA20)
  for (const geo of ["EA21", "EA20"]) {
    const r = await fetch("https://ec.europa.eu/eurostat/api/dissemination/statistics/1.0/data/une_rt_m?geo=" + geo + "&s_adj=SA&age=TOTAL&sex=T&unit=PC_ACT&lastTimePeriod=2", { headers: { "User-Agent": UA } });
    if (!r.ok) throw new Error("Eurostat " + r.status);
    const j = await r.json();
    const temps = Object.entries(((j.dimension || {}).time || {}).category ? j.dimension.time.category.index : {}).sort((a, b) => a[1] - b[1]).map(x => x[0]);
    const v = j.value || {};
    if (v[1] == null || temps.length < 2) continue;
    // donnée fraîche seulement : mise à jour de la base après l'heure de l'annonce (moins 10 min)
    if (!(Date.parse(j.updated) >= t - 10 * 60000)) return null;
    const [yy, mm] = temps[1].split("-").map(Number);
    return { eurostat: { dernier: v[1], precedent: v[0] }, ref: temps[1], mois: MOIS_FR[mm - 1] };
  }
  return null;
}
const pc = (v, d = 1) => v.toFixed(d).replace(".", ",") + " %";
const sg = (v, d = 1) => (v > 0 ? "+" : "") + v.toFixed(d).replace(".", ",");
function chiffresOfficiels(sp, d) {
  if (!d) return null;
  const figs = [];
  if (d.bea && d.bea.quoi === "pib") {
    figs.push({ label: "Croissance du PIB américain en rythme annualisé (" + d.ref + ")", v: d.bea.v, txt: pc(d.bea.v), prev: d.bea.prev != null ? pc(d.bea.prev) : null, unite: "%", tol: 0.11, tv: /^gdp growth rate qoq/i });
    return { nom: sp.nom, figs };
  }
  if (d.bea && d.bea.quoi === "pce") {
    const b = d.bea;
    if (b.cM != null) figs.push({ label: "Prix PCE hors énergie et alimentation sur un mois (" + d.ref + ")", v: b.cM, txt: sg(b.cM) + " %", unite: "%", tol: 0.11, tv: /^core pce price index mom/i });
    if (b.cA != null) figs.push({ label: "Prix PCE hors énergie et alimentation sur un an", v: b.cA, txt: pc(b.cA), unite: "%", tol: 0.11, tv: /^core pce price index yoy/i });
    if (b.aA != null) figs.push({ label: "Prix PCE sur un an", v: b.aA, txt: pc(b.aA), unite: "%", tol: 0.11, tv: /^pce price index yoy/i });
    if (b.aM != null) figs.push({ label: "Prix PCE sur un mois", v: b.aM, txt: sg(b.aM) + " %", unite: "%", tol: 0.11, tv: /^pce price index mom/i });
    return figs.length ? { nom: sp.nom, figs } : null;
  }
  if (d.claims) {
    const c = d.claims, ki = x => Math.round(x * 1000).toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ");
    figs.push({ label: "Inscriptions hebdomadaires au chômage (semaine au " + d.ref + ")", v: c.init, txt: ki(c.init), prev: c.prev != null ? ki(c.prev) + ", révisé" : null, unite: "K", tol: 1.5, tv: /^initial jobless claims$/i });
    if (c.moy4 != null) figs.push({ label: "Moyenne sur 4 semaines", v: c.moy4, txt: ki(c.moy4), unite: "K", tol: 1.5, tv: /jobless claims 4.week/i });
    if (c.cont != null) figs.push({ label: "Inscriptions continues (semaine au " + c.semCont + ")", v: c.cont, txt: ki(c.cont), unite: "K", tol: 10, tv: JAMAIS });
    return { nom: sp.nom, figs };
  }
  if (d.census) {
    const o = d.census, ch = num(o.change), val = num(o.value), prev = num(o.brPrevVal);
    if (sp.pct && ch != null) figs.push({ label: sp.label + " (" + o.statPeriod + ")", v: ch, txt: sg(ch) + " %", prev: prev != null ? sg(prev) + " %" + (o.brPrevValRevised === "true" ? ", révisé" : "") : null, unite: "%", tol: 0.11, tv: sp.tv });
    else if (sp.unites && val != null) { const x = val >= 1e5 ? val : val * 1000; figs.push({ label: sp.label + " (" + o.statPeriod + ")", v: x / 1e6, txt: Math.round(x / 1000).toLocaleString("fr-FR").replace(/[\u202f\u00a0]/g, " ") + " K", prev: ch != null ? "variation " + sg(ch) + " % sur un mois" : null, unite: "M", tol: 0.02, tv: sp.tv }); }
    else if (sp.milliards && val != null) figs.push({ label: sp.label + " (" + o.statPeriod + ")", v: -val, txt: String(val).replace(".", ",") + " Md$", prev: ch != null ? "variation " + sg(ch) + " % sur un mois" : null, unite: "B", tol: 0.2, tv: sp.tv });
    return figs.length ? { nom: sp.nom, figs } : null;
  }
  if (d.fed) {
    const f = d.fed;
    figs.push({ label: "Taux directeur de la Fed, fourchette", v: f.haut, txt: pc(f.bas, 2) + " à " + pc(f.haut, 2) + (f.vote ? " (vote " + f.vote + ")" : ""), unite: "%", tol: 0.01, tv: /^fed interest rate decision/i });
    return { nom: sp.nom, figs };
  }
  if (d.bce) {
    const b = d.bce;
    figs.push({ label: "Taux de dépôt de la BCE", v: b.depot, txt: pc(b.depot, 2), unite: "%", tol: 0.01, tv: /deposit facility rate/i });
    figs.push({ label: "Taux de refinancement principal", v: b.mro, txt: pc(b.mro, 2), unite: "%", tol: 0.01, tv: /^ecb interest rate decision|main refinancing/i });
    figs.push({ label: "Taux de prêt marginal", v: b.mlf, txt: pc(b.mlf, 2), unite: "%", tol: 0.01, tv: /marginal lending/i });
    return { nom: sp.nom, figs };
  }
  if (d.eurostat) {
    figs.push({ label: "Taux de chômage zone euro (" + d.mois + ")", v: d.eurostat.dernier, txt: pc(d.eurostat.dernier), prev: pc(d.eurostat.precedent), unite: "%", tol: 0.051, tv: /unemployment rate/i });
    return { nom: "Eurostat", figs };
  }
  const S = d.series, ref = d.ref;
  const decal = (cle, n) => { let [y, m] = cle.split("-").map(Number); m -= n; while (m < 1) { m += 12; y--; } return y + "-" + String(m).padStart(2, "0"); };
  const v = (id, n = 0) => S[id] && S[id][decal(ref, n)];
  const var1 = (id, n = 0) => v(id, n) != null && v(id, n + 1) != null ? (v(id, n) / v(id, n + 1) - 1) * 100 : null;
  const var12 = id => v(id) != null && v(id, 12) != null ? (v(id) / v(id, 12) - 1) * 100 : null;
  const r1 = x => Math.round(x * 10) / 10;
  if (sp.quoi === "emploi" || sp.quoi === "chomage") {
    const nfp = v("CES0000000001") - v("CES0000000001", 1), nfp0 = v("CES0000000001", 1) - v("CES0000000001", 2);
    const ch = v("LNS14000000"), ch0 = v("LNS14000000", 1), ahe = var1("CES0500000003"), ahe0 = var1("CES0500000003", 1);
    const fN = { label: "Créations d'emplois non agricoles (" + d.mois + ")", v: nfp, txt: sg(nfp, 0) + " K", prev: nfp0 != null && !isNaN(nfp0) ? sg(nfp0, 0) + " K, révisé" : null, unite: "K", tol: 1.5, tv: /non farm payrolls$/i };
    const fC = { label: "Taux de chômage", v: ch, txt: pc(ch), prev: ch0 != null ? pc(ch0) : null, unite: "%", tol: 0.051, tv: /^unemployment rate$/i };
    const fA = ahe != null ? { label: "Salaire horaire moyen sur un mois", v: r1(ahe), txt: sg(r1(ahe)) + " %", prev: ahe0 != null ? sg(r1(ahe0)) + " %" : null, unite: "%", tol: 0.11, tv: /average hourly earnings mom/i } : null;
    if (sp.quoi === "emploi") figs.push(fN, fC); else figs.push(fC, fN);
    if (fA) figs.push(fA);
  } else if (sp.quoi === "cpi") {
    const m = var1("CUSR0000SA0"), a = var12("CUUR0000SA0"), cm = var1("CUSR0000SA0L1E"), ca = var12("CUUR0000SA0L1E");
    if (a != null) figs.push({ label: "Inflation sur un an (" + d.mois + ")", v: r1(a), txt: pc(r1(a)), unite: "%", tol: 0.11, tv: /^inflation rate yoy/i });
    if (m != null) figs.push({ label: "Inflation sur un mois", v: r1(m), txt: sg(r1(m)) + " %", unite: "%", tol: 0.11, tv: /^inflation rate mom/i });
    if (ca != null) figs.push({ label: "Inflation sous-jacente sur un an (hors énergie et alimentation)", v: r1(ca), txt: pc(r1(ca)), unite: "%", tol: 0.11, tv: /^core inflation rate yoy/i });
    if (cm != null) figs.push({ label: "Inflation sous-jacente sur un mois", v: r1(cm), txt: sg(r1(cm)) + " %", unite: "%", tol: 0.11, tv: /^core inflation rate mom/i });
  } else if (sp.quoi === "ppi") {
    const m = var1("WPSFD4");
    if (m != null) figs.push({ label: "Prix à la production sur un mois (" + d.mois + ")", v: r1(m), txt: sg(r1(m)) + " %", unite: "%", tol: 0.11, tv: /^ppi mom/i });
  }
  return figs.length ? { nom: "BLS", figs } : null;
}
function lecture(e, sens) {
  const base = sens === "haut" ? e.siPlusHaut : sens === "bas" ? e.siPlusBas : null;
  if (sens === "conforme") return "Conforme aux attentes : pas de surprise sur le chiffre principal, le marché regarde alors les détails et les autres données du jour. Analyse détaillée plus tard dans la journée.";
  if (base) return base + " (Lecture préparée ce matin pour ce cas ; l'analyse écrite à partir du chiffre suit en général dans la minute.)";
  if (sens === "haut" || sens === "bas") return "Plus " + (sens === "haut" ? "haut" : "bas") + " que prévu : la lecture préparée pour ce cas est dans le scénario de la carte. Analyse détaillée plus tard dans la journée.";
  return "Pas d'attendu publié pour comparer. Analyse détaillée plus tard dans la journée.";
}

// ---------- Résultats d'entreprise : Finnhub (clé gratuite) ----------
async function resultatsEntreprise(env, e, doc, now) {
  const tick = ((doc.resultats || []).map(r => r.ticker).filter(Boolean).find(t => new RegExp("\\b" + t.replace(".", "\\.") + "\\b").test(e.nom || ""))) || ((e.nom || "").match(/\b[A-Z]{2,5}\b/) || [])[0];
  if (!tick) return null;
  const d = new Date(evAt(e, now)).toISOString().slice(0, 10), d0 = new Date(evAt(e, now) - 2 * 864e5).toISOString().slice(0, 10), d1 = new Date(evAt(e, now) + 864e5).toISOString().slice(0, 10);
  let x = null;
  if (env.FINNHUB_KEY) {
    try {
      const r = await fetch(`https://finnhub.io/api/v1/calendar/earnings?symbol=${encodeURIComponent(tick)}&from=${d0}&to=${d1}&token=${env.FINNHUB_KEY}`);
      if (r.ok) x = ((await r.json()).earningsCalendar || []).find(z => z.epsActual != null) || null;
    } catch (err) {}
  }
  // 2e source : tableau « earnings surprise » de Nasdaq (BPA publié et consensus), ligne datée du jour de l'annonce (heure de New York)
  let nq = null;
  try {
    const r2 = await fetch("https://api.nasdaq.com/api/company/" + encodeURIComponent(tick) + "/earnings-surprise",
      { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" } });
    if (r2.ok) {
      const rows = ((((await r2.json()).data || {}).earningsSurpriseTable) || {}).rows || [];
      const [y, m, dd] = nyJour(evAt(e, now)).split("-").map(Number);
      const ok = d => { const [mm, j, yy] = String(d || "").split("/").map(Number); return yy === y && mm === m && Math.abs(j - dd) <= 1; };
      const z = rows.find(q => ok(q.dateReported) && q.eps != null && q.eps !== "");
      if (z) nq = { eps: num(z.eps), est: num(z.consensusForecast) };
    }
  } catch (err) {}
  // 9 déc. 2026 (AVGO, 3/3) : communiqué déposé à la SEC à 22:17, mais ni Finnhub ni Nasdaq n'avaient le chiffre : la carte est
  // restée sans résultat ni analyse. Ces agrégateurs se mettent à jour des heures après. On lit donc d'abord le communiqué officiel
  // (pièce 99.1 du 8-K, rangée dans le journal par le veilleur GitHub, que la SEC laisse passer).
  if (!x && !nq) return await chiffresCommunique(env, e, tick, now);
  if (!x) {
    const valeur = `${tick} : BPA ${String(nq.eps).replace(".", ",")} $` + (nq.est != null ? ` (attendu ${String(nq.est).replace(".", ",")} $)` : "");
    let sens = null; if (nq.est != null) { const dd2 = nq.eps - nq.est; sens = Math.abs(dd2) <= Math.abs(nq.est) * 0.01 ? "conforme" : dd2 > 0 ? "haut" : "bas"; }
    return { valeur, sens, lecture: lecture(e, sens), source: "Nasdaq (non recoupé, chiffre d'affaires non disponible)" };
  }
  const md = v => v == null ? null : (v / 1e9).toFixed(2).replace(".", ",") + " Md$";
  const valeur = `${tick} : BPA ${String(x.epsActual).replace(".", ",")} $` + (x.epsEstimate != null ? ` (attendu ${String(x.epsEstimate).replace(".", ",")} $)` : "") + (x.revenueActual != null ? `, CA ${md(x.revenueActual)}` + (x.revenueEstimate != null ? ` (attendu ${md(x.revenueEstimate)})` : "") : "");
  let sens = null;
  if (x.epsEstimate != null) { const dd = x.epsActual - x.epsEstimate; sens = Math.abs(dd) <= Math.abs(x.epsEstimate) * 0.01 ? "conforme" : dd > 0 ? "haut" : "bas"; }
  let source = "Finnhub", divergence = false;
  if (nq && nq.eps != null) { if (Math.abs(nq.eps - x.epsActual) <= Math.max(0.02, Math.abs(x.epsActual) * 0.03)) source += ", BPA confirmé par Nasdaq"; else { divergence = true; source += " ; Nasdaq indique un BPA de " + nq.eps + " $ : sources en désaccord, à vérifier"; } }
  else source += " (non recoupé)";
  return { valeur, sens, lecture: divergence ? "Les deux sources ne donnent pas le même chiffre : prudence, l'analyse attend une vérification." : lecture(e, sens), source, divergence };
}

// Chiffres d'un communiqué de résultats (8-K rubrique 2.02, pièce 99.1) : lus par une IA gratuite, puis CHAQUE chiffre est vérifié
// mot à mot dans le texte officiel (preuve recopiée) ; rien n'est écrit si une preuve manque. Un essai toutes les 4 min au plus.
const CQ = {};
const CQ_SYS = "Tu lis le communiqué officiel de résultats trimestriels d'une société cotée (texte brut, tableaux aplatis). Extrais les chiffres du trimestre qui vient de se terminer (pas de l'exercice entier, pas de l'an passé, pas des prévisions). " +
  "Réponds uniquement par un objet JSON {\"periode\": \"trimestre tel qu'écrit\", \"ca\": nombre ou null, \"caUnite\": \"millions\" ou \"milliards\", \"caPreuve\": \"extrait exact du texte contenant ce chiffre\", " +
  "\"bpaAjuste\": nombre ou null, \"bpaAjustePreuve\": \"extrait exact\", \"bpaGaap\": nombre ou null, \"bpaGaapPreuve\": \"extrait exact\", \"devise\": \"USD\" ou autre, \"prevision\": \"la prévision de chiffre d'affaires du prochain trimestre en une courte phrase française, ou chaîne vide\", \"prevPreuve\": \"extrait exact\"}. " +
  "ca = chiffre d'affaires total (revenue, net revenue, total revenues). bpaAjuste = bénéfice par action dilué ajusté (non-GAAP, adjusted) ; bpaGaap = bénéfice par action dilué GAAP. " +
  "Chaque preuve est un passage COPIÉ À L'IDENTIQUE du texte (20 à 160 caractères) où le nombre apparaît tel quel. Si un chiffre n'est pas clairement écrit, mets null : n'en déduis ni n'en calcules aucun.";
function cqPreuve(T, preuve, v) {
  if (v == null) return true;
  const n = s => String(s || "").replace(/\s+/g, " ").trim().toLowerCase();
  const p = n(preuve); if (p.length < 8 || !n(T).includes(p)) return false;
  const c = String(v), a = Math.abs(v);
  // le nombre doit figurer dans la preuve, avec ou sans séparateur de milliers
  return p.replace(/,(?=\d{3})/g, "").includes(String(a)) || p.replace(/,(?=\d{3})/g, "").includes(a.toFixed(2)) || p.includes(c);
}
async function chiffresCommunique(env, e, tick, now, t0 = evAt(e, now)) {
  if (!t0 || !env.GH_TOKEN) return null;
  const jour = parisJour(t0);
  NREQ++; const { v: J } = await lireJson(env, "data/journal/" + jour + ".json").catch(() => ({ v: null }));
  const E = J && (J.evenements || []);
  if (!E) return null;
  const S = E.filter(x => String(x.id).startsWith("sec:") && x.type === "resultats" && (x.tickers || []).includes(tick) && x.donnees && x.donnees.communique
    && Date.parse(x.quand) > t0 - 14 * 36e5).pop();
  if (!S) return null;
  const acc = S.donnees.accession || S.id;
  if (CQ[acc] && (CQ[acc].r || Date.now() - CQ[acc].at < 4 * 60000)) return CQ[acc].r || null;
  CQ[acc] = { at: Date.now(), r: null };
  const T = S.donnees.communique;
  NREQ++; const { v: P0 } = await lireJson(env, AN_CPT).catch(() => ({ v: null }));
  const P = Object.assign({ pause: {} }, P0 || {}); P.pause = P.pause || {};
  const log = [], got = await anEssayer(env, P, [], CQ_SYS, JSON.stringify({ societe: tick, communique: T }), log, new Set());
  CQ[acc].log = log.slice(-4);
  if (!got || !got.o) return null;
  const o = got.o, ok = cqPreuve(T, o.caPreuve, o.ca) && cqPreuve(T, o.bpaAjustePreuve, o.bpaAjuste) && cqPreuve(T, o.bpaGaapPreuve, o.bpaGaap);
  if (!ok || (o.ca == null && o.bpaAjuste == null && o.bpaGaap == null)) { CQ[acc].rejet = "preuve absente du texte : " + JSON.stringify(o).slice(0, 300); return null; }
  const cal = E.find(x => x.id === "cal:res:" + tick || (String(x.id).startsWith("cal:res:" + tick + ":")));
  const att = num(cal && cal.donnees && cal.donnees.bpaAttendu);
  const fr = v => String(v).replace(".", ",");
  const dev = o.devise && o.devise !== "USD" ? " " + o.devise : " $";
  // unité : le modèle écrit « milliards », « billion », « millions »… (AVGO : « CA 0,04 Md$ » le 9 déc.) ; à défaut, ordre de grandeur
  const caMd = o.ca == null ? null : /bil|milliard|md/i.test(o.caUnite || "") ? o.ca : /mil/i.test(o.caUnite || "") ? o.ca / 1000 : o.ca >= 1000 ? o.ca / 1000 : o.ca;
  const bpa = o.bpaAjuste != null ? o.bpaAjuste : o.bpaGaap;
  let valeur = tick + " : BPA " + (o.bpaAjuste != null ? "ajusté " : "") + (bpa != null ? fr(bpa) + dev : "non lu");
  if (o.bpaAjuste != null && att != null) valeur += " (attendu " + fr(att) + " $)";
  if (o.bpaAjuste != null && o.bpaGaap != null) valeur += ", BPA comptable " + fr(o.bpaGaap) + dev;
  if (caMd != null) valeur += ", CA " + fr(caMd.toFixed(2)) + " Md" + (dev.trim() === "$" ? "$" : dev);
  { const pv = String(o.prevPreuve || ""), nb = String(o.prevision || "").match(/\d+(?:[.,]\d+)?/g) || [];
    if (o.prevision && cqPreuve(T, pv, 0) !== false && pv.length >= 8 && nb.every(n => pv.replace(/,(?=\d{3})/g, "").includes(n.replace(",", ".")) || pv.includes(n))) valeur += ". Prévision : " + String(o.prevision).slice(0, 160); }
  let sens = null;
  if (o.bpaAjuste != null && att != null) { const dd = o.bpaAjuste - att; sens = Math.abs(dd) <= Math.abs(att) * 0.01 ? "conforme" : dd > 0 ? "haut" : "bas"; }
  const r = { valeur, sens, lecture: lecture(e, sens), source: "Communiqué officiel déposé à la SEC (8-K) ; chiffres lus par IA et vérifiés mot à mot dans le texte", communique: T.slice(0, 3500) };
  CQ[acc].r = r;
  return r;
}

// ---------- Événements sans chiffre de la watchlist (audition, conférence, journée investisseurs, salon, discours) ----------
// 7 déc. 2026 : la journée investisseurs de LLY (15h) n'a rien affiché avant 16h15, puis une seule lecture, figée, qui ne parlait
// pas de l'événement (les dépêches le couvrant sont arrivées plus tard). Désormais :
//  - suivi dès le début, toutes les 5 min pendant 1 h 30 puis toutes les 10 min, jusqu'à 6 h après (7 h pour un événement sans heure) ;
//  - un résultat « en cours » (provisoire) s'affiche dès la 1re dépêche et se met à jour quand de nouvelles arrivent ;
//  - 7 sources de dépêches : Finnhub, recherche Yahoo, flux RSS Yahoo Finance, Nasdaq.com (articles et communiqués), Google Actualités puis Bing Actualités (nom de la société, sans clé),
//    chaque dépêche marquée « sur l'événement » si elle cite les mots de l'événement (Innovation Day, investor day, hearing...),
//    et celles-là sont gardées même parues jusqu'à 12 h avant le début (le communiqué de LLY était sorti 40 min avant) ;
//  - analyse Claude dès que l'événement est couvert (2 dépêches qui en parlent dès 20 min, ou 1 dépêche dès 1 h), puis une
//    mise à jour seulement si au moins 2 nouvelles dépêches sur l'événement arrivent (après 2 h 30) : 2 appels au plus (environ 1 centime chacun) ;
//  - à la fin du suivi, le résultat devient définitif ; sans aucune dépêche, il le dit (champ vide) et l'appli l'affiche en orange.
const entites = s => String(s || "").replace(/<!\[CDATA\[|\]\]>/g, "").replace(/<[^>]+>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n)).replace(/\s+/g, " ").trim();
function lireRss(xml) {
  const out = [];
  for (const m of String(xml).matchAll(/<item\b[\s\S]*?<\/item>/g)) {
    const it = m[0], g = re => { const x = it.match(re); return x ? entites(x[1]) : ""; };
    out.push({ titre: g(/<title[^>]*>([\s\S]*?)<\/title>/), resume: g(/<description[^>]*>([\s\S]*?)<\/description>/), quand: Date.parse(g(/<pubDate[^>]*>([\s\S]*?)<\/pubDate>/)), source: g(/<source[^>]*>([\s\S]*?)<\/source>/), lien: g(/<link[^>]*>([\s\S]*?)<\/link>/) });
  }
  return out;
}
const nomCourt = n => { let s = String(n || "").trim(), k = 0; while (k++ < 4) { const t = s.replace(/[,.]?\s+(and Company|& Co\.?|Incorporated|Inc\.?|Corporation|Corp\.?|Company|Co\.?|Ltd\.?|Limited|plc|PLC|N\.V\.|S\.A\.|SE|AG|Holdings?|Group)\s*$/i, "").trim(); if (t === s) break; s = t; } return s; };
// Mots qui disent qu'une dépêche parle bien de l'événement (titres en anglais)
function motsCles(e) {
  const n = String(e.nom || "").replace(/^\s*[A-Z][A-Z0-9.\-]*\s*:\s*/, ""), m = [];
  for (const x of n.match(/\(([^)]{3,40})\)/g) || []) m.push(x.slice(1, -1).replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const T = [[/investisseur|investor|innovation|capital markets|analyst/i, "investor day|investor event|investor meeting|innovation day|capital markets day|analyst day|long-term (?:outlook|target|guidance)|20[3-4]\\d (?:target|outlook|goal)|financial targets|new targets"],
    [/audition|commission|s[ée]nat|chambre|congr[èe]s|parlement/i, "hearing|testif|testimony|congress|senate|house|committee|lawmakers|senators|capitol"],
    [/conf[ée]rence|keynote|salon|pr[ée]sentation|discours|intervention|sommet/i, "conference|keynote|presentation|presents|unveil|remarks|speech|fireside|summit|says"],
    [/assembl[ée]e|actionnaires|vote/i, "shareholder|annual meeting|vote|proxy"],
    [/rachat|dividende/i, "buyback|repurchase|dividend"],
    [/essai|fda|autorisation|approbation|clinique|m[ée]dicament/i, "fda|approval|approves|trial|data|phase"],
    [/lancement|produit|sortie/i, "launch|unveil|release|debut"]];
  for (const [re, x] of T) if (re.test(n)) m.push(x);
  return m.length ? new RegExp("\\b(?:" + m.join("|") + ")", "i") : null;
}
// Mots anglais simples pour une recherche ciblée sur l'événement (Bing, GDELT, réseaux) : « hearing OR testimony OR lawmakers »
function motsEn(e) {
  const n = String(e.nom || "").replace(/^\s*[A-Z][A-Z0-9.\-]*\s*:\s*/, "");
  const T = [[/investisseur|investor|innovation|capital markets|analyst/i, ["investor day", "outlook", "targets"]], [/audition|commission|s[ée]nat|chambre|congr[èe]s|parlement/i, ["hearing", "testimony", "lawmakers", "committee"]],
    [/conf[ée]rence|keynote|salon|pr[ée]sentation|discours|intervention|sommet/i, ["keynote", "conference", "remarks"]], [/assembl[ée]e|actionnaires|vote/i, ["shareholder meeting", "vote"]],
    [/essai|fda|autorisation|approbation|clinique|m[ée]dicament/i, ["FDA", "trial", "approval"]], [/lancement|produit|sortie/i, ["launch", "unveils"]]];
  const f = T.find(([re]) => re.test(n));
  return f ? f[1] : [];
}
// Contenu d'un article (paragraphes qui parlent de l'événement ou de la société), pour que l'analyse lise plus que les titres
const lienBing = u => { try { const x = new URL(u); return /bing\.com$/.test(x.hostname) && x.searchParams.get("url") ? x.searchParams.get("url") : u; } catch (e) { return u; } };
async function lireArticle(url, mots, nom, tick) {
  if (!url || /news\.google\.com/.test(url)) return { erreur: "lien illisible" };
  NREQ++;
  const c = new AbortController(), to = setTimeout(() => c.abort(), 7000);
  try {
    const r = await fetch(url, { headers: { "User-Agent": UA, Accept: "text/html,application/xhtml+xml", "Accept-Language": "en-US,en;q=0.9" }, redirect: "follow", signal: c.signal });
    if (!r.ok) return { erreur: "HTTP " + r.status };
    const h = (await r.text()).slice(0, 800000).replace(/<script(?![^>]*ld\+json)[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, " ");
    let P = [...h.matchAll(/<p\b[^>]*>([\s\S]*?)<\/p>/gi)].map(m => entites(m[1]));
    const ld = h.match(/"articleBody"\s*:\s*"((?:[^"\\]|\\.){200,})"/);
    if (ld && P.join(" ").length < 600) try { P = JSON.parse('"' + ld[1] + '"').split(/\n+|(?<=\.)\s{2,}/); } catch (x) {}
    P = P.map(x => x.trim()).filter(x => x.length >= 60 && !/cookie|subscribe|newsletter|sign up|all rights reserved|advertis|privacy policy|terms of (use|service)/i.test(x));
    const nomRe = new RegExp("\\b(?:" + [tick].concat(String(nom || "").split(/\s+/).filter(w => w.length >= 4)).map(w => w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("|") + ")\\b", "i");
    const garde = P.filter(x => (mots && mots.test(x)) || nomRe.test(x));
    const txt = (garde.length >= 2 ? garde : P.slice(0, 6)).join(" ").slice(0, 1500);
    return txt.length >= 120 ? { texte: txt, paragraphes: P.length } : { erreur: "contenu fermé ou vide" };
  } catch (x) { return { erreur: String(x).slice(0, 60) }; } finally { clearTimeout(to); }
}
const hashTxt = s => { let h = 0; for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) | 0; return (h >>> 0).toString(36); };
async function depeches(env, tick, t, o = {}) {
  const out = [], vu = new Set(), src = {};
  o.sources = src; o.reseaux = [];
  const ajoute = (titre, resume, quand, source, via, lien) => {
    titre = entites(titre); resume = entites(resume);
    if (via === "Google") titre = titre.replace(/\s+-\s+[^-]{2,60}$/, "");   // Google ajoute « - Éditeur » au titre
    const k = titre.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 50), pertinent = !!(o.mots && o.mots.test(titre + " " + resume));
    // une dépêche qui cite l'événement compte même parue jusqu'à 12 h avant (communiqué publié avant l'ouverture : LLY le 7 déc.)
    const nomOk = () => new RegExp("\\b(?:" + tick.replace(/[.*+?^${}()|[\]\\]/g, "\\$&") + (o.nom ? o.nom.split(/\s+/).filter(w => w.length >= 4).map(w => "|" + w.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")).join("") : "") + ")\\b", "i").test(titre + " " + resume);
    if (!titre || !isFinite(quand) || quand < t - (pertinent && nomOk() ? 12 * 36e5 : 30 * 60000) || vu.has(k)) return; vu.add(k);
    src[via] = (src[via] || 0) + 1;
    out.push({ titre: titre.slice(0, 200), resume: resume.slice(0, 240), heure: new Date(quand).toISOString().slice(11, 16) + " UTC", quand, source: source || via, pertinent, k, lien: lien || null });
  };
  // Message d'un réseau social : gardé seulement s'il cite l'événement (rumeur non vérifiée, jamais présentée comme un fait)
  const social = (texte, quand, auteur, via) => {
    texte = entites(texte); const k = texte.toLowerCase().replace(/[^a-z0-9]/g, "").slice(0, 50);
    if (!texte || !isFinite(quand) || quand < t - 2 * 36e5 || vu.has(k) || !(o.mots && o.mots.test(texte))) return; vu.add(k);
    src[via] = (src[via] || 0) + 1;
    o.reseaux.push({ texte: texte.slice(0, 280), heure: new Date(quand).toISOString().slice(11, 16) + " UTC", quand, reseau: via, auteur: String(auteur || "").slice(0, 40), k });
  };
  const essai = async (via, f) => { try { NREQ++; await f(); } catch (x) { src[via + "Erreur"] = String(x).slice(0, 80); } };
  if (env.FINNHUB_KEY) await essai("Finnhub", async () => {
    const j0 = new Date(t - 864e5).toISOString().slice(0, 10), j1 = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
    const r = await fetch(`https://finnhub.io/api/v1/company-news?symbol=${encodeURIComponent(tick)}&from=${j0}&to=${j1}&token=${env.FINNHUB_KEY}`);
    if (!r.ok) throw new Error("HTTP " + r.status);
    for (const x of (await r.json()) || []) ajoute(x.headline, x.summary, x.datetime * 1000, x.source, "Finnhub", x.url);
  });
  await essai("Yahoo", async () => {
    const r = await fetch("https://query1.finance.yahoo.com/v1/finance/search?q=" + encodeURIComponent(tick) + "&quotesCount=1&newsCount=20", { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) throw new Error("HTTP " + r.status);
    const j = await r.json(), q = (j.quotes || []).find(x => String(x.symbol).toUpperCase() === tick.toUpperCase());
    if (q && !o.nom) o.nom = nomCourt(q.longname || q.shortname);
    for (const x of j.news || []) ajoute(x.title, "", x.providerPublishTime * 1000, x.publisher, "Yahoo", x.link);
  });
  if (!o.rapide) {
    await essai("YahooRSS", async () => {
      const r = await fetch("https://feeds.finance.yahoo.com/rss/2.0/headline?s=" + encodeURIComponent(tick) + "&region=US&lang=en-US", { headers: { "User-Agent": UA, Accept: "application/rss+xml, text/xml" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      for (const x of lireRss(await r.text())) ajoute(x.titre, x.resume, x.quand, x.source || "Yahoo Finance", "YahooRSS", x.lien);
    });
    // Nasdaq.com (fil d'actualité par titre : RTTNews, Zacks, Barchart, Motley Fool...) ; heure donnée en relatif (« 2 hours ago »)
    await essai("Nasdaq", async () => {
      const r = await fetch("https://api.nasdaq.com/api/news/topic/articlebysymbol?q=" + encodeURIComponent(tick.toLowerCase() + "|stocks") + "&offset=0&limit=20",
        { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const U = { minute: 6e4, hour: 36e5, day: 864e5 };
      for (const x of (((await r.json()).data || {}).rows || [])) {
        const m = String(x.ago || "").match(/(\d+)\s+(minute|hour|day)s?\s+ago/i);
        const quand = m ? Date.now() - +m[1] * U[m[2].toLowerCase()] : Date.parse(x.created);
        ajoute(x.title, x.description, quand, x.publisher, "Nasdaq", x.url ? (/^https?:/.test(x.url) ? x.url : "https://www.nasdaq.com" + x.url) : null);
      }
    });
    // Communiqués de la société repris par Nasdaq.com (PR Newswire, Business Wire, GlobeNewswire)
    await essai("Communiqués", async () => {
      const r = await fetch("https://api.nasdaq.com/api/news/topic/press_release?q=" + encodeURIComponent("symbol:" + tick.toLowerCase() + "|assetclass:stocks") + "&limit=15&offset=0",
        { headers: { "User-Agent": UA, Accept: "application/json, text/plain, */*", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const U = { minute: 6e4, hour: 36e5, day: 864e5 };
      for (const x of (((await r.json()).data || {}).rows || [])) {
        if (!(x.related_symbols || []).some(z => String(z).split("|")[0] === tick.toLowerCase())) continue;
        const m = String(x.ago || "").match(/(\d+)\s+(minute|hour|day)s?\s+ago/i);
        ajoute(x.title, x.description, m ? Date.now() - +m[1] * U[m[2].toLowerCase()] : Date.parse(x.created), "Communiqué de la société", "Communiqués", x.url ? (/^https?:/.test(x.url) ? x.url : "https://www.nasdaq.com" + x.url) : null);
      }
    });
    // Recherche par le nom de la société : Google Actualités, sinon Bing Actualités (les deux sans clé)
    const q = o.nom ? '"' + o.nom + '"' : tick + " stock";
    await essai("Google", async () => {
      const r = await fetch("https://news.google.com/rss/search?q=" + encodeURIComponent(q + " when:1d") + "&hl=en-US&gl=US&ceid=US:en", { headers: { "User-Agent": UA, Accept: "application/rss+xml, text/xml" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      for (const x of lireRss(await r.text()).slice(0, 40)) ajoute(x.titre, "", x.quand, x.source, "Google");
    });
    if (!src.Google) await essai("Bing", async () => {
      const r = await fetch("https://www.bing.com/news/search?q=" + encodeURIComponent(q) + "&qft=sortbydate%3d%221%22&format=rss&setlang=en-US", { headers: { "User-Agent": UA, Accept: "application/rss+xml, text/xml" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      for (const x of lireRss(await r.text()).slice(0, 40)) ajoute(x.titre, x.resume, x.quand, x.source || "Bing", "Bing", lienBing(x.lien));
    });
    // 10 déc. 2026 : recherches ciblées sur l'événement lui-même (nom de la société + mots de l'événement), pas seulement sur le titre
    const en = o.en || [], qEv = (o.nom ? '"' + o.nom + '"' : tick) + (en.length ? " " + en.join(" OR ") : "");
    if (en.length) await essai("BingEvénement", async () => {
      const r = await fetch("https://www.bing.com/news/search?q=" + encodeURIComponent(qEv) + "&qft=sortbydate%3d%221%22&format=rss&setlang=en-US", { headers: { "User-Agent": UA, Accept: "application/rss+xml, text/xml" } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      for (const x of lireRss(await r.text()).slice(0, 40)) ajoute(x.titre, x.resume, x.quand, x.source || "Bing", "BingEvénement", lienBing(x.lien));
    });
    if (en.length) {
    // GDELT : base mondiale gratuite des articles de presse en ligne (sans clé, titres et liens, mis à jour toutes les 15 min)
    await essai("GDELT", async () => {
      const q = (o.nom ? '"' + o.nom + '"' : tick) + (en.length ? " (" + en.map(w => /\s/.test(w) ? '"' + w + '"' : w).join(" OR ") + ")" : "") + " sourcelang:english";
      const r = await fetch("https://api.gdeltproject.org/api/v2/doc/doc?query=" + encodeURIComponent(q) + "&mode=artlist&format=json&maxrecords=50&sort=datedesc&timespan=1d", { headers: { "User-Agent": UA } });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const tx = await r.text(); let j; try { j = JSON.parse(tx); } catch (x) { throw new Error(tx.slice(0, 70)); }
      for (const x of j.articles || []) { const m = String(x.seendate || "").match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/);
        if (m) ajoute(x.title, "", Date.UTC(+m[1], m[2] - 1, +m[3], +m[4], +m[5], +m[6]), x.domain, "GDELT", x.url); }
    });
    // Réseaux sociaux gratuits et joignables sans compte : StockTwits (fil du titre), Bluesky (recherche publique), Reddit (recherche).
    // X (Twitter) n'a plus d'accès gratuit en lecture (API payante, pages fermées sans compte) : pas utilisé.
    if (!o.sansReseaux) {
      await essai("StockTwits", async () => {
        const r = await fetch("https://api.stocktwits.com/api/2/streams/symbol/" + encodeURIComponent(tick) + ".json", { headers: { "User-Agent": UA, Accept: "application/json" } });
        if (!r.ok) throw new Error("HTTP " + r.status);
        for (const x of (await r.json()).messages || []) social(x.body, Date.parse(x.created_at), x.user && x.user.username, "StockTwits");
      });
      await essai("Bluesky", async () => {
        const r = await fetch("https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=" + encodeURIComponent((o.nom || tick) + (en[0] ? " " + en[0] : "")) + "&sort=latest&limit=30", { headers: { "User-Agent": UA, Accept: "application/json" } });
        if (!r.ok) throw new Error("HTTP " + r.status);
        for (const x of (await r.json()).posts || []) social((x.record || {}).text, Date.parse((x.record || {}).createdAt || x.indexedAt), x.author && x.author.handle, "Bluesky");
      });
      await essai("Reddit", async () => {
        const r = await fetch("https://www.reddit.com/search.json?q=" + encodeURIComponent((o.nom || tick) + (en[0] ? " " + en[0] : "")) + "&sort=new&t=day&limit=25", { headers: { "User-Agent": "trady-desk/1.0", Accept: "application/json" } });
        if (!r.ok) throw new Error("HTTP " + r.status);
        for (const c of ((await r.json()).data || {}).children || []) { const x = c.data || {}; social((x.title || "") + ". " + String(x.selftext || "").slice(0, 200), x.created_utc * 1000, "r/" + x.subreddit, "Reddit"); }
      });
    }}
  }
  o.reseaux = o.reseaux.sort((a, b) => b.quand - a.quand).slice(0, 8);
  // 10 déc. 2026 : signature de TOUTES les dépêches (avant, le compte plafonné à 15 figeait la carte dès la 15e)
  o.sig = hashTxt(out.map(x => x.k).sort().join("|") + "#" + o.reseaux.map(x => x.k).sort().join("|"));
  return out.sort((a, b) => (b.pertinent - a.pertinent) || (b.quand - a.quand)).slice(0, 20);
}
async function mouvement(tick, t) {
  try {
    NREQ++; const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(tick) + "?range=1d&interval=5m&includePrePost=true", { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) return null;
    const res = (await r.json()).chart.result[0], ts = res.timestamp || [], c = (res.indicators.quote[0] || {}).close || [];
    let a = null, b = null;
    for (let i = 0; i < ts.length; i++) if (c[i] != null) { if (ts[i] * 1000 <= t) a = c[i]; b = c[i]; }
    if (a == null || b == null) return null;
    return { avant: Math.round(a * 100) / 100, dernier: Math.round(b * 100) / 100, var: Math.round((b / a - 1) * 1000) / 10, devise: res.meta.currency || "" };
  } catch (x) { return null; }
}
async function evenement(env, e, doc, now, ecrire) {
  const t = evAtSC(e, now), min = Math.floor((now - t) / 60000), fin = SC_FIN(e);
  const tick = ((e.nom || "").match(/^\s*([A-Z][A-Z0-9]{0,5}(?:[.-][A-Z]{1,2})?)\b/) || (e.nom || "").match(/\b([A-Z]{2,5})\b/) || [])[1];
  const d = { nom: e.nom, genre: "événement sans chiffre", ticker: tick || null, minutes: min, finDuSuivi: fin };
  if (!tick) return Object.assign(d, { rien: "pas de titre reconnu dans le nom" });
  const o = { mots: motsCles(e), en: motsEn(e) };
  const news = await depeches(env, tick, t, o), px = await mouvement(tick, t);
  const pert = news.filter(x => x.pertinent), apres = pert.filter(x => x.quand >= t), soc = o.reseaux || [];
  const cle = x => x.k.slice(0, 16), hP = q => new Date(q).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }) + " à Paris";
  Object.assign(d, { societe: o.nom || null, mots: o.mots ? String(o.mots).slice(0, 120) : null, motsAnglais: o.en, sources: o.sources, depeches: news.length, surLEvenement: pert.length, apresLeDebut: apres.length, reseaux: soc.length, cours: px,
    titres: news.slice(0, 8).map(x => (x.pertinent ? "★ " : "") + x.heure + " " + x.titre + (x.lien ? "" : " (sans lien)")), messagesReseaux: soc.slice(0, 4).map(x => x.reseau + " " + x.heure + " " + x.texte.slice(0, 120)) });
  if (!ecrire) {
    // essai : contenu du premier article lisible sur l'événement
    for (const x of pert.filter(x => x.lien).slice(0, 2)) { const a = await lireArticle(x.lien, o.mots, o.nom, tick); d.essaiLecture = { titre: x.titre, lien: x.lien, resultat: a.texte ? a.texte.slice(0, 500) + "…" : a.erreur }; if (a.texte) break; }
    return d;
  }
  const prec = e.resultat && e.resultat.valeur && !e.resultat.essai ? e.resultat : null;   // résultat provisoire déjà écrit (le définitif n'est plus relu)
  const s0 = (prec && prec.suivi) || {};
  // suivi v2 (10 déc. 2026) : analyses réussies, essais, heure du dernier essai et de la dernière analyse, dépêches déjà analysées, signature de tout ce qui a été lu
  const s = s0.v === 2 ? Object.assign({}, s0) : { v: 2, analyses: 0, essais: 0, vus: [], sig: "" };
  if (!news.length && !soc.length && min < fin) return Object.assign(d, { attente: "aucune dépêche ni message depuis le début : relu jusqu'à " + fin + " min" });
  const hh = /\d/.test(e.heure || "") ? e.heure.replace(":", "h") : "l'ouverture";
  const coursTxt = px ? tick + " " + sg(px.var) + " % depuis " + hh + " (" + String(px.avant).replace(".", ",") + " puis " + String(px.dernier).replace(".", ",") + " " + px.devise + ")" : "";
  const compte = news.length + " dépêche" + (news.length > 1 ? "s" : "") + (pert.length ? " dont " + pert.length + " sur l'événement (" + apres.length + " après le début)" : "") + (soc.length ? ", " + soc.length + " message" + (soc.length > 1 ? "s" : "") + " des réseaux" : "");
  const srcL = [...new Set(news.map(x => x.source).concat(soc.map(x => x.reseau)))];
  const srcTxt = (srcL.length ? "Dépêches et messages " + srcL.slice(0, 5).join(", ") : "Finnhub, Yahoo, Nasdaq, Bing, GDELT et réseaux : rien trouvé") + (px ? " ; cours Yahoo" : "");
  const nouv = pert.filter(x => !s.vus.includes(cle(x))).length + soc.filter(x => !s.vus.includes(cle(x))).length;
  const depEssai = s.tE ? (now - Date.parse(s.tE)) / 60000 : 1e9, depAn = s.tA ? (now - Date.parse(s.tA)) / 60000 : 1e9;
  // Analyse par les IA gratuites (jamais l'API Claude payante) : 1re dès que l'événement est couvert, puis une nouvelle à chaque info nouvelle
  // sur l'événement (au plus une par heure), et le bilan à la fin. Un échec ne bloque plus : nouvel essai 20 min après, 8 essais au plus.
  let veut = false;
  if ((news.length || soc.length) && s.essais < 8 && depEssai >= 20) {
    if (!s.analyses) veut = (pert.length >= 2 && min >= 20) || min >= 60 || min >= fin;
    else veut = nouv >= 1 && (depAn >= 60 || min >= fin);
  }
  let final = min >= fin;
  let lecture = prec && prec.par === "ia" && s.analyses ? prec.lecture : news.length || soc.length
    ? (pert.length ? "En cours. Aucune analyse encore. Dépêches sur l'événement : " + pert.slice(0, 3).map(x => x.titre).join(" ; ") : "En cours. Aucune dépêche ne cite encore l'événement lui-même ; dernières sur le titre : " + news.slice(0, 3).map(x => x.titre).join(" ; "))
    : "Rien trouvé (Finnhub, Yahoo, Nasdaq, Bing, GDELT, StockTwits, Bluesky, Reddit) dans les " + Math.round(fin / 60) + " heures qui ont suivi le début.";
  let par = prec && prec.par === "ia" && s.analyses ? "ia" : "serveur", nouvelle = false, etq = "analyse IA gratuite, relue par un autre modèle", filtreAvant = s.filtre;
  if (veut && NREQ < 30) {
    // lecture du contenu : jusqu'à 4 articles sur l'événement, ceux parus après le début d'abord
    const L = pert.filter(x => x.lien).sort((a, b) => ((b.quand >= t) - (a.quand >= t)) || (b.quand - a.quand)).slice(0, 4);
    let lus = 0;
    for (const x of L) { if (NREQ > 30) break; const a = await lireArticle(x.lien, o.mots, o.nom, tick); if (a.texte) { x.extrait = a.texte; lus++; } }
    s.essais++; s.tE = new Date(now).toISOString();
    const eA = Object.assign({}, e, { nom: e.nom + " (point " + s.essais + ")" });
    const dep = (pert.length ? pert.concat(news.filter(x => !x.pertinent).slice(0, 3)) : news).slice(0, 12)
      .map(x => ({ titre: x.titre, resume: x.resume || undefined, heure: hP(x.quand), apresLeDebut: x.quand >= t, surLEvenement: x.pertinent, nouvelle: s.analyses ? !s.vus.includes(cle(x)) : undefined, extraitDuContenu: x.extrait }));
    // 10 déc. 2026 (demande de tHIBS) : après le 1er compte rendu, chaque point COMPLÈTE le texte déjà écrit au lieu de le réécrire
    const deja = s.analyses && prec && prec.par === "ia" ? { resume: s.resume || null, texte: String(prec.lecture || "").slice(-1500) } : null;
    const a = await analyseGratuite(env, eA, { valeur: coursTxt + " ; " + compte, sens: null, source: srcTxt, enCours: !final, debut: hP(t), maintenant: hP(now),
      depeches: dep, reseaux: soc.map(x => ({ texte: x.texte, heure: hP(x.quand), reseau: x.reseau, nouvelle: s.analyses ? !s.vus.includes(cle(x)) : undefined })), cours: px, dejaEcrit: deja }, doc, 1, deja ? "complement" : true);
    d.ia = { ok: !!a.texte, articlesLus: lus, bloque: a.bloque, rejet: a.rejet, modeles: a.modeles };
    if (a.texte) { lecture = deja && a.texte ? String(prec.lecture).replace(/\s+$/, "") + "\n\nComplément de " + new Date(now).toLocaleTimeString("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).replace(":", "h") + " : " + a.texte : a.texte; par = "ia"; nouvelle = true; s.analyses++; s.tA = s.tE; s.vus = pert.concat(soc).map(cle).slice(0, 40); s.resume = a.resume || null; s.filtre = a.filtre || null; etq = a.etiquette || etq; }
  }
  // pas encore de bilan écrit à la fin du suivi : on laisse 40 min de plus aux essais
  if (final && !s.analyses && (news.length || soc.length) && s.essais < 8 && min < fin + 40) final = false;
  if (!(nouvelle || final || !prec || o.sig !== s.sig)) return Object.assign(d, { rien: "rien de nouveau" });
  s.sig = o.sig;
  const valeur = (s.resume ? s.resume.replace(/\s*\.?\s*$/, ".") + " " : "") + (coursTxt ? coursTxt + " ; " : tick + " ; ") + compte;
  const r = { valeur, sens: null, lecture, source: srcTxt + (par === "ia" ? " ; " + etq : ""), provisoire: !final, suivi: s, vide: !news.length && !soc.length,
    depeches: news.filter(x => x.pertinent).concat(news.filter(x => !x.pertinent)).slice(0, 6).map(x => ({ titre: x.titre, source: x.source, heure: x.heure, ev: x.pertinent || undefined }))
      .concat(soc.slice(0, 2).map(x => ({ titre: "Rumeur non vérifiée : " + x.texte.slice(0, 160), source: x.reseau, heure: x.heure }))) };
  NREQ += 2;
  if (await ecrireRes(env, e, r, now, par)) {
    e.resultat = Object.assign({}, r, { par }); d.trouve = r;
    // notifié : la 1re analyse, un changement (une info a filtré) et le bilan
    if (nouvelle && (s.analyses === 1 || final || s.filtre !== filtreAvant)) await notifier(env, e, r, "analyse");
    else if (!prec) await notifier(env, e, Object.assign({}, r, { valeur: "En cours : " + valeur }), "chiffre");
  }
  return d;
}
// ---------- Dépôts réglementaires attendus de la watchlist (10-Q, 10-K, 20-F) ----------
// Ajouté le 4 déc. 2026 : l'événement « NVDA : date limite de dépôt du 10-Q » n'avait pas d'heure, donc il n'était jamais traité.
// On vérifie sur EDGAR (registre officiel de la SEC, gratuit, sans clé) si le rapport ou l'avis de retard (NT 10-Q, formulaire 12b-25)
// a été déposé. Date limite : 17h30 à New York le jour indiqué. Si le rapport est là, on en lit la partie II (procédures judiciaires,
// facteurs de risque) pour l'analyse Claude, avec les dépêches du jour et le cours.
const FORMES = /\b(10-Q|10-K|20-F|40-F)\b/i;
const DEPOT_FIN = 271;   // minutes après la date limite : 22h01 à New York, fin des dépôts acceptés par EDGAR ce jour-là
// Étape 3 de la refonte : quand le brief donne le type de l'événement (champ type, un des 6 types fixes du journal), il fait foi
// 9 déc. 2026 (NVDA, 10-Q noté 2/3 par le brief, donc sans analyse Claude) : résultats et dépôts de comptes (10-Q, 10-K, 20-F)
// d'un titre de la watchlist valent toujours 3/3, quoi que le brief ait noté
// 22 déc. 2026 (PCE et PIB américains affichés 1/3) : le brief recopie parfois l'échelle du calendrier (1 = fort) au lieu de la nôtre
// (3 = fort). L'importance d'une carte macro du brief est donc relue dans le journal, où elle est calculée par le veilleur.
async function impBrief(env, ev, now) {
  const L = ev.filter(e => e && String(e.jid || "").startsWith("cal:macro:") && e.date && Math.abs(Date.parse(e.date) - now) < 2 * 864e5);
  for (const j of [...new Set(L.map(e => e.date))].slice(0, 2)) {
    let J = null; try { J = await scLire(env, "data/journal/" + j + ".json", 30 * 60e3); } catch (x) {}
    if (!J) continue;
    for (const e of L) if (e.date === j) { const E = (J.evenements || []).find(x => x.id === e.jid), i = E && (E.donnees || {}).importance; if (i != null) e.importance = i >= 1 ? 3 : i === 0 ? 2 : 1; }
  }
}
const impWatch = e => { if (e && /watchlist/i.test(e.zone || "") && (e.type === "resultats" || estDepot(e))) e.importance = Math.max(+e.importance || 1, 3); return e; };
const estDepot = e => e.type ? e.type === "depot_reglementaire" && FORMES.test(e.nom || "") : /watchlist/i.test(e.zone || "") && FORMES.test(e.nom || "") && /d[ée]p[ôo]t|dépos|filing|rapport/i.test(e.nom || "");
function depotEcheance(e, now) {
  const midi = evAt(Object.assign({}, e, { heure: "12:00" }), now); if (!midi) return null;
  return nyVersUtc(new Date(midi).toLocaleDateString("en-CA", { timeZone: "Europe/Paris" }), "17:30");
}
// La SEC refuse (403) les robots sans adresse de contact dans le User-Agent : adresse « noreply » publique du compte GitHub par défaut,
// remplaçable par la variable SEC_CONTACT dans Cloudflare. Si la SEC refuse quand même, on lit la liste des dépôts chez Finnhub.
const SEC_H = env => ({ "User-Agent": "LeDesk agenda " + (env.SEC_CONTACT || "270027704+thibaultgalzox-alt@users.noreply.github.com"), Accept: "application/json, text/html, */*" });
const CIKS = {};
async function cikDe(env, tick) {
  if (CIKS[tick]) return CIKS[tick];
  // 1) fiche de la bibliothèque (lien EDGAR avec le CIK) ; 2) recherche EDGAR par symbole
  try { const r = await gh(env, "data/lib/" + tick + ".json"); NREQ++;
    if (r.ok) { const m = b64d((await r.json()).content).match(/CIK=0*(\d{3,10})/); if (m) return (CIKS[tick] = m[1]); } } catch (x) {}
  try { NREQ++; const r = await fetch("https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK=" + encodeURIComponent(tick) + "&type=10-Q&count=1&output=atom", { headers: SEC_H(env) });
    if (r.ok) { const m = (await r.text()).match(/<cik>0*(\d+)<\/cik>/i); if (m) return (CIKS[tick] = m[1]); } } catch (x) {}
  return null;
}
async function depotsFinnhub(env, tick) {
  if (!env.FINNHUB_KEY) throw new Error("pas de clé Finnhub");
  const f = new Date(Date.now() - 40 * 864e5).toISOString().slice(0, 10), t = new Date(Date.now() + 864e5).toISOString().slice(0, 10);
  NREQ++; const r = await fetch(`https://finnhub.io/api/v1/stock/filings?symbol=${encodeURIComponent(tick)}&from=${f}&to=${t}&token=${env.FINNHUB_KEY}`);
  if (!r.ok) throw new Error("Finnhub dépôts " + r.status);
  return ((await r.json()) || []).slice(0, 60).map(x => { const [j, h] = String(x.acceptedDate || x.filedDate || "").split(" ");
    return { forme: x.form, accepte: j ? new Date(nyVersUtc(j, (h || "00:00").slice(0, 5))).toISOString() : null, date: j, num: x.accessNumber || "", doc: null, url: x.reportUrl || x.filingUrl || null, via: "Finnhub" }; });
}
async function depotsEdgar(env, cik, tick) {
  try { return await depotsSec(env, cik); }
  catch (x) { const l = await depotsFinnhub(env, tick); l.secErreur = String(x); return l; }
}
async function depotsSec(env, cik) {
  NREQ++;
  const r = await fetch("https://data.sec.gov/submissions/CIK" + String(cik).padStart(10, "0") + ".json", { headers: SEC_H(env) });
  if (!r.ok) throw new Error("EDGAR " + r.status);
  const f = ((await r.json()).filings || {}).recent || {}, out = [];
  for (let i = 0; i < Math.min(60, (f.form || []).length); i++) out.push({ forme: f.form[i], accepte: f.acceptanceDateTime[i], date: f.filingDate[i], num: f.accessionNumber[i], doc: f.primaryDocument[i] });
  return out;
}
// Partie II du rapport (procédures judiciaires, facteurs de risque) : on lit la fin du document seulement
async function extraitRapport(env, cik, x) {
  try {
    NREQ++;
    const r = await fetch("https://www.sec.gov/Archives/edgar/data/" + cik + "/" + x.num.replace(/-/g, "") + "/" + x.doc, { headers: Object.assign(SEC_H(env), { Range: "bytes=-700000" }) });
    if (!r.ok) return null;
    const t = (await r.text()).replace(/<[^>]+>/g, " ").replace(/&#160;|&nbsp;/g, " ").replace(/&amp;/g, "&").replace(/&#8217;/g, "'").replace(/&#\d+;/g, " ").replace(/\s+/g, " ");
    const re = /PART II\W{0,10}OTHER INFORMATION/gi; let k = -1, m;
    while ((m = re.exec(t))) k = m.index;
    if (k < 0) { k = t.search(/Item 1A\W{0,5}Risk Factors/i); if (k < 0) return null; }
    return t.slice(k, k + 5000);
  } catch (x) { return null; }
}
async function coursJour(tick) {
  try {
    NREQ++; const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(tick) + "?range=1d&interval=5m", { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) return null;
    const m = (await r.json()).chart.result[0].meta, a = m.chartPreviousClose || m.previousClose, b = m.regularMarketPrice;
    if (!a || !b) return null;
    return { avant: Math.round(a * 100) / 100, dernier: Math.round(b * 100) / 100, var: Math.round((b / a - 1) * 1000) / 10, devise: m.currency || "" };
  } catch (x) { return null; }
}
const hParis = t => new Date(t).toLocaleString("fr-FR", { timeZone: "Europe/Paris", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }).replace(":", "h").replace(", ", " à ") + " (Paris)";
async function depot(env, e, doc, now, ecrire) {
  const tick = ((e.nom || "").match(/^\s*([A-Z][A-Z0-9]{0,5}(?:[.-][A-Z]{1,2})?)\b/) || [])[1];
  const forme = (e.nom.match(FORMES) || [])[1].toUpperCase(), ech = depotEcheance(e, now);
  const d = { nom: e.nom, genre: "dépôt SEC", ticker: tick || null, forme, echeance: new Date(ech).toISOString() };
  if (!tick) return Object.assign(d, { rien: "pas de titre reconnu dans le nom" });
  const cik = await cikDe(env, tick);
  if (!cik) return Object.assign(d, { rien: "CIK introuvable (société non américaine ?)" });
  let liste;
  try { liste = await depotsEdgar(env, cik, tick); } catch (x) { return Object.assign(d, { erreur: String(x) }); }
  if (liste.secErreur) d.source = "Finnhub (SEC refusée : " + liste.secErreur + ")";
  // La SEC refuse le serveur Cloudflare (403) et Finnhub liste les dépôts avec retard : on lit aussi le journal, où le veilleur
  // GitHub (EDGAR en direct, toutes les 5 à 10 min jusqu'à 4h à Paris) range les dépôts des sociétés suivies (id « sec: »)
  if (liste.secErreur && now > ech - 4 * 36e5) {
    for (const j of [...new Set([0, 864e5].map(k => new Date(ech + k).toLocaleDateString("en-CA", { timeZone: "Europe/Paris" })))]) {
      try { NREQ++; const { v } = await lireJson(env, "data/journal/" + j + ".json");
        for (const x of (v && v.evenements) || []) if (String(x.id).startsWith("sec:") && (x.tickers || []).includes(tick) && x.donnees && x.donnees.forme && !liste.some(y => y.num === x.donnees.accession))
          liste.unshift({ forme: String(x.donnees.forme).toUpperCase(), accepte: x.quand, date: String(x.quand).slice(0, 10), num: x.donnees.accession || "", doc: null, url: x.lien || null, via: "journal", extrait: x.donnees.extrait || null });
      } catch (x) {}
    }
  }
  const recent = x => Date.parse(x.accepte) > ech - 12 * 864e5;
  // 9 déc. 2026 : un avis de retard (NT) ne compte que s'il est déposé autour de CETTE date limite (2 jours avant au plus).
  // Un avis plus ancien veut dire que l'événement est la date limite PROLONGÉE : l'avis est déjà connu, ce n'est pas l'information
  // cherchée ; on attend le rapport lui-même ou la fin du délai (NVDA : avis du 4 déc. affiché à tort le 9 déc., jour du vrai dépôt).
  const autour = x => Date.parse(x.accepte) > ech - 2 * 864e5;
  const ntAncien = liste.find(x => x.forme === "NT " + forme && recent(x) && !autour(x));
  const rap = liste.find(x => x.forme === forme && recent(x) && (!ntAncien || Date.parse(x.accepte) > Date.parse(ntAncien.accepte)));
  const nt = liste.find(x => x.forme === "NT " + forme && autour(x));
  Object.assign(d, { cik, rapport: rap ? rap.accepte : null, avisRetard: nt ? nt.accepte : null, avisAncien: ntAncien ? ntAncien.accepte : null });
  const mn = (now - ech) / 60000, fini = rap || nt || mn >= 6;   // 6 min : le registre EDGAR met parfois quelques minutes à lister un dépôt
  if (!ecrire || !fini) return d;
  // 9 déc. 2026 (NVDA) : le 10-Q a été écrit avec le scénario du matin en guise d'analyse (budget de la minute épuisé, et aucun texte
  // du rapport car la SEC refuse le serveur). Désormais : rapport déposé mais extrait pas encore rangé par le veilleur GitHub
  // (moins de 12 min) ou minute trop chargée : on n'écrit rien et on revient 2 min plus tard, pour écrire le statut ET l'analyse.
  if (rap && !rap.doc && !rap.extrait && now - Date.parse(rap.accepte) < 12 * 60000) return Object.assign(d, { attente: "extrait du rapport attendu (veilleur GitHub)" });
  if (NREQ >= 30 && mn < DEPOT_FIN - 2) return Object.assign(d, { attente: "minute trop chargée, analyse au prochain passage" });
  const limite = hParis(ech).replace(/^.* à /, "").replace(" (Paris)", "");
  // Échéance passée sans rien : signalé une fois (résultat provisoire, notifié), puis on guette sans réécrire jusqu'à DEPOT_FIN
  if (!rap && !nt && e.resultat && e.resultat.valeur) {
    if (mn < DEPOT_FIN - 1) return Object.assign(d, { attente: "échéance passée, veille d'EDGAR jusqu'à 22h à New York" });
    const r0 = Object.assign({}, e.resultat, { valeur: forme + " toujours pas déposé à la fermeture d'EDGAR (22h à New York, 4h à Paris) ; heure limite SEC dépassée (" + limite + " à Paris)" });
    delete r0.provisoire; delete r0.par;
    NREQ += 2; if (await ecrireRes(env, e, r0, now, e.resultat.par || "serveur")) d.fin = r0.valeur;
    return d;
  }
  const statut = rap ? forme + " déposé sur EDGAR le " + hParis(Date.parse(rap.accepte)) + (Date.parse(rap.accepte) > ech ? " (après l'heure limite SEC de " + limite + " à Paris)" : "")
    : nt ? forme + " non déposé ; avis de retard (NT " + forme + ") déposé le " + hParis(Date.parse(nt.accepte)) + " : délai supplémentaire de " + (forme === "10-Q" ? "5" : "15") + " jours"
    : "Heure limite SEC passée (" + limite + " à Paris, 17h30 à New York) : " + forme + " non déposé" + (ntAncien ? " malgré le délai prolongé (avis de retard du " + hParis(Date.parse(ntAncien.accepte)).replace(/ à .*$/, "") + ")" : "") + " ; aucun avis de retard (NT " + forme + ") sur EDGAR. Le serveur guette un dépôt tardif jusqu'à 4h à Paris";
  const px = await coursJour(tick);
  const news = await depeches(env, tick, ech - 15 * 36e5);
  const extrait = rap && rap.doc ? await extraitRapport(env, cik, rap) : (rap && rap.extrait) || null;
  const valeur = statut + (px ? " ; " + tick + " " + sg(px.var) + " % sur la séance (" + String(px.avant).replace(".", ",") + " puis " + String(px.dernier).replace(".", ",") + " " + px.devise + ")" : "");
  const r = { valeur, sens: null, provisoire: !rap && !nt ? true : undefined, tag: rap && e.resultat && e.resultat.valeur ? "-depose" : "", source: (liste.secErreur ? "Dépôts SEC lus chez Finnhub" : "SEC EDGAR") + (news.length ? " ; dépêches " + [...new Set(news.map(x => x.source))].slice(0, 3).join(", ") : "") + (px ? " ; cours Yahoo" : ""),
    lecture: rap ? "Le rapport est déposé. " + (extrait ? "Son contenu (procédures judiciaires, risques, contrôle des comptes) est en cours d'analyse." : "Son texte n'a pas encore pu être lu : ouvre le dépôt SEC pour le détail.")
      : "Le rapport n'est pas déposé à temps. " + (news.length ? "Dernières dépêches : " + news.slice(0, 3).map(x => x.titre).join(" ; ") : "") };
  Object.assign(d, { depeches: news.length, cours: px, extrait: extrait ? extrait.length : 0 });
  let par = "serveur";
  if (NREQ < 40) {
    NREQ += 6;
    const a = await analyser(env, e, Object.assign({}, r, { depot: { statut, extraitDuRapport: extrait, lien: rap ? (rap.doc ? "https://www.sec.gov/Archives/edgar/data/" + cik + "/" + rap.num.replace(/-/g, "") + "/" + rap.doc : rap.url) : null }, depeches: news, cours: px }), doc, "annonce");
    d.claude = a;
    if (a.texte) { r.lecture = a.texte; r.source += " ; " + (a.etiquette || "analyse Claude"); par = "ia"; if (a.analyse) r.analyse = a.analyse; }
  }
  NREQ += 2;
  if (await ecrireRes(env, e, r, now, par)) { e.resultat = { valeur }; d.trouve = r; await notifier(env, e, r, par === "ia" ? "analyse" : "chiffre"); }
  return d;
}

// ---------- Calendrier des résultats d'un jour, pour le veilleur GitHub (22 déc. 2026) ----------
// Nasdaq ne répond plus aux machines de GitHub depuis le 18 déc. 2026 : les résultats attendus n'entraient plus dans l'Agenda, sans alerte.
// Lu ici chez Nasdaq, sinon chez Finnhub, et rendu au format de Nasdaq. Données publiques, gardées une heure.
async function calendrierResultats(url, env) {
  const jour = url.searchParams.get("jour") || "";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(jour) || Math.abs(Date.parse(jour) - Date.now()) > 40 * 864e5) return Response.json({ erreur: "jour invalide" }, { status: 400, headers: CORS });
  const cle = new Request("https://cache.trady/cal-res/" + jour), C = caches.default, vu = await C.match(cle); if (vu) return vu;
  let rows = null, source = null; const err = [];
  try {
    const x = await fetch("https://api.nasdaq.com/api/calendar/earnings?date=" + jour, { signal: AbortSignal.timeout(9000), headers: { Accept: "application/json, text/plain, */*", Origin: "https://www.nasdaq.com", Referer: "https://www.nasdaq.com/", "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36" } });
    if (x.ok) { const j = await x.json(); if (j && j.data) { rows = j.data.rows || []; source = "Nasdaq"; } } else err.push("Nasdaq " + x.status);
  } catch (x) { err.push("Nasdaq " + String(x).slice(0, 80)); }
  if (!rows && env.FINNHUB_KEY) try {
    const x = await fetch("https://finnhub.io/api/v1/calendar/earnings?from=" + jour + "&to=" + jour + "&token=" + env.FINNHUB_KEY, { signal: AbortSignal.timeout(9000) });
    if (x.ok) { rows = ((await x.json()).earningsCalendar || []).map(e => ({ symbol: e.symbol, time: e.hour === "bmo" ? "time-pre-market" : e.hour === "amc" ? "time-after-hours" : "time-not-supplied",
      epsForecast: e.epsEstimate == null ? "" : (e.epsEstimate < 0 ? "($" + Math.abs(e.epsEstimate).toFixed(2) + ")" : "$" + e.epsEstimate.toFixed(2)), fiscalQuarterEnding: "T" + e.quarter + " " + e.year })); source = "Finnhub"; } else err.push("Finnhub " + x.status);
  } catch (x) { err.push("Finnhub " + String(x).slice(0, 80)); }
  if (!rows) return Response.json({ erreur: err.join(" ; ") }, { status: 502, headers: CORS });
  const rep = Response.json({ jour, source, rows }, { headers: Object.assign({ "Cache-Control": "public, max-age=3600" }, CORS) });
  await C.put(cle, rep.clone()); return rep;
}
// ---------- GitHub (dépôt de données) ----------
function gh(env, path, init = {}) {
  return fetch(`https://api.github.com/repos/${env.GH_REPO || "thibaultgalzox-alt/le_desk_data"}/contents/${path}`, Object.assign({}, init, {
    headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "le-desk-agenda", "Content-Type": "application/json" } }));
}
const b64d = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), c => c.charCodeAt(0)));
const b64e = s => { const b = new TextEncoder().encode(s); let x = ""; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(x); };
async function lire(env) {
  const r = await gh(env, PATH);
  if (!r.ok) throw new Error("GitHub lecture " + r.status + " (jeton GH_TOKEN ?)");
  const j = await r.json();
  return { doc: JSON.parse(b64d(j.content)), sha: j.sha };
}
async function ecrireRes(env, e, r, now, par = "serveur") {
  for (let essai = 0; essai < 3; essai++) {
    const { doc, sha } = await lire(env);
    const c = (doc.semaine || []).find(x => x.nom === e.nom && x.jour === e.jour && x.heure === e.heure);
    if (!c) return false;
    if ((e.importance || 0) > (c.importance || 0)) c.importance = e.importance;
    // le chiffre s'écrit une seule fois ; l'analyse Claude remplace seulement la lecture provisoire du serveur
    if (c.resultat && c.resultat.essai) delete c.resultat;   // un essai affiché (/analyse-go) laisse toujours la place au vrai résultat
    if (c.resultat && c.resultat.valeur && !c.resultat.provisoire && !(par === "ia" && c.resultat.par === "serveur")) return false;
    // un suivi d'événement en cours garde l'heure de sa 1re info ; une analyse Claude déjà écrite n'est jamais remplacée par une lecture du serveur
    if (r.suivi && c.resultat && c.resultat.par === "ia" && par !== "ia") r = Object.assign({}, r, { lecture: c.resultat.lecture });
    const chiffreA = (c.resultat && (!c.resultat.provisoire || r.suivi) && (c.resultat.chiffreA || c.resultat.majA)) || new Date(now).toISOString();
    c.resultat = { valeur: r.valeur, sens: r.sens, lecture: r.lecture, source: r.source, majA: new Date(now).toISOString(), chiffreA, par: r.suivi && c.resultat && c.resultat.par === "ia" ? "ia" : par };
    if (r.provisoire) c.resultat.provisoire = true;
    if (r.vide) c.resultat.vide = true;
    if (r.suivi) c.resultat.suivi = r.suivi;
    if (r.depeches && r.suivi) c.resultat.depeches = r.depeches;
    if (r.analyse) c.resultat.analyse = r.analyse;   // analyse structurée des IA gratuites (thèse, contre-thèse, confiance)
    const w = await gh(env, PATH, { method: "PUT", body: JSON.stringify({ message: "Agenda : résultat " + e.nom, content: b64e(JSON.stringify(doc, null, 2) + "\n"), sha }) });
    if (w.ok) return true;
    if (w.status !== 409 && w.status !== 422) throw new Error("GitHub écriture " + w.status);
  }
  return false;
}


// ---------- Analyse écrite après le chiffre (API Claude, clé ANTHROPIC_KEY) ----------
// GARDE-FOUS
//  1. Une seule analyse par annonce : l'annonce est réservée dans le compteur (data/meta/claude.json du dépôt de données)
//     AVANT l'appel. Si deux tours du serveur tombent en même temps, GitHub refuse la 2e écriture (sha) : pas de 2e appel.
//     Un appel raté n'est jamais refait par le serveur (la tâche de 22h37 complète).
//  2. Plafonds : 12 annonces par jour, 120 par mois, 2 essais (?test=2) par jour, et 3 $ de dépense estimée par mois.
//  3. Taille fixe : chaque appel part de zéro (aucune mémoire), titre du brief coupé à 600 caractères, réponse plafonnée
//     (max_tokens 600, sans réflexion) : environ 1 centime au plus par analyse, sans 2e essai. Le coût ne grossit pas avec le temps.
//     4 déc. 2026 : Opus 5.5 ne permet pas de couper la réflexion ; à effort bas elle a mangé les 450 jetons et l'analyse de l'emploi
//     US s'est arrêtée au milieu de la 1re phrase (« texte vide »). Sonnet 5.5 avec thinking between_tools écrit directement le texte.
//  4. Crédit épuisé, clé refusée ou trop de requêtes : le serveur s'arrête 24 h et le note dans le compteur.
//  5. Contrôle du texte : aucune formule de conseil d'achat ou de vente, aucun chiffre absent des données. Un texte trop long est
//     coupé à la dernière phrase complète, jamais jeté. Un texte écarté reste lisible dans le compteur (champ ecartes).
const PLAF = { jour: 12, mois: 120, essaisJour: 2, dollarsMois: 1, dollarsSonnet: 0.6 };   // 22 déc. 2026, tHIBS : 1 $ par mois, Sonnet et Haiku compris ; au-delà de 0,60 $ de Sonnet, les 3/3 passent à Haiku
const PRIX = { entree: 2 / 1e6, sortie: 10 / 1e6 };   // Claude Sonnet 5.5, $ par jeton
const CPT = "data/meta/claude.json";
const parisJour = t => new Date(t).toLocaleDateString("fr-CA", { timeZone: "Europe/Paris" });
async function lireCompteur(env) {
  const r = await gh(env, CPT);
  if (r.status === 404) return { data: {}, sha: undefined };
  if (!r.ok) throw new Error("compteur illisible " + r.status);
  const j = await r.json();
  return { data: JSON.parse(b64d(j.content)), sha: j.sha };
}
async function ecrireCompteur(env, data, sha) {
  const w = await gh(env, CPT, { method: "PUT", body: JSON.stringify({ message: "Compteur Claude", content: b64e(JSON.stringify(data, null, 1) + "\n"), sha }) });
  return w.ok;
}
function remettreANeuf(c, now) {
  const j = parisJour(now), m = j.slice(0, 7);
  if (c.jour !== j) { c.jour = j; c.nJour = 0; c.essaisJour = 0; }
  if (c.mois !== m) { c.mois = m; c.nMois = 0; c.dollarsMois = 0; c.annonces = {}; }
  c.annonces = c.annonces || {};
  const h = c.haiku = c.haiku || {};
  if (h.mois !== m) Object.assign(h, { moisPrecedent: h.mois ? { mois: h.mois, n: h.n, dollars: h.dollars } : undefined, mois: m, n: 0, appels: 0, dollars: 0, entree: 0, sortie: 0 });
  if (h.jour !== j) { h.jour = j; h.nJour = 0; h.cles = {}; }
  return c;
}
async function analyseSure(env, e, r, doc, genre) {
  const now = Date.now();
  const cle = (e.jour + " " + e.heure + " " + e.nom).slice(0, 160);
  // Réservation (verrou) avant l'appel
  let c, sha;
  try { ({ data: c, sha } = await lireCompteur(env)); } catch (x) { return { bloque: String(x) }; }
  c = remettreANeuf(c, now);
  if (c.pauseJusqua && now < Date.parse(c.pauseJusqua)) return { bloque: "pause jusqu'à " + c.pauseJusqua + " (" + (c.raison || "") + ")" };
  if (genre === "essai") { if (c.essaisJour >= PLAF.essaisJour) return { bloque: "2 essais par jour au plus" }; }
  else {
    if (c.annonces[cle]) return { bloque: "annonce déjà analysée ou en cours" };
    if (c.nJour >= PLAF.jour) return { bloque: "plafond du jour atteint (" + PLAF.jour + ")" };
    if (c.nMois >= PLAF.mois) return { bloque: "plafond du mois atteint (" + PLAF.mois + ")" };
  }
  if ((c.dollarsMois || 0) >= PLAF.dollarsSonnet || (c.dollarsMois || 0) + c.haiku.dollars >= PLAF.dollarsMois - 0.03) return { bloque: "dépense du mois atteinte (" + PLAF.dollarsMois + " $)" };
  if (genre === "essai") c.essaisJour++; else { c.nJour++; c.nMois++; c.annonces[cle] = new Date(now).toISOString(); }
  if (!(await ecrireCompteur(env, c, sha))) return { bloque: "réservation refusée (un autre tour s'en occupe)" };
  // Un seul appel, jamais de 2e essai payant
  const a = await appelClaude(env, e, r, doc);
  // Bilan dans le compteur (relu, car il a pu changer)
  for (let k = 0; k < 3; k++) {
    try {
      let { data: d, sha: s2 } = await lireCompteur(env); d = remettreANeuf(d, now);
      if (a.jetons) d.dollarsMois = Math.round(((d.dollarsMois || 0) + a.jetons.entree * PRIX.entree + a.jetons.sortie * PRIX.sortie) * 10000) / 10000;
      if (a.arret) { d.pauseJusqua = new Date(Date.now() + 864e5).toISOString(); d.raison = a.erreur; }
      d.dernier = { annonce: e.nom, a: new Date().toISOString(), ok: !!a.texte, erreur: a.erreur || null, rejet: a.rejet || null, jetons: a.jetons || null,
        cout: a.jetons ? Math.round((a.jetons.entree * PRIX.entree + a.jetons.sortie * PRIX.sortie) * 10000) / 10000 : null };
      // un texte payé mais écarté (conseil, chiffre inventé) est gardé ici pour relecture, jamais perdu
      if (a.texteEcarte) { d.ecartes = (d.ecartes || []).slice(-9); d.ecartes.push({ annonce: e.nom, a: new Date().toISOString(), rejet: a.rejet, texte: a.texteEcarte }); }
      if (await ecrireCompteur(env, d, s2)) break;
    } catch (x) { break; }
  }
  return a;
}
async function appelClaude(env, e, r, doc) {
  const { sys, donnees } = await prepAnalyse(env, e, r, doc);
  return envoiClaude(env, sys, donnees);
}
// Consigne et données d'une analyse (servent à Claude pour le 3/3 et aux IA gratuites pour le 1/3 et le 2/3)
async function prepAnalyse(env, e, r, doc) {
  let tickers = [];
  try { const w = await gh(env, "data/watchlist/main.json"); if (w.ok) { const j = JSON.parse(b64d((await w.json()).content)); tickers = (j.sections || []).flatMap(s => (s.items || []).map(i => i.t)).slice(0, 120); } } catch (x) {}
  const ctx = [].concat((doc && (doc.titre || doc.contexte)) || []).map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ").slice(0, 600);
  const consigne = [
    "Tu écris pour TRADY, l'outil d'un investisseur particulier débutant (semi-conducteurs, tech, logiciels, biotech, quantique, énergie de l'IA). Une annonce économique ou un résultat d'entreprise vient d'être publié.",
    "Écris 3 à 5 phrases simples en français, dans cet ordre : 1) ce que dit le chiffre, comparé à l'attendu et au précédent, et si l'écart est grand ou petit ; 2) la logique économique (taux, dollar, inflation, valorisation, marges) ; 3) l'effet POSSIBLE sur les secteurs et titres concernés de la watchlist, au conditionnel ; 4) la limite de cette lecture (un seul chiffre ne fait pas une tendance, révisions fréquentes, réaction du marché inconnue, autre annonce à venir qui peut confirmer ou contredire).",
    "Pas de jargon de marché : n'écris jamais « le marché du travail se détend » ou « se tend », « risk-on », « dovish », « hawkish » ; écris l'enchaînement concret (par exemple : les entreprises recrutent plus facilement, donc les salaires et l'inflation montent moins vite, ce qui laisse la banque centrale baisser ses taux).",
    "Règles strictes : n'utilise que les chiffres fournis dans les données, n'en invente aucun ; ne décris pas la réaction du marché (tu ne la connais pas) ; explique chaque terme technique en quelques mots ;",
    "jamais de conseil d'achat, de vente, de renforcement ou d'allègement, ni d'objectif de cours : tu expliques des mécanismes, la décision appartient au lecteur ; si l'écart avec l'attendu est faible, dis que l'annonce change peu de choses.",
    "Longueur : 3 ou 4 phrases courtes, 600 caractères au plus. Aucun tiret cadratin ni demi-cadratin. Ne cite dans le texte aucune source, aucun média, aucune agence ni aucun titre de dépêche : l'appli les affiche à part. Réponds uniquement par le texte, sans titre ni liste.",
  ].join(" ");
  let donnees = { annonce: e.nom, zone: e.zone, heure: e.heure, attendu: e.consensus || null, precedent: e.precedent || null,
    publie: r.valeur, sens: r.sens, pourquoiCestSuivi: e.pourquoi || null, scenarioSiPlusHaut: e.siPlusHaut || null, scenarioSiPlusBas: e.siPlusBas || null,
    contexteDuMatin: ctx, watchlist: tickers.join(" ") };
  if (r.communique) donnees.extraitDuCommuniqueOfficiel = r.communique;
  let sys = consigne;
  if (r.depeches && !r.depot) {
    // événement sans chiffre : on résume ce que disent les dépêches parues depuis le début, sans rien inventer
    sys = consigne.replace(/Une annonce économique[^.]*\./, "Un événement sans chiffre (audition, conférence, journée investisseurs, discours) a commencé" + (r.enCours ? " et peut être encore en cours : dis-le si les dépêches ne couvrent qu'une partie." : "."))
      .replace(/dans cet ordre : 1\)[^;]*;/, "dans cet ordre : 1) ce qui ressort de l'événement selon les dépêches fournies (seulement celles qui en parlent), comparé aux deux scénarios préparés le matin ;")
      .replace("ne décris pas la réaction du marché (tu ne la connais pas)", "pour la réaction du marché, cite seulement la variation du cours fournie, sans en déduire de cause certaine ; si aucune dépêche ne parle vraiment de l'événement, dis-le simplement");
    donnees = Object.assign(donnees, { publie: null, depeches: r.depeches, reseaux: r.reseaux && r.reseaux.length ? r.reseaux : undefined, dejaEcrit: r.dejaEcrit || undefined, debut: r.debut, maintenant: r.maintenant, consigneDepeches: "surLEvenement vrai : la dépêche cite l'événement ; faux : actualité du titre le même jour, à ne pas présenter comme le contenu de l'événement", coursDepuisLeDebut: r.cours ? { variationPct: r.cours.var, avant: r.cours.avant, dernier: r.cours.dernier, devise: r.cours.devise } : null });
  }
  if (r.depot) {
    // dépôt réglementaire (10-Q, 10-K) : statut vérifié sur EDGAR, extrait de la partie II du rapport s'il est déposé, dépêches du jour
    sys = consigne.replace(/Une annonce économique[^.]*\./, "Un dépôt réglementaire attendu (rapport trimestriel ou annuel auprès de la SEC, le gendarme de la Bourse américaine) vient d'être vérifié sur EDGAR, le registre officiel de la SEC.")
      .replace(/dans cet ordre : 1\)[^;]*;/, "dans cet ordre : 1) le statut du dépôt (déposé ou non à la date limite, avis de retard) et, si un extrait du rapport est fourni, ce qu'il apprend de neuf : chiffres clés du trimestre comparés à l'an passé, conclusion sur le contrôle interne des comptes, procédures judiciaires et enquêtes, risques nouveaux (garde les deux ou trois points les plus lourds) ; sinon ce qu'en disent les dépêches fournies (seulement celles qui en parlent), comparé aux deux scénarios préparés le matin ;")
      .replace("ne décris pas la réaction du marché (tu ne la connais pas)", "pour la réaction du marché, cite seulement la variation du cours fournie, sans en déduire de cause certaine ; distingue ce qui est officiel (EDGAR, extrait du rapport) de ce que rapportent les dépêches");
    donnees = Object.assign(donnees, { publie: r.depot.statut, extraitDuRapport: r.depot.extraitDuRapport, depeches: r.depeches,
      coursDeLaSeance: r.cours ? { variationPct: r.cours.var, veille: r.cours.avant, dernier: r.cours.dernier, devise: r.cours.devise } : null });
  }
  if (r.depot8k) {
    // 8-K hors résultats (11 déc. 2026, NXPI 1.01 et 2.03 resté sans analyse) : on lit le TEXTE du dépôt rangé par le veilleur GitHub,
    // pas seulement les dépêches, et l'annonce reste propre à la société (le modèle l'avait rattachée aux titres de l'IA, relecture refusée)
    sys = consigne.replace(/Une annonce économique[^.]*\./, "Une société suivie vient de déposer un document officiel (8-K, 6-K ou déclaration d'actionnaire) auprès de la SEC (le gendarme de la Bourse américaine) : une annonce officielle propre à cette société (accord, dette, dirigeants, acquisition, restructuration). Son texte est fourni (texteDuDepot).")
      .replace(/Écris 3 à 5 phrases simples en français, dans cet ordre : [\s\S]*?contredire\)\./, "Écris 3 à 5 phrases simples en français, dans cet ordre : 1) ce que dit réellement le dépôt d'après son texte (nature de l'opération, parties, montants, durée, conditions) ; 2) ce que cela change concrètement pour la société (dette, trésorerie, activité, dirigeants), en proportion de sa taille si les données le permettent ; 3) la limite de cette lecture (ce que le texte ne dit pas). Ne rattache l'annonce à aucun autre titre ni à un thème de marché si le texte du dépôt ne le fait pas.")
      .replace("ne décris pas la réaction du marché (tu ne la connais pas)", "pour la réaction du marché, cite seulement la variation du cours fournie, sans en déduire de cause certaine ; distingue ce qui est officiel (texte du dépôt) de ce que rapportent les dépêches ; si aucun cours n'est fourni, n'en parle pas du tout");
    donnees = { annonce: e.nom, heure: e.heure, publie: r.depot8k.statut, rubriques: r.depot8k.rubriques, texteDuDepot: r.depot8k.texte,
      depeches: r.depeches, coursDeLaSeance: r.cours ? { variationPct: r.cours.var, veille: r.cours.avant, dernier: r.cours.dernier, devise: r.cours.devise } : null,
      refusDeLaVersionPrecedente: r.refusPrecedent || undefined };
  }
  return { sys, donnees, cas: r.depot8k ? "depot8k" : r.depot ? "depot" : r.depeches ? "evenement" : "chiffre" };
}
async function envoiClaude(env, sys, donnees) {
  let res, j;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_KEY, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
      body: JSON.stringify({ model: "claude-sonnet-5-5", max_tokens: 600, thinking: { type: "between_tools" }, output_config: { effort: "low" }, fallbacks: "default",
        system: sys, messages: [{ role: "user", content: JSON.stringify(donnees, null, 1) }] })
    });
    j = await res.json();
  } catch (x) { return { erreur: "réseau : " + String(x) }; }
  const jetons = j && j.usage ? { entree: j.usage.input_tokens || 0, sortie: j.usage.output_tokens || 0 } : null;
  if (!res.ok) {
    const msg = (j && j.error && j.error.message) || ("HTTP " + res.status);
    // crédit épuisé, clé invalide, accès refusé, trop de requêtes : pause de 24 h
    const arret = [401, 403, 429].includes(res.status) || /credit|balance|billing|quota/i.test(msg);
    return { erreur: msg, arret, jetons };
  }
  if (j.stop_reason === "refusal") return { erreur: "refus", jetons };
  let texte = (j.content || []).filter(b => b.type === "text").map(b => b.text).join(" ").replace(/[\u2013\u2014]/g, ",").replace(/\s+/g, " ").trim();
  // texte coupé ou trop long : on garde jusqu'à la dernière phrase complète (on ne jette jamais un texte payé pour sa longueur)
  if (j.stop_reason === "max_tokens" || texte.length > 1200) { const k = texte.slice(0, 1200).lastIndexOf(". "); texte = k > 80 ? texte.slice(0, k + 1) : texte.slice(0, 1200); }
  if (j.stop_reason === "max_tokens" && texte.length < 60) return { rejet: "coupé avant la fin de la 1re phrase (jetons épuisés)", jetons, texteEcarte: texte };
  const rejet = controle(texte, donnees);
  return rejet ? { rejet, jetons, texteEcarte: texte } : { texte, jetons };
}
// Contrôle du texte avant affichage
// Nombres qu'un texte peut citer sans les trouver tels quels dans les données : même valeur écrite autrement (3,10 pour 3,1) et écart
// entre le publié, l'attendu et le précédent (« un recul de 1,1 point »). 22 déc. 2026 : des textes justes étaient jetés pour cela.
function nbTolere(n, donnees) {
  const v = Math.abs(parseFloat(String(n).replace(",", "."))); if (!isFinite(v)) return false;
  const lis = x => (String(x == null ? "" : x).match(/-?\d+(?:[.,]\d+)?/g) || []).map(y => parseFloat(y.replace(",", ".")));
  const A = [donnees && donnees.publie, donnees && donnees.attendu, donnees && donnees.precedent].map(lis), T = A.flat();
  if (T.some(x => Math.abs(Math.abs(x) - v) < 1e-9)) return true;
  for (let i = 0; i < 3; i++) for (let k = i + 1; k < 3; k++) for (const a of A[i]) for (const b of A[k]) if (Math.abs(Math.abs(a - b) - v) < 0.0051 || (b && Math.abs(Math.abs((a - b) / b) * 100 - v) < 0.51) || (a && Math.abs(Math.abs((a - b) / a) * 100 - v) < 0.51)) return true;   // écart, ou variation en %
  return false;
}
// Texte trop long : gardé jusqu'à la dernière phrase complète (un texte juste était refusé pour 5 caractères de trop, 18 déc. 2026)
function couper(t, max) { if (t.length <= max) return t; const k = t.slice(0, max).search(/[.!?](?=[^.!?]*$)/); return k > max * 0.5 ? t.slice(0, k + 1) : t; }
function controle(t, donnees) {
  if (!t || t.length < 60) return "texte vide";
  { const x = sensContredit(t, donnees && donnees.sens); if (x) return x; }
  // filtre anti conseil supprimé le 9 déc. 2026 à la demande de tHIBS (il jetait des textes justes, ex. « achète » au sens économique)
  // chaque nombre avec décimale ou pourcentage doit apparaître dans les données fournies
  const source = JSON.stringify(donnees).replace(/\s/g, "");
  const nombres = (t.match(/\d+(?:[.,]\d+)?\s?%|\d+[.,]\d+/g) || []).map(x => x.replace(/\s/g, "").replace("%", ""));
  for (const n of nombres) { const a = n.replace(",", "."), b = n.replace(".", ","); if (!source.includes(a) && !source.includes(b) && !nbTolere(n, donnees)) return "chiffre absent des données : " + n; }
  return null;
}

// ---------- Analyses 1/3 et 2/3 par Claude Haiku 5.5 (22 déc. 2026, accord de tHIBS) ----------
// Les quotas gratuits s'épuisaient presque chaque jour : cartes vides ou servies le lendemain. Haiku écrit, puis relit dans un appel séparé
// avec la consigne du relecteur ; une correction au plus, puis une version strictement factuelle, pour ne jamais laisser la carte vide.
// Dépense suivie à part (claude.json, champ haiku) et comptée dans le même plafond mensuel (PLAF.dollarsMois) ; HAIKU_MAX_JOUR analyses par jour.
// Haiku bloqué (plafond, clé, panne) : les IA gratuites reprennent la main.
const PRIX_H = { entree: 0.1 / 1e6, sortie: 0.5 / 1e6 }, HAIKU_MAX_JOUR = 60;
// reflechir : réservé à la relecture. À la rédaction, la réflexion coûtait les trois quarts de la dépense (0,43 centime par analyse, 22 déc. 2026)
// et finissait parfois le quota de jetons avant le texte.
async function haikuAppel(env, sys, user, conso, reflechir = false) {
  NREQ++;
  let res, j;
  try {
    res = await fetch("https://api.anthropic.com/v1/messages", { method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_KEY, "anthropic-version": "2026-10-21" },
      body: JSON.stringify({ model: "claude-haiku-5-5", max_tokens: reflechir ? 2500 : 900, output_config: { effort: "low" }, thinking: { type: reflechir ? "adaptive" : "disabled" }, system: sys, messages: [{ role: "user", content: user }] }) });
    j = await res.json();
  } catch (x) { return { erreur: "réseau : " + String(x).slice(0, 120) }; }
  if (j && j.usage) { conso.appels++; conso.entree += j.usage.input_tokens || 0; conso.sortie += j.usage.output_tokens || 0; }
  if (!res.ok) { const msg = String((j && j.error && j.error.message) || "HTTP " + res.status).slice(0, 200);
    return { erreur: msg, arret: [401, 403].includes(res.status) || /credit|balance|billing/i.test(msg) ? 24 * 36e5 : 15 * 60e3 }; }
  if (j.stop_reason === "refusal") return { erreur: "refus du modèle" };
  try { return { o: scJson((j.content || []).filter(b => b.type === "text").map(b => b.text).join("")) }; } catch (x) { return { illisible: true, erreur: "réponse illisible (" + j.stop_reason + ")" }; }
}
async function analyseHaiku(env, e, r, doc, imp, ev = false) {
  if (!env.ANTHROPIC_KEY || !env.GH_TOKEN) return { bloque: "pas de clé Claude" };
  const cle = (e.jour + " " + e.heure + " " + e.nom).slice(0, 150) + (e.relance ? " #" + e.relance : "");
  NREQ++; const { data, sha } = await lireCompteur(env), c = remettreANeuf(data, Date.now()), h = c.haiku;
  if (h.pause && Date.now() < Date.parse(h.pause)) return { bloque: "Haiku en pause jusqu'à " + h.pause };
  if ((c.dollarsMois || 0) + h.dollars >= PLAF.dollarsMois - 0.01) return { bloque: "dépense du mois atteinte" };
  if (h.nJour >= HAIKU_MAX_JOUR) return { bloque: "plafond du jour Haiku atteint" };
  if ((h.cles[cle] || 0) >= (ev ? 9 : 3)) return { bloque: "essais Haiku déjà faits pour cette annonce" };
  h.cles[cle] = (h.cles[cle] || 0) + 1; h.nJour++; h.n++;
  NREQ++; if (!(await ecrireCompteur(env, c, sha))) return { reserve: true, bloque: "réservation refusée (un autre tour s'en occupe)" };
  const conso = { appels: 0, entree: 0, sortie: 0 };
  let a; try { a = await haikuEcrire(env, e, r, doc, imp, ev, conso); } catch (x) { a = { bloque: String(x).slice(0, 160) }; }
  const cout = conso.entree * PRIX_H.entree + conso.sortie * PRIX_H.sortie;
  for (let k = 0; k < 3; k++) {
    try {
      NREQ += 2; const { data: d0, sha: s2 } = await lireCompteur(env), d = remettreANeuf(d0, Date.now()), H = d.haiku;
      H.appels += conso.appels; H.entree += conso.entree; H.sortie += conso.sortie; H.dollars = Math.round((H.dollars + cout) * 1e6) / 1e6;
      if (a.arret) H.pause = new Date(Date.now() + a.arret).toISOString();
      H.dernier = { annonce: e.nom, a: new Date().toISOString(), ok: !!a.texte, mode: a.mode || null, rejet: a.rejet || a.bloque || null, cout: Math.round(cout * 1e6) / 1e6, jetons: conso, journal: (a.log || []).slice(-6) };
      if (await ecrireCompteur(env, d, s2)) break;
    } catch (x) { break; }
  }
  return a;
}
async function haikuEcrire(env, e, r, doc, imp, ev, conso) {
  const log = [], donnees = await anDonnees(env, e, r, doc), K = anConsignes(r, donnees, ev), modeles = ["claude-haiku-5-5"];
  if (!ev) {
    const P = (r.depot8k || r.depot || r.communique || donnees.societe ? HK_SOCIETE : HK_MACRO) + (r.depot8k ? an8kSens(r.depot8k.rubriques) : "");
    Object.assign(K, { redac: P, synth: P + " Le champ analyse est ta version précédente : garde ce qui est juste.", relire: HK_RELIRE + (r.depot8k ? an8kSens(r.depot8k.rubriques) : "") });
    if (r.depot8k) { delete donnees.coursDeLaSeance; delete donnees.depeches; }   // le texte officiel suffit, le cours et les dépêches faisaient dévier
  }
  if (!ev) { delete donnees.contexteDuMatin; if (donnees.marche) delete donnees.marche.indicateurs; }
  if (!ev) delete donnees.watchlistParSecteur;   // titres rattachés au hasard, puis refusés par la relecture ; la carte montre déjà les titres liés (table fixe)
  const rediger = async (sys, extra, err) => {
    for (let k = 0; k < 2; k++) {
      const w = await haikuAppel(env, sys, JSON.stringify(Object.assign({ donnees }, extra, err ? { aCorriger: err } : {})), conso);
      if (w.illisible) { err = "réponds par l'objet JSON demandé, rien d'autre"; continue; }
      if (!w.o) return { panne: w };
      const g = anRegles(w.o, donnees, K.L); if (g.o) return { o: g.o };
      err = g.erreur; log.push("règles : " + err);
    }
    return { err };
  };
  const fini = (o, mode, etiquette) => ({ texte: o.texte, resume: o.resume, filtre: o.filtre, mode, modeles, log, etiquette });
  let a = await rediger(K.redac, {});
  if (a.panne) return { bloque: a.panne.erreur, arret: a.panne.arret, log };
  let raison = a.err;
  for (let k = 0; a.o && k < 2; k++) {
    const v = await haikuAppel(env, K.relire, JSON.stringify({ donnees, analyse: a.o }), conso, true);
    if (!v.o) { if (v.arret) return { bloque: v.erreur, arret: v.arret, log }; log.push("relecture illisible"); continue; }
    if (v.o.ok === true) return fini(a.o, "relu", "analyse Haiku, relue");
    raison = String(v.o.raison || "refus sans raison").slice(0, 300); log.push("relecteur : " + raison);
    if (k === 1) break;
    const s = await rediger(K.synth, { analyse: a.o, objections: { objections: [{ champ: "relecture", critique: raison, gravite: "forte" }] } }, "relecteur : " + raison);
    if (s.panne) return { bloque: s.panne.erreur, arret: s.panne.arret, log };
    if (!s.o) { raison = s.err; break; }
    a = s;
  }
  if (ev) return { rejet: "relecture : " + raison, log, modeles };
  // Dernier recours : les faits des données, sans aucune interprétation, contrôlés par les règles du serveur
  const f = await rediger("Tu écris pour un investisseur débutant. À partir des données fournies, dis UNIQUEMENT les faits, en 2 à 4 phrases simples et complètes en français (250 à 600 caractères) : ce qui est publié ou déposé, comparé à l'attendu et au précédent s'ils existent, " +
    "ou ce que dit le texte officiel du dépôt (opération, parties, montants, dates, conditions). Aucune cause, aucune conséquence, aucun titre rattaché, aucune réaction du marché. N'écris aucun chiffre absent des données. Aucune source ni média cité, aucun tiret long, aucun conseil. " +
    "Réponds uniquement par un objet JSON {\"texte\": \"...\"}.", {}, "évite cette erreur d'une version précédente : " + raison);
  if (f.o) return fini(f.o, "factuel", "analyse Haiku, faits seulement");
  return { rejet: "rédaction : " + (f.err || (f.panne || {}).erreur || raison), log, modeles };
}

// ---------- Analyses écrites 1/3 et 2/3 (secours depuis le 22 déc. 2026) : IA gratuites qui débattent, puis relecture (8 déc. 2026) ----------
// Importance 3/3 : Claude (payant, plafonné, ci-dessus). 1/3 : un rédacteur, puis un relecteur d'une AUTRE famille de modèles.
// 2/3 : un rédacteur, un contradicteur d'une autre famille qui cherche les failles, une synthèse, puis un relecteur d'une autre famille.
// Format imposé : faits, thèse, contre-thèse, ce qui confirmerait, ce qui invaliderait, soupçon du matin, niveau de confiance.
// Règles serveur (mots interdits, aucune source, tout chiffre présent dans les données) ; refusé = rien d'affiché (la lecture du serveur reste).
// Fournisseurs gratuits : Gemini, Groq, Cerebras (CEREBRAS_KEY), Mistral (MISTRAL_KEY). Sans clé, le fournisseur est ignoré.
// Ordre réglable sans toucher au code : AN_MODELES = « fournisseur:modèle,… ». Plafond AN_MAX_JOUR (40). Compteur data/meta/analyses.json.
// Essai sans écriture : /analyse-test (dernière annonce publiée) ou /analyse-test?nom=…&imp=2
const AN_FOURN = {
  groq: { url: "https://api.groq.com/openai/v1/chat/completions", cle: "GROQ_KEY" },
  cerebras: { url: "https://api.cerebras.ai/v1/chat/completions", cle: "CEREBRAS_KEY" },
  mistral: { url: "https://api.mistral.ai/v1/chat/completions", cle: "MISTRAL_KEY" },
};
const AN_DEF = "cerebras:gpt-oss-120b,groq:openai/gpt-oss-120b,cerebras:qwen-3.8-27b,mistral:mistral-medium-latest,gemini:gemini-flash-latest,groq:qwen/qwen3.8-27b,mistral:mistral-small-latest";
const AN_CPT = "data/meta/analyses.json";
const anFamille = m => /gemini/i.test(m) ? "gemini" : /gpt-oss/i.test(m) ? "gpt-oss" : /qwen/i.test(m) ? "qwen" : /mistral|magistral/i.test(m) ? "mistral" : /llama/i.test(m) ? "llama" : /glm|zai/i.test(m) ? "glm" : m;
function anListe(env) {
  return String(env.AN_MODELES || AN_DEF).split(",").map(x => x.trim()).filter(Boolean).map(x => { const i = x.indexOf(":"); return [x.slice(0, i), x.slice(i + 1)]; })
    .filter(([f]) => f === "gemini" ? env.GEMINI_KEY : AN_FOURN[f] && env[AN_FOURN[f].cle]);
}
const AN_REGLES = "Règles de raisonnement. 1) Distingue toujours une cause (un mécanisme économique nommé et direct : taux, dollar, demande, marges, stocks, coûts de financement), " +
  "une corrélation (deux choses qui vont souvent ensemble sans lien prouvé) et une coïncidence ; n'écris « parce que », « entraîne » ou « provoque » que si tu nommes le mécanisme, sinon écris « va souvent avec » ou abstiens-toi. " +
  "2) Un seul chiffre ne fait pas une tendance ; un écart faible avec l'attendu change peu de choses, dis-le franchement. 3) Cherche l'explication la plus simple avant la plus spectaculaire (effet de base, saison, révision du mois précédent, élément déjà attendu). " +
  "4) Confiance « forte » seulement si l'écart est net ET va dans le même sens que les publications précédentes ou le contexte fourni ; « faible » si l'écart est petit, isolé ou contredit. " +
  "5) Ne décris aucune réaction de marché, sauf une variation de cours fournie, et sans en déduire de cause certaine. " +
  "Règles de texte. N'écris AUCUN chiffre absent des données fournies (dans le doute, pas de chiffre) ; nombres à la française (virgule décimale). Français simple, phrases complètes, explique un terme technique entre parenthèses. " +
  "Aucun nom de média, d'agence, de site ou de source. Aucun tiret cadratin ni demi-cadratin. Jamais de conseil ni d'objectif de cours, et n'emploie pas ces mots : achat, acheter, vendre, vente, revente, opportunité, recommander, conseiller (seul le nom officiel d'un indicateur, comme « ventes au détail », est permis). N'invente aucun fait, aucune date, aucune déclaration, et ne cite aucune société ni aucun titre absent des données (la watchlist fournie est la seule liste permise).";
const AN_FORMAT = "Réponds uniquement par un objet JSON {\"texte\": \"...\"}. Le texte : un seul paragraphe de 4 à 6 phrases, 900 caractères au plus, qui fait comprendre vite au lecteur l'information et ses conséquences. Dans cet ordre : " +
  "1) ce qui est publié, comparé à l'attendu et au précédent, et si l'écart est grand, petit ou nul (s'il est petit, dis que l'annonce change peu de choses) ; " +
  "2) le contexte qui donne son sens au chiffre (tendance des publications précédentes, banque centrale, thème du moment fourni) ; " +
  "3) l'enchaînement concret vers les taux, la devise, les indices et les secteurs, puis les titres suivis vraiment concernés, au conditionnel ; " +
  "4) en une courte phrase, ce qui pourrait nuancer cette lecture (autre explication sérieuse, révision, prochaine publication qui tranchera). " +
  "Pour une société (dépôt officiel, résultats, événement) : parle d'abord de ce que disent les dépêches et le cours fournis sur elle, puis de son secteur et des titres suivis du même secteur ; ne parle de taux, de dollar ou de banque centrale que si les données les relient directement à elle, et s'il n'y a ni attendu ni précédent, ne parle pas d'écart. " +
  "Le lecteur veut absorber une information fiable, pas des questions : tranche quand les données le permettent, nuance seulement quand c'est nécessaire. Pas de titre, pas de liste, pas d'intertitre.";
const AN_REDAC = "Tu es l'analyste de TRADY, l'outil d'un investisseur particulier débutant en progrès dont l'horizon va de 1 jour à 2 semaines. Une annonce de l'agenda économique vient d'être publiée (données JSON : l'annonce, l'attendu, le précédent, les scénarios préparés le matin, le contexte du marché, la watchlist, éventuellement la société et ses publications passées). " +
  "Prends du recul avant d'écrire : cherche la lecture la plus juste, vérifie qu'elle tient face à une autre explication, puis écris un texte clair et affirmé là où c'est solide. " + AN_FORMAT + " " + AN_REGLES +
  " Si les données contiennent aCorriger, c'est le refus de ta version précédente : corrige exactement ce point.";
const AN_CONTRA = "Tu es le contradicteur. Un autre modèle a écrit l'analyse d'une annonce économique (champ analyse) à partir des données fournies (champ donnees). Ton rôle : en trouver les failles, sans complaisance et sans chicaner sur le style. " +
  "Cherche : un lien de cause affirmé sans mécanisme, un raccourci, une erreur de sens économique (ex. inflation plus haute : taux plus hauts ; chômage plus haut : taux plus bas ; taux directeur plus haut : devise plus forte), " +
  "une explication plus simple oubliée, un contexte important absent, une affirmation trop sûre ou au contraire une nuance inutile qui noie l'information, un chiffre ou un fait absent des données, un scénario du matin mal lu, un titre de la watchlist rattaché à tort. " +
  "Dis aussi ce qui est solide. Réponds uniquement par un objet JSON {\"objections\": [{\"critique\": \"...\", \"gravite\": \"forte|faible\"}], \"solide\": \"...\", \"autreThese\": \"une thèse concurrente sérieuse, ou chaîne vide\", \"confianceJuste\": \"faible|moyenne|forte\"}.";
const AN_SYNTH = "Tu reçois les données d'une annonce économique (donnees), une première analyse (analyse) et les objections d'un contradicteur d'un autre modèle (objections). " +
  "Écris la version finale. Garde ce qui est solide, corrige ce que les objections fondées montrent (erreur, raccourci, contexte oublié, affirmation trop sûre), écarte les objections qui ne le sont pas, sans mentionner le débat, les objections ni les modèles. " +
  "Le texte final doit se lire comme une analyse sûre d'elle là où les données le permettent, prudente seulement là où c'est nécessaire. " + AN_FORMAT + " " + AN_REGLES +
  " Si les données contiennent aCorriger, c'est le refus de ta version précédente par le relecteur : corrige exactement ce point.";
const AN_RELIRE = "Tu relis, avant publication, l'analyse d'une annonce économique écrite par un autre modèle pour un investisseur débutant (champ analyse), à partir des données fournies (champ donnees). Vérifie avec sévérité : " +
  "a) le sens économique de chaque enchaînement est juste ; b) tout chiffre cité figure dans les données ; c) aucun fait, date ou déclaration n'est inventé ; " +
  "d) aucun lien de cause n'est affirmé sans mécanisme nommé, aucune corrélation n'est présentée comme une cause ; e) le texte fait comprendre l'information et ses conséquences sans noyer le lecteur de questions, et sa prudence est proportionnée à la taille de l'écart ; " +
  "f) aucun titre de la watchlist n'est rattaché à tort ; g) aucun conseil d'achat ou de vente, aucune source citée, français clair. Une imprécision de style n'est pas une erreur ; un raccourci ou un effet douteux en est une. " +
  "Réponds uniquement par un objet JSON {\"ok\": true} ou {\"ok\": false, \"raison\": \"le point précis à corriger\"}.";

// 8-K hors résultats (11 déc. 2026, NXPI) : l'annonce est propre à la société, lue dans le texte du dépôt
const AN_8K = "Cas particulier : l'annonce est un dépôt 8-K d'une société (texteDuDepot = son texte officiel). L'analyse dit d'abord ce que contient réellement ce texte (opération, parties, montants, durée, conditions), puis ce que cela change pour la société elle-même. " +
  "Elle ne rattache l'annonce à aucun autre titre ni à un thème de marché que le texte du dépôt ne nomme pas, et ne dit rien de l'effet sur le cours (ni hausse, ni baisse, ni absence d'effet) sauf la variation chiffrée si coursDeLaSeance est fourni (sinon, n'en parle pas du tout). N'écris ni les numéros de rubrique, ni ce qui manque dans les données : va droit à ce que le texte apprend, avec ses montants et ses dates. Reste factuelle et sobre. Si refusDeLaVersionPrecedente est présent, évite exactement cette erreur.";
// Sens des rubriques où un débutant (et un petit modèle) se trompe : IONQ, 22 déc. 2026, actions émises puis revendables lues comme « pas une émission »
const AN_8K_SENS = [
  [/^3\.02/, "La société a émis des actions nouvelles (ou des titres qui y donnent droit) hors marché, par placement privé : ce sont des actions en plus, donc une dilution pour les actionnaires existants, à mesurer si le nombre total d'actions est donné. Si le texte parle d'un supplément de prospectus pour la revente par un actionnaire (resale by the selling stockholder), il s'agit de ces mêmes actions, que leur détenteur peut maintenant céder en bourse, et la société ne reçoit rien de cette revente. Dis les deux étapes."],
  [/^5\.02/, "Distingue bien un départ, une nomination et une simple décision de rémunération, avec les dates d'effet."],
  [/^2\.03/, "La société s'est endettée : montant, taux, échéance, usage prévu si le texte les donne."],
  [/^(7\.01|8\.01)/, "Dis le contenu même de la communication (pièce 99.1 quand elle est fournie), pas le fait qu'un document a été déposé."],
  [/^5\.07/, "Dis ce que les actionnaires ont approuvé ou rejeté."]];
const an8kSens = L => { const S = AN_8K_SENS.filter(([m]) => (L || []).some(x => m.test(x))).map(x => x[1]); return S.length ? " Sens de ce dépôt : " + S.join(" ") : ""; };
// Consignes propres à Haiku (22 déc. 2026) : celles du débat gratuit demandaient secteurs, titres, nuances et confiance, d'où du remplissage
// et des sens inversés que la relecture refusait. Ici : le fait, ce qu'il veut dire, une conséquence directe, rien d'autre.
const HK_COMMUN = " Écris en français simple, phrases complètes, un seul paragraphe, 250 à 650 caractères. Le lecteur est un investisseur débutant : explique un terme technique entre parenthèses. " +
  "Aucun chiffre, date, tendance ou déclaration absent des données ; nombres à la française, avec leur unité. N'écris jamais ce qui manque dans les données, ni un niveau de confiance, ni une source, ni un numéro de rubrique, ni un conseil. Aucun autre titre que la société de l'annonce. Aucun tiret long. " +
  "Si aCorriger ou refusDeLaVersionPrecedente est présent, corrige exactement ce point. Réponds uniquement par un objet JSON {\"texte\": \"...\"}.";
const HK_MACRO = "Tu expliques un chiffre économique qui vient de sortir. 1) Le chiffre publié, comparé à l'attendu et au précédent, en disant si l'écart est petit ou net. 2) Ce que cet indicateur mesure et ce que ce chiffre dit de l'économie du pays. 3) Une seule conséquence directe, au conditionnel, pour la banque centrale du pays, les taux ou la devise, seulement si elle est claire. " +
  "Sens à respecter : activité, emploi ou inflation plus forts que prévu, taux et devise plutôt en hausse ; plus faibles, plutôt en baisse ; moins de chômage ou d'inscriptions au chômage, c'est un emploi plus solide ; stocks de pétrole en baisse, prix du pétrole plutôt soutenu. Si l'écart est petit, dis que l'annonce change peu de choses et arrête-toi là." + HK_COMMUN;
const HK_SOCIETE = "Tu expliques une publication officielle d'une société cotée (résultats, rapport, communiqué, dépôt à la SEC). Pars du texte officiel fourni. 1) Ce que la société annonce vraiment : opération, parties, montants, dates, conditions, ou chiffres publiés comparés à l'attendu et à l'an passé. Le plus important d'abord, le reste omis. " +
  "2) Ce que cela change concrètement pour elle (activité, dette, nombre d'actions, bénéfice, dirigeants), sans exagérer et seulement si le texte le permet. Ne dis pas qu'une prévision est relevée ou abaissée si l'ancienne n'est pas donnée. Ne parle pas du cours de bourse." + HK_COMMUN;
const HK_RELIRE = "Tu relis, avant publication, une courte analyse (champ analyse) destinée à un investisseur débutant, à partir des données officielles (champ donnees). Refuse seulement si une phrase est fausse ou trompeuse : chiffre ou fait contraire aux données ou inventé, sens économique inversé, unité fausse, conséquence attribuée à tort. " +
  "Une nuance, un mot discutable, une omission ou une préférence de style ne justifient jamais un refus. Réponds uniquement par un objet JSON {\"ok\": true} ou {\"ok\": false, \"raison\": \"une phrase courte : le point faux et la bonne version\"}.";
// Événement sans chiffre (audition, conférence, journée investisseurs) : « ce qui en sort », 10 déc. 2026
const AN_L_EV = { resume: [30, 200], texte: [200, 1100] };
const AN_FORMAT_EV = "Réponds uniquement par un objet JSON {\"filtre\": \"oui|partiel|non\", \"resume\": \"...\", \"texte\": \"...\"}. filtre : oui si des dépêches parues après le début rapportent le contenu réel de l'événement (déclarations, décisions, annonces, chiffres, réactions de participants), partiel si seulement quelques bribes, non si rien n'a filtré. " +
  "resume : une seule phrase de 180 caractères au plus qui dit ce qui en sort, ou clairement qu'aucune information n'a filtré à cette heure. texte : un paragraphe de 4 à 6 phrases, 900 caractères au plus, dans cet ordre : " +
  "1) ce qui en sort réellement selon les dépêches parues après le début et leurs extraits (faits précis, qui a dit quoi), ou, si rien n'a filtré, le dire franchement et rappeler ce qui était en jeu ; " +
  "2) lequel des deux scénarios du matin est le plus proche, ou aucun ; 3) la variation du cours fournie, sans l'attribuer avec certitude à l'événement si une autre actualité du jour peut l'expliquer ; " +
  "4) les titres suivis du même secteur qui pourraient être concernés, au conditionnel, et ce qui reste à surveiller (compte rendu officiel, déclarations d'élus, suite de la procédure). Pas de titre, pas de liste.";
const AN_REGLES_EV = "Règles. Les dépêches marquées apresLeDebut faux ou les articles d'avant-première décrivent ce qui était attendu, pas ce qui s'est passé : ne les présente jamais comme le contenu de l'événement. " +
  "Un message des réseaux sociaux (champ reseaux) n'est jamais un fait : cite-le seulement comme une rumeur non confirmée, et seulement s'il apporte quelque chose. N'invente aucun fait, aucune déclaration, aucune date, aucun chiffre absent des données (nombres à la française). " +
  "Ne parle ni de taux, ni de banque centrale, ni d'inflation, sauf si une dépêche sur l'événement les relie directement à lui. Aucun nom de média, d'agence, de site ou de source. Aucun tiret cadratin ni demi-cadratin. " +
  "Jamais de conseil ni d'objectif de cours, et n'emploie pas ces mots : achat, acheter, vendre, vente, revente, opportunité, recommander, conseiller. Ne cite aucune société ni aucun titre absent des données. Français simple, phrases complètes.";
const AN_REDAC_EV = "Tu es l'analyste de TRADY, l'outil d'un investisseur particulier débutant (horizon de 1 jour à 2 semaines). Un événement sans chiffre concernant une société suivie (audition, conférence, journée investisseurs, discours) a commencé à l'heure debut et nous sommes à l'heure maintenant (données JSON : l'événement, son sujet, les scénarios du matin, la variation du cours depuis le début, les dépêches avec parfois un extrait de leur contenu, les messages des réseaux sociaux). " +
  "Ta tâche : dire ce qui en sort, comme un journaliste qui a lu toutes les dépêches. " + AN_FORMAT_EV + " " + AN_REGLES_EV + " Si les données contiennent aCorriger, c'est le refus de ta version précédente : corrige exactement ce point.";
const AN_SYNTH_EV = "Tu reçois les données d'un événement sans chiffre (donnees), un compte rendu (analyse) et une critique (objections). Écris la version finale en corrigeant ce que la critique montre, sans la mentionner. " + AN_FORMAT_EV + " " + AN_REGLES_EV +
  " Si les données contiennent aCorriger, c'est le refus de ta version précédente par le relecteur : corrige exactement ce point.";
const AN_RELIRE_EV = "Tu relis, avant publication, le compte rendu d'un événement sans chiffre écrit par un autre modèle (champ analyse) à partir des données fournies (champ donnees). Vérifie avec sévérité : " +
  "a) chaque fait affirmé (déclaration, décision, chiffre) figure dans les dépêches, leurs extraits ou les données ; b) une avant-première ou une dépêche parue avant le début n'est pas présentée comme le contenu de l'événement ; " +
  "c) une rumeur des réseaux n'est pas présentée comme un fait ; d) si rien de réel n'a filtré, le texte et le resume le disent clairement, et filtre vaut non ; e) la variation du cours n'est pas attribuée avec certitude à l'événement ; " +
  "f) aucun conseil d'achat ou de vente, aucune source citée. Ne refuse pas pour le style, ni parce qu'il manque un contexte économique général. Réponds uniquement par un objet JSON {\"ok\": true} ou {\"ok\": false, \"raison\": \"le point précis à corriger\"}.";

// Complément d'un compte rendu déjà publié (donnees.dejaEcrit) : seulement ce qui est neuf, sans répéter
const AN_L_CPL = { resume: [30, 200], texte: [80, 700] };
const AN_FORMAT_CPL = "Réponds uniquement par un objet JSON {\"filtre\": \"oui|partiel|non\", \"resume\": \"...\", \"texte\": \"...\"}. Un compte rendu a déjà été publié (donnees.dejaEcrit) : ne le réécris pas et ne le répète pas. " +
  "texte : 2 à 4 phrases, 600 caractères au plus, qui COMPLÈTENT ce compte rendu avec seulement ce qu'apportent de neuf les dépêches et messages marqués nouvelle (faits précis, qui a dit quoi), en disant si cela confirme, précise ou contredit ce qui était déjà écrit, et la variation du cours si elle a nettement changé. " +
  "Si les nouveautés n'apportent rien de neuf sur l'événement, dis-le en une phrase. resume : une phrase de 180 caractères au plus qui dit ce qui en sort au total, compte rendu déjà publié compris. filtre : pour l'ensemble, oui, partiel ou non. Pas de titre, pas de liste.";
const AN_REDAC_CPL = AN_REDAC_EV.replace(/Ta tâche : [\s\S]*$/, "Ta tâche : compléter le compte rendu déjà publié. " + AN_FORMAT_CPL + " " + AN_REGLES_EV + " Si les données contiennent aCorriger, c'est le refus de ta version précédente : corrige exactement ce point.");
const AN_SYNTH_CPL = "Tu reçois les données d'un événement sans chiffre (donnees, avec le compte rendu déjà publié dans dejaEcrit), un complément (analyse) et une critique (objections). Écris la version finale du complément en corrigeant ce que la critique montre, sans la mentionner. " + AN_FORMAT_CPL + " " + AN_REGLES_EV +
  " Si les données contiennent aCorriger, c'est le refus de ta version précédente par le relecteur : corrige exactement ce point.";
const AN_RELIRE_CPL = AN_RELIRE_EV.replace("le compte rendu d'un événement sans chiffre écrit par un autre modèle (champ analyse)", "le complément au compte rendu déjà publié (donnees.dejaEcrit) d'un événement sans chiffre, écrit par un autre modèle (champ analyse)")
  .replace("Ne refuse pas pour le style", "Refuse aussi un complément qui répète surtout le compte rendu déjà publié. Ne refuse pas pour le style");

// Un appel à un modèle gratuit (JSON attendu). 429 : le modèle est mis en pause (jusqu'au lendemain 9h10 à Paris si quota du jour).
async function anAppel(env, P, f, m, sys, user, log) {
  if (NREQ > 46) { log.push("budget de requêtes de la minute atteint"); return null; }
  NREQ++;
  let r;
  try {
    if (f === "gemini") {
      r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(m) + ":generateContent", {
        method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
        body: JSON.stringify({ systemInstruction: { parts: [{ text: sys }] }, contents: [{ role: "user", parts: [{ text: user }] }],
          generationConfig: { temperature: 0.3, maxOutputTokens: 8000, responseMimeType: "application/json" } }) });
      if (r.ok) { const j = await r.json(); const t = ((((j.candidates || [])[0] || {}).content || {}).parts || []).filter(p => !p.thought).map(p => p.text || "").join(""); if (t.trim()) return t; log.push(m + " : réponse vide"); return null; }
    } else {
      const F = AN_FOURN[f];
      r = await fetch(F.url, { method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + env[F.cle] },
        body: JSON.stringify(Object.assign({ model: m, temperature: 0.3, response_format: { type: "json_object" }, messages: [{ role: "system", content: sys }, { role: "user", content: user }] },
          f === "mistral" ? { max_tokens: 3000 } : { max_completion_tokens: 6000 },
          /gpt-oss/.test(m) ? { reasoning_effort: "medium" } : f === "groq" && /qwen/.test(m) ? { reasoning_format: "hidden" } : {})) });
      if (r.ok) { const j = await r.json(); const t = (((j.choices || [])[0] || {}).message || {}).content || ""; if (String(t).trim()) return String(t); log.push(m + " : réponse vide"); return null; }
    }
  } catch (x) { log.push(f + ":" + m + " : " + String(x).slice(0, 120)); return null; }
  const tout = await r.text().catch(() => "");
  log.push(f + ":" + m + " : " + r.status + " " + tout.slice(0, 140));
  if (r.status === 429) {
    const jourEpuise = /per ?day|PerDay|requests per day|RPD|TPD|daily/i.test(tout), ra = Number(r.headers.get("retry-after")) || 0;
    let fin = Date.now() + Math.max(120, Math.min(ra, 3600)) * 1000;
    if (jourEpuise) { const offP = fDecal(Date.now(), "Europe/Paris"), d = new Date(Date.now() + offP); d.setUTCHours(9, 10, 0, 0); let t = d.getTime() - offP; if (t <= Date.now()) t += 864e5; fin = t; }
    P.pause[f + ":" + m] = new Date(fin).toISOString();
  }
  // crédit épuisé ou clé refusée (Cerebras à 0 $, par exemple) : modèle écarté 24 h, les suivants prennent le relais
  if ([401, 402, 403].includes(r.status) || /credit|balance|billing|quota|insufficient/i.test(tout) && r.status !== 429) P.pause[f + ":" + m] = new Date(Date.now() + 864e5).toISOString();
  return null;
}
// Premier modèle disponible hors des familles exclues ; un modèle qui échoue n'est plus essayé pendant cette analyse.
async function anEssayer(env, P, excl, sys, user, log, rates) {
  for (const [f, m] of anListe(env)) {
    const k = f + ":" + m, fam = anFamille(m);
    if (excl.includes(fam) || rates.has(k) || (P.pause[k] && Date.now() < Date.parse(P.pause[k]))) continue;
    const t = await anAppel(env, P, f, m, sys, user, log);
    if (t) { try { return { k, fam, o: scJson(t) }; } catch (x) { log.push(k + " : JSON illisible"); } }
    rates.add(k);
  }
  return null;
}
// Règles serveur sur l'analyse structurée
const AN_NOMS = /ventes? (au d[ée]tail|de d[ée]tail|de maisons|de logements|de logements neufs|de maisons neuves|de logements anciens|de voitures|d'automobiles|en gros)/giu;
function anRegles(o, donnees, L = { texte: [200, 1100] }) {
  const src = JSON.stringify(donnees).replace(/\s/g, ""), out = {};
  if (L.resume && /^(oui|partiel|non)$/.test(o.filtre)) out.filtre = o.filtre;
  for (const [k, [mi, ma]] of Object.entries(L)) {
    let t = String(o[k] || "").replace(/\s*[—–]\s*/g, ", ").replace(/(?<!(?:rubriques?|pièce|jointe|Item) \d{0,2})(\d)\.(\d)/gi, "$1,$2").replace(/\s+/g, " ").trim(); t = couper(t, ma);
    if (t.length < mi) return { erreur: k + " trop court ou absent" };
    if (t.length > ma) return { erreur: k + " trop long (" + t.length + " caractères, " + ma + " au plus)" };
    { const x = sensContredit(t, donnees && donnees.sens); if (x) return { erreur: k + " : " + x }; }
    const tm = t.replace(AN_NOMS, "");   // le nom officiel d'un indicateur (« ventes au détail ») reste permis
    if (SC_SOURCE.test(t)) return { erreur: k + " : source citée" };
    // un ticker cité (NXPI, MCHP…) doit figurer dans les données : pas de société plaquée
    for (const w of t.match(/\b[A-Z]{2,5}\b/g) || []) if (!/^(PIB|BCE|FED|FMI|USA|UE|IA|CA|BPA|PER|ISM|PMI|IPC|CPI|PCE|NFP|OPEP|ETF|ADR|SEC|ZEW|IFO|EIA|BOJ|BOE|BNS|PDG|TVA|EPS|FDA|EMA|CEO|CFO|COO|CTO|ARR|GAAP|IPO|ATM|LLC|FDI|IDE|NAHB|NBS|USD|EUR|JPY|GBP|CHF|CNY|RSI|NB|OK)$/.test(w) && !src.includes(w)) return { erreur: k + " : titre absent des données (" + w + ")" };
    for (const n of t.match(/\d+(?:[.,]\d+)?\s?%?/g) || []) {
      const x = scNum(n).replace("%", ""); if (/^\d$/.test(x)) continue;
      const a = x.replace(",", "."), b = x.replace(".", ",");
      if (!src.includes(a) && !src.includes(b) && !nbTolere(x, donnees)) return { erreur: k + " : chiffre absent des données (" + n.trim() + ")" };
    }
    if (t) out[k] = t;
  }
  return { o: out };
}

// Données pour les IA gratuites : celles de Claude, plus le contexte du marché et la fiche de la société (surprises passées, croissance)
async function anDonnees(env, e, r, doc) {
  const { donnees } = await prepAnalyse(env, e, r, doc);
  const d = Object.assign({ importance: e.importance || 1 }, donnees);
  try {
    const C = await scContexte(env, Date.now());
    if (C.marche) d.marche = { resume: C.marche.resume, banquesCentrales: C.marche.banquesCentrales, indicateurs: (C.marche.indicateurs || []).map(i => ({ nom: i.nom, dernieres: (i.dernieres || []).slice(-2) })) };
    const sect = {}; for (const w of C.watchlist.titres) (sect[w.secteur || "autre"] = sect[w.secteur || "autre"] || []).push(w.t);
    d.watchlistParSecteur = sect; delete d.watchlist;
    const tk = ((e.nom || "").match(/^\s*([A-Z][A-Z0-9]{0,5}(?:[.-][A-Z]{1,2})?)\b/) || [])[1];
    if (tk && C.watchlist.titres.some(w => w.t === tk) && NREQ < 40) {
      const f = await scLire(env, "data/lib/" + tk + ".json", 6 * 36e5);
      if (f) { const R = f.radar || {}, c = f.cons || {}, xi = C.sec && C.sec[tk];
        d.societe = { ticker: tk, nom: f.nom, secteur: xi && xi.secteur, per: xi && xi.per, variationSur12MoisPct: xi && xi.p12,
          surprisesPassees: (c.hist || []).slice(-4).map(x => ({ date: x.d, bpaAttendu: x.e, bpaPublie: x.r, surprisePct: x.sp })),
          croissanceCaSurUnAnParTrimestrePct: (R.caYoyQ || []).slice(-4) }; }
    }
  } catch (x) {}
  let s = JSON.stringify(d);
  if (s.length > 9000 && d.marche) { delete d.marche.indicateurs; s = JSON.stringify(d); }
  return d;
}
// Consignes selon le cas (chiffre, événement, complément, dépôt de société) ; retire des données le contexte qui noierait l'analyse
function anConsignes(r, donnees, ev) {
  // Événement sans chiffre (10 déc. 2026) : consignes propres (« ce qui en sort »), sans le contexte macro (l'audition de NVDA était
  // commentée avec la Fed et l'indice des prix), et une seule rédaction relue
  const cpl = ev === "complement";
  if (ev) { delete donnees.marche; delete donnees.contexteDuMatin; delete donnees.attendu; delete donnees.precedent; delete donnees.societe; }
  const k8 = !ev && !!r.depot8k, P8 = k8 ? " " + AN_8K + an8kSens(r.depot8k.rubriques) : "";
  if (k8) { delete donnees.marche; delete donnees.watchlistParSecteur; }
  for (const k of Object.keys(donnees)) if (donnees[k] == null || (Array.isArray(donnees[k]) && !donnees[k].length)) delete donnees[k];   // une case vide faisait écrire « donnée non disponible »
  return { redac: cpl ? AN_REDAC_CPL : ev ? AN_REDAC_EV : AN_REDAC + P8, synth: cpl ? AN_SYNTH_CPL : ev ? AN_SYNTH_EV : AN_SYNTH + P8,
    relire: cpl ? AN_RELIRE_CPL : ev ? AN_RELIRE_EV : AN_RELIRE + P8, L: cpl ? AN_L_CPL : ev ? AN_L_EV : undefined };
}
// Analyse gratuite d'une annonce (1/3 ou 2/3). Ne fait que calculer : l'écriture est faite par l'appelant.
async function analyseLibre(env, e, r, doc, P, imp, ev = false) {
  const log = [], rates = new Set(), donnees = await anDonnees(env, e, r, doc), modeles = [];
  const K = anConsignes(r, donnees, ev), S_REDAC = K.redac, S_SYNTH = K.synth, S_RELIRE = K.relire, L = K.L; if (ev) imp = 1;
  const D = JSON.stringify(donnees);
  const rediger = async (sys, extra, excl, err = null) => {
    // 2 essais : la 2e fois, la règle serveur refusée est renvoyée au rédacteur (err : critique du relecteur, s'il y en a une)
    let x = null;
    for (let k = 0; k < 2; k++) {
      const u = JSON.stringify(Object.assign({ donnees }, extra, err ? { aCorriger: err } : {}));
      const w = await anEssayer(env, P, excl, sys, u, log, rates); if (!w) return { err: err || "aucun modèle disponible" };
      const g = anRegles(w.o, donnees, L); if (g.o) { x = { o: g.o, k: w.k, fam: w.fam }; break; }
      err = g.erreur; log.push(w.k + " refusé par les règles : " + err);
    }
    return x || { err };
  };
  // 1) première analyse
  let a = await rediger(S_REDAC, {}, []);
  if (!a.o) return { rejet: "rédaction : " + a.err, log };
  modeles.push("rédaction " + a.k);
  // 2) 2/3 : contradicteur d'une autre famille, puis synthèse par une famille autre que celle du contradicteur
  let mode = "simple";
  if (imp >= 2) {
    const c = await anEssayer(env, P, [a.fam], AN_CONTRA, JSON.stringify({ donnees, analyse: a.o }), log, rates);
    if (c && Array.isArray(c.o.objections)) {
      modeles.push("contradiction " + c.k);
      const s = await rediger(S_SYNTH, { analyse: a.o, objections: c.o }, [c.fam]);
      if (s.o) { a = s; mode = "débat"; modeles.push("synthèse " + s.k); } else log.push("synthèse impossible, 1re analyse gardée : " + s.err);
    } else log.push("pas de contradicteur disponible : relecture simple");
  }
  // 3) relecture par une autre famille que l'auteur final ; un refus = une seule réécriture avec la critique, puis nouvelle relecture
  // 3 relectures (2 réécritures) : un relecteur sévère trouvait souvent un 2e point après la 1re correction (NXPI, 11 déc. 2026)
  for (let k = 0; k < 3; k++) {
    const v = await anEssayer(env, P, [a.fam], S_RELIRE, JSON.stringify({ donnees, analyse: a.o }), log, rates);
    if (!v) return { rejet: "aucun relecteur d'une autre famille disponible", log, modeles, brouillon: a.o };
    modeles.push("relecture " + v.k);
    if (v.o.ok === true) return { texte: a.o.texte, resume: a.o.resume, filtre: a.o.filtre, mode, modeles, log, etiquette: mode === "débat" ? "débat de deux IA gratuites, relu" : "analyse IA gratuite, relue par un autre modèle" };
    const raison = String(v.o.raison || "refus sans raison").slice(0, 300); log.push("relecteur : " + raison);
    if (k === 2) return { rejet: "relecture : " + raison, log, modeles, brouillon: a.o };
    const s = await rediger(S_SYNTH, { analyse: a.o, objections: { objections: [{ champ: "relecture", critique: raison, gravite: "forte" }] } }, [], "relecteur : " + raison);
    if (!s.o) return { rejet: "réécriture : " + s.err, log, modeles, brouillon: a.o };
    a = s; modeles.push("réécriture " + s.k);
  }
}
// Compteur et verrou (une analyse gratuite par annonce, 2 essais au plus)
async function anCompteur(env) { const { v, sha } = await lireJson(env, AN_CPT); const P = v || {}; const j = parisJour(Date.now());
  if (P.jour !== j) { P.jour = j; P.n = 0; P.cles = {}; } P.pause = P.pause || {}; P.cles = P.cles || {}; return { P, sha }; }
async function anEcrire(env, P, sha) { NREQ++; const w = await gh(env, AN_CPT, { method: "PUT", body: JSON.stringify({ message: "Compteur analyses gratuites", content: b64e(JSON.stringify(P, null, 1) + "\n"), sha }) }); return w.ok ? (await w.json()).content.sha : null; }
// Aiguillage : 3/3 Claude Sonnet, sinon Claude Haiku, sinon IA gratuites (analyseGratuite commence par Haiku).
async function analyser(env, e, r, doc, genre) {
  const imp = e.importance || 1;
  if (imp >= 3 && env.ANTHROPIC_KEY) { const a = await analyseSure(env, e, r, doc, genre); if (a.texte || (a.rejet && genre === "essai")) return Object.assign(a, { etiquette: "analyse Claude" });
    // texte Claude jeté par le contrôle (mot interdit, chiffre absent) : on ne laisse pas la carte vide, le débat gratuit prend le relais (9 déc. 2026)
    if (a.rejet) { const g = await analyseGratuite(env, e, r, doc, 2); if (g.texte) return g; return Object.assign(a, { etiquette: "analyse Claude" }); } }
  return analyseGratuite(env, e, r, doc, Math.min(imp, 2));
}
async function analyseGratuite(env, e, r, doc, imp, ev = false) {
  { const h = await analyseHaiku(env, e, r, doc, imp, ev); if (h.texte || h.rejet || h.reserve) return h; }   // Haiku d'abord ; bloqué : IA gratuites
  if (!env.GH_TOKEN || !anListe(env).length) return { bloque: "aucune IA gratuite configurée" };
  const cle = (e.jour + " " + e.heure + " " + e.nom).slice(0, 150) + (e.relance ? " #" + e.relance : "");
  NREQ++;
  let { P, sha } = await anCompteur(env);
  // 17 déc. 2026 (PMI britannique) : quand toutes les IA gratuites sont en pause (quota du jour), on n'essaie même pas : ni réservation, ni essai consommé, ni commit du compteur à chaque minute
  const reprises = anListe(env).map(([f, m]) => Date.parse(P.pause[f + ":" + m] || 0)).filter(t => t > Date.now());
  if (reprises.length && reprises.length === anListe(env).length) return { quota: true, bloque: "pause jusqu'à " + new Date(Math.min(...reprises)).toISOString() + " (toutes les IA gratuites ont atteint leur quota)" };
  if ((P.cles[cle] || 0) >= 2) return { bloque: "2 essais déjà faits pour cette annonce" };
  if (P.n >= (Number(env.AN_MAX_JOUR) || 40)) return { bloque: "plafond du jour atteint" };
  P.cles[cle] = (P.cles[cle] || 0) + 1; P.n++;
  sha = await anEcrire(env, P, sha); if (!sha) return { bloque: "réservation refusée (un autre tour s'en occupe)" };
  const a = await analyseLibre(env, e, r, doc, P, imp, ev);
  // 15 déc. 2026 (PPI, FDI) : quand toutes les IA gratuites sont à court de quota, l'essai n'a rien tenté de vrai : il ne compte ni dans les 2 essais de l'annonce ni dans le plafond du jour
  if (!a.texte && /aucun modèle|aucun relecteur/.test(a.rejet || "")) { P.cles[cle] = Math.max(0, (P.cles[cle] || 1) - 1); P.n = Math.max(0, P.n - 1); a.quota = true; }
  P.dernier = { annonce: e.nom, importance: imp, a: new Date().toISOString(), ok: !!a.texte, rejet: a.rejet || null, modeles: a.modeles || [], journal: (a.log || []).slice(-8) };
  if (a.rejet) { P.refus = (P.refus || []).slice(-7); P.refus.push({ annonce: e.nom, a: P.dernier.a, rejet: a.rejet, brouillon: a.brouillon || null }); }
  if (a.texte) { P.cles[cle] = 9; P.ok = (P.ok || []).slice(-4); P.ok.push({ annonce: e.nom, a: P.dernier.a, modeles: a.modeles, texte: a.texte }); }
  await anEcrire(env, P, sha);
  return a;
}
// Passe d'après tour : reprend une annonce chiffrée 1/3 ou 2/3 (ou 3/3 sans analyse Claude) publiée il y a moins de 30 h
async function analysesLibres(env, now, st) {
  const doc = st.doc; if (!doc || !env.GH_TOKEN || !anListe(env).length) return null;
  const C = (doc.semaine || []).filter(x => { const r = x.resultat; if (!r || !r.valeur || r.provisoire || r.suivi || r.vide || r.par !== "serveur") return false;
    if (estSansChiffre(x) || estDepot(x) || /à vérifier/.test(r.source || "")) return false;
    const t = Date.parse(r.chiffreA || r.majA || 0); return t && now - t < 30 * 36e5 && now - t > 0; });   // 17 déc. 2026 : 30 h (et non 3 h), pour qu'une analyse bloquée par un quota du jour soit rattrapée à la remise à zéro
  if (!C.length) return null;
  NREQ++;
  const { P } = await anCompteur(env);
  const e = C.find(x => (P.cles[(x.jour + " " + x.heure + " " + x.nom).slice(0, 160)] || 0) < 2);
  if (!e) return null;
  const r = e.resultat;
  const a = await analyseGratuite(env, e, r, doc, Math.min(e.importance || 1, 2));
  if (a.texte) {
    const r2 = { valeur: r.valeur, sens: r.sens, source: String(r.source || "").replace(/ ; (analyse|débat) .*$/, "") + " ; " + a.etiquette, lecture: a.texte };
    NREQ += 2;
    if (await ecrireRes(env, e, r2, Date.now(), "ia")) { e.resultat = Object.assign({}, r2, { par: "ia" }); await notifier(env, e, r2, "analyse"); }
  }
  return a;
}
// Essai AFFICHÉ dans l'appli : /analyse-go?nom=…&valeur=…&imp=1|2 (marqué essai, remplacé par le vrai résultat) ; /analyse-annuler retire les essais
async function analyseEssaiAffiche(env, url) {
  if (url.pathname === "/analyse-annuler") {
    const { doc, sha } = await lire(env); let n = 0;
    for (const x of doc.semaine || []) if (x.resultat && x.resultat.essai) { delete x.resultat; n++; }
    if (n) await gh(env, PATH, { method: "PUT", body: JSON.stringify({ message: "Agenda : essais retirés", content: b64e(JSON.stringify(doc, null, 2) + "\n"), sha }) });
    return { retires: n };
  }
  const t = await analyseTest(env, url);
  if (!t.resultat || !t.resultat.texte) return t;
  const { doc, sha } = await lire(env);
  const c = (doc.semaine || []).find(x => x.nom === t.annonce);
  if (!c || (c.resultat && c.resultat.valeur && !c.resultat.essai)) return Object.assign(t, { ecrit: false, raison: "carte introuvable ou déjà publiée" });
  c.resultat = { valeur: "ESSAI (chiffre fictif) : " + url.searchParams.get("valeur"), sens: null, lecture: t.resultat.texte, source: "essai ; " + t.resultat.etiquette,
    majA: new Date().toISOString(), par: "ia", provisoire: true, essai: true };
  const w = await gh(env, PATH, { method: "PUT", body: JSON.stringify({ message: "Agenda : essai d'analyse " + c.nom, content: b64e(JSON.stringify(doc, null, 2) + "\n"), sha }) });
  return Object.assign(t, { ecrit: w.ok });
}
// Essai sans écriture : /analyse-test (dernière annonce publiée) ou ?nom=extrait&imp=1|2
async function analyseTest(env, url) {
  const { doc } = await lire(env);
  const q = (url.searchParams.get("nom") || "").toLowerCase();
  // ?valeur=… : chiffre fictif pour essayer une annonce pas encore publiée (rien n'est écrit)
  const fictif = url.searchParams.get("valeur");
  const L = (doc.semaine || []).filter(x => (fictif || (x.resultat && x.resultat.valeur)) && (!q || (x.nom || "").toLowerCase().includes(q)));
  const e = L[L.length - 1]; if (!e) return { rien: "aucune annonce publiée" + (q ? " pour « " + q + " »" : "") };
  if (fictif) e.resultat = { valeur: fictif, sens: null, source: "essai" };
  const imp = Math.max(1, Math.min(2, Number(url.searchParams.get("imp")) || e.importance || 1));
  const P = { pause: {} };
  try { const c = await anCompteur(env); P.pause = c.P.pause; } catch (x) {}
  const t0 = Date.now(), a = await analyseLibre(env, e, e.resultat, doc, P, imp);
  return { annonce: e.nom, importance: imp, secondes: Math.round((Date.now() - t0) / 1000), modelesDisponibles: anListe(env).map(x => x.join(":")), resultat: a };
}

// ---------- Analyses des cartes du journal (9 déc. 2026) ----------
// Les cartes de l'Agenda qui viennent seulement du journal (chiffres macro du calendrier, dépôts 8-K et résultats de la watchlist)
// n'avaient aucune analyse. Même règle : 3/3 Claude, 2/3 et 1/3 IA gratuites. Écrit dans le journal (champ analyse de l'événement).
// Une par minute, quand la minute est calme. Rattrapage d'un jour passé : /journal-analyses-go?jour=AAAA-MM-JJ (2/3 et 1/3 seulement).
// 22 déc. 2026 (IONQ, 8-K rubrique 3.02 : 22 M d'actions émises sans un mot d'analyse) : seules les rubriques « importantes » étaient analysées,
// et les autres ne comptaient même pas comme manquantes. Tout dépôt officiel d'un titre suivi est désormais dû, sauf la routine et les pièces jointes seules.
function jSocDue(E, wl) {
  const d = E.donnees || {}, F = String(d.forme || "").toUpperCase();
  if (!String(E.id || "").startsWith("sec:") || !["depot_reglementaire", "resultats", "communique"].includes(E.type) || !wl.has((E.tickers || [])[0]) || d.routine) return false;
  return !(F.startsWith("8-K") && (d.rubriques || []).length && d.rubriques.every(x => x === "9.01"));
}
const J_SAUT = new Map();   // carte bloquée (quota, plafond) : laissée de côté 10 min, pour ne pas retenir les suivantes
const J_ESSAIS = 4;
// analyse Haiku écrite avant que le texte du dépôt soit lu : refaite une fois le texte arrivé
// (lu = version des consignes qui a servi ; monter AN_8K_V fait refaire les analyses de dépôts des 30 dernières heures)
const AN_8K_V = 3;
const sansLecture = E => !!(E.analyse && E.analyse.texte && /Haiku/.test(E.analyse.etiquette || "") && Number(E.analyse.lu || 0) < AN_8K_V && (E.donnees || {}).texte);
const J_RUB = { "3.02": "émission d'actions hors marché, sans offre publique", "3.03": "droits des actionnaires modifiés", "2.04": "événement qui accélère une dette", "4.01": "changement de commissaire aux comptes", "5.03": "statuts modifiés", "5.07": "votes de l'assemblée générale", "1.01": "accord important signé", "1.02": "fin d'un accord important", "2.01": "acquisition ou cession d'actifs", "2.03": "nouvelle dette ou garantie", "2.05": "plan de restructuration", "2.06": "dépréciation", "3.01": "cotation menacée", "4.02": "comptes passés à corriger", "5.01": "changement de contrôle", "5.02": "départ ou arrivée de dirigeants", "7.01": "communication au marché", "8.01": "autre événement", "9.01": "pièces jointes" };
function jImpServeur(E, wl) {
  const d = E.donnees || {};
  if (E.type === "chiffre_macro" || E.type === "banque_centrale") return d.importance >= 1 ? 3 : d.importance === 0 ? 2 : 1;
  const tk = (E.tickers || [])[0];
  return tk && wl.has(tk) ? (E.type === "resultats" || d.comptes ? 3 : 2) : 1;
}
// Une publication = un seul appel d'analyse (10 déc. 2026, CPI US en 4 lignes, MBA en 7, EIA en 5 : chaque ligne était analysée à part).
// Même heure, même pays, même organisme : c'est le même communiqué. L'analyse est posée sur la ligne la plus suivie, les autres
// lignes reçoivent un renvoi { ref } que l'appli suit pour afficher le même texte.
const jPubCle = E => (E.type === "chiffre_macro" || E.type === "banque_centrale") ? [E.quand, (E.donnees || {}).pays || "", String(E.source || "").replace(/^TradingView \(calendrier\),\s*/, "")].join("|") : null;
const J_MOTS_VIDES = new Set(["zone", "euro", "etats", "unis", "allemagne", "france", "royaume", "chine", "japon", "des", "les", "une", "sur", "aux", "par", "pour", "avec", "dans", "mois", "trimestre", "estimation", "novembre", "decembre", "octobre", "janvier", "fevrier", "mars", "avril", "mai", "juin", "juillet", "aout", "septembre", "rate", "the", "and"]);
const jMotsS = x => new Set(String(x || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter(w => w.length >= 3 && !J_MOTS_VIDES.has(w)));
// carte macro du brief qui couvre la même publication (même minute, mots en commun) : son tour l'analyse, on ne paie pas deux fois
function jBriefMacro(brief, mates, now) {
  const t = Date.parse(mates[0].quand), me = new Set();
  for (const x of mates) for (const w of jMotsS(x.titre + " " + ((x.donnees || {}).titreOriginal || ""))) me.add(w);
  return (brief.semaine || []).find(x => estMacro(x) && Math.abs((evAt(x, now) || 0) - t) <= 2 * 60e3 && [...jMotsS(x.nom)].some(w => me.has(w))) || null;
}
async function journalAnalyses(env, now, opts = {}) {
  if (!env.GH_TOKEN) return null;
  const offP = fDecal(now, "Europe/Paris"), jour = opts.jour || fYmd(now + offP), P_ = "data/journal/" + jour + ".json";
  NREQ++;
  const { v: J } = await lireJson(env, P_); if (!J) return { rien: "pas de journal " + jour };
  const C = await scContexte(env, now), wl = new Set(C.watchlist.titres.map(w => w.t));
  const brief = (await lire(env)).doc; NREQ++;
  const pubs = new Map();
  for (const E of J.evenements) { const k = jPubCle(E); if (k) { if (!pubs.has(k)) pubs.set(k, []); pubs.get(k).push(E); } }
  const impPub = E => { const k = jPubCle(E); return k ? Math.max(...pubs.get(k).map(x => jImpServeur(x, wl))) : jImpServeur(E, wl); };
  // 10 déc. 2026 (CPI) : une carte du brief déjà analysée par Claude gardait son analyse pour elle seule ; les lignes du journal
  // restaient sans analyse et la vigie passait la pastille au rouge. Son analyse est désormais recopiée dans le journal.
  const copies = [];
  // 11 déc. 2026 (NXPI) : un refus du relecteur était définitif et la carte restait vide sans alerte. Désormais relancé
  // 3 fois (20 min d'écart, avec la raison du refus), puis signalé par la vigie dans la pastille de santé.
  const relancable = E => E.analyse && E.analyse.refus && !E.analyse.texte && (E.analyse.essais || 1) < J_ESSAIS && now - Date.parse(E.analyse.a || 0) > 20 * 60e3
    || sansLecture(E);
  const cands = J.evenements.filter(E => {
    if ((E.analyse && !relancable(E)) || (J_SAUT.get(E.id) || 0) > now) return false;
    const d = E.donnees || {}, t = Date.parse(E.quand), age = now - t;
    if ((!opts.jour || opts.rattrape) && (age < 0 || age > 30 * 36e5)) return false;   // 30 h : une carte restée sans analyse faute de quota est reprise à la remise à zéro (17 déc. 2026)
    if (E.type === "chiffre_macro" || E.type === "banque_centrale") {
      if (d.publie == null) return false;
      if (impPub(E) < 2) return false;   // 22 déc. 2026 : donnée de niche (adjudications, porc), 1/3 sans analyse (règle 5.3)
      const mates = pubs.get(jPubCle(E));
      if (mates.some(x => x !== E && x.analyse && !relancable(x))) return false;   // publication déjà analysée (ou refusée) par une autre ligne
      // attendre que toutes les lignes attendues du communiqué soient publiées (10 min au plus)
      if (!opts.jour && age < 10 * 60e3 && mates.some(x => (x.donnees || {}).attendu != null && (x.donnees || {}).publie == null)) return false;
      const b = jBriefMacro(brief, mates, now);
      if (b && b.resultat && b.resultat.par === "ia") { copies.push([E, b]); return false; }     // la carte du brief l'a déjà analysée : recopiée plus bas
      if (b && !opts.jour && age < 45 * 60e3) return false;              // la carte du brief s'en charge ; filet au bout de 45 min
    } else if (jSocDue(E, wl)) {
      const tk = (E.tickers || [])[0];
      if (!opts.jour && age < 20 * 60e3 && !d.texte && !d.extrait && !d.communique) return false;   // texte déjà lu : analyse immédiate
      if (d.comptes && !d.extrait && !opts.jour && age < 90 * 60e3) return false;
      // dépôt hors résultats : jamais d'analyse sans son texte (22 déc. 2026, VST : six lignes pour dire qu'on n'avait rien lu).
      // Tant que le veilleur ne l'a pas lu, la carte attend et la vigie la signale.
      if (E.type !== "resultats" && !d.comptes && !d.texte) return false;
      // rapport 10-Q, 10-K, 20-F attendu par une carte du brief : depot() et la vigie l'analysent ; filet au bout de 60 min
      if (d.comptes) {
        const b = (brief.semaine || []).find(x => estDepot(x) && new RegExp("^\\s*" + String(tk).replace(".", "\\.") + "\\b").test(x.nom || "") && [jour, parisJour(t - 864e5)].includes(String(x.date || "").slice(0, 10)));
        if (b && b.resultat && b.resultat.par === "ia") { copies.push([E, b]); return false; }
        if (b && !opts.jour && age < 60 * 60e3) return false;
      }
    }
    else return false;
    // résultats d'une société déjà dans le brief : le tour du serveur les chiffre et les analyse (évite une 2e analyse, payante en 3/3)
    if (E.type === "resultats" && (brief.semaine || []).some(x => x.type === "resultats" && new RegExp("^\\s*" + String((E.tickers || [])[0]).replace(".", "\\.") + "\\b").test(x.nom || "") && parisJour(evAt(x, now) || 0) === jour)) return false;
    return true;
  }).sort((a, b) => impPub(b) - impPub(a) || jImpServeur(b, wl) - jImpServeur(a, wl) || ((b.donnees || {}).importance ?? -1) - ((a.donnees || {}).importance ?? -1));
  const vus = new Set(), recopiees = [];
  for (const [E, b] of copies) {
    const k = jPubCle(E) || E.id; if (vus.has(k) || !b.resultat.lecture) continue; vus.add(k);
    if (await jPoser(env, P_, E.id, { texte: b.resultat.lecture, etiquette: "analyse Claude (carte du brief)", brief: true, a: b.resultat.majA || new Date().toISOString() }, jPubCle(E))) recopiees.push(E.titre);
  }
  if (recopiees.length) return { recopiees, jour };
  if (!cands.length) return { rien: "aucune carte à analyser", jour };
  const E = cands[0], d = E.donnees || {}, tq = Date.parse(E.quand);
  // Claude Sonnet dans les 6 h seulement, jamais en rattrapage ; passé ce délai la carte est confiée à Haiku au lieu d'être abandonnée
  const imp = opts.jour || now - tq > 6 * 36e5 ? Math.min(2, impPub(E)) : impPub(E);
  const essai = E.analyse && E.analyse.refus ? (E.analyse.essais || 1) + 1 : 1, refusPrecedent = E.analyse && E.analyse.refus || null;
  const hm = new Date(tq + offP).toISOString().slice(11, 16);
  const fu = (x, y) => x == null ? null : String(x).replace(".", ",") + ({ B: " milliards", M: " millions", K: " milliers" }[y.echelle] || "") + (y.unite ? (y.unite === "%" ? " %" : " " + (y.echelle ? "de " : "") + y.unite) : "");   // 22 déc. 2026 : « 1,191 » mises en chantier, sans « millions »
  const f = x => fu(x, d);
  // toutes les lignes publiées du même communiqué, la plus suivie d'abord
  const mates = jPubCle(E) ? pubs.get(jPubCle(E)).filter(x => (x.donnees || {}).publie != null).sort((a, b) => ((b.donnees || {}).importance ?? -1) - ((a.donnees || {}).importance ?? -1)).slice(0, 10) : [E];
  const lab = x => String(x.titre || "").replace(/^[^:]+:\s*/, "").replace(/\s*\([^()]*\)\s*$/, "");
  const lignes = (k) => mates.filter(x => (x.donnees || {})[k] != null).map(x => (mates.length > 1 ? lab(x) + " : " : "") + fu(x.donnees[k], x.donnees)).join(" ; ") || null;
  const noms = [...new Set(mates.map(x => String(x.titre || "").replace(/,\s*[^()]*?(?=\s*\(|$)/, "")))];
  const pe = { nom: noms.length > 1 ? noms.slice(0, 3).join(" et ") : E.titre, zone: d.pays || ((E.tickers || [])[0] ? "Watchlist" : ""), jour: jour, heure: hm, importance: imp,
    consensus: mates.length > 1 ? lignes("attendu") : f(d.attendu), precedent: mates.length > 1 ? lignes("precedent") : f(d.precedent) };
  let r;
  if (d.publie != null) r = { valeur: (mates.length > 1 ? lignes("publie") : f(d.publie)) + (d.periode ? " (" + String(d.periode).replace(/^w\/o\s*/i, "semaine du relevé : ") + ")" : ""), sens: d.attendu != null ? (d.publie > d.attendu ? "haut" : d.publie < d.attendu ? "bas" : "conforme") : null };
  else if (E.type === "resultats" && d.communique && (r = await chiffresCommunique(env, pe, E.tickers[0], now, tq))) {
    const px = await mouvement(E.tickers[0], tq); if (px) r.cours = px;
  } else if (d.comptes) {
    // rapport trimestriel ou annuel : le texte du rapport (rangé par le veilleur GitHub) est lu, pas seulement les dépêches
    const tk = E.tickers[0], news = await depeches(env, tk, tq, { mots: motsCles({ nom: E.titre }) }), px = await mouvement(tk, tq);
    r = { valeur: E.titre + " : déposé sur EDGAR à " + hm, sens: null, cours: px, depeches: news.slice(0, 10).map(x => ({ titre: x.titre, resume: x.resume, heure: x.heure, source: x.source, surLEvenement: x.pertinent })),
      depot: { statut: (d.forme || "Rapport") + " déposé sur EDGAR à " + hm + " (Paris)", extraitDuRapport: d.extrait || null, lien: E.lien || null } };
  } else if (E.type !== "resultats" && (d.texte || String(d.forme || "").toUpperCase().startsWith("8-K"))) {
    // 8-K hors résultats : le texte du dépôt (rangé par le veilleur GitHub) est la source ; dépêches et cours en complément
    const tk = E.tickers[0], news = await depeches(env, tk, tq, { mots: motsCles({ nom: E.titre }) }), px = await mouvement(tk, tq);
    if (!d.texte && !news.length && !px) { await jPoser(env, P_, E.id, { vide: true, a: new Date().toISOString() }); return { rien: "ni texte du 8-K, ni dépêche, ni cours pour " + E.titre }; }
    r = { valeur: E.titre + " : déposé à " + hm, sens: null, cours: px, refusPrecedent,
      depeches: news.slice(0, 6).map(x => ({ titre: x.titre, resume: x.resume, heure: x.heure, source: x.source, surLEvenement: x.pertinent })),
      depot8k: { statut: (d.forme || "8-K") + " déposé sur EDGAR à " + hm + " (Paris)", rubriques: (d.rubriques || []).map(x => x + (J_RUB[x] ? " (" + J_RUB[x] + ")" : "")), texte: d.texte || null } };
  } else {
    const tk = E.tickers[0], news = await depeches(env, tk, tq, { mots: motsCles({ nom: E.titre }) }), px = await mouvement(tk, tq);
    if (!news.length && !px) { await jPoser(env, P_, E.id, { vide: true, a: new Date().toISOString() }); return { rien: "aucune dépêche ni cours pour " + E.titre }; }
    r = { valeur: E.titre + " : déposé à " + hm, sens: null, enCours: false, cours: px, communique: d.communique || undefined,
      depeches: news.slice(0, 10).map(x => ({ titre: x.titre, resume: x.resume, heure: x.heure, source: x.source, surLEvenement: x.pertinent })) };
  }
  if (essai > 1) { pe.relance = essai; r.refusPrecedent = refusPrecedent; }
  // dernier essai : si les IA gratuites ont échoué (relecteur sévère, modèles en pause), Claude prend le relais (1 à 2 centimes)
  // pour qu'aucune carte importante ne reste vide (NXPI, 11 déc. 2026 : « aucun relecteur d'une autre famille disponible »)
  if (essai >= J_ESSAIS && !opts.jour && imp >= 2) pe.importance = 3;
  const a = await analyser(env, pe, r, brief, "annonce");
  if (!a.texte) {
    // quota épuisé, plafond ou pause : ce n'est pas un refus du relecteur, aucun essai n'est consommé, la carte sera reprise dès que les IA répondent (17 déc. 2026)
    if (a.quota || /plafond|pause jusqu'à|réservation/.test(a.bloque || "") || /aucun modèle|aucun relecteur/.test(a.rejet || "")) { J_SAUT.set(E.id, now + 10 * 60e3); return { carte: E.titre, importance: imp, quota: true, echec: a.rejet || a.bloque, log: a.log }; }
    if (a.bloque || a.rejet) await jPoser(env, P_, E.id, { refus: String(a.rejet || a.bloque).slice(0, 200), essais: essai, a: new Date().toISOString() }, jPubCle(E));
    return { carte: E.titre, importance: imp, echec: a.rejet || a.bloque || a.erreur, log: a.log };
  }
  await jPoser(env, P_, E.id, { texte: a.texte, etiquette: a.etiquette, lu: d.texte ? AN_8K_V : undefined, a: new Date().toISOString() }, jPubCle(E));
  if (imp >= 2 && now - tq < 12 * 36e5) { try { await notifier(env, pe, Object.assign({}, r, { lecture: a.texte }), "analyse"); } catch (x) {} }
  return { carte: E.titre, importance: imp, texte: a.texte, modeles: a.modeles, etiquette: a.etiquette };
}
// Écrit le champ analyse d'un événement du journal (relu juste avant, car le veilleur écrit aussi ce fichier)
// pub : clé de publication ; les autres lignes du même communiqué reçoivent un renvoi vers cette analyse
async function jPoser(env, P_, id, an, pub = null) {
  for (let k = 0; k < 3; k++) {
    NREQ++; const { v: J, sha } = await lireJson(env, P_); const E = J && J.evenements.find(x => x.id === id); if (!E) return false;
    E.analyse = an; NREQ++;
    if (pub) for (const x of J.evenements) if (x !== E && (!x.analyse || (x.analyse.ref && an.texte)) && jPubCle(x) === pub) x.analyse = { ref: id, a: an.a };
    const w = await gh(env, P_, { method: "PUT", body: JSON.stringify({ message: "Journal : analyse " + String(E.titre || "").slice(0, 60), content: b64e(JSON.stringify(J, null, 1) + "\n"), sha }) });
    if (w.ok) return true;
  }
  return false;
}

// ---------- Notifications sur le téléphone (Web Push, gratuit, sans Firebase) ----------
// L'appli enregistre l'abonnement de chaque appareil dans data/meta/push.json (Réglages > Notifications).
// Le serveur signe ses envois avec une paire de clés VAPID qu'il crée lui-même au premier usage (data/meta/vapid.json, dépôt privé).
const u8 = b => new Uint8Array(b);
const b64u = b => btoa(String.fromCharCode(...u8(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const deb64u = s => Uint8Array.from(atob(String(s).replace(/-/g, "+").replace(/_/g, "/") + "===".slice((String(s).length + 3) % 4)), c => c.charCodeAt(0));
const concat = (...a) => { const n = a.reduce((x, y) => x + y.length, 0), o = new Uint8Array(n); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const TE = new TextEncoder();
let VAPID = null;
async function clesVapid(env) {
  if (VAPID) return VAPID;
  const P = "data/meta/vapid.json";
  const r = await gh(env, P);
  if (r.ok) { VAPID = JSON.parse(b64d((await r.json()).content)); return VAPID; }
  if (r.status !== 404) throw new Error("clés VAPID illisibles " + r.status);
  const k = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const v = { pub: b64u(await crypto.subtle.exportKey("raw", k.publicKey)), jwk: await crypto.subtle.exportKey("jwk", k.privateKey), creeA: new Date().toISOString() };
  const w = await gh(env, P, { method: "PUT", body: JSON.stringify({ message: "Clés des notifications", content: b64e(JSON.stringify(v, null, 1) + "\n") }) });
  if (!w.ok) { const r2 = await gh(env, P); if (r2.ok) { VAPID = JSON.parse(b64d((await r2.json()).content)); return VAPID; } throw new Error("clés VAPID non enregistrées " + w.status); }
  VAPID = v; return v;
}
async function jetonVapid(v, endpoint) {
  const aud = new URL(endpoint).origin;
  const h = b64u(TE.encode(JSON.stringify({ typ: "JWT", alg: "ES256" })));
  const c = b64u(TE.encode(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: "https://thibaultgalzox-alt.github.io/Le_Desk/" })));
  const key = await crypto.subtle.importKey("jwk", v.jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, TE.encode(h + "." + c));
  return h + "." + c + "." + b64u(sig);
}
// Chiffrement du message (RFC 8291, aes128gcm)
async function chiffrer(sub, texte) {
  const ua = deb64u(sub.keys.p256dh), auth = deb64u(sub.keys.auth);
  const as = await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"]);
  const asPub = u8(await crypto.subtle.exportKey("raw", as.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", ua, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const secret = u8(await crypto.subtle.deriveBits({ name: "ECDH", public: uaKey }, as.privateKey, 256));
  const hkdf = async (sel, ikm, info, bits) => u8(await crypto.subtle.deriveBits({ name: "HKDF", hash: "SHA-256", salt: sel, info },
    await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]), bits));
  const ikm = await hkdf(auth, secret, concat(TE.encode("WebPush: info\0"), ua, asPub), 256);
  const sel = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(sel, ikm, TE.encode("Content-Encoding: aes128gcm\0"), 128);
  const nonce = await hkdf(sel, ikm, TE.encode("Content-Encoding: nonce\0"), 96);
  const k = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const chiffre = u8(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, k, concat(TE.encode(texte), new Uint8Array([2]))));
  const tete = new Uint8Array(21); tete.set(sel, 0); new DataView(tete.buffer).setUint32(16, 4096); tete[20] = 65;
  return concat(tete, asPub, chiffre);
}
// Envoie un message à tous les appareils abonnés (ou à un seul, par son identifiant). Renvoie le nombre d'envois réussis.
async function pousser(env, msg, seulement = null, err = []) {
  if (!env.GH_TOKEN) return 0;
  const r = await gh(env, "data/meta/push.json");
  if (!r.ok) return 0;
  const abonnes = Object.entries((JSON.parse(b64d((await r.json()).content)).abonnes) || {}).filter(([id, a]) => a && a.fcm && (!seulement || id === seulement)).slice(0, 5);
  if (!abonnes.length) return 0;
  let n = 0, v = null;
  for (const [, a] of abonnes) {
    if (a.fcm) { try { const o = await envoiFcm(env, a.fcm, msg); if (o === true) n++; else err.push(String(o)); } catch (x) { err.push(String(x)); } continue; }
    try {
      v = v || await clesVapid(env);
      const corps = await chiffrer(a.sub, JSON.stringify(msg).slice(0, 3000));
      const w = await fetch(a.sub.endpoint, { method: "POST", body: corps, headers: {
        "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "3600", Urgency: "high",
        Authorization: "vapid t=" + (await jetonVapid(v, a.sub.endpoint)) + ", k=" + v.pub } });
      if (w.ok) n++; else err.push("Web Push " + w.status);
    } catch (x) { err.push(String(x)); }
  }
  return n;
}
async function notifier(env, e, r, quoi) {
  try {
    NREQ += 3;
    const court = t => { t = String(t || ""); if (t.length <= 230) return t; const k = t.slice(0, 230).lastIndexOf(". "); return k > 60 ? t.slice(0, k + 1) : t.slice(0, 227) + "…"; };
    const fleche = r.sens === "haut" ? "▲ " : r.sens === "bas" ? "▼ " : r.sens === "conforme" ? "= " : "";
    const msg = quoi === "analyse"
      ? { title: "Analyse : " + e.nom, body: court(r.lecture), tag: "desk-" + (e.jour + e.nom).replace(/\W+/g, "").slice(0, 40), url: "./?carte=" + encodeURIComponent(String(e.nom).slice(0, 80)) + "#agenda" }
      : { title: fleche + e.nom, body: court(r.valeur) + (r.divergence ? " (sources en désaccord, à vérifier)" : ""), tag: "desk-" + (e.jour + e.nom).replace(/\W+/g, "").slice(0, 40) + (r.tag || ""), url: "./?carte=" + encodeURIComponent(String(e.nom).slice(0, 80)) + "#agenda" };
    await pousser(env, msg);
  } catch (x) {}
}

// ---------- Alerte « initiés groupés » (signal du bilan rétrospectif) ----------
async function notifierInities(env) {
  if (!env.GH_TOKEN) return { envoyes: 0, raison: "pas de jeton GitHub" };
  // 1. l'état écrit par GitHub Actions dans la branche donnees-inities du dépôt de l'appli (public), recopié dans le dépôt de données
  const src = "https://api.github.com/repos/thibaultgalzox-alt/Le_Desk/contents/data/meta/inities.json?ref=donnees-inities";
  const h = { Accept: "application/vnd.github.raw+json", "User-Agent": "le-desk-agenda" };
  let r = await fetch(src, { headers: Object.assign({ Authorization: "Bearer " + env.GH_TOKEN }, h) });
  if (!r.ok) r = await fetch(src, { headers: h });
  if (!r.ok) return { envoyes: 0, raison: "branche donnees-inities " + r.status };
  const texte = await r.text();
  const I = JSON.parse(texte);
  if (!Array.isArray(I.signaux)) return { envoyes: 0, raison: "inities.json sans signaux" };
  const dst = await gh(env, "data/meta/inities.json");
  const ancien = dst.ok ? await dst.json() : null;
  let copie = "inchangé";
  if (!ancien || ancien.content == null || b64d(ancien.content || "") !== texte) {
    const w = await gh(env, "data/meta/inities.json", { method: "PUT", body: JSON.stringify({ message: "Initiés : " + (I.lusJusqua || "") + ", " + (I.nouveaux || []).length + " nouvelle(s) grappe(s)", content: b64e(texte), ...(ancien ? { sha: ancien.sha } : {}) }) });
    copie = w.ok ? "recopié" : "écriture " + w.status;
  }
  const { v, sha } = await lireJson(env, "data/meta/inities_notif.json");
  const deja = new Set((v && v.envoyes) || []);
  const nv = (I.signaux || []).filter(s => (I.nouveaux || []).includes(s.id) && !deja.has(s.id));
  if (!nv.length) return { envoyes: 0, copie, raison: "rien de nouveau" };
  const m = x => x >= 1e6 ? (Math.round(x / 1e5) / 10).toString().replace(".", ",") + " M$" : Math.round(x / 1e3) + " k$";
  // radar v2 (10 déc. 2026) : qui a acquis et à quel prix ; testé de 2010 à 2026, ne bat pas l'indice après frais
  const qui = s => s.pdg && s.daf ? "PDG et dir. financier" : s.pdg ? "PDG" : s.daf ? "dir. financier" : s.personnes + " initiés";
  const lig = s => s.t + " : " + qui(s) + ", " + m(s.montant) + (s.prix ? " à " + String(s.prix).replace(".", ",") + " $ en moyenne" : "");
  const msg = { title: nv.length === 1 ? "Initiés groupés : " + nv[0].t + (nv[0].nom ? " (" + nv[0].nom + ")" : "") : "Initiés groupés : " + nv.map(s => s.t).join(", "),
    body: nv.slice(0, 4).map(lig).join(" ; ") + ". Radar d'information : testé de 2010 à 2026, ce signal ne bat pas l'indice après frais.",
    tag: "desk-inities-" + nv.map(s => s.id).join("").replace(/\W+/g, "").slice(0, 40), url: "./#jour" };
  const err = [];
  const n = await pousser(env, msg, null, err);
  if (!n && err.length) return { envoyes: 0, copie, erreurs: err };   // réessayé au passage suivant
  const liste = [...deja, ...nv.map(s => s.id)].slice(-300);
  await gh(env, "data/meta/inities_notif.json", { method: "PUT", body: JSON.stringify({ message: "Initiés : notification " + nv.map(s => s.id).join(", "), content: b64e(JSON.stringify({ envoyes: liste, maj: new Date().toISOString() }) + "\n"), sha }) });
  return { envoyes: n, copie, grappes: nv.map(s => s.id), erreurs: err };
}

// ---------- Mesure honnête des signaux (scripts/mesure.py) ----------
// Ne renvoie que le strict nécessaire au calcul : titre, date, sens, durée ; jamais les notes du journal.
async function donneesMesure(env) {
  if (!env.GH_TOKEN) return { erreur: "pas de jeton GitHub" };
  const lit = async p => { const r = await gh(env, p); if (!r.ok) return null; const j = await r.json(); try { return JSON.parse(b64d(j.content || "")); } catch (e) { return null; } };
  const [S, I] = await Promise.all([lit("data/meta/suivi.json"), lit("data/idees/main.json")]);
  const scanner = ((S && S.signaux) || []).filter(x => x.rang !== "ecarte").map(x => ({ t: x.t, au: x.au, dir: x.dir, rang: x.rang }));
  const idees = ((I && I.items) || []).filter(e => e && e.t && e.at).map(e => ({ t: e.y || e.t, at: e.at, dir: e.sens < 0 ? -1 : 1, h: Math.max(1, Math.round((e.jours || 30) * 5 / 7)), p: (e.e && e.e.p) || null }));
  return { scanner, idees };
}
async function copierMesure(env) {
  if (!env.GH_TOKEN) return { copie: "pas de jeton GitHub" };
  const src = "https://api.github.com/repos/thibaultgalzox-alt/Le_Desk/contents/data/meta/mesure.json?ref=donnees-mesure";
  const h = { Accept: "application/vnd.github.raw+json", "User-Agent": "le-desk-agenda" };
  let r = await fetch(src, { headers: Object.assign({ Authorization: "Bearer " + env.GH_TOKEN }, h) });
  if (!r.ok) r = await fetch(src, { headers: h });
  if (!r.ok) return { copie: "branche donnees-mesure " + r.status };
  const texte = await r.text();
  const M = JSON.parse(texte);
  if (!M.pf) return { copie: "mesure.json sans portefeuilles" };
  const dst = await gh(env, "data/meta/mesure.json");
  const ancien = dst.ok ? await dst.json() : null;
  if (ancien && b64d(ancien.content || "") === texte) return { copie: "inchangé" };
  const w = await gh(env, "data/meta/mesure.json", { method: "PUT", body: JSON.stringify({ message: "Mesure honnête : " + String(M.maj || "").slice(0, 10), content: b64e(texte), ...(ancien ? { sha: ancien.sha } : {}) }) });
  return { copie: w.ok ? "recopié" : "écriture " + w.status };
}

// ---------- Notifications de l'appli Android (Firebase Cloud Messaging, API v1, gratuite) ----------
let FCM_JETON = null;
async function jetonFcm(env) {
  if (FCM_JETON && FCM_JETON.exp > Date.now() + 60000) return FCM_JETON;
  const sa = JSON.parse(env.FCM_SA);
  const pem = String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "");
  const cle = await crypto.subtle.importKey("pkcs8", Uint8Array.from(atob(pem), c => c.charCodeAt(0)), { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const t = Math.floor(Date.now() / 1000);
  const h = b64u(TE.encode(JSON.stringify({ alg: "RS256", typ: "JWT" })));
  const c = b64u(TE.encode(JSON.stringify({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/firebase.messaging", aud: "https://oauth2.googleapis.com/token", iat: t, exp: t + 3600 })));
  const sig = b64u(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", cle, TE.encode(h + "." + c)));
  const r = await fetch("https://oauth2.googleapis.com/token", { method: "POST", headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + h + "." + c + "." + sig });
  const j = await r.json();
  if (!r.ok || !j.access_token) throw new Error("Firebase : jeton refusé (" + (j.error_description || j.error || r.status) + ")");
  FCM_JETON = { jeton: j.access_token, projet: sa.project_id, exp: Date.now() + (j.expires_in || 3600) * 1000 };
  return FCM_JETON;
}
// Sonneries au choix (canaux créés par l'APK appli-v6 et suivantes ; « carillon » = canal « prix »)
const SONS_PRIX = { cloche: 1, bip: 1, sonar: 1, alarme: 1, caisse: 1 };
async function envoiFcm(env, token, msg) {
  if (!env.FCM_SA) return "secret FCM_SA absent du serveur";
  let sa; try { sa = JSON.parse(env.FCM_SA); } catch (x) { return "FCM_SA n'est pas un JSON complet (copie tout le fichier, de { à })"; }
  if (!sa.private_key || !sa.client_email || !sa.project_id) return "FCM_SA incomplet : ce n'est pas le fichier « compte de service »";
  const j = await jetonFcm(env);
  const r = await fetch("https://fcm.googleapis.com/v1/projects/" + j.projet + "/messages:send", { method: "POST",
    headers: { Authorization: "Bearer " + j.jeton, "Content-Type": "application/json" },
    body: JSON.stringify({ message: { token, notification: { title: msg.title, body: msg.body }, data: { url: msg.url || "./#agenda", son: msg.son ? "1" : "0", al: msg.al || "", t: msg.t || "" },
      // Alertes de prix : canal « prix » (sonnerie TRADY, créé par l'APK 6 et suivantes ; une APK plus ancienne retombe sur le canal « agenda »)
      android: { priority: "high", ttl: msg.son ? "120s" : undefined, notification: { tag: msg.tag || "desk", channel_id: msg.son ? (SONS_PRIX[msg.sonNom] ? "prix_" + msg.sonNom : "prix") : "agenda", sound: msg.son ? (SONS_PRIX[msg.sonNom] ? "son_" + msg.sonNom : "alerte") : undefined, icon: "ic_stat_desk", color: "#2BB0A3", notification_priority: msg.son ? "PRIORITY_MAX" : "PRIORITY_HIGH", default_vibrate_timings: true } } } }) });
  if (r.ok) return true;
  let m = ""; try { const e = await r.json(); m = (e.error && (e.error.message || e.error.status)) || ""; } catch (x) {}
  return "Firebase " + r.status + " : " + m.slice(0, 300);
}

// ---------- Alertes personnalisées (data/alerts/main.json) et plans de trade (data/plans/main.json) ----------
// En semaine (7 h à 2 h, heure de Paris), même quand l'appli est fermée : cours Yahoo relu toutes les 1,5 à 8 s, notification sonore.
// Types : prix (au-dessus / sous), var (variation du jour en %), mm (croise la moyenne 50 ou 200 jours), rsi (sous 30 / au-dessus de 70),
// vol (volume du jour au moins 2 fois la moyenne de 20 séances), res (résultats dans 3 jours ou moins).
// Plans : « ouvert » -> stop touché, objectif atteint ; « prevu » -> cours à moins de 1 % du prix d'entrée.
const fmtP = v => v == null ? "?" : (Math.abs(v) < 10 ? v.toFixed(3) : v.toFixed(2)).replace(".", ",");
async function lireJson(env, P) { const r = await gh(env, P); if (r.status === 404) return { v: null, sha: undefined }; if (!r.ok) throw new Error(P + " " + r.status); const j = await r.json();
  // au-delà de 1 Mo, GitHub renvoie un contenu vide : le journal du 17 déc. 2026 (1,1 Mo) devenait illisible et plus aucune analyse ne partait ce jour-là
  if (!j.content) { NREQ++; const b = await fetch("https://api.github.com/repos/" + (env.GH_REPO || "thibaultgalzox-alt/le_desk_data") + "/git/blobs/" + j.sha, { headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github.raw+json", "User-Agent": "le-desk-agenda" } }); if (!b.ok) throw new Error(P + " " + b.status); return { v: await b.json(), sha: j.sha }; }
  return { v: JSON.parse(b64d(j.content)), sha: j.sha }; }
function rsi14(c) {
  if (c.length < 16) return null;
  let g = 0, l = 0;
  for (let i = 1; i <= 14; i++) { const d = c[i] - c[i - 1]; if (d > 0) g += d; else l -= d; }
  g /= 14; l /= 14;
  for (let i = 15; i < c.length; i++) { const d = c[i] - c[i - 1]; g = (g * 13 + Math.max(d, 0)) / 14; l = (l * 13 + Math.max(-d, 0)) / 14; }
  return l === 0 ? 100 : 100 - 100 / (1 + g / l);
}
async function coursAlerte(y, tech, boucle = false) {
  if (!boucle) NREQ++;
  const u = "https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(y) + (tech ? "?range=1y&interval=1d" : "?range=1d&interval=5m&includePrePost=true");
  const r = await fetch(u, { headers: { "User-Agent": UA, Accept: "application/json" }, cf: { cacheTtl: tech ? 300 : 1, cacheEverything: true } });
  if (!r.ok) return null;
  const res = (((await r.json()).chart || {}).result || [])[0]; if (!res) return null;
  const m = res.meta || {}, q = ((res.indicators || {}).quote || [])[0] || {};
  const cl = (q.close || []).map((v, i) => [v, (q.volume || [])[i]]).filter(x => x[0] != null);
  if (!tech) {
    const dernier = cl.length ? cl[cl.length - 1][0] : m.regularMarketPrice;
    return { c: dernier, prev: m.chartPreviousClose ?? m.previousClose ?? null, vol: m.regularMarketVolume ?? null };
  }
  const closes = cl.map(x => x[0]), vols = cl.map(x => x[1] || 0);
  const c = m.regularMarketPrice ?? closes[closes.length - 1];
  const moy = n => closes.length >= n ? closes.slice(-n).reduce((a, b) => a + b, 0) / n : null;
  return { c, prev: closes.length > 1 ? closes[closes.length - 2] : null, vol: m.regularMarketVolume ?? vols[vols.length - 1],
    ma50: moy(50), ma200: moy(200), rsi: rsi14(closes), vol20: vols.length > 21 ? vols.slice(-21, -1).reduce((a, b) => a + b, 0) / 20 : null };
}
function evalAlerte(a, q, cal, jour) {
  const c = q && q.c; if (c == null && a.type !== "res") return null;
  const t = a.type || "prix";
  if (t === "prix") return (a.dir === "up" ? c >= a.p : c <= a.p) ? { titre: a.t + (a.dir === "up" ? " au-dessus de " : " sous ") + fmtP(a.p), corps: "Cours " + fmtP(c) } : null;
  if (t === "var") { if (q.prev == null) return null; const ch = (c / q.prev - 1) * 100;
    return (a.p >= 0 ? ch >= a.p : ch <= a.p) ? { titre: a.t + (ch >= 0 ? " +" : " ") + ch.toFixed(1).replace(".", ",") + " % aujourd'hui", corps: "Cours " + fmtP(c) + " (seuil " + (a.p > 0 ? "+" : "") + String(a.p).replace(".", ",") + " %)" } : null; }
  if (t === "mm") { const ma = a.mm === 200 ? q.ma200 : q.ma50; if (ma == null) return null;
    return (a.dir === "up" ? c > ma : c < ma) ? { titre: a.t + (a.dir === "up" ? " repasse au-dessus" : " passe sous") + " sa moyenne " + a.mm + " jours", corps: "Cours " + fmtP(c) + ", moyenne " + a.mm + " j " + fmtP(ma) + ". Un croisement en séance peut s'annuler à la clôture." } : null; }
  if (t === "rsi") { if (q.rsi == null) return null;
    return (a.dir === "up" ? q.rsi >= 70 : q.rsi <= 30) ? { titre: a.t + " : RSI à " + Math.round(q.rsi) + (a.dir === "up" ? " (zone de surachat)" : " (zone de survente)"), corps: "Le RSI mesure la vitesse des dernières hausses et baisses. " + (a.dir === "up" ? "Au-dessus de 70 : la hausse a été rapide, un essoufflement devient plus probable, sans être certain." : "Sous 30 : la baisse a été rapide, un rebond devient plus probable, sans être certain.") } : null; }
  if (t === "vol") { if (!q.vol20 || !q.vol) return null;
    return q.vol >= 2 * q.vol20 ? { titre: a.t + " : volume " + (q.vol / q.vol20).toFixed(1).replace(".", ",") + " fois la normale", corps: "Beaucoup plus d'échanges que d'habitude : souvent une nouvelle ou un gros acteur qui achète ou vend. Cours " + fmtP(c) + "." } : null; }
  if (t === "res") { const row = ((cal && cal.rows) || []).find(r => r.s === a.t && r.d >= jour); if (!row) return null;
    const j = Math.round((Date.parse(row.d) - Date.parse(jour)) / 864e5);
    return j <= 3 ? { titre: a.t + " publie ses résultats " + (j === 0 ? "aujourd'hui" : j === 1 ? "demain" : "dans " + j + " jours"), corps: "Date : " + row.d + (row.tm === "post-market" ? ", après la clôture" : row.tm === "pre-market" ? ", avant l'ouverture" : "") + (row.est ? ". BPA attendu : " + row.est + " $" : "") + ". Relis ta thèse et ton plan avant." } : null; }
  return null;
}
// Seuils de prix (type « px »), mêmes conditions que les plateformes de trading :
//   croise (dans un sens ou l'autre), croiseH (à la hausse), croiseB (à la baisse), dessus, dessous,
//   entre (entre dans le canal bas..haut), sort (sort du canal), dans (dans le canal), hors (hors du canal).
// freq : « une » (une seule fois, puis l'alerte s'arrête), « jour » (une fois par jour au plus), « chaque » (à chaque fois, délai minimal a.delai minutes).
// exp : date limite (ISO), pause : alerte suspendue. a.cote garde le côté du seuil vu en dernier (« up »/« down » ou « in »/« out »).
const PX_CANAL = ["entre", "sort", "dans", "hors"];
function pxCote(a, c) { return PX_CANAL.includes(a.cond) ? (c >= a.bas && c <= a.haut ? "in" : "out") : (c >= a.p ? "up" : "down"); }
function pxEval(a, av, ap) {
  switch (a.cond) {
    case "croise": return !!av && av !== ap;
    case "croiseH": return av === "down" && ap === "up";
    case "croiseB": return av === "up" && ap === "down";
    case "dessus": return ap === "up";
    case "dessous": return ap === "down";
    case "entre": return av === "out" && ap === "in";
    case "sort": return av === "in" && ap === "out";
    case "dans": return ap === "in";
    case "hors": return ap === "out";
  }
  return false;
}
function pxPret(a, now) {
  if (a.hit || a.pause || (a.exp && Date.parse(a.exp) <= now)) return false;
  if (!a.dern) return true;
  if (a.freq === "jour") return parisJour(Date.parse(a.dern)) !== parisJour(now);
  if (a.freq === "chaque") return now - Date.parse(a.dern) >= Math.max(1, a.delai || 1) * 60e3;
  return true;
}
function pxTexte(a, c, ap) {
  const P = fmtP(a.p), C = fmtP(a.bas) + " à " + fmtP(a.haut);
  const t = { croise: "franchit " + P + (ap === "up" ? " à la hausse" : " à la baisse"), croiseH: "franchit " + P + " à la hausse", croiseB: "franchit " + P + " à la baisse",
    dessus: "au-dessus de " + P, dessous: "sous " + P, entre: "entre dans le canal " + C, sort: "sort du canal " + C + (ap === "out" && c > a.haut ? " par le haut" : " par le bas"),
    dans: "dans le canal " + C, hors: "hors du canal " + C }[a.cond] || "";
  return { titre: a.t + " " + t, corps: "Cours " + fmtP(c) + (a.note ? ". " + a.note : "") };
}
function alerteActive(a, now) { return !a.hit && !a.pause && !(a.exp && Date.parse(a.exp) <= now); }

// Boucle des alertes : lancée par son propre réveil chaque minute (ALERTES_CRON), elle relit les cours pendant ~55 s
// aussi vite que le permet la limite gratuite de 50 requêtes par invocation : environ toutes les 1,5 s avec un titre surveillé,
// 3 à 4 s avec trois titres, 8 s au-delà. Chaque déclenchement est écrit puis notifié tout de suite (canal Android « prix », sonnerie),
// et la boucle continue pour les alertes répétées.
async function alertes(env, now, diag = false, duree = 49000) {
  const h = +new Date(now).toLocaleString("en-US", { timeZone: "Europe/Paris", hour: "2-digit", hour12: false }) % 24;
  const wd = new Date(now).toLocaleString("en-US", { timeZone: "Europe/Paris", weekday: "short" });
  const ouvert = !["Sun"].includes(wd) && !(wd === "Sat" && h >= 2) && !(wd === "Mon" && h < 7) && (h >= 7 || h < 2);
  if (!diag && !ouvert) return { saute: true };
  let budget = 47;
  const fin = Date.now() + duree;
  budget -= 2;
  const [A, Pl] = await Promise.all([lireJson(env, "data/alerts/main.json"), lireJson(env, "data/plans/main.json")]);
  let items = ((A.v && A.v.items) || []).filter(a => alerteActive(a, now));
  let plans = ((Pl.v && Pl.v.plans) || []).filter(p => p.statut === "ouvert" || p.statut === "prevu");
  const etat = (A.v && A.v.plansVus) || {};
  if (!items.length && !plans.length) return { rien: true };
  const jour = parisJour(now);
  let cal = null;
  if (items.some(a => a.type === "res")) { budget--; try { cal = (await lireJson(env, "data/cache/cal2.json")).v; } catch (x) {} }
  const besoin = {};
  for (const a of items) if (a.type !== "res") { const k = a.y || a.t; besoin[k] = besoin[k] || (["mm", "rsi", "vol"].includes(a.type)); }
  for (const p of plans) { const k = p.y || p.t; besoin[k] = besoin[k] || false; }
  const syms = Object.keys(besoin).slice(0, 15);
  const Q = {}, mem = {}, fixes = {}, sens = {};
  for (const a of items) if (a.type === "px") mem[a.id] = a.cote || null;
  const out = { titres: syms.length, alertes: items.length, plans: plans.length, declenchees: [], passes: 0 };
  for (let passe = 0; ; passe++) {
    const aLire = passe === 0 ? syms : syms.filter(y => !besoin[y]);
    budget -= aLire.length;
    await Promise.all(aLire.map(async y => { try { Q[y] = await coursAlerte(y, besoin[y], true); } catch (x) { if (passe === 0) Q[y] = null; } }));
    out.passes = passe + 1;
    const t = Date.now(), coups = [], plansCoups = [];
    for (const a of items) {
      const q = Q[a.y || a.t];
      if (a.type === "px") {
        if (!q || q.c == null) continue;
        const ap = pxCote(a, q.c), av = mem[a.id]; mem[a.id] = ap;
        if (!av || av !== ap) fixes[a.id] = ap;
        if (pxPret(a, t) && pxEval(a, av, ap)) coups.push({ id: a.id, a, r: pxTexte(a, q.c, ap), c: q.c, cote: ap });
        continue;
      }
      if (a.type === "mm" && !a.dir) { const ma = q && (a.mm === 200 ? q.ma200 : q.ma50); if (q && q.c != null && ma != null) { a.dir = q.c > ma ? "down" : "up"; sens[a.id] = a.dir; } continue; }
      const r = evalAlerte(a, q, cal, jour); if (r) coups.push({ id: a.id, a, r, c: (q || {}).c });
    }
    for (const p of plans) {
      const q = Q[p.y || p.t]; if (!q || q.c == null) continue; const c = q.c, vus = etat[p.id] || {};
      const f = (k, cond, titre, corps) => { if (cond && !vus[k]) plansCoups.push({ id: p.id, k, r: { titre, corps }, c }); };
      if (p.statut === "ouvert") {
        f("stop:" + p.stop, p.stop != null && c <= p.stop, "Stop touché : " + p.t + " à " + fmtP(c), "Ton stop était à " + fmtP(p.stop) + ". Ton plan prévoyait de sortir ici : c'est la règle que tu t'étais fixée avant, à froid.");
        f("objectif:" + p.objectif, p.objectif != null && c >= p.objectif, "Objectif atteint : " + p.t + " à " + fmtP(c), "Ton objectif était à " + fmtP(p.objectif) + ". Relis ton plan : sortir, alléger ou relever le stop, selon ce que tu avais décidé.");
      } else if (p.entree != null) f("entree:" + p.entree, Math.abs(c / p.entree - 1) <= 0.01, p.t + " proche de ton prix d'entrée", "Cours " + fmtP(c) + ", entrée prévue " + fmtP(p.entree) + ". Vérifie que la raison de ton plan tient toujours.");
    }
    if (diag) { out.cours = Object.fromEntries(Object.entries(Q).map(([k, v]) => [k, v ? { c: v.c, ma50: v.ma50 && +v.ma50.toFixed(2), ma200: v.ma200 && +v.ma200.toFixed(2), rsi: v.rsi && Math.round(v.rsi) } : null]));
      out.declenchees = coups.map(x => x.r.titre).concat(plansCoups.map(x => x.r.titre)); out.cotes = mem; return out; }
    const fini = Date.now() + 1500 > fin || budget < 10;
    if (coups.length || plansCoups.length || (fini && (Object.keys(fixes).length || Object.keys(sens).length))) {
      budget -= 2;
      const envoyes = await ecrireAlertes(env, coups, plansCoups, fixes, sens);
      for (const k in fixes) delete fixes[k]; for (const k in sens) delete sens[k];
      for (const x of envoyes.slice(0, 4)) { budget -= 3; await pousser(env, { title: "🔔 " + x.r.titre, body: x.r.corps, tag: "al-" + x.id + (x.k || "") + (x.freq && x.freq !== "une" ? "-" + Date.now() : ""), url: "./#watchlist", son: x.son !== false, sonNom: x.sonNom || "", al: x.a ? x.a.id : "", t: x.a ? x.a.t : "" }); }
      out.declenchees.push(...envoyes.map(x => x.r.titre));
      const at = new Date().toISOString();
      for (const x of coups) { if (x.a.type !== "px" || x.a.freq === "une" || !x.a.freq) x.a.hit = { at }; else x.a.dern = at; }
      for (const x of plansCoups) (etat[x.id] = etat[x.id] || {})[x.k] = at;
      items = items.filter(a => !a.hit);
    }
    if (fini) break;
    const nb = syms.filter(y => !besoin[y]).length;
    if (!nb || (!items.length && !plans.length)) break;
    const reste = Math.floor((budget - 10) / nb);
    if (reste < 1) break;
    const pause = Math.min(8000, Math.max(1500, Math.ceil((fin - Date.now()) / reste)));
    if (Date.now() + pause > fin) break;
    await new Promise(z => setTimeout(z, pause));
  }
  return out;
}
// Écrit les déclenchements dans data/alerts/main.json (relu juste avant : l'appli a pu écrire entre-temps, ou une autre copie du serveur
// a déjà noté le même déclenchement). Renvoie seulement ce qui doit être notifié, pour ne jamais sonner deux fois.
async function ecrireAlertes(env, coups, plansCoups, fixes, sens) {
  for (let k = 0; k < 3; k++) {
    const { v, sha } = await lireJson(env, "data/alerts/main.json");
    const doc = v || { items: [] }; doc.items = doc.items || []; doc.plansVus = doc.plansVus || {};
    const now = Date.now(), at = new Date(now).toISOString(), ok = [];
    for (const x of coups) {
      const a = doc.items.find(i => i.id === x.id); if (!a) continue;
      if (a.type === "px") {
        if (!pxPret(a, now)) continue;
        a.cote = x.cote; a.n = (a.n || 0) + 1;
        if (a.freq === "une" || !a.freq) a.hit = { at, p: x.c, titre: x.r.titre, texte: x.r.corps };
        else { a.dern = at; (doc.recents = doc.recents || []).push({ at, titre: x.r.titre, texte: x.r.corps, t: a.t, al: a.id }); }
      } else { if (a.hit) continue; a.hit = { at, p: x.c, titre: x.r.titre, texte: x.r.corps }; }
      x.freq = a.freq || "une"; x.son = a.son !== false; x.sonNom = a.sonNom || ""; ok.push(x);
    }
    for (const id in fixes) { const a = doc.items.find(i => i.id === id); if (a) a.cote = fixes[id]; }
    for (const id in sens) { const a = doc.items.find(i => i.id === id); if (a && !a.dir) a.dir = sens[id]; }
    for (const x of plansCoups) { const vus = doc.plansVus[x.id] = doc.plansVus[x.id] || {}; if (vus[x.k]) continue; vus[x.k] = at; (doc.recents = doc.recents || []).push({ at, titre: x.r.titre, texte: x.r.corps, plan: x.id }); ok.push(x); }
    doc.recents = (doc.recents || []).slice(-30);
    const w = await gh(env, "data/alerts/main.json", { method: "PUT", body: JSON.stringify({ message: ok.length ? "Alertes déclenchées" : "Alertes : côté des seuils", content: b64e(JSON.stringify(doc) + "\n"), sha }) });
    if (w.ok) return ok;
    if (w.status !== 409 && w.status !== 422) return [];
  }
  return [];
}


// ---------- Assistant IA gratuit de l'appli (bouton rond en bas à droite) ----------
// L'appli envoie POST /ia { q: question avec le contexte de l'écran, h: échanges précédents }.
// Le serveur répond au fil de l'eau (texte brut, mot après mot). Aucune API payante :
//  1) Google Gemini, offre gratuite (secret GEMINI_KEY, clé sur https://aistudio.google.com/apikey) :
//     d'abord le modèle Flash (meilleur, quota quotidien faible), puis Flash-Lite (quota plus large) ;
//  2) Groq, offre gratuite (secret GROQ_KEY, clé sur https://console.groq.com/keys) en secours : gpt-oss-120b puis 20b.
// Quand un modèle répond « quota atteint » (429), il est mis de côté (2 min pour un quota par minute, 1 h pour un quota du jour)
// et le suivant prend le relais.
// Limites côté serveur : IA_MAX_JOUR questions par jour (300 par défaut, compteur data/meta/ia.json de le_desk_data, remis à zéro
// à minuit heure de Paris)
// et IA_MAX_MINUTE par minute (8 par défaut). Variables texte facultatives : GEMINI_MODELES, GROQ_MODELES (listes séparées
// par des virgules), IA_ORIGINES (adresses autorisées en plus de l'appli). État : GET /ia (rien n'est envoyé aux modèles).
const IA_GEMINI = ["gemini-flash-latest", "gemini-flash-lite-latest"];
const IA_GROQ = ["openai/gpt-oss-120b", "openai/gpt-oss-20b"];
const IA_ORIG = ["https://thibaultgalzox-alt.github.io", "capacitor://localhost", "https://localhost", "http://localhost"];
const IA_SYS = "Tu es l'assistant intégré à TRADY, une appli d'investissement personnelle. Réponds toujours en français, " +
  "sur un ton sobre et factuel : aucune salutation, aucun prénom, aucune formule d'introduction, de politesse ou de conclusion, " +
  "pas d'enthousiasme ni de compliment ; commence directement par la réponse. " +
  "sans tirets cadratins ni demi-cadratins. Il débute en pratique : explique chaque terme technique simplement, avec un exemple chiffré. " +
  "Jamais de conseil d'achat ou de vente, ni de recommandation sur un titre : explique les mécanismes, les scénarios, et ce qui confirmerait " +
  "ou invaliderait une lecture. Tu n'as pas accès à Internet : si un chiffre de marché actuel est nécessaire, dis-le et appuie-toi " +
  "seulement sur le texte de l'écran fourni. Réponse adaptée à un écran de téléphone : courte et structurée (paragraphes brefs, listes, " +
  "gras avec **), 250 mots au plus sauf demande contraire. Si on te demande de poser des questions, pose-les une à la fois. " +
  "Les chiffres d'un titre portent leur date et leur source (champ dates) : cite la date d'un chiffre utilisé, ne présente jamais comme " +
  "comparables des chiffres de dates différentes, et ne compare jamais les ratios d'un fonds, d'un ETF ou d'un titre de dette à ceux d'une société.";
const IA_PAUSE = new Map(); // modèle -> heure de reprise (après un 429)
const IA_IP = new Map();    // jour + adresse -> questions du jour (hors abonnés)
let IA_MIN = [];            // heures des dernières questions (limite par minute, par instance)

function iaCors(req, env) {
  const o = req.headers.get("Origin") || "";
  const ok = IA_ORIG.concat(String(env.IA_ORIGINES || "").split(",").map(s => s.trim()).filter(Boolean)).includes(o);
  return { ok, h: { "Access-Control-Allow-Origin": ok ? o : IA_ORIG[0], "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Expose-Headers": "X-Modele, X-Restant", "Vary": "Origin" } };
}
function iaJour() { return parisJour(Date.now()); }
// Compteur gardé dans le_desk_data (data/meta/ia.json : jour, questions du jour, du mois, par modèle), relu au plus toutes les 30 s.
const IA_CPT = "data/meta/ia.json";
let IA_C = null, IA_LU = 0;
async function iaCompteur(env, modele, pro) {
  const j = iaJour();
  if (!IA_C || Date.now() - IA_LU > 30000 || modele) {
    try { const r = await gh(env, IA_CPT); if (r.ok) { const x = await r.json(); IA_C = { d: JSON.parse(b64d(x.content)), sha: x.sha }; } else if (r.status === 404) IA_C = { d: {}, sha: undefined }; IA_LU = Date.now(); } catch (e) {}
  }
  if (!IA_C) IA_C = { d: {}, sha: undefined };
  const d = IA_C.d;
  if (d.jour !== j) { d.jour = j; d.n = 0; d.nPro = 0; d.parModele = {}; }
  if (d.mois !== j.slice(0, 7)) { d.mois = j.slice(0, 7); d.nMois = 0; }
  if (modele) {
    d.n = (d.n || 0) + 1; if (pro) d.nPro = (d.nPro || 0) + 1; d.nMois = (d.nMois || 0) + 1; d.parModele = d.parModele || {}; d.parModele[modele] = (d.parModele[modele] || 0) + 1; d.maj = new Date().toISOString();
    try { const w = await gh(env, IA_CPT, { method: "PUT", body: JSON.stringify({ message: "Compteur assistant", content: b64e(JSON.stringify(d, null, 1) + "\n"), sha: IA_C.sha }) });
      if (w.ok) IA_C.sha = (await w.json()).content.sha; else IA_LU = 0; } catch (e) { IA_LU = 0; }
  }
  return d;
}
function iaListe(v, def) { const l = String(v || "").split(",").map(s => s.trim()).filter(Boolean); return l.length ? l : def; }
function iaMessages(body) {
  const h = Array.isArray(body.h) ? body.h.slice(-8) : [];
  const out = [];
  for (const m of h) if (m && typeof m.t === "string" && m.t.trim()) out.push({ r: m.r === "a" ? "a" : "u", t: m.t.slice(0, 2500) });
  out.push({ r: "u", t: String(body.q || "").slice(0, 9000) });
  return out;
}
// Lit un flux SSE et renvoie le texte utile au fil de l'eau
function iaFlux(resp, extraire) {
  const dec = new TextDecoder(), enc = new TextEncoder();
  let tampon = "";
  return resp.body.pipeThrough(new TransformStream({
    transform(chunk, ctl) {
      tampon += dec.decode(chunk, { stream: true });
      let i;
      while ((i = tampon.indexOf("\n")) >= 0) {
        const ligne = tampon.slice(0, i).trim(); tampon = tampon.slice(i + 1);
        if (!ligne.startsWith("data:")) continue;
        const d = ligne.slice(5).trim(); if (!d || d === "[DONE]") continue;
        try { const t = extraire(JSON.parse(d)); if (t) ctl.enqueue(enc.encode(t)); } catch (e) {}
      }
    }
  }));
}
// Un modèle « réflexion » peut rester muet plus de 30 s : au-delà de 7 s sans premier octet on passe au suivant (sinon le « ? » du QCM paraît mort).
const IA_ATTENTE_MS = 7000;
async function iaFetchRapide(url, opt) {
  const ac = new AbortController(), tm = setTimeout(() => ac.abort(), IA_ATTENTE_MS);
  try { return await fetch(url, { ...opt, signal: ac.signal }); } finally { clearTimeout(tm); }
}
async function iaGemini(env, modele, msgs) {
  const r = await iaFetchRapide("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(modele) + ":streamGenerateContent?alt=sse", {
    method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
    body: JSON.stringify({ systemInstruction: { parts: [{ text: IA_SYS }] },
      contents: msgs.map(m => ({ role: m.r === "a" ? "model" : "user", parts: [{ text: m.t }] })),
      generationConfig: { temperature: 0.4, maxOutputTokens: 4096 } })
  });
  return { r, flux: () => iaFlux(r, j => ((((j.candidates || [])[0] || {}).content || {}).parts || []).filter(p => !p.thought).map(p => p.text || "").join("")) };
}
async function iaGroq(env, modele, msgs) {
  const r = await iaFetchRapide("https://api.groq.com/openai/v1/chat/completions", {
    method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + env.GROQ_KEY },
    body: JSON.stringify({ model: modele, stream: true, temperature: 0.4, max_completion_tokens: 1500,
      ...(modele.includes("gpt-oss") ? { reasoning_effort: "low" } : {}),
      messages: [{ role: "system", content: IA_SYS + (env.IA_PUBLIC || "") }].concat(msgs.map(m => ({ role: m.r === "a" ? "assistant" : "user", content: m.t }))) })
  });
  return { r, flux: () => iaFlux(r, j => (((j.choices || [])[0] || {}).delta || {}).content || "") };
}
async function assistantIA(req, env, ctx) {
  const { ok, h } = iaCors(req, env);
  if (req.method === "OPTIONS") return new Response(null, { headers: h });
  const max = Number(env.IA_MAX_JOUR) || 300, maxMin = Number(env.IA_MAX_MINUTE) || 8;
  const json = (o, s) => Response.json(o, { status: s || 200, headers: h });
  if (req.method === "GET") return json({ gemini: !!env.GEMINI_KEY, groq: !!env.GROQ_KEY, compteur: await iaCompteur(env), maxJour: max,
    modeles: iaListe(env.GEMINI_MODELES, IA_GEMINI).concat(iaListe(env.GROQ_MODELES, IA_GROQ)),
    enPause: [...IA_PAUSE].filter(([, t]) => t > Date.now()).map(([m]) => m) });
  if (req.method !== "POST") return json({ erreur: "methode" }, 405);
  if (!ok) return json({ erreur: "origine", message: "Cette adresse n'est pas autorisée à utiliser l'assistant." }, 403);
  if (!env.GEMINI_KEY && !env.GROQ_KEY) return json({ erreur: "cles", message: "L'assistant n'est pas encore branché : ajoute GEMINI_KEY (et GROQ_KEY) dans Cloudflare, Settings, Variables and Secrets." }, 503);
  let body; try { body = await req.json(); } catch (e) { return json({ erreur: "format" }, 400); }
  if (!String(body.q || "").trim()) return json({ erreur: "vide" }, 400);
  const t0 = Date.now(); IA_MIN = IA_MIN.filter(t => t0 - t < 60000);
  if (IA_MIN.length >= maxMin) return json({ erreur: "minute", message: "Trop de questions d'affilée : attends une minute." }, 429);
  const cpt = await iaCompteur(env), n = cpt.n || 0;
  // 29 déc. 2026 (audit) : l'adresse /ia n'est protégée que par l'en-tête Origin, falsifiable. Les questions hors abonnés (appli du propriétaire
  // ou tiers) ne peuvent pas dépasser max - IA_RESERVE_PRO (100) par jour et IA_MAX_IP (60) par adresse : les abonnés Pro gardent une réserve.
  const pro = !!env.IA_PUBLIC, ip = req.headers.get("CF-Connecting-IP") || "?", kIp = iaJour() + ip;
  if (!pro) {
    const reserve = Number(env.IA_RESERVE_PRO) || 100, maxIp = Number(env.IA_MAX_IP) || 60;
    if (n - (cpt.nPro || 0) >= max - reserve) return json({ erreur: "jour", message: "Limite du jour atteinte pour l'assistant gratuit. Elle revient à minuit, heure de Paris. En attendant, le lien « Ouvrir dans Claude » reste possible." }, 429);
    if ((IA_IP.get(kIp) || 0) >= maxIp) return json({ erreur: "jour", message: "Limite du jour atteinte depuis cette connexion. Elle revient à minuit, heure de Paris." }, 429);
  }
  if (n >= max) return json({ erreur: "jour", message: "Limite du jour atteinte (" + max + " questions). Elle revient à minuit, heure de Paris. En attendant, le lien « Ouvrir dans Claude » reste possible." }, 429);
  IA_MIN.push(t0); if (!pro) { if (IA_IP.size > 5000) IA_IP.clear(); IA_IP.set(kIp, (IA_IP.get(kIp) || 0) + 1); }
  const msgs = iaMessages(body), essais = [];
  const file = [];
  // Groq d'abord : premier mot en moins d'une seconde ; Gemini (réflexion) en secours
  if (env.GROQ_KEY) for (const m of iaListe(env.GROQ_MODELES, IA_GROQ)) file.push(["groq", m]);
  if (env.GEMINI_KEY) for (const m of iaListe(env.GEMINI_MODELES, IA_GEMINI)) file.push(["gemini", m]);
  for (const [fourn, m] of file) {
    if ((IA_PAUSE.get(m) || 0) > Date.now()) { essais.push(m + " en pause"); continue; }
    let res;
    try { res = fourn === "gemini" ? await iaGemini(env, m, msgs) : await iaGroq(env, m, msgs); }
    catch (e) { essais.push(m + " injoignable"); continue; }
    if (res.r.ok && res.r.body) {
      ctx.waitUntil(iaCompteur(env, m, pro));
      return new Response(res.flux(), { headers: { ...h, "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store",
        "X-Modele": fourn === "gemini" ? "Gemini " + m.replace(/^gemini-|-latest$/g, "").replace(/(^|-)([a-z])/g, (x, a, b) => a + b.toUpperCase()) : "Groq " + m.replace(/^openai\//, ""), "X-Restant": String(Math.max(0, max - n - 1)) } });
    }
    const st = res.r.status; let detail = ""; try { detail = await res.r.text(); } catch (e) {}
    // quota du jour (PerDay, RPD, TPD) : modèle mis de côté 1 h ; quota par minute : 2 min
    if (st === 429) IA_PAUSE.set(m, Date.now() + (/per ?day|perday|RPD|TPD|daily/i.test(detail) ? 60 : 2) * 60000);
    detail = detail.slice(0, 160);
    if (st === 404) IA_PAUSE.set(m, Date.now() + 6 * 3600000); // modèle retiré ou renommé
    essais.push(m + " " + st + (st === 429 ? " (quota)" : "") + (st >= 400 && st !== 429 ? " " + detail.replace(/\s+/g, " ") : ""));
  }
  const quota = essais.length && essais.every(e => /quota|pause/.test(e));
  return json({ erreur: quota ? "quota" : "modeles", essais,
    message: quota ? "Les quotas gratuits de Gemini et Groq sont épuisés pour le moment. Réessaie dans quelques minutes, ou ouvre la question dans Claude."
      : "Aucun modèle n'a répondu (" + essais.join(" ; ") + ")." }, quota ? 429 : 502);
}

// ---------- « Pourquoi ça bouge » : cause lue, vérifiée et journalisée (10 déc. 2026) ----------
// tHIBS : « LA fonctionnalité la plus importante, et les raisons données sont fausses ou à côté ». Causes du 9 déc. : MU +10,5 % « expliqué »
// par une baisse d'objectif de cours, MSFT −3 % par « 1 000 $ devenus 8 049 $ en 10 ans », WDAY par « Before You Buy Workday Stock ».
// Le veilleur (scripts/mouvements.py) mesure le mouvement (rendement anormal, heure du décrochage) ; ici, pour chaque mouvement qui n'est pas
// celui du marché, on rassemble ce qui est paru depuis la clôture précédente (journal : dépôts SEC, communiqués, dépêches ; plus Finnhub,
// Yahoo, Nasdaq, Google Actualités avec leurs résumés), on LIT les articles les plus proches de l'heure du décrochage, puis une IA gratuite
// désigne la cause avec une preuve copiée mot à mot. Le serveur vérifie la preuve, le sens (bonne nouvelle pour une hausse), l'heure
// (paru avant ou pendant le décrochage, sinon « rapporté après coup ») ; un relecteur d'une autre famille confirme. Sinon : « cause inconnue ».
// Chaque attribution est gardée (data/pourquoi/<séance>.json : première et dernière, historique, sources, confiance, et le soir la raison du
// bilan Claude du brief pour comparaison) : bilan sérieux prévu vers le 10 janv. 2027 (scripts/bilan_pourquoi.py).
const PQ_DIR = "data/pourquoi/";
const PQ_MAX_JOUR = 220;   // appels d'IA gratuits par jour pour cette fonction
let PQ_A = 0, PQ_BRIEF_A = 0, PQ_T = 0, PQ_DER = null;
const PQ_OPINION = /\b(should you|is it time|buy now|prediction|top \d+|best stocks?|stocks? to (buy|watch)|why I|I'm|motley|millionaire|retire|forever|before you buy|turned \$|\$[\d,]+ (invested|investment)|history says|what to know|facts to know|is it (cheap|a buy|too late)|cheap for a reason|cut in half|bull case|bear case|opinion|column)\b|\?\s*$/i;
const PQ_SYS = "Tu es le vérificateur de TRADY, l'outil d'un investisseur particulier débutant. Une action a bougé (données : mouvement) et tu reçois TOUT ce qui est paru sur elle depuis la clôture précédente (sources numérotées : titre, extrait, parfois le texte de l'article, heure, minutes par rapport au début du décrochage). " +
  "Ta seule tâche : dire quelle information explique le mouvement, ou dire franchement qu'aucune ne l'explique. Méthode : " +
  "1) Une cause est un FAIT daté et précis : résultats ou prévisions, annonce de la société (contrat, rachat, produit, financement, dirigeant), décision d'une autorité ou d'un tribunal, action d'un analyste (relèvement, abaissement, objectif), nouvelle d'un client, d'un fournisseur ou d'un concurrent qui la touche directement, événement de son secteur. " +
  "2) Ne sont JAMAIS une cause : un article d'opinion ou de conseil, un article sur les performances passées, un récapitulatif qui décrit la hausse ou la baisse sans dire pourquoi, un article sur une autre société qui la cite en passant, une rumeur de réseau social. " +
  "3) Un article paru APRÈS le décrochage qui écrit « X recule après Y » ne cause rien lui-même, mais il rapporte le fait Y : tu peux retenir Y si l'article le dit clairement (apresCoup = true). " +
  "4) Le sens doit coller : une bonne nouvelle pour une hausse, une mauvaise pour une baisse. Une nouvelle mixte (chiffres meilleurs mais prévision en baisse) doit être expliquée. Une nouvelle de sens contraire n'est pas la cause. " +
  "5) La taille doit coller : une petite annonce de routine n'explique pas un mouvement de 8 % ; dans ce cas confiance faible ou cause inconnue. " +
  "6) Si le mouvement est surtout celui de son groupe (champ groupe, titres semblables qui bougent dans le même sens) et qu'aucune nouvelle propre n'existe, la cause est sectorielle : dis-le, en citant la source qui explique le mouvement du secteur s'il y en a une. " +
  "7) Dans le doute, réponds cause non. Une cause inventée est bien pire qu'une cause inconnue. " +
  "Réponds uniquement par un objet JSON {\"cause\": \"oui|non\", \"source\": numéro de la source principale ou null, \"autres\": [numéros qui confirment], \"preuve\": \"passage COPIÉ À L'IDENTIQUE du titre, de l'extrait ou de l'article de la source principale (20 à 200 caractères) qui énonce le fait\", " +
  "\"categorie\": \"resultats|prevision|analyste|annonce|financement|dirigeant|autorite|justice|client_concurrent|secteur|marche|inconnue\", \"sensNouvelle\": \"bonne|mauvaise|mixte\", \"apresCoup\": true ou false, \"confiance\": \"forte|moyenne|faible\", " +
  "\"texte\": \"en français, une ou deux phrases complètes (300 caractères au plus) qui disent ce qui s'est passé et pourquoi cela fait bouger le titre, sans nom de média, sans tiret, sans conseil\", \"ecartees\": \"une phrase sur les sources écartées et pourquoi\"}. " +
  "Confiance forte seulement si le fait est publié avant ou pendant le décrochage, cite la société comme sujet principal, et colle au sens et à la taille du mouvement. Si cause vaut non, texte dit en une phrase qu'aucune information publiée n'explique le mouvement (et, si c'est le cas, que son groupe bouge aussi).";
const PQ_RELIRE = "Tu relis, avant publication, la cause qu'un autre modèle a attribuée au mouvement d'une action (champ reponse) à partir des données (champ donnees, sources numérotées). Vérifie avec sévérité : " +
  "a) la source retenue énonce bien un fait daté (pas une opinion, pas un récapitulatif sans cause, pas un article sur les performances passées) ; b) ce fait concerne directement la société ou son secteur ; " +
  "c) il va dans le sens du mouvement et sa taille est plausible ; d) il est paru avant ou pendant le décrochage, ou bien il est rapporté après coup comme raison par un article (apresCoup vrai) ; " +
  "e) le texte n'invente rien qui ne soit dans les sources ; f) si la réponse dit cause non, vérifie qu'aucune source ne donne clairement un fait daté qui l'explique (sinon refuse en le nommant). " +
  "Réponds uniquement par un objet JSON {\"ok\": true} ou {\"ok\": false, \"raison\": \"le point précis\"}.";
const pqNorm = s => String(s || "").replace(/[’‘]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, " ").trim().toLowerCase();
const pqH = t => new Date(t).toLocaleTimeString("fr-FR", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" }).replace(":", "h");
const pqJH = t => new Date(t).toLocaleString("fr-FR", { weekday: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Paris" });
const pqFr = (x, n = 1) => (x > 0 ? "+" : "") + Number(x).toFixed(n).replace(".", ",").replace("-", "−");
// Ce que le marché explique : sans IA (verdict « marche » du veilleur)
function pqMarche(e, mc) {
  // 11 déc. 2026, tHIBS (INTC −7,4 % : « C'est ça ta mise à jour ? ») : « le marché » n'est pas une raison. On dit pourquoi le marché lui-même a bougé
  // (cause du jour du Nasdaq 100, lue et vérifiée une fois par séance), puis la part du titre, en phrases nettes.
  const d = e.donnees || {}, M = d.marche || {}, t = e.tickers[0], b = M.beta || 1, sens = d.var < 0 ? "recule" : "monte";
  const attendu = b * (M.var || 0), part = Math.abs(d.var) < Math.abs(attendu) ? "moins" : "plus";
  let txt = t + " " + sens + " de " + pqFr(Math.abs(d.var)).replace("+", "") + " % parce que tout le marché " + (M.var < 0 ? "recule" : "monte") + " (" + M.nom + " " + pqFr(M.var) + " %)";
  txt += Math.abs(d.var - attendu) < 1 ? ", à peu près ce que son amplitude habituelle laissait attendre." : ", et un peu " + part + " que son amplitude habituelle ne le laissait attendre (" + pqFr(attendu) + " %).";
  const c = mc && mc.cause;
  if (c && c.oui) return { oui: true, categorie: "marche", confiance: c.confiance, texte: "Le marché : " + c.texte + " " + txt, source: c.source, autres: c.autres, preuve: c.preuve, apresCoup: c.apresCoup, mcA: mc.a, par: "ia" };
  return { oui: true, categorie: "marche", confiance: null, texte: txt + (mc && mc.cause ? " Ce qui a fait bouger le marché n'est pas établi par une source fiable." : " La raison du mouvement du marché est en cours de recherche."), mcA: mc && mc.a, par: "calcul" };
}
const PQ_SYS_M = PQ_SYS.replace("Une action a bougé (données : mouvement) et tu reçois TOUT ce qui est paru sur elle depuis la clôture précédente", "L'indice Nasdaq 100 (donc le marché américain) a bougé (données : mouvement) et tu reçois les dépêches générales du marché et les chiffres économiques publiés depuis la clôture précédente")
  .replace("Ta seule tâche : dire quelle information explique le mouvement", "Ta seule tâche : dire quelle information explique le mouvement du MARCHÉ entier (chiffre d'inflation ou d'emploi, banque centrale, droits de douane, géopolitique, grande société qui entraîne tout un pan de la cote, taux longs)")
  .replace("\"categorie\": \"resultats|prevision|analyste|annonce|financement|dirigeant|autorite|justice|client_concurrent|secteur|marche|inconnue\"", "\"categorie\": \"macro|banque_centrale|politique|geopolitique|grande_societe|taux|secteur|marche|inconnue\"");
// Entonnoir (11 déc. 2026, idée de tHIBS) : le titre bouge-t-il seul, avec son secteur, ou avec tout le marché ? On cherche la cause au bon étage :
// marché (macro, Fed, géopolitique), secteur (news du secteur, d'un acteur qui l'entraîne), titre (news propre). Chaque étage reçoit la cause de l'étage au-dessus.
const SEC_EN = { SMH: "semiconductor stocks", IGV: "software stocks", CIBR: "cybersecurity stocks", XLK: "tech stocks", XLC: "internet communication stocks", XLY: "consumer discretionary stocks", XLP: "consumer staples stocks",
  XLV: "healthcare stocks", XBI: "biotech stocks", IHI: "medical device stocks", XLE: "energy stocks oil", XLU: "utilities stocks power", URA: "uranium nuclear stocks", GDX: "gold miners stocks", XLI: "industrial stocks",
  XLB: "materials chemicals stocks", XLF: "bank stocks", XLRE: "REIT stocks", QTUM: "quantum computing stocks", WGMI: "bitcoin miners stocks", ITA: "defense stocks", UFO: "space stocks", KWEB: "Chinese internet stocks", TAN: "solar stocks", ARKK: "growth stocks" };
const PQ_SYS_S = PQ_SYS_M.replace("L'indice Nasdaq 100 (donc le marché américain) a bougé (données : mouvement) et tu reçois les dépêches générales du marché et les chiffres économiques publiés depuis la clôture précédente",
  "Un secteur entier a bougé plus que le marché (données : mouvement, avec la cause déjà établie pour le marché) et tu reçois les dépêches sur ce secteur, sur le fonds qui le suit et sur ses sociétés, publiées depuis la clôture précédente")
  .replace("dire quelle information explique le mouvement du MARCHÉ entier (chiffre d'inflation ou d'emploi, banque centrale, droits de douane, géopolitique, grande société qui entraîne tout un pan de la cote, taux longs)",
  "dire quelle information explique ce que le SECTEUR a fait EN PLUS du marché (résultats ou avertissement d'un grand acteur du secteur, avis d'analyste sur le secteur, prix d'une matière, décision publique, demande, droits de douane ciblés) ; si l'écart avec le marché est faible, dis que c'est le marché")
  .replace("\"categorie\": \"macro|banque_centrale|politique|geopolitique|grande_societe|taux|secteur|marche|inconnue\"", "\"categorie\": \"grande_societe|analyste|matiere|politique|demande|taux|macro|marche|inconnue\"");
async function pqSecteurAnalyser(env, info, J, now) {
  const { sym, nom, g, m, t0, tA, membres, causeMarche } = info, S = [], vu = new Set();
  const ajoute = x => { const k = pqNorm(x.titre).replace(/[^a-z0-9]/g, "").slice(0, 60); if (!x.titre || !k || vu.has(k) || !(x.quand >= t0 - 3 * 36e5 && x.quand <= tA + 10 * 60e3)) return; vu.add(k); S.push(x); };
  const tv = await tvNews(sym, ""); for (const x of tv.items) ajoute(Object.assign(x, { resume: "", origine: "dépêche" }));
  try { NREQ++; const r = await fetch("https://news.google.com/rss/search?q=" + encodeURIComponent((SEC_EN[sym] || nom) + " when:1d") + "&hl=en-US&gl=US&ceid=US:en", { headers: { "User-Agent": UA } });
    for (const x of lireRss(await r.text()).slice(0, 25)) ajoute({ titre: x.titre.replace(/\s+-\s+[^-]{2,60}$/, ""), resume: "", quand: x.quand, media: x.source, lien: null, origine: "dépêche" }); } catch (x) {}
  // dépêches de ses sociétés qui en citent plusieurs ou parlent du secteur (« Micron et Intel reculent, les puces entraînées par… »)
  const motsS = new RegExp("\\b(" + String(SEC_EN[sym] || "").split(" ")[0] + "|sector|industry|peers|stocks)\\b", "i");
  for (const L of Object.values(J)) for (const x of L) if (x.type === "depeche" && (x.tickers || []).some(t => membres.includes(t))) { const ti = String(x.titre || "").replace(/^[A-Z0-9._-]+ : /, "");
    if (motsS.test(ti) || membres.filter(t => new RegExp("\\b" + t + "\\b").test(ti)).length >= 2) ajoute({ titre: ti, resume: "", quand: Date.parse(x.quand), media: x.source || "", lien: x.lien || null, origine: "dépêche" }); }
  // ce qui entraîne un secteur, c'est souvent une de ses grandes sociétés (Micron +10 % le 9 déc. pour les puces) : leurs news et les causes déjà établies pour elles
  for (const c of info.causesMembres || []) ajoute({ titre: c.t + " : " + c.texte, resume: c.preuve || "", quand: c.quand || t0, media: "cause établie par TRADY", lien: c.lien || null, origine: "cause déjà vérifiée pour une société du secteur" });
  for (const t of (info.meneurs || []).slice(0, 3)) { const n = await tvNews(t, ""); for (const x of n.items.slice(0, 40)) ajoute(Object.assign(x, { titre: t + " : " + x.titre, resume: "", origine: "dépêche" })); }
  const L = S.sort((a, b) => a.quand - b.quand).slice(-22);
  if (!L.length) return { cause: { oui: false, categorie: "inconnue", confiance: "moyenne", texte: "Aucune dépêche sur ce secteur trouvée.", par: "calcul" }, appels: 0, sources: 0, diag: { tv: tv.err || tv.items.length } };
  let lus = 0; for (const x of L.slice().reverse()) { if (lus >= 2) break; if (x.tvId) { lus++; const s = await tvStory(x.tvId); if (s) x.article = s.slice(0, 1600); } }
  const donnees = { mouvement: { secteur: nom, fonds: sym, variationPct: g, marche: { nom: "Nasdaq 100", variationPct: m, causeEtablie: causeMarche || "non établie" }, ecartAvecLeMarchePoints: Math.round((g - m) * 10) / 10, societesSuiviesQuiBougent: membres, depuisLaCloturePrecedente: pqJH(t0), derniereMesure: pqJH(tA) },
    sources: L.map((x, i) => ({ n: i + 1, heureParis: pqJH(x.quand), minutesParRapportAuDecrochage: Math.round((x.quand - t0) / 60e3), origine: x.origine, media: x.media, titre: x.titre, article: x.article })) };
  const { P, sha } = await anCompteur(env).catch(() => ({ P: { pause: {} }, sha: null })); NREQ++;
  const pause0 = JSON.stringify(P.pause || {}), log = []; let appels = 0, aCorriger = null, res = null, verif = null;
  for (let k = 0; k < 2 && !res; k++) {
    const g1 = await anEssayer(env, P, [], PQ_SYS_S, JSON.stringify(aCorriger ? Object.assign({ aCorriger }, donnees) : donnees), log, new Set()); appels++;
    if (!g1 || !g1.o) break;
    const c = pqControle(g1.o, L, t0, tA, Math.sign(g), /^(grande_societe|analyste|matiere|politique|demande|taux|macro|marche)$/);
    if (c.erreur) { aCorriger = c.erreur; log.push(g1.k + " refusé : " + c.erreur); continue; }
    const rl = await anEssayer(env, P, [g1.fam], PQ_RELIRE.replace("le mouvement d'une action", "le mouvement d'un secteur entier"), JSON.stringify({ donnees, reponse: g1.o }), log, new Set()); appels++;
    if (rl && rl.o && rl.o.ok === false) { aCorriger = "relecteur : " + String(rl.o.raison || "").slice(0, 300); log.push(aCorriger); continue; }
    verif = { redacteur: g1.k, relecteur: rl ? rl.k : null }; res = c.cause;
  }
  if (JSON.stringify(P.pause || {}) !== pause0) await anEcrire(env, P, sha).catch(() => {});
  return { cause: res || { oui: false, categorie: "inconnue", confiance: "faible", texte: "Cause propre au secteur non confirmée.", par: "ia" }, verif, appels, log, sources: L.length, diag: { tv: tv.err || tv.items.length } };
}
function pqSecteur(e, sc, mc) {
  const d = e.donnees || {}, t = e.tickers[0], G = d.groupe || {};
  let txt = t + " " + (d.var < 0 ? "recule" : "monte") + " de " + pqFr(Math.abs(d.var)).replace("+", "") + " % avec tout son secteur (" + G.nom + ", fonds " + G.sym + " " + pqFr(G.var) + " %) : rien de propre à la société.";
  const c = sc && sc.cause;
  if (c && c.oui) return { oui: true, categorie: c.categorie === "marche" ? "marche" : "secteur", confiance: c.confiance, texte: (c.categorie === "marche" ? "Le marché : " : "Le secteur : ") + c.texte + " " + txt, source: c.source, preuve: c.preuve, apresCoup: c.apresCoup, scA: sc.a, par: "ia" };
  if (sc && sc.propre === false && mc && mc.cause && mc.cause.oui) return { oui: true, categorie: "marche", confiance: mc.cause.confiance, texte: "Le marché : " + mc.cause.texte + " " + txt, source: mc.cause.source, scA: sc.a, par: "ia" };
  return { oui: true, categorie: "secteur", confiance: null, texte: txt + (sc && sc.cause ? " La raison du mouvement du secteur n'est pas établie par une source fiable." : " La raison du mouvement du secteur est en cours de recherche."), scA: sc && sc.a, par: "calcul" };
}
async function pqMarcheAnalyser(env, info, J, now) {
  const { t0, tA, deb, fin, v } = info, S = [], vu = new Set();
  const ajoute = x => { const k = pqNorm(x.titre).replace(/[^a-z0-9]/g, "").slice(0, 60); if (!k || vu.has(k) || !(x.quand >= t0 - 60 * 60e3 && x.quand <= tA + 10 * 60e3)) return; vu.add(k); S.push(x); };
  for (const L of Object.values(J)) for (const x of L) if ((x.type === "chiffre_macro" || x.type === "banque_centrale") && (x.donnees || {}).publie != null && (x.donnees || {}).publie !== "" && (Number((x.donnees || {}).importance) >= 1 || x.type === "banque_centrale")) {
    const dd = x.donnees; ajoute({ titre: x.titre + " : " + dd.publie + (dd.attendu != null ? " (attendu " + dd.attendu + ")" : "") + (dd.precedent != null ? " (précédent " + dd.precedent + ")" : ""), resume: x.analyse && x.analyse.texte ? String(x.analyse.texte).slice(0, 600) : "", quand: Date.parse(x.quand), media: x.source || "", lien: x.lien || null, origine: "chiffre économique publié", rang: 1 }); }
  // dépêches de la watchlist qui parlent d'un mouvement d'ensemble (« Intel et Nvidia reculent, les puces entraînées par... ») : le journal les a déjà
  const MKJ = /\b(chip stocks|tech stocks|semiconductor stocks|ai stocks|ai trade|neocloud|nasdaq|s&p 500|wall street|stock market|sell-?off|futures|treasury yields|the fed|inflation|tariffs?)\b/i;
  for (const L of Object.values(J)) for (const x of L) if (x.type === "depeche" && MKJ.test(x.titre || "")) ajoute({ titre: String(x.titre).replace(/^[A-Z0-9._-]+ : /, ""), resume: "", quand: Date.parse(x.quand), media: x.source || "", lien: x.lien || null, origine: "dépêche", rang: x.rang || 3 });
  const essai = async f => { try { NREQ++; await f(); } catch (x) {} };
  if (env.FINNHUB_KEY) await essai(async () => { const r = await fetch("https://finnhub.io/api/v1/news?category=general&token=" + env.FINNHUB_KEY); for (const x of (r.ok ? await r.json() : []) || []) ajoute({ titre: x.headline, resume: x.summary || "", quand: x.datetime * 1000, media: x.source, lien: x.url, origine: "dépêche", rang: 2 }); });
  await essai(async () => { const r = await fetch("https://news.google.com/rss/search?q=" + encodeURIComponent("stock market today Nasdaq when:1d") + "&hl=en-US&gl=US&ceid=US:en", { headers: { "User-Agent": UA } }); for (const x of lireRss(await r.text()).slice(0, 30)) ajoute({ titre: x.titre.replace(/\s+-\s+[^-]{2,60}$/, ""), resume: "", quand: x.quand, media: x.source, lien: null, origine: "dépêche", rang: 3 }); });
  const MK = /\b(neocloud|chips?|ai|stocks?|nasdaq|s&p|dow|wall street|market|futures|treasur|yields?|fed|inflation|cpi|jobs|tariff|selloff|sell-off|rally|tech)\b/i;
  // 11 déc. 2026 : les 14 places étaient prises par des chiffres macro (jusqu'aux exportations de porc) : 4 chiffres au plus, puis les dépêches
  const Mx = S.filter(x => x.origine !== "dépêche").slice(0, 4), Dp = S.filter(x => x.origine === "dépêche" && MK.test(x.titre + " " + x.resume)).sort((a, b) => b.rang <= 2 && a.rang > 2 ? 1 : 0 || Math.abs(a.quand - deb) - Math.abs(b.quand - deb)).slice(0, 14 - Mx.length);
  const L = Mx.concat(Dp);
  let lus = 0; for (const x of L) { if (lus >= 2 || !x.lien || x.origine !== "dépêche") continue; lus++; const a = await lireArticle(x.lien, MK, "", "QQQ"); if (a && a.texte) x.article = a.texte.slice(0, 1400); }
  L.sort((a, b) => a.quand - b.quand);
  const donnees = { mouvement: { indice: "Nasdaq 100", variationPct: v, sens: v > 0 ? "hausse" : "baisse", depuisLaCloturePrecedente: pqJH(t0), decrochage: deb !== t0 ? "entre " + pqJH(deb) + " et " + pqJH(fin) + " (heure de Paris)" : "progressif", derniereMesure: pqJH(tA) },
    sources: L.map((x, i) => ({ n: i + 1, heureParis: pqJH(x.quand), minutesParRapportAuDecrochage: Math.round((x.quand - deb) / 60e3), origine: x.origine, media: x.media, titre: x.titre, extrait: x.resume ? x.resume.slice(0, 600) : undefined, article: x.article })) };
  if (!L.length) return { cause: { oui: false, categorie: "inconnue", confiance: "moyenne", texte: "Aucune dépêche générale trouvée.", par: "calcul" }, appels: 0 };
  const { P, sha } = await anCompteur(env).catch(() => ({ P: { pause: {} }, sha: null })); NREQ++;
  const pause0 = JSON.stringify(P.pause || {}), log = []; let appels = 0, aCorriger = null, res = null, verif = null;
  for (let k = 0; k < 2 && !res; k++) {
    const g = await anEssayer(env, P, [], PQ_SYS_M, JSON.stringify(aCorriger ? Object.assign({ aCorriger }, donnees) : donnees), log, new Set()); appels++;
    if (!g || !g.o) break;
    const c = pqControle(g.o, L, deb, fin, Math.sign(v), /^(macro|banque_centrale|politique|geopolitique|grande_societe|taux|secteur|marche)$/);
    if (c.erreur) { aCorriger = c.erreur; log.push(g.k + " refusé : " + c.erreur + " | " + JSON.stringify(g.o).slice(0, 400)); continue; }
    const rl = await anEssayer(env, P, [g.fam], PQ_RELIRE.replace("le mouvement d'une action", "le mouvement du marché entier"), JSON.stringify({ donnees, reponse: g.o }), log, new Set()); appels++;
    if (rl && rl.o && rl.o.ok === false) { aCorriger = "relecteur : " + String(rl.o.raison || "").slice(0, 300); log.push(g.k + " " + aCorriger + " | " + String(c.cause.texte).slice(0, 300)); continue; }
    verif = { redacteur: g.k, relecteur: rl ? rl.k : null, ok: rl ? true : null }; res = c.cause;
  }
  if (JSON.stringify(P.pause || {}) !== pause0) await anEcrire(env, P, sha).catch(() => {});
  return { cause: res || { oui: false, categorie: "inconnue", confiance: "faible", texte: "Cause du mouvement du marché non confirmée.", par: "ia" }, verif, appels, log, sources: L.length };
}
async function pourquoi(env, now, opts = {}) {
  if (!env.GH_TOKEN) return { rien: "pas de jeton" };
  const offP = fDecal(now, "Europe/Paris");
  let jours = opts.jour ? [opts.jour] : [fYmd(now + offP), fYmd(now + offP - 864e5)];
  // banc d'essai : data/pourquoi/relance.json {"jours": ["2026-12-09", ...]} fait refaire les mouvements de ces jours (fichier à retirer ensuite)
  if (!opts.jour) { NREQ++; const R = await ghBrut(env, PQ_DIR + "relance.json").then(r => r.ok ? r.json() : null).catch(() => null); if (R && Array.isArray(R.jours) && R.jours.length) jours = [...new Set(R.jours.concat(jours))].slice(0, 4); }
  const mv = new Map(), J = {};
  for (const j of jours) { NREQ++; const v = await ghBrut(env, "data/journal/" + j + ".json").then(r => r.ok ? r.json() : null).catch(() => null); J[j] = (v && v.evenements) || [];
    for (const e of J[j]) if (e.type === "mouvement" && e.tickers && e.tickers[0]) { const o = mv.get(e.id); if (!o || (e.donnees.a || "") > (o.donnees.a || "")) mv.set(e.id, e); } }
  if (!mv.size) return { rien: "aucun mouvement" };
  // un fichier par séance (date de New York, prise dans l'id mvt:<titre>:<séance>)
  const seances = [...new Set([...mv.keys()].map(k => k.split(":").pop()))].sort().reverse().slice(0, 4);
  const F = {};
  for (const s of seances) { NREQ++; const { v, sha } = await lireJson(env, PQ_DIR + s + ".json").catch(() => ({ v: null })); F[s] = { v: v || { seance: s, items: {}, ia: {} }, sha, chg: false }; }
  const jourP = fYmd(now + offP);
  const cleDe = d => [Math.round(d.var), d.verdict, (d.decrochage || {}).debut || ""].join("|");
  // cause du mouvement du marché : une fois par séance (relancée si le marché a encore bougé d'un point), avant les titres
  const ia = F[seances[0]].v.ia = F[seances[0]].v.ia || {};
  if (ia.jour !== jourP) { ia.jour = jourP; ia.n = 0; }
  let fait = null;
  for (const s of seances) { const f = F[s], E = [...mv.values()].filter(e => e.id.endsWith(":" + s) && (e.donnees.marche || {}).sym === "QQQ").sort((a, b) => (b.donnees.a > a.donnees.a) - (b.donnees.a < a.donnees.a))[0];
    if (!E) continue; const d = E.donnees, v = d.marche.var, mc = f.v.marche, age = mc ? now - Date.parse(mc.a) : 1e12;
    if (Math.abs(v) < 1 || (mc && mc.cause && (mc.cause.oui || (mc.essais || 0) >= 3) && !(Math.abs(v - mc.var) >= 1 && age > 40 * 60e3 && (mc.essais || 0) < 4))) continue;
    if (mc && age < 15 * 60e3) continue;
    if (fait || !anListe(env).length || ia.n >= PQ_MAX_JOUR || NREQ > 22 || !(opts.force || now - PQ_A > 50e3)) continue;
    PQ_A = now; const X0 = (d.contexte && d.contexte.decrochage) || null, X = X0 && X0.part >= 0.6 ? X0 : null, t0 = Date.parse(d.depuis), tA = Date.parse(d.a);
    const r = await pqMarcheAnalyser(env, { t0, tA, deb: X ? Date.parse(X.debut) : t0, fin: X ? Date.parse(X.fin) : tA, v }, J, now);
    ia.n += r.appels || 0; f.v.marche = { var: v, a: new Date(now).toISOString(), essais: ((mc && mc.essais) || 0) + 1, cause: r.cause, verif: r.verif, sources: r.sources, journal: (r.log || []).slice(-6) }; f.chg = true;
    fait = { marche: v, cause: r.cause, journal: (r.log || []).slice(-6) }; }
  // étage secteur : un secteur qui bouge (fonds à 1,5 % ou plus) avec au moins un titre suivi « porté par son groupe »
  for (const s of seances) { const f = F[s]; f.v.secteurs = f.v.secteurs || {};
    const grp = {}; for (const e of mv.values()) { if (!e.id.endsWith(":" + s)) continue; const G = e.donnees.groupe; if (!G || !G.sym) continue;
      const x = grp[G.sym] = grp[G.sym] || { sym: G.sym, nom: G.nom, g: G.var, m: (e.donnees.marche || {}).var, t0: Date.parse(e.donnees.depuis), tA: Date.parse(e.donnees.a), membres: [], porte: 0 };
      x.membres.push(e.tickers[0]); if (e.donnees.verdict === "groupe") x.porte++; if (e.donnees.a > new Date(x.tA).toISOString()) { x.g = G.var; x.m = (e.donnees.marche || {}).var; x.tA = Date.parse(e.donnees.a); } }
    for (const x of Object.values(grp)) { if (!x.porte || Math.abs(x.g) < 1.5) continue; const sc = f.v.secteurs[x.sym], age = sc ? now - Date.parse(sc.a) : 1e12;
      // propre au secteur seulement s'il fait PLUS que le marché (ou l'inverse du marché) ; s'il fait moins, c'est le marché qui l'emporte
      const propre = (Math.abs(x.g) - Math.abs(x.m || 0) >= 1 && Math.sign(x.g) === Math.sign(x.m || 0)) || (Math.sign(x.g) !== Math.sign(x.m || 0) && Math.abs(x.g) >= 1.5);
      if (!propre) { if (!sc || sc.propre !== false) { f.v.secteurs[x.sym] = { nom: x.nom, var: x.g, a: new Date(now).toISOString(), propre: false, cause: null }; f.chg = true; } continue; }
      const CM = Object.values(f.v.items).filter(it => x.membres.includes(it.t) && it.cause && it.cause.oui && it.cause.par === "ia" && it.cause.categorie !== "marche" && it.cause.categorie !== "secteur")
        .map(it => ({ t: it.t, texte: it.cause.texte, preuve: it.cause.preuve, quand: it.cause.source ? Date.parse(it.cause.source.quand) : null, lien: it.cause.source && it.cause.source.lien }));
      const nouv = sc && sc.cause && !sc.cause.oui && CM.length > (sc.nbCausesMembres || 0);
      if (sc && sc.cause && !nouv && (sc.cause.oui || (sc.essais || 0) >= 3) && !(Math.abs(x.g - sc.var) >= 1.5 && age > 40 * 60e3 && (sc.essais || 0) < 4)) continue;
      if (sc && sc.cause && age < 15 * 60e3) continue;
      if (fait || !anListe(env).length || ia.n >= PQ_MAX_JOUR || NREQ > 22 || !(opts.force || now - PQ_A > 50e3)) continue;
      PQ_A = now; const mc = f.v.marche;
      const meneurs = [...mv.values()].filter(e => e.id.endsWith(":" + s) && x.membres.includes(e.tickers[0])).sort((a, b) => Math.abs(b.donnees.var) - Math.abs(a.donnees.var)).map(e => e.tickers[0]);
      const r = await pqSecteurAnalyser(env, Object.assign({}, x, { causeMarche: mc && mc.cause && mc.cause.oui ? mc.cause.texte : null, causesMembres: CM, meneurs }), J, now);
      ia.n += r.appels || 0; f.v.secteurs[x.sym] = { nom: x.nom, var: x.g, a: new Date(now).toISOString(), propre: true, nbCausesMembres: CM.length, essais: ((sc && sc.essais) || 0) + 1, cause: r.cause, verif: r.verif, sources: r.sources, journal: (r.log || []).slice(-6), diag: r.diag }; f.chg = true;
      fait = { secteur: x.sym, cause: r.cause }; } }
  const aFaire = [];
  for (const e of mv.values()) {
    const s = e.id.split(":").pop(), f = F[s]; if (!f) continue;
    const d = e.donnees || {}, it = f.v.items[e.id], cle = cleDe(d);
    const scG = d.groupe && (f.v.secteurs || {})[d.groupe.sym];
    if (it && (it.mesure || {}).a === d.a && !(d.verdict === "marche" && ((it.cause || {}).mcA || null) !== ((f.v.marche || {}).a || null)) && !(d.verdict === "groupe" && ((it.cause || {}).scA || null) !== ((scG || {}).a || null))) continue;
    const base = { t: e.tickers[0], seance: s, mesure: { var: d.var, anormal: d.anormal, habituel: d.habituel, multiple: d.multiple, verdict: d.verdict, resiste: !!d.resiste, marche: d.marche, groupe: d.groupe ? { sym: d.groupe.sym, nom: d.groupe.nom, var: d.groupe.var } : null, decrochage: d.decrochage, depuis: d.depuis, a: d.a, ref: d.ref, dernier: d.dernier } };
    if (d.verdict === "marche") {
      const c = pqMarche(e, f.v.marche), n = Object.assign(it || {}, base, { cle, a: new Date(now).toISOString() });
      const der = (n.historique || []).slice(-1)[0];
      n.cause = c; if (!der || der.categorie !== "marche") { n.historique = (n.historique || []).concat([{ a: n.a, var: d.var, categorie: c.categorie, confiance: c.confiance, texte: c.texte }]).slice(-8); n.premiere = n.premiere || n.historique[0]; }
      f.v.items[e.id] = n; f.chg = true; continue;
    }
    if (d.verdict === "groupe" && scG) {
      const c = pqSecteur(e, scG, f.v.marche), n = Object.assign(it || {}, base, { cle, a: new Date(now).toISOString() });
      n.cause = c; const der = (n.historique || []).slice(-1)[0]; if (!der || der.texte !== c.texte) { n.historique = (n.historique || []).concat([{ a: n.a, var: d.var, categorie: c.categorie, confiance: c.confiance, texte: c.texte }]).slice(-8); n.premiere = n.premiere || n.historique[0]; }
      f.v.items[e.id] = n; f.chg = true; continue;
    }
    // analyse IA : nouveau mouvement, ou mouvement qui a changé (décrochage, 2 points de plus), ou cause encore inconnue (nouvelles plus tardives)
    const age = it && it.a ? now - Date.parse(it.a) : 1e12, ess = (it && it.essais) || 0;
    const refaire = !it || (!it.cause && ess < 3 && age > 15 * 60e3) || (it.cause && ess < 4 && age > 40 * 60e3 && (it.cle !== cle || Math.abs((it.mesure || {}).var - d.var) >= 2 || (it.cause.categorie === "inconnue" && age > 60 * 60e3)));
    if (!refaire) { f.v.items[e.id] = Object.assign(it, { mesure: base.mesure }); f.chg = true; continue; }
    aFaire.push({ e, s, it, base, cle, prio: Math.abs(d.anormal || 0) + (it ? 0 : 5) });
  }
  aFaire.sort((a, b) => b.prio - a.prio);
  if (!fait && aFaire.length && anListe(env).length && ia.n < PQ_MAX_JOUR && NREQ < 26 && (opts.force || now - PQ_A > 50e3)) {
    PQ_A = now;
    const x = aFaire[0];
    const fx = F[x.s].v, G = x.e.donnees.groupe, scx = G && (fx.secteurs || {})[G.sym];
    const r = await pqAnalyser(env, x.e, J, mv, now, { marche: fx.marche && fx.marche.cause && fx.marche.cause.oui ? fx.marche.cause.texte : null, secteur: scx && scx.cause && scx.cause.oui ? scx.cause.texte : null });
    ia.n += r.appels || 0;
    const it = Object.assign(x.it || {}, x.base, { cle: x.cle, a: new Date(now).toISOString(), essais: ((x.it && x.it.essais) || 0) + 1 });
    if (r.cause) {
      it.cause = r.cause; it.sources = r.sources; it.verif = r.verif;
      it.historique = (it.historique || []).concat([{ a: it.a, var: x.e.donnees.var, categorie: r.cause.categorie, confiance: r.cause.confiance, texte: r.cause.texte, source: r.cause.source ? r.cause.source.titre : null }]).slice(-8);
      it.premiere = it.premiere || it.historique[0];
    } else it.erreur = r.erreur || "échec";
    if (r.diag) it.diag = r.diag;
    F[x.s].v.items[x.e.id] = it; F[x.s].chg = true; fait = { t: x.e.tickers[0], cause: r.cause, erreur: r.erreur, journal: (r.log || []).slice(-6) };
  }
  // le soir : raison donnée par le bilan Claude du brief, gardée à côté pour la comparaison à 30 jours
  if (now - PQ_BRIEF_A > 30 * 60e3 && NREQ < 40) { PQ_BRIEF_A = now;
    try { NREQ++; const { v: L } = await lireJson(env, "data/briefs/latest.json"); const S = L && L.hier; const f = S && F[S.date];
      if (f) for (const m of S.mouvements || []) for (const [id, it] of Object.entries(f.v.items)) if (it.t === m.t && (!it.brief || it.brief.pourquoi !== m.pourquoi)) { it.brief = { pourquoi: m.pourquoi, var: m.var }; f.chg = true; } } catch (x) {} }
  if (opts.ecrire !== false) for (const s of seances) { const f = F[s]; if (!f.chg) continue; f.v.maj = new Date(now).toISOString(); NREQ++;
    await gh(env, PQ_DIR + s + ".json", { method: "PUT", body: JSON.stringify({ message: "Pourquoi ça bouge : " + s, content: b64e(JSON.stringify(f.v) + "\n"), sha: f.sha }) }); }
  return { mouvements: mv.size, enAttente: aFaire.length, fait, ia: ia.n };
}
// ---------- Pourquoi ça bouge, v2 (11 déc. 2026, reconstruit de zéro à la demande de tHIBS) ----------
// Chaîne en 5 étapes, comme l'Agenda : 1) sélection (mouvements du veilleur) ; 2) collecte large : TradingView (titres puis texte des
// dépêches), Yahoo, Finnhub, Nasdaq, Google, presse du pays, dépôts et communiqués du journal, et l'ambiance (StockTwits, Reddit) ;
// 3) TRI par une IA gratuite : chaque news est classée une par une (liée à la société ou non, fait daté ou opinion, avant ou après le
// mouvement, peut-elle l'expliquer) : on n'explique jamais un mouvement par tout ce qui s'est dit sur la société ; 4) SYNTHÈSE par une
// autre IA, à partir des seules news retenues lues en entier : causes probables classées, chacune avec sa preuve copiée et sa part du
// mouvement (marché, secteur, propre) ; 5) CONTRÔLE : le serveur vérifie chaque preuve mot à mot et l'heure, une IA d'une 3e famille relit
// cause par cause ; une cause non prouvée est retirée, et sans cause solide on dit « cause inconnue ». Tout est journalisé (data/pourquoi).
const TV_EXCH = {};
const tvH = { "User-Agent": UA, Accept: "application/json", Origin: "https://www.tradingview.com", Referer: "https://www.tradingview.com/" };
async function tvSymbole(t, nom) {
  if (TV_EXCH[t] !== undefined) return TV_EXCH[t];
  const base = t.split(".")[0].replace(/-/g, ".");
  const suf = { PA: "EURONEXT", AS: "EURONEXT", BR: "EURONEXT", DE: "XETR", L: "LSE", SW: "SIX", MI: "MIL", MC: "BME", CO: "OMXCOP", ST: "OMXSTO", HE: "OMXHEX" }[(t.split(".")[1] || "")];
  let r = null;
  try { NREQ++; const x = await fetch("https://symbol-search.tradingview.com/symbol_search/v3/?text=" + encodeURIComponent(base) + "&hl=0&exchange=" + (suf || "") + "&lang=en&search_type=" + (SEC_EN[t] ? "funds" : "stocks") + "&domain=production", { headers: tvH });
    const j = x.ok ? await x.json() : null; const L = ((j && j.symbols) || []).map(s => ({ s: String(s.symbol).replace(/<\/?em>/g, ""), e: s.exchange || s.source_id, ty: s.type }));
    const m = L.find(s => s.s === base && (!suf || s.e === suf)) || L.find(s => s.s === base); if (m && m.e) r = m.e + ":" + m.s; } catch (x) {}
  if (!r && !suf) r = (SEC_EN[t] ? "AMEX:" : "NASDAQ:") + base;
  TV_EXCH[t] = r; return r;
}
const tvTexte = n => { if (!n) return ""; if (typeof n === "string") return n; if (Array.isArray(n)) return n.map(tvTexte).join(""); const c = n.children ? tvTexte(n.children) : ""; return (n.type === "p" || n.type === "paragraph" ? c + "\n" : c) || (n.params && n.params.text) || ""; };
async function tvNews(t, nom) {
  const sym = await tvSymbole(t, nom); if (!sym) return { items: [], err: "symbole TradingView introuvable" };
  try { NREQ++; const r = await fetch("https://news-headlines.tradingview.com/v2/view/headlines/symbol?client=web&lang=en&section=&streaming=false&symbol=" + encodeURIComponent(sym), { headers: tvH });
    if (!r.ok) return { items: [], err: "HTTP " + r.status, sym };
    const j = await r.json(); const L = j.items || j || [];
    return { sym, items: (Array.isArray(L) ? L : []).map(x => ({ titre: x.title, quand: (x.published || 0) > 1e12 ? x.published : (x.published || 0) * 1000, media: x.provider || x.source || "TradingView", tvId: x.id, lien: x.storyPath ? "https://www.tradingview.com" + x.storyPath : x.link || null, autres: (x.relatedSymbols || []).length })) };
  } catch (x) { return { items: [], err: String(x).slice(0, 80), sym }; }
}
async function tvStory(id) {
  try { NREQ++; const r = await fetch("https://news-headlines.tradingview.com/v3/story?id=" + encodeURIComponent(id) + "&lang=en", { headers: tvH }); if (!r.ok) return "";
    const j = await r.json(); return (tvTexte(j.astDescription) || j.shortDescription || "").replace(/\s+\n/g, "\n").trim().slice(0, 2500); } catch (x) { return ""; }
}
// Ambiance des réseaux gratuits pour un titre (StockTwits + Bluesky cashtag). 19 déc. 2026 (choix de tHIBS : pas d'API X payante) :
// en plus des messages, on récupère les LIENS que les gens partagent (articles de presse, communiqués) : ce sont des pistes que le trieur
// juge comme toute dépêche. Un message ou un lien de réseau ne prouve jamais rien seul.
async function ambiance(t) {
  const out = [], liens = [], sym = t.split(".")[0];
  const lien = (u, titre, quand, media) => { if (/^https?:\/\//.test(u || "") && !/stocktwits\.com|bsky\.app|twitter\.com|x\.com/i.test(u) && !liens.some(l => l.lien === u)) liens.push({ lien: u, titre: String(titre || "").slice(0, 200), quand, media: media || (u.match(/^https?:\/\/(?:www\.)?([^\/]+)/) || [])[1] }); };
  try { NREQ++; const r = await fetch("https://api.stocktwits.com/api/2/streams/symbol/" + encodeURIComponent(sym) + ".json", { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (r.ok) for (const x of ((await r.json()).messages || []).slice(0, 30)) { const q = Date.parse(x.created_at); out.push({ texte: String(x.body || "").slice(0, 200), quand: q, reseau: "StockTwits" });
      for (const l of x.links || []) lien(l.url, l.title || l.description, q, l.source); } } catch (x) {}
  try { NREQ++; const r = await fetch("https://public.api.bsky.app/xrpc/app.bsky.feed.searchPosts?q=" + encodeURIComponent("$" + sym) + "&sort=latest&limit=25", { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (r.ok) for (const x of (await r.json()).posts || []) { const rec = x.record || {}, q = Date.parse(rec.createdAt || x.indexedAt); if (!/\$/.test(rec.text || "")) continue; out.push({ texte: String(rec.text || "").slice(0, 200), quand: q, reseau: "Bluesky" });
      const ex = (x.embed || {}).external; if (ex) lien(ex.uri, ex.title, q); } } catch (x) {}
  out.liens = liens;
  return out;
}
const PQ_TRI = "Tu tries des informations pour TRADY. Une action a bougé (données : mouvement : variation, part du marché et du secteur, heure du décrochage) et tu reçois une liste de publications numérotées sur elle (titre, extrait, heure, minutes par rapport au début du décrochage : négatif = avant). " +
  "Pour CHAQUE publication, décide seule et sans te laisser influencer par les autres : " +
  "lien : direct (la société en est le sujet), secteur (son secteur ou un concurrent, client, fournisseur qui la touche), marche (marché entier, macro), aucun (cite la société en passant, liste, autre société) ; " +
  "nature : fait (annonce datée, chiffre, décision, action d'analyste, contrat, dépôt officiel), recit (décrit la hausse ou la baisse et donne une raison), opinion (avis, conseil, performances passées, prévision personnelle, comparaison) ; " +
  "explique : oui seulement si c'est un fait (ou un récit qui rapporte un fait) publié avant ou pendant le mouvement, dans le bon sens, assez gros pour peser ; peut_etre si plausible mais faible ou incertain ; non sinon. " +
  "Une opinion, un article sur le passé ou une publication sans lien n'explique jamais rien. Réponds uniquement par un objet JSON {\"tri\": [{\"n\": numéro, \"lien\": \"direct|secteur|marche|aucun\", \"nature\": \"fait|recit|opinion\", \"explique\": \"oui|peut_etre|non\", \"pourquoi\": \"8 à 20 mots\"}]} avec une entrée par publication.";
const PQ_SYNTH = "Tu es l'analyste de TRADY, l'outil d'un investisseur particulier débutant. Une action a bougé (données : mouvement) ; tu reçois les publications RETENUES après un tri sévère (titre, extrait, parfois le texte complet, heure, minutes par rapport au décrochage) et le contexte du marché et du secteur. " +
  "Explique précisément ce qui a fait bouger le titre AUJOURD'HUI. Méthode (entonnoir) : 1) commence par la part du marché et du secteur (données chiffrées fournies) ; si causeDejaEtablieDuMarche ou causeDejaEtablieDuSecteur sont fournies, reprends-les en une demi-phrase pour cette part, sans les recompter comme causes propres ; 2) puis les causes propres, de la plus importante à la moins importante, chacune appuyée par une publication ; 3) une cause doit être un fait daté, dans le bon sens, publié avant ou pendant le mouvement (ou rapporté après coup comme raison par un article : apresCoup vrai), et sa taille doit coller au mouvement ; " +
  "4) n'empile pas tout ce qui s'est dit sur la société : deux causes au plus, seulement celles qui pèsent ; 5) si aucune publication retenue ne l'explique vraiment, dis-le (causes vide). N'invente rien hors des publications. " +
  "Réponds uniquement par un objet JSON {\"resume\": \"une ou deux phrases en français (320 caractères au plus) qui disent ce qui s'est passé, comme à un ami qui débarque : le fait, et pourquoi il fait bouger le titre ; ou franchement que la cause n'est pas établie\", " +
  "\"causes\": [{\"texte\": \"une phrase en français\", \"categorie\": \"resultats|prevision|analyste|annonce|financement|dirigeant|autorite|justice|client_concurrent|secteur|marche\", \"poids\": \"principale|secondaire\", \"source\": numéro, \"preuve\": \"passage COPIÉ À L'IDENTIQUE de cette publication (20 à 200 caractères)\", \"apresCoup\": true ou false}], " +
  "\"confiance\": \"forte|moyenne|faible\", \"aRetenir\": \"une phrase utile au débutant : ce que ce type de cause dit pour la suite (sans conseil d'achat ni de vente)\"}. Pas de tiret, pas de nom de média, pas de conseil.";
const PQ_RELIRE2 = "Tu relis, cause par cause, l'explication qu'un autre modèle a donnée au mouvement d'une action (champ reponse), à partir des publications retenues (champ donnees). Pour chaque cause : la publication citée énonce-t-elle bien ce fait ? ce fait concerne-t-il la société ou son secteur ? va-t-il dans le sens du mouvement, avec une taille plausible ? est-il paru avant ou pendant le mouvement, ou rapporté après coup comme raison ? " +
  "Vérifie aussi que le résumé n'affirme rien qui ne soit dans les causes acceptées. Réponds uniquement par un objet JSON {\"causes\": [{\"i\": indice de la cause à partir de 0, \"ok\": true ou false, \"raison\": \"si refus, le point précis\"}], \"resumeOk\": true ou false, \"raisonResume\": \"si refus\"}.";
async function pqAnalyser(env, e, J, mv, now, etages = {}) {
  const d = e.donnees || {}, t = e.tickers[0], t0 = Date.parse(d.depuis), tA = Date.parse(d.a);
  const D = d.decrochage || {}, deb = D.debut ? Date.parse(D.debut) : t0, fin = D.fin ? Date.parse(D.fin) : tA;
  const sg = Math.sign(d.anormal && d.verdict !== "marche" ? d.anormal : d.var);
  let nom = d.nom ? nomCourt(d.nom) : "";
  const log = [], diag = {};
  // 2. collecte
  const S = [], vu = new Set();
  const ajoute = x => { if (!x.titre || !isFinite(x.quand)) return; const k = pqNorm(x.titre).replace(/[^a-z0-9]/g, "").slice(0, 60); if (!k || vu.has(k)) return; if (!(x.quand >= t0 - 3 * 36e5 && x.quand <= tA + 15 * 60e3)) return; vu.add(k); S.push(x); };
  for (const L of Object.values(J)) for (const x of L) {
    if (!(x.tickers || []).includes(t) || ["mouvement", "initie", "chiffre_macro", "banque_centrale"].includes(x.type)) continue;
    const dd = x.donnees || {}; if (dd.routine) continue;
    ajoute({ titre: String(x.titre || "").replace(/^[A-Z0-9._-]+ : /, ""), resume: String(dd.communique || dd.extrait || dd.resume || "").slice(0, 1500), quand: Date.parse(x.quand), media: x.source || "", lien: x.lien || null,
      origine: x.type === "depeche" ? "dépêche" : x.type === "communique" ? "communiqué de la société" : x.type === "resultats" ? "résultats" : "dépôt officiel de la société" });
  }
  const tv = await tvNews(t, nom); diag.tradingview = tv.err ? tv.err : (tv.items.length + " news (" + tv.sym + "), la plus récente " + (tv.items.length ? new Date(Math.max(...tv.items.map(x => x.quand || 0))).toISOString().slice(0, 16) : "aucune"));
  for (const x of tv.items) ajoute(Object.assign(x, { resume: "", origine: "dépêche" }));
  const o = { nom: nom || undefined, sansReseaux: true };
  try { for (const x of await depeches(env, t, t0 - 3 * 36e5, o)) ajoute({ titre: x.titre, resume: x.resume || "", quand: x.quand, media: x.source || "", lien: x.lien, origine: "dépêche" }); } catch (x) {}
  diag.autres = o.sources;
  if (!nom && o.nom) nom = o.nom;
  if (nom) { const lg = /\.(PA|BR)$/.test(t) || /S\.?A\.?$/.test(d.nom || "") ? ["fr", "FR"] : /\.DE$/.test(t) || /\b(AG|SE)$/.test(d.nom || "") ? ["de", "DE"] : /\.AS$/.test(t) || /N\.?V\.?$/.test(d.nom || "") ? ["nl", "NL"] : null;
    if (lg) try { NREQ++; const r = await fetch("https://news.google.com/rss/search?q=" + encodeURIComponent('"' + nom + '" when:2d') + "&hl=" + lg[0] + "&gl=" + lg[1] + "&ceid=" + lg[1] + ":" + lg[0], { headers: { "User-Agent": UA } });
      for (const x of lireRss(await r.text()).slice(0, 20)) ajoute({ titre: x.titre.replace(/\s+-\s+[^-]{2,60}$/, ""), resume: "", quand: x.quand, media: x.source, lien: null, origine: "dépêche" }); } catch (x) {} }
  const amb = await ambiance(t);
  for (const l of (amb.liens || []).slice(0, 8)) ajoute({ titre: l.titre || l.media || "lien partagé", resume: "", quand: l.quand, media: (l.media || "") + " (lien partagé sur les réseaux)", lien: l.lien, origine: "dépêche" });
  const pairs = [...mv.values()].filter(m => m.tickers[0] !== t && m.id.split(":").pop() === e.id.split(":").pop() && ((m.donnees.groupe || {}).sym && (m.donnees.groupe || {}).sym === (d.groupe || {}).sym) && Math.sign(m.donnees.var) === Math.sign(d.var))
    .map(m => ({ titre: m.tickers[0], variationPct: m.donnees.var })).slice(0, 6);
  const mouvement = { societe: t + (nom ? " (" + nom + ")" : ""), variationPct: d.var, sens: d.var > 0 ? "hausse" : "baisse", marche: { nom: (d.marche || {}).nom, variationPct: (d.marche || {}).var, partExpliqueeParLeMarchePct: Math.round((d.var - d.anormal) * 10) / 10 },
    ecartPropreFaceAuMarchePoints: d.anormal, ecartHabituelUnJourOrdinaire: d.habituel, groupe: d.groupe ? { nom: d.groupe.nom, variationPct: d.groupe.var, ecartFaceAuGroupe: d.groupe.anormal } : null, titresSemblablesQuiBougentAussi: pairs,
    depuisLaCloturePrecedente: pqJH(t0), decrochage: D.debut ? (D.ferme ? "Bourse fermée, entre " + pqJH(deb) + " et " + pqJH(fin) : "entre " + pqJH(deb) + " et " + pqH(fin)) + " (heure de Paris)" : "progressif", derniereMesure: pqJH(tA),
    causeDejaEtablieDuMarche: etages.marche || undefined, causeDejaEtablieDuSecteur: etages.secteur || undefined };
  // pré-tri sans IA : récence et doublons seulement (le tri du fond est fait par l'IA, publication par publication)
  S.sort((a, b) => Math.abs(a.quand - deb) - Math.abs(b.quand - deb));
  const L = S.slice(0, 30).sort((a, b) => a.quand - b.quand);
  diag.collecte = S.length;
  const fiche = (x, i, long) => ({ n: i + 1, heureParis: pqJH(x.quand), minutesParRapportAuDecrochage: Math.round((x.quand - deb) / 60e3), origine: x.origine, media: x.media, titre: x.titre, extrait: x.resume ? x.resume.slice(0, long ? 900 : 300) : undefined, texte: long && x.article ? x.article : undefined });
  const res0 = (texte, extra) => Object.assign({ cause: { oui: false, categorie: "inconnue", confiance: "moyenne", texte, causes: [], par: "calcul" }, sources: L.map(srcDe(deb)), diag, log, appels: 0 }, extra || {});
  if (!L.length) return res0("Aucune publication sur " + t + " depuis la clôture précédente" + (pairs.length ? " ; des titres semblables (" + pairs.map(p => p.titre).join(", ") + ") bougent aussi : la cause est sans doute commune à son secteur." : "."));
  const { P, sha } = await anCompteur(env).catch(() => ({ P: { pause: {} }, sha: null })); NREQ++;
  const pause0 = JSON.stringify(P.pause || {}); let appels = 0;
  try {
    // 3. tri
    const g1 = await anEssayer(env, P, [], PQ_TRI, JSON.stringify({ mouvement, publications: L.map((x, i) => fiche(x, i, false)) }), log, new Set()); appels++;
    if (!g1 || !g1.o || !Array.isArray(g1.o.tri)) return { erreur: "tri : aucune IA gratuite n'a répondu", appels, log, diag };
    for (const r of g1.o.tri) { const x = L[(Number(r.n) || 0) - 1]; if (x) x.tri = { lien: r.lien, nature: r.nature, explique: r.explique, pourquoi: String(r.pourquoi || "").slice(0, 160) }; }
    const R = L.filter(x => x.tri && x.tri.lien !== "aucun" && x.tri.nature !== "opinion" && (x.tri.explique === "oui" || x.tri.explique === "peut_etre") && !PQ_OPINION.test(x.titre));
    R.sort((a, b) => (b.tri.explique === "oui") - (a.tri.explique === "oui") || (b.tri.lien === "direct") - (a.tri.lien === "direct") || Math.abs(a.quand - deb) - Math.abs(b.quand - deb));
    const K = R.slice(0, 8);
    diag.tri = { total: L.length, retenues: R.length, modele: g1.k };
    if (!K.length) return Object.assign(res0("Aucune des " + L.length + " publications sur " + t + " n'explique ce mouvement : ce sont des opinions, des articles sans lien ou des nouvelles parues après coup." + (pairs.length ? " Des titres semblables (" + pairs.map(p => p.titre).join(", ") + ") bougent aussi : la cause est sans doute commune à son secteur." : "")), { appels, verif: { tri: g1.k } });
    // lecture en entier des 4 premières retenues
    let lus = 0; for (const x of K) { if (lus >= 4 || NREQ > 38) break; if (x.resume && x.resume.length > 600) continue; lus++;
      const txt = x.tvId ? await tvStory(x.tvId) : x.lien && x.origine === "dépêche" ? ((await lireArticle(x.lien, null, nom, t)) || {}).texte : ""; if (txt) x.article = txt.slice(0, 2000); }
    // 4. synthèse (autre famille que le trieur si possible)
    const donnees = { mouvement, publicationsRetenues: K.map((x, i) => fiche(x, i, true)), ambianceReseaux: amb.filter(a => a.quand >= t0).slice(0, 6).map(a => a.texte) };
    let g2 = await anEssayer(env, P, [g1.fam], PQ_SYNTH, JSON.stringify(donnees), log, new Set()); appels++;
    if (!g2 || !g2.o) { g2 = await anEssayer(env, P, [], PQ_SYNTH, JSON.stringify(donnees), log, new Set()); appels++; }
    if (!g2 || !g2.o) return { erreur: "synthèse : aucune IA gratuite n'a répondu", appels, log, diag };
    // 5. contrôle serveur : preuve mot à mot, sens, heure
    const so = g2.o, ok = [];
    for (const [i, c] of (Array.isArray(so.causes) ? so.causes : []).slice(0, 3).entries()) {
      const x = K[(Number(c.source) || 0) - 1]; if (!x) { log.push("cause " + i + " : source invalide"); continue; }
      const p = pqNorm(c.preuve), T = pqNorm(x.titre + " \n " + (x.resume || "") + " \n " + (x.article || ""));
      if (p.length < 15 || !T.includes(p)) { log.push("cause " + i + " : preuve absente du texte"); continue; }
      const apres = x.quand > fin + 15 * 60e3;
      ok.push({ i, texte: String(c.texte || "").replace(/\s*[—–]\s*/g, ", ").slice(0, 300), categorie: c.categorie, poids: c.poids === "principale" ? "principale" : "secondaire", preuve: String(c.preuve).slice(0, 220), apresCoup: !!(c.apresCoup || apres), source: srcDe(deb)(x) });
    }
    // relecture cause par cause par une 3e famille
    let verif = { tri: g1.k, synthese: g2.k };
    if (ok.length) {
      const g3 = await anEssayer(env, P, [g1.fam, g2.fam], PQ_RELIRE2, JSON.stringify({ donnees, reponse: { resume: so.resume, causes: ok.map(c => ({ texte: c.texte, source: K.indexOf(K.find(x => x.titre === c.source.titre)) + 1, preuve: c.preuve, apresCoup: c.apresCoup })) } }), log, new Set()); appels++;
      if (g3 && g3.o && Array.isArray(g3.o.causes)) { verif.relecteur = g3.k; const refus = new Map(g3.o.causes.filter(r => r.ok === false).map(r => [Number(r.i), String(r.raison || "").slice(0, 200)]));
        for (const [k, c] of [...ok.entries()].reverse()) if (refus.has(k)) { log.push("relecteur refuse la cause " + k + " : " + refus.get(k)); verif.refusees = (verif.refusees || []).concat([{ texte: c.texte, raison: refus.get(k) }]); ok.splice(k, 1); }
        if (g3.o.resumeOk === false) verif.resumeRefuse = String(g3.o.raisonResume || "").slice(0, 200); }
    }
    let resume = String(so.resume || "").replace(/\s*[—–]\s*/g, ", ").replace(/\s+/g, " ").trim();
    if (!ok.length) resume = "Cause non établie : aucune des " + L.length + " publications sur " + t + " ne l'explique de façon vérifiable." + (pairs.length ? " Des titres semblables (" + pairs.map(p => p.titre).join(", ") + ") bougent aussi." : "");
    else if (verif.resumeRefuse || (verif.refusees || []).length) resume = ok.map(c => c.texte).join(" ");
    let conf = /^(forte|moyenne|faible)$/.test(so.confiance) ? so.confiance : "moyenne";
    if (ok.length && ok.every(c => c.apresCoup) && conf === "forte") conf = "moyenne";
    if (!ok.length) conf = "moyenne";
    const princ = ok.find(c => c.poids === "principale") || ok[0];
    const cause = { oui: !!ok.length, categorie: princ ? princ.categorie : "inconnue", confiance: conf, texte: resume.slice(0, 420), causes: ok, source: princ && princ.source, preuve: princ && princ.preuve, apresCoup: princ ? princ.apresCoup : false,
      aRetenir: String(so.aRetenir || "").replace(/\s*[—–]\s*/g, ", ").slice(0, 260), par: "ia" };
    return { cause, sources: L.map(srcDe(deb)), verif, log, appels, diag };
  } finally { if (JSON.stringify(P.pause || {}) !== pause0) await anEcrire(env, P, sha).catch(() => {}); }
}
const srcDe = deb => x => ({ titre: x.titre, quand: new Date(x.quand).toISOString(), media: x.media, lien: x.lien, origine: x.origine, minutes: Math.round((x.quand - deb) / 60e3), lu: !!x.article, tri: x.tri || null });
function pqControle(o, L, deb, fin, sg, cats = /^(resultats|prevision|analyste|annonce|financement|dirigeant|autorite|justice|client_concurrent|secteur|marche|inconnue)$/) {
  const oui = o.cause === "oui";
  let texte = String(o.texte || "").replace(/\s*[—–]\s*/g, ", ").replace(/\s+/g, " ").trim();
  if (texte.length < 30 || texte.length > 420) return { erreur: "texte trop court ou trop long (" + texte.length + " caractères, 30 à 300 attendus)" };
  if (!/^(forte|moyenne|faible)$/.test(o.confiance)) return { erreur: "confiance absente" };
  if (!oui) return { cause: { oui: false, categorie: "inconnue", confiance: o.confiance, texte, ecartees: String(o.ecartees || "").slice(0, 300), par: "ia" } };
  const x = L[(Number(o.source) || 0) - 1];
  if (!x) return { erreur: "numéro de source absent ou invalide" };
  const p = pqNorm(o.preuve), T = pqNorm(x.titre + " \n " + (x.resume || "") + " \n " + (x.article || ""));
  if (p.length < 15 || !T.includes(p)) return { erreur: "la preuve n'est pas copiée mot à mot de la source " + o.source };
  const sn = o.sensNouvelle === "bonne" ? 1 : o.sensNouvelle === "mauvaise" ? -1 : 0;
  if (sn && sg && sn === -sg) return { erreur: "nouvelle de sens contraire au mouvement (" + o.sensNouvelle + " pour une " + (sg > 0 ? "hausse" : "baisse") + ")" };
  if (!cats.test(o.categorie) || o.categorie === "inconnue") return { erreur: "catégorie invalide pour une cause trouvée" };
  if (PQ_OPINION.test(x.titre) && !o.apresCoup) return { erreur: "la source retenue est un article d'opinion" };
  // heure : paru plus de 15 min après la fin du décrochage = rapporté après coup ; la confiance ne peut pas être forte
  const apres = x.quand > fin + 15 * 60e3, avantFenetre = x.quand < deb - 18 * 36e5;
  let conf = o.confiance; if ((apres || o.apresCoup) && conf === "forte") conf = "moyenne"; if (avantFenetre) conf = "faible";
  const src = y => ({ titre: y.titre, lien: y.lien, media: y.media, quand: new Date(y.quand).toISOString(), origine: y.origine, minutes: Math.round((y.quand - deb) / 60e3) });
  return { cause: { oui: true, categorie: o.categorie, confiance: conf, sens: o.sensNouvelle, apresCoup: !!(apres || o.apresCoup), texte, preuve: String(o.preuve).slice(0, 220), source: src(x),
    autres: (o.autres || []).map(n => L[Number(n) - 1]).filter(y => y && y !== x).slice(0, 3).map(src), ecartees: String(o.ecartees || "").slice(0, 300), par: "ia" } };
}

// ---------- Veille événements (chantier 6 de la feuille de route) ----------
// Chaque soir de Bourse, après la clôture de New York (16h15 heure de New York, 22h15 heure de Paris), par petites bouchées
// d'une vingtaine de requêtes par minute (sous la limite gratuite de 50, les alertes gardent le reste) :
//  1. cal   : résultats publiés (Finnhub calendar/earnings, une requête pour tout le marché) : BPA publié, attendu, surprise ;
//  2. prix  : réaction du cours sur les 2 séances de la publication, puis dérive depuis, comparées à QQQ (Yahoo, 20 titres par requête) ;
//  3. ins   : transactions d'initiés déclarées à la SEC (formulaire 4, lu chez Finnhub) : achats sur le marché (code P) et cessions ;
//  4. news  : dépêches du jour des titres de la watchlist (Finnhub), nombre comparé aux jours précédents, tonalité ;
//  5. ia    : tonalité et traduction française des titres de dépêches par Gemini (gratuit, un seul appel par soir), sinon lexique.
// Résultat dans data/meta/veille.json, lu par l'appli (fil Aujourd'hui, carte Veille, fiche Analyse) et par le scanner du soir.
const VEILLE = "data/meta/veille.json";
const V_BUDGET = 20;
function ghBrut(env, P) {
  return fetch(`https://api.github.com/repos/${env.GH_REPO || "thibaultgalzox-alt/le_desk_data"}/contents/${P}`,
    { headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github.raw+json", "User-Agent": "le-desk-agenda" } });
}
const vJ = (s, n) => new Date(Date.parse(s + "T12:00:00Z") + n * 864e5).toISOString().slice(0, 10);
const r1 = x => x == null || !isFinite(x) ? null : Math.round(x * 10) / 10;
function seanceUS(now) {
  const s = nyJour(now - 16.25 * 3600e3), wd = new Date(s + "T12:00:00Z").getUTCDay();
  return wd === 0 || wd === 6 ? null : s;
}
function horsSeanceUS(now) {
  const [h, m] = new Date(now).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour12: false }).split(":").map(Number);
  const x = h * 60 + m; return x >= 16 * 60 + 15 || x < 9 * 60;
}
async function finnhub(env, chemin) {
  NREQ++;
  const r = await fetch("https://finnhub.io/api/v1/" + chemin + (chemin.includes("?") ? "&" : "?") + "token=" + env.FINNHUB_KEY);
  if (!r.ok) { const e = new Error("Finnhub " + r.status); e.status = r.status; throw e; }
  return r.json();
}
async function veille(env, now, opts = {}) {
  let jour = opts.jour || seanceUS(now);
  for (let k = 1; !jour && opts.force && k < 4; k++) jour = seanceUS(now - k * 864e5);
  if (!opts.force && (!jour || !horsSeanceUS(now))) return { saute: "heures de Bourse ou week-end" };
  if (!env.GH_TOKEN) return { saute: "pas de jeton GitHub" };
  NREQ++;
  const { v, sha } = await lireJson(env, VEILLE);
  const V = v || {}, E = V.etat = V.etat || {};
  if (!opts.force && E.jour === jour && E.etape === "fini") return { saute: "déjà fait pour la séance du " + jour };
  const log = [];
  if (E.jour !== jour) await veilleNouveauJour(env, V, jour, log);
  const max = NREQ + (opts.budget || V_BUDGET), t0 = Date.now();
  for (let tours = 0; tours < 8 && E.etape !== "fini" && NREQ < max - 1 && Date.now() - t0 < 30000; tours++) {
    const et = E.etape;
    try { await VETAPES[et](env, V, jour, now, max, log); if (et === "ia") break; }
    catch (x) { log.push(E.etape + " : " + String(x)); E.erreurs = E.erreurs || {}; E.erreurs[E.etape] = String(x).slice(0, 160); E.etape = VSUITE[E.etape]; }
  }
  V.maj = new Date(now).toISOString();
  if (opts.ecrire === false) return { etape: E.etape, log, apercu: V };
  NREQ++;
  const w = await gh(env, VEILLE, { method: "PUT", body: JSON.stringify({ message: "Veille : " + jour + " " + E.etape, content: b64e(JSON.stringify(V) + "\n"), sha }) });
  return { etape: E.etape, ecrit: w.ok, statut: w.status, log };
}
const VSUITE = { cal: "prix", prix: "ins", ins: "news", news: "ia", ia: "fini" };
async function veilleNouveauJour(env, V, jour, log) {
  NREQ += 2;
  const [W, L] = await Promise.all([ghBrut(env, "data/watchlist/main.json"), ghBrut(env, "data/meta/libIndex.json")]);
  const wl = [], noms = {}, adr = new Set();   // certificats étrangers (ADR) : pas de formulaire 4 fiable, écartés des initiés
  if (W.ok) for (const s of (await W.json()).sections || []) for (const i of s.items || []) if (i.k === "stock" && !i.eu && /^[A-Z][A-Z0-9.\-]{0,6}$/.test(i.t) && !/\.[A-Z]{1,2}$/.test(i.t)) { wl.push(i.t); noms[i.t] = i.n; if (/\bADR\b/i.test(i.n || "")) adr.add(i.t); }
  let lib = [];
  if (L.ok) { const it = (await L.json()).items || {}; lib = Object.keys(it).filter(t => !t.includes(".")); for (const t of lib) if (!noms[t] && it[t].nom) noms[t] = it[t].nom; }
  const E = V.etat, univ = [...new Set(wl.concat(lib))].sort();
  E.essaisIa = 0;
  // initiés : la watchlist chaque soir, la bibliothèque par roulement (150 titres par soir, tour complet en 4 à 5 séances)
  const cur = (E.curIns || 0) % Math.max(1, lib.length), rot = lib.slice(cur, cur + 150).concat(lib.slice(0, Math.max(0, cur + 150 - lib.length)));
  Object.assign(E, { jour, etape: "cal", erreurs: {}, univ, wl, qIns: [...new Set(wl.concat(rot))].filter(t => !adr.has(t)), qNews: wl.slice(), curIns: (cur + 150) % Math.max(1, lib.length), debut: new Date().toISOString() });
  V.noms = noms;
  V.res = V.res || {}; V.ins = V.ins || {}; V.news = V.news || {};
  // ménage : résultats de plus de 70 jours, initiés sans achat depuis 90 jours, dépêches des titres sortis de la watchlist
  for (const t in V.res) if (V.res[t].d < vJ(jour, -70)) delete V.res[t];
  for (const t in V.ins) if (!V.ins[t].dernierAchat || V.ins[t].dernierAchat < vJ(jour, -90)) delete V.ins[t];
  for (const t in V.news) if (!wl.includes(t)) delete V.news[t];
  for (const t of adr) delete V.ins[t];
  log.push("nouvelle séance " + jour + " : " + wl.length + " titres US en watchlist, " + univ.length + " dans l'univers");
}
const VETAPES = {
  async cal(env, V, jour, now, max, log) {
    const E = V.etat;
    if (!env.FINNHUB_KEY) { E.erreurs.cal = "clé FINNHUB_KEY absente"; E.etape = "prix"; return; }
    const from = E.calInit ? vJ(jour, -4) : vJ(jour, -60);
    const j = await finnhub(env, `calendar/earnings?from=${from}&to=${jour}`);
    const U = new Set(E.univ); let n = 0;
    for (const r of (j && j.earningsCalendar) || []) {
      if (!U.has(r.symbol) || r.epsActual == null || r.date > jour) continue;
      const anc = V.res[r.symbol];
      if (anc && anc.d > r.date) continue;
      const sp = r.epsEstimate ? (r.epsActual - r.epsEstimate) / Math.abs(r.epsEstimate) * 100 : null;
      const spCa = r.revenueEstimate && r.revenueActual != null ? (r.revenueActual - r.revenueEstimate) / Math.abs(r.revenueEstimate) * 100 : null;
      V.res[r.symbol] = Object.assign(anc && anc.d === r.date ? anc : {}, { d: r.date, h: r.hour || "", e: r.epsEstimate, a: r.epsActual, sp: r1(sp), spCa: r1(spCa), q: r.quarter, y: r.year });
      n++;
    }
    E.calInit = true; E.etape = "prix"; log.push("cal : " + n + " publications lues");
  },
  async prix(env, V, jour, now, max, log) {
    const E = V.etat;
    const aFaire = Object.keys(V.res).filter(t => V.res[t].d >= vJ(jour, -60) && (V.res[t].px || {}).maj !== jour)
      .sort((a, b) => (E.wl.includes(b) - E.wl.includes(a)) || (V.res[b].d > V.res[a].d ? 1 : -1));
    if (!aFaire.length) { E.etape = "ins"; return; }
    while (aFaire.length && NREQ < max - 1) {
      const lot = aFaire.splice(0, 19), series = await spark(["QQQ"].concat(lot));
      const Q = series.QQQ;
      if (!Q) { E.erreurs.prix = "Yahoo n'a pas renvoyé QQQ"; E.etape = "ins"; return; }
      const qm = new Map(Q.map(x => [x[0], x[1]]));
      for (const t of lot) {
        const s = series[t], R = V.res[t];
        R.px = Object.assign(pead(R, s, qm) || { attente: true }, { maj: jour });
      }
      log.push("prix : " + lot.length + " titres");
    }
    if (!aFaire.length) E.etape = "ins";
  },
  async ins(env, V, jour, now, max, log) {
    const E = V.etat;
    if (!env.FINNHUB_KEY) { E.erreurs.ins = "clé FINNHUB_KEY absente"; E.etape = "news"; return; }
    let n = 0;
    while (E.qIns.length && NREQ < max - 1) {
      const t = E.qIns[0];
      let j;
      try { j = await finnhub(env, `stock/insider-transactions?symbol=${encodeURIComponent(t)}&from=${vJ(jour, -90)}&to=${jour}`); }
      catch (x) { if (x.status === 401 || x.status === 403) { E.erreurs.ins = "Finnhub refuse les transactions d'initiés (" + x.status + ")"; E.qIns = []; break; } if (x.status === 429) break; E.qIns.shift(); continue; }
      E.qIns.shift(); n++;
      // prix aberrants écartés (certains certificats étrangers mélangent plusieurs déclarations) : plus de 40 % d'écart à la médiane
      const tx0 = ((j && j.data) || []).filter(x => (x.transactionCode === "P" || x.transactionCode === "S") && x.transactionPrice > 0);
      const pxs = tx0.map(x => x.transactionPrice).sort((a, b) => a - b), med = pxs[Math.floor(pxs.length / 2)];
      const tx = tx0.filter(x => Math.abs(x.transactionPrice / med - 1) <= 0.4);
      const ach = tx.filter(x => x.transactionCode === "P" && x.change > 0);
      if (!ach.length) { if (V.ins[t]) delete V.ins[t]; continue; }
      const d30 = vJ(jour, -30), dt = x => x.transactionDate || x.filingDate || "";
      const a30 = ach.filter(x => dt(x) >= d30), v30 = tx.filter(x => x.transactionCode === "S" && dt(x) >= d30);
      const val = x => Math.abs(x.change || 0) * (x.transactionPrice || 0);
      V.ins[t] = { maj: jour, dernierAchat: ach.map(dt).sort().pop(),
        acheteurs30: new Set(a30.map(x => x.name)).size, vAch30: Math.round(a30.reduce((s, x) => s + val(x), 0)),
        cedants30: new Set(v30.map(x => x.name)).size, vCes30: Math.round(v30.reduce((s, x) => s + val(x), 0)),
        acheteurs90: new Set(ach.map(x => x.name)).size,
        achats: ach.sort((a, b) => dt(b) > dt(a) ? 1 : -1).slice(0, 6).map(x => ({ nom: x.name, d: dt(x), dep: x.filingDate, n: x.change, px: x.transactionPrice, v: Math.round(val(x)) })) };
    }
    log.push("initiés : " + n + " titres lus, " + E.qIns.length + " restants");
    if (!E.qIns.length) E.etape = "news";
  },
  async news(env, V, jour, now, max, log) {
    const E = V.etat;
    if (!env.FINNHUB_KEY) { E.erreurs.news = "clé FINNHUB_KEY absente"; E.etape = "ia"; return; }
    let n = 0;
    while (E.qNews.length && NREQ < max - 1 && n < 8) {
      const t = E.qNews[0];
      let j;
      try { j = await finnhub(env, `company-news?symbol=${encodeURIComponent(t)}&from=${vJ(jour, -1)}&to=${vJ(jour, 1)}`); }
      catch (x) { if (x.status === 429) break; E.qNews.shift(); continue; }
      E.qNews.shift(); n++;
      const lim = now / 1000 - 30 * 3600, vu = new Set(), titres = [];
      for (const x of j || []) {
        if (!x.headline || x.datetime < lim) continue;
        const k = x.headline.toLowerCase().replace(/[^a-z0-9]+/g, " ").slice(0, 50);
        if (vu.has(k)) continue; vu.add(k);
        titres.push({ t: x.headline.slice(0, 180), src: x.source || "", u: x.url || "", h: new Date(x.datetime * 1000).toISOString(), s: tonLexique(x.headline), cite: citeTitre(x.headline, t, V.noms[t]) });
      }
      const N = V.news[t] || { hist: [] };
      N.hist = (N.hist || []).filter(h => h.d !== jour).concat([{ d: jour, n: titres.length }]).slice(-11);
      const avant = N.hist.slice(0, -1).map(h => h.n);
      N.moy = avant.length >= 3 ? r1(avant.reduce((s, x) => s + x, 0) / avant.length) : null;
      N.n = titres.length; N.maj = jour; N.ia = false;
      titres.sort((a, b) => (b.cite - a.cite) || (Math.abs(b.s) - Math.abs(a.s)) || (b.h > a.h ? 1 : -1));
      N.titres = titres.slice(0, 6);
      const pris = titres.filter(x => x.cite);
      N.ton = pris.length ? r1(pris.reduce((s, x) => s + x.s, 0) / pris.length) : null;
      V.news[t] = N;
    }
    log.push("dépêches : " + n + " titres lus, " + E.qNews.length + " restants");
    if (!E.qNews.length) E.etape = "ia";
  },
  async ia(env, V, jour, now, max, log) {
    const E = V.etat; E.essaisIa = (E.essaisIa || 0) + 1;
    // Gemini surchargé (503) ou quota : on réessaie la minute suivante, 5 fois au plus, puis on garde le lexique
    E.etape = E.essaisIa >= 5 ? "fini" : "ia"; E.fin = new Date().toISOString();
    if (!env.GEMINI_KEY) E.etape = "fini";
    if (!env.GEMINI_KEY) { E.ia = "lexique (pas de clé Gemini)"; return; }
    const L = [];
    for (const t of Object.keys(V.news)) if (V.news[t].maj === jour) V.news[t].titres.forEach((x, k) => L.push([t, k, x.t]));
    if (!L.length) { E.ia = "rien à lire"; E.etape = "fini"; return; }
    const lot = L.slice(0, 150);
    const consigne = "Pour chaque titre de dépêche ci-dessous (format : numéro | action concernée | titre en anglais), donne :\n" +
      "s : effet probable sur le cours de CETTE action dans les jours qui viennent, entier de -2 (très défavorable) à 2 (très favorable), 0 si neutre, sans rapport ou simple commentaire de marché ;\n" +
      "fr : le titre traduit en français, court et factuel, sans tiret cadratin.\n" +
      "Réponds seulement par un tableau JSON [{\"i\":numéro,\"s\":entier,\"fr\":\"...\"}], dans l'ordre, sans autre texte.\n\n" +
      lot.map((x, i) => i + " | " + x[0] + (V.noms[x[0]] ? " (" + V.noms[x[0]] + ")" : "") + " | " + x[2]).join("\n");
    const modeles = iaListe(env.GEMINI_MODELES, IA_GEMINI);
    for (const m of modeles) {
      NREQ++;
      let r;
      try {
        r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(m) + ":generateContent", {
          method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
          body: JSON.stringify({ contents: [{ role: "user", parts: [{ text: consigne }] }],
            generationConfig: { temperature: 0, maxOutputTokens: 12000, responseMimeType: "application/json" } }) });
      } catch (x) { E.ia = "Gemini injoignable"; continue; }
      if (!r.ok) { E.ia = "Gemini " + r.status + " (" + m + ")"; continue; }
      try {
        const j = await r.json();
        const txt = ((((j.candidates || [])[0] || {}).content || {}).parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
        const arr = JSON.parse(txt.slice(txt.indexOf("["), txt.lastIndexOf("]") + 1));
        let ok = 0;
        for (const o of arr) {
          const x = lot[o.i]; if (!x || !Number.isFinite(+o.s)) continue;
          const ti = V.news[x[0]].titres[x[1]]; ti.s = Math.max(-2, Math.min(2, Math.round(+o.s))); if (o.fr) ti.fr = String(o.fr).replace(/[–—]/g, ",").slice(0, 200); ok++;
        }
        for (const t of Object.keys(V.news)) { const N = V.news[t]; if (N.maj !== jour) continue; N.ia = true; const p = N.titres.filter(x => x.s !== 0 || x.cite); N.ton = p.length ? r1(p.reduce((s, x) => s + x.s, 0) / p.length) : null; }
        E.ia = "Gemini " + m + " : " + ok + " titres sur " + lot.length; E.etape = "fini"; return;
      } catch (x) { E.ia = "réponse Gemini illisible (" + m + ")"; }
    }
  }
};
// Tonalité de secours, sans IA : lexique de mots de presse financière anglaise (inspiré de Loughran et McDonald, 2011)
const TON_P = /\b(beats?|tops?|surg(e|es|ed|ing)|soar(s|ed|ing)?|jump(s|ed)?|rall(y|ies|ied)|record|raises?|raised|upgrad(e|es|ed)|outperform|wins?|won|approv(al|ed|es)|buyback|strong|stronger|expands?|boost(s|ed)?|beat expectations|accelerat\w*|partnership|contract|breakthrough)\b/i;
const TON_N = /\b(miss(es|ed)?|falls? short|plung(e|es|ed)|sinks?|sank|tumbl(e|es|ed)|drops?|dropped|slump(s|ed)?|downgrad(e|es|ed)|cuts?|lower(s|ed)|warns?|warning|lawsuit|sues|sued|probe|investigation|recall|delay(s|ed)?|layoffs?|weak(er|ness)?|loss(es)?|halt(s|ed)?|fraud|antitrust|fined?|bans?|bankrupt\w*|short seller|subpoena|resign(s|ed)?)\b/i;
function tonLexique(t) { const p = TON_P.test(t), n = TON_N.test(t); return p && !n ? 1 : n && !p ? -1 : 0; }
function citeTitre(h, t, nom) {
  if (new RegExp("\\b" + t.replace(/[.\-]/g, "\\$&") + "\\b").test(h)) return 1;
  const mot = String(nom || "").replace(/\b(inc|corp|corporation|incorporated|holdings?|group|plc|ltd|co|company|the|class [a-z])\b\.?/gi, "").trim().split(/[\s,]+/)[0];
  return mot && mot.length >= 3 && new RegExp("\\b" + mot.replace(/[.\-()]/g, "\\$&") + "\\b", "i").test(h) ? 1 : 0;
}
// Clôtures journalières sur 6 mois, 20 titres par requête (Yahoo spark), sinon une requête par titre
async function spark(syms) {
  const out = {};
  const lireSerie = (ts, c) => { const L = []; for (let i = 0; i < (ts || []).length; i++) if (c[i] != null) L.push([nyJour(ts[i] * 1000), c[i]]); return L; };
  try {
    NREQ++;
    const r = await fetch("https://query1.finance.yahoo.com/v8/finance/spark?symbols=" + syms.map(encodeURIComponent).join(",") + "&range=6mo&interval=1d",
      { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (r.ok) {
      const j = await r.json();
      if (j && j.spark && j.spark.result) for (const x of j.spark.result) { const s = ((x.response || [])[0]) || {}; out[x.symbol] = lireSerie(s.timestamp, ((s.indicators || {}).quote || [{}])[0].close || []); }
      else for (const k of Object.keys(j || {})) if (j[k] && j[k].timestamp) out[k] = lireSerie(j[k].timestamp, j[k].close || []);
    }
  } catch (x) {}
  // repli : graphique titre par titre (seulement pour ceux qui manquent, 8 au plus)
  for (const s of syms.filter(s => !out[s] || !out[s].length).slice(0, 8)) {
    try {
      NREQ++;
      const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s) + "?range=6mo&interval=1d", { headers: { "User-Agent": UA, Accept: "application/json" } });
      if (!r.ok) continue;
      const res = (await r.json()).chart.result[0];
      out[s] = lireSerie(res.timestamp, ((res.indicators.quote || [{}])[0] || {}).close || []);
    } catch (x) {}
  }
  return out;
}
// Réaction et dérive après résultats. Avant la Bourse (bmo) : la séance du jour ; après (amc) ou heure inconnue : la séance suivante.
// Réaction = clôture de la séance de réaction / clôture de la veille de la publication ; dérive = depuis cette clôture jusqu'à la dernière.
// Tout est mesuré en écart à QQQ (ETF du Nasdaq 100) sur les mêmes séances.
function pead(R, s, qm) {
  if (!s || s.length < 5) return null;
  const i0 = s.map(x => x[0]).filter(d => R.h === "amc" ? d <= R.d : d < R.d).length - 1;
  const iR = s.findIndex(x => R.h === "bmo" ? x[0] >= R.d : x[0] > R.d);
  if (i0 < 0 || iR < 0 || iR <= i0) return null;
  const q = d => qm.get(d), last = s.length - 1;
  if (q(s[i0][0]) == null || q(s[iR][0]) == null || q(s[last][0]) == null) return null;
  const rea = (s[iR][1] / s[i0][1] - 1) * 100, qr = (q(s[iR][0]) / q(s[i0][0]) - 1) * 100;
  const der = (s[last][1] / s[iR][1] - 1) * 100, qd = (q(s[last][0]) / q(s[iR][0]) - 1) * 100;
  const o = { dRea: s[iR][0], rea: r1(rea), reaX: r1(rea - qr), derive: r1(der), deriveX: r1(der - qd), seances: last - iR, au: s[last][0], c: Math.round(s[last][1] * 100) / 100 };
  // Signal : surprise et réaction dans le même sens, réaction nette d'au moins 3 points (ce que la recherche appelle une nouvelle « confirmée »)
  const sg = Math.sign(R.sp || 0);
  o.sig = R.sp != null && Math.abs(R.sp) >= 2 && Math.abs(o.reaX) >= 3 && Math.sign(o.reaX) === sg ? sg : 0;
  o.brouille = R.sp != null && Math.abs(R.sp) >= 2 && Math.abs(o.reaX) >= 3 && Math.sign(o.reaX) !== sg;
  return o;
}

// Chiffres clés Finnhub (gratuit, fournisseur indépendant de Yahoo) pour le départage du script du PC :
// /fh?s=BMW.DE renvoie {metric:{epsTTM, bookValuePerShareQuarterly, revenuePerShareTTM, netProfitMarginTTM, peTTM...}}.
// Lecture seule, la clé reste dans le Worker.
async function chiffresFinnhub(url, env) {
  const s = (url.searchParams.get("s") || "").toUpperCase();
  if (!/^[A-Z0-9][A-Z0-9.\-]{0,14}$/.test(s)) return Response.json({ erreur: "symbole invalide" }, { status: 400, headers: CORS });
  if (!env.FINNHUB_KEY) return Response.json({ erreur: "pas de clé Finnhub" }, { status: 500, headers: CORS });
  const r = await fetch(`https://finnhub.io/api/v1/stock/metric?symbol=${encodeURIComponent(s)}&metric=all&token=${env.FINNHUB_KEY}`);
  let j = null; try { j = await r.json(); } catch (e) {}
  if (!r.ok) return Response.json({ erreur: "Finnhub " + r.status, detail: j && j.error }, { status: r.status === 429 ? 429 : 502, headers: CORS });
  const m = (j && j.metric) || {};
  const garder = ["epsTTM", "epsBasicExclExtraItemsTTM", "epsInclExtraItemsTTM", "epsExclExtraItemsTTM", "epsAnnual", "bookValuePerShareQuarterly", "bookValuePerShareAnnual",
    "revenuePerShareTTM", "revenueTTM", "netProfitMarginTTM", "netProfitMarginAnnual", "peTTM", "peBasicExclExtraTTM", "peExclExtraTTM", "psTTM", "pbQuarterly", "pb", "marketCapitalization"];
  const out = {}; for (const k of garder) if (m[k] != null) out[k] = m[k];
  const ser = (j && j.series && j.series.quarterly) || {};
  const der = k => { const a = ser[k]; return Array.isArray(a) && a.length ? a[0] : null; };
  return Response.json({ symbole: j && j.symbol, metric: out, trimestre: { eps: der("eps"), bookValue: der("bookValue"), salesPerShare: der("salesPerShare"), netMargin: der("netMargin") } }, { headers: CORS });
}

// Onglet Fondamentaux d'un titre US sans fiche ouverte (9 déc. 2026) : ratios Finnhub (metric, profil, avis d'analystes)
// et trimestres lus dans les comptes déposés à la SEC (companyconcept). Mis en cache 12 h. /fond?s=IONQ
async function fondamentauxDirect(url, env) {
  const s = (url.searchParams.get("s") || "").toUpperCase();
  const H = Object.assign({ "Cache-Control": "public, max-age=21600" }, CORS);
  if (!/^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)) return Response.json({ erreur: "symbole invalide" }, { status: 400, headers: CORS });
  if (!env.FINNHUB_KEY) return Response.json({ erreur: "pas de clé Finnhub" }, { status: 500, headers: CORS });
  const C = { cf: { cacheTtl: 43200, cacheEverything: true } };
  const fh = async ch => { try { const r = await fetch("https://finnhub.io/api/v1/" + ch + (ch.includes("?") ? "&" : "?") + "token=" + env.FINNHUB_KEY, C); return r.ok ? await r.json() : null; } catch (e) { return null; } };
  const [M, P, R] = await Promise.all([fh("stock/metric?metric=all&symbol=" + encodeURIComponent(s)), fh("stock/profile2?symbol=" + encodeURIComponent(s)), fh("stock/recommendation?symbol=" + encodeURIComponent(s))]);
  const m = (M && M.metric) || {};
  if (!Object.keys(m).length && !(P && P.name)) return Response.json({ erreur: "aucune donnée Finnhub pour " + s }, { status: 404, headers: CORS });
  const n = (...k) => { for (const x of k) if (m[x] != null && isFinite(m[x])) return Number(m[x]); return null; };
  const pc = (...k) => { const v = n(...k); return v == null ? null : v / 100; };
  const r0 = Array.isArray(R) && R.length ? R[0] : null;
  const capi = n("marketCapitalization") ?? (P && P.marketCapitalization) ?? null;
  const ov = { nom: (P && P.name) || s, secteur: (P && P.finnhubIndustry) || "", industrie: "", capi: capi != null ? capi * 1e6 : null,
    per: n("peTTM", "peExclExtraTTM", "peBasicExclExtraTTM"), perFwd: n("forwardPE"), peg: n("pegTTM", "peg"), ps: n("psTTM"), pb: n("pbQuarterly", "pb"),
    evEbitda: n("evEbitdaTTM"), evCa: n("evRevenueTTM"), margeOp: pc("operatingMarginTTM"), margeNette: pc("netProfitMarginTTM"),
    roe: pc("roeTTM"), croissCa: pc("revenueGrowthQuarterlyYoy"), croissBpa: pc("epsGrowthQuarterlyYoy"), beta: n("beta"), objectif: null,
    notes: r0 ? { achatFort: r0.strongBuy || 0, achat: r0.buy || 0, conserver: r0.hold || 0, vente: r0.sell || 0, venteForte: r0.strongSell || 0 } : {} };
  let q = [];
  try { const cik = await cikDe(env, s); if (cik) q = await trimestresSec(env, cik); } catch (e) {}
  return Response.json({ t: s, asOf: new Date().toISOString().slice(0, 10), ov, q, src: "Finnhub" + (q.length ? ", comptes SEC" : "") }, { headers: H });
}
async function trimestresSec(env, cik) {
  const c = String(cik).padStart(10, "0");
  const lire = async noms => { for (const nm of noms) { try { const r = await fetch("https://data.sec.gov/api/xbrl/companyconcept/CIK" + c + "/us-gaap/" + nm + ".json", { headers: SEC_H(env), cf: { cacheTtl: 43200, cacheEverything: true } });
    if (!r.ok) continue; const u = ((await r.json()).units || {}).USD || []; const o = {};
    for (const x of u) { if (!x.start || !x.end) continue; const d = (Date.parse(x.end) - Date.parse(x.start)) / 864e5; if (d < 80 || d > 100) continue; if (!o[x.end] || x.filed > o[x.end].filed) o[x.end] = x; }
    if (Object.keys(o).length) return o; } catch (e) {} } return {}; };
  const [ca, mb, ro, rn] = await Promise.all([lire(["RevenueFromContractWithCustomerExcludingAssessedTax", "Revenues", "SalesRevenueNet"]), lire(["GrossProfit"]), lire(["OperatingIncomeLoss"]), lire(["NetIncomeLoss"])]);
  const fins = [...new Set([...Object.keys(ca), ...Object.keys(rn)])].sort().slice(-8);
  const v = (o, k) => o[k] ? o[k].val : null;
  return fins.map(fe => ({ fe, ca: v(ca, fe), mb: v(mb, fe), ro: v(ro, fe), rn: v(rn, fe) }));
}

// ---------- Graphiques du soir (Yahoo Finance, gratuit, sans Claude) ----------
// Chaque soir de Bourse dès 16h08 à New York (22h08 à Paris), le serveur relit l'historique de chaque titre qui a un graphique
// stocké (data/charts) et de chaque action ou ETF américain de la watchlist, puis réécrit charts/T.json (100 séances, 160 semaines,
// lecture chiffrée), meta/chartsIndex.json et meta/rotation.json, par lots de G_LOT titres par minute, en un seul commit par lot.
// État du soir dans data/meta/graphiques.json (titres faits, échecs). Après 20h à New York, second passage pour les titres calculés
// avant la fin de la séance (volume du jour encore incomplet dans la source). Diagnostic : /graphiques-test ; passage forcé : /graphiques-go.
const G_ETAT = "data/meta/graphiques.json";
const G_LOT = 5;
let G_FINI = null, G_RATT = 0;
function nyMinutes(now) {
  const [h, m] = new Date(now).toLocaleTimeString("en-GB", { timeZone: "America/New_York", hour12: false }).split(":").map(Number);
  return h * 60 + m;
}
// formatage à la main : toLocaleString et les fuseaux horaires d'Intl coûtent trop de calcul au serveur gratuit (environ 1 ms par appel)
const gNb = (x, n = 2) => { if (x == null || !isFinite(x)) return "?"; const neg = x < 0, [e, f] = Math.abs(x).toFixed(n).split("."); return (neg ? "-" : "") + e.replace(/\B(?=(\d{3})+(?!\d))/g, " ") + (f ? "," + f : ""); };
const gJour = (ts, off) => new Date((ts + off) * 1000).toISOString().slice(0, 10);
const gMois = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."];
const gDate = s => { const [y, m, d] = s.split("-").map(Number); return d + " " + gMois[m - 1] + " " + y; };
const gDev = { USD: "$", EUR: "€", GBP: "£", GBp: "p", CHF: "CHF", DKK: "DKK", SEK: "SEK", JPY: "¥" };
function gLundi(s) { const t = Date.parse(s + "T12:00:00Z"), wd = new Date(t).getUTCDay(); return new Date(t - ((wd + 6) % 7) * 864e5).toISOString().slice(0, 10); }
async function gHistorique(t) {
  // deux petites lectures (1 an en journalier, 3 ans en hebdomadaire) : beaucoup moins de calcul qu'un historique journalier de 3 ans
  const lire = async (q) => {
    NREQ++;
    const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(t.replace(/_/g, "-")) + "?" + q, { headers: { "User-Agent": UA, Accept: "application/json" } });
    if (!r.ok) throw new Error("Yahoo " + r.status);
    const j = await r.json(), x = j && j.chart && j.chart.result && j.chart.result[0];
    if (!x || !x.timestamp) throw new Error("Yahoo : pas de données");
    return x;
  };
  const [x, y] = await Promise.all([lire("range=1y&interval=1d"), lire("range=3y&interval=1wk").catch(() => null)]);
  const q = ((x.indicators || {}).quote || [{}])[0], D = [], off = (x.meta || {}).gmtoffset || 0;
  const k = v => v == null ? null : Math.round(v * 10000) / 10000;
  for (let i = 0; i < x.timestamp.length; i++) if (q.close[i] != null) {
    const l = [gJour(x.timestamp[i], off), k(q.open[i]), k(q.high[i]), k(q.low[i]), k(q.close[i]), q.volume[i] || 0];
    if (D.length && D[D.length - 1][0] === l[0]) D[D.length - 1] = l; else D.push(l);   // ligne de la cotation en cours parfois doublée
  }
  const W = [];
  if (y && y.timestamp) { const c = (((y.indicators || {}).quote || [{}])[0].close) || []; for (let i = 0; i < y.timestamp.length; i++) if (c[i] != null) { const w = gLundi(gJour(y.timestamp[i], (y.meta || {}).gmtoffset || 0)); if (W.length && W[W.length - 1][0] === w) W[W.length - 1][1] = k(c[i]); else W.push([w, k(c[i])]); } }
  return { D, W, dev: (x.meta || {}).currency || "USD" };
}
// 24 déc. 2026 : Yahoo a omis la séance du 22 déc. pour 132 titres, la « variation du jour » du 23 était donc celle de deux séances.
// Une séance de semaine absente entre les deux dernières clôtures (hors jours fériés américains) rend la variation du jour inconnue.
const G_FERIES_US = new Set(["2026-01-01", "2026-01-19", "2026-02-16", "2026-04-03", "2026-05-25", "2026-06-19", "2026-07-03", "2026-09-07", "2026-11-26", "2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"]);
function gSeanceManquante(a, b) {
  for (let d = new Date(a + "T12:00:00Z"), f = new Date(b + "T12:00:00Z"), i = 0; i < 10; i++) {
    d = new Date(d.getTime() + 864e5); if (d >= f) return false;
    const w = d.getUTCDay(), j = d.toISOString().slice(0, 10); if (w !== 0 && w !== 6 && !G_FERIES_US.has(j)) return true;
  }
  return false;
}
function gCalcul(t, D, W0, dev, provisoire) {
  const c = D.map(l => l[4]), n = c.length, last = c[n - 1], dl = D[n - 1][0];
  const moy = (a) => a.length ? a.reduce((s, v) => s + v, 0) / a.length : null;
  const mm20 = n >= 20 ? moy(c.slice(-20)) : null, mm50 = n >= 50 ? moy(c.slice(-50)) : null;
  // semaines : l'hebdomadaire de 3 ans, dont la dernière semaine est recalée sur la dernière clôture journalière
  const W = (W0 || []).filter(w => w[0] <= gLundi(dl));
  { const lw = gLundi(dl); if (W.length && W[W.length - 1][0] === lw) W[W.length - 1] = [lw, last]; else W.push([lw, last]); }
  const mm40w = W.length >= 40 ? moy(W.slice(-40).map(w => w[1])) : null;
  const trou = n >= 2 && !/\./.test(t) && gSeanceManquante(D[n - 2][0], dl);
  const ch = n >= 2 && !trou ? (last / c[n - 2] - 1) * 100 : null, p1m = n >= 22 ? (last / c[n - 22] - 1) * 100 : null;
  const rsi = rsi14(c.slice(-120));
  const v = D.map(l => l[5]), vRel = n >= 21 && moy(v.slice(-21, -1)) ? v[n - 1] / moy(v.slice(-21, -1)) : null;
  const an = D.slice(-252); let hi = an[0], lo = an[0]; for (const l of an) { if (l[2] > hi[2]) hi = l; if (l[3] < lo[3]) lo = l; }
  const s20 = D.slice(-20), h20 = Math.max(...s20.map(l => l[2])), b20 = Math.min(...s20.map(l => l[3]));
  const s100 = D.slice(-100), h100 = Math.max(...s100.map(l => l[2])), b100 = Math.min(...s100.map(l => l[3]));
  let tr, trc;
  if (mm50 != null && mm40w != null) { const a = last > mm50, b = last > mm40w; tr = a && b ? "Haussière" : !a && !b ? "Baissière" : b ? "Correction" : "Rebond"; trc = a && b ? "up" : !a && !b ? "down" : "warn"; }
  else if (mm50 != null) { tr = last > mm50 ? "Haussière (50 j)" : "Baissière (50 j)"; trc = last > mm50 ? "up" : "down"; }
  else { tr = "Titre récent"; trc = "warn"; }
  let depuis = 0; if (mm50 != null) { const cote = last > mm50; let sm = c.slice(-50).reduce((a, v) => a + v, 0); for (let i = n - 1; i >= 49; i--) { if ((c[i] > sm / 50) !== cote) break; depuis++; if (i >= 50) sm += c[i - 50] - c[i]; } }
  const u = gDev[dev] || dev, P = x => gNb(x) + " " + u, pc = x => (x >= 0 ? "+" : "") + gNb(x, 1) + " %";
  const pos = (m, nom) => m == null ? "" : (last > m ? "au-dessus" : "en dessous") + " de la moyenne " + nom + " (" + P(m) + ", écart " + pc((last / m - 1) * 100) + ")";
  const tendance = "Clôture à " + P(last) + (ch != null ? " (" + pc(ch) + " sur la séance)" : "") + ", " + [pos(mm50, "50 jours"), pos(mm40w, "40 semaines")].filter(Boolean).join(" et ") + "." +
    (mm50 != null ? " Le cours est " + (last > mm50 ? "au-dessus" : "en dessous") + " de sa moyenne 50 jours depuis " + depuis + " séance" + (depuis > 1 ? "s" : "") + "." : "");
  const court = n < 50 ? " Titre coté depuis le " + gDate(D[0][0]) + " (" + n + " séance" + (n > 1 ? "s" : "") + ") : trop récent pour les moyennes 50 jours et 40 semaines, qui s'afficheront d'elles-mêmes avec le temps." : "";
  const momentum = (rsi != null ? "RSI 14 à " + Math.round(rsi) + ", " + (rsi >= 70 ? "zone de surachat (au-dessus de 70 : la hausse a été rapide, sans dire qu'elle s'arrête)" : rsi <= 30 ? "zone de survente (sous 30 : la baisse a été rapide, sans dire qu'elle s'arrête)" : "élan neutre (entre 30 et 70)") + ". " : "") +
    (p1m != null ? "Sur un mois (21 séances), le titre fait " + pc(p1m) + ". " : "") +
    (provisoire ? "Volume du jour encore incomplet dans la source au moment du calcul : volume relatif à confirmer dans la nuit." : vRel != null ? "Volume de la séance égal à " + gNb(vRel, 1) + " fois la moyenne des 20 précédentes" + (vRel >= 1.5 ? " : mouvement suivi par beaucoup d'échanges." : vRel <= 0.6 ? " : séance calme." : ".") : "");
  const niveaux = "Sur 20 séances, le cours évolue entre " + P(b20) + " (plus bas, premier support) et " + P(h20) + " (plus haut, première résistance) ; sur 100 séances, entre " + P(b100) + " et " + P(h100) + ". " +
    "Le cours est " + gNb(Math.abs(last / hi[2] - 1) * 100, 1) + " % sous son plus haut 52 semaines (" + P(hi[2]) + ", " + gDate(hi[0]) + ") et " + gNb((last / lo[3] - 1) * 100, 1) + " % au-dessus de son plus bas 52 semaines (" + P(lo[3]) + ", " + gDate(lo[0]) + ").";
  const r2 = x => x == null ? null : Math.round(x * 100) / 100;
  const tendanceF = court ? "Clôture à " + P(last) + (ch != null ? " (" + pc(ch) + " sur la séance)" : "") + "." + court : tendance;
  const niveauxF = n < 100 ? "Depuis son introduction (" + n + " séance" + (n > 1 ? "s" : "") + "), le cours évolue entre " + P(lo[3]) + " (plus bas, le " + gDate(lo[0]) + ") et " + P(hi[2]) + " (plus haut, le " + gDate(hi[0]) + ")" + (n >= 20 ? " ; sur les 20 dernières séances, entre " + P(b20) + " (premier support) et " + P(h20) + " (première résistance)" : "") + "." : niveaux;
  const doc = { t, asOf: dl, d: D.slice(-100), w: W.slice(-160), wAsOf: W[W.length - 1][0], src: "Yahoo Finance (serveur, chaque soir)", dev, majA: new Date().toISOString(),
    lecture: { tendance: tendanceF, momentum: momentum.trim(), niveaux: niveauxF } };
  if (provisoire) doc.volProvisoire = true;
  const idx = { c: r2(last), ch: r2(ch), p1m: r2(p1m), rsi: rsi == null ? null : Math.round(rsi * 10) / 10, tr, trc, d: dl };
  if (provisoire) idx.vp = 1;
  if (trou) idx.trou = 1;
  if (n < 50) idx.court = n;
  return { doc, idx };
}
async function gCommit(env, fichiers, message) {
  const repo = env.GH_REPO || "thibaultgalzox-alt/le_desk_data", H = { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "le-desk-agenda", "Content-Type": "application/json" };
  const api = (p, init) => { NREQ++; return fetch("https://api.github.com/repos/" + repo + "/git/" + p, Object.assign({ headers: H }, init || {})); };
  const ref = await api("ref/heads/main"); if (!ref.ok) throw new Error("GitHub ref " + ref.status);
  const parent = (await ref.json()).object.sha;
  const com = await api("commits/" + parent); if (!com.ok) throw new Error("GitHub commit " + com.status);
  const base = (await com.json()).tree.sha;
  const tree = await api("trees", { method: "POST", body: JSON.stringify({ base_tree: base, tree: Object.entries(fichiers).map(([path, v]) => ({ path, mode: "100644", type: "blob", content: (/\/charts\//.test(path) ? JSON.stringify(v) : JSON.stringify(v, null, 1)) + "\n" })) }) });
  if (!tree.ok) throw new Error("GitHub arbre " + tree.status);
  const c2 = await api("commits", { method: "POST", body: JSON.stringify({ message, tree: (await tree.json()).sha, parents: [parent] }) });
  if (!c2.ok) throw new Error("GitHub nouveau commit " + c2.status);
  const up = await api("refs/heads/main", { method: "PATCH", body: JSON.stringify({ sha: (await c2.json()).sha }) });
  if (!up.ok) throw new Error("GitHub mise à jour de main " + up.status + " (réessai à la minute suivante)");
}
async function graphiquesSoir(env, now, opts = {}) {
  let jour = opts.jour || seanceUS(now);
  // 10 déc. 2026 : hors du soir (journée, week-end), on vise la dernière séance close et on ne traite que les titres
  // qui ne l'ont pas encore (titre ajouté à la watchlist après le passage du soir) : rattrapage automatique
  for (let k = 1; !jour && k < 4; k++) jour = seanceUS(now - k * 864e5);
  const mn = nyMinutes(now), apres = mn >= 16 * 60 + 8 || mn < 9 * 60;
  if (!jour) return { saute: "pas de séance" };
  if (!env.GH_TOKEN) return { saute: "pas de jeton GitHub" };
  const nuit = mn >= 20 * 60 || mn < 9 * 60;   // second passage : volumes définitifs
  NREQ += 4;
  const [E0, I0, R0, W, Ls] = await Promise.all([ghBrut(env, G_ETAT), ghBrut(env, "data/meta/chartsIndex.json"), ghBrut(env, "data/meta/rotation.json"), ghBrut(env, "data/watchlist/main.json"), gh(env, "data/charts")]);
  const E = E0.ok ? await E0.json() : {}, I = I0.ok ? await I0.json() : { items: {} }, R = R0.ok ? await R0.json() : {};
  I.items = I.items || {}; R.charts = R.charts || {};
  if (E.jour !== jour) Object.assign(E, { jour, faits: [], echecs: {}, debut: new Date(now).toISOString(), fin: null, passe2: [] });
  E.faits = E.faits || []; E.echecs = E.echecs || {}; E.passe2 = E.passe2 || []; I.sansHisto = I.sansHisto || [];
  const cibles = new Set();
  if (Ls.ok) for (const f of await Ls.json()) if (/\.json$/.test(f.name)) cibles.add(f.name.slice(0, -5));
  if (W.ok) for (const s of (await W.json()).sections || []) for (const i of s.items || []) if ((i.k === "stock" || i.k === "etf") && !i.eu && /^[A-Z][A-Z0-9.\-]{0,9}$/.test(i.t)) cibles.add(i.t);
  const tous = [...cibles].sort();
  // 9 = ancienne marque « historique trop court » (avant le 10 déc.) : on retente, un titre récent a désormais son graphique
  let aFaire = tous.filter(t => !E.faits.includes(t) && ((E.echecs[t] || 0) < 3 || E.echecs[t] === 9));
  if (!apres && !opts.force) { if (!aFaire.length) return { saute: "rien à rattraper", jour }; }
  else if (!aFaire.length && nuit) aFaire = tous.filter(t => I.items[t] && I.items[t].vp && I.items[t].d === jour && !E.passe2.includes(t));
  if (!aFaire.length) { if (!E.fin) { E.fin = new Date(now).toISOString(); if (opts.ecrire !== false) await gCommit(env, { [G_ETAT]: E }, "Graphiques : séance du " + jour + " terminée"); } return { etape: "fini", jour, faits: E.faits.length, sur: tous.length, echecs: E.echecs }; }
  const lot = aFaire.slice(0, opts.lot || G_LOT), fichiers = {}, log = [];
  const res = await Promise.all(lot.map(t => gHistorique(t).then(h => ({ t, h }), e => ({ t, e: String(e.message || e) }))));
  for (const { t, h, e } of res) {
    if (e) { E.echecs[t] = E.echecs[t] === 9 ? 1 : (E.echecs[t] || 0) + 1; log.push(t + " : " + e);
      // symbole encore sans cotation chez Yahoo (introduction en Bourse à venir) : noté à part, l'appli ne le compte pas comme un retard
      if (/pas de données|Yahoo 404/.test(e) && E.echecs[t] >= 3 && !I.sansHisto.includes(t)) I.sansHisto.push(t);
      continue; }
    while (h.D.length && h.D[h.D.length - 1][0] > jour) h.D.pop();   // séance suivante déjà ouverte : on s'arrête à la séance visée
    // 10 déc. 2026 : un titre récemment introduit (moins de 30 séances) a quand même son graphique ; les indicateurs
    // qui demandent plus d'historique (moyennes, RSI) restent vides et la lecture le dit
    if (!h.D.length) { E.echecs[t] = 3; if (!I.sansHisto.includes(t)) I.sansHisto.push(t); log.push(t + " : aucune séance avant le " + jour); continue; }
    I.sansHisto = I.sansHisto.filter(x => x !== t); delete E.echecs[t];
    const fin = h.D[h.D.length - 1][0];
    // jamais de retour en arrière : si Yahoo renvoie une série plus courte que celle déjà stockée (constaté la nuit du 7 au 8 déc.,
    // la séance du jour manquait après la clôture), on garde le graphique existant
    if (I.items[t] && I.items[t].d && fin < I.items[t].d) { log.push(t + " : Yahoo s'arrête au " + fin + ", graphique du " + I.items[t].d + " gardé"); if (E.faits.includes(t)) E.passe2.push(t); else E.faits.push(t); continue; }
    const prov = apres && !nuit && fin === jour && !/\./.test(t);
    const { doc, idx } = gCalcul(t, h.D, h.W, h.dev, prov);
    fichiers["data/charts/" + t + ".json"] = doc; I.items[t] = idx; R.charts[t] = nyJour(now);
    if (E.faits.includes(t)) E.passe2.push(t); else E.faits.push(t);
    if (fin < jour) log.push(t + " : dernière séance chez Yahoo " + fin);
  }
  E.maj = new Date(now).toISOString(); E.sur = tous.length;
  fichiers["data/meta/chartsIndex.json"] = I; fichiers["data/meta/rotation.json"] = R; fichiers[G_ETAT] = E;
  if (opts.ecrire === false) return { etape: "apercu", jour, lot, log, exemple: Object.values(fichiers)[0] };
  await gCommit(env, fichiers, "Graphiques : " + jour + ", " + (lot.length - log.filter(l => !/dernière séance/.test(l)).length) + " titres (" + E.faits.length + " sur " + tous.length + ")");
  return { etape: "lot", jour, lot, log, faits: E.faits.length, sur: tous.length };
}

// ---------- Fondations (refonte du 7 déc. 2026, étape 1) : horloge unique, tableau de santé, journal d'événements ----------
// Horloge : le réveil minute de ce serveur lance lui-même les tâches GitHub Actions de Le_Desk (les programmations
// « schedule » de GitHub n'y ont jamais démarré). Pour chaque créneau, il regarde d'abord si un lancement existe déjà
// depuis l'heure prévue (plusieurs copies du serveur peuvent tourner), sinon il le lance ; il réessaie pendant 15 min.
// Jeton : GH_ACTIONS_TOKEN s'il existe, sinon GH_TOKEN ; il doit avoir le droit « Actions : lecture et écriture » sur Le_Desk.
// Santé : toutes les 15 min, chaque étape de la boucle est comparée à l'heure où elle aurait dû passer ; le résultat va dans
// data/meta/sante.json (lu par l'Accueil) ; une étape en retard depuis plus d'une heure envoie une notification, une fois par jour.
// Journal : data/journal/AAAA-MM-JJ.json, une ligne par événement de marché (format dans data/journal/LISEZ-MOI.md).
const F_REPO_APPLI = "thibaultgalzox-alt/Le_Desk";
const F_CRENEAUX = [   // heure de Paris ; jours : 1 = lundi … 6 = samedi
  { id: "mesure", wf: "mesure.yml", nom: "Mesure honnête", hm: "07:30", jours: [2, 3, 4, 5, 6] },
  { id: "inities-1", wf: "inities.yml", nom: "Initiés groupés (1er passage)", hm: "11:20", jours: [1, 2, 3, 4, 5] },
  { id: "inities-2", wf: "inities.yml", nom: "Initiés groupés (2e passage)", hm: "13:50", jours: [1, 2, 3, 4, 5] },
  // étape 2 : le veilleur du journal (calendriers le matin, puis dépôts SEC, communiqués et dépêches toutes les 5 min)
  { id: "veilleur-matin", wf: "journal.yml", nom: "Veilleur (calendriers du matin)", hm: "07:00", jours: [1, 2, 3, 4, 5], inputs: { mode: "matin" } },
  // étape 5 : comptes officiels de la Bibliothèque (SEC), relus chaque matin après la mise à jour nocturne d'EDGAR
  { id: "officiel", wf: "officiel.yml", nom: "Comptes officiels", hm: "06:40", jours: [2, 3, 4, 5, 6] },
  // 8 déc. 2026 : le scanner tournait dans le miroir Claude (supprimé) ; il passe dans GitHub Actions, avant la mesure de 7h30
  { id: "scanner", wf: "scanner.yml", nom: "Scanner", hm: "07:10", jours: [1, 2, 3, 4, 5, 6] },
  // 18 déc. 2026 : contrôle quotidien des règles de la fiche docs/regles-trady.md (écrit data/meta/regles.json, lu par la santé)
  { id: "regles", wf: "controle-regles.yml", nom: "Contrôle des règles", hm: "08:45", jours: [1, 2, 3, 4, 5] },
  // 9 déc. 2026 : mesure des pistes de l'Accueil sur l'historique (prime d'annonce, qualité et prix dans le secteur), une fois par semaine
  { id: "pistes", wf: "pistes.yml", nom: "Pistes (mesure)", hm: "09:00", jours: [6] },
  // 16 déc. 2026 (bloc 2) : statistiques des réactions mesurées aux événements (ce qui fait vraiment bouger quoi), sans IA
  // 18 déc. 2026 : la macro est tenue à jour par le serveur seul (clôtures Yahoo, Bundesbank, Stooq), sans attendre le brief Claude
  { id: "macro-1", wf: "macro.yml", nom: "Macro (clôtures)", hm: "08:10", jours: [1, 2, 3, 4, 5] },
  { id: "macro-2", wf: "macro.yml", nom: "Macro (clôtures)", hm: "09:35", jours: [1, 2, 3, 4, 5] },
  { id: "macro-3", wf: "macro.yml", nom: "Macro (clôtures)", hm: "12:05", jours: [1, 2, 3, 4, 5] },
  { id: "macro-4", wf: "macro.yml", nom: "Macro (clôtures)", hm: "18:00", jours: [1, 2, 3, 4, 5] },
  { id: "macro-5", wf: "macro.yml", nom: "Macro (clôtures)", hm: "23:05", jours: [1, 2, 3, 4, 5] },
  // 23 déc. 2026 : idées de tHIBS comparées à l'indice (scripts/idees.py), après la clôture de New York, puis au matin en rattrapage
  { id: "idees-soir", wf: "idees.yml", nom: "Mesure des idées", hm: "22:35", jours: [1, 2, 3, 4, 5] },
  { id: "idees-matin", wf: "idees.yml", nom: "Mesure des idées (matin)", hm: "06:20", jours: [2, 3, 4, 5, 6] },
  { id: "reactions", wf: "reactions.yml", nom: "Réactions (statistiques)", hm: "07:20", jours: [2, 3, 4, 5, 6], inputs: { mode: "stats" } },
  { id: "veilleur", wf: "journal.yml", nom: "Veilleur du journal", hm: "08:00", fin: "22:30", tous: 5, jours: [1, 2, 3, 4, 5], inputs: { mode: "veille" } },
  // 9 déc. 2026 (demande de tHIBS) : la SEC accepte les dépôts jusqu'à 22h à New York (4h à Paris) ; les achats d'initiés
  // du soir américain sont lus toutes les 10 min jusqu'à 4h au lieu d'attendre le lendemain matin
  { id: "veilleur-soir", wf: "journal.yml", nom: "Veilleur (soir américain)", hm: "22:40", fin: "23:59", tous: 5, jours: [1, 2, 3, 4, 5], inputs: { mode: "veille" } },
  { id: "veilleur-nuit", wf: "journal.yml", nom: "Veilleur (nuit, dépôts SEC tardifs)", hm: "00:00", fin: "04:00", tous: 10, jours: [2, 3, 4, 5, 6], inputs: { mode: "veille" } },
];
const F_FERIES_US = ["2026-12-25", "2027-01-01", "2027-01-18", "2027-02-15", "2027-03-26", "2027-05-31", "2027-06-18", "2027-07-05", "2027-09-06", "2027-11-25", "2027-12-24"];
const F_SANTE = "data/meta/sante.json";
const F_TYPES = ["chiffre_macro", "banque_centrale", "resultats", "depot_reglementaire", "evenement_societe", "conference", "initie", "communique", "depeche", "mouvement"];
const F_H = {};          // créneaux déjà vérifiés : id + date -> état
let F_SANTE_A = 0;       // dernier contrôle de santé (cette copie du serveur)
let F_JOURNAL = [];      // événements en attente d'écriture
let F_VC = null;         // compteurs du jour du veilleur (pour le tableau de santé)
// Décalage d'un fuseau en ms (un seul appel Intl, cher pour le serveur gratuit)
function fDecal(now, tz) { const s = new Date(now).toLocaleString("sv-SE", { timeZone: tz }); return Date.parse(s.replace(" ", "T") + "Z") - Math.floor(now / 1000) * 1000; }
const fYmd = t => new Date(t).toISOString().slice(0, 10);
const fJourPrec = s => fYmd(Date.parse(s + "T12:00:00Z") - 864e5);
const fWd = s => new Date(s + "T12:00:00Z").getUTCDay();
// Dernier jour de semaine (Paris) passé l'heure h ; renvoie le jour et l'heure d'échéance (ms)
function fJourOuvre(now, offP, h) {
  const loc = new Date(now + offP); let d = fYmd(loc);
  if (loc.getUTCHours() + loc.getUTCMinutes() / 60 < h) d = fJourPrec(d);
  while (fWd(d) === 0 || fWd(d) === 6) d = fJourPrec(d);
  return { jour: d, due: Date.parse(d + "T00:00:00Z") + h * 3600e3 - offP };
}
// Dernière séance de New York close depuis au moins `grace` minutes
function fSeance(now, offNY, grace) {
  const loc = new Date(now + offNY); let d = fYmd(loc);
  if (loc.getUTCHours() * 60 + loc.getUTCMinutes() < 16 * 60 + grace) d = fJourPrec(d);
  while (fWd(d) === 0 || fWd(d) === 6 || F_FERIES_US.includes(d)) d = fJourPrec(d);
  return { jour: d, due: Date.parse(d + "T00:00:00Z") + (16 * 60 + grace) * 60e3 - offNY };
}
function fGhApi(env, chemin, init = {}) {
  return fetch("https://api.github.com/repos/" + F_REPO_APPLI + chemin, Object.assign({}, init, {
    headers: { Authorization: "Bearer " + (env.GH_ACTIONS_TOKEN || env.GH_TOKEN), Accept: "application/vnd.github+json", "User-Agent": "le-desk-horloge", "Content-Type": "application/json" } }));
}
async function horloge(env, now, offP) {
  const loc = new Date(now + offP), jour = fYmd(loc), wd = loc.getUTCDay() || 7, mn = loc.getUTCHours() * 60 + loc.getUTCMinutes();
  for (const c of F_CRENEAUX) {
    let [h, m] = c.hm.split(":").map(Number), cle = c.id + ":" + jour;
    if (!c.jours.includes(wd)) continue;
    if (c.tous) {   // créneau qui revient (toutes les c.tous minutes de hm à fin) : une seule entrée, la dernière
      const [fh, fm] = c.fin.split(":").map(Number), d0 = h * 60 + m;
      if (mn < d0 || mn > fh * 60 + fm) continue;
      const pas = d0 + Math.floor((mn - d0) / c.tous) * c.tous; h = Math.floor(pas / 60); m = pas % 60; cle = c.id;
      if (F_H[cle] && F_H[cle].ok && F_H[cle].slot === jour + " " + pas) continue;
    } else {
      if (mn < h * 60 + m || mn >= h * 60 + m + 15) continue;
      if (F_H[cle] && F_H[cle].ok) continue;
    }
    const depuis = new Date(Date.parse(jour + "T00:00:00Z") + (h * 60 + m) * 60e3 - offP).toISOString().slice(0, 19) + "Z";
    const e = { creneau: c.id, wf: c.wf, nom: c.nom, prevu: depuis, essai: new Date(now).toISOString() };
    if (c.tous) e.slot = jour + " " + (h * 60 + m);
    try {
      NREQ++;
      const r = await fGhApi(env, "/actions/workflows/" + c.wf + "/runs?per_page=1&created=" + encodeURIComponent(">=" + depuis));
      if (r.ok && (await r.json()).total_count > 0) { e.ok = true; e.etat = "déjà lancé"; }
      else {
        NREQ++;
        const d = await fGhApi(env, "/actions/workflows/" + c.wf + "/dispatches", { method: "POST", body: JSON.stringify(c.inputs ? { ref: "main", inputs: c.inputs } : { ref: "main" }) });
        e.ok = d.status === 204;
        e.etat = e.ok ? "lancé" : "refusé par GitHub (" + d.status + ")" + (d.status === 403 || d.status === 404 ? " : le jeton du serveur n'a pas le droit Actions sur Le_Desk" : "");
      }
    } catch (x) { e.ok = false; e.etat = "erreur : " + String(x).slice(0, 120); }
    F_H[cle] = e;
  }
}
// Étapes de la boucle : où lire leur dernier passage, et quand elles auraient dû passer
async function fEtapes(env, now, offP, offNY) {
  const lit = async P => { NREQ++; const r = await ghBrut(env, P); if (r.status === 404) return null; if (!r.ok) throw new Error(P + " " + r.status); return r.json(); };
  const E = [];
  const ajoute = async (id, nom, P, lireDate, att) => {
    const e = { id, nom, attendu: att.jour };
    try { const v = await lit(P); e.derniere = v ? lireDate(v) : null; } catch (x) { e.erreur = String(x.message || x).slice(0, 120); }
    e.statut = e.erreur ? "inconnu" : e.derniere && String(e.derniere).slice(0, 10) >= att.jour ? "ok" : "retard";
    if (e.statut === "retard") e.depuisMin = Math.max(0, Math.round((now - att.due) / 60e3));
    E.push(e);
  };
  const tsJour = s => s ? fYmd(Date.parse(s) + offP) : null;
  await ajoute("brief", "Brief du matin", "data/briefs/latest.json", v => v.date, fJourOuvre(now, offP, 9.5));
  // asOf = date de la clôture lue (la veille de Bourse) : toujours en retard d'un jour, alerte chaque nuit (11 déc. 2026). On lit le jour de rédaction.
  await ajoute("macro", "Macro en un coup d'œil", "data/macro/latest.json", v => [tsJour(v.generatedAt), tsJour(v.majServeur), v.asOf].filter(Boolean).sort().pop(), fJourOuvre(now, offP, 9.5));
  await ajoute("graphiques", "Graphiques du soir", "data/meta/graphiques.json", v => v.fin ? v.jour : fJourPrec(v.jour || "2000-01-02"), fSeance(now, offNY, 90));
  await ajoute("veille", "Veille événements", VEILLE, v => v.etat && (v.etat.etape === "fini" ? v.etat.jour : fJourPrec(v.etat.jour || "2000-01-02")), fSeance(now, offNY, 120));
  await ajoute("bilan", "Rappel d'hier du brief", "data/briefs/latest.json", v => v.hier && v.hier.date, fSeance(now, offNY, 150));
  await ajoute("scanner", "Scanner", "data/meta/scanner.json", v => v.date, fJourOuvre(now, offP, 9.5));
  await ajoute("inities", "Initiés groupés", "data/meta/inities.json", v => tsJour(v.maj), fJourOuvre(now, offP, 15));
  await ajoute("idees", "Mesure des idées", "data/idees/mesures.json", v => tsJour(v.maj), fJourOuvre(now, offP, 23.5));
  const m3 = fJourOuvre(now - 2 * 864e5, offP, 9.5);
  await ajoute("mesure", "Mesure honnête", "data/meta/mesure.json", v => tsJour(v.maj), m3);
  // Veilleur du journal : un passage attendu toutes les 5 min de 8h00 à 22h30 (Paris) en semaine, en retard au-delà de 20 min ;
  // calendriers attendus chaque jour de semaine à 7h00
  let V = null, err = null;
  try { V = await lit("data/meta/veilleur.json"); } catch (x) { err = String(x.message || x).slice(0, 120); }
  const loc = new Date(now + offP), mn = loc.getUTCHours() * 60 + loc.getUTCMinutes(), ouvre = loc.getUTCDay() % 6 !== 0;
  const ev = { id: "veilleur", nom: "Veilleur du journal (SEC, communiqués, dépêches)", derniere: V && V.maj || null };
  if (err) { ev.statut = "inconnu"; ev.erreur = err; }
  else if (ouvre && mn >= 8 * 60 + 20 && mn <= 22 * 60 + 50) {
    const age = ev.derniere ? (now - Date.parse(ev.derniere)) / 60e3 : 1e9;
    ev.attendu = "toutes les 5 min"; ev.statut = age <= 20 ? "ok" : "retard"; if (age > 20) ev.depuisMin = Math.round(Math.min(age, (mn - 8 * 60)) - 5);
  } else {
    const att = fJourOuvre(now, offP, 8.4); ev.attendu = att.jour;
    ev.statut = ev.derniere && tsJour(ev.derniere) >= att.jour ? "ok" : "retard"; if (ev.statut === "retard") ev.depuisMin = Math.max(0, Math.round((now - att.due) / 60e3));
  }
  if (V && V.erreurs && V.erreurs.length) ev.alerte = V.erreurs.slice(0, 2).join(" ; ");
  E.push(ev);
  const ac = fJourOuvre(now, offP, 7.25), cm = V && V.calendrier && V.calendrier.maj;
  const ec = { id: "calendrier", nom: "Calendriers du matin (résultats, macro)", attendu: ac.jour, derniere: cm || null, statut: err ? "inconnu" : cm && tsJour(cm) >= ac.jour ? "ok" : "retard" };
  // 22 déc. 2026 : le calendrier des résultats manquait depuis 4 jours et l'étape restait verte, parce que seule la date était regardée
  const trou = ec.statut === "ok" ? [["macro", "macro"], ["resultats", "résultats"]].filter(([k]) => V.calendrier[k] == null).map(x => x[1]) : [];
  if (trou.length) { ec.statut = "retard"; ec.alerte = "calendrier absent : " + trou.join(", "); }
  if (ec.statut === "retard") ec.depuisMin = Math.max(0, Math.round((now - ac.due) / 60e3));
  E.push(ec);
  F_VC = V && V.compte && V.compte.jour === fYmd(now + offP) ? V.compte : null;
  if (VG_ETAT) {
    const m = VG_ETAT.manque || [];
    E.push({ id: "analyses", nom: "Analyses de l'Agenda (contenu lu, analyse écrite)", attendu: "8 min après chaque publication", derniere: VG_ETAT.maj,
      statut: m.length ? "retard" : "ok", depuisMin: m.length ? Math.max(...m.map(x => x.depuisMin)) : undefined,
      alerte: m.length ? m.map(x => x.nom + (x.raison ? " (" + x.raison + ")" : "")).join(" ; ").slice(0, 300) : undefined });
  }
  try {   // contrôle quotidien des règles (docs/regles-trady.md), passé à 8h45 Paris les jours ouvrés
    const RG = await lit("data/meta/regles.json"), at = fJourOuvre(now, offP, 9.0);
    if (RG) {
      const ko = (RG.regles || []).filter(r => !r.ok && r.id !== "7.2" && r.id !== "7.2b"), frais = tsJour(RG.maj) >= at.jour;
      E.push({ id: "regles", nom: "Règles de TRADY (contrôle quotidien)", attendu: at.jour, derniere: RG.maj,
        statut: frais && !ko.length ? "ok" : "retard", depuisMin: frais && !ko.length ? undefined : Math.max(60, Math.round((now - at.due) / 60e3)),
        alerte: ko.length ? ko.map(r => r.id + " " + r.regle + (r.detail ? " : " + r.detail : "")).join(" ; ").slice(0, 300) : undefined });
    }
  } catch (x) {}
  return E;
}
async function sante(env, now, opts = {}) {
  const offP = fDecal(now, "Europe/Paris"), offNY = fDecal(now, "America/New_York");
  const { v: S0, sha } = await lireJson(env, F_SANTE);
  const S = { maj: new Date(now).toISOString(), version: "1", etapes: await fEtapes(env, now, offP, offNY),
    horloge: Object.values(F_H).sort((a, b) => a.prevu < b.prevu ? 1 : -1).slice(0, 6),
    notifies: (S0 && S0.notifies) || {}, journal: { jour: fYmd(now + offP), enAttente: F_JOURNAL.length } };
  if (F_VC) Object.assign(S.journal, { depotsSec: F_VC.sec, depeches: F_VC.depeches, passages: F_VC.passages });
  // garder les derniers états d'horloge connus si cette copie du serveur n'a rien vu
  if (!S.horloge.length && S0 && S0.horloge) S.horloge = S0.horloge;
  const jour = fYmd(now + offP), tard = S.etapes.filter(e => e.statut === "retard" && e.depuisMin >= 60 && S.notifies[e.id] !== jour);
  S.horloge.filter(h => h.ok === false && S.notifies["h:" + h.creneau] !== jour).forEach(h => tard.push({ id: "h:" + h.creneau, nom: "Lancement de " + h.nom, horloge: h }));
  if (opts.ecrire === false) return S;
  // 15 déc. 2026 (audit : 400 envois « Santé » par jour, chaque copie du serveur écrivait toutes les 15 min) : on n'écrit
  // que si la dernière écriture, toutes copies confondues, a au moins 14 min ou s'il y a une alerte à envoyer.
  if (!opts.force && !tard.length && S0 && S0.maj && now - Date.parse(S0.maj) < 14 * 60e3) return S;
  if (tard.length) {
    try {
      await pousser(env, { title: "TRADY : " + (tard.length > 1 ? tard.length + " étapes en retard" : "étape en retard"),
        body: tard.map(e => e.nom + (e.horloge ? " : " + e.horloge.etat : " : attendu " + e.attendu)).join(" ; ").slice(0, 300), tag: "desk-sante" });
      tard.forEach(e => S.notifies[e.id] = jour);
    } catch (x) {}
  }
  Object.keys(S.notifies).forEach(k => { if (S.notifies[k] < fJourPrec(fJourPrec(jour))) delete S.notifies[k]; });
  NREQ++;
  await gh(env, F_SANTE, { method: "PUT", body: JSON.stringify({ message: "Santé : " + S.etapes.filter(e => e.statut === "ok").length + " étapes sur " + S.etapes.length + " à l'heure", content: b64e(JSON.stringify(S, null, 1) + "\n"), sha }) });
  return S;
}
// Journal d'événements : les autres parties du serveur appellent journaliser() ; l'écriture se fait par paquets
function journaliser(ev) {
  if (!ev || !F_TYPES.includes(ev.type) || !ev.quand || !ev.titre || !ev.source) return false;   // contrôle d'entrée minimal
  ev.id = ev.id || (ev.type + ":" + (ev.tickers || []).join(",") + ":" + ev.quand + ":" + ev.titre).slice(0, 200);
  F_JOURNAL.push(ev);
  return true;
}
// Étiquettes personnelles de tHIBS (data/etiquettes/agenda.json, posées dans l'appli) : le serveur les relit (au plus toutes les 10 min)
// et pose e.etq sur les événements du journal dont le titre contient un mot clé, sans IA. Mots clés = champ m de l'étiquette
// (m vide = jamais d'office), sinon son nom. Le choix fait à la main dans l'appli reste prioritaire. Même règle dans index.html (etqAu).
const ETQ_P = { l: null, a: 0 };
const etqSans = s => " " + String(s || "").toLowerCase().normalize("NFD").replace(/[\u0300-\u036f]/g, "").replace(/[^a-z0-9]+/g, " ") + " ";
async function etqListe(env) {
  if (Date.now() - ETQ_P.a < 10 * 60e3) return ETQ_P.l;
  ETQ_P.a = Date.now();
  try { NREQ++; const { v } = await lireJson(env, "data/etiquettes/agenda.json"); ETQ_P.l = v && Array.isArray(v.liste) ? v.liste : null; } catch (x) {}
  return ETQ_P.l;
}
function etqPoser(L, e) {
  if (!L || !L.length || e.etq) return;
  const t = etqSans(e.titre);
  for (const l of L) {
    const M = (Array.isArray(l.m) ? l.m : [l.n]).map(m => etqSans(m).trim()).filter(m => m.length >= 3);
    if (M.some(m => t.includes(" " + m))) { e.etq = l.n; return; }
  }
}
// Titres liés (8 déc. 2026) : table fixe data/meta/liens.json (générée par scripts/liens.py, liens établis seulement :
// concurrent direct, client ou fournisseur majeur, sensibilité macro de manuel). Pose e.lies = [[ticker, raison]], sans IA.
// L'appli n'en garde que les titres de la watchlist ; même règle dans index.html (lienDe) en secours.
const LIENS_P = { v: null, a: 0 };
async function liensTable(env) {
  if (Date.now() - LIENS_P.a < 30 * 60e3) return LIENS_P.v;
  LIENS_P.a = Date.now();
  try { NREQ++; const { v } = await lireJson(env, "data/meta/liens.json"); LIENS_P.v = v && v.societes ? v : null; } catch (x) {}
  return LIENS_P.v;
}
function lienDe(T, e) {
  const d = e.donnees || {}, out = [], vu = new Set(e.tickers || []), add = (t, r) => { if (!vu.has(t)) { vu.add(t); out.push([t, r]); } };
  if ((T.types || []).includes(e.type)) for (const s of e.tickers || []) for (const [t, r] of T.societes[s] || []) add(t, r);
  if (e.type === "chiffre_macro" || e.type === "banque_centrale") {
    const D = [d, ...(e.groupe || []).map(x => x.donnees || {})];
    for (const R of T.macro || []) if (D.some(x => x.pays === R.pays && (x.importance || 0) >= R.imp && new RegExp(R.re).test(x.titreOriginal || ""))) for (const [t, r] of R.lies) add(t, r);
  }
  return out;
}
function liensPoser(T, e) { if (!T) return; const L = lienDe(T, e); if (L.length) e.lies = L; else delete e.lies; }
async function ecrireJournal(env, now) {
  if (!F_JOURNAL.length) return 0;
  const offP = fDecal(now, "Europe/Paris"), par = {};
  for (const e of F_JOURNAL.splice(0)) (par[fYmd(Date.parse(e.quand) + offP)] = par[fYmd(Date.parse(e.quand) + offP)] || []).push(e);
  let n = 0;
  for (const [jour, evs] of Object.entries(par)) {
    const P = "data/journal/" + jour + ".json", { v, sha } = await lireJson(env, P), J = v || { jour, evenements: [] }, vus = new Set(J.evenements.map(e => e.id));
    for (const e of evs) if (!vus.has(e.id)) { e.vu = new Date(now).toISOString(); J.evenements.push(e); vus.add(e.id); n++; }
    const L = await etqListe(env); J.evenements.forEach(e => etqPoser(L, e));   // aussi les lignes écrites par le veilleur
    const T = await liensTable(env); J.evenements.forEach(e => liensPoser(T, e));
    J.evenements.sort((a, b) => a.quand < b.quand ? -1 : 1); J.maj = new Date(now).toISOString();
    NREQ += 2;
    await gh(env, P, { method: "PUT", body: JSON.stringify({ message: "Journal : " + jour + ", " + evs.length + " événement(s)", content: b64e(JSON.stringify(J, null, 1) + "\n"), sha }) });
  }
  return n;
}
async function fondations(env, now, chaud) {
  const offP = fDecal(now, "Europe/Paris");
  try { await horloge(env, now, offP); } catch (x) {}
  if (chaud || NREQ > 25) return;
  if (F_JOURNAL.length >= 20 || (F_JOURNAL.length && now - F_SANTE_A > 5 * 60e3)) { try { await ecrireJournal(env, now); } catch (x) {} }
  if (now - F_SANTE_A >= 15 * 60e3) { F_SANTE_A = now; try { await sante(env, now); } catch (x) {} }
}

// ---------- Relais du veilleur (refonte, étape 2) ----------
// Le veilleur tourne dans GitHub Actions (dépôt public, aucun secret) ; il demande à GitHub un jeton OIDC (audience
// le-desk-veilleur) que ce serveur vérifie (signature de GitHub, dépôt Le_Desk, workflow journal.yml, branche main ou claude/…)
// avant de relayer la lecture ou l'écriture d'une courte liste de fichiers du dépôt de données. Le contenu passe tel quel.
const R_JWKS = { cles: null, a: 0 };
const R_LIRE = /^data\/(macro\/latest\.json|danger\/\d{4}-\d{2}-\d{2}\.json|meta\/(agenda_bilan|danger|libIndex|liens|pistes|pistes_stats|inities|veilleur|veilleur_essai|officiel|officiel_essai|sauts|scanner|suivi|regles)\.json|reactions\/(\d{4}-\d{2}|stats|stats-appli|essai)\.json|agenda\/archive\.json|watchlist\/main\.json|briefs\/latest\.json|journal\/\d{4}-\d{2}-\d{2}\.json|idees\/(main|mesures)\.json)$/;
const R_ECRIRE = /^data\/(macro\/latest\.json|briefs\/latest\.json|danger\/\d{4}-\d{2}-\d{2}\.json|meta\/(agenda_bilan|danger|pistes|pistes_stats|veilleur|veilleur_essai|officiel|officiel_essai|scanner|suivi|regles)\.json|reactions\/(\d{4}-\d{2}|stats|stats-appli|essai)\.json|agenda\/archive\.json|journal\/\d{4}-\d{2}-\d{2}\.json|idees\/mesures\.json)$/;
const rB64 = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4)), c => c.charCodeAt(0));
const R_WF = ["journal", "officiel", "scanner", "pistes", "reactions", "macro", "controle-regles", "idees"];
// Adresses protégées (28 déc. 2026) : essais et relances (« -go », « -test »...) dépensent des appels d'IA ou écrivent des données.
// Les trois routes de GitHub Actions demandent le jeton OIDC de leur workflow ; les autres, la clé facultative ADMIN_KEY du Worker
// (en-tête Authorization: Bearer ...). Sans ADMIN_KEY, elles sont fermées. L'horloge n'y passe pas : elle appelle les fonctions directement.
// Restent ouvertes : /push-test (bouton de l'appli, limité à l'appareil qui le demande) et ?test=1 (diagnostic sans IA).
const ACCES_WF = { "/mesure-donnees": "mesure", "/mesure-copier": "mesure", "/inities-notifier": "inities" };
async function accesRefuse(req, env, url) {
  const p = url.pathname, wf = ACCES_WF[p];
  if (!wf && !(p !== "/push-test" && /-(go|test|annuler|modeles)$/.test(p)) && !(url.searchParams.get("test") === "2")) return null;
  if (env.ADMIN_KEY && req.headers.get("Authorization") === "Bearer " + env.ADMIN_KEY) return null;
  let pourquoi = "adresse réservée";
  if (wf) { try { pourquoi = await oidcOk(req, {}, [wf]); } catch (e) { pourquoi = "jeton illisible"; } if (pourquoi === true) return null; }
  return Response.json({ erreur: pourquoi }, { status: 401, headers: CORS });
}
async function oidcOk(req, ctx = {}, permis = R_WF) {
  const m = /^Bearer ([\w-]+)\.([\w-]+)\.([\w-]+)$/.exec(req.headers.get("Authorization") || "");
  if (!m) return "jeton absent ou illisible";
  const td = new TextDecoder(), H = JSON.parse(td.decode(rB64(m[1]))), P = JSON.parse(td.decode(rB64(m[2]))), t = Date.now() / 1000;
  if (P.iss !== "https://token.actions.githubusercontent.com" || P.aud !== "le-desk-veilleur") return "émetteur ou audience refusés";
  if (String(P.repository || "").toLowerCase() !== F_REPO_APPLI.toLowerCase()) return "dépôt refusé";
  const wf = /\/\.github\/workflows\/([\w-]+)\.yml@refs\/heads\/(main|claude\/[\w.\-]+)$/.exec(P.workflow_ref || "");
  if (!wf || !permis.includes(wf[1])) return "workflow refusé";
  if (!(P.exp > t && (P.nbf || 0) <= t + 60)) return "jeton expiré";
  if (!R_JWKS.cles || Date.now() - R_JWKS.a > 6 * 3600e3 || !R_JWKS.cles.some(k => k.kid === H.kid)) {
    const r = await fetch("https://token.actions.githubusercontent.com/.well-known/jwks");
    if (!r.ok) return "clés de GitHub illisibles (" + r.status + ")";
    R_JWKS.cles = (await r.json()).keys || []; R_JWKS.a = Date.now();
  }
  const jwk = R_JWKS.cles.find(k => k.kid === H.kid);
  if (!jwk || H.alg !== "RS256") return "clé de signature inconnue";
  const cle = await crypto.subtle.importKey("jwk", { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: "RS256", ext: true }, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["verify"]);
  const ok = await crypto.subtle.verify("RSASSA-PKCS1-v1_5", cle, rB64(m[3]), new TextEncoder().encode(m[1] + "." + m[2]));
  ctx.wf = (/workflows\/([\w-]+)\.yml@/.exec(P.workflow_ref) || [])[1];
  return ok ? true : "signature invalide";
}
async function relaisGh(req, env, url) {
  if (!env.GH_TOKEN) return Response.json({ erreur: "pas de jeton GitHub sur le serveur" }, { status: 503 });
  const ctx = {}, pourquoi = await oidcOk(req, ctx);
  if (pourquoi !== true) return Response.json({ erreur: pourquoi }, { status: 401 });
  const P = url.searchParams.get("p") || "";
  // Le scanner lit des centaines de fiches et de graphiques : une seule archive du dépôt de données, pour scanner.yml seulement
  if (P === "@archive" && req.method === "GET") {
    if (ctx.wf !== "scanner" && ctx.wf !== "controle-regles") return Response.json({ erreur: "archive réservée au scanner et au contrôle des règles" }, { status: 403 });
    const r = await fetch(`https://api.github.com/repos/${env.GH_REPO || "thibaultgalzox-alt/le_desk_data"}/tarball/main`, {
      headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "le-desk-relais" } });
    return new Response(r.body, { status: r.status, headers: { "Content-Type": "application/gzip", "Cache-Control": "no-store" } });
  }
  const permis = req.method === "GET" ? R_LIRE.test(P) : req.method === "PUT" ? R_ECRIRE.test(P) : false;
  if (!permis) return Response.json({ erreur: "fichier ou méthode refusés" }, { status: 403 });
  const brut = req.headers.get("Accept") === "application/vnd.github.raw+json";
  const r = await fetch(`https://api.github.com/repos/${env.GH_REPO || "thibaultgalzox-alt/le_desk_data"}/contents/${P}`, {
    method: req.method, body: req.method === "PUT" ? await req.text() : undefined,
    headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: brut ? "application/vnd.github.raw+json" : "application/vnd.github+json", "User-Agent": "le-desk-relais", "Content-Type": "application/json" } });
  return new Response(r.body, { status: r.status, headers: { "Content-Type": r.headers.get("Content-Type") || "application/json", "Cache-Control": "no-store" } });
}

// ---------- Édition publique (stores, 28 déc. 2026) ----------
// L'appli des stores (dossier appli-stores) lit ici les données communes, sans jeton GitHub ni compte. Chaque appareil envoie son
// identifiant d'achat anonyme (X-Trady-Id, créé par RevenueCat) ; le serveur demande à RevenueCat son abonnement et ne livre que ce
// qui va avec. Sans clé RC_KEY (secret du Worker), tout le monde est en gratuit : jamais d'accès payant par défaut.
// Les données personnelles (watchlist, idées, progression) ne passent jamais ici : elles restent sur le téléphone de chacun.
//   /pub/d?p=briefs/latest   une donnée     /pub/moi   niveau de l'appareil     /pub/ia   assistant (Pro)
const PUB_T = "[A-Za-z0-9._\\-]{1,24}", PUB_J = "\\d{4}-\\d{2}-\\d{2}";
const PUB_REGLES = [
  [0, new RegExp(`^(briefs/latest|macro/(latest|lecture)|agenda/archive|cache/cal2|meta/(liens|library|libIndex|bourses|meteo|chartsIndex|etfIndex|fondIndex|veille|audit|coince|agenda_bilan)|journal/${PUB_J}|charts/${PUB_T}|lib/${PUB_T}|fond/${PUB_T})$`)],
  [1, new RegExp(`^(briefs/soir|scenarios/semaine|theses/${PUB_T}|meta/(etoiles|etoiles_ev)|reactions/(\\d{4}-\\d{2}|stats|stats-appli)|pourquoi/${PUB_J})$`)],
  [2, new RegExp(`^(meta/(danger|inities|scanner|suivi|retro|concurrents)|concurrents/${PUB_T})$`)]];
const PUB_NIV = ["gratuit", "plus", "pro"], PUB_ID = /^\$RCAnonymousID:[0-9a-f]{32}$/;
// Comptes (29 déc. 2026) : projet Supabase, adresse et clé publique (sb_publishable_, faite pour être visible). Les mêmes que dans compte.js.
const SUPA = { url: "https://mhnzhilujuwkfosfahem.supabase.co", cle: "sb_publishable_qmj0nWX6GHd3HNcdFalzzg_lFQbwgKm" };
const PUB_FICHES = 3, PUB_FICHES_IP = 60, PUB_VU = new Map(), PUB_CPT = new Map();
const PUB_ABO = new Map(), PUB_IA_JOUR = 20;
// Textes réservés aux abonnés, retirés à toute profondeur du brief, de l'Agenda et du journal en gratuit
const PUB_PAYANT = new Set(["analyse", "lecture", "siPlusHaut", "siPlusBas", "pourquoi"]);
function pubSans(v) {
  if (Array.isArray(v)) return v.map(pubSans);
  if (!v || typeof v !== "object") return v;
  const o = {}; for (const k in v) if (!PUB_PAYANT.has(k)) o[k] = pubSans(v[k]); return o;
}
function pubFiltre(p, v, niv) {
  if (p === "meta/veille" && v && v.etat) v.etat.wl = [];            // la liste personnelle du propriétaire ne sort jamais
  if (niv > 0) return v;
  if (p.startsWith("lib/") || p.startsWith("fond/")) { delete v.these; delete v.theses; return v; }
  if (p === "briefs/latest") {
    v = pubSans(v); v.contexte = (v.contexte || []).slice(0, 1); v.dossiers = []; v.secteurs = [];
    if (v.hier) { v.hier.bilan = (v.hier.bilan || []).slice(0, 1); delete v.hier.mouvements; delete v.hier.retenir; }
    return v;
  }
  return p.startsWith("journal/") || p === "agenda/archive" ? pubSans(v) : v;
}
// Les textes écrits pour le propriétaire (« ta watchlist », son nom) deviennent neutres
const pubTexte = t => t.replace(/ depuis le PC de tHIBS/g, "").replace(/([Dd])ans (?:ta|la) watchlist/g, (m, d) => (d === "D" ? "P" : "p") + "armi les titres suivis").replace(/ (sur|de) (ta|la) watchlist/g, " $1 les titres suivis").replace(/de les titres/g, "des titres").replace(/sur les titres/g, "parmi les titres").replace(/tHIBS|Thibault/g, "TRADY");
async function pubNiveau(env, id) {
  if (!env.RC_KEY || !id) return 0;
  const vu = PUB_ABO.get(id), now = Date.now(); if (vu && now - vu.a < (vu.n ? 10 : 1) * 60e3) return vu.n;
  const r = await fetch("https://api.revenuecat.com/v1/subscribers/" + encodeURIComponent(id), { headers: { Authorization: "Bearer " + env.RC_KEY, Accept: "application/json" } });
  if (!r.ok) { if (vu && now - vu.a < 24 * 3600e3) return vu.n; throw new Error("abonnement illisible (" + r.status + ")"); }   // panne : le dernier niveau connu tient 24 h
  const E = ((await r.json()).subscriber || {}).entitlements || {};
  const actif = k => { const e = E[k]; return !!e && (e.expires_date === null || Math.max(Date.parse(e.expires_date) || 0, Date.parse(e.grace_period_expires_date || 0) || 0) > now); };
  const n = actif("pro") ? 2 : actif("plus") ? 1 : 0;
  if (PUB_ABO.size > 5000) PUB_ABO.clear(); PUB_ABO.set(id, { n, a: now }); return n;
}
const supaDe = env => env.SUPABASE_URL ? { url: env.SUPABASE_URL, cle: env.SUPABASE_CLE } : SUPA;
async function supaRpc(env, jeton, nom, corps) {
  const S = supaDe(env);
  return fetch(S.url + "/rest/v1/rpc/" + nom, { method: "POST", headers: { apikey: S.cle, Authorization: "Bearer " + jeton, "Content-Type": "application/json" }, body: JSON.stringify(corps || {}) });
}
// Qui appelle ? Un compte connecté (jeton vérifié par Supabase) ou, à défaut, l'identifiant d'achat anonyme de l'appareil.
// L'identifiant d'un compte n'est jamais accepté dans X-Trady-Id : il est visible dans les discussions, chacun pourrait l'emprunter.
async function pubQui(req, env) {
  const jeton = (/^Bearer ([\w-]+\.[\w-]+\.[\w-]+)$/.exec(req.headers.get("Authorization") || "") || [])[1];
  if (jeton && supaDe(env).url) {
    const now = Date.now(); let c = PUB_CPT.get(jeton);
    if (!c || now - c.a > 60e3) {
      const r = await supaRpc(env, jeton, "mon_compte");
      if (r.status === 401 || r.status === 403) return { refus: "session" };
      if (!r.ok) throw new Error("compte illisible (" + r.status + ")");
      const m = await r.json(); if (!m || !m.id) return { refus: "session" };
      c = { a: now, m }; if (PUB_CPT.size > 5000) PUB_CPT.clear(); PUB_CPT.set(jeton, c);
    }
    // essai d'une offre par le propriétaire : le niveau essayé vaut tel quel, sans relire ses achats
    if (c.m.essai != null) return { id: c.m.id, jeton, pseudo: c.m.pseudo, niv: c.m.niveau, essai: true };
    return { id: c.m.id, jeton, pseudo: c.m.pseudo, niv: c.m.niveau >= 2 ? 2 : Math.max(c.m.niveau || 0, await pubNiveau(env, c.m.id)) };
  }
  const id = req.headers.get("X-Trady-Id") || "", bon = PUB_ID.test(id);
  return { id: bon ? id : "", niv: bon ? await pubNiveau(env, id) : 0 };
}
// Limite du jour : par compte dans Supabase, sinon par adresse, en mémoire (garde-fou contre l'aspiration, l'appli compte elle-même sur le téléphone)
async function pubLimite(req, env, q, genre, cle, max) {
  // Des comptes jetables (confirmation par e-mail pas encore exigée) ne doivent pas multiplier les fiches gratuites : plafond par adresse en plus du compte
  if (q.jeton && genre === "fiche" && !q.essai) { const ki = iaJour() + "ficheIP" + (req.headers.get("CF-Connecting-IP") || "?"); let Si = PUB_VU.get(ki); if (!Si) { if (PUB_VU.size > 5000) PUB_VU.clear(); PUB_VU.set(ki, Si = new Set()); } if (!Si.has(cle) && Si.size >= PUB_FICHES_IP) return -1; Si.add(cle); }
  if (q.jeton) { const r = await supaRpc(env, q.jeton, "compter", { p_genre: genre, p_cle: cle, p_max: max }); if (!r.ok) throw new Error("compteur illisible (" + r.status + ")"); return Number(await r.json()); }
  const k = iaJour() + genre + (genre === "ia" ? q.id : req.headers.get("CF-Connecting-IP") || "?"), m = genre === "ia" ? max : PUB_FICHES_IP;
  let S = PUB_VU.get(k); if (!S) { if (PUB_VU.size > 5000) PUB_VU.clear(); PUB_VU.set(k, S = new Set()); }
  if (!S.has(cle)) { if (S.size >= m) return -1; S.add(cle); } return m - S.size;
}
// Version d'essai de l'édition des stores dans un navigateur (iPhone sans compte Apple) : fichiers du dossier essai-stores du dépôt public.
// Servie d'ici, et non de GitHub Pages, pour ne pas partager la mémoire du navigateur avec l'appli personnelle.
const ESSAI_T = { html: "text/html; charset=utf-8", js: "text/javascript; charset=utf-8", css: "text/css; charset=utf-8", png: "image/png", woff2: "font/woff2", webmanifest: "application/manifest+json", mp3: "audio/mpeg", wav: "audio/wav", txt: "text/plain; charset=utf-8" };
async function essaiStores(url, ctx, env) {
  if (url.pathname === "/essai") return Response.redirect(url.origin + "/essai/", 302);
  const f = url.pathname.slice(7) || "index.html", type = ESSAI_T[f.split(".").pop()], v = /^[0-9a-f]{12}$/.test(url.searchParams.get("v") || "") ? url.searchParams.get("v") : "";
  if (!type || !/^[\w\-./]+$/.test(f) || f.includes("..")) return new Response("Introuvable", { status: 404 });
  // la page et le numéro de version ne sont jamais gardés par le navigateur ; les fichiers portent la version dans leur adresse
  const vif = /^(index\.html|version-essai\.txt)$/.test(f), C = caches.default, cle = new Request("https://cache.trady/essai2/" + f + "?v=" + v); let r = await C.match(cle);
  if (!r) {
    // l'API GitHub d'abord : raw.githubusercontent.com garde l'ancien fichier jusqu'à 5 minutes
    let g = await fetch("https://api.github.com/repos/thibaultgalzox-alt/Le_Desk/contents/essai-stores/" + f + "?ref=main", { headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github.raw+json", "User-Agent": "le-desk-agenda" } });
    if (!g.ok) g = await fetch("https://raw.githubusercontent.com/thibaultgalzox-alt/Le_Desk/main/essai-stores/" + f);
    if (!g.ok) return new Response("Introuvable", { status: g.status === 404 ? 404 : 502 });
    r = new Response(await g.arrayBuffer(), { headers: { "Content-Type": type, "Cache-Control": "public, max-age=" + (vif ? 20 : v ? 86400 : 300), "X-Robots-Tag": "noindex" } });
    ctx.waitUntil(C.put(cle, r.clone()));
  }
  if (!vif) return r;
  const h = new Headers(r.headers); h.set("Cache-Control", "no-store"); return new Response(r.body, { headers: h });
}
async function editionPublique(req, env, ctx, url) {
  const h = Object.assign({}, iaCors(req, env).h, { "Access-Control-Allow-Headers": "Content-Type, X-Trady-Id, Authorization", "Cache-Control": "no-store" });
  const json = (o, s) => Response.json(o, { status: s || 200, headers: h });
  if (req.method === "OPTIONS") return new Response(null, { headers: h });
  let q;
  try { q = await pubQui(req, env); } catch (e) { return json({ erreur: "abonnement", message: "L'abonnement n'a pas pu être vérifié. Réessaie dans un instant." }, 503); }
  if (q.refus) return json({ erreur: q.refus, message: "Ta connexion a expiré. Reconnecte-toi." }, 401);
  const niv = q.niv;
  if (url.pathname === "/pub/moi" && req.method === "GET") return json({ niveau: PUB_NIV[niv], compte: !!q.jeton, pseudo: q.pseudo || undefined });
  if (url.pathname === "/pub/ia" && req.method === "POST") {
    if (niv < 2) return json({ erreur: "niveau", requis: "pro", message: "L'assistant fait partie de TRADY Pro." }, 402);
    let reste; try { reste = await pubLimite(req, env, q, "ia", String(Date.now()) + Math.random(), PUB_IA_JOUR); } catch (e) { return json({ erreur: "ia", message: "L'assistant ne répond pas. Réessaie dans un instant." }, 503); }
    if (reste < 0) return json({ erreur: "jour", message: "Tes " + PUB_IA_JOUR + " questions du jour sont utilisées. Elles reviennent à minuit, heure de Paris." }, 429);
    // Gemini gratuit est interdit pour des utilisateurs européens (conditions de l'API) : jamais pour l'édition publique
    const a = await assistantIA(req, Object.assign({}, env, { GEMINI_KEY: "", IA_PUBLIC: " Si la question porte sur la situation, l'argent ou le portefeuille de la personne, réponds que tu ne peux pas la conseiller, puis explique le mécanisme général." }), ctx), ah = new Headers(a.headers);
    if (!a.ok) { return json({ erreur: "ia", message: "L'assistant est très demandé en ce moment. Réessaie dans quelques minutes." }, a.status === 429 ? 429 : 502); }
    ah.set("X-Restant", String(reste)); return new Response(a.body, { headers: ah });
  }
  if (url.pathname !== "/pub/d" || req.method !== "GET") return json({ erreur: "adresse inconnue" }, 404);
  const p = url.searchParams.get("p") || "", R = PUB_REGLES.find(([, re]) => re.test(p));
  if (!R || p.includes("..")) return json({ erreur: "donnée inconnue" }, 404);
  if (niv < R[0]) return json({ erreur: "niveau", requis: PUB_NIV[R[0]] }, 402);
  if (!niv && p.startsWith("lib/")) {
    let reste; try { reste = await pubLimite(req, env, q, "fiche", p.slice(4), PUB_FICHES); } catch (e) { return json({ erreur: "compteur" }, 503); }
    if (reste < 0) return json({ erreur: "jour", requis: "plus", message: "Tu as ouvert tes " + PUB_FICHES + " fiches gratuites du jour. Elles reviennent demain." }, 402);
  }
  const C = caches.default, cle = new Request("https://cache.trady/pub/" + p); let r = await C.match(cle);
  if (!r) {
    const g = await ghBrut(env, "data/" + p + ".json");
    if (g.status !== 200 && g.status !== 404) return json({ erreur: "données indisponibles" }, 502);
    const ttl = /^(journal|briefs|scenarios)\//.test(p) || /^meta\/meteo$/.test(p) ? 60 : 600;
    r = new Response(g.status === 404 ? "null" : pubTexte(await g.text()), { headers: { "Content-Type": "application/json", "Cache-Control": "public, max-age=" + ttl } });
    ctx.waitUntil(C.put(cle, r.clone()));
  }
  const v = await r.json(); return v === null ? json({ erreur: "absent" }, 404) : json(pubFiltre(p, v, niv));
}

// ---------- Scénarios de l'Agenda (« si plus haut / si plus bas que prévu »), écrits par IA gratuite ----------
// 8 déc. 2026 : remplace la rédaction par le brief Claude de 7h45. Le serveur assemble lui-même tout le contexte (aucun token
// Claude) : chiffres de l'événement (attendu, précédent), dernières publications du même indicateur, surprises passées et
// croissance d'une société (fiche data/lib), macro du jour (data/macro/latest.json), watchlist, objectif de TRADY et notions
// déjà vues dans Apprendre. Un modèle écrit (Gemini gratuit, Groq en secours), un AUTRE modèle relit (sens des effets,
// chiffres, aucune invention), puis des règles serveur (chiffres présents dans le contexte, pas de conseil, pas de source,
// pas de tiret). Rien n'est publié si un contrôle échoue ; l'événement est retenté au tour suivant (3 essais au plus).
// Un lot de SC_LOT événements toutes les 12 minutes au plus, plafond SCEN_MAX_JOUR lots par jour (variable texte, défaut 30).
// Fichier : data/scenarios/semaine.json (l'appli le lit dans l'Agenda). Essai sans écriture : /scenarios-test ; écrire : /scenarios-go
const SC_P = "data/scenarios/semaine.json";
const SC_LOT = 5, SC_PAS = 12 * 60e3, SC_JOURS = 7;
let SC_A = 0;
// ---------- Vigie des analyses (9 déc. 2026, après AVGO puis NVDA) ----------
// Règle générale : toute carte publiée ou déposée doit avoir son contenu lu ET une analyse écrite à partir de ce contenu.
// Toutes les 3 min, quand la minute est calme : une carte du brief publiée depuis plus de 8 min dont la lecture n'est pas une
// analyse (lecture provisoire du serveur, scénario du matin recopié) est relancée : contenu relu (communiqué officiel des
// résultats, extrait du rapport 10-Q/10-K/20-F rangé par le veilleur GitHub), puis analyse selon l'importance (3/3 Claude).
// 3 relances au plus par carte ; ce qui reste sans analyse au bout de 20 min, et les cartes du journal publiées sans analyse
// depuis plus de 30 min, vont dans la pastille de santé (étape « Analyses de l'Agenda »).
let VG_A = 0, VG = {}, VG_Q = {}, VG_ETAT = null;
const VG_COPIE = /Lecture préparée ce matin|Analyse détaillée plus tard|^Le rapport est déposé|^Le rapport n'est pas déposé|^Pas d'attendu publié|^Conforme aux attentes : pas de surprise/;
function vgPauvre(e) {
  const r = e.resultat || {}, l = String(r.lecture || "");
  if (r.par === "ia") return false;
  return !l || VG_COPIE.test(l) || (e.siPlusHaut && l.includes(e.siPlusHaut.slice(0, 40))) || (e.siPlusBas && l.includes(e.siPlusBas.slice(0, 40))) || r.par === "serveur";
}
async function vigie(env, now) {
  if (!env.GH_TOKEN) return null;
  NREQ++; const doc = (await lire(env)).doc; const ev = ((doc && doc.semaine) || []).map(impWatch); await impBrief(env, ev, now);
  const manque = [], fait = [];
  for (const e of ev) {
    const r0 = e.resultat; if (!r0 || !r0.valeur || r0.provisoire || r0.essai || r0.vide) continue;
    const t = Date.parse(r0.chiffreA || r0.majA || 0), age = (now - t) / 60000;
    if (!(age >= ((e.importance || 1) >= 3 ? 8 : 25) && age < 24 * 60) || !vgPauvre(e)) continue;   // 1/3 et 2/3 : la passe des IA gratuites a la priorité
    if (/ne donnent pas le même chiffre|en désaccord/.test((r0.lecture || "") + (r0.source || ""))) { if (age >= 20) manque.push({ nom: e.nom, depuisMin: Math.round(age), raison: "sources en désaccord sur le chiffre" }); continue; }
    const cle = (e.jour + " " + e.heure + " " + e.nom).slice(0, 160), n = VG[cle] || 0;
    if (n >= 3 || NREQ > 18 || fait.length) { if (age >= 20) manque.push({ nom: e.nom, depuisMin: Math.round(age), relances: n }); continue; }
    if (VG_Q[cle] && now - VG_Q[cle] < 10 * 60e3) { if (age >= 20) manque.push({ nom: e.nom, depuisMin: Math.round(age), relances: n, raison: "quotas des IA épuisés, nouvel essai automatique dès qu'un modèle revient" }); continue; }
    VG[cle] = n + 1;
    const r = Object.assign({}, r0), tick = ((e.nom || "").match(/^\s*([A-Z][A-Z0-9]{0,5}(?:[.-][A-Z]{1,2})?)\b/) || [])[1];
    try {
      if (estDepot(e) && tick) {
        const fm = (e.nom.match(FORMES) || [])[1].toUpperCase(); let x = null;
        for (const j of [parisJour(t), parisJour(t - 864e5)]) {
          NREQ++; const { v } = await lireJson(env, "data/journal/" + j + ".json").catch(() => ({ v: null }));
          x = ((v && v.evenements) || []).filter(y => String(y.id).startsWith("sec:") && (y.tickers || []).includes(tick) && y.donnees && String(y.donnees.forme).toUpperCase() === fm).pop() || x;
          if (x) break;
        }
        if (/ déposé sur EDGAR/.test(r.valeur) && !(x && x.donnees.extrait)) { if (age >= 20) manque.push({ nom: e.nom, depuisMin: Math.round(age), relances: n + 1, raison: "extrait du rapport pas encore lu par le veilleur" }); continue; }
        r.depot = { statut: r.valeur, extraitDuRapport: x && x.donnees.extrait || null, lien: x && x.lien || null };
      } else if (e.type === "resultats" && tick) {
        const c = await chiffresCommunique(env, e, tick, now, evAt(e, now) || t); if (c) r.communique = c.communique;
      }
      NREQ += 6;
      const a = await analyser(env, e, r, doc, "annonce");
      if (a.texte) {
        const r2 = Object.assign({}, r0, { lecture: a.texte, source: (r0.source || "") + " ; " + (a.etiquette || "analyse Claude") + " (relancée par la vigie)" });
        if (await ecrireRes(env, e, r2, now, "ia")) { fait.push(e.nom); await notifier(env, e, r2, "analyse"); continue; }
      }
      // quota des IA épuisé (ou analyse bloquée par un plafond) : la relance ne compte pas parmi les 3, nouvel essai dans 10 min
      if (a.quota || /plafond|pause jusqu'à|réservation/.test(a.bloque || "")) { VG[cle] = n; VG_Q[cle] = now; }
      if (age >= 20) manque.push({ nom: e.nom, depuisMin: Math.round(age), relances: VG[cle], raison: String(a.bloque || a.rejet || a.erreur || "analyse vide").slice(0, 120) });
    } catch (x) { if (age >= 20) manque.push({ nom: e.nom, depuisMin: Math.round(age), relances: n + 1, raison: String(x).slice(0, 120) }); }
  }
  // cartes du journal du jour publiées sans analyse depuis plus de 30 min (journalAnalyses les traite dans les 6 h)
  try {
    const offP = fDecal(now, "Europe/Paris"), jour = fYmd(now + offP);
    NREQ++; const { v: J } = await lireJson(env, "data/journal/" + jour + ".json");
    const C = await scContexte(env, now), wl = new Set(C.watchlist.titres.map(w => w.t));
    const briefTk = new Set(ev.filter(x => x.type === "resultats" || estDepot(x)).map(x => ((x.nom || "").match(/^\s*([A-Z][A-Z0-9.]{0,9})\b/) || [])[1]).filter(Boolean));
    for (const E of (J && J.evenements) || []) {
      const d = E.donnees || {}, age = (now - Date.parse(E.quand)) / 60000;
      const an = E.analyse;
      if ((an && (an.texte || an.ref)) || age < 30 || age > 30 * 60) continue;
      const pub = (E.type === "chiffre_macro" || E.type === "banque_centrale") ? d.publie != null && jImpServeur(E, wl) >= 2
        : jSocDue(E, wl) && !briefTk.has((E.tickers || [])[0]);
      if (pub) manque.push({ nom: E.titre, depuisMin: Math.round(age), raison: an && an.refus ? "analyse refusée (" + (an.essais || 1) + "/" + J_ESSAIS + ") : " + String(an.refus).slice(0, 90) : an && an.vide ? "rien à lire (ni texte, ni dépêche, ni cours)" : "carte du journal sans analyse" });
    }
  } catch (x) {}
  VG_ETAT = { maj: new Date(now).toISOString(), manque: manque.slice(0, 8), relancees: fait };
  return VG_ETAT;
}
const SC_CACHE = new Map();   // chemin -> { v, a }
async function scLire(env, P, ttl) {
  const c = SC_CACHE.get(P);
  if (c && Date.now() - c.a < ttl) return c.v;
  NREQ++;
  let v = null; try { v = (await lireJson(env, P)).v; } catch (x) { if (c) return c.v; }
  SC_CACHE.set(P, { v, a: Date.now() });
  return v;
}
const scBase = e => String(e.titre || "").replace(/,\s*[^()]*?(?=\s*\(|$)/, "");
const scTk = e => (e.tickers && e.tickers[0]) || String(e.titre || "").split(" ")[0];
const scNum = s => String(s).replace(/\s/g, "");
function scParis(iso) { return new Date(iso).toLocaleString("fr-FR", { timeZone: "Europe/Paris", weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" }); }

async function scenarios(env, now, opts = {}) {
  if (!env.GH_TOKEN) return { saute: "pas de jeton GitHub" };
  if (!env.GEMINI_KEY && !env.GROQ_KEY) return { saute: "aucune clé IA" };
  NREQ++;
  const { v, sha } = await lireJson(env, SC_P);
  const S = v || {};
  S.ev = S.ev || {}; S.sc = S.sc || {}; S.echec = S.echec || {}; S.hist = S.hist || {}; S.pause = S.pause || {};
  const jour = parisJour(now);
  if (!S.cpt || S.cpt.jour !== jour) S.cpt = { jour, lots: 0, ok: 0, refus: 0 };
  if (!opts.force && S.der && now - Date.parse(S.der) < SC_PAS) return { saute: "dernier lot il y a moins de 12 min" };
  if (!opts.force && S.cpt.lots >= (Number(env.SCEN_MAX_JOUR) || 30)) return { saute: "plafond du jour atteint" };
  // 1) Journal : hier (pour les chiffres publiés) puis les 7 jours à venir
  const jours = []; for (let k = -1; k <= SC_JOURS; k++) jours.push(parisJour(now + k * 864e5));
  const docs = await Promise.all(jours.map((d, i) => scLire(env, "data/journal/" + d + ".json", i <= 1 ? 10 * 60e3 : 30 * 60e3)));
  const tous = docs.flatMap(J => (J && J.evenements) || []);
  // Mémoire des publications : même pays + même indicateur, 6 dernières valeurs
  for (const e of tous) {
    const d = e.donnees || {}; if (d.publie == null || d.publie === "" || !d.titreOriginal) continue;
    const hk = (d.pays || "") + "|" + d.titreOriginal, L = S.hist[hk] = S.hist[hk] || [];
    if (!L.some(x => x.q === e.quand)) { L.push({ q: e.quand, per: d.periode || null, publie: d.publie, attendu: d.attendu ?? null }); L.sort((a, b) => a.q < b.q ? -1 : 1); S.hist[hk] = L.slice(-6); }
  }
  // 2) Groupes (comme l'appli : même heure + même nom de base), seulement à venir
  const AG = ["chiffre_macro", "banque_centrale", "resultats", "depot_reglementaire", "evenement_societe", "conference"];
  const G = new Map();
  for (const e of tous) {
    if (!AG.includes(e.type) || Date.parse(e.quand) < now) continue;
    if (e.type === "resultats" && String(e.id).startsWith("sec:")) continue;
    const gk = (e.type === "chiffre_macro" || e.type === "banque_centrale") ? e.quand + "|" + scBase(e) : e.id;
    const g = G.get(gk); if (g) g.push(e); else G.set(gk, [e]);
  }
  const sig = L => JSON.stringify(L.map(e => [e.quand, (e.donnees || {}).attendu ?? null, (e.donnees || {}).precedent ?? null, (e.donnees || {}).bpaAttendu ?? null]));
  for (const [gk, L] of G) for (const e of L) S.ev[e.id] = gk;
  const aFaire = [...G.entries()].filter(([gk, L]) => (!S.sc[gk] || S.sc[gk].sig !== sig(L)) && !((S.echec[gk] || {}).n >= 3 && (S.echec[gk] || {}).sig === sig(L)))
    .sort((a, b) => {
      const ia = Math.max(...a[1].map(e => (e.donnees || {}).importance ?? 1)), ib = Math.max(...b[1].map(e => (e.donnees || {}).importance ?? 1));
      const pa = Date.parse(a[1][0].quand) - now < 48 * 36e5 ? 0 : 1, pb = Date.parse(b[1][0].quand) - now < 48 * 36e5 ? 0 : 1;
      return pa - pb || ib - ia || (a[1][0].quand < b[1][0].quand ? -1 : 1);
    });
  // nettoyage : groupes passés depuis plus de 3 jours
  const vivants = new Set(Object.values(S.ev));
  for (const id of Object.keys(S.ev)) { const gk = S.ev[id], q = String(gk).split("|")[0]; if (/^\d{4}-/.test(q) && Date.parse(q) < now - 3 * 864e5) delete S.ev[id]; }
  for (const gk of Object.keys(S.sc)) if (Date.parse(S.sc[gk].q || 0) < now - 3 * 864e5) delete S.sc[gk];
  for (const gk of Object.keys(S.echec)) if (!vivants.has(gk)) delete S.echec[gk];
  S.reste = aFaire.length;
  if (!aFaire.length) { S.der = new Date(now).toISOString(); return opts.ecrire === false ? { reste: 0 } : await scEcrire(env, S, sha, "Scénarios : rien à écrire"); }
  // 3) Lot : au plus SC_LOT groupes, dont au plus 4 résultats de société (une fiche lue par société)
  const lot = []; let nSoc = 0;
  for (const x of aFaire) { const soc = !["chiffre_macro", "banque_centrale"].includes(x[1][0].type); if (soc && nSoc >= 4) continue; if (soc) nSoc++; lot.push(x); if (lot.length >= SC_LOT) break; }
  const ctx = await scContexte(env, now);
  const evs = [];
  for (const [gk, L] of lot) evs.push(await scEvenement(env, gk, L, S, ctx));
  const cle = {}; evs.forEach((e, i) => { cle["e" + (i + 1)] = e; });
  const entree = { date: scParis(new Date(now).toISOString()), objectif: ctx.objectif, lecteur: ctx.lecteur, marche: ctx.marche, watchlist: ctx.watchlist,
    evenements: Object.fromEntries(Object.entries(cle).map(([k, e]) => [k, e.donnees])) };
  // 4) Écriture puis relecture par un autre modèle
  S.cpt.lots++; S.der = new Date(now).toISOString();
  const log = [];
  const ecrit = await scAppel(env, S, "ecrire", SC_SYS, JSON.stringify(entree), null, log);
  let sorties = {};
  if (ecrit) {
    try { sorties = scJson(ecrit.texte); } catch (x) { log.push("JSON illisible (" + ecrit.modele + ")"); }
  }
  const propres = {}, refus = {};
  for (const [k, e] of Object.entries(cle)) {
    const o = sorties[k];
    if (!o || typeof o !== "object") { refus[k] = "pas de texte"; continue; }
    const r = scRegles(o, e, entree);
    if (r.erreur) refus[k] = r.erreur; else propres[k] = r.o;
  }
  let relu = null;
  if (Object.keys(propres).length) {
    const rin = { objectif: ctx.objectif, marche: ctx.marche, watchlist: entree.watchlist, evenements: Object.fromEntries(Object.keys(propres).map(k => [k, { donnees: cle[k].donnees, texte: propres[k] }])) };
    relu = await scAppel(env, S, "relire", SC_RELECTURE, JSON.stringify(rin), ecrit && ecrit.modele.replace(/ \(.*$/, ""), log);
    let avis = {};
    if (relu) { try { avis = scJson(relu.texte); } catch (x) { log.push("relecture illisible (" + relu.modele + ")"); } }
    for (const k of Object.keys(propres)) {
      const a = avis[k];
      if (!relu) { refus[k] = "aucun relecteur disponible"; continue; }
      if (!a || a.ok !== true) { refus[k] = "relecture : " + String((a && a.raison) || "pas d'avis").slice(0, 200); continue; }
    }
  }
  let nOk = 0;
  for (const [k, e] of Object.entries(cle)) {
    const L = G.get(e.gk);
    if (refus[k] || !propres[k]) { const f = S.echec[e.gk] = S.echec[e.gk] || { n: 0 }; f.n = f.sig === sig(L) ? f.n + 1 : 1; f.sig = sig(L); f.raison = refus[k] || "?"; f.a = new Date(now).toISOString(); S.cpt.refus++; continue; }
    S.sc[e.gk] = Object.assign({}, propres[k], { q: L[0].quand, sig: sig(L), a: new Date(now).toISOString(), par: ecrit.modele, relu: relu.modele });
    delete S.echec[e.gk]; S.cpt.ok++; nOk++;
  }
  S.reste = aFaire.length - nOk;
  if (opts.ecrire === false) return { log, entree, sorties, refus, publies: Object.fromEntries(Object.entries(cle).filter(([k]) => !refus[k]).map(([k, e]) => [e.gk, S.sc[e.gk]])) };
  return Object.assign(await scEcrire(env, S, sha, "Scénarios : " + nOk + " écrit(s), " + Object.keys(refus).length + " refusé(s)"), { log, refus });
}
async function scEcrire(env, S, sha, msg) {
  S.maj = new Date().toISOString();
  NREQ++;
  const w = await gh(env, SC_P, { method: "PUT", body: JSON.stringify({ message: msg, content: b64e(JSON.stringify(S) + "\n"), sha }) });
  return { ecrit: w.ok, statut: w.status, reste: S.reste };
}

async function scContexte(env, now) {
  const [M, W, A, B, X] = await Promise.all([scLire(env, "data/macro/latest.json", 36e5), scLire(env, "data/watchlist/main.json", 36e5),
    scLire(env, "data/learn/main.json", 36e5), scLire(env, PATH, 36e5), scLire(env, "data/meta/libIndex.json", 6 * 36e5)]);
  const wl = []; for (const s of (W && W.sections) || []) for (const i of s.items || []) if (i.t && !wl.some(w => w.t === i.t)) wl.push({ t: i.t, n: i.n, k: i.k, secteur: (X && X[i.t] && X[i.t].secteur) || undefined });
  const vues = Object.entries((A && A.cartes) || {}).filter(([, c]) => (c.ok || 0) > 0).map(([t]) => t);
  const marche = M ? {
    dateDesDonnees: M.asOf || null,
    resume: String((M.regime && M.regime.texte) || "").slice(0, 700),
    banquesCentrales: (M.banques || []).map(b => ({ nom: b.nom, taux: b.taux, prochaine: b.prochaine, attendu: String(b.attendu || "").slice(0, 220) })),
    indicateurs: (M.items || []).map(i => ({ id: i.id, nom: i.nom, dernieres: (i.serie || []).slice(-3), date: i.date })),
    contexteDuBrief: B && B.contexte ? { date: B.date, texte: String(B.contexte).slice(0, 700) } : null
  } : null;
  return {
    objectif: "TRADY vise à battre le marché (ou s'en approcher) sur un horizon court : 1 jour à 2 semaines. Le lecteur veut comprendre ce qu'un chiffre change pour les taux, le dollar, les indices, les secteurs et ses titres suivis, pas recevoir un conseil.",
    lecteur: { niveau: "débutant en progrès", notionsDejaVues: vues.slice(0, 30) },
    marche, watchlist: { explication: "titres suivis par le lecteur (watchlist complète)", titres: wl.filter(w => w.k === "stock").map(w => ({ t: w.t, n: w.n, secteur: w.secteur })), autres: wl.filter(w => w.k !== "stock").map(w => w.n) }, sec: X
  };
}
async function scEvenement(env, gk, L, S, ctx) {
  const e = L.slice().sort((a, b) => ((b.donnees || {}).importance ?? -1) - ((a.donnees || {}).importance ?? -1))[0], d = e.donnees || {};
  const o = { type: e.type, quand: scParis(e.quand) + " (heure de Paris)", titre: e.type === "chiffre_macro" || e.type === "banque_centrale" ? scBase(e) : e.titre };
  for (const f of ["pays", "periode", "attendu", "precedent", "unite", "echelle", "importance", "moment", "trimestre", "bpaAttendu", "bpaAnPasse", "nbAnalystes", "nom"]) if (d[f] != null && d[f] !== "") o[f] = d[f];
  if (L.length > 1) o.variantes = L.map(x => { const y = x.donnees || {}; return { titre: x.titre, attendu: y.attendu ?? null, precedent: y.precedent ?? null, unite: y.unite || null }; });
  if (S.echec[gk] && S.echec[gk].raison) o.aCorrigerDepuisLaVersionPrecedente = S.echec[gk].raison;   // la critique du relecteur ou de la règle refusée
  const hk = (d.pays || "") + "|" + (d.titreOriginal || ""), h = S.hist[hk];
  if (h && h.length) o.publicationsPrecedentes = h.map(x => ({ periode: x.per, publie: x.publie, attendu: x.attendu }));
  if (e.type === "chiffre_macro" || e.type === "banque_centrale") {
    o.lecture = e.type === "banque_centrale" ? "« plus haut » = taux décidé au-dessus de l'attendu, « plus bas » = en dessous" : "« plus haut » = chiffre publié au-dessus de l'attendu (ou du précédent s'il n'y a pas d'attendu), « plus bas » = en dessous";
  } else {
    const tk = scTk(e); o.ticker = tk; o.dansLaWatchlist = ctx.watchlist.titres.some(w => w.t === tk);
    const xi = ctx.sec && ctx.sec[tk]; if (xi) { o.secteur = xi.secteur; if (xi.p12 != null) o.variationSur12MoisPct = xi.p12; if (xi.per != null) o.per = xi.per; }
    const memes = o.secteur ? ctx.watchlist.titres.filter(w => w.secteur === o.secteur && w.t !== tk).map(w => w.n) : []; if (memes.length) o.titresSuivisDuMemeSecteur = memes;
    o.lecture = e.type === "resultats" ? "« plus haut » = bénéfice par action publié au-dessus de l'attendu, « plus bas » = en dessous" : "« plus haut » = la réponse ou l'annonce rassure, « plus bas » = elle déçoit";
    if (NREQ < 40) {
      const f = await scLire(env, "data/lib/" + tk + ".json", 6 * 36e5);
      if (f) {
        const r = f.radar || {}, ov = f.ov || {}, c = f.cons || {};
        o.societe = { nom: f.nom,
          capitalisation: ov.capi || null, beta: ov.beta ?? null,
          surprisesPassees: (c.hist || []).slice(-4).map(x => ({ date: x.d, bpaAttendu: x.e, bpaPublie: x.r, surprisePct: x.sp })),
          croissanceCaSurUnAnParTrimestrePct: (r.caYoyQ || []).slice(-4), margeDeTresorerieDisponibleSurCaPct: r.fcfMarge ?? null };
      }
    }
  }
  return { gk, donnees: o };
}

const SC_SYS = "Tu écris les scénarios de l'agenda économique d'une appli personnelle d'investissement, pour un lecteur débutant en progrès. " +
  "Tu reçois en JSON : l'objectif de TRADY, le niveau du lecteur, l'état du marché, sa watchlist et des événements (clés e1, e2...). " +
  "Pour CHAQUE événement, réponds uniquement par un objet JSON {\"e1\": {\"pourquoi\": \"...\", \"haut\": \"...\", \"bas\": \"...\"}, ...}. " +
  "pourquoi : 1 à 2 phrases, pourquoi cet événement peut faire bouger les marchés dans les 1 jour à 2 semaines qui viennent, SANS supposer le résultat (ni « supérieur », ni « inférieur », ni « plus haut que prévu ») : le chiffre n'est pas encore connu. " +
  "haut : ce qui se passe le plus souvent si le résultat sort « plus haut » (voir le champ lecture de l'événement) ; bas : l'inverse. " +
  "2 à 3 phrases chacun. Pour un chiffre macro ou une banque centrale : l'effet probable sur les taux, la devise, les indices et les secteurs, puis les titres suivis les plus concernés s'il y en a vraiment (watchlist.titres, avec leur secteur). " +
  "Pour une société : parle d'abord de l'action elle-même (en t'appuyant sur ses surprises passées, sa croissance et sa valorisation fournies, par exemple si elle dépasse souvent l'attendu, un simple dépassement est déjà espéré), puis de son secteur et des titres suivis du même secteur (titresSuivisDuMemeSecteur) ; ne parle ni de dollar ni de taux pour une société. " +
  "Si l'événement bouge rarement les indices, dis-le en une demi-phrase, puis explique quand même ce qu'il change pour la société, le pays ou la matière première concernés : le lecteur apprend à chaque carte. " +
  "Chaque texte haut et bas doit contenir au moins un élément concret tiré des données (surprises passées, croissance, valorisation, publications précédentes, niveau des taux, banque centrale) ; jamais de phrase creuse du type « le marché devrait ignorer ». " +
  "Tutoie le lecteur. " +
  "Règles strictes. 1) N'écris AUCUN chiffre qui ne figure pas mot pour mot dans les données fournies ; dans le doute, pas de chiffre. " +
  "2) Raisonne avec soin sur le sens : une inflation, un salaire ou une croissance plus forts poussent en général les taux et la devise vers le haut et pèsent sur les valeurs de croissance ; " +
  "un chômage ou des inscriptions au chômage plus hauts signalent une économie plus faible, font souvent baisser les taux et peuvent soutenir les valeurs de croissance ; " +
  "des stocks de pétrole plus hauts que prévu pèsent sur le prix du pétrole ; pour une balance commerciale, plus haut veut dire un excédent plus grand ou un déficit plus petit ; " +
  "un taux directeur relevé plus que prévu fait monter les taux courts et la devise. Si un indicateur mineur bouge rarement le marché, dis-le simplement. " +
  "3) Tiens compte du contexte du marché fourni (banques centrales, taux, thème dominant) et des publications précédentes pour juger si une surprise compterait. " +
  "4) Français simple ; explique un terme technique entre parenthèses la première fois. Formules prudentes (« tend à », « pourrait »). Nombres à la française (virgule décimale), unités en toutes lettres (« 16,4 milliards d'euros », « 0,46 dollar par action »). " +
  "5) Aucun nom de média, d'agence, de site ou de source. Aucun tiret cadratin ni demi-cadratin. " +
  "6) Jamais de conseil ni de recommandation, et n'emploie pas ces mots : achat, acheter, vendre, vente, revente, opportunité, recommander, conseiller. " +
  "7) N'invente aucun fait : ni date, ni déclaration, ni événement absent des données. " +
  "8) Si un événement porte aCorrigerDepuisLaVersionPrecedente, c'est le refus de ta version précédente : corrige exactement ce point.";
const SC_RELECTURE = "Tu relis, avant publication, des scénarios d'agenda économique écrits par un autre modèle pour un investisseur débutant. " +
  "Pour chaque clé (e1, e2...) tu reçois les données de l'événement et le texte (pourquoi, haut, bas). Vérifie avec sévérité : " +
  "a) le sens économique de chaque effet est juste (ex. inflation plus haute : taux plus hauts ; chômage plus haut : taux plus bas ; stocks de pétrole plus hauts : pétrole plus bas ; " +
  "taux directeur plus haut : devise plus forte), et « haut » et « bas » ne sont pas inversés ; b) tout chiffre cité figure dans les données ; " +
  "c) aucun fait inventé (date, déclaration, événement absent des données) ; d) aucun conseil d'achat ou de vente, aucune source citée ; e) le texte est en français clair. " +
  "Refuse aussi un effet plaqué sans lien solide (ex. le dollar qui bouge à cause des résultats d'une seule société moyenne), un titre de la watchlist rattaché à tort à un secteur, ou une affirmation trop sûre. " +
  "Une imprécision mineure de style n'est pas une erreur ; un effet de sens douteux en est une. " +
  "Réponds uniquement par un objet JSON {\"e1\": {\"ok\": true}, \"e2\": {\"ok\": false, \"raison\": \"...\"}, ...}.";

function scJson(t) {
  let s = String(t || "").trim().replace(/^```(?:json)?\s*/i, "").replace(/```\s*$/, "");
  const i = s.indexOf("{"), j = s.lastIndexOf("}");
  if (i < 0 || j < i) throw new Error("pas de JSON");
  return JSON.parse(s.slice(i, j + 1));
}
// Sens écrit dans un texte par rapport à l'attendu (contrôle du 9 déc. 2026 : balance allemande publiée plus bas, texte « supérieure aux prévisions »)
const SENS_HAUT = /(sup[ée]rieure?s? (aux|à l'|a l'|au) (pr[ée]visions?|attentes?|attendu|consensus)|plus (haut|fort|[ée]lev[ée])e?s? que (pr[ée]vu|l'attendu|attendu)|au[- ]dessus (des|de l') ?(attentes?|pr[ée]visions?|attendu|consensus)|d[ée]passe (les|l') ?(attentes?|pr[ée]visions?|attendu|consensus))/i;
const SENS_BAS = /(inf[ée]rieure?s? (aux|à l'|a l'|au) (pr[ée]visions?|attentes?|attendu|consensus)|plus (bas|faible)s? que (pr[ée]vu|l'attendu|attendu)|en dessous (des|de l') ?(attentes?|pr[ée]visions?|attendu|consensus)|en[- ]de[çc]à (des|de l') ?(attentes?|pr[ée]visions?|attendu|consensus))/i;
const SENS_RECUL = /(recul|repli|baisse|chute|contraction|d[ée]gradation|d[ée]t[ée]rioration|ralentissement|d[ée]ficit|perte|pessimisme|[ée]cart)[^.;]{0,40}$/i;
function sensContredit(t0, sens) {
  // 22 déc. 2026 (confiance allemande) : « un recul plus fort que prévu » décrit bien un chiffre sous l'attendu ; ces tournures ne sont pas jugées
  const t = String(t0).replace(/plus (haut|fort|[ée]lev[ée]|marqu[ée]|bas|faible)e?s? que (pr[ée]vu|l'attendu|attendu)/gi, (m, _a, _b, i) => SENS_RECUL.test(String(t0).slice(0, i)) ? "" : m);
  if (sens === "bas" && SENS_HAUT.test(t)) return "sens inversé : le chiffre est sous l'attendu, le texte dit « " + t.match(SENS_HAUT)[0] + " »";
  if (sens === "haut" && SENS_BAS.test(t)) return "sens inversé : le chiffre est au-dessus de l'attendu, le texte dit « " + t.match(SENS_BAS)[0] + " »";
  if (sens === "conforme" && (SENS_HAUT.test(t) || SENS_BAS.test(t))) return "sens inversé : le chiffre est conforme à l'attendu";
  return null;
}
const SC_INTERDIT = /(^|[^\p{L}])(achats?|achet\p{L}*|vend(?!redi)\p{L}*|ventes?|revente|revend\p{L}*|invendus|opportunit\p{L}*|recommand\p{L}*|conseill\p{L}*|all[ée]ger (sa|ses|la|une) (position|ligne)|renforcer (sa|ses|la|une) (position|ligne)|point d'entr[ée]e|objectif de cours)(?![\p{L}])/iu;
const SC_SOURCE = /reuters|bloomberg|wall street journal|\bwsj\b|cnbc|financial times|les [ée]chos|boursorama|tradingview|investing\.com|marketwatch|yahoo|selon (les )?(m[ée]dias|presse|analystes de)|\[\d+\]|https?:/i;
function scRegles(o, e, entree) {
  const src = JSON.stringify(entree).replace(/\s/g, "");
  const out = {};
  for (const [k, n] of [["pourquoi", "p"], ["haut", "h"], ["bas", "b"]]) {
    let t = String(o[k] || "").replace(/\s*[—–]\s*/g, ", ").replace(/(\d)\.(\d)/g, "$1,$2").replace(/\s+/g, " ").trim();
    if (t.length < 40) return { erreur: k + " trop court" };
    if (SC_SOURCE.test(t)) return { erreur: k + " : source citée" };
    // 9 déc. 2026 : le « pourquoi » est lu à côté du chiffre publié ; s'il suppose un sens (« supérieure aux prévisions »), il contredit la carte
    if (k === "pourquoi" && (SENS_HAUT.test(t) || SENS_BAS.test(t))) return { erreur: "pourquoi : suppose le résultat (« " + ((t.match(SENS_HAUT) || t.match(SENS_BAS))[0]).trim() + " »), il doit rester neutre" };
    // chaque nombre (décimal, pourcentage ou nombre à plusieurs chiffres) doit figurer dans les données fournies
    for (const m of t.match(/\d+(?:[.,]\d+)?\s?%?/g) || []) {
      const x = scNum(m).replace("%", ""); if (/^\d$/.test(x)) continue;
      const a = x.replace(",", "."), b = x.replace(".", ",");
      if (!src.includes(a) && !src.includes(b)) return { erreur: k + " : chiffre absent des données (" + m.trim() + ")" };
    }
    out[n] = t;
  }
  return { o: out };
}
// Appel d'un modèle gratuit (sans flux). role « ecrire » : Gemini d'abord ; role « relire » : un autre modèle que l'auteur, Groq d'abord.
async function scAppel(env, S, role, sys, user, exclure, log) {
  const gem = iaListe(env.GEMINI_MODELES, IA_GEMINI).map(m => ["gemini", m]), grq = iaListe(env.GROQ_MODELES, IA_GROQ).map(m => ["groq", m]);
  // relecteurs : de bons modèles seulement (jamais un petit), autre famille de préférence ; liste réglable par SCEN_RELECTEURS (Groq)
  const rel = iaListe(env.SCEN_RELECTEURS, ["openai/gpt-oss-120b", "qwen/qwen3.8-27b"]).map(m => ["groq", m]);
  const liste = (role === "ecrire" ? gem.concat(rel.slice(0, 2)) : (/^gemini/.test(exclure || "") ? rel.concat(gem) : gem.concat(rel))).filter(([f, m]) => m !== exclure && (f === "gemini" ? env.GEMINI_KEY : env.GROQ_KEY));
  for (const [f, m] of liste) {
    if (S.pause[m] && Date.now() < Date.parse(S.pause[m])) continue;
    for (const recherche of f === "gemini" && role === "ecrire" && env.SCEN_RECHERCHE !== "non" ? [true, false] : [false]) {
      if (NREQ > 46) return null;
      NREQ++;
      let r;
      try {
        if (f === "gemini") {
          r = await fetch("https://generativelanguage.googleapis.com/v1beta/models/" + encodeURIComponent(m) + ":generateContent", {
            method: "POST", headers: { "Content-Type": "application/json", "x-goog-api-key": env.GEMINI_KEY },
            body: JSON.stringify({ systemInstruction: { parts: [{ text: sys + (recherche ? " Tu peux utiliser la recherche web seulement pour comprendre le contexte récent ; n'en reprends ni chiffre ni source." : "") }] },
              contents: [{ role: "user", parts: [{ text: user }] }], ...(recherche ? { tools: [{ google_search: {} }] } : {}),
              generationConfig: Object.assign({ temperature: 0.3, maxOutputTokens: 12000 }, recherche ? {} : { responseMimeType: "application/json" }) }) });
          if (r.ok) { const j = await r.json(); const t = ((((j.candidates || [])[0] || {}).content || {}).parts || []).filter(p => !p.thought).map(p => p.text || "").join("");
            if (t.trim()) return { modele: m + (recherche ? " (recherche web)" : ""), texte: t }; log.push(m + " : réponse vide"); continue; }
        } else {
          r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
            method: "POST", headers: { "Content-Type": "application/json", "Authorization": "Bearer " + env.GROQ_KEY },
            body: JSON.stringify({ model: m, temperature: 0.2, max_completion_tokens: 6000, response_format: { type: "json_object" },
              ...(m.includes("gpt-oss") ? { reasoning_effort: "medium" } : m.includes("qwen") ? { reasoning_format: "hidden" } : {}),
              messages: [{ role: "system", content: sys }, { role: "user", content: user }] }) });
          if (r.ok) { const j = await r.json(); const t = (((j.choices || [])[0] || {}).message || {}).content || ""; if (t.trim()) return { modele: m, texte: t }; log.push(m + " : réponse vide"); continue; }
        }
      } catch (x) { log.push(m + " : " + String(x).slice(0, 120)); continue; }
      const tout = await r.text().catch(() => ""), corps = tout.slice(0, 160);
      log.push(m + (recherche ? " (recherche)" : "") + " : " + r.status + " " + corps);
      if (r.status === 429 && recherche) continue;   // quota de la recherche web épuisé : même modèle sans recherche
      if (r.status === 429) {
        // quota du jour : pause jusqu'au lendemain 9h10 à Paris (remise à zéro à minuit en Californie) ; quota par minute : 2 min ou le délai indiqué
        const jourEpuise = /per ?day|PerDay|requests per day|RPD|TPD/i.test(tout), ra = Number(r.headers.get("retry-after")) || 0;
        let fin = Date.now() + Math.max(120, Math.min(ra, 3600)) * 1000;
        if (jourEpuise) { const offP = fDecal(Date.now(), "Europe/Paris"), d = new Date(Date.now() + offP); d.setUTCHours(9, 10, 0, 0); let t = d.getTime() - offP; if (t <= Date.now()) t += 864e5; fin = t; }
        S.pause[m] = new Date(fin).toISOString(); break;
      }
      if (r.status >= 500) break;
    }
  }
  return null;
}

// ---------- Lecture rédigée du bloc macro (19 déc. 2026, demande de tHIBS) ----------
// Les règles fixes de scripts/macro.py calculent des FAITS (niveau dans la fourchette, écart France Allemagne, ton) mais lisent comme un
// robot. Ici une IA gratuite (Gemini, Groq en secours) les RÉÉCRIT en texte fluide et neutre, un AUTRE modèle relit, puis des règles
// serveur vérifient que chaque chiffre vient des données. Si quelque chose échoue, rien n'est écrit et l'appli garde la lecture par règles.
// Fichier : data/macro/lecture.json (synthese[], lignes{ID}, asOf, sig). Essai sans écriture : /macro-lecture-test ; écrire : /macro-lecture-go
const ML_P = "data/macro/lecture.json";
let ML_A = 0;
const ML_SYS = "Tu rédiges la lecture rapide du bloc « Macro en un coup d'œil » d'une appli personnelle d'investissement, pour un lecteur débutant en progrès. " +
  "Tu reçois en JSON les chiffres du jour (valeur, variation, dates, dernières valeurs) et, pour chaque ligne, des faits déjà calculés par des règles (champ faits) qui sont exacts mais écrits sèchement. " +
  "Réponds uniquement par un objet JSON {\"ton\": \"calme|neutre|attention\", \"synthese\": [\"paragraphe 1\", \"paragraphe 2\", \"paragraphe 3\"], \"lignes\": {\"VIX\": \"...\", ...}}. " +
  "synthese : 2 ou 3 paragraphes de 2 à 3 phrases, écrits comme un bon chroniqueur de marché qui explique à un ami : un récit qui relie les chiffres entre eux (par exemple le retour au calme du VIX avec la hausse des indices, ou le coût de l'emprunt de la France face à l'Allemagne), pas une liste de notions. " +
  "Commence par ce qui compte le plus aujourd'hui. Explique ce que les valeurs signifient pour un investisseur, sans réciter des définitions. " +
  "lignes : pour chaque ligne importante (au moins le VIX, les taux à 10 ans, le dollar, l'or, le pétrole, l'inflation), 1 à 2 phrases fluides sur ce que sa valeur d'aujourd'hui raconte ; une demi-phrase de définition seulement si elle aide vraiment. " +
  "Ton : neutre. Relativise ce qui est banal ou mécanique (un rebond après un creux, un taux qui bouge d'un centième), et alerte seulement quand les données le justifient, en disant pourquoi. Le champ ton résume l'ensemble. " +
  "Règles strictes. 1) N'écris AUCUN chiffre qui ne figure pas dans les données fournies (tu peux arrondir : 17,39 devient 17,4). 2) Aucun conseil d'achat ou de vente, aucune prévision affirmée : jamais « va durer », « va continuer », « justifie », « confirme » ; préfère « peut », « pourrait », « suggère ». Tu décris, tu expliques et tu nuances. " +
  "3) N'interpelle pas le lecteur (ni tu ni vous). 4) Aucun tiret long ou demi-cadratin ; phrases complètes, jamais de style télégraphique. 5) Ne contredis jamais les faits fournis ni leur ton.";
const ML_REL = "Tu relis une lecture de marché rédigée pour un débutant. Tu reçois les chiffres du jour (données) et le texte à contrôler. " +
  "Réponds uniquement par un objet JSON {\"ok\": true} ou {\"ok\": false, \"raison\": \"...\"}. Refuse seulement si : un chiffre ou un fait n'est pas dans les données, le sens d'un effet est faux (par exemple dire qu'un VIX qui baisse signale plus de peur), " +
  "le texte donne un conseil d'achat ou de vente, il alarme sans que les données le justifient ou minimise un vrai signal du champ faits, ou il est télégraphique ou illisible. Ne refuse pas pour une question de style mineure.";
async function macroLecture(env, now, opts = {}) {
  if (!env.GH_TOKEN) return { saute: "pas de jeton GitHub" };
  if (!env.GEMINI_KEY && !env.GROQ_KEY) return { saute: "aucune clé IA" };
  NREQ++;
  const M = (await lireJson(env, "data/macro/latest.json")).v;
  if (!M || !M.items) return { saute: "pas de macro" };
  const { v, sha } = await lireJson(env, ML_P);
  const S = v || {}; S.pause = S.pause || {};
  const jour = parisJour(now);
  if (!S.cpt || S.cpt.jour !== jour) S.cpt = { jour, n: 0, ok: 0, refus: 0 };
  const items = M.items.filter(i => !i.cache && typeof i.valeur === "number");
  const cles = ["SPX", "NDQ", "CAC40", "VIX", "US10Y", "FR10Y", "BUND10Y", "DXY", "XAUUSD", "WTI"];
  const moteur = mlMoteur(M, items, S, now);
  const sig = moteur.sig;
  if (!opts.force && !moteur.motifs.length) return { saute: "rien d'important n'a bougé", prochaine: moteur.prochaine };
  if (!opts.force && S.cpt.n >= (Number(env.ML_MAX_JOUR) || 6)) return { saute: "plafond du jour atteint", motifs: moteur.motifs };
  if (!opts.force && S.dernierEssai && now - Date.parse(S.dernierEssai) < 20 * 60e3) return { saute: "dernier essai il y a moins de 20 min", motifs: moteur.motifs };
  S.dernierEssai = new Date(now).toISOString();
  const fr = items.find(i => i.id === "FR10Y"), de = items.find(i => i.id === "BUND10Y");
  const faits = {
    date: M.asOf || null,
    recapDuServeur: M.regime && M.regime.recap || null,
    lectureParRegles: M.regime && { ton: M.regime.ton, texte: M.regime.synthese } || null,
    ecartFranceAllemagnePts: fr && de ? Math.round((fr.valeur - de.valeur) * 100) / 100 : null,
    lignes: items.map(i => ({ id: i.id, nom: i.nom, valeur: i.valeur, unite: i.unite, variationDuJour: i.var1j ?? null, date: i.date,
      dernieresValeurs: (i.serie || []).slice(-6), faits: i.analyse ? { ton: i.analyse.ton, texte: i.analyse.texte } : null })),
    banquesCentrales: (M.banques || []).map(b => ({ nom: b.nom, taux: b.taux, attendu: String(b.attendu || "").slice(0, 200) })),
    cibleInflation: 2
  };
  const user = JSON.stringify(faits), log = [];
  S.cpt.n++;
  const env2 = Object.assign({}, env, { SCEN_RECHERCHE: "non" });
  const ecrit = await scAppel(env2, S, "ecrire", ML_SYS, user, null, log);
  let o = null, refus = null;
  if (!ecrit) refus = "aucun modèle n'a répondu";
  else { try { o = scJson(ecrit.texte); } catch (x) { refus = "JSON illisible (" + ecrit.modele + ")"; } }
  if (o) refus = mlRegles(o, faits, user);
  let relu = null;
  if (o && !refus) {
    relu = await scAppel(env2, S, "relire", ML_REL, JSON.stringify({ donnees: faits, texte: { synthese: o.synthese, lignes: o.lignes } }), ecrit.modele.replace(/ \(.*$/, ""), log);
    let a = null; if (relu) { try { a = scJson(relu.texte); } catch (x) { log.push("relecture illisible"); } }
    if (!relu) refus = "aucun relecteur disponible";
    else if (!a || a.ok !== true) refus = "relecture : " + String((a && a.raison) || "pas d'avis").slice(0, 200);
  }
  if (refus) { S.cpt.refus++; S.dernierRefus = { a: new Date(now).toISOString(), raison: refus }; }
  else {
    S.cpt.ok++; delete S.dernierRefus;
    S.sig = sig; S.banques = moteur.banques; S.base = moteur.base; S.anom = moteur.anom; S.tonRegles = (M.regime && M.regime.ton) || null; S.motifs = moteur.motifs.length ? moteur.motifs : ["réécriture demandée à la main"]; S.prochaine = new Date(now + 7 * 864e5).toISOString(); S.asOf = M.asOf || null; S.ton = ["calme", "neutre", "attention"].includes(o.ton) ? o.ton : "neutre";
    S.synthese = o.synthese; S.lignes = o.lignes; S.par = ecrit.modele; S.relu = relu.modele; S.maj = new Date(now).toISOString();
  }
  if (opts.ecrire === false) return { refus, log, sortie: o, sig, motifs: moteur.motifs };
  NREQ++;
  const w = await gh(env, ML_P, { method: "PUT", body: JSON.stringify({ message: "Macro : lecture " + (refus ? "refusée (" + refus.slice(0, 60) + ")" : "rédigée par " + ecrit.modele), content: b64e(JSON.stringify(S) + "\n"), sha }) });
  return { ecrit: w.ok, statut: w.status, refus, log, motifs: moteur.motifs };
}
// Moteur de décision : quand faut-il réécrire la lecture ? Seulement si un chiffre important a bougé depuis la dernière rédaction,
// ou si un mouvement est anormal, ou si les chiffres d'inflation ou les banques centrales ont changé ; sinon une fois par semaine.
function mlMoteur(M, items, S, now) {
  const by = {}; for (const i of items) by[i.id] = i;
  const B = S.base || {}, motifs = [], nv = x => (x == null ? null : x);
  const fr = by.FR10Y, de = by.BUND10Y, ecart = fr && de ? fr.valeur - de.valeur : null;
  const base = {}; for (const i of items) base[i.id] = { v: i.valeur, d: i.date };
  if (ecart != null) base.ECART = { v: ecart };
  const anom = items.filter(i => i.analyse && i.analyse.inhabituel && !["CPI", "PCECORE", "HICP", "UNRATE"].includes(i.id)).map(i => i.id + ":" + i.date);
  if (!S.synthese) motifs.push("première lecture");
  else {
    const age = now - Date.parse(S.maj || 0);
    if (age >= 7 * 864e5) motifs.push("réécriture hebdomadaire");
    const nom = id => (by[id] && by[id].nom) || id, pf = x => String(Math.round(x * 10) / 10).replace(".", ",");
    const rel = (id, seuil, lib) => { const b = B[id], i = by[id]; if (b && i && b.v && Math.abs(i.valeur / b.v - 1) * 100 >= seuil) motifs.push(lib + " : " + pf(b.v) + " puis " + pf(i.valeur)); };
    const abs = (id, seuil, lib) => { const b = B[id], i = by[id]; if (b && i && b.v != null && Math.abs(i.valeur - b.v) >= seuil) motifs.push(lib + " : " + pf(b.v) + " puis " + pf(i.valeur)); };
    const bande = v => v < 15 ? 0 : v < 20 ? 1 : v < 30 ? 2 : 3;
    if (by.VIX && B.VIX && B.VIX.v != null) {
      if (bande(by.VIX.valeur) !== bande(B.VIX.v)) motifs.push("le VIX change de zone de peur : " + pf(B.VIX.v) + " puis " + pf(by.VIX.valeur));
      else rel("VIX", 20, "forte variation du VIX");
    }
    for (const id of ["SPX", "NDQ"]) { const i = by[id], b = B[id]; if (i && i.var1j != null && Math.abs(i.var1j) >= 2 && (!b || b.d !== i.date)) motifs.push(nom(id) + " bouge de " + pf(i.var1j) + " % sur la séance"); }
    for (const id of ["US10Y", "FR10Y", "BUND10Y"]) abs(id, 0.15, "le " + nom(id).toLowerCase() + " a bougé");
    if (ecart != null && B.ECART && B.ECART.v != null && ((ecart >= 1) !== (B.ECART.v >= 1) || Math.abs(ecart - B.ECART.v) >= 0.15)) motifs.push("l'écart France Allemagne passe de " + pf(B.ECART.v) + " à " + pf(ecart) + " pt");
    rel("WTI", 5, "pétrole"); rel("XAUUSD", 3, "or"); rel("DXY", 1, "dollar"); rel("EURUSD", 1, "euro dollar");
    for (const id of ["CPI", "PCECORE", "HICP", "UNRATE"]) if (by[id] && B[id] && B[id].d !== by[id].date) motifs.push("nouveau chiffre : " + nom(id));
    const ba = JSON.stringify((M.banques || []).map(b => [b.nom, b.taux]));
    if (S.banques && S.banques !== ba) motifs.push("une banque centrale a changé son taux");
    const vieilles = new Set(S.anom || []);
    const neuves = anom.filter(a => !vieilles.has(a));
    if (neuves.length) motifs.push("mouvement anormal : " + neuves.map(a => nom(a.split(":")[0])).join(", "));
    if (M.regime && M.regime.ton && S.tonRegles && M.regime.ton !== S.tonRegles) motifs.push("le ton d'ensemble passe de « " + S.tonRegles + " » à « " + M.regime.ton + " »");
  }
  const sig = JSON.stringify(base);
  const ba2 = JSON.stringify((M.banques || []).map(b => [b.nom, b.taux]));
  S.banques = S.banques || ba2;
  return { motifs, base, anom, sig, prochaine: S.maj ? new Date(Date.parse(S.maj) + 7 * 864e5).toISOString() : null, banques: ba2 };
}
function mlRegles(o, faits, user) {
  if (!o || !Array.isArray(o.synthese) || o.synthese.length < 1 || o.synthese.length > 4) return "synthèse absente ou mal formée";
  if (!o.lignes || typeof o.lignes !== "object") return "lignes absentes";
  const ids = new Set(faits.lignes.map(l => l.id));
  o.synthese = o.synthese.map(x => String(x || "").trim());
  if (o.synthese.some(x => x.length < 40 || x.length > 600)) return "paragraphe trop court ou trop long";
  for (const k of Object.keys(o.lignes)) { if (!ids.has(k)) { delete o.lignes[k]; continue; } o.lignes[k] = String(o.lignes[k] || "").trim(); if (o.lignes[k].length < 20 || o.lignes[k].length > 420) delete o.lignes[k]; }
  if (Object.keys(o.lignes).length < 3) return "trop peu de lignes rédigées";
  const textes = o.synthese.concat(Object.values(o.lignes));
  if (textes.some(t => /[—–]/.test(t) || / - /.test(t))) return "tiret interdit";
  if (textes.some(t => /\b(tu|toi|vous|votre|vos)\b/i.test(t))) return "le texte s'adresse au lecteur";
  const base = [...user.matchAll(/\d+(?:[.,]\d+)?/g)].map(m => parseFloat(m[0].replace(",", ".")));
  const petits = new Set([1, 2, 3, 5, 10, 20, 30, 40, 60]);
  for (const t of textes) for (const m of t.matchAll(/\d+(?:[ \u00a0\u202f]\d{3})*(?:[.,]\d+)?/g)) {
    const brut = m[0].replace(/[ \u00a0\u202f]/g, ""), n = parseFloat(brut.replace(",", ".")), d = (brut.split(/[.,]/)[1] || "").length;
    if (petits.has(n) && d === 0) continue;
    if (!base.some(f => Math.abs(f - n) <= 0.5 * Math.pow(10, -d) + 1e-9)) return "chiffre absent des données : " + m[0];
  }
  return null;
}

// ---------- Météo du marché (9 déc. 2026, demande de tHIBS) ----------
// Toutes les 30 min (semaine, 6h30 à 22h30 Paris ; toutes les 3 h le week-end), sans IA : data/meta/meteo.json.
// Trois axes notés sur 10 : agenda du jour (0 à 4), volatilité et stress (0 à 4), flux d'infos (0 à 2).
// La météo dit l'amplitude probable de la journée, jamais un sens (en 2026, les jours d'orage le Nasdaq avait plutôt rebondi).
const MT_P = "data/meta/meteo.json";
const MT_NIV = [["calme", "☀️"], ["nuageux", "⛅"], ["agité", "🌧️"], ["orage", "⛈️"], ["tempête", "🌪️"]];
let MT_A = 0, MT_HY = { j: "", v: null };
const mtNum = (x, d = 1) => (Math.round(x * 10 ** d) / 10 ** d).toLocaleString("fr-FR", { minimumFractionDigits: d, maximumFractionDigits: d });
const mtPct = x => (x > 0 ? "+" : x < 0 ? "−" : "") + mtNum(Math.abs(x)) + " %";
async function mtLire(env, P) {
  NREQ++;
  const r = await gh(env, P);
  if (!r.ok) return { doc: null, sha: undefined };
  const j = await r.json();
  return { doc: j.content ? JSON.parse(b64d(j.content)) : null, sha: j.sha };
}
function mtYahoo(t) {
  try { const x = JSON.parse(t), m = x.d.chart.result[0].meta; return { prix: m.regularMarketPrice, veille: m.chartPreviousClose || m.previousClose }; } catch (e) { return null; }
}
// Poids d'un événement du journal dans le flux d'infos
function mtPoids(e) {
  const t = e.type;
  if (t === "mouvement") return 2;
  if (t === "resultats") return 2;
  if (t === "communique") return 1;
  if (t === "depeche") return e.rang <= 2 ? 1 : 0.25;
  if (t === "depot_reglementaire") return e.donnees && e.donnees.important ? 1 : 0.3;
  if (t === "initie") return 0.5;
  return 0;
}
const mtSomme = (L, a, b) => L.filter(e => { const q = Date.parse(e.quand || ""); return q >= a && q < b; }).reduce((s, e) => s + mtPoids(e), 0);
// Heure Paris d'un événement du brief (« 20:00 », « Après clôture US »…)
function mtHeure(h) {
  if (/^\d{1,2}:\d{2}$/.test(h || "")) return h.padStart(5, "0");
  if (/apr[eè]s.*cl[oô]ture/i.test(h || "")) return "22:05";
  if (/avant.*ouverture/i.test(h || "")) return "13:00";
  return "";
}
const mtH = h => h === "22:05" ? "après la clôture de New York" : h === "13:00" ? "avant l'ouverture de New York" : "à " + h.replace(":", "h").replace(/h00$/, "h");
async function meteo(env, now, opts = {}) {
  const offP = fDecal(now, "Europe/Paris"), loc = new Date(now + offP), jour = fYmd(loc), hm = loc.getUTCHours() * 60 + loc.getUTCMinutes(), wd = loc.getUTCDay(), we = wd === 0 || wd === 6;
  const { doc: ancien, sha } = await mtLire(env, MT_P);
  if (!opts.force) {
    const age = ancien && ancien.maj ? now - Date.parse(ancien.maj) : 1e12;
    if (we ? age < 3 * 3600e3 : (age < 25 * 60e3 || hm < 390 || hm > 1350)) return { saute: "pas l'heure" };
  }
  const hier = fJourPrec(jour), raisons = [];
  const [brief, jA, jH, wl, yq] = await Promise.all([
    mtLire(env, PATH).then(x => x.doc), mtLire(env, "data/journal/" + jour + ".json").then(x => x.doc), mtLire(env, "data/journal/" + hier + ".json").then(x => x.doc),
    mtLire(env, "data/watchlist/main.json").then(x => x.doc), Promise.all(["^VIX", "^VIX3M", "NQ=F"].map(s => (NREQ++, graphique(s))))]);
  const WL = new Set(((wl && wl.sections) || []).flatMap(s => s.items || []).filter(i => i.k === "stock" || i.k === "etf").map(i => String(i.t).toUpperCase()));
  // 1. Agenda du jour
  const ev = ((brief && brief.semaine) || []).filter(e => e.date === jour).map(e => Object.assign({ h: mtHeure(e.heure) }, e));
  const forts = ev.filter(e => e.importance >= 3), moyens = ev.filter(e => e.importance === 2);
  const tkRes = new Set();
  ev.forEach(e => { const m = /^([A-Z][A-Z0-9.\-]{0,9}) : r[ée]sultats/.exec(e.nom || ""); if (m && WL.has(m[1])) tkRes.add(m[1]); });
  ((jA && jA.evenements) || []).forEach(e => { if (e.type === "resultats") (e.tickers || []).forEach(t => { if (WL.has(t)) tkRes.add(t); }); });
  let pA = Math.min(4, forts.length * 2 + moyens.length * 0.5 + (tkRes.size ? 1 : 0));
  if (forts.length) {
    const L = forts.slice().sort((a, b) => (a.h || "99").localeCompare(b.h || "99")), e = L[0];
    const nm = x => { const r = /^([A-Z][A-Z0-9.\-]{0,9}) : r[ée]sultats/.exec(x.nom || ""); if (r) return "les résultats " + (/^[AEIOUY]/.test(r[1]) ? "d'" : "de ") + r[1]; const n = x.nom.replace(/\s*\(.*$/, "").replace(/,.*$/, ""); return /^[A-Z]/.test(n) && !/^[A-Z]{2,}[A-Z.\-]* :/.test(n) ? n.charAt(0).toLowerCase() + n.slice(1) : n; };
    const f = L[1];
    raisons.push({ p: forts.length * 2, axe: "agenda", t: "Rendez-vous majeur " + (e.h ? mtH(e.h) : "aujourd'hui") + " : " + nm(e) + (f ? ", puis " + nm(f) + (f.h ? " " + mtH(f.h) : "") + (L.length > 2 ? " et " + (L.length - 2) + " autre" + (L.length > 3 ? "s" : "") : "") : "") + "." });
  } else if (moyens.length) raisons.push({ p: moyens.length * 0.5, axe: "agenda", t: "Pas d'annonce majeure aujourd'hui, seulement " + moyens.length + " rendez-vous d'importance moyenne." });
  else if (!we) raisons.push({ p: 0, axe: "agenda", t: "Aucune annonce importante n'est prévue aujourd'hui à l'agenda." });
  if (tkRes.size) raisons.push({ p: 1, axe: "agenda", t: "Ta watchlist publie des résultats aujourd'hui : " + [...tkRes].slice(0, 4).join(", ") + ", ce qui peut faire bouger ces titres de plusieurs pour cent." });
  // 2. Volatilité et stress
  const [vix, v3, nq] = yq.map(mtYahoo);
  let pV = 0, hy5 = null;
  if (vix && vix.prix) {
    const v = vix.prix; pV = v < 15 ? 0 : v < 20 ? 1 : v < 25 ? 2 : v < 30 ? 3 : 4;
    const dv = vix.veille ? (v / vix.veille - 1) * 100 : 0;
    raisons.push({ p: pV + 0.1, axe: "vol", t: v < 15 ? "La peur reste basse : le VIX est à " + mtNum(v) + ", sous le seuil de 15 qui marque un marché tranquille."
      : v < 20 ? "La nervosité est normale : le VIX est à " + mtNum(v) + ", entre 15 et 20" + (Math.abs(dv) >= 8 ? ", en " + (dv > 0 ? "hausse" : "baisse") + " de " + mtNum(Math.abs(dv), 0) + " % sur la veille." : ".")
      : "Le marché paie cher pour se protéger : le VIX est à " + mtNum(v) + ", au dessus de " + (v < 25 ? 20 : v < 30 ? 25 : 30) + (Math.abs(dv) >= 8 ? ", en " + (dv > 0 ? "hausse" : "baisse") + " de " + mtNum(Math.abs(dv), 0) + " % sur la veille." : ".") });
    if (v3 && v3.prix && v > v3.prix) { pV += 1; raisons.push({ p: 1.5, axe: "vol", t: "La peur se concentre sur les prochains jours : le VIX (" + mtNum(v) + ") dépasse le VIX à 3 mois (" + mtNum(v3.prix) + "), ce qui n'arrive qu'en période de tension." }); }
  }
  const dnq = nq && nq.prix && nq.veille ? (nq.prix / nq.veille - 1) * 100 : null;
  if (dnq != null && Math.abs(dnq) >= 1) { pV += 1; raisons.push({ p: 1.2, axe: "vol", t: "Les futures du Nasdaq bougent déjà de " + mtPct(dnq) + " depuis la clôture d'hier, un écart qui annonce une séance mouvementée." }); }
  try {
    if (MT_HY.j !== jour) {
      const c = new Date(now - 30 * 864e5).toISOString().slice(0, 10);
      const r = await fetch("https://fred.stlouisfed.org/graph/fredgraph.csv?id=BAMLH0A0HYM2&cosd=" + c, { headers: { "User-Agent": UA, Accept: "text/csv,*/*" } }); NREQ++;
      const L = (await r.text()).trim().split("\n").slice(1).map(l => parseFloat(l.split(",")[1])).filter(x => isFinite(x));
      MT_HY = { j: jour, v: L.length >= 6 ? L[L.length - 1] - L[L.length - 6] : null, n: L[L.length - 1] };
    }
    hy5 = MT_HY.v;
  } catch (e) {}
  // Si FRED ne répond pas : obligations à haut rendement (HYG) contre obligations d'État (IEF) sur 5 séances, via Yahoo
  let hyg = null;
  if (hy5 == null) try {
    const P = await Promise.all(["HYG", "IEF"].map(async x => { NREQ++; const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/" + x + "?range=1mo&interval=1d", { headers: { "User-Agent": UA, Accept: "application/json" } });
      const c = (await r.json()).chart.result[0].indicators.quote[0].close.filter(v => v != null); return c[c.length - 1] / c[c.length - 6] - 1; }));
    hyg = Math.round((P[0] - P[1]) * 1000) / 10;
  } catch (e) {}
  if (hyg != null && hyg <= -1) { pV += 1; raisons.push({ p: 1.3, axe: "vol", t: "Les prêteurs deviennent prudents : les obligations des entreprises fragiles font " + mtNum(-hyg) + " point de moins que celles de l'État américain sur une semaine." }); }
  if (hy5 != null && hy5 >= 0.3) { pV += 1; raisons.push({ p: 1.3, axe: "vol", t: "Les prêteurs deviennent prudents : l'écart de taux des entreprises fragiles s'est élargi de " + mtNum(hy5, 2) + " point en une semaine." }); }
  pV = Math.min(4, pV);
  // 3. Flux d'infos (24 dernières heures contre la normale des 5 derniers jours ouvrés)
  const jours = Object.assign({}, (ancien && ancien.jours) || {});
  const EH = (jH && jH.evenements) || [], EA = (jA && jA.evenements) || [];
  if (jH && jours[hier] == null) jours[hier] = Math.round(EH.reduce((s, e) => s + mtPoids(e), 0) * 10) / 10;
  if (!we && (!ancien || !ancien.amorce)) {
    // amorce : les journées ouvrées précédentes, lues une seule fois
    let d = hier, n = 0;
    while (n < 5) { d = fJourPrec(d); if (fWd(d) === 0 || fWd(d) === 6) continue; n++; if (jours[d] == null) { const x = (await mtLire(env, "data/journal/" + d + ".json")).doc; if (x) jours[d] = Math.round((x.evenements || []).reduce((s, e) => s + mtPoids(e), 0) * 10) / 10; } }
  }
  Object.keys(jours).sort().slice(0, -15).forEach(k => delete jours[k]);
  const base = Object.keys(jours).filter(k => k < jour && fWd(k) !== 0 && fWd(k) !== 6).sort().slice(-5).map(k => jours[k]).sort((a, b) => a - b);
  const norm = base.length >= 3 ? base[Math.floor(base.length / 2)] : null;
  const recents = [...EH, ...EA].filter(e => Date.parse(e.quand || "") >= now - 864e5);
  const flux = mtSomme(recents, now - 864e5, now + 6e4), ratio = norm ? flux / norm : null;
  let pF = we || ratio == null ? 0 : ratio >= 2 ? 2 : ratio >= 1.5 ? 1 : 0;
  const mv = recents.filter(e => e.type === "mouvement"), mvT = [...new Set(mv.flatMap(e => e.tickers || []))];
  const nOff = recents.filter(e => e.type === "resultats" || (e.type === "depot_reglementaire" && e.donnees && e.donnees.important)).length;
  if (ratio != null && !we) {
    const qui = mvT.length ? mvT.length + " décrochage" + (mvT.length > 1 ? "s" : "") + " inhabituel" + (mvT.length > 1 ? "s" : "") + " sur ta watchlist (" + mvT.slice(0, 3).join(", ") + ")" : "";
    const off = nOff ? nOff + " publication" + (nOff > 1 ? "s" : "") + " officielle" + (nOff > 1 ? "s" : "") + " importante" + (nOff > 1 ? "s" : "") : "";
    const det = [qui, off].filter(Boolean).join(" et ");
    raisons.push({ p: pF + (mvT.length >= 3 ? 0.8 : 0), axe: "flux", t: (ratio >= 2 ? "Le flux d'infos est deux fois plus dense que d'habitude" : ratio >= 1.5 ? "Le flux d'infos est plus dense que d'habitude" : ratio < 0.7 ? "Le flux d'infos est plus calme que d'habitude" : "Le flux d'infos est dans la normale") + (det ? " : " + det + " depuis hier à la même heure." : ".") });
  }
  if (we) raisons.unshift({ p: 9, axe: "agenda", t: "Les Bourses sont fermées aujourd'hui : la météo reprend son sens lundi matin." });
  // Total, niveau et heure clé
  const score = Math.round((pA + pV + pF) * 10) / 10, s = Math.round(score);
  const niv = we ? 0 : s <= 2 ? 0 : s <= 4 ? 1 : s <= 6 ? 2 : s <= 8 ? 3 : 4;
  const hmS = String(Math.floor(hm / 60)).padStart(2, "0") + ":" + String(hm % 60).padStart(2, "0");
  const avenir = ev.filter(e => e.h && e.h > hmS && e.importance >= 2).sort((a, b) => (b.importance - a.importance) || a.h.localeCompare(b.h));
  let cle = null;
  if (avenir.length) cle = { heure: avenir[0].h === "22:05" ? "22h" : avenir[0].h.replace(":", "h").replace(/h00$/, "h"), quoi: avenir[0].nom.replace(/\s*\(.*\)\s*$/, "") };
  else if (!we && hmS < "15:30") cle = { heure: "15h30", quoi: "Ouverture de New York" };
  const R = raisons.sort((a, b) => b.p - a.p).slice(0, 3).map(r => r.t);
  const out = { maj: new Date(now).toISOString(), jour, niveau: niv, nom: MT_NIV[niv][0], emoji: MT_NIV[niv][1], score, axes: { agenda: pA, vol: pV, flux: pF }, raisons: R, cle,
    donnees: { vix: vix && vix.prix, vix3m: v3 && v3.prix, nasdaqFutures: dnq != null ? Math.round(dnq * 100) / 100 : null, ecartHy5j: hy5 != null ? Math.round(hy5 * 100) / 100 : null, hygContreIef5j: hyg, flux: Math.round(flux * 10) / 10, fluxNormal: norm },
    jours, amorce: true };
  if (opts.ecrire === false) return out;
  const w = await gh(env, MT_P, { method: "PUT", body: JSON.stringify({ message: "Météo du marché : " + out.nom + " (" + score + "/10)", content: b64e(JSON.stringify(out, null, 1) + "\n"), sha }) }); NREQ++;
  out.ecrit = w.ok || w.status;
  return out;
}

// ===== Brief de secours (15 déc. 2026) =====
// Le brief Claude de 7h45 peut manquer (limite d'usage de l'abonnement atteinte : 14 et 15 déc.). Dès 8h30 à Paris, jour ouvré, s'il n'est
// pas dans le dépôt, le serveur écrit data/briefs/latest.json et soir.json avec les IA gratuites. Chiffres = cours Yahoo lus ici, jamais inventés
// (contrôle : tout nombre du texte doit venir des données). Marqué secours:true. Un brief Claude arrivé plus tard le remplace.
let BS_A = 0, BS_DER = null;
// 24 déc. 2026 : constante manquante depuis la création du brief de secours (ReferenceError avalée en silence, rien n'était jamais écrit)
const BS_FICHIER = "data/meta/brief-secours.json";
const BS_SYM = [["^GSPC", "S&P 500"], ["^NDX", "Nasdaq 100"], ["^FCHI", "CAC 40"], ["^GDAXI", "DAX"], ["^N225", "Nikkei 225"], ["^VIX", "VIX"], ["^TNX", "taux américain à 10 ans, en pourcents"], ["EURUSD=X", "euro en dollars"], ["CL=F", "pétrole WTI, en dollars"], ["GC=F", "or, en dollars"]];
function bsFenetre(now) {
  const offP = fDecal(now, "Europe/Paris"), loc = new Date(now + offP), j = fYmd(loc), m = loc.getUTCHours() * 60 + loc.getUTCMinutes();
  return fWd(j) !== 0 && fWd(j) !== 6 && m >= 8 * 60 + 30 && m < 16 * 60;
}
async function bsCours() {
  const sortie = await Promise.all(BS_SYM.map(async ([s, nom]) => {
    try {
      const r = await fetch("https://query1.finance.yahoo.com/v8/finance/chart/" + encodeURIComponent(s) + "?range=5d&interval=1d", { headers: { "User-Agent": UA, Accept: "application/json" } });
      if (!r.ok) return null; const j = await r.json(), R = (((j.chart || {}).result) || [])[0]; if (!R) return null;
      const T = R.timestamp || [], C = ((R.indicators || {}).quote || [{}])[0].close || [], L = [];
      for (let i = 0; i < T.length; i++) if (C[i] != null) L.push({ date: fYmd(T[i] * 1000), v: Math.round(C[i] * 100) / 100 });
      if (L.length < 2) return null;
      const a = L[L.length - 1], b = L[L.length - 2];
      return { id: s, nom, date: a.date, valeur: a.v, precedent: b.v, variationPct: Math.round((a.v / b.v - 1) * 10000) / 100 };
    } catch (x) { return null; }
  }));
  return sortie.filter(Boolean);
}
// nombres du texte : tous doivent figurer dans les données (valeurs, variations, arrondis), petits entiers et années permis
function bsNombres(txt) { return (String(txt).match(/\d+(?:[   ]\d{3})*(?:[.,]\d+)?/g) || []).map(x => x.replace(/[\s   ]/g, "").replace(",", ".")).map(x => String(Number(x))); }
function bsPermis(pack) {
  const P = new Set();
  const ajoute = v => { if (typeof v !== "number" || !isFinite(v)) return; for (const x of [Math.abs(v)]) for (const d of [0, 1, 2]) P.add(String(Number(x.toFixed(d)))); P.add(String(Math.trunc(Math.abs(v)))); };
  for (const q of pack.cours) { ajoute(q.valeur); ajoute(q.precedent); ajoute(q.variationPct); }
  // 29 déc. 2026 : les noms des indices portent des nombres (S&P 500, Nasdaq 100, CAC 40, Nikkei 225) que le contrôle refusait toujours
  for (const q of pack.cours) for (const n of String(q.nom || "").match(/\d+/g) || []) P.add(String(Number(n)));
  for (const n of JSON.stringify(pack.agenda || []).match(/\d+(?:[.,]\d+)?/g) || []) P.add(String(Number(n.replace(",", "."))));
  return P;
}
function bsControle(o, pack) {
  const t = JSON.stringify(o); if (/[–—]/.test(t)) return "tiret cadratin ou demi-cadratin interdit";
  if (!o.brief || !o.brief.titre || !Array.isArray(o.brief.contexte) || !o.brief.contexte.length) return "brief incomplet";
  if (!o.soir || !o.soir.titre || !Array.isArray(o.soir.bilan) || !o.soir.bilan.length) return "bilan incomplet";
  const P = bsPermis(pack);
  for (const n of bsNombres(t)) { const v = Number(n); if (P.has(n)) continue; if (Number.isInteger(v) && v <= 31) continue; if (v >= 2025 && v <= 2028 && Number.isInteger(v)) continue; return "nombre absent des données : " + n; }
  return null;
}
const BS_SYS = "Tu rédiges en français simple le brief du matin d'un investisseur débutant (horizon court terme) à partir de DONNEES seulement. " +
  "Règles : 1) N'écris AUCUN nombre absent des DONNEES (cours, variations en pourcents, agenda) ; nombres à la française (virgule décimale). Pas de chiffre inventé ni de cause inventée : si les DONNEES ne donnent pas la raison d'un mouvement, dis seulement qu'aucune raison n'est fournie. " +
  "2) Les valeurs de cours sont à la date indiquée (date de la dernière clôture ou séance en cours) ; la variation est face à la clôture précédente. " +
  "3) Aucun nom de média ni de site, aucun tiret cadratin ni demi-cadratin, jamais de conseil ni d'objectif de cours. 4) Explique chaque terme technique entre parenthèses. " +
  "Réponds uniquement par un objet JSON {\"brief\":{\"titre\":\"une phrase\",\"contexte\":[\"2 à 3 paragraphes de 2 à 4 phrases : comment les marchés ont fini et ce qu'indiquent taux, dollar, pétrole, or, VIX ; puis ce que l'agenda du jour et des prochains jours demande de surveiller\"],\"attention\":[{\"titre\":\"...\",\"texte\":\"1 à 2 phrases\",\"tickers\":[\"SPX\"]}]},\"soir\":{\"titre\":\"une phrase sur la dernière séance américaine\",\"bilan\":[\"1 à 2 paragraphes sur la dernière séance : indices américains, VIX, taux, devise, pétrole, or\"],\"retenir\":\"une phrase\"}}. Au plus 2 éléments dans attention.";
async function briefSecours(env, now, opts = {}) {
  if (!env.GH_TOKEN || !anListe(env).length) return false;
  const offP = fDecal(now, "Europe/Paris"), aujourd = fYmd(now + offP), jourOuvre = fJourOuvre(now, offP, 0).jour;
  NREQ++; const cur = await lireJson(env, "data/briefs/latest.json"), doc = cur.v || {};
  if (!opts.force && String(doc.date || "") >= jourOuvre) { BS_A = Date.now() + 3600e3; return false; }
  NREQ++; const E = (await lireJson(env, BS_FICHIER)).v || {};
  if (!opts.force) { if (E.jour === aujourd && ((E.essais || 0) >= 4 || E.ok)) return false; if (E.jour === aujourd && Date.parse(E.a || 0) > now - 10 * 60e3) return false; }
  const essais = (E.jour === aujourd ? E.essais || 0 : 0) + 1;
  if (opts.ecrire !== false) { try { await gCommit(env, { [BS_FICHIER]: { jour: aujourd, essais, a: new Date(now).toISOString(), ok: false } }, "Brief de secours : essai " + essais); } catch (x) {} }
  const cours = await bsCours(); NREQ += BS_SYM.length;
  if (cours.length < 5) { BS_DER = { erreur: "cours Yahoo insuffisants (" + cours.length + ")" }; return true; }
  const veille = doc.date && Date.parse(aujourd) - Date.parse(doc.date) <= 3 * 864e5 ? { titre: doc.titre, contexte: (doc.contexte || []).slice(0, 2) } : null;
  const agenda = (doc.semaine || []).filter(x => x && x.date >= aujourd).slice(0, 14).map(x => ({ jour: x.jour, heure: x.heure, zone: x.zone, nom: x.nom, importance: x.importance, attendu: x.consensus, precedent: x.precedent }));
  const pack = { aujourdhui: aujourd, cours, agenda, veille };
  const { P } = await anCompteur(env); NREQ++; P.pause = {};   // le brief prime : on réessaie même les modèles mis en pause (une 429 coûte une requête)
  const log = [], rates = new Set(); let o = null, err = null;
  for (let k = 0; k < 2 && !o; k++) {
    const w = await anEssayer(env, P, [], BS_SYS, JSON.stringify({ DONNEES: pack, aCorriger: err }), log, rates);
    if (!w) { err = "aucun modèle disponible"; break; }
    err = bsControle(w.o, pack); if (!err) { o = w.o; o._k = w.k; }
  }
  if (!o) { BS_DER = { erreur: err, log: log.slice(-5) }; return true; }
  const sp = cours.find(c => c.id === "^GSPC"), jour = sp ? sp.date : fJourPrec(aujourd), gen = new Date(now + offP).toISOString().slice(0, 19) + "+0" + Math.round(offP / 36e5) + ":00";
  const brief = Object.assign({}, doc, { hier: null, date: aujourd, generatedAt: gen, titre: "Brief de secours : " + o.brief.titre, contexte: o.brief.contexte, attention: (o.brief.attention || []).slice(0, 2), resultats: [], secours: true, secoursPar: o._k,
    sources: [{ titre: "Cours Yahoo Finance relevés à " + gen.slice(11, 16), url: "https://finance.yahoo.com/" }] });
  const hier = { date: jour, generatedAt: gen, titre: "Bilan de secours : " + o.soir.titre, bilan: o.soir.bilan, mouvements: [], retenir: o.soir.retenir || "", attention: [], secours: true, sources: brief.sources };
  const F = { [BS_FICHIER]: { jour: aujourd, essais, a: new Date(now).toISOString(), ok: true, modele: o._k } };
  if (!opts.force || opts.ecrire) { brief.hier = hier; F["data/briefs/latest.json"] = brief; }
  if (opts.ecrire !== false) await gCommit(env, F, "Brief de secours écrit par les IA gratuites (brief Claude absent à 8h30)");
  BS_DER = { ok: true, ecrit: opts.ecrire !== false, modele: o._k, brief, hier };
  return true;
}
