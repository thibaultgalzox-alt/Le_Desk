/* Écran des abonnements, le même dans le TRADY de tHIBS (accès complet, sans limite ni paiement) et dans l'édition des stores : offres, achats (RevenueCat), limites du gratuit, accord pour l'assistant. */
(function(){
const PERSO=!window.TRADY_CFG,C=window.TRADY_CFG||{pages:'appli-stores/pages',revenuecat:{}},N=window.NATIF_API||{natif:false},P=N.Purchases;
const NOMS=['Gratuit','Plus','Pro'],CLES=['gratuit','plus','pro'],LIBRES=['bases','resultat','bilan'];
const LIM={fiches:3,qcm:10,titres:[5,50,Infinity]};
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const REEL=!!(N.natif&&C.revenuecat[N.plateforme]);   // sans clé d'achat : aperçu avec les prix prévus
/* Essai d'une offre dans le TRADY de tHIBS : le niveau essayé est posé sur le compte par le serveur, l'appareil ne garde qu'une marque pour se charger dans le bon mode */
const ESSAI=PERSO?(()=>{try{const v=localStorage.getItem('trady-essai');return/^[012]$/.test(v||'')?+v:null}catch(e){return null}})():null,LIMITE=!PERSO||ESSAI!=null;
let R=PERSO?(ESSAI==null?2:ESSAI):0;if(!PERSO)try{R=Math.max(0,CLES.indexOf(localStorage.getItem('trady-niv')))}catch(e){}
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
    const u=K()?K().idLocal():'';await P.configure(u?{apiKey:cle,appUserID:u}:{apiKey:cle});achats=true;
    TRADY_ID.set((await P.getAppUserID()).appUserID);
    infos=(await P.getCustomerInfo()).customerInfo;
    if(poser(await relire(infos)))return recharger();
    P.addCustomerInfoUpdateListener(async i=>{infos=i;if(rangDe(i)===R||occupe)return;const n=await relire(i);if(n!==R&&!occupe){poser(n);recharger()}});
  }catch(e){TRADY_ID.set('')}
}
/* le niveau d'un compte vient du serveur (achats du compte et accès offerts) ; sans réseau ou sans jeton, on garde le niveau connu */
const K=()=>window.COMPTE&&window.COMPTE.actif?window.COMPTE:null;
async function relire(i){const n=K()&&K().idLocal()?await niveauServeur():null;return n==null?(K()&&K().idLocal()?Math.max(R,rangDe(i)):rangDe(i)):Math.max(n,rangDe(i))}
/* connexion ou déconnexion : l'abonnement suit le compte */
async function lier(m){if(achats)try{if(m)infos=(await P.logIn({appUserID:m.id})).customerInfo;else infos=(await P.logOut()).customerInfo;TRADY_ID.set((await P.getAppUserID()).appUserID)}catch(e){}
  const n=achats?await relire(infos):await niveauServeur();return n==null?R:n}
let lie=window.COMPTE?window.COMPTE.idLocal():'';
if(!PERSO&&window.COMPTE)window.COMPTE.surChange(m=>{const qui=m?m.id:'';if(occupe||qui===lie)return;lie=qui;lier(m).then(n=>{if(poser(n))recharger()})});
async function niveauServeur(){try{if(K()&&K().idLocal()&&!await K().jeton())return null;const r=await TRADY_SERVEUR('/pub/moi');return r.ok?Math.max(0,CLES.indexOf((await r.json()).niveau)):null}catch(e){return null}}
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
  if(T.closest('[data-offres]')){stop(e);return ouvrir(T.closest('[data-offres]').dataset.offres||(PERSO?'':'plus'))}
  if(R>0)return;
  if((x=T.closest('[data-app]'))&&!LIBRES.includes(x.dataset.app)){stop(e);return ouvrir('plus','Ce parcours fait partie de TRADY Plus. Les trois premiers parcours sont gratuits.')}
  if((x=T.closest('[data-apf]'))&&!LIBRES.includes(parcoursDe(x.dataset.apf))){stop(e);return ouvrir('plus','Cette leçon fait partie de TRADY Plus. Les trois premiers parcours sont gratuits.')}
  if((x=T.closest('[data-apans],[data-qcm]'))&&!x.disabled&&!question())stop(e);
},true);

