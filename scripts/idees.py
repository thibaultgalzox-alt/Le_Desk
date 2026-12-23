#!/usr/bin/env python3
"""Mesure des idées de tHIBS (23 déc. 2026) : chaque idée notée dans l'appli est comparée à l'indice, frais compris.

L'appli écrit data/idees/main.json (les idées, jamais touché ici). Ce script écrit data/idees/mesures.json. Deux fichiers séparés :
le serveur et le téléphone ne peuvent donc jamais s'écraser l'un l'autre. Zéro IA. Lancé par l'horloge du serveur (idees.yml).

Règles, fixées avant la première idée et à ne pas retoucher en regardant les résultats :
  1. Départ. Noté pendant la séance du titre : le cours affiché à ce moment, contrôlé contre le plus bas et le plus haut du jour
     (sinon la clôture du jour). Noté Bourse fermée : l'ouverture suivante, parce que le cours de la veille n'est plus accessible.
     L'indice (QQQ, Nasdaq 100) suit exactement la même règle.
  2. Fin. Dernière clôture connue à la date d'échéance (jours de calendrier). Dividendes et divisions d'actions comptés des deux côtés.
  3. Devise. L'indice est converti dans la devise du titre : on compare la société, pas la monnaie.
  4. Frais. Moteur commun (mesure_commune.py) : 1 € par ordre et l'écart achat-vente, plus large sur les titres peu échangés.
  5. Une idée arrêtée avant son échéance reste mesurée jusqu'au bout : arrêter les perdantes embellirait le bilan.
  6. Verdict par type de raison : au moins 10 idées finies, réparties sur au moins 6 périodes qui ne se chevauchent pas (une période
     dure autant que l'horizon habituel du groupe), test par inversion de signes sur la moyenne de chaque période, puis correction de
     Benjamini-Hochberg entre les raisons. En dessous, on dit seulement qu'il est trop tôt.
Usage : python3 scripts/idees.py [normal|essai]   ; en local : IDEES_DOSSIER=/chemin/le_desk_data python3 scripts/idees.py normal
"""
import datetime
import itertools
import json
import math
import os
import random
import statistics
import sys
import time
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mesure_commune as mc

SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev").rstrip("/")
DOSSIER = os.environ.get("IDEES_DOSSIER")
ENTREE, SORTIE = "data/idees/main.json", "data/idees/mesures.json"
INDICE = "QQQ"
MIN_IDEES, MIN_PERIODES, SEUIL_P = 10, 6, 0.05
FRAIS_ILLIQUIDE = 0.03     # titre échangé pour moins d'un million de dollars par jour
EV_TYPES = ("resultats", "evenement_societe", "depot_reglementaire", "mouvement")
UTC = datetime.timezone.utc


# ---------------------------------------------------------------- cours
def lire_yahoo(brut):
    """Réponse Yahoo (JSON déjà lu) -> série prête à mesurer, ou None."""
    try:
        r = brut["chart"]["result"][0]
        m, q = r["meta"], r["indicators"]["quote"][0]
        adj = (r["indicators"].get("adjclose") or [{}])[0].get("adjclose") or q["close"]
        off = fuseau(m)
        reg = (m.get("currentTradingPeriod") or {}).get("regular") or {}
        B = []
        for i, ts in enumerate(r.get("timestamp") or []):
            o, h, l, c, a = q["open"][i], q["high"][i], q["low"][i], q["close"][i], adj[i]
            # place européenne, le soir même : Yahoo laisse la clôture vide dans l'historique mais la donne dans l'en-tête
            if c is None and i == len(r["timestamp"]) - 1 and m.get("regularMarketPrice") and jour(m.get("regularMarketTime") or 0, off) == jour(ts, off):
                c = a = m["regularMarketPrice"]
            if None in (c, a) or c <= 0 or a <= 0:
                continue
            b = {"d": jour(ts, off), "o": o or c, "h": h or c, "l": l or c, "c": c, "k": a / c, "v": (q.get("volume") or [0] * (i + 1))[i] or 0}
            if B and B[-1]["d"] == b["d"]:     # Yahoo renvoie parfois la séance du jour en double (barre du jour puis cours en direct)
                B[-1] = b
            else:
                B.append(b)
        div = [(jour(x["date"], off), x["numerator"] / x["denominator"]) for x in ((r.get("events") or {}).get("splits") or {}).values() if x.get("denominator")]
        return {"cur": m.get("currency") or "USD", "off": off, "deb": reg.get("start"), "fin": reg.get("end"), "B": B, "div": div}
    except (KeyError, IndexError, TypeError):
        return None


