"""Lecture des comptes officiels pour départager les fiches du Desk (tourne sur GitHub Actions).
Usage : python3 scripts/comptes/lire_comptes.py us|eu|tout|explore
Entrée : scripts/comptes/entree.json ({"us": [tickers], "eu": {ticker: {nom, pays, devise}}}).
Sortie : sortie_us.json (faits SEC bruts par ticker) et sortie_eu.json (faits ESEF bruts par ticker), à la racine.
Aucun jugement ici : le tri se fait avec scripts/comptes/classer.py."""
import json, os, re, sys, time, urllib.request, urllib.parse, gzip

MODE = (sys.argv[1] if len(sys.argv) > 1 else "tout").strip()
ICI = os.path.dirname(os.path.abspath(__file__))
E = json.load(open(os.path.join(ICI, "entree.json"), encoding="utf-8"))
CONTACT = os.environ.get("SEC_CONTACT", "").strip()
UA_SEC = {"User-Agent": ("LeDesk personal research " + CONTACT).strip(), "Accept-Encoding": "gzip"}
UA = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) LeDesk-research", "Accept-Encoding": "gzip"}

def get(url, h=UA, essais=4, brut=False):
    for i in range(essais):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=90) as r:
                b = r.read()
                if r.headers.get("Content-Encoding") == "gzip" or b[:2] == b"\x1f\x8b":
                    b = gzip.decompress(b)
                return b if brut else json.loads(b)
        except urllib.error.HTTPError as e:
            if e.code in (404, 400, 403):
                return None
            time.sleep(2 + 4 * i)
        except Exception as e:
            print("  erreur", url[:120], e); time.sleep(2 + 4 * i)
    return None

# ---------------- SEC ----------------
RX_US = re.compile(r"Revenue|Revenues|SalesRevenue|NetIncome|ProfitLoss|EarningsPerShare|EarningsLossPerShare|InterestAndDividendIncome|NoninterestIncome|InterestIncomeExpense|WeightedAverage|PremiumsEarned|RegulatedAndUnregulatedOperatingRevenue|ElectricUtilityRevenue|OperatingIncomeLoss|GrossProfit|BenefitsLossesAndExpenses|InterestExpense$|NetInterestIncome")

def lire_us(liste=None, debut="2024-06-01", sortie="sortie_us.json"):
    tick = get("https://www.sec.gov/files/company_tickers.json", UA_SEC) or {}
    CIK = {v["ticker"].upper(): str(v["cik_str"]).zfill(10) for v in tick.values()}
    out = {}
    liste = liste or E["us"]
    for n, t in enumerate(liste):
        cik = CIK.get(t.replace(".", "-")) or CIK.get(t)
        if not cik:
            out[t] = {"erreur": "pas de CIK"}; continue
        f = get(f"https://data.sec.gov/api/xbrl/companyfacts/CIK{cik}.json", UA_SEC)
        time.sleep(0.15)
        if not f:
            out[t] = {"erreur": "companyfacts introuvable", "cik": cik}; continue
        faits = []
        for tax in ("us-gaap", "ifrs-full"):
            for nom, c in (f.get("facts", {}).get(tax) or {}).items():
                if not RX_US.search(nom):
                    continue
                for unit, rows in c.get("units", {}).items():
                    for r in rows:
                        if "start" not in r or r["end"] < debut:
                            continue
                        faits.append([nom, unit, r["start"], r["end"], r["val"], r.get("form"), r.get("filed"), r.get("frame")])
        out[t] = {"cik": cik, "nomSec": f.get("entityName"), "faits": faits}
        if n % 20 == 0:
            print(f"SEC {n}/{len(liste)} {t} {len(faits)} faits", flush=True)
    with gzip.open(sortie + ".gz", "wt") as f: json.dump(out, f, separators=(",", ":"))
    print("SEC :", sum(1 for v in out.values() if "faits" in v), "sur", len(out))

# ---------------- ESEF (filings.xbrl.org) ----------------
FX = "https://filings.xbrl.org"
RX_EU = re.compile(r"Revenue|Sales|Turnover|ProfitLoss|EarningsLossPerShare|EarningsPerShare|Equity|NumberOfShares|WeightedAverage|InterestIncome|InterestRevenue|FeeAndCommission|InsuranceRevenue|NetInterest|GrossProfit|OperatingProfit|ProfitLossFromOperating|Income$")
SOC = re.compile(r"\b(s\.?a\.?|se|plc|n\.?v\.?|ag|asa|ab|a/s|s\.?p\.?a\.?|oyj|ltd|limited|group|holding|holdings|kgaa|co\.?|& co\.?|sa/nv|nv/sa|the|company|kommanditgesellschaft auf aktien)\b", re.I)

def norm(s):
    s = re.sub(r"[^a-z0-9 ]", " ", (s or "").lower().replace("&", " ")); return " ".join(w for w in s.split() if not SOC.fullmatch(w))

