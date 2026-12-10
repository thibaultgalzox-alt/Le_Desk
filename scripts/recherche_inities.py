#!/usr/bin/env python3
"""Recherche « initiés groupés v2 » : collecte de l'historique complet pour un test à l'aveugle (GitHub Actions).

  python3 scripts/recherche_inities.py collecte DOSSIER

1. Liste des sociétés cotées aujourd'hui sur Nasdaq, NYSE, NYSE American, Cboe (SEC company_tickers_exchange.json).
2. Formulaires 4 de 2007 T1 au dernier trimestre publié (jeux trimestriels de la SEC, deux adresses possibles),
   puis les jours suivants par l'index quotidien d'EDGAR. On garde chaque achat sur le marché (code P, sens A)
   et le total des cessions sur le marché (code S) par société et par jour de dépôt.
3. Cours Yahoo (ouverture et clôture ajustées, volume, divisions d'actions) des sociétés qui ont au moins un achat,
   plus les indices QQQ, SPY, RSP, IWM. Yahoo direct, sinon le serveur Cloudflare (route /yh).
4. Fichiers compacts pour le calcul : achats.tsv.gz, cessions.tsv.gz, cours_*.npz (rendements en float16).
Tout est repris là où il s'est arrêté (cache GitHub Actions).
"""
import csv, datetime, gzip, io, json, os, sys, threading, time, urllib.error, urllib.parse, urllib.request, zipfile
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor

CONTACT = os.environ.get("SEC_CONTACT", "").strip()
UA_SEC = {"User-Agent": ("LeDesk personal research " + CONTACT).strip(), "Accept-Encoding": "identity"}
UA_WEB = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"}
SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev")
AN0 = 2007
COURS_DEPUIS = "2009-06-01"
INDICES = ["QQQ", "SPY", "RSP", "IWM"]
BOURSES = {"Nasdaq", "NYSE", "NYSE American", "CBOE", "NYSE Arca"}
LIMITE = float(os.environ.get("LIMITE_S", 5.3 * 3600))
T0 = time.time()


class Cadence:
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


def get(url, essais=4):
    sec = "sec.gov" in url
    for k in range(essais):
        if sec:
            SEC.attendre()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA_SEC if sec else UA_WEB), timeout=120) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if k == essais - 1:
                print("  HTTP", e.code, url[:110], flush=True)
            time.sleep(1.5 * (k + 1) * (4 if e.code in (403, 429) else 1))
        except Exception as e:
            if k == essais - 1:
                print("  échec", url[:110], e, flush=True)
            time.sleep(1.5 * (k + 1))
    return None


def iso(s):
    try:
        return datetime.datetime.strptime(s.strip(), "%d-%b-%Y").date().isoformat()
    except Exception:
        return ""


def flt(s):
    try:
        return float(s)
    except Exception:
        return 0.0


def rel_code(rel, titre):
    """D administrateur, O dirigeant, T plus de 10 %, X autre ; C pour PDG, F pour directeur financier"""
    r = (rel or "").lower()
    out = ""
    if "director" in r:
        out += "D"
    if "officer" in r or titre:
        out += "O"
    if "ten" in r or "10%" in r:
        out += "T"
    t = (titre or "").lower()
    if "chief executive" in t or "ceo" in t.replace(".", "") or t.strip() in ("president", "president and director"):
        out += "C"
    if "chief financial" in t or "cfo" in t.replace(".", ""):
        out += "F"
    return out or "X"


# ---------------------------------------------------------------- 1. sociétés cotées
def societes(dos):
    p = os.path.join(dos, "societes.json")
    if os.path.exists(p):
        return json.load(open(p))
    b = get("https://www.sec.gov/files/company_tickers_exchange.json")
    j = json.loads(b)
    m = {}
    for cik, nom, t, ex in j["data"]:
        if ex in BOURSES and t and str(cik) not in m:
            m[str(cik)] = [t.upper().replace("-", "."), nom, ex]
    json.dump(m, open(p, "w"))
    print("Sociétés cotées :", len(m), flush=True)
    return m


