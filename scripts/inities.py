#!/usr/bin/env python3
"""Radar des achats d'initiés groupés, v2 (10 déc. 2026), chaque matin de semaine sur GitHub Actions (workflow « Initiés groupés »).

Ce n'est plus présenté comme un signal gagnant : testé à l'aveugle de 2010 à 2026 sur 6 032 sociétés américaines
(scripts/inities_test.py et scripts/recherche/), il ne bat pas l'indice une fois les frais de Trade Republic payés.
C'est un radar d'information : qui, parmi les dirigeants, met son propre argent dans sa société, à quel prix, et où en est le cours.

  * univers : toutes les sociétés cotées sur Nasdaq, NYSE, NYSE American et Cboe (liste SEC company_tickers_exchange.json) ;
  * faits : formulaire 4 (et 4/A), transaction sur le marché code P, sens A, au moins 10 000 $, hors plans programmés 10b5-1 ;
  * grappe : achats d'une même société espacés de moins de 30 jours ; elle apparaît le jour de dépôt où, sur 30 jours,
    au moins 2 personnes ont acquis, ou au moins 250 000 $ au total ;
  * prix payé : moyenne des prix déclarés pondérée par les montants, corrigée des divisions d'actions ;
  * radar : grappes de moins de 30 jours, plus les grappes de moins d'un an dont le cours n'a pas dépassé de plus de 10 %
    le prix payé (idée de tHIBS ; le test montre qu'aucun seuil ne gagne après frais, c'est affiché tel quel).

Rattrapage : jeux trimestriels de la SEC (rapides) puis l'index quotidien d'EDGAR pour les jours suivants.
État complet dans data/meta/inities_etat.json (branche donnees-inities) ; version allégée pour l'appli dans data/meta/inities.json,
recopiée dans le dépôt de données par le serveur Cloudflare (route /inities-notifier), qui notifie les nouvelles grappes retenues.

Usage : python3 scripts/inities.py              (GITHUB_TOKEN de l'Action et secret SEC_CONTACT dans l'environnement)
        python3 scripts/inities.py --sans-ecrire (calcule et affiche, n'écrit rien, ne notifie pas)
"""
import base64, bisect, csv, datetime, io, json, os, re, sys, threading, time, urllib.error, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
import inities_suivi, jeton_serveur

ICI = os.path.dirname(os.path.abspath(__file__))
TOK = os.environ.get("GITHUB_TOKEN", "")
REPO = os.environ.get("GITHUB_REPOSITORY", "thibaultgalzox-alt/Le_Desk")
BRANCHE = "donnees-inities"
OUT = "data/meta/inities_etat.json"     # état complet (faits d'un an), lu et écrit par ce script
PUB = "data/meta/inities.json"          # version allégée lue par l'appli
CONTACT = os.environ.get("SEC_CONTACT", "").strip()
UA_SEC = {"User-Agent": ("LeDesk personal research " + CONTACT).strip(), "Accept-Encoding": "identity"}
UA_WEB = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"}
VERSION = 2
GARDE_J = 400              # jours de faits gardés (grappes d'un an + fenêtre de 30 jours)
FEN_J, SEUIL_P, SEUIL_V, MIN_V = 30, 2, 250000, 10000
RECENT_J, AGE_MAX_J, ECART_MAX = 30, 365, 0.10
COURS_MIN, MAX_ANCIENS = 1.0, 80     # sous 1 $ : titres trop spéculatifs ; liste des anciennes limitée pour l'appli
BOURSES = {"Nasdaq", "NYSE", "NYSE American", "CBOE", "NYSE Arca"}
SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev")
TEST = {"periode": "2010 à 2026", "societes": 6032, "achats": 342000,
        "j1": 0.36, "frais": 1.1, "regles": 3312, "parOperation": -0.8,
        "pf2019": {"v1": -13.1, "ancre": 6.6, "spy": 16.0, "qqq": 20.7},
        "texte": ("Testé à l'aveugle sur les dépôts de 2006 à 2026, avec les frais réels de Trade Republic. Grappes simples : +0,36 point le lendemain, "
                  "puis plus rien, et les frais effacent l'écart. Neuf autres idées, testées le 29 décembre 2026 (bon palmarès de l'initié, "
                  "vendeur devenu acquéreur, premier geste depuis 3 ans…) : aucune ne bat le Nasdaq 100."),
        "piste": ("Une seule mérite d'être suivie : les initiés sans habitude de calendrier, sur des titres très échangés. De 2019 à 2026, "
                  "ce panier a fait +16,7 % par an après frais, contre +21,4 % pour le Nasdaq 100 et +16,4 % pour le S&P 500. "
                  "Il a dépassé des titres comparables d'environ 5 points par an, mais de 0,3 point seulement de 2010 à 2018, et une bonne part "
                  "du gain vient de quelques titres."),
        "limite": ("Ces chiffres sont flattés : seules les sociétés encore cotées aujourd'hui sont comptées. Un radar d'information, pas un signal ni un conseil.")}
