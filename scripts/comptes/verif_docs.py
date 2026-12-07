"""Contrôle indépendant : relit chaque chiffre de l'échantillon dans le document déposé lui-même (10-Q en XBRL intégré sur sec.gov),
pas dans companyfacts. Sortie : sortie_verif_docs.json (valeur lue dans le document, libellé de la ligne du tableau, période)."""
import json, os, re, time, html, urllib.request, gzip
ICI = os.path.dirname(os.path.abspath(__file__))
S = json.load(open(os.path.join(ICI, "echantillon.json")))
UA = {"User-Agent": ("LeDesk personal research " + os.environ.get("SEC_CONTACT", "")).strip(), "Accept-Encoding": "gzip"}
def get(u):
    for i in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers=UA), timeout=90) as r:
                b = r.read(); return gzip.decompress(b) if b[:2] == b"\x1f\x8b" else b
        except Exception as e:
            print("  erreur", u, e); time.sleep(2 + 3 * i)
def txt(s): return re.sub(r"\s+", " ", html.unescape(re.sub(r"<[^>]+>", " ", s))).strip()
out = []
for s in S:
    r = dict(s)
    try:
        sub = json.loads(get(f"https://data.sec.gov/submissions/CIK{s['cik']}.json")); time.sleep(0.2)
        R = sub["filings"]["recent"]
        i = next(i for i in range(len(R["form"])) if R["form"][i] == s["form"] and R["filingDate"][i] == s["filed"])
        accn, doc = R["accessionNumber"][i], R["primaryDocument"][i]
        url = f"https://www.sec.gov/Archives/edgar/data/{int(s['cik'])}/{accn.replace('-', '')}/{doc}"
        h = get(url).decode("utf-8", "replace"); time.sleep(0.2)
        r["document"] = url
        # contextes : id -> (début, fin, a une ventilation)
        ctx = {}
        for m in re.finditer(r'<xbrli:context[^>]*id="([^"]+)"[^>]*>(.*?)</xbrli:context>', h, re.S):
            b = m.group(2)
            st = re.search(r"<xbrli:startDate>([^<]+)", b); en = re.search(r"<xbrli:endDate>([^<]+)", b)
            ctx[m.group(1)] = (st and st.group(1), en and en.group(1), "segment" in b)
        trouves = []
        for m in re.finditer(r'<ix:nonFraction([^>]*)name="us-gaap:' + re.escape(s["ligne"]) + r'"([^>]*)>(.*?)</ix:nonFraction>', h, re.S):
            at = m.group(1) + m.group(2)
            cr = re.search(r'contextRef="([^"]+)"', at).group(1)
            c = ctx.get(cr)
            if not c or c[2] or c[0] != s["debut"] or c[1] != s["fin"]: continue
            sc = re.search(r'scale="(-?\d+)"', at); sg = 'sign="-"' in at
            v = float(re.sub(r"[^\d.]", "", txt(m.group(3))) or 0) * 10 ** int(sc.group(1) if sc else 0) * (-1 if sg else 1)
            tr = h.rfind("<tr", 0, m.start()); lab = txt(h[tr:m.start()])[:120] if tr > 0 else ""
            trouves.append({"valeur": v, "libelle": lab})
        r["lu"] = trouves
        r["egal"] = any(abs(x["valeur"] - s["valeur"]) <= max(1e-9, abs(s["valeur"]) * 0.0005) for x in trouves)
    except Exception as e:
        r["erreur"] = str(e)[:200]
    print(r["t"], r["ligne"], r.get("egal"), [(x["valeur"], x["libelle"][:70]) for x in r.get("lu", [])][:3], r.get("erreur", ""), flush=True)
    out.append(r)
json.dump(out, open("sortie_verif_docs.json", "w"), ensure_ascii=False, indent=1)
