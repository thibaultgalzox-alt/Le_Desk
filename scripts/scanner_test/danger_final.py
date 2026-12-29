#!/usr/bin/env python3
"""Modèle de danger final (REGLES.md, D et son ajout). python3 danger_final.py DONNEES ETOILES_DONNEES etude|finale"""
from calcul import *
import datetime, bisect
import polars as pl


def attendus(E, D, dates, tick):
    """comptes attendus dans les 10 séances qui suivent chaque jour (dépôt d'il y a un an + 364 jours)"""
    soc = json.load(open(os.path.join(D, "societes.json"))); it = {t: i for i, t in enumerate(tick)}
    lig = {int(c): it[v[0]] for c, v in soc.items() if v[0] in it}; T = len(dates)
    Z = np.zeros((len(tick), T + 1), np.int32); connu = np.zeros((len(tick), T), bool)
    p = pl.read_parquet(E + "/depots.parquet").with_columns(pl.col("cik").cast(pl.Int32)).filter(pl.col("cik").is_in(list(lig)) & pl.col("form").is_in(["10-Q", "10-K"]))
    for c, f in p.select("cik", "filed").iter_rows():
        j = (datetime.date(int(f[:4]), int(f[4:6]), int(f[6:])) + datetime.timedelta(364)).isoformat()
        k = bisect.bisect_left(dates, j)
        if k < T:
            Z[lig[c], max(0, k - 10)] += 1; Z[lig[c], k] -= 1
            connu[lig[c], max(0, k - 120):min(T, k + 120)] = True
    return np.cumsum(Z[:, :-1], 1) > 0, connu


def main():
    D, E, mode = sys.argv[1:4]
    dates, tick, rc, ro, dv, i0 = charger(D, "2019-12-31" if mode == "etude" else "2099")
    A = preparer(dates, rc, ro, dv, i0); A["dv"] = dv; Y = cible_chute(A); UD = A["UD"]; T = len(dates); y = annees(dates)
    a, b = ("2013-01-01", "2019-12-31") if mode == "etude" else ("2020-01-01", "2099")
    jours = [k for k, d in enumerate(dates) if a <= d <= b]; s = np.zeros(T, bool); s[jours] = True
    ev, connu = attendus(E, D, dates, tick); lv = np.log(np.maximum(A["f"]["v60"], 1e-4))
    from sklearn.linear_model import LogisticRegression
    PV, PE = np.full(Y.shape, np.nan, F), np.full(Y.shape, np.nan, F); PG = PE.copy(); coef = {}
    for an in range(max(2013, y[jours[0]]), y[-1] + 1):
        d0 = np.argmax(y == an); app = np.zeros(T, bool); app[60:d0 - 10] = True; app &= np.arange(T) % 5 == 0
        i, d = np.where(UD & app[None] & np.isfinite(Y) & np.isfinite(lv)); z = Y[i, d] <= -.1; zg = Y[i, d] <= -.2
        X = lambda i, d: np.column_stack([lv[i, d] + 3.7, ev[i, d], ev[i, d] * (lv[i, d] + 3.7)])
        iu, du = np.where(UD & (y == an)[None] & np.isfinite(lv)); g = connu[i, d]
        m0 = LogisticRegression(C=1e6).fit(X(i, d)[:, :1], z); m1 = LogisticRegression(C=1e6).fit(X(i[g], d[g]), z[g]); m2 = LogisticRegression(C=1e6).fit(X(i[g], d[g]), zg[g])
        PV[iu, du] = m0.predict_proba(X(iu, du)[:, :1])[:, 1]; PE[iu, du] = m1.predict_proba(X(iu, du))[:, 1]; PG[iu, du] = m2.predict_proba(X(iu, du))[:, 1]
        coef[an] = {"chute10": [*m1.coef_[0], m1.intercept_[0]], "chute20": [*m2.coef_[0], m2.intercept_[0]], "vol": [m0.coef_[0][0], m0.intercept_[0]]}
    PE[~connu] = np.nan; PG[~connu] = np.nan
    out = {"mode": mode, "coef": coef, "vol": juger(A, PV, Y, jours), "vol_et_comptes": juger(A, PE, Y, jours), "grave": juger(A, PG, Y, jours, -.2)}
    B = UD & s[None] & np.isfinite(Y) & np.isfinite(PE)
    out["calibrage"] = {n: {"cas": int((B & e).sum()), "observe": round((Y[B & e] <= -.1).mean() * 100, 2), "vol_seule": round(PV[B & e].mean() * 100, 2), "avec_comptes": round(PE[B & e].mean() * 100, 2)}
                        for n, e in (("comptes_attendus", ev), ("sans", ~ev))}
    # échelle montrée dans l'appli : cinq niveaux à seuils fixes de risque annoncé
    out["niveaux"] = []
    for lo, hi in ((0, .03), (.03, .07), (.07, .15), (.15, .30), (.30, 1.01)):
        q = B & (PE >= lo) & (PE < hi)
        out["niveaux"].append({"de": lo, "a": hi, "part": round(q.sum() / B.sum() * 100, 1), "annonce": round(PE[q].mean() * 100, 1), "observe": round((Y[q] <= -.1).mean() * 100, 1), "grave_annonce": round(PG[q].mean() * 100, 1), "grave_observe": round((Y[q] <= -.2).mean() * 100, 1)})
    if mode == "finale":
        out["utilite"] = utilite(A, signaux_actuels(A), PE, Y, jours)
        out["disparues"] = "voir disparues.py"
    open(os.path.join(ICI, f"resultat-danger-{mode}.json"), "w").write(json.dumps(out, ensure_ascii=False, indent=1)); print(json.dumps(out, ensure_ascii=False))


main()