METHODE = ("Formulaires 4 de la SEC, toutes les sociétés cotées aux États-Unis, opérations sur le marché d'au moins 10 000 $, hors plans programmés. "
           "Grappe : au moins 2 initiés, ou 250 000 $, sur 30 jours. Prix payé : moyenne des prix déclarés pondérée par les montants. "
           "Restent affichées les grappes de moins de 30 jours, et celles de moins d'un an dont le cours n'a pas dépassé de plus de 10 % le prix payé.")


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
def societes():
    b = get("https://www.sec.gov/files/company_tickers_exchange.json")
    if not b:
        raise SystemExit("SEC : liste des sociétés illisible (contact SEC_CONTACT ?)")
    m = {}
    for cik, nom, t, ex in json.loads(b)["data"]:
        if ex in BOURSES and t and int(cik) not in m:
            m[int(cik)] = [t.upper().replace("-", "."), (nom or "")[:60]]
    return m


def rel_code(rel, titre):
    """D administrateur, O dirigeant, T plus de 10 %, C PDG, F directeur financier, X autre"""
    r, t = (rel or "").lower(), (titre or "").lower()
    out = ("D" if "director" in r else "") + ("O" if "officer" in r or titre else "") + ("T" if "ten" in r or "10%" in r else "")
    tt = t.replace(".", "")
    if "chief executive" in t or re.search(r"\bceo\b", tt) or t.strip() in ("president", "president and director"):
        out += "C"
    if "chief financial" in t or re.search(r"\bcfo\b", tt):
        out += "F"
    return out or "X"


def qualite(code, titre):
    q = []
    if titre:
        q.append(titre)
    elif "O" in code:
        q.append("dirigeant")
    if "D" in code:
        q.append("administrateur")
    if "T" in code:
        q.append("détient plus de 10 %")
    return ", ".join(q)[:60]


def flt(s):
    try:
        return float(s)
    except Exception:
        return 0.0


