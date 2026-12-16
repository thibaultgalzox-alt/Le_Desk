#!/usr/bin/env python3
"""Suivi en direct, sans argent, de l'alpha 42 (meilleure du test du 16 déc. 2026, scripts/alphas_test.py).

Version testée gardée TELLE QUELLE : même moteur (scripts/alphas101), vwap = (H+B+C)/3, titres liquides
(au moins 1 M$ par jour sur 20 séances), les 20 premiers à parts égales, achat à l'ouverture qui suit le soir du
signal, revente à l'ouverture 10 séances plus tard (le soir de la 10e séance donne le panier suivant), frais du moteur
commun payés par chaque titre qui entre, écart avec QQQ sur les mêmes ouvertures.

Chaque soir de semaine (GitHub Actions, sans IA) : python3 scripts/alpha42_suivi.py ETAT.json
Le suivi s'arrête seul après FIN. Seuls les résultats obtenus après le 16 déc. 2026 comptent comme preuve.
"""
import datetime, json, math, os, sys, time
ICI = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, ICI)
sys.path.insert(0, os.path.join(ICI, "alphas101"))
import mesure_commune as mc
from alphas_test import yahoo

ALPHA, K, H = 42, 20, 10
FIN = "2027-06-16"


def charger():
    import pandas as pd
    univ = [l.strip() for l in open(os.path.join(ICI, "retro_univers.txt")) if l.strip()]
    p1 = int(time.time()) - 120 * 86400
    Q = yahoo("QQQ", p1)
    idx = pd.Index([r[0] for r in Q])
    cols = {k: {} for k in ("open", "high", "low", "close", "volume")}
    for t in univ:
        d = yahoo(t.replace(".", "-"), p1)
        time.sleep(0.2)
        if not d:
            continue
        ix = [r[0] for r in d]
        for j, k in enumerate(cols):
            cols[k][t] = pd.Series([r[j + 1] for r in d], index=ix)
    data = {k: pd.DataFrame(v).reindex(idx).astype(float) for k, v in cols.items()}
    return idx, pd.Series([r[1] for r in Q], index=idx), data


def main(chemin):
    import numpy as np
    import alphas as A
    etat = json.load(open(chemin)) if os.path.exists(chemin) else {"alpha": ALPHA, "debut": None, "periodes": []}
    auj = datetime.date.today().isoformat()
    if auj > FIN:
        print("Suivi terminé (", FIN, ")")
        return
    idx, qo, data = charger()
    dates = list(idx)
    d = dates[-1]
    T = list(data["close"].columns)
    O = data["open"]
    # 1. compléter les paniers ouverts (entrée et sortie lues dans les cours ajustés du jour)
    for p in etat["periodes"]:
        if p.get("net") is not None or p["signal"] not in dates:
            continue
        s = dates.index(p["signal"])
        if s + 1 < len(dates):
            p["entree"] = dates[s + 1]
        if s + 1 + H < len(dates):
            e, x = dates[s + 1], dates[s + 1 + H]
            r = [O.at[x, t] / O.at[e, t] - 1 for t in p["titres"]]
            r = [v for v in r if math.isfinite(v)]
            b = qo[x] / qo[e] - 1
            g = sum(r) / len(r)
            p.update({"sortie": x, "brut": round(g * 100, 3), "qqq": round(b * 100, 3),
                      "net": round((g - p["cout"] - b) * 100, 3)})
    # 2. nouveau panier le soir de la 10e séance du précédent (ou le premier soir)
    der = etat["periodes"][-1] if etat["periodes"] else None
    du = der is None or (der["signal"] in dates and dates.index(der["signal"]) + H <= len(dates) - 1)
    if du and (der is None or der["signal"] != d):
        vwap = (data["high"] + data["low"] + data["close"]) / 3
        sig = A.evaluate(ALPHA, data, sector=None, vwap=vwap).iloc[-1]
        dv = np.log10((data["close"] * data["volume"]).rolling(20, min_periods=15).mean().iloc[-1])
        fr = {t: mc.aller_retour(dv_log10=dv[t]) for t in T if math.isfinite(dv[t]) and dv[t] > 0}
        ok = [t for t in T if t in fr and math.isfinite(fr[t]) and math.isfinite(sig[t])]
        top = sorted(ok, key=lambda t: -sig[t])[:K]
        avant = set(der["titres"]) if der else set()
        cout = sum(fr[t] for t in top if t not in avant) / K
        en_retard = bool(der) and dates.index(der["signal"]) + H < len(dates) - 1
        etat["periodes"].append({"signal": d, "titres": top, "cout": round(cout, 5), "retard": en_retard})
        etat["debut"] = etat["debut"] or d
    finis = [p["net"] for p in etat["periodes"] if p.get("net") is not None]
    t = mc.nw_t(finis, retards=0) if len(finis) >= 3 else None
    etat["bilan"] = {"maj": d, "paniers_finis": len(finis),
                     "net_moyen": round(sum(finis) / len(finis), 3) if finis else None,
                     "net_cumule": round((math.prod(1 + v / 100 for v in finis) - 1) * 100, 2) if finis else None,
                     "gagnants": sum(1 for v in finis if v > 0), "t": round(t, 2) if t else None,
                     "frais": mc.texte_frais(), "fin": FIN}
    json.dump(etat, open(chemin, "w"), ensure_ascii=False, indent=1)
    print(json.dumps(etat["bilan"], ensure_ascii=False))


if __name__ == "__main__":
    main(sys.argv[1])
