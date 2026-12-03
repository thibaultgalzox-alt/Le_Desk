/* Le Desk : testeur de règles (chantier 7 de la feuille de route).
   Éprouve une règle simple sur l'historique journalier d'un titre, en euros, après frais et impôts,
   et la compare à « garder QQQ » et à « garder le titre ». Puis la soumet à des contrôles d'honnêteté :
   période de contrôle, comparaison avec des entrées tirées au hasard, nombre de réglages essayés, autres titres.
   Données : historique journalier Yahoo (ajusté des dividendes et divisions) relayé par le serveur Cloudflare (/yh), gratuit.
   Chargé après le script principal ; tsInit() reçoit les fonctions utiles. Aucun conseil d'achat : la page décrit ce qu'aurait fait une règle. */
(function(){
let $,esc,srvUrl,ySym,getWl,getLib;
const TAXE=0.314,ANS=365.25*864e5;
const nf=(v,d)=>v==null||!isFinite(v)?'n.d.':Number(v).toLocaleString('fr-FR',{minimumFractionDigits:d||0,maximumFractionDigits:d||0});
const pcs=(v,d)=>v==null||!isFinite(v)?'n.d.':(v>0?'+':'')+nf(v*100,d==null?1:d)+' %';
const pcu=(v,d)=>v==null||!isFinite(v)?'n.d.':nf(v*100,d==null?1:d)+' %';
const eur=v=>v==null||!isFinite(v)?'n.d.':nf(v,0)+' €';
const ddj=d=>d?d.slice(8,10)+'/'+d.slice(5,7)+'/'+d.slice(0,4):'';
function lsGet(k,def){try{const v=localStorage.getItem(k);return v?JSON.parse(v):def}catch(e){return def}}
function lsSet(k,v){try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}}

/* ---------- indicateurs (sur les cours dans la devise du titre) ---------- */
function sma(c,n){const o=new Float64Array(c.length).fill(NaN);let s=0;for(let i=0;i<c.length;i++){s+=c[i];if(i>=n)s-=c[i-n];if(i>=n-1)o[i]=s/n}return o}
function rsi(c,n){const o=new Float64Array(c.length).fill(NaN);let g=0,l=0;for(let i=1;i<c.length;i++){const d=c[i]-c[i-1],up=d>0?d:0,dn=d<0?-d:0;
  if(i<=n){g+=up/n;l+=dn/n;if(i===n)o[i]=l===0?100:100-100/(1+g/l)}else{g=(g*(n-1)+up)/n;l=(l*(n-1)+dn)/n;o[i]=l===0?100:100-100/(1+g/l)}}return o}
function hh(c,n){const o=new Float64Array(c.length).fill(NaN);for(let i=n;i<c.length;i++){let m=-Infinity;for(let k=i-n;k<i;k++)if(c[k]>m)m=c[k];o[i]=m}return o}
function ll(c,n){const o=new Float64Array(c.length).fill(NaN);for(let i=n;i<c.length;i++){let m=Infinity;for(let k=i-n;k<i;k++)if(c[k]<m)m=c[k];o[i]=m}return o}
function moisRangs(d){const n=d.length,deb=new Int16Array(n),fin=new Int16Array(n);let k=0;
  for(let i=0;i<n;i++){k=(i>0&&d[i].slice(0,7)===d[i-1].slice(0,7))?k+1:1;deb[i]=k}
  for(let i=n-1;i>=0;i--){k=(i<n-1&&d[i].slice(0,7)===d[i+1].slice(0,7))?k+1:1;fin[i]=k}return{deb,fin}}

/* ---------- règles ---------- */
const RULES=[
 {id:'rsi',nom:'Rebond après un excès de baisse',hz:'1 à 10 séances',fiches:['rsi','reversion'],
  txt:"Entre quand le RSI très court tombe sous un seuil : le titre vient de baisser fort et vite. Sort dès que le cours repasse au-dessus de sa moyenne courte, ou au bout de la durée maximale.",
  pq:"Ce qui pourrait marcher : les excès de court terme se corrigent souvent en partie (réversion). Ce qui peut échouer : la règle est publiée depuis 2008, beaucoup la suivent ; et une baisse peut aussi continuer.",
  P:[{k:'n',l:'RSI calculé sur (séances)',v:2,min:2,max:14},{k:'s',l:'Entrée quand le RSI passe sous',v:10,min:1,max:50},{k:'m',l:'Sortie au-dessus de la moyenne de (séances)',v:5,min:2,max:50},{k:'f',l:'Seulement si le cours est au-dessus de sa moyenne 200 j (1 oui, 0 non)',v:1,min:0,max:1}],
  G:{stop:0,hmax:10},
  prep:(S,p)=>({r:rsi(S.c,p.n),m:sma(S.c,p.m),t:sma(S.c,200)}),
  want:(S,I,i,p,pos)=>pos?!(S.c[i]>I.m[i]):(I.r[i]<p.s&&(!p.f||S.c[i]>I.t[i])),
  etat:(S,I,i,p)=>'RSI '+p.n+' séances : '+nf(I.r[i],0)+' (entrée sous '+p.s+')'+(p.f?' ; cours '+(S.c[i]>I.t[i]?'au-dessus':'en dessous')+' de la moyenne 200 j':'')},
 {id:'chute',nom:'Rebond après une chute',hz:'quelques séances',fiches:['reversion'],
  txt:"Entre après une baisse d'au moins X % en N séances, garde le titre un nombre fixe de séances (la durée maximale), puis sort.",
  pq:"Ce qui pourrait marcher : les chutes rapides sans nouvelle grave rebondissent souvent en partie. Ce qui peut échouer : une chute due à une vraie mauvaise nouvelle (résultats, enquête) a tendance à se prolonger.",
  P:[{k:'x',l:'Baisse d\'au moins (%)',v:5,min:1,max:50},{k:'n',l:'En (séances)',v:3,min:1,max:20}],
  G:{stop:0,hmax:5},
  prep:()=>({}),
  want:(S,I,i,p,pos)=>pos?true:(i>=p.n&&S.c[i]/S.c[i-p.n]-1<=-p.x/100),
  etat:(S,I,i,p)=>'Variation sur '+p.n+' séances : '+pcs(S.c[i]/S.c[i-p.n]-1)+' (entrée à -'+p.x+' % ou pire)'},
 {id:'cassure',nom:'Cassure du plus haut',hz:'2 à 8 semaines',fiches:['breakout','momentum'],
  txt:"Entre quand la clôture dépasse le plus haut des N dernières séances. Sort quand elle passe sous le plus bas des M dernières séances.",
  pq:"Ce qui pourrait marcher : les titres qui font de nouveaux plus hauts continuent souvent un temps (momentum). Ce qui peut échouer : beaucoup de faux départs, chacun coûte des frais et une petite perte.",
  P:[{k:'n',l:'Plus haut de (séances)',v:20,min:5,max:250},{k:'m',l:'Sortie sous le plus bas de (séances)',v:10,min:3,max:100}],
  G:{stop:0,hmax:0},
  prep:(S,p)=>({h:hh(S.c,p.n),l:ll(S.c,p.m)}),
  want:(S,I,i,p,pos)=>pos?!(S.c[i]<I.l[i]):S.c[i]>I.h[i],
  etat:(S,I,i,p)=>'Clôture '+nf(S.c[i],2)+' ; plus haut '+p.n+' séances '+nf(I.h[i],2)+' ; plus bas '+p.m+' séances '+nf(I.l[i],2)},
 {id:'tendance',nom:'Au-dessus de sa moyenne',hz:'plusieurs mois',fiches:['mm','drawdown'],
  txt:"Reste investi tant que le cours est au-dessus de sa moyenne des N dernières séances, sort en dessous. 210 séances correspondent à la moyenne 10 mois. La marge évite les allers-retours quand le cours colle à la moyenne.",
  pq:"Ce qui pourrait marcher : éviter le gros des krachs longs (2008, 2022). Ce qui peut échouer : en marché haché, on sort et rentre souvent trop tard ; ça réduit en général la pire chute plus que ça n'augmente le gain.",
  P:[{k:'n',l:'Moyenne de (séances)',v:210,min:10,max:300},{k:'b',l:'Marge autour de la moyenne (%)',v:0,min:0,max:10}],
  G:{stop:0,hmax:0},
  prep:(S,p)=>({m:sma(S.c,p.n)}),
  want:(S,I,i,p,pos)=>pos?S.c[i]>=I.m[i]*(1-p.b/100):S.c[i]>I.m[i]*(1+p.b/100),
  etat:(S,I,i,p)=>'Cours '+nf(S.c[i],2)+' ; moyenne '+p.n+' séances '+nf(I.m[i],2)+' ('+pcs(S.c[i]/I.m[i]-1)+')'},
 {id:'croise',nom:'Croisement de moyennes',hz:'plusieurs mois',fiches:['croisement','mm'],
  txt:"Reste investi tant que la moyenne courte est au-dessus de la moyenne longue (par exemple 50 et 200 séances).",
  pq:"Ce qui pourrait marcher : suivre les grandes tendances. Ce qui peut échouer : les deux moyennes réagissent tard, le signal arrive souvent après une bonne partie du mouvement.",
  P:[{k:'a',l:'Moyenne courte (séances)',v:50,min:5,max:150},{k:'b',l:'Moyenne longue (séances)',v:200,min:20,max:300}],
  G:{stop:0,hmax:0},
  prep:(S,p)=>({a:sma(S.c,p.a),b:sma(S.c,p.b)}),
  want:(S,I,i)=>I.a[i]>I.b[i],
  etat:(S,I,i,p)=>'Moyenne '+p.a+' : '+nf(I.a[i],2)+' ; moyenne '+p.b+' : '+nf(I.b[i],2)},
 {id:'mois',nom:'Tournant du mois',hz:'environ 1 semaine par mois',fiches:['anomalies'],
  txt:"Investi seulement sur les dernières séances d'un mois et les premières du suivant, hors marché le reste du temps.",
  pq:"Ce qui pourrait marcher : effet documenté depuis des décennies (versements de salaires et de fonds en début de mois). Ce qui peut échouer : l'effet est faible et s'est affaibli ; les frais de 24 ordres par an peuvent l'effacer.",
  P:[{k:'j',l:'Dernières séances du mois',v:4,min:1,max:10},{k:'k',l:'Premières séances du mois suivant',v:3,min:0,max:10}],
  G:{stop:0,hmax:0},
  prep:S=>moisRangs(S.d),
  want:(S,I,i,p,pos)=>{const n=i+1;if(n>=S.d.length)return pos;return I.fin[n]<=p.j||I.deb[n]<=p.k},
  etat:(S,I,i)=>'Séance '+I.deb[i]+' du mois, '+(I.fin[i]-1)+' séance(s) avant la fin du mois'}
];
const RB={};RULES.forEach(r=>RB[r.id]=r);

/* ---------- données : historique journalier Yahoo via le serveur ---------- */
const H={};
function fxSym(cur){if(!cur||cur==='EUR')return null;if(cur==='GBp'||cur==='GBX')return'EURGBP=X';if(cur==='ILA')return'EURILS=X';if(cur==='ZAc')return'EURZAR=X';return'EUR'+cur.toUpperCase()+'=X'}
const sousUnite=cur=>cur==='GBp'||cur==='GBX'||cur==='ILA'||cur==='ZAc'?100:1;
async function hist(sym){if(H[sym])return H[sym];
  const base=await srvUrl();if(!base)throw new Error("Adresse du serveur de cours inconnue : ouvre une fois l'adresse du serveur avec ?test=1.");
  const r=await fetch(base+'/yh?s='+encodeURIComponent(sym)+'&d=946684800');if(!r.ok)throw new Error('Serveur : erreur '+r.status+(r.status===404?' (serveur pas encore à jour)':''));
  const j=await r.json();const R=j&&j.chart&&j.chart.result&&j.chart.result[0];
  if(!R||!R.timestamp)throw new Error('Pas d\'historique Yahoo pour '+sym+(j&&j.err?' ('+j.err+')':''));
  const q=R.indicators.quote[0],adj=(R.indicators.adjclose&&R.indicators.adjclose[0]&&R.indicators.adjclose[0].adjclose)||q.close,off=(R.meta.gmtoffset||0);
  const o={sym,cur:R.meta.currency||'USD',nom:R.meta.longName||R.meta.shortName||sym,d:[],o:[],l:[],c:[]};
  for(let i=0;i<R.timestamp.length;i++){const c=q.close[i],a=adj[i];if(c==null||a==null||!(c>0)||!(a>0))continue;const f=a/c;
    const d=new Date((R.timestamp[i]+off)*1000).toISOString().slice(0,10);const op=(q.open[i]>0?q.open[i]:c)*f,lo=(q.low[i]>0?q.low[i]:Math.min(c,q.open[i]||c))*f;
    if(o.d.length&&o.d[o.d.length-1]===d){const k=o.d.length-1;o.c[k]=a;o.l[k]=Math.min(o.l[k],lo);continue}
    o.d.push(d);o.o.push(op);o.l.push(Math.min(lo,op,a));o.c.push(a)}
  if(o.d.length<260)throw new Error('Historique trop court pour '+sym+' ('+o.d.length+' séances)');
  return H[sym]=o}
/* taux de change aligné sur les dates du titre (dernier connu), en unités de devise pour 1 € */
function aligne(dates,src,val){const out=new Float64Array(dates.length).fill(NaN);if(!src)return out;let k=0,last=NaN;
  for(let i=0;i<dates.length;i++){while(k<src.d.length&&src.d[k]<=dates[i]){last=src[val][k];k++}out[i]=last}return out}
async function serie(sym){const T=await hist(sym);const fs=fxSym(T.cur),su=sousUnite(T.cur);
  const F=fs?await hist(fs):null;const fx=F?aligne(T.d,F,'c'):new Float64Array(T.d.length).fill(1);for(let i=0;i<fx.length;i++)fx[i]*=su;
  return{sym,nom:T.nom,cur:T.cur,d:T.d,o:Float64Array.from(T.o),l:Float64Array.from(T.l),c:Float64Array.from(T.c),fx}}
/* QQQ posé sur les dates du titre (cours de la veille si la Bourse américaine était fermée) */
function surDates(S,Q){if(Q.sym===S.sym)return Q;const oc=aligne(S.d,Q,'o'),cc=aligne(S.d,Q,'c'),lc=aligne(S.d,Q,'l'),fx=aligne(S.d,{d:Q.d,fx:Array.from(Q.fx)},'fx');
  const same=new Set(Q.d);for(let i=0;i<S.d.length;i++)if(!same.has(S.d[i])){oc[i]=cc[i];lc[i]=cc[i]}
  return{sym:Q.sym,nom:Q.nom,cur:Q.cur,d:S.d,o:oc,l:lc,c:cc,fx}}

/* ---------- simulation ---------- */
function sim(S,i0,i1,want,o){let cash=o.cap,sh=0,basis=0,en=0,ei=-1,yr=0,carry=0,fees=0,taxes=0,nOrd=0;
  const n=i1-i0+1,eq=new Float64Array(n),pos=new Uint8Array(n),tr=[];
  const buy=(i,p)=>{const inv=(cash-o.fix)/(1+o.pc);if(!(inv>0))return;fees+=cash-inv;nOrd++;sh=inv/p;basis=cash;cash=0;ei=i;tr.push({a:i,pa:p,ea:0})};
  const sell=(i,p,w)=>{const g=sh*p,fe=o.fix+o.pc*g;fees+=fe;nOrd++;cash=g-fe;yr+=cash-basis;const t=tr[tr.length-1];t.b=i;t.pb=p;t.r=cash/basis-1;t.w=w;sh=0;basis=0};
  const impots=i=>{const net=yr+carry;yr=0;if(net>0){const t=net*o.tax;taxes+=t;carry=0;if(cash>=t)cash-=t;else{const p=S.c[i]/S.fx[i],need=t-cash;cash=0;const k=Math.max(0,1-need/(sh*p));sh*=k;basis*=k}}else carry=net};
  let pend=o.init?1:(i0>0&&want(i0-1,false,-1)?1:0);
  for(let i=i0;i<=i1;i++){const fx=S.fx[i],k=i-i0;
    if(pend&&!sh){buy(i,S.o[i]/fx);en=S.o[i]}else if(!pend&&sh)sell(i,S.o[i]/fx,'règle');
    if(sh&&o.stop>0){const lv=en*(1-o.stop/100);if(S.l[i]<=lv){sell(i,Math.min(S.o[i],lv)/fx,'stop')}}
    if(!sh&&o.cash)cash*=1+o.cash/100/252;
    eq[k]=cash+sh*S.c[i]/fx;pos[k]=sh>0?1:0;
    if(i<i1){let w=want(i,sh>0,ei);if(sh&&o.hmax&&i-ei+1>=o.hmax)w=false;pend=w?1:0}
    if(o.tax&&i<i1&&S.d[i+1].slice(0,4)!==S.d[i].slice(0,4))impots(i)}
  if(sh)sell(i1,S.c[i1]/S.fx[i1],'fin');if(o.tax)impots(i1);eq[n-1]=cash;
  return{eq,pos,tr,fees,taxes,nOrd,fin:cash}}
function stats(S,i0,i1,r,cap){const eq=r.eq,n=eq.length,yrs=Math.max((Date.parse(S.d[i1])-Date.parse(S.d[i0]))/ANS,1/252);
  let pk=eq[0],dd=0,s=0,s2=0;for(let k=0;k<n;k++){if(eq[k]>pk)pk=eq[k];dd=Math.min(dd,eq[k]/pk-1);if(k){const x=eq[k]/eq[k-1]-1;s+=x;s2+=x*x}}
  const m=s/(n-1),v=Math.sqrt(Math.max(0,s2/(n-1)-m*m))*Math.sqrt(252);const exp=r.pos.reduce((a,b)=>a+b,0)/n;
  const T=r.tr.filter(t=>t.b!=null),G=T.filter(t=>t.r>0),L=T.filter(t=>t.r<=0);const avg=a=>a.length?a.reduce((x,t)=>x+t.r,0)/a.length:null;
  return{fin:r.fin,tot:r.fin/cap-1,cagr:Math.pow(r.fin/cap,1/yrs)-1,dd,vol:v,sharpe:v>0?m*252/v:null,exp,nT:T.length,win:T.length?G.length/T.length:null,
    gm:avg(G),pm:avg(L),dur:T.length?T.reduce((x,t)=>x+Math.max(1,t.b-t.a),0)/T.length:null,fees:r.fees,taxes:r.taxes,nOrd:r.nOrd,yrs}}

/* ---------- contrôle « hasard » : mêmes durées de détention, placées au hasard ---------- */
function rng(seed){let a=seed>>>0;return()=>{a|=0;a=a+0x6D2B79F5|0;let t=Math.imul(a^a>>>15,1|a);t=t+Math.imul(t^t>>>7,61|t)^t;return((t^t>>>14)>>>0)/4294967296}}
function chaine(trs,o){let v=o.cap;for(const t of trs){v=(v-o.fix)/(1+o.pc)*t*(1-o.pc)-o.fix;if(v<=0)return 0}return v}
function hasard(S,i0,i1,res,o,N){const T=res.tr.filter(t=>t.b!=null);if(T.length<3)return null;
  const D=T.map(t=>Math.max(1,t.b-t.a)),tot=i1-i0,used=D.reduce((a,b)=>a+b,0),free=tot-used;if(free<0)return null;
  const vR=chaine(T.map(t=>t.pb/t.pa),o);const R=rng(T.length*7919+i0),oe=i=>S.o[i]/S.fx[i];let ge=0;const vals=[];
  for(let s=0;s<N;s++){const d=D.slice();for(let k=d.length-1;k>0;k--){const j=Math.floor(R()*(k+1));[d[k],d[j]]=[d[j],d[k]]}
    const cut=[];for(let k=0;k<d.length;k++)cut.push(Math.floor(R()*(free+1)));cut.sort((a,b)=>a-b);
    let p=i0,prev=0;const rs=[];for(let k=0;k<d.length;k++){p+=cut[k]-prev;prev=cut[k];const a=p,b=Math.min(p+d[k],i1);rs.push(oe(b)/oe(a));p=b}
    const v=chaine(rs,o);vals.push(v);if(v>=vR)ge++}
  vals.sort((a,b)=>a-b);return{p:ge/N,med:vals[N>>1],vR,N,n:T.length}}

/* ---------- réglages essayés (pour le contrôle de surapprentissage) ---------- */
function essai(cle,sym){const E=lsGet('desk-ts-essais',{}),now=Date.now();for(const k in E)if(now-E[k].t>90*864e5)delete E[k];
  E[cle]={t:now,s:sym};lsSet('desk-ts-essais',E);return Object.values(E).filter(x=>x.s===sym).length}

/* ---------- état ---------- */
let F=lsGet('desk-ts-form',null)||{sym:'QQQ',rule:'rsi',per:'10',cap:10000,fix:1,pc:0.1,fisc:'cto',cash:0,p:{}};
let last=null,busy=false,uni=null;
function ruleParams(r){const P=Object.assign({},...r.P.map(x=>({[x.k]:x.v})),r.G,(F.p||{})[r.id]||{});return P}

/* ---------- affichage ---------- */
function css(){if(document.getElementById('ts-css'))return;const s=document.createElement('style');s.id='ts-css';s.textContent=`
#ts-body{max-width:760px}
.ts-rules{display:grid;grid-template-columns:repeat(auto-fill,minmax(150px,1fr));gap:8px;margin:8px 0 12px}
.ts-rule{display:flex;flex-direction:column;align-items:flex-start;gap:2px;text-align:left;padding:10px 12px;border:1.5px solid var(--line);border-radius:12px;background:var(--card);color:var(--ink);font:inherit;cursor:pointer;min-height:58px}
.ts-rule b{font-size:14px;line-height:1.2}.ts-rule span{font-size:12px;color:var(--mute)}
.ts-rule[aria-pressed="true"]{border-color:var(--ink);box-shadow:inset 0 0 0 1.5px var(--ink)}
.ts-params{display:grid;grid-template-columns:repeat(auto-fill,minmax(210px,1fr));gap:8px 14px;margin:10px 0}
.ts-params label{display:flex;flex-direction:column;gap:4px;font-size:13px;color:var(--mute)}.ts-params input,.ts-params select{font-size:16px;min-height:42px;width:100%;box-sizing:border-box}
.ts-why{font-size:13px;color:var(--mute);background:var(--soft);border-radius:10px;padding:8px 10px;margin:6px 0}
.ts-go{width:100%;min-height:52px;font-size:17px;font-weight:800;border-radius:14px;margin-top:6px}
.ts-kpis{display:grid;grid-template-columns:repeat(3,1fr);gap:8px}
.ts-kpi{border:1px solid var(--line);border-radius:12px;padding:10px;background:var(--card);min-width:0}
.ts-kpi .k{font-size:12px;color:var(--mute);display:flex;align-items:center;gap:6px}.ts-kpi .v{font:800 20px var(--f-d);margin-top:2px}.ts-kpi .s{font-size:12px;color:var(--mute)}
.ts-dot{display:inline-block;width:10px;height:10px;border-radius:3px;flex:none}
.ts-ecart{font-size:15px;margin:10px 0 0}
.ts-chk{list-style:none;padding:0;margin:0}.ts-chk li{display:grid;grid-template-columns:26px 1fr;gap:8px;padding:9px 0;border-top:1px solid var(--line)}.ts-chk li:first-child{border-top:0}
.ts-chk i{font-style:normal;width:22px;height:22px;border-radius:50%;display:flex;align-items:center;justify-content:center;font-size:13px;font-weight:800;color:#fff;margin-top:1px}
.ts-chk .ok{background:var(--up)}.ts-chk .mid{background:var(--warn)}.ts-chk .ko{background:var(--down)}.ts-chk .na{background:var(--line);color:var(--ink)}
.ts-chk b{display:block}.ts-chk span{font-size:13px;color:var(--mute)}
.ts-verdict{font-weight:700;margin:0 0 8px}
.ts-svg{width:100%;height:auto;display:block}.ts-svg text{font:11px var(--f-b);fill:var(--mute)}
.ts-tbl{width:100%;border-collapse:collapse;font-size:14px}.ts-tbl th,.ts-tbl td{padding:6px 4px;border-top:1px solid var(--line);text-align:right;white-space:nowrap}.ts-tbl th:first-child,.ts-tbl td:first-child{text-align:left;white-space:normal}
.ts-tbl thead th{border-top:0;font-size:12px;color:var(--mute);font-weight:600}
.ts-scroll{overflow-x:auto;-webkit-overflow-scrolling:touch}
.ts-up{color:var(--up)}.ts-dn{color:var(--down)}
.ts-links{display:flex;flex-wrap:wrap;gap:6px;margin-top:8px}.ts-links a{font-size:13px;padding:6px 10px;border:1px solid var(--line);border-radius:999px;text-decoration:none;color:var(--ink);background:var(--soft)}
.ts-btns{display:flex;flex-wrap:wrap;gap:8px;margin-top:8px}.ts-btns button{flex:1 1 140px;min-height:44px}
.ts-err{color:var(--down);font-weight:600}
@media (max-width:520px){.ts-kpi .v{font-size:17px}.ts-kpis{gap:6px}.ts-kpi{padding:8px}}
`;document.head.appendChild(s)}

function form(){const r=RB[F.rule]||RULES[0],P=ruleParams(r);
  const wl=(getWl()||{sections:[]}).sections.flatMap(s=>s.items).filter(i=>i.k==='stock'||i.k==='etf');
  return`<div class="card">
  <h3 style="margin-top:0">1. Le titre</h3>
  <label class="small muted" for="ts-sym">Ticker (QQQ, NVDA, MC.PA…)</label>
  <input id="ts-sym" list="ts-dl" value="${esc(F.sym)}" autocapitalize="characters" spellcheck="false" style="width:100%;font-size:17px;min-height:46px;box-sizing:border-box;margin-top:4px">
  <datalist id="ts-dl">${['QQQ','SPY'].concat(wl.map(i=>i.t)).filter((x,k,a)=>a.indexOf(x)===k).map(t=>'<option value="'+esc(t)+'">').join('')}</datalist>
  <h3>2. La règle</h3>
  <div class="ts-rules">${RULES.map(x=>`<button type="button" class="ts-rule" data-tsr="${x.id}" aria-pressed="${x.id===r.id}"><b>${esc(x.nom)}</b><span>${esc(x.hz)}</span></button>`).join('')}</div>
  <p style="margin:4px 0">${esc(r.txt)}</p>
  <p class="ts-why">${esc(r.pq)}</p>
  <div class="ts-params">${r.P.map(x=>`<label>${esc(x.l)}<input type="number" inputmode="decimal" data-tsp="${x.k}" value="${P[x.k]}" min="${x.min}" max="${x.max}" step="1"></label>`).join('')}
   <label>Stop : sortie si la perte atteint (%, 0 = sans)<input type="number" inputmode="decimal" data-tsp="stop" value="${P.stop}" min="0" max="50" step="1"></label>
   <label>Durée maximale (séances, 0 = sans)<input type="number" inputmode="numeric" data-tsp="hmax" value="${P.hmax}" min="0" max="500" step="1"></label></div>
  <h3>3. La période et les coûts</h3>
  <div class="ts-params">
   <label>Période testée<select id="ts-per">${[['3','3 dernières années'],['5','5 ans'],['10','10 ans'],['15','15 ans'],['max','Tout (depuis 2004 au plus tôt)']].map(([v,l])=>`<option value="${v}"${F.per===v?' selected':''}>${l}</option>`).join('')}</select></label>
   </div><details${F.open?' open':''} id="ts-cout"><summary class="small" style="cursor:pointer;min-height:36px;display:flex;align-items:center">Frais et fiscalité : ${nf(F.fix,1)} € et ${nf(F.pc,2)} % par ordre, ${F.fisc==='cto'?'compte-titres':'sans impôt'} (modifier)</summary><div class="ts-params">
   <label>Capital de départ (€)<input id="ts-cap" type="number" inputmode="numeric" value="${F.cap}" min="100" step="100"></label>
   <label>Frais fixes par ordre (€)<input id="ts-fix" type="number" inputmode="decimal" value="${F.fix}" min="0" step="0.5"></label>
   <label>Écart achat-vente et glissement par ordre (%)<input id="ts-pc" type="number" inputmode="decimal" value="${F.pc}" min="0" step="0.05"></label>
   <label>Fiscalité<select id="ts-fisc"><option value="cto"${F.fisc==='cto'?' selected':''}>Compte-titres : 31,4 % sur les gains de chaque année</option><option value="none"${F.fisc==='none'?' selected':''}>Sans impôt (PEA conservé 5 ans, ou comparaison brute)</option></select></label>
   <label>Intérêts sur l'argent hors marché (% par an)<input id="ts-cash" type="number" inputmode="decimal" value="${F.cash}" min="0" max="10" step="0.5"></label></div>
  <p class="small muted" style="margin:0 0 8px">Par défaut : 1 € par ordre comme chez Trade Republic, 0,1 % d'écart entre prix d'achat et de vente. Tout est compté en euros, change compris.</p></details>
  <button type="button" class="ts-go" id="ts-go">${busy?'Calcul…':'Tester la règle'}</button>
  <div id="ts-msg" class="small" style="margin-top:8px"></div>
 </div>`}

function lire(){const r=RB[F.rule];const p=(F.p=F.p||{})[r.id]=Object.assign({},(F.p||{})[r.id]||{});
  document.querySelectorAll('[data-tsp]').forEach(x=>{const v=parseFloat(String(x.value).replace(',','.'));if(isFinite(v))p[x.dataset.tsp]=v});
  const num=(id,d)=>{const v=parseFloat(String($(id).value).replace(',','.'));return isFinite(v)?v:d};
  F.sym=($('#ts-sym').value||'QQQ').trim().toUpperCase();F.per=$('#ts-per').value;F.cap=Math.max(100,num('#ts-cap',10000));F.fix=Math.max(0,num('#ts-fix',1));F.pc=Math.max(0,num('#ts-pc',0.1));F.fisc=$('#ts-fisc').value;F.cash=Math.max(0,num('#ts-cash',0));F.open=$('#ts-cout').open;lsSet('desk-ts-form',F)}

function yahoo(t){const it=(getWl()||{sections:[]}).sections.flatMap(s=>s.items).find(i=>i.t===t);if(it){try{return ySym(it)}catch(e){}}return t}

async function lancer(){if(busy)return;lire();busy=true;const msg=$('#ts-msg'),go=$('#ts-go');go.textContent='Calcul…';msg.textContent='Lecture de l\'historique…';uni=null;
  try{const sym=yahoo(F.sym);const[S,Q0]=await Promise.all([serie(sym),serie('QQQ')]);const Q=surDates(S,Q0);
    const r=RB[F.rule],p=ruleParams(r);const I=r.prep(S,p);
    // début : période choisie, mais au moins 210 séances d'historique (moyennes) et un taux de change connu
    const n=S.d.length,i1=n-1;let i0=Math.min(n-1,260);const ok=i=>isFinite(S.fx[i])&&isFinite(Q.fx[i])&&isFinite(Q.c[i])&&isFinite(Q.o[i]);while(i0<n&&!ok(i0))i0++;
    if(F.per!=='max'){const lim=new Date(Date.parse(S.d[i1])-(+F.per)*ANS).toISOString().slice(0,10);while(i0<n&&S.d[i0]<lim)i0++}
    if(i1-i0<120)throw new Error('Pas assez d\'historique sur la période pour '+sym+'.');
    const o={cap:F.cap,fix:F.fix,pc:F.pc/100,tax:F.fisc==='cto'?TAXE:0,cash:F.cash,stop:p.stop||0,hmax:Math.round(p.hmax||0)};
    const W=(i,pos,ei)=>r.want(S,I,i,p,pos,ei),ALL=()=>true,oh=Object.assign({},o,{init:1,stop:0,hmax:0});
    const R=sim(S,i0,i1,W,o),B=sim(Q,i0,i1,ALL,oh),T=S.sym===Q.sym?null:sim(S,i0,i1,ALL,oh);
    const st={R:stats(S,i0,i1,R,o.cap),B:stats(Q,i0,i1,B,o.cap),T:T?stats(S,i0,i1,T,o.cap):null};
    const c=i0+Math.floor((i1-i0)*2/3);
    const part=(a,b)=>({R:stats(S,a,b,sim(S,a,b,W,o),o.cap),B:stats(Q,a,b,sim(Q,a,b,ALL,oh),o.cap)});
    const split={a:part(i0,c),b:part(c+1,i1),da:S.d[c],db:S.d[c+1]};
    const cle=sym+'|'+r.id+'|'+JSON.stringify(p)+'|'+F.per;const nE=essai(cle,sym);
    const hz=hasard(S,i0,i1,R,Object.assign({},o,{tax:0}),600);
    // état aujourd'hui
    const lastT=R.tr[R.tr.length-1],enPos=R.pos[R.pos.length-1]===1&&!!lastT&&lastT.w==='fin';
    let dem=W(i1,enPos,enPos?lastT.a:-1);if(enPos&&o.hmax&&i1-lastT.a+1>=o.hmax)dem=false;
    last={S,Q,sym,r,p,o,i0,i1,R,B,T,st,split,nE,hz,etat:{pos:enPos,dem:!!dem,dep:enPos?S.d[lastT.a]:null,txt:r.etat(S,I,i1,p)}};
    msg.textContent='';rendu()}
  catch(e){msg.innerHTML='<span class="ts-err">'+esc(e.message||String(e))+'</span>'}
  finally{busy=false;const g=$('#ts-go');if(g)g.textContent='Tester la règle'}}

function checks(L){const{st,split,hz,nE}=L,out=[];const dR=st.R.cagr-st.B.cagr;
  out.push(dR>0?['ok','Bat QQQ gardé en euros, après frais'+(L.o.tax?' et impôts':''),pcs(st.R.cagr)+' par an contre '+pcs(st.B.cagr)+'.']:['ko','Ne bat pas QQQ gardé en euros, après frais'+(L.o.tax?' et impôts':''),pcs(st.R.cagr)+' par an contre '+pcs(st.B.cagr)+'. Garder QQQ aurait rapporté plus, sans effort.']);
  const a=split.a.R.cagr-split.a.B.cagr,b=split.b.R.cagr-split.b.B.cagr;
  out.push(b>0&&a>0?['ok','Tient sur la période de contrôle','Fait mieux que QQQ avant le '+ddj(split.db)+' ('+pcs(a)+' par an d\'écart) et après ('+pcs(b)+'). La règle ne marche pas que sur un seul épisode.']
   :b>0?['mid','Meilleure seulement sur la période récente','Écart avec QQQ : '+pcs(a)+' par an jusqu\'au '+ddj(split.da)+', puis '+pcs(b)+'. Un avantage qui n\'existait pas avant peut venir d\'un seul épisode.']
   :a>0?['ko','L\'avantage a disparu sur la période récente','Écart avec QQQ : '+pcs(a)+' par an jusqu\'au '+ddj(split.da)+', puis '+pcs(b)+' depuis. C\'est le schéma typique d\'une règle « mangée » ou surajustée.']
   :['ko','Ne bat QQQ ni avant ni après le '+ddj(split.db),'Écart : '+pcs(a)+' puis '+pcs(b)+' par an.']);
  if(!hz)out.push(['na','Comparaison avec le hasard impossible','Moins de 3 opérations : rien à comparer.']);
  else{const seuil=0.05/Math.max(1,nE);const p=hz.p;const t='Des entrées tirées au hasard, avec le même nombre d\'opérations et les mêmes durées, font aussi bien dans '+pcu(p,1)+' des '+hz.N+' tirages.';
    const tN=nE>1?' Tu as essayé '+nE+' réglages sur ce titre : plus on essaie, plus un bon résultat peut venir de la chance, donc la barre monte à moins de '+pcu(seuil,seuil<0.01?2:1)+'.':' Seuil : moins de 5 %.';
    out.push(p<seuil?['ok','Fait nettement mieux que le hasard',t+tN]:p<0.2?['mid','À peine mieux que le hasard',t+tN]:['ko','Pas mieux que le hasard',t+' Le résultat s\'explique sans doute par la tendance du titre plutôt que par le moment choisi.'+(nE>1?tN:'')])}
  const n=st.R.nT;out.push(n>=30?['ok','Assez d\'opérations pour juger',n+' opérations complètes.']:n>=10?['mid','Peu d\'opérations',n+' opérations : quelques coups de chance suffisent à faire le résultat. Il en faudrait au moins 30.']:['ko','Trop peu d\'opérations',n+' opération(s) : impossible de distinguer une règle d\'un hasard. Allonge la période ou essaie un autre titre.']);
  if(!uni)out.push(['na','Autres titres : pas encore testé','Une règle qui ne marche que sur un titre est probablement un hasard. Lance le test sur ta watchlist ou la bibliothèque, plus bas.']);
  else{const u=uni.res.filter(x=>!x.err);const k=u.filter(x=>x.R>x.T).length,m=med(u.map(x=>x.R-x.T));const sh=u.length?k/u.length:0;
    out.push(u.length<5?['na','Autres titres : trop peu de résultats',u.length+' titre(s) lus.']:sh>=0.6&&m>0?['ok','Marche aussi sur d\'autres titres','Fait mieux que garder le titre sur '+k+' titres sur '+u.length+' (écart médian '+pcs(m)+' par an).']:sh>=0.4?['mid','Résultat mitigé sur d\'autres titres','Mieux que garder le titre sur '+k+' sur '+u.length+' (écart médian '+pcs(m)+' par an).']:['ko','Ne marche pas sur la plupart des autres titres','Mieux que garder le titre sur seulement '+k+' sur '+u.length+' (écart médian '+pcs(m)+' par an).'])}
  return out}
const med=a=>{if(!a.length)return null;const s=a.slice().sort((x,y)=>x-y);return s[s.length>>1]};

function courbe(L){const{R,B,T,S,i0,i1}=L,n=R.eq.length,W=720,Hh=250,pl=44,pr=8,pt=10,pb=34;const step=Math.max(1,Math.floor(n/360));
  const ser=[[B.eq,'var(--mute)',''],T?[T.eq,'var(--ink)','4 4']:null,[R.eq,'var(--hot)','']].filter(Boolean);
  let mn=Infinity,mx=-Infinity;for(const[s]of ser)for(let k=0;k<n;k++){if(s[k]>0){mn=Math.min(mn,s[k]);mx=Math.max(mx,s[k])}}
  const lg=Math.log(mx/mn)>Math.log(4),f=v=>lg?Math.log(v):v,a=f(mn),b=f(mx)||a+1;const X=k=>pl+(W-pl-pr)*k/(n-1),Y=v=>pt+(Hh-pt-pb)*(1-(f(v)-a)/((b-a)||1));
  let h='<svg class="ts-svg" viewBox="0 0 '+W+' '+(Hh+12)+'" role="img" aria-label="Évolution du capital">';
  const ticks=lg?[mn,Math.sqrt(mn*mx),mx]:[mn,(mn+mx)/2,mx];for(const v of ticks){const y=Y(v);h+='<line x1="'+pl+'" x2="'+(W-pr)+'" y1="'+y+'" y2="'+y+'" style="stroke:var(--line)" stroke-width="1"/><text x="'+(pl-4)+'" y="'+(y+4)+'" text-anchor="end">'+(v>=1e4?nf(v/1000,0)+' k':nf(v,0))+'</text>'}
  for(const[s,c,da]of ser){let d='';for(let k=0;k<n;k+=step)d+=(d?'L':'M')+X(k).toFixed(1)+' '+Y(s[k]).toFixed(1);d+='L'+X(n-1).toFixed(1)+' '+Y(s[n-1]).toFixed(1);
    h+='<path d="'+d+'" fill="none" style="stroke:'+c+'" stroke-width="'+(c==='var(--hot)'?2:1.5)+'"'+(da?' stroke-dasharray="'+da+'"':'')+' stroke-linejoin="round"/>'}
  // bande « investi » sous le graphique
  const yb=Hh-pb+8;h+='<rect x="'+pl+'" y="'+yb+'" width="'+(W-pl-pr)+'" height="7" rx="2" style="fill:var(--soft)"/>';let k=0;
  while(k<n){if(R.pos[k]){let j=k;while(j<n&&R.pos[j])j++;h+='<rect x="'+X(k).toFixed(1)+'" y="'+yb+'" width="'+Math.max(1,X(j-1)-X(k)).toFixed(1)+'" height="7" style="fill:var(--hot)"/>';k=j}else k++}
  const yrs=[S.d[i0],S.d[i0+Math.floor((i1-i0)/2)],S.d[i1]];h+='<text x="'+pl+'" y="'+(Hh+10)+'">'+yrs[0].slice(0,4)+'</text><text x="'+((pl+W-pr)/2)+'" y="'+(Hh+10)+'" text-anchor="middle">'+yrs[1].slice(0,4)+'</text><text x="'+(W-pr)+'" y="'+(Hh+10)+'" text-anchor="end">'+yrs[2].slice(0,4)+'</text>';
  return h+'</svg><p class="small muted" style="margin:4px 0 0">Bande rose : périodes où la règle est investie. Échelle '+(lg?'logarithmique (une même hauteur = un même pourcentage)':'normale')+'.</p>'}

function rendu(){const box=$('#ts-res');if(!box||!last)return;const L=last,{st,r,S}=L;const Tn=L.T?S.sym:null;
  const kp=(lab,col,s,sub)=>`<div class="ts-kpi"><div class="k"><span class="ts-dot" style="background:${col}"></span>${esc(lab)}</div><div class="v">${eur(s.fin)}</div><div class="s">${pcs(s.cagr)} par an</div>${sub?'<div class="s">'+sub+'</div>':''}</div>`;
  const d=st.R.cagr-st.B.cagr;const C=checks(L);const nok=C.filter(c=>c[0]==='ok').length,nko=C.filter(c=>c[0]==='ko').length;
  const verdict=nko===0&&nok>=4?'La règle passe les contrôles. C\'est une piste, pas une preuve : l\'étape suivante serait de la suivre sur le papier (journal, type Idée) quelques semaines avant d\'y engager de l\'argent.'
    :nko>=2?'Règle fragile : plusieurs contrôles échouent. Le résultat brut ne suffit pas à lui faire confiance.'
    :'Résultat à confirmer : au moins un contrôle reste douteux.';
  const row=(lab,f)=>'<tr><td>'+lab+'</td><td>'+f(st.R)+'</td><td>'+f(st.B)+'</td>'+(st.T?'<td>'+f(st.T)+'</td>':'')+'</tr>';
  const trs=L.R.tr.filter(t=>t.b!=null).slice(-15).reverse();
  box.innerHTML=`<div class="card">
   <h3 style="margin-top:0">Résultat : ${esc(r.nom)} sur ${esc(L.sym)}</h3>
   <p class="small muted" style="margin-top:-4px">Du ${ddj(S.d[L.i0])} au ${ddj(S.d[L.i1])} (${nf(st.R.yrs,1)} ans), ${eur(L.o.cap)} au départ, en euros${L.o.tax?', impôts payés':''}.</p>
   <div class="ts-kpis">${kp('Ta règle','var(--hot)',st.R)}${kp('Garder QQQ','var(--mute)',st.B)}${st.T?kp('Garder '+Tn,'var(--ink)',st.T):''}</div>
   <p class="ts-ecart">Écart avec QQQ : <b class="${d>0?'ts-up':'ts-dn'}">${pcs(d)} par an</b>. Pire chute : ${pcu(-st.R.dd,0)} pour la règle, ${pcu(-st.B.dd,0)} pour QQQ.</p>
   ${courbe(L)}
  </div>
  <div class="card"><h3 style="margin-top:0">Contrôles d'honnêteté</h3><p class="ts-verdict">${esc(verdict)}</p>
   <ul class="ts-chk">${C.map(c=>`<li><i class="${c[0]}">${c[0]==='ok'?'✓':c[0]==='ko'?'✕':c[0]==='mid'?'!':'?'}</i><div><b>${esc(c[1])}</b><span>${esc(c[2])}</span></div></li>`).join('')}</ul>
   <div class="ts-links"><a href="#" data-apf="backtest">Comprendre : surapprentissage</a><a href="#" data-apf="survivant">Biais du survivant</a><a href="#" data-apf="emh">Efficience des marchés</a>${r.fiches.map(f=>{return'<a href="#" data-apf="'+f+'">Fiche : '+esc({rsi:'RSI',reversion:'réversion',breakout:'cassures',momentum:'momentum',mm:'moyennes mobiles',drawdown:'drawdown',croisement:'croisements',anomalies:'anomalies'}[f]||f)+'</a>'}).join('')}</div>
  </div>
  <div class="card"><h3 style="margin-top:0">Chiffres détaillés</h3><div class="ts-scroll"><table class="ts-tbl"><thead><tr><th></th><th>Règle</th><th>QQQ</th>${st.T?'<th>'+esc(Tn)+'</th>':''}</tr></thead><tbody>
   ${row('Rendement annuel moyen',s=>pcs(s.cagr))}${row('Gain total',s=>pcs(s.tot,0))}${row('Pire chute (du plus haut au plus bas)',s=>pcu(s.dd,0))}
   ${row('Volatilité (amplitude des variations, par an)',s=>pcu(s.vol,0))}${row('Ratio de Sharpe (gain par unité de risque)',s=>s.sharpe==null?'n.d.':nf(s.sharpe,2))}
   ${row('Temps investi',s=>pcu(s.exp,0))}${row('Ordres passés',s=>nf(s.nOrd))}${row('Frais payés',s=>eur(s.fees))}${row('Impôts payés',s=>eur(s.taxes))}</tbody></table></div>
   <p class="small" style="margin:10px 0 0">${st.R.nT} opérations, ${st.R.win==null?'':pcu(st.R.win,0)+' gagnantes'}, gain moyen ${pcs(st.R.gm)}, perte moyenne ${pcs(st.R.pm)}, durée moyenne ${nf(st.R.dur,1)} séances.</p>
   ${trs.length?`<details style="margin-top:8px"><summary class="small" style="cursor:pointer">Les ${trs.length} dernières opérations</summary><div class="ts-scroll"><table class="ts-tbl"><thead><tr><th>Entrée</th><th>Sortie</th><th>Séances</th><th>Résultat</th><th>Motif</th></tr></thead><tbody>${trs.map(t=>`<tr><td>${ddj(S.d[t.a])}</td><td>${ddj(S.d[t.b])}</td><td>${Math.max(1,t.b-t.a)}</td><td class="${t.r>0?'ts-up':'ts-dn'}">${pcs(t.r)}</td><td>${t.w==='fin'?'fin du test':esc(t.w)}</td></tr>`).join('')}</tbody></table></div></details>`:''}
  </div>
  <div class="card"><h3 style="margin-top:0">Où en est la règle aujourd'hui</h3>
   <p style="margin:0">${L.etat.pos?'La règle serait investie depuis le '+ddj(L.etat.dep)+(L.etat.dem?', et y resterait à la prochaine séance.':', et en sortirait à l\'ouverture de la prochaine séance.'):(L.etat.dem?'La règle serait hors marché, et y entrerait à l\'ouverture de la prochaine séance.':'La règle serait hors marché, et y resterait à la prochaine séance.')}</p><p class="small muted" style="margin:4px 0 0">${esc(L.etat.txt)} (clôture du ${ddj(S.d[L.i1])}). C'est l'état mécanique de la règle, pas une recommandation.</p></div>
  <div class="card" id="ts-uni"><h3 style="margin-top:0">Sur d'autres titres</h3>
   <p class="small" style="margin:0">Même règle, mêmes réglages, même période, comparée à garder chaque titre. Environ 0,3 Mo de données par titre.</p>
   <div class="ts-btns"><button type="button" data-tsu="wl">Ma watchlist (actions)</button><button type="button" data-tsu="lib">30 plus grosses de la bibliothèque</button></div><div id="ts-ub" style="margin-top:10px">${uniHtml()}</div></div>
  <div class="card"><h3 style="margin-top:0">Ce que ce test ne dit pas</h3><ul class="small" style="margin:0;padding-left:18px">
   <li><b>Biais du survivant.</b> Les titres testés existent encore aujourd'hui. Ceux qui ont sombré ou ont été retirés de la cote n'y sont pas, ce qui embellit surtout les règles qui misent sur un rebond.</li>
   <li><b>Surapprentissage.</b> En essayant beaucoup de réglages, on finit toujours par en trouver un qui aurait brillé dans le passé. Le compteur de réglages essayés et la période de contrôle sont là pour ça.</li>
   <li><b>Historique court.</b> 3 ou 5 ans ne couvrent souvent qu'un seul type de marché. Les données Yahoo remontent au plus à 2000, et la conversion en euros commence fin 2003.</li>
   <li><b>Exécution idéale.</b> Ordres supposés passés à l'ouverture de la séance suivant le signal, fractions d'action autorisées, stop exécuté à son niveau sauf si l'ouverture est déjà plus bas. En vrai, il y a des écarts, des horaires (titres US cotés en Europe hors séance américaine) et des émotions.</li>
   <li><b>Impôts simplifiés.</b> Gains et pertes compensés par année civile, pertes reportées sans limite de durée (la loi les limite à 10 ans). Garder QQQ est taxé une seule fois, à la fin, comme si on cédait tout.</li>
   <li><b>Le passé ne se répète pas forcément.</b> Une règle connue de tous a tendance à perdre son avantage une fois publiée.</li></ul></div>`;
  }

function uniHtml(){if(!uni)return'';const u=uni.res;const ok=u.filter(x=>!x.err);const k=ok.filter(x=>x.R>x.T).length,kq=ok.filter(x=>x.R>x.Q).length;
  const s=ok.slice().sort((a,b)=>(b.R-b.T)-(a.R-a.T));
  return`<p class="small" style="margin:0 0 6px">${uni.fait?'':'En cours : '+u.length+' sur '+uni.total+'… '}${ok.length?'Mieux que garder le titre : <b>'+k+' sur '+ok.length+'</b>. Mieux que QQQ : <b>'+kq+' sur '+ok.length+'</b>. Écart médian avec le titre : <b>'+pcs(med(ok.map(x=>x.R-x.T)))+' par an</b>.':''}</p>
  <div class="ts-scroll"><table class="ts-tbl"><thead><tr><th>Titre</th><th>Règle /an</th><th>Garder /an</th><th>Écart</th><th>Opér.</th></tr></thead><tbody>${s.map(x=>`<tr><td>${esc(x.t)}</td><td>${pcs(x.R)}</td><td>${pcs(x.T)}</td><td class="${x.R>x.T?'ts-up':'ts-dn'}">${pcs(x.R-x.T)}</td><td>${x.n}</td></tr>`).join('')}${u.filter(x=>x.err).map(x=>`<tr><td>${esc(x.t)}</td><td colspan="4" class="small muted" style="text-align:left">${esc(x.err)}</td></tr>`).join('')}</tbody></table></div>
  ${uni.fait?'<p class="small muted" style="margin:6px 0 0">Titres actuels seulement (biais du survivant), chacun sur la période choisie ou depuis son introduction si elle est plus récente.</p>':''}`}

async function univers(kind){if(!last||busy||(uni&&!uni.fait))return;const L=last;
  let list=[];if(kind==='wl'){list=(getWl()||{sections:[]}).sections.flatMap(s=>s.items).filter(i=>i.k==='stock').map(i=>{let y=i.t;try{y=ySym(i)}catch(e){}return y})}
  else{const it=(getLib()||{}).items||{};list=Object.keys(it).filter(t=>!t.includes('.')&&it[t].capi>0).sort((a,b)=>it[b].capi-it[a].capi).slice(0,30)}
  list=list.filter((x,k,a)=>a.indexOf(x)===k&&x!==L.sym).slice(0,60);if(!list.length){$('#ts-ub').innerHTML='<p class="small muted">Aucun titre à tester.</p>';return}
  uni={res:[],total:list.length,fait:false};$('#ts-ub').innerHTML=uniHtml();const d0=L.S.d[L.i0],d1=L.S.d[L.i1],Q0=H['QQQ']?await serie('QQQ'):null;
  const un=async t=>{try{const S=await serie(t);const Q=surDates(S,Q0||await serie('QQQ'));const n=S.d.length;let i0=Math.min(n-1,260);while(i0<n&&(S.d[i0]<d0||!isFinite(S.fx[i0])||!isFinite(Q.c[i0])))i0++;let i1=n-1;while(i1>i0&&S.d[i1]>d1)i1--;
      if(i1-i0<120)throw new Error('historique trop court');const I=L.r.prep(S,L.p);const W=(i,pos,ei)=>L.r.want(S,I,i,L.p,pos,ei),oh=Object.assign({},L.o,{init:1,stop:0,hmax:0});
      const R=stats(S,i0,i1,sim(S,i0,i1,W,L.o),L.o.cap),T=stats(S,i0,i1,sim(S,i0,i1,()=>true,oh),L.o.cap),B=stats(Q,i0,i1,sim(Q,i0,i1,()=>true,oh),L.o.cap);
      uni.res.push({t,R:R.cagr,T:T.cagr,Q:B.cagr,n:R.nT})}catch(e){uni.res.push({t,err:e.message||String(e)})}
    const b=$('#ts-ub');if(b)b.innerHTML=uniHtml()};
  for(let k=0;k<list.length;k+=3)await Promise.all(list.slice(k,k+3).map(un));
  uni.fait=true;rendu()}

function mount(){const v=document.getElementById('ts-body');if(!v||!$)return;css();v.innerHTML=form()+'<div id="ts-res"></div>';if(last)rendu()}
document.addEventListener('click',e=>{const T=e.target;if(!T.closest)return;let x;
  if(x=T.closest('[data-tstest]')){F.sym=x.dataset.tstest;lsSet('desk-ts-form',F);last=null;uni=null;location.hash='#testeur';mount();return}
  if(!T.closest('#v-testeur'))return;
  if(x=T.closest('[data-tsr]')){lire();F.rule=x.dataset.tsr;lsSet('desk-ts-form',F);const r=document.getElementById('ts-res').innerHTML;document.getElementById('ts-body').firstElementChild.outerHTML=form();return}
  if(T.closest('#ts-go')){lancer();return}
  if(x=T.closest('[data-tsu]')){univers(x.dataset.tsu);return}});
window.tsShow=function(){if(!document.getElementById('ts-sym'))mount()};
window.tsInit=function(c){({$,esc,srvUrl,ySym,getWl,getLib}=c);mount()};
/* pour les tests hors appli */
window.tsMoteur={sma,rsi,hh,ll,moisRangs,sim,stats,hasard,RULES,checks};
})();
