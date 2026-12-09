#!/usr/bin/env python3
"""Modele C : achats d'inities « opportunistes », panier egal revu chaque fin de mois, titres gardes 63 seances.
Regles fixees avant le test (doc « Battre le marche : ce qui tient vraiment », 8 dec. 2026) :
- achat sur le marche (formulaire 4, code P) retenu seulement si le meme initie n'a depose aucun achat
  au meme mois calendaire pendant aucune des 3 annees precedentes (dates de depot) ;
- fin de mois M : panier = titres ayant au moins un achat retenu depose dans les 63 dernieres seances ;
  poids egal, garde jusqu'a la fin du mois suivant ; frais 0,2 % sur la part achetee + 0,2 % sur la part cedee ;
- reference : panier egal de tout l'univers (memes titres vivants) ;
- reussite si ecart mensuel net > 0 avec t > 2 sur 2019 a la fin, ET ecart positif depuis le 1er avril 2026.
  python3 scripts/modele_c.py avant DOSSIER   (SEC 2015 a 2017, historique des inities)
  python3 scripts/modele_c.py calcul DOSSIER
"""
import csv, datetime, io, json, math, os, sys, time, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import retro

def avant(dos):
    univ = set(l.strip() for l in open(os.path.join(retro.ICI, "retro_univers.txt")) if l.strip())
    faits = []
    for y in (2015, 2016, 2017):
        for q in (1, 2, 3, 4):
            b = retro.get(f"https://www.sec.gov/files/structureddata/data/insider-transactions-data-sets/{y}q{q}_form345.zip")
            time.sleep(0.5)
            if not b:
                print("pas de fichier", y, q); continue
            z = zipfile.ZipFile(io.BytesIO(b)); nom = {n.split("/")[-1].upper(): n for n in z.namelist()}
            tsv = lambda n: csv.DictReader(io.TextIOWrapper(z.open(nom[n]), encoding="utf-8", errors="replace"), delimiter="\t")
            sub = {}
            for r in tsv("SUBMISSION.TSV"):
                s = (r.get("ISSUERTRADINGSYMBOL") or "").strip().upper()
                if s in univ and r.get("DOCUMENT_TYPE", "").startswith("4"):
                    try: sub[r["ACCESSION_NUMBER"]] = [s, datetime.datetime.strptime(r["FILING_DATE"], "%d-%b-%Y").date().isoformat()]
                    except Exception: pass
            own = {}
            for r in tsv("REPORTINGOWNER.TSV"):
                if r["ACCESSION_NUMBER"] in sub: own.setdefault(r["ACCESSION_NUMBER"], r.get("RPTOWNERCIK", ""))
            for r in tsv("NONDERIV_TRANS.TSV"):
                a = r["ACCESSION_NUMBER"]
                if a in sub and r.get("TRANS_CODE") == "P" and r.get("TRANS_ACQUIRED_DISP_CD", "A") == "A":
                    faits.append([sub[a][0], sub[a][1], own.get(a, a), 0])
            print("avant", y, q, len(faits), flush=True)
    json.dump(faits, open(os.path.join(dos, "inities_avant.json"), "w"))

