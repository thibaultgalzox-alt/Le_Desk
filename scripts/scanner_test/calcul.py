#!/usr/bin/env python3
"""Test à l'aveugle du scanner (règles : REGLES.md, écrites avant tout calcul).

  python3 scripts/scanner_test/calcul.py DONNEES etude            période d'étude, données coupées au 31 déc. 2019
  python3 scripts/scanner_test/calcul.py DONNEES finale G1,G9     ouvre la période cachée pour D et pour les seuls essais G cités

DONNEES : contenu de la branche recherche-inities-donnees."""
import json, os, sys, warnings
import numpy as np
warnings.filterwarnings("ignore")
ICI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.dirname(ICI))
import mesure_commune as mc
F = np.float32
_d = json.dumps
json.dumps = lambda *a, **k: _d(*a, **{"default": float, **k})
CACHE = os.environ.get("CACHE_TEST", "/tmp")


def charger(D, fin):
    ix = json.load(open(os.path.join(D, "cours_index.json")))
    P = [np.load(os.path.join(D, f"cours_{b}.npz")) for b in range(ix["lots"])]
    n = sum(1 for d in ix["dates"] if d <= fin)
    X = {k: np.concatenate([p[k][:, :n] for p in P]).astype(F) for k in ("rc", "ro", "dv")}
    i0 = np.concatenate([p["i0"] for p in P])
    return ix["dates"][:n], ix["tickers"], X["rc"], X["ro"], X["dv"], i0


def cs(x):
    """cumul avec une colonne de zéros devant (nan compté 0)"""
    return np.concatenate([np.zeros((x.shape[0], 1)), np.cumsum(np.nan_to_num(x.astype(np.float64)), axis=1)], axis=1)


def glisse(C, w):
    """somme des w dernières valeurs, jour inclus"""
    out = np.full((C.shape[0], C.shape[1] - 1), np.nan)
    out[:, w - 1:] = C[:, w:] - C[:, :-w]
    return out


def extreme(x, w, f):
    """extrême glissant (deque vectorisée par doublement)"""
    a = x.copy(); k = 1
    vide = -np.inf if f is np.maximum else np.inf
    a = np.where(np.isfinite(a), a, vide)
    while k * 2 <= w:
        b = np.full_like(a, vide); b[:, k:] = a[:, :-k]; a = f(a, b); k *= 2
    r = w - k
    if r:
        b = np.full_like(a, vide); b[:, r:] = a[:, :-r]; a = f(a, b)
    return a


def rang(x, u):
    """rang 0 à 1 par jour dans l'univers u"""
    out = np.full(x.shape, np.nan, F)
    for d in range(x.shape[1]):
        i = np.where(u[:, d] & np.isfinite(x[:, d]))[0]
        if len(i) > 20:
            out[i[np.argsort(x[i, d], kind="stable")], d] = (np.arange(len(i)) + .5) / len(i)
    return out


