#!/usr/bin/env python3
"""Achats d'initiés groupés, détectés chaque matin (GitHub Actions, workflow « Initiés groupés »).

Mêmes critères que le bilan rétrospectif (scripts/retro.py, branche du 4 déc. 2026) :
  * univers : les 1 034 actions américaines de scripts/retro_univers.txt ;
  * faits : formulaire 4 de la SEC (et 4/A), transaction sur le marché code P, sens A (acquisition),
    montant = nombre d'actions x prix, daté du jour de DÉPÔT à la SEC, personne = premier déclarant ;
  * grappe : au moins 2 personnes différentes, ou au moins 250 000 $ cumulés, sur les dépôts des 30 derniers jours ;
  * signal : le jour (séance) où la condition devient vraie, seulement si elle n'a pas déjà été vraie dans
    les 21 séances de la fenêtre active précédente (même règle « ins_actif » que retro.py) ;
  * mesure : entrée à l'ouverture de la séance suivante, clôture de la 1re, 5e et 10e séance, écart avec QQQ
    sur les mêmes séances (cours ajustés Yahoo). Frais 0,4 % aller-retour pour le portefeuille gardé 10 séances.

Source : index quotidien d'EDGAR (form.AAAAMMJJ.idx) puis le dépôt complet de chaque formulaire 4 des sociétés de
l'univers. Rien de payant. Écrit data/meta/inities.json dans la branche donnees-inities, puis demande au serveur
Cloudflare de le recopier dans le dépôt de données et de notifier les nouvelles grappes (route /inities-notifier).

Usage : python3 scripts/inities.py            (GITHUB_TOKEN de l'Action et secret SEC_CONTACT dans l'environnement)
        python3 scripts/inities.py --sans-ecrire  (calcule et affiche, n'écrit rien, ne notifie pas)
"""
import base64, bisect, datetime, json, os, re, sys, threading, time, urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

ICI = os.path.dirname(os.path.abspath(__file__))
# L'état est gardé dans la branche donnees-inities de ce dépôt (jeton GITHUB_TOKEN de l'Action, aucun secret à créer) ;
# le serveur Cloudflare le recopie dans le dépôt privé de données (data/meta/inities.json), où l'appli le lit.
TOK = os.environ.get("GITHUB_TOKEN", "")
REPO = os.environ.get("GITHUB_REPOSITORY", "thibaultgalzox-alt/Le_Desk")
BRANCHE = "donnees-inities"
OUT = "data/meta/inities.json"
CONTACT = os.environ.get("SEC_CONTACT", "").strip()
UA_SEC = {"User-Agent": ("LeDesk personal research " + CONTACT).strip(), "Accept-Encoding": "identity"}
UA_WEB = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"}
DEPUIS = "2026-03-02"      # lecture des dépôts depuis cette date (un mois de contexte avant la mesure)
HORS_ECH = "2026-04-01"    # le bilan s'arrête aux données SEC de 2026 T1 : tout signal à partir d'ici est hors échantillon
SEUIL_P, SEUIL_V, FEN_J, ACTIF = 2, 250000, 30, 21
HORIZONS, GARDE, FRAIS = (1, 5, 10), 10, 0.4
GARDER_FAITS = 100         # jours de faits gardés dans le fichier (fenêtre de 30 jours et règle des 21 séances)
SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev")
# Rappel chiffré du bilan rétrospectif (retro.py, 4 déc. 2026, 1 032 titres, 2019 à 2026 T1)
RAPPEL = {"periode": "2019 à 2026 T1", "titres": 1032, "j1": 0.25, "z": 4.7, "garde10": 20.1, "qqq": 20.8,
          "texte": "Sur 2019 à 2026 T1 (1 032 actions américaines), le lendemain d'une grappe le titre a fait en moyenne 0,25 point de mieux que QQQ (z 4,7, tient sur les deux moitiés de la période). Gardé 10 séances, frais déduits : 20,1 % par an contre 20,8 % pour QQQ, réglage choisi après coup, donc à confirmer hors échantillon."}
