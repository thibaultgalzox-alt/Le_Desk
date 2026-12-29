/* TRADY, moteur de l'onglet Apprendre.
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
function vue_(f){const m=mx();return f.q.some((q,i)=>m.i[f.id+':'+i])}
function etat(f){if(!vue_(f))return{k:'new',txt:'nouvelle'};const n=noteNotion(f);if(n>=0.7)return{k:'ok',txt:'acquise'};return{k:'wip',txt:'en cours'}}
function prochaine(f){const m=mx();let t=Infinity;f.q.forEach((q,i)=>{const c=m.i[f.id+':'+i];if(c&&c.s)t=Math.min(t,c.t+c.s)});return isFinite(t)?new Date(t*864e5).toISOString().slice(0,10):null}
function dus(){const m=mx(),now=jour();return F.filter(f=>f.q.some((q,i)=>{const c=m.i[f.id+':'+i];return c&&c.s&&rappel(c,now)<0.9}))}
function faibles(){const E=st().err;return F.filter(f=>{const e=E[f.t];if(!e||!e.n)return false;return noteNotion(f)<0.5}).sort((a,b)=>{const ea=E[a.t],eb=E[b.t];return(eb.d||'').localeCompare(ea.d||'')||eb.n-ea.n})}
function leitner(f,ok){const C=learn.cartes,prev=C[f.t],c=prev||{b:0,vu:0,ok:0};
  if(prev&&c.der===TODAY){if(!ok&&c.b>1){c.b=1;c.next=addDays(TODAY,1)}return c}   // déjà compté aujourd'hui : une erreur fait quand même redescendre
  c.b=ok?Math.min((c.b||0)+1,6):1;c.next=addDays(TODAY,LEIT[c.b]);c.vu=(c.vu||0)+1;c.ok=(c.ok||0)+(ok?1:0);c.der=TODAY;C[f.t]=c;if(!prev)addXp(20);return c}
/* une réponse à une question rédigée (fiche, révision, examen, notion du jour) */
function record(f,qi,rep,ok,ms){st();addXp(ok?10:2);const q=f.q[qi];repondu({kind:'q',f,qi},ok,ms);
  if(!ok){const e=learn.err[f.t]=learn.err[f.t]||{n:0,l:[]};e.n++;e.d=TODAY;e.l=[{q:q[0],r:rep,b:q[1][0],d:TODAY}].concat((e.l||[]).filter(x=>x.q!==q[0])).slice(0,4)}}
window.apRecord=function(t,qi,rep,ok){const f=byT[t];if(f){record(f,qi,rep,ok);apRefresh()}};
window.apFiche=t=>byT[t];

/* ---------- questions ---------- */
function shuffle(a,R){for(let k=a.length-1;k>0;k--){const j=Math.floor(R()*(k+1));[a[k],a[j]]=[a[j],a[k]]}return a}
function qItem(f,qi,R){const q=f.q[qi];const ch=shuffle(q[1].slice(),R);return{kind:'q',f,qi,q:q[0],ch,ok:ch.indexOf(q[1][0]),x:q[2]}}
/* notion du jour : 2 des 3 questions, choisies selon la date */
window.apNotionQuiz=function(t){const f=byT[t];if(!f)return[];const R=seedRand(TODAY+'|'+t);const idx=shuffle([0,1,2].slice(0,f.q.length),R).slice(0,2);return idx.map(i=>qItem(f,i,R))};

/* ---------- exercices chiffrés : nombres tirés au hasard, réponse calculée ----------
   Chaque modèle a une notion (f), une difficulté (d, 1 à 5) et trois pièges tirés d'erreurs typiques (w) :
   inverser le ratio, multiplier au lieu de diviser, oublier une étape, se tromper d'unité ou de base.
   Les choix sont triés du plus petit au plus grand, pour que la place de la bonne réponse ne dise rien. */
