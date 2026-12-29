/* TRADY, version appli : remplace l'environnement claude.ai (base, connecteurs, Claude) par tes propres clés.
   - Base : fichiers JSON dans ton dépôt GitHub privé (data/<collection>/<id>.json), via l'API GitHub.
   - Connecteurs : API Twelve Data et Alpha Vantage appelées directement.
   - Claude : API Anthropic avec ta clé.
   Les clés restent dans ce navigateur (localStorage), jamais dans le dépôt. */
(function(){
const LS='desk-cfg';
const DEF={ghRepo:'thibaultgalzox-alt/le_desk_data',ghToken:'',tdKey:'',avKey:'',anKey:'',fhKey:'',model:'claude-opus-5-5',effort:'medium'};
function cfg(){try{return Object.assign({},DEF,JSON.parse(localStorage.getItem(LS)||'{}'))}catch(e){return Object.assign({},DEF)}}
function saveCfg(c){localStorage.setItem(LS,JSON.stringify(c))}
const ERR=(code,message)=>Object.assign(new Error(message||code),{code});

/* ---------- base : GitHub ---------- */
const LOCAL=/^cache\/(live|f_|f2_)/; // documents qui changent trop souvent pour faire un commit à chaque écriture
const shas={},mem={},subs={};
const b64e=s=>{const b=new TextEncoder().encode(s);let x='';for(let i=0;i<b.length;i+=0x8000)x+=String.fromCharCode.apply(null,b.subarray(i,i+0x8000));return btoa(x)};
function ghUrl(path){const c=cfg();return'https://api.github.com/repos/'+c.ghRepo+'/contents/data/'+path.split('/').map(encodeURIComponent).join('/')+'.json'}
function ghHead(raw){const c=cfg();return{'Authorization':'Bearer '+c.ghToken,'Accept':raw?'application/vnd.github.raw+json':'application/vnd.github+json','X-GitHub-Api-Version':'2022-11-28'}}
/* Copie locale des documents : écrite en différé, un document à la fois, pour ne pas bloquer l'affichage au démarrage (30 documents à sérialiser pesaient ~250 ms sur Android) ;
   tout est écrit d'un coup si la page se ferme ou passe en arrière-plan, et une lecture voit tout de suite la valeur en attente. */
const PEND={};let pendT=0;
function cacheGet(p){try{if(p in PEND)return JSON.parse(JSON.stringify(PEND[p]));const v=localStorage.getItem('desk-doc:'+p);return v?JSON.parse(v):undefined}catch(e){return undefined}}
/* Place : la copie des documents ne doit jamais prendre celle de la session du compte (29 déc. 2026). Budget fixe, copies les plus anciennes retirées d'abord,
   et si le navigateur refuse quand même une écriture on libère de la place puis on réessaie (avant : l'erreur était avalée en silence). */
const BUDGET=1400000,GARDE=/^desk-doc:(cache\/|watchlist\/|learn\/|plans\/|idees\/|routine\/|portfolio\/|alerts\/|etiquettes\/|profils\/|journal\/main$|meta\/(push|serveur)$)/; // GARDE : documents à toi ou qui n'existent qu'ici, jamais retirés pour faire de la place
let TS=null,STO_ERR=null;
const tsLire=()=>{if(!TS)try{TS=JSON.parse(localStorage.getItem('desk-doc-t')||'{}')}catch(e){TS={}}return TS};
const tsEcrire=()=>{try{localStorage.setItem('desk-doc-t',JSON.stringify(TS||{}))}catch(e){}};
function docsTaille(){let t=0;try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith('desk-doc:'))t+=(localStorage.getItem(k)||'').length}}catch(e){}return t}
function liberer(voulu,sauf){let lib=0;try{const ts=tsLire(),ks=[];for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);if(k&&k.startsWith('desk-doc:')&&k!==sauf&&!GARDE.test(k))ks.push(k)}
  ks.sort((x,y)=>(ts[x]||0)-(ts[y]||0));for(const k of ks){if(lib>=voulu)break;lib+=(localStorage.getItem(k)||'').length;localStorage.removeItem(k);delete ts[k]}tsEcrire()}catch(e){}return lib}
function cacheEcrire(p,v){const k='desk-doc:'+p;try{const s=JSON.stringify(v);if(s.length>=300000){localStorage.removeItem(k);return}
  const ts=tsLire(),dej=(localStorage.getItem(k)||'').length,exces=docsTaille()-dej+s.length-BUDGET;if(exces>0)liberer(exces,k);
  try{localStorage.setItem(k,s)}catch(e){liberer(s.length*2+200000,k);try{localStorage.setItem(k,s)}catch(e2){STO_ERR={t:Date.now(),m:String(e2&&e2.name||e2)}}}
  ts[k]=Date.now()}catch(e){STO_ERR={t:Date.now(),m:String(e&&e.name||e)}}}
