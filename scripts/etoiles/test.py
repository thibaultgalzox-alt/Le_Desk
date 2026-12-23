#!/usr/bin/env python3
"""Test à l'aveugle de la note en étoiles (règles figées dans REGLES.md).

  python3 scripts/etoiles/test.py TRAVAIL            développement seulement (rendements jusqu'à décembre 2019)
  python3 scripts/etoiles/test.py TRAVAIL --ouvrir   ouvre la période finale (une seule fois, code gelé)
"""
import json, os, sys

import numpy as np
import polars as pl

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from calcul import MOIS, IM
from mesure_commune import REF, nw_t

DEB_COHORTE, FIN_DEV, FIN_TOUT = 201206, 201912, 202611
NUNIV = 1500
CHAMPS = ["ca", "rn", "ro", "mb", "cv", "cfo", "capex", "act", "pas", "cap", "nb", "nbg"]
POIDS = {3: [10, 20, 0, 40, 20, 10], 12: [25, 25, 15, 20, 5, 10], 36: [30, 35, 25, 0, 0, 10]}
PILIERS = ["valeur", "qualite", "discipline", "dynamique", "progres", "risque"]


def secteur(sic):
    """12 groupes de Ken French, à partir du code SIC"""
    s = np.asarray(sic); o = np.full(len(s), 11)
    def r(k, *P):
        for a, b in P:
            o[(s >= a) & (s <= b)] = k
    r(0, (100, 999), (2000, 2399), (2700, 2749), (2770, 2799), (3100, 3199), (3940, 3989))
    r(1, (2500, 2519), (2590, 2599), (3630, 3659), (3710, 3711), (3714, 3714), (3716, 3716), (3750, 3751), (3792, 3792), (3900, 3939), (3990, 3999))
    r(2, (2520, 2589), (2600, 2699), (2750, 2769), (3000, 3099), (3200, 3569), (3580, 3629), (3700, 3709), (3712, 3713), (3715, 3715), (3717, 3749), (3752, 3791), (3793, 3799), (3830, 3839), (3860, 3899))
    r(3, (1200, 1399), (2900, 2999)); r(4, (2800, 2829), (2840, 2899))
    r(5, (3570, 3579), (3660, 3692), (3694, 3699), (3810, 3829), (7370, 7379)); r(6, (4800, 4899)); r(7, (4900, 4949))
    r(8, (5000, 5999), (7200, 7299), (7600, 7699)); r(9, (2830, 2839), (3693, 3693), (3840, 3859), (8000, 8099)); r(10, (6000, 6999))
    return o


def rang(x, g=None):
    """rang de 0 à 1 (dans chaque groupe g d'au moins 10 valeurs, sinon rang général)"""
    out = np.full(len(x), np.nan); ok = np.isfinite(x)
    def rg(idx):
        o = np.argsort(np.argsort(x[idx], kind="stable"), kind="stable"); return (o + 0.5) / len(idx)
    I = np.where(ok)[0]
    if len(I) < 10:
        return out
    out[I] = rg(I)
    if g is not None:
        for k in np.unique(g[I]):
            J = I[g[I] == k]
            if len(J) >= 10:
                out[J] = rg(J)
    return out


def moy(L):
    A = np.vstack(L); n = np.isfinite(A).sum(0)
    return np.where(n > 0, np.nansum(A, 0) / np.maximum(n, 1), np.nan)


def pond(P, w, mini):
    """moyenne pondérée des piliers disponibles"""
    w = np.array(w, float)[:, None]; ok = np.isfinite(P) & (w != 0)
    n = np.isfinite(P).sum(0); sw = (ok * w).sum(0)
    return np.where((n >= mini) & (sw > 0), np.nansum(np.where(ok, P, 0) * w, 0) / np.where(sw > 0, sw, 1), np.nan)


def charger(trav):
    z = dict(np.load(os.path.join(trav, "cours.npz"))); I = dict(np.load(os.path.join(trav, "indices.npz")))
    ciks = z["ciks"]; pos = {c: k for k, c in enumerate(ciks)}; N, M = z["raw"].shape
    C = pl.read_parquet(os.path.join(trav, "comptes.parquet")).filter(pl.col("cik").is_in(ciks.tolist())).with_columns(
        (pl.col("dep").dt.year() * 100 + pl.col("dep").dt.month()).alias("md"), (pl.col("dep").dt.month_end() == pl.col("dep")).alias("dernier"))
    X = {c: np.full((N, M), np.nan) for c in CHAMPS}
    for c in CHAMPS:
        s = C.filter(pl.col(c).is_not_null())
        dep = s["dep"].to_list()
        fr = s[c + "_f"].to_list() if c + "_f" in s.columns else [None] * len(dep)
        for ck, d, md, dern, v, f in zip(s["cik"], dep, s["md"], s["dernier"], s[c], fr):
            if f is not None and (d - f).days > 200:
                continue
            i = IM.get(md)
            if i is None:
                continue
            i += bool(dern)                      # déposé le dernier jour du mois : connu le mois suivant
            if c in ("nb", "nbg"):
                v = v * z["fct"][pos[ck], min(IM[md], M - 1)]     # base commune des divisions
            X[c][pos[ck], i:min(M, i + 7)] = v   # valable environ 200 jours, écrasé par le dépôt suivant
    return z, I, X


