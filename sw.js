/* TRADY : met en cache l'appli pour l'ouvrir hors ligne. Les données passent par le stockage du navigateur (desk-shim.js). */
const V='desk-v26';
const SHELL=['./','index.html','desk-shim.js','compte.js','compte.css','supabase.js','appli-stores/source/offres.js','appli-stores/source/offres.css','apprendre/lib-1.js','apprendre/lib-2.js','apprendre/lib-3.js','apprendre/lib-4.js','apprendre/lib-5.js','apprendre/lib-6.js','apprendre/lib-7.js','apprendre/app.js','testeur/app.js','concurrents.js','etoiles.js','idees.js','discussions.js','manifest.webmanifest','icons/icon-192.png','icons/icon-512.png','https://cdn.jsdelivr.net/npm/lightweight-charts@4.2.0/dist/lightweight-charts.standalone.production.js'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>Promise.allSettled(SHELL.map(u=>c.add(new Request(u,{cache:'reload'}))))).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const u=new URL(e.request.url);if(e.request.method!=='GET')return;
  const shell=u.origin===location.origin||u.hostname==='cdn.jsdelivr.net'||u.hostname==='fonts.googleapis.com'||u.hostname==='fonts.gstatic.com';
  if(!shell)return; // API (GitHub, cours, Claude) : jamais via le cache du service worker
  if(u.origin===location.origin&&/\/version\.txt$/.test(u.pathname))return; // le contrôle de version va toujours au réseau : jamais une copie, jamais la page d'accueil à sa place
  const net=(u.origin===location.origin?fetch(u.href,{cache:'no-cache',credentials:'same-origin'}):fetch(e.request)).then(async r=>{if(r.ok&&/\.(html|js)$|\/$/.test(u.pathname)){const t=await r.clone().text();if(/^(<{7} |>{7} )/m.test(t))throw new Error('marqueur de conflit : version refusée')} // une page cassée n'entre jamais dans le cache
    if(r.ok){const c=r.clone();caches.open(V).then(x=>x.put(e.request,c))}return r});
  // Réseau d'abord (mise à jour visible dès le rechargement), mais sur réseau lent ou coupé on rend la copie en cache après 3 s au lieu de laisser l'écran blanc
  const cached=()=>caches.match(e.request,{ignoreSearch:true}).then(r=>r||(e.request.mode==='navigate'?caches.match('index.html'):null)||Response.error()); // la page d'accueil ne remplace qu'une page, jamais un fichier de données ou de script
  e.waitUntil(net.catch(()=>{}));
  e.respondWith(caches.match(e.request,{ignoreSearch:true}).then(hit=>{
    if(!hit)return net.catch(cached);
    const copie=hit.clone();let fini=false,tardive=false;net.then(()=>{fini=true},()=>{fini=true});
    const lent=new Promise(ok=>setTimeout(()=>{tardive=!fini;ok(hit)},3000));
    // Copie rendue faute de réseau assez vite : quand la vraie page arrive ensuite et qu'elle diffère, on prévient la page de se recharger (jamais bloqué sur l'ancienne version)
    if(e.request.mode==='navigate'||/(^|\/)(index\.html)?$/.test(u.pathname))e.waitUntil(net.then(async r=>{if(!tardive||!r.ok)return;const [a,b]=await Promise.all([copie.text(),r.clone().text()]);if(a!==b){const cs=await self.clients.matchAll({type:'window'});cs.forEach(c=>{try{c.navigate(c.url)}catch(x){c.postMessage({maj:1})}})}}).catch(()=>{}));
    return Promise.race([net.catch(()=>hit),lent]);
  }));
});

/* Notifications de l'Agenda : envoyées par le serveur Cloudflare (chiffre publié, puis analyse) */
self.addEventListener('push',e=>{
  let d={};try{d=e.data?e.data.json():{}}catch(x){d={title:'TRADY',body:e.data?e.data.text():''}}
  e.waitUntil(self.registration.showNotification(d.title||'TRADY',{body:d.body||'',tag:d.tag||'desk',renotify:true,icon:'icons/icon-192.png',badge:'icons/badge-96.png',data:{url:d.url||'./#agenda'}}));
});
self.addEventListener('notificationclick',e=>{
  e.notification.close();const url=new URL((e.notification.data&&e.notification.data.url)||'./#agenda',self.registration.scope).href;
  e.waitUntil(self.clients.matchAll({type:'window',includeUncontrolled:true}).then(cs=>{for(const c of cs){if('focus' in c){c.navigate?c.navigate(url).catch(()=>{}):0;return c.focus()}}return self.clients.openWindow(url)}));
});
