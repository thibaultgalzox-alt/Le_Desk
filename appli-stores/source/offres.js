/* TRADY, édition des stores : offres, achats (RevenueCat), limites du gratuit, accord pour l'assistant. */
(function(){
const C=window.TRADY_CFG,N=window.NATIF_API||{natif:false},P=N.Purchases;
const NOMS=['Gratuit','Plus','Pro'],CLES=['gratuit','plus','pro'],LIBRES=['bases','resultat','bilan'];
const LIM={fiches:3,qcm:10,titres:[5,50,Infinity]};
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
let R=0;try{R=Math.max(0,CLES.indexOf(localStorage.getItem('trady-niv')))}catch(e){}
let achats=false,infos=null,offre=null,annuel=true,choix='plus',occupe=false;
const poser=n=>{const change=n!==R;R=n;try{localStorage.setItem('trady-niv',CLES[n])}catch(e){}classe();return change};
const classe=()=>{const c=document.documentElement.classList;c.toggle('of-0',R<1);c.toggle('of-1',R===1);c.toggle('of-moins2',R<2)};classe();
const rangDe=i=>{const a=(i&&i.entitlements&&i.entitlements.active)||{};return a.pro?2:a.plus?1:0};
const pause=ms=>new Promise(r=>setTimeout(r,ms));

/* ---------- branchement ---------- */
async function brancher(){
  const cle=N.natif?C.revenuecat[N.plateforme]:'';
  if(!cle){TRADY_ID.set('');if(!N.natif)niveauServeur().then(n=>{if(n!=null&&poser(n))recharger()});return}
  try{
    await P.configure({apiKey:cle});achats=true;
    TRADY_ID.set((await P.getAppUserID()).appUserID);
    infos=(await P.getCustomerInfo()).customerInfo;
    if(poser(rangDe(infos)))return recharger();
    P.addCustomerInfoUpdateListener(i=>{infos=i;const n=rangDe(i);if(n!==R&&!occupe){poser(n);recharger()}});
  }catch(e){TRADY_ID.set('')}
}
async function niveauServeur(){try{const r=await TRADY_SERVEUR('/pub/moi');return r.ok?Math.max(0,CLES.indexOf((await r.json()).niveau)):null}catch(e){return null}}
function recharger(){TRADY_DONNEES.oublierCopies();location.reload()}
/* le serveur relit l'abonnement chez RevenueCat : on attend qu'il l'ait vu avant de recharger */
async function activer(i){infos=i;const n=rangDe(i);if(!n)return false;etat('Ton abonnement s\'active…');
  for(let k=0;k<15;k++){if(await niveauServeur()===n)break;await pause(4000)}poser(n);recharger();return true}

/* ---------- limites du gratuit ---------- */
const jour=()=>new Date().toLocaleDateString('fr-CA');
function compte(k){let d={};try{d=JSON.parse(localStorage.getItem('trady-jour')||'{}')}catch(e){}if(d.j!==jour())d={j:jour()};return{d,garder:()=>{try{localStorage.setItem('trady-jour',JSON.stringify(d))}catch(e){}}}}
function fiche(t){if(R>0)return true;t=String(t||'').trim().toUpperCase();if(!t)return true;const c=compte();c.d.f=c.d.f||[];
  if(c.d.f.includes(t))return true;if(c.d.f.length>=LIM.fiches){ouvrir('plus','Tu as ouvert tes '+LIM.fiches+' fiches gratuites du jour. Elles reviennent demain.');return false}c.d.f.push(t);c.garder();return true}
function question(){if(R>0)return true;const c=compte();c.d.q=c.d.q||0;if(c.d.q>=LIM.qcm){ouvrir('plus','Tes '+LIM.qcm+' questions gratuites du jour sont faites. Elles reviennent demain.');return false}c.d.q++;c.garder();return true}
const nTitres=()=>TRADY_DONNEES.titres();
const stop=e=>{e.preventDefault();e.stopImmediatePropagation()};
const parcoursDe=id=>{const f=window.APPL&&APPL.F.find(x=>x.id===id);return f&&f.p};
document.addEventListener('submit',e=>{const f=e.target;if(!f.matches)return;
  if(f.matches('[data-add],#wl-addp')&&nTitres()>=LIM.titres[R]){stop(e);ouvrir(R?'pro':'plus','Ta liste de suivi est pleine : '+LIM.titres[R]+' titres avec l\'offre '+NOMS[R]+'.')}
  else if(f.matches('[data-qcmin]')&&!question())stop(e)},true);
document.addEventListener('click',e=>{const T=e.target;if(!T.closest)return;let x;
  if(T.closest('[data-offres]')){stop(e);return ouvrir(T.closest('[data-offres]').dataset.offres||'plus')}
  if(R>0)return;
  if((x=T.closest('[data-app]'))&&!LIBRES.includes(x.dataset.app)){stop(e);return ouvrir('plus','Ce parcours fait partie de TRADY Plus. Les trois premiers parcours sont gratuits.')}
  if((x=T.closest('[data-apf]'))&&!LIBRES.includes(parcoursDe(x.dataset.apf))){stop(e);return ouvrir('plus','Cette leçon fait partie de TRADY Plus. Les trois premiers parcours sont gratuits.')}
  if((x=T.closest('[data-apans],[data-qcm]'))&&!x.disabled&&!question())stop(e);
},true);

/* ---------- écran des offres ---------- */
const PLUS=['Toutes les fiches, avec leur thèse','Le brief complet, matin et soir','Les scénarios et les analyses de l\'Agenda','Les 23 parcours d\'Apprendre, questions illimitées','Les étoiles et « Pourquoi ça bouge »','50 titres suivis'],
 PRO=['Tout ce que contient Plus','Le scanner du soir','Les initiés groupés','Le comparateur de concurrents','L\'assistant, 20 questions par jour','Liste de suivi illimitée'];
const DEMO={plus_mensuel:'4,99 €',plus_annuel:'39,99 €',pro_mensuel:'9,99 €',pro_annuel:'79,99 €'};   // aperçu dans un navigateur, sans achat possible
const paquet=(o,a)=>offre&&offre.availablePackages.find(p=>p.identifier===o+'_'+(a?'annuel':'mensuel'));
const prix=(o,a)=>{const p=paquet(o,a);return p?p.product.priceString:N.natif?'':DEMO[o+'_'+(a?'annuel':'mensuel')]};
function reduction(o){const m=paquet(o,false),a=paquet(o,true);const pm=m?m.product.price:N.natif?0:{plus:4.99,pro:9.99}[o],pa=a?a.product.price:N.natif?0:{plus:39.99,pro:79.99}[o];return pm&&pa?Math.floor(100-100*pa/(12*pm)):0}
let essais={};
function essai(o,a){const p=paquet(o,a),i=p&&p.product.introPrice;return i&&i.price===0&&essais[p.product.identifier]?(i.periodUnit==='WEEK'?i.periodNumberOfUnits*7:i.periodNumberOfUnits)+(/MONTH/.test(i.periodUnit)?' mois':' jours'):''}
async function charger(){if(offre||!achats)return;try{offre=(await P.getOfferings()).current||null;
  const ids=offre?offre.availablePackages.map(p=>p.product.identifier):[];
  if(N.plateforme==='ios'){const r=await P.checkTrialOrIntroductoryPriceEligibility({productIdentifiers:ids});ids.forEach(i=>essais[i]=r[i]&&r[i].status===2)}else ids.forEach(i=>essais[i]=true)   // Google ne propose l'essai qu'à qui y a droit
  }catch(e){}}
let raison='',msg='';
const etat=t=>{msg=t;const m=document.getElementById('of-msg');if(m)m.textContent=t};
function ouvrir(o,r){choix=o==='pro'||R===1?'pro':'plus';raison=r||'';msg='';dessiner();charger().then(()=>{if(document.getElementById('of'))dessiner()})}
function fermer(){const b=document.getElementById('of');if(!b)return false;if(occupe)return true;b.remove();document.body.style.overflow='';return true}
function carte(o,n,L){const a=annuel,pr=prix(o,a),e=essai(o,a),act=R===n;
  return'<button type="button" class="of-c'+(choix===o?' on':'')+'" data-ofc="'+o+'" aria-pressed="'+(choix===o)+'"><span class="of-n">TRADY '+NOMS[n]+(act?' <i>ton offre</i>':'')+'</span>'
   +(pr?'<span class="of-p"><b>'+esc(pr)+'</b> par '+(a?'an':'mois')+'</span>':'')+(e?'<span class="of-e">'+esc(e)+' gratuits pour essayer</span>':'')
   +'<ul>'+L.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul></button>'}
function dessiner(){let b=document.getElementById('of');if(!b){b=document.createElement('div');b.id='of';b.setAttribute('role','dialog');b.setAttribute('aria-modal','true');b.setAttribute('aria-label','Offres TRADY');document.body.appendChild(b);document.body.style.overflow='hidden'}
  const red=reduction(choix),pr=prix(choix,annuel),e=essai(choix,annuel),n=choix==='pro'?2:1,y=b.scrollTop;
  b.innerHTML='<div class="of-b"><button type="button" class="of-x" data-offerme aria-label="Fermer">×</button><h2>Choisis ton offre</h2>'
   +(raison?'<p class="of-r">'+esc(raison)+'</p>':'')
   +'<div class="of-s" role="group" aria-label="Durée"><button type="button" data-ofa="1" aria-pressed="'+annuel+'">Annuel'+(red>0?' <i>-'+red+' %</i>':'')+'</button><button type="button" data-ofa="0" aria-pressed="'+!annuel+'">Mensuel</button></div>'
   +carte('plus',1,PLUS)+carte('pro',2,PRO)
   +(pr&&R!==n?'<button type="button" class="of-go" data-ofgo'+(achats&&!occupe?'':' disabled')+'>'+(e?'Essayer gratuitement':'Prendre '+NOMS[n])+'</button>':'')
   +'<p class="of-m" id="of-msg" aria-live="polite">'+esc(msg||(!pr||!achats?'Les achats ne sont pas disponibles pour le moment.':''))+'</p>'
   +(pr?'<p class="of-l">'+(e?'Après l\'essai de '+esc(e)+', ':'')+esc(pr)+' par '+(annuel?'an':'mois')+', renouvelé automatiquement. Tu peux arrêter à tout moment dans les abonnements '+(N.plateforme==='ios'?'de ton compte Apple':'de Google Play')+', au moins 24 heures avant la date de renouvellement.</p>':'')
   +'<p class="of-l">TRADY informe et explique. Ce n\'est pas un conseil en investissement, et aucun gain n\'est promis.</p>'
   +'<p class="of-k"><button type="button" data-ofrest>Restaurer mes achats</button><a href="'+C.pages+'/conditions.html" target="_blank" rel="noopener">Conditions</a><a href="'+C.pages+'/confidentialite.html" target="_blank" rel="noopener">Confidentialité</a></p></div>';b.scrollTop=y}
async function acheter(){const p=paquet(choix,annuel);if(!p||occupe)return;occupe=true;msg='';dessiner();
  try{const o={aPackage:p},anc=infos&&infos.activeSubscriptions&&infos.activeSubscriptions[0];
    if(N.plateforme==='android'&&R>0&&anc)o.storeProductChangeInfo={oldProductIdentifier:anc.split(':')[0]};   // passage de Plus à Pro : Google remplace l'ancien abonnement
    const r=await P.purchasePackage(o);if(!await activer(r.customerInfo))msg='Le paiement est en attente. Ton offre s\'ouvrira dès qu\'il sera validé.'}
  catch(e){msg=e&&(e.userCancelled||String(e.code)==='1')?'':'L\'achat n\'a pas abouti. Rien n\'a été débité si aucun reçu ne t\'est parvenu.'}
  occupe=false;dessiner()}
async function restaurer(){if(!achats||occupe)return etat('Les achats ne sont pas disponibles pour le moment.');occupe=true;etat('Recherche de tes achats…');
  try{if(!await activer((await P.restorePurchases()).customerInfo))msg='Aucun abonnement actif sur ce compte.'}catch(e){msg='La recherche n\'a pas abouti. Réessaie plus tard.'}occupe=false;dessiner()}
document.addEventListener('click',e=>{const T=e.target;if(!T.closest||!T.closest('#of'))return;let x;
  if(T.closest('[data-offerme]')||T.id==='of')return fermer();
  if(x=T.closest('[data-ofc]')){choix=x.dataset.ofc;msg='';return dessiner()}
  if(x=T.closest('[data-ofa]')){annuel=x.dataset.ofa==='1';return dessiner()}
  if(T.closest('[data-ofgo]'))return acheter();if(T.closest('[data-ofrest]'))return restaurer()});
document.addEventListener('keydown',e=>{if(e.key==='Escape')fermer()});

/* ---------- accord avant l'assistant (exigé par Apple, règle 5.1.2) ---------- */
function accordIA(){let v='';try{v=localStorage.getItem('trady-ia')||''}catch(e){}if(v==='oui')return Promise.resolve(true);
  return new Promise(ok=>{const b=document.createElement('div');b.id='of-ia';b.setAttribute('role','dialog');b.setAttribute('aria-modal','true');
    b.innerHTML='<div class="of-b"><h2>Avant ta première question</h2><p>Ta question et le texte affiché à l\'écran partent vers Groq, un service d\'intelligence artificielle situé aux États-Unis, qui rédige la réponse. TRADY n\'y joint ni ton nom, ni ton identifiant. N\'écris rien de confidentiel.</p><p>Une réponse peut contenir des erreurs. Elle ne remplace pas un conseil adapté à ta situation.</p><button type="button" class="of-go" data-r="1">J\'accepte</button><button type="button" class="of-non" data-r="0">Non merci</button><p class="of-k"><a href="'+C.pages+'/confidentialite.html" target="_blank" rel="noopener">Confidentialité</a></p></div>';
    b.onclick=e=>{const r=e.target.dataset&&e.target.dataset.r;if(r==null)return;b.remove();if(r==='1')try{localStorage.setItem('trady-ia','oui')}catch(x){}ok(r==='1')};document.body.appendChild(b)})}

/* ---------- Réglages ---------- */
function reglages(){const $=s=>document.getElementById(s);if(!$('of-offre'))return;
  $('of-offre').textContent='TRADY '+NOMS[R];$('of-voir').textContent=R===2?'Voir les offres':R?'Passer à Pro':'Voir les offres';$('of-gerer').hidden=!R;
  const ia=$('of-iasw');try{ia.checked=localStorage.getItem('trady-ia')==='oui'}catch(e){}
  ia.onchange=()=>{try{ia.checked?localStorage.setItem('trady-ia','oui'):localStorage.removeItem('trady-ia')}catch(e){}};
  $('of-gerer').onclick=()=>window.open((infos&&infos.managementURL)||(N.plateforme==='ios'?'https://apps.apple.com/account/subscriptions':'https://play.google.com/store/account/subscriptions'),'_blank');
  $('of-rest').onclick=()=>{ouvrir(R?'pro':'plus');restaurer()};
  $('of-copie').onclick=async()=>{const t=await TRADY_DONNEES.copie();try{await navigator.clipboard.writeText(t);$('of-dm').textContent='Tes données sont copiées. Colle-les dans une note pour les garder.'}catch(e){$('of-dm').textContent='La copie n\'a pas fonctionné.'}};
  let sur=0;$('of-effacer').onclick=async()=>{if(!sur){sur=1;$('of-effacer').textContent='Oui, tout effacer';$('of-dm').textContent='Ta liste, tes idées et ta progression seront perdues. Ton abonnement ne change pas.';return}await TRADY_DONNEES.toutEffacer();location.hash='jour';location.reload()}}
document.addEventListener('DOMContentLoaded',()=>{reglages();
  /* blocs réservés : une carte qui dit ce qu'on y trouve, au lieu d'un bloc vide */
  const carteR=(sel,n,t,d,ou)=>{if(R>=n)return;document.querySelectorAll(sel).forEach(el=>{const c=document.createElement('button');c.type='button';c.className='of-carte';c.dataset.offres=CLES[n];c.innerHTML='<b>'+esc(t)+'</b><span>'+esc(d)+'</span><i>TRADY '+NOMS[n]+'</i>';if(ou==='dans')el.replaceChildren(c);else{c.id=el.id;el.replaceWith(c)}})};
  carteR('#scan-card',2,'Scanner du soir','Les titres américains qui sortent du lot après la clôture, avec la raison.');
  carteR('#init-card',2,'Initiés groupés','Quand plusieurs dirigeants d\'une société déclarent des opérations proches à la SEC.');
  carteR('#con-bib',2,'Comparateur de concurrents','Une société face à ses rivales, critère par critère.','dans');
  carteR('#et-bib',1,'Étoiles','Une note par société, avec le détail de chaque critère.','dans');
  if(R<1){const v=document.getElementById('agj-h');const h=document.getElementById('a-journal');if(h){const c=document.createElement('button');c.type='button';c.className='of-carte';c.dataset.offres='plus';c.innerHTML='<b>Scénarios et analyses</b><span>Ce que chaque chiffre peut changer, puis sa lecture après la publication.</span><i>TRADY Plus</i>';h.before(c)}
    const b=document.getElementById('brief-box');if(b){const c=document.createElement('button');c.type='button';c.className='of-carte';c.dataset.offres='plus';c.innerHTML='<b>La suite du brief</b><span>Tout le contexte du matin, les sujets à la une, les secteurs et le bilan du soir.</span><i>TRADY Plus</i>';b.after(c)}}
});
window.OFFRE={rang:()=>R,fiche,ouvrir,fermer,accordIA,niveaux:NOMS};
brancher();
})();
