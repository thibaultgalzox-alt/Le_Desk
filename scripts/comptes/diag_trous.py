#!/usr/bin/env python3
"""Diagnostic des trous européens (27 déc. 2026) : pour chaque fiche sans comptes 2025, état dans filings.xbrl.org."""
import importlib.util, json, os, sys, collections
sys.argv = [sys.argv[0], "essai"]
D = os.path.dirname(os.path.abspath(__file__))
spec = importlib.util.spec_from_file_location("o", os.path.join(D, "officiel.py")); o = importlib.util.module_from_spec(spec); spec.loader.exec_module(o)
lei = json.load(open(os.path.join(D, "lei.json")))
ent = {}
for l, nm in json.load(open(os.path.join(D, "esef_entites.json"))):
    ent.setdefault(o.norm(nm), l)
cib = json.load(open(os.path.join(D, "cibles_eu.json")))
from concurrent.futures import ThreadPoolExecutor
def un(c):
    t, nm, last = c
    l = lei.get(t) or ent.get(o.norm(nm))
    if not l:
        return t, "sans_lei", None, None
    ds = (o.web(f"{o.FX}/api/filings?filter[entity.identifier]={l}&page[size]=50", 2) or {}).get("data", [])
    pe = sorted({a["attributes"].get("period_end") for a in ds if a["attributes"].get("json_url")}, reverse=True)
    return t, ("ok2025" if pe and pe[0] >= "2025" else "vieux" if pe else "aucun_depot"), (pe[0] if pe else None), l
st = collections.Counter(); rows = []
with ThreadPoolExecutor(8) as ex:
    for r in ex.map(un, cib):
        st[r[1]] += 1; rows.append(r)
print(dict(st))
for k in ("sans_lei", "aucun_depot", "vieux", "ok2025"):
    print(k, [f"{t}:{pe}" for t, e, pe, l in rows if e == k])