def trimestre(cle, soc, depuis):
    """jeu trimestriel de la SEC : faits P du trimestre (None si le fichier n'existe pas encore)"""
    b = None
    for rep in ("datastandardsinnovation", "structureddata", "dera"):
        b = get(f"https://www.sec.gov/files/{rep}/data/insider-transactions-data-sets/{cle}_form345.zip", essais=2)
        if b:
            break
    if not b:
        return None
    z = zipfile.ZipFile(io.BytesIO(b))
    nom = {n.split("/")[-1].upper(): n for n in z.namelist()}
    tsv = lambda n: csv.DictReader(io.TextIOWrapper(z.open(nom[n]), encoding="utf-8", errors="replace"), delimiter="\t")
    iso = lambda s: datetime.datetime.strptime(s.strip(), "%d-%b-%Y").date().isoformat()
    sub = {}
    for r in tsv("SUBMISSION.TSV"):
        try:
            c, d = int(r.get("ISSUERCIK") or 0), iso(r["FILING_DATE"])
        except Exception:
            continue
        if c in soc and (r.get("DOCUMENT_TYPE") or "").startswith("4") and d >= depuis:
            sub[r["ACCESSION_NUMBER"]] = [c, d, int((r.get("AFF10B5ONE") or "").strip().lower() in ("1", "true", "y", "yes"))]
    own = {}
    for r in tsv("REPORTINGOWNER.TSV"):
        a = r["ACCESSION_NUMBER"]
        if a in sub and a not in own:
            code = rel_code(r.get("RPTOWNER_RELATIONSHIP"), r.get("RPTOWNER_TITLE"))
            own[a] = [r.get("RPTOWNERCIK", "") or a, (r.get("RPTOWNERNAME") or "")[:60], code, qualite(code, (r.get("RPTOWNER_TITLE") or "").strip())]
    out = []
    for r in tsv("NONDERIV_TRANS.TSV"):
        a = r["ACCESSION_NUMBER"]
        if a not in sub or r.get("TRANS_CODE") != "P" or (r.get("TRANS_ACQUIRED_DISP_CD") or "A") != "A":
            continue
        c, d, plan = sub[a]
        o = own.get(a, [a, "", "X", ""])
        n, px = flt(r.get("TRANS_SHARES")), flt(r.get("TRANS_PRICEPERSHARE"))
        try:
            dT = iso(r.get("TRANS_DATE", ""))
        except Exception:
            dT = d
        out.append([soc[c][0], d, o[0], round(n * px), o[1], o[3], dT, soc[c][1], o[2], round(n), round(px, 4),
                    round(flt(r.get("SHRS_OWND_FOLWNG_TRANS"))), plan])
    return out


PLEIN = {}


