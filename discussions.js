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
  async forum(tri){return(await this.rpc('dsc_forum',{p_tri:tri})||[]).map(x=>Object.assign({},x,{pseudo:x.pseudo||'Membre'}))},
  async creer(titre,corps){return this.rpc('dsc_creer_sujet',{p_titre:titre,p_corps:corps})},
  async compte(){const m=window.COMPTE.moi();return m?{connecte:true,uid:m.id,pseudo:m.pseudo}:{connecte:false}}};
const S=()=>window.COMPTE&&window.COMPTE.actif?Supa:Local;

/* ---------- interface ---------- */
let el=null,etat=null,minuteur=null;
const CSS=`
#dsc{position:fixed;inset:0;z-index:9998;display:flex;flex-direction:column;background:var(--bg);color:var(--ink);transform:translateY(100%);transition:transform .26s cubic-bezier(.2,.8,.2,1)}
#dsc.ouvert{transform:none}
.dsc-h{display:flex;align-items:center;gap:12px;padding:calc(env(safe-area-inset-top,0px) + 10px) 12px 10px;border-bottom:1px solid var(--line);background:var(--card)}
.dsc-h button{flex:none;width:44px;height:44px;min-height:44px;padding:0;border-radius:14px;border:1px solid var(--line);background:var(--bg);color:var(--ink);font-size:20px;display:grid;place-items:center}
.dsc-t{min-width:0;flex:1}.dsc-t b{display:block;font:700 15px/1.3 var(--f-d);display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden}.dsc-t span{font-size:12.5px;color:var(--mute)}
.dsc-tri{display:grid;grid-template-columns:1fr 1fr;gap:4px;margin:10px 12px 0;padding:4px;border-radius:14px;background:var(--soft)}
.dsc-tri button{min-height:40px;border:0;border-radius:11px;background:transparent;color:var(--ink);font:700 14.5px var(--f-b)}.dsc-tri button[aria-pressed=true]{background:var(--card);box-shadow:0 1px 4px rgba(0,0,0,.18)}
.dsc-n{margin:8px 12px 0;padding:8px 12px;border-radius:12px;background:var(--soft);font-size:12.5px;color:var(--mute);line-height:1.4}
.dsc-l{flex:1;overflow:auto;-webkit-overflow-scrolling:touch;padding:10px 12px 14px;overscroll-behavior:contain}
.dsc-vide{text-align:center;color:var(--mute);padding:48px 20px;font-size:15px;line-height:1.5}.dsc-vide b{display:block;font-size:34px;margin-bottom:6px}
.dsc-m{display:flex;gap:9px;margin:10px 0;align-items:flex-end}.dsc-m.r{margin-left:34px}
.dsc-a{flex:none;width:30px;height:30px;border-radius:50%;color:#fff;font:700 13px var(--f-d);display:grid;place-items:center}
.dsc-b{max-width:min(82%,520px);min-width:0}
.dsc-bulle{background:var(--card);border:1px solid var(--line);border-radius:18px 18px 18px 5px;padding:8px 12px 9px;overflow-wrap:anywhere;white-space:pre-wrap;font-size:15.5px;line-height:1.4}
.dsc-m.moi{flex-direction:row-reverse}.dsc-m.moi .dsc-b{display:flex;flex-direction:column;align-items:flex-end}.dsc-m.moi .dsc-bulle{background:#0f4a5e;color:#eaf6fa;border-color:#0f4a5e;border-radius:18px 18px 5px 18px}
.dsc-q{font-size:12.5px;color:var(--mute);border-left:3px solid var(--line);padding:1px 8px;margin:0 0 5px;white-space:normal;overflow:hidden;text-overflow:ellipsis;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.dsc-moi .dsc-q{color:#b9dbe6;border-color:#4b8aa0}
.dsc-p{display:flex;gap:4px 12px;align-items:center;flex-wrap:wrap;margin:3px 6px 0;font-size:12.5px;color:var(--mute)}.dsc-p b{color:var(--ink);font-weight:700}
.dsc-p button{min-height:32px;padding:0 6px;border:0;background:transparent;color:var(--mute);font:600 12.5px var(--f-b);border-radius:8px}
.dsc-p button.like[aria-pressed=true]{color:#d6336c}.dsc-p button.like{font-size:13.5px}
@keyframes dscPop{50%{transform:scale(1.35)}}.dsc-pop{animation:dscPop .28s}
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
.dsf-n{position:absolute;right:16px;bottom:calc(env(safe-area-inset-bottom,0px) + 18px);min-height:54px;padding:0 22px;border:0;border-radius:27px;background:#ffb454;color:#06222e;font:700 16px var(--f-d);box-shadow:0 6px 18px rgba(0,0,0,.28)}
.dsf-fo input,.dsf-fo textarea{display:block;width:100%;box-sizing:border-box;margin:0 0 10px;border-radius:14px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:12px 14px;font:16px/1.35 var(--f-b)}.dsf-fo textarea{min-height:110px;resize:vertical}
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
  el.addEventListener('click',clic);el.addEventListener('input',saisie);
  el.querySelector('#dsc-t').addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();envoyer()}});
  S().compte().then(c=>{etat.compte=c;majAp()});
  actualiser(true);minuteur=setInterval(()=>{if(document.visibilityState==='visible'&&!etat.occ)actualiser(false)},6000)}
function fermer(sansHist){if(minuteur){clearInterval(minuteur);minuteur=null}if(el){el.remove();el=null;if(!fo)document.body.classList.remove('dsc-ouvert')}etat=null;if(fo)forumListe()}
window.addEventListener('popstate',()=>{if(el)fermer(true);else if(fo)forumFermer()});
function majAp(){const a=el&&el.querySelector('#dsc-ap');if(!a)return;
  if(S()===Local){a.hidden=false;a.textContent="Aperçu : les messages restent sur cet appareil. Ils seront partagés avec tous les membres à l'ouverture des comptes."}
  else if(etat.compte&&!etat.compte.connecte){a.hidden=false;a.textContent='Tu peux lire. Connecte-toi pour écrire, répondre et aimer.'}else a.hidden=true}
async function actualiser(premier){const e=etat;if(!e)return;try{const m=await S().charger(e.k);if(etat!==e)return;e.msgs=m;e.erreur='';dessiner(premier)}catch(x){if(etat!==e)return;e.erreur="Impossible de charger la discussion : "+(x.message||'réseau')+'.';if(premier)dessiner(true)}}
function arbre(){const M=etat.msgs,par={},racines=[];M.forEach(m=>par[m.id]=m);
  const rac=m=>{let n=0;while(m.parent&&par[m.parent]&&n++<5)m=par[m.parent];return m};
  const reps={};M.forEach(m=>{if(m.parent&&par[m.parent]){const r=rac(m);(reps[r.id]=reps[r.id]||[]).push(m)}else racines.push(m)});
  Object.values(reps).forEach(l=>l.sort((a,b)=>new Date(a.at)-new Date(b.at)));
  const score=r=>r.likes*3+(reps[r.id]||[]).reduce((s,x)=>s+1+x.likes,0);
  if(etat.tri==='pert')racines.sort((a,b)=>score(b)-score(a)||new Date(b.at)-new Date(a.at));else racines.sort((a,b)=>new Date(a.at)-new Date(b.at));
  return{racines,reps,par}}
function bulle(m,r,par){const moi=etat.compte&&etat.compte.uid===m.uid;const q=m.parent&&par[m.parent]&&r?'<div class="dsc-q">↩ '+esc(par[m.parent].pseudo)+' : '+esc(par[m.parent].corps.slice(0,90))+'</div>':'';
  return'<div class="dsc-m'+(r?' r':'')+(moi?' moi':'')+'" data-id="'+esc(m.id)+'"><div class="dsc-a" style="background:'+couleur(m.pseudo,m.coul)+'" aria-hidden="true">'+esc((m.pseudo||'?').trim().charAt(0).toUpperCase())+'</div><div class="dsc-b"><div class="dsc-bulle'+(moi?' dsc-moi':'')+'">'+q+esc(m.corps)+'</div>'
   +'<div class="dsc-p"><b>'+esc(moi?'Toi':m.pseudo)+'</b><span>'+esc(depuis(m.at))+'</span><button type="button" class="like" data-d="like" data-id="'+esc(m.id)+'" aria-pressed="'+(m.aime?'true':'false')+'" aria-label="Aimer">'+(m.aime?'♥':'♡')+(m.likes?' '+m.likes:'')+'</button><button type="button" data-d="rep" data-id="'+esc(m.id)+'">Répondre</button>'+(moi?'':'<button type="button" data-d="plus" data-id="'+esc(m.id)+'" aria-label="Signaler ou bloquer">⋯</button>')+'</div></div></div>'}
function dessiner(forcer){const L=el&&el.querySelector('#dsc-l');if(!L)return;const{racines,reps,par}=arbre();
  const n=etat.msgs.length;el.querySelector('#dsc-n').textContent=n?n+(n>1?' messages':' message'):'Aucun message';
  const bas=L.scrollHeight-L.scrollTop-L.clientHeight<80;
  let h='';if(etat.erreur)h+='<div class="dsc-vide">'+esc(etat.erreur)+'</div>';
  else if(!n)h='<div class="dsc-vide"><b>💬</b>Personne n\'a encore réagi à cette actualité.<br>Écris le premier message.</div>';
  else racines.forEach(m=>{h+=bulle(m,false,par);(reps[m.id]||[]).forEach(r=>{h+=bulle(r,true,par)})});
  if(h===etat.html&&!forcer)return;const y=L.scrollTop;etat.html=h;L.innerHTML=h;
  if(forcer||(bas&&etat.tri==='tout'&&n>etat.vus))L.scrollTop=etat.tri==='tout'?L.scrollHeight:0;else L.scrollTop=y;etat.vus=n}
function saisie(e){const t=e.target;if(t.id!=='dsc-t')return;t.style.height='auto';t.style.height=Math.min(132,t.scrollHeight)+'px';el.querySelector('#dsc-s').disabled=!t.value.trim()}
function fiche(h){const f=document.createElement('div');f.className='dsc-fo';f.innerHTML='<div>'+h+'</div>';f.addEventListener('click',e=>{if(e.target===f)f.remove()});el.appendChild(f);return f}
async function pret(){const c=await S().compte();etat.compte=c;majAp();
  if(!c.connecte){const m=await window.COMPTE.exiger('Participer à la discussion');if(!m||!el)return false;etat.compte=await S().compte();majAp()}
  if(!lire('dsc-cgu',0)){return new Promise(ok=>{const f=fiche('<h3>Règles de la discussion</h3><ul><li>Reste respectueux : ni insultes, ni harcèlement, ni propos haineux ou illégaux.</li><li>Pas de spam, de publicité ni d\'appel à manipuler un cours.</li><li>Ce que disent les membres n\'est pas un conseil en investissement. Fais tes propres vérifications.</li><li>Tu peux signaler ou bloquer n\'importe quel membre. Les contenus signalés sont examinés sous 24 h et les comptes abusifs sont exclus.</li></ul>'+(CONTACT?'<p class="small" style="color:var(--mute)">Contact : '+esc(CONTACT)+'</p>':'')+'<button type="button" class="go" data-d="cgu">J\'accepte et je continue</button><button type="button" class="no" data-d="ferme-f">Annuler</button>');f.addEventListener('click',e=>{const b=e.target.closest('[data-d]');if(!b)return;if(b.dataset.d==='cgu'){ecrire('dsc-cgu',1);f.remove();ok(true)}else if(b.dataset.d==='ferme-f'){f.remove();ok(false)}})})}
  return true}
async function envoyer(){const t=el.querySelector('#dsc-t'),corps=t.value.trim();if(!corps||etat.occ)return;if(!await pret())return;etat.occ=true;const b=el.querySelector('#dsc-s');b.disabled=true;
  try{const m=await S().poster(etat.k,etat.titre,etat.url,corps,etat.rep);etat.msgs.push(Object.assign({likes:0,aime:false},m));t.value='';t.style.height='auto';etat.rep=null;majRep();if(etat.tri==='pert'&&!m.parent){}dessiner(false);const L=el.querySelector('#dsc-l');if(etat.tri==='tout')L.scrollTop=L.scrollHeight;if(navigator.vibrate)navigator.vibrate(8)}
  catch(x){toast("Message non envoyé : "+(x.message||'erreur')); b.disabled=false}finally{etat.occ=false}}
function toast(s){const f=fiche('<p style="margin:0 0 10px">'+esc(s)+'</p><button type="button" class="go" data-d="ferme-f">OK</button>');f.addEventListener('click',e=>{if(e.target.closest('[data-d=ferme-f]'))f.remove()})}
function majRep(){const r=el.querySelector('#dsc-rep');if(!etat.rep){r.hidden=true;return}const m=etat.msgs.find(x=>x.id===etat.rep);if(!m){etat.rep=null;r.hidden=true;return}r.hidden=false;r.innerHTML='<span>Réponse à <b>'+esc(m.pseudo)+'</b> : '+esc(m.corps.slice(0,70))+'</span><button type="button" data-d="rep-x" aria-label="Annuler la réponse">✕</button>'}
async function clic(e){const b=e.target.closest('[data-d],[data-tri]');if(!b||!etat)return;
  if(b.dataset.tri){etat.tri=b.dataset.tri;el.querySelectorAll('[data-tri]').forEach(x=>x.setAttribute('aria-pressed',x===b?'true':'false'));etat.html='';dessiner(true);return}
  const d=b.dataset.d,id=b.dataset.id;
  if(d==='x'){history.back();return}
  if(d==='env')return envoyer();
  if(d==='cnx'){fermer();window.COMPTE.exiger('Participer à la discussion');return}
  if(d==='rep'){if(!await pret())return;etat.rep=id;majRep();el.querySelector('#dsc-t').focus();return}
  if(d==='rep-x'){etat.rep=null;majRep();return}
  if(d==='like'){if(!await pret())return;const m=etat.msgs.find(x=>x.id===id);if(!m)return;m.aime=!m.aime;m.likes=Math.max(0,m.likes+(m.aime?1:-1));dessiner(true);const nb=el.querySelector('.like[data-id="'+CSS_esc(id)+'"]');if(nb&&m.aime)nb.classList.add('dsc-pop');
    try{await S().aimer(id,m.aime)}catch(x){m.aime=!m.aime;m.likes=Math.max(0,m.likes+(m.aime?1:-1));dessiner(true);toast("Like non enregistré.")}return}
  if(d==='plus'){const m=etat.msgs.find(x=>x.id===id);if(!m)return;const f=fiche('<h3>'+esc(m.pseudo)+'</h3><button type="button" class="op" data-d="sig" data-id="'+esc(id)+'">🚩 Signaler ce message</button><button type="button" class="op" data-d="blq" data-id="'+esc(id)+'">🚫 Bloquer '+esc(m.pseudo)+'</button><button type="button" class="no" data-d="ferme-f">Annuler</button>');
    f.addEventListener('click',async ev=>{const q=ev.target.closest('[data-d]');if(!q)return;if(q.dataset.d==='ferme-f')return f.remove();
      if(q.dataset.d==='blq'){f.remove();if(!await pret())return;try{await S().bloquer(m.uid);etat.msgs=etat.msgs.filter(x=>x.uid!==m.uid);dessiner(true);toast(m.pseudo+' est bloqué. Ses messages ne s\'affichent plus.')}catch(x){toast('Blocage impossible : '+(x.message||'erreur'))}}
      if(q.dataset.d==='sig'){f.querySelector('div').innerHTML='<h3>Pourquoi signaler ?</h3>'+RAISONS.map(r=>'<button type="button" class="op" data-d="rs" data-r="'+r[0]+'">'+esc(r[1])+'</button>').join('')+'<button type="button" class="no" data-d="ferme-f">Annuler</button>'}
      if(q.dataset.d==='rs'){f.remove();if(!await pret())return;try{await S().signaler(id,q.dataset.r);if(S()===Local)etat.msgs=etat.msgs.filter(x=>x.id!==id);dessiner(true);toast('Merci. Le message est signalé et sera examiné sous 24 h.')}catch(x){toast('Signalement impossible : '+(x.message||'erreur'))}}})}}
const CSS_esc=s=>String(s).replace(/["\\]/g,'\\$&');

/* ---------- forum d'idées ---------- */
let fo=null,foE=null;
function forumFermer(){if(fo){fo.remove();fo=null;foE=null;if(!el)document.body.classList.remove('dsc-ouvert')}}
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
    if(b.dataset.f==='new')return forumNouveau()});
  forumListe()}
async function forumNouveau(){const c=await S().compte();if(!c.connecte){const m=await window.COMPTE.exiger('Lancer un sujet dans le forum');if(!m||!fo)return}
  if(!lire('dsc-cgu',0)){const ok=await new Promise(res=>{const f=document.createElement('div');f.className='dsc-fo dsf-fo';f.style.zIndex=3;f.innerHTML='<div><h3>Règles de la discussion</h3><ul><li>Reste respectueux : ni insultes, ni harcèlement, ni propos haineux ou illégaux.</li><li>Pas de spam, de publicité ni d\'appel à manipuler un cours.</li><li>Ce que disent les membres n\'est pas un conseil en investissement.</li><li>Tu peux signaler ou bloquer n\'importe quel membre. Les contenus signalés sont examinés sous 24 h.</li></ul>'+(CONTACT?'<p class="small" style="color:var(--mute)">Contact : '+esc(CONTACT)+'</p>':'')+'<button type="button" class="go" data-o="1">J\'accepte et je continue</button><button type="button" class="no" data-o="0">Annuler</button></div>';fo.appendChild(f);f.addEventListener('click',e=>{const b=e.target.closest('[data-o]');if(b){f.remove();if(b.dataset.o==='1')ecrire('dsc-cgu',1);res(b.dataset.o==='1')}})});if(!ok)return}
  const f=document.createElement('div');f.className='dsc-fo dsf-fo';f.style.zIndex=3;
  f.innerHTML='<div><h3>Nouveau sujet</h3><input id="dsf-ti" maxlength="120" placeholder="Titre de ton idée" aria-label="Titre"><textarea id="dsf-co" maxlength="'+MAX+'" placeholder="Explique ton idée, ce que tu observes, ta question…" aria-label="Message"></textarea><p class="small" id="dsf-er" style="color:#c0392b;margin:0 0 6px"></p><button type="button" class="go" data-o="go">Publier</button><button type="button" class="no" data-o="no">Annuler</button></div>';
  fo.appendChild(f);f.addEventListener('click',async e=>{if(e.target===f)return f.remove();const b=e.target.closest('[data-o]');if(!b)return;if(b.dataset.o==='no')return f.remove();
    const ti=f.querySelector('#dsf-ti').value.trim(),co=f.querySelector('#dsf-co').value.trim(),er=f.querySelector('#dsf-er');
    if(ti.length<4){er.textContent='Le titre doit faire au moins 4 caractères.';return}if(!co){er.textContent='Écris un message.';return}
    b.disabled=true;try{const k=await S().creer(ti,co);f.remove();forumListe();ouvrir(k,ti,'')}catch(x){er.textContent=x.message||'Publication impossible';b.disabled=false}});
  setTimeout(()=>{const t=f.querySelector('#dsf-ti');t&&t.focus()},60)}
window.dscForum=forumOuvrir;
document.addEventListener('click',e=>{const b=e.target.closest&&e.target.closest('[data-dsc]');if(!b||b.closest('#dsc'))return;e.preventDefault();e.stopPropagation();ouvrir(b.dataset.dsc,b.dataset.dscT,b.dataset.dscU)},true);
window.dscOuvrir=(titre,url)=>ouvrir(cle(titre,url),titre,url);
})();
