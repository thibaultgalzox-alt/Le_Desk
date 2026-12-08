/* Le Desk, moteur de l'onglet Apprendre.
   Chargé après lib-1 à lib-4 et AVANT le script principal d'index.html. Les fonctions utilisent au moment de l'appel
   les globales du script principal : learn, learnSave, LEIT, addDays, TODAY, esc, $, rtMark, seedRand, isWeekday, renderNotions.
   Rien n'est exécuté au chargement sauf la préparation des données : apInit() est appelé par le script principal.
   Assistant flottant : répond dans la barre grâce au serveur Cloudflare (/ia : Gemini gratuit, Groq gratuit en secours, jamais d'API payante) ;
   le lien « Ouvrir dans Claude » (abonnement) reste en option. Les cartes d'Apprendre ouvrent toujours l'appli Claude. */
(function(){
const P=APPL.P,F=APPL.F,NIV=APPL.NIV;
const byId={},byT={};F.forEach(f=>{byId[f.id]=f;byT[f.t]=f});
const pc=id=>P.find(p=>p.id===id)||{t:'',c:'#888'};
const GOAL=40;
const RANGS=[[0,'Novice'],[150,'Apprenti'],[500,'Initié'],[1200,'Analyste junior'],[2500,'Analyste'],[4500,'Analyste senior'],[7500,'Gérant'],[12000,'Stratège']];
const nf=(v,d)=>Number(v).toLocaleString('fr-FR',{minimumFractionDigits:0,maximumFractionDigits:d==null?2:d});
const pl=(n,s,p)=>n+' '+(n>1?(p||s+'s'):s);
/* globales du script principal (dans un bloc, donc passées par apInit) */
let learn,learnSave,LEIT,addDays,TODAY,esc,$,rtMark,seedRand,isWeekday,srvUrl,md;

/* ---------- ordre de la notion du jour : niveau 1 de tous les parcours en alternance, puis niveau 2, puis 3 ---------- */
window.apOrder=function(){const out=[];for(const n of [1,2,3]){const cols=P.map(p=>F.filter(f=>f.p===p.id&&f.n===n));let k=0,left=true;while(left){left=false;for(const c of cols)if(c[k]){out.push(c[k]);left=true}k++}}
  return out.map(f=>Object.assign({g:pc(f.p).t},f))};

/* ---------- état ---------- */
function st(){learn.hist=learn.hist||{};learn.err=learn.err||{};learn.exam=learn.exam||{};return learn}
function addXp(n){st();learn.hist[TODAY]=(learn.hist[TODAY]||0)+n}
function xpTotal(){return Object.values(st().hist).reduce((a,b)=>a+(+b||0),0)}
function rang(x){let i=0;while(i+1<RANGS.length&&x>=RANGS[i+1][0])i++;const cur=RANGS[i],nx=RANGS[i+1];return{nom:cur[1],min:cur[0],next:nx?nx[0]:null,nextNom:nx?nx[1]:null,pct:nx?Math.round(100*(x-cur[0])/(nx[0]-cur[0])):100}}
function streak(){const H=st().hist;let n=0,d=(H[TODAY]>0)?TODAY:addDays(TODAY,-1);for(let k=0;k<500;k++){if(H[d]>0)n++;else if(isWeekday(d))break;d=addDays(d,-1)}return n}
function carte(f){return learn.cartes[f.t]}
function etat(f){const c=carte(f);if(!c)return{k:'new',txt:'nouvelle'};if(c.b>=4)return{k:'ok',txt:'acquise'};return{k:'wip',txt:'boîte '+c.b+' sur 6'}}
function dus(){return F.filter(f=>{const c=carte(f);return c&&c.next<=TODAY})}
function faibles(){const E=st().err;return F.filter(f=>{const e=E[f.t];if(!e||!e.n)return false;const c=carte(f);return!c||c.b<=2}).sort((a,b)=>{const ea=E[a.t],eb=E[b.t];return(eb.d||'').localeCompare(ea.d||'')||eb.n-ea.n})}
function leitner(f,ok){const C=learn.cartes,prev=C[f.t],c=prev||{b:0,vu:0,ok:0};
  if(prev&&c.der===TODAY){if(!ok&&c.b>1){c.b=1;c.next=addDays(TODAY,1)}return c}   // déjà compté aujourd'hui : une erreur fait quand même redescendre
  c.b=ok?Math.min((c.b||0)+1,6):1;c.next=addDays(TODAY,LEIT[c.b]);c.vu=(c.vu||0)+1;c.ok=(c.ok||0)+(ok?1:0);c.der=TODAY;C[f.t]=c;if(!prev)addXp(20);return c}
/* une réponse à une question rédigée (fiche, révision, examen, notion du jour) */
function record(f,qi,rep,ok){st();addXp(ok?10:2);const q=f.q[qi];
  if(!ok){const e=learn.err[f.t]=learn.err[f.t]||{n:0,l:[]};e.n++;e.d=TODAY;e.l=[{q:q[0],r:rep,b:q[1][0],d:TODAY}].concat((e.l||[]).filter(x=>x.q!==q[0])).slice(0,4)}}
window.apRecord=function(t,qi,rep,ok){const f=byT[t];if(f){record(f,qi,rep,ok);apRefresh()}};
window.apFiche=t=>byT[t];

/* ---------- questions ---------- */
function shuffle(a,R){for(let k=a.length-1;k>0;k--){const j=Math.floor(R()*(k+1));[a[k],a[j]]=[a[j],a[k]]}return a}
function qItem(f,qi,R){const q=f.q[qi];const ch=shuffle(q[1].slice(),R);return{kind:'q',f,qi,q:q[0],ch,ok:ch.indexOf(q[1][0]),x:q[2]}}
/* notion du jour : 2 des 3 questions, choisies selon la date */
window.apNotionQuiz=function(t){const f=byT[t];if(!f)return[];const R=seedRand(TODAY+'|'+t);const idx=shuffle([0,1,2].slice(0,f.q.length),R).slice(0,2);return idx.map(i=>qItem(f,i,R))};

/* ---------- exercices chiffrés (nombres tirés au hasard, réponse calculée) ---------- */
const rnd=(R,a,b,s)=>{s=s||1;return+(a+Math.floor(R()*(Math.round((b-a)/s)+1))*s).toFixed(4)};
const EXOS=[
 R=>{const p=rnd(R,20,300),e=rnd(R,1,12,0.5);return{f:'per',q:`Une action cote ${nf(p)} $ et son BPA attendu sur 12 mois est de ${nf(e)} $. Quel est son PER forward ?`,a:p/e,d:1,u:'',w:[e/p*100,p*e/10],x:`PER = cours / BPA = ${nf(p)} / ${nf(e)} = ${nf(p/e,1)}.`}},
 R=>{const p=rnd(R,15,150),dv=rnd(R,0.5,6,0.1);return{f:'dividende',q:`Cours ${nf(p)} €, dividende annuel ${nf(dv)} €. Rendement du dividende ?`,a:dv/p*100,d:2,u:' %',w:[p/dv,dv/p*10],x:`Rendement = dividende / cours = ${nf(dv)} / ${nf(p)} = ${nf(dv/p*100,2)} %.`}},
 R=>{const ca=rnd(R,200,5000,10),m=rnd(R,5,45),ro=Math.round(ca*m/100);return{f:'margebrute',q:`Chiffre d'affaires ${nf(ca)} M€, résultat opérationnel ${nf(ro)} M€. Marge opérationnelle ?`,a:ro/ca*100,d:1,u:' %',w:[ca/ro,ro/ca*1000/10*1.5],x:`Marge = ${nf(ro)} / ${nf(ca)} = ${nf(ro/ca*100,1)} %.`}},
 R=>{const cap=rnd(R,20,400,5),dn=rnd(R,-10,60,5),eb=rnd(R,2,30);return{f:'ev',q:`Capitalisation ${nf(cap)} Md$, dette nette ${nf(dn)} Md$, EBITDA ${nf(eb)} Md$. EV/EBITDA ?`,a:(cap+dn)/eb,d:1,u:'',w:[cap/eb,(cap-dn)/eb],x:`EV = ${nf(cap)} + ${nf(dn)} = ${nf(cap+dn)} Md$ ; EV/EBITDA = ${nf(cap+dn)} / ${nf(eb)} = ${nf((cap+dn)/eb,1)}.${dn<0?' Une dette nette négative (trésorerie nette) réduit l\'EV.':''}`}},
 R=>{const at=rnd(R,0.5,6,0.05),pu=+(at*(1+rnd(R,-15,25)/100)).toFixed(2);return{f:'surprise',q:`BPA attendu ${nf(at)} $, BPA publié ${nf(pu)} $. Surprise en % ?`,a:(pu-at)/at*100,d:1,u:' %',w:[(pu-at)/pu*100,(pu-at)*100],x:`(${nf(pu)} - ${nf(at)}) / ${nf(at)} = ${nf((pu-at)/at*100,1)} %. On divise par l'attendu, pas par le publié.`}},
 R=>{const L=rnd(R,10,70,5);return{f:'drawdown',q:`Un portefeuille perd ${L} %. Quelle hausse faut-il ensuite pour revenir au point de départ ?`,a:L/(100-L)*100,d:1,u:' %',w:[L,L*1.5],x:`Il reste ${100-L} sur 100. Pour revenir à 100 : 100 / ${100-L} - 1 = ${nf(L/(100-L)*100,1)} %.`}},
 R=>{const c=rnd(R,1000,20000,1000),r=rnd(R,3,10),n=rnd(R,5,30,5);const a=c*Math.pow(1+r/100,n);return{f:'rendtotal',q:`${nf(c)} € placés à ${r} % par an, intérêts réinvestis, pendant ${n} ans. Capital final ?`,a,d:0,u:' €',w:[c*(1+r*n/100),c*Math.pow(1+r/100,n-5)],x:`${nf(c)} × 1,${String(r).padStart(2,'0')}^${n} = ${nf(a,0)} €. Sans réinvestir les intérêts, on n'aurait que ${nf(c*(1+r*n/100),0)} €.`}},
 R=>{const D=rnd(R,2,18),dy=rnd(R,0.25,1.5,0.25)*(R()<0.6?1:-1);return{f:'duration',q:`Une obligation a une duration de ${D}. Les taux ${dy>0?'montent':'baissent'} de ${nf(Math.abs(dy))} point. Variation approximative de son prix ?`,a:-D*dy,d:2,u:' %',w:[D*dy,-dy],x:`Variation ≈ - duration × variation des taux = - ${D} × ${nf(dy)} = ${nf(-D*dy,2)} %. Prix et taux bougent en sens inverse.`}},
 R=>{const K=rnd(R,80,140,5),pr=rnd(R,1,10,0.5),S=rnd(R,60,170,5);const a=(Math.max(S-K,0)-pr)*100;return{f:'call',q:`Tu achètes 1 contrat de call (100 actions), prix d'exercice ${K} $, prime ${nf(pr)} $. À l'échéance, l'action vaut ${S} $. Résultat du contrat ?`,a,d:0,u:' $',w:[(S-K)*100,Math.max(S-K,0)*100,(Math.max(S-K,0)-pr)],x:`Valeur à l'échéance : max(${S} - ${K}, 0) = ${Math.max(S-K,0)} $ par action. Moins la prime ${nf(pr)} $, fois 100 actions : ${nf(a,0)} $.${S<=K?' Le call expire sans valeur : la perte est la prime.':''}`}},
 R=>{const K=rnd(R,60,120,5),pr=rnd(R,1,8,0.5),S=rnd(R,40,140,5);const a=(Math.max(K-S,0)-pr)*100;return{f:'put',q:`1 contrat de put (100 actions), prix d'exercice ${K} $, prime ${nf(pr)} $. À l'échéance, l'action vaut ${S} $. Résultat du contrat ?`,a,d:0,u:' $',w:[(K-S)*100,Math.max(K-S,0)*100,(S-K-pr)*100],x:`Valeur : max(${K} - ${S}, 0) = ${Math.max(K-S,0)} $ par action, moins ${nf(pr)} $ de prime, fois 100 : ${nf(a,0)} $.`}},
 R=>{const c=rnd(R,5000,50000,1000),rk=rnd(R,0.5,2,0.5),e=rnd(R,20,200),sd=rnd(R,1,Math.max(2,Math.round(e*0.12)));const a=Math.floor(c*rk/100/sd);return{f:'taille',q:`Capital ${nf(c)} €, risque accepté ${nf(rk)} % par idée. Entrée à ${e} €, stop à ${e-sd} €. Combien d'actions au maximum ?`,a,d:0,u:' actions',w:[Math.floor(c*rk/100/e),Math.floor(c/e),Math.floor(c*rk/sd)],x:`Risque en euros : ${nf(c)} × ${nf(rk)} % = ${nf(c*rk/100)} €. Risque par action : ${sd} €. ${nf(c*rk/100)} / ${sd} = ${a} actions (arrondi en dessous).`}},
 R=>{const p=rnd(R,30,70,5),g=rnd(R,1,6,0.5),l=rnd(R,1,4,0.5);const a=p/100*g-(1-p/100)*l;return{f:'esperance',q:`Une méthode gagne ${p} % du temps en moyenne ${nf(g)} %, et perd le reste du temps en moyenne ${nf(l)} %. Espérance par trade (avant frais) ?`,a,d:2,u:' %',w:[p/100*g,p/100*g-l,g-l],x:`${p} % × ${nf(g)} - ${100-p} % × ${nf(l)} = ${nf(p/100*g,3)} - ${nf((1-p/100)*l,3)} = ${nf(a,2)} %.`}},
 R=>{const pu=rnd(R,-15,25),e0=rnd(R,1.02,1.18,0.01),e1=+(e0+rnd(R,-0.08,0.08,0.01)).toFixed(2);const a=((1+pu/100)*e0/e1-1)*100;return{f:'eurusd',q:`Une action américaine fait ${pu>0?'+':''}${pu} % en dollars. Pendant ce temps, l'EUR/USD passe de ${nf(e0)} à ${nf(e1)}. Performance en euros ?`,a,d:1,u:' %',w:[pu,pu+(e1/e0-1)*100],x:`En euros : (1 ${pu>=0?'+':'-'} ${Math.abs(pu)} %) × ${nf(e0)} / ${nf(e1)} - 1 = ${nf(a,1)} %. ${e1>e0?'L\'euro monte, donc chaque dollar vaut moins d\'euros : perte de change.':e1<e0?'L\'euro baisse, donc chaque dollar vaut plus d\'euros : gain de change.':'Change inchangé.'}`}},
 R=>{const g=rnd(R,500,20000,100);return{f:'fisc_cto',q:`Plus-value de ${nf(g)} € réalisée en 2026 sur un compte-titres, au prélèvement forfaitaire unique. Impôt total ?`,a:g*0.314,d:0,u:' €',w:[g*0.3,g*0.128,g*0.186],x:`31,4 % (12,8 % d'impôt sur le revenu + 18,6 % de prélèvements sociaux) × ${nf(g)} = ${nf(g*0.314,0)} €.`}},
 R=>{const V=rnd(R,10000,90000,5000),W=V+rnd(R,5000,60000,5000),X=rnd(R,2000,Math.min(30000,W),1000);const gain=X*(W-V)/W;return{f:'fisc_pea_tax',q:`PEA de plus de 5 ans : ${nf(V)} € versés, valeur ${nf(W)} €. Tu retires ${nf(X)} €. Prélèvements sociaux dus (18,6 %) ?`,a:gain*0.186,d:0,u:' €',w:[X*0.186,(W-V)*0.186,gain*0.314],x:`Part de gain dans le plan : (${nf(W)} - ${nf(V)}) / ${nf(W)} = ${nf((W-V)/W*100,1)} %. Gain contenu dans le retrait : ${nf(gain,0)} €. × 18,6 % = ${nf(gain*0.186,0)} €. Pas d'impôt sur le revenu après 5 ans.`}},
 R=>{const b=rnd(R,0.4,2,0.1),m=rnd(R,-8,8);if(!m)return null;return{f:'beta',q:`Un titre a un bêta de ${nf(b)}. Le marché fait ${m>0?'+':''}${m} %. Mouvement attendu du titre dû au seul marché ?`,a:b*m,d:1,u:' %',w:[m,m/b],x:`${nf(b)} × ${m} = ${nf(b*m,1)} %. Ce qui dépasse ce chiffre est propre au titre.`}},
 R=>{const mid=rnd(R,2,200,0.5),s=rnd(R,0.01,0.6,0.01)*mid/100;const bid=+(mid-s/2).toFixed(2),ask=+(mid+s/2).toFixed(2);if(ask<=bid)return null;const a=(ask-bid)/((ask+bid)/2)*100;return{f:'spread',q:`Meilleur acheteur ${nf(bid)} €, meilleur vendeur ${nf(ask)} €. Spread en % du prix milieu ?`,a,d:2,u:' %',w:[(ask-bid)*100,(ask-bid)/ask*1000],x:`(${nf(ask)} - ${nf(bid)}) / ${nf((ask+bid)/2,3)} = ${nf(a,2)} %. C'est le coût d'un aller-retour immédiat, avant frais.`}},
 R=>{const e=rnd(R,20,200),r=rnd(R,1,Math.max(2,Math.round(e*0.08))),k=rnd(R,-1,4,0.5);const x=e+k*r;return{f:'rr',q:`Entrée ${e} €, stop ${e-r} €, sortie à ${nf(x)} €. Résultat en multiple de R ?`,a:k,d:1,u:' R',w:[(x-e)/e*100,k*2,(x-e)],x:`R = ${e} - ${e-r} = ${r} €. Résultat : (${nf(x)} - ${e}) / ${r} = ${nf(k,1)} R.`}},
 R=>{const lv=rnd(R,2,10),dr=rnd(R,3,20);const a=-Math.min(100,lv*dr);return{f:'levier',q:`Position avec un levier de ${lv}. Le titre baisse de ${dr} %. Perte sur ton capital ?`,a,d:0,u:' %',w:[-dr,-dr/lv,-lv*dr/2],x:`${lv} × ${dr} % = ${lv*dr} %${lv*dr>=100?' : tout le capital est perdu (et au-delà sans appel de marge).':'.'}`}},
 R=>{const K=rnd(R,20,200,5),pr=rnd(R,0.5,12,0.5),call=R()<0.5;return{f:call?'call':'put',q:`${call?'Call':'Put'} acheté, prix d'exercice ${K} $, prime ${nf(pr)} $. Point mort à l'échéance ?`,a:call?K+pr:K-pr,d:2,u:' $',w:[call?K-pr:K+pr,K,call?K+pr*100:K-pr/2],x:`${call?'Call : prix d\'exercice + prime':'Put : prix d\'exercice - prime'} = ${nf(call?K+pr:K-pr)} $.`}},
 R=>{const rn=rnd(R,5,80),cp=rnd(R,50,600,10);return{f:'roe',q:`Résultat net ${rn} M€, capitaux propres ${cp} M€. ROE ?`,a:rn/cp*100,d:1,u:' %',w:[cp/rn,rn/cp*50],x:`${rn} / ${cp} = ${nf(rn/cp*100,1)} %.`}},
 R=>{const fcf=rnd(R,1,20,0.5),cap=rnd(R,20,600,10);return{f:'fcfyield',q:`Free cash flow ${nf(fcf)} Md$, capitalisation ${cap} Md$. FCF yield ?`,a:fcf/cap*100,d:2,u:' %',w:[cap/fcf,fcf/cap*10],x:`${nf(fcf)} / ${cap} = ${nf(fcf/cap*100,2)} %.`}},
 R=>{const sr=rnd(R,2,5,0.5),b=rnd(R,0.6,1.8,0.1),pr=rnd(R,4,6,0.5);const a=sr+b*pr;return{f:'wacc',q:`Taux sans risque ${nf(sr)} %, bêta ${nf(b)}, prime de risque du marché ${nf(pr)} %. Coût des fonds propres (MEDAF) ?`,a,d:1,u:' %',w:[sr+pr,b*(sr+pr),sr*b+pr],x:`${nf(sr)} + ${nf(b)} × ${nf(pr)} = ${nf(a,1)} %.`}}
];
function exoItem(R,want){for(let t=0;t<30;t++){const g=EXOS[want!=null?want:Math.floor(R()*EXOS.length)];const e=g(R);if(!e||!isFinite(e.a))continue;
    const f2=v=>nf(+v.toFixed(e.d),e.d)+e.u,good=f2(e.a);const seen=new Set([good]),ch=[good];
    for(const w of (e.w||[])){if(ch.length>=4)break;if(!isFinite(w))continue;const s=f2(w);if(!seen.has(s)){seen.add(s);ch.push(s)}}
    for(const k of [1.25,0.8,1.5,0.6,2,0.5,-1]){if(ch.length>=4)break;const s=f2(e.a*k+(e.a===0?k:0));if(!seen.has(s)){seen.add(s);ch.push(s)}}
    if(ch.length<3)continue;shuffle(ch,R);return{kind:'x',f:byId[e.f],q:e.q,ch,ok:ch.indexOf(good),x:e.x}}return null}

/* ---------- assistant : ouvre l'appli Claude (abonnement), sans API ---------- */
const AP_STYLE="Tu es mon tuteur en finance de marché. Réponds en français, sans tirets cadratins ni demi-cadratins. Je suis étudiant en master finance mais débutant en pratique : j'investis moi-même, souvent sur un horizon court (1 jour à 2 semaines), et je veux comprendre assez finement pour viser à battre le marché. Explique chaque terme technique en une phrase simple, avec un exemple chiffré. Si tu cites un chiffre de marché actuel, dis d'où il vient ou précise qu'il est illustratif. Pas de conseil d'achat ou de vente : explique les mécanismes et les scénarios.";
function apPrompt(o){const r=rang(xpTotal()),vus=Object.keys(learn.cartes).length;const fs=o.fiches||[];
  let t=AP_STYLE+'\n\nMon niveau dans l\'appli : rang « '+r.nom+' », '+pl(vus,'notion')+' travaillée'+(vus>1?'s':'')+' sur '+F.length+'.';
  for(const f of fs.slice(0,4))t+='\n\nNotion : '+f.t+' ('+pc(f.p).t+', niveau '+NIV[f.n]+').\nCe que dit ma fiche : '+f.s+' '+f.l+'\nExemple de ma fiche : '+f.e;
  const errs=o.errs||[];if(errs.length){t+='\n\nLà où je me suis trompé :';for(const e of errs.slice(0,8))t+='\n- À la question « '+e.q+' », j\'ai répondu « '+e.r+' » ; la bonne réponse était « '+e.b+' ».'}
  if(o.question)t+='\n\nMa question : '+o.question;
  t+='\n\n'+(errs.length?'Commence par identifier précisément la confusion qui explique mes erreurs. ':'')+'Réexplique avec une autre image et un exemple chiffré différent de celui de ma fiche, puis dis ce que ça change concrètement pour quelqu\'un qui décide sur 1 jour à 2 semaines. Termine par 3 questions de difficulté croissante, une à la fois : attends ma réponse avant de corriger et de passer à la suivante.';
  return t.slice(0,7000)}
function askBox(id,o,label){return'<div class="ap-ask" data-askid="'+id+'"><textarea rows="2" placeholder="Ta question, ou ce qui coince (facultatif)" aria-label="Ta question"></textarea><div class="row"><a class="btn" href="#" data-apclaude="'+id+'" target="_blank" rel="noopener">'+esc(label||'Ouvrir dans Claude')+'</a><button type="button" class="ghost" data-apcopy="'+id+'">Copier la demande</button><span class="small" data-apmsg></span></div><p class="small muted" style="margin:6px 0 0">Ton abonnement Claude répond dans l\'appli Claude, aucun appel payant. La demande est aussi copiée : si le champ arrive vide, colle-la.</p></div>'}
const ASK={};
function askFill(box){const id=box.dataset.askid,o=ASK[id];if(!o)return'';const q=box.querySelector('textarea').value.trim();return apPrompt(Object.assign({},o,{question:q||o.question}))}
function copier(t,box){try{navigator.clipboard.writeText(t).then(()=>{const m=box.querySelector('[data-apmsg]');if(m)m.textContent='Demande copiée.'}).catch(()=>{})}catch(e){}}
document.addEventListener('click',e=>{
  const a=e.target.closest('[data-apclaude]');if(a){const box=a.closest('.ap-ask');const t=askFill(box);a.href='https://claude.ai/new?q='+encodeURIComponent(t);copier(t,box);return}
  const c=e.target.closest('[data-apcopy]');if(c){const box=c.closest('.ap-ask');copier(askFill(box),box);return}
},true);

/* ---------- styles ---------- */
const css=`
#v-apprendre .ap-h{display:flex;align-items:baseline;justify-content:space-between;gap:10px}
.ap-stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:8px;margin:6px 0 14px}
.ap-stat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px;min-width:0}
.ap-stat b{display:block;font:800 22px/1.15 var(--f-d);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.ap-stat span{display:block;font-size:12px;color:var(--mute);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ap-bar{height:6px;border-radius:99px;background:var(--soft);overflow:hidden;margin-top:6px;border:1px solid color-mix(in srgb,var(--line) 60%,transparent)}.ap-bar i{display:block;height:100%;background:var(--up);border-radius:99px}
@media(max-width:600px){.ap-stats{grid-template-columns:repeat(2,minmax(0,1fr))}}
.ap-go{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px;margin:0 0 16px}
.ap-go button{flex-direction:column;align-items:flex-start;gap:2px;min-height:64px;text-align:left;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:10px 12px}
.ap-go button b{font:800 15px var(--f-d)}.ap-go button span{font:500 12px var(--f-b);color:var(--mute)}
.ap-go button.hot{background:var(--ink);color:var(--bg);border-color:var(--ink)}.ap-go button.hot span{color:inherit;opacity:.75}
.ap-search{width:100%;box-sizing:border-box;margin:4px 0 10px;min-height:46px;font-size:16px}
.ap-res{display:grid;gap:6px;margin-bottom:14px}
.ap-grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(230px,1fr));gap:10px}
.ap-pc{position:relative;text-align:left;display:block;width:100%;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:16px;padding:30px 14px 12px 14px;min-height:0;font-weight:400;overflow:hidden}
.ap-pc:before{content:"";position:absolute;left:14px;top:0;width:14px;height:22px;background:var(--pc);clip-path:polygon(0 0,100% 0,100% 100%,50% 72%,0 100%)}
.ap-pc h4{margin:0 0 3px;font:800 16.5px/1.2 var(--f-d)}.ap-pc p{margin:0;font-size:13px;color:var(--mute);line-height:1.35}
@media(max-width:600px){.ap-grid{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.ap-pc{padding:28px 10px 10px 12px}.ap-pc:before{left:12px;width:13px;height:20px}.ap-pc h4{font-size:15px}.ap-pc p{font-size:12px;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}.ap-lv{display:flex;margin:4px 0 0}}
.ap-pc .ap-meta{display:flex;justify-content:space-between;font-size:12px;color:var(--mute);margin-top:8px}
.ap-lv{display:inline-flex;gap:3px;margin-left:6px;vertical-align:1px}.ap-lv i{width:8px;height:8px;border-radius:50%;border:1.5px solid var(--pc);display:inline-block}.ap-lv i.on{background:var(--pc)}
.ap-weak{display:flex;flex-wrap:wrap;gap:6px;margin:6px 0 10px}
.ap-chip{display:inline-flex;align-items:center;gap:6px;min-height:34px;padding:5px 12px;border-radius:999px;border:1px solid var(--line);background:var(--soft);color:var(--ink);font:600 13px var(--f-b)}
.ap-chip .n{font-size:11px;color:var(--down)}
.ap-ask textarea{width:100%;box-sizing:border-box;margin:4px 0 8px;font-size:15px}
body.ap-open{overflow:hidden}
#ap-ov{position:fixed;inset:0;z-index:70;background:var(--bg);overflow:auto;-webkit-overflow-scrolling:touch}
#ap-ov[hidden]{display:none}
.ap-ovh{position:sticky;top:0;z-index:2;display:flex;align-items:center;gap:10px;padding:max(10px,env(safe-area-inset-top,0px)) 14px 10px;background:var(--hdr);color:var(--hdrtx)}
.ap-ovh button{background:transparent;border:1px solid rgba(255,255,255,.25);color:var(--hdrtx);min-height:38px;padding:6px 12px}
.ap-ovh b{font:700 15px var(--f-d);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;flex:1}
.ap-ovb{max-width:720px;margin:0 auto;padding:16px 16px calc(40px + env(safe-area-inset-bottom,0px))}
.ap-tags{display:flex;flex-wrap:wrap;gap:6px;margin-bottom:8px}.ap-tag{font:700 11.5px var(--f-b);letter-spacing:.04em;text-transform:uppercase;padding:3px 9px;border-radius:999px;background:var(--soft);border:1px solid var(--line);color:var(--mute)}
.ap-tag.pc{background:var(--pc);border-color:var(--pc);color:#fff}
.ap-f h2{font:800 clamp(24px,6.5vw,32px)/1.12 var(--f-d);margin:2px 0 12px}
.ap-sec{margin:0 0 14px}.ap-sec h5{margin:0 0 4px;font:700 11.5px var(--f-b);letter-spacing:.06em;text-transform:uppercase;color:var(--mute)}.ap-sec p{margin:0;font-size:16px;line-height:1.55}
.ap-memo{background:color-mix(in srgb,var(--pc) 12%,var(--card));border:1px solid color-mix(in srgb,var(--pc) 45%,var(--line));border-radius:14px;padding:12px 14px}.ap-memo p{font-weight:700}
.ap-ex{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:12px 14px;font-variant-numeric:tabular-nums}
.ap-trap{border-left:4px solid var(--warn);padding:4px 0 4px 12px}
.ap-cta{display:flex;gap:8px;flex-wrap:wrap;margin:16px 0}.ap-cta button{min-height:48px;font-size:15.5px}.ap-cta .main{flex:1}
.ap-nav2{display:flex;justify-content:space-between;gap:8px;margin-top:18px}.ap-nav2 button{max-width:48%;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ap-path h3{display:flex;justify-content:space-between;align-items:center;margin:22px 0 8px;font:800 15px var(--f-d)}
.ap-node{display:grid;grid-template-columns:34px minmax(0,1fr) auto;gap:10px;align-items:center;width:100%;text-align:left;background:var(--card);color:var(--ink);border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin-bottom:6px;min-height:0;font-weight:400}
.ap-node .dot{width:30px;height:30px;border-radius:50%;border:2.5px solid var(--pc);background:transparent;box-sizing:border-box;display:grid;place-items:center;font:800 12px var(--f-b);color:var(--pc)}
.ap-node.ok .dot{background:var(--pc);color:#fff}.ap-node.wip .dot{background:color-mix(in srgb,var(--pc) 22%,transparent)}
.ap-node b{display:block;font:700 15px/1.25 var(--f-b)}.ap-node span{font-size:12.5px;color:var(--mute)}.ap-node em{font-style:normal;font-size:12px;color:var(--down);white-space:nowrap}
.ap-exam{width:100%;justify-content:center;min-height:46px;margin:2px 0 4px}
.ap-prog{display:flex;align-items:center;gap:10px;margin-bottom:14px}.ap-prog .ap-bar{flex:1;margin:0;height:8px}.ap-prog span{font:700 13px var(--f-b);color:var(--mute)}
.ap-q{font:700 18px/1.4 var(--f-b);margin:6px 0 12px}
.ap-ovb .qa{font-size:15.5px;padding:12px 14px;min-height:48px;border-radius:12px}
.ap-xp{background:var(--soft);border:1px solid var(--line);border-radius:14px;padding:12px 14px;margin:12px 0}
.ap-xp.good{border-color:var(--up)}.ap-xp.bad{border-color:var(--down)}.ap-xp b{display:block;margin-bottom:4px}
.ap-score{text-align:center;padding:18px 0 6px}.ap-score b{display:block;font:800 52px/1 var(--f-d)}.ap-score span{color:var(--mute)}
.ap-err{border-top:1px solid var(--line);padding:10px 0}.ap-err p{margin:2px 0}
.qx{margin:6px 0 0;padding:8px 10px;border-radius:10px;background:var(--soft);font-size:13.5px}
/* habillage coloré (8 déc. 2026), dans l'esprit de l'Agenda et de la Watchlist */
#v-apprendre .ap-h{position:relative;overflow:hidden;background:linear-gradient(120deg,#06222e 0%,#0c3a4d 55%,#1864ab 100%);color:#dff1f7;border-radius:18px;padding:16px 16px 14px;margin:0 0 10px}
#v-apprendre .ap-h:after{content:"";position:absolute;right:-40px;top:-60px;width:190px;height:190px;border-radius:50%;background:radial-gradient(circle,rgba(255,46,126,.45),transparent 70%);pointer-events:none}
#v-apprendre .ap-h h2{margin:0;color:inherit;position:relative;z-index:1}#v-apprendre .ap-h .muted{color:#9cc3d1;position:relative;z-index:1}
.ap-stat{--sc:#2f7de1;position:relative;overflow:hidden;background:color-mix(in srgb,var(--sc) 9%,var(--card));border-color:color-mix(in srgb,var(--sc) 35%,var(--line));padding-left:15px}
.ap-stat:before{content:"";position:absolute;left:0;top:0;bottom:0;width:4px;background:var(--sc)}
.ap-stat:nth-child(1){--sc:#f7931e}.ap-stat:nth-child(2){--sc:#7a4bd1}.ap-stat:nth-child(3){--sc:#0b7a4b}.ap-stat:nth-child(4){--sc:#2f7de1}
.ap-stat b{color:color-mix(in srgb,var(--sc) 78%,var(--ink))}.ap-stat .ap-bar i{background:var(--sc)}
#v-apprendre #ap-notion{background:linear-gradient(160deg,color-mix(in srgb,#7a4bd1 10%,var(--card)),var(--card) 65%);border-color:color-mix(in srgb,#7a4bd1 35%,var(--line))}
.ap-go button,.ap-go button.hot{--gc:#5c7cfa;background:linear-gradient(135deg,var(--gc),color-mix(in srgb,var(--gc) 62%,#06222e));color:#fff;border:0;box-shadow:0 3px 0 color-mix(in srgb,var(--gc) 50%,#000);transition:transform .1s,box-shadow .1s}
.ap-go button span,.ap-go button.hot span{color:rgba(255,255,255,.85);opacity:1}
.ap-go button.hot{--gc:#ff2e7e}.ap-go button:nth-child(2){--gc:#0e8a8a}.ap-go button:nth-child(3){--gc:#f7931e}
.ap-go button:active{transform:translateY(3px);box-shadow:none}
.ap-pc{background:linear-gradient(160deg,color-mix(in srgb,var(--pc) 16%,var(--card)) 0%,var(--card) 72%);border-color:color-mix(in srgb,var(--pc) 40%,var(--line));box-shadow:0 2px 0 color-mix(in srgb,var(--pc) 35%,transparent)}
.ap-pc h4{color:color-mix(in srgb,var(--pc) 70%,var(--ink))}
.ap-node{border-left:4px solid var(--pc)}.ap-node.ok{background:color-mix(in srgb,var(--pc) 8%,var(--card))}
.ap-f h2{color:color-mix(in srgb,var(--pc) 65%,var(--ink))}
.ap-ex{background:color-mix(in srgb,#2f7de1 8%,var(--card));border-color:color-mix(in srgb,#2f7de1 35%,var(--line))}
.ap-trap{background:color-mix(in srgb,var(--warn) 10%,var(--card));border-radius:0 12px 12px 0;padding:10px 12px}
.ap-xp.good{background:color-mix(in srgb,var(--up) 10%,var(--card))}.ap-xp.bad{background:color-mix(in srgb,var(--down) 9%,var(--card))}
.ap-score b{background:linear-gradient(90deg,#ff2e7e,#f7931e);-webkit-background-clip:text;background-clip:text;color:transparent}
/* QCM illimité */
.qcm{--tc:#2f7de1;position:relative;margin:0 0 16px;border-radius:18px;padding:2px;max-width:720px;background:linear-gradient(135deg,var(--tc),#ff2e7e 60%,#f7931e);box-shadow:0 4px 0 color-mix(in srgb,var(--tc) 45%,#000)}
.qcm:empty{display:none}
.qcm-in{position:relative;overflow:hidden;background:var(--card);border-radius:16px;padding:10px 12px 10px}
.qcm-hd{display:flex;align-items:center;gap:8px;margin-bottom:6px;min-width:0}
.qcm-hd b{font:800 13px var(--f-d);letter-spacing:.06em;text-transform:uppercase;white-space:nowrap;background:linear-gradient(90deg,var(--tc),#ff2e7e);-webkit-background-clip:text;background-clip:text;color:transparent}
.qcm-tag{font:700 10.5px var(--f-b);letter-spacing:.04em;text-transform:uppercase;padding:2px 8px;border-radius:999px;background:var(--pc);color:#fff;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0;max-width:42%}
.qcm-combo{margin-left:auto;flex:none;font:800 12.5px var(--f-d);padding:3px 10px;border-radius:999px;background:var(--tc);color:#fff;white-space:nowrap;transition:background .3s}
.qcm-combo.bump{animation:qBump .45s cubic-bezier(.3,1.8,.5,1)}
@keyframes qBump{0%{transform:scale(1)}45%{transform:scale(1.35)}100%{transform:scale(1)}}
.qcm-body.out{animation:qOut .22s ease-in forwards}.qcm-body.in{animation:qIn .34s cubic-bezier(.2,1.3,.4,1)}
@keyframes qOut{to{transform:translateX(115%) rotate(4deg);opacity:0}}
@keyframes qIn{from{transform:translateX(-115%) rotate(-4deg);opacity:0}to{transform:none;opacity:1}}
.qcm-q{font:700 15.5px/1.35 var(--f-b);margin:0 0 8px}
.qcm-ch{display:grid;gap:6px}.qcm-ch.c3{grid-template-columns:repeat(3,minmax(0,1fr))}.qcm-ch.c4{grid-template-columns:repeat(2,minmax(0,1fr))}
.qcm-ch button{position:relative;width:100%;min-height:40px;padding:8px 11px;border-radius:12px;font:600 14px/1.25 var(--f-b);text-align:left;justify-content:flex-start;background:var(--soft);color:var(--ink);border:1.5px solid var(--line);box-shadow:0 2px 0 var(--line);white-space:normal;transition:transform .08s}
.qcm-ch.c3 button,.qcm-ch.c4 button{justify-content:center;text-align:center}
.qcm-ch button:active{transform:translateY(2px);box-shadow:none}
.qcm-ch button:disabled{cursor:default}
.qcm-ch button.win{background:#16c172;border-color:#0b7a4b;color:#fff;box-shadow:0 2px 0 #0b7a4b;opacity:1;animation:qPop .42s cubic-bezier(.3,1.8,.5,1)}
.qcm-ch button.lose{background:var(--down);border-color:var(--down);color:#fff;opacity:1;animation:qShake .4s}
.qcm-ch button.dim{opacity:.45}
@keyframes qPop{0%{transform:scale(1)}40%{transform:scale(1.07)}100%{transform:scale(1)}}
@keyframes qShake{20%,60%{transform:translateX(-6px)}40%,80%{transform:translateX(6px)}}
.qcm.flash{animation:qFlash .6s}
@keyframes qFlash{0%{filter:brightness(1.5) saturate(1.4)}100%{filter:none}}
.qcm-xp{position:absolute;left:50%;top:38%;font:900 26px var(--f-d);color:#16c172;-webkit-text-stroke:1px #0b7a4b;pointer-events:none;white-space:nowrap;z-index:3;animation:qXp .95s ease-out forwards}
@keyframes qXp{0%{opacity:0;transform:translate(-50%,10px) scale(.6)}25%{opacity:1;transform:translate(-50%,-6px) scale(1.15)}100%{opacity:0;transform:translate(-50%,-48px) scale(1)}}
.qcm-p{position:absolute;width:9px;height:9px;margin:-4px 0 0 -4px;border-radius:2px;pointer-events:none;z-index:2;animation:qP .7s cubic-bezier(.1,.7,.3,1) forwards}
@keyframes qP{to{transform:translate(var(--dx),var(--dy)) rotate(var(--r));opacity:0}}
.qcm-x{margin:8px 0 0;font-size:13px;line-height:1.4;padding:7px 10px;border-radius:10px;background:color-mix(in srgb,var(--down) 9%,var(--card));border:1px solid color-mix(in srgb,var(--down) 40%,var(--line))}
.qcm-x b{color:var(--down)}
.qcm-next{margin-top:8px;width:100%;min-height:40px;justify-content:center;background:var(--ink);color:var(--bg);border:0;border-radius:12px;font:700 14px var(--f-b)}
.qcm-ft{display:flex;justify-content:space-between;gap:8px;font-size:11.5px;color:var(--mute);margin-top:7px}
@media (prefers-reduced-motion:reduce){.qcm-body.in,.qcm-body.out,.qcm-p,.qcm-xp{animation-duration:.01s}}
`;
function injectCss(){if(document.getElementById('ap-css'))return;const s=document.createElement('style');s.id='ap-css';s.textContent=css;document.head.appendChild(s)}

/* ---------- vue principale ---------- */
let filtre='';
function apRender(){injectCss();const root=document.getElementById('ap-main');if(!root)return;st();
  const x=xpTotal(),r=rang(x),s=streak(),today=learn.hist[TODAY]||0,D=dus(),W=faibles();
  const vus=Object.keys(learn.cartes).filter(t=>byT[t]).length;
  $('#ap-stats').innerHTML=
    '<div class="ap-stat"><b>'+s+'</b><span>'+(s>1?'jours d\'affilée':'jour d\'affilée')+'</span></div>'
   +'<div class="ap-stat"><b>'+esc(r.nom)+'</b><span>'+nf(x,0)+' XP'+(r.next?' · '+esc(r.nextNom)+' à '+nf(r.next,0):'')+'</span><div class="ap-bar"><i style="width:'+r.pct+'%"></i></div></div>'
   +'<div class="ap-stat"><b>'+Math.min(today,GOAL)+' / '+GOAL+'</b><span>objectif du jour (XP)</span><div class="ap-bar"><i style="width:'+Math.min(100,Math.round(100*today/GOAL))+'%"></i></div></div>'
   +'<div class="ap-stat"><b>'+vus+' / '+F.length+'</b><span>notions travaillées</span><div class="ap-bar"><i style="width:'+Math.round(100*vus/F.length)+'%"></i></div></div>';
  $('#ap-go').innerHTML='<button type="button" data-apgo="rev"'+(D.length?' class="hot"':'')+'><b>Réviser'+(D.length?' ('+D.length+')':'')+'</b><span>'+(D.length?'à revoir aujourd\'hui':'rien à revoir, reviens demain')+'</span></button>'
    +'<button type="button" data-apgo="exos"><b>Exercices chiffrés</b><span>5 calculs, jamais les mêmes</span></button>'
    +'<button type="button" data-apgo="defi"><b>Défi</b><span>10 questions mélangées</span></button>';
  drawSearch();if(!document.querySelector('#ap-qcm .qcm-in'))qcDraw(false);
  $('#ap-parcours').innerHTML=P.map(p=>{const fs=F.filter(f=>f.p===p.id),done=fs.filter(f=>carte(f)).length,acq=fs.filter(f=>{const c=carte(f);return c&&c.b>=4}).length;
    const lv=[1,2,3].map(n=>'<i class="'+((learn.exam[p.id+':'+n]||0)>=75?'on':'')+'" title="'+NIV[n]+'"></i>').join('');
    return'<button type="button" class="ap-pc" style="--pc:'+p.c+'" data-app="'+p.id+'"><h4>'+esc(p.t)+'<span class="ap-lv">'+lv+'</span></h4><p>'+esc(p.d)+'</p><div class="ap-bar"><i style="width:'+Math.round(100*done/fs.length)+'%;background:'+p.c+'"></i></div><div class="ap-meta"><span>'+done+' / '+fs.length+' fiches</span><span>'+(acq?acq+' acquise'+(acq>1?'s':''):'')+'</span></div></button>'}).join('');
}
function norm(s){return String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'')}
function drawSearch(){const box=$('#ap-res');if(!box)return;const q=norm(filtre).trim();if(q.length<2){box.innerHTML='';return}
  const words=q.split(/\s+/);const hits=F.map(f=>{const T=norm(f.t),B=norm(f.s+' '+f.l+' '+f.m);let sc=0;for(const w of words){if(T.includes(w))sc+=3;else if(B.includes(w))sc+=1;else return null}return{f,sc}}).filter(Boolean).sort((a,b)=>b.sc-a.sc).slice(0,12);
  box.innerHTML=hits.length?hits.map(h=>nodeHtml(h.f,true)).join(''):'<p class="small muted">Aucune fiche pour « '+esc(filtre)+' ». Pose la question à l\'assistant juste au-dessus.</p>'}
function nodeHtml(f,withP){const e=etat(f),p=pc(f.p),er=learn.err&&learn.err[f.t];const c=carte(f);
  return'<button type="button" class="ap-node '+e.k+'" style="--pc:'+p.c+'" data-apf="'+f.id+'"><span class="dot">'+(e.k==='ok'?'✓':c?c.b:'')+'</span><span><b>'+esc(f.t)+'</b><span>'+(withP?esc(p.t)+' · ':'')+NIV[f.n]+' · '+e.txt+'</span></span>'+(er&&er.n&&(!c||c.b<=2)?'<em>à retravailler</em>':'<span></span>')+'</button>'}

/* ---------- fenêtre (parcours, fiche, séance) ---------- */
let stack=[],S=null;
function ov(){let o=document.getElementById('ap-ov');if(!o){o=document.createElement('div');o.id='ap-ov';o.hidden=true;o.setAttribute('data-noswipe','');o.innerHTML='<div class="ap-ovh"><button type="button" data-apback>‹ Retour</button><b id="ap-ovt"></b></div><div class="ap-ovb" id="ap-ovb"></div>';document.body.appendChild(o)}return o}
function push(v){stack.push(v);try{history.pushState({apov:stack.length},'')}catch(e){}draw(true)}
function replaceTop(v){stack[stack.length-1]=v;draw(true)}
function close(){stack=[];S=null;const o=document.getElementById('ap-ov');if(o)o.hidden=true;document.body.classList.remove('ap-open');apRender()}
addEventListener('popstate',()=>{if(!stack.length)return;const v=stack.pop();if(v&&v.k==='s')S=null;if(stack.length)draw(true);else close()});
addEventListener('hashchange',()=>{if(stack.length)close()});
function back(){try{history.back()}catch(e){stack.pop();stack.length?draw(true):close()}}
function draw(top){injectCss();const o=ov(),v=stack[stack.length-1];if(!v)return close();o.hidden=false;document.body.classList.add('ap-open');
  const b=$('#ap-ovb'),t=$('#ap-ovt');
  if(v.k==='p')drawParcours(v.id,b,t);else if(v.k==='f')drawFiche(v.id,b,t);else if(v.k==='s')drawSession(b,t);
  if(top)o.scrollTop=0}

function drawParcours(id,b,t){const p=pc(id),fs=F.filter(f=>f.p===id);t.textContent=p.t;
  const done=fs.filter(f=>carte(f)).length;
  b.innerHTML='<div class="ap-f" style="--pc:'+p.c+'"><div class="ap-tags"><span class="ap-tag pc">Parcours</span></div><h2>'+esc(p.t)+'</h2><p class="muted" style="margin-top:-4px">'+esc(p.d)+'</p>'
   +'<div class="ap-prog"><div class="ap-bar"><i style="width:'+Math.round(100*done/fs.length)+'%;background:'+p.c+'"></i></div><span>'+done+' / '+fs.length+'</span></div>'
   +'<div class="ap-path">'+[1,2,3].map(n=>{const L=fs.filter(f=>f.n===n);if(!L.length)return'';const best=learn.exam[id+':'+n];
      return'<h3><span>Niveau '+n+' · '+NIV[n]+'</span><span class="small muted">'+(best!=null?(best>=75?'validé ':'')+'meilleur examen '+best+' %':'')+'</span></h3>'+L.map(f=>nodeHtml(f)).join('')
        +'<button type="button" class="ghost ap-exam" data-apexam="'+id+':'+n+'">Examen '+NIV[n]+' · '+Math.min(8,L.length*3)+' questions, 75 % pour valider</button>'}).join('')+'</div></div>'}

function drawFiche(id,b,t){const f=byId[id];if(!f)return back();const p=pc(f.p),e=etat(f),c=carte(f);t.textContent=p.t;
  const sib=F.filter(x=>x.p===f.p),i=sib.indexOf(f),prev=sib[i-1],next=sib[i+1];
  const er=learn.err[f.t];ASK['f-'+f.id]={fiches:[f],errs:er?er.l||[]:[]};
  b.innerHTML='<article class="ap-f" style="--pc:'+p.c+'"><div class="ap-tags"><span class="ap-tag pc">'+esc(p.t)+'</span><span class="ap-tag">'+NIV[f.n]+'</span><span class="ap-tag">'+e.txt+(c?' · révision le '+c.next.slice(8,10)+'/'+c.next.slice(5,7):'')+'</span></div>'
   +'<h2>'+esc(f.t)+'</h2>'
   +'<div class="ap-sec"><h5>En bref</h5><p>'+esc(f.s)+'</p></div>'
   +'<div class="ap-sec"><h5>La logique</h5><p>'+esc(f.l)+'</p></div>'
   +'<div class="ap-sec ap-memo"><h5>À retenir</h5><p>'+esc(f.m)+'</p></div>'
   +'<div class="ap-sec ap-ex"><h5>Exemple chiffré</h5><p>'+esc(f.e)+'</p></div>'
   +(f.x?'<div class="ap-sec ap-trap"><h5>Piège</h5><p>'+esc(f.x)+'</p></div>':'')
   +'<div class="ap-cta"><button type="button" class="main" data-apquiz="'+f.id+'">Me tester · '+f.q.length+' questions</button></div>'
   +((f.v||[]).filter(v=>byId[v]).length?'<div class="ap-sec"><h5>Voir aussi</h5><div class="ap-weak">'+f.v.filter(v=>byId[v]).map(v=>'<button type="button" class="ap-chip" data-apf="'+v+'">'+esc(byId[v].t)+'</button>').join('')+'</div></div>':'')
   +'<div class="ap-nav2">'+(prev?'<button type="button" class="ghost" data-apf="'+prev.id+'" data-aprep>‹ '+esc(prev.t)+'</button>':'<span></span>')+(next?'<button type="button" class="ghost" data-apf="'+next.id+'" data-aprep>'+esc(next.t)+' ›</button>':'<span></span>')+'</div></article>'}

/* ---------- séances ---------- */
function startSession(type,opt,remplace){const R=seedRand(Date.now()+'|'+type);let items=[],title='';
  if(type==='fiche'){const f=byId[opt];title=f.t;items=f.q.map((q,i)=>qItem(f,i,R))}
  else if(type==='rev'){title='Révisions';const D=shuffle(dus(),R).slice(0,15);items=D.map(f=>qItem(f,Math.floor(R()*f.q.length),R));if(!items.length){title='Révision libre';items=shuffle(F.filter(f=>carte(f)),R).slice(0,8).map(f=>qItem(f,Math.floor(R()*f.q.length),R))}}
  else if(type==='exos'){title='Exercices chiffrés';const used=new Set();for(let k=0;k<5;k++){let w;do{w=Math.floor(R()*EXOS.length)}while(used.has(w)&&used.size<EXOS.length);used.add(w);const it=exoItem(R,w);if(it)items.push(it)}}
  else if(type==='defi'){title='Défi';const pool=F.filter(f=>carte(f));const src=pool.length>=6?pool:F.filter(f=>f.n===1);const fs=shuffle(src.slice(),R).slice(0,8);items=fs.map(f=>qItem(f,Math.floor(R()*f.q.length),R));for(let k=0;k<2;k++){const it=exoItem(R);if(it)items.splice(Math.floor(R()*items.length),0,it)}}
  else if(type==='exam'){const[pid,n]=opt.split(':');title='Examen '+pc(pid).t+' · '+NIV[+n];const fs=F.filter(f=>f.p===pid&&f.n===+n);const all=fs.flatMap(f=>f.q.map((q,i)=>[f,i]));items=shuffle(all,R).slice(0,8).map(([f,i])=>qItem(f,i,R))}
  if(!items.length)return;S={type,opt,title,items,i:0,ans:[],xp0:xpTotal()};if(remplace&&stack.length)replaceTop({k:'s'});else push({k:'s'})}
function drawSession(b,t){if(!S)return back();t.textContent=S.title;const N=S.items.length;
  if(S.i>=N)return drawResult(b);
  const it=S.items[S.i],a=S.ans[S.i];
  b.innerHTML='<div class="ap-prog"><div class="ap-bar"><i style="width:'+Math.round(100*S.i/N)+'%"></i></div><span>'+(S.i+1)+' / '+N+'</span></div>'
   +(it.f?'<div class="ap-tags"><span class="ap-tag pc" style="--pc:'+pc(it.f.p).c+'">'+esc(it.kind==='x'?'Calcul · '+it.f.t:it.f.t)+'</span></div>':'')
   +'<p class="ap-q">'+esc(it.q)+'</p>'
   +it.ch.map((c,m)=>'<button type="button" class="qa'+(a!=null?(m===it.ok?' good':a===m?' bad':''):'')+'" data-apans="'+m+'"'+(a!=null?' disabled':'')+'>'+esc(c)+'</button>').join('')
   +(a!=null?'<div class="ap-xp '+(a===it.ok?'good':'bad')+'"><b>'+(a===it.ok?'Juste.':'Pas tout à fait. Bonne réponse : '+esc(it.ch[it.ok]))+'</b>'+esc(it.x)+'</div><div class="ap-cta"><button type="button" class="main" data-apnext>'+(S.i+1<N?'Question suivante':'Voir le résultat')+'</button>'+(it.f&&S.type!=='fiche'?'<button type="button" class="ghost" data-apf="'+it.f.id+'">Revoir la fiche</button>':'')+'</div>':'')}
function answer(m){const it=S.items[S.i];if(S.ans[S.i]!=null)return;S.ans[S.i]=m;const ok=m===it.ok;
  if(it.kind==='q'){record(it.f,it.qi,it.ch[m],ok);if(S.type==='rev'||S.type==='defi')leitner(it.f,ok)}
  else{addXp(ok?10:2);if(!ok&&it.f){const e=learn.err[it.f.t]=learn.err[it.f.t]||{n:0,l:[]};e.n++;e.d=TODAY;e.l=[{q:it.q,r:it.ch[m],b:it.ch[it.ok],d:TODAY}].concat(e.l||[]).slice(0,4)}}
  learnSave();draw(false)}
function finish(){if(S.fini)return;S.fini=true;const N=S.items.length,ok=S.items.filter((it,k)=>S.ans[k]===it.ok).length;S.score=ok;
  if(S.type==='fiche'){const f=byId[S.opt];S.carte=leitner(f,ok===N)}
  if(S.type==='exam'){const pct=Math.round(100*ok/N);const prev=learn.exam[S.opt];if((prev||0)<75&&pct>=75)addXp(50);learn.exam[S.opt]=Math.max(prev||0,pct);S.pct=pct}
  if(S.type==='fiche'||S.type==='rev')rtMark('notion');
  learnSave()}
function drawResult(b){finish();const N=S.items.length,ok=S.score,gain=xpTotal()-S.xp0;
  const errs=S.items.map((it,k)=>({it,a:S.ans[k]})).filter(o=>o.a!==o.it.ok);
  ASK.sess={fiches:[...new Set(errs.map(o=>o.it.f).filter(Boolean))],errs:errs.map(o=>({q:o.it.q,r:o.it.ch[o.a],b:o.it.ch[o.it.ok]}))};
  let msg='';if(S.type==='fiche'){const c=S.carte;msg=ok===N?'Fiche réussie. Prochaine révision dans '+pl(LEIT[c.b],'jour')+' (boîte '+c.b+' sur 6).':'La fiche revient demain : c\'est la répétition qui fixe la mémoire.'}
  else if(S.type==='exam')msg=S.pct>=75?'Niveau validé.':'Il faut 75 % pour valider ce niveau. Revois les fiches où tu as hésité, puis retente.';
  else if(S.type==='rev')msg='Les notions réussies montent d\'une boîte, les autres reviennent demain.';
  b.innerHTML='<div class="ap-score"><b>'+ok+' / '+N+'</b><span>+'+gain+' XP · objectif du jour '+Math.min(learn.hist[TODAY]||0,GOAL)+' / '+GOAL+' · '+pl(streak(),'jour')+' d\'affilée</span></div>'
   +(msg?'<p style="text-align:center">'+esc(msg)+'</p>':'')
   +(errs.length?'<div class="card"><h3 style="margin:0 0 4px">Tes erreurs</h3>'+errs.map(o=>'<div class="ap-err"><p><b>'+esc(o.it.q)+'</b></p><p class="small">Ta réponse : '+esc(o.it.ch[o.a])+'</p><p class="small">Bonne réponse : <b>'+esc(o.it.ch[o.it.ok])+'</b>. '+esc(o.it.x)+'</p></div>').join('')
      +'<button type="button" class="ap-exam" data-aiopen>Comprendre mes erreurs avec l\'assistant</button></div>':'')
   +'<div class="ap-cta"><button type="button" class="main" data-apdone>Terminer</button>'+(S.type!=='fiche'?'<button type="button" class="ghost" data-aprestart>Recommencer</button>':'')+'</div>'}

/* ---------- clics ---------- */
document.addEventListener('click',e=>{const T=e.target;if(!T.closest)return;
  let x;
  if(x=T.closest('[data-apback]')){back();return}
  if(x=T.closest('[data-apans]')){answer(+x.dataset.apans);return}
  if(x=T.closest('[data-apnext]')){S.i++;draw(true);return}
  if(x=T.closest('[data-apdone]')){back();return}
  if(x=T.closest('[data-aprestart]')){const{type,opt}=S;startSession(type,opt,true);return}
  if(x=T.closest('[data-apf]')){e.preventDefault();const v={k:'f',id:x.dataset.apf};if(x.hasAttribute('data-aprep')&&stack.length)replaceTop(v);else push(v);return}
  if(x=T.closest('[data-app]')){push({k:'p',id:x.dataset.app});return}
  if(x=T.closest('[data-apquiz]')){startSession('fiche',x.dataset.apquiz);return}
  if(x=T.closest('[data-apexam]')){startSession('exam',x.dataset.apexam);return}
  if(x=T.closest('[data-apgo]')){startSession(x.dataset.apgo);return}
});
document.addEventListener('input',e=>{if(e.target&&e.target.id==='ap-q'){filtre=e.target.value;drawSearch()}});


/* ---------- assistant flottant (en bas à droite, se cache avec le menu) ----------
   La barre se déroule, grandit avec la question ; l'envoi part au serveur Cloudflare (/ia) avec le contexte de l'écran
   et la réponse s'écrit dans la barre au fil de l'eau (Gemini gratuit, Groq gratuit en secours). On peut enchaîner
   les questions tant que le contexte ne change pas. « Ouvrir dans Claude » reste possible (abonnement, sans API). */
const AI_CSS=`
#ai-dock{position:fixed;right:14px;bottom:calc(var(--navh,64px) + 10px);z-index:80;display:flex;align-items:flex-end;gap:8px;transition:bottom .25s,transform .25s,opacity .2s;pointer-events:none}
#ai-dock>*{pointer-events:auto}
body.navhid #ai-dock{bottom:calc(10px + env(safe-area-inset-bottom,0px))}
body.navhid #ai-dock:not(.open){transform:translateY(140%);opacity:0}
body.navhid #ai-dock:not(.open)>*{pointer-events:none}
body.ap-open #ai-dock:not(.x),body.wl-open #ai-dock:not(.x){bottom:calc(14px + env(safe-area-inset-bottom,0px));transform:none;opacity:1}
body.ap-open #ai-dock:not(.x)>*,body.wl-open #ai-dock:not(.x)>*{pointer-events:auto}
.ai-fab{width:52px;height:52px;min-height:52px;padding:0;border-radius:50%;justify-content:center;flex:none;box-shadow:0 4px 14px rgba(0,0,0,.28);background:var(--ink);color:var(--bg);border:0}
.ai-fab svg{width:24px;height:24px}
.ai-panel{width:0;max-width:640px;overflow:hidden;opacity:0;transition:width .3s cubic-bezier(.2,.9,.3,1),opacity .2s;background:var(--card);border:1px solid var(--line);border-radius:22px;box-shadow:0 6px 24px rgba(0,0,0,.22)}
#ai-dock.open .ai-panel{width:calc(100vw - 28px - 60px);opacity:1}
.ai-in{width:calc(100vw - 30px - 60px);max-width:638px;box-sizing:border-box;padding:8px 10px 8px 6px}
.ai-ctx{font:600 11.5px var(--f-b);color:var(--mute);padding:2px 6px 6px 40px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.ai-note{font-size:12.5px;line-height:1.4;padding:0 6px 8px 40px;color:var(--ink)}.ai-note:empty{display:none}
.ai-row{display:flex;align-items:flex-end;gap:6px}
.ai-min{width:34px;height:34px;min-height:34px;padding:0;border-radius:50%;justify-content:center;flex:none;background:var(--soft);color:var(--ink);border:1px solid var(--line);font:700 20px/1 var(--f-b)}
.ai-row textarea:focus,.ai-row textarea:focus-visible{outline:none;box-shadow:none;border:0}
.ai-out{max-height:52vh;overflow-y:auto;padding:4px 8px 6px 40px;font-size:14px;line-height:1.45;overscroll-behavior:contain}.ai-out:empty{display:none}
.ai-out p{margin:0 0 7px}.ai-out ul{margin:0 0 7px;padding-left:18px}.ai-out li{margin:0 0 3px}.ai-out h3{font-size:14.5px;margin:8px 0 4px}
.ai-q{align-self:flex-end;margin:6px 0 8px auto;max-width:85%;width:fit-content;background:var(--soft);border:1px solid var(--line);border-radius:14px 14px 4px 14px;padding:6px 10px;font-size:13.5px;white-space:pre-wrap}
.ai-a{margin:0 0 8px}.ai-a.wait:after{content:'…';animation:aiw 1s infinite}@keyframes aiw{50%{opacity:.2}}
.ai-meta{font-size:11.5px;color:var(--mute);margin:-2px 0 10px}.ai-meta a{color:inherit;text-decoration:underline}
.ai-err{font-size:13px;margin:0 0 10px;padding:7px 9px;border-radius:10px;background:var(--soft);border:1px solid var(--line)}
.ai-row textarea{flex:1;min-width:0;border:0;background:transparent;resize:none;min-height:34px;max-height:42vh;padding:7px 4px;font:16px/1.35 var(--f-b);outline:none;overflow-y:auto}
`;
const ICON_Q='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12a8 8 0 0 1-11.8 7L4 20.5l1.5-4.6A8 8 0 1 1 21 12z"/><path d="M9.8 9.6a2.3 2.3 0 0 1 4.4.9c0 1.6-2.2 2-2.2 3.3"/><path d="M12 16.6h.01"/></svg>';
const ICON_UP='<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M12 19V5M5.5 11.5L12 5l6.5 6.5"/></svg>';
const VUES={jour:'Accueil',agenda:'Agenda',watchlist:'Watchlist',titre:'Analyse',biblio:'Analyse',portefeuille:'Portefeuille',apprendre:'Apprendre',reglages:'Réglages'};
function vue(){let v=location.hash.slice(1);if(!v||v==='aujourdhui'||!document.getElementById('v-'+v))v='jour';return v}
/* le texte réellement visible à l'écran (ce que tHIBS a sous les yeux) */
function ecran(root){if(!root)return'';const H=innerHeight,out=[],vu=new Set();let n=0;
  const w=document.createTreeWalker(root,NodeFilter.SHOW_TEXT,{acceptNode:t=>{const x=t.nodeValue.trim();if(x.length<2)return NodeFilter.FILTER_REJECT;const el=t.parentElement;if(!el||el.closest('script,style,svg,button,textarea,input,select,[hidden],#ai-dock,nav'))return NodeFilter.FILTER_REJECT;const r=el.getBoundingClientRect();return(r.bottom>0&&r.top<H&&r.width>0)?NodeFilter.FILTER_ACCEPT:NodeFilter.FILTER_REJECT}});
  while(w.nextNode()&&n<2200){const x=w.currentNode.nodeValue.replace(/\s+/g,' ').trim();if(vu.has(x))continue;vu.add(x);out.push(x);n+=x.length+1}
  return out.join(' · ').slice(0,2200)}
function errsOf(f){return((learn.err[f.t]||{}).l)||[]}
function aiCtx(){const v=stack[stack.length-1];
  if(v&&v.k==='f'){const f=byId[v.id];const E=errsOf(f);return{label:'Fiche « '+f.t+' »'+(E.length?' · '+pl(E.length,'erreur')+' notée'+(E.length>1?'s':''):''),fiches:[f],errs:E,ph:'Où ça coince ?'}}
  if(v&&v.k==='s'&&S){if(S.i>=S.items.length){const errs=S.items.map((it,k)=>({it,a:S.ans[k]})).filter(o=>o.a!==o.it.ok);
      return{label:S.title+' · '+pl(errs.length,'erreur'),fiches:[...new Set(errs.map(o=>o.it.f).filter(Boolean))],errs:errs.map(o=>({q:o.it.q,r:o.it.ch[o.a],b:o.it.ch[o.it.ok]})),ph:errs.length?'Ce que tu n\'as pas compris ?':'Une question ?'}}
    const it=S.items[S.i],a=S.ans[S.i];
    if(a==null)return{label:'Question '+(S.i+1)+' en cours'+(it.f?' · '+it.f.t:''),fiches:it.f?[it.f]:[],errs:[],extra:'Je bloque sur cette question de mon quiz : « '+it.q+' ». Choix proposés : '+it.ch.join(' / ')+'. Ne me donne pas la réponse directement : aide-moi à raisonner pour la trouver.',ph:'Où tu bloques ?'};
    return{label:'Question '+(S.i+1)+(it.f?' · '+it.f.t:''),fiches:it.f?[it.f]:[],errs:a!==it.ok?[{q:it.q,r:it.ch[a],b:it.ch[it.ok]}]:[],extra:'Explication donnée par l\'appli : '+it.x,ph:a!==it.ok?'Ce qui t\'a trompé ?':'Une question ?'}}
  if(v&&v.k==='p'){const p=pc(v.id),fs=F.filter(f=>f.p===v.id),W=faibles().filter(f=>f.p===v.id);return{label:'Parcours « '+p.t+' »'+(W.length?' · '+W.length+' fragile'+(W.length>1?'s':''):''),fiches:W.slice(0,3),errs:W.slice(0,3).flatMap(f=>errsOf(f).slice(0,2)),extra:'Je travaille le parcours « '+p.t+' » ('+fs.filter(f=>carte(f)).length+' fiches faites sur '+fs.length+').'}}
  const h=vue();
  if(h==='apprendre'){const W=faibles();return{label:W.length?'Tes points faibles · '+W.slice(0,3).map(f=>f.t).join(', '):'Apprendre',fiches:W.slice(0,3),errs:W.slice(0,3).flatMap(f=>errsOf(f).slice(0,2)),ph:W.length?'Où ça coince ?':'Ta question'}}
  const scr=ecran(document.getElementById('v-'+h));
  if(h==='jour'){const J=learn.jours[TODAY],f=J&&byT[J.t];const rate=f&&J.res&&!J.res.ok;
    return{label:'Accueil'+(f?' · notion du jour « '+f.t+' »'+(rate?', ratée':''):''),fiches:rate?[f]:[],errs:rate?errsOf(f).filter(e=>e.d===TODAY):[],screen:scr,ph:'Une question sur cet écran ?'}}
  const tk=h==='titre'&&document.querySelector('#v-titre .thead h2');return{label:(VUES[h]||'Le Desk')+(tk&&tk.textContent.trim()?' · '+tk.textContent.trim():'')+' · ce qui est à l\'écran',fiches:[],errs:[],screen:scr,ph:'Une question sur cet écran ?'}}
function aiPrompt(c,question){const r=rang(xpTotal()),vus=Object.keys(learn.cartes).length;
  let t=AP_STYLE+'\n\nMon niveau dans l\'appli : rang « '+r.nom+' », '+pl(vus,'notion')+' travaillée'+(vus>1?'s':'')+' sur '+F.length+'.\nOù je suis dans l\'appli : '+c.label+'.';
  for(const f of (c.fiches||[]).slice(0,3))t+='\n\nNotion : '+f.t+' ('+pc(f.p).t+', niveau '+NIV[f.n]+').\nCe que dit ma fiche : '+f.s+' '+f.l+'\nExemple de ma fiche : '+f.e;
  const E=c.errs||[];if(E.length){t+='\n\nLà où je me suis trompé :';for(const e of E.slice(0,8))t+='\n- À « '+e.q+' », j\'ai répondu « '+e.r+' » ; la bonne réponse était « '+e.b+' ».'}
  if(c.extra)t+='\n\n'+c.extra;
  if(c.screen)t+='\n\nCe que j\'ai à l\'écran dans mon appli (texte brut) : '+c.screen;
  t+='\n\nMa question : '+(question||(E.length?'Je ne comprends pas mes erreurs.':'Explique-moi ce que je vois.'));
  if((c.fiches||[]).length||E.length)t+='\n\n'+(E.length?'Commence par identifier la confusion qui explique mes erreurs. ':'')+'Réexplique avec une autre image et un exemple chiffré différent de ma fiche, dis ce que ça change pour une décision sur 1 jour à 2 semaines, puis pose-moi 3 questions de difficulté croissante, une à la fois, en attendant ma réponse.';
  else t+='\n\nAppuie-toi sur ce que j\'ai à l\'écran, explique les termes au passage, et termine par ce qui confirmerait ou invaliderait la lecture.';
  return t.slice(0,7500)}
function dock(){let d=document.getElementById('ai-dock');if(d)return d;if(!document.getElementById('ai-css')){const s=document.createElement('style');s.id='ai-css';s.textContent=AI_CSS;document.head.appendChild(s)}
  d=document.createElement('div');d.id='ai-dock';d.setAttribute('data-noswipe','');
  d.innerHTML='<div class="ai-panel" aria-hidden="true"><div class="ai-in"><div class="ai-ctx"></div><div class="ai-out" aria-live="polite"></div><div class="ai-note"></div><div class="ai-row"><button type="button" class="ai-min" aria-label="Replier l\'assistant">−</button><textarea rows="1" aria-label="Ta question à Claude"></textarea></div></div></div><button type="button" class="ai-fab" aria-label="Assistant : où ça coince ?">'+ICON_Q+'</button>';
  document.body.appendChild(d);const ta=d.querySelector('textarea');
  const grow=()=>{ta.style.height='auto';ta.style.height=Math.min(ta.scrollHeight,innerHeight*0.42)+'px'};
  ta.addEventListener('input',grow);
  d.querySelector('.ai-min').addEventListener('click',()=>aiClose());
  d.querySelector('.ai-fab').addEventListener('click',()=>{if(!d.classList.contains('open'))return aiOpen();aiSend()});
  ta.addEventListener('keydown',e=>{if(e.key==='Enter'&&(e.ctrlKey||e.metaKey)){e.preventDefault();aiSend()}});
  return d}
let ctxCur=null;
let hist=[],busy=false;
function aiOpen(){const d=dock();const c=aiCtx();
  if(!ctxCur||c.label!==ctxCur.label||!hist.length){if(!busy){hist=[];d.querySelector('.ai-out').innerHTML=''}ctxCur=c}
  d.querySelector('.ai-ctx').textContent='Contexte : '+ctxCur.label;d.querySelector('.ai-note').textContent='';
  const ta=d.querySelector('textarea');ta.placeholder=hist.length?'Une autre question ?':(ctxCur.ph||'Où ça coince ?');d.classList.add('open');d.querySelector('.ai-panel').setAttribute('aria-hidden','false');
  d.querySelector('.ai-fab').innerHTML=ICON_UP;d.querySelector('.ai-fab').setAttribute('aria-label','Envoyer à l\'assistant');setTimeout(()=>{try{ta.focus({preventScroll:true})}catch(e){}},280)}
function aiClose(){const d=dock();d.classList.remove('open');d.querySelector('.ai-panel').setAttribute('aria-hidden','true');d.querySelector('.ai-fab').innerHTML=ICON_Q;d.querySelector('.ai-fab').setAttribute('aria-label','Assistant : où ça coince ?');const ta=d.querySelector('textarea');ta.blur()}
function claudeLien(t){return 'https://claude.ai/new?q='+encodeURIComponent(t.slice(0,7500))}
function aiSuite(){const t=hist.map(m=>(m.r==='u'?'Moi : ':'Assistant : ')+m.t).join('\n\n');return t}
async function aiSend(){const d=dock(),ta=d.querySelector('textarea'),out=d.querySelector('.ai-out');const q=ta.value.trim();
  if(busy)return;if(!q&&hist.length){ta.focus();return}
  const c=ctxCur||aiCtx();const premier=!hist.length;const envoi=premier?aiPrompt(c,q):q;
  const qb=document.createElement('div');qb.className='ai-q';qb.textContent=q||(c.errs&&c.errs.length?'Je ne comprends pas mes erreurs.':'Explique-moi ce que je vois.');
  const ab=document.createElement('div');ab.className='ai-a wait';out.append(qb,ab);out.scrollTop=out.scrollHeight;
  ta.value='';ta.style.height='auto';ta.placeholder='Une autre question ?';d.querySelector('.ai-note').textContent='';
  busy=true;let txt='',modele='',reste='';
  const fin=(err)=>{busy=false;ab.classList.remove('wait');const m=document.createElement('div');
    const lien=claudeLien(premier?envoi:(aiPrompt(c,'')+'\n\nNotre échange jusqu\'ici :\n\n'+aiSuite()+(err?'\n\nMoi : '+envoi:'')));
    if(err){ab.remove();const e=document.createElement('div');e.className='ai-err';e.textContent=err;out.appendChild(e);m.className='ai-meta';m.innerHTML='<a href="'+lien+'" target="_blank" rel="noopener">Ouvrir dans Claude</a>'}
    else{m.className='ai-meta';m.innerHTML=esc(modele||'Assistant')+(reste!==''?' · '+esc(reste)+' questions restantes aujourd\'hui':'')+' · <a href="'+lien+'" target="_blank" rel="noopener">Ouvrir dans Claude</a>'}
    out.appendChild(m);out.scrollTop=out.scrollHeight};
  let base='';try{base=srvUrl?await srvUrl():''}catch(e){}
  if(!base){hist=[];return fin('Le serveur du Desk n\'est pas encore connu (ouvre une fois son adresse avec ?test=1). Tu peux poser la question dans Claude.')}
  let r;try{r=await fetch(base+'/ia',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q:envoi,h:hist})})}
  catch(e){return fin('Pas de connexion au serveur. Réessaie, ou pose la question dans Claude.')}
  if(!r.ok||!r.body){let m='';try{const j=await r.json();m=j.message||''}catch(e){}
    if(r.status===404||(!m&&r.status!==429))m='Le serveur n\'a pas encore le code de l\'assistant (Cloudflare, desk-agenda, Edit code, Deploy).';
    return fin(m||'Quota atteint pour le moment.')}
  modele=r.headers.get('X-Modele')||'';reste=r.headers.get('X-Restant')||'';
  const rd=r.body.getReader(),dec=new TextDecoder();let n=0;
  try{for(;;){const{done,value}=await rd.read();if(done)break;txt+=dec.decode(value,{stream:true});
    if(++n%2===0||txt.length<400){const bas=out.scrollHeight-out.scrollTop-out.clientHeight<40;ab.innerHTML=md(txt.replace(/\s*[—–]\s*/g,', '));if(bas)out.scrollTop=out.scrollHeight}}}
  catch(e){if(!txt)return fin('La réponse a été coupée. Réessaie.')}
  txt=txt.trim();if(!txt)return fin('Réponse vide (filtre du modèle ou quota). Réessaie, ou pose la question dans Claude.');
  ab.innerHTML=md(txt.replace(/\s*[—–]\s*/g,', '));hist.push({r:'u',t:envoi},{r:'a',t:txt});if(hist.length>12)hist=hist.slice(0,2).concat(hist.slice(-8));
  fin('')}
