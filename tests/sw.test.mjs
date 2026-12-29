// 29 déc. 2026 : après « Forcer la mise à jour », la page des réglages affichait tout le code de index.html : le service worker rendait la
// page d'accueil à la place de version.txt quand le réseau échouait, et la page l'insérait telle quelle. Ce test rejoue le cas.
import fs from "fs"; import assert from "assert"; import test from "node:test";
const src = fs.readFileSync(new URL("../sw.js", import.meta.url), "utf8");
function monter() {
  const L = {}, cache = new Map([["http://x/index.html", new Response("<html>ACCUEIL</html>")]]);
  const self = { addEventListener: (n, f) => (L[n] = f), location: { origin: "http://x", href: "http://x/sw.js" }, clients: { matchAll: async () => [], claim() {} }, registration: {} };
  globalThis.caches = { match: async u => { const k = typeof u === "string" ? "http://x/" + u : u.url.split("?")[0]; const r = cache.get(k); return r ? r.clone() : undefined; }, open: async () => ({ put: async () => {}, add: async () => {} }), keys: async () => [], delete: async () => {} };
  new Function("self", "location", "caches", "fetch", "Response", "Request", "URL", "setTimeout", src)(self, self.location, globalThis.caches, async () => { throw new Error("réseau coupé"); }, Response, Request, URL, setTimeout);
  return L.fetch;
}
const appeler = async (f, url, mode = "same-origin") => { let rep; f({ request: { url, method: "GET", mode }, respondWith: p => { rep = p; }, waitUntil: () => {} }); return rep ? await rep.catch(e => "erreur") : "non intercepté"; };
test("version.txt n'est jamais servi par le service worker", async () => assert.strictEqual(await appeler(monter(), "http://x/version.txt?1"), "non intercepté"));
test("réseau coupé : un fichier de script ne devient jamais la page d'accueil", async () => { const r = await appeler(monter(), "http://x/idees.js"); assert.ok(r === "erreur" || (r instanceof Response && (r.type === "error" || !/ACCUEIL/.test(await r.text().catch(() => ""))))); });
test("réseau coupé : une page rend la copie de l'accueil", async () => { const r = await appeler(monter(), "http://x/?maj=1", "navigate"); assert.ok(r instanceof Response && /ACCUEIL/.test(await r.text())); });
