#!/usr/bin/env python3
"""Note en étoiles : calcul des critères et test à l'aveugle (règles : REGLES.md).

  python3 scripts/etoiles/calcul.py comptes|panneau DONNEES TRAVAIL   comptes connus à chaque dépôt, puis cours mensuels
"""
import json, os, sys

import numpy as np
import polars as pl

DEBUT, FIN = 201006, 202611          # premiers comptes lisibles, dernier mois complet
REV = ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet", "RevenueFromContractWithCustomerIncludingAssessedTax",
       "RevenuesNetOfInterestExpense", "SalesRevenueGoodsNet", "SalesRevenueServicesNet", "InterestAndDividendIncomeOperating"]
FLUX = {
    "ca": REV,
    "rn": ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
    "ro": ["OperatingIncomeLoss"],
    "mb": ["GrossProfit"],
    "cv": ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"],
    "cfo": ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
    "capex": ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
}
STOCK = {
    "act": ["Assets"], "pas": ["Liabilities"], "pasTot": ["LiabilitiesAndStockholdersEquity"],
    "cap": ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
}
NBA = ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfSharesOutstandingBasic", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted"]


def mois_liste(a, b):
    L, m = [], a
    while m <= b:
        L.append(m)
        m = m + 1 if m % 100 < 12 else m + 89
    return L


MOIS = mois_liste(200701, FIN)
IM = {m: i for i, m in enumerate(MOIS)}


def jour(d):
    """AAAAMMJJ (colonne) en date"""
    return pl.col(d).cast(pl.String).str.to_date("%Y%m%d", strict=False)


def comptes(don):
    """Pour chaque société et chaque dépôt : flux des 12 derniers mois et bilan, tels que connus au jour du dépôt."""
    F = [os.path.join(don, f) for f in sorted(os.listdir(don)) if f.startswith("valeurs_")]
    V = pl.concat([pl.read_parquet(f).with_columns(pl.col("tag").cast(pl.String), pl.col("uom").cast(pl.String)) for f in F])
    V = V.filter(pl.col("form").str.starts_with("10-") & pl.col("cik").is_in(cotes(don)))
    V = V.with_columns(jour("ddate").alias("fd"), jour("filed").alias("dep")).filter(pl.col("fd").is_not_null() & (pl.col("fd") <= pl.col("dep")))
    out = {}
    prio = lambda L: pl.col("tag").replace_strict({t: i for i, t in enumerate(L)}, default=99, return_dtype=pl.Int32)
    dep = V.select("cik", "dep").unique().sort("cik", "dep")
    T = dep
    # ---- flux : 12 mois = annuel, sinon annuel précédent + cumul en cours - cumul de l'an dernier, sinon 4 trimestres
    import multiprocessing as mp
    taches = []
    for nom, tags in FLUX.items():
        X = (V.filter(pl.col("tag").is_in(tags) & (pl.col("uom") == "USD") & (pl.col("qtrs") > 0))
             .with_columns(prio(tags).alias("p")).sort("p", "dep")
             .select("cik", "p", "dep", "fd", "qtrs", "value"))
        taches.append((X, nom))
    with mp.get_context("spawn").Pool(4) as pool:
        for R in pool.starmap(flux12, taches, chunksize=1):
            T = T.join(R, on=["cik", "dep"], how="left")
    for nom, tags in STOCK.items():
        X = (V.filter(pl.col("tag").is_in(tags) & (pl.col("uom") == "USD") & (pl.col("qtrs") == 0)).with_columns(prio(tags).alias("p"))
             .sort("cik", "dep", "fd", "p", descending=[False, False, True, False])
             .group_by("cik", "dep", maintain_order=True).agg(pl.col("value").first().alias(nom), pl.col("fd").first().alias(nom + "_f")))
        T = T.join(X, on=["cik", "dep"], how="left")
    X = (V.filter(pl.col("tag").is_in(NBA) & (pl.col("uom") == "shares") & (pl.col("value") > 1000)).with_columns(prio(NBA).alias("p"))
         .sort("cik", "dep", "fd", "p", "qtrs", descending=[False, False, True, False, False])
         .group_by("cik", "dep", maintain_order=True).agg(pl.col("value").first().alias("nb"), pl.col("fd").first().alias("nb_f")))
    T = T.join(X, on=["cik", "dep"], how="left")
    # secours : actions en circulation de la page de garde
    X = (V.filter(pl.col("tag").is_in(["EntityCommonStockSharesOutstanding", "CommonStockSharesOutstanding"]) & (pl.col("value") > 1000))
         .sort("cik", "dep", "tag", "fd", descending=[False, False, True, True]).group_by("cik", "dep", maintain_order=True).agg(pl.col("value").first().alias("nbg")))
    T = T.join(X, on=["cik", "dep"], how="left")
    return T.join(dividendes(V), on=["cik", "dep"], how="left").sort("cik", "dep")


