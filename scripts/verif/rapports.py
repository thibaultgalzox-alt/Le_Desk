#!/usr/bin/env python3
"""Seconde lecture : dernier rapport trimestriel ou annuel (10-Q, 10-K, 20-F) et, pour un titre récemment introduit,
son prospectus (S-1, 424B4). Rangé dans verif/src2/TICKER.txt.gz. Le journal n'affiche que des nombres."""
import gzip, json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import importlib.util
sp = importlib.util.spec_from_file_location("c", os.path.join(os.path.dirname(os.path.abspath(__file__)), "communiques.py"))
src = open(sp.origin).read().replace("\nmain()\n", "\n")
ns = {"__file__": sp.origin}
exec(compile(src, "c", "exec"), ns)
lire, texte = ns["lire"], ns["texte"]
ICI = os.path.dirname(os.path.abspath(__file__))
voulus = open(os.path.join(ICI, "tickers2.txt")).read().split()
base = json.loads(lire("https://www.sec.gov/files/company_tickers.json"))
cik = {v["ticker"].upper(): v["cik_str"] for v in base.values()}
os.makedirs("verif/src2", exist_ok=True)
n = 0
for t in voulus:
    c = cik.get(t.upper().replace(".", "-"))
    if not c:
        continue
    b = lire(f"https://data.sec.gov/submissions/CIK{c:010d}.json")
    if not b:
        continue
    r = json.loads(b)["filings"]["recent"]
    L = list(zip(r["form"], r["filingDate"], r["accessionNumber"], r["primaryDocument"]))
    pris, vus = [], set()
    for f, d, acc, prim in L:
        if d < "2026-06-01":
            continue
        cle = "rapport" if f in ("10-Q", "10-K", "20-F", "40-F") else "prosp" if f.startswith(("S-1", "424B")) else None
        if cle and (cle not in vus or cle == "prosp" and sum(1 for p in pris if p[0] == "prosp") < 2):
            vus.add(cle)
            pris.append((cle, f, d, acc, prim))
    out = []
    for cle, f, d, acc, prim in pris[:3]:
        x = lire(f"https://www.sec.gov/Archives/edgar/data/{c}/{acc.replace('-', '')}/{prim}")
        if x:
            out.append(f"\n\n===== {f} du {d} : {prim}\n" + texte(x)[:900000])
    if out:
        with gzip.GzipFile(f"verif/src2/{t}.txt.gz", "wb", mtime=0) as g:
            g.write("".join(out).encode())
        n += 1
print(n, "titres lus")
