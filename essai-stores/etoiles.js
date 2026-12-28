/* TRADY : notes de 1 à 5 étoiles (23 déc. 2026).
   Lit data/meta/etoiles.json (notes) et data/meta/etoiles_ev.json (événements de l'Agenda par titre), calculés chaque matin
   par le_desk_data/scripts/etoiles.py, sans IA. Ici on ne fait qu'afficher.
   Règles et test à l'aveugle : scripts/etoiles/REGLES.md. Verdict à ne jamais maquiller : la note trie le risque de forte chute,
   elle ne prédit pas les gains. */
(function(){
let A0=null,$,esc,shortD,libKey,doc=null,docP=null,ev=null,evP=null;
const db$=()=>A0&&A0.db(),cur=()=>A0&&A0.current();
/* résultats du test, période finale 2020 à 2026, 1 500 plus grosses sociétés américaines : part des titres ayant perdu 30 % ou plus en 6 mois */
const CHUTE={5:'3 %',4:'4 %',3:'6 %',2:'10 %',1:'19 %'};
const NOM={5:'Tous les signaux au vert',4:'Solide',3:'Mitigé',2:'Fragile',1:'Danger'};
const DR={pertes:'l\'entreprise perd de l\'argent et sa trésorerie se vide',dilution:'elle a créé plus de 10 % d\'actions nouvelles en un an, donc ta part serait plus petite',chute:'son cours a été divisé par plus de deux depuis son plus haut d\'un an',dettes:'ses dettes dépassent 90 % de ce qu\'elle possède, et elle est en perte'};
const PIL={valeur:['Prix','très élevé','élevé','raisonnable','bas'],qualite:['Qualité','faible','moyenne','bonne','excellente'],discipline:['Discipline','faible','moyenne','bonne','excellente'],progres:['Progrès','en recul','lents','bons','excellents']};
const CSS=`
.et-s{white-space:nowrap;letter-spacing:1px;color:var(--warn);font-size:15px}.et-s i{font-style:normal;color:var(--line)}
.et-h{display:flex;align-items:center;gap:12px;flex-wrap:wrap}.et-h .et-s{font-size:26px;line-height:1}.et-h b{font:700 18px/1.25 var(--f-d)}
.et-j{display:grid;grid-template-columns:110px minmax(0,1fr) 34px;gap:8px 10px;align-items:center;margin:12px 0 4px;font-size:14px}.et-j .b{height:10px;border-radius:5px;background:var(--soft);overflow:hidden}.et-j .b i{display:block;height:100%;border-radius:5px}.et-j .n{text-align:right;font-variant-numeric:tabular-nums;font-weight:700}
.et-j .fx{grid-column:2/4}.et-dr{margin:8px 0;padding:10px 12px;border-radius:12px;background:var(--soft);font-size:14px}
.et-k{display:grid;grid-template-columns:repeat(5,minmax(0,1fr));gap:6px;margin-top:10px}.et-k button{display:block;height:auto;min-height:64px;padding:8px 2px;border-radius:12px;border:1px solid var(--line);background:var(--soft);color:var(--ink);font:inherit;text-align:center}.et-k button.on{border-color:var(--ink);box-shadow:inset 0 0 0 1px var(--ink)}.et-k b{display:block;font:700 18px var(--f-d)}.et-k span{display:block;font-size:11.5px;color:var(--mute)}
.et-e{margin:4px 0;font-size:13.5px;line-height:1.4}.et-c{font-size:14px;line-height:1.5}`;
{const s=document.createElement('style');s.textContent=CSS;document.head.appendChild(s)}
const et=n=>'<span class="et-s" role="img" aria-label="'+n+' étoile'+(n>1?'s':'')+' sur 5">'+'★'.repeat(n)+'<i>'+'★'.repeat(5-n)+'</i></span>';
function charge(){if(doc)return Promise.resolve(doc);if(docP)return docP;if(!db$())return Promise.resolve(null);
  docP=db$().doc('meta/etoiles').get().then(s=>{const d=s.exists?s.data():null;if(d&&d.items)doc=d;return doc}).catch(()=>null).finally(()=>{docP=null});return docP}
function chargeEv(){if(ev)return Promise.resolve(ev);if(evP)return evP;evP=db$().doc('meta/etoiles_ev').get().then(s=>{const d=s.exists?s.data():null;if(d&&d.items)ev=d.items;return ev}).catch(()=>null).finally(()=>{evP=null});return evP}
const note=t=>doc&&(doc.items[t]||doc.items[libKey(t)])||null;
const coul=v=>v>=60?'var(--up)':v>=35?'var(--mute)':'var(--down)';
const barre=(n,v)=>'<span>'+n+'</span><span class="b"><i style="width:'+Math.max(2,v)+'%;background:'+coul(v)+'"></i></span><span class="n">'+v+'</span>';
function pilier(k,v){const p=PIL[k],i=v<25?1:v<50?2:v<75?3:4;return p[0].toLowerCase()+' '+p[i]}
const feu=(ok,s)=>'<span style="white-space:nowrap">'+(ok?'🟢':'🔴')+'&nbsp;'+s+'</span>';
const pourquoi=(x)=>x.b5?'<p class="et-c">L\'entreprise et son cours cochent toutes les cases d\'un 5 étoiles. Il manque seulement un climat favorable'+(x.s?' sur les marchés':' : son secteur est parmi les plus faibles des six derniers mois')+'.</p>':'';
async function rendre(t){const b=$('#et-box');if(!b)return;await charge();if(cur()!==t||!b.isConnected||!doc)return;const x=note(t);
  if(!x){const r=(doc.non||{})[t]||(doc.non||{})[libKey(t)];b.innerHTML=r?'<p class="small" style="margin:0 0 10px">Pas de note en étoiles : '+esc(r)+'.</p>':'';return}
  if(!x.ok){b.innerHTML='';return}
  const f=doc.feux||{},p=Object.entries(x.p||{}).map(([k,v])=>pilier(k,v)).join(', ');
  b.innerHTML='<div class="card"><div class="et-h">'+et(x.e)+'<b>'+NOM[x.e]+'</b></div>'
   +'<div class="et-j">'+barre('Fondamentaux',x.f)+barre('Technique',x.h)+'<span>Climat</span><span class="fx">'+feu(f.marche,'Bourse')+'  '+feu(f.credit,'crédit')+'  '+feu(x.s,'secteur')+'</span></div>'
   +'<p class="small" style="margin:2px 0 8px">'+(p?'Dans le détail des fondamentaux : '+esc(p)+'. ':'')+'Les notes sur 100 la situent parmi les 1 500 plus grosses sociétés américaines.</p>'
   +pourquoi(x)+((x.dr||[]).length?'<div class="et-dr"><b>🚩 '+(x.dr.length>1?x.dr.length+' drapeaux rouges':'Drapeau rouge')+'</b> : '+x.dr.map(d=>DR[d]||esc(d)).join(' ; ')+'.</div>':'')
   +'<p class="et-c" style="margin:8px 0 0">De 2020 à 2026, <b>'+CHUTE[x.e]+'</b> des sociétés notées '+x.e+' étoile'+(x.e>1?'s':'')+' ont perdu au moins 30 % en six mois.'+(x.hors?' Ce test ne portait que sur des sociétés américaines.':'')+'</p>'
   +'<div id="et-ev"></div>'
   +'<details style="margin-top:10px"><summary style="cursor:pointer"><b>Ce que la note dit, et ne dit pas</b></summary>'+limites()+'</details></div>';
  await chargeEv();const z=$('#et-ev'),E=ev&&(ev[t]||ev[libKey(t)]);if(cur()!==t||!z||!E||!(E.a.length+E.r.length))return;
  z.innerHTML='<div class="et-dr"><b>À avoir en tête</b>'+E.a.map(e=>'<p class="et-e"><b>À venir, '+esc(shortD(e[0]))+'</b> : '+esc(e[1])+'</p>').join('')+E.r.map(e=>'<p class="et-e"><b>'+esc(shortD(e[0]))+'</b> : '+esc(e[1])+'</p>').join('')+'<p class="small" style="margin:6px 0 0">Ces événements n\'entrent pas dans la note.</p></div>'}
function limites(){const s=doc&&doc.suivi;
  return'<p class="et-c">J\'ai rejoué la note mois par mois de 2012 à 2026 sur les 1 500 plus grosses sociétés américaines, faillites comprises, sans jamais lui montrer la suite.</p>'
  +'<p class="et-c"><b>Elle repère le danger.</b> De 2020 à 2026, 19 % des sociétés à 1 étoile ont perdu au moins 30 % en six mois, contre 3 % de celles à 5 étoiles.</p>'
  +'<p class="et-c"><b>Elle ne repère pas les gagnantes.</b> Sur la même période, les 5 étoiles ont rapporté 11,9 % par an après frais, et un simple fonds S&P 500 14,2 %. Cinq étoiles veut donc dire « signaux alignés et risque plus faible », pas « le cours va monter ».</p><p class="et-c">Le test ne couvrait ni les petites sociétés ni les étrangères : pour elles, la note reste une indication.</p>'
  +journal(s)}
/* journal des notes (le_desk_data/data/etoiles) : ce que les notes données en vrai sont devenues, à l'horizon le plus long déjà écoulé */
function journal(s){const j=s&&s.journal;if(!j)return'';
  const h=['1 an','6 mois','3 mois','1 mois'].find(k=>s.horizons&&s.horizons[k]),H=h&&s.horizons[h],pc=v=>(v>0?'+':'')+String(v).replace('.',',')+' %';
  return'<p class="et-c"><b>Le journal des notes.</b> Depuis le '+esc(shortD(j.premier))+', chaque séance de Bourse est enregistrée sans jamais être réécrite : '+j.seances+' relevé'+(j.seances>1?'s':'')+' et '+j.changements.toLocaleString('fr-FR')+' changement'+(j.changements>1?'s':'')+' de note.</p>'
  +(H?'<p class="et-c">Ce que les sociétés sont devenues '+h+' après leur note : '+Object.entries(H.etoiles).reverse().map(([e,v])=>e+' étoile'+(e>1?'s':'')+' '+pc(v.moy)+' en moyenne, '+String(v.chute30).replace('.',',')+' % ont perdu au moins 30 %').join(' ; ')+'.'+(H.spy!=null?' Le S&P 500 a fait '+pc(H.spy)+'.':'')+(h==='6 mois'||h==='1 an'?'':' C\'est trop court pour conclure.')+'</p>'
   :'<p class="et-c">Premier bilan provisoire un mois après le premier relevé. Le vrai bilan, à six mois, sera possible fin juin 2027.</p>')}
/* ---------- Bibliothèque ---------- */
function bib(){const b=$('#et-bib');if(!b||!doc)return;const I=A0.libIdxAll(),L=I&&I.items||{},n={1:0,2:0,3:0,4:0,5:0};let b5=0;
  for(const t in doc.items){const x=doc.items[t];if(x.ok&&L[t]){n[x.e]++;if(x.b5)b5++}}
  const f=$('#lb-et').value,F=doc.feux||{};
  b.innerHTML='<div class="card"><h3>Notes en étoiles</h3><p style="margin:0">Trois juges pour chaque entreprise : ses fondamentaux, son graphique et le climat des marchés. Touche une note pour voir la liste.</p>'
   +'<div class="et-k">'+[5,4,3,2,1].map(e=>'<button data-et="'+e+'" class="'+(f===String(e)?'on':'')+'" aria-pressed="'+(f===String(e))+'"><b>'+n[e].toLocaleString('fr-FR')+'</b><span>'+e+' ★</span><span>'+(e===5?'Tout au vert':NOM[e])+'</span></button>').join('')+'</div>'
   +(b5?'<p class="et-c" style="margin:10px 0 0">'+(n[5]?'':'<b>Aucun 5 étoiles aujourd\'hui.</b> '+(!F.marche&&!F.credit?'La Bourse et le crédit sont tous les deux sous leur moyenne de dix mois. ':''))+b5+' entreprise'+(b5>1?'s cochent':' coche')+' toutes les autres cases. <button class="ghost" data-et="b5" style="min-height:36px;padding:4px 12px">'+(f==='b5'?'Tout revoir':'Les voir')+'</button></p>':'')
   +'<details style="margin-top:10px"><summary style="cursor:pointer"><b>Ce que la note dit, et ne dit pas</b></summary>'+limites()+'</details></div>'}
document.addEventListener('click',e=>{const b=e.target.closest('[data-et]');if(!b)return;const s=$('#lb-et');s.value=s.value===b.dataset.et?'':b.dataset.et;s.dispatchEvent(new Event('change'));
  const l=$('#lb-tbl');if(s.value&&l)l.scrollIntoView({block:'start',behavior:'smooth'})});
window.etInit=a=>{A0=a;({$,esc,shortD,libKey}=a);window.etRendre=rendre;
  window.etNote=t=>{const x=note(t);return x&&x.ok?x.e:null};window.etPill=t=>{const e=window.etNote(t);return e?et(e):'<span class="muted">non notée</span>'};
  window.etFiltre=(t,v)=>{if(!v)return true;const x=note(t);return !!x&&!!x.ok&&(v==='b5'?!!x.b5:String(x.e)===v)};
  window.etBib=()=>{if(location.hash!=='#biblio')return;if(doc)return bib();charge().then(d=>{if(d)a.renderLib()})};window.addEventListener('hashchange',window.etBib)};
})();
