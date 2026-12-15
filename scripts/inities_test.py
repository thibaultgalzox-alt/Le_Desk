#!/usr/bin/env python3
"""Test à l'aveugle du modèle « initiés groupés v2 » sur les données de la branche recherche-inities-donnees.

  python3 scripts/inities_test.py DOSSIER_DONNEES [etude|grille|marche|tout]

Les règles d'évaluation sont fixées ici avant de regarder les résultats :
  * entrée à l'ouverture de la séance qui suit le jour de dépôt à la SEC (jamais avant que l'info soit publique) ;
  * frais : 0,5 % aller-retour fixes (1 € par ordre sur une ligne d'environ 400 €) + écart achat-vente selon le
    montant échangé chaque jour sur le titre (0,1 % à 1,2 % aller-retour), titres sous 1 M$ par jour écartés ;
  * référence : SPY (S&P 500) et QQQ, dividendes compris ; argent non placé = SPY ;
  * marche en avant : chaque année Y, les réglages sont choisis sur les seules années précédentes, puis appliqués à Y.
"""
import csv, gzip, json, math, os, sys
import numpy as np
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mesure_commune as mc

DOS = sys.argv[1] if len(sys.argv) > 1 else "ri"
FIXE_RT = mc.fixe_rt()   # moteur de frais commun : 2 ordres à 1 € sur une ligne de 400 €


def spread_rt(dv):
    """écart achat-vente aller-retour estimé selon le montant échangé (log10 $ par jour, moyenne 20 séances)"""
    return np.vectorize(mc.ecart_rt, otypes=[float])(dv)   # barème du moteur commun


# ---------------------------------------------------------------- chargement
def charger(dos=DOS):
    ix = json.load(open(os.path.join(dos, "cours_index.json")))
    dates, tickers = ix["dates"], ix["tickers"]
    RC, RO, DV = [], [], []
    for b in range(ix["lots"]):
        z = np.load(os.path.join(dos, f"cours_{b}.npz"))
        RC.append(z["rc"].astype(np.float32)); RO.append(z["ro"].astype(np.float32)); DV.append(z["dv"].astype(np.float32))
    RC, RO, DV = np.vstack(RC), np.vstack(RO), np.vstack(DV)
    RC[np.abs(RC) > 3] = np.nan
    RO[np.abs(RO) > 3] = np.nan
    # indice cumulé (log) de clôture ajustée, NaN avant cotation ou trou
    LC = np.nancumsum(np.log1p(np.nan_to_num(RC, nan=0.0)), axis=1)
    vivant = np.isfinite(DV) | np.isfinite(RC)
    first = np.argmax(vivant, axis=1)
    for k in range(len(tickers)):
        LC[k, :first[k]] = np.nan
    # montant échangé lissé 20 séances
    dv = np.where(np.isfinite(DV), DV, np.nan)
    cs = np.nancumsum(np.nan_to_num(dv), axis=1); cn = np.cumsum(np.isfinite(dv), axis=1)
    DV20 = np.full_like(dv, np.nan)
    DV20[:, 20:] = (cs[:, 20:] - cs[:, :-20]) / np.maximum(cn[:, 20:] - cn[:, :-20], 1)
    return {"dates": dates, "tickers": tickers, "ti": {t: i for i, t in enumerate(tickers)}, "RC": RC, "RO": RO, "LC": LC, "DV20": DV20,
            "di": {d: i for i, d in enumerate(dates)}}


def achats(dos=DOS):
    L = []
    with gzip.open(os.path.join(dos, "achats.tsv.gz"), "rt") as f:
        for r in csv.reader(f, delimiter="\t"):
            try:
                n, px, apres = float(r[8]), float(r[9]), float(r[10] or 0)
            except ValueError:
                continue
            if n <= 0 or px <= 0 or not r[2]:
                continue
            L.append({"cik": r[0], "t": r[1], "dep": r[2], "dT": r[3] or r[2], "qui": r[4], "nom": r[5], "rel": r[6], "titre": r[7],
                      "n": n, "px": px, "v": n * px, "apres": apres, "di": r[11], "plan": r[12] == "1"})
    # doublons (4/A qui répète un 4) : même personne, même jour de transaction, même nombre et prix
    vus, U = set(), []
    for a in sorted(L, key=lambda a: a["dep"]):
        k = (a["t"], a["qui"], a["dT"], round(a["n"]), round(a["px"], 2))
        if k not in vus:
            vus.add(k); U.append(a)
    return U


