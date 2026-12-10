import sys, time, pickle; sys.path.insert(0,'/home/user/le_desk/scripts')
import inities_test as T, numpy as np
t0=time.time()
M=T.charger('/home/user/ri'); A=T.achats('/home/user/ri'); C=T.cessions('/home/user/ri')
print('charge',time.time()-t0,len(A))
G=T.episodes(M,A,C)
print('grappes',len(G),time.time()-t0)
pickle.dump((A,C),open('/tmp/AC.pkl','wb'))
import collections
print(collections.Counter(g['sig'][:4] for g in G))
r=T.etude_ancre(M,G)
for k,v in r.items(): print(k,v)