def calcul(dos):
    import numpy as np
    Q = json.load(open(os.path.join(dos, "cours", "QQQ.json")))
    dates = [r[0] for r in Q]; D = len(dates); di = {d: i for i, d in enumerate(dates)}
    qc = np.array([r[2] for r in Q])
    univ = [l.strip() for l in open(os.path.join(retro.ICI, "retro_univers.txt")) if l.strip()]
    T, C = [], []
    for t in univ:
        p = os.path.join(dos, "cours", t + ".json")
        if not os.path.exists(p): continue
        c = np.full(D, np.nan)
        for d, a, b, w in json.load(open(p)):
            if d in di: c[di[d]] = b
        if np.isfinite(c).sum() < 260: continue
        T.append(t); C.append(c)
    C = np.array(C); N = len(T); ti = {t: k for k, t in enumerate(T)}
    R = np.full((N, D), np.nan); R[:, 1:] = C[:, 1:] / C[:, :-1] - 1
    R[~np.isfinite(R)] = np.nan; R[np.abs(R) > 1.5] = np.nan  # sauts aberrants ecartes
    ins = json.load(open(os.path.join(dos, "inities.json")))["faits"]
    av = json.load(open(os.path.join(dos, "inities_avant.json")))
    mois_par = {}
    for s, d, o, v in av + ins:
        mois_par.setdefault(o, set()).add(d[:7])
    def oppo(o, d):
        y, m = int(d[:4]), d[5:7]
        return not any(f"{y - k}-{m}" in mois_par.get(o, ()) for k in (1, 2, 3))
    ret_all = {}; ret_op = {}
    for s, d, o, v in ins:
        if s not in ti: continue
        ret_all.setdefault(s, set()).add(d)
        if oppo(o, d): ret_op.setdefault(s, set()).add(d)
    n_all = sum(len(x) for x in ret_all.values()); n_op = sum(len(x) for x in ret_op.values())
    fins = [i for i in range(D - 1) if dates[i][:7] != dates[i + 1][:7]] + [D - 1]
    def simule(ret):
        lignes, prec = [], set()
        for a, b in zip(fins[:-1], fins[1:]):
            if dates[a] < "2018-12-31": continue
            lim = dates[max(0, a - 62)]
            pan = {ti[s] for s, ds in ret.items() if any(lim <= d <= dates[a] for d in ds) and np.isfinite(C[ti[s], a])}
            vivant = np.isfinite(C[:, a])
            rb = np.nanmean(np.prod(1 + np.nan_to_num(R[vivant, a + 1:b + 1]), axis=1) - 1)
            if pan:
                k = sorted(pan)
                rp = float(np.mean(np.prod(1 + np.nan_to_num(R[k, a + 1:b + 1]), axis=1) - 1))
                ach = len(pan - prec) / len(pan); ced = len(prec - pan) / len(prec) if prec else 0
                rp -= 0.002 * (ach + ced)
            else:
                rp = rb  # panier vide : rien d'autre que la reference
            lignes.append((dates[b][:7], rp, float(rb), len(pan))); prec = pan
        return lignes
    def bilan(L):
        if len(L) < 3: return {"mois": len(L)}
        d = np.array([x[1] - x[2] for x in L]); p = np.array([x[1] for x in L]); r = np.array([x[2] for x in L])
        an = len(L) / 12
        return {"mois": len(L), "C_annuel": round((np.prod(1 + p) ** (1 / an) - 1) * 100, 1),
                "univers_annuel": round((np.prod(1 + r) ** (1 / an) - 1) * 100, 1),
                "ecart_moyen_an_pts": round(d.mean() * 12 * 100, 2), "t": round(d.mean() / (d.std(ddof=1) / math.sqrt(len(d))), 2),
                "titres_moyens": round(float(np.mean([x[3] for x in L])), 1)}
    out = {"fin_cours": dates[-1], "titres": N, "achats_tous": n_all, "achats_opportunistes": n_op}
    for nom, ret in (("C_opportunistes", ret_op), ("comparaison_tous_achats", ret_all)):
        L = simule(ret)
        out[nom] = {"2019-fin": bilan(L), "2019-2026T1": bilan([x for x in L if x[0] <= "2026-03"]),
                    "depuis_avr_2026": bilan([x for x in L if x[0] >= "2026-04"]),
                    "mois_hors_echantillon": [[x[0], round(x[1] * 100, 2), round(x[2] * 100, 2)] for x in L if x[0] >= "2026-04"]}
    print("MODELEC_DEBUT"); print(json.dumps(out, indent=1)); print("MODELEC_FIN")

if __name__ == "__main__":
    {"avant": avant, "calcul": calcul}[sys.argv[1]](sys.argv[2])