def leis(nom):
    q = urllib.parse.quote(re.sub(r",", "", nom))
    r = get(f"https://api.gleif.org/api/v1/fuzzycompletions?field=entity.legalName&q={q}") or {}
    c = []
    for d in r.get("data", []):
        lei = ((d.get("relationships") or {}).get("lei-records") or {}).get("data", {}).get("id")
        if lei:
            c.append((lei, d["attributes"]["value"]))
    if not c:
        r = get(f"https://api.gleif.org/api/v1/lei-records?filter[entity.legalName]={q}&page[size]=5") or {}
        c = [(d["id"], d["attributes"]["entity"]["legalName"]["name"]) for d in r.get("data", [])]
    return c[:6]

def depots(lei):
    r = get(f"{FX}/api/entities/{lei}/filings?page[size]=50") or get(f"{FX}/api/filings?filter[entity.identifier]={lei}&page[size]=50")
    return (r or {}).get("data", [])

def faits_xbrl_json(url):
    j = get(url, UA)
    if not j:
        return None
    out = []
    for f in (j.get("facts") or {}).values():
        d = f.get("dimensions", {})
        if set(d) - {"concept", "entity", "period", "unit", "language"}:
            continue   # ventilation (secteur, segment) : ignorée
        c = d.get("concept", "")
        if not RX_EU.search(c.split(":")[-1]):
            continue
        p = d.get("period", "")
        fin = p.split("/")[-1][:10]
        if fin < "2024-06-01":
            continue
        out.append([c, d.get("unit"), p, f.get("value"), f.get("decimals")])
    return out

def un_eu(t, info):
    cand = [(info["lei"], info["nom"])] if info.get("lei") else []
    res = {"nom": info["nom"], "candidats": cand}
    for lei, nm in cand:
        ds = (get(f"{FX}/api/filings?filter[entity.identifier]={lei}&page[size]=50") or {}).get("data", [])
        if not ds:
            continue
        ds = sorted(ds, key=lambda d: d["attributes"].get("period_end") or "", reverse=True)
        res.update({"lei": lei, "nomLei": nm, "depots": []})
        vus = set()
        for d in ds[:8]:
            a = d["attributes"]
            if (a.get("period_end") or "") < "2024-06-01" or not a.get("json_url") or a.get("period_end") in vus:
                continue
            vus.add(a.get("period_end"))   # une seule version par clôture (la plus récente)
            fa = faits_xbrl_json(FX + a["json_url"])
            res["depots"].append({"fin": a.get("period_end"), "ajout": a.get("date_added"), "pays": a.get("country"), "rapport": a.get("report_url"), "json": a["json_url"], "faits": fa})
    print(f"ESEF {t} depots={[(x['fin'], len(x['faits'] or [])) for x in res.get('depots', [])]}", flush=True)
    return t, res

def lire_eu():
    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(6) as ex:
        out = dict(ex.map(lambda kv: un_eu(*kv), E["eu"].items()))
    with gzip.open("sortie_eu.json.gz", "wt", encoding="utf-8") as f: json.dump(out, f, separators=(",", ":"), ensure_ascii=False)

def explore():
    for u in [f"{FX}/api/filings?page[size]=2", f"{FX}/api/entities?page[size]=2",
              "https://api.gleif.org/api/v1/fuzzycompletions?field=entity.legalName&q=Accor"]:
        r = get(u, UA, brut=True)
        print("====", u, "\n", (r or b"<rien>")[:2500].decode("utf-8", "replace"))
    c = leis("Accor SA"); print("LEI Accor", c)
    for lei, _ in c[:2]:
        for u in [f"{FX}/api/entities/{lei}/filings?page[size]=3", f"{FX}/api/filings?filter[entity.identifier]={lei}&page[size]=3",
                  f"{FX}/api/entities/{lei}"]:
            r = get(u, UA, brut=True)
            print("====", u, "\n", (r or b"<rien>")[:2500].decode("utf-8", "replace"))

def entites():
    out, n = [], 1
    while True:
        r = get(f"{FX}/api/entities?page[size]=500&page[number]={n}") or {}
        d = r.get("data", [])
        out += [[x["attributes"]["identifier"], x["attributes"]["name"]] for x in d]
        if not d or not (r.get("links") or {}).get("next"):
            break
        n += 1; time.sleep(0.3)
    json.dump(out, open("sortie_entites.json", "w"), ensure_ascii=False)
    print("entités ESEF :", len(out))

if MODE == "docs":
    import runpy; runpy.run_path(os.path.join(ICI, "verif_docs.py"))
if MODE == "explore":
    explore()
if MODE in ("entites", "us", "tout"):
    entites()
if MODE in ("us", "tout"):
    lire_us()
if MODE in ("uscomplet", "suite"):
    lire_us(E.get("us_complet"), "2014-01-01", "sortie_us_complet.json")
if MODE in ("eu", "tout", "suite"):
    lire_eu()
