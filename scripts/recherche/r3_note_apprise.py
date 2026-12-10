import sys, pickle, math; sys.path.insert(0,'/home/user/le_desk/scripts')
import inities_test as T, numpy as np
M=T.charger('/home/user/ri'); G=pickle.load(open('/tmp/G.pkl','rb'))
P=T.notes_aveugles(M,G,H=63)
print('poids 2026',P[2026])
print('poids 2016',P[2016])
pickle.dump(G,open('/tmp/G.pkl','wb'))
S=[g for g in G if np.isfinite(g['note']) and np.isfinite(g['s63']) and np.isfinite(g['f'])]
for y in sorted({g['sig'][:4] for g in S}):
    Y=[g for g in S if g['sig'][:4]==y]
    q=np.quantile([g['note'] for g in Y],[0.8,0.9])
    top=[g for g in Y if g['note']>=q[0]]; t10=[g for g in Y if g['note']>=q[1]]; bas=[g for g in Y if g['note']<np.quantile([g['note'] for g in Y],0.2)]
    m=lambda L,k: 100*np.mean([g[k] for g in L])
    net=lambda L: 100*np.mean([g['s63']-g['f'] for g in L])
    print(y,len(Y),f"tout net {net(Y):6.2f} | top20 net {net(top):6.2f} brut {m(top,'s63'):6.2f} plac {m(top,'p63') if 1 else 0:6.2f} | top10 net {net(t10):6.2f} | bas20 net {net(bas):6.2f}")
for nom,L in (('2012-2018',[g for g in S if g['sig']<'2019']),('2019-2026',[g for g in S if g['sig']>='2019'])):
    for qq in (0.8,0.9,0.95):
        th={y:np.quantile([g['note'] for g in L if g['sig'][:4]==y],qq) for y in {g['sig'][:4] for g in L}}
        top=[g for g in L if g['note']>=th[g['sig'][:4]]]
        v=[g['s63']-g['f'] for g in top]
        print(nom,qq,len(top),'net',round(100*np.mean(v),2),'median',round(100*np.median(v),2),'t',round(T.tstat_mensuel(v,[g['sig'][:7] for g in top]),2),'s21',round(100*np.mean([g['s21']-g['f'] for g in top]),2),'s126',round(100*np.nanmean([g['s126']-g['f'] for g in top]),2))