def preparer(dates, rc, ro, dv, i0):
    N, T = rc.shape
    ok = np.isfinite(rc)
    lr = np.log1p(np.maximum(rc, -.99)); L = cs(lr); n = cs(ok.astype(F))
    lc = L[:, 1:]
    lo = np.where(ok, L[:, :-1] + np.log1p(np.maximum(ro, -.99)), np.nan)
    A = {"lc": lc, "lo": lo}
    age = n[:, 1:]
    C2 = cs(lr ** 2)
    f = {}
    for w in (5, 20, 60, 250):
        nb = glisse(n, w)
        s = glisse(L, w); s2 = glisse(C2, w)
        plein = nb >= .9 * w
        f[f"r{w}"] = np.where(plein, s, np.nan).astype(F)
        f[f"v{w}"] = np.where(plein, np.sqrt(np.maximum(s2 / np.maximum(nb, 1), 1e-10)), np.nan).astype(F)
    f["pire60"] = extreme(np.where(ok, lr, np.nan), 60, np.minimum).astype(F)
    f["fort60"] = extreme(np.where(ok, lr, np.nan), 60, np.maximum).astype(F)
    f["haut250"] = (lc - extreme(np.where(ok, lc, np.nan), 250, np.maximum)).astype(F)
    M = np.where(np.isfinite(dv), 10.0 ** dv.astype(np.float64), 0.0)
    CM = cs(M)
    d5, d20, d60 = glisse(CM, 5) / 5, glisse(CM, 20) / 20, glisse(CM, 60) / 60
    f["dv20"] = np.log10(np.maximum(d20, 1)).astype(F)
    f["afflux"] = np.log(np.maximum(d5, 1) / np.maximum(d60, 1)).astype(F)
    q = np.nan_to_num(lr[0])
    # bêta 250 séances (120 au moins)
    Cx, Cxy = cs(np.where(ok, q, 0)), cs(np.where(ok, lr * q, 0))
    Cq2 = cs(np.where(ok, q * q, 0)); w = 250
    def g(C):
        o = glisse(C, w); o[:, :w - 1] = C[:, 1:w]; return o
    nb = g(n)
    cov = g(Cxy) / nb - g(L) / nb * g(Cx) / nb
    var = g(Cq2) / nb - (g(Cx) / nb) ** 2
    be = np.where(nb >= 120, cov / np.maximum(var, 1e-9), np.nan)
    f["beta"] = np.clip(be, -1, 4).astype(F)
    f["qv20"] = np.broadcast_to(f["v20"][0], (N, T)).astype(F)
    f["qr20"] = np.broadcast_to(f["r20"][0], (N, T)).astype(F)
    A.update(f=f, ok=ok, age=age, q=q, lr=lr, n=n, L=L)
    A["U"] = ok & (f["dv20"] >= np.log10(20e6)) & (age >= 252)
    A["UD"] = ok & (f["dv20"] >= 6) & (age >= 60)
    for u in ("U", "UD"):
        A[u][:4] = False
    A["dates"] = dates
    return A


def scores(A, ro):
    f, lr, q, L, n, lc = A["f"], A["lr"], A["q"], A["L"], A["n"], A["lc"]
    N, T = lr.shape
    S = {}
    # G1, G2
    v = f["v20"][0]; peur = np.zeros(T, bool)
    for d in range(250, T):
        h = v[:d + 1]; h = h[np.isfinite(h)]
        peur[d] = len(h) > 230 and v[d] > np.quantile(h, .8)
    A["peur"] = peur
    S["G1"] = np.where(peur[None] & (f["dv20"] >= 8), -f["r5"], np.nan)
    # G3
    Q5 = f["r5"][0]
    res5 = f["r5"] - f["beta"] * Q5
    S["G3"] = np.where(f["afflux"] < 0, -res5, np.nan)
    S["G4"] = np.where(np.abs(f["r5"]) < f["v60"] * np.sqrt(5), f["afflux"], np.nan)
    # G5 : mêmes 10 séances (d+1 à d+10) les années passées, 252 séances par an
    som = np.zeros((N, T)); nb = np.zeros((N, T))
    f10 = np.full((N, T), np.nan)
    f10[:, :-10] = np.where((n[:, 11:] - n[:, 1:-10]) == 10, L[:, 11:] - L[:, 1:-10], np.nan)
    f10 = f10 - f10[0]
    for k in range(1, 11):
        s = 252 * k
        if s >= T:
            break
        x = f10[:, :T - s]; g = np.isfinite(x)
        som[:, s:] += np.where(g, x, 0); nb[:, s:] += g
    S["G5"] = np.where(nb >= 3, som / np.maximum(nb, 1), np.nan)
    A["sais"] = S["G5"].astype(F)
    # tendance 12 mois hors dernier mois
    m = np.full((N, T), np.nan); m[:, 252:] = lc[:, 231:T - 21] - lc[:, :T - 252]
    m = np.where(A["age"] >= 252, m, np.nan)
    up = glisse(cs((lr > 0).astype(F)), 250) / 250
    A["mom"], A["up"] = m.astype(F), up.astype(F)
    rm = rang(m, A["U"])
    S["G6"] = np.where(rm >= .8, up, np.nan)
    qm = m[0]
    S["G7"] = (m - f["beta"] * qm) / (f["v250"] * np.sqrt(231))
    nuit = np.log1p(np.maximum(np.nan_to_num(ro), -.99)); jour = np.nan_to_num(lr) - nuit
    S["G8"] = glisse(cs(nuit - jour), 20)
    A["nuit"] = S["G8"].astype(F)
    return S