def trimestre_precedent(A, k):
    B = np.full_like(A, np.nan); B[:, k:] = A[:, :-k]; return B


def criteres(z, I, X):
    """Piliers, juges, drapeaux et étoiles pour chaque société et chaque mois : n'utilise que le passé."""
    N, M = z["raw"].shape; raw, ret, fct = z["raw"], z["ret"], z["fct"]
    sec = secteur(z["sic"])
    adj = raw / fct                                # cours sur base commune des divisions
    nb, nbg = X["nb"], X["nbg"]
    with np.errstate(all="ignore"):
        q = nb / nbg
        nb = np.where(np.isfinite(nb), np.where((q > 100) | (q < 0.01), np.fmin(nb, nbg), nb), nbg)
        # nombre d'actions aberrant (erreur d'unité dans le dépôt) : comparé à la médiane des deux années précédentes
        med = np.full((N, M), np.nan)
        for t in range(6, M):
            med[:, t] = np.nanmedian(nb[:, max(0, t - 24):t], 1)
        f = nb / med; faux = np.isfinite(f) & ((f > 8) | (f < 1 / 8)); g = nbg / med
        nb = np.where(faux, np.where((g < 8) & (g > 1 / 8), nbg, med), nb)
        capi = adj * nb
        capi[(capi > 5e12 * 2) | (capi < 1e6)] = np.nan
        gros = np.fmax(np.fmax(X["act"], X["ca"]), 1e6)
        capi[(capi > 1000 * gros) | ((capi > 2e10) & (capi > 100 * gros))] = np.nan      # erreur d'unité manifeste
        R1 = np.where(np.isfinite(ret), 1 + ret, np.nan)
        L = np.log(np.clip(R1, 1e-3, None)); L0 = np.nan_to_num(L); ok = np.isfinite(L)
        cs = np.cumsum(L0, 1); cn = np.cumsum(ok, 1)
        idx = np.cumsum(L0, 1)                                                        # cours total, en log
        def som(a, b):                                                               # somme des mois t-b+1 .. t-a
            S = np.full((N, M), np.nan); K = np.zeros((N, M))
            S[:, b:] = cs[:, b - a:M - a] - cs[:, :M - b]; K[:, b:] = cn[:, b - a:M - a] - cn[:, :M - b]
            return S, K
        s, k = som(1, 12); mom = np.where(k >= 10, s, np.nan)
        s6, k6 = som(0, 6); r6 = np.where(k6 >= 5, s6, np.nan)
        W = np.stack([np.where(np.arange(M) >= j, np.roll(np.where(ok, idx, np.nan), j, 1), np.nan) for j in range(13)])
        mm10 = np.where(np.isfinite(W[:10]).sum(0) >= 8, idx - np.log(np.nanmean(np.exp(W[:10]), 0)), np.nan)
        haut = np.where(np.isfinite(W).sum(0) >= 10, idx - np.nanmax(W, 0), np.nan)
        rr = np.where(ok, np.clip(ret, -1, 1), 0); c1 = np.cumsum(rr, 1); c2 = np.cumsum(rr ** 2, 1); vol = np.full((N, M), np.nan)
        for t in range(12, M):
            a = max(0, t - 24); n = cn[:, t] - cn[:, a]; m1 = (c1[:, t] - c1[:, a]) / n; vol[:, t] = np.where(n >= 12, np.sqrt((c2[:, t] - c2[:, a]) / n - m1 ** 2), np.nan)
        vol[vol < 0.002] = np.nan
        act = np.where(X["act"] > 0, X["act"], np.nan); act1 = trimestre_precedent(act, 12)
        pas = np.where(np.isfinite(X["pas"]), X["pas"], act - X["cap"])
        mb = np.where(np.isfinite(X["mb"]), X["mb"], X["ca"] - X["cv"]); ro = np.where(np.isfinite(X["ro"]), X["ro"], X["rn"])
        fcf = X["cfo"] - np.nan_to_num(X["capex"])
        B = {"valeur": [X["rn"] / capi, fcf / capi, X["ca"] / capi, X["cap"] / capi],
             "qualite": [ro / act, mb / act, (X["cfo"] - X["rn"]) / act, -pas / act],
             "discipline": [-(act / act1 - 1), -(nb / trimestre_precedent(nb, 12) - 1)],
             "dynamique": [mom],
             "progres": [(X["rn"] - trimestre_precedent(X["rn"], 12)) / act1, X["ca"] / trimestre_precedent(X["ca"], 12) - 1],
             "risque": [-vol]}
        dnb = nb / trimestre_precedent(nb, 12) - 1
        prix12 = trimestre_precedent(adj, 12)
        drap = ((X["rn"] < 0) & (X["cfo"] < 0)).astype(int) + (dnb > 0.10) + (haut < np.log(0.5)) + ((pas / act > 0.9) & (sec != 10)[:, None] & (X["rn"] < 0))
    etp = np.isfinite(X["act"]) & np.isfinite(X["rn"]) & (raw >= 5) & np.isfinite(capi) & ~np.isin(z["sic"], [6770, 6221, 6189])[:, None]
    U = np.zeros((N, M), bool); P = np.full((6, N, M), np.nan); FO = np.full((N, M), np.nan); TE = FO.copy(); ET = np.zeros((N, M), np.int8)
    feux = np.zeros((M, 2), bool); SEC_OK = np.zeros((N, M), bool)
    spy, cr = I["SPY"], I["HYG"] / I["IEF"]
    for t in range(IM[201012], M):
        c = np.where(etp[:, t], capi[:, t], -1); o = np.argsort(-c)[:NUNIV]; o = o[c[o] > 0]
        if len(o) < 300:
            continue
        U[o, t] = True; g = sec[o]
        for j, n in enumerate(PILIERS):
            P[j, o, t] = moy([rang(b[o, t], g if n not in ("dynamique", "risque") else None) for b in B[n]])
        FO[o, t] = 100 * rang(pond(P[[0, 1, 2, 4]][:, o, t], [30, 35, 15, 20], 3))
        TE[o, t] = 100 * rang(np.where(np.isfinite(mom[o, t]), moy([rang(mom[o, t]), rang(mm10[o, t]), rang(haut[o, t]), rang(-vol[o, t])]), np.nan))
        feux[t] = [spy[t] > np.nanmean(spy[t - 9:t + 1]), cr[t] > np.nanmean(cr[t - 9:t + 1])]
        med = np.array([np.nanmedian(r6[o[g == s], t]) if (g == s).sum() >= 10 else np.nan for s in range(12)])
        rs = np.argsort(np.argsort(np.where(np.isfinite(med), med, -9))); SEC_OK[o, t] = (rs >= 4)[g]
        f, h, d = FO[o, t], TE[o, t], drap[o, t]
        climat = SEC_OK[o, t] & feux[t].any()
        e = np.full(len(o), 3)
        e[((f < 40) & (h < 50)) | (d == 1)] = 2
        e[((f <= 20) & (h <= 30)) | (d >= 2)] = 1
        e[(f >= 60) & (h >= 50) & (d == 0)] = 4
        e[(f >= 80) & (h >= 70) & (d == 0) & climat] = 5
        e[~(np.isfinite(f) & np.isfinite(h))] = 0
        ET[o, t] = e
    return {"U": U, "P": P, "FO": FO, "TE": TE, "ET": ET, "drap": drap, "feux": feux, "secok": SEC_OK, "capi": capi, "adj": adj, "sec": sec, "B": B}


