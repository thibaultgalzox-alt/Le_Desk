/* TRADY : discussions sous les news (29 déc. 2026).
   Un appui sur « Discuter » sous une dépêche ouvre un fil propre à cette info : messages, réponses, likes, tri « Pertinent » / « Tout ».
   - Serveur : Supabase (supabase/migrations/20261229160000_discussions.sql). Comptes et pseudos : window.COMPTE (compte.js, fil abonnements).
     Tant que COMPTE.actif est faux : mode « aperçu », tout reste sur l'appareil.
   - Modération (règles Apple 1.2 et Google Play sur les contenus d'utilisateurs) : conditions acceptées avant d'écrire, signaler,
     bloquer, masquage automatique au-delà de 3 signalements, contact affiché. */
(function(){
const esc=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const CONTACT=window.DSC_CONTACT||'assistance.trady@gmail.com';
const MAX=1000, RAISONS=[['spam','Spam ou publicité'],['abus','Insultes ou harcèlement'],['illegal','Contenu illégal ou dangereux'],['escroquerie','Escroquerie ou manipulation de cours'],['autre','Autre']];
const lire=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))||d}catch(e){return d}},ecrire=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};
const sid=s=>{let h=5381;for(let i=0;i<s.length;i++)h=((h<<5)+h+s.charCodeAt(i))>>>0;return h.toString(36)};
const cle=(titre,url)=>'n:'+sid(String(url||'').replace(/[?#].*$/,'')||String(titre||'').toLowerCase().trim());
function depuis(t){const s=Math.max(0,(Date.now()-new Date(t).getTime())/1e3);if(s<45)return"à l'instant";if(s<3600)return Math.round(s/60)+' min';if(s<86400)return Math.round(s/3600)+' h';if(s<7*86400)return Math.round(s/86400)+' j';return new Date(t).toLocaleDateString('fr-FR',{day:'numeric',month:'short'})}
const couleur=(n,c)=>{if(c!=null)return'hsl('+(c*45)+',45%,38%)';let h=0;for(const c of String(n))h=(h*31+c.charCodeAt(0))%360;return'hsl('+h+',45%,38%)'};

/* ---------- stockage : Supabase ou aperçu local ---------- */
const Local={
  nom:'local',
  moi(){let u=lire('dsc-moi',null);if(!u){u={id:'u'+Math.random().toString(36).slice(2,10),pseudo:'Moi'};ecrire('dsc-moi',u)}return u},
  db(){return lire('dsc-local',{msgs:[],likes:[],bloques:[],signal:[]})},
  async charger(k){const d=this.db(),m=this.moi();return d.msgs.filter(x=>x.k===k&&!d.bloques.includes(x.uid)&&!d.signal.includes(x.id+'|hide')).map(x=>({id:x.id,parent:x.parent,uid:x.uid,pseudo:x.pseudo,corps:x.corps,at:x.at,likes:d.likes.filter(l=>l.m===x.id).length,aime:d.likes.some(l=>l.m===x.id&&l.u===m.id)}))},
  async poster(k,titre,url,corps,parent){const d=this.db(),m=this.moi(),x={id:'m'+Date.now().toString(36)+Math.random().toString(36).slice(2,5),k,parent:parent||null,uid:m.id,pseudo:m.pseudo,corps,at:new Date().toISOString()};d.msgs.push(x);ecrire('dsc-local',d);return x},
  async aimer(id,oui){const d=this.db(),m=this.moi();d.likes=d.likes.filter(l=>!(l.m===id&&l.u===m.id));if(oui)d.likes.push({m:id,u:m.id});ecrire('dsc-local',d)},
  async signaler(id,raison){const d=this.db();d.signal.push(id+'|'+raison);ecrire('dsc-local',d)},
  async bloquer(uid){const d=this.db();if(!d.bloques.includes(uid))d.bloques.push(uid);ecrire('dsc-local',d)},
  async estModo(){return false},
  async forum(tri){const d=this.db(),m=this.moi();d.fils=d.fils||{};return Object.keys(d.fils).map(k=>{const ms=d.msgs.filter(x=>x.k===k&&!d.signal.includes(x.id+'|hide')&&!d.bloques.includes(x.uid)),p=ms[0];if(!p)return null;const lk=d.likes.filter(l=>ms.some(x=>x.id===l.m)).length;return{cle:k,titre:d.fils[k].titre,pseudo:p.pseudo,extrait:p.corps.slice(0,160),cree_le:d.fils[k].at,nb:ms.length,likes:lk,dernier:ms[ms.length-1].at}}).filter(Boolean).sort((a,b)=>tri==='recent'?new Date(b.cree_le)-new Date(a.cree_le):(b.likes*3+b.nb)-(a.likes*3+a.nb))},
  async creer(titre,corps){const d=this.db(),m=this.moi();d.fils=d.fils||{};const k='f:'+Date.now().toString(36)+Math.random().toString(36).slice(2,6);d.fils[k]={titre,at:new Date().toISOString()};ecrire('dsc-local',d);await this.poster(k,titre,'',corps,null);return k},
  async compte(){return{connecte:true,uid:this.moi().id,pseudo:this.moi().pseudo,apercu:true}}};
const Supa={
  nom:'supabase',
  async rpc(f,args){const c=await window.COMPTE.client();const r=await c.rpc(f,args);if(r.error)throw new Error(r.error.message||'Erreur');return r.data},
  async charger(k){const L=await this.rpc('dsc_messages',{p_cle:k});return(L||[]).map(x=>({id:x.id,parent:x.parent_id,uid:x.user_id,pseudo:x.pseudo||'Membre',coul:x.couleur,corps:x.corps,at:x.cree_le,likes:Number(x.likes)||0,aime:!!x.aime}))},
  async poster(k,titre,url,corps,parent){const m=window.COMPTE.moi();const id=await this.rpc('dsc_poster',{p_cle:k,p_titre:titre||'',p_url:url||'',p_corps:corps,p_parent:parent||null});return{id,parent:parent||null,uid:m.id,pseudo:m.pseudo||'Moi',coul:m.couleur,corps,at:new Date().toISOString()}},
  async aimer(id,oui){await this.rpc('dsc_aimer',{p_id:id,p_oui:!!oui})},
  async signaler(id,raison){await this.rpc('dsc_signaler',{p_id:id,p_raison:raison})},
  async bloquer(uid){await this.rpc('dsc_bloquer',{p_uid:uid})},
  async canal(nom,f){const c=await window.COMPTE.client();const ch=c.channel(nom,{config:{broadcast:{self:false}}});ch.on('broadcast',{event:'maj'},f);await new Promise(ok=>{ch.subscribe(s=>{if(s==='SUBSCRIBED'||s==='CHANNEL_ERROR'||s==='TIMED_OUT'||s==='CLOSED')ok()});setTimeout(ok,4000)});ch._c=c;return ch},
  async estModo(){try{return!!await this.rpc('dsc_est_modo',{})}catch(e){return false}},
  async signales(){return await this.rpc('dsc_modo_signales',{})||[]},
  async agir(id,a){await this.rpc('dsc_modo_agir',{p_id:id,p_action:a})},
  async forum(tri){return(await this.rpc('dsc_forum',{p_tri:tri})||[]).map(x=>Object.assign({},x,{pseudo:x.pseudo||'Membre'}))},
  async creer(titre,corps){return this.rpc('dsc_creer_sujet',{p_titre:titre,p_corps:corps})},
  async compte(){const m=window.COMPTE.moi();return m?{connecte:true,uid:m.id,pseudo:m.pseudo}:{connecte:false}}};
const S=()=>window.COMPTE&&window.COMPTE.actif?Supa:Local;

/* temps réel : un message « maj » est diffusé sur le canal du fil, les autres appareils rechargent aussitôt */
const ping=ch=>{try{ch&&ch.send({type:'broadcast',event:'maj',payload:{}})}catch(e){}};
const quitter=ch=>{try{ch&&ch._c&&ch._c.removeChannel(ch)}catch(e){}};
/* ---------- interface ---------- */
let el=null,etat=null,minuteur=null;
const CSS=`
#dsc{position:fixed;inset:0;z-index:9998;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);transform:translateY(100%);transition:transform .26s cubic-bezier(.2,.8,.2,1)}
#dsc.ouvert{transform:none}
.dsc-h{display:flex;align-items:center;gap:12px;padding:calc(env(safe-area-inset-top,0px) + 10px) 12px 10px;border-bottom:1px solid var(--line);background:var(--card)}
.dsc-h button{flex:none;width:44px;height:44px;min-height:44px;padding:0;border-radius:14px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font-size:20px;display:grid;place-items:center}
.dsc-t{min-width:0;flex:1}.dsc-t b{display:block;font:700 15px/1.3 var(--f-d);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.dsc-t span{font-size:12.5px;color:var(--mute)}
.dsc-tri{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:10px 12px 0;padding:4px;border-radius:14px;background:var(--soft)}
.dsc-tri button{display:flex;align-items:center;justify-content:center;text-align:center;min-height:42px;padding:0 8px;border:0;border-radius:11px;background:transparent;color:var(--ink);font:700 14.5px var(--f-b)}.dsc-tri button[aria-pressed=true]{background:var(--card);box-shadow:0 1px 4px rgba(0,0,0,.18)}
.dsc-n{margin:8px 12px 0;padding:8px 12px;border-radius:12px;background:var(--soft);font-size:12.5px;color:var(--mute);line-height:1.4}
.dsc-l{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:10px 12px 14px;overscroll-behavior:contain}
.dsc-vide{text-align:center;color:var(--mute);padding:48px 20px;font-size:15px;line-height:1.5}.dsc-vide b{display:block;font-size:34px;margin-bottom:6px}
.dsc-m{display:grid;grid-template-columns:34px minmax(0,1fr);column-gap:8px;margin:0 0 3px;align-items:end;position:relative;touch-action:pan-y}
.dsc-m.deb{margin-top:12px}.dsc-m.deb:first-child{margin-top:0}
.dsc-m.moi{grid-template-columns:minmax(0,1fr)}.dsc-m.moi .dsc-a{display:none}
.dsc-a{width:34px;height:34px;border-radius:50%;color:#fff;font:700 14px var(--f-d);display:grid;place-items:center;align-self:start}.dsc-a.vide{visibility:hidden}
.dsc-w{position:relative;width:fit-content;max-width:100%}
.dsc-b{min-width:0;max-width:86%;display:flex;flex-direction:column;align-items:flex-start;position:relative}
.dsc-m.moi .dsc-b{justify-self:end;align-items:flex-end}
.dsc-nm{font:700 12.5px/1 var(--f-b);margin:0 0 4px 12px}
.dsc-bulle{display:flow-root;position:relative;width:fit-content;max-width:100%;box-sizing:border-box;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:8px 12px 7px;overflow-wrap:anywhere;font-size:15.5px;line-height:1.4;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent;transition:transform .18s ease}
.dsc-bulle.glisse{transition:none}
.dsc-t2{white-space:pre-wrap}
.dsc-m.deb:not(.moi) .dsc-bulle{border-top-left-radius:5px}.dsc-m.moi .dsc-bulle{background:#0f4a5e;color:#eaf6fa;border-color:#0f4a5e}.dsc-m.moi.deb .dsc-bulle{border-top-right-radius:5px}
.dsc-h2{display:block;text-align:right;font-size:11px;line-height:1;margin:3px 0 0 14px;color:var(--mute);float:right;clear:none}
.dsc-m.moi .dsc-h2{color:#9cc5d3}
.dsc-q{display:block;text-align:left;width:100%;box-sizing:border-box;font-size:12.5px;line-height:1.35;color:var(--mute);background:rgba(127,127,127,.12);border:0;border-left:3px solid #2bb0a3;border-radius:6px;padding:5px 8px;margin:0 0 6px;white-space:normal;min-height:0;overflow:hidden}
.dsc-qt{display:block;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsc-q b{display:block;font-size:12px;color:var(--ink)}
.dsc-m.moi .dsc-q{color:#cfe6ee;background:rgba(255,255,255,.12)}.dsc-m.moi .dsc-q b{color:#fff}
.dsc-lk{position:absolute;bottom:-11px;right:10px;min-height:0;height:22px;padding:0 8px;border:1px solid var(--line);border-radius:11px;background:var(--card);color:var(--mute);font:700 12px/20px var(--f-b);box-shadow:0 1px 3px rgba(0,0,0,.15);display:inline-flex;align-items:center;gap:3px;z-index:1}
.dsc-lk[aria-pressed=true]{color:#d6336c;border-color:#f3b6cb}.dsc-m.moi .dsc-lk{right:auto;left:10px}
.dsc-m.avl{margin-bottom:14px}
.dsc-mn{position:absolute;top:50%;margin-top:-16px;width:32px;height:32px;min-height:0;padding:0;border:0;border-radius:50%;background:transparent;color:var(--mute);font-size:18px;line-height:1;opacity:.4;display:grid;place-items:center}
.dsc-m:not(.moi) .dsc-mn{left:100%;margin-left:2px}.dsc-m.moi .dsc-mn{right:100%;margin-right:2px}
.dsc-ic{position:absolute;left:46px;top:50%;margin-top:-14px;width:28px;height:28px;border-radius:50%;background:var(--soft);color:var(--ink);display:grid;place-items:center;font-size:15px;opacity:0;pointer-events:none}.dsc-m.moi .dsc-ic{left:8px}
@keyframes dscFl{0%,100%{background:transparent}30%{background:rgba(43,176,163,.25)}}.dsc-fl .dsc-bulle{animation:dscFl 1.2s}
@keyframes dscPop{50%{transform:scale(1.35)}}.dsc-pop{animation:dscPop .28s}
@keyframes dscCo{0%{transform:scale(.4);opacity:.9}100%{transform:scale(1.6);opacity:0}}.dsc-co{position:absolute;left:50%;top:50%;margin:-16px 0 0 -16px;font-size:32px;line-height:32px;color:#d6336c;pointer-events:none;animation:dscCo .6s ease-out forwards}
.dsc-c{border-top:1px solid var(--line);background:var(--card);padding:8px 10px calc(env(safe-area-inset-bottom,0px) + 8px)}
.dsc-rep{display:flex;align-items:center;gap:8px;font-size:13px;color:var(--mute);padding:2px 6px 6px}.dsc-rep span{flex:1;min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.dsc-rep button{min-height:30px;border:0;background:transparent;color:var(--ink);font-size:18px}
.dsc-f{display:flex;gap:8px;align-items:flex-end}
.dsc-f textarea{flex:1;min-height:44px;max-height:132px;resize:none;border-radius:22px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:11px 16px;font:16px/1.3 var(--f-b);box-sizing:border-box}
.dsc-f button{flex:none;width:44px;height:44px;min-height:44px;padding:0;border-radius:50%;border:0;background:#ffb454;color:#06222e;font-size:20px;font-weight:700;display:grid;place-items:center}.dsc-f button:disabled{opacity:.35}
.dsc-cnt{font-size:11.5px;color:var(--mute);text-align:right;margin:2px 8px 0}
.dsc-fo{position:absolute;inset:0;background:rgba(4,20,28,.55);display:flex;align-items:flex-end;z-index:2}
.dsc-fo>div{width:100%;max-width:560px;margin:0 auto;background:var(--card);border-radius:22px 22px 0 0;padding:20px 18px calc(env(safe-area-inset-bottom,0px) + 18px)}
.dsc-fo h3{margin:0 0 8px;font:700 19px var(--f-d)}.dsc-fo p,.dsc-fo li{font-size:14.5px;line-height:1.45}.dsc-fo ul{padding-left:20px;margin:6px 0 12px}
.dsc-fo button.go{display:block;width:100%;min-height:50px;border:0;border-radius:16px;background:#ffb454;color:#06222e;font:700 16.5px var(--f-d);margin-top:8px}
.dsc-fo button.no{display:block;width:100%;min-height:44px;border:0;background:transparent;color:var(--ink);font-weight:600;margin-top:2px}
.dsc-fo button.op{display:block;width:100%;min-height:50px;text-align:left;border:0;border-bottom:1px solid var(--line);background:transparent;color:var(--ink);font:600 16px var(--f-b);border-radius:0}
.dsc-bt{display:inline-flex;align-items:center;gap:6px;min-height:36px;padding:4px 12px;margin:10px 0 2px;border:1px solid var(--line);border-radius:999px;background:var(--card);color:var(--ink);font:600 13px var(--f-b)}
.dsf{position:fixed;inset:0;z-index:9997;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);transform:translateY(100%);transition:transform .26s cubic-bezier(.2,.8,.2,1)}.dsf.ouvert{transform:none}
.dsf-l{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:10px 12px 96px;overscroll-behavior:contain}
.dsf-c{display:block;width:100%;text-align:left;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:18px;padding:13px 15px;margin:0 0 10px;white-space:normal;min-height:0;font:inherit}
.dsf-c b{display:block;font:700 16.5px/1.3 var(--f-d);margin:0 0 4px}.dsf-c p{margin:0 0 8px;font-size:14.5px;line-height:1.4;color:var(--mute);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}
.dsf-c span{font-size:12.5px;color:var(--mute)}.dsf-c span i{font-style:normal;margin-left:10px}
.dsm-c{border-bottom:1px solid var(--line);padding:10px 0}.dsm-b{display:flex;gap:8px;flex-wrap:wrap}.dsm-b button{min-height:40px;padding:0 14px;border:1px solid var(--line);border-radius:12px;background:var(--bg);color:var(--ink);font:600 14px var(--f-b)}.dsm-b button:disabled{opacity:.4}
.dsf-n{position:absolute;right:16px;bottom:calc(env(safe-area-inset-bottom,0px) + 18px);min-height:54px;padding:0 22px;border:0;border-radius:27px;background:#ffb454;color:#06222e;font:700 16px var(--f-d);box-shadow:0 6px 18px rgba(0,0,0,.28)}
.dsf-fo input,.dsf-fo textarea{display:block;width:100%;box-sizing:border-box;margin:0 0 10px;border-radius:14px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:12px 14px;font:16px/1.35 var(--f-b)}.dsf-fo textarea{min-height:110px;resize:vertical}
.dsc-cn{display:block;width:100%;min-height:50px;border:0;border-radius:16px;background:#ffb454;color:#06222e;font:700 16px var(--f-d)}
.dsc-rep[hidden],.dsc-n[hidden]{display:none}
body.dsc-ouvert{overflow:hidden}`;
function style(){if(document.getElementById('dsc-css'))return;const s=document.createElement('style');s.id='dsc-css';s.textContent=CSS;document.head.appendChild(s)}

style();
/* bouton à poser sous une dépêche */
window.dscBouton=(titre,url,k)=>'<button type="button" class="dsc-bt" data-dsc="'+esc(k||cle(titre,url))+'" data-dsc-t="'+esc(String(titre||'').slice(0,200))+'" data-dsc-u="'+esc(url||'')+'" aria-label="Ouvrir la discussion sur cette actualité">💬 Discuter</button>';

function ouvrir(k,titre,url){style();fermer(true);
  etat={k,titre,url,tri:'pert',msgs:[],rep:null,occ:false,erreur:'',compte:null,vus:0};
  el=document.createElement('div');el.id='dsc';el.setAttribute('role','dialog');el.setAttribute('aria-modal','true');el.setAttribute('aria-label','Discussion');
  el.innerHTML='<div class="dsc-h"><button type="button" data-d="x" aria-label="Fermer">←</button><div class="dsc-t"><b>'+esc(titre||'Discussion')+'</b><span id="dsc-n"></span></div></div>'
   +'<div class="dsc-tri" role="group" aria-label="Tri"><button type="button" data-tri="pert" aria-pressed="true">⭐ Pertinent</button><button type="button" data-tri="tout" aria-pressed="false">Tout</button></div>'
   +'<div class="dsc-n" id="dsc-ap" hidden></div><div class="dsc-l" id="dsc-l"></div>'
   +'<div class="dsc-c"><div class="dsc-rep" id="dsc-rep" hidden></div><div class="dsc-f"><textarea id="dsc-t" rows="1" maxlength="'+MAX+'" placeholder="Écris un message…" aria-label="Message"></textarea><button type="button" id="dsc-s" data-d="env" aria-label="Envoyer" disabled>➤</button></div></div>';
  document.body.appendChild(el);document.body.classList.add('dsc-ouvert');
  requestAnimationFrame(()=>el.classList.add('ouvert'));
  history.pushState({dsc:1},'',location.href);
  if(window.visualViewport){const vv=window.visualViewport,aj=()=>{if(el){el.style.height=vv.height+'px';el.style.top=vv.offsetTop+'px';el.style.bottom='auto'}};vv.addEventListener('resize',aj);vv.addEventListener('scroll',aj);etat.vvOff=()=>{vv.removeEventListener('resize',aj);vv.removeEventListener('scroll',aj)}}
  el.addEventListener('click',clic);gestes(el.querySelector('#dsc-l'));el.addEventListener('input',saisie);
  el.addEventListener('keydown',e=>{if(e.target.id==='dsc-t'&&e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();envoyer()}});
  surCompte();S().compte().then(c=>{if(!etat)return;etat.compte=c;majAp();majComposer();etat.html='';dessiner(true)});
  actualiser(true);const e0=etat;
  if(S()===Supa)Supa.canal('dsc:'+k,()=>{if(etat===e0)actualiser(false)}).then(ch=>{if(etat===e0)e0.ch=ch;else quitter(ch)}).catch(()=>{});
  minuteur=setInterval(()=>{if(document.visibilityState==='visible'&&!etat.occ)actualiser(false)},etat.ch?30000:8000)}
function fermer(sansHist){if(etat&&etat.vvOff)etat.vvOff();if(minuteur){clearInterval(minuteur);minuteur=null}if(etat&&etat.ch){quitter(etat.ch);etat.ch=null}if(el){el.remove();el=null;if(!fo)document.body.classList.remove('dsc-ouvert')}etat=null;if(fo)forumListe()}
window.addEventListener('popstate',()=>{if(el)fermer(true);else if(fo)forumFermer()});
const COMPO='<div class="dsc-rep" id="dsc-rep" hidden></div><div class="dsc-f"><textarea id="dsc-t" rows="1" maxlength="'+MAX+'" placeholder="Écris un message…" aria-label="Message"></textarea><button type="button" id="dsc-s" data-d="env" aria-label="Envoyer" disabled>➤</button></div>';
function majComposer(){const c=el&&el.querySelector('.dsc-c');if(!c)return;const dehors=S()===Supa&&etat.compte&&!etat.compte.connecte;
  if(dehors&&!c.dataset.cnx){c.dataset.cnx='1';c.innerHTML='<button type="button" class="dsc-cn" data-d="cnx">Se connecter pour participer</button>'}
  else if(!dehors&&c.dataset.cnx){delete c.dataset.cnx;c.innerHTML=COMPO;majRep()}}
async function compteChange(){if(!etat&&!fo)return;try{const c=await S().compte();if(etat){etat.compte=c;majAp();majComposer();etat.html='';dessiner(true);actualiser(false)}}catch(e){}}
let surOk=false;function surCompte(){if(surOk||!window.COMPTE||!COMPTE.surChange)return;surOk=true;COMPTE.surChange(compteChange)}
function majAp(){const a=el&&el.querySelector('#dsc-ap');if(!a)return;
  if(S()===Local){a.hidden=false;a.textContent="Aperçu : les messages restent sur cet appareil. Ils seront partagés avec tous les membres à l'ouverture des comptes."}
  else if(etat.compte&&!etat.compte.connecte){a.hidden=false;a.textContent='Tu peux lire. Connecte-toi pour écrire, répondre et aimer.'}else a.hidden=true}
async function actualiser(premier){const e=etat;if(!e)return;try{const m=await S().charger(e.k);if(etat!==e)return;e.msgs=m;e.erreur='';dessiner(premier)}catch(x){if(etat!==e)return;e.erreur="Impossible de charger la discussion : "+(x.message||'réseau')+'.';if(premier)dessiner(true)}}
function arbre(){const M=etat.msgs,par={},racines=[];M.forEach(m=>par[m.id]=m);
  const rac=m=>{let n=0;while(m.parent&&par[m.parent]&&n++<5)m=par[m.parent];return m};
  const reps={};M.forEach(m=>{if(m.parent&&par[m.parent]){const r=rac(m);(reps[r.id]=reps[r.id]||[]).push(m)}else racines.push(m)});
  Object.values(reps).forEach(l=>l.sort((a,b)=>new Date(a.at)-new Date(b.at)));
  const score=r=>r.likes*3+(reps[r.id]||[]).reduce((s,x)=>s+1+x.likes,0);
  if(etat.tri==='pert')racines.sort((a,b)=>score(b)-score(a)||new Date(a.at)-new Date(b.at));else racines.sort((a,b)=>new Date(a.at)-new Date(b.at));
  return{racines,reps,par}}
function bulle(m,par,deb,fin){const moi=etat.compte&&etat.compte.uid===m.uid;const pm=m.parent&&par[m.parent];
  const q=pm?'<button type="button" class="dsc-q" data-d="go" data-id="'+esc(pm.id)+'"><b>'+esc(pm.pseudo)+'</b><span class="dsc-qt">'+esc(pm.corps.slice(0,120))+'</span></button>':'';
  const c=couleur(m.pseudo,m.coul);
  const av=moi?'':'<div class="dsc-a'+(deb?'':' vide')+'" style="background:'+c+'" aria-hidden="true">'+esc((m.pseudo||'?').trim().charAt(0).toUpperCase())+'</div>';
  const lk=m.likes>0?'<button type="button" class="dsc-lk" data-d="like" data-id="'+esc(m.id)+'" aria-pressed="'+(m.aime?'true':'false')+'" aria-label="'+m.likes+' j\'aime">'+(m.aime?'♥':'♡')+' '+m.likes+'</button>':'';
  return'<div class="dsc-m'+(moi?' moi':'')+(deb?' deb':'')+(m.likes>0?' avl':'')+'" data-id="'+esc(m.id)+'"><div class="dsc-ic" aria-hidden="true">↩</div>'+av+'<div class="dsc-b">'+(moi||!deb?'':'<div class="dsc-nm" style="color:'+c+'">'+esc(m.pseudo)+'</div>')
   +'<div class="dsc-w"><div class="dsc-bulle" data-bl="'+esc(m.id)+'">'+q+'<span class="dsc-t2">'+esc(m.corps)+'</span><span class="dsc-h2">'+esc(depuis(m.at))+'</span></div>'+lk
   +'<button type="button" class="dsc-mn" data-d="plus" data-id="'+esc(m.id)+'" aria-label="Actions sur ce message : répondre, aimer, copier, signaler">⋯</button></div></div></div>'}
function dessiner(forcer){const L=el&&el.querySelector('#dsc-l');if(!L)return;const{racines,reps,par}=arbre();
  const n=etat.msgs.length;el.querySelector('#dsc-n').textContent=n?n+(n>1?' messages':' message'):'Aucun message';
  const bas=L.scrollHeight-L.scrollTop-L.clientHeight<80;
  let h='';if(etat.erreur)h+='<div class="dsc-vide">'+esc(etat.erreur)+'</div>';
  else if(!n)h='<div class="dsc-vide"><b>💬</b>Personne n\'a encore réagi à cette actualité.<br>Écris le premier message.</div>';
  else{const O=[];racines.forEach(m=>{O.push(m);(reps[m.id]||[]).forEach(r=>O.push(r))});
    O.forEach((m,i)=>{const p=O[i-1],deb=!p||p.uid!==m.uid||!!m.parent||(p.likes>0);h+=bulle(m,par,deb,true)})}
  if(h===etat.html&&!forcer)return;const y=L.scrollTop;etat.html=h;L.innerHTML=h;
  if(forcer||(bas&&etat.tri==='tout'&&n>etat.vus))L.scrollTop=etat.tri==='tout'?L.scrollHeight:0;else L.scrollTop=y;etat.vus=n}
/* gestes : glisser vers la droite = répondre, double appui = aimer, appui long = menu */
function gestes(L){let g=null,dernier=0,dernierId='';
  const fin=()=>{if(g){clearTimeout(g.t);if(g.b){g.b.classList.remove('glisse');g.b.style.transform=''}if(g.ic)g.ic.style.opacity=0}g=null};
  L.addEventListener('pointerdown',e=>{const b=e.target.closest('.dsc-bulle');if(!b||e.target.closest('.dsc-q'))return;g={b,id:b.dataset.bl,x:e.clientX,y:e.clientY,dx:0,mode:'',ic:b.closest('.dsc-m').querySelector('.dsc-ic'),pt:e.pointerType,moi:b.closest('.dsc-m').classList.contains('moi')};
    g.t=setTimeout(()=>{if(g&&!g.mode){g.mode='long';if(navigator.vibrate)navigator.vibrate(15);const id=g.id;fin();menu(id)}},480)});
  L.addEventListener('pointermove',e=>{if(!g||g.mode==='long')return;const dx=e.clientX-g.x,dy=e.clientY-g.y;
    if(!g.mode){if(Math.abs(dy)>10||Math.abs(dx)>10){clearTimeout(g.t);if(g.pt!=='mouse'&&Math.abs(dx)>Math.abs(dy)*1.4&&dx>0)g.mode='glisse';else{g.mode='non';return}}else return}
    if(g.mode==='glisse'){g.b.classList.add('glisse');const v=Math.min(70,dx*.6);g.dx=v;g.b.style.transform='translateX('+v+'px)';if(g.ic){g.ic.style.opacity=Math.min(1,v/40);g.ic.style.transform='scale('+(.6+Math.min(.5,v/110))+')'}}});
  const fini=async e=>{if(!g)return;const m=g.mode,id=g.id,b=g.b,dx=g.dx;clearTimeout(g.t);
    if(m==='glisse'){const ok=dx>=40;fin();if(ok){if(navigator.vibrate)navigator.vibrate(10);repondre(id)}return}
    if(m===''&&e.type==='pointerup'){const t=Date.now();fin();if(dernierId===id&&t-dernier<320){dernier=0;dernierId='';doubleAime(id,b)}else{dernier=t;dernierId=id}return}
    fin()};
  L.addEventListener('pointerup',fini);L.addEventListener('pointercancel',fini);
  L.addEventListener('contextmenu',e=>{const b=e.target.closest('.dsc-bulle');if(b){e.preventDefault();clearTimeout(g&&g.t);menu(b.dataset.bl)}})}
async function doubleAime(id,b){const m=etat.msgs.find(x=>x.id===id);if(!m||m.aime)return;const mm=b.closest('.dsc-m');const c=document.createElement('span');c.className='dsc-co';c.textContent='♥';b.appendChild(c);setTimeout(()=>c.remove(),650);aimer(id)}
function saisie(e){const t=e.target;if(t.id!=='dsc-t')return;t.style.height='auto';t.style.height=Math.min(132,t.scrollHeight)+'px';el.querySelector('#dsc-s').disabled=!t.value.trim()}
function fiche(h){const f=document.createElement('div');f.className='dsc-fo';f.innerHTML='<div>'+h+'</div>';f.addEventListener('click',e=>{if(e.target===f)f.remove()});el.appendChild(f);return f}
async function pret(){const c=await S().compte();etat.compte=c;majAp();
  if(!c.connecte){const m=await window.COMPTE.exiger('Participer à la discussion');if(!m||!el)return false;etat.compte=await S().compte();majAp()}
  if(!lire('dsc-cgu',0)){return new Promise(ok=>{const f=fiche('<h3>Règles de la discussion</h3><ul><li>Reste respectueux : ni insultes, ni harcèlement, ni propos haineux ou illégaux.</li><li>Pas de spam, de publicité ni d\'appel à manipuler un cours.</li><li>Ce que disent les membres n\'est pas un conseil en investissement. Fais tes propres vérifications.</li><li>Tu peux signaler ou bloquer n\'importe quel membre. Les contenus signalés sont examinés sous 24 h et les comptes abusifs sont exclus.</li></ul>'+(CONTACT?'<p class="small" style="color:var(--mute)">Contact : '+esc(CONTACT)+'</p>':'')+'<button type="button" class="go" data-d="cgu">J\'accepte et je continue</button><button type="button" class="no" data-d="ferme-f">Annuler</button>');f.addEventListener('click',e=>{const b=e.target.closest('[data-d]');if(!b)return;if(b.dataset.d==='cgu'){ecrire('dsc-cgu',1);f.remove();ok(true)}else if(b.dataset.d==='ferme-f'){f.remove();ok(false)}})})}
  return true}
async function envoyer(){const t=el.querySelector('#dsc-t'),corps=t.value.trim();if(!corps||etat.occ)return;if(!await pret())return;etat.occ=true;const b=el.querySelector('#dsc-s');b.disabled=true;
  try{const m=await S().poster(etat.k,etat.titre,etat.url,corps,etat.rep);ping(etat.ch);etat.msgs.push(Object.assign({likes:0,aime:false},m));t.value='';t.style.height='auto';etat.rep=null;majRep();if(etat.tri==='pert'&&!m.parent){}dessiner(false);const L=el.querySelector('#dsc-l');if(etat.tri==='tout')L.scrollTop=L.scrollHeight;if(navigator.vibrate)navigator.vibrate(8)}
  catch(x){toast("Message non envoyé : "+(x.message||'erreur')); b.disabled=false}finally{etat.occ=false}}
function toast(s){const f=fiche('<p style="margin:0 0 10px">'+esc(s)+'</p><button type="button" class="go" data-d="ferme-f">OK</button>');f.addEventListener('click',e=>{if(e.target.closest('[data-d=ferme-f]'))f.remove()})}
function majRep(){const r=el.querySelector('#dsc-rep');if(!etat.rep){r.hidden=true;return}const m=etat.msgs.find(x=>x.id===etat.rep);if(!m){etat.rep=null;r.hidden=true;return}r.hidden=false;r.innerHTML='<span>Réponse à <b>'+esc(m.pseudo)+'</b> : '+esc(m.corps.slice(0,70))+'</span><button type="button" data-d="rep-x" aria-label="Annuler la réponse">✕</button>'}
async function aimer(id){if(!await pret())return;const m=etat.msgs.find(x=>x.id===id);if(!m)return;m.aime=!m.aime;m.likes=Math.max(0,m.likes+(m.aime?1:-1));dessiner(true);const nb=el.querySelector('.like[data-id="'+CSS_esc(id)+'"]');if(nb&&m.aime)nb.classList.add('dsc-pop');
    try{await S().aimer(id,m.aime);ping(etat&&etat.ch)}catch(x){m.aime=!m.aime;m.likes=Math.max(0,m.likes+(m.aime?1:-1));dessiner(true);toast("Like non enregistré.")}}
async function repondre(id){if(!await pret())return;etat.rep=id;majRep();el.querySelector('#dsc-t').focus()}
async function clic(e){const b=e.target.closest('[data-d],[data-tri]');if(!b||!etat)return;
  if(b.dataset.tri){etat.tri=b.dataset.tri;el.querySelectorAll('[data-tri]').forEach(x=>x.setAttribute('aria-pressed',x===b?'true':'false'));etat.html='';dessiner(true);return}
  const d=b.dataset.d,id=b.dataset.id;
  if(d==='x'){history.back();return}
  if(d==='env')return envoyer();
  if(d==='cnx'){window.COMPTE.exiger('Participer à la discussion');return}
  if(d==='rep')return repondre(id);
  if(d==='go'){const t=el.querySelector('.dsc-m[data-id="'+CSS_esc(id)+'"]');if(t){t.scrollIntoView({block:'center',behavior:'smooth'});t.classList.add('dsc-fl');setTimeout(()=>t.classList.remove('dsc-fl'),1300)}return}
  if(d==='rep-x'){etat.rep=null;majRep();return}
  if(d==='like')return aimer(id);
  if(d==='plus')return menu(id);
}
function menu(id){const m=etat.msgs.find(x=>x.id===id);if(!m)return;const f=fiche('<h3>'+esc(m.pseudo)+'</h3><button type="button" class="op" data-d="m-rep">↩ Répondre</button><button type="button" class="op" data-d="m-like">'+(m.aime?'♥ Ne plus aimer':'♡ Aimer')+'</button><button type="button" class="op" data-d="m-copy">📋 Copier le texte</button>'+(etat.compte&&etat.compte.uid===m.uid?'':'<button type="button" class="op" data-d="sig" data-id="'+esc(id)+'">🚩 Signaler ce message</button>'+(m.uid?'<button type="button" class="op" data-d="blq" data-id="'+esc(id)+'">🚫 Bloquer '+esc(m.pseudo)+'</button>':''))+'<button type="button" class="no" data-d="ferme-f">Annuler</button>');
    f.addEventListener('click',async ev=>{const q=ev.target.closest('[data-d]');if(!q)return;if(q.dataset.d==='ferme-f')return f.remove();
      if(q.dataset.d==='m-rep'){f.remove();return repondre(id)}
      if(q.dataset.d==='m-like'){f.remove();return aimer(id)}
      if(q.dataset.d==='m-copy'){f.remove();try{await navigator.clipboard.writeText(m.corps);toast('Texte copié.')}catch(x){toast('Copie impossible sur cet appareil.')}return}
      if(q.dataset.d==='blq'){f.remove();if(!await pret())return;try{await S().bloquer(m.uid);etat.msgs=etat.msgs.filter(x=>x.uid!==m.uid);dessiner(true);toast(m.pseudo+' est bloqué. Ses messages ne s\'affichent plus.')}catch(x){toast('Blocage impossible : '+(x.message||'erreur'))}}
      if(q.dataset.d==='sig'){f.querySelector('div').innerHTML='<h3>Pourquoi signaler ?</h3>'+RAISONS.map(r=>'<button type="button" class="op" data-d="rs" data-r="'+r[0]+'">'+esc(r[1])+'</button>').join('')+'<button type="button" class="no" data-d="ferme-f">Annuler</button>'}
      if(q.dataset.d==='rs'){f.remove();if(!await pret())return;try{await S().signaler(id,q.dataset.r);if(S()===Local)etat.msgs=etat.msgs.filter(x=>x.id!==id);dessiner(true);toast('Merci. Le message est signalé et sera examiné sous 24 h.')}catch(x){toast('Signalement impossible : '+(x.message||'erreur'))}}})}
const CSS_esc=s=>String(s).replace(/["\\]/g,'\\$&');

/* ---------- forum d'idées ---------- */
let fo=null,foE=null,foCh=null;
function forumFermer(){if(foCh){quitter(foCh);foCh=null}if(fo){fo.remove();fo=null;foE=null;if(!el)document.body.classList.remove('dsc-ouvert')}}
async function forumListe(){const e=foE;if(!e)return;const L=fo.querySelector('#dsf-l');try{const R=await S().forum(e.tri);if(foE!==e)return;
  L.innerHTML=R.length?R.map(x=>'<button type="button" class="dsf-c" data-k="'+esc(x.cle)+'" data-t="'+esc(x.titre)+'"><b>'+esc(x.titre)+'</b><p>'+esc(x.extrait||'')+'</p><span><strong>'+esc(x.pseudo)+'</strong> · '+esc(depuis(x.cree_le))+'<i>💬 '+(Math.max(0,(+x.nb||1)-1))+'</i><i>♥ '+(+x.likes||0)+'</i></span></button>').join(''):'<div class="dsc-vide"><b>💡</b>Aucune idée partagée pour l\'instant.<br>Lance le premier sujet.</div>'}catch(x){if(foE===e)L.innerHTML='<div class="dsc-vide">Impossible de charger le forum : '+esc(x.message||'réseau')+'.</div>'}}
function forumOuvrir(){style();if(fo)return;foE={tri:'pert'};fo=document.createElement('div');fo.className='dsf';fo.setAttribute('role','dialog');fo.setAttribute('aria-modal','true');fo.setAttribute('aria-label','Forum d\'idées');
  fo.innerHTML='<div class="dsc-h"><button type="button" data-f="x" aria-label="Fermer">←</button><div class="dsc-t"><b>Forum d\'idées</b><span>Partage une idée, discute avec les autres membres</span></div></div><div class="dsc-tri" role="group" aria-label="Tri"><button type="button" data-ft="pert" aria-pressed="true">⭐ Pertinent</button><button type="button" data-ft="recent" aria-pressed="false">Récents</button></div><div class="dsc-n" id="dsf-ap" hidden></div><div class="dsf-l" id="dsf-l"></div><button type="button" class="dsf-n" data-f="new">✏️ Nouveau sujet</button>';
  document.body.appendChild(fo);document.body.classList.add('dsc-ouvert');requestAnimationFrame(()=>fo&&fo.classList.add('ouvert'));history.pushState({dsf:1},'',location.href);
  if(S()===Local){const a=fo.querySelector('#dsf-ap');a.hidden=false;a.textContent="Aperçu : les sujets restent sur cet appareil."}
  fo.addEventListener('click',async e=>{const b=e.target.closest('[data-f],[data-ft],[data-k]');if(!b||!foE)return;
    if(b.dataset.ft){foE.tri=b.dataset.ft;fo.querySelectorAll('[data-ft]').forEach(x=>x.setAttribute('aria-pressed',x===b?'true':'false'));return forumListe()}
    if(b.dataset.k)return ouvrir(b.dataset.k,b.dataset.t,'');
    if(b.dataset.f==='x'){history.back();return}
    if(b.dataset.f==='modo')return modoOuvrir();
    if(b.dataset.f==='new')return forumNouveau()});
  forumListe();const e1=foE;
  if(S()===Supa){Supa.canal('dsc:forum',()=>{if(foE===e1)forumListe()}).then(ch=>{if(foE===e1)foCh=ch;else quitter(ch)}).catch(()=>{});
    Supa.estModo().then(ok=>{if(ok&&foE===e1){const h=fo.querySelector('.dsc-h');const b=document.createElement('button');b.type='button';b.dataset.f='modo';b.setAttribute('aria-label','Modération');b.textContent='🛡';h.appendChild(b)}})}}
async function modoOuvrir(){const f=document.createElement('div');f.className='dsc-fo dsf-fo';f.style.zIndex=4;f.innerHTML='<div style="max-height:86vh;overflow:auto"><h3>Modération</h3><div id="dsm-l"><p class="small">Chargement…</p></div><button type="button" class="no" data-m="x">Fermer</button></div>';fo.appendChild(f);
  const L=f.querySelector('#dsm-l');
  const charger=async()=>{try{const R=await Supa.signales();L.innerHTML=R.length?R.map(x=>'<div class="dsm-c" data-id="'+esc(x.id)+'"><p class="small" style="margin:0;color:var(--mute)">'+esc(x.titre||'')+'</p><p style="margin:4px 0"><b>'+esc(x.pseudo)+'</b> : '+esc(x.corps)+'</p><p class="small" style="margin:0 0 6px;color:var(--mute)">'+x.nb+' signalement'+(x.nb>1?'s':'')+' ('+esc(x.raisons||'')+')'+(x.masque?' · masqué':'')+(x.exclu?' · exclu':'')+'</p><div class="dsm-b">'+(x.masque?'<button type="button" data-m="retablir">Rétablir</button>':'<button type="button" data-m="masquer">Masquer</button>')+'<button type="button" data-m="ignorer">Ignorer</button>'+(x.user_id&&!x.exclu?'<button type="button" data-m="exclure">Exclure</button>':'')+'</div></div>').join(''):'<p>Aucun signalement en attente.</p>'}catch(e){L.innerHTML='<p class="err">'+esc(e.message||'Erreur')+'</p>'}};
  f.addEventListener('click',async e=>{const b=e.target.closest('[data-m]');if(!b){if(e.target===f)f.remove();return}if(b.dataset.m==='x')return f.remove();
    const c=b.closest('.dsm-c');b.disabled=true;try{await Supa.agir(c.dataset.id,b.dataset.m);await charger()}catch(x){b.disabled=false;c.insertAdjacentHTML('beforeend','<p class="err">'+esc(x.message||'Erreur')+'</p>')}});
  charger()}
async function forumNouveau(){const c=await S().compte();if(!c.connecte){const m=await window.COMPTE.exiger('Lancer un sujet dans le forum');if(!m||!fo)return}
  if(!lire('dsc-cgu',0)){const ok=await new Promise(res=>{const f=document.createElement('div');f.className='dsc-fo dsf-fo';f.style.zIndex=3;f.innerHTML='<div><h3>Règles de la discussion</h3><ul><li>Reste respectueux : ni insultes, ni harcèlement, ni propos haineux ou illégaux.</li><li>Pas de spam, de publicité ni d\'appel à manipuler un cours.</li><li>Ce que disent les membres n\'est pas un conseil en investissement.</li><li>Tu peux signaler ou bloquer n\'importe quel membre. Les contenus signalés sont examinés sous 24 h.</li></ul>'+(CONTACT?'<p class="small" style="color:var(--mute)">Contact : '+esc(CONTACT)+'</p>':'')+'<button type="button" class="go" data-o="1">J\'accepte et je continue</button><button type="button" class="no" data-o="0">Annuler</button></div>';fo.appendChild(f);f.addEventListener('click',e=>{const b=e.target.closest('[data-o]');if(b){f.remove();if(b.dataset.o==='1')ecrire('dsc-cgu',1);res(b.dataset.o==='1')}})});if(!ok)return}
  const f=document.createElement('div');f.className='dsc-fo dsf-fo';f.style.zIndex=3;
  f.innerHTML='<div><h3>Nouveau sujet</h3><input id="dsf-ti" maxlength="120" placeholder="Titre de ton idée" aria-label="Titre"><textarea id="dsf-co" maxlength="'+MAX+'" placeholder="Explique ton idée, ce que tu observes, ta question…" aria-label="Message"></textarea><p class="small" id="dsf-er" style="color:#c0392b;margin:0 0 6px"></p><button type="button" class="go" data-o="go">Publier</button><button type="button" class="no" data-o="no">Annuler</button></div>';
  fo.appendChild(f);f.addEventListener('click',async e=>{if(e.target===f)return f.remove();const b=e.target.closest('[data-o]');if(!b)return;if(b.dataset.o==='no')return f.remove();
    const ti=f.querySelector('#dsf-ti').value.trim(),co=f.querySelector('#dsf-co').value.trim(),er=f.querySelector('#dsf-er');
    if(ti.length<4){er.textContent='Le titre doit faire au moins 4 caractères.';return}if(!co){er.textContent='Écris un message.';return}
    b.disabled=true;try{const k=await S().creer(ti,co);ping(foCh);f.remove();forumListe();ouvrir(k,ti,'')}catch(x){er.textContent=x.message||'Publication impossible';b.disabled=false}});
  setTimeout(()=>{const t=f.querySelector('#dsf-ti');t&&t.focus()},60)}
window.dscForum=forumOuvrir;
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-dsc]');if(!b||b.closest('#dsc'))return;e.preventDefault();e.stopPropagation();ouvrir(b.dataset.dsc,b.dataset.dscT,b.dataset.dscU)},true);
window.dscOuvrir=(titre,url)=>ouvrir(cle(titre,url),titre,url);
})();