document.addEventListener('click',e=>{if(e.target.closest&&e.target.closest('[data-aiopen]')){e.preventDefault();aiOpen()}});
addEventListener('hashchange',()=>{const d=document.getElementById('ai-dock');if(d&&d.classList.contains('open'))aiOpen()});
window.aiOpen=aiOpen;


/* ---------- QCM illimité (sous les blocs d'info) ----------
   Banque : les questions rédigées des fiches (414) et les calculs chiffrés générés à l'infini (EXOS). Aucun appel serveur, aucune IA.
   Tirage : 1 calcul sur 5 ; sinon 2 fois sur 3 une fiche déjà travaillée (s'il y en a), sinon n'importe quelle fiche. */
let QC=null,qcBusy=false,qcRecent=[];
const TIERS=[[0,'','#2f7de1'],[3,'Rare','#7a4bd1'],[5,'Épique','#ff2e7e'],[10,'Légendaire','#f7931e'],[20,'Mythique','#c92a2a']];
function tier(n){let t=TIERS[0];for(const x of TIERS)if(n>=x[0])t=x;return t}
function qcState(){const s=st();s.qcm=s.qcm||{best:0,n:0,ok:0};return s.qcm}
function qcPick(){const R=Math.random;let it=null;
  for(let k=0;k<20;k++){
    if(R()<0.2)it=exoItem(R);
    else{const vus=F.filter(f=>carte(f)),pool=(vus.length&&R()<0.67)?vus:F,f=pool[Math.floor(R()*pool.length)];it=qItem(f,Math.floor(R()*f.q.length),R)}
    if(!it||qcRecent.includes(it.q))continue;break}
  if(it)qcRecent=[it.q].concat(qcRecent).slice(0,30);return it}
