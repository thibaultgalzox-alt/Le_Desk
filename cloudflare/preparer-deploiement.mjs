// Prépare le déploiement du Worker desk-agenda par GitHub Actions.
// Lit la configuration en ligne (réglages, liaisons, réveils, adresse workers.dev)
// et écrit cloudflare/wrangler.toml pour la garder telle quelle.
// Usage : node preparer-deploiement.mjs avant   (lit la config, écrit wrangler.toml)
//         node preparer-deploiement.mjs apres   (vérifie que rien n'a été perdu)
// Variables : CLOUDFLARE_API_TOKEN, CLOUDFLARE_ACCOUNT_ID. Aucune valeur de secret n'est lue ni affichée.

import { readFileSync, writeFileSync } from "node:fs";

const NOM = "desk-agenda";
const JETON = process.env.CLOUDFLARE_API_TOKEN;
const COMPTE = process.env.CLOUDFLARE_ACCOUNT_ID;
const ETAPE = process.argv[2] || "avant";
const ICI = new URL(".", import.meta.url).pathname;
const SAUVE = ICI + ".config-avant.json";

if (!JETON || !COMPTE) {
  console.error("Il manque le secret GitHub CLOUDFLARE_API_TOKEN ou CLOUDFLARE_ACCOUNT_ID.");
  process.exit(1);
}

async function api(chemin) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${COMPTE}/workers/scripts/${NOM}${chemin}`, {
    headers: { Authorization: `Bearer ${JETON}` },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.success) {
    const err = (j.errors || []).map((e) => `${e.code} ${e.message}`).join(" ; ");
    throw new Error(`Lecture ${chemin || "/"} refusée (${r.status}) ${err}`);
  }
  return j.result;
}

async function lire() {
  const reglages = await api("/settings");
  const reveils = await api("/schedules");
  let sousDomaine = { enabled: true, previews_enabled: false };
  try { sousDomaine = await api("/subdomain"); } catch (e) { console.log("Adresse workers.dev non lue, gardée active par défaut."); }
  return {
    date: reglages.compatibility_date || "2024-09-23",
    drapeaux: reglages.compatibility_flags || [],
    liaisons: (reglages.bindings || []).map((b) => ({ name: b.name, type: b.type })),
    observabilite: reglages.observability || null,
    placement: reglages.placement || null,
    crons: (reveils.schedules || []).map((s) => s.cron),
    workersDev: sousDomaine.enabled !== false,
    apercus: !!sousDomaine.previews_enabled,
  };
}

const q = (s) => JSON.stringify(String(s));

function ecrireToml(c) {
  const l = [];
  l.push("# Écrit à chaque déploiement par preparer-deploiement.mjs, à partir de la config en ligne. Ne pas modifier à la main.");
  l.push(`name = ${q(NOM)}`);
  l.push(`main = "agenda-worker.js"`);
  l.push(`compatibility_date = ${q(c.date)}`);
  if (c.drapeaux.length) l.push(`compatibility_flags = [${c.drapeaux.map(q).join(", ")}]`);
  l.push(`workers_dev = ${c.workersDev}`);
  l.push(`preview_urls = ${c.apercus}`);
  l.push("# Garde les variables texte saisies dans le tableau de bord (les secrets ne sont jamais touchés).");
  l.push("keep_vars = true");
  l.push("");
  l.push("[triggers]");
  l.push(`crons = [${c.crons.map(q).join(", ")}]`);
  if (c.observabilite && c.observabilite.enabled) {
    l.push("");
    l.push("[observability]");
    l.push("enabled = true");
    if (c.observabilite.head_sampling_rate != null) l.push(`head_sampling_rate = ${c.observabilite.head_sampling_rate}`);
  }
  if (c.placement && c.placement.mode === "smart") {
    l.push("");
    l.push("[placement]");
    l.push(`mode = "smart"`);
  }
  writeFileSync(ICI + "wrangler.toml", l.join("\n") + "\n");
}

const resume = (c) =>
  `date ${c.date}, drapeaux [${c.drapeaux.join(", ")}], réveils [${c.crons.join(" | ")}], workers.dev ${c.workersDev ? "actif" : "coupé"}\n` +
  `liaisons : ${c.liaisons.map((b) => `${b.name} (${b.type})`).join(", ") || "aucune"}`;

if (ETAPE === "avant") {
  const c = await lire();
  console.log("Config en ligne avant déploiement :\n" + resume(c));
  // Les secrets et variables texte restent en place (keep_vars). Toute autre liaison (KV, D1, R2...)
  // serait retirée par le déploiement : on s'arrête plutôt que de la perdre.
  const autres = c.liaisons.filter((b) => !["secret_text", "plain_text"].includes(b.type));
  if (autres.length) {
    console.error(`Arrêt : liaisons à recopier d'abord dans preparer-deploiement.mjs : ${autres.map((b) => `${b.name} (${b.type})`).join(", ")}`);
    process.exit(1);
  }
  if (!c.crons.length) {
    console.log("Aucun réveil en ligne : on remet celui de chaque minute.");
    c.crons = ["* * * * *"];
  }
  // Second réveil chaque minute, réservé aux alertes de prix (voir ALERTES_CRON dans agenda-worker.js)
  if (!c.crons.includes("*/1 * * * *")) { console.log("Ajout du réveil des alertes de prix (*/1 * * * *)."); c.crons.push("*/1 * * * *"); }
  // Troisième réveil, toutes les 2 min, réservé au « Pourquoi ça bouge » (voir PQ_CRON dans agenda-worker.js, 11 déc. 2026)
  if (!c.crons.includes("*/2 * * * *")) { console.log("Ajout du réveil du pourquoi ça bouge (*/2 * * * *)."); c.crons.push("*/2 * * * *"); }
  writeFileSync(SAUVE, JSON.stringify(c));
  ecrireToml(c);
  console.log("\n" + readFileSync(ICI + "wrangler.toml", "utf8"));
} else {
  const avant = JSON.parse(readFileSync(SAUVE, "utf8"));
  const apres = await lire();
  console.log("Config en ligne après déploiement :\n" + resume(apres));
  const noms = new Set(apres.liaisons.map((b) => b.name));
  const perdues = avant.liaisons.filter((b) => !noms.has(b.name));
  const cronsPerdus = avant.crons.filter((x) => !apres.crons.includes(x));
  if (perdues.length || cronsPerdus.length) {
    console.error(`PROBLÈME : perdu ${[...perdues.map((b) => b.name), ...cronsPerdus.map((x) => "réveil " + x)].join(", ")}`);
    process.exit(1);
  }
  console.log("Rien de perdu : secrets, variables et réveils identiques.");
}
