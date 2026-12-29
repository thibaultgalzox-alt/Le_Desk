#!/usr/bin/env python3
"""Danger à 2 semaines de chaque titre (29 déc. 2026), calculé chaque matin avant le scanner. Sans IA ni clé.

  python3 scripts/danger.py CHEMIN/le_desk_data [T1,T2,...]

1. Télécharge un an de cours quotidiens (Yahoo) pour tous les titres de la Bibliothèque et de la Watchlist, dans CHEMIN/_cours/T.json
   (même format que data/charts, plus « adj » : clôtures dividendes compris). Le scanner s'en sert aussi pour ses signaux graphiques.
2. Risque de chute = chance qu'une clôture des 10 prochaines séances soit au moins 10 % sous le cours d'aujourd'hui, d'après la
   volatilité des 60 dernières séances et la présence de résultats dans les 10 séances. Coefficients figés, appris jusqu'à fin 2025.
3. Écrit data/meta/danger.json, garde une photo par semaine (data/danger/AAAA-MM-JJ.json, jamais réécrite) et compare les photos
   passées à ce qui est arrivé (« suivi »).

Test à l'aveugle : scripts/scanner_test/REGLES.md et RESULTATS.md. Le tri tient chaque année de 2020 à 2026 ; le pourcentage annoncé, lui,
est trop bas pendant un krach. L'appli montre donc le niveau et ce qui est arrivé aux titres de ce niveau, pas une chance exacte.
Ce n'est PAS une prévision de baisse : un titre dangereux peut aussi beaucoup monter.
"""
import datetime, glob, json, math, os, re, sys, threading, time, urllib.error, urllib.parse, urllib.request
from concurrent.futures import ThreadPoolExecutor

COEF = {"v": 1.71956, "ev": 0.58448, "vev": -0.34349, "c": -2.16747}   # avec date de résultats connue
COEF_SANS = {"v": 1.65906, "ev": 0.0, "vev": 0.0, "c": -2.05994}        # date inconnue : volatilité seule
SEUILS = (0.03, 0.07, 0.15, 0.30)
NOMS = ("très faible", "faible", "moyen", "élevé", "très élevé")
# période cachée 2020 à 2026, titres américains : part des titres de chaque niveau ayant perdu 10 % ou plus, puis 20 % ou plus, en 10 séances
TEST = {"du": "2020-01", "au": "2026-12", "chute10": [3.6, 5.4, 11.7, 26.1, 43.1], "chute20": [0.7, 0.9, 1.8, 6.3, 17.3],
        "ecartes": 41.2, "gardes": 11.9}
PART_ECARTEE = 0.20       # le cinquième le plus dangereux de l'univers du jour (règle testée)
LIQ_MIN = 1e6             # dollars échangés par jour, moyenne 20 séances
USD = {"USD": 1, "EUR": 1.1, "GBP": 1.3, "GBp": .013, "CHF": 1.2, "DKK": .15, "SEK": .1, "NOK": .1, "CAD": .72}  # ordre de grandeur, pour le seuil de liquidité seulement
EUROPE = re.compile(r"\.(?![A-CV]$)[A-Z]+$")   # AIR.PA, AZN.L... : test du 29 déc. 2026 sous la barre fixée d'avance (AUC 0,67), donc aucun niveau
TYPES_NON = ("dette", "fonds_ferme", "fiducie")


