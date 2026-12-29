#!/usr/bin/env python3
"""Collecte « initiés v3 » (29 déc. 2026) : comme recherche_inities.py, avec en plus les cessions PAR PERSONNE,
nécessaires pour classer un initié en « routinier » ou « opportuniste » (Cohen, Malloy et Pomorski, 2012),
et un compte des sociétés disparues de la cote (biais de survivance). Tourne sur GitHub Actions.
  python3 scripts/recherche_inities3.py CACHE SORTIE
Fichiers de plus : ces_pers.tsv.gz (cik, ticker, dépôt, mois, personne, rôle, montant, plan 10b5-1), survie.json."""
import csv, datetime, gzip, io, json, os, sys, zipfile
from concurrent.futures import ThreadPoolExecutor
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import recherche_inities as R

get, flt, iso = R.get, R.flt, R.iso


def trimestres(dos, soc):
    pe = os.path.join(dos, "trimestres.json")
    fait = json.load(open(pe)) if os.path.exists(pe) else {}
    auj = datetime.date.today()
    for y in range(2006, auj.year + 1):
        for q in range(1, 5):
            cle = f"{y}q{q}"
            if cle in fait or datetime.date(y, 3 * q, 28) >= auj:
                continue
            b = None
            for rep in ("structureddata", "datastandardsinnovation", "dera"):
                b = get(f"https://www.sec.gov/files/{rep}/data/insider-transactions-data-sets/{cle}_form345.zip", essais=2)
                if b:
                    break
            if not b:
                print("  pas de fichier", cle, flush=True); continue
            z = zipfile.ZipFile(io.BytesIO(b))
            nom = {n.split("/")[-1].upper(): n for n in z.namelist()}
            tsv = lambda n: csv.DictReader(io.TextIOWrapper(z.open(nom[n]), encoding="utf-8", errors="replace"), delimiter="\t")
            sub, hors = {}, {}
            for r in tsv("SUBMISSION.TSV"):
                if not (r.get("DOCUMENT_TYPE") or "").startswith("4"):
                    continue
                c = str(int(r.get("ISSUERCIK") or 0))
                if c in soc:
                    sub[r["ACCESSION_NUMBER"]] = [c, iso(r["FILING_DATE"]), (r.get("AFF10B5ONE") or "").strip().lower() in ("1", "true", "y", "yes")]
                else:
                    hors[r["ACCESSION_NUMBER"]] = c
            own = {}
            for r in tsv("REPORTINGOWNER.TSV"):
                a = r["ACCESSION_NUMBER"]
                if a in sub and a not in own:
                    ti = r.get("RPTOWNER_TITLE") or ""
                    own[a] = [r.get("RPTOWNERCIK", ""), (r.get("RPTOWNERNAME") or "")[:50], R.rel_code(r.get("RPTOWNER_RELATIONSHIP"), ti), ti[:40]]
            ach, cp, disp = [], {}, set()
            for r in tsv("NONDERIV_TRANS.TSV"):
                a, code, sens = r["ACCESSION_NUMBER"], r.get("TRANS_CODE"), (r.get("TRANS_ACQUIRED_DISP_CD") or "A")
                if a in hors:
                    if code == "P" and sens == "A":
                        disp.add(hors[a])
                    continue
                if a not in sub:
                    continue
                c, dep, plan = sub[a]
                n, px = flt(r.get("TRANS_SHARES")), flt(r.get("TRANS_PRICEPERSHARE"))
                o = own.get(a, [a, "", "X", ""])
                dt = iso(r.get("TRANS_DATE", ""))
                if code == "P" and sens == "A":
                    ach.append([c, soc[c][0], dep, dt, o[0], o[1], o[2], o[3], round(n), round(px, 4),
                                round(flt(r.get("SHRS_OWND_FOLWNG_TRANS"))), (r.get("DIRECT_INDIRECT_OWNERSHIP") or "D")[:1], int(plan), a])
                elif code == "S" and sens == "D":
                    k = (c, soc[c][0], dep, (dt or dep)[:7], o[0], o[2], int(plan))
                    cp[k] = cp.get(k, 0) + n * px
            with gzip.open(os.path.join(dos, f"ach_{cle}.tsv.gz"), "wt") as f:
                csv.writer(f, delimiter="\t").writerows(ach)
            with gzip.open(os.path.join(dos, f"cp_{cle}.tsv.gz"), "wt") as f:
                csv.writer(f, delimiter="\t").writerows([list(k[:6]) + [round(v), k[6]] for k, v in cp.items()])
            fait[cle] = {"achats": len(ach), "ces": len(cp), "soc_cotees": len({a[0] for a in ach}), "soc_disparues": len(disp),
                         "fin": datetime.date(y, 3 * q, 30 if q in (2, 3) else 31).isoformat()}
            json.dump(fait, open(pe, "w"))
            print("  ", cle, fait[cle], flush=True)
    return fait