# ---------------------------------------------------------------- 2a. jeux trimestriels
ACH_COL = ["cik", "ticker", "depot", "dateT", "qui", "nom", "rel", "titre", "actions", "prix", "apres", "di", "plan", "acc"]


def trimestres(dos, soc):
    pe = os.path.join(dos, "trimestres.json")
    fait = json.load(open(pe)) if os.path.exists(pe) else {}
    auj = datetime.date.today()
    for y in range(AN0, auj.year + 1):
        for q in range(1, 5):
            cle = f"{y}q{q}"
            if cle in fait or datetime.date(y, 3 * q, 28) >= auj:
                continue
            b = None
            for rep in ("structureddata", "datastandardsinnovation", "dera"):
                b = get(f"https://www.sec.gov/files/{rep}/data/insider-transactions-data-sets/{cle}_form345.zip", essais=2)
                if b:
                    break
            if not b:
                print("  pas de fichier", cle, flush=True)
                continue
            z = zipfile.ZipFile(io.BytesIO(b))
            nom = {n.split("/")[-1].upper(): n for n in z.namelist()}

            def tsv(n):
                return csv.DictReader(io.TextIOWrapper(z.open(nom[n]), encoding="utf-8", errors="replace"), delimiter="\t")
            sub = {}
            for r in tsv("SUBMISSION.TSV"):
                c = str(int(r.get("ISSUERCIK") or 0))
                if c in soc and (r.get("DOCUMENT_TYPE") or "").startswith("4"):
                    plan = (r.get("AFF10B5ONE") or "").strip().lower() in ("1", "true", "y", "yes")
                    sub[r["ACCESSION_NUMBER"]] = [c, iso(r["FILING_DATE"]), plan]
            own = {}
            for r in tsv("REPORTINGOWNER.TSV"):
                a = r["ACCESSION_NUMBER"]
                if a in sub and a not in own:
                    own[a] = [r.get("RPTOWNERCIK", ""), (r.get("RPTOWNERNAME") or "")[:50],
                              rel_code(r.get("RPTOWNER_RELATIONSHIP"), r.get("RPTOWNER_TITLE")), (r.get("RPTOWNER_TITLE") or "")[:40]]
            ach, ces = [], {}
            for r in tsv("NONDERIV_TRANS.TSV"):
                a = r["ACCESSION_NUMBER"]
                if a not in sub:
                    continue
                code, sens = r.get("TRANS_CODE"), (r.get("TRANS_ACQUIRED_DISP_CD") or "A")
                c, dep, plan = sub[a]
                n, px = flt(r.get("TRANS_SHARES")), flt(r.get("TRANS_PRICEPERSHARE"))
                if code == "P" and sens == "A":
                    o = own.get(a, [a, "", "X", ""])
                    ach.append([c, soc[c][0], dep, iso(r.get("TRANS_DATE", "")), o[0], o[1], o[2], o[3], round(n), round(px, 4),
                                round(flt(r.get("SHRS_OWND_FOLWNG_TRANS"))), (r.get("DIRECT_INDIRECT_OWNERSHIP") or "D")[:1], int(plan), a])
                elif code == "S" and sens == "D":
                    k = (c, dep)
                    ces[k] = ces.get(k, 0) + n * px
            with gzip.open(os.path.join(dos, f"ach_{cle}.tsv.gz"), "wt") as f:
                w = csv.writer(f, delimiter="\t")
                w.writerows(ach)
            with gzip.open(os.path.join(dos, f"ces_{cle}.tsv.gz"), "wt") as f:
                w = csv.writer(f, delimiter="\t")
                w.writerows([[c, d, round(v)] for (c, d), v in ces.items()])
            fait[cle] = {"achats": len(ach), "cessions": len(ces), "fin": datetime.date(y, 3 * q, 30 if q in (2, 3) else 31).isoformat()}
            json.dump(fait, open(pe, "w"))
            print("  ", cle, len(ach), "achats", len(ces), "jours de cessions", f"({time.time() - T0:.0f} s)", flush=True)
    return fait