def rendements(z, K):
    """rendement mensuel de détention : 0 après disparition, malus de 30 % si rien n'indique un rachat"""
    R = z["ret"].copy(); raw, adj = z["raw"], K["adj"]; N, M = R.shape; nd = 0
    for k in np.where(z["src"] == 2)[0]:
        j = np.where(np.isfinite(raw[k]))[0]
        if len(j) and j[-1] < M - 3:
            l = j[-1]; p12 = adj[k, max(0, l - 12):l + 1]; p12 = p12[np.isfinite(p12)]
            if raw[k, l] < 2 or adj[k, l] < 0.5 * p12[0]:
                R[k, l + 1] = -0.3; nd += 1
    return np.nan_to_num(R, nan=0.0), nd


def simuler(sel, R, h, t0, t1, defaut=None):
    """sel(t) -> indices retenus à la fin du mois t. Rendements mensuels bruts et nets de t0+1 à t1, cohortes chevauchantes."""
    M = R.shape[1]; som, net, cnt = np.zeros(M), np.zeros(M), np.zeros(M); avant, rot, nb = {}, [], []
    for t in range(t0, t1):
        S = sel(t); fin = min(t + h, t1); nb.append(len(S))
        a = avant.get(t - h); S0 = set(S.tolist())
        chg = 0.5 if a is None else (len(S0 - a) / max(1, len(S0)) + len(a - S0) / max(1, len(a))) / 2
        if a is not None:
            rot.append(chg)
        avant[t] = S0
        if len(S):
            V = np.cumprod(1 + R[S, t + 1:fin + 1], 1).mean(0)
        else:
            V = np.cumprod(1 + defaut[t + 1:fin + 1])
        r = V / np.concatenate([[1.0], V[:-1]]) - 1
        som[t + 1:fin + 1] += r; cnt[t + 1:fin + 1] += 1
        rn = r.copy(); rn[0] -= REF * chg; net[t + 1:fin + 1] += rn
    s = slice(t0 + 1, t1 + 1)
    return som[s] / cnt[s], net[s] / cnt[s], (np.mean(rot) if rot else None), nb