/* ---------- écran des offres ---------- */
const ico=d=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+d+'</svg>';
const I={fiche:ico('<path d="M6 3h9l4 4v14H6z"/><path d="M9.5 12h6M9.5 16h6"/>'),brief:ico('<circle cx="12" cy="12" r="4"/><path d="M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6 7 7M17 17l1.4 1.4M18.4 5.6 17 7M7 17l-1.4 1.4"/>'),agenda:ico('<rect x="4" y="5" width="16" height="16" rx="2"/><path d="M4 10h16M8 3v4M16 3v4"/>'),apprendre:ico('<path d="M2 9l10-5 10 5-10 5z"/><path d="M6 11.5V16c0 1.5 3 3 6 3s6-1.5 6-3v-4.5"/>'),etoile:ico('<path d="M12 3.5l2.6 5.4 5.9.8-4.3 4.1 1 5.9-5.2-2.8-5.2 2.8 1-5.9L3.5 9.7l5.9-.8z"/>'),liste:ico('<path d="M4 17l5-6 4 3 7-8"/><path d="M15 6h5v5"/>'),
 plus:ico('<path d="M5 12.5l4.5 4.5L19 7.5"/>'),scanner:ico('<path d="M12 12l6-6"/><circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>'),inities:ico('<circle cx="9" cy="8" r="3.5"/><path d="M3 20c0-3.5 2.7-6 6-6s6 2.5 6 6"/><path d="M16 5a3.5 3.5 0 010 6.5M18 14.5c1.900 1 3 3 3 5.5"/>'),compare:ico('<path d="M6 20V10M12 20V4M18 20v-7"/>'),assistant:ico('<path d="M4 5h16v11H9l-5 4z"/><path d="M9 10.5h6"/>')};
const OFF={
 plus:['Comprends ce qui bouge,<br>et pourquoi.',[['fiche','Toutes les fiches, avec leur thèse','Ce qui porte une société, et ce qui la fragilise.'],['brief','Le brief complet','Le matin et le soir, avec les secteurs et les sujets à la une.'],['agenda','Les scénarios de l\'Agenda','Ce que chaque chiffre peut changer, puis sa lecture.'],['apprendre','Les 23 parcours d\'Apprendre','249 leçons et des questions sans limite.'],['etoile','Les étoiles et « Pourquoi ça bouge »','Une note détaillée, et la cause des grands mouvements.'],['liste','50 titres suivis','Au lieu de 5 dans la version gratuite.']]],
 pro:['Va plus loin que les gros titres,<br>avec tous les outils.',[['plus','Tout ce que contient Plus','Fiches, brief, scénarios, parcours et étoiles.'],['scanner','Le scanner du soir','Les titres américains qui sortent du lot après la clôture.'],['inities','Les initiés groupés','Quand plusieurs dirigeants déclarent des opérations proches.'],['compare','Le comparateur de concurrents','Une société face à ses rivales, critère par critère.'],['assistant','L\'assistant','20 questions par jour sur ce que tu lis à l\'écran.'],['liste','Liste de suivi illimitée','Autant de titres que tu veux.']]]};
