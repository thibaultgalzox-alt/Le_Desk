#!/usr/bin/env python3
"""Test à l'aveugle « initiés v3 ». Règles : docs/inities-v3-regles.md (écrites et envoyées avant le calcul).
  python3 scripts/inities_v3.py DOSSIER_DONNEES [exploration|tout] [sortie.json]"""
import bisect, csv, datetime, gzip, json, math, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mesure_commune as mc
import inities_test as T

DOS = sys.argv[1]
NOMS = ["S1", "S2", "S3", "S4", "S5", "S6", "S7", "S8", "S9"]
COUPE = "2019-01"


def charge():
    M = T.charger(DOS)
    A = T.achats(DOS)
    ces = []
    with gzip.open(os.path.join(DOS, "ces_pers.tsv.gz"), "rt") as f:
        for r in csv.reader(f, delimiter="\t"):
            if r[2]:
                ces.append((r[1], r[2], r[3], r[4], r[5], float(r[6]), r[7] == "1"))
    # prix d'ouverture ajusté (log), dernière clôture connue si pas de cotation
    LC, RO = M["LC"], M["RO"]
    LO = np.full_like(LC, np.nan)
    LO[:, 1:] = LC[:, :-1] + np.log1p(np.nan_to_num(RO[:, 1:], nan=0.0))
    M["LO"] = LO
    return M, A, ces


def classement(A, ces):
    """(personne, société, année) -> 'O' ou 'R' ; absent si non classable"""
    H = {}
    for a in A:
        H.setdefault((a["qui"], a["t"]), {}).setdefault(int(a["dT"][:4]), set()).add(a["dT"][5:7])
    for t, dep, m, q, rel, v, plan in ces:
        H.setdefault((q, t), {}).setdefault(int(m[:4]), set()).add(m[5:7])
    cl = {}
    for k, an in H.items():
        for y in {x + d for x in an for d in (1, 2, 3)}:
            s = [an.get(y - d) for d in (1, 2, 3)]
            if all(s):
                cl[(k[0], k[1], y)] = "R" if s[0] & s[1] & s[2] else "O"
    return cl


def signaux(M, A, ces):
    """dict nom -> liste (ligne du titre, indice de la 1re séance APRÈS le dépôt)"""
    dates, ti = M["dates"], M["ti"]
    idx = lambda d: bisect.bisect_right(dates, d)
    cl = classement(A, ces)
    A = [a for a in A if a["t"] in ti and a["v"] >= 1e4 and not a["plan"]]
    fonds = lambda r: r == "T"
    opp = lambda q, t, d: cl.get((q, t, int(d[:4]))) == "O"
    S = {n: [] for n in NOMS[:7]}
    for a in A:
        a["i"] = idx(a["dep"])
        if opp(a["qui"], a["t"], a["dep"]):
            z = (ti[a["t"]], a["i"])
            S["S1"].append(z); S["S2"].append(z)
            if not fonds(a["rel"]):
                S["S3"].append(z)
    # S4 : palmarès, un événement par personne, société et mois
    D, LC, LO, spy = len(dates), M["LC"], M["LO"], ti["SPY"]
    par = {}
    for a in A:
        par.setdefault(a["qui"], []).append(a)
    for q, L in par.items():
        L.sort(key=lambda a: a["dep"])
        ev, vus = [], set()
        for a in L:
            k, i = ti[a["t"]], a["i"]
            passe = [r for fin, r in ev if fin < i]
            if len(passe) >= 3:
                m, s = np.mean(passe), np.std(passe, ddof=1)
                if m > 0 and s > 0 and m / s * math.sqrt(len(passe)) > 1:
                    S["S4"].append((k, i))
            c = (a["t"], a["dep"][:7])
            if c not in vus and 0 < i and i + 125 < D and np.isfinite(LO[k, i]) and np.isfinite(LC[k, i + 125]):
                vus.add(c)
                ev.append((i + 125, math.expm1(LC[k, i + 125] - LO[k, i]) - math.expm1(LC[spy, i + 125] - LO[spy, i])))
    # S5 : retournement
    vte, ach = {}, {}
    for t, dep, m, q, rel, v, plan in ces:
        vte.setdefault((q, t), []).append(dep)
    for a in A:
        ach.setdefault((a["qui"], a["t"]), []).append(a["dep"])
    for a in A:
        k = (a["qui"], a["t"])
        lim = (datetime.date.fromisoformat(a["dep"]) - datetime.timedelta(days=730)).isoformat()
        if any(lim <= d < a["dep"] for d in vte.get(k, ())) and not any(lim <= d < a["dep"] for d in ach[k]):
            S["S5"].append((ti[a["t"]], a["i"]))
    # S6, S7 par société
    soc = {}
    for a in A:
        soc.setdefault(a["t"], []).append(a)
    for t, L in soc.items():
        L.sort(key=lambda a: a["dep"])
        der = None
        for n, a in enumerate(L):
            d = datetime.date.fromisoformat(a["dep"])
            lim = (d - datetime.timedelta(days=30)).isoformat()
            if len({b["qui"] for b in L if lim < b["dep"] <= a["dep"] and not fonds(b["rel"])}) >= 3:
                S["S6"].append((ti[t], a["i"]))
            lim3 = (d - datetime.timedelta(days=1096)).isoformat()
            if a["v"] >= 1e5 and a["dep"] >= "2010-01-01" and not any(lim3 <= b["dep"] < a["dep"] for b in L):
                S["S7"].append((ti[t], a["i"]))
    # S8 : cessions d'opportunistes hors plan
    S8 = [(ti[t], idx(dep), q) for t, dep, m, q, rel, v, plan in ces if t in ti and not plan and v >= 1e4 and opp(q, t, dep)]
    # S9 : baromètre, sociétés distinctes par séance de dépôt
    ja, jc = [set() for _ in range(D + 1)], [set() for _ in range(D + 1)]
    for a in A:
        ja[a["i"]].add(a["t"])
    for t, dep, m, q, rel, v, plan in ces:
        if not plan and v >= 1e4:
            jc[idx(dep)].add(t)
    # avant le début des cours (juin 2009) l'historique est vide : le rang se calcule sur ce qui existe (252 séances au moins)
    bar = np.full(D, np.nan)
    for x in range(63, D):
        a = set().union(*ja[x - 61:x + 1]); c = set().union(*jc[x - 61:x + 1])
        bar[x] = len(a) / max(1, len(a | c))
    return S, S8, bar, cl