# ---------------------------------------------------------------- 2b. jours après le dernier trimestre (index quotidien)
def txt(e, chemin):
    x = e.find(chemin) if e is not None else None
    return (x.text or "").strip() if x is not None and x.text else ""


def lire_formulaire(chemin, jour, soc):
    b = get("https://www.sec.gov/Archives/" + chemin)
    if not b:
        return None
    s = b.decode("utf-8", "replace")
    i, j = s.find("<ownershipDocument"), s.find("</ownershipDocument>")
    if i < 0 or j < 0:
        return [], {}
    try:
        doc = ET.fromstring(s[i:j + len("</ownershipDocument>")])
    except ET.ParseError:
        return [], {}
    c = str(int(txt(doc, "issuer/issuerCik") or 0))
    if c not in soc:
        return [], {}
    ro = doc.find("reportingOwner")
    qui, nom = txt(ro, "reportingOwnerId/rptOwnerCik"), txt(ro, "reportingOwnerId/rptOwnerName")[:50]
    rel = ro.find("reportingOwnerRelationship") if ro is not None else None
    oui = lambda k: txt(rel, k) in ("1", "true", "True")
    rr = ",".join(x for x, k in (("Director", "isDirector"), ("Officer", "isOfficer"), ("TenPercentOwner", "isTenPercentOwner")) if oui(k))
    titre = txt(rel, "officerTitle")[:40]
    plan = int(txt(doc, "aff10b5One") in ("1", "true", "True"))
    acc = chemin.split("/")[-1].replace(".txt", "")
    ach, ces = [], 0.0
    for tr in doc.findall("nonDerivativeTable/nonDerivativeTransaction"):
        code = txt(tr, "transactionCoding/transactionCode")
        sens = txt(tr, "transactionAmounts/transactionAcquiredDisposedCode/value") or "A"
        n, px = flt(txt(tr, "transactionAmounts/transactionShares/value")), flt(txt(tr, "transactionAmounts/transactionPricePerShare/value"))
        if code == "P" and sens == "A":
            ach.append([c, soc[c][0], jour, txt(tr, "transactionDate/value")[:10], qui, nom, rel_code(rr, titre), titre, round(n), round(px, 4),
                        round(flt(txt(tr, "postTransactionAmounts/sharesOwnedFollowingTransaction/value"))),
                        (txt(tr, "ownershipNature/directOrIndirectOwnership/value") or "D")[:1], plan, acc])
        elif code == "S" and sens == "D":
            ces += n * px
    return ach, ({(c, jour): ces} if ces else {})


def jours_recents(dos, soc, depuis):
    pe = os.path.join(dos, "jours.json")
    fait = set(json.load(open(pe))) if os.path.exists(pe) else set()
    ciks = {int(c) for c in soc}
    d, auj = datetime.date.fromisoformat(depuis), datetime.date.today()
    with ThreadPoolExecutor(8) as pool:
        while d < auj:
            j = d.isoformat()
            d += datetime.timedelta(days=1)
            if datetime.date.fromisoformat(j).weekday() >= 5 or j in fait:
                continue
            if time.time() - T0 > LIMITE:
                print("  limite de temps : suite au prochain passage", flush=True)
                return False
            dd = datetime.date.fromisoformat(j)
            b = get(f"https://www.sec.gov/Archives/edgar/daily-index/{dd.year}/QTR{(dd.month - 1) // 3 + 1}/form.{dd.strftime('%Y%m%d')}.idx")
            if b is None:
                fait.add(j)
                continue
            vus, chemins, corps = set(), [], False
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
                    vus.add(p[-1]); chemins.append(p[-1])
            res = list(pool.map(lambda ch: lire_formulaire(ch, j, soc), chemins))
            ach = [a for r in res if r for a in r[0]]
            ces = {}
            for r in res:
                if r:
                    ces.update(r[1])
            with gzip.open(os.path.join(dos, f"ach_j{j}.tsv.gz"), "wt") as f:
                csv.writer(f, delimiter="\t").writerows(ach)
            with gzip.open(os.path.join(dos, f"ces_j{j}.tsv.gz"), "wt") as f:
                csv.writer(f, delimiter="\t").writerows([[c, dj, round(v)] for (c, dj), v in ces.items()])
            fait.add(j)
            json.dump(sorted(fait), open(pe, "w"))
            print(f"  {j} : {len(chemins)} formulaires 4, {len(ach)} achats ({time.time() - T0:.0f} s)", flush=True)
    return True