def lire(p, defaut=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return defaut


def ecrire(p, o):
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(o, f, ensure_ascii=False, separators=(",", ":")); f.write("\n")


# ---------------------------------------------------------------- calcul (sans réseau, testé dans tests/test_danger.py)
def vol60(adj):
    """écart type (moyenne nulle) des variations quotidiennes des 60 dernières séances ; None sous 54 variations"""
    L = [math.log(b / a) for a, b in zip(adj[-61:-1], adj[-60:]) if a and b and a > 0 and b > 0]
    return math.sqrt(sum(x * x for x in L) / len(L)) if len(L) >= 54 else None


def risque(v, comptes=None):
    """chance annoncée d'une chute de 10 % en 10 séances ; comptes : True, False ou None (date inconnue)"""
    k, e = (COEF_SANS, 0) if comptes is None else (COEF, 1 if comptes else 0)
    x = math.log(max(v, 1e-4)) + 3.7
    return 1 / (1 + math.exp(-(k["v"] * x + k["ev"] * e + k["vev"] * e * x + k["c"])))


def niveau(p):
    return 1 + sum(p >= s for s in SEUILS)


def comptes_proches(date_res, au):
    """résultats attendus dans les 10 séances (14 jours) après la date du cours ; None si la prochaine date est inconnue"""
    if not date_res or date_res <= au:
        return None
    return date_res <= (datetime.date.fromisoformat(au) + datetime.timedelta(days=14)).isoformat()


def liquidite(d, dev):
    L = [r[4] * (r[5] or 0) for r in d[-20:]]
    return sum(L) / len(L) * USD.get(dev or "USD", .1) if L else 0


def chute(adj, dates, au, h=10):
    """pire clôture des h séances après `au`, en fraction ; None si pas encore h séances"""
    if au not in dates:
        return None
    i = dates.index(au)
    if i + h >= len(dates) or not adj[i]:
        return None
    return min(adj[i + 1:i + h + 1]) / adj[i] - 1


# ---------------------------------------------------------------- cours
class Cadence:
    def __init__(self, n):
        self.pas, self.t, self.v = 1.0 / n, 0.0, threading.Lock()

    def attendre(self):
        with self.v:
            now = time.monotonic(); self.t = max(self.t + self.pas, now); d = self.t - now
        if d > 0:
            time.sleep(d)


CAD = Cadence(10)
ERR = {}


def symbole(t):
    p = t.rsplit(".", 1)
    return p[0] + "-" + p[1] if len(p) == 2 and p[1] in ("A", "B", "C", "V") else t


def lire_yahoo(j, maintenant=None):
    """réponse de Yahoo -> {"d": [[date, o, h, l, c, v]], "adj": [...], "dev": devise}, séance en cours écartée"""
    r = j["chart"]["result"][0]; m = r["meta"]; off = m.get("gmtoffset", 0); q = r["indicators"]["quote"][0]
    aj = (r["indicators"].get("adjclose") or [{}])[0].get("adjclose") or q["close"]
    fin = ((m.get("currentTradingPeriod") or {}).get("regular") or {}).get("end")
    now = maintenant or time.time()
    jour = lambda ts: datetime.datetime.fromtimestamp(ts + off, datetime.timezone.utc).strftime("%Y-%m-%d")
    encours = jour(fin) if fin and now < fin + 900 else None
    d, a = [], []
    for i, ts in enumerate(r.get("timestamp") or []):
        o, h, l, c, v = (q[k][i] for k in ("open", "high", "low", "close", "volume"))
        if None in (o, h, l, c, aj[i]) or c <= 0 or o <= 0 or aj[i] <= 0 or jour(ts) == encours:
            continue
        if d and d[-1][0] == jour(ts):
            d.pop(); a.pop()
        d.append([jour(ts), round(o, 4), round(h, 4), round(l, 4), round(c, 4), int(v or 0)]); a.append(round(aj[i], 5))
    return {"d": d, "adj": a, "dev": m.get("currency"), "nom": m.get("shortName")}


def telecharger(t, plage="1y"):
    for k in range(4):
        CAD.attendre()
        hote = ("query1", "query2")[k % 2]
        u = f"https://{hote}.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(symbole(t))}?range={plage}&interval=1d"
        try:
            with urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "LeDesk-danger/1.0"}), timeout=30) as r:
                return lire_yahoo(json.loads(r.read()))
        except urllib.error.HTTPError as e:
            ERR[e.code] = ERR.get(e.code, 0) + 1
            if e.code == 404:
                return None
            time.sleep((k + 1) * (5 if e.code == 429 else 1))
        except Exception as e:
            ERR[type(e).__name__] = ERR.get(type(e).__name__, 0) + 1
            time.sleep(k + 1)
    return None


def semaines(d):
    """dernière clôture de chaque semaine, comme data/charts (sert à la moyenne 40 semaines)"""
    w = {}
    for r in d:
        x = datetime.date.fromisoformat(r[0]); w[(x - datetime.timedelta(days=x.weekday())).isoformat()] = r[4]
    return [[k, v] for k, v in w.items()]


# ---------------------------------------------------------------- suivi en conditions réelles
def suivi(data, cours):
    par = {n: [0, 0, 0.0] for n in range(1, 6)}; tri = {"ecartes": [0, 0], "gardes": [0, 0]}; photos = 0; prem = None
    for p in sorted(glob.glob(os.path.join(data, "danger/*.json"))):
        S = lire(p) or {}; n0 = tri["ecartes"][0] + tri["gardes"][0]; prem = prem or S.get("au")
        for t, x in (S.get("items") or {}).items():
            C = None if EUROPE.search(t) else cours.get(t)   # la première photo contenait encore des titres européens
            c = chute(C["adj"], [r[0] for r in C["d"]], S["au"]) if C else None
            if c is None:
                continue
            k = "ecartes" if x[2] else "gardes"; b = c <= -.10
            par[x[0]][0] += 1; par[x[0]][1] += b; par[x[0]][2] += x[1]; tri[k][0] += 1; tri[k][1] += b
        photos += tri["ecartes"][0] + tri["gardes"][0] > n0
    pc = lambda a, b: round(100 * a / b, 1) if b else None
    return {"premiere": prem, "photosMesurees": photos, "niveaux": [{"n": v[0], "annonce": pc(v[2] / 100, v[0]), "observe": pc(v[1], v[0])} for v in par.values()],
            "ecartes": {"n": tri["ecartes"][0], "chutes": pc(*tri["ecartes"][::-1])}, "gardes": {"n": tri["gardes"][0], "chutes": pc(*tri["gardes"][::-1])}}