def mois_fins(M):
    d = M["dates"]
    return [i for i in range(len(d) - 1) if d[i][:7] != d[i + 1][:7] and d[i] >= "2009-12-15"]


def prepare(M):
    """pour chaque mois : rendement ouverture à ouverture, frais, cases de comparaison"""
    LO, LC, DV, d = M["LO"], M["LC"], M["DV20"], M["dates"]
    F = mois_fins(M); D = len(d)
    P = []
    idx = [M["ti"][t] for t in ("QQQ", "SPY", "RSP", "IWM")]
    for f, g in zip(F, F[1:] + [None]):
        a = f + 1
        fin = LO[:, g + 1] if g is not None else LC[:, D - 1]
        if g is None and D - 1 - a < 5:
            break
        r = np.expm1(fin - LO[:, a])
        fr = np.vectorize(mc.ecart_rt, otypes=[float])(DV[:, f]) + mc.fixe_rt()
        ok = np.isfinite(r) & np.isfinite(fr) & (np.abs(r) < 5)
        # titre encore coté : au moins une cotation dans les 5 dernières séances
        ok &= np.isfinite(M["RC"][:, max(0, f - 4):f + 1]).any(1)
        ok[idx] = False
        r12 = LC[:, f] - (LC[:, f - 252] if f >= 252 else np.nan)
        case = np.full(len(r), -1)
        w = np.where(ok)[0]
        q = np.searchsorted(np.quantile(DV[w, f], [.2, .4, .6, .8]), DV[w, f])
        z = np.nan_to_num(r12[w], nan=0.0)
        case[w] = q * 3 + np.searchsorted(np.quantile(z, [1 / 3, 2 / 3]), z)
        moy = np.array([r[case == c].mean() if (case == c).any() else 0.0 for c in range(15)])
        P.append({"f": f, "a": a, "mois": d[a][:7], "r": r, "fr": fr, "ok": ok, "comp": np.where(case >= 0, moy[case], np.nan),
                  "qqq": r[M["ti"]["QQQ"]], "spy": r[M["ti"]["SPY"]]})
    return P