const DEMO={plus_mensuel:'4,99 €',plus_annuel:'39,99 €',pro_mensuel:'9,99 €',pro_annuel:'79,99 €'};   // aperçu dans un navigateur, sans achat possible
const paquet=(o,a)=>offre&&offre.availablePackages.find(p=>p.identifier===o+'_'+(a?'annuel':'mensuel'));
const prix=(o,a)=>{const p=paquet(o,a);return p?p.product.priceString:REEL?'':DEMO[o+'_'+(a?'annuel':'mensuel')]};
function reduction(o){const m=paquet(o,false),a=paquet(o,true);const pm=m?m.product.price:REEL?0:{plus:4.99,pro:9.99}[o],pa=a?a.product.price:REEL?0:{plus:39.99,pro:79.99}[o];return pm&&pa?Math.floor(100-100*pa/(12*pm)):0}
function parJour(o){const p=paquet(o,true),v=p?(p.product.currencyCode==='EUR'?p.product.price:0):REEL?0:{plus:39.99,pro:79.99}[o];return v?'soit '+Math.round(v/365*100)+' centimes par jour':'le prix le plus bas'}
async function charger(){if(offre||!achats)return;try{offre=(await P.getOfferings()).current||null;}catch(e){}}
let raison='',msg='';
const etat=t=>{msg=t;const m=document.getElementById('of-msg');if(m)m.textContent=t};
let retour=false;   // hors appli native, le geste ou bouton Retour du téléphone ferme l'écran
addEventListener('popstate',()=>{if(retour){retour=false;fermer()}});
function ouvrir(o,r){if(!N.natif&&!retour){retour=true;history.pushState(null,'',location.href)}choix=o==='pro'||R===1||(PERSO&&!o)?'pro':'plus';raison=r||'';msg='';dessiner();charger().then(()=>{if(document.getElementById('of'))dessiner()})}
function fermer(){const b=document.getElementById('of');if(!b)return false;if(occupe)return true;b.remove();document.body.style.overflow='';if(retour){retour=false;history.back()}return true}
const BOUGIES='<svg class="of-lg" viewBox="0 0 96 84" aria-hidden="true"><g fill="#4fd69a"><rect x="15" y="42" width="4" height="42"/><rect x="4" y="53" width="26" height="25" rx="4"/><rect x="77" y="0" width="4" height="48"/><rect x="66" y="8" width="26" height="32" rx="4"/></g><g fill="#ff2e7e"><rect x="46" y="18" width="4" height="50"/><rect x="35" y="26" width="26" height="33" rx="4"/></g></svg>';
function tuile(a,pr,red){return'<button type="button" class="of-t" data-ofa="'+(a?1:0)+'" aria-pressed="'+(annuel===a)+'">'+(a&&red>0?'<i>-'+red+' %</i>':'')+'<span class="of-d">'+(a?'Annuel':'Mensuel')+'</span><span class="of-p"><b>'+esc(pr)+'</b>/'+(a?'an':'mois')+'</span><span class="of-n">'+(a?parJour(choix):'sans engagement')+'</span></button>'}
function dessiner(){let b=document.getElementById('of');const neuf=!b;if(neuf){b=document.createElement('div');b.id='of';b.setAttribute('data-noswipe','');b.setAttribute('role','dialog');b.setAttribute('aria-modal','true');b.setAttribute('aria-label','Abonnement');document.body.appendChild(b);document.body.style.overflow='hidden'}
  const n=choix==='pro'?2:1,pr=prix(choix,annuel),pa=prix(choix,true),pm=prix(choix,false),y=neuf?0:b.scrollTop,sel=x=>' aria-pressed="'+(choix===x)+'"';
  b.innerHTML='<div class="of-b"><div class="of-h"><button type="button" class="of-x" data-offerme aria-label="Retour">'+ico('<path d="M19 12H5M11 6l-6 6 6 6"/>')+'</button><h2>Abonnement</h2></div>'
   +(raison?'<p class="of-r">'+esc(raison)+'</p>':'')
   +'<div class="of-v">'+BOUGIES+'<p class="of-nom">TRADY <em>'+NOMS[n]+'</em></p><p class="of-ph">'+OFF[choix][0]+'</p><div class="of-s" role="group" aria-label="Offre"><button type="button" data-ofc="plus"'+sel('plus')+'>Plus</button><button type="button" data-ofc="pro"'+sel('pro')+'>Pro</button></div></div>'
   +'<ul class="of-li">'+OFF[choix][1].map(x=>'<li><span class="of-i">'+I[x[0]]+'</span><div><b>'+esc(x[1])+'</b><span>'+esc(x[2])+'</span></div></li>').join('')+'</ul>'
   +(R===n&&!PERSO?'<p class="of-r">C\'est ton offre actuelle. Tu peux la gérer dans Réglages.</p>'
    :pa&&pm?'<div class="of-ts" role="group" aria-label="Durée">'+tuile(true,pa,reduction(choix))+tuile(false,pm,0)+'</div><button type="button" class="of-go" data-ofgo'+(occupe||(PERSO&&R===n)?' disabled':'')+'>'+(PERSO&&R===n?'Ton offre actuelle':(ESSAI!=null?'Essayer':'Choisir')+' TRADY '+NOMS[n])+'</button>'
     +'<p class="of-l">'+esc(pr)+' par '+(annuel?'an':'mois')+', renouvelé automatiquement. Annulable à tout moment dans les abonnements '+(N.plateforme==='ios'?'de ton compte Apple':'de Google Play')+', au moins 24 heures avant le renouvellement.</p>':'')
   +'<p class="of-m" id="of-msg" aria-live="polite">'+esc(msg||(!pr&&R!==n?'Les offres ne sont pas disponibles pour le moment.':''))+'</p>'
   +'<p class="of-l">TRADY informe et explique. Ce n\'est pas un conseil en investissement, et aucun gain n\'est promis.</p>'
   +'<p class="of-k">'+(PERSO?'':'<button type="button" data-ofrest>Restaurer mes achats</button>')+'<a href="'+C.pages+'/conditions.html" target="_blank" rel="noopener">Conditions</a><a href="'+C.pages+'/confidentialite.html" target="_blank" rel="noopener">Confidentialité</a></p></div>';b.scrollTop=y}
