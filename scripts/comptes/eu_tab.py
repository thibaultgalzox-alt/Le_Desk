import json,re,collections
X=json.load(open('/home/user/work/dl/sortie_eu.json'))
def off(x):
    """dernier exercice annuel : {rev, ni, eps, epsd, eq, sh, devise, fin}"""
    best=None
    for d in x.get('depots',[]):
        F=d.get('faits') or []
        dur=collections.defaultdict(dict); inst=collections.defaultdict(dict); unit={}
        for c,u,p,v,dec in F:
            try: v=float(v)
            except: continue
            if '/' in p:
                a,b=p.split('/'); 
                from datetime import date
                n=(date.fromisoformat(b[:10])-date.fromisoformat(a[:10])).days
                if 350<=n<=380: dur[b[:10]].setdefault(c,v); unit[c]=u
                elif 170<=n<=190: dur['S'+b[:10]].setdefault(c,v); unit[c]=u
            else: inst[p[:10]].setdefault(c,v)
        for fin in sorted([k for k in dur if not k.startswith('S')],reverse=True)[:1]:
            D=dur[fin]; I=inst.get(fin,{})
            g=lambda *ks,S=D: next((S[k] for k in ks if k in S),None)
            rev=g('ifrs-full:Revenue','ifrs-full:RevenueFromContractsWithCustomers')
            if rev is None:
                rv=[(k,v) for k,v in D.items() if re.search(r'(Revenue|Sales|Turnover)$',k) and 'Cost' not in k]
                rev=max(rv,key=lambda kv:kv[1])[1] if rv else None
            r={'fin':fin,'rev':rev,'ni':g('ifrs-full:ProfitLossAttributableToOwnersOfParent'),'eps':g('ifrs-full:BasicEarningsLossPerShare'),'epsd':g('ifrs-full:DilutedEarningsLossPerShare'),
               'eq':g('ifrs-full:EquityAttributableToOwnersOfParent',S=I),'nsh':g('ifrs-full:NumberOfSharesOutstanding',S=I),
               'dev':(unit.get('ifrs-full:BasicEarningsLossPerShare') or unit.get('ifrs-full:ProfitLossAttributableToOwnersOfParent') or '').split(':')[1][:3] if unit else None}
            r['wsh']=r['ni']/r['eps'] if r['ni'] and r['eps'] else None
            if best is None or fin>best['fin']: best=r
    return best
if __name__=='__main__':
    E=json.load(open('/home/user/le_desk/scripts/comptes/entree.json'))['eu']
    for t in E:
        x=X.get(t,{}); o=off(x) if x.get('depots') else None
        L=json.load(open(f'/home/user/le_desk_data/data/lib/{t}.json'))
        bad=[c for c in L['verif']['checks'] if (c.get('ok') is False or c.get('niveau') in('ecart','ko')) and c['nom'].startswith(('Bénéfice','Chiffre','Valeur','Marge'))]
        if not o: continue
        sh=o['nsh'] or o['wsh']
        offv={'Bénéfice':o['eps'],'Chiffre':(o['rev']/o['wsh'] if o['rev'] and o['wsh'] else None),'Valeur':(o['eq']/sh if o['eq'] and sh else None)}
        for c in bad:
            k=c['nom'].split()[0]
            print(f"{t:9} {o['fin']} {o['dev']} {c['nom'][:22]:22} fiche={c.get('v1')} off={offv.get(k) and round(offv[k],3)} | "+", ".join(f"{s['s'][:12]}={s['v']}" for s in (c.get('vote') or {}).get('sources',[])[1:]))