const rnd=(R,a,b,s)=>{s=s||1;return+(a+Math.floor(R()*(Math.round((b-a)/s)+1))*s).toFixed(4)};
const sg=v=>(v>0?'+':'')+nf(v);
const EXOS=[
 {k:'bpa',f:'bpa',d:1,g:R=>{const n=rnd(R,1,30,0.5),s=rnd(R,0.5,6,0.5);if(n===s)return null;return{q:`Une société dégage ${nf(n)} Md$ de bénéfice net et compte ${nf(s)} milliards d'actions. Quel est son bénéfice par action (BPA) ?`,a:n/s,dd:2,u:' $',w:[n*s,s/n,n-s],x:`BPA = bénéfice / nombre d'actions = ${nf(n)} / ${nf(s)} = ${nf(n/s,2)} $.`}}},
 {k:'capi',f:'capi',d:1,g:R=>{const p=rnd(R,8,400),m=rnd(R,50,3000,10);return{q:`Une action cote ${nf(p)} € et la société compte ${nf(m)} millions d'actions. Quelle est sa capitalisation boursière ?`,a:p*m/1000,dd:2,u:' Md€',w:[p*m,p*m/100,m/p],x:`${nf(p)} € × ${nf(m)} millions = ${nf(p*m)} millions d'euros, soit ${nf(p*m/1000,2)} Md€.`}}},
 {k:'evventes',f:'ev',d:1,g:R=>{const ca=rnd(R,2,40),k=rnd(R,2,9),mg=rnd(R,5,30);if(ca===k)return null;return{q:`Une société réalise ${nf(ca)} Md$ de chiffre d'affaires avec une marge nette de ${mg} %. Ses concurrents valent en moyenne ${k} fois leurs ventes (EV/Ventes). À ce multiple, quelle valeur d'entreprise lui donne-t-on ?`,a:ca*k,dd:1,u:' Md$',w:[ca/k,ca*k*mg/100,ca+k],x:`Valeur = ventes × multiple = ${nf(ca)} × ${k} = ${nf(ca*k,1)} Md$. La marge ne sert pas ici : le multiple porte sur les ventes, pas sur le bénéfice.`}}},
 {k:'per',f:'per',d:1,g:R=>{const p=rnd(R,20,300),e=rnd(R,1,12,0.5);return{q:`Une action cote ${nf(p)} $ et son BPA attendu sur 12 mois est de ${nf(e)} $. Quel est son PER ?`,a:p/e,dd:1,u:'',w:[e/p*100,p*e/10,p/e/4],x:`PER = cours / BPA = ${nf(p)} / ${nf(e)} = ${nf(p/e,1)}.`}}},
 {k:'pertrim',f:'per',d:3,g:R=>{const p=rnd(R,40,300),e=rnd(R,0.5,4,0.1);return{q:`Une action cote ${nf(p)} $. Elle a publié un BPA de ${nf(e)} $ sur chacun de ses quatre derniers trimestres. Quel est son PER sur 12 mois ?`,a:p/(4*e),dd:1,u:'',w:[p/e,4*p/e,p/(2*e)],x:`BPA annuel = 4 × ${nf(e)} = ${nf(4*e,2)} $. PER = ${nf(p)} / ${nf(4*e,2)} = ${nf(p/(4*e),1)}. Diviser par un BPA trimestriel gonfle le PER par 4.`}}},
 {k:'rendbenef',f:'rendbenef',d:2,g:R=>{const pe=rnd(R,8,50);return{q:`Une action a un PER de ${pe}. Quel est son rendement des bénéfices (l'inverse du PER) ?`,a:100/pe,dd:2,u:' %',w:[pe/10,1/pe,1000/pe],x:`Rendement des bénéfices = 1 / PER = 1 / ${pe} = ${nf(100/pe,2)} %.`}}},
 {k:'dividende',f:'dividende',d:1,g:R=>{const p=rnd(R,15,150),dv=rnd(R,0.5,6,0.1);return{q:`Une action cote ${nf(p)} € et verse un dividende de ${nf(dv)} € par an. Quel est son rendement du dividende ?`,a:dv/p*100,dd:2,u:' %',w:[dv/p*10,p/dv,dv*100/(p+dv)],x:`Rendement = dividende / cours = ${nf(dv)} / ${nf(p)} = ${nf(dv/p*100,2)} %.`}}},
 {k:'divtrim',f:'dividende',d:2,g:R=>{const p=rnd(R,20,200),dv=rnd(R,0.2,2,0.05);return{q:`Une action américaine cote ${nf(p)} $ et verse ${nf(dv)} $ de dividende chaque trimestre. Quel est son rendement du dividende annuel ?`,a:4*dv/p*100,dd:2,u:' %',w:[dv/p*100,2*dv/p*100,12*dv/p*100],x:`Sur un an : 4 × ${nf(dv)} = ${nf(4*dv,2)} $. ${nf(4*dv,2)} / ${nf(p)} = ${nf(4*dv/p*100,2)} %.`}}},
 {k:'marge',f:'margebrute',d:1,g:R=>{const ca=rnd(R,200,5000,10),m=rnd(R,5,45),ro=Math.round(ca*m/100);return{q:`Une entreprise réalise ${nf(ca)} M€ de chiffre d'affaires et ${nf(ro)} M€ de résultat opérationnel. Quelle est sa marge opérationnelle ?`,a:ro/ca*100,dd:1,u:' %',w:[(ca-ro)/ca*100,ro/ca*10,ca/ro*10],x:`Marge = résultat / chiffre d'affaires = ${nf(ro)} / ${nf(ca)} = ${nf(ro/ca*100,1)} %.`}}},
 {k:'croissance',f:'ca',d:1,g:R=>{const a=rnd(R,100,900,10),g=rnd(R,-20,40);if(!g)return null;const b=Math.round(a*(1+g/100));return{q:`Le chiffre d'affaires passe de ${nf(a)} M€ à ${nf(b)} M€ en un an. Quelle est sa croissance ?`,a:(b-a)/a*100,dd:1,u:' %',w:[(b-a)/b*100,b/a*100,(b-a)/10],x:`(${nf(b)} - ${nf(a)}) / ${nf(a)} = ${nf((b-a)/a*100,1)} %. On divise toujours par le point de départ.`}}},
 {k:'organique',f:'ca',d:3,g:R=>{const ac=rnd(R,2,8),fx=rnd(R,-4,4);const org=rnd(R,-3,12);const t=org+ac+fx;return{q:`Le chiffre d'affaires publié progresse de ${sg(t)} %. Les acquisitions apportent ${ac} points et l'effet de change ${sg(fx)} point${Math.abs(fx)>1?'s':''}. Quelle est la croissance organique ?`,a:org,dd:0,u:' %',w:[t-ac,t-ac+fx,t+ac],x:`Organique = publié - acquisitions - change = ${nf(t)} - ${ac} - (${nf(fx)}) = ${nf(org)} %.`}}},
 {k:'evebitda',f:'ev',d:2,g:R=>{const cap=rnd(R,20,400,5),dn=rnd(R,-10,60,5),eb=rnd(R,2,30);if(!dn)return null;return{q:`Une société vaut ${nf(cap)} Md$ en Bourse, a ${nf(dn)} Md$ de dette nette et un EBITDA de ${nf(eb)} Md$. Quel est son multiple EV/EBITDA ?`,a:(cap+dn)/eb,dd:1,u:'',w:[cap/eb,(cap-dn)/eb,dn/eb],x:`EV = ${nf(cap)} + ${nf(dn)} = ${nf(cap+dn)} Md$ ; EV/EBITDA = ${nf(cap+dn)} / ${nf(eb)} = ${nf((cap+dn)/eb,1)}.${dn<0?' Une dette nette négative (trésorerie nette) réduit l\'EV.':''}`}}},
 {k:'levierfin',f:'dettenette',d:2,g:R=>{const d=rnd(R,5,60),c=rnd(R,1,20),e=rnd(R,2,15);if(c>=d)return null;return{q:`Une entreprise a ${d} Md€ de dettes, ${c} Md€ de trésorerie et un EBITDA de ${e} Md€. Quel est son levier, mesuré par la dette nette sur l'EBITDA ?`,a:(d-c)/e,dd:1,u:' fois',w:[d/e,(d+c)/e,e/(d-c)*10],x:`Dette nette = ${d} - ${c} = ${d-c} Md€. ${d-c} / ${e} = ${nf((d-c)/e,1)} fois.`}}},
 {k:'fcf',f:'fcf',d:1,g:R=>{const o=rnd(R,200,3000,10),cx=rnd(R,50,Math.max(60,o*0.8),10);return{q:`Une entreprise génère ${nf(o)} M€ de flux de trésorerie d'exploitation et investit ${nf(cx)} M€ (capex). Quel est son free cash flow ?`,a:o-cx,dd:0,u:' M€',w:[o+cx,cx,cx-o],x:`FCF = flux d'exploitation - capex = ${nf(o)} - ${nf(cx)} = ${nf(o-cx)} M€.`}}},
 {k:'fcfyield',f:'fcfyield',d:2,g:R=>{const fcf=rnd(R,1,20,0.5),cap=rnd(R,20,600,10);return{q:`Une société génère ${nf(fcf)} Md$ de free cash flow par an et vaut ${cap} Md$ en Bourse. Quel est son rendement du free cash flow ?`,a:fcf/cap*100,dd:2,u:' %',w:[cap/fcf,fcf/cap*10,fcf/cap],x:`${nf(fcf)} / ${cap} = ${nf(fcf/cap*100,2)} %.`}}},
 {k:'payout',f:'payout',d:2,g:R=>{const b=rnd(R,1,10,0.5),dv=rnd(R,0.5,b*1.2,0.5);if(dv===b)return null;return{q:`Une société gagne ${nf(b)} € par action et verse ${nf(dv)} € de dividende par action. Quel est son taux de distribution (payout) ?`,a:dv/b*100,dd:0,u:' %',w:[b/dv*100,(b-dv)/b*100,dv/b*10],x:`Payout = dividende / BPA = ${nf(dv)} / ${nf(b)} = ${nf(dv/b*100,0)} %.`}}},
 {k:'roe',f:'roe',d:2,g:R=>{const rn=rnd(R,5,80),cp=rnd(R,50,600,10),dt=rnd(R,50,400,10);return{q:`Une entreprise dégage ${rn} M€ de résultat net, avec ${cp} M€ de capitaux propres et ${dt} M€ de dette. Quel est son ROE ?`,a:rn/cp*100,dd:1,u:' %',w:[rn/(cp+dt)*100,cp/rn,rn/dt*100],x:`ROE = résultat net / capitaux propres = ${rn} / ${cp} = ${nf(rn/cp*100,1)} %. La dette n'entre pas dans le ROE (elle entre dans le ROIC).`}}},
 {k:'dupont',f:'roe',d:3,g:R=>{const m=rnd(R,3,20),r=rnd(R,0.5,2,0.1),l=rnd(R,1.2,4,0.1);return{q:`Décomposition DuPont : marge nette ${m} %, rotation de l'actif ${nf(r)}, levier (actif sur capitaux propres) ${nf(l)}. Quel est le ROE ?`,a:m*r*l,dd:1,u:' %',w:[m*r,m+r+l,m*l],x:`ROE = marge × rotation × levier = ${m} % × ${nf(r)} × ${nf(l)} = ${nf(m*r*l,1)} %.`}}},
 {k:'roic',f:'roic',d:3,g:R=>{const eb=rnd(R,50,800,10),t=25,ic=rnd(R,300,5000,50);return{q:`Une entreprise dégage ${eb} M€ de résultat opérationnel, imposé à ${t} %, avec ${nf(ic)} M€ de capital investi. Quel est son ROIC ?`,a:eb*0.75/ic*100,dd:1,u:' %',w:[eb/ic*100,eb*0.25/ic*100,ic/eb],x:`Résultat après impôt = ${eb} × 0,75 = ${nf(eb*0.75)} M€. ROIC = ${nf(eb*0.75)} / ${nf(ic)} = ${nf(eb*0.75/ic*100,1)} %.`}}},
 {k:'capm',f:'wacc',d:4,g:R=>{const sr=rnd(R,2,5,0.5),b=rnd(R,0.6,1.8,0.1),pr=rnd(R,4,6,0.5);if(b===1)return null;return{q:`Taux sans risque ${nf(sr)} %, bêta du titre ${nf(b)}, prime de risque du marché ${nf(pr)} %. Selon le MEDAF, quel est le coût des fonds propres ?`,a:sr+b*pr,dd:1,u:' %',w:[sr+pr,b*(sr+pr),sr*b+pr],x:`Coût des fonds propres = ${nf(sr)} + ${nf(b)} × ${nf(pr)} = ${nf(sr+b*pr,1)} %.`}}},
 {k:'actu',f:'dcf',d:3,g:R=>{const v=rnd(R,100,1000,10),r=rnd(R,4,12),n=rnd(R,2,8);const a=v/Math.pow(1+r/100,n);return{q:`Combien vaut aujourd'hui une somme de ${nf(v)} € reçue dans ${n} ans, actualisée à ${r} % par an ?`,a,dd:0,u:' €',w:[v*(1-r*n/100),v/(1+r*n/100),v/Math.pow(1+r/100,n-1)],x:`${nf(v)} / (1 + ${r} %)^${n} = ${nf(v)} / ${nf(Math.pow(1+r/100,n),3)} = ${nf(a,0)} €.`}}},
 {k:'peg',f:'peg',d:2,g:R=>{const pe=rnd(R,10,60),g=rnd(R,5,40);if(pe===g)return null;return{q:`Une action a un PER de ${pe} et une croissance attendue des bénéfices de ${g} % par an. Quel est son PEG ?`,a:pe/g,dd:2,u:'',w:[g/pe,pe/(g/100)/100,pe*g/100],x:`PEG = PER / croissance = ${pe} / ${g} = ${nf(pe/g,2)}.`}}},
 {k:'surprise',f:'surprise',d:1,g:R=>{const at=rnd(R,0.5,6,0.05),pu=+(at*(1+rnd(R,-15,25)/100)).toFixed(2);if(pu===at)return null;return{q:`Les analystes attendaient un BPA de ${nf(at)} $ et la société publie ${nf(pu)} $. Quelle est la surprise, en % ?`,a:(pu-at)/at*100,dd:1,u:' %',w:[(pu-at)/pu*100,(pu-at)*100,(pu-at)/at*10],x:`(${nf(pu)} - ${nf(at)}) / ${nf(at)} = ${nf((pu-at)/at*100,1)} %. On divise par l'attendu, pas par le publié.`}}},
 {k:'drawdown',f:'drawdown',d:1,g:R=>{const L=rnd(R,10,70,5);return{q:`Un portefeuille perd ${L} %. Quelle hausse faut-il ensuite pour revenir au point de départ ?`,a:L/(100-L)*100,dd:1,u:' %',w:[L,L*1.1,(100-L)/L*10],x:`Il reste ${100-L} sur 100. Pour revenir à 100 : 100 / ${100-L} - 1 = ${nf(L/(100-L)*100,1)} %.`}}},
 {k:'composes',f:'rendtotal',d:2,g:R=>{const c=rnd(R,1000,20000,1000),r=rnd(R,3,10),n=rnd(R,5,30,5);const a=c*Math.pow(1+r/100,n);return{q:`Tu places ${nf(c)} € à ${r} % par an pendant ${n} ans, en réinvestissant les intérêts. Quel capital obtiens-tu à la fin ?`,a,dd:0,u:' €',w:[c*(1+r*n/100),a-c,c*Math.pow(1+r/100,n-1)],x:`${nf(c)} × (1 + ${r} %)^${n} = ${nf(a,0)} €. Sans réinvestir, on n'aurait que ${nf(c*(1+r*n/100),0)} €.`}}},
 {k:'double',f:'rendtotal',d:1,g:R=>{const r=rnd(R,2,12);const a=Math.log(2)/Math.log(1+r/100);return{q:`À ${r} % par an, intérêts réinvestis, en combien d'années environ un capital double-t-il ?`,a,dd:0,u:' ans',w:[100/r,50/r,2*r],x:`Règle de 72 : 72 / ${r} ≈ ${nf(72/r,1)} ans (calcul exact : ${nf(a,1)} ans). 100 / ${r} oublie les intérêts composés.`}}},
 {k:'duration',f:'duration',d:2,g:R=>{const D=rnd(R,2,18),dy=rnd(R,0.25,1.5,0.25)*(R()<0.6?1:-1);return{q:`Une obligation a une duration de ${D}. Les taux du marché ${dy>0?'montent':'baissent'} de ${nf(Math.abs(dy))} point. De combien varie, à peu près, son prix ?`,a:-D*dy,dd:2,u:' %',w:[D*dy,-dy,-D*dy/10],x:`Variation ≈ - duration × variation des taux = - ${D} × ${nf(dy)} = ${nf(-D*dy,2)} %. Prix et taux bougent en sens inverse.`}}},
 {k:'tauxreel',f:'tauxreel',d:2,g:R=>{const n=rnd(R,1,8,0.5),i=rnd(R,0.5,6,0.5);if(n===i)return null;return{q:`Une obligation rapporte ${nf(n)} % par an et l'inflation attendue est de ${nf(i)} %. Quel est, à peu près, son taux réel ?`,a:n-i,dd:1,u:' %',w:[n+i,n/i,i-n],x:`Taux réel ≈ nominal - inflation = ${nf(n)} - ${nf(i)} = ${nf(n-i,1)} %.`}}},
 {k:'pb',f:'pb_base',d:1,g:R=>{const a=rnd(R,1,6,0.05),dl=rnd(R,-0.75,0.75,0.05);if(!dl)return null;const b=+(a+dl).toFixed(2);return{q:`Un taux passe de ${nf(a)} % à ${nf(b)} %. De combien a-t-il varié, en points de base ?`,a:dl*100,dd:0,u:' pb',w:[dl,dl*10,dl/a*100],x:`1 point de pourcentage = 100 points de base. ${nf(dl)} point = ${nf(dl*100,0)} pb.`}}},
 {k:'beta',f:'beta',d:2,g:R=>{const b=rnd(R,0.4,2,0.1),m=rnd(R,-8,8);if(!m||b===1)return null;return{q:`Un titre a un bêta de ${nf(b)}. Le marché fait ${sg(m)} %. Quel mouvement du titre est attendu du seul fait du marché ?`,a:b*m,dd:1,u:' %',w:[m,m/b,m+b],x:`${nf(b)} × ${m} = ${nf(b*m,1)} %. Ce qui dépasse ce chiffre est propre au titre.`}}},
 {k:'alpha',f:'alpha',d:3,g:R=>{const b=rnd(R,0.6,1.6,0.1),m=rnd(R,-5,20),r=+(b*m+rnd(R,-5,5)).toFixed(0);if(b===1)return null;return{q:`Ton portefeuille a un bêta de ${nf(b)}. Il fait ${sg(r)} % sur l'année pendant que le marché fait ${sg(m)} %. Quel est ton alpha approximatif ?`,a:r-b*m,dd:1,u:' pts',w:[r-m,r-m/b,b*m],x:`Attendu du marché : ${nf(b)} × ${m} = ${nf(b*m,1)} %. Alpha ≈ ${r} - ${nf(b*m,1)} = ${nf(r-b*m,1)} points.`}}},
 {k:'sharpe',f:'sharpe',d:3,g:R=>{const r=rnd(R,4,20),rf=rnd(R,1,4),v=rnd(R,8,30);return{q:`Une stratégie rapporte ${r} % par an, le taux sans risque est de ${rf} % et sa volatilité de ${v} %. Quel est son ratio de Sharpe ?`,a:(r-rf)/v,dd:2,u:'',w:[r/v,v/(r-rf),(r-rf)/v*10],x:`Sharpe = (rendement - sans risque) / volatilité = (${r} - ${rf}) / ${v} = ${nf((r-rf)/v,2)}.`}}},
 {k:'volan',f:'volatilite',d:3,g:R=>{const d=rnd(R,0.5,4,0.1);return{q:`Un titre a une volatilité quotidienne de ${nf(d)} %. Quelle est, à peu près, sa volatilité annualisée, avec 252 séances par an ?`,a:d*Math.sqrt(252),dd:0,u:' %',w:[d*252,d*12,d*Math.sqrt(52)],x:`On multiplie par la racine du nombre de séances : ${nf(d)} × √252 ≈ ${nf(d)} × 15,9 = ${nf(d*Math.sqrt(252),0)} %.`}}},
 {k:'taille',f:'taille',d:2,g:R=>{const c=rnd(R,5000,50000,1000),rk=rnd(R,0.5,2,0.5),e=rnd(R,20,200),sd=rnd(R,1,Math.max(2,Math.round(e*0.12)));const a=Math.floor(c*rk/100/sd);if(!a)return null;return{q:`Tu as ${nf(c)} € et acceptes de perdre ${nf(rk)} % du capital par idée. Tu entres à ${e} € avec un stop à ${e-sd} €. Combien d'actions peux-tu prendre au maximum ?`,a,dd:0,u:' actions',w:[Math.floor(c*rk/100/e),Math.floor(c/e),Math.floor(c*rk/100/(e-sd))],x:`Risque en euros : ${nf(c)} × ${nf(rk)} % = ${nf(c*rk/100)} €. Risque par action : ${e} - ${e-sd} = ${sd} €. ${nf(c*rk/100)} / ${sd} = ${a} actions (arrondi en dessous).`}}},
 {k:'rr',f:'rr',d:2,g:R=>{const e=rnd(R,20,200),r=rnd(R,1,Math.max(2,Math.round(e*0.08))),k=rnd(R,-1,4,0.5);if(!k)return null;const x=e+k*r;return{q:`Tu entres à ${e} € avec un stop à ${e-r} € (ce risque vaut 1R), puis tu sors à ${nf(x)} €. Quel est ton résultat en multiple de R ?`,a:k,dd:1,u:' R',w:[(x-e)/e*100,(x-e)/(e-r)*10,x-e],x:`R = ${e} - ${e-r} = ${r} €. Résultat : (${nf(x)} - ${e}) / ${r} = ${nf(k,1)} R.`}}},
 {k:'equilibre',f:'rr',d:3,g:R=>{const k=rnd(R,1,5,0.5);return{q:`Un trade vise un gain de ${nf(k)} fois le risque pris. Quel taux de réussite faut-il au minimum pour être à l'équilibre, hors frais ?`,a:100/(1+k),dd:1,u:' %',w:[100/k,50,100*k/(1+k)],x:`À l'équilibre : p × ${nf(k)} = (1 - p) × 1, donc p = 1 / (1 + ${nf(k)}) = ${nf(100/(1+k),1)} %.`}}},
 {k:'esperance',f:'esperance',d:2,g:R=>{const p=rnd(R,30,70,5),g=rnd(R,1,6,0.5),l=rnd(R,1,4,0.5);const a=p/100*g-(1-p/100)*l;return{q:`Une méthode gagne ${p} % du temps en moyenne ${nf(g)} %, et perd le reste du temps en moyenne ${nf(l)} %. Quelle est son espérance par trade, avant frais ?`,a,dd:2,u:' %',w:[p/100*g,g-l,p/100*(g-l)],x:`${p} % × ${nf(g)} - ${100-p} % × ${nf(l)} = ${nf(p/100*g,3)} - ${nf((1-p/100)*l,3)} = ${nf(a,2)} %.`}}},
 {k:'levier',f:'levier',d:3,g:R=>{const lv=rnd(R,2,10),dr=rnd(R,3,20);if(lv*dr>=100)return null;return{q:`Tu prends une position avec un levier de ${lv}, et le titre baisse de ${dr} %. Combien perds-tu sur ton capital ?`,a:-lv*dr,dd:0,u:' %',w:[-dr,-dr/lv,-lv*dr/2],x:`Perte = levier × baisse = ${lv} × ${dr} % = ${lv*dr} % du capital.`}}},
 {k:'kelly',f:'kelly',d:5,g:R=>{const p=rnd(R,45,70,5)/100,b=rnd(R,1.5,3,0.5);const a=(b*p-(1-p))/b*100;if(a<=0)return null;return{q:`Un pari gagne avec une probabilité de ${nf(p*100)} % et rapporte ${nf(b)} fois la mise en cas de gain. Quelle fraction du capital donne la formule de Kelly ?`,a,dd:1,u:' %',w:[(b*p-(1-p))*100,p*100,(p-(1-p))*100],x:`f = (b × p - q) / b = (${nf(b)} × ${nf(p)} - ${nf(1-p)}) / ${nf(b)} = ${nf(a,1)} %.`}}},
 {k:'eurusd',f:'eurusd',d:3,g:R=>{const pu=rnd(R,-15,25),e0=rnd(R,1.02,1.18,0.01),e1=+(e0+rnd(R,-0.08,0.08,0.01)).toFixed(2);if(e0===e1||!pu)return null;const a=((1+pu/100)*e0/e1-1)*100;return{q:`Une action américaine fait ${sg(pu)} % en dollars. Pendant ce temps, l'EUR/USD passe de ${nf(e0)} à ${nf(e1)}. Quelle est ta performance en euros ?`,a,dd:1,u:' %',w:[pu,((1+pu/100)*e1/e0-1)*100,pu+(e1/e0-1)*100],x:`En euros : (1 + ${nf(pu)} %) × ${nf(e0)} / ${nf(e1)} - 1 = ${nf(a,1)} %. ${e1>e0?'L\'euro monte, donc chaque dollar vaut moins d\'euros : perte de change.':'L\'euro baisse, donc chaque dollar vaut plus d\'euros : gain de change.'}`}}},
 {k:'fisccto',f:'fisc_cto',d:1,g:R=>{const g=rnd(R,500,20000,100);return{q:`Tu réalises ${nf(g)} € de plus-value en 2026 sur un compte-titres, imposée à la flat tax. Combien paies-tu au total ?`,a:g*0.314,dd:0,u:' €',w:[g*0.3,g*0.128,g*0.186],x:`31,4 % (12,8 % d'impôt sur le revenu + 18,6 % de prélèvements sociaux) × ${nf(g)} = ${nf(g*0.314,0)} €.`}}},
 {k:'pea',f:'fisc_pea_tax',d:3,g:R=>{const V=rnd(R,10000,90000,5000),W=V+rnd(R,5000,60000,5000),X=rnd(R,2000,Math.min(30000,W),1000);const gain=X*(W-V)/W;return{q:`Ton PEA a plus de 5 ans : tu y as versé ${nf(V)} € et il vaut ${nf(W)} €. Tu retires ${nf(X)} €. Combien de prélèvements sociaux (18,6 %) dois-tu sur ce retrait ?`,a:gain*0.186,dd:0,u:' €',w:[X*0.186,(W-V)*0.186,gain*0.314],x:`Part de gain dans le plan : (${nf(W)} - ${nf(V)}) / ${nf(W)} = ${nf((W-V)/W*100,1)} %. Gain contenu dans le retrait : ${nf(gain,0)} € ; × 18,6 % = ${nf(gain*0.186,0)} €.`}}},
 {k:'spread',f:'spread',d:2,g:R=>{const mid=rnd(R,2,200,0.5),s=rnd(R,0.02,0.6,0.01)*mid/100;const bid=+(mid-s/2).toFixed(2),ask=+(mid+s/2).toFixed(2);if(ask<=bid)return null;const a=(ask-bid)/((ask+bid)/2)*100;return{q:`Le meilleur acheteur propose ${nf(bid)} € et le meilleur vendeur ${nf(ask)} €. Que représente l'écart (spread) en % du prix milieu ?`,a,dd:2,u:' %',w:[(ask-bid)*100,a/2,a*10],x:`(${nf(ask)} - ${nf(bid)}) / ${nf((ask+bid)/2,3)} = ${nf(a,2)} %. C'est le coût d'un aller-retour immédiat, avant frais.`}}},
 {k:'bfr',f:'bfr',d:2,g:R=>{const s=rnd(R,20,200,5),c=rnd(R,20,200,5),f=rnd(R,20,200,5);return{q:`Une entreprise a ${s} M€ de stocks, ${c} M€ de créances clients et ${f} M€ de dettes fournisseurs. Quel est son besoin en fonds de roulement (BFR) ?`,a:s+c-f,dd:0,u:' M€',w:[s+c+f,s-c+f,c-f],x:`BFR = stocks + créances clients - dettes fournisseurs = ${s} + ${c} - ${f} = ${s+c-f} M€.`}}},
 {k:'goodwill',f:'fondspropres',d:3,g:R=>{const p=rnd(R,2,30,0.5),an=rnd(R,0.5,p*0.8,0.5);return{q:`Une entreprise rachète une cible pour ${nf(p)} Md$, alors que les actifs nets de la cible valent ${nf(an)} Md$. Quel goodwill inscrit-elle à son bilan ?`,a:p-an,dd:1,u:' Md$',w:[p+an,an,p/an],x:`Goodwill = prix payé - actifs nets = ${nf(p)} - ${nf(an)} = ${nf(p-an,1)} Md$.`}}},
 {k:'couverture',f:'liquidite_ratios',d:2,g:R=>{const e=rnd(R,20,400,10),i=rnd(R,5,80,5);if(e===i)return null;return{q:`Une entreprise dégage ${e} M€ de résultat opérationnel et paie ${i} M€ d'intérêts. Combien de fois ses intérêts sont-ils couverts ?`,a:e/i,dd:1,u:' fois',w:[i/e,(e-i)/i,(e-i)/10],x:`Couverture = résultat opérationnel / intérêts = ${e} / ${i} = ${nf(e/i,1)} fois.`}}},
 {k:'cfo',f:'cfo',d:2,g:R=>{const rn=rnd(R,20,300,5),am=rnd(R,5,100,5),db=rnd(R,-40,40,5);if(!db)return null;return{q:`Une entreprise affiche ${rn} M€ de résultat net et ${am} M€ d'amortissements, et son BFR ${db>0?'augmente':'baisse'} de ${Math.abs(db)} M€. Quel est son flux de trésorerie d'exploitation ?`,a:rn+am-db,dd:0,u:' M€',w:[rn+am+db,rn-am-db,rn+am],x:`Flux = résultat net + amortissements - hausse du BFR = ${rn} + ${am} - (${db}) = ${rn+am-db} M€. Un BFR qui monte immobilise du cash.`}}},
 {k:'leverop',f:'levier_op',d:3,g:R=>{const F0=rnd(R,20,60,5),v=rnd(R,20,50,5),a=100,b=rnd(R,105,130,5);const r0=a-F0-a*v/100,r1=b-F0-b*v/100;if(r0<=0)return null;return{q:`Une entreprise a ${F0} de coûts fixes et des coûts variables égaux à ${v} % du chiffre d'affaires. Son chiffre d'affaires passe de 100 à ${b}. De combien progresse son résultat, en % ?`,a:(r1-r0)/r0*100,dd:0,u:' %',w:[b-100,(b-100)*(1-v/100),(r1-r0)],x:`Avant : 100 - ${F0} - ${v} = ${nf(r0)}. Après : ${b} - ${F0} - ${nf(b*v/100)} = ${nf(r1)}. Progression : ${nf((r1-r0)/r0*100,0)} %, bien plus que les ${b-100} % du chiffre d'affaires.`}}},
 {k:'pbank',f:'pb',d:2,g:R=>{const c=rnd(R,5,120,5),cp=rnd(R,10,150,5);if(c===cp)return null;return{q:`Une banque vaut ${c} Md€ en Bourse et ses capitaux propres comptables s'élèvent à ${cp} Md€. Quel est son ratio cours sur valeur comptable (P/B) ?`,a:c/cp,dd:2,u:'',w:[cp/c,c-cp,c/cp*10],x:`P/B = capitalisation / capitaux propres = ${c} / ${cp} = ${nf(c/cp,2)}.`}}},
 {k:'contrib',f:'indice',d:2,g:R=>{const w=rnd(R,1,12,0.5),c=rnd(R,-10,10);if(!c)return null;return{q:`Une société pèse ${nf(w)} % d'un indice et son cours fait ${sg(c)} % sur la journée. Quelle est sa contribution à la variation de l'indice ?`,a:w*c/100,dd:2,u:' %',w:[c,w*c/10,c/w],x:`Contribution = poids × variation = ${nf(w)} % × ${c} % = ${nf(w*c/100,2)} point de %.`}}},
 {k:'gap',f:'gap',d:2,g:R=>{const c=rnd(R,10,200),o=+(c*(1+rnd(R,-12,12)/100)).toFixed(1);if(o===c)return null;return{q:`Un titre a clôturé à ${nf(c)} la veille et ouvre ce matin à ${nf(o)}. Quel est le gap d'ouverture, en % ?`,a:(o-c)/c*100,dd:1,u:' %',w:[(o-c)/o*100,o-c,(c-o)/c*100],x:`(${nf(o)} - ${nf(c)}) / ${nf(c)} = ${nf((o-c)/c*100,1)} %.`}}},
 {k:'atr',f:'atr',d:2,g:R=>{const p=rnd(R,20,300),at=rnd(R,0.5,p*0.06,0.1);return{q:`Une action cote ${nf(p)} € et son ATR (amplitude moyenne d'une journée) vaut ${nf(at)} €. Combien représente l'ATR en % du cours ?`,a:at/p*100,dd:2,u:' %',w:[at,p/at,at/p*10],x:`${nf(at)} / ${nf(p)} = ${nf(at/p*100,2)} %.`}}},
 {k:'volrel',f:'volume',d:1,g:R=>{const m=rnd(R,0.5,10,0.5),k=rnd(R,0.3,4,0.1),v=+(m*k).toFixed(1);if(v===m)return null;return{q:`Une action échange ${nf(v)} millions de titres aujourd'hui, contre ${nf(m)} millions en moyenne sur 20 jours. Quel est son volume relatif ?`,a:v/m,dd:2,u:'',w:[m/v,v-m,v*m/10],x:`Volume relatif = volume du jour / moyenne = ${nf(v)} / ${nf(m)} = ${nf(v/m,2)}.`}}},
 {k:'forcerel',f:'force_rel',d:1,g:R=>{const t=rnd(R,-10,20),i=rnd(R,-8,15);if(t===i)return null;return{q:`Sur la période, un titre fait ${sg(t)} % pendant que son indice fait ${sg(i)} %. Quelle est sa performance relative, en points ?`,a:t-i,dd:0,u:' pts',w:[t+i,i-t,t],x:`Relative = titre - indice = ${t} - (${i}) = ${t-i} points.`}}},
 {k:'callpnl',f:'call',d:3,g:R=>{const K=rnd(R,80,140,5),pr=rnd(R,1,10,0.5),S=rnd(R,60,170,5);const a=(Math.max(S-K,0)-pr)*100;return{q:`Tu prends 1 contrat de call (100 actions) de prix d'exercice ${K} $, payé ${nf(pr)} $ de prime par action. À l'échéance, l'action vaut ${S} $. Quel est le résultat du contrat ?`,a,dd:0,u:' $',w:[(S-K)*100,Math.max(S-K,0)*100,(Math.max(S-K,0)-pr)],x:`Valeur à l'échéance : max(${S} - ${K}, 0) = ${Math.max(S-K,0)} $ par action. Moins la prime ${nf(pr)} $, fois 100 actions : ${nf(a,0)} $.${S<=K?' Le call expire sans valeur : la perte est la prime.':''}`}}},
 {k:'putpnl',f:'put',d:3,g:R=>{const K=rnd(R,60,120,5),pr=rnd(R,1,8,0.5),S=rnd(R,40,140,5);const a=(Math.max(K-S,0)-pr)*100;return{q:`Tu prends 1 contrat de put (100 actions) de prix d'exercice ${K} $, payé ${nf(pr)} $ de prime par action. À l'échéance, l'action vaut ${S} $. Quel est le résultat du contrat ?`,a,dd:0,u:' $',w:[(K-S)*100,Math.max(K-S,0)*100,(S-K-pr)*100],x:`Valeur : max(${K} - ${S}, 0) = ${Math.max(K-S,0)} $ par action, moins ${nf(pr)} $ de prime, fois 100 : ${nf(a,0)} $.`}}},
 {k:'pointmort',f:'call',d:2,g:R=>{const K=rnd(R,20,200,5),pr=rnd(R,0.5,12,0.5),call=R()<0.5;return{q:`Tu prends un ${call?'call':'put'} de prix d'exercice ${K} $ en payant ${nf(pr)} $ de prime. À l'échéance, à quel cours de l'action rentres-tu dans tes frais ?`,a:call?K+pr:K-pr,dd:2,u:' $',w:[call?K-pr:K+pr,K,call?K+2*pr:K-2*pr],x:`${call?'Call : prix d\'exercice + prime':'Put : prix d\'exercice - prime'} = ${nf(call?K+pr:K-pr)} $.`}}},
 {k:'delta',f:'delta',d:3,g:R=>{const dl=rnd(R,0.1,0.9,0.05),ds=rnd(R,0.5,6,0.5);return{q:`Un call a un delta de ${nf(dl)} et l'action monte de ${nf(ds)} $. De combien varie, à peu près, la prime du call ?`,a:dl*ds,dd:2,u:' $',w:[ds,ds/dl,dl*ds*100],x:`Variation ≈ delta × mouvement = ${nf(dl)} × ${nf(ds)} = ${nf(dl*ds,2)} $ par action.`}}},
 {k:'theta',f:'theta',d:3,g:R=>{const p=rnd(R,1,10,0.5),th=rnd(R,0.02,0.15,0.01),n=rnd(R,3,20);if(th*n>=p)return null;return{q:`Une option vaut ${nf(p)} $ et son theta est de -${nf(th)} $ par jour. Que vaut-elle environ ${n} jours plus tard, si rien d'autre ne change ?`,a:p-th*n,dd:2,u:' $',w:[p-th,p+th*n,p*(1-th*n)],x:`${nf(p)} - ${n} × ${nf(th)} = ${nf(p-th*n,2)} $. Le temps grignote la prime chaque jour.`}}},
 {k:'straddle',f:'whisper',d:4,g:R=>{const p=rnd(R,20,300,5),s=+(p*rnd(R,3,15)/100).toFixed(1);return{q:`Une action cote ${nf(p)} $ et un straddle à la monnaie (un call plus un put) sur la publication coûte ${nf(s)} $. Quel mouvement le marché attend-il environ ?`,a:s/p*100,dd:1,u:' %',w:[s/p*50,p/s,s],x:`Mouvement attendu ≈ prix du straddle / cours = ${nf(s)} / ${nf(p)} = ±${nf(s/p*100,1)} %.`}}},
 {k:'couts',f:'couts',d:2,g:R=>{const c=rnd(R,0.1,1,0.1),n=rnd(R,10,100,5);return{q:`Tu paies ${nf(c)} % de coûts par aller-retour et en fais ${n} par an. Combien te coûtent ces allers-retours sur l'année, en % du capital ?`,a:c*n,dd:1,u:' %',w:[c,c*n/2,c*n*2],x:`${nf(c)} % × ${n} = ${nf(c*n,1)} % par an : c'est ce qu'il faut battre avant de gagner quoi que ce soit.`}}},
 /* métiers, thèses, lecture de TRADY, tests et risque (23 déc. 2026) */
 {k:'coeffexp',f:'bk_coeff',d:2,g:R=>{const r=rnd(R,8,60),c=Math.round(r*rnd(R,42,72)/100);return{q:`Une banque encaisse ${r} Md€ de revenus sur le trimestre et dépense ${c} Md€ en frais de fonctionnement. Quel est son coefficient d'exploitation ?`,a:c/r*100,dd:0,u:' %',w:[(r-c)/r*100,r/c*100,c/r*50],x:`Frais / revenus = ${c} / ${r} = ${nf(c/r*100,0)} %. Il reste ${nf(100-c/r*100,0)} % des revenus avant les provisions pour impayés et l'impôt.`}}},
 {k:'combine',f:'ass_combine',d:2,g:R=>{const p=rnd(R,200,3000,50),s=Math.round(p*rnd(R,55,78)/100),fr=Math.round(p*rnd(R,18,32)/100);return{q:`Un assureur encaisse ${nf(p)} M€ de primes. Il rembourse ${nf(s)} M€ de sinistres et dépense ${nf(fr)} M€ de frais. Quel est son ratio combiné ?`,a:(s+fr)/p*100,dd:1,u:' %',w:[s/p*100,(p-s-fr)/p*100,(s-fr)/p*100],x:`(${nf(s)} + ${nf(fr)}) / ${nf(p)} = ${nf((s+fr)/p*100,1)} %. ${s+fr>p?'Au-dessus de 100 %, l\'assurance elle-même perd de l\'argent.':'Sous 100 %, l\'assurance elle-même gagne de l\'argent, avant les revenus des placements.'}`}}},
 {k:'jstock',f:'stock_puces',d:3,g:R=>{const st=rnd(R,2,40),c=rnd(R,2,30);return{q:`Un fabricant de puces a ${st} Md$ de stocks. Son coût des ventes est de ${c} Md$ sur un trimestre de 91 jours. Combien de jours de ventes ses stocks couvrent-ils ?`,a:st/c*91,dd:0,u:' jours',w:[c/st*91,st/c*365,st*c],x:`Stocks / coût des ventes × nombre de jours = ${st} / ${c} × 91 = ${nf(st/c*91,0)} jours. Le coût du trimestre va avec les 91 jours du trimestre, pas avec 365.`}}},
 {k:'nrr',f:'nrr',d:3,g:R=>{const b=rnd(R,10,200,5),p=rnd(R,2,15),a=rnd(R,3,35),nv=rnd(R,5,30);if(p===a)return null;const pe=b*p/100,aj=b*a/100;return{q:`Il y a un an, les clients d'un éditeur de logiciels payaient ${b} M€ par an. Depuis, des départs ont retiré ${nf(pe,2)} M€ et les clients restants ont ajouté ${nf(aj,2)} M€. De nouveaux clients apportent aussi ${nv} M€. Quelle est la rétention nette (NRR) ?`,a:100-p+a,dd:0,u:' %',w:[100-p,100+a,(b-pe+aj+nv)/b*100],x:`(${b} - ${nf(pe,2)} + ${nf(aj,2)}) / ${b} = ${nf(100-p+a,0)} %. Les nouveaux clients ne comptent pas : on mesure seulement ceux d'il y a un an.`}}},
 {k:'regle40',f:'regle40',d:1,g:R=>{const c=rnd(R,5,60),m=rnd(R,-30,40);if(!m)return null;return{q:`Un éditeur de logiciels grandit de ${c} % par an et sa marge de trésorerie disponible est de ${m} %. Quel est son score à la règle de 40 ?`,a:c+m,dd:0,u:'',w:[c-m,c,(c+m)/2],x:`Croissance + marge = ${c} + (${m}) = ${c+m}. Le repère habituel est 40${c+m>=40?', il est atteint':', il n\'est pas atteint'}.`}}},
 {k:'btb',f:'carnet_ratio',d:1,g:R=>{const f=rnd(R,5,40),c=rnd(R,4,50);if(f===c)return null;return{q:`Un fabricant d'équipements reçoit ${c} Md€ de commandes sur le trimestre et en livre ${f} Md€. Quel est son ratio des commandes sur les livraisons (book to bill) ?`,a:c/f,dd:2,u:'',w:[f/c,c/(c+f),c-f],x:`Commandes / livraisons = ${c} / ${f} = ${nf(c/f,2)}. ${c>f?'Au-dessus de 1, le carnet grossit.':'Sous 1, le carnet se vide.'}`}}},
 {k:'pistecash',f:'bio_tresor',d:1,g:R=>{const c=rnd(R,40,600,10),b=rnd(R,10,90,5);if(c/b<1)return null;return{q:`Une biotech sans revenu dispose de ${c} M$ et dépense ${b} M$ par trimestre. Pendant combien de mois environ peut-elle tenir sans lever d'argent ?`,a:c/b*3,dd:0,u:' mois',w:[c/b,c/b*12,b/c*100],x:`${c} / ${b} = ${nf(c/b,1)} trimestres, soit ${nf(c/b*3,0)} mois. Elle lèvera sans doute de l'argent bien avant.`}}},
 {k:'dilution',f:'bio_dilution',d:2,g:R=>{const n=rnd(R,20,200,5),e=rnd(R,5,100,5);return{q:`Une biotech compte ${n} millions d'actions et en émet ${e} millions de nouvelles. Tu ne participes pas à l'opération. De combien ta part de la société est-elle réduite ?`,a:e/(n+e)*100,dd:1,u:' %',w:[e/n*100,n/(n+e)*100,e/(n+e)*50],x:`Nouvelles actions / total après l'opération = ${e} / ${n+e} = ${nf(e/(n+e)*100,1)} %. On divise par le nouveau total, pas par l'ancien.`}}},
 {k:'probadj',f:'bio_valeur',d:3,g:R=>{const v=rnd(R,500,5000,100),p=rnd(R,10,70,5),c=rnd(R,20,Math.max(30,Math.round(v*p/100*0.6)),10);return{q:`Un médicament vaudrait ${nf(v)} M$ s'il était autorisé. Ses chances sont estimées à ${p} % et il reste ${c} M$ d'essais à payer dans tous les cas. Quelle est sa valeur ajustée du risque ?`,a:v*p/100-c,dd:0,u:' M$',w:[v*p/100,v-c,(v-c)*p/100],x:`${nf(v)} × ${p} % - ${c} = ${nf(v*p/100)} - ${c} = ${nf(v*p/100-c,0)} M$. Les essais sont payés même en cas d'échec : on ne les multiplie pas par la probabilité.`}}},
 {k:'aisc',f:'mine_cout',d:3,g:R=>{const p=rnd(R,2500,4800,100),c=rnd(R,1200,2300,50),v=rnd(R,5,20,5)*(R()<0.5?1:-1);const a=p*v/100/(p-c)*100;return{q:`Une mine d'or a un coût complet de ${nf(c)} $ par once et l'once se négocie à ${nf(p)} $. L'or ${v>0?'monte':'baisse'} de ${Math.abs(v)} %, à coût inchangé. De combien varie la marge de la mine, en % ?`,a,dd:0,u:' %',w:[v,p*v/100/c*100,-a],x:`Marge avant : ${nf(p)} - ${nf(c)} = ${nf(p-c)} $. L'or varie de ${nf(p*v/100)} $, donc la marge aussi : ${nf(p*v/100)} / ${nf(p-c)} = ${nf(a,0)} %. La mine amplifie le mouvement de l'or.`}}},
 {k:'sensibaril',f:'petrole_seuil',d:2,g:R=>{const s=rnd(R,0.5,4,0.1),d=rnd(R,4,30,2)*(R()<0.5?1:-1);if(Math.abs(d)===10)return null;return{q:`Une compagnie pétrolière indique que 10 $ d'écart sur le baril change sa trésorerie annuelle de ${nf(s)} Md$. Le baril ${d>0?'monte':'baisse'} de ${Math.abs(d)} $. Quel est l'effet attendu sur un an ?`,a:s*d/10,dd:2,u:' Md$',w:[s*d,-s*d/10,s*Math.sign(d)],x:`${nf(s)} × (${d} / 10) = ${nf(s*d/10,2)} Md$. C'est un ordre de grandeur : la relation n'est pas exactement proportionnelle.`}}},
 {k:'invers',f:'th_prix',d:3,g:R=>{const a0=rnd(R,40,160,5),c=rnd(R,15,35,5),n=rnd(R,3,10);if(a0<=c)return null;const g=(Math.pow(a0/c,1/n)-1)*100;return{q:`Une action a un PER de ${a0}. Tu supposes qu'il reviendra à ${c} dans ${n} ans. Quelle croissance annuelle du bénéfice par action faut-il pour que le cours reste simplement au même niveau ?`,a:g,dd:0,u:' %',w:[(a0/c-1)*100/n,(a0/c-1)*100,g/2],x:`Le bénéfice doit être multiplié par ${a0} / ${c} = ${nf(a0/c,2)} en ${n} ans, soit environ ${nf(g,0)} % par an, intérêts composés. Et cela pour un gain nul.`}}},
 {k:'scen',f:'th_scenarios',d:2,g:R=>{const h=rnd(R,120,180,5),b=rnd(R,30,85,5),ph=rnd(R,15,45,5),pb=rnd(R,15,45,5),pm=100-ph-pb,a=(h*ph+100*pm+b*pb)/100;return{q:`Un titre cote 100 €. Tu estimes ${ph} % de chances qu'il vaille ${h} €, ${pm} % qu'il reste à 100 € et ${pb} % qu'il tombe à ${b} €. Quelle est sa valeur moyenne ?`,a,dd:1,u:' €',w:[(h+100+b)/3,(h*ph+b*pb)/(ph+pb),(h*pb+100*pm+b*ph)/100],x:`${ph} % × ${h} + ${pm} % × 100 + ${pb} % × ${b} = ${nf(a,1)} €. Chaque scénario compte selon sa probabilité, pas à parts égales.`}}},
 {k:'pernormal',f:'th_cycle',d:3,g:R=>{const m=rnd(R,2,10,0.5),k=rnd(R,2,4,0.5),pe=rnd(R,4,9),p=Math.round(m*k*pe);return{q:`Une entreprise cyclique gagne ${nf(m*k)} € par action cette année, au sommet du cycle, mais ${nf(m)} € en moyenne sur un cycle complet. Son cours est de ${p} €. Quel est son PER sur bénéfice moyen ?`,a:p/m,dd:1,u:'',w:[p/(m*k),p/(m*k+m)*2,m*k/m*10],x:`${p} / ${nf(m)} = ${nf(p/m,1)}. Le PER affiché, ${nf(p/(m*k),1)}, repose sur un bénéfice de sommet et paraît trompeusement bas.`}}},
 {k:'croisimpl',f:'tr_attendu',d:3,g:R=>{const f=rnd(R,10,40),t=rnd(R,12,80);if(t<=f)return null;return{q:`Une action a un PER passé de ${t} et un PER attendu de ${f}. Quelle hausse du bénéfice par action les analystes prévoient-ils ?`,a:(t/f-1)*100,dd:0,u:' %',w:[(1-f/t)*100,t-f,t/f*100],x:`Le cours est le même dans les deux ratios : ${t} / ${f} = ${nf(t/f,2)}, soit ${sg(+((t/f-1)*100).toFixed(0))} %.`}}},
 {k:'effbase',f:'effet_base',d:2,g:R=>{const b=rnd(R,-70,-20,5),h=rnd(R,20,150,5);const a=((1+b/100)*(1+h/100)-1)*100;if(Math.abs(a)<0.5)return null;return{q:`Le bénéfice d'une société recule de ${-b} % une année, puis augmente de ${h} % la suivante. Où en est-il par rapport à son point de départ ?`,a,dd:0,u:' %',w:[h+b,h,-a],x:`Partons de 100 : il tombe à ${100+b}, puis remonte à ${nf((100+b)*(1+h/100),1)}, soit ${sg(+a.toFixed(0))} %. On ne peut pas additionner les deux pourcentages.`}}},
 {k:'fauxpos',f:'essais_multiples',d:2,g:R=>{const n=rnd(R,20,600,20),s=[1,5,10][Math.floor(R()*3)];return{q:`Tu testes ${n} règles boursières qui n'ont aucune valeur, avec un seuil d'erreur de ${s} %. Combien paraîtront bonnes par pur hasard, en moyenne ?`,a:n*s/100,dd:1,u:'',w:[n*s/1000,s,n*(100-s)/100],x:`${n} × ${s} % = ${nf(n*s/100,1)}. Plus on fait d'essais, plus le hasard fabrique de faux gagnants.`}}},
 {k:'tstat',f:'score_t',d:4,g:R=>{const m=rnd(R,0.2,2,0.1),e=rnd(R,3,12),r=rnd(R,4,20),n=r*r;return{q:`Une méthode gagne en moyenne ${nf(m)} % par opération, avec un écart type de ${e} %, sur ${n} opérations. Quelle est sa statistique t ?`,a:m/e*r,dd:2,u:'',w:[m/e*n,m/e,e/m],x:`t = moyenne / écart type × √${n} = ${nf(m)} / ${e} × ${r} = ${nf(m/e*r,2)}. ${m/e*r>=2?'Au-dessus de 2, le résultat devient intéressant s\'il s\'agit du seul essai.':'Sous 2, on ne peut pas écarter le hasard.'}`}}},
 {k:'fraisligne',f:'frais_fixes',d:1,g:R=>{const L=rnd(R,50,1500,50);return{q:`Ton courtier prend 1 € par ordre. Tu ouvres puis fermes une ligne de ${nf(L)} €. Quel est le coût de cet aller-retour en % de la ligne, hors écart entre les prix ?`,a:2/L*100,dd:2,u:' %',w:[1/L*100,4/L*100,2/L*1000],x:`Deux ordres, soit 2 €. 2 / ${nf(L)} = ${nf(2/L*100,2)} %. Le titre doit monter d'au moins cela pour revenir à zéro.`}}},
 {k:'stopgap',f:'stop_gap',d:2,g:R=>{const m=rnd(R,500,5000,100),st=rnd(R,3,10),g=rnd(R,12,45);return{q:`Tu détiens ${nf(m)} € d'un titre avec un stop placé ${st} % sous le cours. Après une mauvaise annonce, il ouvre directement ${g} % plus bas. Combien perds-tu environ, hors frais ?`,a:m*g/100,dd:0,u:' €',w:[m*st/100,m*(g-st)/100,m*(g+st)/100],x:`Le stop part au premier prix disponible, donc vers -${g} % : ${nf(m)} × ${g} % = ${nf(m*g/100,0)} €, au lieu des ${nf(m*st/100,0)} € prévus.`}}},
 {k:'serie',f:'series',d:3,g:R=>{const r=rnd(R,1,10),n=rnd(R,4,10);const a=(1-Math.pow(1-r/100,n))*100;return{q:`Tu risques ${r} % de ton capital restant à chaque opération et tu perds ${n} fois de suite. Combien as-tu perdu au total ?`,a,dd:1,u:' %',w:[r*n,(1-Math.pow(1-r/100,n-1))*100,100-a],x:`Il reste ${nf(1-r/100,2)} multiplié ${n} fois par lui-même = ${nf(100-a,1)} % du capital, donc une perte de ${nf(a,1)} %.`}}},
 {k:'taillevol',f:'taille_vol',d:2,g:R=>{const e=rnd(R,10,60,5),v=rnd(R,0.5,6,0.5);return{q:`Tu acceptes qu'une ligne varie de ${e} € un jour ordinaire. Le titre bouge en moyenne de ${nf(v)} % par jour. Quelle taille de ligne choisir ?`,a:e/v*100,dd:0,u:' €',w:[e*v,e/v*10,e*100/(v+1)],x:`${e} / ${nf(v)} % = ${nf(e/v*100,0)} €. Plus le titre est nerveux, plus la ligne doit être petite.`}}},
 {k:'poidschoc',f:'risque_poids',d:2,g:R=>{const p=rnd(R,1,6,0.5),c=rnd(R,10,80,5);return{q:`Tu refuses de perdre plus de ${nf(p)} % de ton portefeuille sur un seul titre, qui pourrait chuter de ${c} % sur une mauvaise nouvelle. Quel poids maximal lui donner ?`,a:p/c*100,dd:1,u:' %',w:[p*c/100,c/p,p/c*50],x:`Poids = perte acceptée / chute possible = ${nf(p)} / ${c} = ${nf(p/c*100,1)} % du portefeuille.`}}},
 {k:'eqfrais',f:'esperance_nette',d:4,g:R=>{const g=rnd(R,2,12),l=rnd(R,1,8),c=rnd(R,0.2,0.9,0.1);if(g-c<=0)return null;const a=(l+c)/(g+l)*100;return{q:`Tu vises un gain de ${g} % avec un stop à -${l} %, et chaque aller-retour coûte ${nf(c)} % de frais. Quel taux de réussite faut-il pour finir à zéro ?`,a,dd:0,u:' %',w:[l/(g+l)*100,(g-c)/(g+l)*100,(l-c)/(g+l)*100],x:`Gain net ${nf(g-c,1)} %, perte nette ${nf(l+c,1)} %. ${nf(l+c,1)} / (${nf(g-c,1)} + ${nf(l+c,1)}) = ${nf(a,0)} %, contre ${nf(l/(g+l)*100,0)} % sans frais.`}}}
];
/* une version tirée au hasard d'un modèle ; inp : réponse à saisir au clavier au lieu de choisir */
function exoItem(R,want,inp){for(let t=0;t<40;t++){const gi=want!=null?want:Math.floor(R()*EXOS.length),G=EXOS[gi],e=G.g(R);if(!e||!isFinite(e.a))continue;
    const f2=v=>nf(+v.toFixed(e.dd),e.dd)+e.u,good=f2(e.a);const seen=new Set([good]),vals=[[e.a,good]];
    for(const w of (e.w||[])){if(vals.length>=4)break;if(!isFinite(w))continue;const s=f2(w);if(!seen.has(s)){seen.add(s);vals.push([w,s])}}
    for(const k of [1.1,0.9,1.2,0.8,1.3,0.7]){if(vals.length>=4)break;const v=e.a*k+(e.a===0?k-1:0),s=f2(v);if(!seen.has(s)){seen.add(s);vals.push([v,s])}}
    if(vals.length<4)continue;vals.sort((a,b)=>a[0]-b[0]);const ch=vals.map(v=>v[1]);
    return{kind:'x',gi,k:G.k,d:G.d,f:byId[G.f],q:e.q,ch,ok:ch.indexOf(good),x:e.x,a:e.a,dd:e.dd,u:e.u,inp:!!inp}}return null}

