// Édition des stores : ce que le serveur livre selon l'abonnement, et ce qu'il ne livre jamais.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const src = readFileSync(new URL("../cloudflare/agenda-worker.js", import.meta.url), "utf8");
const f = join(mkdtempSync(join(tmpdir(), "worker-")), "w.mjs");
writeFileSync(f, src + "\nexport { editionPublique, essaiStores };\n");
const W = await import(f);

const id = c => "$RCAnonymousID:" + c.repeat(32), PLUS = id("a"), PRO = id("b"), FINI = id("c"), PANNE = id("d");
const demain = new Date(Date.now() + 864e5).toISOString(), hier = new Date(Date.now() - 864e5).toISOString();
const DOCS = {
  "lib/NVDA": { t: "NVDA", ov: { per: 30 }, these: { v: 2, texte: "secret" } },
  "briefs/latest": { titre: "T", contexte: ["un", "deux"], dossiers: [{ t: 1 }], secteurs: [1], hier: { bilan: ["a", "b"], retenir: "r" }, semaine: [{ nom: "CPI", analyse: "secret" }] },
  "journal/2026-12-28": { jour: "2026-12-28", evenements: [{ id: 1, titre: "CPI", donnees: { reel: "3 %" }, analyse: { these: "secret" } }] },
  "meta/veille": { etat: { wl: ["ASTS"] }, news: {} }, "scenarios/semaine": { x: 1 }, "meta/scanner": { x: 1 },
  "meta/library": { source: "collecte depuis le PC de tHIBS" }, "meta/mesure": { x: 1 }, "watchlist/main": { x: 1 },
};
let appelsRC = 0;
globalThis.fetch = async u => {
  u = String(u);
  if (u.includes("revenuecat")) {
    appelsRC++; const q = decodeURIComponent(u.split("/").pop());
    if (q === PANNE) return new Response("", { status: 500 });
    const E = q === PLUS ? { plus: { expires_date: demain } } : q === PRO ? { pro: { expires_date: demain } } : q === FINI ? { pro: { expires_date: hier } } : {};
    return Response.json({ subscriber: { entitlements: E } });
  }
  const p = u.split("/contents/data/")[1].replace(".json", "");
  return p in DOCS ? Response.json(DOCS[p]) : new Response("", { status: 404 });
};
globalThis.caches = { default: { match: async () => undefined, put: async () => {} } };
const appel = async (chemin, qui, env = { RC_KEY: "x" }, init = {}) => {
  const req = new Request("https://x.dev" + chemin, Object.assign({ headers: qui ? { "X-Trady-Id": qui, Origin: "https://localhost" } : {} }, init));
  const r = await W.editionPublique(req, env, { waitUntil() {} }, new URL(req.url));
  return { s: r.status, j: await r.json().catch(() => null) };
};
const d = (p, qui, env) => appel("/pub/d?p=" + encodeURIComponent(p), qui, env);

test("gratuit : textes payants retirés, chiffres gardés", async () => {
  const l = await d("lib/NVDA"); assert.equal(l.j.ov.per, 30); assert.ok(!("these" in l.j));
  const b = (await d("briefs/latest")).j; assert.deepEqual(b.contexte, ["un"]); assert.deepEqual(b.dossiers, []); assert.ok(!b.hier.retenir);
  const j = (await d("journal/2026-12-28")).j; assert.equal(j.evenements[0].donnees.reel, "3 %");
  assert.ok(!JSON.stringify([l.j, b, j]).includes("secret"));
  assert.equal((await d("scenarios/semaine")).s, 402); assert.equal((await d("meta/scanner")).s, 402);
});
test("Plus et Pro ouvrent chacun leur part", async () => {
  assert.equal((await d("lib/NVDA", PLUS)).j.these.texte, "secret");
  assert.equal((await d("scenarios/semaine", PLUS)).s, 200); assert.equal((await d("meta/scanner", PLUS)).s, 402);
  assert.equal((await d("meta/scanner", PRO)).s, 200);
  assert.equal((await appel("/pub/moi", PRO)).j.niveau, "pro");
});
test("abonnement fini, identifiant inventé ou clé absente : gratuit", async () => {
  assert.equal((await appel("/pub/moi", FINI)).j.niveau, "gratuit");
  assert.equal((await appel("/pub/moi", "pirate")).j.niveau, "gratuit");
  assert.equal((await appel("/pub/moi", id("e"), {})).j.niveau, "gratuit");
  assert.equal((await appel("/pub/moi", PANNE)).s, 503);
});
test("les données personnelles ne sortent jamais, même en Pro", async () => {
  for (const p of ["watchlist/main", "idees/main", "portfolio/main", "alerts/main", "plans/main", "learn/main", "routine/main", "meta/mesure", "meta/push", "meta/ia", "meta/sante", "meta/compteurs", "etiquettes/agenda", "../README", "lib/../meta/push", "lib/.."]) assert.equal((await d(p, PRO)).s, 404, p);
  assert.deepEqual((await d("meta/veille", PRO)).j.etat.wl, []);
  assert.ok(!JSON.stringify((await d("meta/library")).j).includes("tHIBS"));
});
test("l'abonnement est relu au plus une fois par tranche de 10 minutes", async () => {
  const a = appelsRC; await d("meta/scanner", PRO); await d("lib/NVDA", PRO); assert.equal(appelsRC, a);
});
test("l'assistant est réservé à Pro", async () => {
  assert.equal((await appel("/pub/ia", PLUS, { RC_KEY: "x", GROQ_KEY: "g" }, { method: "POST", body: "{}" })).s, 402);
});
test("version d'essai : seuls les fichiers de l'appli sont servis", async () => {
  const e = async p => (await W.essaiStores(new URL("https://x.dev" + p), { waitUntil() {} })).status;
  assert.equal(await e("/essai"), 302);
  for (const p of ["/essai/a.json", "/essai/x", "/essai/%2e%2e/a.js", "/essai/a..js"]) assert.equal(await e(p), 404, p);
});
