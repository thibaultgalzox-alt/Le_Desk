#!/usr/bin/env python3
"""Diagnostic ciblé de la lecture SEC (22 déc. 2026) : pour quelques tickers, lit companyfacts (une requête chacun, pas le fichier groupé)
et affiche, avec officiel.une_societe, les lignes retenues, les trimestres, les contrôles et les lignes de BPA candidates.
Le journal est public : seulement des nombres et des noms de lignes de compte."""
import importlib.util, json, os, re, sys, urllib.request
sys.argv = [sys.argv[0], "essai"]
spec = importlib.util.spec_from_file_location("o", os.path.join(os.path.dirname(os.path.abspath(__file__)), "officiel.py"))
o = importlib.util.module_from_spec(spec); spec.loader.exec_module(o)
T = [x for x in os.environ.get("TICKERS", "").replace(",", " ").split() if x]
tick = json.loads(o.sec("https://www.sec.gov/files/company_tickers.json"))
CIK = {v["ticker"].upper(): int(v["cik_str"]) for v in tick.values()}
for t in T:
    c = CIK.get(t.replace(".", "-")) or CIK.get(t)
    print("=====", t, c)
    if not c:
        continue
    f = json.loads(o.sec("https://data.sec.gov/api/xbrl/companyfacts/CIK%010d.json" % c))
    g = (f.get("facts") or {}).get("us-gaap") or {}
    eps = {n: max((r["end"] for u, rows in (v.get("units") or {}).items() for r in rows), default="") for n, v in g.items()
           if re.search(r"PerDilutedShare|PerBasicAndDilutedShare|PerBasicShare|EarningsLossPerShare|EarningsPerShare", n)}
    print(" lignes de BPA et dernière date :", json.dumps(eps, sort_keys=True))
    R = o.une_societe(f)
    if not R:
        print(" aucun compte"); continue
    print(" lignes", R["lignes"], "divisions", R.get("divisions"))
    print(" ctl", json.dumps({k: v for k, v in R["ctl"].items()}, ensure_ascii=False))
    print(" q (fin, ca, rn, bpa, mb, ro, actions, dérivé)")
    for x in R["q"]:
        print("  ", x)
    print(" a", R.get("a"))
# diag 1797946728
# diag 1797946790
    if os.environ.get("DETAIL"):
        for fam in (o.REV, o.eps_all if hasattr(o, "eps_all") else o.EPS):
            for n in fam:
                rows = [(r.get("start"), r["end"], r["val"], r.get("form"), r.get("filed")) for u, v in ((g.get(n) or {}).get("units") or {}).items() for r in v if r["end"] >= "2025-12-31"]
                if rows:
                    print(" DETAIL", n, sorted(rows)[:12])