def fuseau(m):
    """Fuseau de la Bourse : par son nom, pour qu'un changement d'heure ne déplace jamais le départ d'une idée déjà notée."""
    try:
        return ZoneInfo(m["exchangeTimezoneName"])
    except Exception:
        return datetime.timezone(datetime.timedelta(seconds=m.get("gmtoffset") or 0))


def jour(ts, tz=UTC):
    return datetime.datetime.fromtimestamp(ts, tz).strftime("%Y-%m-%d")


def heure(ts, tz):
    t = datetime.datetime.fromtimestamp(ts, tz)
    return t.hour * 3600 + t.minute * 60 + t.second


def closes(S, now):
    """Barres des séances terminées seulement."""
    B = S["B"]
    # Yahoo annonce la séance en cours, ou déjà la suivante une fois la journée passée : seule une séance datée du jour peut être inachevée
    en_cours = B and B[-1]["d"] == jour(now, S["off"]) and (not S["fin"] or (jour(S["fin"], S["off"]) == B[-1]["d"] and now < S["fin"]))
    return B[:-1] if en_cours else B


def depart(S, B, at, prix):
    """(rang de la première séance, cours de départ dans l'échelle d'aujourd'hui, origine) ; None si la séance n'est pas encore finie."""
    d = jour(at, S["off"])
    h = heure(at, S["off"])
    deb = heure(S["deb"], S["off"]) if S["deb"] else 0
    fin = heure(S["fin"], S["off"]) if S["fin"] else 86400
    if fin <= deb:
        fin = 86400
    i = next((k for k, b in enumerate(B) if b["d"] >= d), None)
    if i is None:
        return None
    b = B[i]
    if b["d"] == d and h >= fin:
        if i + 1 >= len(B):
            return None
        return i + 1, B[i + 1]["o"], "ouverture"
    if b["d"] == d and h >= deb:
        p = prix
        if p:
            for jd, ratio in S["div"]:
                if jd > d:
                    p /= ratio
            if b["l"] * 0.97 <= p <= b["h"] * 1.03:
                return i, p, "note"
        return i, b["c"], "cloture"
    return i, b["o"], "ouverture"


def frais(S, B, mise, fx):
    """Aller-retour en points de pourcentage, selon la mise et le montant échangé par jour."""
    der = [b["c"] * b["v"] for b in B[-20:] if b["v"]]
    lg = None
    if len(der) >= 5:
        dv = sum(der) / len(der) * (0.01 if S["cur"] in ("GBp", "GBX", "ZAc", "ILA") else 1) * (fx or 1)
        lg = math.log10(max(dv, 1))
    f = mc.aller_retour(mise, lg)
    return round((f if math.isfinite(f) else mc.fixe_rt(mise) + FRAIS_ILLIQUIDE) * 100, 2)


def avant(B, d):
    """Dernière barre à la date d ou avant."""
    r = None
    for b in B:
        if b["d"] > d:
            break
        r = b
    return r


# ---------------------------------------------------------------- une idée
def epoch(iso):
    return datetime.datetime.fromisoformat(str(iso).replace("Z", "+00:00")).timestamp()


def plus_jours(d, n):
    return (datetime.date.fromisoformat(d) + datetime.timedelta(days=n)).isoformat()


def ecart(sens, r, b):
    return ((1 + r) - (1 + b)) * 100 * sens


