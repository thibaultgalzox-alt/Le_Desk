// Contrôle des nombres du brief de secours (29 déc. 2026) : les noms d'indices (S&P 500, CAC 40...) doivent passer, un chiffre inventé non.
import fs from "fs"; import assert from "assert"; import test from "node:test";
const s = fs.readFileSync(new URL("../cloudflare/agenda-worker.js", import.meta.url), "utf8");
const grab = n => { const i = s.indexOf("function " + n + "("); let d = 0; for (let k = s.indexOf("{", i); k < s.length; k++) { if (s[k] == "{") d++; if (s[k] == "}") { d--; if (!d) return s.slice(i, k + 1); } } };
const { bsControle } = new Function(["bsNombres", "bsPermis", "bsControle"].map(grab).join("\n") + ";return {bsControle}")();
const pack = { cours: [{ nom: "S&P 500", valeur: 6905.12, precedent: 6880.5, variationPct: 0.36 }], agenda: [] };
const doc = c => ({ brief: { titre: "T", contexte: [c] }, soir: { titre: "B", bilan: ["x"] } });
test("nom d'indice et cours permis", () => assert.strictEqual(bsControle(doc("Le S&P 500 gagne 0,36 % à 6905,12."), pack), null));
test("chiffre inventé refusé", () => assert.match(bsControle(doc("Il gagne 4,2 %."), pack), /absent/));
test("tiret refusé", () => assert.match(bsControle(doc("a — b"), pack), /tiret/));
