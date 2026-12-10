import sys, pickle, math, itertools; sys.path.insert(0,'/home/user/le_desk/scripts')
import inities_test as T, numpy as np
M=T.charger('/home/user/ri'); G=pickle.load(open('/tmp/G.pkl','rb'))
D=len(M['dates']); spy=M['ti']['SPY']
rows=[]
for gi,g in enumerate(G):
    if g['sig']<'2010-06': continue
    for a in (0,21,63,126,252):
        x0=g['e']+a
        if x0>=D-2 or not np.isfinite(M['LC'][g['k'],x0-1]): break
        dist=math.exp(M['LC'][g['k'],x0-1]-T.ancre_courante(M,g,x0-1))-1
        f=T.frais_rt(M,g['k'],x0)
        if not np.isfinite(f): continue
        rr={}
        for H in (5,21,63,126):
            x=x0+H-1
            if x>=D: rr[H]=np.nan; continue
            r=T.rendement(M,g['k'],x0,x); rb=T.rendement(M,spy,x0,x)
            rr[H]=math.expm1(r)-math.expm1(rb)-f if np.isfinite(r) and np.isfinite(rb) else np.nan
        rows.append((gi,a,dist,f,rr,M['dates'][x0]))
pickle.dump(rows,open('/tmp/rows.pkl','wb'))
print(len(rows))
