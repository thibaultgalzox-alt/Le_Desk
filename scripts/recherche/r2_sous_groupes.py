import sys, time, pickle, math; sys.path.insert(0,'/home/user/le_desk/scripts')
import inities_test as T, numpy as np
M=T.charger('/home/user/ri'); A,C=pickle.load(open('/tmp/AC.pkl','rb'))
G=T.episodes(M,A,C)
pickle.dump(G,open('/tmp/G.pkl','wb'))
ti=M['ti']; D=len(M['dates']); rng=np.random.default_rng(1)
def ev(g,H,ref):
    x=g['e']+H-1
    if x>=D: return np.nan
    r=T.rendement(M,g['k'],g['e'],x); rb=T.rendement(M,ti[ref],g['e'],x)
    return math.expm1(r)-math.expm1(rb)
def plac(g,H):
    # même titre, date tirée au hasard à plus d'un an d'écart (contrôle du biais des survivants)
    for _ in range(5):
        e=int(rng.integers(300,D-H-1))
        if abs(e-g['e'])<252: continue
        x=e+H-1; r=T.rendement(M,g['k'],e,x); rb=T.rendement(M,ti['SPY'],e,x)
        if np.isfinite(r) and np.isfinite(rb): return math.expm1(r)-math.expm1(rb)
    return np.nan
for g in G:
    g['f']=T.frais_rt(M,g['k'],g['e']) if g['e']<D else np.nan
    for H in (1,5,21,63,126):
        g[f's{H}']=ev(g,H,'SPY'); g[f'i{H}']=ev(g,H,'IWM')
    g['p63']=plac(g,63); g['p21']=plac(g,21)
pickle.dump(G,open('/tmp/G.pkl','wb'))
def tab(nom,S):
    S=[g for g in S if np.isfinite(g['s63']) and np.isfinite(g['f'])]
    if len(S)<50: print(nom,len(S)); return
    m=lambda k: 100*np.nanmean([g[k] for g in S])
    f=100*np.mean([g['f'] for g in S])
    t=T.tstat_mensuel([g['s63']-g['p63'] if np.isfinite(g['p63']) else 0 for g in S],[g['sig'][:7] for g in S])
    print(f"{nom:28s} n={len(S):5d} brut/SPY 1j {m('s1'):5.2f} 5j {m('s5'):5.2f} 21j {m('s21'):5.2f} 63j {m('s63'):5.2f} 126j {m('s126'):5.2f} | /IWM 63j {m('i63'):5.2f} | placebo63 {m('p63'):5.2f} | 63-plac {m('s63')-m('p63'):5.2f} t {t:4.1f} | frais {f:4.2f}")
tab('tout',G)
for a,b in (('2010','2014'),('2015','2018'),('2019','2022'),('2023','2027')): tab(f'periode {a}-{b}',[g for g in G if a<=g['sig']<b])
for lo,hi in ((6,6.7),(6.7,7.3),(7.3,8),(8,12)): tab(f'liquidite {lo}-{hi}',[g for g in G if lo<=g['dv']<hi])
tab('nP>=2',[g for g in G if g['nP']>=2]); tab('nP>=3',[g for g in G if g['nP']>=3]); tab('nP==1',[g for g in G if g['nP']==1])
tab('ceo',[g for g in G if g['ceo']]); tab('cfo',[g for g in G if g['cfo']]); tab('ceo+cfo',[g for g in G if g['ceo'] and g['cfo']])
tab('fonds seuls',[g for g in G if g['fonds']]); tab('sans fonds',[g for g in G if not g['fonds']])
tab('opp>0.5',[g for g in G if g['opp']>0.5]); tab('opp<0.5',[g for g in G if g['opp']<=0.5])
tab('r3<-20%',[g for g in G if g['r3']<-0.22]); tab('r3>0',[g for g in G if g['r3']>0])
tab('V>1M',[g for g in G if g['V']>1e6]); tab('V<100k',[g for g in G if g['V']<1e5])
tab('dOwn>20%',[g for g in G if g['dOwn']>0.2]); tab('dOwn<5%',[g for g in G if g['dOwn']<0.05])
tab('vend=0',[g for g in G if g['vend']==0]); tab('vend>1M',[g for g in G if g['vend']>1e6])
tab('retard>5j',[g for g in G if g['retard']>5])
