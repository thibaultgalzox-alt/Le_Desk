import sys, pickle, math, json; sys.path.insert(0,'/home/user/le_desk/scripts')
import inities_test as T, numpy as np
M=T.charger('/home/user/ri'); G=pickle.load(open('/tmp/G.pkl','rb'))
for g in G: g['note']=0.0
cfgs={
 'v1 actuel (grappe fraîche, 10 séances)':dict(K=10,xin=9,amax=0,hmax=10,xout=9),
 'grappe fraîche, 3 mois':dict(K=10,xin=9,amax=0,hmax=63,xout=9),
 'idée ancre : jusqu à 1 an si cours ≤ +10 %, sortie +30 % ou 6 mois':dict(K=10,xin=0.10,amax=252,hmax=126,xout=0.30),
 'idée ancre stricte : cours ≤ prix payé, 1 an':dict(K=10,xin=0.0,amax=252,hmax=126,xout=0.30),
 'dirigeants (PDG ou DAF) + part ≥20 %, 3 mois':dict(K=10,xin=9,amax=0,hmax=63,xout=9,filtre=lambda g:(g['ceo'] or g['cfo']) and g['dOwn']>=0.2),
 'idem + ancre ≤ +10 %, 1 an':dict(K=10,xin=0.10,amax=252,hmax=126,xout=0.30,filtre=lambda g:(g['ceo'] or g['cfo']) and g['dOwn']>=0.2),
 'grands titres (>100 M$/jour), 3 mois':dict(K=10,xin=9,amax=0,hmax=63,xout=9,filtre=lambda g:g['dv']>=8),
}
out={}
for n,c in cfgs.items():
    for deb in ('2012-01-03','2019-01-02'):
        s=T.simule(M,G,c,debut=deb)
        b=T.bilan(M,s,'SPY'); q=T.bilan(M,s,'QQQ')
        out[(n,deb)]=(b,q['QQQ_%'])
        print(f"{n[:60]:60s} {deb[:4]} : {b['annuel_%']:6.2f} %/an  SPY {b['SPY_%']:6.2f}  QQQ {q['QQQ_%']:6.2f}  écart {b['ecart_pts']:6.2f} t {b['t_ecart']:5.2f}  pire {b['pire_baisse_%']} (SPY {b['SPY_pire_%']})  lignes {b['lignes_moy']} achats/an {b['achats_par_an']}")
pickle.dump(out,open('/tmp/sims.pkl','wb'))