window.DESK_STO={liberer,taille:()=>{let t=0;try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);t+=k.length+(localStorage.getItem(k)||'').length}}catch(e){}return t*2},docs:docsTaille,erreur:()=>STO_ERR,noter:e=>{STO_ERR={t:Date.now(),m:String(e&&e.name||e)}}};
function cacheSuite(){pendT=0;const k=Object.keys(PEND)[0];if(k===undefined)return;const v=PEND[k];delete PEND[k];cacheEcrire(k,v);if(Object.keys(PEND).length)pendT=setTimeout(cacheSuite,40);else tsEcrire()}
function cacheTout(){clearTimeout(pendT);pendT=0;for(const k of Object.keys(PEND)){const v=PEND[k];delete PEND[k];cacheEcrire(k,v)}tsEcrire()}
function cachePut(p,v){PEND[p]=v;if(!pendT)pendT=setTimeout(cacheSuite,300)}
addEventListener('pagehide',cacheTout);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')cacheTout()});
/* ---------- essai d'une offre (propriétaire, Réglages) ----------
   Tant que l'essai dure, les données communes viennent du serveur public (/pub/d), qui applique les vraies limites de l'offre au compte connecté.
   Ce qui est à toi (watchlist, idées, progression…) reste lu et écrit dans ton dépôt. Rien de commun n'est écrit ni gardé en copie :
   une version réduite ne doit jamais remplacer la complète. */
const ESSAI=(()=>{try{return/^[012]$/.test(localStorage.getItem('trady-essai')||'')}catch(e){return false}})();
const SRV='https://desk-agenda.thibault-galzox-f8f.workers.dev';
const A_MOI=/^((watchlist|learn|plans|idees|routine|portfolio|alerts|etiquettes|profils)\/|journal\/main$|cache\/(live|yahoo|f_|f2_)|meta\/(push|serveur)$)/;
const parServeur=p=>ESSAI&&!A_MOI.test(p);
async function serveur(chemin,o){const K=window.COMPTE,va=j=>fetch0(SRV+chemin,Object.assign({},o,{headers:Object.assign(j?{Authorization:'Bearer '+j}:{},(o&&o.headers)||{})}));
  const j=K&&K.idLocal()?await K.jeton():'';let r=await va(j);if(r.status===401&&j)r=await va(await K.renouveler());return r}
const fetch0=window.fetch.bind(window),enCours={};
function pubGet(path){return enCours[path]=enCours[path]||(async()=>{let r;
  try{r=await serveur('/pub/d?p='+encodeURIComponent(path))}catch(e){window.DESK_LASTERR_T=Date.now();window.DESK_LASTERR='Pas de connexion au serveur';throw ERR('offline','Hors ligne')}
  if(r.status===402){const j=await r.json().catch(()=>({}));if(j.erreur==='jour')OFFRE.ouvrir('plus',j.message);return null}
  if(r.status===404)return null;
  if(!r.ok){window.DESK_LASTERR_T=Date.now();window.DESK_LASTERR='Le serveur a répondu '+r.status;throw ERR('srv_'+r.status,'Serveur '+r.status)}
  return r.json()})().finally(()=>{delete enCours[path]})}
if(ESSAI)window.fetch=(u,o)=>{if(typeof u!=='string'||u!==SRV+'/ia')return fetch0(u,o);
  if(OFFRE.rang()<2){OFFRE.ouvrir('pro','L\'assistant fait partie de TRADY Pro.');return Promise.resolve(new Response(JSON.stringify({message:'L\'assistant fait partie de TRADY Pro.'}),{status:402,headers:{'Content-Type':'application/json'}}))}
  return serveur('/pub/ia',o)};