def mesurer(x, S, Q, F, now, mise=mc.LIGNE_EUR):
    """x : l'idée ; S, Q : titre et indice ; F : devise du titre en dollars (None si le titre est en dollars)."""
    if not S or not S["B"] or not Q or not Q["B"]:
        return {"etat": "illisible"}
    e, at, sens = x.get("e") or {}, epoch(x["at"]), 1 if x.get("sens", 1) >= 0 else -1
    B, BQ = closes(S, now), closes(Q, now)
    a, q = depart(S, B, at, e.get("p")), depart(Q, BQ, at, e.get("b"))
    ech = plus_jours(jour(at, S["off"]), int(x.get("jours") or 30))
    if not a or not q:
        return {"etat": "attente", "ech": ech}
    i, p0, src = a
    iq, q0, _ = q
    fx = lambda d: (avant(F["B"], d) or F["B"][0])["c"] if F and F["B"] else 1.0
    if S["cur"] != "USD" and not (F and F["B"]):
        return {"etat": "illisible", "ech": ech}
    k0, kq0, fx0 = B[i]["k"], BQ[iq]["k"], fx(B[i]["d"])
    pts = []
    for b in B[i:]:
        if b["d"] > ech and pts:
            break
        bq = avant(BQ, b["d"])
        if not bq or bq["d"] < BQ[iq]["d"]:
            continue
        pts.append((b["d"], b["c"] * b["k"] / (p0 * k0) - 1, bq["c"] * bq["k"] / (q0 * kq0) * fx0 / fx(b["d"]) - 1))
    if not pts:
        return {"etat": "attente", "ech": ech}
    d, r, b = pts[-1]
    # finie : une séance close existe à l'échéance ou après, ou le titre n'est plus coté depuis une semaine
    arrete = jour(now) > plus_jours(ech, 7) and B[-1]["d"] < ech
    fini = B[-1]["d"] >= ech or arrete
    f = frais(S, B, mise, fx(d))
    g = ecart(sens, r, b)
    M = {"etat": "fini" if fini else "cours", "ech": ech, "d0": B[i]["d"], "p0": round(p0, 4), "q0": round(q0, 4), "src": src, "cur": S["cur"],
         "d": d, "c": round(next(z["c"] for z in B if z["d"] == d), 4), "r": round(r * 100, 2), "b": round(b * 100, 2), "x": round(g, 2), "frais": f, "net": round(g - f, 2),
         "pire": round(min(z[1] * sens for z in pts) * 100, 2)}
    if arrete:
        M["arrete"] = True
    pas = max(1, math.ceil(len(pts) / 40))
    M["pts"] = [[z[0], round(z[1] * 100, 1), round(z[2] * 100, 1)] for k, z in enumerate(pts) if k % pas == 0 or k == len(pts) - 1]
    if x.get("seuil"):
        s = float(x["seuil"])
        for jd, ratio in S["div"]:
            if jd > jour(at, S["off"]):
                s /= ratio
        # la séance du départ compte par sa clôture seulement : son plus bas a pu être touché avant la note
        t = next((z["d"] for k, z in enumerate(B[i:]) if z["d"] <= ech and ((z["c"] if k == 0 else z["l"]) <= s if sens > 0 else (z["c"] if k == 0 else z["h"]) >= s)), None)
        if t:
            M["seuilLe"] = t
    if (x.get("arret") or {}).get("at"):
        z = [p for p in pts if p[0] <= jour(epoch(x["arret"]["at"]), S["off"])]
        if z:
            M["arret"] = {"d": z[-1][0], "net": round(ecart(sens, z[-1][1], z[-1][2]) - f, 2)}
    return M


# ---------------------------------------------------------------- le bilan
def p_signes(v, tirages=20000, graine=7):
    """Probabilité d'une moyenne au moins aussi forte si chaque période avait une chance sur deux d'être positive (bilatéral)."""
    n, s = len(v), abs(sum(v))
    if n < 2:
        return 1.0
    if n <= 14:
        t = [abs(sum(a * b for a, b in zip(v, sg))) for sg in itertools.product((1, -1), repeat=n)]
        return sum(1 for y in t if y >= s - 1e-9) / len(t)
    rnd = random.Random(graine)
    k = sum(1 for _ in range(tirages) if abs(sum(y if rnd.random() < 0.5 else -y for y in v)) >= s - 1e-9)
    return (k + 1) / (tirages + 1)


