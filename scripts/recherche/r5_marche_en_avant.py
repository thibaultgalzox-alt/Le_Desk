import sys, pickle, math, itertools; sys.path.insert(0,'/home/user/le_desk/scripts')
import inities_test as T, numpy as np
G=pickle.load(open('/tmp/G.pkl','rb')); rows=pickle.load(open('/tmp/rows.pkl','rb'))
F={'tout':lambda g:True,'nP2':lambda g:g['nP']>=2,'nP3':lambda g:g['nP']>=3,'cfo':lambda g:g['cfo']==1,'ceo':lambda g:g['ceo']==1,
   'dirig':lambda g:g['dirig']>=1 and not g['fonds'],'own20':lambda g:g['dOwn']>=0.2,'chute':lambda g:g['r3']<-0.2,'hausse':lambda g:g['r3']>0,
   'liq8':lambda g:g['dv']>=8,'liq73':lambda g:g['dv']>=7.3,'V1M':lambda g:g['V']>=1e6,'vend':lambda g:g['vend']>1e6,'opp':lambda g:g['opp']>0.5}
noms=list(F)
combos=[(a,) for a in noms]+[(a,b) for a,b in itertools.combinations(noms[1:],2)]
AGE={'frais':(0,),'tard':(21,63,126,252),'tous':(0,21,63,126,252)}
DIST={'any':9,'≤+10%':0.10,'≤0%':0.0,'≤-10%':-0.10}
ans=list(range(2011,2027))
# pré-calcul : pour chaque filtre de grappe, masque
ok={n:np.array([F[n](g) for g in G]) for n in noms}
gi=np.array([r[0] for r in rows]); age=np.array([r[1] for r in rows]); dist=np.array([r[2] for r in rows])
yr=np.array([int(r[5][:4]) for r in rows]); mo=np.array([r[5][:7] for r in rows])
R={H:np.array([r[4][H] for r in rows]) for H in (5,21,63,126)}
res={}
for c in combos:
    m=np.ones(len(rows),bool)
    for n in c: m&=ok[n][gi]
    for an,ag in AGE.items():
        ma=m&np.isin(age,ag)
        for dn,dv in DIST.items():
            if an=='frais' and dn!='any': continue
            md=ma&(dist<=dv)
            for H in (5,21,63,126):
                v=R[H]; mm=md&np.isfinite(v)
                per={y:(v[mm&(yr==y)].sum(),(mm&(yr==y)).sum()) for y in ans}
                res[(c,an,dn,H)]=per
print(len(res),'règles')
pickle.dump(res,open('/tmp/res.pkl','wb'))
# marche en avant : chaque année Y, on choisit la règle au meilleur rendement net moyen par événement sur les années < Y (au moins 150 événements), avec horizon H : on n'utilise que les événements dont la sortie précède Y (marge 1 an)
def choisir(Y,crit):
    best=None
    for k,per in res.items():
        s=sum(per[y][0] for y in ans if y<Y-1+ (0 if k[3]>=63 else 1)); n=sum(per[y][1] for y in ans if y<Y-1+(0 if k[3]>=63 else 1))
        if n<150: continue
        # t approximatif : moyenne par année
        ys=[per[y][0]/per[y][1] for y in ans if y<Y-1+(0 if k[3]>=63 else 1) and per[y][1]>=10]
        if len(ys)<3: continue
        sc = s/n if crit=='moy' else np.mean(ys)/ (np.std(ys,ddof=1)/math.sqrt(len(ys))+1e-9)
        if best is None or sc>best[0]: best=(sc,k)
    return best
for crit in ('moy','t'):
    tot=[];print('critère',crit)
    for Y in range(2014,2027):
        b=choisir(Y,crit)
        if not b: continue
        s,n=res[b[1]][Y]
        tot.append((s,n))
        print(Y,b[1],'passé',round(100*b[0],2) if crit=='moy' else round(b[0],2),'→ année',Y,'n',n,'net moy %',round(100*s/max(n,1),2))
    S=sum(x[0] for x in tot); N=sum(x[1] for x in tot)
    print('TOTAL marche en avant',N,'événements, net moyen par événement',round(100*S/N,2),'%')
