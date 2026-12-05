#!/usr/bin/env python3
"""Météo du marché du Desk (5 déc. 2026).

Chaque matin de semaine, avant le brief, lit des séries officielles et gratuites, sans clé :
  FRED (Fed de Saint-Louis) : VIX, VIX à 3 mois, écart de crédit à haut rendement, conditions financières (NFCI),
  Nasdaq 100, taux à 10 ans et à 3 mois, dollar, estimation GDPNow de la Fed d'Atlanta ;
  CFTC : positions des fonds spéculatifs sur le contrat Nasdaq 100 (chaque semaine) ;
  Cboe : ratio puts/calls du marché américain (si la page publique répond).
Il en tire un temps (beau, variable, orageux) par un barème fixe et public, le recalcule sur l'historique
disponible (environ 3 ans) et mesure ce qu'a fait le Nasdaq 100 dans les 10 séances suivantes selon le temps.
Écrit data/meta/meteo.json dans la branche donnees-meteo de ce dépôt (jeton GITHUB_TOKEN de l'Action), puis demande
au serveur Cloudflare de le recopier dans le dépôt de données (route /meteo-copier), où l'appli et le scanner le lisent.

Rien de payant, aucun conseil : un état du marché et ce qu'en dit la recherche.

Usage : python3 scripts/meteo.py               (dans l'Action)
        python3 scripts/meteo.py --sans-ecrire (calcule et affiche seulement)
"""
import base64, csv, datetime, io, json, os, sys, time, urllib.error, urllib.parse, urllib.request

TOK = os.environ.get("GITHUB_TOKEN", "")
REPO = os.environ.get("GITHUB_REPOSITORY", "thibaultgalzox-alt/Le_Desk")
BRANCHE = "donnees-meteo"
OUT = "data/meta/meteo.json"
SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev")
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36",
      "Accept": "*/*"}
ERREURS = []
SOURCES = {}

SERIES = {  # id FRED : nom
    "VIXCLS": "VIX", "VXVCLS": "VIX à 3 mois", "VXNCLS": "VIX du Nasdaq 100", "BAMLH0A0HYM2": "écart de crédit à haut rendement",
    "NFCI": "conditions financières (NFCI)", "NASDAQ100": "Nasdaq 100", "DGS10": "taux à 10 ans", "DGS3MO": "taux à 3 mois",
    "T10Y3M": "écart 10 ans moins 3 mois", "DTWEXBGS": "dollar (indice large)", "GDPNOW": "GDPNow",
}

METHODE = ("Barème fixe, de 0 à 10 points de tension : VIX (moins de 16 : 0, 16 à 22 : 1, 22 à 30 : 2, plus de 30 : 3) ; "
           "VIX au-dessus du VIX à 3 mois, la peur à court terme dépasse celle à 3 mois (rapport au moins 1 : 2, de 0,95 à 1 : 1) ; "
           "écart de crédit à haut rendement en hausse sur 20 séances (au moins 0,4 point : 2, au moins 0,2 : 1) ; "
           "conditions financières plus serrées que la moyenne (NFCI au-dessus de 0 : 1) ; "
           "Nasdaq 100 sous sa moyenne 200 séances : 2, sinon sous sa moyenne 50 séances : 1. "
           "Beau de 0 à 2, variable de 3 à 5, orageux à partir de 6. Le même barème est recalculé sur chaque séance passée "
           "pour mesurer le Nasdaq 100 sur les 10 séances suivantes. Sources : FRED (Yahoo en secours), CFTC, Cboe. Ce n'est pas un conseil.")

RECHERCHE = {
    "beau": "Par temps calme, les tendances et les cassures de plus haut tiennent mieux (momentum, Jegadeesh et Titman 1993 ; filtre de tendance, Faber 2007).",
    "variable": "Temps mitigé : aucun type de signal n'est nettement favorisé ; la taille des positions compte plus que le choix du signal.",
    "orage": "Par temps orageux, le momentum et les cassures déçoivent plus souvent (Daniel et Moskowitz 2016), alors que les rebonds après fortes baisses sont plus marqués (Nagel 2012). La volatilité élevée invite à réduire la taille des positions (Moreira et Muir 2017).",
}


