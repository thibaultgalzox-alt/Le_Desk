// Le Desk : serveur « Agenda en direct » (Cloudflare Worker, déclenché chaque minute).
// Rôle : juste après l'heure de chaque annonce de l'agenda (briefs/latest), chercher le chiffre publié
// avec Claude (recherche web), rédiger le bloc « Résultat » et l'enregistrer dans le dépôt de données
// le_desk_data, que l'appli relit toutes les 30 s autour de chaque annonce.
// Variables à créer dans Cloudflare (Settings > Variables and Secrets) :
//   GH_TOKEN       (secret) jeton GitHub limité au dépôt le_desk_data, droit Contents en lecture et écriture
//   ANTHROPIC_KEY  (secret) clé API Claude (console.anthropic.com)
//   GH_REPO        (texte, facultatif) par défaut thibaultgalzox-alt/le_desk_data
//   MODEL          (texte, facultatif) par défaut claude-opus-5-5 ; claude-sonnet-5-5 coûte environ 2 fois moins
// Aucun chiffre n'est inventé : si Claude ne trouve pas le chiffre publié, rien n'est écrit et le serveur réessaie plus tard.

const ESSAIS_MIN = [1, 3, 8, 20, 45];   // minutes après l'heure de l'annonce (5 essais au plus : chaque essai coûte un appel Claude)
const IMPORTANCE_MIN = 2;               // les annonces d'importance 1 sont laissées aux tâches planifiées (moins chères, plus tard dans la journée)
const PATH = "data/briefs/latest.json";

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(tour(env, Date.now())); },
  // Test manuel : ouvrir https://<worker>.workers.dev/?test=1 renvoie l'état (aucune écriture)
  async fetch(req, env) {
    const u = new URL(req.url);
    if (u.searchParams.get("test") !== "1") return new Response("Le Desk : serveur de l'agenda. Ajoute ?test=1 pour un diagnostic.", { status: 200 });
    const { doc } = await lire(env);
    const now = Date.now();
    const ev = ((doc && doc.semaine) || []).map(e => ({ nom: e.nom, jour: e.jour, heure: e.heure, a: evAt(e, now) ? new Date(evAt(e, now)).toISOString() : null, resultat: !!(e.resultat && e.resultat.valeur), aTraiter: aTraiter(e, now) }));
    return Response.json({ ok: true, maintenant: new Date(now).toISOString(), modele: env.MODEL || "claude-opus-5-5", cle: !!env.ANTHROPIC_KEY, jeton: !!env.GH_TOKEN, evenements: ev });
  }
};

async function tour(env, now) {
  const { doc } = await lire(env);
  const dus = ((doc && doc.semaine) || []).filter(e => aTraiter(e, now));
  for (const e of dus) {
    try {
      const r = await chercher(env, e, now);
      if (r && r.trouve && r.valeur) await ecrire(env, e, r, now);
    } catch (err) { console.log("Échec pour " + e.nom + " : " + err); }
  }
}

function aTraiter(e, now) {
  if (e.resultat && e.resultat.valeur) return false;
  if ((e.importance || 1) < IMPORTANCE_MIN) return false;
  const t = evAt(e, now); if (!t) return false;
  const min = Math.floor((now - t) / 60000);
  return ESSAIS_MIN.includes(min);
}