async function acheter(){if(ESSAI!=null)return essayer(choix==='pro'?2:1);if(!achats){msg=PERSO?'Les paiements ne sont pas encore ouverts. Tu gardes ton accès complet.':REEL?'Les achats ne sont pas disponibles pour le moment.':'Aperçu : les achats s\'ouvriront avec la mise en ligne dans les stores.';return dessiner()}if(occupe)return;
  /* l'achat est rattaché au compte ; Apple refuse d'imposer un compte pour acheter, d'où la sortie « sans compte » sur iPhone */
  if(K()&&!K().moi()){occupe=true;const m=await K().exiger('Crée ton compte : ton abonnement te suivra sur tous tes appareils.',{sans:N.plateforme==='ios'});
    if(!m){occupe=false;return dessiner()}if(m!=='sans'){lie=m.id;const n=await lier(m);if(n>0&&n!==R){poser(n);return recharger()}}occupe=false}
  const p=paquet(choix,annuel);if(!p)return;occupe=true;msg='';dessiner();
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
if(LIMITE)document.addEventListener('DOMContentLoaded',()=>{if(!PERSO)reglages();
  /* blocs réservés : une carte qui dit ce qu'on y trouve, au lieu d'un bloc vide */
  const carteR=(sel,n,t,d,ou)=>{if(R>=n)return;document.querySelectorAll(sel).forEach(el=>{const c=document.createElement('button');c.type='button';c.className='of-carte';c.dataset.offres=CLES[n];c.innerHTML='<b>'+esc(t)+'</b><span>'+esc(d)+'</span><i>TRADY '+NOMS[n]+'</i>';if(ou==='dans')el.replaceChildren(c);else{c.id=el.id;el.replaceWith(c)}})};
  carteR('#scan-card',2,'Scanner du soir','Les titres américains qui sortent du lot après la clôture, avec la raison.');
  carteR('#init-card',2,'Initiés groupés','Quand plusieurs dirigeants d\'une société déclarent des opérations proches à la SEC.');
  carteR('#con-bib',2,'Comparateur de concurrents','Une société face à ses rivales, critère par critère.','dans');
  carteR('#et-bib',1,'Étoiles','Une note par société, avec le détail de chaque critère.','dans');
  if(R<1){const v=document.getElementById('agj-h');const h=document.getElementById('a-journal');if(h){const c=document.createElement('button');c.type='button';c.className='of-carte';c.dataset.offres='plus';c.innerHTML='<b>Scénarios et analyses</b><span>Ce que chaque chiffre peut changer, puis sa lecture après la publication.</span><i>TRADY Plus</i>';h.before(c)}
    const b=document.getElementById('brief-box');if(b){const c=document.createElement('button');c.type='button';c.className='of-carte';c.dataset.offres='plus';c.innerHTML='<b>La suite du brief</b><span>Tout le contexte du matin, les sujets à la une, les secteurs et le bilan du soir.</span><i>TRADY Plus</i>';b.after(c)}}
});
/* version d'essai en ligne : une page restée ouverte se remet à jour toute seule */
if(C.build){const voir=async()=>{if(document.hidden)return;try{const v=(await(await fetch('version-essai.txt',{cache:'no-store'})).text()).trim();if(v&&v.length<20&&v!==C.build){if(document.getElementById('of'))history.replaceState(null,'','#offres');location.reload()}}catch(e){}};
  document.addEventListener('visibilitychange',voir);setInterval(voir,60000);setTimeout(voir,3000);addEventListener('hashchange',()=>{if(location.hash==='#offres'){history.replaceState(null,'','#jour');ouvrir('plus')}})}
if(location.hash==='#offres'){history.replaceState(null,'','#jour');addEventListener('load',()=>ouvrir('plus'))}
/* ---------- essayer une offre (TRADY de tHIBS seulement) ---------- */
let peut=false,essaiMsg='',essaiOcc=false;
const marquer=n=>{try{n==null?localStorage.removeItem('trady-essai'):localStorage.setItem('trady-essai',n);return true}catch(e){return false}};
async function rpc(nom,args){const{data,error}=await(await K().client()).rpc(nom,args);if(error)throw error;return data}
async function essayer(n){if(essaiOcc)return;essaiOcc=true;essaiMsg='';essaiVue();
  try{if(!K()||!K().idLocal())throw new Error('compte');await rpc('essayer_offre',{p_niveau:n});await K().renouveler();localStorage.removeItem('trady-fin')}   // jeton neuf : le serveur relit l'offre tout de suite
  catch(e){essaiOcc=false;if(n==null){try{localStorage.setItem('trady-fin','1')}catch(x){}marquer(null);return location.reload()}   // hors ligne : l'accès complet revient ici, le serveur suivra
    essaiMsg='Le changement n\'a pas abouti. Vérifie ta connexion, puis réessaie.';etat(essaiMsg);return essaiVue()}
  marquer(n);location.reload()}
async function zero(){if(essaiOcc)return;essaiOcc=true;try{await rpc('remettre_compteurs');localStorage.removeItem('trady-jour');essaiMsg='Les compteurs du jour sont à zéro.'}catch(e){essaiMsg='La remise à zéro n\'a pas abouti. Réessaie.'}essaiOcc=false;essaiVue()}
/* le compte fait foi : essai arrêté ou changé sur un autre appareil, déconnexion */
async function essaiSuivre(m){if(!m&&!K().idLocal()){peut=false;essaiVue();if(ESSAI!=null&&marquer(null))location.reload();return}
  try{let d=await rpc('mon_compte');if(d&&d.essayer&&localStorage.getItem('trady-fin')){d=await rpc('essayer_offre',{p_niveau:null});localStorage.removeItem('trady-fin')}
    if(essaiOcc||!d||d.essayer===undefined)return;peut=d.essayer;const s=peut?d.essai:null;if((s==null?null:s)!==ESSAI&&marquer(s))return location.reload();essaiVue()}catch(e){}}
function essaiVue(){const b=document.getElementById('of-essai');if(!b)return;b.hidden=!peut&&ESSAI==null;if(b.hidden)return;const o=essaiOcc?' disabled':'';
  document.getElementById('of-perso').innerHTML=ESSAI==null?'<b class="rg-t">TRADY Pro</b><span class="rg-s">Accès complet, sans limite.</span>':'<b class="rg-t">Essai de TRADY '+NOMS[ESSAI]+'</b><span class="rg-s">Avec les vraies limites de cette offre.</span>';
  b.innerHTML='<div class="rg-tx"><b class="rg-t">Essayer une offre</b><span class="rg-s">TRADY se comporte comme pour un abonné. Tes données ne bougent pas.</span></div><div class="of-s of-s3" role="group" aria-label="Offre à essayer">'+NOMS.map((x,i)=>'<button type="button" data-essai="'+i+'" aria-pressed="'+(ESSAI===i)+'"'+o+'>'+x+'</button>').join('')+'</div>'
   +(ESSAI==null?'':'<button type="button" class="ghost" data-essai-zero'+o+'>Remettre les compteurs à zéro</button><button type="button" data-essai="fin"'+o+'>Revenir à mon accès complet</button>')+(essaiMsg?'<span class="rg-s" aria-live="polite">'+esc(essaiMsg)+'</span>':'')}
if(PERSO&&K()){document.addEventListener('DOMContentLoaded',()=>{if(ESSAI!=null){const d=document.createElement('div');d.id='of-bande';d.innerHTML='<span>Essai de TRADY '+NOMS[ESSAI]+'</span><button type="button" data-essai="fin">Accès complet</button>';document.body.prepend(d)}essaiVue();if(ESSAI!=null&&!K().idLocal())essaiSuivre(null)});
  document.addEventListener('click',e=>{const x=e.target.closest&&e.target.closest('[data-essai],[data-essai-zero]');if(!x)return;if(x.dataset.essai===undefined)return zero();const n=x.dataset.essai==='fin'?null:+x.dataset.essai;if(n!==ESSAI)essayer(n)});
  K().surChange(essaiSuivre)}
window.OFFRE={rang:()=>R,fiche,ouvrir,fermer,accordIA,niveaux:NOMS};
if(!PERSO)brancher();
})();