def cotes(don):
    a = pl.read_parquet(os.path.join(don, "symboles.parquet"))["ISSUERCIK"].cast(pl.Int32, strict=False).drop_nulls().unique().to_list()
    return sorted(set(a) | {x[0] for x in json.load(open(os.path.join(don, "cotees.json")))["data"]})


def flux12(X, nom):
    """Valeur 12 mois connue à chaque dépôt et même valeur un an plus tôt (telle que connue alors)."""
    res_c, res_d, res_v, res_f = [], [], [], []
    for (cik,), g in X.partition_by("cik", as_dict=True).items():
        L = sorted(zip(g["dep"].to_list(), g["p"].to_list(), g["fd"].to_list(), g["qtrs"].to_list(), g["value"].to_list()), key=lambda r: (r[0], -r[1]))
        tous, pt = {}, {}
        con = {}          # (balise, fin, trimestres) -> valeur la plus récente connue
        i, n = 0, len(L)
        while i < n:
            d = L[i][0]; fins = {}
            while i < n and L[i][0] == d:
                _, p, f, q, v = L[i]
                k = f.toordinal()
                con[(p, k, q)] = v
                if p <= pt.get((k, q), 99):
                    pt[(k, q)] = p; tous[(0, k, q)] = v
                fins.setdefault(p, []).append((f.toordinal(), q)); i += 1
            mieux = None
            for p in sorted(fins):
                fm = max(f for f, _ in fins[p])
                Qf = {q for f, q in fins[p] if f == fm}
                v = ttm(con, p, fm, Qf)
                if v is None:                       # changement de balise en cours de route : toutes balises confondues
                    v = ttm(tous, 0, fm, Qf)
                if v is not None and (mieux is None or fm > mieux[1] + 20):
                    mieux = (v, fm)
            if mieux:
                res_c.append(cik); res_d.append(d); res_v.append(mieux[0]); res_f.append(mieux[1])
    import datetime
    return pl.DataFrame({"cik": pl.Series(res_c, dtype=pl.Int32), "dep": pl.Series(res_d, dtype=pl.Date), nom: pl.Series(res_v, dtype=pl.Float64),
                         nom + "_f": pl.Series([datetime.date.fromordinal(x) for x in res_f], dtype=pl.Date)})


def cherche(con, p, f, q, tol=12):
    for k in range(tol + 1):
        for s in ((0,) if k == 0 else (k, -k)):
            v = con.get((p, f + s, q))
            if v is not None:
                return v, f + s
    return None, None


def ttm(con, p, f, Q):
    v, _ = cherche(con, p, f, 4, 0)
    if v is not None:
        return v
    for q in (3, 2, 1):
        if q not in Q:
            continue
        cum = con.get((p, f, q)); prev, _ = cherche(con, p, f - 365, q)
        # exercice clos juste avant le cumul : fin = f - q trimestres
        an, _ = cherche(con, p, f - round(91.3 * q), 4)
        if cum is not None and prev is not None and an is not None:
            return an + cum - prev
    s, ff = 0.0, f
    for _ in range(4):
        x, g = cherche(con, p, ff, 1, 12)
        if x is None:
            return None
        s += x; ff = g - 91
    return s