def panier(P, membres):
    """membres(p) -> indices des titres ; renvoie écart net contre QQQ (A), écart brut contre comparables (B), nombre"""
    A, B, N, prec = [], [], [], {}
    NET = []
    for p in P:
        m = [k for k in membres(p) if p["ok"][k]]
        n = len(m)
        w = {k: 1 / max(5, n) for k in m}
        cout = sum(abs(w.get(k, 0) - prec.get(k, 0)) * (p["fr"][k] if np.isfinite(p["fr"][k]) else 0.017) / 2 for k in set(w) | set(prec)
                   if (k in w) != (k in prec))
        inv = n / max(5, n)
        brut = sum(w[k] * p["r"][k] for k in m) + (1 - inv) * p["qqq"]
        A.append(brut - cout - p["qqq"]); NET.append(brut - cout)
        B.append(sum(w[k] * (p["r"][k] - p["comp"][k]) for k in m)); N.append(n); prec = w
    return np.array(A), np.array(B), np.array(N), np.array(NET)


def actifs(sig, H, filtre=None):
    par = {}
    for k, i in sig:
        par.setdefault(k, []).append(i)
    for k in par:
        par[k].sort()

    def f(p):
        out = []
        for k, L in par.items():
            j = bisect.bisect_right(L, p["f"] + 1)     # signal déposé au plus tard le jour f
            if j and p["f"] + 1 - L[j - 1] < H and (filtre is None or filtre(p, k)):
                out.append(k)
        return out
    return f


def toutes(M, P, S, S8, bar):
    DV = M["DV20"]
    liq = lambda p, k: DV[k, p["f"]] >= math.log10(2e7)
    R = {}
    for n, H, flt in (("S1", 21, None), ("S2", 126, None), ("S3", 252, liq), ("S4", 126, None), ("S5", 126, None), ("S6", 252, None), ("S7", 252, None)):
        R[n] = panier(P, actifs(S[n], H, flt))
    # S8
    par = {}
    for k, i, q in S8:
        par.setdefault(k, []).append((i, q))

    def cent(p):
        v = np.where(p["ok"], DV[:, p["f"]], -1); return list(np.argsort(-v)[:100])
    evite = lambda p, k: len({q for i, q in par.get(k, ()) if p["f"] + 1 - 126 < i <= p["f"] + 1}) >= 3
    base = panier(P, cent)
    s8 = panier(P, lambda p: [k for k in cent(p) if not evite(p, k)])
    bb = np.array([np.mean([p["r"][k] for k in cent(p)]) for p in P])
    b8 = np.array([np.mean([p["r"][k] for k in cent(p) if not evite(p, k)]) for p in P])
    R["S8"] = (s8[0], b8 - bb, s8[2], s8[3]); R["base100"] = base
    # S9 : A = B = apport du moment choisi contre une exposition constante de même moyenne
    e = []
    for p in P:
        h = bar[max(0, p["f"] - 756):p["f"]]; h = h[np.isfinite(h)]
        e.append(2.0 if len(h) >= 252 and np.isfinite(bar[p["f"]]) and (h < bar[p["f"]]).mean() >= 0.8 else 1.0)
    e = np.array(e); q = np.array([p["qqq"] for p in P])
    an = np.array([p["mois"] for p in P])
    x = np.zeros(len(e))
    for m in (an < COUPE, an >= COUPE):
        if m.any():
            x[m] = (e[m] - e[m].mean()) * (q[m] - 0.03 / 12)
    x -= np.abs(np.diff(np.r_[1.0, e])) * mc.REF
    R["S9"] = (x, x, e, x + q)
    return R


def t_(x):
    return x.mean() / (x.std(ddof=1) / math.sqrt(len(x))) if x.std() > 0 else 0.0