def cessions(dos=DOS):
    out = {}
    with gzip.open(os.path.join(dos, "cessions.tsv.gz"), "rt") as f:
        for r in csv.reader(f, delimiter="\t"):
            out.setdefault(r[0], []).append((r[1], float(r[2])))
    for k in out:
        out[k].sort()
    return out


# ---------------------------------------------------------------- épisodes (grappes) et leurs caractéristiques
def episodes(M, A, C, W=30, min_v=10_000, cond_p=2, cond_v=250_000, sans_plan=True, sans_fonds=False):
    """une grappe = suite d'achats d'une même société espacés de moins de W jours ;
    signal le jour de dépôt où (personnes >= cond_p ou montant >= cond_v) devient vrai pour la première fois.
    Renvoie la liste des grappes avec l'ancre (cours moyen payé, en log du cours ajusté) et les caractéristiques connues ce jour-là."""
    import bisect, datetime
    dates, ti, LC, DV20 = M["dates"], M["ti"], M["LC"], M["DV20"]
    D = len(dates)
    # historique des mois d'achat de chaque personne (achats « routiniers »)
    mois = {}
    for a in A:
        mois.setdefault(a["qui"], set()).add(a["dT"][:7])

    def oppo(a):
        y, m = int(a["dT"][:4]), a["dT"][5:7]
        return not any(f"{y - k}-{m}" in mois.get(a["qui"], ()) for k in (1, 2, 3))
    par = {}
    for a in A:
        if a["t"] not in ti or a["v"] < min_v or (sans_plan and a["plan"]):
            continue
        if sans_fonds and a["rel"] == "T":
            continue
        par.setdefault(a["t"], []).append(a)
    out = []
    for t, L in par.items():
        k = ti[t]
        L.sort(key=lambda a: a["dep"])
        i = 0
        while i < len(L):
            # épisode : achats consécutifs espacés de moins de W jours (date de dépôt)
            j = i + 1
            while j < len(L) and (datetime.date.fromisoformat(L[j]["dep"]) - datetime.date.fromisoformat(L[j - 1]["dep"])).days < W:
                j += 1
            ep = L[i:j]
            i = j
            # jour du signal : premier jour de dépôt où la condition est vraie sur la fenêtre glissante de W jours
            sig = None
            for d in sorted({a["dep"] for a in ep}):
                lim = (datetime.date.fromisoformat(d) - datetime.timedelta(days=W)).isoformat()
                fen = [a for a in ep if lim < a["dep"] <= d]
                if len({a["qui"] for a in fen}) >= cond_p or sum(a["v"] for a in fen) >= cond_v:
                    sig, F = d, fen
                    break
            if not sig:
                continue
            e = bisect.bisect_right(dates, sig)          # séance d'entrée (ouverture)
            if e >= D - 1 or e < 260 or not np.isfinite(LC[k, e - 1]):
                continue
            # ancre : cours de clôture ajusté le jour de chaque transaction, pondéré par le montant
            w, s = 0.0, 0.0
            for a in F:
                x = bisect.bisect_right(dates, a["dT"]) - 1
                if 0 <= x < D and np.isfinite(LC[k, x]):
                    w += a["v"]; s += a["v"] * LC[k, x]
            if w == 0:
                continue
            anc = s / w
            pers = {a["qui"] for a in F}
            dpo = [a["n"] / (a["apres"] - a["n"]) for a in F if a["apres"] > a["n"] * 1.001]
            ces = C.get(L[0]["cik"], [])
            lim180 = (datetime.date.fromisoformat(sig) - datetime.timedelta(days=180)).isoformat()
            vend = sum(v for d, v in ces if lim180 < d <= sig)
            rel = "".join(a["rel"] for a in F)
            out.append({
                "t": t, "k": k, "sig": sig, "e": e, "anc": anc,
                # toutes les dates de dépôt de l'épisode (les achats suivants déplacent l'ancre dans la simulation)
                "suite": [(bisect.bisect_right(dates, a["dep"]), bisect.bisect_right(dates, a["dT"]) - 1, a["v"]) for a in ep if a["dep"] > sig],
                "nP": len(pers), "V": sum(a["v"] for a in F), "ceo": int("C" in rel), "cfo": int("F" in rel),
                "dirig": len({a["qui"] for a in F if any(c in a["rel"] for c in "OCF")}),
                "admin": len({a["qui"] for a in F if "D" in a["rel"]}),
                "fonds": int(all(a["rel"] == "T" for a in F)),
                "dOwn": min(max(dpo), 10) if dpo else 0.0,
                "opp": sum(a["v"] for a in F if oppo(a)) / max(1, sum(a["v"] for a in F)),
                "r3": float(LC[k, e - 1] - LC[k, e - 64]) if np.isfinite(LC[k, e - 64]) else np.nan,
                "r12": float(LC[k, e - 1] - LC[k, e - 253]) if e >= 253 and np.isfinite(LC[k, e - 253]) else np.nan,
                "dv": float(DV20[k, e - 1]), "vend": vend, "dist0": float(LC[k, e - 1] - anc),
                "retard": float(np.mean([(datetime.date.fromisoformat(a["dep"]) - datetime.date.fromisoformat(a["dT"][:10])).days for a in F if a["dT"][:10] <= a["dep"]] or [0])),
            })
    out.sort(key=lambda g: (g["e"], g["t"]))
    return out