METHODE = ("Formulaire 4 de la SEC, transactions sur le marché (code P), datées du jour de dépôt. Grappe : au moins 2 initiés, ou 250 000 $, "
           "sur 30 jours, signal le jour où la condition devient vraie. Mesure : entrée à l'ouverture de la séance suivante, écart avec QQQ "
           "sur les mêmes séances. Portefeuille : parts égales gardées 10 séances, le reste dans QQQ, frais 0,4 % aller-retour.")


# ---------------------------------------------------------------- réseau
class Cadence:
    """au plus n requêtes par seconde vers la SEC (elle en tolère 10)"""
    def __init__(self, n):
        self.pas, self.t, self.v = 1.0 / n, 0.0, threading.Lock()

    def attendre(self):
        with self.v:
            now = time.monotonic()
            self.t = max(self.t + self.pas, now)
            d = self.t - now
        if d > 0:
            time.sleep(d)


SEC = Cadence(8)


ABSENT = set()   # adresses qui ont répondu 404 (un jour férié n'a pas d'index)


def get(url, essais=4):
    sec = "sec.gov" in url
    for k in range(essais):
        if sec:
            SEC.attendre()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA_SEC if sec else UA_WEB), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                ABSENT.add(url)
                return None
            if k == essais - 1:
                print("  HTTP", e.code, url[:100], flush=True)
            time.sleep(1.5 * (k + 1) * (4 if e.code in (403, 429) else 1) * (5 if e.code == 429 and not sec else 1))
        except Exception as e:
            if k == essais - 1:
                print("  échec", url[:100], e, flush=True)
            time.sleep(1.5 * (k + 1))
    return None


