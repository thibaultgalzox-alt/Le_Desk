// Le Desk : serveur « Agenda en direct » (Cloudflare Worker gratuit, déclenché chaque minute). AUCUNE API payante.
// Juste après l'heure de chaque annonce de l'agenda (briefs/latest du dépôt le_desk_data) :
//  - macro : lit le chiffre publié, l'attendu et le précédent dans le calendrier économique public de TradingView ;
//  - résultats d'entreprise de la watchlist : lit le BPA et le chiffre d'affaires publiés chez Finnhub (clé gratuite, facultative) ;
//  - écrit le bloc « Résultat » : le chiffre, le sens (plus haut, plus bas, conforme) et la lecture préparée le matin
//    pour ce cas (« si plus haut que prévu » / « si plus bas que prévu »). L'appli l'affiche dans les 30 secondes.
// L'analyse détaillée et la réaction du marché arrivent plus tard par les tâches planifiées de l'abonnement Claude.
// Variables à créer dans Cloudflare (Settings > Variables and Secrets) :
//   GH_TOKEN     (secret) le même jeton GitHub que dans les Réglages de l'appli (accès au dépôt le_desk_data)
//   FINNHUB_KEY  (secret, facultatif) ta clé Finnhub gratuite, pour les résultats d'entreprises
//   GH_REPO      (texte, facultatif) par défaut thibaultgalzox-alt/le_desk_data
//   ANTHROPIC_KEY (secret, facultatif) clé API Claude (console Anthropic) : analyse écrite juste après le chiffre.
//                 Sans elle, la lecture reste celle préparée le matin et l'analyse arrive par la tâche de 22h37.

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
  async scheduled(event, env, ctx) { ctx.waitUntil(tour(env, Date.now(), true)); },
  // Diagnostic : https://<worker>.workers.dev/?test=1 (aucune écriture)
  async fetch(req, env, ctx) {
    const url = new URL(req.url);
    if (req.method === "OPTIONS") return new Response(null, { headers: CORS });
    if (url.pathname === "/yq") return coursYahoo(url);
    if (url.pathname === "/ys") return rechercheYahoo(url);
    if (!["1", "2"].includes(url.searchParams.get("test"))) return new Response("Le Desk : serveur de l'agenda et des cours. Ajoute ?test=1 pour un diagnostic.");
    try {
      const d = await tour(env, Date.now(), false, url.searchParams.get("test") === "2");
      d.adresse = url.origin;
      d.yahoo = await testYahoo();
      d.adresseEnregistree = await enregistrerAdresse(env, url.origin);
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

async function tour(env, now, ecrire, essaiClaude = false) {
  const { doc } = await lire(env);
  const ev = (doc && doc.semaine) || [];
  const dus = ev.filter(e => aTraiter(e, now));
  const diag = { ok: true, maintenant: new Date(now).toISOString(), jeton: !!env.GH_TOKEN, finnhub: !!env.FINNHUB_KEY, claude: !!env.ANTHROPIC_KEY,
    evenements: ev.map(e => ({ nom: e.nom, jour: e.jour, heure: e.heure, a: evAt(e, now) && new Date(evAt(e, now)).toISOString(), importance: e.importance, resultat: !!(e.resultat && e.resultat.valeur) })), essais: [] };
  // En diagnostic, on essaie aussi la dernière annonce passée, pour vérifier la correspondance avec le calendrier
  const essai = ecrire ? dus : ev.filter(e => evAt(e, now) && evAt(e, now) < now && (e.importance || 1) >= IMPORTANCE_MIN).slice(-3);
  let cal = null;
  for (const e of essai) {
    try {
      const watch = /watchlist/i.test(e.zone || "");
      if (watch && !/r[ée]sultat/i.test(e.nom || "")) continue;   // une audition ou un salon n'a pas de chiffre à publier
      let r;
      if (watch) r = await resultatsEntreprise(env, e, doc, now);
      else { cal = cal || await calendrier(now); r = macro(e, cal, now); }
      const d = { nom: e.nom, trouve: r || null };
      diag.essais.push(d);
      if (r && ecrire) {
        await ecrireRes(env, e, r, now);
        if (env.ANTHROPIC_KEY) {
          const a = await analyseClaude(env, e, r, doc);
          if (a.texte) await ecrireRes(env, e, Object.assign({}, r, { lecture: a.texte, source: r.source + " ; analyse Claude" }), Date.now(), "ia");
        }
      } else if (r && essaiClaude && env.ANTHROPIC_KEY && !diag.claudeEssai) {
        diag.claudeEssai = await analyseClaude(env, e, r, doc);   // ?test=2 : un appel réel, sans écriture
      }
    } catch (err) { diag.essais.push({ nom: e.nom, erreur: String(err) }); }
  }
  return diag;
}

// Chaque minute pendant 30 min après l'heure, puis toutes les 5 min jusqu'à 3 h après.
function aTraiter(e, now) {
  if (e.resultat && e.resultat.valeur) return false;
  if ((e.importance || 1) < IMPORTANCE_MIN) return false;
  const t = evAt(e, now); if (!t) return false;
  const min = Math.floor((now - t) / 60000);
  return (min >= 0 && min <= 30) || (min > 30 && min <= 180 && min % 5 === 0);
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

// ---------- Macro : calendrier économique public de TradingView ----------
async function calendrier(now) {
  const f = new Date(now - 864e5).toISOString(), t = new Date(now + 864e5).toISOString();
  const r = await fetch(`https://economic-calendar.tradingview.com/events?from=${f}&to=${t}&countries=US,EU,FR,DE,GB,CN,JP,CA,CH,IT,ES,AU`, {
    headers: { Origin: "https://www.tradingview.com", Referer: "https://www.tradingview.com/", "User-Agent": "Mozilla/5.0" } });
  if (!r.ok) throw new Error("Calendrier " + r.status);
  const j = await r.json(); return j.result || j;
}
const nf = (v, u, sc) => v == null ? null : String(v).replace(".", ",") + (sc ? " " + sc : "") + (u === "%" ? " %" : u ? " " + u : "");
function macro(e, cal, now) {
  const t = evAt(e, now); const zone = String(e.zone || "").toLowerCase();
  const pays = Object.keys(PAYS).filter(k => zone.includes(k)).map(k => PAYS[k]);
  let cands = cal.filter(x => Math.abs(Date.parse(x.date) - t) <= 5 * 60000 && (!pays.length || pays.includes(x.country)));
  const regle = MOTS.find(([fr]) => fr.test((e.nom || "") + " " + (e.tv || "")));
  if (e.tv) { const tv = String(e.tv).toLowerCase(); const exact = cands.filter(x => String(x.title).toLowerCase().includes(tv)); if (exact.length) cands = exact; }
  else if (regle) cands = cands.filter(x => regle[1].test(x.title));
  cands = cands.filter(x => x.actual != null);
  if (!cands.length) return null;
  cands.sort((a, b) => (b.importance || 0) - (a.importance || 0));
  const p = cands[0];
  const valeur = cands.slice(0, 3).map(x => `${x.title} : ${nf(x.actual, x.unit, x.scale)}${x.forecast != null ? " (attendu " + nf(x.forecast, x.unit, x.scale) + ")" : ""}${x.previous != null ? ", précédent " + nf(x.previous, x.unit, x.scale) : ""}`).join(" ; ");
  let sens = null;
  if (p.forecast != null) { const d = p.actual - p.forecast; const tol = Math.max(Math.abs(p.forecast) * 0.005, 1e-9); sens = Math.abs(d) <= tol ? "conforme" : d > 0 ? "haut" : "bas"; }
  return { valeur, sens, lecture: lecture(e, sens), source: "Calendrier économique TradingView" };
}
function lecture(e, sens) {
  const base = sens === "haut" ? e.siPlusHaut : sens === "bas" ? e.siPlusBas : null;
  if (sens === "conforme") return "Conforme aux attentes : pas de surprise sur le chiffre principal, le marché regarde alors les détails et les autres données du jour. Analyse détaillée plus tard dans la journée.";
  if (base) return base + " (Lecture préparée ce matin pour ce cas ; analyse détaillée et réaction du marché plus tard dans la journée.)";
  return "Pas d'attendu publié pour comparer. Analyse détaillée plus tard dans la journée.";
}

// ---------- Résultats d'entreprise : Finnhub (clé gratuite) ----------
async function resultatsEntreprise(env, e, doc, now) {
  if (!env.FINNHUB_KEY) return null;
  const tick = ((doc.resultats || []).map(r => r.ticker).filter(Boolean).find(t => new RegExp("\\b" + t.replace(".", "\\.") + "\\b").test(e.nom || ""))) || ((e.nom || "").match(/\b[A-Z]{2,5}\b/) || [])[0];
  if (!tick) return null;
  const d = new Date(evAt(e, now)).toISOString().slice(0, 10), d0 = new Date(evAt(e, now) - 2 * 864e5).toISOString().slice(0, 10), d1 = new Date(evAt(e, now) + 864e5).toISOString().slice(0, 10);
  const r = await fetch(`https://finnhub.io/api/v1/calendar/earnings?symbol=${encodeURIComponent(tick)}&from=${d0}&to=${d1}&token=${env.FINNHUB_KEY}`);
  if (!r.ok) throw new Error("Finnhub " + r.status);
  const x = ((await r.json()).earningsCalendar || []).find(z => z.epsActual != null);
  if (!x) return null;
  const md = v => v == null ? null : (v / 1e9).toFixed(2).replace(".", ",") + " Md$";
  const valeur = `${tick} : BPA ${String(x.epsActual).replace(".", ",")} $` + (x.epsEstimate != null ? ` (attendu ${String(x.epsEstimate).replace(".", ",")} $)` : "") + (x.revenueActual != null ? `, CA ${md(x.revenueActual)}` + (x.revenueEstimate != null ? ` (attendu ${md(x.revenueEstimate)})` : "") : "");
  let sens = null;
  if (x.epsEstimate != null) { const dd = x.epsActual - x.epsEstimate; sens = Math.abs(dd) <= Math.abs(x.epsEstimate) * 0.01 ? "conforme" : dd > 0 ? "haut" : "bas"; }
  return { valeur, sens, lecture: lecture(e, sens), source: "Finnhub" };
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
    if (!c) return;
    // le chiffre s'écrit une seule fois ; l'analyse Claude remplace seulement la lecture provisoire du serveur
    if (c.resultat && c.resultat.valeur && !(par === "ia" && c.resultat.par === "serveur")) return;
    c.resultat = { valeur: r.valeur, sens: r.sens, lecture: r.lecture, source: r.source, majA: new Date(now).toISOString(), par };
    const w = await gh(env, PATH, { method: "PUT", body: JSON.stringify({ message: "Agenda : résultat " + e.nom, content: b64e(JSON.stringify(doc, null, 2) + "\n"), sha }) });
    if (w.ok) return;
    if (w.status !== 409 && w.status !== 422) throw new Error("GitHub écriture " + w.status);
  }
}

// ---------- Analyse écrite après le chiffre (API Claude, clé ANTHROPIC_KEY) ----------
// Un appel par annonce, sans recherche web : le chiffre, l'attendu, le scénario du matin et la watchlist.
async function analyseClaude(env, e, r, doc) {
  let tickers = [];
  try { const w = await gh(env, "data/watchlist/main.json"); if (w.ok) { const j = JSON.parse(b64d((await w.json()).content)); tickers = (j.sections || []).flatMap(s => (s.items || []).map(i => i.t)); } } catch (x) {}
  const consigne = "Tu écris pour Le Desk, l'appli d'un investisseur particulier débutant (semi-conducteurs, tech, logiciels, biotech, quantique, énergie de l'IA). " +
    "Une annonce économique ou un résultat d'entreprise vient d'être publié. Écris 3 à 4 phrases simples en français : ce que le chiffre dit (comparé à l'attendu et au précédent), " +
    "la logique (taux, dollar, valorisation, marges) et l'effet probable sur les secteurs et titres concernés de sa watchlist. Explique tout terme technique en quelques mots. " +
    "N'invente aucun chiffre qui ne figure pas ci-dessous, ne décris pas la réaction du marché (tu ne la connais pas). Aucun tiret cadratin ni demi-cadratin. " +
    "Jamais de conseil d'achat ou de vente. Réponds uniquement par le texte, sans titre ni liste.";
  const donnees = {
    annonce: e.nom, zone: e.zone, heure: e.heure, attendu: e.consensus, precedent: e.precedent,
    publie: r.valeur, sens: r.sens, pourquoiCestSuivi: e.pourquoi, scenarioSiPlusHaut: e.siPlusHaut, scenarioSiPlusBas: e.siPlusBas,
    contexteDuMatin: [].concat((doc && (doc.contexte || doc.titre)) || []).map(x => typeof x === "string" ? x : JSON.stringify(x)).join(" ").slice(0, 2500), watchlist: tickers.join(", ")
  };
  try {
    const res = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_KEY, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
      body: JSON.stringify({ model: "claude-opus-5-5", max_tokens: 3000, output_config: { effort: "low" }, fallbacks: "default",
        system: consigne, messages: [{ role: "user", content: JSON.stringify(donnees, null, 1) }] })
    });
    const j = await res.json();
    if (!res.ok) return { erreur: (j.error && j.error.message) || ("HTTP " + res.status) };
    if (j.stop_reason === "refusal") return { erreur: "refus" };
    const texte = (j.content || []).filter(b => b.type === "text").map(b => b.text).join(" ").replace(/[\u2013\u2014]/g, ",").trim();
    return { texte: texte || null, jetons: j.usage ? { entree: j.usage.input_tokens, sortie: j.usage.output_tokens } : null };
  } catch (x) { return { erreur: String(x) }; }
}