window.TRADY_DONNEES={titres:()=>{const w=mem['watchlist/main'];return w&&w.sections?w.sections.reduce((n,s)=>n+s.items.length,0):0},oublierCopies:()=>{}};
async function ghGet(path){
  if(parServeur(path))return pubGet(path);
  if(LOCAL.test(path)){const v=cacheGet(path);return v===undefined?null:v}
  const c=cfg();if(!c.ghToken)throw ERR('no_token','Jeton GitHub manquant (Réglages)');
  let r;try{r=await fetch(ghUrl(path),{headers:ghHead(false),cache:'no-store'})}catch(e){window.DESK_LASTERR_T=Date.now();window.DESK_LASTERR='GitHub injoignable (réseau) en lisant '+path;const v=cacheGet(path);if(v!==undefined)return v;throw ERR('offline','Hors ligne')}
  if(r.status===404){delete shas[path];return null}
  if(!r.ok){window.DESK_LASTERR_T=Date.now();window.DESK_LASTERR='GitHub a répondu '+r.status+(r.status===401?' (jeton refusé : recolle le jeton dans Réglages)':r.status===404||r.status===403?' (le jeton n\'a pas accès à '+cfg().ghRepo+')':'')+' en lisant '+path;const v=cacheGet(path);if(v!==undefined)return v;throw ERR('gh_'+r.status,'GitHub '+r.status)}
  const j=await r.json();shas[path]=j.sha;let txt;
  if(j.content&&j.encoding==='base64'){const bin=atob(j.content.replace(/\n/g,'')),n=bin.length,u8=new Uint8Array(n);for(let i=0;i<n;i++)u8[i]=bin.charCodeAt(i);txt=new TextDecoder().decode(u8)}
  else{const r2=await fetch(ghUrl(path),{headers:ghHead(true),cache:'no-store'});txt=await r2.text()} // fichiers de plus de 1 Mo
  const v=JSON.parse(txt);cachePut(path,v);return v;
}
const wq={};
async function ghPut(path,val){
  if(parServeur(path)){mem[path]=val;return}   // essai d'une offre : une donnée commune ne s'écrit pas
  mem[path]=val;cachePut(path,val);
  if(LOCAL.test(path))return;
  // une écriture à la fois par document, la plus récente gagne
  const prev=wq[path]||Promise.resolve();
  const run=prev.catch(()=>{}).then(async()=>{
    const c=cfg();if(!c.ghToken)throw ERR('no_token','Jeton GitHub manquant');
    for(let attempt=0;attempt<3;attempt++){
      if(shas[path]===undefined){try{const r=await fetch(ghUrl(path),{headers:ghHead(false),cache:'no-store'});if(r.ok)shas[path]=(await r.json()).sha;else shas[path]=null}catch(e){}}
      const body={message:'Desk : '+path,content:b64e(JSON.stringify(mem[path]))};if(shas[path])body.sha=shas[path];
      const r=await fetch(ghUrl(path),{method:'PUT',headers:Object.assign(ghHead(false),{'Content-Type':'application/json'}),body:JSON.stringify(body)});
      if(r.ok){shas[path]=(await r.json()).content.sha;return}
      if(r.status===409||r.status===422){shas[path]=undefined;continue}
      throw ERR('gh_'+r.status,'Écriture GitHub refusée ('+r.status+')');
    }
  });
  wq[path]=run;return run;
}
const LOADERS={};window.deskReload=p=>(LOADERS[p]||[]).forEach(f=>f());
function snap(v){const exists=v!=null;return{exists,data:()=>v}}
function doc(path){
  return{
    get:async()=>{if(path in mem&&LOCAL.test(path))return snap(mem[path]);const v=await ghGet(path);mem[path]=v;return snap(v)},
    set:async v=>{await ghPut(path,JSON.parse(JSON.stringify(v)));(subs[path]||[]).forEach(f=>f(snap(mem[path])))},
    onSnapshot:(cb,err)=>{(subs[path]=subs[path]||[]).push(cb);
      const c=parServeur(path)?undefined:cacheGet(path);if(c!==undefined)try{cb(snap(c))}catch(e){}
      const load=()=>ghGet(path).then(v=>{(window.DESK_READAT=window.DESK_READAT||{})[path]=Date.now();const s=JSON.stringify(v);if(s!==JSON.stringify(mem[path])||c===undefined){mem[path]=v;cb(snap(v))}}).catch(e=>{if(c===undefined&&err)err(e)});
      (LOADERS[path]=LOADERS[path]||[]).push(load);
      load();const t=setInterval(()=>{if(document.visibilityState==='visible')load()},300000);
      const vis=()=>{if(document.visibilityState==='visible')load()};document.addEventListener('visibilitychange',vis);
      return()=>{clearInterval(t);document.removeEventListener('visibilitychange',vis);subs[path]=(subs[path]||[]).filter(f=>f!==cb)}}
  };
}

