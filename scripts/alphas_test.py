#!/usr/bin/env python3
"""Test à l'aveugle des « 101 Formulaic Alphas » (Kakushadze 2015) sur l'univers large de retro.py, plus le
test des réactions aux résultats sur ce même univers (16 déc. 2026).

Règles FIGÉES avant le premier calcul (ne pas les retoucher après avoir vu un résultat) :
  * Univers : scripts/retro_univers.txt (~1 030 actions US cotées aujourd'hui, biais de survivance).
  * Données : cours quotidiens Yahoo ajustés (ouverture, plus haut, plus bas, clôture, volume) depuis 2015.
    vwap remplacé par (plus haut + plus bas + clôture) / 3. Les alphas qui demandent un secteur, une industrie
    ou la capitalisation sont écartées (le moteur tiers les saute) : 82 alphas restent.
  * Portefeuille : achat seul. Le soir s, on classe les titres liquides (au moins 1 M$ échangés par jour en moyenne
    sur 20 séances) selon l'alpha ; on achète les 20 premiers à parts égales à l'ouverture de s+1, on revend à
    l'ouverture de s+1+h. Garde h = 1, 5 ou 10 séances, périodes sans chevauchement. 82 x 3 = 246 essais.
  * Frais : moteur commun (mesure_commune.aller_retour, Trade Republic 1 € par ordre sur 400 € plus l'écart selon
    la liquidité) payés en entier par chaque titre qui entre dans le panier ; un titre gardé d'une période à
    l'autre ne paie rien.
  * Mesure : écart net avec QQQ sur les mêmes ouvertures, t de Newey-West, p unilatéral (loi normale).
  * Découpage : 70 % des périodes pour l'apprentissage, 30 % finales jamais regardées avant le passage unique.
  * Sélection : Benjamini-Hochberg à 5 % sur les 246 essais (apprentissage). Réussite seulement si un essai retenu
    reste positif net et passe Benjamini-Hochberg à 5 % parmi les retenus sur la période cachée.
  * Réactions aux résultats (8-K rubrique 2.02 de la SEC, données de retro.py) : réaction = clôture du jour de
    réaction contre la veille, moins QQQ. Signaux : grosse baisse (sous le 10e centile de l'apprentissage),
    grosse hausse (au-dessus du 90e), toutes publications ; entrée à l'ouverture suivante, garde 1 ou 5 séances.
    6 essais, même découpage, Benjamini-Hochberg à part.

  python3 scripts/alphas_test.py collecte DOSSIER    (réseau, GitHub Actions)
  python3 scripts/alphas_test.py calcul DOSSIER [RETRO_DOSSIER]
"""
import datetime, json, math, os, sys, time, urllib.request
ICI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ICI)
sys.path.insert(0, os.path.join(ICI, "alphas101"))
import mesure_commune as mc

DEBUT = "2015-01-01"
CHAUFFE = 300            # séances de chauffe avant la première mesure
K = int(os.environ.get("ALPHAS_K", 20))
HORIZONS = (1, 5, 10)
PART_APPR = 0.70
Q_BH = 0.05


def yahoo(t, p1):
    u = f"https://query2.finance.yahoo.com/v8/finance/chart/{t}?period1={p1}&period2={int(time.time())}&interval=1d&events=div%2Csplit"
    for k in range(4):
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "LeDesk-alphas/1.0"}), timeout=60) as r:
                j = json.loads(r.read())
            break
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            time.sleep(2 * (k + 1) * (3 if e.code == 429 else 1))
        except Exception:
            time.sleep(2 * (k + 1))
    else:
        return None
    try:
        r = j["chart"]["result"][0]
        off = r["meta"].get("gmtoffset", 0)
        q = r["indicators"]["quote"][0]
        adj = r["indicators"].get("adjclose", [{}])[0].get("adjclose") or q["close"]
        out = []
        for i, ts in enumerate(r["timestamp"]):
            o, h, l, c, v, a = q["open"][i], q["high"][i], q["low"][i], q["close"][i], q["volume"][i], adj[i]
            if None in (o, h, l, c, a) or c <= 0 or o <= 0:
                continue
            f = a / c
            out.append([datetime.datetime.utcfromtimestamp(ts + off).strftime("%Y-%m-%d"),
                        round(o * f, 5), round(h * f, 5), round(l * f, 5), round(a, 5), int(v or 0)])
        return out
    except Exception:
        return None