def maxt(X, tir=5000, bloc=3, graine=7):
    """X : hypothèses x mois ; p unilatérale corrigée par le maximum des t (blocs mobiles, mêmes mois pour toutes)"""
    rng = np.random.default_rng(graine); n = X.shape[1]
    t = np.array([t_(x) for x in X]); Z = X - X.mean(1, keepdims=True)
    mx = np.empty(tir); sim = np.empty((tir, len(X)))
    for b in range(tir):
        i = (rng.integers(0, n, size=n // bloc + 1)[:, None] + np.arange(bloc)).ravel()[:n] % n
        Y = Z[:, i]; s = Y.std(1, ddof=1); s[s == 0] = 1
        sim[b] = Y.mean(1) / (s / math.sqrt(n))
    mx = sim.max(1)
    return t, (sim >= t).mean(0), np.array([(mx >= v).mean() for v in t])


def tableau(R, P, garde, noms=NOMS):
    m = np.array([garde(p["mois"]) for p in P])
    out = {}
    res = {c: maxt(np.array([R[n][j][m] for n in noms])) for j, c in ((0, "A"), (1, "B"))}
    q = np.array([p["qqq"] for p in P])[m]
    an = m.sum() / 12
    for z, n in enumerate(noms):
        o = {"mois": int(m.sum()), "titres_moy": round(float(R[n][2][m].mean()), 1), "net_an": round(100 * (np.prod(1 + R[n][3][m]) ** (1 / an) - 1), 1),
             "qqq_an": round(100 * (np.prod(1 + q) ** (1 / an) - 1), 1)}
        for j, c in ((0, "A"), (1, "B")):
            x = np.asarray(R[n][j][m], float); et = x.std(ddof=1) / math.sqrt(len(x))
            o[c] = {"pts_an": round(1200 * x.mean(), 2), "ic90": [float(round(1200 * (x.mean() - 1.645 * et), 1)), float(round(1200 * (x.mean() + 1.645 * et), 1))],
                    "t": round(res[c][0][z], 2), "p": round(res[c][1][z], 3), "p_corr": round(res[c][2][z], 3)}
        out[n] = o
    return out


def montre(tb):
    for n, o in tb.items():
        print(f"{n} titres {o['titres_moy']:6.1f} net/an {o['net_an']:6.1f} QQQ {o['qqq_an']:5.1f} | A {o['A']['pts_an']:6.2f} {o['A']['ic90']} t {o['A']['t']:5.2f} pc {o['A']['p_corr']:.3f} | B {o['B']['pts_an']:6.2f} {o['B']['ic90']} t {o['B']['t']:5.2f} pc {o['B']['p_corr']:.3f}")


if __name__ == "__main__":
    mode = sys.argv[2] if len(sys.argv) > 2 else "exploration"
    M, A, ces = charge()
    print("cours jusqu'au", M["dates"][-1], "achats", len(A), "cessions", len(ces), flush=True)
    S, S8, bar, cl = signaux(M, A, ces)
    print({n: len(v) for n, v in S.items()}, "S8", len(S8), "classés", {c: sum(v == c for v in cl.values()) for c in "OR"}, flush=True)
    P = prepare(M)
    # contrôles du moteur, sur l'exploration seulement
    E = [p for p in P if p["mois"] < COUPE]
    rng = np.random.default_rng(3)
    D = len(M["dates"])
    # tirage au sort sur (titre, mois) cotés
    zz = []
    for r in range(30):
        s = [(int(rng.choice(np.where(p["ok"])[0])), p["f"] + 1) for p in E for _ in range(20)]
        zz.append(t_(panier(E, actifs(s, 21))[1]))
    print("contrôle hasard : t moyen", round(float(np.mean(zz)), 2), "écart type", round(float(np.std(zz)), 2))
    s = []
    for p in E:
        w = np.where(p["ok"])[0]; b = w[p["r"][w] > p["comp"][w]]
        s += [(int(k), p["f"] + 1) for k in np.r_[rng.choice(b, 12), rng.choice(w, 28)]]
    print("contrôle signal truqué : t", round(t_(panier(E, actifs(s, 21))[1]), 1))
    out = {}
    R = toutes(M, E if mode == "exploration" else P, S, S8, bar)
    Q = E if mode == "exploration" else P
    out["exploration"] = tableau(R, Q, lambda m: m < COUPE); print("EXPLORATION 2010-2018"); montre(out["exploration"])
    if mode == "tout":
        out["cachee"] = tableau(R, Q, lambda m: m >= COUPE); print("PÉRIODE CACHÉE 2019-2026"); montre(out["cachee"])
        for n in NOMS:
            e, c = out["exploration"][n], out["cachee"][n]
            ok = lambda k: e[k]["pts_an"] > 0 and c[k]["pts_an"] > 0 and c[k]["p_corr"] < 0.05
            out.setdefault("verdict", {})[n] = "tient" if ok("A") and ok("B") else "piste" if ok("B") else "échec"
        print(out["verdict"])
        import pickle
        pickle.dump((R, [p["mois"] for p in P]), open("/tmp/v3.pkl", "wb"))
    if len(sys.argv) > 3:
        json.dump(out, open(sys.argv[3], "w"), ensure_ascii=False, indent=1, default=float)