def rendement(M, k, e, x):
    """achat à l'ouverture de la séance e, revente à la clôture de la séance x (log)"""
    LC, RO = M["LC"], M["RO"]
    if x >= len(M["dates"]) or not np.isfinite(LC[k, x]) or not np.isfinite(LC[k, e - 1]):
        return np.nan
    ro = RO[k, e] if np.isfinite(RO[k, e]) else 0.0
    return float(LC[k, x] - LC[k, e - 1] - math.log1p(ro))


def tstat_mensuel(vals, mois):
    """t de Student sur les moyennes mensuelles (les grappes d'un même mois ne sont pas indépendantes)"""
    g = {}
    for v, m in zip(vals, mois):
        g.setdefault(m, []).append(v)
    mm = [float(np.mean(g[m])) for m in sorted(g)]
    if len(mm) < 6:
        return np.nan
    # 15 déc. 2026 : Newey-West sur les mois dans l'ordre, 3 retards (garde de 63 séances = 3 mois qui se chevauchent)
    t = mc.nw_t(mm, retards=3)
    return float(t) if t is not None else np.nan


def ancre_courante(M, g, x):
    """ancre (log) au soir de la séance x : achats de l'épisode déjà publiés, pondérés par le montant"""
    LC = M["LC"]
    a, w = g["anc"] * g["V"], g["V"]
    for ep, xt, v in g["suite"]:
        if ep <= x and xt >= 0 and np.isfinite(LC[g["k"], xt]):
            a += v * LC[g["k"], xt]; w += v
    return a / w


def frais_rt(M, k, x):
    s = spread_rt(np.array([M["DV20"][k, x - 1]]))[0]
    return FIXE_RT + s if np.isfinite(s) else np.nan


# ---------------------------------------------------------------- étude 1 : l'idée de tHIBS (achat ancien, cours resté proche du prix payé)
AGES = (0, 21, 42, 63, 126, 189, 252, 378, 504)
BACS = [(-9, -0.30), (-0.30, -0.15), (-0.15, -0.05), (-0.05, 0.05), (0.05, 0.15), (0.15, 0.30), (0.30, 9)]


def etude_ancre(M, G, H=63, debut="2010-01-01", fin="9999"):
    spy = M["ti"]["SPY"]
    D = len(M["dates"])
    rows = []
    for g in G:
        if not (debut <= g["sig"] < fin):
            continue
        k = g["k"]
        for a in AGES:
            x0 = g["e"] + a          # entrée à l'ouverture de x0, décidée au soir de x0-1
            if x0 + H >= D:
                break
            if not np.isfinite(M["LC"][k, x0 - 1]):
                break
            dist = math.exp(M["LC"][k, x0 - 1] - ancre_courante(M, g, x0 - 1)) - 1
            r = rendement(M, k, x0, x0 + H - 1); rb = rendement(M, spy, x0, x0 + H - 1)
            f = frais_rt(M, k, x0)
            if not (np.isfinite(r) and np.isfinite(rb) and np.isfinite(f)):
                continue
            rows.append((a, dist, math.expm1(r) - math.expm1(rb) - f, M["dates"][x0][:7]))
    res = {}
    for a in AGES:
        for lo, hi in BACS:
            sel = [(x[2], x[3]) for x in rows if x[0] == a and lo <= x[1] < hi]
            if len(sel) < 30:
                continue
            v = np.array([s[0] for s in sel])
            res[f"{a}|{lo:+.2f}..{hi:+.2f}"] = {"n": len(v), "ecart_net_%": round(100 * v.mean(), 2), "median_%": round(100 * float(np.median(v)), 2),
                                                 "justes_%": round(100 * float((v > 0).mean())), "t": round(tstat_mensuel(v, [s[1] for s in sel]), 2)}
    return res