def collecte(dos):
    os.makedirs(os.path.join(dos, "ohlc"), exist_ok=True)
    univ = [l.strip() for l in open(os.path.join(ICI, "retro_univers.txt")) if l.strip()]
    p1 = int(datetime.datetime.fromisoformat(DEBUT).timestamp())
    ok = 0
    for t in ["QQQ"] + univ:
        p = os.path.join(dos, "ohlc", t + ".json")
        if os.path.exists(p):
            ok += 1
            continue
        d = yahoo(t.replace(".", "-"), p1)
        if d:
            json.dump(d, open(p, "w"))
            ok += 1
        time.sleep(0.25)
    print(f"Cours : {ok} sur {len(univ) + 1}", flush=True)


# ---------------------------------------------------------------- statistiques
def p_unilat(t):
    return 0.5 * math.erfc(t / math.sqrt(2)) if t is not None else 1.0


def bh(ps, q=Q_BH):
    """Indices retenus par Benjamini-Hochberg."""
    n = len(ps)
    ordre = sorted(range(n), key=lambda i: ps[i])
    k = 0
    for r, i in enumerate(ordre, 1):
        if ps[i] <= q * r / n:
            k = r
    return set(ordre[:k])


def resume(x, h):
    import numpy as np
    x = np.asarray([v for v in x if math.isfinite(v)])
    if len(x) < 10:
        return None
    t = mc.nw_t(list(x))
    return {"n": int(len(x)), "moy": round(float(x.mean()) * 100, 4), "an": round(float(x.mean()) * 100 * 252 / h, 2),
            "t": round(t, 2) if t is not None else None, "p": p_unilat(t), "pos": round(float((x > 0).mean()), 3)}


