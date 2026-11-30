/* Le Desk : met en cache l'appli pour l'ouvrir hors ligne. Les données passent par le stockage du navigateur (desk-shim.js). */
const V='desk-v2';
const SHELL=['./','index.html','desk-shim.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','https://cdn.jsdelivr.net/npm/lightweight-charts@4.2.0/dist/lightweight-charts.standalone.production.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>Promise.allSettled(SHELL.map(u=>c.add(u)))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!=='GET')return;
  const shell=u.origin===location.origin||u.hostname==='cdn.jsdelivr.net'||u.hostname==='fonts.googleapis.com'||u.hostname==='fonts.gstatic.com';
  if(!shell)return; // API (GitHub, cours, Claude) : jamais via le cache du service worker
  const net=u.origin===location.origin?fetch(u.href,{cache:'no-cache',credentials:'same-origin'}):fetch(e.request); // no-cache : revalide toujours auprès de GitHub Pages, pour voir une mise à jour dès le rechargement
  e.respondWith(net.then(r=>{if(r.ok){const c=r.clone();caches.open(V).then(x=>x.put(e.request,c))}return r}).catch(()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||caches.match('index.html'))));
});