def api(chemin, method="GET", body=None):
    req = urllib.request.Request("https://api.github.com/repos/" + REPO + "/" + chemin, method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": "Bearer " + TOK, "Accept": "application/vnd.github+json",
                                          "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "le-desk-inities"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def branche():
    """crée la branche de données (à partir du commit lancé) si elle n'existe pas encore"""
    try:
        api("git/ref/heads/" + BRANCHE)
    except urllib.error.HTTPError as e:
        if e.code != 404:
            raise
        api("git/refs", "POST", {"ref": "refs/heads/" + BRANCHE, "sha": os.environ["GITHUB_SHA"]})
        print("Branche", BRANCHE, "créée", flush=True)


def gh(path, method="GET", body=None):
    if method == "GET":
        path += "?ref=" + BRANCHE
    else:
        body = dict(body, branch=BRANCHE)
    req = urllib.request.Request("https://api.github.com/repos/" + REPO + "/contents/" + path, method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": "Bearer " + TOK, "Accept": "application/vnd.github+json",
                                          "X-GitHub-Api-Version": "2022-11-28", "User-Agent": "le-desk-inities"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        if e.code == 404 and method == "GET":
            return None
        raise


def lire_etat():
    j = gh(OUT)
    if not j:
        return None, None
    if j.get("content"):
        return json.loads(base64.b64decode(j["content"]).decode()), j["sha"]
    # fichier de plus de 1 Mo : contenu par l'adresse brute
    req = urllib.request.Request("https://api.github.com/repos/" + REPO + "/contents/" + OUT + "?ref=" + BRANCHE,
                                 headers={"Authorization": "Bearer " + TOK, "Accept": "application/vnd.github.raw+json", "User-Agent": "le-desk-inities"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read()), j["sha"]


def ecrire_etat(E, sha, msg):
    corps = json.dumps(E, ensure_ascii=False, separators=(",", ":")) + "\n"
    for k in range(3):
        try:
            r = gh(OUT, "PUT", {"message": msg, "content": base64.b64encode(corps.encode()).decode(), **({"sha": sha} if sha else {})})
            return r["content"]["sha"]
        except urllib.error.HTTPError as e:
            if e.code in (409, 422) and k < 2:      # quelqu'un a écrit entre-temps : on reprend le sha
                j = gh(OUT); sha = j and j["sha"]; continue
            raise


# ---------------------------------------------------------------- SEC
def ciks_univers(univ):
    b = get("https://www.sec.gov/files/company_tickers.json")
    if not b:
        raise SystemExit("SEC : liste des sociétés illisible (contact SEC_CONTACT ?)")
    m = {}
    for x in json.loads(b).values():
        t = str(x.get("ticker", "")).upper().replace("-", ".")
        if t in univ:
            m.setdefault(int(x["cik_str"]), t)
    return m


def jours_ouvres(a, b):
    d, out = datetime.date.fromisoformat(a), []
    fin = datetime.date.fromisoformat(b)
    while d <= fin:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += datetime.timedelta(days=1)
    return out


def index_du_jour(jour, ciks):
    """formulaires 4 du jour dont l'émetteur (ou un déclarant) est une société de l'univers : liste de chemins .txt"""
    d = datetime.date.fromisoformat(jour)
    u = f"https://www.sec.gov/Archives/edgar/daily-index/{d.year}/QTR{(d.month - 1) // 3 + 1}/form.{d.strftime('%Y%m%d')}.idx"
    b = get(u)
    if b is None:
        return "absent" if u in ABSENT else None
    vus, out, corps = set(), [], False
    for l in b.decode("latin-1").splitlines():
        if not corps:
            corps = l.startswith("-----")
            continue
        p = l.split()
        if len(p) < 5 or p[0] not in ("4", "4/A"):
            continue
        try:
            cik = int(p[-3])
        except ValueError:
            continue
        if cik in ciks and p[-1] not in vus:
            vus.add(p[-1]); out.append(p[-1])
    return out


def txt(e, chemin):
    x = e.find(chemin)
    return (x.text or "").strip() if x is not None and x.text else ""


def lire_formulaire(chemin, jour, univ):
    """transactions P (acquisition) d'un formulaire 4 : liste de faits [t, dépôt, personne, montant, nom, qualité, date]"""
    b = get("https://www.sec.gov/Archives/" + chemin)
    if not b:
        return None
    s = b.decode("utf-8", "replace")
    i, j = s.find("<ownershipDocument"), s.find("</ownershipDocument>")
    if i < 0 or j < 0:
        return []
    try:
        doc = ET.fromstring(s[i:j + len("</ownershipDocument>")])
    except ET.ParseError:
        return []
    t = txt(doc, "issuer/issuerTradingSymbol").upper().replace("-", ".")
    soc = txt(doc, "issuer/issuerName")[:60]
    if t not in univ:
        return []
    ro = doc.find("reportingOwner")
    qui = txt(ro, "reportingOwnerId/rptOwnerCik") if ro is not None else ""
    nom = txt(ro, "reportingOwnerId/rptOwnerName") if ro is not None else ""
    q = []
    if ro is not None:
        rel = ro.find("reportingOwnerRelationship")
        if rel is not None:
            oui = lambda k: txt(rel, k) in ("1", "true", "True")
            if txt(rel, "officerTitle"):
                q.append(txt(rel, "officerTitle"))
            elif oui("isOfficer"):
                q.append("dirigeant")
            if oui("isDirector"):
                q.append("administrateur")
            if oui("isTenPercentOwner"):
                q.append("détient plus de 10 %")
    out = []
    for tr in doc.findall("nonDerivativeTable/nonDerivativeTransaction"):
        if txt(tr, "transactionCoding/transactionCode") != "P":
            continue
        if (txt(tr, "transactionAmounts/transactionAcquiredDisposedCode/value") or "A") != "A":
            continue
        try:
            v = float(txt(tr, "transactionAmounts/transactionShares/value") or 0) * float(txt(tr, "transactionAmounts/transactionPricePerShare/value") or 0)
        except ValueError:
            v = 0
        out.append([t, jour, qui or chemin, round(v), nom[:60], ", ".join(q)[:60], txt(tr, "transactionDate/value")[:10], soc])
    return out


# ---------------------------------------------------------------- cours (Yahoo, ajustés)
YAHOO_DIRECT = True
def yahoo(t, p1):
    q = f"/v8/finance/chart/{urllib.parse.quote(t.replace('.', '-'))}?period1={p1}&period2={int(time.time())}&interval=1d&events=div%2Csplit"
    global YAHOO_DIRECT
    b = get("https://query2.finance.yahoo.com" + q, essais=2) if YAHOO_DIRECT else None
    if not b:   # Yahoo refuse souvent GitHub Actions (429) : au premier refus, tout passe par le serveur Cloudflare (route /yh)
        YAHOO_DIRECT = False
        b = get(SERVEUR + "/yh?" + urllib.parse.urlencode({"s": t.replace(".", "-"), "d": p1}))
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
            if c is None or o is None or a is None or c <= 0:
                continue
            out[datetime.datetime.utcfromtimestamp(ts + off).strftime("%Y-%m-%d")] = (o * a / c, a)
        return out
    except Exception:
        return {}


# ---------------------------------------------------------------- grappes
def grappes(faits, dates):
    """signaux au sens de retro.py : [(t, jour de dépôt, indice de séance, personnes, montant, faits de la fenêtre)]"""
    par = {}
    for f in faits:
        par.setdefault(f[0], []).append(f)
    D, out = len(dates), []
    for t, L in par.items():
        L.sort(key=lambda x: x[1])
        actif = set()
        for d in sorted({x[1] for x in L}):
            lim = (datetime.date.fromisoformat(d) - datetime.timedelta(days=FEN_J)).isoformat()
            fen = [x for x in L if lim < x[1] <= d]
            pers, mont = len({x[2] for x in fen}), sum(x[3] for x in fen)
            if pers >= SEUIL_P or mont >= SEUIL_V:
                j = bisect.bisect_left(dates, d)
                if j >= D:                       # dépôt du jour même, séance pas encore dans le calendrier
                    j = D
                if not any(k in actif for k in range(max(0, j - ACTIF), j)):
                    out.append((t, d, j, pers, mont, fen))
                actif.update(range(j, j + ACTIF))
    return out


def suivi(sig, cours, Q, dates):
    """écart avec QQQ à J+1, J+5, J+10, et l'écart du moment pour un signal en cours"""
    j, D, c = sig["_j"], len(dates), cours.get(sig["t"], {})
    e = j + 1
    if e >= D or dates[e] not in c:
        return {"k": 0}
    o0, q0 = c[dates[e]][0], Q[dates[e]][0]
    res, k = {}, 0
    for h in range(1, GARDE + 1):
        d = e + h - 1
        if d >= D or dates[d] not in c:
            break
        k = h
        ecart = round(((c[dates[d]][1] / o0 - 1) - (Q[dates[d]][1] / q0 - 1)) * 100, 2)
        res["now"], res["titre"] = ecart, round((c[dates[d]][1] / o0 - 1) * 100, 2)
        if h in HORIZONS:
            res[str(h)] = ecart
    res["k"], res["entree"] = k, dates[e]
    return res


def stats(S):
    out = {}
    for h in HORIZONS:
        v = [s["suivi"][str(h)] for s in S if str(h) in s.get("suivi", {})]
        if v:
            out[str(h)] = {"n": len(v), "ecart": round(sum(v) / len(v), 2), "justes": round(100 * sum(x > 0 for x in v) / len(v)),
                           "net": round(sum(v) / len(v) - FRAIS, 2) if h == GARDE else None}
    return out


def portefeuille(S, cours, Q, dates):
    """même calcul que retro.py : chaque soir, parts égales sur les signaux de la séance, gardées 10 séances ;
    chaque cohorte pèse 1/10 du capital, la part sans signal reste dans QQQ ; frais 0,2 % à l'entrée et 0,2 % à la sortie"""
    D = len(dates)
    coh = {}
    for s in S:
        if s["_j"] + 1 < D:
            coh.setdefault(s["_j"] + 1, []).append(s["t"])
    if not coh:
        return None
    tot, poids = [0.0] * D, [0.0] * D
    for e, ts in coh.items():
        for d in range(e, min(D, e + GARDE)):
            r = []
            for t in ts:
                c = cours.get(t, {})
                if dates[d] in c and (d == e or dates[d - 1] in c):
                    r.append(c[dates[d]][1] / c[dates[d]][0] - 1 if d == e else c[dates[d]][1] / c[dates[d - 1]][1] - 1)
            m = sum(r) / len(r) if r else 0.0
            fr = (FRAIS / 2 / 100 if d == e else 0) + (FRAIS / 2 / 100 if d == e + GARDE - 1 else 0)
            tot[d] += (m - fr) / GARDE; poids[d] += 1 / GARDE
    debut = min(coh)
    cs = cq = pic = 1.0; creux = 0.0; inv = 0.0; serie = []
    for d in range(debut, D):
        dq = Q[dates[d]][1] / Q[dates[d - 1]][1] - 1
        p = min(poids[d], 1.0)
        cs *= 1 + tot[d] + (1 - p) * dq; cq *= 1 + dq; inv += p
        pic = max(pic, cs); creux = min(creux, cs / pic - 1)
        serie.append([dates[d], round((cs - 1) * 100, 2), round((cq - 1) * 100, 2)])
    n = D - debut
    return {"debut": dates[debut], "au": dates[-1], "seances": n, "total": round((cs - 1) * 100, 1), "qqqTotal": round((cq - 1) * 100, 1),
            "baisseMax": round(creux * 100, 1), "investi": round(inv / max(1, n) * 100), "serie": serie[-260:]}


# ---------------------------------------------------------------- principal
def main():
    sans_ecrire = "--sans-ecrire" in sys.argv
    if not CONTACT:
        print("Secret SEC_CONTACT absent : la SEC refuse les requêtes sans contact. Rien à faire.")
        return
    if not TOK and not sans_ecrire:
        print("Jeton GITHUB_TOKEN absent : rien à faire.")
        return
    if TOK and not sans_ecrire:
        branche()
    univ = {l.strip() for l in open(os.path.join(ICI, "retro_univers.txt")) if l.strip()}
    E, sha = (lire_etat() if TOK else (None, None))
    E = E or {}
    E.setdefault("lus", []); E.setdefault("faits", []); E.setdefault("signaux", [])
    auj = datetime.date.today().isoformat()
    ciks = ciks_univers(univ)
    print(f"Univers : {len(univ)} titres, {len(ciks)} identifiants SEC", flush=True)

    # 1. dépôts pas encore lus, du plus ancien au plus récent (rattrapage la première fois, puis la veille)
    lus = set(E["lus"])
    a_lire = [d for d in jours_ouvres(DEPUIS, auj) if d not in lus]
    print(f"Jours à lire : {len(a_lire)}" + (f" ({a_lire[0]} à {a_lire[-1]})" if a_lire else ""), flush=True)
    t0, nf = time.time(), 0
    with ThreadPoolExecutor(8) as pool:
        for n, d in enumerate(a_lire):
            chemins = index_du_jour(d, ciks)
            if chemins is None or chemins == "absent":
                # index absent (404) : jour férié s'il est ancien, pas encore publié s'il est récent ; autre échec : relu au prochain passage
                if chemins == "absent" and d < (datetime.date.today() - datetime.timedelta(days=4)).isoformat():
                    lus.add(d)
                print(f"  {d} : pas d'index" + ("" if chemins == "absent" else " (échec, relu au prochain passage)"), flush=True)
                continue
            res = list(pool.map(lambda c: lire_formulaire(c, d, univ), chemins))
            if any(r is None for r in res) and d >= (datetime.date.today() - datetime.timedelta(days=4)).isoformat():
                print(f"  {d} : {sum(r is None for r in res)} dépôts illisibles, jour relu au prochain passage", flush=True)
                continue
            E["faits"] = [f for f in E["faits"] if f[1] != d] + [f for r in res if r for f in r]
            nf += sum(len(r) for r in res if r)
            lus.add(d)
            print(f"  {d} : {len(chemins)} formulaires 4, {sum(len(r) for r in res if r)} transactions P ({time.time() - t0:.0f} s)", flush=True)
            if TOK and not sans_ecrire and n % 15 == 14:      # sauvegarde d'étape pendant un long rattrapage
                E["lus"] = sorted(lus)
                sha = ecrire_etat(E, sha, f"Initiés : lecture jusqu'au {d}")
            if time.time() - t0 > 4.5 * 3600:
                print("  arrêt avant la limite de temps, la suite au prochain passage", flush=True)
                break
    E["lus"] = sorted(lus)
    if TOK and not sans_ecrire and a_lire:
        sha = ecrire_etat(E, sha, f"Initiés : lecture jusqu'au {max(lus) if lus else ''}")

    # 2. calendrier des séances et grappes
    p1 = int(datetime.datetime.fromisoformat(DEPUIS).timestamp()) - 40 * 86400
    Q = yahoo("QQQ", p1)
    if not Q:
        raise SystemExit("Yahoo : pas de cours de QQQ (lecture SEC gardée, calcul au prochain passage)")
    dates = sorted(Q)
    G = grappes(E["faits"], dates)
    # les faits ne sont gardés que 100 jours : au-delà de 40 jours, un signal n'est plus recalculable, on garde celui enregistré
    fige = max(HORS_ECH, (datetime.date.today() - datetime.timedelta(days=GARDER_FAITS - 60)).isoformat()) if E.get("premierCalcul") else HORS_ECH
    E["premierCalcul"] = E.get("premierCalcul") or auj
    anciens = {s["id"]: s for s in E["signaux"]}
    S = [dict(s, _j=bisect.bisect_left(dates, s["d"])) for s in E["signaux"] if s["d"] < fige]
    limR = (datetime.date.today() - datetime.timedelta(days=4)).isoformat()
    for t, d, j, pers, mont, fen in G:
        if d < fige:
            continue
        nouveau = d >= limR and j >= len(dates) - 2
        ide = t + "-" + d
        S.append({"id": ide, "t": t, "nom": next((x[7] for x in fen if len(x) > 7 and x[7]), ""), "d": d,
                  "seance": dates[j] if j < len(dates) else d, "personnes": pers, "montant": round(mont),
                  "achats": [{"nom": x[4], "q": x[5], "v": x[3], "dT": x[6], "dep": x[1]} for x in sorted(fen, key=lambda x: -x[3])][:8],
                  "nouveau": nouveau or bool(anciens.get(ide, {}).get("nouveau") and d >= limR), "_j": j})
    # 3. suivi : cours des titres signalés
    cours = {}
    for t in sorted({s["t"] for s in S}):
        cours[t] = yahoo(t, p1)
        time.sleep(0.2)
    for s in S:
        s["suivi"] = suivi(s, cours, Q, dates)
    fini = [s for s in S if s["suivi"].get("k", 0) >= GARDE]
    E["stats"] = stats(S)
    E["pf"] = portefeuille(S, cours, Q, dates)
    for s in S:
        s.pop("_j", None)
    S.sort(key=lambda s: (s["d"], s["montant"]), reverse=True)
    E["signaux"] = S
    lim = (datetime.date.today() - datetime.timedelta(days=GARDER_FAITS)).isoformat()
    E["faits"] = [f for f in E["faits"] if f[1] >= lim]
    E.update({"maj": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"), "derniereSeance": dates[-1], "rappel": RAPPEL,
              "methode": METHODE, "horsEchantillon": HORS_ECH, "lusJusqua": max(lus) if lus else None,
              "nFinis": len(fini), "nouveaux": [s["id"] for s in S if s.get("nouveau")]})
    print(f"Grappes hors échantillon : {len(S)} (dont {len(fini)} mesurées sur 10 séances), nouvelles : {E['nouveaux']}", flush=True)
    print("Stats :", json.dumps(E["stats"]), flush=True)
    if E["pf"]:
        print("Portefeuille :", {k: v for k, v in E["pf"].items() if k != "serie"}, flush=True)
    if sans_ecrire or not TOK:
        return
    sha = ecrire_etat(E, sha, f"Initiés : {E['lusJusqua']}, {len(E['nouveaux'])} nouvelle(s) grappe(s)")
    if os.environ.get("DESK_NOTIFIER", "1") == "1":   # recopie dans le dépôt de données, puis notification des nouvelles grappes
        try:
            with urllib.request.urlopen(urllib.request.Request(SERVEUR + "/inities-notifier", headers=UA_WEB), timeout=60) as r:
                print("Notification :", r.read().decode()[:300], flush=True)
        except Exception as e:
            print("Notification impossible :", e, flush=True)


if __name__ == "__main__":
    main()
