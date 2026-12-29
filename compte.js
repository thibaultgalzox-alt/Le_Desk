/* TRADY, comptes clients (Supabase) : connexion, pseudo, session. Le même fichier sert à l'appli de la racine et à l'édition des stores.
   window.COMPTE : actif · moi() · exiger(raison) · client() · jeton() · surChange(fn) · sortir()
   URL et CLE sont publiques par nature (clé sb_publishable_) : les droits sont tenus par les règles de la base (supabase/migrations). */
(function(){
const URL_='https://mhnzhilujuwkfosfahem.supabase.co',CLE='sb_publishable_qmj0nWX6GHd3HNcdFalzzg_lFQbwgKm';
const S=window.TRADY_COMPTE_ESSAI||{url:URL_,cle:CLE},ACTIF=!!S.url,MEM='trady-compte',C=window.TRADY_CFG||{pages:'appli-stores/pages'};
const COULEURS=['#2f5fb3','#1f8a3f','#a85f00','#7b4fb5','#b3265c','#0f7c7c','#c23b1e','#4a5a66'];
const esc=s=>String(s==null?'':s).replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const lire=()=>{try{return JSON.parse(localStorage.getItem(MEM)||'null')}catch(e){return null}};
const idLocal=()=>{const s=ACTIF&&lire();return(s&&s.user&&s.user.id)||''};
let cl=null,moi=null,suite=[],pret=null,quitte=false;
/* Double de la session dans IndexedDB (29 déc. 2026) : si le stockage principal est vidé sans que la personne se soit déconnectée (mise à jour forcée,
   nettoyage du navigateur), la connexion est remise en place au démarrage. Effacé seulement par « Se déconnecter ». */
const idb=(m,v)=>new Promise(ok=>{try{const o=indexedDB.open('trady-sauv',1);o.onupgradeneeded=()=>o.result.createObjectStore('kv');o.onerror=()=>ok(null);
  o.onsuccess=()=>{const d=o.result,t=d.transaction('kv',m==='get'?'readonly':'readwrite'),st=t.objectStore('kv'),r=m==='get'?st.get('session'):m==='del'?st.delete('session'):st.put(v,'session');r.onsuccess=()=>{ok(r.result===undefined?null:r.result);d.close()};r.onerror=()=>{ok(null);d.close()}}}catch(e){ok(null)}});
/* La session passe avant tout le reste : si le stockage est plein on libère les copies de documents, et toute erreur est notée (Réglages > Compte). */
const stockage={getItem:k=>{try{return localStorage.getItem(k)}catch(e){return null}},
  setItem:(k,v)=>{try{localStorage.setItem(k,v)}catch(e){window.DESK_STO&&DESK_STO.noter(e);try{window.DESK_STO&&DESK_STO.liberer(String(v).length*2+400000);localStorage.setItem(k,v)}catch(e2){window.DESK_STO&&DESK_STO.noter(e2)}}if(k===MEM)setTimeout(sauver,0)},
  removeItem:k=>{try{localStorage.removeItem(k)}catch(e){}}};
const sauver=()=>{try{const sess=localStorage.getItem(MEM);if(sess&&idLocal())idb('put',{session:sess,profil:localStorage.getItem('trady-profil')||''})}catch(e){}};
/* le module Supabase (environ 60 ko compressés) n'est chargé que pour une personne connectée, ou quand la connexion s'ouvre */
function client(){if(!ACTIF)return Promise.reject(new Error('comptes non branchés'));
  return cl=cl||new Promise((ok,ko)=>{const s=document.createElement('script');s.src='supabase.js'+(C.build?'?v='+C.build:'');s.onload=()=>{try{
      const c=supabase.createClient(S.url,S.cle,{auth:{storageKey:MEM,storage:stockage,persistSession:true,autoRefreshToken:true,detectSessionInUrl:false,flowType:'pkce'}});
      c.auth.onAuthStateChange((ev,se)=>{if(se&&ev!=='SIGNED_OUT')setTimeout(sauver,50);if(ev==='SIGNED_OUT'&&moi){moi=null;dire()}});ok(c)}catch(e){ko(e)}};
    s.onerror=()=>{cl=null;ko(new Error('Pas de connexion internet.'))};document.head.appendChild(s)})}
const dire=()=>{regler();suite.forEach(f=>{try{f(moi)}catch(e){}})};
const garderProfil=()=>{try{moi?localStorage.setItem('trady-profil',JSON.stringify(moi)):localStorage.removeItem('trady-profil')}catch(e){}};
async function charger(){const c=await client(),{data}=await c.auth.getSession(),u=data.session&&data.session.user;if(!u){moi=null;garderProfil();return null}
  const r=await c.from('profils').select('pseudo,couleur').eq('id',u.id).maybeSingle();if(r.error)throw r.error;
  moi={id:u.id,email:u.email,pseudo:r.data?r.data.pseudo:'',couleur:r.data?r.data.couleur:0};garderProfil();return moi}
async function jeton(){if(!idLocal())return'';try{const{data}=await(await client()).auth.getSession();return data.session?data.session.access_token:''}catch(e){return''}}
/* le serveur a refusé le jeton : on le renouvelle une fois ; '' si la session est finie */
async function renouveler(){try{const{data}=await(await client()).auth.refreshSession();if(data.session)return data.session.access_token}catch(e){return''}return''}

/* ---------- Google ----------
   Google refuse de s'ouvrir dans la vue web d'une appli : sur Android, la page s'ouvre dans le navigateur, puis revient par l'adresse
   de l'appli (identifiant://connexion). Le code reçu ne sert qu'à l'appareil qui l'a demandé (PKCE).
   Le bouton n'apparaît que si Google est activé dans Supabase. Pas sur l'appli iPhone : Apple (règle 4.8) y exige aussi « Se connecter avec Apple ». */
const CAP=()=>{const c=window.Capacitor;return c&&c.isNativePlatform&&c.isNativePlatform()?c:null};
const appPlug=()=>(CAP()&&((window.NATIF_API||{}).App||(CAP().isPluginAvailable('App')&&CAP().Plugins.App)))||null;
const APK='https://github.com/thibaultgalzox-alt/le_desk/releases/download/appli-v7/le-desk.apk';   // ancienne coquille sans le greffon App : le bouton propose la mise à jour
let google=false;
const voirGoogle=async()=>{if(CAP()&&CAP().getPlatform()==='ios')return;try{const r=await fetch(S.url+'/auth/v1/settings',{headers:{apikey:S.cle}}),j=await r.json();google=!!(j.external&&j.external.google)}catch(e){}};
async function parGoogle(){const c=await client(),A=appPlug(),retourA=A&&window.NATIF_API?(await A.getInfo()).id+'://connexion':location.origin+location.pathname;   // TRADY personnel : Google revient sur la page web, qui rouvre l'appli (ecranRetour)
  const{data,error}=await c.auth.signInWithOAuth({provider:'google',options:{redirectTo:retourA,skipBrowserRedirect:true,queryParams:{prompt:'select_account'}}});if(error)throw error;
  try{localStorage.setItem('trady-cnx',String(Date.now()))}catch(e){}if(A)window.open(data.url,'_blank');else location.href=data.url}
const enAttente=()=>{try{return!!localStorage.getItem(MEM+'-code-verifier')&&Date.now()-localStorage.getItem('trady-cnx')<9e5}catch(e){return false}};
/* La connexion est partie de l'appli Android et Google revient dans le navigateur. Chrome refuse parfois de rouvrir une appli sans un appui et reste figé sur
   la page de Google (29 déc. 2026) : on arrive donc sur cette page, qui essaie seule et propose un bouton. Le code ne sert qu'à l'appli qui l'a demandé (PKCE). */
function ecranRetour(q){const v=new URLSearchParams();['code','error'].forEach(k=>{if(q.get(k))v.set(k,q.get(k))});const u='io.github.thibaultgalzox.ledesk://connexion?'+v,b=document.createElement('div');b.id='cp';b.setAttribute('role','dialog');b.setAttribute('aria-modal','true');
  b.innerHTML='<div class="cp-b"><div class="cp-h"><h2>'+(q.get('code')?'Connexion réussie':'Connexion interrompue')+'</h2></div><p>'+(q.get('code')?'Il reste à revenir dans l\'appli pour la terminer.':'Reviens dans l\'appli pour réessayer.')+'</p><a class="cp-go" style="display:grid;place-items:center;text-decoration:none" href="'+esc(u)+'">Revenir dans TRADY</a><button type="button" class="cp-n" data-cp="ici">Rester dans le navigateur</button></div>';
  document.body.appendChild(b);document.body.style.overflow='hidden';b.querySelector('[data-cp=ici]').onclick=e=>{e.stopPropagation();b.remove();document.body.style.overflow=''};location.href=u}
async function finirGoogle(q){if(!enAttente()){if(!CAP()&&!window.TRADY_CFG&&/Android/.test(navigator.userAgent))return ecranRetour(q);if(!CAP()||idLocal())return}   // déjà connecté : retour déjà traité
  try{localStorage.removeItem('trady-cnx')}catch(e){}
  try{if(!q.get('code'))throw new Error(q.get('error')==='access_denied'?'annule':'google');const{error}=await(await client()).auth.exchangeCodeForSession(q.get('code'));if(error)throw error;await entre()}
  catch(e){if(!document.getElementById('cp'))ouvrir('entrer');mess(e.message==='annule'?'Connexion avec Google annulée.':'La connexion avec Google n\'a pas abouti. Réessaie.')}}
const G='<svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true"><path fill="#4285F4" d="M22.6 12.2c0-.8-.1-1.5-.2-2.2H12v4.3h6c-.3 1.4-1.1 2.6-2.3 3.4v2.8h3.7c2.1-2 3.2-4.9 3.2-8.3z"/><path fill="#34A853" d="M12 23c3 0 5.6-1 7.4-2.7l-3.7-2.8c-1 .7-2.3 1.1-3.7 1.1-2.9 0-5.3-1.9-6.2-4.5H2v2.9C3.9 20.5 7.7 23 12 23z"/><path fill="#FBBC05" d="M5.8 14.1c-.2-.7-.3-1.4-.3-2.1s.1-1.4.3-2.1V7H2c-.7 1.5-1.2 3.2-1.2 5s.4 3.5 1.2 5l3.8-2.9z"/><path fill="#EA4335" d="M12 5.4c1.6 0 3.1.6 4.2 1.6l3.2-3.2C17.5 2.1 15 1 12 1 7.7 1 3.9 3.5 2 7l3.8 2.9c.9-2.6 3.3-4.5 6.2-4.5z"/></svg>';
const btnGoogle=()=>google?'<button type="button" class="cp-g" data-cp="google">'+G+'Continuer avec Google</button><p class="cp-ou"><span>ou</span></p>':'';

/* ---------- écran de connexion ---------- */
const FR=[[/invalid login credentials/i,'E-mail ou mot de passe incorrect.'],[/already registered|already been registered/i,'Un compte existe déjà avec cet e-mail. Connecte-toi.'],[/not confirmed/i,'Ton e-mail n\'est pas encore confirmé.'],[/rate limit|too many|only request this/i,'Trop d\'essais d\'affilée. Attends quelques minutes.'],[/password.*(least|short|weak|characters)|weak_password/i,'Choisis un mot de passe plus long, d\'au moins 8 caractères.'],[/expired|invalid.*(otp|token)/i,'Ce code n\'est plus valable. Demandes-en un nouveau.'],[/not authorized|sending/i,'L\'e-mail n\'a pas pu partir. Réessaie plus tard.'],[/valid.*email|email.*invalid/i,'Cette adresse e-mail n\'est pas valable.'],[/different from the old/i,'Choisis un mot de passe différent de l\'ancien.'],[/pseudo_unique|duplicate/i,'Ce pseudo est déjà pris.'],[/pseudo_reserve/i,'Ce pseudo est réservé. Choisis-en un autre.'],[/fetch|network|internet/i,'Pas de connexion internet.']];
const enFr=e=>{const m=String((e&&(e.message||e.code))||e);return(FR.find(x=>x[0].test(m))||[0,'Une erreur est survenue. Réessaie dans un instant.'])[1]};
let etape='creer',mail='',raison='',fini=null,sans=false,occupe=false,couleur=0,retour=false;
const FL='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M19 12H5M11 6l-6 6 6 6"/></svg>';
const champ=(n,t,l,x)=>'<label class="cp-c"><span>'+l+'</span><input name="'+n+'" type="'+t+'" required '+(x||'')+'></label>';
const MDP=(n,a)=>champ('mdp','password',n,'minlength="8" autocomplete="'+a+'"')+'<label class="cp-v"><input type="checkbox" data-cpvoir> Afficher le mot de passe</label>';
const VUES={
 creer:()=>['Créer un compte',onglets()+btnGoogle()+champ('mail','email','E-mail','autocomplete="email" inputmode="email" value="'+esc(mail)+'"')+MDP('Mot de passe, 8 caractères ou plus','new-password'),'Créer mon compte','<p class="cp-l">En créant un compte, tu confirmes avoir 15 ans ou plus et tu acceptes les <a href="'+C.pages+'/conditions.html" target="_blank" rel="noopener">conditions</a> et la <a href="'+C.pages+'/confidentialite.html" target="_blank" rel="noopener">confidentialité</a>.</p>'],
 entrer:()=>['Se connecter',onglets()+btnGoogle()+champ('mail','email','E-mail','autocomplete="email" inputmode="email" value="'+esc(mail)+'"')+MDP('Mot de passe','current-password'),'Me connecter','<button type="button" class="cp-n" data-cp="oubli">Mot de passe oublié</button>'],
 oubli:()=>['Mot de passe oublié','<p class="cp-t">Tu vas recevoir un code par e-mail pour choisir un nouveau mot de passe.</p>'+champ('mail','email','E-mail','autocomplete="email" inputmode="email" value="'+esc(mail)+'"'),'Recevoir un code',''],
 confirmer:()=>['Confirme ton e-mail','<p class="cp-t">Un code vient de partir vers '+esc(mail)+'. Regarde aussi dans les indésirables.</p>'+champ('code','text','Code reçu','inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}"'),'Valider','<button type="button" class="cp-n" data-cp="renvoyer">Renvoyer le code</button>'],
 nouveau:()=>['Nouveau mot de passe','<p class="cp-t">Un code vient de partir vers '+esc(mail)+'.</p>'+champ('code','text','Code reçu','inputmode="numeric" autocomplete="one-time-code" pattern="[0-9]{6,10}"')+MDP('Nouveau mot de passe','new-password'),'Enregistrer',''],
 pseudo:()=>[moi&&moi.pseudo?'Mon profil':'Choisis ton pseudo','<div class="cp-ap">'+pastille({pseudo:(moi&&moi.pseudo)||'?',couleur},64)+'</div><div class="cp-cs" role="group" aria-label="Couleur">'+COULEURS.map((c,i)=>'<button type="button" data-cpc="'+i+'" aria-label="Couleur '+(i+1)+'" aria-pressed="'+(i===couleur)+'" style="background:'+c+'"></button>').join('')+'</div>'+champ('pseudo','text','Pseudo visible par les autres','minlength="3" maxlength="20" pattern="[A-Za-z0-9_.]{3,20}" autocapitalize="off" autocomplete="off" spellcheck="false" value="'+esc(moi&&moi.pseudo||'')+'"')+'<p class="cp-l">De 3 à 20 lettres sans accent, chiffres, points ou tirets bas.</p>','Enregistrer','']};
const onglets=()=>'<div class="cp-s" role="group" aria-label="Compte"><button type="button" data-cp="creer" aria-pressed="'+(etape==='creer')+'">Nouveau</button><button type="button" data-cp="entrer" aria-pressed="'+(etape==='entrer')+'">Déjà inscrit</button></div>';
const pastille=(m,t)=>'<span class="cp-p" style="background:'+COULEURS[(m&&m.couleur)||0]+';width:'+(t||36)+'px;height:'+(t||36)+'px;font-size:'+Math.round((t||36)*.45)+'px" aria-hidden="true">'+esc(((m&&m.pseudo)||'?').charAt(0).toUpperCase())+'</span>';
function dessiner(msg){let b=document.getElementById('cp');if(!b){b=document.createElement('div');b.id='cp';b.setAttribute('data-noswipe','');b.setAttribute('role','dialog');b.setAttribute('aria-modal','true');document.body.appendChild(b);document.body.style.overflow='hidden'}
  const[t,corps,bouton,bas]=VUES[etape]();b.setAttribute('aria-label',t);
  b.innerHTML='<form class="cp-b"><div class="cp-h"><button type="button" class="cp-x" data-cp="fermer" aria-label="Retour">'+FL+'</button><h2>'+t+'</h2></div>'+(raison&&(etape==='creer'||etape==='entrer')?'<p class="cp-r">'+esc(raison)+'</p>':'')+corps
   +'<p class="cp-m" aria-live="polite">'+esc(msg||'')+'</p><button type="submit" class="cp-go">'+bouton+'</button>'+bas+(sans&&(etape==='creer'||etape==='entrer')?'<button type="button" class="cp-n" data-cp="sans">Continuer sans compte</button>':'')+'</form>'}
const mess=t=>{const m=document.querySelector('#cp .cp-m');if(m)m.textContent=t};
function ouvrir(e,r,o){if(!ACTIF)return Promise.resolve(null);if(fini)clore(null);etape=e;raison=r||'';sans=!!(o&&o.sans);couleur=moi?moi.couleur:Math.floor(Math.random()*8);
  if(!(window.NATIF_API||{}).natif&&!retour){retour=true;history.pushState({cp:1},'',location.href)}dessiner();client().catch(()=>{});if(!google)voirGoogle().then(()=>{if(google&&document.getElementById('cp')&&(etape==='creer'||etape==='entrer')&&!document.querySelector('#cp [name=mdp]').value)dessiner()});return new Promise(ok=>fini=ok)}
function clore(v,parRetour){const b=document.getElementById('cp');if(b){b.remove();if(!document.getElementById('of'))document.body.style.overflow=''}const f=fini;fini=null;if(retour){retour=false;if(!parRetour)history.back()}if(f)f(v)}
addEventListener('popstate',e=>{if(retour&&document.getElementById('cp')){e.stopImmediatePropagation();clore(moi&&moi.pseudo?moi:null,true)}},true);
/* connecté : le pseudo est demandé une fois, puis l'écran se ferme */
async function entre(){await charger();if(moi&&!moi.pseudo){etape='pseudo';return dessiner()}clore(moi);dire()}
const ETAPES={
 creer:async(c,f)=>{const{data,error}=await c.auth.signUp({email:mail=f.mail.value.trim(),password:f.mdp.value});if(error)throw error;
   if(data.session)return entre();if(data.user&&data.user.identities&&!data.user.identities.length){etape='entrer';return dessiner('Un compte existe déjà avec cet e-mail. Connecte-toi.')}etape='confirmer';dessiner()},
 entrer:async(c,f)=>{const{error}=await c.auth.signInWithPassword({email:mail=f.mail.value.trim(),password:f.mdp.value});if(error){if(/not confirmed/i.test(error.message)){await c.auth.resend({type:'signup',email:mail});etape='confirmer';return dessiner()}throw error}return entre()},
 oubli:async(c,f)=>{const{error}=await c.auth.resetPasswordForEmail(mail=f.mail.value.trim());if(error)throw error;etape='nouveau';dessiner()},
 confirmer:async(c,f)=>{const{error}=await c.auth.verifyOtp({email:mail,token:f.code.value.trim(),type:'signup'});if(error)throw error;return entre()},
 nouveau:async(c,f)=>{const v=await c.auth.getSession();if(!v.data.session){const{error}=await c.auth.verifyOtp({email:mail,token:f.code.value.trim(),type:'recovery'});if(error)throw error}const r=await c.auth.updateUser({password:f.mdp.value});if(r.error)throw r.error;return entre()},
 pseudo:async(c,f)=>{const p=f.pseudo.value.trim(),r=moi.pseudo?await c.from('profils').update({pseudo:p,couleur}).eq('id',moi.id):await c.from('profils').insert({id:moi.id,pseudo:p,couleur});if(r.error)throw r.error;moi={...moi,pseudo:p,couleur};garderProfil();clore(moi);dire()}};
document.addEventListener('submit',async e=>{if(!e.target.closest('#cp'))return;e.preventDefault();e.stopImmediatePropagation();if(occupe)return;occupe=true;const f=e.target.elements,b=e.target.querySelector('.cp-go');b.disabled=true;mess('');
  try{await ETAPES[etape](await client(),f)}catch(x){mess(enFr(x))}occupe=false;const g=document.querySelector('#cp .cp-go');if(g)g.disabled=false},true);
document.addEventListener('change',e=>{if(e.target.matches('#cp [data-cpvoir]'))document.querySelector('#cp [name=mdp]').type=e.target.checked?'text':'password'});
document.addEventListener('input',e=>{if(e.target.matches('#cp [name=pseudo]'))document.querySelector('#cp .cp-p').textContent=(e.target.value.charAt(0)||'?').toUpperCase()});
document.addEventListener('click',async e=>{const T=e.target;if(!T.closest)return;let x;
  if(x=T.closest('#cp [data-cpc]')){couleur=+x.dataset.cpc;document.querySelectorAll('#cp [data-cpc]').forEach(b=>b.setAttribute('aria-pressed',b===x));document.querySelector('#cp .cp-p').style.background=COULEURS[couleur];return}
  if(!(x=T.closest('[data-cp]')))return;const a=x.dataset.cp,f=document.querySelector('#cp [name=mail]');if(f&&f.value)mail=f.value.trim();
  if(a==='fermer'){if(etape==='oubli'||etape==='nouveau'||etape==='confirmer'){etape='entrer';return dessiner()}return clore(moi&&moi.pseudo?moi:null)}
  if(a==='sans')return clore('sans');
  if(a==='google'){if(CAP()&&!appPlug()){const m=document.querySelector('#cp .cp-m');if(m)m.innerHTML='Ton appli Android est une ancienne version, sans la connexion Google. <a href="'+APK+'">Télécharger la version 1.7</a>';return}x.disabled=true;try{await parGoogle()}catch(z){mess(enFr(z))}x.disabled=false;return}
  if(a==='renvoyer'){try{const{error}=await(await client()).auth.resend({type:'signup',email:mail});mess(error?enFr(error):'Un nouveau code est parti.')}catch(z){mess(enFr(z))}return}
  if(a==='ouvrir')return ouvrir('creer');if(a==='profil')return ouvrir('pseudo');
  if(a==='sortir')return sortir();
  if(a==='effacer'){if(!x.dataset.sur){x.dataset.sur=1;x.textContent='Oui, supprimer mon compte';const m=x.closest('[data-compte]').querySelector('.cp-st');m.textContent='Ton profil sera effacé pour toujours. Tes messages resteront, signés « Ancien membre ». Un abonnement en cours s\'arrête à part, dans les abonnements de ton store.';return}
    x.disabled=true;try{const c=await client(),r=await c.rpc('supprimer_mon_compte');if(r.error)throw r.error;await sortir()}catch(z){x.disabled=false;x.closest('[data-compte]').querySelector('.cp-st').textContent=enFr(z)}return}
  if(VUES[a]&&x.closest('#cp')){etape=a;dessiner()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape'&&document.getElementById('cp'))clore(moi&&moi.pseudo?moi:null)});
async function sortir(){quitte=true;idb('del');try{await(await client()).auth.signOut({scope:'local'})}catch(e){}try{localStorage.removeItem(MEM)}catch(e){}if(moi||idLocal()){moi=null;dire()}garderProfil();regler()}
async function exiger(r,o){if(!ACTIF)return null;await pret;if(moi&&moi.pseudo)return moi;return ouvrir(moi?'pseudo':'creer',r,o)}

/* ---------- Réglages : remplit chaque <div data-compte> ---------- */
function etat(){try{const S=window.DESK_STO,e=S&&S.erreur();return'<p class="small muted" style="margin:6px 2px 0">Session '+(idLocal()?'trouvée':'absente')+' · stockage '+(S?(S.taille()/1048576).toFixed(1)+' Mo':'?')+' · '+(e?'dernière erreur : '+esc(e.m)+' à '+new Date(e.t).toTimeString().slice(0,5):'aucune erreur')+'</p>'}catch(x){return''}}
function regler(){document.querySelectorAll('[data-compte]').forEach(d=>{if(!ACTIF){d.innerHTML='';return}
  d.innerHTML='<p class="rg-h">Compte</p><div class="rg-card">'+(moi
   ?'<div class="rg-row">'+pastille(moi,44)+'<div class="rg-tx"><b class="rg-t">'+esc(moi.pseudo||'Pseudo à choisir')+'</b><span class="rg-s">'+esc(moi.email)+'</span></div><button type="button" class="ghost" data-cp="profil">Modifier</button></div><div class="rg-row" style="gap:8px;flex-wrap:wrap"><button type="button" class="ghost" data-cp="sortir">Me déconnecter</button><button type="button" class="ghost" data-cp="effacer">Supprimer mon compte</button><span class="rg-s cp-st" aria-live="polite"></span></div>'
   :'<div class="rg-row"><div class="rg-tx"><b class="rg-t">Pas encore connecté</b><span class="rg-s">Ton compte garde ton abonnement et te permet de discuter.</span></div><button type="button" data-cp="ouvrir">Me connecter</button></div>')+'</div>'+etat()})}
if(idLocal()){try{moi=JSON.parse(localStorage.getItem('trady-profil')||'null')}catch(e){}if(moi&&moi.id!==idLocal())moi=null}
pret=idLocal()?charger().then(()=>{dire();sauver()},()=>{}):(ACTIF?idb('get').then(b=>{if(!b||!b.session||idLocal())return;
  try{localStorage.setItem(MEM,b.session);if(b.profil)localStorage.setItem('trady-profil',b.profil);moi=b.profil?JSON.parse(b.profil):null}catch(e){return}
  return charger().then(()=>{dire();if(!idLocal())idb('del')},()=>{if(!idLocal())idb('del')})}):Promise.resolve());
if(document.readyState==='loading')document.addEventListener('DOMContentLoaded',regler);else regler();
if(ACTIF){const q=new URLSearchParams(location.search);if(q.get('code')||q.get('error')){history.replaceState(null,'',location.pathname+location.hash);const f=()=>finirGoogle(q);document.readyState==='loading'?document.addEventListener('DOMContentLoaded',f):f()}
  const brancher=()=>{const A=appPlug();if(A)A.addListener('appUrlOpen',e=>{const u=new URL(e.url);if(/connexion/.test(u.host+u.pathname))finirGoogle(u.searchParams)});
    if(A&&!window.NATIF_API)A.addListener('backButton',({canGoBack})=>{canGoBack?history.back():A.exitApp()})};   // appli personnelle : le bouton Retour quitte depuis l'Accueil
document.readyState==='loading'?document.addEventListener('DOMContentLoaded',brancher):brancher()}
window.COMPTE={actif:ACTIF,_stockage:stockage,pret:()=>pret||Promise.resolve(),moi:()=>moi,idLocal,exiger,client,jeton,renouveler,sortir,pastille,ouvert:()=>!!document.getElementById('cp'),fermer:()=>document.getElementById('cp')?(clore(moi&&moi.pseudo?moi:null),true):false,surChange:f=>{suite.push(f)}};
})();