function qcCombo(){const t=tier(QC.combo);return'Série '+QC.combo+(t[1]?' · '+t[1]:'')}
function qcDraw(anim){const box=document.getElementById('ap-qcm');if(!box)return;injectCss();
  if(!QC)QC={combo:0,it:qcPick()};if(!QC.it)QC.it=qcPick();if(!QC.it)return;
  const q=qcState(),it=QC.it,p=it.f?pc(it.f.p):null,short=it.ch.every(c=>c.length<=18);
  box.style.setProperty('--tc',tier(QC.combo)[2]);
  box.innerHTML='<div class="qcm-in"><div class="qcm-hd"><b>QCM illimité</b>'+(p?'<span class="qcm-tag" style="--pc:'+p.c+'">'+esc(it.kind==='x'?'Calcul':p.t)+'</span>':'')+'<span class="qcm-combo">'+qcCombo()+'</span></div>'
   +'<div class="qcm-body'+(anim?' in':'')+'"><p class="qcm-q">'+esc(it.q)+'</p><div class="qcm-ch'+(short?' c'+it.ch.length:'')+'">'+it.ch.map((c,m)=>'<button type="button" data-qcm="'+m+'">'+esc(c)+'</button>').join('')+'</div></div>'
   +'<div class="qcm-ft"><span>Record : '+q.best+' d\'affilée</span><span>'+q.ok+' justes sur '+q.n+'</span></div></div>'}
