// Contrôle de chaque envoi sur main (29 déc. 2026) : après des marqueurs de conflit restés dans index.html, plus aucun envoi ne doit
// contenir de marqueur de conflit, de script inline ou de fichier .js/.mjs/.json/.py qui ne se charge pas. Échec = rouge dans Actions.
import { execSync, spawnSync } from "child_process"; import fs from "fs"; import os from "os"; import path from "path";
const fichiers = execSync("git ls-files", { encoding: "utf8" }).split("\n").filter(Boolean).filter(f => fs.existsSync(f));
const erreurs = [], tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ctl-"));
const MARQUEUR = /^(<{7}( |$)|>{7}( |$)|={7}$)/m;
const syntaxe = (code, nom, ext = ".js") => { const f = path.join(tmp, "x" + erreurs.length + Math.random().toString(36).slice(2) + ext); fs.writeFileSync(f, code); const r = spawnSync("node", ["--check", f], { encoding: "utf8" }); if (r.status) erreurs.push(nom + " : erreur de syntaxe : " + (r.stderr.split("\n").find(l => /Error/.test(l)) || "").slice(0, 160)); };
for (const f of fichiers) {
  if (!/\.(html|js|mjs|json|py|yml|yaml|md|css|webmanifest|txt)$/.test(f) || fs.statSync(f).size > 5e6) continue;
  const t = fs.readFileSync(f, "utf8");
  if (MARQUEUR.test(t) && !/^(tests\/|scripts\/controle_envoi)/.test(f)) { const n = t.slice(0, t.search(MARQUEUR)).split("\n").length; erreurs.push(f + " : marqueur de conflit ligne " + n); continue; }
  if (/\.(js|mjs)$/.test(f) && !/^(appli-android|appli-stores)\/.*(node_modules|build)/.test(f)) syntaxe(t, f, f.endsWith(".mjs") ? ".mjs" : ".js");
  else if (f.endsWith(".json") || f.endsWith(".webmanifest")) { try { JSON.parse(t); } catch (e) { erreurs.push(f + " : JSON illisible"); } }
  else if (f.endsWith(".html")) { let i = 0; for (const m of t.matchAll(/<script(?![^>]*\bsrc=)([^>]*)>([\s\S]*?)<\/script>/g)) { i++; if (!/type=["']?(application\/(ld\+)?json|text\/template)/.test(m[1])) syntaxe(m[2], f + " (script " + i + ")"); } }
  else if (f.endsWith(".py")) { const r = spawnSync("python3", ["-m", "py_compile", f], { encoding: "utf8" }); if (r.status) erreurs.push(f + " : Python illisible : " + r.stderr.trim().split("\n").pop().slice(0, 160)); }
}
if (erreurs.length) { console.error("ENVOI REFUSÉ :\n- " + erreurs.join("\n- ")); process.exit(1); }
console.log("Envoi propre : " + fichiers.length + " fichiers suivis, aucun marqueur de conflit, syntaxe correcte.");