# ---------------------------------------------------------------- réseau
def get(url, essais=2, delai=3, timeout=25):
    err = None
    for k in range(essais):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=timeout) as r:
                return r.read().decode("utf-8", "replace")
        except Exception as e:
            err = e
            time.sleep(delai * (k + 1))
    ERREURS.append(f"{url.split('?')[0]} : {err}")
    return None


YAHOO = {"VIXCLS": "^VIX", "VXVCLS": "^VIX3M", "VXNCLS": "^VXN", "NASDAQ100": "^NDX", "DGS10": "^TNX", "DGS3MO": "^IRX", "DTWEXBGS": "DX-Y.NYB"}


def yahoo(sid, depuis):
    """secours : historique journalier Yahoo relayé par le serveur Cloudflare (route /yh)"""
    sym = YAHOO.get(sid)
    if not sym:
        return []
    d0 = int(datetime.datetime.fromisoformat(depuis).replace(tzinfo=datetime.timezone.utc).timestamp())
    t = get(SERVEUR + "/yh?" + urllib.parse.urlencode({"s": sym, "d": d0}))
    try:
        r = json.loads(t)["chart"]["result"][0]
        ts, cl = r["timestamp"], r["indicators"]["quote"][0]["close"]
    except Exception:
        ERREURS.append(f"Yahoo {sym} : réponse illisible"); return []
    out = {}
    for a, c in zip(ts, cl):
        if c is not None:
            out[datetime.datetime.fromtimestamp(a + 6 * 3600, datetime.timezone.utc).date().isoformat()] = float(c)
    return sorted(out.items())


FRED_KO = [0]


def fred(sid, depuis):
    if FRED_KO[0] >= 2:      # FRED ne répond pas ce matin : inutile d'attendre pour chaque série
        return []
    q = urllib.parse.urlencode({"id": sid, "cosd": depuis})
    t = get(SERVEUR + "/fred?" + q, essais=2, timeout=40)          # relais du serveur Cloudflare (GitHub n'atteint pas FRED)
    if not t or not t.startswith(("DATE", "observation_date")):
        t = get("https://fred.stlouisfed.org/graph/fredgraph.csv?" + q, essais=1, timeout=20)
    out = []
    if not t:
        FRED_KO[0] += 1
        return out
    for row in list(csv.reader(io.StringIO(t)))[1:]:
        if len(row) >= 2 and row[1] not in ("", "."):
            try:
                out.append((row[0], float(row[1])))
            except ValueError:
                pass
    if not out:
        ERREURS.append(f"FRED {sid} : réponse vide ({t[:80]!r})")
    return out