# ---------------------------------------------------------------- note de chaque grappe, apprise à l'aveugle
CARAC = ["lnP", "lnV", "ceo", "cfo", "dirig", "admin", "fonds", "lOwn", "opp", "r3", "r12", "dv", "lvend", "dist0", "retard"]


def vecteur(g):
    c = lambda v, a, b: float(min(max(v, a), b)) if np.isfinite(v) else 0.0
    return [math.log(g["nP"]), math.log10(max(g["V"], 1e4)), g["ceo"], g["cfo"], min(g["dirig"], 5), min(g["admin"], 5), g["fonds"],
            math.log1p(g["dOwn"]), g["opp"], c(g["r3"], -1.5, 1), c(g["r12"], -2, 1.5), c(g["dv"], 5, 10), math.log10(1 + g["vend"]),
            c(g["dist0"], -0.5, 0.5), c(g["retard"], 0, 30)]


def etiquette(M, g, H=63):
    spy = M["ti"]["SPY"]
    x = g["e"] + H - 1
    r, rb, f = rendement(M, g["k"], g["e"], x), rendement(M, spy, g["e"], x), frais_rt(M, g["k"], g["e"])
    if not (np.isfinite(r) and np.isfinite(rb) and np.isfinite(f)):
        return np.nan
    return float(np.clip(math.expm1(r) - math.expm1(rb) - f, -1, 1))


def notes_aveugles(M, G, H=63, lam=30.0, premier=2012):
    """pour chaque année Y, régression ridge apprise sur les grappes dont le résultat à H séances était connu avant le 1er janvier Y ;
    note = rendement net attendu (en %). Les grappes avant `premier` n'ont pas de note."""
    X = np.array([vecteur(g) for g in G]); y = np.array([etiquette(M, g, H) for g in G])
    fin = np.array([M["dates"][min(len(M["dates"]) - 1, g["e"] + H)] for g in G])
    an = np.array([int(g["sig"][:4]) for g in G])
    note = np.full(len(G), np.nan); poids = {}
    for Y in range(premier, an.max() + 1):
        tr = (fin < f"{Y}-01-01") & np.isfinite(y)
        if tr.sum() < 300:
            continue
        mu, sd = X[tr].mean(0), X[tr].std(0) + 1e-9
        Z = (X[tr] - mu) / sd
        yy = y[tr] - y[tr].mean()
        b = np.linalg.solve(Z.T @ Z + lam * np.eye(Z.shape[1]), Z.T @ yy)
        sel = an == Y
        note[sel] = 100 * (((X[sel] - mu) / sd) @ b + y[tr].mean())
        poids[Y] = {c: round(float(v) * 100, 2) for c, v in zip(CARAC, b)}
    for g, n in zip(G, note):
        g["note"] = float(n)
    return poids