/* ---------- connecteurs ---------- */
const mcache={};
function mcGet(k,st){const m=mcache[k];if(m&&Date.now()-m.t<st)return m.v;try{const x=JSON.parse(localStorage.getItem('desk-mc:'+k)||'null');if(x&&Date.now()-x.t<st)return x.v}catch(e){}return undefined}
function mcPut(k,v){mcache[k]={t:Date.now(),v};try{const s=JSON.stringify({t:Date.now(),v});if(s.length<400000)localStorage.setItem('desk-mc:'+k,s)}catch(e){}}
async function td(tool,input){
  const c=cfg();if(!c.tdKey)throw ERR('server_not_connected','Clé Twelve Data manquante (Réglages)');
  if(tool==='get_quote'){
    const q=new URLSearchParams({symbol:input.symbol,apikey:c.tdKey});if(input.prepost)q.set('prepost','true');
    const j=await (await fetch('https://api.twelvedata.com/quote?'+q)).json();
    if(j.status==='error'||j.code)return'Error '+(j.code||'')+': '+(j.message||'erreur');
    j.is_market_open=String(j.is_market_open);return j;
  }
  if(tool==='get_api_usage'){const j=await (await fetch('https://api.twelvedata.com/api_usage?apikey='+encodeURIComponent(c.tdKey))).json();return'timestamp;current_usage;plan_limit\n'+(j.timestamp||'')+';'+(j.current_usage??'')+';'+(j.plan_limit??'')}
  if(tool==='get_time_series'){const q=new URLSearchParams(Object.assign({},input,{apikey:c.tdKey}));return await (await fetch('https://api.twelvedata.com/time_series?'+q)).json()}
  throw ERR('not_in_manifest','Outil Twelve Data non pris en charge : '+tool);
}
async function av(tool,input){
  const c=cfg();if(!c.avKey)throw ERR('server_not_connected','Clé Alpha Vantage manquante (Réglages)');
  const q=new URLSearchParams({function:tool,apikey:c.avKey});
  for(const [k,v] of Object.entries(input||{}))if(k!=='return_full_data'&&v!=null)q.set(k,v);
  const r=await fetch('https://www.alphavantage.co/query?'+q);const txt=await r.text();const s=txt.trim();
  if(s[0]==='{'||s[0]==='['){try{return JSON.parse(s)}catch(e){}}
  return txt;
}
const mcp={callTool:async(server,tool,input,opts)=>{
  const st=opts&&opts.cache&&opts.cache.staleTime;const key=server+'|'+tool+'|'+JSON.stringify(input||{});
  if(st){const v=mcGet(key,st);if(v!==undefined)return{payload:v,cache:true}}
  let v;try{v=/twelve/i.test(server)?await td(tool,input):await av(tool,input)}catch(e){if(e.code)throw e;throw ERR('server_unavailable',e.message)}
  if(st&&!(v&&typeof v==='object'&&(v.Information||v.Note||v['Error Message'])))mcPut(key,v);
  return{payload:v,cache:false};
}};

/* ---------- Claude ---------- */
async function sample(prompt,o){
  if(ESSAI){o=o||{};if(prompt.length>8800)prompt=prompt.slice(0,5600)+'\n[…]\n'+prompt.slice(-3100);
    const r=await fetch(SRV+'/ia',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:prompt,h:[]}),signal:o.signal});
    if(!r.ok){let m='';try{m=(await r.json()).message}catch(e){}throw ERR('ia',m||'l\'assistant ne répond pas')}
    const text=await r.text();o.onText&&o.onText({text});return{text,stop:'end_turn'}}
  o=o||{};const c=cfg();if(!c.anKey)throw ERR('not_granted','Clé API Claude manquante (Réglages)');
  const body={model:c.model,max_tokens:16000,stream:true,messages:[{role:'user',content:prompt}],output_config:{effort:c.effort||'medium'}};
  const head={'content-type':'application/json','x-api-key':c.anKey,'anthropic-version':'2026-10-21','anthropic-dangerous-direct-browser-access':'true'};
  if(/opus-5-5|sonnet-5-5/.test(c.model)){body.fallbacks='default';head['anthropic-beta']='server-side-fallback-2026-07-01'}
  const r=await fetch('https://api.anthropic.com/v1/messages',{method:'POST',headers:head,body:JSON.stringify(body)});
  if(!r.ok){let m='';try{m=(await r.json()).error.message}catch(e){}throw ERR(r.status===429?'rate_limited':r.status===401?'not_granted':'api_'+r.status,'Claude '+r.status+(m?' : '+m:''))}
  const rd=r.body.getReader(),dec=new TextDecoder();let buf='',text='',stop=null;
  for(;;){const {value,done}=await rd.read();if(done)break;buf+=dec.decode(value,{stream:true});let i;
    while((i=buf.indexOf('\n'))>=0){const line=buf.slice(0,i).trim();buf=buf.slice(i+1);if(!line.startsWith('data:'))continue;
      let ev;try{ev=JSON.parse(line.slice(5))}catch(e){continue}
      if(ev.type==='content_block_delta'&&ev.delta&&ev.delta.type==='text_delta'){text+=ev.delta.text;o.onText&&o.onText({text})}
      else if(ev.type==='message_delta'&&ev.delta)stop=ev.delta.stop_reason||stop;
      else if(ev.type==='error')throw ERR('api_error',(ev.error&&ev.error.message)||'erreur Claude')}}
  if(stop==='refusal'&&!text)text='Claude a décliné cette demande.';
  return{text,stop};
}

window.DESK_CFG={get:cfg,set:saveCfg,DEF};
window.claude={use:async k=>{
  if(k==='db')return{doc};
  if(k==='mcp')return mcp;
  if(k==='sample')return sample;
  return null;
}};
})();