def cftc():
    """Positions des fonds à effet de levier (rapport TFF, contrats à terme seuls) sur le Nasdaq 100, 3 ans."""
    q = {"$where": "upper(market_and_exchange_names) like '%NASDAQ%' AND report_date_as_yyyy_mm_dd > '"
         + (datetime.date.today() - datetime.timedelta(days=3 * 365 + 20)).isoformat() + "'",
         "$order": "report_date_as_yyyy_mm_dd", "$limit": "5000"}
    t = get("https://publicreporting.cftc.gov/resource/gpe5-46if.json?" + urllib.parse.urlencode(q))
    if not t:
        return None
    try:
        rows = json.loads(t)
    except ValueError:
        ERREURS.append("CFTC : réponse illisible " + t[:120]); return None
    noms = {}
    for r in rows:
        noms[r.get("market_and_exchange_names", "")] = noms.get(r.get("market_and_exchange_names", ""), 0) + 1
    print("CFTC marchés :", noms, flush=True)
    # le contrat agrégé « NASDAQ-100 Consolidated » s'il existe, sinon le mini (le plus suivi)
    cle = next((n for n in noms if "CONSOLIDATED" in n.upper() and "100" in n), None) \
        or next((n for n in noms if "MINI" in n.upper() and "MICRO" not in n.upper()), None)
    if not cle:
        ERREURS.append("CFTC : contrat Nasdaq 100 introuvable"); return None
    serie = []
    for r in rows:
        if r.get("market_and_exchange_names") != cle:
            continue
        try:
            oi = float(r["open_interest_all"])
            net = float(r["lev_money_positions_long"]) - float(r["lev_money_positions_short"])
            serie.append((r["report_date_as_yyyy_mm_dd"][:10], net, round(100 * net / oi, 1) if oi else None))
        except (KeyError, ValueError, TypeError):
            continue
    if len(serie) < 20:
        ERREURS.append(f"CFTC : {len(serie)} semaines seulement pour {cle}"); return None
    nets = sorted(x[2] for x in serie if x[2] is not None)
    d, net, pc = serie[-1]
    rang = round(100 * sum(1 for x in nets if x <= pc) / len(nets))
    lect = ("les fonds spéculatifs sont parmi les plus pessimistes de ces 3 ans : excès de pessimisme, souvent suivi d'un retournement" if rang <= 10 else
            "les fonds spéculatifs sont parmi les plus optimistes de ces 3 ans : excès d'optimisme, moins de carburant pour monter" if rang >= 90 else
            "positionnement des fonds spéculatifs dans la zone habituelle")
    return {"marche": cle.split(" - ")[0].title(), "date": d, "netPctOI": pc, "rang3ans": rang, "lecture": lect,
            "serie": [[x[0], x[2]] for x in serie[-26:]]}


def cboe_pc():
    """Ratio puts/calls total du jour ouvré le plus récent (statistiques quotidiennes publiques du Cboe)."""
    j = datetime.date.today()
    for _ in range(6):
        j -= datetime.timedelta(days=1)
        if j.weekday() >= 5:
            continue
        t = get(f"https://cdn.cboe.com/data/us/options/market_statistics/daily/{j.isoformat()}_daily_options", essais=1, delai=1)
        if not t:
            continue
        try:
            d = json.loads(t)
        except ValueError:
            continue
        for r in d.get("ratios", []) or []:
            if "TOTAL" in str(r.get("name", "")).upper():
                try:
                    return {"date": j.isoformat(), "total": float(r["value"])}
                except (KeyError, ValueError, TypeError):
                    pass
        ERREURS.append("Cboe : ratios absents " + t[:120])
        return None
    return None


# ---------------------------------------------------------------- calcul
def avant(s, d):
    """dernière valeur d'une série à la date d ou avant (séries hebdomadaires ou manquantes)"""
    lo, hi, v = 0, len(s) - 1, None
    while lo <= hi:
        m = (lo + hi) // 2
        if s[m][0] <= d:
            v = s[m]; lo = m + 1
        else:
            hi = m - 1
    return v