// Heure d'un événement : jour « Mer 2 déc » et heure « 14:30 » (heure de Paris) -> millisecondes
const MOIS = { jan: 0, "fév": 1, fev: 1, mar: 2, avr: 3, mai: 4, juin: 5, juil: 6, "aoû": 7, aou: 7, sep: 8, oct: 9, nov: 10, "déc": 11, dec: 11 };
function evAt(e, now) {
  const m = String(e.jour || "").toLowerCase().match(/(\d{1,2})\s+([a-zéû]+)/);
  const h = String(e.heure || "").match(/(\d{1,2})[:h](\d{2})/);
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

// ---------- GitHub (dépôt de données) ----------
function gh(env, path, init = {}) {
  const repo = env.GH_REPO || "thibaultgalzox-alt/le_desk_data";
  return fetch(`https://api.github.com/repos/${repo}/contents/${path}`, Object.assign({}, init, {
    headers: { Authorization: "Bearer " + env.GH_TOKEN, Accept: "application/vnd.github+json", "User-Agent": "le-desk-agenda", "Content-Type": "application/json" }
  }));
}
const b64d = s => new TextDecoder().decode(Uint8Array.from(atob(s.replace(/\n/g, "")), c => c.charCodeAt(0)));
const b64e = s => { const b = new TextEncoder().encode(s); let x = ""; for (let i = 0; i < b.length; i += 0x8000) x += String.fromCharCode(...b.subarray(i, i + 0x8000)); return btoa(x); };
async function lire(env) {
  const r = await gh(env, PATH);
  if (!r.ok) throw new Error("GitHub lecture " + r.status);
  const j = await r.json();
  return { doc: JSON.parse(b64d(j.content)), sha: j.sha };
}
async function ecrire(env, e, r, now) {
  for (let essai = 0; essai < 3; essai++) {
    const { doc, sha } = await lire(env);
    const cible = (doc.semaine || []).find(x => x.nom === e.nom && x.jour === e.jour && x.heure === e.heure);
    if (!cible || (cible.resultat && cible.resultat.valeur)) return;   // déjà rempli entre-temps
    cible.resultat = { valeur: r.valeur, sens: r.sens, lecture: r.lecture, majA: new Date(now).toISOString(), par: "serveur" };
    if (r.reaction) cible.resultat.reaction = r.reaction;
    const w = await gh(env, PATH, { method: "PUT", body: JSON.stringify({ message: "Agenda : résultat " + e.nom, content: b64e(JSON.stringify(doc, null, 2) + "\n"), sha }) });
    if (w.ok) return;
    if (w.status !== 409 && w.status !== 422) throw new Error("GitHub écriture " + w.status);
  }
}

// ---------- Claude ----------
const SYSTEME = `Tu complètes l'agenda économique du « Desk » de tHIBS, étudiant en finance et investisseur débutant (semis, tech, logiciel, biotech, quantique, énergie de l'IA).
On te donne un événement (publication macro ou résultats d'entreprise) dont l'heure vient de passer. Cherche sur le web le chiffre RÉELLEMENT publié, dans des sources fiables (sites officiels BEA, BLS, Eurostat, INSEE, S&P Global, banques centrales, communiqués des entreprises, agences de presse).
Règles :
- N'invente jamais un chiffre. Si la publication n'est pas encore trouvable, réponds trouve=false.
- Français simple, chaque terme technique expliqué en quelques mots, aucun tiret cadratin ni demi-cadratin.
- Jamais de conseil d'achat ou de vente : explique seulement les mécanismes.
Réponds UNIQUEMENT par un objet JSON, sans texte autour :
{"trouve": true|false,
 "valeur": "chiffre publié et attendu en une ligne courte, ex. PCE core +0,4 % sur un mois (attendu +0,3 %), 3,3 % sur un an ; pour une entreprise : BPA 2,10 $ (attendu 1,95 $), CA 3,1 Md$ (attendu 3,0 Md$)",
 "sens": "haut" | "bas" | "conforme" (par rapport au consensus ; pour une entreprise, haut = meilleur que prévu),
 "lecture": "2 à 3 phrases : ce que ça veut dire, la logique (taux, dollar, valorisation) et l'effet sur les secteurs concernés",
 "reaction": "réaction déjà visible du marché (indices, taux 10 ans, dollar, titre) si connue, sinon chaîne vide"}`;

async function chercher(env, e, now) {
  if (!env.ANTHROPIC_KEY) throw new Error("ANTHROPIC_KEY manquante");
  const ev = { nom: e.nom, zone: e.zone, jour: e.jour, heure_paris: e.heure, attendu: e.consensus, precedent: e.precedent, siPlusHaut: e.siPlusHaut, siPlusBas: e.siPlusBas };
  const messages = [{ role: "user", content: "Maintenant : " + new Date(now).toLocaleString("fr-FR", { timeZone: "Europe/Paris" }) + " (heure de Paris).\nÉvénement :\n" + JSON.stringify(ev) }];
  let res;
  for (let tour = 0; tour < 4; tour++) {
    const r = await fetch("https://api.anthropic.com/v1/messages", {
      method: "POST",
      headers: { "content-type": "application/json", "x-api-key": env.ANTHROPIC_KEY, "anthropic-version": "2026-10-21", "anthropic-beta": "server-side-fallback-2026-07-01" },
      body: JSON.stringify({
        model: env.MODEL || "claude-opus-5-5", max_tokens: 16000, fallbacks: "default",
        thinking: { type: "adaptive" }, output_config: { effort: "low" },
        system: SYSTEME, messages,
        tools: [{ type: "web_search_20260209", name: "web_search", max_uses: 4 }]
      })
    });
    if (!r.ok) throw new Error("Claude " + r.status + " " + (await r.text()).slice(0, 300));
    res = await r.json();
    if (res.stop_reason !== "pause_turn") break;
    messages.push({ role: "assistant", content: res.content });   // reprise automatique côté serveur
  }
  if (!res || res.stop_reason === "refusal") return null;
  const texte = (res.content || []).filter(b => b.type === "text").map(b => b.text).join("\n");
  const m = texte.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const j = JSON.parse(m[0]);
    if (!["haut", "bas", "conforme"].includes(j.sens)) j.sens = null;
    return j;
  } catch { return null; }
}