def lire(chemin, jour, soc):
    """formulaire récent : achats (via recherche_inities) et cessions par personne"""
    import xml.etree.ElementTree as ET
    b = get("https://www.sec.gov/Archives/" + chemin)
    if not b:
        return None
    s = b.decode("utf-8", "replace")
    i, j = s.find("<ownershipDocument"), s.find("</ownershipDocument>")
    if i < 0 or j < 0:
        return [], []
    try:
        doc = ET.fromstring(s[i:j + len("</ownershipDocument>")])
    except ET.ParseError:
        return [], []
    txt = R.txt
    c = str(int(txt(doc, "issuer/issuerCik") or 0))
    if c not in soc:
        return [], []
    ro = doc.find("reportingOwner")
    qui, nom = txt(ro, "reportingOwnerId/rptOwnerCik"), txt(ro, "reportingOwnerId/rptOwnerName")[:50]
    rel = ro.find("reportingOwnerRelationship") if ro is not None else None
    oui = lambda k: txt(rel, k) in ("1", "true", "True")
    rr = ",".join(x for x, k in (("Director", "isDirector"), ("Officer", "isOfficer"), ("TenPercentOwner", "isTenPercentOwner")) if oui(k))
    titre = txt(rel, "officerTitle")[:40]
    role = R.rel_code(rr, titre)
    plan = int(txt(doc, "aff10b5One") in ("1", "true", "True"))
    acc = chemin.split("/")[-1].replace(".txt", "")
    ach, cp = [], {}
    for tr in doc.findall("nonDerivativeTable/nonDerivativeTransaction"):
        code = txt(tr, "transactionCoding/transactionCode")
        sens = txt(tr, "transactionAmounts/transactionAcquiredDisposedCode/value") or "A"
        n, px = flt(txt(tr, "transactionAmounts/transactionShares/value")), flt(txt(tr, "transactionAmounts/transactionPricePerShare/value"))
        dt = txt(tr, "transactionDate/value")[:10]
        if code == "P" and sens == "A":
            ach.append([c, soc[c][0], jour, dt, qui, nom, role, titre, round(n), round(px, 4),
                        round(flt(txt(tr, "postTransactionAmounts/sharesOwnedFollowingTransaction/value"))),
                        (txt(tr, "ownershipNature/directOrIndirectOwnership/value") or "D")[:1], plan, acc])
        elif code == "S" and sens == "D":
            cp[(dt or jour)[:7]] = cp.get((dt or jour)[:7], 0) + n * px
    return ach, [[c, soc[c][0], jour, m, qui, role, round(v), plan] for m, v in cp.items()]


def jours(dos, soc, depuis):
    pe = os.path.join(dos, "jours.json")
    fait = set(json.load(open(pe))) if os.path.exists(pe) else set()
    ciks = {int(c) for c in soc}
    d0 = datetime.date.fromisoformat(depuis)
    auj = datetime.date.today()
    idx = {}
    for y, q in sorted({(d.year, (d.month - 1) // 3 + 1) for d in (d0 + datetime.timedelta(days=k) for k in range((auj - d0).days))}):
        b = get(f"https://www.sec.gov/Archives/edgar/full-index/{y}/QTR{q}/form.idx")
        corps = False
        for l in (b or b"").decode("latin-1").splitlines():
            if not corps:
                corps = l.startswith("-----"); continue
            p = l.split()
            if len(p) < 5 or p[0] not in ("4", "4/A"):
                continue
            try:
                if int(p[-3]) in ciks:
                    idx.setdefault(p[-2], set()).add(p[-1])
            except ValueError:
                pass
    print("index récent :", len(idx), "jours,", sum(map(len, idx.values())), "formulaires", flush=True)
    with ThreadPoolExecutor(8) as pool:
        for j in sorted(idx):
            if j in fait or j < depuis:
                continue
            res = [r for r in pool.map(lambda ch: lire(ch, j, soc), sorted(idx[j])) if r]
            ach, cp = [a for r in res for a in r[0]], [a for r in res for a in r[1]]
            for p, L in (("ach_", ach), ("cp_", cp)):
                with gzip.open(os.path.join(dos, f"{p}j{j}.tsv.gz"), "wt") as f:
                    csv.writer(f, delimiter="\t").writerows(L)
            fait.add(j); json.dump(sorted(fait), open(pe, "w"))
            print(f"  {j} : {len(idx[j])} formulaires lus {len(res)}, {len(ach)} achats", flush=True)


def main(dos, sortie):
    if not R.CONTACT:
        raise SystemExit("SEC_CONTACT absent")
    os.makedirs(dos, exist_ok=True); os.makedirs(sortie, exist_ok=True)
    soc = R.societes(dos)
    fait = trimestres(dos, soc)
    der = max(v["fin"] for v in fait.values())
    json.dump(fait, open(os.path.join(sortie, "survie.json"), "w"))
    tick = {l.strip() for l in open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "retro_univers.txt")) if l.strip()}
    tick &= {v[0] for v in soc.values()}
    # les cours et les formulaires récents viennent de deux serveurs différents : en parallèle
    with ThreadPoolExecutor(1) as p:
        fj = p.submit(jours, dos, soc, (datetime.date.fromisoformat(der) + datetime.timedelta(days=1)).isoformat())
        for f in os.listdir(dos):
            if f.startswith("ach_") and "_j" not in f:
                with gzip.open(os.path.join(dos, f), "rt") as fh:
                    tick |= {r[1] for r in csv.reader(fh, delimiter="\t") if r[2] >= "2009-06-01"}
        tickers = R.INDICES + sorted(tick - set(R.INDICES))
        ok = R.cours(dos, tickers)
        fj.result()
    if not ok:
        print("COLLECTE_INCOMPLETE", flush=True); return
    R.paquet(dos, sortie, tickers)
    n = 0
    with gzip.open(os.path.join(sortie, "ces_pers.tsv.gz"), "wt") as out:
        for f in sorted(os.listdir(dos)):
            if f.startswith("cp_"):
                with gzip.open(os.path.join(dos, f), "rt") as fh:
                    for l in fh:
                        out.write(l); n += 1
    print("cessions par personne", n, "lignes\nCOLLECTE_COMPLETE", flush=True)


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2])