# ---------------------------------------------------------------- 3. cours
YDIRECT = [True]


def yahoo(t, p1):
    s = t.replace(".", "-")
    b = None
    if YDIRECT[0]:
        b = get(f"https://query2.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(s)}?period1={p1}&period2={int(time.time())}&interval=1d&events=div%2Csplit", essais=1)
        if not b:
            YDIRECT[0] = False
    if not b:
        b = get(SERVEUR + "/yh?" + urllib.parse.urlencode({"s": s, "d": p1}), essais=3)
    if not b:
        return None
    try:
        r = json.loads(b)["chart"]["result"][0]
        off = r["meta"].get("gmtoffset", 0)
        q = r["indicators"]["quote"][0]
        adj = r["indicators"].get("adjclose", [{}])[0].get("adjclose") or q["close"]
        L = []
        for i, ts in enumerate(r.get("timestamp") or []):
            c, o, a, v = q["close"][i], q["open"][i], adj[i], q["volume"][i]
            if c is None or o is None or a is None or c <= 0 or o <= 0:
                continue
            L.append([datetime.datetime.utcfromtimestamp(ts + off).strftime("%Y-%m-%d"), o * a / c, a, c, int(v or 0)])
        sp = [[datetime.datetime.utcfromtimestamp(x["date"] + off).strftime("%Y-%m-%d"), x["numerator"] / x["denominator"]]
              for x in (r.get("events", {}).get("splits") or {}).values() if x.get("denominator")]
        return {"l": L, "sp": sorted(sp)}
    except Exception:
        return None


def cours(dos, tickers):
    rep = os.path.join(dos, "cours")
    os.makedirs(rep, exist_ok=True)
    p1 = int(datetime.datetime.fromisoformat(COURS_DEPUIS).timestamp())
    manque = [t for t in tickers if not os.path.exists(os.path.join(rep, t + ".json"))]
    print(f"Cours : {len(tickers) - len(manque)} déjà là, {len(manque)} à lire", flush=True)

    def un(t):
        if time.time() - T0 > LIMITE:
            return
        d = yahoo(t, p1)
        json.dump(d or {"l": [], "sp": []}, open(os.path.join(rep, t + ".json"), "w"))
    with ThreadPoolExecutor(3) as pool:
        for k, _ in enumerate(pool.map(un, manque)):
            if k % 200 == 0:
                print(f"  cours {k}/{len(manque)} ({time.time() - T0:.0f} s, Yahoo direct {YDIRECT[0]})", flush=True)
    return all(os.path.exists(os.path.join(rep, t + ".json")) for t in tickers)