def noter(d, S, ndx_idx, complet=False):
    """barème du jour d : (score, détails) ou None si le VIX manque (ou, avec complet, si une des 5 mesures manque)"""
    pts, det = 0, []
    vix, vxv = avant(S["VIXCLS"], d), avant(S["VXVCLS"], d)
    if not vix:
        return None
    v = vix[1]
    p = 0 if v < 16 else 1 if v < 22 else 2 if v <= 30 else 3
    pts += p; det.append(("vix", "VIX", round(v, 1), "", p, "VIX à " + fr(v) + " : " + ["marché calme", "nervosité modérée", "nervosité nette", "peur forte"][p]))
    if vxv and vxv[1]:
        r = v / vxv[1]
        p = 2 if r >= 1 else 1 if r >= 0.95 else 0
        pts += p; det.append(("terme", "VIX / VIX 3 mois", round(r, 2), "", p,
                              "la peur à court terme dépasse celle à 3 mois, signe de stress" if p == 2 else
                              "peur à court terme proche de celle à 3 mois" if p == 1 else "peur à court terme sous celle à 3 mois, situation normale"))
    hy = S["BAMLH0A0HYM2"]
    i = next((k for k in range(len(hy) - 1, -1, -1) if hy[k][0] <= d), None)
    if i is not None and i >= 20:
        ch = hy[i][1] - hy[i - 20][1]
        p = 2 if ch >= 0.4 else 1 if ch >= 0.2 else 0
        pts += p; det.append(("credit", "Écart de crédit à haut rendement", round(hy[i][1], 2), " pt", p,
                              f"{ch:+.2f} point en 20 séances : ".replace(".", ",") + ("les prêteurs se méfient nettement plus" if p == 2 else
                              "les prêteurs se méfient un peu plus" if p == 1 else "pas de tension sur le crédit")))
    nf = avant(S["NFCI"], d)
    if nf:
        p = 1 if nf[1] > 0 else 0
        pts += p; det.append(("nfci", "Conditions financières (NFCI)", round(nf[1], 2), "", p,
                              "plus serrées que la moyenne" if p else "plus souples que la moyenne"))
    k = ndx_idx.get(d)
    nd = S["NASDAQ100"]
    if k is None:
        k = next((j for j in range(len(nd) - 1, -1, -1) if nd[j][0] <= d), None)
    if k is not None and k >= 199:
        c = nd[k][1]
        m200 = sum(x[1] for x in nd[k - 199:k + 1]) / 200
        m50 = sum(x[1] for x in nd[k - 49:k + 1]) / 50
        p = 2 if c < m200 else 1 if c < m50 else 0
        pts += p; det.append(("tendance", "Nasdaq 100 et ses moyennes", round((c / m200 - 1) * 100, 1), " % / 200 s.", p,
                              "sous sa moyenne 200 séances : tendance de fond baissière" if p == 2 else
                              "sous sa moyenne 50 séances mais au-dessus de la 200 : tendance qui faiblit" if p == 1 else
                              "au-dessus de ses moyennes 50 et 200 séances : tendance haussière"))
    if complet and len(det) < sum(1 for k in ("VXVCLS", "BAMLH0A0HYM2", "NFCI", "NASDAQ100") if S[k]) + 1:
        return None
    return pts, det


def temps(score):
    return "beau" if score <= 2 else "variable" if score <= 5 else "orage"


LIB = {"beau": "Beau temps", "variable": "Temps variable", "orage": "Temps orageux"}


def fr(x, n=1):
    return f"{x:.{n}f}".replace(".", ",")