ESSAIS = {"G1": ("G1", 5, 0), "G2": ("G1", 10, 0), "G3": ("G3", 10, 0), "G4": ("G4", 10, 0), "G5": ("G5", 10, 0), "G6": ("G6", 10, 1),
          "G7": ("G7", 10, 1), "G8": ("G8", 10, 0), "G9": ("ML", 10, 0), "G10": ("ML", 10, 1), "G11": ("ML11", 10, 0), "G12": ("G712", 10, 1)}


def fwd(A, H):
    lo = A["lo"]; T = lo.shape[1]
    o = np.full(lo.shape, np.nan); o[:, :T - 1 - H] = lo[:, 1 + H:] - lo[:, 1:T - H]
    return np.expm1(o)


def frais(dv20):
    """aller-retour, vectorisé (mêmes seuils que mesure_commune)"""
    return np.array([mc.aller_retour(dv_log10=x) for x in dv20])


def mesurer(A, S, H, garde, jours, K=10, K2=30):
    """série quotidienne d'écart net avec QQQ (paniers chevauchants)"""
    R = fwd(A, H); U = A["U"]; dv = A["f"]["dv20"]
    out, brut, fr, dd = [], [], [], []
    tenu = {}
    for d in jours:
        i = np.where(U[:, d] & np.isfinite(S[:, d]) & np.isfinite(R[:, d]))[0]
        if len(i) < 3 * K or not np.isfinite(R[0, d]):
            continue
        o = i[np.argsort(-S[i, d], kind="stable")]
        if garde:
            c = d % H; av = tenu.get(c, [])
            pos = {t: r for r, t in enumerate(o)}
            pan = [t for t in av if pos.get(t, 9999) < K2][:K]
            pan += [t for t in o if t not in pan][:K - len(pan)]
            neufs = [t for t in pan if t not in av]
            tenu[c] = pan; pan = np.array(pan)
            cout = frais(dv[neufs, d]).sum() / K if neufs else 0.0
        else:
            pan = o[:K]; cout = frais(dv[pan, d]).mean()
        g = R[pan, d].mean() - R[0, d]
        brut.append(g); fr.append(cout); out.append(g - cout); dd.append(d)
    return np.array(out), np.array(brut), np.array(fr), np.array(dd)


def resume(x, b, c, dd, H, dates):
    if len(x) < 60:
        return {"n": len(x)}
    t = mc.nw_t(list(x), retards=2 * H)
    m = len(x) // 2
    an = 252 / H
    return {"jours": len(x), "du": dates[dd[0]], "au": dates[dd[-1]], "brut_pct": round(b.mean() * 100, 3), "frais_pct": round(c.mean() * 100, 3),
            "net_pct": round(x.mean() * 100, 3), "t": round(t, 2), "net_an_pts": round(x.mean() * an * 100, 1),
            "moitie1": round(x[:m].mean() * 100, 3), "moitie2": round(x[m:].mean() * 100, 3), "paniers_gagnants": round((x > 0).mean() * 100, 1)}


# ------------------------------------------------------------------ D : danger
CD = ["v5", "v20", "v60", "v250", "pire60", "fort60", "r5", "r20", "r60", "r250", "haut250", "dv20", "afflux", "beta", "qv20", "qr20"]


def cible_chute(A, H=10):
    lc, ok = A["lc"], A["ok"]; T = lc.shape[1]
    mn = np.full(lc.shape, np.inf)
    for h in range(1, H + 1):
        mn[:, :T - h] = np.minimum(mn[:, :T - h], lc[:, h:] - lc[:, :T - h])
    mn[:, T - H:] = np.nan
    fin = np.zeros(lc.shape, bool); fin[:, :T - H] = ok[:, H:]
    return np.where(fin, np.expm1(mn), np.nan).astype(F)


def tabD(A, i, d):
    X = np.column_stack([A["f"][c][i, d] for c in CD]).astype(F)
    for j, c in enumerate(CD):
        if c[0] == "v" or c == "qv20":
            X[:, j] = np.log(np.maximum(X[:, j], 1e-4))
        X[~np.isfinite(X[:, j]), j] = np.nan
    return X