/* ---------- moteur de maîtrise (caché) ----------
   Une « fiche mémoire » par question rédigée (id:numéro) et par modèle de calcul (x:clé), dans learn.mx.i :
   s stabilité en jours, d difficulté FSRS (1 à 10), t dernier passage (jours), n passages, l oublis, ok dernière réponse, st rappel dans la séance.
   Mémoire : modèle FSRS (Ye et al., 2022 ; poids par défaut de FSRS 4.5), rappel R = (1 + t / 9S)^-1, révision quand R passe sous 90 %.
   Niveau : un score caché par thème (learn.mx.th) et un score global (learn.mx.g), sur l'échelle de Rasch (Elo).
   Une question nouvelle n'est proposée que si la chance de la savoir est d'environ 80 % : la difficulté monte en douceur.
   Choix d'une question : 1) une question ratée revient après 4 à 6 autres, et une autre question de la même notion revient avant (2 à 3 plus tard) ;
   2) sinon les questions dont le souvenir s'efface (R < 90 %) ; 3) sinon une nouvelle question au bon niveau ;
   entrelacement : jamais deux fois la même notion de suite, le même thème au plus deux fois de suite, aucune question vue dans les 25 dernières.
   Calculs : un sur quatre environ ; un calcul bien maîtrisé se fait ensuite au clavier, sans choix (rappel libre, plus exigeant que le QCM). */