def main():
    base = sys.argv[1]; data = os.path.join(base, "data")
    idx = (lire(os.path.join(data, "meta/libIndex.json"), {}) or {}).get("items", {})
    wl = lire(os.path.join(data, "watchlist/main.json"), {}) or {}
    V = lire(os.path.join(data, "meta/veille.json"), {}) or {}
    cal = {r["s"]: r.get("d") for r in (lire(os.path.join(data, "cache/cal2.json"), {}) or {}).get("rows", []) if r.get("s")}
    perso = [i["t"] for s in wl.get("sections", []) for i in s.get("items", []) if i.get("k") == "stock"]
    if len(sys.argv) > 2:
        titres = sys.argv[2].split(",")
    else:
        titres = sorted({t for t, x in idx.items() if x.get("type") not in TYPES_NON} | set(perso) | set(V.get("ins") or {}) | {"QQQ"}
                        | {t for t, r in (V.get("res") or {}).items() if (r.get("px") or {}).get("sig")})
    t0 = time.time(); cours = {}
    with ThreadPoolExecutor(12) as ex:
        for t, c in zip(titres, ex.map(telecharger, titres)):
            if c and len(c["d"]) >= 30:
                cours[t] = c
    print(f"Cours : {len(cours)} titres sur {len(titres)} en {time.time() - t0:.0f} s, erreurs {ERR}", flush=True)
    if len(cours) < .6 * len(titres):
        raise SystemExit("trop de cours manquants : danger et signaux graphiques du jour laissés tels quels")
    au = max((c["d"][-1][0] for c in cours.values()), key=lambda d: sum(c["d"][-1][0] == d for c in cours.values())) if cours else None
    items, hors = {}, {}
    for t, c in cours.items():
        c["w"] = semaines(c["d"]); c["t"] = t
        ecrire(os.path.join(base, "_cours", t + ".json"), c)
        # cours figé depuis plus de 5 jours (radiation, suspension) ou fonds indiciel : pas de note
        if t == "QQQ" or (idx.get(t) or {}).get("type") == "etf" or c["d"][-1][0] < (datetime.date.fromisoformat(au) - datetime.timedelta(days=5)).isoformat():
            continue
        if EUROPE.search(t):
            hors[t] = int(liquidite(c["d"], c["dev"]) < LIQ_MIN); continue
        v = vol60(c["adj"])
        if v is None or v < .001:
            continue
        lib = lire(os.path.join(data, f"lib/{t}.json"), {}) or {}
        nd = ((lib.get("cons") or {}).get("next") or {}).get("d"); nd = nd if nd and nd > c["d"][-1][0] else cal.get(t)
        e = comptes_proches(nd, c["d"][-1][0]); p = risque(v, e); liq = liquidite(c["d"], c["dev"])
        items[t] = {"p": p, "e": e, "liq": liq, "v": v}
    if not items:
        raise SystemExit("aucun danger calculé")
    U = sorted(x["p"] for x in items.values() if x["liq"] >= LIQ_MIN)
    seuil = U[int(len(U) * (1 - PART_ECARTEE))] if len(U) >= 50 else SEUILS[-1]
    # [niveau 1 à 5, chance annoncée en %, écarté du scanner 0 ou 1, résultats dans les 14 jours 1 ou 0 (null = date inconnue), peu échangé 0 ou 1]
    I = {t: [niveau(x["p"]), round(x["p"] * 100, 1), int(x["p"] >= seuil), None if x["e"] is None else int(x["e"]), int(x["liq"] < LIQ_MIN)] for t, x in sorted(items.items())}
    lundi = datetime.date.fromisoformat(au); lundi -= datetime.timedelta(days=lundi.weekday())
    photos = [os.path.basename(p)[:10] for p in glob.glob(os.path.join(data, "danger/*.json"))]
    if not any(p >= lundi.isoformat() for p in photos) and len(I) >= 1000:
        ecrire(os.path.join(data, "danger", au + ".json"), {"au": au, "seuil": round(seuil * 100, 1), "items": {t: x[:3] for t, x in I.items() if not x[4]}})
    n = [sum(x[0] == k for x in I.values()) for k in range(1, 6)]
    ecrire(os.path.join(data, "meta/danger.json"), {
        "au": au, "maj": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), "seuil": round(seuil * 100, 1), "noms": NOMS, "test": TEST,
        "compte": n, "suivi": suivi(data, cours), "items": I, "hors": hors,   # hors : titres européens sans niveau, 1 si trop peu échangé
        "methode": "Volatilité des 60 dernières séances et résultats attendus dans les 14 jours. Chute : une clôture au moins 10 % plus bas dans les 10 séances."})
    print(f"Danger au {au} : {len(I)} titres, par niveau {n}, écartés à partir de {seuil * 100:.1f} %")


if __name__ == "__main__":
    main()