class Logit:
    def fit(self, X, y):
        from sklearn.linear_model import LogisticRegression
        self.med = np.nanmedian(X, 0); X = np.where(np.isfinite(X), X, self.med)
        self.a, self.b = np.nanquantile(X, .005, 0), np.nanquantile(X, .995, 0)
        X = self._t(np.clip(X, self.a, self.b), True)
        self.m = LogisticRegression(C=1.0, max_iter=300).fit(X, y); return self

    def _t(self, X, ap=False):
        if ap:
            self.mu, self.sd = X.mean(0), X.std(0) + 1e-9
        return (X - self.mu) / self.sd

    def p(self, X):
        X = np.clip(np.where(np.isfinite(X), X, self.med), self.a, self.b)
        return self.m.predict_proba(self._t(X))[:, 1]


class Arbres:
    def fit(self, X, y):
        import lightgbm as lgb
        self.m = lgb.LGBMClassifier(n_estimators=250, learning_rate=.04, num_leaves=31, min_child_samples=1000, subsample=.7, subsample_freq=1,
                                    colsample_bytree=.7, reg_lambda=5, verbose=-1, n_jobs=4, random_state=1).fit(X, y); return self

    def p(self, X):
        return self.m.predict_proba(X)[:, 1]


def annees(dates):
    y = np.array([int(d[:4]) for d in dates]); return y


def danger(A, Y, modeles=("vol", "logit", "arbres"), graves=False):
    """probabilités en marche avant, réapprises chaque 1er janvier"""
    y = annees(A["dates"]); T = len(y); UD = A["UD"]
    seuil = -.20 if graves else -.10
    P = {m: np.full(Y.shape, np.nan, F) for m in modeles}
    for an in range(2013, y[-1] + 1):
        d0 = np.argmax(y == an)
        app = np.zeros(T, bool); app[60:d0 - 10] = True; app &= (np.arange(T) % 5 == 0)
        i, d = np.where(UD & app[None] & np.isfinite(Y))
        X = tabD(A, i, d); yy = (Y[i, d] <= seuil).astype(int)
        us = y == an; iu, du = np.where(UD & us[None]); Xu = tabD(A, iu, du)
        for m in modeles:
            if m == "vol":
                k = [CD.index("v60")]; mod = Logit().fit(X[:, k], yy); P[m][iu, du] = mod.p(Xu[:, k])
            else:
                mod = (Logit() if m == "logit" else Arbres()).fit(X, yy); P[m][iu, du] = mod.p(Xu)
        print("  danger", an, len(yy), "base", round(yy.mean(), 4), flush=True)
    return P


def juger(A, P, Y, jours, seuil=-.10):
    from sklearn.metrics import roc_auc_score
    y = annees(A["dates"]); s = np.zeros(len(y), bool); s[jours] = True
    i, d = np.where(np.isfinite(P) & np.isfinite(Y) & s[None])
    p, z = P[i, d], (Y[i, d] <= seuil).astype(int)
    o = {"n": len(p), "base_pct": round(z.mean() * 100, 2), "auc": round(roc_auc_score(z, p), 4)}
    o["auc_an"] = {int(a): round(roc_auc_score(z[y[d] == a], p[y[d] == a]), 3) for a in np.unique(y[d])}
    q = np.quantile(p, np.arange(.1, 1, .1)); k = np.searchsorted(q, p)
    o["dixiemes"] = [[round(p[k == j].mean() * 100, 1), round(z[k == j].mean() * 100, 1)] for j in range(10)]
    return o