# ---------------------------------------------------------------- 4. paquet compact
def paquet(dos, sortie, tickers):
    import numpy as np
    os.makedirs(sortie, exist_ok=True)
    rep = os.path.join(dos, "cours")
    Q = json.load(open(os.path.join(rep, "SPY.json")))["l"]
    dates = [x[0] for x in Q]
    di = {d: i for i, d in enumerate(dates)}
    D, N = len(dates), len(tickers)
    RC = np.full((N, D), np.nan, np.float32)    # rendement clôture à clôture (ajusté)
    RO = np.full((N, D), np.nan, np.float32)    # ouverture / clôture de la veille (ajusté)
    DV = np.full((N, D), np.nan, np.float32)    # montant échangé en $ (clôture brute x volume)
    C0 = np.full(N, np.nan, np.float32)         # première clôture ajustée
    I0 = np.full(N, -1, np.int32)
    SP = {}
    for k, t in enumerate(tickers):
        p = os.path.join(rep, t + ".json")
        if not os.path.exists(p):
            continue
        j = json.load(open(p))
        L = [x for x in j.get("l", []) if x[0] in di]
        if len(L) < 20:
            continue
        if j.get("sp"):
            SP[t] = j["sp"]
        ix = np.array([di[x[0]] for x in L])
        o = np.array([x[1] for x in L]); a = np.array([x[2] for x in L]); c = np.array([x[3] for x in L]); v = np.array([x[4] for x in L])
        C0[k], I0[k] = a[0], ix[0]
        rc = a[1:] / a[:-1] - 1
        ro = o[1:] / a[:-1] - 1
        RC[k, ix[1:]] = rc
        RO[k, ix[1:]] = ro
        DV[k, ix] = c * v
    RC[~np.isfinite(RC)] = np.nan
    lots = max(1, int(np.ceil(N / 900)))
    for b in range(lots):
        s = slice(b * 900, min(N, (b + 1) * 900))
        np.savez_compressed(os.path.join(sortie, f"cours_{b}.npz"), rc=RC[s].astype(np.float16), ro=RO[s].astype(np.float16),
                            dv=np.log10(np.maximum(DV[s], 1)).astype(np.float16), c0=C0[s], i0=I0[s])
    json.dump({"dates": dates, "tickers": tickers, "lots": lots, "splits": SP}, open(os.path.join(sortie, "cours_index.json"), "w"))
    # achats et cessions, triés
    for pref, nomf in (("ach_", "achats.tsv.gz"), ("ces_", "cessions.tsv.gz")):
        L = []
        for f in sorted(os.listdir(dos)):
            if f.startswith(pref) and f.endswith(".tsv.gz"):
                with gzip.open(os.path.join(dos, f), "rt") as fh:
                    L += list(csv.reader(fh, delimiter="\t"))
        vus, U = set(), []
        for r in L:
            k = tuple(r)
            if k not in vus:
                vus.add(k); U.append(r)
        U.sort(key=lambda r: (r[2] if pref == "ach_" else r[1], r[0]))
        with gzip.open(os.path.join(sortie, nomf), "wt") as fh:
            csv.writer(fh, delimiter="\t").writerows(U)
        print(nomf, len(U), "lignes", flush=True)
    json.dump(json.load(open(os.path.join(dos, "societes.json"))), open(os.path.join(sortie, "societes.json"), "w"))


def collecte(dos, sortie):
    if not CONTACT:
        raise SystemExit("SEC_CONTACT absent")
    os.makedirs(dos, exist_ok=True)
    soc = societes(dos)
    fait = trimestres(dos, soc)
    dernier = max(v["fin"] for v in fait.values())
    print("Dernier trimestre :", dernier, flush=True)
    ok = jours_recents(dos, soc, (datetime.date.fromisoformat(dernier) + datetime.timedelta(days=1)).isoformat())
    # sociétés avec au moins un achat de 2009 à aujourd'hui
    tick = set()
    for f in os.listdir(dos):
        if f.startswith("ach_"):
            with gzip.open(os.path.join(dos, f), "rt") as fh:
                for r in csv.reader(fh, delimiter="\t"):
                    if r[2] >= "2009-06-01":
                        tick.add(r[1])
    tickers = INDICES + sorted(tick - set(INDICES))
    print("Sociétés avec achats :", len(tick), flush=True)
    ok = cours(dos, tickers) and ok
    if not ok:
        print("COLLECTE_INCOMPLETE", flush=True)
        return
    paquet(dos, sortie, tickers)
    print("COLLECTE_COMPLETE", flush=True)


if __name__ == "__main__":
    if sys.argv[1] == "collecte":
        collecte(sys.argv[2], sys.argv[3])