def groupe(L):
    """L : [(idée, mesure)] finies."""
    if not L:
        return None
    net = [m["net"] for _, m in L]
    duree = max(7, statistics.median(int(x.get("jours") or 30) for x, _ in L))
    J = [datetime.date.fromisoformat(m["d0"]).toordinal() for _, m in L]
    P = {}
    for j, v in zip(J, net):
        P.setdefault(int((j - min(J)) // duree), []).append(v)
    per = [sum(v) / len(v) for _, v in sorted(P.items())]
    g = {"n": len(L), "per": len(per), "moy": round(sum(net) / len(net), 2), "med": round(statistics.median(net), 2), "gagne": sum(1 for v in net if v > 0)}
    if len(L) >= MIN_IDEES and len(per) >= MIN_PERIODES:
        g["moyPer"], g["p"] = round(sum(per) / len(per), 2), round(p_signes(per), 4)
        g["verdict"] = "hasard"
    else:
        g["verdict"] = "tot"
    return g


def bilan(items, M):
    F = [(x, M[x["id"]]) for x in items if M.get(x["id"], {}).get("etat") == "fini"]
    par = lambda cle, L=F: {str(k): groupe([z for z in L if cle(z[0]) == k]) for k in sorted({cle(z[0]) for z in L if cle(z[0]) is not None}, key=str)}
    tous, types = groupe(F), par(lambda x: x.get("type") or "autre")
    juges = sorted((g for g in types.values() if "p" in g), key=lambda g: g["p"])
    rang = max((i for i, g in enumerate(juges, 1) if g["p"] <= SEUIL_P * i / len(juges)), default=0)
    for g in juges[:rang] + ([tous] if tous and tous.get("p", 1) <= SEUIL_P else []):
        g["verdict"] = "mieux" if g["moyPer"] > 0 else "moins"
    cours = [M[x["id"]] for x in items if M.get(x["id"], {}).get("etat") == "cours"]
    relu = {}
    for x, m in F:
        v = (x.get("relu") or {}).get("v")
        if v:
            k = v + ("+" if m["net"] > 0 else "-")
            relu[k] = relu.get(k, 0) + 1
    return {"tous": tous, "types": types, "sur": par(lambda x: x.get("sur")), "relu": relu,
            "cours": {"n": len(cours), "moy": round(sum(m["net"] for m in cours) / len(cours), 2)} if cours else None,
            "minIdees": MIN_IDEES, "minPeriodes": MIN_PERIODES}


# ---------------------------------------------------------------- ce qui est arrivé à la société depuis la note (journal de l'Agenda)
def evenements(items, M, vieux, lire, now):
    """Ajoute à chaque mesure les derniers faits du titre lus dans data/journal/JOUR.json, sans relire les jours déjà vus."""
    ouverts = [x for x in items if M[x["id"]]["etat"] in ("cours", "attente") or (M[x["id"]]["etat"] == "fini" and not (vieux.get(x["id"]) or {}).get("evFin"))]
    for x in items:
        v = vieux.get(x["id"]) or {}
        for k in ("ev", "evFin", "evVu"):
            if k in v:
                M[x["id"]][k] = v[k]
    if not ouverts:
        return
    auj = jour(now, ZoneInfo("Europe/Paris"))
    debut = {x["id"]: (vieux.get(x["id"]) or {}).get("evVu") or x["at"][:10] for x in ouverts}
    d = max(min(debut.values()), plus_jours(auj, -20))
    while d <= auj:
        J = lire("data/journal/%s.json" % d) or {}
        for x in ouverts:
            if d < debut[x["id"]] or d > (M[x["id"]].get("ech") or auj):
                continue
            m = M[x["id"]]
            for e in J.get("evenements") or []:
                if x["t"] not in (e.get("tickers") or []) or e.get("type") not in EV_TYPES:
                    continue
                q, D = str(e.get("quand") or ""), e.get("donnees") or {}
                if q <= x["at"] or epoch(q) > now or (e["type"] == "depot_reglementaire" and not D.get("important")):
                    continue
                L = [y for y in m.get("ev") or [] if y["id"] != e["id"]]
                L.append({"id": e["id"], "type": e["type"], "quand": q, "titre": str(e.get("titre") or "")[:160]})
                L.sort(key=lambda y: y["quand"])
                m["ev"] = [y for y in L if y["type"] != "mouvement"][-5:] + [y for y in L if y["type"] == "mouvement"][-3:]
                m["ev"].sort(key=lambda y: y["quand"])
        d = plus_jours(d, 1)
    for x in ouverts:
        M[x["id"]]["evVu"] = auj
        if M[x["id"]]["etat"] == "fini":
            M[x["id"]]["evFin"] = True


# ---------------------------------------------------------------- entrée, sortie
def cours(y, p1, cache={}):
    k = (y, p1)
    if k not in cache:
        cache[k] = None
        for essai in range(3):
            try:
                req = urllib.request.Request(SERVEUR + "/yh?" + urllib.parse.urlencode({"s": y, "d": p1}), headers={"User-Agent": "le-desk-idees"})
                with urllib.request.urlopen(req, timeout=40) as r:
                    cache[k] = lire_yahoo(json.loads(r.read()))
                    break
            except Exception as e:
                print("cours illisible", y, essai + 1, str(e)[:100], flush=True)
                time.sleep(3 * (essai + 1))
        time.sleep(0.2)
    return cache[k]


def lire_doc(p):
    if DOSSIER:
        f = os.path.join(DOSSIER, p)
        return json.load(open(f, encoding="utf-8")) if os.path.exists(f) else None
    from scanner_relais import relais
    b = relais(p, brut=True)
    return json.loads(b) if b else None


def main():
    mode = (sys.argv[1] if len(sys.argv) > 1 else "essai").strip() or "essai"
    now = time.time()
    doc = lire_doc(ENTREE) or {}
    items = [x for x in doc.get("items") or [] if x.get("id") and x.get("t") and x.get("at")]
    vieux = lire_doc(SORTIE) or {}
    vm = vieux.get("m") or {}
    mise = float(doc.get("mise") or mc.LIGNE_EUR)
    M = {}
    if items:
        # une seule date de départ pour tous : le serveur garde les cours en mémoire par adresse
        p1 = int(min(epoch(x["at"]) for x in items) // 86400 - 40) * 86400
        Q = cours(INDICE, p1)
        for x in items:
            S = cours(x.get("y") or x["t"], p1)
            cur = {"GBp": "GBP", "GBX": "GBP", "ZAc": "ZAR", "ILA": "ILS"}.get(S["cur"], S["cur"]) if S else "USD"
            F = None if cur == "USD" else cours(cur + "USD=X", p1)
            try:
                m = mesurer(x, S, Q, F, now, mise)
            except Exception as e:
                print("mesure impossible", x["id"], x["t"], e, flush=True)
                m = {"etat": "illisible"}
            v = vm.get(x["id"])
            if m["etat"] == "illisible" and v and v.get("etat") in ("cours", "fini"):   # panne de cours : on garde la dernière mesure, datée
                m = {k: z for k, z in v.items() if k not in ("ev", "evVu", "evFin")}
            M[x["id"]] = m
        evenements(items, M, vm, lire_doc, now)
    R = {"maj": datetime.datetime.fromtimestamp(now, UTC).strftime("%Y-%m-%dT%H:%M:%SZ"), "indice": INDICE, "mise": mise, "m": M, "bilan": bilan(items, M),
         "illisibles": [x["t"] for x in items if M[x["id"]]["etat"] == "illisible"]}
    print(len(items), "idées,", {e: sum(1 for m in M.values() if m["etat"] == e) for e in ("attente", "cours", "fini", "illisible")}, flush=True)
    corps = json.dumps(R, ensure_ascii=False, separators=(",", ":")).encode()
    if mode != "normal":
        print("essai, non écrit :", corps[:1500].decode("utf-8", "ignore"))
        return
    if DOSSIER:
        os.makedirs(os.path.join(DOSSIER, "data/idees"), exist_ok=True)
        open(os.path.join(DOSSIER, SORTIE), "wb").write(corps)
        return
    from scanner_relais import ecrire
    ecrire(SORTIE, corps, "Idées : mesure de %d idée(s)" % len(items))
    print(SORTIE, "écrit")


if __name__ == "__main__":
    main()