# ------------------------------------------------------------------ ML des gains
def modele_gains(A, RD):
    import lightgbm as lgb
    f = A["f"]; y = annees(A["dates"]); T = len(y); U = A["U"]
    noms = ["v5", "v20", "v60", "v250", "pire60", "fort60", "r5", "r20", "r60", "r250", "haut250", "dv20", "afflux", "beta"]
    src = {k: f[k] for k in noms}; src.update(mom=A["mom"], up=A["up"], nuit=A["nuit"], sais=A["sais"], danger=RD)
    R = {k: rang(np.where(np.isfinite(v), v, np.nan), U) for k, v in src.items()}
    R["qv20"], R["qr20"] = f["qv20"], f["qr20"]
    cl = list(R)
    Z = rang(fwd(A, 10), U)
    out = np.full(U.shape, np.nan, F)
    for an in range(2014, y[-1] + 1):
        d0 = np.argmax(y == an)
        app = np.zeros(T, bool); app[252:d0 - 12] = True; app &= (np.arange(T) % 5 == 0)
        i, d = np.where(U & app[None] & np.isfinite(Z))
        X = np.column_stack([R[c][i, d] for c in cl])
        m = lgb.LGBMRegressor(n_estimators=300, learning_rate=.03, num_leaves=31, min_child_samples=1000, subsample=.7, subsample_freq=1,
                              colsample_bytree=.6, reg_lambda=10, verbose=-1, n_jobs=4, random_state=1).fit(X, Z[i, d])
        iu, du = np.where(U & (y == an)[None])
        out[iu, du] = m.predict(np.column_stack([R[c][iu, du] for c in cl]))
        print("  gains", an, len(X), flush=True)
    return out


def signaux_actuels(A):
    """Signaux graphiques du scanner en ligne (scripts/scanner.py), recalculés chaque jour."""
    lc, ok, n = A["lc"], A["ok"], A["n"]; N, T = lc.shape
    P = np.where(ok, np.exp(np.clip(lc, -30, 30)), np.nan); CP = cs(P)
    out = {}
    for nom, w in (("mm50_up", 50), ("mm200_up", 200)):
        m = np.where(A["age"] >= w, glisse(CP, w) / w, np.nan); au = P > m
        s = np.zeros((N, T), bool); s[:, 1:] = au[:, 1:] & ~au[:, :-1] & np.isfinite(m[:, :-1]); out[nom] = s
    h = extreme(P, 63, np.maximum); s = np.zeros((N, T), bool); s[:, 1:] = (P[:, 1:] > h[:, :-1]) & (A["age"][:, 1:] >= 64); out["haut3m"] = s
    r = np.nan_to_num(np.expm1(A["lr"])); g = np.zeros(N); b = np.zeros(N); rsi = np.full((N, T), np.nan)
    for d in range(T):
        g += (np.maximum(r[:, d], 0) - g) / 14; b += (np.maximum(-r[:, d], 0) - b) / 14
        rsi[:, d] = 100 - 100 / (1 + g / np.maximum(b, 1e-9))
    s = np.zeros((N, T), bool); s[:, 1:] = (rsi[:, 1:] <= 32) & (rsi[:, :-1] > 32) & (A["age"][:, 1:] >= 30); out["rsi_bas"] = s
    M = 10.0 ** np.nan_to_num(A["dv"]).astype(np.float64); m20 = np.full((N, T), np.nan); m20[:, 1:] = (glisse(cs(M), 20) / 20)[:, :-1]
    out["volume"] = (M >= 2 * m20) & (A["age"] >= 21)
    return out


def utilite(A, SIG, P, Y, jours, H=10):
    """chaque signal avec et sans le cinquième le plus dangereux du jour"""
    RD = rang(P, A["UD"]); R = fwd(A, H); dv = A["f"]["dv20"]; o = {}
    fr = np.full(dv.shape, np.nan, F)
    for a, b in ((8, .006), (7.3, .008), (6.7, .011), (6, .017)):
        fr = np.where(np.isnan(fr) & (dv >= a), b, fr)
    X = R - R[0][None] - fr
    s = np.zeros(X.shape[1], bool); s[jours] = True
    for nom, sg in list(SIG.items()) + [("univers", A["UD"])]:
        b = sg & A["UD"] & s[None] & np.isfinite(X) & np.isfinite(Y) & np.isfinite(RD)
        calme = b & (RD < .8); dan = b & (RD >= .8)
        dif = []
        for d in np.where(s)[0]:
            if b[:, d].sum() >= 3 and calme[:, d].sum() >= 1:
                dif.append(X[calme[:, d], d].mean() - X[b[:, d], d].mean())
        o[nom] = {"cas": int(b.sum()), "chutes_tous": round((Y[b] <= -.1).mean() * 100, 1), "chutes_sans": round((Y[calme] <= -.1).mean() * 100, 1), "chutes_dangereux": round((Y[dan] <= -.1).mean() * 100, 1),
                  "graves_tous": round((Y[b] <= -.2).mean() * 100, 2), "graves_sans": round((Y[calme] <= -.2).mean() * 100, 2),
                  "net_tous": round(X[b].mean() * 100, 2), "net_sans": round(X[calme].mean() * 100, 2), "net_dangereux": round(X[dan].mean() * 100, 2),
                  "med_tous": round(float(np.median(X[b])) * 100, 2), "med_sans": round(float(np.median(X[calme])) * 100, 2), "med_dangereux": round(float(np.median(X[dan])) * 100, 2),
                  "gain_du_tri": round(np.mean(dif) * 100, 3), "t": round(mc.nw_t(dif, retards=2 * H) or 0, 2)}
    return o


