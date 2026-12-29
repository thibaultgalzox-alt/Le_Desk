// Assemble l'édition des stores dans www/ à partir de l'appli de la racine du dépôt.
// Chaque retouche exige son texte exact : si l'appli change à cet endroit, la construction s'arrête et dit où, au lieu de livrer une version bancale.
import { readFileSync, writeFileSync, rmSync, mkdirSync, cpSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import { Script } from 'node:vm';
import { createHash } from 'node:crypto';
import { build } from 'esbuild';

const ici = fileURLToPath(new URL('.', import.meta.url)), racine = join(ici, '..'), www = join(ici, 'www'), src = join(ici, 'source');
const lis = p => readFileSync(p, 'utf8'), cfg = JSON.parse(lis(join(ici, 'reglages.json')));
const publier = process.argv.includes('--publier');
if (publier) {
  const manque = [['editeur', cfg.editeur], ['contact', cfg.contact], ['revenuecat.android', cfg.revenuecat.android], ['revenuecat.ios', cfg.revenuecat.ios]].filter(x => !x[1]).map(x => x[0]);
  for (const f of ['aide', 'conditions', 'confidentialite']) if (lis(join(ici, 'pages', f + '.html')).includes('à compléter')) manque.push('pages/' + f + '.html');
  if (manque.length) { console.error('À remplir (reglages.json et pages) avant de publier : ' + manque.join(', ')); process.exit(1); }
}
function change(t, avant, apres, n = 1) {
  const c = t.split(avant).length - 1;
  if (n === '+' ? !c : c !== n) throw new Error(`Retouche introuvable (${c} au lieu de ${n}) : ${avant.slice(0, 90)}`);
  return t.split(avant).join(apres);
}

rmSync(www, { recursive: true, force: true }); mkdirSync(join(www, 'polices'), { recursive: true });
for (const f of ['apprendre', 'testeur', 'icons', 'sons', 'concurrents.js', 'etoiles.js', 'idees.js', 'discussions.js', 'compte.js', 'compte.css', 'supabase.js', 'tradingview.html', 'manifest.webmanifest']) cpSync(join(racine, f), join(www, f), { recursive: true });
for (const f of ['socle.js', 'offres.js']) cpSync(join(src, f), join(www, f));
writeFileSync(join(www, 'offres.css'), lis(join(src, 'offres.css')) + lis(join(src, 'stores.css')));
cpSync(join(ici, 'node_modules/lightweight-charts/dist/lightweight-charts.standalone.production.js'), join(www, 'graphiques.js'));

// Polices embarquées : l'appli s'ouvre sans réseau et rien n'est demandé à Google
let css = '';
for (const [dossier, nom, graisses] of [['space-grotesk', 'Space Grotesk', [500, 700]], ['inter', 'Inter', [400, 600]], ['jetbrains-mono', 'JetBrains Mono', [500]]])
  for (const g of graisses) for (const [jeu, plage] of [['latin-ext', 'U+0100-02BA,U+1E00-1E9F,U+20A0-20AB,U+20AD-20C0'], ['latin', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212']]) {
    const f = `${dossier}-${jeu}-${g}-normal.woff2`; cpSync(join(ici, 'node_modules/@fontsource', dossier, 'files', f), join(www, 'polices', f));
    css += `@font-face{font-family:"${nom}";font-weight:${g};font-display:swap;src:url(polices/${f}) format("woff2");unicode-range:${plage}}\n`;
  }
writeFileSync(join(www, 'polices.css'), css);
await build({ entryPoints: [join(src, 'natif.js')], bundle: true, minify: true, format: 'iife', target: 'es2020', outfile: join(www, 'natif.js'), logLevel: 'error' });
const { contact, ...public_ } = cfg;
writeFileSync(join(www, 'reglages.js'), 'window.TRADY_CFG=' + JSON.stringify(public_) + ';\n');

let h = lis(join(racine, 'index.html'));
h = change(h, '<script src="desk-shim.js"></script><script src="compte.js"></script><script src="appli-stores/source/offres.js"></script><link rel="stylesheet" href="appli-stores/source/offres.css"><link rel="stylesheet" href="compte.css">', '<script src="reglages.js"></script><script src="natif.js"></script><script src="compte.js"></script><script src="socle.js"></script><script src="offres.js"></script><link rel="stylesheet" href="polices.css"><link rel="stylesheet" href="offres.css"><link rel="stylesheet" href="compte.css">');
h = change(h, '<link rel="preconnect" href="https://fonts.googleapis.com">\n', '');
h = h.replace(/<link href="https:\/\/fonts\.googleapis\.com[^>]*>\n/, () => ''); if (h.includes('fonts.googleapis.com')) throw new Error('Polices Google encore présentes');
h = change(h, 'https://cdn.jsdelivr.net/npm/lightweight-charts@4.2.0/dist/lightweight-charts.standalone.production.js', 'graphiques.js');
h = change(h, "if('serviceWorker' in navigator&&location.protocol==='https:'){", 'if(false){');                       // l'appli embarque déjà ses fichiers
h = change(h, 'Bonjour Thibault,', 'Bonjour', '+');
h = change(h, "Le lecteur est étudiant en master finance et investit lui-même (semis, tech, logiciel, biotech, quantique, énergie de l'IA).", 'Le lecteur apprend la finance.');
h = change(h, "(nsc==null?'–':nsc)+' · '+(nin==null?'–':nin),'titres · signaux'", "OFFRE.rang()<2?'Découvrir':(nsc==null?'–':nsc)+' · '+(nin==null?'–':nin),OFFRE.rang()<2?'avec TRADY Pro':'titres · signaux'");
h = change(h, 'Claude réfléchit…', "L’assistant réfléchit…");
h = change(h, 'Analyse par Claude', "Analyse par l’assistant"); h = change(h, 'Claude croise', "L’assistant croise"); h = change(h, 'Claude cherche les failles', "L’assistant cherche les failles"); h = change(h, 'Assemblée par Claude', "Assemblée par l’assistant");
h = change(h, 'async function openTicker(t){', 'async function openTicker(t){if(!OFFRE.fiche(t))return;');
// Réglages : la version des abonnés devant ; l'ancienne reste dans la page, cachée, parce que le code de l'appli y branche ses boutons
const a = h.indexOf('<section class="view band rg" id="v-reglages">'), z = h.indexOf('</section>', a) + 10; if (a < 0) throw new Error('Réglages introuvables');
const ancienne = h.slice(a, z).replace('<section class="view band rg" id="v-reglages">', '<div hidden>').replace(/<\/section>$/, '</div>').replace(/<details class="card">|<p class="rg-h">Aide<\/p>[\s\S]*$/, m => m.startsWith('<p') ? '</div>' : m);
h = h.slice(0, a) + lis(join(src, 'reglages.html')).split('@PAGES@').join(cfg.pages) + ancienne + h.slice(z);
writeFileSync(join(www, 'index.html'), h);

let ap = lis(join(www, 'apprendre/app.js'));
ap = change(ap, "' · <a href=\"'+lien+'\" target=\"_blank\" rel=\"noopener\">Ouvrir dans Claude</a>'", "''");
ap = change(ap, "m.innerHTML='<a href=\"'+lien+'\" target=\"_blank\" rel=\"noopener\">Ouvrir dans Claude</a>'", "m.innerHTML=''");
ap = change(ap, 'Ta question à Claude', "Ta question à l’assistant", '+');
writeFileSync(join(www, 'apprendre/app.js'), ap);
let id = lis(join(www, 'idees.js'));
id = change(id, "'<a class=\"btn ghost\" target=\"_blank\" rel=\"noopener\" href=\"https://claude.ai/new?q='+encodeURIComponent(defi)+'\">Contredis-moi</a>'", "''");
writeFileSync(join(www, 'idees.js'), id);

// Garde-fou : rien de personnel, ni de lien vers les outils du propriétaire, dans ce qui est affiché
for (const f of ['index.html', 'apprendre/app.js', 'idees.js', 'etoiles.js', 'concurrents.js', 'discussions.js', 'compte.js', 'testeur/app.js']) {
  const t = lis(join(www, f)).replace(/\/\*[\s\S]*?\*\//g, '').replace(/<!--[\s\S]*?-->/g, '').replace(/^\s*\/\/.*$/gm, '');
  for (const m of t.matchAll(/thibault(?!galzox)|tHIBS|ghp_|github_pat_|sk-ant-/gi)) throw new Error(`${f} contient encore « ${t.slice(m.index - 30, m.index + 30)} »`);
}
// Une retouche ne doit jamais casser le code : chaque script est relu avant d'être livré
const scripts = [...h.matchAll(/<script>([\s\S]*?)<\/script>/g)].map((m, i) => ['index.html, script ' + (i + 1), m[1]]).concat(['socle.js', 'offres.js', 'compte.js', 'discussions.js', 'idees.js', 'apprendre/app.js'].map(f => [f, lis(join(www, f))]));
for (const [nom, code] of scripts) try { new Script(code); } catch (e) { throw new Error(nom + ' : ' + e.message); }
// --essai : copie pour le navigateur (dossier essai-stores, servi par le Worker sur /essai/). Chaque fichier porte la version dans son adresse,
// pour qu'aucun cache ne montre l'ancien écran.
if (process.argv.includes('--essai')) {
  const cible = join(racine, 'essai-stores'), H = createHash('sha256');
  for (const f of ['index.html', 'reglages.js', 'natif.js', 'socle.js', 'offres.js', 'offres.css', 'polices.css', 'idees.js', 'etoiles.js', 'concurrents.js', 'discussions.js', 'compte.js', 'compte.css', 'supabase.js', 'testeur/app.js', 'apprendre/app.js', ...[1, 2, 3, 4, 5, 6, 7].map(i => `apprendre/lib-${i}.js`)]) H.update(lis(join(www, f)));
  const build = H.digest('hex').slice(0, 12);
  rmSync(cible, { recursive: true, force: true }); cpSync(www, cible, { recursive: true });
  writeFileSync(join(cible, 'reglages.js'), 'window.TRADY_CFG=' + JSON.stringify({ ...public_, build }) + ';\n');
  writeFileSync(join(cible, 'version-essai.txt'), build + '\n');
  writeFileSync(join(cible, 'index.html'), h.replace(/(<script[^>]* src="|<link rel="stylesheet" href=")([\w\-./]+)"/g, (m, a, f) => `${a}${f}?v=${build}"`));
  console.log('Version d\'essai : ' + build);
}
console.log('Édition des stores prête dans www/' + (publier ? '' : ' (essai : ' + (cfg.revenuecat.android ? 'achats branchés' : 'achats non branchés') + ')'));