const FW=[0.4872,1.4003,3.7145,13.8206,5.1618,1.2298,0.8975,0.031,1.6474,0.1367,1.0461,2.1072,0.0793,0.3246,1.587,0.2272,2.8755];
const jour=()=>Date.now()/864e5;
const clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const sig=x=>1/(1+Math.exp(-x));
function mx(){const s=st();const m=s.mx=s.mx||{};m.i=m.i||{};m.th=m.th||{};m.nt=m.nt||{};if(m.g==null)m.g=-1;m.seq=m.seq||0;m.h=m.h||[];m.nr=m.nr||{};return m}
const rappel=(c,now)=>c&&c.s?Math.pow(1+Math.max(0,(now||jour())-c.t)/(9*c.s),-1):0;
const d0=G=>clamp(FW[4]-Math.exp(FW[5]*(G-1))+1,1,10);
/* liste de toutes les questions possibles : rédigées puis modèles de calcul */
let ITEMS=null;
/* thèmes avancés : leurs questions arrivent un peu plus tard, une fois les bases installées */
const TIER={options:0.8,edge:0.5,valo:0.3,taux:0.3,publi:0.2,m_banque:0.3,m_tech:0.2,m_sante:0.2,m_reel:0.2,these:0.1};
function items(){if(ITEMS)return ITEMS;ITEMS=[];F.forEach(f=>f.q.forEach((q,i)=>ITEMS.push({key:f.id+':'+i,f,qi:i,p:f.p,b:(q[3]||f.n*1.5)-3+(TIER[f.p]||0)})));
  EXOS.forEach((G,gi)=>{const f=byId[G.f];if(f)ITEMS.push({key:'x:'+G.k,f,gi,p:f.p,b:G.d-3,x:1})});return ITEMS}
const keyOf=it=>it.kind==='x'?'x:'+it.k:it.f.id+':'+it.qi;
const niveau=p=>{const m=mx();return m.th[p]!=null?m.th[p]:m.g};
/* chance de savoir (sans le hasard du QCM) */
const pSait=(p,b)=>sig(niveau(p)-b);
/* mise à jour après une réponse : ok, durée en ms, saisie libre ou QCM */
function apprendreRep(key,p,b,ok,ms,libre){const m=mx(),now=jour(),c=m.i[key]||{n:0,l:0};
  const lent=ms>(key[0]==='x'?120000:35000),vite=ms<(key[0]==='x'?25000:7000);
  const G=!ok?1:lent?2:(vite&&c.n>0)?4:3;
  if(!c.s){c.s=ok?(libre?FW[2]:(G===4?FW[2]:FW[1])):FW[0];c.d=d0(ok?(G===4?4:3):1)}
  else{const R=rappel(c,now),el=now-c.t;
    if(!ok)c.s=Math.min(c.s,FW[11]*Math.pow(c.d,-FW[12])*(Math.pow(c.s+1,FW[13])-1)*Math.exp(FW[14]*(1-R)));
    else if(el>0.3)c.s=c.s*(1+Math.exp(FW[8])*(11-c.d)*Math.pow(c.s,-FW[9])*(Math.exp(FW[10]*(1-R))-1)*(G===2?FW[15]:1)*(G===4?FW[16]:1));
    c.d=clamp(FW[7]*d0(4)+(1-FW[7])*(c.d-FW[6]*(G-3)),1,10)}
  c.s=clamp(c.s,0.2,3650);c.t=now;c.n++;if(!ok)c.l++;c.ok=ok?1:0;
  /* rappel dans la séance : la question ratée revient après 4 à 6 autres ; une autre question de la notion avant */
  if(!ok&&c.rj!==TODAY){c.rj=TODAY;c.st=m.seq+4+Math.floor(Math.random()*3);if(!key.startsWith('x:'))m.nr[key.split(':')[0]]=m.seq+2}else delete c.st;
  m.i[key]=c;
  /* niveau caché : Elo avec la chance de deviner au QCM (1 sur 4) */
  const pk=pSait(p,b),pc=libre?pk:0.25+0.75*pk,nt=(m.nt[p]||0)+1;m.nt[p]=nt;
  const K=Math.max(0.2,1.2/(1+nt/8));m.th[p]=niveau(p)+K*((ok?1:0)-pc);m.g=clamp(m.g+0.5*K*((ok?1:0)-pc),-2,3);m.th[p]=clamp(m.th[p],-2,3)}
/* note cachée d'une notion (0 à 1) : souvenir actuel × solidité, moyenne sur ses questions */
function noteNotion(f){const m=mx(),now=jour();let s=0;f.q.forEach((q,i)=>{const c=m.i[f.id+':'+i];if(c&&c.s)s+=rappel(c,now)*(1-Math.exp(-c.s/10))});return s/f.q.length}
window.apMaitrise=function(){const o={};P.forEach(p=>{const fs=F.filter(f=>f.p===p.id);o[p.id]={note:Math.round(100*fs.reduce((a,f)=>a+noteNotion(f),0)/fs.length),niveau:+niveau(p.id).toFixed(2)}});return o};
function aRevoir(){const m=mx(),now=jour();return items().filter(x=>{const c=m.i[x.key];return c&&c.s&&rappel(c,now)<0.9})}
/* choix de la prochaine question ; mode 'rev' : d'abord ce qui s'efface */
function choisir(mode,exclu){const m=mx(),now=jour(),H=m.h,last=H[0]||'',lastF=H.slice(0,1).map(k=>(m.i[k]&&m.i[k].f)||k.split(':')[0]),lastP=H.slice(0,2).map(k=>(m.i[k]&&m.i[k].p)||'');
  const recent=new Set(H.slice(0,25).concat(exclu||[])),all=items();
  const nbX=H.slice(0,4).filter(k=>k[0]==='x').length,forceX=mode!=='rev'&&H.length>=5&&!H.slice(0,5).some(k=>k[0]==='x'),noX=nbX>=1&&!forceX;
  const ok=x=>!recent.has(x.key)&&!lastF.includes(x.f.id)&&!(x.x&&noX)&&!(forceX&&!x.x);
  /* 1) rappel dans la séance */
  const st=all.filter(x=>{const c=m.i[x.key];return c&&c.st!=null&&c.st<=m.seq&&x.key!==last}).sort((a,b)=>m.i[a.key].st-m.i[b.key].st);if(st.length)return st[0];
  const nr=Object.entries(m.nr).filter(([k,v])=>v<=m.seq).map(([k])=>k);
  for(const n of nr){delete m.nr[n];const sib=all.filter(x=>!x.x&&x.f.id===n&&x.key!==last&&!recent.has(x.key));if(sib.length)return sib[Math.floor(Math.random()*sib.length)];
    const fx=all.filter(x=>x.x&&x.f.id===n&&x.key!==last);if(fx.length)return fx[0]}
  const sc=[];
  for(const x of all){if(!ok(x))continue;const c=m.i[x.key];let v;
    if(c&&c.s){const R=rappel(c,now);if(R<0.9)v=2+(0.9-R)*3;else if(mode==='rev')continue;else if(now-c.t<0.5)continue;else v=0.05*(1-R)}
    else{if(mode==='rev')continue;const pk=pSait(x.p,x.b);if(pk<0.4)continue;v=1.2-Math.abs(pk-0.75)*2.5}
    if(lastP.includes(x.p)&&lastP[0]===lastP[1])v*=0.3;else if(lastP[0]===x.p)v*=0.7;
    if(!H.slice(0,10).some(k=>m.i[k]&&m.i[k].p===x.p))v*=1.25;
    sc.push([v*(0.75+Math.random()*0.5),x])}
  if(!sc.length){if(mode==='rev')return null;const nu=all.filter(x=>!m.i[x.key]&&!recent.has(x.key)).sort((a,b)=>pSait(b.p,b.b)-pSait(a.p,a.b));return nu[0]||all[Math.floor(Math.random()*all.length)]}
  sc.sort((a,b)=>b[0]-a[0]);return sc[0][1]}
/* transforme une entrée du moteur en question à afficher */
function versItem(x){const R=Math.random;if(x.x){const c=mx().i[x.key],libre=!!(c&&c.ok&&c.n>=2&&c.s>=4&&rappel(c)>0.8);return exoItem(R,x.gi,libre)}return qItem(x.f,x.qi,R)}
function noterVu(it){const m=mx(),k=keyOf(it);m.seq++;m.h=[k].concat(m.h.filter(x=>x!==k)).slice(0,40);const c=m.i[k];if(c){c.p=it.f&&it.f.p;c.f=it.f&&it.f.id}}
function repondu(it,ok,ms,libre){if(!it||!it.f)return;const k=keyOf(it),b=(it.kind==='x'?(it.d||2)-3:((it.f.q[it.qi]||[])[3]||it.f.n*1.5)-3)+(TIER[it.f.p]||0);apprendreRep(k,it.f.p,b,ok,ms||15000,libre);const c=mx().i[k];if(c){c.p=it.f.p;c.f=it.f.id}}
/* reprise de l'ancien suivi (boîtes de Leitner, score du QCM) au premier lancement */
function migrer(){const s=st();if(s.mx&&s.mx.v)return;const m=mx();m.v=1;const now=jour();
  for(const f of F){const c=learn.cartes[f.t];if(!c||!c.b)continue;const S=[0,1,3,7,14,30,60][c.b]||1,t=c.der?Date.parse(c.der)/864e5:now-1;
    f.q.forEach((q,i)=>{m.i[f.id+':'+i]={s:Math.max(0.5,S*0.6),d:5,t,n:1,l:0,ok:1,p:f.p}})}
  const q=s.qcm;if(q&&q.n>=20){const acc=q.ok/q.n;m.g=clamp(-1.2+3*(acc-0.6),-2,1)}}
