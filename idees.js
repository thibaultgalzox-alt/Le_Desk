/* TRADY : « Mes idées » (23 déc. 2026).
   Noter une idée en quelques secondes (titre, raison, horizon, ce qui prouverait qu'il a tort), puis mesurer lesquelles marchent.
   - data/idees/main.json : écrit par l'appli seule. Chaque enregistrement passe par une file gardée sur le téléphone (rien ne se perd
     hors ligne) et par une fusion idée par idée avec la version en ligne (deux appareils ne s'écrasent pas).
   - data/idees/mesures.json : écrit par le serveur seul (scripts/idees.py, 22h35 et 6h20). L'appli n'y calcule aucun verdict ; elle
     ajoute seulement l'écart « en direct » des idées en cours, avec les mêmes cours de départ.
   Règle de fond : titre, sens, départ et échéance sont figés à l'enregistrement, et une idée ne s'efface plus après 24 h. */
(function(){
let A0=null,$,esc,fmt,pct,shortD;
const V0={v:1,mise:400,items:[]};
let doc=null,mes=null,onglet='idees',ouverte=null,B=null,Q={},qA=0,envoi=false,echec=false,toutFini=false,lecon=null;
const KQ='desk-idees-file';
const lire=(k,d)=>{try{return JSON.parse(localStorage.getItem(k))||d}catch(e){return d}},ecrire=(k,v)=>{try{localStorage.setItem(k,JSON.stringify(v))}catch(e){}};
let file=lire(KQ,[]);
const copie=v=>JSON.parse(JSON.stringify(v));

/* ---------- vocabulaire ---------- */
const TYPES=[
 ['resultats','📊','Résultats','Ses résultats sont ou seront meilleurs que prévu.',['Le prochain trimestre sort sous les attentes','La direction baisse ses prévisions']],
 ['croissance','🚀','Croissance','Son activité grandit plus vite que les autres.',['La croissance des ventes ralentit deux trimestres de suite','Un concurrent lui prend des clients']],
 ['prix','🏷️','Pas chère','Son cours est bas par rapport à ses bénéfices.',['Ses bénéfices baissent : elle était peu chère pour une bonne raison','Les analystes réduisent leurs prévisions de bénéfice']],
 ['annonce','📣','Annonce','Une nouvelle change la donne pour elle.',['L\'annonce est annulée ou retardée','L\'effet sur les ventes ne se voit pas au trimestre suivant']],
 ['graphique','📈','Graphique','La tendance du cours est bonne.',['Le cours repasse sous sa moyenne des 50 derniers jours','Le cours casse son dernier plus bas']],
 ['rebond','🪃','Baisse exagérée','Elle a trop baissé, elle peut remonter.',['Le cours fait un nouveau plus bas','La raison de la baisse se confirme dans les chiffres']],
 ['inities','🕵️','Dirigeants','Ses dirigeants investissent leur propre argent.',['Les dirigeants se mettent à céder leurs actions','Les prochains résultats déçoivent']],
 ['macro','🌍','Économie','Les taux, le pétrole ou le secteur jouent pour elle.',['Les taux partent dans l\'autre sens','Le reste du secteur ne suit pas']],
 ['scanner','📡','Scanner','Elle est sortie dans le scanner de TRADY.',['Le signal du scanner s\'inverse','Le mouvement s\'arrête en quelques jours']],
 ['x','💬','Vu sur X','J\'en entends beaucoup parler.',['On n\'en parle plus et le cours retombe','Aucun fait ne vient confirmer ce qui se dit']],
 ['autre','✨','Intuition','Je le sens, sans preuve précise.',['Rien de concret ne se passe d\'ici l\'échéance','Le cours fait un nouveau plus bas']]];
const TY=Object.fromEntries(TYPES.map(t=>[t[0],t]));
/* pari inverse (« moins bien que l'indice ») : une raison et ce qui la démentirait, dans l'autre sens */
const TYB={resultats:['Ses résultats sont ou seront décevants.',['Le prochain trimestre dépasse les attentes','La direction relève ses prévisions']],croissance:['Son activité ralentit.',['La croissance des ventes repart','Elle gagne un gros client']],
 prix:['Son cours est trop élevé par rapport à ses bénéfices.',['Ses bénéfices accélèrent et justifient le cours','Les analystes relèvent leurs prévisions de bénéfice']],annonce:['Une nouvelle abîme son activité.',['L\'annonce est corrigée ou annulée','Le trimestre suivant ne montre aucun dégât']],
 graphique:['La tendance du cours est mauvaise.',['Le cours repasse au-dessus de sa moyenne des 50 derniers jours','Le cours dépasse son dernier plus haut']],rebond:['Elle a trop monté, elle peut redescendre.',['Le cours fait un nouveau plus haut','Les chiffres confirment la hausse']],
 inities:['Ses dirigeants cèdent leurs actions.',['Les dirigeants se remettent à investir','Les prochains résultats surprennent en bien']],macro:['Les taux, le pétrole ou le secteur jouent contre elle.',['Les taux partent dans l\'autre sens','Le reste du secteur tient bon']],
 scanner:['Le scanner de TRADY a relevé un signal de baisse.',['Le signal du scanner s\'inverse','Le mouvement s\'arrête en quelques jours']],x:['Beaucoup de critiques circulent sur elle.',['Aucun fait ne vient confirmer ce qui se dit','Le cours monte malgré les critiques']],autre:['Je le sens, sans preuve précise.',['Rien de concret ne se passe d\'ici l\'échéance','Le cours fait un nouveau plus haut']]};
const phraseT=(k,s)=>s<0?TYB[k][0]:TY[k][3],torts=(k,s)=>s<0?TYB[k][1]:TY[k][4];
const HZ=[[7,'1 semaine'],[14,'2 semaines'],[30,'1 mois'],[91,'3 mois'],[182,'6 mois'],[365,'1 an']],hzN=j=>(HZ.find(h=>h[0]===j)||[0,j+' jours'])[1];
const SUR=[[1,'Un peu'],[2,'Assez'],[3,'Beaucoup']];
const RELU={'oui+':['up','Bonne raison, bon résultat. C\'est ce genre d\'idée qu\'il faut savoir refaire.'],'partie+':['up','Le résultat est bon, mais ta raison n\'explique pas tout.'],'non+':['warn','Bon résultat pour une autre raison que la tienne : c\'est de la chance, pas encore une méthode.'],
 'oui-':['warn','Tu avais raison sur la société, mais le cours n\'a pas suivi : c\'était peut-être déjà attendu par tout le monde.'],'partie-':['down','Ta raison ne tenait qu\'à moitié, et le cours l\'a vu.'],'non-':['down','Ta raison était fausse et le résultat aussi. L\'erreur est claire, donc utile.']};

const STYLE=`
#wl-trade{white-space:nowrap}
.id-seg{margin:0 0 14px}.id-seg button{border:0;border-radius:0;background:transparent;color:var(--ink);font-size:15px;font-weight:800;min-height:48px;justify-content:center;padding:8px 4px}.id-seg button.on{background:var(--ink);color:var(--bg)}
.id-new{width:100%;justify-content:center;min-height:52px;font-size:17px;font-weight:800;background:#ffb454;color:#06222e;border-color:#ffb454;border-radius:14px;margin:0 0 14px}
.id-h{margin:18px 0 8px;font-size:17px}
.id-c{background:var(--card);border:1px solid var(--line);border-radius:14px;margin:0 0 10px;overflow:hidden}.id-c.relire{border:2px solid #ffb454}
.id-t{display:grid;grid-template-columns:40px minmax(0,1fr) auto;gap:2px 12px;align-items:center;width:100%;padding:12px 14px;background:transparent;border:0;border-radius:0;color:var(--ink);font:inherit;text-align:left;cursor:pointer}
.id-lg{grid-row:1/3;width:40px;height:40px;border-radius:50%;overflow:hidden;display:grid;place-items:center;background:var(--soft);border:1px solid var(--line);font:700 13px var(--f-b);color:var(--ink)}.id-lg img{width:100%;height:100%;object-fit:cover;background:#fff}
.id-t .n{font-weight:800;font-size:16.5px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.id-t .n small{font-weight:500;font-size:13px;color:var(--mute)}
.id-t .g{font:700 19px/1.1 var(--f-d);text-align:right;white-space:nowrap;font-variant-numeric:tabular-nums}.id-t .s{font-size:12.5px;color:var(--mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.id-t .s2{font-size:12px;color:var(--mute);text-align:right;white-space:nowrap}
.id-p{height:4px;background:var(--soft)}.id-p i{display:block;height:100%;background:#2bb0a3}
.id-d{padding:12px 14px 14px;border-top:1px solid var(--line);font-size:14.5px}.id-d p{margin:0 0 10px}.id-d h4{margin:14px 0 4px;font-size:13px;color:var(--mute);font-family:var(--f-b)}
.id-k{display:grid;grid-template-columns:1fr auto;gap:5px 12px;margin:10px 0;font-variant-numeric:tabular-nums}.id-k b{text-align:right}.id-k .t{border-top:1px solid var(--line);padding-top:6px;font-weight:800}
.id-b{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}.id-b>*{min-height:42px}
.id-v{background:var(--soft);border-radius:12px;padding:12px 14px;margin:0 0 12px}.id-v p{margin:0 0 8px}.id-v .id-b{margin-top:0}
.id-ev{display:grid;grid-template-columns:52px minmax(0,1fr);gap:4px 10px;font-size:13.5px;line-height:1.4}.id-ev span{color:var(--mute)}
.id-svg{display:block;width:100%;height:auto;touch-action:pan-y;margin:4px 0}.id-svg text{font:600 11px var(--f-b);fill:var(--ink)}.id-svg .m{fill:var(--mute)}
.id-li{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin:0 0 10px;color:var(--ink);font:inherit;min-height:52px;cursor:pointer}.id-li .e{flex:none;width:32px;height:32px;border-radius:10px;background:#ffb454;display:grid;place-items:center;font-size:17px}
.id-li .x{flex:1;min-width:0}.id-li .x b{display:block;font:700 15px/1.25 var(--f-d)}.id-li .x span{display:block;font-size:13px;color:var(--mute);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.id-li .g{font:700 17px var(--f-d);white-space:nowrap}
.id-ag{margin-top:10px}.id-ag .id-li{background:var(--soft);margin:0}
.id-r{padding:12px 0;border-bottom:1px solid var(--line)}.id-r:last-child{border-bottom:0}.id-r .l{display:flex;justify-content:space-between;gap:10px;align-items:baseline}.id-r .l b{font-size:15.5px}.id-r .l .g{font:700 17px var(--f-d);white-space:nowrap}.id-r .q{font-size:13px;color:var(--mute);line-height:1.45;margin-top:4px}
.id-z{position:relative;height:12px;background:var(--soft);border-radius:4px;margin:7px 0 2px}.id-z u{position:absolute;left:50%;top:-3px;bottom:-3px;width:2px;margin-left:-1px;background:var(--mute)}.id-z i{position:absolute;top:0;bottom:0;border-radius:4px;min-width:3px}.id-z .p{background:var(--up)}.id-z .m{background:var(--down)}.id-z .tot{opacity:.45}
.id-m{display:grid;grid-template-columns:1fr 1fr;gap:8px;margin:10px 0}.id-m div{background:var(--soft);border-radius:12px;padding:12px}.id-m b{display:block;font:700 24px/1.1 var(--f-d)}.id-m span{display:block;font-size:13px;color:var(--mute);line-height:1.35;margin-top:4px}
.id-j{height:12px;border-radius:99px;background:var(--soft);overflow:hidden;margin:4px 0 10px}.id-j i{display:block;height:100%;background:#2bb0a3}
#ids{position:fixed;inset:0;z-index:1200;background:rgba(4,20,28,.6);display:flex;align-items:flex-end;justify-content:center}#ids[hidden]{display:none}body.ids-on{overflow:hidden}
.ids{background:var(--card);color:var(--ink);width:100%;max-width:560px;max-height:94dvh;border-radius:20px 20px 0 0;display:flex;flex-direction:column}
@media(min-width:700px){#ids{align-items:center}.ids{border-radius:20px;max-height:88vh}}
.ids-h{display:flex;justify-content:space-between;align-items:center;padding:14px 16px 8px}.ids-h h3{margin:0;font-size:20px}.ids-x{width:44px;height:44px;padding:0;justify-content:center;border-radius:50%;font-size:20px}
.ids-c{overflow-y:auto;overscroll-behavior:contain;padding:0 16px 12px;flex:1}.ids-f{padding:10px 16px calc(12px + env(safe-area-inset-bottom,0px));border-top:1px solid var(--line)}.ids-f button{width:100%;justify-content:center;min-height:52px;font-size:17px;font-weight:800;background:#ffb454;color:#06222e;border-color:#ffb454;border-radius:14px}.ids-f button.non{background:var(--soft);color:var(--mute);border-color:var(--line)}.ids-f p{margin:0 0 8px;font-size:13px;text-align:center}
.ids-l{font:700 14.5px var(--f-b);margin:16px 0 7px}.ids-l small{font-weight:500;color:var(--mute);font-size:13px}
.ids-o{display:flex;flex-wrap:wrap;gap:7px}.ids-o button{min-height:42px;padding:6px 12px;border-radius:999px;border:1px solid var(--line);background:var(--soft);color:var(--ink);font-size:14px;gap:6px;text-align:left;line-height:1.3}.ids-o button.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}.ids-o.duo button{flex:1;justify-content:center;border-radius:12px;font-weight:700}.ids-o.col button{border-radius:12px;width:100%}
.ids-t{display:flex;align-items:center;gap:12px;background:var(--soft);border-radius:14px;padding:10px 12px}.ids-t .x{flex:1;min-width:0}.ids-t b{display:block;font-size:17px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.ids-t .x span{font-size:13px;color:var(--mute)}
.ids input[type=search],.ids textarea,.ids input[type=text]{width:100%;font-size:16px}.ids textarea{min-height:54px;margin-top:8px}.ids-p{font-size:13.5px;color:var(--mute);margin:8px 0 0}
.id-w{display:flex;flex-direction:column;gap:0}.id-w .id-t{padding:10px 0;border-bottom:1px solid var(--line)}.id-w .id-t:last-of-type{border-bottom:0}.id-w .id-new{margin:12px 0 0}
#id-toast{position:fixed;left:50%;bottom:96px;transform:translateX(-50%);z-index:1300;background:var(--ink);color:var(--bg);padding:12px 16px;border-radius:14px;font:600 14px/1.4 var(--f-b);width:max-content;max-width:88vw;text-align:center;transition:opacity .25s;pointer-events:none}`;
{const s=document.createElement('style');s.textContent=STYLE;document.head.appendChild(s)}

/* ---------- données ---------- */
const items=()=>(doc&&doc.items)||[],M=x=>(mes&&mes.m&&mes.m[x.id])||null,parId=id=>items().find(x=>x.id===id);
function fusion(v,F){v=v&&typeof v==='object'?v:copie(V0);v.items=v.items||[];
  for(const o of F){if(o.mise){v.mise=o.mise;continue}
    if(o.del){v.items=v.items.filter(x=>x.id!==o.del);continue}
    const k=v.items.findIndex(x=>x.id===o.id);if(k<0){if(!o.patch)v.items.push(copie(o.x))}else v.items[k]=o.patch?{...v.items[k],...copie(o.patch)}:v.items[k]}
  v.maj=new Date().toISOString();return v}
function enregistrer(o){file.push(o);ecrire(KQ,file);doc=fusion(copie(doc||V0),[o]);rendre();envoyer()}
async function envoyer(){const db=A0.db();if(envoi||!file.length||!db)return;envoi=true;
  try{while(file.length){const n=file.length,d=await db.doc('idees/main').get();const v=fusion(d.exists?copie(d.data()):null,file.slice(0,n));await db.doc('idees/main').set(v);
      file=file.slice(n);ecrire(KQ,file);doc=fusion(v,file);echec=false}}
  catch(e){echec=true}finally{envoi=false;rendre()}}
function brancher(){const db=A0.db();if(!db)return;
  db.doc('idees/main').onSnapshot(s=>{if(envoi)return;doc=fusion(s.exists?copie(s.data()):null,file);rendre()},()=>{});
  db.doc('idees/mesures').onSnapshot(s=>{mes=s.exists?s.data():null;rendre()},()=>{});
  envoyer();setInterval(envoyer,60000);addEventListener('online',envoyer)}

/* ---------- mesures affichées ---------- */
const auj=()=>new Date().toLocaleDateString('fr-CA',{timeZone:'Europe/Paris'}),jrs=(a,b)=>Math.round((Date.parse(b+'T12:00:00Z')-Date.parse(a+'T12:00:00Z'))/864e5);
const ech=x=>(M(x)||{}).ech||new Date(Date.parse(x.at)+x.jours*864e5).toISOString().slice(0,10);
/* écart affiché : la mesure du serveur, ou l'écart en direct quand le titre cote en dollars comme l'indice */
function ecart(x){const m=M(x)||{};if(m.etat==='fini')return{v:m.net,fini:true,r:m.r,b:m.b,f:m.frais};
  const q=Q[x.y||x.t],i=Q.QQQ,p0=m.p0||(x.e&&x.e.ouvert&&x.e.p),b0=m.q0||(x.e&&x.e.ouvert&&x.e.b),f=m.frais!=null?m.frais:fraisRef();
  if(q&&i&&q.p&&i.p&&p0&&b0&&(m.cur||q.cur)==='USD'&&(!m.src||m.src!=='cloture')){const r=(q.p/p0-1)*100,b=(i.p/b0-1)*100;if(Math.abs(r-(m.r||0))<40)return{v:(r-b)*(x.sens<0?-1:1)-f,r,b,f,direct:true}}
  return m.net!=null?{v:m.net,r:m.r,b:m.b,f:m.frais}:null}
const mise=()=>(doc&&doc.mise)||400,fraisRef=()=>(2/mise()+.001)*100;
const nul=v=>Math.abs(v)<.05,pts=(v,d=1)=>v==null?'':nul(v)?'0 pt':(v>0?'+':'')+fmt(v,d)+' pt'+(Math.abs(v)>=2?'s':''),cl=v=>v==null||nul(v)?'':v>0?'up':'down';
const nom=x=>x.nom||x.t;
function reste(x){const n=jrs(auj(),ech(x));return n>1?'encore '+n+' jours':n===1?'se termine demain':n===0?'se termine ce soir':'résultat à la prochaine mesure'}
function groupes(){const L=items().slice().sort((a,b)=>b.at.localeCompare(a.at)),fini=x=>(M(x)||{}).etat==='fini';
  return{relire:L.filter(x=>fini(x)&&!(x.relu&&x.relu.v)),cours:L.filter(x=>!fini(x)&&!x.arret).sort((a,b)=>ech(a).localeCompare(ech(b))),arret:L.filter(x=>!fini(x)&&x.arret),finies:L.filter(x=>fini(x)&&x.relu&&x.relu.v)}}
async function direct(force){if(document.visibilityState!=='visible'||(!force&&Date.now()-qA<25000))return;const L=items().filter(x=>(M(x)||{}).etat!=='fini');if(!L.length)return;qA=Date.now();
  const base=await A0.srvUrl();if(!base)return;const S=[...new Set(['QQQ',...L.map(x=>x.y||x.t)])];
  for(let k=0;k<S.length;k+=25)try{const a=await(await fetch(base+'/yq?s='+encodeURIComponent(S.slice(k,k+25).join(',')),{cache:'no-store'})).json();(a||[]).forEach(z=>{const q=z.d&&A0.yParse(z.d);if(q)Q[z.s]=q})}catch(e){}
  rendre()}

/* ---------- morceaux ---------- */
const logo=x=>{const f=A0.FHP[x.t]&&A0.FHP[x.t].logo,ini=esc(x.t.replace(/[^A-Z0-9]/gi,'').slice(0,2));return'<span class="id-lg" aria-hidden="true">'+(f&&/^https:/.test(f)?'<img src="'+esc(f)+'" alt="" loading="lazy" onerror="this.replaceWith(document.createTextNode(\''+ini+'\'))">':ini)+'</span>'};
function tete(x,attr){const g=ecart(x),m=M(x)||{},T=TY[x.type]||TY.autre;
  return'<button type="button" class="id-t" '+attr+'>'+logo(x)+'<span class="n"'+(g?'':' style="grid-column:2/4"')+'>'+esc(x.t)+' <small>'+esc(x.nom||'')+'</small></span>'+(g?'<span class="g '+cl(g.v)+'">'+pts(g.v)+'</span>':'')
    +'<span class="s">'+T[1]+' '+T[2]+(x.sens<0?', moins bien que l\'indice':'')+'</span><span class="s2">'+(m.etat==='fini'?'finie le '+esc(shortD(m.d)):x.arret?'arrêtée, encore mesurée':g?esc(reste(x)):'pas encore mesurée')+'</span></button>'}
const euros=v=>(v>0?'+':v<0?'-':'')+fmt(Math.abs(v),Math.abs(v)<10?1:0)+' €';
function courbe(x){const m=M(x);if(!m||!m.pts||m.pts.length<3)return'';const P=[[m.d0,0,0],...m.pts.slice(m.pts[0][0]===m.d0?1:0)],W=320,H=120,R=70,ys=P.flatMap(p=>[p[1],p[2]]),lo=Math.min(0,...ys),hi=Math.max(0,...ys),e=(hi-lo)||1;
  const t0=Date.parse(P[0][0]),t1=Date.parse(P[P.length-1][0]),X=p=>4+(Date.parse(p[0])-t0)/((t1-t0)||1)*(W-R-4),Y=v=>10+(hi-v)/e*(H-28),lig=k=>P.map((p,i)=>(i?'L':'M')+X(p).toFixed(1)+' '+Y(p[k]).toFixed(1)).join('');
  const L=P[P.length-1];let a=Y(L[1]),b=Y(L[2]);if(Math.abs(a-b)<14){const mi=(a+b)/2,s=a<=b?-1:1;a=mi+7*s;b=mi-7*s}
  return'<svg class="id-svg" viewBox="0 0 '+W+' '+H+'" role="img" data-idg="'+esc(x.id)+'" aria-label="'+esc(x.t)+' '+esc(pct(L[1]))+', indice '+esc(pct(L[2]))+' depuis le '+esc(shortD(m.d0))+'"><line x1="4" x2="'+(W-R)+'" y1="'+Y(0)+'" y2="'+Y(0)+'" stroke="var(--line)"/>'
    +'<path d="'+lig(2)+'" fill="none" stroke="var(--mute)" stroke-width="2" stroke-dasharray="4 3" stroke-linejoin="round"/><path d="'+lig(1)+'" fill="none" stroke="#1f9e90" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round"/>'
    +'<circle cx="'+X(L)+'" cy="'+Y(L[1])+'" r="4" fill="#1f9e90" stroke="var(--card)" stroke-width="2"/>'
    +'<text x="'+(W-R+8)+'" y="'+(a+4)+'">'+esc(x.t.slice(0,8))+'</text><text class="m" x="'+(W-R+8)+'" y="'+(b+4)+'">Indice</text><text class="m" x="4" y="'+(H-3)+'">'+esc(shortD(m.d0))+'</text><text class="m" x="'+(W-R)+'" y="'+(H-3)+'" text-anchor="end">'+esc(shortD(L[0]))+'</text>'
    +'<g class="cur" visibility="hidden"><line y1="6" y2="'+(H-16)+'" stroke="var(--ink)" stroke-width="1"/></g></svg><p class="small idg-t" style="min-height:1.5em;margin:0">'+(x.sens<0?'Ici, tu gagnes si la ligne du titre passe sous celle de l\'indice.':'Trait plein : le titre. Pointillé : l\'indice.')+'</p>'}
function detail(x){const m=M(x)||{},g=ecart(x),T=TY[x.type]||TY.autre,fini=m.etat==='fini',P=((A0.plans()||{}).plans||[]).filter(p=>p.ideeId===x.id&&p.statut!=='abandonne'),cur=m.cur||(x.e&&x.e.cur)||'USD',sy={USD:'$',EUR:'€',GBP:'£',GBp:'p',CHF:'CHF'}[cur]||cur,dg=v=>fmt(v,v<10?3:2);
  let h='<div class="id-d">';
  if(fini){const s=m.net>0;h+='<div class="id-v"><p><b>'+(nul(m.net)?'Ton idée a fait comme l\'indice, frais compris.':s?'Ton idée a battu l\'indice de '+fmt(m.net,1)+' point'+(m.net>=2?'s':'')+', frais compris.':'Ton idée a fait '+fmt(-m.net,1)+' point'+(m.net<=-2?'s':'')+' de moins que l\'indice, frais compris.')+'</b>'+(m.arrete?' Le titre n\'est plus coté : la mesure s\'arrête à son dernier cours.':'')+'</p>';
    if(x.relu&&x.relu.v){const z=RELU[x.relu.v+(s?'+':'-')];h+='<p class="'+z[0]+'"><b>'+z[1]+'</b></p>'+(lecon===x.id?'<label class="f">Ce que tu en retiens (facultatif)<input type="text" id="id-lec" maxlength="240" style="font-size:16px" value="'+esc(x.relu.lecon||'')+'"></label><div class="id-b" style="margin-top:8px"><button type="button" data-idle="'+esc(x.id)+'">Garder</button></div>':(x.relu.lecon?'<p><b>Ce que j\'en retiens :</b> '+esc(x.relu.lecon)+'</p>':'')+'<button type="button" class="ghost" data-idrv="'+esc(x.id)+'">Modifier</button>')}
    else h+='<p>Ta raison s\'est-elle vérifiée ?</p><div class="id-b">'+[['oui','Oui'],['partie','En partie'],['non','Non']].map(o=>'<button type="button" data-idre="'+o[0]+'" data-id="'+esc(x.id)+'">'+o[1]+'</button>').join('')+'</div>';
    h+='</div>'}
  h+=courbe(x);
  if(g)h+='<div class="id-k"><span>'+esc(x.t)+'</span><b class="'+cl(g.r)+'">'+pct(g.r)+'</b><span>Indice (Nasdaq 100'+(cur!=='USD'?', converti en '+esc(cur==='EUR'?'euros':cur):'')+')</span><b class="'+cl(g.b)+'">'+pct(g.b)+'</b><span>Frais d\'un aller-retour</span><b>-'+fmt(g.f,1)+' pt</b><span class="t">'+(fini?'Écart final':'Écart à ce jour')+'</span><b class="t '+cl(g.v)+'">'+pts(g.v)+'</b></div>';
  const cn=x.e&&x.e.p?dg(x.e.p)+' '+sy:'';
  h+='<p class="small">Notée le '+esc(new Date(x.at).toLocaleString('fr-FR',{day:'numeric',month:'long',hour:'2-digit',minute:'2-digit'}))+(cn?', cours affiché '+esc(cn):'')+'. '+(m.src==='ouverture'?'La Bourse était fermée : l\'idée part de l\'ouverture suivante, '+dg(m.p0)+' '+esc(sy)+'.':m.src==='cloture'?(cn?'Ce cours ne correspondait pas à la séance':'Le cours n\'était pas lisible')+' : l\'idée part de la clôture du jour, '+dg(m.p0)+' '+esc(sy)+'.':m.etat==='illisible'?'Le serveur n\'arrive pas à lire les cours de ce titre pour le moment.':!m.etat||m.etat==='attente'?(x.e&&x.e.ouvert?'Première mesure officielle ce soir, après la clôture.':'La Bourse était fermée : l\'idée partira de l\'ouverture suivante.'):'')+' Échéance : '+esc(shortD(ech(x)))+' ('+esc(hzN(x.jours))+').</p>';
  h+='<h4>Ma raison</h4><p>'+T[1]+' '+esc(x.raison||phraseT(x.type in TY?x.type:'autre',x.sens))+(x.sur?' <span class="small">J\'y crois '+['','un peu','assez','beaucoup'][x.sur]+'.</span>':'')+'</p>';
  if(x.src&&x.src.titre)h+='<p class="small">Notée depuis l\'Agenda : '+esc(x.src.titre)+'</p>';
  h+='<h4>Ce qui prouverait que j\'ai tort</h4><p>'+esc(x.tort||'')+(x.seuil?(x.tort?'<br>':'')+'Le cours passe '+(x.sens<0?'au-dessus de ':'sous ')+dg(x.seuil)+' '+esc(sy)+'.':'')+(m.seuilLe?' <b class="down">Touché le '+esc(shortD(m.seuilLe).replace(/\.$/,''))+'.</b>':'')+'</p>';
  if(m.ev&&m.ev.length)h+='<h4>Ce qui s\'est passé depuis</h4><div class="id-ev">'+m.ev.map(e=>'<span>'+esc(shortD(e.quand))+'</span><div>'+esc(e.titre.replace(new RegExp('^'+x.t.replace(/[^\w]/g,'\\$&')+'\\s*:\\s*'),''))+'</div>').join('')+'</div>';
  const pr=prochain(x);if(pr)h+='<h4>À venir</h4><div class="id-ev"><span>'+esc(shortD(pr.d))+'</span><div>'+esc(pr.t)+(pr.d>ech(x)?' (après l\'échéance)':'')+'</div></div>';
  if(m.arret)h+='<p style="margin-top:12px">Arrêtée le '+esc(shortD(m.arret.d))+' à <b class="'+cl(m.arret.net)+'">'+pts(m.arret.net)+'</b>'+(x.arret.pourquoi?' : '+esc(x.arret.pourquoi):'')+'. TRADY continue de la mesurer jusqu\'à l\'échéance, pour savoir si tu as bien fait.</p>';
  if(P.length)h+='<p style="margin-top:12px">'+({ouvert:'Position ouverte',clos:'Position clôturée'}[P[0].statut]||'Plan préparé')+' dans ton portefeuille. <a href="#" data-idto="pf">Voir</a></p>';
  const defi='Je suis débutant en finance. Mon idée : '+nom(x)+' ('+x.t+') va faire '+(x.sens<0?'moins bien':'mieux')+' que le Nasdaq 100 d\'ici le '+shortD(ech(x))+'. Ma raison : '+(x.raison||phraseT(x.type,x.sens))+' Ce qui prouverait que j\'ai tort : '+(x.tort||('cours à '+x.seuil))+'. Contredis-moi : les 3 meilleurs arguments contre mon idée, avec des faits récents que tu as vérifiés, puis dis-moi si ma preuve d\'erreur est vraiment mesurable. Phrases simples, et pas de conseil d\'investissement.';
  h+='<div class="id-b"><button type="button" class="ghost" data-t="'+esc(x.t)+'">Fiche</button>'+(A0.dansWl(x.t)?'<button type="button" class="ghost" data-idag="'+esc(x.t)+'">Agenda</button>':'')
    +(fini?'':'<a class="btn ghost" target="_blank" rel="noopener" href="https://claude.ai/new?q='+encodeURIComponent(defi)+'">Contredis-moi</a>'+(x.sens>0&&!P.length?'<button type="button" class="ghost" data-idplan="'+esc(x.id)+'">Préparer un plan</button>':''))
    +(fini||x.arret?'':Date.now()-Date.parse(x.at)<864e5?'<button type="button" class="ghost" data-iddel="'+esc(x.id)+'">Effacer</button>':'<button type="button" class="ghost" data-idstop="'+esc(x.id)+'">Je n\'y crois plus</button>')+'</div>';
  return h+'</div>'}
function prochain(x){const L=[],c=A0.cal(),a=auj();for(const r of(c&&c.rows)||[])if(r.s===x.t&&r.d>=a)L.push({d:r.d,t:'Publication de ses résultats'});
  const J=A0.jours();for(const d in J)if(d>=a)for(const e of(J[d]&&J[d].evenements)||[])if((e.tickers||[]).includes(x.t)&&String(e.id).startsWith('cal:')&&Date.parse(e.quand)>Date.now()&&!(e.type==='resultats'&&L.some(z=>/résultats/.test(z.t))))L.push({d,t:String(e.titre||'').replace(x.t+' : ','')});
  return L.sort((p,q)=>p.d.localeCompare(q.d))[0]||null}
const carte=(x,k)=>'<div class="id-c'+(k?' '+k:'')+'" id="idc-'+esc(x.id)+'">'+tete(x,'data-ido="'+esc(x.id)+'" aria-expanded="'+(ouverte===x.id)+'"')+((M(x)||{}).etat==='fini'?'':'<div class="id-p"><i style="width:'+Math.max(2,Math.min(100,jrs(x.at.slice(0,10),auj())/x.jours*100)).toFixed(0)+'%"></i></div>')+(ouverte===x.id?detail(x):'')+'</div>';

/* ---------- page « Mes idées » ---------- */
function rendreIdees(){const G=groupes();let h='<button type="button" class="id-new" data-idn="">＋ Noter une idée</button>';
  if(!items().length)return h+'<div class="card"><h3>Pourquoi noter tes idées</h3><p>Une idée qui marche peut être de la chance. Vingt idées notées avant de connaître la suite montrent ce que tu sais vraiment repérer.</p><p style="margin:0">Tu choisis un titre et une raison, TRADY fige le cours. À l\'échéance, il compare avec le Nasdaq 100, frais compris. Aucun argent n\'est nécessaire.</p></div>';
  if(file.length&&echec)h+='<div class="att"><b>Pas encore envoyé</b><div>'+(file.length>1?'Tes derniers changements sont gardés':'Ton dernier changement est gardé')+' sur ce téléphone et '+(file.length>1?'partiront':'partira')+' dès que la connexion revient.</div></div>';
  if(G.relire.length)h+='<h3 class="id-h">À relire</h3>'+G.relire.map(x=>carte(x,'relire')).join('');
  if(G.cours.length)h+='<h3 class="id-h">En cours</h3>'+G.cours.map(x=>carte(x)).join('');
  if(G.arret.length)h+='<h3 class="id-h">Arrêtées, encore mesurées</h3>'+G.arret.map(x=>carte(x)).join('');
  if(G.finies.length)h+='<h3 class="id-h">Finies</h3>'+G.finies.slice(0,toutFini?999:8).map(x=>carte(x)).join('')+(G.finies.length>8&&!toutFini?'<button type="button" class="ghost" data-idtout>Voir les '+G.finies.length+' idées finies</button>':'');
  return h+'<p class="small" style="margin-top:12px">Les chiffres sont l\'écart avec le Nasdaq 100, frais compris : +2 pts veut dire 2 points de mieux que l\'indice.</p>'}
function barre(g,mx){const w=Math.min(50,Math.abs(g.moy)/mx*50).toFixed(1);return'<div class="id-z"><i class="'+(g.moy>=0?'p':'m')+(g.verdict==='mieux'||g.verdict==='moins'?'':' tot')+'" style="'+(g.moy>=0?'left:50%':'right:50%')+';width:'+w+'%"></i><u></u></div>'}
function verdict(g,B){if(g.verdict==='mieux')return'<b class="up">Ça marche mieux que le hasard.</b> À confirmer sur les prochaines idées.';if(g.verdict==='moins')return'<b class="down">Ça fait moins bien que l\'indice, et ce n\'est pas de la malchance.</b>';
  if(g.verdict==='hasard')return'Rien ne prouve encore que ce soit autre chose que le hasard.';
  const a=B.minIdees-g.n,b=B.minPeriodes-g.per;return'Trop tôt pour conclure : il manque '+[a>0?a+' idée'+(a>1?'s':'')+' finie'+(a>1?'s':''):'',b>0?b+' période'+(b>1?'s':'')+' différente'+(b>1?'s':''):''].filter(Boolean).join(' et ')+'.'}
function rendreBilan(){const Bi=mes&&mes.bilan,T=Bi&&Bi.tous,G=groupes(),enC=G.cours.length+G.arret.length;let h='';
  if(!T){const p=G.cours[0];h+='<div class="card"><h3>Ton bilan commence à la première idée finie</h3><p style="margin:0">'+(p?'La prochaine à se terminer est '+esc(p.t)+', le '+esc(shortD(ech(p)))+'. ':'')+'Il faudra au moins 10 idées finies, étalées dans le temps, pour qu\'une conclusion soit sérieuse.</p></div>'}
  else{const F=items().filter(x=>(M(x)||{}).etat==='fini'),H=F.filter(x=>x.sens>0),s=H.reduce((a,x)=>a+mise()*(M(x).r-M(x).frais)/100,0),i=H.reduce((a,x)=>a+mise()*M(x).b/100,0),av=Math.min(1,Math.min(T.n/Bi.minIdees,T.per/Bi.minPeriodes));
    h+='<div class="card"><div class="kpis" style="margin-top:0"><div class="kpi"><div class="l">Écart moyen avec l\'indice</div><div class="v '+cl(T.moy)+'">'+pts(T.moy)+'</div><div class="small">par idée, frais compris</div></div><div class="kpi"><div class="l">Ont battu l\'indice</div><div class="v">'+T.gagne+' sur '+T.n+'</div><div class="small">'+(enC?enC+' encore en cours':'')+'</div></div></div>'
      +(av<1?'<div class="small">Solidité du bilan : '+T.n+' idée'+(T.n>1?'s':'')+' sur '+Bi.minIdees+', '+T.per+' période'+(T.per>1?'s':'')+' sur '+Bi.minPeriodes+'</div><div class="id-j"><i style="width:'+Math.max(4,av*100).toFixed(0)+'%"></i></div>':'')
      +'<p>'+verdict(T,Bi)+'</p>'+(H.length?'<p style="margin:0">Avec '+fmt(mise(),0)+' € sur chaque idée de hausse finie : <b class="'+cl(s)+'">'+euros(s)+'</b> après frais, contre <b class="'+cl(i)+'">'+euros(i)+'</b> avec le même argent dans l\'indice.</p>':'')+'</div>';
    const L=Object.entries(Bi.types).sort((a,b)=>b[1].moy-a[1].moy),mx=Math.max(3,...L.map(z=>Math.abs(z[1].moy)));
    h+='<div class="card"><h3>Quelles raisons marchent</h3><p class="small" style="margin:0">Au centre, l\'indice. À droite, mieux que lui ; à gauche, moins bien. Une barre pâle n\'est pas encore une preuve.</p>'+L.map(([k,g])=>'<div class="id-r"><div class="l"><b>'+(TY[k]||TY.autre)[1]+' '+(TY[k]||TY.autre)[2]+'</b><span class="g '+cl(g.moy)+'">'+pts(g.moy)+'</span></div>'+barre(g,mx)+'<div class="q">'+g.gagne+' sur '+g.n+' '+(g.gagne>1?'ont':'a')+' battu l\'indice. '+verdict(g,Bi)+'</div></div>').join('')+'</div>';
    const R=Bi.relu||{},n=k=>(R['oui'+k]||0)+(R['partie'+k]||0),tot=Object.values(R).reduce((a,b)=>a+b,0);
    if(tot)h+='<div class="card"><h3>Raison juste ou chance</h3><p class="small" style="margin:0">Le résultat seul trompe : ce qui compte, c\'est d\'avoir gagné pour la raison que tu avais écrite.</p><div class="id-m">'+[[n('+'),'gagnées, et ta raison tenait au moins en partie'],[R['non+']||0,'gagnées par chance, ta raison était fausse'],[n('-'),'perdues, alors que ta raison tenait au moins en partie'],[R['non-']||0,'perdues, et ta raison était fausse']].map(z=>'<div><b>'+z[0]+'</b><span>'+z[1]+'</span></div>').join('')+'</div></div>';
    const S=SUR.filter(z=>Bi.sur&&Bi.sur[z[0]]);if(S.length>1)h+='<div class="card"><h3>Quand tu y crois plus, as-tu plus souvent raison ?</h3>'+S.map(z=>{const g=Bi.sur[z[0]];return'<div class="id-r"><div class="l"><b>'+z[1]+'</b><span class="g '+cl(g.moy)+'">'+pts(g.moy)+'</span></div><div class="q">'+g.gagne+' sur '+g.n+' '+(g.gagne>1?'ont':'a')+' battu l\'indice.</div></div>'}).join('')+'</div>'}
  h+='<div class="card"><label class="f" style="font-size:14px;color:var(--ink)">Mise imaginée par idée, en euros<input type="number" id="id-mise" min="50" max="100000" step="50" inputmode="numeric" value="'+mise()+'" style="width:140px;font-size:16px"></label><p class="small" style="margin:8px 0 0">Un ordre coûte 1 € chez Trade Republic, donc 2 € par idée. Avec '+fmt(mise(),0)+' €, l\'aller-retour coûte environ '+fmt(fraisRef(),1)+' %, écart entre les deux prix du marché compris.</p></div>'
   +'<details class="card"><summary style="cursor:pointer;font-weight:700">Comment c\'est compté</summary><div style="margin-top:10px;font-size:14px"><p>Le cours de départ est figé quand tu enregistres. Si la Bourse est fermée, l\'idée part de l\'ouverture suivante, parce que le cours de la veille n\'existe plus.</p><p>L\'indice est le Nasdaq 100 (fonds QQQ), mesuré sur les mêmes dates. Les dividendes comptent des deux côtés, et l\'indice est converti dans la devise du titre.</p><p>Une idée ne s\'efface plus après 24 heures, et une idée arrêtée reste mesurée jusqu\'à son échéance. Sans cette règle, on oublie ses erreurs et le bilan ment.</p><p style="margin:0">Une raison est jugée à partir de 10 idées finies, réparties sur 6 périodes différentes. Dix idées notées la même semaine montent ou baissent souvent ensemble : elles comptent presque comme une seule.</p></div></details>'+(T?A0.mesureHtml(['idees']):'');
  return h}
function occupe(b){const a=document.activeElement;return b.contains(a)&&a.matches('input,textarea')}
function rendre(){if(!A0)return;const pi=$('#id-idees'),pb=$('#id-bilan');
  if(location.hash==='#portefeuille'&&pi){const y=onglet;pi.hidden=y!=='idees';pb.hidden=y!=='bilan';$('#id-pf').hidden=y!=='pf';document.querySelectorAll('.id-seg button').forEach(b=>{b.classList.toggle('on',b.dataset.idto===y);b.setAttribute('aria-selected',b.dataset.idto===y)});
    if(y==='idees'&&!occupe(pi))pi.innerHTML=rendreIdees();if(y==='bilan'&&!occupe(pb))pb.innerHTML=rendreBilan()}
  rendreAccueil();document.querySelectorAll('[data-idb]').forEach(b=>{b.innerHTML=bandeHtml(b.dataset.idb)});document.querySelectorAll('.jev[aria-expanded="true"] .id-ag').forEach(rendreAg)}
function aller(o,id){onglet=o;if(id)ouverte=id;if(location.hash!=='#portefeuille')location.hash='portefeuille';else rendre();setTimeout(()=>{const e=id?$('#idc-'+CSS.escape(id)):$('#v-portefeuille');if(e)e.scrollIntoView({behavior:'smooth',block:'start'})},120);direct()}

/* ---------- Accueil, fiche, Watchlist, Agenda ---------- */
function rendreAccueil(){const b=$('#id-acc');if(!b||!doc)return;const G=groupes(),n=G.cours.length,r=G.relire.length;
  $('#id-acc-s').textContent=r?r+' à relire'+(n?', '+n+' en cours':''):n?n+' en cours, mesurée'+(n>1?'s':'')+' contre l\'indice':'Note une idée, vois si elle bat l\'indice';
  const L=G.relire.concat(G.cours).slice(0,4);b.innerHTML='<div class="id-w">'+L.map(x=>tete(x,'data-idv="'+esc(x.id)+'"')).join('')+(L.length?'':'<p style="margin:0">Tu choisis un titre et une raison. TRADY fige le cours, puis te dit à l\'échéance si tu as fait mieux que l\'indice.</p>')+'<button type="button" class="id-new" data-idn="">＋ Noter une idée</button></div>'}
const pourT=t=>items().filter(x=>x.t===t||A0.libKey(x.t)===A0.libKey(t)).sort((a,b)=>b.at.localeCompare(a.at));
function bandeHtml(t,ctx){const L=pourT(t),x=L.find(z=>(M(z)||{}).etat!=='fini'&&!z.arret)||L[0];
  if(!x)return'<button type="button" class="id-li" data-idn="'+esc(t)+'"'+(ctx||'')+'><span class="e">💡</span><span class="x"><b>Noter une idée</b><span>Le cours du moment est figé, puis comparé à l\'indice</span></span></button>';
  const g=ecart(x),m=M(x)||{};return'<button type="button" class="id-li" data-idv="'+esc(x.id)+'"><span class="e">💡</span><span class="x"><b>Ton idée'+(L.length>1?' ('+L.length+' notées)':'')+'</b><span>'+esc(x.raison||phraseT(x.type,x.sens))+'</span><span>'+(m.etat==='fini'?'finie le '+esc(shortD(m.d)):esc(reste(x)))+'</span></span>'+(g?'<span class="g '+cl(g.v)+'">'+pts(g.v)+'</span>':'')+'</button>'}
function bande(el,t){if(!el||!A0)return;el.dataset.idb=t;el.innerHTML=bandeHtml(t);if(pourT(t).length)direct()}
const TYPE_EV={resultats:'resultats',evenement_societe:'annonce',conference:'annonce',communique:'annonce',depot_reglementaire:'annonce',depeche:'annonce',initie:'inities'};
function rendreAg(b){const d=b.dataset;b.innerHTML=bandeHtml(d.idt,' data-idx="'+esc(JSON.stringify({id:d.ide,titre:d.idnTitre,type:TYPE_EV[d.idy]||''}))+'"')}

/* ---------- la feuille de saisie ---------- */
let sheetT=0,hist=false;
function ouvrir(t,o){o=o||{};B={t:'',nom:'',y:'',sens:1,type:o.type||'',jours:lire('desk-idees-hz',30),raison:'',tort:'',seuil:null,pc:null,alerte:true,sur:null,q:null,b:null,src:o.src||null};
  let s=$('#ids');if(!s){s=document.createElement('div');s.id='ids';s.setAttribute('role','dialog');s.setAttribute('aria-modal','true');s.setAttribute('aria-label','Noter une idée');document.body.appendChild(s);
    s.addEventListener('click',clicS);s.addEventListener('input',saisieS)}
  s.innerHTML='<div class="ids"><div class="ids-h"><h3>Noter une idée</h3><button type="button" class="ghost ids-x" data-x aria-label="Fermer">✕</button></div><div class="ids-c"><div id="ids-t"></div><div id="ids-s" hidden></div><div id="ids-r" hidden></div><div id="ids-z" hidden></div></div><div class="ids-f"><p id="ids-m" class="small" hidden></p><button type="button" id="ids-go"></button></div></div>';
  s.hidden=false;document.body.classList.add('ids-on');hist=!document.body.classList.contains('wl-open');if(hist)try{history.pushState({ids:1},'')}catch(e){hist=false}
  if(t)choisir(t,o.nom);else{pTitre();setTimeout(()=>{const i=$('#ids-q');if(i)i.focus()},60)}pTout()}
function fermer(retour){const s=$('#ids');if(!s||s.hidden)return;s.hidden=true;document.body.classList.remove('ids-on');B=null;if(!retour&&hist&&history.state&&history.state.ids)history.back();hist=false}
async function choisir(t,n,y){t=String(t).toUpperCase();const it=A0.findItem(t);B.t=t;B.nom=n||A0.nomDe(t)||'';B.y=y||A0.ySym(it||{k:'stock',t});B.q=null;pTitre();pTout();
  const cible=B;const[q,b]=await Promise.all([A0.quote(t),A0.quote('QQQ')]);if(B!==cible||B.t!==t)return;B.q=q||{err:true};B.b=b;if(q&&q.name&&!B.nom)B.nom=q.name;pTitre();pTout()}
const ouvert=q=>!!(q&&q.t&&Date.now()-q.t<25*60000);
const sym=c=>({USD:'$',EUR:'€',GBP:'£',GBp:'p'}[c]||c||'');
function pTitre(){const b=$('#ids-t');if(!B.t){b.innerHTML='<div class="ids-l">Quel titre ?</div><input type="search" id="ids-q" placeholder="Nom ou ticker, par exemple Nvidia" autocomplete="off" spellcheck="false" enterkeyhint="search"><div id="ids-g"></div>';sugg('');return}
  const q=B.q;b.innerHTML='<div class="ids-t">'+logo(B)+'<div class="x"><b>'+esc(B.t)+(B.nom?' · '+esc(B.nom):'')+'</b><span>'+(!q?'Lecture du cours…':q.err?'Cours illisible : l\'idée partira de la clôture du jour.':fmt(q.p,q.p<10?3:2)+' '+esc(sym(q.cur))+(ouvert(q)?', figé quand tu enregistres':', Bourse fermée : départ à la prochaine ouverture'))+'</span></div><button type="button" class="ghost" data-chg>Changer</button></div>'}
function sugg(q){const g=$('#ids-g');if(!g)return;const L=q?A0.tLocal(q):[...new Set(A0.recents())].slice(0,6).map(t=>({symbol:t,description:A0.nomDe(t)}));
  const html=X=>X.map(x=>'<button type="button" class="sugg-t" data-st="'+esc(x.symbol)+'" data-sn="'+esc(x.description||'')+'"'+(x.y?' data-sy="'+esc(x.y)+'"':'')+'><b>'+esc(x.symbol)+'</b><span>'+esc(x.description||'')+'</span></button>').join('');
  g.innerHTML=html(L);clearTimeout(sheetT);if(q.length>1&&L.length<4)sheetT=setTimeout(async()=>{try{const base=await A0.srvUrl();const j=await(await fetch(base+'/ys?q='+encodeURIComponent(q))).json();const i=$('#ids-q');if(!i||i.value.trim()!==q)return;const h=new Set(L.map(x=>x.symbol));
    const X=(j.q||[]).filter(x=>x.s&&/EQUITY|ETF|CRYPTO/.test(x.t)&&!h.has(x.s)).map(x=>({symbol:x.s,description:x.n,y:x.s}));g.innerHTML=html(L.concat(X))||'<p class="ids-p">Aucun titre trouvé.</p>'}catch(e){}},300)}
const choix=(L,v,a)=>L.map(o=>'<button type="button" data-'+a+'="'+o[0]+'"'+(o[0]===v?' class="on" aria-pressed="true"':'')+'>'+o[1]+'</button>').join('');
function pTout(){const s=$('#ids-s'),r=$('#ids-r'),z=$('#ids-z');s.hidden=!B.t;r.hidden=!B.t||!B.type;z.hidden=r.hidden;
  if(B.t)s.innerHTML='<div class="ids-l">Elle va faire</div><div class="ids-o duo">'+choix([[1,'Mieux que l\'indice'],[-1,'Moins bien']],B.sens,'se')+'</div><div class="ids-l">Pourquoi ?</div><div class="ids-o">'+choix(TYPES.map(t=>[t[0],t[1]+' '+t[2]]),B.type,'ty')+'</div>'+(B.type?'<p class="ids-p">'+esc(phraseT(B.type,B.sens))+'</p>':'')+'<div class="ids-l">D\'ici combien de temps ?</div><div class="ids-o">'+choix(HZ,B.jours,'hz')+'</div>';
  if(B.t&&B.type){r.innerHTML='<div class="ids-l">Qu\'est-ce qui prouverait que tu as tort ?</div><div class="ids-o col">'+torts(B.type,B.sens).map(x=>'<button type="button" data-to="'+esc(x)+'"'+(B.tort===x?' class="on"':'')+'>'+esc(x)+'</button>').join('')+'</div>';
    if(!z.firstChild)z.innerHTML='<textarea id="ids-to" rows="2" placeholder="Ou avec tes mots" aria-label="Ce qui prouverait que tu as tort"></textarea><div id="ids-se"></div><div class="ids-l">Ta raison en une phrase <small>(facultatif)</small></div><textarea id="ids-ra" rows="2" style="margin-top:0" placeholder="Ce que tu as vu, et pourquoi le marché ne le voit pas encore" aria-label="Ta raison"></textarea><div class="ids-l">Tu y crois <small>(facultatif)</small></div><div class="ids-o" id="ids-su"></div>';
    const q=B.q,p=q&&!q.err&&q.p,S=B.sens<0?[5,10,20]:[-5,-10,-20];
    $('#ids-se').innerHTML=p?'<div class="ids-l">Ou un cours à ne pas franchir <small>(facultatif)</small></div><div class="ids-o">'+S.map(v=>'<button type="button" data-pc="'+v+'"'+(B.pc===v?' class="on"':'')+'>'+(v>0?'+':'-')+Math.abs(v)+' %, '+fmt(p*(1+v/100),p<10?3:2)+' '+esc(sym(q.cur))+'</button>').join('')+'</div>'+(B.pc!=null?'<label class="row" style="gap:8px;margin-top:8px;font-size:14px;flex-wrap:nowrap"><input type="checkbox" id="ids-al" style="min-height:0;width:20px;height:20px;flex:none"'+(B.alerte?' checked':'')+'> Me prévenir si ce cours est touché</label>':''):'';
    $('#ids-su').innerHTML=choix(SUR,B.sur,'su')}
  pBouton()}
const manque=()=>!B.t?'Choisis un titre':!B.type?'Choisis une raison':!B.tort.trim()&&B.seuil==null?'Choisis ce qui prouverait que tu as tort':!B.q?'Lecture du cours…':'';
function pBouton(){const m=manque(),b=$('#ids-go');b.textContent=m||'Enregistrer l\'idée';b.classList.toggle('non',!!m);b.setAttribute('aria-disabled',!!m)}
function clicS(e){const b=e.target.closest('button');if(e.target.id==='ids'||(b&&'x' in b.dataset)){fermer();return}if(!b)return;const d=b.dataset;
  if('chg' in d){B.t='';B.q=null;B.seuil=B.pc=null;pTitre();pTout();$('#ids-q').focus();return}
  if(d.st){choisir(d.st,d.sn,d.sy);return}
  if(d.se){const s=+d.se;if(s!==B.sens){B.sens=s;B.seuil=B.pc=null;if(B.auto){B.tort='';B.auto=false}}pTout();return}
  if(d.ty){if(B.type!==d.ty&&B.auto){B.tort='';B.auto=false}const neuf=!B.type;B.type=d.ty;pTout();if(neuf)setTimeout(()=>$('#ids-r').scrollIntoView({behavior:'smooth',block:'nearest'}),40);return}
  if(d.hz){B.jours=+d.hz;ecrire('desk-idees-hz',B.jours);pTout();return}
  if(d.to){B.tort=B.tort===d.to?'':d.to;B.auto=!!B.tort;$('#ids-to').value='';pTout();return}
  if(d.pc){const v=+d.pc;if(B.pc===v)B.pc=B.seuil=null;else{B.pc=v;const p=B.q.p*(1+v/100);B.seuil=+p.toFixed(p<10?4:2)}pTout();return}
  if(d.su){B.sur=B.sur===+d.su?null:+d.su;pTout();return}
  if(b.id==='ids-go'){const m=manque();if(m){const c=$(!B.t?'#ids-q':!B.type?'#ids-s':'#ids-r');if(c){c.scrollIntoView({behavior:'smooth',block:'center'});if(c.id==='ids-q')c.focus()}return}valider()}}
function saisieS(e){const t=e.target;if(t.id==='ids-q')sugg(t.value.trim());else if(t.id==='ids-to'){B.tort=t.value;B.auto=false;document.querySelectorAll('#ids-r .on').forEach(b=>b.classList.remove('on'));pBouton()}else if(t.id==='ids-ra')B.raison=t.value;else if(t.id==='ids-al')B.alerte=t.checked}
async function valider(){const b=$('#ids-go'),X=B;if(X.envoi)return;X.envoi=true;b.textContent='Je fige le cours…';
  /* le cours est relu à l'instant de l'enregistrement : celui de l'ouverture de la feuille peut dater */
  if(!X.q.err){const[q,i]=await Promise.all([A0.quote(X.t,true),A0.quote('QQQ',true)]);if(q&&q.p){X.q=q;if(i)X.b=i}}if(B!==X)return;
  const q=X.q,at=new Date().toISOString(),id=Date.now().toString(36)+Math.random().toString(36).slice(2,5),x={id,t:X.t,y:X.y,nom:X.nom,sens:X.sens,type:X.type,jours:X.jours,raison:X.raison.trim(),tort:X.tort.trim(),at,e:q.err?{}:{p:q.p,b:X.b&&X.b.p||null,cur:q.cur,ouvert:ouvert(q)&&ouvert(X.b)}};
  if(X.y&&A0.yfix(X.t))x.y=A0.yfix(X.t);
  if(X.sur)x.sur=X.sur;if(X.seuil!=null)x.seuil=X.seuil;if(X.src&&X.src.titre)x.src={k:'agenda',id:X.src.id,titre:X.src.titre};
  let note='';if(x.seuil&&X.alerte){if(A0.alertePossible(x.y)){x.alerte='id'+id;A0.alerte({id:x.alerte,t:x.t,y:x.y,note:'Ton idée sur '+x.t+' : le cours qui te donnerait tort est touché',cree:at,hit:null,exp:new Date(Date.parse(at)+x.jours*864e5).toISOString(),son:true,sonNom:'carillon',type:'px',cond:x.sens<0?'croiseH':'croiseB',freq:'une',p:x.seuil,cote:x.sens<0?'down':'up'})}else note=' Trop d\'alertes sont déjà actives, celle-ci n\'a pas été créée.'}
  enregistrer({id,x});fermer();qA=0;direct(true);
  toast((x.e.p&&ouvert(q)?x.t+' figé à '+fmt(x.e.p,x.e.p<10?3:2)+' '+sym(x.e.cur)+'.':'Idée notée. Elle partira '+(x.e.p?'de la prochaine ouverture.':'de la clôture du jour.'))+' Résultat le '+new Date(ech(x)+'T12:00:00').toLocaleDateString('fr-FR',{day:'numeric',month:'long'})+'.'+note)}
function toast(t){let b=$('#id-toast');if(!b){b=document.createElement('div');b.id='id-toast';b.setAttribute('role','status');document.body.appendChild(b)}b.textContent=t;b.style.opacity=1;clearTimeout(b._t);b._t=setTimeout(()=>{b.style.opacity=0},4200)}

/* ---------- gestes ---------- */
document.addEventListener('click',e=>{if(!A0)return;const c=s=>e.target.closest(s);let b;
  if(b=c('[data-idn]')){e.preventDefault();e.stopPropagation();let o={};try{const s=JSON.parse(b.dataset.idx||'null');if(s)o={type:s.type,src:s}}catch(x){}if(b.dataset.idty)o.type=b.dataset.idty;ouvrir(b.dataset.idn,o);return}
  if(b=c('[data-idv]')){e.preventDefault();e.stopPropagation();aller('idees',b.dataset.idv);return}
  if(b=c('[data-idto]')){e.preventDefault();onglet=b.dataset.idto;rendre();if(!b.closest('.id-seg'))$('#v-portefeuille').scrollIntoView({block:'start'});return}
  if(b=c('[data-ido]')){const k=b.dataset.ido;ouverte=ouverte===k?null:k;rendre();return}
  if(b=c('[data-idre]')){const x=parId(b.dataset.id);if(!x)return;lecon=ouverte=x.id;enregistrer({id:x.id,patch:{relu:{...x.relu,v:b.dataset.idre,at:new Date().toISOString()}}});const e2=$('#idc-'+CSS.escape(x.id)+' .id-v');if(e2)e2.scrollIntoView({block:'center'});return}
  if(b=c('[data-idle]')){const x=parId(b.dataset.idle),l=$('#id-lec').value.trim();document.activeElement.blur();lecon=null;if(x)enregistrer({id:x.id,patch:{relu:{...x.relu,lecon:l}}});return}
  if(b=c('[data-idrv]')){const x=parId(b.dataset.idrv);if(x)enregistrer({id:x.id,patch:{relu:{lecon:x.relu&&x.relu.lecon||'',v:null}}});return}
  if(b=c('[data-iddel]')){const x=parId(b.dataset.iddel);if(!x)return;if(!b.dataset.sur){b.dataset.sur=1;b.textContent='Toucher encore pour effacer';return}if(x.alerte)A0.alerteFin(x.alerte);enregistrer({del:x.id});toast('Idée effacée.');return}
  if(b=c('[data-idstop]')){const x=parId(b.dataset.idstop);if(!x)return;const d=b.closest('.id-b');d.innerHTML='<label class="f" style="flex:1 1 100%">Pourquoi tu n\'y crois plus<input type="text" id="id-pq" maxlength="240" style="font-size:16px"></label><button type="button" data-idstok="'+esc(x.id)+'">Arrêter l\'idée</button>';$('#id-pq').focus();return}
  if(b=c('[data-idstok]')){const x=parId(b.dataset.idstok),p=$('#id-pq').value.trim();document.activeElement.blur();if(!x)return;if(x.alerte)A0.alerteFin(x.alerte);enregistrer({id:x.id,patch:{arret:{at:new Date().toISOString(),pourquoi:p}}});toast('Idée arrêtée. TRADY la mesure quand même jusqu\'au bout.');return}
  if(b=c('[data-idplan]')){const x=parId(b.dataset.idplan);if(x){onglet='pf';rendre();A0.plan(x,x.raison||phraseT(x.type,x.sens),x.tort||'Le cours passe sous '+fmt(x.seuil)+'.')}return}
  if(b=c('[data-idag]')){A0.agenda(b.dataset.idag);return}
  if(c('[data-idtout]')){toutFini=true;rendre();return}
  const ev=c('.jev[data-ev]');if(ev){const g=ev.querySelector('.id-ag');if(g)rendreAg(g)}},true);
document.addEventListener('change',e=>{if(e.target.id==='id-mise'){const v=Math.round(+e.target.value);e.target.blur();if(v>=50&&v<=100000)enregistrer({mise:v});else rendre()}});
document.addEventListener('keydown',e=>{if(e.key==='Escape')fermer()});
addEventListener('popstate',()=>fermer(true));
addEventListener('hashchange',()=>{if(location.hash==='#portefeuille'){rendre();direct()}});
document.addEventListener('pointermove',e=>{const s=e.target.closest&&e.target.closest('.id-svg');if(!s)return;const x=parId(s.dataset.idg),m=x&&M(x);if(!m)return;const r=s.getBoundingClientRect(),u=(e.clientX-r.left)/r.width*320,P=[[m.d0,0,0],...m.pts],t0=Date.parse(P[0][0]),t1=Date.parse(P[P.length-1][0]),X=p=>4+(Date.parse(p[0])-t0)/((t1-t0)||1)*246;
  const p=P.reduce((a,b)=>Math.abs(X(b)-u)<Math.abs(X(a)-u)?b:a),g=s.querySelector('.cur');g.setAttribute('visibility','visible');g.firstChild.setAttribute('x1',X(p));g.firstChild.setAttribute('x2',X(p));s.nextElementSibling.textContent=shortD(p[0])+' : '+x.t+' '+pct(p[1])+', indice '+pct(p[2])});

window.idInit=a=>{A0=a;({$,esc,fmt,pct,shortD}=a);window.idBande=bande;window.idAg=rendreAg;window.idOuvrir=ouvrir;window.idAller=aller;window.idRendre=rendre;
  window.idBrancher=()=>{brancher();setInterval(()=>{if(location.hash==='#portefeuille'&&onglet==='idees')direct()},30000)};rendre()};
})();