# ---------------------------------------------------------------- calcul
def calcul(dos, retro_dos=None):
    import numpy as np, pandas as pd
    import alphas as A
    Q = json.load(open(os.path.join(dos, "ohlc", "QQQ.json")))
    idx = pd.Index([r[0] for r in Q])
    qo = pd.Series([r[1] for r in Q], index=idx)
    qc = pd.Series([r[4] for r in Q], index=idx)
    univ = [l.strip() for l in open(os.path.join(ICI, "retro_univers.txt")) if l.strip()]
    cols = {k: {} for k in ("open", "high", "low", "close", "volume")}
    for t in univ:
        p = os.path.join(dos, "ohlc", t + ".json")
        if not os.path.exists(p):
            continue
        d = json.load(open(p))
        if len(d) < CHAUFFE + 250:
            continue
        ix = [r[0] for r in d]
        for j, k in enumerate(("open", "high", "low", "close", "volume")):
            cols[k][t] = pd.Series([r[j + 1] for r in d], index=ix)
    data = {k: pd.DataFrame(v).reindex(idx).astype(float) for k, v in cols.items()}
    T = list(data["close"].columns)
    D, N = len(idx), len(T)
    print(f"{N} titres, {D} séances ({idx[0]} à {idx[-1]})", flush=True)
    vwap = (data["high"] + data["low"] + data["close"]) / 3
    dv = np.log10((data["close"] * data["volume"]).rolling(20, min_periods=15).mean().where(lambda x: x > 0))
    frais = np.vectorize(lambda v: mc.aller_retour(dv_log10=v) if math.isfinite(v) else np.nan)(dv.values).T
    liquide = np.isfinite(frais)
    O = data["open"].values.T
    QO = qo.values
    C = data["close"].values.T
    QC = qc.values

    # périodes sans chevauchement, apprentissage / cachée
    debut = CHAUFFE
    coupe = debut + int((D - 1 - debut) * PART_APPR)
    date_coupe = idx[coupe]
    print(f"Mesure de {idx[debut]}, apprentissage jusqu'au {date_coupe}, période cachée jusqu'au {idx[-1]}", flush=True)

    def periodes(h):
        # s = séance du signal (soir) ; entrée ouverture s+1, sortie ouverture s+1+h
        return list(range(debut, D - 1 - h, h))

    def backtest(sig, h):
        S = sig.reindex(columns=T).values.T
        brut, net, univ_eq, quand = [], [], [], []
        avant = set()
        for s in periodes(h):
            e, x = s + 1, s + 1 + h
            r_all = O[:, x] / O[:, e] - 1
            ok = np.isfinite(S[:, s]) & liquide[:, s] & np.isfinite(r_all)
            if ok.sum() < 3 * K:
                avant = set()
                continue
            cand = np.where(ok)[0]
            top = cand[np.argsort(-S[cand, s], kind="stable")[:K]]
            g = float(np.mean(r_all[top]))
            cout = float(sum(frais[i, s] for i in top if i not in avant)) / K
            avant = set(top.tolist())
            b = QO[x] / QO[e] - 1
            brut.append(g - b); net.append(g - cout - b)
            univ_eq.append(g - float(np.mean(r_all[cand])))
            quand.append(s)
        return np.array(brut), np.array(net), np.array(univ_eq), np.array(quand)

    essais = []
    sautees = {}
    t0 = time.time()
    for n in sorted(A.FORMULAS):
        try:
            sig = A.evaluate(n, data, sector=None, vwap=vwap)
        except A.Skip as e:
            sautees[n] = str(e)
            continue
        except Exception as e:
            sautees[n] = "erreur : " + str(e)[:80]
            continue
        for h in HORIZONS:
            brut, net, ueq, quand = backtest(sig, h)
            a = quand <= coupe - h - 1        # sortie avant la coupe
            c = quand >= coupe
            essais.append({"alpha": n, "h": h,
                           "appr": {"net": resume(net[a], h), "brut": resume(brut[a], h), "vs_univers_brut": resume(ueq[a], h)},
                           "_cache": {"net": resume(net[c], h), "brut": resume(brut[c], h), "vs_univers_brut": resume(ueq[c], h)}})
        print(f"  alpha {n} ({time.time() - t0:.0f} s)", flush=True)

    # sélection sur l'apprentissage seulement
    ps = [(e["appr"]["net"] or {}).get("p", 1.0) for e in essais]
    ret = bh(ps)
    for i, e in enumerate(essais):
        e["retenu"] = i in ret
    # passage unique sur la période cachée
    sel = [i for i in range(len(essais)) if essais[i]["retenu"]]
    ret_c = bh([(essais[i]["_cache"]["net"] or {}).get("p", 1.0) for i in sel]) if sel else set()
    reussites = [essais[sel[j]] for j in ret_c if (essais[sel[j]]["_cache"]["net"] or {}).get("moy", -1) > 0]
    for e in essais:
        e["cache"] = e.pop("_cache")
    top_appr = sorted(essais, key=lambda e: -((e["appr"]["net"] or {}).get("t") or -99))[:10]
    top_brut_appr = sorted(essais, key=lambda e: -((e["appr"]["brut"] or {}).get("t") or -99))[:10]
    nb_pos_brut = sum(1 for e in essais if (e["appr"]["brut"] or {}).get("moy", -1) > 0)
    nb_pos_net = sum(1 for e in essais if (e["appr"]["net"] or {}).get("moy", -1) > 0)

    def court(e):
        return {"alpha": e["alpha"], "h": e["h"], "appr_net": e["appr"]["net"], "appr_brut": e["appr"]["brut"],
                "cache_net": e["cache"]["net"], "cache_brut": e["cache"]["brut"], "cache_vs_univers_brut": e["cache"]["vs_univers_brut"]}

    out = {"date": datetime.date.today().isoformat(), "titres": N, "seances": D, "mesure_debut": idx[debut],
           "coupe": date_coupe, "fin": idx[-1], "frais": mc.texte_frais(), "biais": mc.BIAIS_SURVIVANCE,
           "essais": len(essais), "alphas_testees": len(essais) // len(HORIZONS), "sautees": sautees,
           "appr_positifs_brut": nb_pos_brut, "appr_positifs_net": nb_pos_net,
           "retenus_appr": [court(essais[i]) for i in sel], "reussites": [court(e) for e in reussites],
           "verdict": "REUSSITE" if reussites else "ECHEC",
           "top10_appr_net": [court(e) for e in top_appr], "top10_appr_brut": [court(e) for e in top_brut_appr]}

    # ------------------------------------------------ réactions aux résultats, univers large
    rp = os.path.join(retro_dos or "", "resultats.json")
    if retro_dos and os.path.exists(rp):
        RES = json.load(open(rp))
        ti = {t: k for k, t in enumerate(T)}
        dates = list(idx)
        import bisect
        ev = []
        for t, lst in RES.items():
            if t not in ti:
                continue
            k = ti[t]
            for ac in lst:
                d, hh = ac[:10], int(ac[11:13] or 0)
                e = bisect.bisect_left(dates, d)
                if e >= D:
                    continue
                if dates[e] == d and hh >= 20:   # après la clôture de New York (heure UTC)
                    e += 1
                r = e                               # jour de réaction
                if r < 1 or r + 7 >= D:
                    continue
                R = C[k, r] / C[k, r - 1] - QC[r] / QC[r - 1]
                if not math.isfinite(R) or not liquide[k, r]:
                    continue
                ev.append((r, k, R))
        ev.sort()
        appr = [x for x in ev if x[0] + 7 < coupe]
        bas = float(np.quantile([x[2] for x in appr], 0.10))
        haut = float(np.quantile([x[2] for x in appr], 0.90))
        rx = {"evenements": len(ev), "seuil_baisse": round(bas * 100, 2), "seuil_hausse": round(haut * 100, 2), "essais": []}
        for nom, f in (("grosse baisse", lambda R: R <= bas), ("grosse hausse", lambda R: R >= haut), ("toutes", lambda R: True)):
            for h in (1, 5):
                xa, xc = [], []
                for r, k, R in ev:
                    if not f(R):
                        continue
                    e, x = r + 1, r + 1 + h
                    g = O[k, x] / O[k, e] - 1 - frais[k, r] - (QO[x] / QO[e] - 1)
                    if not math.isfinite(g):
                        continue
                    (xa if x < coupe else xc if r >= coupe else []).append(g)
                rx["essais"].append({"signal": nom, "h": h, "appr_net": resume(xa, h), "cache_net": resume(xc, h)})
        pa = [(e["appr_net"] or {}).get("p", 1.0) for e in rx["essais"]]
        ra = bh(pa)
        selr = sorted(ra)
        rc = bh([(rx["essais"][i]["cache_net"] or {}).get("p", 1.0) for i in selr]) if selr else set()
        for i, e in enumerate(rx["essais"]):
            e["retenu"] = i in ra
            e["reussite"] = i in ra and selr.index(i) in rc and (e["cache_net"] or {}).get("moy", -1) > 0
        rx["verdict"] = "REUSSITE" if any(e["reussite"] for e in rx["essais"]) else "ECHEC"
        out["reactions_resultats"] = rx
    json.dump(out, open(os.path.join(dos, "alphas.json"), "w"), ensure_ascii=False, separators=(",", ":"))
    print("Verdict alphas :", out["verdict"], "| retenus sur l'apprentissage :", len(sel), flush=True)


if __name__ == "__main__":
    if sys.argv[1] == "collecte":
        collecte(sys.argv[2])
    else:
        calcul(sys.argv[2], sys.argv[3] if len(sys.argv) > 3 else None)