def index_trimestre(d):
    """index complet du trimestre (full-index, mis à jour chaque nuit par la SEC) : {date: [(type, cik, chemin)]}, dernière date"""
    cle = (d.year, (d.month - 1) // 3 + 1)
    if cle not in PLEIN:
        b = get(f"https://www.sec.gov/Archives/edgar/full-index/{cle[0]}/QTR{cle[1]}/form.idx")
        par, corps = {}, False
        for l in (b or b"").decode("latin-1").splitlines():
            if not corps:
                corps = l.startswith("-----")
                continue
            p = l.split()
            if len(p) < 5 or p[0] not in ("4", "4/A"):
                continue
            try:
                par.setdefault(p[-2], []).append((p[0], int(p[-3]), p[-1]))
            except ValueError:
                continue
        PLEIN[cle] = (par, max(par) if par else "")
        print(f"  index complet {cle[0]} T{cle[1]} : {sum(len(v) for v in par.values())} formulaires 4, jusqu'au {PLEIN[cle][1]}", flush=True)
    return PLEIN[cle]


def index_du_jour(jour, ciks):
    """formulaires 4 du jour dont l'émetteur (ou un déclarant) est une société cotée : liste de chemins .txt.
    Index quotidien d'EDGAR ; s'il est refusé (403 depuis le 7 déc. 2026, et les jours fériés), index complet du trimestre."""
    d = datetime.date.fromisoformat(jour)
    u = f"https://www.sec.gov/Archives/edgar/daily-index/{d.year}/QTR{(d.month - 1) // 3 + 1}/form.{d.strftime('%Y%m%d')}.idx"
    b = get(u, essais=2)
    if b is None:
        par, der = index_trimestre(d)
        if jour in par:
            vus, out = set(), []
            for ty, cik, ch in par[jour]:
                if cik in ciks and ch not in vus:
                    vus.add(ch); out.append(ch)
            return out
        return "absent" if (u in ABSENT or (der and der > jour)) else None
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
    x = e.find(chemin) if e is not None else None
    return (x.text or "").strip() if x is not None and x.text else ""


def lire_formulaire(chemin, jour, soc):
    """transactions P (acquisition) d'un formulaire 4, au format des faits"""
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
    try:
        c = int(txt(doc, "issuer/issuerCik") or 0)
    except ValueError:
        return []
    if c not in soc:
        return []
    ro = doc.find("reportingOwner")
    qui, nom = txt(ro, "reportingOwnerId/rptOwnerCik"), txt(ro, "reportingOwnerId/rptOwnerName")[:60]
    rel = ro.find("reportingOwnerRelationship") if ro is not None else None
    oui = lambda k: txt(rel, k) in ("1", "true", "True")
    titre = txt(rel, "officerTitle")[:40]
    code = rel_code(",".join(x for x, k in (("Director", "isDirector"), ("Officer", "isOfficer"), ("TenPercentOwner", "isTenPercentOwner")) if oui(k)), titre)
    plan = int(txt(doc, "aff10b5One") in ("1", "true", "True"))
    out = []
    for tr in doc.findall("nonDerivativeTable/nonDerivativeTransaction"):
        if txt(tr, "transactionCoding/transactionCode") != "P":
            continue
        if (txt(tr, "transactionAmounts/transactionAcquiredDisposedCode/value") or "A") != "A":
            continue
        n, px = flt(txt(tr, "transactionAmounts/transactionShares/value")), flt(txt(tr, "transactionAmounts/transactionPricePerShare/value"))
        out.append([soc[c][0], jour, qui or chemin, round(n * px), nom, qualite(code, titre), txt(tr, "transactionDate/value")[:10] or jour,
                    soc[c][1], code, round(n), round(px, 4), round(flt(txt(tr, "postTransactionAmounts/sharesOwnedFollowingTransaction/value"))), plan])
    return out


def jours_ouvres(a, b):
    d, out = datetime.date.fromisoformat(a), []
    fin = datetime.date.fromisoformat(b)
    while d <= fin:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d += datetime.timedelta(days=1)
    return out


# ---------------------------------------------------------------- cours (Yahoo : dernière clôture et divisions d'actions)
YAHOO_DIRECT = [True]


def yahoo(t, p1):
    s = t.replace(".", "-")
    b = None
    if YAHOO_DIRECT[0]:
        b = get(f"https://query2.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(s)}?period1={p1}&period2={int(time.time())}&interval=1d&events=split", essais=1)
        if not b:      # Yahoo refuse souvent GitHub Actions (429) : tout passe alors par le serveur Cloudflare (route /yh)
            YAHOO_DIRECT[0] = False
    if not b:
        b = get(SERVEUR + "/yh?" + urllib.parse.urlencode({"s": s, "d": p1}), essais=3)
    if not b:
        return None
    try:
        r = json.loads(b)["chart"]["result"][0]
        off = r["meta"].get("gmtoffset", 0)
        cl = r["indicators"]["quote"][0]["close"]
        L = [(datetime.datetime.utcfromtimestamp(ts + off).strftime("%Y-%m-%d"), c) for ts, c in zip(r.get("timestamp") or [], cl) if c]
        sp = sorted((datetime.datetime.utcfromtimestamp(x["date"] + off).strftime("%Y-%m-%d"), x["numerator"] / x["denominator"])
                    for x in (r.get("events", {}).get("splits") or {}).values() if x.get("denominator"))
        return {"l": L, "sp": sp} if L else None
    except Exception:
        return None


def lire_seances(titres):
    """séances des 80 derniers jours : [date, ouverture ajustée, clôture ajustée, clôture, volume]"""
    p1 = int(time.time()) - 80 * 86400

    def un(t):
        b = get(SERVEUR + "/yh?" + urllib.parse.urlencode({"s": t.replace(".", "-"), "d": p1}), essais=3)
        try:
            r = json.loads(b)["chart"]["result"][0]
            off, q = r["meta"].get("gmtoffset", 0), r["indicators"]["quote"][0]
            adj = r["indicators"].get("adjclose", [{}])[0].get("adjclose") or q["close"]
            return [[datetime.datetime.utcfromtimestamp(ts + off).strftime("%Y-%m-%d"), o * a / c, a, c, v or 0]
                    for ts, o, a, c, v in zip(r.get("timestamp") or [], q["open"], adj, q["close"], q["volume"]) if o and a and c]
        except Exception:
            return None
    with ThreadPoolExecutor(3) as pool:
        return dict(zip(titres, pool.map(un, titres)))


def facteur_division(sp, dT):
    """nombre d'actions d'aujourd'hui pour une action détenue le jour dT (divisions et regroupements après dT)"""
    f = 1.0
    for d, r in sp:
        if d > dT:
            f *= r
    return f


# ---------------------------------------------------------------- grappes et radar
def grappes(faits, auj):
    """grappes d'achats (épisodes espacés de moins de 30 jours), signal le jour de dépôt où la condition devient vraie"""
    D = datetime.date.fromisoformat
    par = {}
    for f in faits:
        if f[3] >= MIN_V and not f[12] and f[9] > 0 and f[10] > 0:
            par.setdefault(f[0], []).append(f)
    lim = (D(auj) - datetime.timedelta(days=AGE_MAX_J)).isoformat()
    out = []
    for t, L in par.items():
        L.sort(key=lambda f: f[1])
        i = 0
        while i < len(L):
            j = i + 1
            while j < len(L) and (D(L[j][1]) - D(L[j - 1][1])).days < FEN_J:
                j += 1
            ep, i = L[i:j], j
            sig = None
            for d in sorted({f[1] for f in ep}):
                l30 = (D(d) - datetime.timedelta(days=FEN_J)).isoformat()
                fen = [f for f in ep if l30 < f[1] <= d]
                if len({f[2] for f in fen}) >= SEUIL_P or sum(f[3] for f in fen) >= SEUIL_V:
                    sig = d
                    break
            if not sig or sig < lim:
                continue
            pers = {f[2] for f in ep}
            parts = [f[9] / (f[11] - f[9]) for f in ep if f[11] > f[9] * 1.001]
            codes = "".join(f[8] for f in ep)
            out.append({"id": t + "-" + sig, "t": t, "nom": next((f[7] for f in ep if f[7]), ""), "d": sig, "seance": sig,
                        "dernier": ep[-1][1], "personnes": len(pers), "montant": round(sum(f[3] for f in ep)),
                        "pdg": int("C" in codes), "daf": int("F" in codes),
                        "dirigeants": len({f[2] for f in ep if any(c in f[8] for c in "OCF")}),
                        "fonds": int(all(f[8] == "T" for f in ep)), "part": round(100 * min(max(parts), 10)) if parts else None,
                        "libre": int(any(f[8] != "T" and inities_suivi.sans_habitude(t, f[2], f[1]) for f in ep)),
                        "achats": [{"nom": f[4], "q": f[5], "v": f[3], "dT": f[6], "dep": f[1], "px": f[10]} for f in sorted(ep, key=lambda f: -f[3])][:8],
                        "_ep": ep})
    return out


def radar(G, auj):
    """prix moyen payé, cours actuel et écart ; garde les grappes récentes et les anciennes restées proches du prix payé"""
    p1 = int(time.time()) - (AGE_MAX_J + 40) * 86400
    cours = {}
    tick = sorted({g["t"] for g in G})
    print(f"Cours Yahoo : {len(tick)} titres", flush=True)
    with ThreadPoolExecutor(3) as pool:
        for t, c in zip(tick, pool.map(lambda t: yahoo(t, p1), tick)):
            cours[t] = c
    D = datetime.date.fromisoformat
    R = []
    for g in G:
        c = cours.get(g["t"])
        age = (D(auj) - D(g["d"])).days
        g["age"] = age
        g["ancien"] = age > RECENT_J
        if c:
            # prix déclarés aberrants (faute de frappe dans le formulaire, placement privé) : écartés s'ils s'éloignent de plus de 40 %
            # du cours de clôture du jour de l'opération
            dates = [x[0] for x in c["l"]]
            ep = []
            for f in g["_ep"]:
                k = bisect.bisect_right(dates, f[6]) - 1
                p = f[10] / facteur_division(c["sp"], f[6])
                if k < 0 or 0.6 <= p / c["l"][k][1] <= 1.67:
                    ep.append(f)
            n = sum(f[9] * facteur_division(c["sp"], f[6]) for f in ep)
            prix = sum(f[3] for f in ep) / n if n else None
            dj, cur = c["l"][-1]
            e = cur / prix - 1 if prix else None
            if e is not None and -0.95 < e < 20:
                g.update({"prix": round(prix, 2), "cours": round(cur, 2), "coursLe": dj, "ecart": round(100 * e, 1),
                          "montant": round(sum(f[3] for f in ep)), "personnes": len({f[2] for f in ep}) or g["personnes"]})
                g["achats"] = [a for a in g["achats"] if any(f[1] == a["dep"] and f[3] == a["v"] for f in ep)]
        if g.get("prix") and g["personnes"] < SEUIL_P and g["montant"] < SEUIL_V:   # la grappe ne tenait qu'à un prix aberrant
            continue
        if g.get("cours") is not None and g["cours"] < COURS_MIN:
            continue
        if age <= RECENT_J or (g.get("ecart") is not None and g["ecart"] <= 100 * ECART_MAX):
            R.append(g)
    return R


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
    E, sha = (lire_etat() if TOK else (None, None))
    if not E or E.get("version") != VERSION:      # passage à la v2 : on repart de zéro (univers et format des faits changent)
        E = {"version": VERSION, "lus": [], "trimestres": [], "faits": [], "vus": []}
    auj = datetime.date.today().isoformat()
    depuis = (datetime.date.today() - datetime.timedelta(days=GARDE_J)).isoformat()
    soc = societes()
    ciks = set(soc)
    print(f"Sociétés cotées : {len(soc)}", flush=True)
    t0 = time.time()
    # 1a. rattrapage rapide par les jeux trimestriels de la SEC (fichiers publiés quelques semaines après la fin du trimestre)
    d0 = datetime.date.fromisoformat(depuis)
    y, q = d0.year, (d0.month - 1) // 3 + 1
    lus = set(E["lus"])
    while datetime.date(y, 3 * q, 28) < datetime.date.today():
        cle = f"{y}q{q}"
        if cle not in E["trimestres"]:
            F = trimestre(cle, soc, depuis)
            if F is not None:
                fin = datetime.date(y, 3 * q, 30 if q in (2, 3) else 31)
                E["faits"] = [f for f in E["faits"] if not (f"{y}-{3 * q - 2:02d}-01" <= f[1] <= fin.isoformat())] + F
                E["trimestres"].append(cle)
                lus.update(jours_ouvres(f"{y}-{3 * q - 2:02d}-01", fin.isoformat()))
                print(f"  trimestre {cle} : {len(F)} transactions P ({time.time() - t0:.0f} s)", flush=True)
            else:
                print(f"  trimestre {cle} : pas encore publié, lecture jour par jour", flush=True)
        q += 1
        if q == 5:
            y, q = y + 1, 1
    # 1b. jours suivants par l'index quotidien d'EDGAR
    a_lire = [d for d in jours_ouvres(depuis, auj) if d not in lus]
    print(f"Jours à lire : {len(a_lire)}" + (f" ({a_lire[0]} à {a_lire[-1]})" if a_lire else ""), flush=True)
    with ThreadPoolExecutor(8) as pool:
        for n, d in enumerate(a_lire):
            chemins = index_du_jour(d, ciks)
            if chemins is None or chemins == "absent":
                if chemins == "absent" and d < (datetime.date.today() - datetime.timedelta(days=4)).isoformat():
                    lus.add(d)
                print(f"  {d} : pas d'index" + ("" if chemins == "absent" else " (échec, relu au prochain passage)"), flush=True)
                continue
            res = list(pool.map(lambda c: lire_formulaire(c, d, soc), chemins))
            if any(r is None for r in res) and d >= (datetime.date.today() - datetime.timedelta(days=4)).isoformat():
                print(f"  {d} : {sum(r is None for r in res)} dépôts illisibles, jour relu au prochain passage", flush=True)
                continue
            E["faits"] = [f for f in E["faits"] if f[1] != d] + [f for r in res if r for f in r]
            lus.add(d)
            print(f"  {d} : {len(chemins)} formulaires 4, {sum(len(r) for r in res if r)} transactions P ({time.time() - t0:.0f} s)", flush=True)
            if TOK and not sans_ecrire and n % 10 == 9:      # sauvegarde d'étape pendant un long rattrapage
                E["lus"] = sorted(x for x in lus if x >= depuis)
                sha = ecrire_etat(E, sha, f"Initiés : lecture jusqu'au {d}")
            if time.time() - t0 > 4.3 * 3600:
                print("  arrêt avant la limite de temps, la suite au prochain passage", flush=True)
                break
    E["lus"] = sorted(x for x in lus if x >= depuis)
    E["faits"] = [f for f in E["faits"] if f[1] >= depuis]
    # 2. grappes et radar
    G = grappes(E["faits"], auj)
    R = radar(G, auj)
    vus = set(E.get("vus", []))
    limR = (datetime.date.today() - datetime.timedelta(days=4)).isoformat()
    premier = not vus
    for g in R:
        g["nouveau"] = (g["id"] not in vus) and g["d"] >= limR and not premier
    # notification : seulement les nouvelles grappes où le PDG ou le directeur financier a acquis, ou au moins 3 initiés
    notif = [g["id"] for g in R if g["nouveau"] and (g["pdg"] or g["daf"] or g["personnes"] >= 3)]
    E["vus"] = sorted(vus | {g["id"] for g in G})[-6000:]
    for g in R:
        g.pop("_ep", None)
    R.sort(key=lambda g: (g["ancien"], -int(g["d"].replace("-", "")) if not g["ancien"] else g.get("ecart", 99)))
    nA = sum(1 for g in R if g["ancien"])
    recents = [g for g in R if not g["ancien"]]
    # anciennes : les plus solides d'abord (PDG ou directeur financier, nombre d'initiés, montant), puis triées par écart
    anciens = sorted([g for g in R if g["ancien"]], key=lambda g: -(2 * (g["pdg"] + g["daf"]) + min(g["personnes"], 5) + min(g["montant"], 5e6) / 1e6))[:MAX_ANCIENS]
    anciens.sort(key=lambda g: g["ecart"])
    for g in anciens:
        g["achats"] = g["achats"][:3]
    R = recents + anciens
    # suivi en direct de la piste du test v3 ; une panne ici ne doit jamais bloquer le radar
    try:
        inities_suivi.maj(E, auj, lire_seances)
    except Exception as e:
        print("Suivi impossible :", repr(e), flush=True)
    P = {"version": VERSION, "suivi": inities_suivi.resume(E.get("suivi", [])), "maj": datetime.datetime.utcnow().strftime("%Y-%m-%dT%H:%M:%SZ"), "lusJusqua": max(lus) if lus else None,
         "societes": len(soc), "nGrappesAn": len(G), "nAnciens": nA, "test": TEST, "methode": METHODE,
         "seuils": {"recentJ": RECENT_J, "ageMaxJ": AGE_MAX_J, "ecartMax": round(100 * ECART_MAX)},
         "signaux": R, "nouveaux": notif}
    print(f"Grappes sur un an : {len(G)} ; radar : {len(recents)} récentes, {len(anciens)} anciennes proches du prix payé ; à notifier : {notif}", flush=True)
    if sans_ecrire or not TOK:
        print(json.dumps(R[:3], ensure_ascii=False)[:1500])
        return
    E["maj"] = P["maj"]
    sha = ecrire_etat(E, sha, f"Initiés : état au {P['lusJusqua']}")
    # version allégée pour l'appli (recopiée dans le dépôt de données par le serveur)
    corps = json.dumps(P, ensure_ascii=False, separators=(",", ":")) + "\n"
    j = gh(PUB)
    for k in range(3):
        try:
            gh(PUB, "PUT", {"message": f"Initiés : radar au {P['lusJusqua']}, {len(notif)} à notifier",
                            "content": base64.b64encode(corps.encode()).decode(), **({"sha": j["sha"]} if j else {})})
            break
        except urllib.error.HTTPError as e:
            if e.code in (409, 422) and k < 2:
                j = gh(PUB); continue
            raise
    if os.environ.get("DESK_NOTIFIER", "1") == "1":
        try:
            with urllib.request.urlopen(urllib.request.Request(SERVEUR + "/inities-notifier", headers=jeton_serveur.entetes(UA_WEB)), timeout=60) as r:
                print("Notification :", r.read().decode()[:300], flush=True)
        except Exception as e:
            print("Notification impossible :", e, flush=True)


if __name__ == "__main__":
    main()
