/* TRADY : comparateur de concurrents (23 déc. 2026).
   Lit data/meta/concurrents.json (index) et data/concurrents/<groupe>.json, calculés par le_desk_data/scripts/concurrents.py
   à chaque mise à jour des fiches, sans IA. Ici on ne fait qu'afficher : aucun calcul de note dans l'appli.
   Quatre endroits : la bande « Concurrents » en haut d'un titre, l'onglet « Concurrents », la carte de la Bibliothèque,
   et les concurrents d'une société dans une carte ouverte de l'Agenda. */
(function(){
let A0=null;   // fonctions et état de l'appli, reçus par conInit() (index.html)
const db$=()=>A0&&A0.db(),cur=()=>A0&&A0.current();
let $,esc,fmt,big,shortD,libKey,FHP,openTicker;
let idx=null,idxP=null,gid=null,bibQ='',bibTout=false;const G={};
const CSS=`
.con-st{display:flex;align-items:center;gap:10px;width:100%;text-align:left;background:var(--card);border:1px solid var(--line);border-radius:14px;padding:10px 12px;margin:0 0 10px;color:var(--ink);font:inherit}
.con-st .tx{flex:1;min-width:0}.con-st .tx b{display:block;font:700 15px/1.25 var(--f-d)}.con-st .tx span{display:block;font-size:13px;color:var(--mute)}
.con-ch{display:flex;gap:6px;overflow-x:auto;scrollbar-width:none;padding:2px 0 4px}.con-ch::-webkit-scrollbar{display:none}.con-ch .chip{flex:none;margin:0;min-height:38px}.con-ch .chip.on{background:var(--ink);color:var(--bg);border-color:var(--ink)}
.con-go{flex:none;min-height:38px}
.con-v{display:flex;gap:12px;align-items:center;background:var(--soft);border-radius:12px;padding:12px 14px;margin:12px 0}.con-v p{margin:0;font-size:14px}.con-v p.big{font:700 18px/1.3 var(--f-d)}
.con-lg{flex:none;width:40px;height:40px;border-radius:50%;overflow:hidden;display:grid;place-items:center;background:var(--soft);border:1px solid var(--line);font:700 13px var(--f-b);color:var(--ink)}.con-lg img{width:100%;height:100%;object-fit:cover;background:#fff}
.con-v .con-lg{background:var(--card)}
.con-r{display:grid;grid-template-columns:22px 40px minmax(0,1fr) auto;gap:2px 10px;align-items:center;width:100%;text-align:left;background:transparent;border:0;border-bottom:1px solid var(--line);border-radius:0;padding:12px 4px;color:var(--ink);font:inherit;cursor:pointer;height:auto}
.con-r:hover{background:var(--soft)}.con-r.moi{background:var(--soft);box-shadow:inset 4px 0 0 var(--hot)}
.con-r .rg{font:700 17px var(--f-d);text-align:center;color:var(--mute)}.con-r .nm{min-width:0}.con-r .nm b{display:block;font-size:15.5px;line-height:1.25;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.con-r .nm span{font-size:12.5px;color:var(--mute)}
.con-r .df{grid-column:3/5;font-size:13px;line-height:1.4;margin-top:4px}.con-r .fa{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;color:var(--mute);margin-bottom:3px}.con-r .df i{font-style:normal;font-weight:700}
.con-b{display:flex;gap:3px;align-items:flex-end;height:26px}.con-b i{display:block;width:9px;border-radius:2px;background:var(--line)}.con-b .n2{height:26px;background:var(--up)}.con-b .n1{height:15px;background:var(--mute);opacity:.55}.con-b .n0{height:6px;background:var(--down)}.con-b .nx{height:26px;background:transparent;border:1px dashed var(--line)}
.con-k{display:flex;flex-wrap:wrap;gap:4px 16px;font-size:12.5px;color:var(--mute);margin:8px 0 2px;align-items:flex-end}.con-k span{display:inline-flex;align-items:flex-end;gap:6px}
.con-c{padding:14px 0 12px;border-bottom:1px solid var(--line)}.con-c:last-child{border-bottom:0}.con-c h4{margin:0;font-size:16px}.con-c p{margin:2px 0 8px;font-size:13.5px;color:var(--mute);line-height:1.45}
.con-l{display:grid;grid-template-columns:minmax(76px,30%) minmax(0,1fr) auto;gap:10px;align-items:center;width:100%;background:transparent;border:0;border-radius:0;padding:0;min-height:30px;height:auto;color:var(--ink);font:inherit;font-size:13.5px;text-align:left;cursor:pointer}
.con-l .n{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}.con-l.moi .n,.con-l.moi .x{font-weight:800}.con-l .x{text-align:right;font-variant-numeric:tabular-nums;white-space:nowrap;min-width:62px}
.con-t{position:relative;height:12px;border-radius:4px;background:var(--soft)}.con-t i{position:absolute;left:0;top:0;bottom:0;border-radius:4px;min-width:3px}.con-t .n2{background:var(--up)}.con-t .n1,.con-t .np{background:var(--mute);opacity:.55}.con-t .n0{background:var(--down)}.con-t u{position:absolute;top:-4px;bottom:-4px;width:2px;background:var(--ink);opacity:.55}
.con-ag{margin-top:10px}.con-ag>b{display:block;font-size:13.5px;margin-bottom:4px}
.con-gl{display:grid;grid-template-columns:repeat(auto-fill,minmax(min(100%,250px),1fr));gap:8px;margin-top:10px}.con-g{display:block;text-align:left;background:var(--soft);border:1px solid var(--line);border-radius:12px;padding:10px 12px;color:var(--ink);font:inherit;height:auto;cursor:pointer}.con-g b{display:block;font-size:14.5px;line-height:1.3}.con-g span{display:block;font-size:12.5px;color:var(--mute);margin-top:2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
#con-q{width:100%;min-height:44px;font-size:16px;padding:8px 12px;border-radius:12px;margin-top:8px}`;
{const s=document.createElement('style');s.textContent=CSS;document.head.appendChild(s)}

/* ---------- données ---------- */
function chargeIdx(){if(idx)return Promise.resolve(idx);if(idxP)return idxP;if(!db$())return Promise.resolve(null);
  idxP=db$().doc('meta/concurrents').get().then(s=>{const d=s.exists?s.data():null;if(d&&d.groupes){d.g=Object.fromEntries(d.groupes.map(x=>[x.id,x]));idx=d}return idx}).catch(()=>null).finally(()=>{idxP=null});return idxP}
async function chargeG(id){if(G[id])return G[id];try{const s=await db$().doc('concurrents/'+id).get();const d=s.exists?s.data():null;if(d&&!d.vide)G[id]=d;return G[id]||null}catch(e){return null}}
const cle=t=>idx&&(idx.t[t]?t:idx.t[libKey(t)]?libKey(t):null);
const groupes=t=>{const k=cle(t);return k?idx.t[k].filter(i=>idx.g[i]):[]};
const nomIdx=t=>{const x=A0.libIdxAll(),r=x&&x.items&&x.items[t];return r&&r.nom||t};

/* ---------- petits morceaux ---------- */
const logo=t=>{const f=FHP[t]&&FHP[t].logo,ini=esc(t.replace(/[^A-Z0-9]/gi,'').slice(0,2));return'<span class="con-lg" aria-hidden="true">'+(f&&/^https:/.test(f)?'<img src="'+esc(f)+'" alt="" loading="lazy" onerror="this.replaceWith(document.createTextNode(\''+ini+'\'))">':ini)+'</span>'};
function val(v,u){if(v==null)return'n.d.';
  if(u==='an')return v<0.05?'aucune':fmt(v,1)+(v<2?' an':' ans');
  if(u==='ans')return v>=99?'se finance seule':fmt(v,1)+(v<2?' an':' ans');
  if(u==='sur5')return fmt(v,0)+' sur 5';if(u==='x')return'× '+fmt(v,1);
  return fmt(v,Math.abs(v)<10?1:0)+' %'}
const ord=n=>n===1?'1er':n+'e';
const liste=a=>a.length<2?a.join(''):a.slice(0,-1).join(', ')+' et '+a[a.length-1];
const min1=s=>s.charAt(0).toLowerCase()+s.slice(1);
function verdict(D){const n=t=>{const m=D.m.find(x=>x.t===t);return m?m.nom:t},v=D.verdict,N=v.t.map(n);
  if(v.type==='net')return D.caisse?N[0]+' a la caisse la plus solide.':N[0]+' est devant sur ces chiffres.';
  if(v.type==='serre')return liste(N)+' sont au coude à coude.';
  if(v.type==='aucun')return'Personne ne se détache : chacun a ses points forts et ses points faibles.';
  return'Trop peu de chiffres comparables pour dire qui est devant.'}
const classes=D=>D.verdict.type==='court'?[]:D.rang.filter(r=>r.classe);
function diff(D,r){const c=k=>D.crit.find(x=>x.k===k),f=k=>{const x=c(k);return'<b>'+esc(min1(x.nom))+'</b> '+esc(val(x.v[r.t],x.u))+(x.u==='sur5'?'':x.n[r.t]===0&&(x.sens*(x.v[r.t]-x.med)>=0||val(x.v[r.t],x.u)===val(x.med,x.u))?' (fragile en soi)':' contre '+esc(val(x.med,x.u)))};const h=[];
  if(r.diff.plus.length)h.push('<i class="up">Point fort</i> : '+r.diff.plus.map(f).join(', '));
  if(r.diff.moins.length)h.push('<i class="down">Point faible</i> : '+r.diff.moins.map(f).join(', '));
  return h.length?h.join('<br>'):'Proche du milieu du groupe sur tout.'}
const barres=(D,t)=>'<span class="con-b" aria-hidden="true">'+D.crit.map(c=>'<i class="n'+(t in c.n?c.n[t]:'x')+'" title="'+esc(c.nom)+'"></i>').join('')+'</span>';
const puces=(L,moi)=>L.map(t=>'<button class="chip'+(t===moi?' on':'')+'" data-con="'+esc(t)+'" title="'+esc(nomIdx(t))+'">'+esc(t)+'</button>').join('');

/* ---------- onglet « Concurrents » ---------- */
function blocCrit(D,c,moi,prix){const T=Object.keys(c.v).sort((a,b)=>(prix?1:-c.sens)*(c.v[a]-c.v[b])),fini=T.map(t=>c.v[t]).filter(v=>!(c.u==='ans'&&v>=99));
  const mx=Math.max(c.u==='sur5'?5:0,c.u==='ans'?4:0,...fini,0.001),w=v=>Math.max(0,Math.min(100,v/mx*100)).toFixed(1)+'%',nm=t=>D.m.find(x=>x.t===t).nom;
  const nd=D.m.filter(m=>!(m.t in c.v)).map(m=>m.nom);
  return'<div class="con-c"><h4>'+esc(c.nom)+'</h4><p>'+esc(c.phrase)+(prix?'':c.sens<0?' <b>Le plus bas est le mieux.</b>':'')+'</p>'
    +T.map(t=>'<button class="con-l'+(t===moi?' moi':'')+'" data-con="'+esc(t)+'" title="'+esc(nm(t))+'"><span class="n">'+esc(nm(t).length>13?t:nm(t))+'</span><span class="con-t"><i class="'+(prix?'np':'n'+c.n[t])+'" style="width:'+w(c.v[t])+'"></i>'+(c.u==='sur5'||c.med<0||c.med>mx?'':'<u style="left:'+w(c.med)+'"></u>')+'</span><span class="x">'+esc(val(c.v[t],c.u))+'</span></button>').join('')
    +(nd.length?'<p class="small" style="margin:6px 0 0">Pas de chiffre comparable : '+esc(nd.join(', '))+'.</p>':'')+'</div>'}
async function rendre(t){const box=$('#sub-conc');if(!box)return;await chargeIdx();if(cur()!==t||!box.isConnected)return;
  const L=groupes(t),bt=document.querySelector('[data-sub="conc"]');
  if(!L.length){if(bt)bt.hidden=A0.sub()!=='conc';box.innerHTML='<div class="empty">'+(idx?'Aucun concurrent comparable de '+esc(t)+' dans la Bibliothèque pour l\'instant.':'La comparaison n\'est pas disponible pour le moment.')+'</div>';bande(t,null);return}
  if(!L.includes(gid))gid=L[0];const id=gid;
  if(!G[id])box.innerHTML='<p class="muted">Chargement de la comparaison…</p>';
  const D=await chargeG(id);if(cur()!==t||gid!==id||!box.isConnected)return;
  if(!D){box.innerHTML='<div class="empty">Comparaison illisible pour le moment. Réessaie dans un instant.</div>';bande(t,null);return}
  const k=cle(t),moi=D.alias[k]||k,cl=classes(D),pos=cl.findIndex(r=>r.t===moi),abs=D.absents.find(a=>a.t===moi),hors=D.verdict.type==='court'?D.rang:D.rang.filter(r=>!r.classe);
  bande(t,D,moi,pos,cl.length);
  const ligne=(r,i)=>{const m=D.m.find(x=>x.t===r.t);return'<button class="con-r'+(r.t===moi?' moi':'')+'" data-con="'+esc(r.t)+'" aria-label="Ouvrir '+esc(m.nom)+'"><span class="rg">'+(i==null?'':i+1)+'</span>'+logo(r.t)+'<span class="nm"><b>'+esc(m.nom)+'</b><span>'+esc(r.t)+(m.capi?' · '+big(m.capi)+' $':'')+(m.partiel?' · chiffres partiels':'')+'</span></span>'+barres(D,r.t)+'<span class="df">'+(m.fait?'<span class="fa">'+esc(m.fait)+'</span>':'')+diff(D,r)+'</span></button>'};
  box.innerHTML=(L.length>1?'<div class="con-ch" role="group" aria-label="Choisir le groupe de concurrents" style="margin-bottom:10px">'+L.map(i=>'<button class="chip'+(i===id?' on':'')+'" data-cong="'+esc(i)+'" aria-pressed="'+(i===id)+'">'+esc(idx.g[i].titre)+'</button>').join('')+'</div>':'')
   +'<div class="card"><h3 style="margin-bottom:4px">'+esc(D.titre)+'</h3><p style="margin:0">'+esc(D.quoi)+'</p>'
   +'<div class="con-v">'+(D.verdict.t.length?logo(D.verdict.t[0]):'')+'<div><p class="big">'+esc(verdict(D))+'</p>'+(pos>=0&&!(pos===0&&D.verdict.t.length===1)?'<p>'+esc(D.m.find(x=>x.t===moi).nom)+' est '+ord(pos+1)+' sur '+cl.length+'.</p>':'')+(abs?'<p>'+esc(abs.nom)+' n\'est pas classé : '+esc(abs.r)+'.</p>':'')+'</div></div>'
   +(D.crit.length?'<div class="con-k"><span><span class="con-b"><i class="n2"></i></span>nettement mieux que le groupe</span><span><span class="con-b"><i class="n1"></i></span>dans la moyenne</span><span><span class="con-b"><i class="n0"></i></span>nettement moins bien</span></div><p class="small" style="margin:4px 0 0">Une barre par critère, dans l\'ordre : '+esc(D.crit.map(c=>min1(c.nom)).join(', '))+'. « Contre » donne le milieu du groupe. Touche une société pour l\'ouvrir.</p>':'')
   +cl.map(ligne).join('')+(hors.length?(cl.length?'<p class="small" style="margin:14px 0 0"><b>Pas assez de chiffres pour être classés</b></p>':'')+hors.map(r=>ligne(r,null)).join(''):'')
   +(D.absents.length?'<p class="small" style="margin-top:12px">Concurrents pas encore comparés : '+D.absents.map(a=>esc(a.nom)+' ('+esc(a.r)+')').join(', ')+'.</p>':'')+'</div>'
   +(D.note||D.metier?'<div class="att"><b>À savoir</b> '+[D.note,D.metier].filter(Boolean).map(esc).join('<br>')+'</div>':'')
   +(D.crit.length?'<div class="card"><h3>Critère par critère</h3><p class="small" style="margin:0">Le trait vertical marque le milieu du groupe.</p>'+D.crit.map(c=>blocCrit(D,c,moi,false)).join('')+'</div>':'')
   +(D.prix.length?'<div class="card"><h3>Et le prix ?</h3><p style="margin:0">Une société solide peut coûter très cher en Bourse. Le prix ne compte donc pas dans le classement : bas ne veut pas dire bonne affaire, haut ne veut pas dire mauvaise société.</p>'+D.prix.map(c=>blocCrit(D,c,moi,true)).join('')+'</div>':'')
   +'<details class="card"><summary style="cursor:pointer"><b>Comment c\'est calculé</b></summary><p class="small">Chaque critère compare la société au milieu du groupe (la médiane). Il faut un écart net pour compter comme point fort ou point faible, et un chiffre mauvais en lui-même n\'est jamais un point fort. Deux points pour un point fort, un pour la moyenne, zéro pour un point faible ; un chiffre manquant compte comme la moyenne. À égalité, la meilleure place moyenne passe devant.</p><ul class="small">'+D.crit.map(c=>'<li>'+esc(c.nom)+' : '+esc(c.base)+'.</li>').join('')+'</ul>'
   +(D.m.some(m=>m.partiel)?'<p class="small">« Chiffres partiels » : la fiche est encore en vérification, seuls ses chiffres déjà confirmés par une deuxième source sont utilisés ici.</p>':'')
   +'<p class="small">Calculé le '+esc(shortD(D.maj))+' depuis les comptes des fiches. C\'est une photo du passé : elle ne dit ni qui sera devant demain, ni quoi faire de son argent.</p></details>'}

/* ---------- bande en haut d'un titre ---------- */
function bande(t,D,moi,pos,n){const b=$('#con-st');if(!b)return;if(!D){b.innerHTML='';return}
  const v=D.verdict.t,L=D.rang.map(r=>r.t).filter(x=>x!==moi).slice(0,9);if(!L.length){b.innerHTML='';return}
  b.innerHTML='<div class="con-st" style="display:block"><div class="row sp" style="gap:10px;flex-wrap:nowrap"><div class="tx"><b>Face à ses concurrents'+(pos>=0?' : '+ord(pos+1)+' sur '+n:'')+'</b><span>'+esc(D.titre)+(v.length&&!v.includes(moi)?'. '+esc(verdict(D)):'')+'</span></div><button class="con-go" data-conv="1">Comparer</button></div><div class="con-ch" style="margin-top:8px">'+puces(L)+'</div></div>'}

/* ---------- Bibliothèque ---------- */
const plat=x=>String(x||'').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g,'');
function rendreBib(){const b=$('#con-bib');if(!b||!idx)return;
  if(!b.firstChild)b.innerHTML='<div class="card"><h3>Comparer des concurrents</h3><p style="margin:0">Choisis un métier ou une société : tu vois qui est devant, et en quoi chacun est différent.</p><input id="con-q" type="search" placeholder="Puces, banque, luxe, NVDA…" aria-label="Chercher un métier ou une société"><div id="con-gl"></div></div>';
  const q=plat(bibQ.trim()),mien=new Set();const wl=A0.wl();if(wl)wl.sections.forEach(s=>s.items.forEach(i=>groupes(i.t).slice(0,1).forEach(g=>mien.add(g))));
  let L=idx.groupes.filter(g=>g.m.length>1&&(q?plat(g.titre).includes(q)||g.m.some(t=>t.toLowerCase().startsWith(q)||(q.length>2&&plat(nomIdx(t)).includes(q))):!g.auto));
  if(q)L.sort((a,b)=>(a.auto||0)-(b.auto||0)||plat(b.titre).includes(q)-plat(a.titre).includes(q));else L.sort((a,b)=>mien.has(b.id)-mien.has(a.id));
  const n=L.length,mx=bibTout?400:12;L=L.slice(0,mx);
  $('#con-gl').innerHTML=(n?'<div class="con-gl">'+L.map(g=>'<button class="con-g" data-cong="'+esc(g.id)+'" data-cont="'+esc(g.m[0])+'"><b>'+esc(g.titre)+'</b><span>'+esc(g.m.slice(0,6).join(', '))+(g.m.length>6?'…':'')+'</span></button>').join('')+'</div>':'<p class="muted">Aucun groupe trouvé.</p>')+(n>mx?'<div class="row" style="margin-top:10px"><button class="ghost" id="con-tout">Voir les '+n+' groupes</button></div>':'')}

/* ---------- Agenda : les concurrents de la société d'une carte, remplis à l'ouverture de la carte ---------- */
async function rendreAg(ev){const b=ev.querySelector('.con-ag');if(!b||b.firstChild)return;await chargeIdx();if(!idx||b.firstChild)return;const t=b.dataset.cont,L=groupes(t);if(!L.length)return;
  const g=idx.g[L[0]];if(g.auto)return;const k=cle(t),A=g.m.filter(x=>x!==k&&nomIdx(x)!==nomIdx(k)).slice(0,8);if(!A.length)return;
  b.innerHTML='<b>Ses concurrents ('+esc(min1(g.titre))+')</b><div class="con-ch">'+puces(A)+'<button class="chip" data-con="'+esc(t)+'">Comparer</button></div>'+(b.dataset.conq?'<div class="con-rx"></div>':'');
  if(b.dataset.conq)reactionConc(b.querySelector('.con-rx'),t,A.slice(0,6),b.dataset.conq)}

/* ---------- Agenda : comment les concurrents ont bougé le jour des résultats de la société (nouvelles propres à une société seulement) ----------
   Mesure brute des cours de clôture, sans IA. On compare chaque titre au Nasdaq 100 (ou à ses pairs hors États-Unis) pour ne pas prendre
   la hausse de tout le marché pour une réaction. Jamais de cause affirmée : même séance ne veut pas dire même raison. */
const usT=t=>!/[.=^]/.test(t);
function jourReac(quand,t){const d=new Date(quand);if(isNaN(d))return null;
  const us=usT(t),tz=us?'America/New_York':'Europe/Paris',lim=us?'16:00':'17:35';
  const dj=d.toLocaleDateString('en-CA',{timeZone:tz}),hm=new Intl.DateTimeFormat('en-GB',{timeZone:tz,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(d);
  if(hm<lim)return dj;const n=new Date(dj+'T12:00:00Z');n.setUTCDate(n.getUTCDate()+1);return n.toISOString().slice(0,10)}
const rapide=C=>{const m=new Map();(C&&C.d||[]).forEach(x=>m.set(x[0],x[4]));return m};
/* rendement du jour j (clôture contre clôture précédente) et rendement ordinaire (médiane des écarts absolus sur les 60 séances d'avant) */
function mesureJ(C,j,B){const d=(C&&C.d)||[];if(d.length<30)return null;let i=d.findIndex(x=>x[0]>=j);if(i<1)return null;
  if(d[i][0]>j){const dd=(new Date(d[i][0])-new Date(j))/864e5;if(dd>4)return null}
  const r=(k)=>d[k][4]/d[k-1][4]-1,bm=B&&rapide(B);
  const ex=k=>{const v=r(k);if(!bm)return v;const a=bm.get(d[k][0]),b=bm.get(d[k-1][0]);return a&&b?v-(a/b-1):null};
  const x=ex(i),rv=r(i);if(x==null)return null;const h=[];for(let k=Math.max(1,i-60);k<i;k++){const e=ex(k);if(e!=null)h.push(Math.abs(e))}
  if(h.length<30)return null;h.sort((a,b)=>a-b);const typ=h[Math.floor(h.length/2)];return{j:d[i][0],ret:rv*100,ex:x*100,typ:typ*100}}
async function reactionConc(box,t,A,quand){if(!box||!A0.chart)return;
  const j=jourReac(quand,t);if(!j||j>new Date().toISOString().slice(0,10))return;
  const us=usT(t),L=[t,...A];let B=null;
  try{if(us)B=await A0.chart('QQQ');const Cs=await Promise.all(L.map(x=>A0.chart(x).catch(()=>null)));
  const R=L.map((x,i)=>{const m=Cs[i]?mesureJ(Cs[i],j,B):null;return m&&m.j===j?{t:x,m}:null}).filter(Boolean);
  if(!R.length||R[0].t!==t||R.length<3)return;   /* trop peu de données pour dire quoi que ce soit */
  const peers=R.slice(1).sort((a,b)=>(a.m.ret)-(b.m.ret)),med=a=>{const v=a.map(x=>x.m.ret).sort((p,q)=>p-q),n=v.length;return n%2?v[(n-1)/2]:(v[n/2-1]+v[n/2])/2};
  const mx=Math.max(...R.map(x=>Math.abs(x.m.ret)),.5),f=v=>(v>0?'+':v<0?'−':'')+fmt(Math.abs(v),2)+' %';
  const hors=x=>x.m.typ>0&&Math.abs(x.m.ex)>=3*x.m.typ&&Math.abs(x.m.ex)>=1;
  const bar=v=>'<span class="con-t"><i class="'+(v>=0?'n2':'n0')+'" style="width:'+Math.max(2,Math.round(Math.abs(v)/mx*100))+'%"></i></span>';
  const row=(x,moi)=>'<button type="button" class="con-l'+(moi?' moi':'')+'" data-con="'+esc(x.t)+'"><span class="n">'+esc(nomIdx(x.t))+'</span>'+bar(x.m.ret)+'<span class="x">'+f(x.m.ret)+(hors(x)?' ⚠':'')+'</span></button>';
  const nh=peers.filter(hors),jf=new Date(j+'T12:00:00Z').toLocaleDateString('fr-FR',{day:'numeric',month:'long',timeZone:'UTC'});
  const mp=med(peers);
  const verdict=nh.length?'Chez les concurrents, <b>'+esc(liste(nh.map(x=>nomIdx(x.t))))+'</b> '+(nh.length>1?'ont':'a')+' bougé de façon inhabituelle ce jour-là (au moins 3 fois l\'écart ordinaire avec '+(us?'le Nasdaq 100':'ses pairs')+').':'<b>Rien d\'inhabituel chez les concurrents</b> : ils ont bougé comme un jour ordinaire'+(us?', une fois enlevé le mouvement du Nasdaq 100.':'.');
  box.innerHTML='<b>Le même jour chez ses concurrents</b> <span class="muted small">(séance du '+esc(jf)+', clôture contre clôture)</span><div style="margin-top:6px">'+row(R[0],1)+peers.map(x=>row(x)).join('')+'<div class="con-l"><span class="n muted">Concurrents (médiane)</span>'+bar(mp)+'<span class="x">'+f(mp)+'</span></div>'+(B&&B.d?(()=>{const m=mesureJ(B,j,null);return m&&m.j===j?'<div class="con-l"><span class="n muted">Nasdaq 100 (QQQ)</span>'+bar(m.ret)+'<span class="x">'+f(m.ret)+'</span></div>':''})():'')+'</div><p class="small" style="margin:8px 0 2px">'+verdict+'</p><p class="small muted" style="margin:0">Même séance ne veut pas dire même cause : une autre nouvelle ou le marché entier peut l\'expliquer. ⚠ = écart inhabituel. Mesure sans IA, pas un conseil.</p>'}catch(e){}}

/* ---------- gestes ---------- */
async function ouvrir(t,g){if(g)gid=g;A0.setSub('conc');await openTicker(t);const voir=()=>{const s=document.querySelector('#t-body .sub');if(s&&cur()===t.toUpperCase())s.scrollIntoView({block:'start'})};
  voir();
  /* le changement de page remet l'écran en haut, et l'encart au-dessus arrive après : on se replace si personne n'a touché l'écran */
  let bouge=false;const stop=()=>{bouge=true};['touchstart','wheel','keydown','pointerdown'].forEach(x=>addEventListener(x,stop,{once:true,passive:true}));
  [300,900].forEach(ms=>setTimeout(()=>{if(!bouge&&A0.sub()==='conc')voir()},ms))}
document.addEventListener('click',e=>{
  const c=e.target.closest('[data-con]');if(c){e.preventDefault();e.stopPropagation();ouvrir(c.dataset.con);return}
  const g=e.target.closest('[data-cong]');if(g){e.stopPropagation();if(g.dataset.cont)ouvrir(g.dataset.cont,g.dataset.cong);else{gid=g.dataset.cong;rendre(cur())}return}
  if(e.target.closest('[data-conv]')){e.stopPropagation();const b=document.querySelector('[data-sub="conc"]');if(b){b.hidden=false;b.click();document.querySelector('#t-body .sub').scrollIntoView({block:'start',behavior:'smooth'})}return}
  if(e.target.id==='con-tout'){bibTout=true;rendreBib();return}
  const ev=e.target.closest('.jev[data-ev]');if(ev)rendreAg(ev)},true);
document.addEventListener('input',e=>{if(e.target.id==='con-q'){bibQ=e.target.value;bibTout=false;rendreBib()}});
window.conInit=a=>{A0=a;({$,esc,fmt,big,shortD,libKey,FHP,openTicker}=a);window.conRendre=rendre;window.conAg=rendreAg;window.conBib=()=>{if(location.hash==='#biblio')chargeIdx().then(rendreBib)};window.addEventListener('hashchange',window.conBib)};
})();