def an(x):
    return 100 * (np.prod(1 + x) ** (12 / len(x)) - 1)


def apprendre(K, R, h, t, mini=36):
    """poids des piliers appris sur les seules cohortes déjà terminées à la date t"""
    Xs, ys = [], []
    for f in range(IM[DEB_COHORTE], t - h + 1):
        o = np.where(K["U"][:, f] & (np.isfinite(K["P"][:, :, f]).sum(0) >= 4))[0]
        y = rang(np.prod(1 + R[o, f + 1:f + h + 1], 1)); Xs.append(np.nan_to_num(K["P"][:, o, f].T - 0.5)); ys.append(y - 0.5)
    if len(Xs) < mini:
        return None
    X, y = np.vstack(Xs), np.concatenate(ys)
    return np.linalg.solve(X.T @ X + 0.01 * len(y) * np.eye(6), X.T @ y)


def main():
    trav = sys.argv[1]; ouvrir = "--ouvrir" in sys.argv
    z, I, X = charger(trav); K = criteres(z, I, X); R, nd = rendements(z, K)
    fin = IM[FIN_TOUT if ouvrir else FIN_DEV]; R[:, fin + 1:] = np.nan
    idx = {k: np.concatenate([[np.nan], v[1:] / v[:-1] - 1]) for k, v in I.items()}
    U, ET = K["U"], K["ET"]; t0 = IM[DEB_COHORTE]; coupe = IM[201912]
    res = {"univers": {}, "essais": {}}
    mo = [t for t in range(t0, fin)]
    res["univers"] = {"n": int(np.mean([U[:, t].sum() for t in mo])), "disparues_pct": round(100 * float(np.mean([(z["src"][U[:, t]] == 2).mean() for t in mo])), 1), "malus": nd,
                      "etoiles_moy": {e: round(float(np.mean([(ET[:, t] == e).sum() for t in mo])), 1) for e in range(6)}, "mois_sans_5": int(sum((ET[:, t] == 5).sum() == 0 for t in mo))}

    def periodes(S, deb):
        P = {"dev": (deb + 1, coupe)}
        if ouvrir:
            P["final"] = (max(deb, coupe) + 1, fin)
        return P

    def juger(nom, choix, h, deb=t0, sens=1):
        """choix : {etoile: sel}. L'étoile jugée est la première."""
        uni = lambda t: np.where(U[:, t])[0]
        ub, _, _, _ = simuler(uni, R, h, deb, fin)
        ser = {e: simuler(s, R, h, deb, fin, idx["SPY"]) for e, s in choix.items()}
        out = {}
        for p, (a, b) in periodes(None, deb).items():
            s = slice(a - deb - 1, b - deb); x = slice(a, b + 1)
            o = {"mois": b - a + 1, "univers": an(ub[s]), "SPY": an(idx["SPY"][x]), "QQQ": an(idx["QQQ"][x]), "RSP": an(idx["RSP"][x])}
            for e, (g, n, rot, nb) in ser.items():
                o[f"e{e}"] = {"brut": an(g[s]), "net": an(n[s]), "t_univers": nw_t(n[s] - ub[s], 6), "t_univers_brut": nw_t(g[s] - ub[s], 6), "t_SPY": nw_t(n[s] - idx["SPY"][x], 6),
                              "pire_chute": 100 * float((np.cumprod(1 + n[s]) / np.maximum.accumulate(np.cumprod(1 + n[s])) - 1).min()), "nb": float(np.mean(nb[a - deb - 1:b - deb])), "rotation": rot}
            out[p] = o
        res["essais"][nom] = out

    par = lambda e: (lambda t: np.where(ET[:, t] == e)[0])
    juger("P 6 mois, etoiles", {e: par(e) for e in (5, 4, 3, 2, 1)}, 6)
    for h, w in POIDS.items():
        N0 = np.full(U.shape, np.nan); NA = N0.copy(); W = None; deb = None
        for t in mo:
            o = np.where(U[:, t])[0]; N0[o, t] = pond(K["P"][:, o, t], w, 4)
            if W is None or MOIS[t] % 100 == 12:
                w2 = apprendre(K, R, h, t)
                W = w2 if w2 is not None else W
            if W is not None:
                deb = deb or t; Z = K["P"][:, o, t]; NA[o, t] = np.where(np.isfinite(Z).sum(0) >= 4, (np.nan_to_num(Z - 0.5) * W[:, None]).sum(0), np.nan)
        for nm, S, d in (("fixe", N0, t0), ("appris", NA, deb)):
            Q = np.full(U.shape, np.nan)
            for t in mo:
                Q[:, t] = np.ceil(5 * rang(S[:, t]))
            if d is not None and d < fin - 11:
                juger(f"{h} mois, {nm}", {e: (lambda t, e=e, Q=Q: np.where(Q[:, t] == e)[0]) for e in (5, 3, 1)}, h, d)
        if W is not None:
            res.setdefault("poids_appris", {})[h] = dict(zip(PILIERS, np.round(W, 3).tolist()))
    # essai de risque R : part des titres qui perdent au moins 30 % en 6 mois
    chute = {e: np.full(U.shape[1], np.nan) for e in range(6)}
    for t in range(t0, fin - 5):
        p = np.prod(1 + R[:, t + 1:t + 7], 1) - 1 <= -0.30
        chute[0][t] = p[U[:, t]].mean()
        for e in range(1, 6):
            if (ET[:, t] == e).sum():
                chute[e][t] = p[ET[:, t] == e].mean()
    res["risque"] = {}
    for p, (a, b) in ({"dev": (t0, coupe - 5), "final": (coupe, fin - 5)} if ouvrir else {"dev": (t0, coupe - 5)}).items():
        res["risque"][p] = {("univers" if e == 0 else f"e{e}"): {"pct": 100 * float(np.nanmean(chute[e][a:b])), "t": None if e == 0 else nw_t((chute[e] - chute[0])[a:b], 6)} for e in range(6)}
        print("RISQUE", p, {k: (round(v["pct"], 1), v["t"] and round(v["t"], 1)) for k, v in res["risque"][p].items()})
    # portefeuille réaliste : 20 titres au hasard parmi les 5 étoiles, gardés 6 mois
    rnd = np.random.default_rng(7)
    if True:
        ec = []
        for _ in range(300):

            v = 1.0; b = 1.0
            for t in range((coupe if ouvrir else t0), fin - 5, 6):
                s = rnd.permutation(par(5)(t))[:20]; c = np.prod(1 + idx["SPY"][t + 1:t + 7])
                v *= (np.prod(1 + R[s, t + 1:t + 7], 1).mean() - REF) if len(s) else c; b *= c
            ec.append(v / b - 1)
        res["hasard20_contre_SPY"] = {"bat_SPY_pct": float(np.mean(np.array(ec) > 0) * 100), "median_pct": float(np.median(ec) * 100)}
    json.dump(res, open(os.path.join(trav, "final.json" if ouvrir else "dev.json"), "w"), indent=1)
    print(json.dumps(res["univers"], ensure_ascii=False)); print("poids", res.get("poids_appris")); print(res["hasard20_contre_SPY"])
    f = lambda x: "  .  " if x is None else f"{x:6.2f}"
    for nom, o in res["essais"].items():
        for p, q in o.items():
            print(f"\n== {nom} [{p}, {q['mois']} mois] univers {q['univers']:.1f} SPY {q['SPY']:.1f} QQQ {q['QQQ']:.1f} RSP {q['RSP']:.1f}")
            for e, v in q.items():
                if isinstance(v, dict):
                    print(f"  {e} brut {f(v['brut'])} net {f(v['net'])} t/univers {f(v['t_univers'])} (brut {f(v['t_univers_brut'])}) t/SPY {f(v['t_SPY'])} chute {v['pire_chute']:.0f} nb {v['nb']:.0f} rot {f(v['rotation'])}")


if __name__ == "__main__":
    main()