function qcBurst(host,btn,c){const r=host.getBoundingClientRect(),b=btn.getBoundingClientRect(),x=b.left+b.width/2-r.left,y=b.top+b.height/2-r.top,cols=[c,'#16c172','#ff2e7e','#f7931e','#ffd43b','#2f7de1'],N=QC.combo>=5?24:16;
  for(let k=0;k<N;k++){const s=document.createElement('i'),a=Math.PI*2*k/N+Math.random()*.4,d=40+Math.random()*(QC.combo>=5?90:60);s.className='qcm-p';
    s.style.cssText='left:'+x+'px;top:'+y+'px;background:'+cols[k%cols.length]+';--dx:'+Math.round(Math.cos(a)*d)+'px;--dy:'+Math.round(Math.sin(a)*d)+'px;--r:'+Math.round(Math.random()*540)+'deg'+(k%3?'':';border-radius:50%');host.appendChild(s);setTimeout(()=>s.remove(),760)}}
function qcAnswer(m,btn){if(qcBusy||!QC||!QC.it)return;const box=document.getElementById('ap-qcm'),host=box&&box.querySelector('.qcm-in');if(!host)return;qcBusy=true;
  const it=QC.it,ok=m===it.ok,q=qcState();q.n++;
  if(it.kind==='q')record(it.f,it.qi,it.ch[m],ok);else addXp(ok?10:2);
  box.querySelectorAll('[data-qcm]').forEach((b,k)=>{b.disabled=true;b.classList.add(k===it.ok?'win':k===m?'lose':'dim')});
  const cb=box.querySelector('.qcm-combo');
  if(ok){q.ok++;QC.combo++;const bonus=QC.combo>=5?5:0;if(bonus)addXp(bonus);const rec=QC.combo>q.best;if(rec)q.best=QC.combo;
    const t=tier(QC.combo);box.style.setProperty('--tc',t[2]);cb.textContent=qcCombo();cb.classList.remove('bump');void cb.offsetWidth;cb.classList.add('bump');
    qcBurst(host,btn,t[2]);const fl=document.createElement('span');fl.className='qcm-xp';fl.textContent='+'+(10+bonus)+' XP'+(rec&&QC.combo>=3?' · record !':'');host.appendChild(fl);
    box.classList.remove('flash');void box.offsetWidth;box.classList.add('flash');
    try{navigator.vibrate&&navigator.vibrate(QC.combo>=5?[15,40,25]:18)}catch(e){}
    learnSave();window.apRefresh();setTimeout(qcNext,900)}
  else{const lost=QC.combo;QC.combo=0;box.style.setProperty('--tc',TIERS[0][2]);cb.textContent='Série 0'+(lost>=3?' · perdue à '+lost:'');
    box.querySelector('.qcm-body').insertAdjacentHTML('beforeend','<p class="qcm-x"><b>Réponse : '+esc(it.ch[it.ok])+'.</b> '+esc(it.x||'')+'</p><button type="button" class="qcm-next" data-qcmnext>Question suivante ›</button>');
    try{navigator.vibrate&&navigator.vibrate([40,30,40])}catch(e){}
    learnSave();window.apRefresh();qcBusy=false}}
function qcNext(){qcBusy=true;const box=document.getElementById('ap-qcm'),b=box&&box.querySelector('.qcm-body');QC.it=qcPick();
  if(!b){qcDraw(true);qcBusy=false;return}
  b.classList.add('out');setTimeout(()=>{qcDraw(true);qcBusy=false},220)}
document.addEventListener('click',e=>{const T=e.target;if(!T.closest)return;let x;
  if(x=T.closest('[data-qcm]')){qcAnswer(+x.dataset.qcm,x);return}
  if(x=T.closest('[data-qcmnext]')){qcNext();return}});
let rT=0;window.apRefresh=function(){clearTimeout(rT);rT=setTimeout(()=>{if(document.getElementById('ap-main')&&!stack.length)apRender()},60)};
window.apRender=apRender;
window.apInit=function(c){({learn,learnSave,LEIT,addDays,TODAY,esc,$,rtMark,seedRand,isWeekday,srvUrl,md}=c);st();if(document.body)dock();else addEventListener('DOMContentLoaded',dock)};
window.apExos=EXOS;window.apExoItem=exoItem;
})();
