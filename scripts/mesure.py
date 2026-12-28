#!/usr/bin/env python3
"""Mesure honnête des signaux du Desk face à QQQ (GitHub Actions, gratuit).

Trois portefeuilles fictifs, reconstruits séance par séance avec les cours Yahoo :
  - scanner : chaque signal du scanner (data/meta/suivi.json) pris dans le sens de sa lecture, gardé 5 séances ;
  - retenus : les 5 retenus du jour seulement ;
  - idees   : les idées notées dans « Mes idées » (data/idees/main.json), gardées jusqu'à leur échéance ;
  - inities : les grappes d'achats d'initiés (data/meta/inities.json, branche donnees-inities), gardées 10 séances.
Poids égal entre les positions ouvertes, 0 % les jours sans position, frais du moteur commun (mesure_commune.py).

Puis :
  - le rapport QuantStats (rendement, volatilité, Sharpe, Sortino, pire baisse, régularité, alpha et bêta contre QQQ) ;
  - la décomposition par facteurs Ken French (marché, taille, valeur, momentum, retournement à court terme),
    avec des ETF de remplacement pour les séances que Ken French n'a pas encore publiées.
Écrit data/meta/mesure.json dans la branche donnees-mesure ; le serveur Cloudflare le recopie dans le dépôt de données
(route /mesure-copier). Les signaux et les idées sont lus par le serveur (route /mesure-donnees), le dépôt de données étant privé.
"""
import base64
import datetime
import io
import json
import math
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from zoneinfo import ZoneInfo
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mesure_commune as mc
import jeton_serveur

SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev")
TOK = os.environ.get("GITHUB_TOKEN", "")
REPO = os.environ.get("GITHUB_REPOSITORY", "thibaultgalzox-alt/Le_Desk")
BRANCHE, OUT = "donnees-mesure", "data/meta/mesure.json"
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36", "Accept": "*/*"}
FRAIS = mc.REF         # aller-retour, moteur de frais commun (Trade Republic)
GARDE = {"scanner": 5, "retenus": 5, "inities": 10}
MIN_JOURS = 60         # en dessous, rien d'annualisé n'a de sens
MIN_REG = 40           # séances minimum pour la régression par facteurs
KF = "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/"
ETF = ["QQQ", "SPY", "IWM", "IWD", "IWF", "MTUM"]
ERREURS, SOURCES = [], {}
YAHOO_DIRECT = True
NOMS = {"scanner": "Scanner, tous les signaux", "retenus": "Scanner, les 5 retenus", "idees": "Tes idées",
        "inities": "Achats d'initiés groupés"}
FACT = {"mkt": "Marché", "smb": "Petites capitalisations", "hml": "Valeur (titres bon marché)", "mom": "Momentum (gagnants récents)",
        "rev": "Retournement à court terme"}

METHODE = ("Portefeuilles fictifs : chaque signal est pris à l'ouverture de la séance qui suit (le cours noté pour une de tes idées), "
           "dans le sens de sa lecture (une lecture baissière compte comme une vente à découvert), gardé 5 séances (10 pour les initiés, "
           "la durée du pari pour une idée), poids égal entre les positions ouvertes, 0 % les jours sans position, " + mc.texte_frais() + ". "
           "Écarts jugés avec le t de Newey-West (positions qui se chevauchent) et un bootstrap par blocs. " + mc.BIAIS_SURVIVANCE + " "
           "Indicateurs calculés par QuantStats, comparés à QQQ sur les mêmes séances. Décomposition : régression des rendements quotidiens "
           "sur les facteurs de Ken French (Dartmouth) ; pour les séances pas encore publiées, ETF de remplacement "
           "(SPY pour le marché, IWM moins SPY pour la taille, IWD moins IWF pour la valeur, MTUM moins SPY pour le momentum). "
           "Ce n'est pas un conseil.")


# ---------------------------------------------------------------- réseau
def get(url, essais=3, delai=3, timeout=40, brut=False, entetes=None):
    err = None
    for k in range(essais):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=entetes or UA), timeout=timeout) as r:
                b = r.read()
                return b if brut else b.decode("utf-8", "replace")
        except Exception as e:
            err = e
            time.sleep(delai * (k + 1))
    ERREURS.append(f"{url.split('?')[0]} : {err}")
    return None


def ysym(t):
    # BRK.B s'écrit BRK-B chez Yahoo ; AC.PA garde son point (suffixe de Bourse)
    a, _, b = t.partition(".")
    return a + "-" + b if b and len(b) == 1 else t


def yahoo(t, p1):
    """{date: (ouverture ajustée, clôture ajustée)}"""
    global YAHOO_DIRECT
    s = urllib.parse.quote(ysym(t))
    b = None
    if YAHOO_DIRECT:  # Yahoo refuse souvent GitHub Actions (429) : au premier refus, tout passe par le serveur (route /yh)
        b = get(f"https://query2.finance.yahoo.com/v8/finance/chart/{s}?period1={p1}&period2={int(time.time())}&interval=1d&events=div%2Csplit", essais=1)
        if not b:
            YAHOO_DIRECT = False
            ERREURS.pop()
    if not b:
        b = get(SERVEUR + "/yh?" + urllib.parse.urlencode({"s": ysym(t), "d": p1}))
    if not b:
        return {}
    try:
        r = json.loads(b)["chart"]["result"][0]
        off = r["meta"].get("gmtoffset", 0)
        q = r["indicators"]["quote"][0]
        adj = r["indicators"].get("adjclose", [{}])[0].get("adjclose") or q["close"]
        out = {}
        for i, ts in enumerate(r["timestamp"]):
            c, o, a = q["close"][i], q["open"][i], adj[i]
            if c is None or o is None or a is None or c <= 0 or o <= 0:
                continue
            out[datetime.datetime.fromtimestamp(ts + off, datetime.timezone.utc).strftime("%Y-%m-%d")] = (o * a / c, a)
        return out
    except Exception as e:
        ERREURS.append(f"Yahoo {t} : {e}")
        return {}


def ken_french():
    """{date: {mkt, smb, hml, rf, mom, rev}} en rendements décimaux"""
    F = {}
    for fic, cols in (("F-F_Research_Data_Factors_daily_CSV.zip", ("mkt", "smb", "hml", "rf")),
                      ("F-F_Momentum_Factor_daily_CSV.zip", ("mom",)), ("F-F_ST_Reversal_Factor_daily_CSV.zip", ("rev",))):
        b = get(KF + fic, brut=True)
        if not b:
            continue
        try:
            z = zipfile.ZipFile(io.BytesIO(b))
            txt = z.read(z.namelist()[0]).decode("latin-1")
        except Exception as e:
            ERREURS.append(f"Ken French {fic} : {e}")
            continue
        n = 0
        for ligne in txt.splitlines():
            p = [x.strip() for x in ligne.split(",")]
            if len(p) < len(cols) + 1 or len(p[0]) != 8 or not p[0].isdigit():
                continue
            d = f"{p[0][:4]}-{p[0][4:6]}-{p[0][6:]}"
            try:
                vals = [float(x) / 100 for x in p[1:1 + len(cols)]]
            except ValueError:
                continue
            if any(v <= -0.99 for v in vals):  # valeurs manquantes (-99.99)
                continue
            F.setdefault(d, {}).update(dict(zip(cols, vals)))
            n += 1
        SOURCES["Ken French " + cols[0]] = f"{n} séances"
    return F


# ---------------------------------------------------------------- portefeuilles
def positions(cle, donnees, inities, dates):
    """[(titre, sens, indice de la 1re séance, nombre de séances, cours d'entrée ou None)]"""
    P = []

    def apres(d, inclus=False):
        return next((i for i, x in enumerate(dates) if x > d or (inclus and x == d)), None)

    if cle in ("scanner", "retenus"):
        for s in donnees.get("scanner") or []:
            if not s.get("dir") or (cle == "retenus" and s.get("rang") != "retenu"):
                continue
            i = apres(s["au"])
            if i is not None:
                P.append((s["t"], s["dir"], i, GARDE[cle], None))
    elif cle == "idees":
        for s in donnees.get("idees") or []:
            if not s.get("dir") or not s.get("t") or not s.get("at"):
                continue
            # noté avant la clôture de New York (16 h) : la séance du jour compte, depuis le cours noté
            at = datetime.datetime.fromisoformat(s["at"].replace("Z", "+00:00"))
            ny = at.astimezone(ZoneInfo("America/New_York"))
            d = ny.strftime("%Y-%m-%d")
            tard = ny.hour >= 16
            i = apres(d, inclus=not tard)
            if i is not None:
                P.append((s["t"], s["dir"], i, int(s.get("h") or 5), s.get("p") if not tard else None))
    elif cle == "inities":
        for s in inities:
            if s.get("ancien"):      # radar v2 : grappe ancienne gardée parce que son cours est resté bas, choisie après coup, pas mesurable
                continue
            i = apres(s.get("seance") or s["d"])
            if i is not None:
                P.append((s["t"], 1, i, GARDE[cle], None))
    return P


def serie(P, cours, dates):
    """rendements quotidiens du portefeuille (liste alignée sur dates), nombre de positions comptées"""
    jour = [[] for _ in dates]
    n = 0
    for t, sens, i, h, p0 in P:
        c = cours.get(t) or {}
        if dates[i] not in c:
            continue
        n += 1
        prec = p0 or c[dates[i]][0]
        fin = min(i + h, len(dates))
        for j in range(i, fin):
            d = dates[j]
            if d not in c:
                continue
            r = c[d][1] / prec - 1
            prec = c[d][1]
            r = sens * r
            if j == i:
                r -= FRAIS / 2
            if j == i + h - 1:
                r -= FRAIS / 2
            jour[j].append(r)
    return [sum(x) / len(x) if x else 0.0 for x in jour], [len(x) for x in jour], n


# ---------------------------------------------------------------- statistiques
def ols(y, X):
    """moindres carrés : coefficients, t robustes (Newey-West, retards = plus longue garde), R²"""
    return mc.ols_nw(y, X, retards=max(GARDE.values()))


def indicateurs(r, q):
    """r, q : pandas.Series de rendements quotidiens (portefeuille, QQQ)"""
    import numpy as np
    try:
        import quantstats as qs
        S = qs.stats
        SOURCES["QuantStats"] = getattr(qs, "__version__", "oui")

        def un(f, x, **kw):
            try:
                v = float(f(x, **kw))
                return v if math.isfinite(v) else None
            except Exception:
                return None
        out = {}
        for nom, x in (("pf", r), ("qqq", q)):
            out[nom] = {"total": un(S.comp, x), "cagr": un(S.cagr, x), "vol": un(S.volatility, x), "sharpe": un(S.sharpe, x),
                        "sortino": un(S.sortino, x), "pireBaisse": un(S.max_drawdown, x), "calmar": un(S.calmar, x),
                        "joursPositifs": un(S.win_rate, x), "meilleur": un(S.best, x), "pire": un(S.worst, x)}
        try:
            g = S.greeks(r, q)
            out["pf"]["beta"], out["pf"]["alpha"] = float(g["beta"]), float(g["alpha"])
        except Exception:
            pass
        try:
            out["pf"]["infoRatio"] = float(S.information_ratio(r, q))
        except Exception:
            pass
    except ImportError:
        ERREURS.append("QuantStats absent : calcul de secours")
        out = {}
        for nom, x in (("pf", r), ("qqq", q)):
            a = np.asarray(x)
            cum = np.cumprod(1 + a)
            n = len(a)
            sd = a.std(ddof=1) if n > 1 else 0
            out[nom] = {"total": float(cum[-1] - 1), "cagr": float(cum[-1] ** (252 / n) - 1) if n else None,
                        "vol": float(sd * math.sqrt(252)), "sharpe": float(a.mean() / sd * math.sqrt(252)) if sd else None,
                        "pireBaisse": float((cum / np.maximum.accumulate(cum) - 1).min()),
                        "joursPositifs": float((a[a != 0] > 0).mean()) if (a != 0).any() else None}
    # écart quotidien avec QQQ : moyenne et t de Student (le hasard donne |t| < 2 dans 95 % des cas)
    e = np.asarray(r) - np.asarray(q)
    n = len(e)
    sd = e.std(ddof=1) if n > 2 else 0
    # 15 déc. 2026 : t de Newey-West (positions gardées jusqu'à 10 séances, donc jours liés) + bootstrap par blocs ; t naïf gardé pour comparer
    rs = mc.resume_serie(list(e), retards=max(GARDE.values()), bloc=max(GARDE.values()))
    out["ecart"] = {"moyJour": float(e.mean()), "t": rs.get("tNW"), "tNaif": float(e.mean() / (sd / math.sqrt(n))) if sd else None,
                    "pBoot": rs.get("pBoot")}
    for k in ("pf", "qqq"):
        out[k] = {a: (round(b, 4) if isinstance(b, float) else b) for a, b in out[k].items()}
    return out


def facteurs(dates, r, kf, etf, actif):
    """régression sur Ken French (si assez de séances publiées), sinon sur les ETF de remplacement ; séances avec positions seulement"""
    choix = []
    dK = [i for i, d in enumerate(dates) if actif[i] and d in kf and all(k in kf[d] for k in ("mkt", "smb", "hml", "rf", "mom", "rev"))]
    if len(dK) >= MIN_REG:
        y = [r[i] - kf[dates[i]]["rf"] for i in dK]
        X = [[1] + [kf[dates[i]][k] for k in ("mkt", "smb", "hml", "mom", "rev")] for i in dK]
        choix = ("Ken French", ["mkt", "smb", "hml", "mom", "rev"], y, X, dates[dK[0]], dates[dK[-1]])
    else:
        rf_d = next((kf[d]["rf"] for d in sorted(kf, reverse=True) if "rf" in kf[d]), 0.0)
        rr = {t: etf.get(t) or {} for t in ETF}
        dE = []
        for i, d in enumerate(dates):
            if i and actif[i] and all(d in rr[t] and dates[i - 1] in rr[t] for t in ETF):
                dE.append(i)
        if len(dE) >= MIN_REG:
            def ret(t, i):
                return rr[t][dates[i]][1] / rr[t][dates[i - 1]][1] - 1
            y = [r[i] - rf_d for i in dE]
            X = [[1, ret("SPY", i) - rf_d, ret("IWM", i) - ret("SPY", i), ret("IWD", i) - ret("IWF", i), ret("MTUM", i) - ret("SPY", i)] for i in dE]
            choix = ("ETF de remplacement", ["mkt", "smb", "hml", "mom"], y, X, dates[dE[0]], dates[dE[-1]])
    if not choix:
        return {"source": None, "jours": sum(1 for x in actif if x),
                "lecture": f"Trop tôt pour décomposer : il faut au moins {MIN_REG} séances avec des positions ouvertes."}
    src, ks, y, X, d0, d1 = choix
    b, t, r2 = ols(y, X)
    alpha_an = (1 + b[0]) ** 252 - 1
    expo = []
    for k, bk, tk in zip(ks, b[1:], t[1:]):
        if abs(tk) >= 2:
            expo.append(f"{FACT[k].lower()} ({'+' if bk > 0 else ''}{bk:.2f})")
    lec = (f"Une fois retirées les expositions aux facteurs connus, il reste {alpha_an * 100:+.1f} % par an "
           f"(t = {t[0]:.1f}). ")
    lec += ("C'est l'avance propre aux signaux : elle n'est probablement pas due au hasard. " if t[0] >= 2 else
            "Ce reste négatif n'est probablement pas dû au hasard : les signaux font moins bien que les facteurs qu'ils copient. " if t[0] <= -2 else
            "Ce reste peut être dû au hasard (il faudrait t au moins 2). ")
    lec += ("Expositions nettes : " + ", ".join(expo) + "." if expo else "Aucune exposition nette à un facteur.")
    return {"source": src, "debut": d0, "fin": d1, "jours": len(y), "alphaJour": round(float(b[0]), 6), "alphaAn": round(float(alpha_an), 4),
            "tAlpha": round(float(t[0]), 2), "r2": round(float(r2), 3),
            "betas": {k: {"nom": FACT[k], "b": round(float(bk), 3), "t": round(float(tk), 2)} for k, bk, tk in zip(ks, b[1:], t[1:])},
            "lecture": lec}


def verdict(jours, ind):
    t = ind["ecart"]["t"]
    if jours < MIN_JOURS:
        return (f"Trop tôt : {jours} séance{'s' if jours > 1 else ''} avec des positions. Il en faut au moins {MIN_JOURS} (trois mois) "
                f"pour une première idée et 250 (un an) pour conclure. Les chiffres annualisés ne veulent encore rien dire.")
    pf, qq = ind["pf"], ind["qqq"]
    s = (f"Sur {jours} séances : {pf['total'] * 100:+.1f} % contre {qq['total'] * 100:+.1f} % pour QQQ, "
         f"pire baisse {pf['pireBaisse'] * 100:.1f} % contre {qq['pireBaisse'] * 100:.1f} %. ")
    if t is None:
        return s
    if t >= 2:
        s += f"L'avance sur QQQ ne ressemble pas à du hasard (t = {t:.1f})."
    elif t <= -2:
        s += f"Le retard sur QQQ ne ressemble pas à du hasard (t = {t:.1f})."
    else:
        s += f"L'écart avec QQQ peut encore être du hasard (t = {t:.1f}, il faudrait au moins 2)."
    return s


# ---------------------------------------------------------------- principal
def main():
    import pandas as pd
    sans_ecrire = "--sans-ecrire" in sys.argv
    b = get(SERVEUR + "/mesure-donnees", entetes=jeton_serveur.entetes(UA))
    donnees = {}
    try:
        donnees = json.loads(b) if b else {}
    except Exception as e:
        ERREURS.append(f"mesure-donnees : {e}")
    if donnees.get("erreur"):
        ERREURS.append("mesure-donnees : " + str(donnees["erreur"]))
    SOURCES["Signaux du scanner"] = len(donnees.get("scanner") or [])
    SOURCES["Tes idées"] = len(donnees.get("idees") or [])
    ini = []
    bi = get(f"https://raw.githubusercontent.com/{REPO}/donnees-inities/data/meta/inities.json")
    try:
        ini = (json.loads(bi) or {}).get("signaux") or [] if bi else []
    except Exception as e:
        ERREURS.append(f"inities.json : {e}")
    SOURCES["Grappes d'initiés"] = len(ini)

    debuts = [s.get("au") for s in donnees.get("scanner") or [] if s.get("au")] + [str(s.get("at", ""))[:10] for s in donnees.get("idees") or [] if s.get("at")] \
        + [s.get("d") for s in ini if s.get("d")]
    if not debuts:
        print("Aucun signal à mesurer", flush=True)
        debuts = [datetime.date.today().isoformat()]
    d0 = min(debuts)
    p1 = int((datetime.datetime.fromisoformat(d0) - datetime.timedelta(days=10)).replace(tzinfo=datetime.timezone.utc).timestamp())
    titres = sorted({s["t"] for s in (donnees.get("scanner") or []) + (donnees.get("idees") or []) + ini if s.get("t")})
    cours = {}
    for t in ETF + titres:
        if t not in cours:
            cours[t] = yahoo(t, p1)
            time.sleep(0.25)
    SOURCES["Yahoo"] = f"{sum(1 for v in cours.values() if v)} titres sur {len(cours)}"
    Q = cours.get("QQQ") or {}
    toutesQ = sorted(Q)
    dates = [d for d in toutesQ if d > d0]
    if len(dates) < 2:
        ERREURS.append("QQQ : pas assez de séances")
    kf = ken_french()
    kf_fin = max((d for d in kf if "rev" in kf[d]), default=None)

    E = {"maj": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "bench": "QQQ", "methode": METHODE,
         "kenFrenchJusqua": kf_fin, "pf": {}, "sources": SOURCES, "erreurs": ERREURS}
    for cle in ("scanner", "retenus", "idees", "inities"):
        P = positions(cle, donnees, ini, dates)
        if not P or len(dates) < 2:
            E["pf"][cle] = {"nom": NOMS[cle], "positions": 0, "jours": 0, "verdict": "Aucune position à mesurer pour l'instant."}
            continue
        r, nb, n = serie(P, cours, dates)
        i0 = next((i for i, x in enumerate(nb) if x), None)
        if i0 is None:
            E["pf"][cle] = {"nom": NOMS[cle], "positions": n, "jours": 0, "verdict": "Positions pas encore ouvertes."}
            continue
        D = dates[i0:]
        r = r[i0:]
        q = [Q[d][1] / Q[toutesQ[toutesQ.index(d) - 1]][1] - 1 for d in D]
        jours = sum(1 for x in nb[i0:] if x)
        ind = indicateurs(pd.Series(r, index=pd.to_datetime(D)), pd.Series(q, index=pd.to_datetime(D)))
        cum, cq, courbe = 1.0, 1.0, []
        pas = max(1, len(D) // 250)
        for k, d in enumerate(D):
            cum *= 1 + r[k]
            cq *= 1 + q[k]
            if k % pas == 0 or k == len(D) - 1:
                courbe.append([d, round((cum - 1) * 100, 2), round((cq - 1) * 100, 2)])
        E["pf"][cle] = {"nom": NOMS[cle], "garde": GARDE.get(cle), "positions": n, "jours": jours, "debut": D[0], "fin": D[-1],
                        "moyOuvertes": round(sum(nb[i0:]) / max(jours, 1), 1), "stats": ind["pf"], "qqq": ind["qqq"], "ecart": ind["ecart"],
                        "verdict": verdict(jours, ind), "facteurs": facteurs(D, r, kf, cours, nb[i0:]), "courbe": courbe}
    print(json.dumps({k: v for k, v in E.items() if k != "pf"}, ensure_ascii=False, indent=1), flush=True)
    for k, v in E["pf"].items():
        print(k, json.dumps({a: b for a, b in v.items() if a != "courbe"}, ensure_ascii=False), flush=True)
    if sans_ecrire or not TOK:
        return
    ecrire(E)
    try:
        with urllib.request.urlopen(urllib.request.Request(SERVEUR + "/mesure-copier", headers=jeton_serveur.entetes(UA)), timeout=60) as r:
            print("Recopie :", r.read().decode()[:300], flush=True)
    except Exception as e:
        print("Recopie impossible :", e, flush=True)


# ---------------------------------------------------------------- écriture dans la branche donnees-mesure
def api(path, method="GET", body=None):
    req = urllib.request.Request("https://api.github.com/repos/" + REPO + "/" + path, method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": "Bearer " + TOK, "Accept": "application/vnd.github+json",
                                          "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "le-desk-mesure"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def ecrire(E):
    try:
        api("git/ref/heads/" + BRANCHE)
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        api("git/refs", "POST", {"ref": "refs/heads/" + BRANCHE, "sha": os.environ["GITHUB_SHA"]})
    corps = base64.b64encode((json.dumps(E, ensure_ascii=False, separators=(",", ":")) + "\n").encode()).decode()
    for k in range(3):
        try:
            sha = api("contents/" + OUT + "?ref=" + BRANCHE).get("sha")
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            sha = None
        try:
            api("contents/" + OUT, "PUT", {"message": "Mesure honnête : " + E["maj"][:10], "content": corps, "branch": BRANCHE, **({"sha": sha} if sha else {})})
            print("Écrit dans", BRANCHE, flush=True)
            return
        except urllib.error.HTTPError as e:
            if e.code in (409, 422) and k < 2:
                continue
            raise


if __name__ == "__main__":
    main()
