/* TRADY, édition des stores : remplace desk-shim.js.
   - Données communes : lues sur le serveur public (/pub/d), qui livre selon l'abonnement.
   - Données de l'utilisateur (liste de suivi, idées, progression, portefeuille) : gardées sur ce téléphone, jamais envoyées.
   - Assistant : /pub/ia, avec accord préalable. Aucune clé à saisir. */
(function(){
const C=window.TRADY_CFG,SRV=C.serveur,N=window.NATIF_API||{natif:false};
const ERR=(code,message)=>Object.assign(new Error(message||code),{code});
const PERSO=/^((watchlist|learn|plans|idees|routine|portfolio|alerts|etiquettes|profils)\/|journal\/main$|cache\/(live|yahoo|f_|f2_))/;
const PREMIER={'watchlist/main':{sections:[{name:'Mes premiers titres',items:[{k:'index',t:'SPX',n:'S&P 500'},{k:'stock',t:'AAPL',n:'Apple'},{k:'stock',t:'NVDA',n:'NVIDIA'},{k:'stock',t:'MSFT',n:'Microsoft'}]}]}};
const lire=k=>{try{const v=localStorage.getItem(k);return v==null?undefined:JSON.parse(v)}catch(e){return undefined}};
/* mémoire pleine : on libère les copies hors ligne, jamais les données de l'utilisateur */
function vider(){try{Object.keys(localStorage).filter(k=>/^(pub-doc:|desk-mc:)/.test(k)).forEach(k=>localStorage.removeItem(k))}catch(e){}}
function ecrire(k,v){const s=JSON.stringify(v);try{localStorage.setItem(k,s)}catch(e){vider();try{localStorage.setItem(k,s)}catch(x){return false}}return true}

/* ---------- identité d'achat (anonyme) et niveau ---------- */
let ID=lire('trady-id')||'';
let pretID;const PRET=ID?Promise.resolve():Promise.race([new Promise(ok=>pretID=ok),new Promise(ok=>setTimeout(ok,N.natif?4000:0))]);
window.TRADY_ID={get:()=>ID,set:v=>{if(v&&v!==ID){ID=v;ecrire('trady-id',v)}pretID&&pretID()}};
/* compte connecté : son jeton dit au serveur qui il est ; sinon, l'identifiant d'achat anonyme de l'appareil */
async function serveur(chemin,o){await PRET;o=o||{};const K=window.COMPTE;
  const va=j=>fetch0(SRV+chemin,Object.assign({},o,{headers:Object.assign({'X-Trady-Id':ID},j?{Authorization:'Bearer '+j}:{},o.headers||{})}));
  const j=K&&K.idLocal()?await K.jeton():'';let r=await va(j);
  if(r.status===401&&j){const n=await K.renouveler();r=await va(n)}return r}

/* ---------- documents ---------- */
const mem={},subs={},LOADERS={},cours={};
const cop=v=>v==null?v:JSON.parse(JSON.stringify(v));
async function persoLire(p){
  if(p in mem)return mem[p];
  let v=lire('trady:'+p);
  if(v===undefined&&N.natif)try{const r=await N.Preferences.get({key:p});if(r&&r.value){v=JSON.parse(r.value);ecrire('trady:'+p,v)}}catch(e){}   // copie de secours du téléphone
  return mem[p]=v===undefined?cop(PREMIER[p]||null):v;
}
async function persoEcrire(p,v){mem[p]=v;const ok=ecrire('trady:'+p,v);
  if(!/^cache\//.test(p)&&N.natif)await N.Preferences.set({key:p,value:JSON.stringify(v)});else if(!ok)throw ERR('plein','La mémoire du téléphone est pleine.')}
async function publicLire(p){
  if(cours[p])return cours[p];
  return cours[p]=(async()=>{
    const k='pub-doc:'+p;let r;
    try{r=await serveur('/pub/d?p='+encodeURIComponent(p))}catch(e){window.DESK_LASTERR='Pas de connexion au serveur';const v=lire(k);if(v!==undefined)return v;throw ERR('offline','Hors ligne')}
    if(r.status===402&&p.startsWith('lib/')){const j=await r.json().catch(()=>({}));if(j.erreur==='jour')OFFRE.ouvrir('plus',j.message);return null}
    if(r.status===404||r.status===402)return null;
    if(!r.ok){window.DESK_LASTERR='Le serveur a répondu '+r.status;const v=lire(k);if(v!==undefined)return v;throw ERR('srv_'+r.status,'Serveur '+r.status)}
    const t=await r.text(),v=JSON.parse(t);if(t.length<250000)ecrire(k,v);return v;
  })().finally(()=>{delete cours[p]});
}
const estPerso=p=>PERSO.test(p);
const valeur=p=>p==='meta/serveur'?Promise.resolve({url:SRV}):estPerso(p)?persoLire(p):publicLire(p);
const snap=v=>({exists:v!=null,data:()=>v});
window.deskReload=p=>(LOADERS[p]||[]).forEach(f=>f());
function doc(path){
  return{
    get:async()=>snap(await valeur(path)),
    set:async v=>{v=cop(v);if(estPerso(path))await persoEcrire(path,v);(subs[path]||[]).forEach(f=>f(snap(v)))},   // une donnée commune ne s'écrit jamais d'ici
    onSnapshot:(cb,err)=>{(subs[path]=subs[path]||[]).push(cb);
      let der;const c=estPerso(path)?undefined:lire('pub-doc:'+path);if(c!==undefined){der=JSON.stringify(c);try{cb(snap(c))}catch(e){}}
      const load=()=>valeur(path).then(v=>{(window.DESK_READAT=window.DESK_READAT||{})[path]=Date.now();const s=JSON.stringify(v);if(s!==der){der=s;cb(snap(v))}}).catch(e=>{if(der===undefined&&err)err(e)});
      (LOADERS[path]=LOADERS[path]||[]).push(load);load();
      if(estPerso(path))return()=>{subs[path]=subs[path].filter(f=>f!==cb)};
      const t=setInterval(()=>{if(document.visibilityState==='visible')load()},300000),vis=()=>{if(document.visibilityState==='visible')load()};document.addEventListener('visibilitychange',vis);
      return()=>{clearInterval(t);document.removeEventListener('visibilitychange',vis);subs[path]=subs[path].filter(f=>f!==cb)}}
  };
}
window.TRADY_DONNEES={
  titres:()=>{const w=mem['watchlist/main'];return w&&w.sections?w.sections.reduce((n,s)=>n+s.items.length,0):0},
  oublierCopies:vider,
  toutEffacer:async()=>{try{Object.keys(localStorage).filter(k=>!/^trady-(id|niv|compte|profil)$/.test(k)).forEach(k=>localStorage.removeItem(k))}catch(e){}if(N.natif)await N.Preferences.clear()},
  copie:async()=>{const o={};for(const p of ['watchlist/main','idees/main','plans/main','portfolio/main','journal/main','learn/main','routine/main','etiquettes/agenda'])o[p]=await persoLire(p);return JSON.stringify(o,null,1)}
};

/* ---------- assistant : toute demande vers /ia passe par la version publique, après accord ---------- */
const fetch0=window.fetch.bind(window),dit=(message,s)=>new Response(JSON.stringify({message}),{status:s,headers:{'Content-Type':'application/json'}});
window.fetch=async(u,o)=>{
  if(typeof u!=='string'||u!==SRV+'/ia')return fetch0(u,o);
  if(OFFRE.rang()<2){OFFRE.ouvrir('pro','L\'assistant fait partie de TRADY Pro.');return dit('L\'assistant fait partie de TRADY Pro.',402)}
  if(!await OFFRE.accordIA())return dit('Sans ton accord, aucune question n\'est envoyée à l\'assistant.',403);
  return serveur('/pub/ia',o);
};
async function sample(prompt,o){
  o=o||{};if(prompt.length>8800)prompt=prompt.slice(0,5600)+'\n[…]\n'+prompt.slice(-3100);
  const r=await fetch(SRV+'/ia',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:prompt,h:[]}),signal:o.signal});
  if(!r.ok){let m='';try{m=(await r.json()).message}catch(e){}throw ERR('ia',m||'l\'assistant ne répond pas')}
  const rd=r.body.getReader(),dec=new TextDecoder();let text='';
  for(;;){const{done,value}=await rd.read();if(done)break;text+=dec.decode(value,{stream:true});o.onText&&o.onText({text})}
  return{text,stop:'end_turn'};
}
const mcp={callTool:async()=>{throw ERR('server_not_connected','Donnée indisponible pour ce titre')}};
const CFG={ghRepo:'',ghToken:'public',tdKey:'',avKey:'',anKey:'public',fhKey:'',model:'',effort:''};
window.DESK_CFG={get:()=>Object.assign({},CFG),set:()=>{},DEF:CFG};
window.claude={use:async k=>k==='db'?{doc}:k==='mcp'?mcp:k==='sample'?sample:null};
window.TRADY_SERVEUR=serveur;
})();