SANS_D = ("G1", "G2", "G3", "G4", "G5", "G6", "G7", "G8")


def partie_d(A, PD, Y, jours, mods, out, mode):
    out["D"] = {m: juger(A, PD[m], Y, jours) for m in PD}
    print(json.dumps(out["D"], ensure_ascii=False), flush=True)
    m = mods[0]
    for x in mods[1:]:
        if out["D"][x]["auc"] >= out["D"][m]["auc"] + .01:
            m = x
    out["D_retenu"] = m
    np.save(os.path.join(CACHE, f"danger-{mode}.npy"), PD[m])
    out["utilite"] = utilite(A, signaux_actuels(A), PD[m], Y, jours)
    print(m, json.dumps(out["utilite"], ensure_ascii=False, indent=1), flush=True)


def main():
    partie = os.environ.get("PARTIE", "")   # D, G0 (sans danger), GML (après D), vide = tout
    D, mode = sys.argv[1], sys.argv[2]
    ouvrir = sys.argv[3].split(",") if len(sys.argv) > 3 and sys.argv[3] else []
    fin = "2019-12-31" if mode == "etude" else "2099"
    dates, tick, rc, ro, dv, i0 = charger(D, fin)
    A = preparer(dates, rc, ro, dv, i0); A["dv"] = dv
    a, b = ("2012-01-01", "2019-12-31") if mode == "etude" else ("2020-01-01", "2099")
    jours = [k for k, d in enumerate(dates) if a <= d <= b]
    out = {"mode": mode, "du": dates[jours[0]], "au": dates[jours[-1]], "univers_G": int(A["U"][:, jours].sum(0).mean()), "univers_D": int(A["UD"][:, jours].sum(0).mean())}
    Y = cible_chute(A)
    mods = ("vol", "logit", "arbres") if mode == "etude" else tuple(os.environ.get("MODELE", "logit").split(","))
    if partie == "G0":
        PD = None
    elif partie == "GML":
        PD = {"garde": np.load(os.path.join(CACHE, f"danger-{mode}.npy"))}
    else:
        PD = danger(A, Y, mods)
    if partie in ("", "D"):
        partie_d(A, PD, Y, jours, mods, out, mode)
    if partie == "D":
        voulu = []
    else:
        voulu = [e for e in ESSAIS if (mode == "etude" or e in ouvrir) and (partie != "G0" or e in SANS_D) and (partie != "GML" or e not in SANS_D)]
    if voulu:
        S = scores(A, ro)
        if any(e not in SANS_D for e in voulu):
            RD = rang(np.load(os.path.join(CACHE, f"danger-{mode}.npy")), A["U"])
            if any(e in ("G9", "G10", "G11") for e in voulu):
                S["ML"] = modele_gains(A, RD); S["ML11"] = np.where(RD < .8, S["ML"], np.nan)
            S["G712"] = np.where(RD < .5, S["G7"], np.nan)
        out["G"] = {}
        for e in voulu:
            k, H, g = ESSAIS[e]
            x = mesurer(A, S[k], H, g, jours); out["G"][e] = resume(*x, H, dates)
            print(e, json.dumps(out["G"][e], ensure_ascii=False), flush=True)
    open(os.path.join(ICI, f"resultat-{mode}{partie}.json"), "w").write(json.dumps(out, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