window.apMerge=function(r){try{const R=r&&r.mx;if(!R||!R.i)return;const m=mx();
  for(const[k,v]of Object.entries(R.i)){const l=m.i[k];if(!l||(v.t||0)>(l.t||0))m.i[k]=v}
  const nR=Object.values(R.nt||{}).reduce((a,b)=>a+b,0),nL=Object.values(m.nt).reduce((a,b)=>a+b,0);if(nR>nL){m.th=R.th||m.th;m.nt=R.nt||m.nt;m.g=R.g!=null?R.g:m.g}
  if(r.style&&!st().style)learn.style=r.style}catch(e){}};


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
/* Apprendre, version 8 déc. 2026 (s) : aplats de couleur, icônes et fanions, pas de dégradé, pas de lien souligné */
#v-apprendre a,#ap-ov a{text-decoration:none}
#v-apprendre .ap-h{margin:0 0 8px}#v-apprendre .ap-h h2{margin:0}
.ap-h3{margin:20px 0 8px;font:800 18px var(--f-d)}
.ap-stats{gap:8px;margin:4px 0 10px;grid-auto-rows:1fr}.ap-stat{align-content:center}
.ap-stat{--sc:#2f7de1;display:grid;grid-template-columns:30px minmax(0,1fr);grid-template-rows:auto auto auto;column-gap:8px;align-items:center;padding:8px 10px;border-radius:12px;min-height:0;box-sizing:border-box}
.ap-stat:nth-child(1){--sc:#e8590c}.ap-stat:nth-child(2){--sc:#7a4bd1}.ap-stat:nth-child(3){--sc:#0b7a4b}.ap-stat:nth-child(4){--sc:#2f7de1}
.ap-stat .ap-ico{grid-row:1/3;width:30px;height:30px;border-radius:10px;background:var(--sc);color:#fff;display:grid;place-items:center}
.ap-stat .ap-ico svg{width:17px;height:17px}
.ap-stat b{font-size:16px;color:var(--ink)}.ap-stat>span:not(.ap-ico){align-self:start;white-space:normal;line-height:1.25;font-size:11.5px}
.ap-stat .ap-bar{grid-column:1/-1;margin-top:5px;height:5px;background:color-mix(in srgb,var(--sc) 14%,var(--card));border:0}.ap-stat .ap-bar i{background:var(--sc)}
.ap-go{gap:10px;margin:0 0 6px}
.ap-go button,.ap-go button.hot{--gc:#1864ab;position:relative;overflow:hidden;min-height:104px;justify-content:flex-end;gap:3px;padding:14px;border-radius:16px;background:var(--gc);color:#fff;border:0;box-shadow:0 3px 0 color-mix(in srgb,var(--gc) 60%,#000);transition:transform .1s,box-shadow .1s}
.ap-go button.hot{--gc:#ff2e7e}.ap-go button:nth-child(2){--gc:#0e8a8a}.ap-go button:nth-child(3){--gc:#d9480f}
.ap-go button b{font-size:16px}.ap-go button span,.ap-go button.hot span{color:rgba(255,255,255,.85);opacity:1}
.ap-go button svg{position:absolute;right:-10px;top:-10px;width:54px;height:54px;opacity:.16;pointer-events:none}.ap-go button b{padding-right:14px}
.ap-go button:active{transform:translateY(3px);box-shadow:none}
.ap-pc{background:color-mix(in srgb,var(--pc) 9%,var(--card));border-color:color-mix(in srgb,var(--pc) 32%,var(--line));padding-top:38px;min-height:150px;border-radius:18px}
.ap-pc:before{left:14px;width:20px;height:30px}
.ap-pc h4{color:color-mix(in srgb,var(--pc) 75%,var(--ink))}
.ap-pc .ap-bar{background:color-mix(in srgb,var(--pc) 15%,var(--card));border:0;height:7px}
.ap-node{border-left:4px solid var(--pc)}.ap-node.ok{background:color-mix(in srgb,var(--pc) 8%,var(--card))}
.ap-ex{background:color-mix(in srgb,#2f7de1 8%,var(--card));border-color:color-mix(in srgb,#2f7de1 30%,var(--line))}
.ap-trap{background:color-mix(in srgb,var(--warn) 9%,var(--card));border-radius:0 12px 12px 0;padding:10px 12px}
.ap-xp.good{background:color-mix(in srgb,var(--up) 8%,var(--card))}.ap-xp.bad{background:color-mix(in srgb,var(--down) 7%,var(--card))}
/* QCM illimité */
.ap-lu{display:flex;align-items:center;gap:8px;margin:22px 0 8px;font:600 13px var(--f-b);color:var(--mute)}
.ap-lu i{flex:none;width:20px;height:20px;border-radius:50%;background:conic-gradient(var(--pc) calc(var(--lp,0)*1%),var(--soft) 0);display:grid;place-items:center;font-style:normal;color:#fff;font-size:12px}
.ap-lu.ok{color:var(--up)}.ap-lu.ok i{background:var(--up)}.ap-lu.pop i{animation:qPop .42s cubic-bezier(.3,1.8,.5,1)}
.ap-nav3{display:flex;gap:8px;align-items:stretch;margin:0 0 10px}
.ap-prev{flex:none;width:56px;min-height:64px;justify-content:center;border-radius:16px;background:var(--card);color:var(--ink);border:1px solid var(--line);font:700 24px var(--f-d)}
.ap-next{flex:1;min-width:0;min-height:64px;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:10px 16px;border-radius:16px;background:var(--pc);color:#fff;border:0;box-shadow:0 3px 0 color-mix(in srgb,var(--pc) 60%,#000);text-align:left}
.ap-next span{min-width:0;font:700 15px/1.3 var(--f-b);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ap-next small{display:block;font:600 11.5px var(--f-b);letter-spacing:.05em;text-transform:uppercase;opacity:.8}
.ap-next b{flex:none;width:36px;height:36px;border-radius:50%;background:rgba(255,255,255,.2);display:grid;place-items:center;font-size:18px}
.ap-next:active{transform:translateY(3px);box-shadow:none}
.qcm{--pc:#1864ab;position:relative;max-width:720px;margin:0 0 14px;background:var(--card);border:1px solid var(--line);border-radius:18px;padding:16px 16px 12px;overflow:visible;transition:border-color .3s,box-shadow .3s}
.qcm:empty{display:none}
.qcm.feu{border-color:var(--hot);box-shadow:0 0 0 1px var(--hot)}
.qcm-pips{position:absolute;left:0;right:0;top:0;border-radius:17px 17px 0 0;overflow:hidden;display:grid;grid-template-columns:repeat(5,1fr);gap:3px;height:5px}
.qcm-pips i{background:var(--soft);transition:background .25s}.qcm-pips i.on{background:var(--ink)}.qcm.feu .qcm-pips i{background:var(--hot)}
.qcm-hd{display:flex;align-items:center;gap:10px;margin:0 0 10px;min-width:0}
.qcm-flag{flex:none;width:26px;height:34px;margin:-16px 0 0;padding-top:6px;box-sizing:border-box;background:var(--pc);color:#fff;display:flex;justify-content:center;clip-path:polygon(0 0,100% 0,100% 100%,50% 76%,0 100%);transition:background .3s}
.qcm-flag svg{width:14px;height:14px}
.qcm-hd b{font:800 17px var(--f-d);white-space:nowrap}
.qcm-tag{font-size:12.5px;font-weight:600;color:color-mix(in srgb,var(--pc) 75%,var(--ink));white-space:nowrap;overflow:hidden;text-overflow:ellipsis;min-width:0}
.qcm-combo{margin-left:auto;flex:none;font:700 13px var(--f-b);padding:4px 11px;border-radius:999px;border:1px solid var(--line);color:var(--mute);white-space:nowrap;transition:background .25s,color .25s,border-color .25s}
.qcm-combo.on{background:var(--ink);border-color:var(--ink);color:var(--bg)}
.qcm.feu .qcm-combo{background:var(--hot);border-color:var(--hot);color:#fff}
.qcm-combo.vib{animation:qVib var(--vs,.5s) linear infinite}
@keyframes qVib{0%,100%{transform:none}25%{transform:translate(calc(var(--sh,1)*-1px),calc(var(--sh,1)*.4px)) rotate(calc(var(--sh,1)*-1.2deg))}50%{transform:translate(calc(var(--sh,1)*.6px),calc(var(--sh,1)*-.5px))}75%{transform:translate(calc(var(--sh,1)*1px),calc(var(--sh,1)*.3px)) rotate(calc(var(--sh,1)*1.2deg))}}
.qcm-spark{position:absolute;width:6px;height:9px;margin:-4px 0 0 -3px;border-radius:50% 50% 50% 50%/60% 60% 40% 40%;pointer-events:none;z-index:2;animation:qSpark .75s ease-out forwards}
@keyframes qSpark{0%{opacity:0;transform:translate(0,0) scale(.6)}20%{opacity:1}100%{opacity:0;transform:translate(var(--dx),var(--dy)) scale(.3)}}
.qcm-cw{position:relative;margin-left:auto;flex:none;display:flex}
.qcm-cw .qcm-combo{margin-left:0;display:inline-flex;align-items:center;gap:4px;position:relative;z-index:1}.qcm-combo svg{width:14px;height:14px}
.qcm-orb{position:absolute;left:50%;top:50%;width:var(--od,64px);height:var(--od,64px);margin:calc(var(--od,64px)/-2) 0 0 calc(var(--od,64px)/-2);display:none;pointer-events:none;animation:qSpin var(--os,1.4s) linear infinite}
.qcm-orb i{position:absolute;width:9px;height:9px;margin:-4px 0 0 -4px;border-radius:50%;background:var(--oc,#f7931e)}
.qcm-orb i:nth-child(1){left:50%;top:0}.qcm-orb i:nth-child(2){left:100%;top:50%}.qcm-orb i:nth-child(3){left:50%;top:100%}.qcm-orb i:nth-child(4){left:0;top:50%}
.qcm-orb.o2{--od:96px;--os:.9s;--oc:#ff2e7e;animation-direction:reverse}.qcm-orb.o2 i{width:7px;height:7px;margin:-3px 0 0 -3px}
.qcm.l5 .qcm-orb.o1,.qcm.l10 .qcm-orb.o2{display:block}
.qcm.l10 .qcm-orb.o1{--os:.8s;--oc:#ffd43b}
@keyframes qSpin{to{transform:rotate(360deg)}}
.qcm.l20{animation:qGlow 1s ease-in-out infinite}
@keyframes qGlow{50%{box-shadow:0 0 0 4px color-mix(in srgb,var(--hot) 35%,transparent)}}
.qcm-flame{position:absolute;width:13px;height:13px;margin:-6px 0 0 -6px;border-radius:50% 0 50% 50%;pointer-events:none;z-index:2;animation:qFlame .9s ease-out forwards}
@keyframes qFlame{0%{opacity:0;transform:translate(0,0) rotate(-45deg) scale(.5)}25%{opacity:1}100%{opacity:0;transform:translate(var(--dx),var(--dy)) rotate(-45deg) scale(.2)}}
.qcm-spark{width:7px;height:7px;border-radius:2px}
.qcm-combo.bump{animation:qBump .45s cubic-bezier(.3,1.8,.5,1)}
@keyframes qBump{0%{transform:scale(1)}45%{transform:scale(1.3)}100%{transform:scale(1)}}
.qcm-vp{position:relative;overflow:hidden;transition:height .38s cubic-bezier(.2,.8,.2,1)}
.qcm-track{display:flex;align-items:flex-start;width:100%;transition:transform .38s cubic-bezier(.2,.8,.2,1)}
.qcm-track>.qcm-body{flex:0 0 100%;min-width:0}
.qcm-q{font:600 16.5px/1.45 var(--f-b);margin:0 0 12px}
.qcm-ch{display:grid;gap:8px}
.qcm-ch button{display:flex;align-items:center;gap:12px;width:100%;min-height:50px;padding:8px 12px 8px 9px;border-radius:14px;font:500 15px/1.3 var(--f-b);text-align:left;justify-content:flex-start;background:var(--card);color:var(--ink);border:1.5px solid var(--line);white-space:normal;transition:transform .08s,background .2s,border-color .2s}
.qcm-ch button i{flex:none;width:30px;height:30px;border-radius:9px;display:grid;place-items:center;font:800 13px var(--f-d);font-style:normal;color:#fff}
.qcm-ch button:nth-child(1) i{background:#1864ab}.qcm-ch button:nth-child(2) i{background:#e8590c}.qcm-ch button:nth-child(3) i{background:#7a4bd1}.qcm-ch button:nth-child(4) i{background:#0e8a8a}
.qcm-ch button:active{transform:scale(.98)}
.qcm-ch button:disabled{cursor:default}
.qcm-ch button.win{background:var(--up);border-color:var(--up);color:#fff;opacity:1;animation:qPop .42s cubic-bezier(.3,1.8,.5,1)}
.qcm-ch button.win i,.qcm-ch button.lose i{background:rgba(255,255,255,.25)}
.qcm-ch button.lose{background:var(--down);border-color:var(--down);color:#fff;opacity:1;animation:qShake .4s}
.qcm-ch button.dim{opacity:.4}
.qcm-ch button.lose{cursor:default}.qcm-retry{margin-left:auto;flex:none;display:inline-flex;align-items:center;gap:6px;padding:7px 12px;border-radius:999px;background:#fff;color:var(--down);font:700 13px var(--f-b);cursor:pointer}.qcm-retry svg{width:15px;height:15px}
@keyframes qPop{0%{transform:scale(1)}40%{transform:scale(1.04)}100%{transform:scale(1)}}
@keyframes qShake{20%,60%{transform:translateX(-6px)}40%,80%{transform:translateX(6px)}}
.qcm-xp{position:absolute;left:50%;top:42%;font:800 26px var(--f-d);color:var(--up);pointer-events:none;white-space:nowrap;z-index:3;animation:qXp 1s ease-out forwards}
.qcm.feu .qcm-xp{color:var(--hot)}
@keyframes qXp{0%{opacity:0;transform:translate(-50%,10px) scale(.6)}25%{opacity:1;transform:translate(-50%,-6px) scale(1.12)}100%{opacity:0;transform:translate(-50%,-46px) scale(1)}}
.qcm-p{position:absolute;width:8px;height:8px;margin:-4px 0 0 -4px;border-radius:2px;pointer-events:none;z-index:2;animation:qP .7s cubic-bezier(.1,.7,.3,1) forwards}
@keyframes qP{to{transform:translate(var(--dx),var(--dy)) rotate(200deg) scale(.4);opacity:0}}
.qcm-x{position:relative;overflow:hidden;display:flex;align-items:center;gap:10px;margin:10px 0 0;font-size:14px;line-height:1.45;padding:10px 10px 12px 12px;border-radius:12px;background:color-mix(in srgb,var(--up) 8%,var(--card));border:1px solid color-mix(in srgb,var(--up) 35%,var(--line));cursor:pointer}
.qcm-x>span:first-child{flex:1;min-width:0}
.qcm-x b{color:var(--up)}.qcm-x.bad{background:color-mix(in srgb,var(--down) 7%,var(--card));border-color:color-mix(in srgb,var(--down) 35%,var(--line));cursor:default}.qcm-x.bad b{color:var(--down)}.qcm-rep{display:block;margin-bottom:3px}
.qcm-x .t{position:absolute;left:0;bottom:0;height:4px;width:100%;background:var(--up);transform-origin:left;animation:qT var(--qt,3s) linear forwards}
.qcm-x.pause .t{animation-play-state:paused}
@keyframes qT{from{transform:scaleX(0)}to{transform:scaleX(1)}}
.qcm-pause{flex:none;align-self:center;width:40px;height:40px;min-height:40px;padding:0;border-radius:50%;justify-content:center;background:var(--ink);color:var(--bg);border:0}
.qcm-pause svg{width:18px;height:18px}
.qcm-x.pause .qcm-pause{background:var(--up);color:#fff}
.qcm-why{flex:none;align-self:center;width:40px;height:40px;min-height:40px;padding:0;border-radius:50%;display:grid;place-items:center;background:#7a4bd1;color:#fff;border:0;font:800 19px var(--f-d);cursor:pointer}
.qcm-why:disabled{opacity:.45;cursor:default}.qcm-why{position:relative}.qcm-why.load:disabled{opacity:1}.qcm-why.load::after{content:'';position:absolute;inset:-5px;border-radius:50%;border:3px solid color-mix(in srgb,#7a4bd1 22%,transparent);border-top-color:#7a4bd1;animation:qcmspin .8s linear infinite}@keyframes qcmspin{to{transform:rotate(360deg)}}
.qcm-ia{margin:8px 0 0;padding:11px 13px;border-radius:12px;background:color-mix(in srgb,#7a4bd1 11%,var(--card));font-size:14px;line-height:1.5}
.qcm-ia>b{display:block;margin:0 0 4px;color:#7a4bd1;font:800 13px var(--f-b)}.qcm-ia p{margin:0 0 6px}.qcm-ia p:last-child{margin:0}
.qcm-ia.pre{display:none}.qcm-ia.wait .qcm-iat::after{content:'';display:inline-block;color:var(--mute);font-weight:800;letter-spacing:2px;animation:qcmdots 1.2s steps(4,end) infinite;width:1.6em;overflow:hidden;vertical-align:bottom;white-space:nowrap}@keyframes qcmdots{0%{content:''}25%{content:'.'}50%{content:'..'}75%,100%{content:'...'}}.qcm-ia .err{color:var(--down);font-weight:600}
.qcm-next{margin-top:10px;width:100%;min-height:46px;justify-content:center;background:var(--ink);color:var(--bg);border:0;border-radius:14px;font:700 15px var(--f-b)}
.qcm-ft{display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:var(--mute);margin-top:10px;position:relative}.qcm-sc{all:unset;cursor:pointer;padding:2px 6px;border-radius:6px;color:var(--mute)}.qcm-sc:hover,.qcm-sc[aria-expanded="true"]{background:var(--soft)}.qcm-pop{position:absolute;right:0;bottom:calc(100% + 6px);z-index:5;background:var(--card,#fff);border:1px solid var(--line);border-radius:10px;padding:8px;box-shadow:0 4px 14px rgba(0,0,0,.12);min-width:190px}.qcm-pop button{all:unset;display:block;cursor:pointer;text-align:center;padding:7px 10px;border-radius:8px;font-weight:600;font-size:13px;background:var(--soft);color:var(--ink)}.qcm-pop button.sure{background:#c92a2a;color:#fff}
@media (prefers-reduced-motion:reduce){.qcm-track,.qcm-vp{transition:none}.qcm-p,.qcm-xp{animation-duration:.01s}}
/* ---- fiche en blocs ---- */
.fm{border-radius:18px;padding:14px 16px 16px;margin:0 0 12px;background:color-mix(in srgb,var(--pc) 8%,var(--card));border:1px solid color-mix(in srgb,var(--pc) 28%,var(--line))}
.fm p{margin:0;font-size:16px;line-height:1.55}
.fm-flag{display:inline-flex;align-items:center;gap:7px;margin:0 0 10px;padding:5px 11px 5px 8px;border-radius:999px;background:var(--pc);color:#fff;font:800 12px var(--f-b);letter-spacing:.05em;text-transform:uppercase}
.fm-flag svg{width:16px;height:16px}
.fm-bref{background:var(--pc);border-color:var(--pc);color:#fff}.fm-bref .fm-flag{background:#fff;color:var(--pc)}.fm-bref p{font:700 18px/1.45 var(--f-b)}
.fm-etapes ol{list-style:none;margin:0;padding:0;counter-reset:e}
.fm-etapes li{counter-increment:e;position:relative;padding:0 0 12px 44px;font-size:16px;line-height:1.5}
.fm-etapes li:before{content:counter(e);position:absolute;left:0;top:-2px;width:30px;height:30px;border-radius:10px;background:var(--pc);color:#fff;display:grid;place-items:center;font:800 14px var(--f-d)}
.fm-etapes li:not(:last-child):after{content:"";position:absolute;left:14px;top:32px;bottom:2px;width:3px;border-radius:3px;background:color-mix(in srgb,var(--pc) 30%,transparent)}
.fm-ex{--pc:#1864ab}.fm-ex p{font-variant-numeric:tabular-nums}
.fm-n{display:inline-block;padding:0 6px;margin:1px 0;border-radius:7px;background:color-mix(in srgb,#1864ab 16%,var(--card));color:color-mix(in srgb,#1864ab 80%,var(--ink));font-weight:800;white-space:nowrap}
.fm-btn{margin-top:12px;display:inline-flex;align-items:center;gap:8px;min-height:42px;padding:8px 14px;border-radius:12px;background:#1864ab;color:#fff;border:0;font:700 14px var(--f-b)}.fm-btn svg{width:18px;height:18px}
.fm-img{background:color-mix(in srgb,var(--pc) 16%,var(--card))}.fm-img p{font:800 20px/1.35 var(--f-d);color:color-mix(in srgb,var(--pc) 70%,var(--ink))}
.fm-piege{--pc:#c92a2a;border-left:6px solid #c92a2a}
.fm-pre{--pc:#ff2e7e}.fm-q{font:700 17px/1.4 var(--f-b)!important;margin:0 0 10px!important}
.fm-ch{display:grid;gap:6px}.fm-ch button{justify-content:flex-start;text-align:left;min-height:44px;padding:9px 12px;border-radius:12px;background:var(--card);color:var(--ink);border:1.5px solid var(--line);font:600 14.5px var(--f-b)}
.fm-ch button.win{background:var(--up);border-color:var(--up);color:#fff}.fm-ch button.lose{background:var(--down);border-color:var(--down);color:#fff}.fm-ch button.dim{opacity:.5}
.fm-hint{font-size:13px!important;color:var(--mute);margin-top:8px!important}
.fm-flash{--pc:#0e8a8a}.fm-card{display:block;width:100%;text-align:left;min-height:64px;margin:8px 0 0;padding:12px 14px;border-radius:14px;background:var(--card);color:var(--ink);border:1.5px solid color-mix(in srgb,var(--pc) 40%,var(--line));font:600 15px/1.4 var(--f-b)}
.fm-card .v{display:none}.fm-card.flip{background:var(--pc);color:#fff;border-color:var(--pc)}.fm-card.flip .r{display:none}.fm-card.flip .v{display:block;font-weight:500}.fm-card.flip .v b{display:block;font-size:16px;margin-bottom:4px}
.fm-more{margin:0 0 12px;border-radius:16px;background:var(--soft);padding:4px 12px}.fm-more summary{display:flex;align-items:center;gap:8px;min-height:44px;font:700 14px var(--f-b);color:var(--mute);cursor:pointer}.fm-more summary svg{width:18px;height:18px}.fm-more[open]{padding-bottom:12px}
.fm-style{display:flex;align-items:center;gap:8px;width:100%;justify-content:center;min-height:44px;margin:4px 0;background:var(--soft);color:var(--ink);border:1px solid var(--line);border-radius:14px;font:700 14px var(--f-b)}.fm-style svg{width:18px;height:18px}
/* ---- formulaire des votes ---- */
.ap-go .ap-style{grid-column:1/-1;--gc:#7a4bd1;min-height:0;flex-direction:row;flex-wrap:wrap;align-items:center;justify-content:flex-start;gap:4px 10px;padding:12px 14px}.ap-go .ap-style svg{width:22px;height:22px}.ap-go .ap-style span{flex-basis:100%}
.fs-row{margin:18px 0 0;padding-top:14px;border-top:2px solid var(--line)}
.fs-h{display:grid;grid-template-columns:40px minmax(0,1fr);gap:10px;align-items:center;margin-bottom:10px}.fs-h .ap-ico{width:40px;height:40px;border-radius:12px;background:var(--pc);color:#fff;display:grid;place-items:center}.fs-h b{display:block;font:800 17px var(--f-d)}.fs-h span{display:block;font-size:13px;color:var(--mute);line-height:1.35}
.fs-v{display:grid;grid-template-columns:repeat(3,1fr);gap:6px}.fs-v button{min-height:46px;justify-content:center;border-radius:12px;background:var(--card);color:var(--ink);border:1.5px solid var(--line);font:700 14px var(--f-b)}
.fs-v button.on[data-apvote="1"]{background:var(--up);border-color:var(--up);color:#fff}.fs-v button.on[data-apvote="0"]{background:var(--ink);border-color:var(--ink);color:var(--bg)}.fs-v button.on[data-apvote="-1"]{background:var(--down);border-color:var(--down);color:#fff}
/* ---- calculette ---- */
.qcm-calc{flex:none;width:38px;height:38px;min-height:0;padding:0;margin-left:auto;display:grid;place-items:center;border-radius:12px;background:#1864ab;color:#fff;border:0}.qcm-calc svg{width:20px;height:20px}
.ap-prog .qcm-calc{margin-left:0}
#ap-calc{position:fixed;left:0;right:0;bottom:0;z-index:90;max-width:520px;margin:0 auto;background:var(--card);border:1px solid var(--line);border-bottom:0;border-radius:20px 20px 0 0;box-shadow:0 -8px 30px rgba(0,0,0,.25);padding:10px 12px max(12px,env(safe-area-inset-bottom,0px))}
#ap-calc[hidden]{display:none}
#ap-calc .cbar{display:flex;align-items:center;gap:8px;margin-bottom:8px}#ap-calc .cbar b{display:flex;align-items:center;gap:6px;font:800 15px var(--f-d);flex:1}#ap-calc .cbar b svg{width:18px;height:18px}
#ap-calc .cbar button{min-height:36px;padding:4px 12px;border-radius:10px;background:var(--soft);color:var(--ink);border:1px solid var(--line);font:700 13px var(--f-b)}#ap-calc [data-cput]{background:var(--up);border-color:var(--up);color:#fff}
#ap-calc .cscreen{background:var(--soft);border-radius:14px;padding:8px 12px;margin-bottom:8px;text-align:right;font-variant-numeric:tabular-nums}
#ap-calc .ch{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:4px}#ap-calc .ch button{min-height:0;padding:2px 8px;border-radius:8px;background:transparent;border:1px solid var(--line);color:var(--mute);font:500 12px var(--f-b)}
#ap-calc .cx{font:600 18px var(--f-b);min-height:24px;word-break:break-all;color:var(--mute)}#ap-calc .cr{font:800 28px var(--f-d);min-height:34px}
#ap-calc .ckeys{display:grid;grid-template-columns:repeat(5,1fr);gap:6px}
#ap-calc .ckeys button{min-height:50px;padding:0;justify-content:center;border-radius:12px;font:700 20px var(--f-b);border:0;background:var(--soft);color:var(--ink)}
#ap-calc .ckeys .op{background:#1864ab;color:#fff}#ap-calc .ckeys .cl{background:var(--ink);color:var(--bg)}#ap-calc .ckeys .eq{grid-column:span 2;background:#ff2e7e;color:#fff}
body.calc-open #ap-ov,body.calc-open #v-apprendre{padding-bottom:360px}
/* ---- QCM : réponse à saisir ---- */
.qcm-in{display:flex;gap:8px;margin:4px 0 0}.qcm-in input{flex:1;min-width:0;min-height:50px;padding:8px 14px;border-radius:14px;border:2px solid var(--line);background:var(--card);color:var(--ink);font:700 18px var(--f-b)}
.qcm-in button{min-height:50px;padding:0 18px;border-radius:14px;background:var(--ink);color:var(--bg);border:0;font:800 15px var(--f-b)}
.qcm-in.win input{border-color:var(--up);background:color-mix(in srgb,var(--up) 10%,var(--card))}.qcm-in.lose input{border-color:var(--down);background:color-mix(in srgb,var(--down) 8%,var(--card))}
.qcm-lib{margin:8px 0 0;font-size:12.5px;color:var(--mute)}
`;
function injectCss(){if(document.getElementById('ap-css'))return;const s=document.createElement('style');s.id='ap-css';s.textContent=css;document.head.appendChild(s)}

/* ---------- vue principale ---------- */
let filtre='';
const SVG=n=>'<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">'+ICO[n]+'</svg>';
const ICO={"flame": "<path d=\"M12 3c.8 3 5 5.2 5 10a5 5 0 0 1-10 0c0-2.2 1.2-3.8 2.3-4.8.1 1.9 1 3 2.2 3.3C11.3 8.6 10.6 6 12 3z\"/>", "star": "<path d=\"M12 3l2.7 5.6 6 .7-4.5 4.1 1.2 6-5.4-3-5.4 3 1.2-6-4.5-4.1 6-.7z\"/>", "target": "<circle cx=\"12\" cy=\"12\" r=\"8.5\"/><circle cx=\"12\" cy=\"12\" r=\"4.5\"/><circle cx=\"12\" cy=\"12\" r=\"1\" fill=\"currentColor\"/>", "book": "<path d=\"M3.5 5h6a2.5 2.5 0 0 1 2.5 2.5V20a2 2 0 0 0-2-2H3.5z\"/><path d=\"M20.5 5h-6A2.5 2.5 0 0 0 12 7.5V20a2 2 0 0 1 2-2h6.5z\"/>", "redo": "<path d=\"M20 12a8 8 0 1 1-2.4-5.7\"/><path d=\"M20 4v5h-5\"/>", "calc": "<rect x=\"5\" y=\"3\" width=\"14\" height=\"18\" rx=\"2.5\"/><path d=\"M8.5 7.5h7M8.5 12h.01M12 12h.01M15.5 12h.01M8.5 16h.01M12 16h.01M15.5 16h.01\"/>", "bolt": "<path d=\"M13 2L4 14h7l-1 8 9-12h-7z\"/>"};
function apRender(){injectCss();const root=document.getElementById('ap-main');if(!root)return;st();
  const x=xpTotal(),r=rang(x),s=streak(),today=learn.hist[TODAY]||0,D=aRevoir(),W=faibles();
  const vus=F.filter(vue_).length;
  $('#ap-stats').innerHTML=
    '<div class="ap-stat"><span class="ap-ico">'+SVG('flame')+'</span><b>'+s+'</b><span>'+(s>1?'jours d\'affilée':'jour d\'affilée')+'</span></div>'
   +'<div class="ap-stat"><span class="ap-ico">'+SVG('star')+'</span><b>'+esc(r.nom)+'</b><span>'+nf(x,0)+' XP</span><div class="ap-bar"><i style="width:'+r.pct+'%"></i></div></div>'
   +'<div class="ap-stat"><span class="ap-ico">'+SVG('target')+'</span><b>'+Math.min(today,GOAL)+' / '+GOAL+'</b><span>objectif du jour (XP)</span><div class="ap-bar"><i style="width:'+Math.min(100,Math.round(100*today/GOAL))+'%"></i></div></div>'
   +'<div class="ap-stat"><span class="ap-ico">'+SVG('book')+'</span><b>'+vus+' / '+F.length+'</b><span>notions travaillées</span><div class="ap-bar"><i style="width:'+Math.round(100*vus/F.length)+'%"></i></div></div>';
  $('#ap-go').innerHTML='<button type="button" data-apgo="rev"'+(D.length?' class="hot"':'')+'>'+SVG('redo')+'<b>Réviser'+(D.length?' ('+D.length+')':'')+'</b><span>'+(D.length?'questions qui s\'effacent de ta mémoire':'rien ne s\'efface, séance au bon niveau')+'</span></button>'
    +'<button type="button" data-apgo="exos">'+SVG('calc')+'<b>Exercices chiffrés</b><span>5 calculs, jamais les mêmes</span></button>'
    +'<button type="button" data-apgo="defi">'+SVG('bolt')+'<b>Défi</b><span>10 questions à ton niveau</span></button>'
    +'<button type="button" class="ap-style" data-apstyle>'+SVG('star')+'<b>Ta façon d\'apprendre</b><span>'+(Object.keys(votes()).length?'Tes votes rangent les fiches. Les revoir':'Vote pour 7 façons de présenter une notion')+'</span></button>';
  drawSearch();if(!document.querySelector('#ap-qcm .qcm-vp'))qcDraw();
  $('#ap-parcours').innerHTML=P.map(p=>{const fs=F.filter(f=>f.p===p.id),done=fs.filter(vue_).length,acq=fs.filter(f=>etat(f).k==='ok').length;
    const lv=[1,2,3].map(n=>'<i class="'+((learn.exam[p.id+':'+n]||0)>=75?'on':'')+'" title="'+NIV[n]+'"></i>').join('');
    return'<button type="button" class="ap-pc" style="--pc:'+p.c+'" data-app="'+p.id+'"><h4>'+esc(p.t)+'<span class="ap-lv">'+lv+'</span></h4><p>'+esc(p.d)+'</p><div class="ap-bar"><i style="width:'+Math.round(100*done/fs.length)+'%;background:'+p.c+'"></i></div><div class="ap-meta"><span>'+done+' / '+fs.length+' fiches</span><span>'+(acq?acq+' acquise'+(acq>1?'s':''):'')+'</span></div></button>'}).join('');
}
function norm(s){return String(s||'').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g,'')}
function drawSearch(){const box=$('#ap-res');if(!box)return;const q=norm(filtre).trim();if(q.length<2){box.innerHTML='';return}
  const words=q.split(/\s+/);const hits=F.map(f=>{const T=norm(f.t),B=norm(f.s+' '+f.l+' '+f.m);let sc=0;for(const w of words){if(T.includes(w))sc+=3;else if(B.includes(w))sc+=1;else return null}return{f,sc}}).filter(Boolean).sort((a,b)=>b.sc-a.sc).slice(0,12);
  box.innerHTML=hits.length?hits.map(h=>nodeHtml(h.f,true)).join(''):'<p class="small muted">Aucune fiche pour « '+esc(filtre)+' ». Pose la question à l\'assistant juste au-dessus.</p>'}
function nodeHtml(f,withP){const e=etat(f),p=pc(f.p),er=learn.err&&learn.err[f.t];const c=e.k!=='new';
  return'<button type="button" class="ap-node '+e.k+'" style="--pc:'+p.c+'" data-apf="'+f.id+'"><span class="dot">'+(e.k==='ok'?'✓':'')+'</span><span><b>'+esc(f.t)+'</b><span>'+(withP?esc(p.t)+' · ':'')+NIV[f.n]+' · '+e.txt+'</span></span>'+(er&&er.n&&noteNotion(f)<0.5?'<em>à retravailler</em>':'<span></span>')+'</button>'}

/* ---------- fiche : des blocs de couleur, un par façon d'apprendre ; l'ordre suit les votes de « Ta façon d'apprendre » ---------- */
const STYLES=[
 {id:'pretest',t:"La question d'abord",d:"Une question avant d'expliquer. On répond au flair, la fiche donne ensuite la clé. Chercher avant de savoir fixe mieux la suite (effet de pré-test).",ic:'bolt'},
 {id:'bref',t:"L'essentiel d'abord",d:"Deux phrases qui disent tout, en gros, avant le détail.",ic:'book'},
 {id:'etapes',t:"Pas à pas",d:"Le raisonnement découpé en étapes numérotées, une idée par étape.",ic:'target'},
 {id:'exemple',t:"Par un exemple chiffré",d:"Un cas avec de vrais chiffres, que l'on peut refaire à la calculette.",ic:'calc'},
 {id:'image',t:"Une image à retenir",d:"Une phrase courte, facile à se rappeler, qui résume la notion.",ic:'star'},
 {id:'piege',t:"Par l'erreur classique",d:"Le piège dans lequel tombent la plupart des débutants, et comment l'éviter.",ic:'warn'},
 {id:'flash',t:"Cartes à retourner",d:"Les questions de la fiche en cartes recto verso, façon Quizlet : on essaie de répondre, puis on retourne.",ic:'redo'}];
ICO.warn='<path d="M12 3L22 20H2z"/><path d="M12 10v4.5M12 17.2h.01"/>';
function votes(){return st().style||{}}
function ordre(){const v=votes(),base=STYLES.map(s=>s.id);return base.slice().sort((a,b)=>(v[b]||0)-(v[a]||0)||base.indexOf(a)-base.indexOf(b))}
const phrases=t=>String(t||'').split(/(?<=[.!?])\s+(?=[A-ZÀÂÉÈÊÎÔÛÇ«0-9])/).filter(Boolean);
const chiffres=t=>esc(t).replace(/(-?\d[\d\s ]*(?:[.,]\d+)?\s?(?:%|€|\$|Md€|Md\$|M€|M\$|pb|points?|ans|fois|x)?)/g,m=>/\d/.test(m)?'<b class="fm-n">'+m.trim()+'</b>'+(/\s$/.test(m)?' ':''):m);
function bloc(id,f){const q0=f.q.map((q,i)=>[q[3]||3,i]).sort((a,b)=>a[0]-b[0])[0][1],Q=f.q[q0];
  const flag=(ic,t)=>'<div class="fm-flag">'+SVG(ic)+'<span>'+t+'</span></div>';
  if(id==='pretest'){const ch=shuffle(Q[1].slice(),seedRand(f.id+'|pre'));return'<div class="fm fm-pre" data-pre="'+esc(Q[1][0])+'">'+flag('bolt',"Avant de lire, devine")+'<p class="fm-q">'+esc(Q[0])+'</p><div class="fm-ch">'+ch.map(c=>'<button type="button" data-appre>'+esc(c)+'</button>').join('')+'</div><p class="fm-hint">Réponds au flair, même sans savoir : la suite donne la clé.</p></div>'}
  if(id==='bref')return'<div class="fm fm-bref">'+flag('book',"L'essentiel")+'<p>'+esc(f.s)+'</p></div>';
  if(id==='etapes'){const ph=phrases(f.l);return'<div class="fm fm-etapes">'+flag('target','Pas à pas')+'<ol>'+ph.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ol></div>'}
  if(id==='exemple')return'<div class="fm fm-ex">'+flag('calc','Exemple chiffré')+'<p>'+chiffres(f.e)+'</p><button type="button" class="fm-btn" data-calc>'+SVG('calc')+'Refaire le calcul à la calculette</button></div>';
  if(id==='image')return'<div class="fm fm-img">'+flag('star','À retenir')+'<p>'+esc(f.m)+'</p></div>';
  if(id==='piege')return f.x?'<div class="fm fm-piege">'+flag('warn','Le piège classique')+'<p>'+esc(f.x)+'</p></div>':'';
  if(id==='flash')return'<div class="fm fm-flash">'+flag('redo','Cartes à retourner')+'<p class="fm-hint">Réponds dans ta tête, puis touche la carte pour la retourner.</p>'+f.q.map(q=>'<button type="button" class="fm-card" data-apflip><span class="r">'+esc(q[0])+'</span><span class="v"><b>'+esc(q[1][0])+'</b>'+esc(q[2]||'')+'</span></button>').join('')+'</div>';
  return''}
function corpsFiche(f){const v=votes(),o=ordre(),haut=o.filter(id=>(v[id]||0)>=0),bas=o.filter(id=>(v[id]||0)<0);
  return haut.map(id=>bloc(id,f)).join('')+(bas.length?'<details class="fm-more"><summary>'+SVG('book')+'Autres façons de voir cette notion</summary>'+bas.map(id=>bloc(id,f)).join('')+'</details>':'')}
/* formulaire « Ta façon d'apprendre » : chaque façon montrée sur une vraie fiche, trois votes */
function drawStyle(b,t){t.textContent="Ta façon d'apprendre";const f=byId.per,v=votes(),n=Object.keys(v).length;
  b.innerHTML='<div class="ap-f" style="--pc:'+pc(f.p).c+'"><div class="fm fm-bref">'+'<div class="fm-flag">'+SVG('star')+'<span>Ton avis compte</span></div><p>Voici sept façons de présenter une notion, toutes montrées sur la même fiche (le PER). Vote pour chacune : ce que tu adores passe en haut des fiches, ce qui n\'est pas pour toi est rangé tout en bas.</p></div>'
   +STYLES.map(s=>'<div class="fs-row"><div class="fs-h"><span class="ap-ico">'+SVG(s.ic)+'</span><div><b>'+esc(s.t)+'</b><span>'+esc(s.d)+'</span></div></div>'+bloc(s.id,f)
     +'<div class="fs-v" data-sid="'+s.id+'">'+[[-1,'Pas pour moi'],[0,'Bof'],[1,"J'adore"]].map(([k,l])=>'<button type="button" data-apvote="'+k+'" class="'+(v[s.id]===k?'on':'')+'">'+l+'</button>').join('')+'</div></div>').join('')
   +'<p class="fm-hint" style="text-align:center;margin:14px 0">'+(n?n+' vote'+(n>1?'s':'')+' sur 7. Tes votes suivent ton compte sur tous tes appareils.':'Aucun vote pour l\'instant.')+'</p></div>'}

/* ---------- calculette (bouton à côté du QCM, dans les séances et sur les exemples chiffrés) ---------- */
const CK=[['C','(',')','⌫','÷'],['7','8','9','×','^'],['4','5','6','−','√'],['1','2','3','+','%'],['0',',','Ans','=']];
let CX='',CANS=0,CH=[];
function cEval(src){let i=0;const s=src.replace(/\s/g,'').replace(/,/g,'.').replace(/×/g,'*').replace(/÷/g,'/').replace(/−/g,'-').replace(/Ans/g,'A');
  const num=()=>{const m=/^\d*\.?\d+(e[+-]?\d+)?/i.exec(s.slice(i));if(!m)throw 0;i+=m[0].length;return+m[0]};
  const prim=()=>{if(s[i]==='('){i++;const v=expr();if(s[i]===')')i++;return v}if(s[i]==='A'){i++;return CANS}return num()};
  const post=()=>{let v=prim();while(s[i]==='%'){i++;v/=100}return v};
  const un=()=>{if(s[i]==='-'){i++;return-un()}if(s[i]==='+'){i++;return un()}if(s[i]==='√'){i++;return Math.sqrt(un())}return post()};
  const pw=()=>{const v=un();if(s[i]==='^'){i++;return Math.pow(v,pw())}return v};
  const term=()=>{let v=pw();while(s[i]==='*'||s[i]==='/'){const o=s[i++],w=pw();v=o==='*'?v*w:v/w}return v};
  function expr(){let v=term();while(s[i]==='+'||s[i]==='-'){const o=s[i++],w=term();v=o==='+'?v+w:v-w}return v}
  const v=expr();if(i<s.length)throw 0;return v}
const cFmt=v=>isFinite(v)?Number(v).toLocaleString('fr-FR',{maximumFractionDigits:6}):'impossible';
function cDraw(){const el=document.getElementById('ap-calc');if(!el)return;let pv='';try{pv=CX?cFmt(cEval(CX)):''}catch(e){pv='…'}
  el.querySelector('.cx').textContent=CX||'0';el.querySelector('.cr').textContent=pv?'= '+pv:'';
  el.querySelector('.ch').innerHTML=CH.map(h=>'<button type="button" data-ch="'+esc(h[1])+'">'+esc(h[0])+' = <b>'+esc(cFmt(h[1]))+'</b></button>').join('');
  const inp=document.querySelector('#ap-qcm .qcm-in input');el.querySelector('[data-cput]').hidden=!inp}
function calcOpen(){let el=document.getElementById('ap-calc');injectCss();
  if(!el){el=document.createElement('div');el.id='ap-calc';el.setAttribute('data-noswipe','');el.innerHTML='<div class="cbar"><b>'+SVG('calc')+'Calculette</b><button type="button" data-cput hidden>Mettre dans la réponse</button><button type="button" data-cclose aria-label="Fermer">✕</button></div><div class="cscreen"><div class="ch"></div><div class="cx"></div><div class="cr"></div></div><div class="ckeys">'+CK.map(r=>r.map(k=>'<button type="button" data-ck="'+k+'" class="'+(/[0-9,]/.test(k)?'d':k==='='?'eq':k==='C'||k==='⌫'?'cl':'op')+'">'+k+'</button>').join('')).join('')+'</div>';document.body.appendChild(el)}
  el.hidden=false;document.body.classList.add('calc-open');cDraw()}
function calcClose(){const el=document.getElementById('ap-calc');if(el)el.hidden=true;document.body.classList.remove('calc-open')}
function cKey(k){if(k==='C')CX='';else if(k==='⌫')CX=CX.endsWith('Ans')?CX.slice(0,-3):CX.slice(0,-1);
  else if(k==='='){try{const v=cEval(CX);if(isFinite(v)){CH=[[CX,v]].concat(CH).slice(0,3);CANS=v;CX=String(+v.toFixed(8)).replace('.',',')}}catch(e){}}
  else CX+=k;cDraw()}
document.addEventListener('keydown',e=>{const el=document.getElementById('ap-calc');if(!el||el.hidden||e.target.closest&&e.target.closest('input,textarea'))return;
  const m={'*':'×','/':'÷','-':'−','Enter':'=','Backspace':'⌫','Escape':'esc','.':',','x':'×'};const k=m[e.key]||e.key;
  if(k==='esc'){calcClose();return}if(/^[0-9,()+×÷−^%=⌫]$/.test(k)){e.preventDefault();cKey(k)}});
document.addEventListener('click',e=>{const T=e.target;if(!T.closest)return;let x;
  if(x=T.closest('[data-calc]')){e.preventDefault();calcOpen();return}
  if(x=T.closest('[data-cclose]')){calcClose();return}
  if(x=T.closest('[data-ck]')){cKey(x.dataset.ck);return}
  if(x=T.closest('[data-ch]')){CX+=String(+(+x.dataset.ch).toFixed(8)).replace('.',',');cDraw();return}
  if(x=T.closest('[data-cput]')){const inp=document.querySelector('#ap-qcm .qcm-in input');if(inp){let v=CX;try{v=String(+cEval(CX).toFixed(6)).replace('.',',')}catch(e){}inp.value=v;calcClose();inp.focus()}return}});
window.apCalc=calcOpen;

/* ---------- fenêtre (parcours, fiche, séance) ---------- */
let stack=[],S=null;
function ov(){let o=document.getElementById('ap-ov');if(!o){o=document.createElement('div');o.id='ap-ov';o.hidden=true;o.setAttribute('data-noswipe','');o.innerHTML='<div class="ap-ovh"><button type="button" data-apback>‹ Retour</button><b id="ap-ovt"></b></div><div class="ap-ovb" id="ap-ovb"></div>';document.body.appendChild(o)}return o}
function push(v){stack.push(v);try{history.pushState({apov:stack.length},'')}catch(e){}draw(true)}
function replaceTop(v){stack[stack.length-1]=v;draw(true)}
function close(){clearInterval(luT);LU=null;stack=[];S=null;const o=document.getElementById('ap-ov');if(o)o.hidden=true;document.body.classList.remove('ap-open');apRender()}
addEventListener('popstate',()=>{if(!stack.length)return;const v=stack.pop();if(v&&v.k==='s')S=null;if(stack.length)draw(true);else close()});
addEventListener('hashchange',()=>{if(stack.length)close()});
function back(){try{history.back()}catch(e){stack.pop();stack.length?draw(true):close()}}
function draw(top){injectCss();const o=ov(),v=stack[stack.length-1];if(!v)return close();o.hidden=false;document.body.classList.add('ap-open');
  const b=$('#ap-ovb'),t=$('#ap-ovt');
  if(v.k==='p')drawParcours(v.id,b,t);else if(v.k==='f')drawFiche(v.id,b,t);else if(v.k==='s')drawSession(b,t);else if(v.k==='style')drawStyle(b,t);
  if(top)o.scrollTop=0}

function drawParcours(id,b,t){const p=pc(id),fs=F.filter(f=>f.p===id);t.textContent=p.t;
  const done=fs.filter(vue_).length;
  b.innerHTML='<div class="ap-f" style="--pc:'+p.c+'"><div class="ap-tags"><span class="ap-tag pc">Parcours</span></div><h2>'+esc(p.t)+'</h2><p class="muted" style="margin-top:-4px">'+esc(p.d)+'</p>'
   +'<div class="ap-prog"><div class="ap-bar"><i style="width:'+Math.round(100*done/fs.length)+'%;background:'+p.c+'"></i></div><span>'+done+' / '+fs.length+'</span></div>'
   +'<div class="ap-path">'+[1,2,3].map(n=>{const L=fs.filter(f=>f.n===n);if(!L.length)return'';const best=learn.exam[id+':'+n];
      return'<h3><span>Niveau '+n+' · '+NIV[n]+'</span><span class="small muted">'+(best!=null?(best>=75?'validé ':'')+'meilleur examen '+best+' %':'')+'</span></h3>'+L.map(f=>nodeHtml(f)).join('')
        +'<button type="button" class="ghost ap-exam" data-apexam="'+id+':'+n+'">Examen '+NIV[n]+' · '+Math.min(8,L.length*3)+' questions, 75 % pour valider</button>'}).join('')+'</div></div>'}

function drawFiche(id,b,t){const f=byId[id];if(!f)return back();const p=pc(f.p),e=etat(f);let nx;t.textContent=p.t;
  const sib=F.filter(x=>x.p===f.p),i=sib.indexOf(f),prev=sib[i-1],next=sib[i+1];
  const er=learn.err[f.t];ASK['f-'+f.id]={fiches:[f],errs:er?er.l||[]:[]};
  b.innerHTML='<article class="ap-f" style="--pc:'+p.c+'"><div class="ap-tags"><span class="ap-tag pc">'+esc(p.t)+'</span><span class="ap-tag">'+NIV[f.n]+'</span><span class="ap-tag">'+e.txt+((nx=prochaine(f))?' · révision le '+nx.slice(8,10)+'/'+nx.slice(5,7):'')+'</span></div>'
   +'<h2>'+esc(f.t)+'</h2>'
   +corpsFiche(f)
   +'<div class="ap-cta"><button type="button" class="main" data-apquiz="'+f.id+'">Me tester · '+f.q.length+' questions</button></div>'
   +((f.v||[]).filter(v=>byId[v]).length?'<div class="ap-sec"><h5>Voir aussi</h5><div class="ap-weak">'+f.v.filter(v=>byId[v]).map(v=>'<button type="button" class="ap-chip" data-apf="'+v+'">'+esc(byId[v].t)+'</button>').join('')+'</div></div>':'')
   +'<button type="button" class="fm-style" data-apstyle>'+SVG('star')+'Changer ma façon d\'apprendre</button>'
   +'<div class="ap-lu" data-lu></div>'
   +'<div class="ap-nav3">'+(prev?'<button type="button" class="ap-prev" data-apf="'+prev.id+'" data-aprep aria-label="Fiche précédente : '+esc(prev.t)+'">‹</button>':'')
   +(next?'<button type="button" class="ap-next" data-apf="'+next.id+'" data-aprep><span><small>Suivante</small>'+esc(next.t)+'</span><b>→</b></button>':'<button type="button" class="ap-next" data-apback><span><small>Fin du parcours</small>Retour au parcours</span><b>→</b></button>')+'</div></article>';
  luStart(f)}
/* lecture validée : seulement après un temps de lecture proportionnel à la longueur ET un défilement jusqu'en bas (anti spam) ; +5 XP une fois par fiche.
   La flèche « Suivante » marche toujours, mais sans valider la lecture si ces conditions ne sont pas remplies. */
let LU=null,luT=0;
function luMots(f){return[f.s,f.l,f.m,f.e,f.x].join(' ').split(/\s+/).filter(Boolean).length}
function luStart(f){clearInterval(luT);st();learn.lu=learn.lu||{};LU={f,t0:Date.now(),need:Math.max(12,Math.min(60,Math.round(luMots(f)/4))),bas:false};luTick();luT=setInterval(luTick,1000)}
function luTick(){const el=document.querySelector('#ap-ovb [data-lu]');if(!LU||!el){clearInterval(luT);return}const f=LU.f;
  const o=document.getElementById('ap-ov');if(o&&o.scrollTop+o.clientHeight>=o.scrollHeight-60)LU.bas=true;
  if(learn.lu[f.t]){el.className='ap-lu ok';el.innerHTML='<i>✓</i>Lecture validée';clearInterval(luT);return}
  const sec=Math.floor((Date.now()-LU.t0)/1000),reste=Math.max(0,LU.need-sec);
  if(!reste&&LU.bas){learn.lu[f.t]=TODAY;addXp(5);learnSave();el.className='ap-lu ok pop';el.innerHTML='<i>✓</i>Lecture validée · +5 XP';clearInterval(luT);return}
  const pct=Math.round(100*Math.min(1,sec/LU.need));
  el.className='ap-lu';el.innerHTML='<i style="--lp:'+pct+'"></i>'+(reste?'Lecture en cours · encore '+reste+' s':'Descends jusqu\'en bas pour valider')}

/* ---------- séances ---------- */
function startSession(type,opt,remplace){const R=seedRand(Date.now()+'|'+type);let items=[],title='';
  if(type==='fiche'){const f=byId[opt];title=f.t;items=f.q.map((q,i)=>qItem(f,i,R))}
  else if(type==='rev'||type==='defi'){title=type==='rev'?'Révisions':'Défi';const ex=[];for(let k=0;k<10;k++){const x=choisir(type==='rev'?'rev':null,ex);if(!x)break;ex.push(x.key);const it=versItem(x);if(it)items.push(it)}if(!items.length){title='Séance du jour';for(let k=0;k<10;k++){const x=choisir(null,ex);if(!x)break;ex.push(x.key);const it=versItem(x);if(it)items.push(it)}}}
  else if(type==='exos'){title='Exercices chiffrés';const used=new Set();for(let k=0;k<5;k++){let w;do{w=Math.floor(R()*EXOS.length)}while(used.has(w)&&used.size<EXOS.length);used.add(w);const it=exoItem(R,w);if(it)items.push(it)}}
  else if(type==='exam'){const[pid,n]=opt.split(':');title='Examen '+pc(pid).t+' · '+NIV[+n];const fs=F.filter(f=>f.p===pid&&f.n===+n);const all=fs.flatMap(f=>f.q.map((q,i)=>[f,i]));items=shuffle(all,R).slice(0,8).map(([f,i])=>qItem(f,i,R))}
  if(!items.length)return;S={type,opt,title,items,i:0,ans:[],xp0:xpTotal(),t0:Date.now()};if(remplace&&stack.length)replaceTop({k:'s'});else push({k:'s'})}
function drawSession(b,t){if(!S)return back();t.textContent=S.title;const N=S.items.length;
  if(S.i>=N)return drawResult(b);
  const it=S.items[S.i],a=S.ans[S.i];
  b.innerHTML='<div class="ap-prog"><div class="ap-bar"><i style="width:'+Math.round(100*S.i/N)+'%"></i></div><span>'+(S.i+1)+' / '+N+'</span><button type="button" class="qcm-calc" data-calc aria-label="Calculette">'+SVG('calc')+'</button></div>'
   +(it.f?'<div class="ap-tags"><span class="ap-tag pc" style="--pc:'+pc(it.f.p).c+'">'+esc(it.kind==='x'?'Calcul · '+it.f.t:it.f.t)+'</span></div>':'')
   +'<p class="ap-q">'+esc(it.q)+'</p>'
   +it.ch.map((c,m)=>'<button type="button" class="qa'+(a!=null?(m===it.ok?' good':a===m?' bad':''):'')+'" data-apans="'+m+'"'+(a!=null?' disabled':'')+'>'+esc(c)+'</button>').join('')
   +(a!=null?'<div class="ap-xp '+(a===it.ok?'good':'bad')+'"><b>'+(a===it.ok?'Juste.':'Pas tout à fait. Bonne réponse : '+esc(it.ch[it.ok]))+'</b>'+esc(it.x)+'</div><div class="ap-cta"><button type="button" class="main" data-apnext>'+(S.i+1<N?'Question suivante':'Voir le résultat')+'</button>'+(it.f&&S.type!=='fiche'?'<button type="button" class="ghost" data-apf="'+it.f.id+'">Revoir la fiche</button>':'')+'</div>':'')}
function answer(m){const it=S.items[S.i];if(S.ans[S.i]!=null)return;S.ans[S.i]=m;const ok=m===it.ok,ms=Date.now()-(S.t0||Date.now());
  if(it.kind==='q'){record(it.f,it.qi,it.ch[m],ok,ms);noterVu(it)}
  else{addXp(ok?10:2);repondu(it,ok,ms,false);noterVu(it);if(!ok&&it.f){const e=learn.err[it.f.t]=learn.err[it.f.t]||{n:0,l:[]};e.n++;e.d=TODAY;e.l=[{q:it.q,r:it.ch[m],b:it.ch[it.ok],d:TODAY}].concat(e.l||[]).slice(0,4)}}
  learnSave();draw(false)}
function finish(){if(S.fini)return;S.fini=true;const N=S.items.length,ok=S.items.filter((it,k)=>S.ans[k]===it.ok).length;S.score=ok;
  if(S.type==='fiche'){const f=byId[S.opt];S.carte=leitner(f,ok===N)}
  if(S.type==='exam'){const pct=Math.round(100*ok/N);const prev=learn.exam[S.opt];if((prev||0)<75&&pct>=75)addXp(50);learn.exam[S.opt]=Math.max(prev||0,pct);S.pct=pct}
  if(S.type==='fiche'||S.type==='rev')rtMark('notion');
  learnSave()}
function drawResult(b){finish();const N=S.items.length,ok=S.score,gain=xpTotal()-S.xp0;
  const errs=S.items.map((it,k)=>({it,a:S.ans[k]})).filter(o=>o.a!==o.it.ok);
  ASK.sess={fiches:[...new Set(errs.map(o=>o.it.f).filter(Boolean))],errs:errs.map(o=>({q:o.it.q,r:o.it.ch[o.a],b:o.it.ch[o.it.ok]}))};
  let msg='';if(S.type==='fiche'){const c=S.carte;msg=ok===N?'Fiche réussie. Elle reviendra au moment où tu commences à l\'oublier : c\'est là que la révision fixe le plus.':'Les questions ratées reviennent très vite dans le QCM, puis de plus en plus espacées.'}
  else if(S.type==='exam')msg=S.pct>=75?'Niveau validé.':'Il faut 75 % pour valider ce niveau. Revois les fiches où tu as hésité, puis retente.';
  else if(S.type==='rev')msg='Ce qui est réussi reviendra plus tard, à intervalle plus long. Ce qui est raté revient très vite, sous une autre forme si possible.';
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
  if(x=T.closest('[data-apstyle]')){e.preventDefault();push({k:'style'});return}
  if(x=T.closest('[data-apvote]')){const v=st().style=st().style||{},id=x.parentNode.dataset.sid,k=+x.dataset.apvote;v[id]=k;learnSave();x.parentNode.querySelectorAll('button').forEach(b=>b.classList.toggle('on',b===x));return}
  if(x=T.closest('[data-apflip]')){x.classList.toggle('flip');return}
  if(x=T.closest('[data-appre]')){const bx=x.closest('.fm-pre');if(!bx||bx.classList.contains('done'))return;bx.classList.add('done');const good=bx.dataset.pre;bx.querySelectorAll('[data-appre]').forEach(b=>{b.disabled=true;const t=b.textContent;b.classList.add(t===good?'win':b===x?'lose':'dim')});bx.querySelector('.fm-hint').textContent=x.textContent===good?'Bien vu. La suite explique pourquoi.':'La bonne réponse est en vert. La suite explique pourquoi.';return}
  if(x=T.closest('[data-apnext]')){S.i++;S.t0=Date.now();draw(true);return}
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
  const tk=h==='titre'&&document.querySelector('#v-titre .thead h2');return{label:(VUES[h]||'TRADY')+(tk&&tk.textContent.trim()?' · '+tk.textContent.trim():'')+' · ce qui est à l\'écran',fiches:[],errs:[],screen:scr,ph:'Une question sur cet écran ?'}}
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
  if(!base){hist=[];return fin('Le serveur de TRADY n\'est pas encore connu (ouvre une fois son adresse avec ?test=1). Tu peux poser la question dans Claude.')}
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
   Banque : les questions rédigées des fiches (747) et les calculs chiffrés générés à l'infini (EXOS). Aucune IA pour poser les questions ; seul le bouton ? appelle l'IA gratuite du serveur (/ia).
   Tirage : 1 calcul sur 5 ; sinon 2 fois sur 3 une fiche déjà travaillée (s'il y en a), sinon n'importe quelle fiche.
   Série : 5 bonnes réponses d'affilée allument l'accent (carte « en feu ») et ajoutent 5 XP par réponse. */
let QC=null,qcBusy=false,qcRecent=[],qcT=0,qcEnd=0,qcRem=0;
const PAUSE='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="6" y="5" width="4" height="14" rx="1"/><rect x="14" y="5" width="4" height="14" rx="1"/></svg>',PLAY='<svg viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><path d="M7 4.5v15l12.5-7.5z"/></svg>';
function qcRun(ms){clearTimeout(qcT);qcRem=0;qcEnd=Date.now()+ms;qcT=setTimeout(qcNext,ms)}
/* pause : fige la barre avant la question suivante ; un second appui relance le temps restant */
function qcPause(btn){const x=btn.closest('.qcm-x');if(!x)return;if(x.classList.toggle('pause')){clearTimeout(qcT);qcRem=Math.max(300,qcEnd-Date.now());btn.innerHTML=PLAY;btn.setAttribute('aria-label','Reprendre')}else{btn.innerHTML=PAUSE;btn.setAttribute('aria-label','Mettre en pause');qcRun(qcRem||1000)}}
function qcState(){const s=st();s.qcm=s.qcm||{best:0,n:0,ok:0};return s.qcm}
function qcPick(){const x=choisir();if(!x)return null;const it=versItem(x);if(it){noterVu(it);it.t0=Date.now()}return it}
function qcComboTxt(){const n=QC.combo;return n>=5?'Série '+n+' · en feu':'Série '+n}
function qcHead(){const box=document.getElementById('ap-qcm');if(!box)return;const n=QC.combo,q=qcState();
  box.classList.toggle('feu',n>=5);const pips=box.querySelectorAll('.qcm-pips i');pips.forEach((p,k)=>p.classList.toggle('on',n>=5||k<n%5));
  const cb=box.querySelector('.qcm-combo');if(cb){cb.innerHTML=(n>=3?SVG('flame'):'')+esc(qcComboTxt());[3,5,10,20].forEach(t=>box.classList.toggle('l'+t,n>=t));cb.classList.toggle('on',n>0);const lv=Math.min(n,15);cb.classList.toggle('vib',n>=2);cb.style.setProperty('--sh',(0.3+lv*0.25).toFixed(2));cb.style.setProperty('--vs',Math.max(.12,.5-lv*.025).toFixed(3)+'s')}
  const it=QC.it,p=it&&it.f?pc(it.f.p):null,tg=box.querySelector('.qcm-tag');if(tg){tg.textContent=it?(it.kind==='x'?'Calcul · ':'')+(p?p.t:''):'';box.style.setProperty('--pc',p?p.c:'#1864ab')}
  const ft=box.querySelector('.qcm-ft');if(ft)ft.innerHTML='<span>Record : '+q.best+' d\'affilée</span><button type="button" class="qcm-sc" data-qcmsc aria-expanded="false">'+q.ok+' justes sur '+q.n+'</button>'}
function qcBody(it){if(it.inp)return'<div class="qcm-body"><p class="qcm-q">'+esc(it.q)+'</p><form class="qcm-in" data-qcmin><input type="text" inputmode="decimal" autocomplete="off" placeholder="Ta réponse'+(it.u&&it.u.trim()?' en '+esc(it.u.trim()):'')+'" aria-label="Ta réponse"><button type="submit">Valider</button></form><p class="qcm-lib">Ce calcul, tu l\'as déjà réussi : cette fois, sans choix. Écart toléré : 1 %.</p></div>';return'<div class="qcm-body"><p class="qcm-q">'+esc(it.q)+'</p><div class="qcm-ch">'+it.ch.map((c,m)=>'<button type="button" data-qcm="'+m+'"><i>'+'ABCD'[m]+'</i><span>'+esc(c)+'</span></button>').join('')+'</div></div>'}
function qcDraw(){const box=document.getElementById('ap-qcm');if(!box)return;injectCss();
  if(!QC)QC={combo:+qcState().cur||0,it:qcPick()};if(!QC.it)QC.it=qcPick();if(!QC.it)return;
  box.innerHTML='<div class="qcm-pips">'+'<i></i>'.repeat(5)+'</div><div class="qcm-hd"><span class="qcm-flag">'+SVG('bolt')+'</span><b>QCM</b><span class="qcm-tag"></span><button type="button" class="qcm-calc" data-calc aria-label="Calculette">'+SVG('calc')+'</button><span class="qcm-cw"><span class="qcm-orb o1"><i></i><i></i><i></i><i></i></span><span class="qcm-orb o2"><i></i><i></i><i></i><i></i></span><span class="qcm-combo"></span></span></div><div class="qcm-vp">'+qcBody(QC.it)+'</div><div class="qcm-ft"></div>';qcHead()}
function qcBurst(box,btn){const r=box.getBoundingClientRect(),b=btn.getBoundingClientRect(),x=b.left+b.width/2-r.left,y=b.top+b.height/2-r.top,feu=QC.combo>=5,cols=feu?['#ff2e7e','var(--ink)','#ff2e7e','var(--up)']:['var(--up)','var(--ink)','var(--up)','#ff2e7e'],N=feu?22:14;
  for(let k=0;k<N;k++){const s=document.createElement('i'),a=Math.PI*2*k/N+Math.random()*.4,d=36+Math.random()*(feu?80:50);s.className='qcm-p';
    s.style.cssText='left:'+x+'px;top:'+y+'px;background:'+cols[k%cols.length]+';--dx:'+Math.round(Math.cos(a)*d)+'px;--dy:'+Math.round(Math.sin(a)*d)+'px';box.appendChild(s);setTimeout(()=>s.remove(),760)}}
function qcAnswer(m,btn){if(qcBusy||!QC||!QC.it)return;const box=document.getElementById('ap-qcm');if(!box)return;qcBusy=true;
  const it=QC.it;it.rep=it.inp?String(QC.saisie||''):(m>=0?it.ch[m]:'');const ok=m===it.ok,q=qcState(),body=box.querySelector('.qcm-vp .qcm-body'),ms=Date.now()-(it.t0||Date.now());q.n++;try{rtMark('qcm')}catch(x){}
  if(it.kind==='q')record(it.f,it.qi,it.ch[m],ok,ms);else{addXp(ok?10:2);repondu(it,ok,ms,!!it.inp);if(!ok&&it.f){const e=learn.err[it.f.t]=learn.err[it.f.t]||{n:0,l:[]};e.n++;e.d=TODAY;e.l=[{q:it.q,r:it.inp?String(QC.saisie||''):it.ch[m],b:it.ch[it.ok],d:TODAY}].concat(e.l||[]).slice(0,4)}}
  if(it.inp){const f=body.querySelector('.qcm-in');if(f){f.classList.add(ok?'win':'lose');f.querySelectorAll('input,button').forEach(x=>x.disabled=true)}}
  body.querySelectorAll('[data-qcm]').forEach((b,k)=>{const retry=!ok&&k===m&&it.kind==='x'&&it.gi!=null;b.disabled=!retry;b.classList.add(k===it.ok?'win':k===m?'lose':'dim');if(k===it.ok)b.querySelector('i').textContent='✓';else if(k===m)b.querySelector('i').textContent='✕';if(retry)b.insertAdjacentHTML('beforeend','<span class="qcm-retry" data-qcmretry>'+SVG('redo')+'Réessayer</span>')});
  if(ok){q.ok++;QC.combo++;const bonus=QC.combo>=5?5:0;if(bonus)addXp(bonus);const rec=QC.combo>q.best;if(rec)q.best=QC.combo;
    qcHead();const cb=box.querySelector('.qcm-combo');cb.classList.remove('bump');void cb.offsetWidth;cb.classList.add('bump');setTimeout(()=>cb.classList.remove('bump'),460);
    qcBurst(box,btn);const fl=document.createElement('span');fl.className='qcm-xp';fl.textContent='+'+(10+bonus)+' XP'+(rec&&QC.combo>=3?' · record':'');box.appendChild(fl);setTimeout(()=>fl.remove(),1000);
    try{navigator.vibrate&&navigator.vibrate(QC.combo>=5?[15,40,25]:18)}catch(e){}
    const dur=it.x?Math.min(5,2.2+it.x.length/60):1.2;
    body.insertAdjacentHTML('beforeend','<div class="qcm-x" data-qcmnext style="--qt:'+dur+'s"><span><b>Juste.</b> '+esc(it.x||'')+'</span>'+'<button type="button" class="qcm-why" data-qcmwhy aria-label="Je ne comprends pas : explique autrement">?</button>'+'<button type="button" class="qcm-pause" data-qcmpause aria-label="Mettre en pause">'+PAUSE+'</button><span class="t"></span></div>');
    qcRun(dur*1000)}
  else{const lost=QC.combo;QC.combo=0;qcHead();if(lost>=3)box.querySelector('.qcm-combo').textContent='Série perdue à '+lost;
    body.insertAdjacentHTML('beforeend','<div class="qcm-x bad"><span><b class="qcm-rep">Bonne réponse : '+esc(it.ch[it.ok])+'</b>'+esc(it.x||'')+'</span>'+'<button type="button" class="qcm-why" data-qcmwhy aria-label="Je ne comprends pas : explique autrement">?</button>'+'</div><button type="button" class="qcm-next" data-qcmnext>Question suivante ›</button>');
    try{navigator.vibrate&&navigator.vibrate([40,30,40])}catch(e){}}
  q.cur=QC.combo;learnSave();window.apRefresh()}
/* bouton ? : la justification réexpliquée plus simplement par l'IA gratuite du serveur (Gemini puis Groq, route /ia), jamais l'API Claude */
let QWH=null;/* requête « ? » en cours : annulée à la question suivante ou au nouvel appui */
async function qcWhy(btn){if(!QC||!QC.it||btn.disabled)return;const it=QC.it,x=btn.closest('.qcm-x'),body=btn.closest('.qcm-body');if(!x||!body)return;btn.disabled=true;btn.classList.add('load');const vieux=x.parentNode.querySelector('.qcm-ia');if(vieux)vieux.remove();
  const pz=x.querySelector('.qcm-pause');if(pz&&!x.classList.contains('pause'))qcPause(pz);
  const box=document.createElement('div');box.className='qcm-ia pre';box.innerHTML='<b>Autrement dit</b><div class="qcm-iat"></div>';x.after(box);const out=box.querySelector('.qcm-iat');
  const fin=m=>{btn.classList.remove('load');box.classList.remove('wait','pre');if(m)out.innerHTML='<span class="err">'+esc(m)+'</span>';btn.disabled=false};
  const bonne=it.inp?String(it.a).replace('.',',')+(it.u&&it.u.trim()?' '+it.u.trim():''):it.ch[it.ok];
  const q='Je révise avec un QCM et je ne comprends pas la justification de la réponse. Réexplique-la plus simplement, sans perdre la profondeur ni la complexité du raisonnement : '+
    'pars de l\'idée centrale, utilise un exemple concret chiffré ou une métaphore de la vie courante, et si ma réponse est fausse, dis en une phrase pourquoi elle piège. '+
    'Court : 4 à 6 phrases complètes au total, en français, en prose (pas de liste, pas de titre), sans formule d\'introduction.\n\n'+
    'Question : '+it.q+'\n'+(it.inp?'(réponse à saisir, sans choix)':'Choix : '+it.ch.map((c,k)=>'ABCD'[k]+') '+c).join(' ; '))+'\n'+
    'Bonne réponse : '+bonne+'\nMa réponse : '+(it.rep||'(aucune)')+(it.rep===bonne?' (juste, mais je veux comprendre pourquoi)':'')+'\nJustification donnée : '+(it.x||'(aucune)');
  let base='';try{base=await srvUrl()}catch(e){}if(!base)return fin('Le serveur de TRADY n\'est pas joignable pour le moment.');
  if(QWH)try{QWH.abort()}catch(e){}const ac=new AbortController();QWH=ac;let lent=false;const tm=setTimeout(()=>{lent=true;ac.abort()},20000);
  let r;try{r=await fetch(base+'/ia',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({q,h:[]}),signal:ac.signal})}catch(e){clearTimeout(tm);return fin(lent?'L\'IA met trop de temps à répondre. Réessaie.':'Pas de connexion au serveur. Réessaie.')}clearTimeout(tm);
  if(!r.ok||!r.body){let m='';try{m=(await r.json()).message||''}catch(e){}return fin(m||'Quota atteint pour le moment. Réessaie plus tard.')}
  box.classList.remove('pre');box.classList.add('wait');try{box.scrollIntoView(false)}catch(e){}await new Promise(ok=>setTimeout(ok,1500));const rd=r.body.getReader(),dec=new TextDecoder();let t='';const net=s=>md(s.replace(/\s*[—–]\s*/g,', '));
  try{for(;;){const{done,value}=await rd.read();if(done)break;t+=dec.decode(value,{stream:true});box.classList.remove('wait');out.innerHTML=net(t)}}catch(e){if(!t)return fin('La réponse a été coupée. Réessaie.')}
  t=t.trim();if(!t)return fin('Réponse vide. Réessaie.');out.innerHTML=net(t);box.classList.remove('wait');btn.classList.remove('load')}
/* étincelles autour de la pastille Série : plus la série est longue, plus il y en a */
setInterval(()=>{if(!QC||QC.combo<2||document.hidden)return;const box=document.getElementById('ap-qcm'),cb=box&&box.querySelector('.qcm-combo');if(!cb||!cb.offsetParent)return;
  const n=QC.combo,r=box.getBoundingClientRect(),c=cb.getBoundingClientRect(),sp=n>=10?4:n>=5?3:n>=3?2:1,fl=n>=10?4:n>=5?3:n>=3?1:0,hot=n>=5;
  const put=(cls,col,dx,dy)=>{const e=document.createElement('i');e.className=cls;e.style.cssText='left:'+(c.left-r.left+Math.random()*c.width)+'px;top:'+(c.top-r.top+c.height*(.2+Math.random()*.6))+'px;background:'+col+';--dx:'+dx+'px;--dy:'+dy+'px';box.appendChild(e);setTimeout(()=>e.remove(),950)};
  const sc=hot?['#ff2e7e','#ffd43b','#f7931e']:['#f7931e','#ffd43b','var(--ink)'],fc=['#e8590c','#f7931e','#ffd43b',hot?'#ff2e7e':'#e8590c'];
  for(let k=0;k<sp;k++)put('qcm-spark',sc[k%3],Math.round((Math.random()-.5)*(30+n*3)),Math.round((Math.random()-.5)*(24+n*2)));
  for(let k=0;k<fl;k++)put('qcm-flame',fc[k%4],Math.round((Math.random()-.5)*20),Math.round(-18-Math.random()*(14+n*1.5)));
},300);
/* la nouvelle question arrive par la gauche et pousse l'ancienne vers la droite */
function qcNext(same){clearTimeout(qcT);if(QWH){try{QWH.abort()}catch(e){}QWH=null}const box=document.getElementById('ap-qcm'),vp=box&&box.querySelector('.qcm-vp'),old=vp&&vp.querySelector('.qcm-body');
  const prev=QC.it;QC.it=(same&&prev&&prev.kind==='x'&&exoItem(Math.random,prev.gi))||qcPick();if(QC.it&&!QC.it.t0)QC.it.t0=Date.now();if(!old){qcDraw();qcBusy=false;return}qcBusy=true;
  const h0=vp.offsetHeight,tr=document.createElement('div');tr.className='qcm-track';tr.innerHTML=qcBody(QC.it);const nw=tr.firstChild;
  old.replaceWith(tr);tr.appendChild(old);tr.style.transition='none';tr.style.transform='translateX(-100%)';vp.style.height=h0+'px';qcHead();
  void tr.offsetWidth;tr.style.transition='';tr.style.transform='translateX(0)';vp.style.height=nw.offsetHeight+'px';
  setTimeout(()=>{tr.replaceWith(nw);vp.style.height='';qcBusy=false},400)}
document.addEventListener('click',e=>{const T=e.target;if(!T.closest)return;let x;
  if(x=T.closest('[data-qcmretry]')){if(QC&&!document.querySelector('#ap-qcm .qcm-track'))qcNext(true);return}
  if(x=T.closest('[data-qcmreset]')){if(!x.classList.contains('sure')){x.classList.add('sure');x.textContent='Confirmer la remise à zéro';return}const q=qcState();q.n=0;q.ok=0;learnSave();qcHead();return}
  if(x=T.closest('[data-qcmsc]')){const ft=x.parentNode,op=ft.querySelector('.qcm-pop');if(op){op.remove();x.setAttribute('aria-expanded','false');return}ft.insertAdjacentHTML('beforeend','<div class="qcm-pop"><button type="button" data-qcmreset>Remettre le score à zéro</button></div>');x.setAttribute('aria-expanded','true');return}
  if(!T.closest('.qcm-pop')){const op=document.querySelector('.qcm-pop');if(op){op.remove();const b=document.querySelector('[data-qcmsc]');if(b)b.setAttribute('aria-expanded','false')}}
  if(x=T.closest('[data-qcm]')){qcAnswer(+x.dataset.qcm,x);return}
  if(x=T.closest('[data-qcmpause]')){qcPause(x);return}
  if(x=T.closest('[data-qcmwhy]')){qcWhy(x);return}
  if(x=T.closest('[data-qcmnext]')){if(QC&&!document.querySelector('#ap-qcm .qcm-track'))qcNext();return}});
document.addEventListener('submit',e=>{const fm=e.target.closest&&e.target.closest('[data-qcmin]');if(!fm)return;e.preventDefault();if(!QC||!QC.it||!QC.it.inp||qcBusy)return;const it=QC.it,raw=fm.querySelector('input').value.trim();if(!raw)return;
  let v=NaN;try{v=cEval(raw.replace(/[^0-9,.()+\-×÷*\/^%√]/g,'').replace(/\s/g,''))}catch(er){v=parseFloat(raw.replace(/\s/g,'').replace(',','.'))}
  const tol=Math.max(Math.abs(it.a)*0.01,0.5*Math.pow(10,-it.dd));QC.saisie=raw;qcAnswer(isFinite(v)&&Math.abs(v-it.a)<=tol?it.ok:-1,fm.querySelector('button'))});
let rT=0;window.apRefresh=function(){clearTimeout(rT);rT=setTimeout(()=>{if(document.getElementById('ap-main')&&!stack.length)apRender()},60)};
window.apRender=apRender;
window.apInit=function(c){({learn,learnSave,LEIT,addDays,TODAY,esc,$,rtMark,seedRand,isWeekday,srvUrl,md}=c);st();migrer();if(document.body)dock();else addEventListener('DOMContentLoaded',dock)};
window.apQcItem=()=>QC&&QC.it;window.apExos=EXOS;window.apExoItem=exoItem;
})();