# ------------------------------------------------------------------ cours
def symboles(don):
    S = pl.read_parquet(os.path.join(don, "symboles.parquet"))
    S = S.with_columns(pl.col("ISSUERCIK").cast(pl.Int32, strict=False).alias("cik"), pl.col("ISSUERTRADINGSYMBOL").str.to_uppercase().alias("b"))
    S = S.with_columns(pl.col("b").str.extract(r"([A-Z]{1,5}(?:[.\-/ ][AB])?)\s*$", 1).str.replace_all(r"[^A-Z]", "").alias("sym"),
                       (pl.col("trim").str.slice(0, 4).cast(pl.Int32) * 4 + pl.col("trim").str.slice(5, 1).cast(pl.Int32) - 1).alias("t4"))
    S = S.filter(pl.col("sym").is_not_null() & (pl.col("sym").str.len_chars() > 0) & ~pl.col("sym").is_in(["NONE", "NA", "N", "NYSE", "OB"]))
    # symbole le plus déclaré du trimestre
    return S.group_by("cik", "t4", "sym").agg(pl.col("n").sum()).sort("cik", "t4", "n", "sym", descending=[False, False, True, False]).group_by("cik", "t4", maintain_order=True).agg(pl.col("sym").first())


DIV = [1.5, 2, 3, 4, 5, 6, 7, 8, 10, 12, 15, 20, 25, 30, 40, 50, 60, 75, 80, 100]


