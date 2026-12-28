// Adresses protégées du serveur : fermées au public, ouvertes au bon workflow GitHub ou à la clé ADMIN_KEY.
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, writeFileSync, mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const src = readFileSync(new URL("../cloudflare/agenda-worker.js", import.meta.url), "utf8");
const f = join(mkdtempSync(join(tmpdir(), "worker-")), "w.mjs");
writeFileSync(f, src + "\nexport { accesRefuse, oidcOk };\n");
const W = await import(f);
const statut = async (chemin, entetes = {}, env = {}) => {
  const req = new Request("https://x.dev" + chemin, { headers: entetes });
  const r = await W.accesRefuse(req, env, new URL(req.url));
  return r ? r.status : "ouvert";
};

// Faux GitHub : une vraie paire de clés RSA, servie à la place de celle de GitHub
const { publicKey, privateKey } = await crypto.subtle.generateKey({ name: "RSASSA-PKCS1-v1_5", modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]), hash: "SHA-256" }, true, ["sign", "verify"]);
const jwk = Object.assign(await crypto.subtle.exportKey("jwk", publicKey), { kid: "k1" });
globalThis.fetch = async () => Response.json({ keys: [jwk] });
const b64 = x => Buffer.from(x).toString("base64url");
async function jeton(wf, plus = {}) {
  const t = Math.floor(Date.now() / 1000);
  const corps = b64(JSON.stringify({ alg: "RS256", kid: "k1" })) + "." + b64(JSON.stringify(Object.assign({ iss: "https://token.actions.githubusercontent.com", aud: "le-desk-veilleur",
    repository: "thibaultgalzox-alt/le_desk", workflow_ref: `thibaultgalzox-alt/le_desk/.github/workflows/${wf}.yml@refs/heads/main`, exp: t + 300, nbf: t - 5 }, plus)));
  return { Authorization: "Bearer " + corps + "." + b64(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", privateKey, new TextEncoder().encode(corps))) };
}

test("chaque adresse d'essai ou de relance du code est fermée au public", async () => {
  const P = [...new Set([...src.matchAll(/url\.pathname === "(\/[\w-]+)"/g)].map(m => m[1]))].filter(p => /-(go|test|annuler|modeles)$/.test(p) && p !== "/push-test");
  assert.ok(P.length >= 20);
  for (const p of P) assert.equal(await statut(p), 401, p);
  for (const p of ["/mesure-donnees", "/mesure-copier", "/inities-notifier", "/?test=2", "/yq?test=2"]) assert.equal(await statut(p), 401, p);
});

test("ce que l'appli utilise reste ouvert", async () => {
  for (const p of ["/", "/?test=1", "/push-test?id=abc", "/yq?s=NVDA", "/ys?q=a", "/yh?s=NVDA", "/fred", "/fh", "/fond?s=NVDA", "/cal-res", "/vapid", "/sante", "/relais-gh?p=x"]) assert.equal(await statut(p), "ouvert", p);
});

test("jeton GitHub : seulement le bon workflow du bon dépôt", async () => {
  assert.equal(await statut("/mesure-donnees", await jeton("mesure")), "ouvert");
  assert.equal(await statut("/mesure-copier", await jeton("mesure")), "ouvert");
  assert.equal(await statut("/inities-notifier", await jeton("inities")), "ouvert");
  assert.equal(await statut("/mesure-donnees", await jeton("inities")), 401);
  assert.equal(await statut("/mesure-donnees", await jeton("mesure", { repository: "autre/depot" })), 401);
  assert.equal(await statut("/analyse-go", await jeton("mesure")), 401);
  assert.equal(await statut("/mesure-donnees", { Authorization: "Bearer a.b.c" }), 401);
  const faux = await jeton("mesure"); faux.Authorization = faux.Authorization.slice(0, -6) + "AAAAAA";
  assert.equal(await statut("/mesure-donnees", faux), 401);
});

test("relais des données : journal accepté, mesure et inities toujours refusés", async () => {
  const oidc = async wf => W.oidcOk(new Request("https://x.dev/", { headers: await jeton(wf) }));
  assert.equal(await oidc("journal"), true);
  assert.equal(await oidc("controle-regles"), true);
  assert.equal(await oidc("mesure"), "workflow refusé");
});

test("clé ADMIN_KEY : ouvre seulement si elle est posée et juste", async () => {
  assert.equal(await statut("/analyse-go", { Authorization: "Bearer cle" }, { ADMIN_KEY: "cle" }), "ouvert");
  assert.equal(await statut("/analyse-go", { Authorization: "Bearer non" }, { ADMIN_KEY: "cle" }), 401);
  assert.equal(await statut("/analyse-go", { Authorization: "Bearer undefined" }), 401);
});