def main():
    sans_ecrire = "--sans-ecrire" in sys.argv
    depuis = (datetime.date.today() - datetime.timedelta(days=4 * 365)).isoformat()
    S = {}
    for sid in SERIES:
        t0 = time.time()
        S[sid] = fred(sid, depuis)
        src = "FRED"
        if len(S[sid]) < 30 and sid in YAHOO:
            S[sid], src = yahoo(sid, depuis), "Yahoo"
        if src == "FRED" and S[sid] and sid in ("VIXCLS", "VXVCLS", "VXNCLS", "NASDAQ100"):
            # FRED publique avec un jour de retard : on complète les dernières séances par Yahoo (même indice)
            frais = [x for x in yahoo(sid, (datetime.date.today() - datetime.timedelta(days=12)).isoformat()) if x[0] > S[sid][-1][0]]
            if frais:
                S[sid] = S[sid] + frais; src = "FRED + Yahoo"
        SOURCES[sid] = src if S[sid] else None
        print(f"{src} {sid} : {len(S[sid])} valeurs en {time.time() - t0:.0f} s, dernière {S[sid][-1] if S[sid] else None}", flush=True)
    if not S["T10Y3M"] and S["DGS10"] and S["DGS3MO"]:
        m3 = dict(S["DGS3MO"])
        S["T10Y3M"] = [(d, round(v - m3[d], 2)) for d, v in S["DGS10"] if d in m3]
    nd = S["NASDAQ100"]
    if not S["VIXCLS"] or len(nd) < 260:
        raise SystemExit("FRED illisible : " + "; ".join(ERREURS))
    ndx_idx = {x[0]: i for i, x in enumerate(nd)}
    # historique : barème sur chaque séance du Nasdaq 100, puis rendement des 10 séances suivantes
    hist, fwd = [], {"beau": [], "variable": [], "orage": []}
    for i in range(199, len(nd)):
        n = noter(nd[i][0], S, ndx_idx, complet=True)
        if not n:
            continue
        hist.append([nd[i][0], n[0]])
        if i + 10 < len(nd):
            fwd[temps(n[0])].append((nd[i + 10][1] / nd[i][1] - 1) * 100)
    tous = [x for L in fwd.values() for x in L]
    bilan = {}
    for k, L in fwd.items():
        if L:
            s = sorted(L)
            bilan[k] = {"n": len(L), "moy10": round(sum(L) / len(L), 2), "med10": round(s[len(s) // 2], 2),
                        "hausse": round(100 * sum(1 for x in L if x > 0) / len(L)), "pire": round(s[0], 1), "meilleur": round(s[-1], 1)}
    jour = max(nd[-1][0], S["VIXCLS"][-1][0])
    score, det = noter(jour, S, ndx_idx)
    t = temps(score)
    # séries d'information (hors barème)
    infos = []
    g = S["GDPNOW"]
    if g:
        infos.append({"id": "gdpnow", "nom": "Croissance américaine estimée (GDPNow)", "valeur": fr(g[-1][1]) + " %", "date": g[-1][0],
                      "texte": "estimation en continu de la Fed d'Atlanta pour le trimestre en cours, en rythme annuel"})
    c = S["T10Y3M"]
    if c:
        infos.append({"id": "courbe", "nom": "Écart de taux 10 ans moins 3 mois", "valeur": fr(c[-1][1], 2) + " pt", "date": c[-1][0],
                      "texte": "négatif : courbe inversée, qui a précédé les dernières récessions de 6 à 18 mois ; signal lent, sans effet à 2 semaines" if c[-1][1] < 0 else
                      "positif : courbe normale"})
    t10 = S["DGS10"]
    if len(t10) > 21:
        ch = t10[-1][1] - t10[-21][1]
        infos.append({"id": "taux10", "nom": "Taux à 10 ans américain", "valeur": fr(t10[-1][1], 2) + " %", "date": t10[-1][0],
                      "texte": f"{ch:+.2f} point en un mois".replace(".", ",") + (" : une hausse rapide pèse d'abord sur les valeurs de croissance du Nasdaq" if ch >= 0.3 else "")})
    dx = S["DTWEXBGS"]
    if len(dx) > 21:
        ch = (dx[-1][1] / dx[-21][1] - 1) * 100
        infos.append({"id": "dollar", "nom": "Dollar (indice DXY)" if SOURCES.get("DTWEXBGS") == "Yahoo" else "Dollar (indice large)", "valeur": fr(dx[-1][1]), "date": dx[-1][0],
                      "texte": f"{ch:+.1f} % en un mois".replace(".", ",") + " ; un dollar qui monte réduit tes gains en euros sur les actions américaines"})
    vxn = S["VXNCLS"]
    if vxn:
        infos.append({"id": "vxn", "nom": "VIX du Nasdaq 100", "valeur": fr(vxn[-1][1]), "date": vxn[-1][0],
                      "texte": f"le marché attend des variations du Nasdaq 100 d'environ {fr(vxn[-1][1] / 15.87)} % par jour (une séance sur trois au-delà)"})
    pc = cboe_pc()
    if pc:
        v = pc["total"]
        infos.append({"id": "putcall", "nom": "Ratio puts / calls (Cboe)", "valeur": fr(v, 2), "date": pc["date"],
                      "texte": "beaucoup de protections prises : pessimisme marqué, souvent suivi d'un rebond de quelques jours" if v >= 1.1 else
                      "peu de protections : optimisme marqué" if v <= 0.75 else "dans la zone habituelle"})
    cf = cftc()
    if cf:
        infos.append({"id": "cftc", "nom": "Fonds spéculatifs sur le Nasdaq 100 (CFTC)", "valeur": fr(cf["netPctOI"]) + " %", "date": cf["date"],
                      "texte": f"position nette en % des contrats ouverts, rang {cf['rang3ans']} sur 100 depuis 3 ans : {cf['lecture']}"})
    extremes = None
    if score >= 6 and det[0][2] > 30:
        extremes = "Peur extrême : historiquement, les semaines qui suivent un VIX au-dessus de 30 ont souvent été meilleures que la moyenne, mais avec des écarts très larges dans les deux sens."
    b = bilan.get(t)
    phrase = f"{LIB[t]} ({score} sur 10). " + RECHERCHE[t]
    if b and tous:
        phrase += (f" Sur {b['n']} séances depuis {hist[0][0][:4]} par ce temps, le Nasdaq 100 a fait {fr(b['moy10'], 2)} % en moyenne sur les 10 séances suivantes"
                   f" (toutes séances : {fr(sum(tous) / len(tous), 2)} %), en hausse {b['hausse']} fois sur 100.")
    E = {"maj": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "date": jour, "score": score, "temps": t, "libelle": LIB[t],
         "phrase": phrase, "recherche": RECHERCHE[t], "extremes": extremes,
         "points": [{"id": x[0], "nom": x[1], "valeur": x[2], "unite": x[3], "pts": x[4], "texte": x[5]} for x in det],
         "infos": infos, "cftc": cf, "hist": hist[-260:], "bilan": bilan, "moy10Tous": round(sum(tous) / len(tous), 2) if tous else None,
         "depuis": hist[0][0] if hist else None, "methode": METHODE, "sources": SOURCES, "erreurs": ERREURS}
    print(json.dumps({k: v for k, v in E.items() if k not in ("hist", "cftc")}, ensure_ascii=False, indent=1), flush=True)
    if sans_ecrire or not TOK:
        return
    ecrire(E)
    try:
        with urllib.request.urlopen(urllib.request.Request(SERVEUR + "/meteo-copier", headers=UA), timeout=60) as r:
            print("Recopie :", r.read().decode()[:300], flush=True)
    except Exception as e:
        print("Recopie impossible :", e, flush=True)


# ---------------------------------------------------------------- écriture dans la branche donnees-meteo
def api(path, method="GET", body=None):
    req = urllib.request.Request("https://api.github.com/repos/" + REPO + "/" + path, method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": "Bearer " + TOK, "Accept": "application/vnd.github+json",
                                          "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "le-desk-meteo"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def ecrire(E):
    try:
        api("git/ref/heads/" + BRANCHE)
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        api("git/refs", "POST", {"ref": "refs/heads/" + BRANCHE, "sha": os.environ["GITHUB_SHA"]})
        print("Branche", BRANCHE, "créée", flush=True)
    corps = base64.b64encode((json.dumps(E, ensure_ascii=False, separators=(",", ":")) + "\n").encode()).decode()
    for k in range(3):
        try:
            sha = api("contents/" + OUT + "?ref=" + BRANCHE).get("sha")
        except urllib.error.HTTPError as e:
            if e.code != 404:
                raise
            sha = None
        try:
            api("contents/" + OUT, "PUT", {"message": f"Météo : {E['date']}, {E['libelle'].lower()} ({E['score']} sur 10)", "content": corps,
                                          "branch": BRANCHE, **({"sha": sha} if sha else {})})
            print("Écrit dans", BRANCHE, flush=True)
            return
        except urllib.error.HTTPError as e:
            if e.code in (409, 422) and k < 2:
                continue
            raise


if __name__ == "__main__":
    main()