def panneau(don, trav):
    os.makedirs(trav, exist_ok=True)
    C = pl.read_parquet(os.path.join(trav, "comptes.parquet"))
    nM = len(MOIS)
    F = pl.read_parquet(os.path.join(don, "ftd.parquet")).filter(pl.col("mois") >= MOIS[0]).sort("date")
    # dernier cours du mois, par symbole et par CUSIP
    fs = F.group_by("sym", "mois", maintain_order=True).agg(pl.col("px").last().cast(pl.Float64), pl.col("cusip").last(), pl.col("date").last())
    fc = F.group_by("cusip", "mois", maintain_order=True).agg(pl.col("px").last().cast(pl.Float64), pl.col("sym").last(), pl.col("date").last())
    parS, parC = {}, {}
    for s, m, p, c, d in fs.iter_rows():
        parS.setdefault(s, {})[IM[m]] = (p, c, d) if m in IM else None
    for c, m, p, s, d in fc.iter_rows():
        parC.setdefault(c, {})[IM[m]] = (p, s, d) if m in IM else None
    Y = pl.read_parquet(os.path.join(don, "yahoo.parquet")).filter(pl.col("c") > 0).with_columns((pl.col("date") // 100).alias("mois")).filter(pl.col("mois") <= FIN)
    yh = {t: g for (t,), g in Y.partition_by("t", as_dict=True).items()}
    cot = {}
    for cik, nom, t, ex in json.load(open(os.path.join(don, "cotees.json")))["data"]:
        if t and t.upper() in yh:
            cot.setdefault(cik, []).append(t.upper())
    SY = {c: dict(zip(g["t4"], g["sym"])) for (c,), g in symboles(don).partition_by("cik", as_dict=True).items()}
    D = pl.read_parquet(os.path.join(don, "depots.parquet"))
    D = D.filter(pl.col("form").str.starts_with("10-")).with_columns(pl.col("cik").cast(pl.Int32)).sort("filed").group_by("cik").agg(pl.col("name").last(), pl.col("sic").drop_nulls().last(), pl.col("form").n_unique())
    meta = {r[0]: (r[1], r[2]) for r in D.iter_rows()}
    NB = {c: g for (c,), g in C.select("cik", "dep", "nb", "nb_f", "nbg", "dv").partition_by("cik", as_dict=True).items()}
    ciks = sorted(c for c in NB if c in SY or c in cot)
    N = len(ciks)
    RAW = np.full((N, nM), np.nan); RET = np.full((N, nM), np.nan); SRC = np.zeros(N, np.int8); FCT = np.ones((N, nM)); DVOL = np.full((N, nM), np.nan)
    FTDR = np.full((N, nM), np.nan)          # rendement FTD, pour contrôle, même pour les sociétés suivies par Yahoo
    tick = [""] * N
    for k, c in enumerate(ciks):
        sy = dict(SY.get(c, {}))
        # suivi FTD : symbole déclaré le plus proche dans le temps, puis CUSIP
        q = sorted(sy)
        if c in cot:
            principal = next((t for t in cot[c]), None)
        else:
            # ancien numéro SEC d'une société toujours cotée (changement de siège) : essayer son dernier symbole
            principal = next((t for t in ([sy[q[-1]]] if q else []) if t in yh), None)
        px = [None] * nM; cus = None
        for i, m in enumerate(MOIS):
            t4 = (m // 100) * 4 + (m % 100 - 1) // 3
            s = None
            if q:
                av = [x for x in q if x <= t4]
                if av and t4 - av[-1] <= 8:
                    s = sy[av[-1]]
                elif q[0] > t4 and q[0] - t4 <= 6:
                    s = sy[q[0]]
            x = parS.get(s, {}).get(i) if s else None
            if x is None and principal and (not q or t4 > q[-1]):
                x = parS.get(principal.replace("-", ""), {}).get(i)
            if x is None and cus is not None:
                y = parC.get(cus, {}).get(i)
                if y is not None:
                    x = (y[0], cus, y[2])
            if x is not None:
                px[i] = x[0]; cus = x[1]
        P = np.array([np.nan if v is None else v for v in px])
        # divisions : saut du cours brut proche d'un rapport simple, confirmé par le nombre d'actions déclaré
        g = NB[c]
        nbs = [(d.year * 100 + d.month, n) for d, n in zip(g["dep"], g["nb"]) if n]
        nbs2 = [(d.year * 100 + d.month, n) for d, n in zip(g["dep"], g["nbg"]) if n]
        fct = np.ones(nM); idx = np.where(np.isfinite(P))[0]
        yok = False
        if principal:
            y = yh[principal]; yc = np.full(nM, np.nan); ya = yc.copy()
            ii = [IM[m] for m in y["mois"]]; yc[ii] = y["c"].to_numpy(); ya[ii] = y["a"].to_numpy(); DVOL[k, ii] = y["dv"].to_numpy()
            both = np.isfinite(P) & np.isfinite(yc)
            # rapport brut / ajusté des divisions : constant sauf divisions
            rap = P / yc
            if both.sum() >= 6 and np.mean(np.abs(np.diff(np.log(rap[both]))) < 0.15) > (0.8 if c in cot else 0.9):
                yok = True
            elif c in cot and not np.isfinite(P).any():
                yok = True; rap = np.ones(nM)
        if yok:
            SRC[k] = 1; tick[k] = principal
            j = np.where(np.isfinite(rap))[0]
            base = np.interp(np.arange(nM), j, np.arange(len(j))).round().astype(int) if len(j) else None
            # médiane glissante de 3 pour lisser le décalage de jour, puis cours brut = Yahoo x rapport
            med = np.array([np.median(rap[j[max(0, a - 1):a + 2]]) for a in range(len(j))]) if len(j) else np.ones(1)
            rr = med[base] if len(j) else np.ones(nM)
            RAW[k] = np.where(np.isfinite(yc), yc * rr, np.nan)
            RET[k, 1:] = ya[1:] / ya[:-1] - 1
            fct = rr                                   # facteur cumulé : nb à la date s -> nb à la date t : x rr[s] / rr[t]
            FCT[k] = fct
        elif len(idx):
            SRC[k] = 2; tick[k] = next(iter([sy[q[-1]]]), "") if q else (principal or "")
            cum = 1.0
            for a, b in zip(idx[:-1], idx[1:]):
                r = P[b] / P[a]; sp = 1.0
                for n in DIV:
                    for f in (n, 1 / n):              # f = nouvelles actions pour une ancienne
                        e = abs(np.log(r * f))
                        if e < max(0.12, 0.3 * abs(np.log(f))):
                            # le compte d'avant est parfois déjà retraité de la division : on regarde 5 dépôts de chaque côté.
                            # Saut de cours net : confirmation large. Saut moins net (vraie hausse ou baisse en plus) : confirmation serrée.
                            for S in (nbs, nbs2):
                                av = [x for m, x in S if m <= MOIS[a]][-5 if e < 0.12 else -2:]; ap = [x for m, x in S if m >= MOIS[b]][:3 if e < 0.12 else 2]
                                if any(abs(np.log(v / u / f)) < (0.12 if e < 0.12 else 0.04) for u in av for v in ap) and (sp == 1 or e < abs(np.log(r * sp))):
                                    sp = f
                cum /= sp
                fct[b:] = cum
                ret = r * sp - 1
                if ret > 3:                          # triplement et plus en un mois sans division reconnue : regroupement non déclaré, neutralisé
                    ret = 0.0
                if b - a <= 3:
                    RET[k, b] = ret; RET[k, a + 1:b] = 0.0
            dv = [(d.year * 100 + d.month, x) for d, x in zip(g["dep"], g["dv"]) if x is not None and x > 0]
            FCT[k] = fct; RAW[k] = P
            for i in range(1, nM):
                z = [x for m, x in dv if m <= MOIS[i]][-1:]
                if z and np.isfinite(RET[k, i]) and np.isfinite(P[i - 1]) and z[0] / P[i - 1] < 0.02:
                    RET[k, i] += z[0] / P[i - 1]
        if len(idx) > 1:
            a = np.where(np.diff(idx) == 1)[0]
            FTDR[k, idx[a + 1]] = (P[idx[a + 1]] / fct[idx[a + 1]]) / (P[idx[a]] / fct[idx[a]]) - 1 if yok else np.nan
    np.savez_compressed(os.path.join(trav, "cours.npz"), ciks=np.array(ciks), raw=RAW, ret=RET, src=SRC, fct=FCT, ftdr=FTDR, dvol=DVOL,
                        tick=np.array(tick), nom=np.array([meta.get(c, ("", ""))[0] or "" for c in ciks]), sic=np.array([int(meta.get(c, ("", "0"))[1] or 0) for c in ciks]))
    I = {}
    for t in ("SPY", "QQQ", "RSP", "IWM", "^VIX", "HYG", "IEF"):
        a = np.full(nM, np.nan); y = yh[t]; a[[IM[m] for m in y["mois"]]] = y["a"].to_numpy(); I[t.strip("^")] = a
    np.savez(os.path.join(trav, "indices.npz"), **I)
    print("sociétés", N, "Yahoo", (SRC == 1).sum(), "FTD", (SRC == 2).sum(), "sans cours", (SRC == 0).sum())


def dividendes(V):
    X = V.filter(pl.col("tag").is_in(["CommonStockDividendsPerShareDeclared", "CommonStockDividendsPerShareCashPaid"]) & pl.col("qtrs").is_in([1, 4]))
    return (X.with_columns((pl.col("value") / (pl.col("qtrs") * 3)).alias("dv")).sort("cik", "dep", "fd", "qtrs", descending=[False, False, True, False])
            .group_by("cik", "dep", maintain_order=True).agg(pl.col("dv").first()))


if __name__ == "__main__":
    quoi, don, trav = sys.argv[1:4]
    os.makedirs(trav, exist_ok=True)
    if quoi == "comptes":
        T = comptes(don); T.write_parquet(os.path.join(trav, "comptes.parquet")); print(T.shape, T.null_count())
    elif quoi == "panneau":
        panneau(don, trav)