# ---------------------------------------------------------------- portefeuille
def simule(M, G, cfg, debut="2012-01-01"):
    """cfg : K lignes, xin (écart max au-dessus du prix payé pour entrer), amax (âge max de la grappe en séances pour une entrée tardive),
    hmax (séances gardées au plus), xout (sortie si le cours dépasse le prix payé de xout), smin (note minimale), filtre(g) -> bool.
    Chaque ligne reçoit 1/K du capital à l'entrée ; l'argent libre est placé en SPY. Frais à l'achat et à la revente."""
    dates, LC, RO = M["dates"], M["LC"], M["RO"]
    D = len(dates)
    spy = M["ti"]["SPY"]
    K, xin, amax, hmax, xout, smin = cfg["K"], cfg["xin"], cfg["amax"], cfg["hmax"], cfg["xout"], cfg.get("smin", -99)
    filt = cfg.get("filtre")
    cand = [g for g in G if g["sig"] >= debut and (filt is None or filt(g)) and (np.isfinite(g.get("note", np.nan)) and g["note"] >= smin or smin <= -99)]
    x0 = M["di"].get(debut) or next(i for i, d in enumerate(dates) if d >= debut)
    cash, pos, pending = 1.0, [], []
    actifs, ci = [], 0
    pris = set()
    val = np.zeros(D); nb = np.zeros(D); ntr = 0
    sret = lambda x: math.expm1(LC[spy, x] - LC[spy, x - 1])
    for x in range(x0, D):
        # 1. mouvements du jour
        cash *= 1 + sret(x)
        for p in pos:
            k = p["k"]
            if p["x"] == x:     # achat à l'ouverture
                ro = RO[k, x] if np.isfinite(RO[k, x]) else 0.0
                p["v"] *= math.exp(LC[k, x] - LC[k, x - 1]) / (1 + ro) if np.isfinite(LC[k, x]) else 1
            elif np.isfinite(LC[k, x]) and np.isfinite(LC[k, x - 1]):
                p["v"] *= math.exp(LC[k, x] - LC[k, x - 1])
        tot = cash + sum(p["v"] for p in pos)
        val[x] = tot; nb[x] = len(pos)
        # 2. sorties au soir
        reste = []
        for p in pos:
            g = p["g"]; k = p["k"]
            dist = math.expm1(LC[k, x] - ancre_courante(M, g, x)) if np.isfinite(LC[k, x]) else 0
            if x - p["x"] + 1 >= hmax or dist >= xout or x == D - 1 and False:
                cash += p["v"] * (1 - p["f"] / 2)
            else:
                reste.append(p)
        pos = reste
        # 3. entrées pour l'ouverture de demain
        if x + 1 >= D:
            break
        while ci < len(cand) and cand[ci]["e"] <= x + 1:
            actifs.append(cand[ci]); ci += 1
        actifs = [g for g in actifs if x + 1 - g["e"] <= amax and id(g) not in pris]
        libres = K - len(pos)
        if libres > 0 and actifs:
            tenus = {p["k"] for p in pos}
            ok = []
            for g in actifs:
                k = g["k"]
                if k in tenus or not np.isfinite(LC[k, x]):
                    continue
                dist = math.expm1(LC[k, x] - ancre_courante(M, g, x))
                if dist > xin:
                    continue
                f = frais_rt(M, k, x + 1)
                if not np.isfinite(f):
                    continue
                ok.append((g.get("note", 0) if np.isfinite(g.get("note", np.nan)) else 0, g, f))
            ok.sort(key=lambda z: -z[0])
            for _, g, f in ok[:libres]:
                mise = tot / K
                if cash < mise * 0.5:
                    break
                mise = min(mise, cash)
                cash -= mise
                pos.append({"g": g, "k": g["k"], "x": x + 1, "v": mise * (1 - f / 2), "f": f})
                pris.add(id(g)); ntr += 1
    val = val[x0:]
    return {"val": val, "dates": dates[x0:], "nb": nb[x0:], "trades": ntr}


def bilan(M, s, ref="SPY"):
    dates, val = s["dates"], s["val"]
    k = M["ti"][ref]
    LC = M["LC"][k, M["di"][dates[0]]:M["di"][dates[-1]] + 1]
    b = np.exp(LC - LC[0])
    out = {}
    ans = sorted({d[:4] for d in dates})
    for a in ans:
        ix = [i for i, d in enumerate(dates) if d[:4] == a]
        i0 = max(0, ix[0] - 1)
        out[a] = (round(100 * (val[ix[-1]] / val[i0] - 1), 1), round(100 * (b[ix[-1]] / b[i0] - 1), 1))
    n = len(val) / 252
    cagr = (val[-1] / val[0]) ** (1 / n) - 1; cb = (b[-1] / b[0]) ** (1 / n) - 1
    dd = float((val / np.maximum.accumulate(val) - 1).min()); ddb = float((b / np.maximum.accumulate(b) - 1).min())
    dr = np.diff(np.log(val)) - np.diff(np.log(b))
    return {"annuel_%": round(100 * cagr, 2), ref + "_%": round(100 * cb, 2), "ecart_pts": round(100 * (cagr - cb), 2),
            "t_ecart": round(float(mc.nw_t(list(dr), retards=21) or 0.0), 2),
            "pire_baisse_%": round(100 * dd, 1), ref + "_pire_%": round(100 * ddb, 1), "par_an": out,
            "lignes_moy": round(float(s["nb"].mean()), 1), "achats_par_an": round(s["trades"] / n, 1)}
