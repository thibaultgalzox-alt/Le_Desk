#!/usr/bin/env python3
"""Collecte pour la note en étoiles (GitHub Actions) : voir REGLES.md.

  python3 scripts/etoiles/collecte.py CACHE SORTIE

1. Portefeuilles de Ken French (test A).
2. Jeux « Financial Statement Data Sets » de la SEC (tous les déposants, disparus compris, date de dépôt de chaque compte).
3. Formulaires 3, 4, 5 : quel symbole portait chaque société (CIK) à chaque date.
4. Fichiers « fails to deliver » de la SEC : cours bruts par symbole et CUSIP, sociétés disparues comprises.
5. Cours Yahoo mensuels (via le serveur, route /yh) des sociétés cotées aujourd'hui et de SPY, QQQ, RSP.
Chaque morceau est gardé en cache : un passage interrompu reprend où il en était.
"""
import csv, datetime, io, json, os, re, sys, threading, time, urllib.error, urllib.parse, urllib.request, zipfile
from concurrent.futures import ThreadPoolExecutor

import polars as pl

CONTACT = os.environ.get("SEC_CONTACT", "").strip()
UA_SEC = {"User-Agent": ("LeDesk personal research " + CONTACT).strip(), "Accept-Encoding": "identity"}
UA_WEB = {"User-Agent": "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"}
SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev")
LIMITE = float(os.environ.get("LIMITE_S", 5.3 * 3600))
T0 = time.time()
KF = "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/"
KF_FICHIERS = ["F-F_Research_Data_Factors", "25_Portfolios_5x5", "25_Portfolios_ME_OP_5x5", "25_Portfolios_ME_INV_5x5",
               "25_Portfolios_ME_NI_5x5", "25_Portfolios_ME_AC_5x5", "25_Portfolios_ME_VAR_5x5", "25_Portfolios_ME_Prior_12_2"]
PAGES = {
    "fsds": ["https://www.sec.gov/data-research/sec-markets-data/financial-statement-data-sets", "https://www.sec.gov/dera/data/financial-statement-data-sets"],
    "ftd": ["https://www.sec.gov/data-research/sec-markets-data/fails-deliver-data", "https://www.sec.gov/data/foiadocsfailsdatahtm"],
    "form345": ["https://www.sec.gov/data-research/sec-markets-data/insider-transactions-data-sets", "https://www.sec.gov/dera/data/form-345"],
}
TAGS = """Assets AssetsCurrent LiabilitiesCurrent Liabilities LiabilitiesAndStockholdersEquity StockholdersEquity
StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest CashAndCashEquivalentsAtCarryingValue
CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents
LongTermDebt LongTermDebtNoncurrent LongTermDebtCurrent DebtCurrent ShortTermBorrowings LongTermDebtAndCapitalLeaseObligations CommercialPaper
Revenues RevenueFromContractWithCustomerExcludingAssessedTax RevenueFromContractWithCustomerIncludingAssessedTax SalesRevenueNet
SalesRevenueGoodsNet SalesRevenueServicesNet RevenuesNetOfInterestExpense InterestAndDividendIncomeOperating NoninterestIncome InterestIncomeExpenseNet
CostOfRevenue CostOfGoodsAndServicesSold CostOfGoodsSold CostOfServices GrossProfit OperatingIncomeLoss
NetIncomeLoss ProfitLoss NetIncomeLossAvailableToCommonStockholdersBasic
IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest
NetCashProvidedByUsedInOperatingActivities NetCashProvidedByUsedInOperatingActivitiesContinuingOperations
PaymentsToAcquirePropertyPlantAndEquipment PaymentsToAcquireProductiveAssets
WeightedAverageNumberOfDilutedSharesOutstanding WeightedAverageNumberOfSharesOutstandingBasic
WeightedAverageNumberOfShareOutstandingBasicAndDiluted CommonStockSharesOutstanding EntityCommonStockSharesOutstanding
CommonStockDividendsPerShareDeclared CommonStockDividendsPerShareCashPaid EarningsPerShareDiluted EarningsPerShareBasic
StockholdersEquityNoteStockSplitConversionRatio1""".split()
FORMES = ["10-K", "10-Q", "10-K/A", "10-Q/A", "10-KT", "10-QT", "10-K405", "20-F", "40-F", "20-F/A"]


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


SEC, WEB = Cadence(6), Cadence(6)


def dire(*a):
    print(f"[{time.time() - T0:.0f} s]", *a, flush=True)


def get(url, essais=4):
    sec = "sec.gov" in url
    for k in range(essais):
        (SEC if sec else WEB).attendre()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA_SEC if sec else UA_WEB), timeout=300) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if k == essais - 1:
                dire("  HTTP", e.code, url[:120])
            time.sleep(2 * (k + 1) * (5 if e.code in (403, 429) else 1))
        except Exception as e:
            if k == essais - 1:
                dire("  échec", url[:120], e)
            time.sleep(2 * (k + 1))
    return None


def liens(cle):
    out = []
    for p in PAGES[cle]:
        b = get(p, essais=2)
        for h in re.findall(r'href="([^"]+\.zip)"', (b or b"").decode("utf-8", "replace")):
            u = urllib.parse.urljoin("https://www.sec.gov", h)
            if u not in out:
                out.append(u)
        if out:
            break
    dire(cle, len(out), "liens", out[:2], out[-2:])
    return out


def french(cache):
    d = os.path.join(cache, "french"); os.makedirs(d, exist_ok=True)
    for f in KF_FICHIERS:
        p = os.path.join(d, f + ".csv")
        if os.path.exists(p):
            continue
        b = get(KF + f + "_CSV.zip")
        if not b:
            dire("KF absent", f); continue
        z = zipfile.ZipFile(io.BytesIO(b))
        open(p, "wb").write(z.read(z.namelist()[0]))
        dire("KF", f)


def lire_tsv(z, nom, cols):
    n = [x for x in z.namelist() if x.lower().endswith(nom)][0]
    b = z.read(n)
    ent = b[:4000].split(b"\n")[0].decode().strip().split("\t")
    return pl.read_csv(b, separator="\t", columns=[c for c in cols if c in ent], quote_char=None, infer_schema=False,
                       encoding="utf8-lossy", truncate_ragged_lines=True)


def fsds(cache):
    d = os.path.join(cache, "fsds"); os.makedirs(d, exist_ok=True)
    vus = {}
    for u in liens("fsds"):
        m = re.search(r"(20\d\d)[_-]?(q\d|\d\d)", u.split("/")[-1])
        if m:
            vus.setdefault(m.group(1) + m.group(2), u)
    ok = len(vus) > 50
    for cle, u in sorted(vus.items()):
        p = os.path.join(d, cle + ".parquet")
        if os.path.exists(p):
            continue
        if time.time() - T0 > LIMITE:
            return False
        b = get(u)
        if not b:
            dire("fsds absent", cle, u); ok = False; continue
        z = zipfile.ZipFile(io.BytesIO(b)); del b
        sub = lire_tsv(z, "sub.txt", ["adsh", "cik", "name", "sic", "countryba", "form", "period", "fy", "fp", "filed", "fye", "instance"])
        sub = sub.filter(pl.col("form").is_in(FORMES))
        num = lire_tsv(z, "num.txt", ["adsh", "tag", "version", "ddate", "qtrs", "uom", "segments", "coreg", "value"])
        vide = lambda c: pl.col(c).is_null() | (pl.col(c) == "")
        num = num.filter(pl.col("tag").is_in(TAGS) & vide("coreg"))
        if "segments" in num.columns:
            num = num.filter(vide("segments"))
        num = (num.with_columns(pl.col("value").cast(pl.Float64, strict=False), pl.col("qtrs").cast(pl.Int16, strict=False),
                                pl.col("ddate").cast(pl.Int32, strict=False))
               .filter(pl.col("value").is_not_null() & (pl.col("qtrs") <= 4))
               .join(sub.select("adsh", "cik", "form", "filed", "period"), on="adsh")
               .with_columns(pl.col("cik").cast(pl.Int32), pl.col("filed").cast(pl.Int32), pl.col("period").cast(pl.Int32, strict=False))
               .select("adsh", "cik", "form", "filed", "period", "tag", "ddate", "qtrs", "uom", "value").unique())
        sub.write_parquet(os.path.join(d, cle + ".sub.pq"), compression="zstd")
        num.write_parquet(p, compression="zstd", compression_level=12)
        dire("fsds", cle, sub.height, "comptes", num.height, "valeurs")
    return ok


def symboles(cache):
    d = os.path.join(cache, "sym"); os.makedirs(d, exist_ok=True)
    for u in liens("form345"):
        cle = u.split("/")[-1][:-4]
        p = os.path.join(d, cle + ".parquet")
        if os.path.exists(p):
            continue
        b = get(u)
        if not b:
            continue
        s = lire_tsv(zipfile.ZipFile(io.BytesIO(b)), "submission.tsv", ["FILING_DATE", "ISSUERCIK", "ISSUERNAME", "ISSUERTRADINGSYMBOL"])
        s = s.group_by("ISSUERCIK", "ISSUERTRADINGSYMBOL").agg(pl.len().alias("n"), pl.col("ISSUERNAME").first()).with_columns(pl.lit(cle[:6]).alias("trim"))
        s.write_parquet(p)
        dire("symboles", cle, s.height)
    return True


def ftd(cache):
    d = os.path.join(cache, "ftd"); os.makedirs(d, exist_ok=True)
    L = liens("ftd"); ok = len(L) > 300
    for u in L:
        cle = u.split("/")[-1][:-4]
        p = os.path.join(d, cle + ".parquet")
        if os.path.exists(p):
            continue
        b = get(u)
        if not b:
            dire("ftd absent", u); continue
        try:
            z = zipfile.ZipFile(io.BytesIO(b))
            R = []
            for n in z.namelist():
                for l in z.read(n).decode("latin-1").splitlines()[1:]:
                    c = l.split("|")
                    if len(c) >= 6 and c[0].isdigit():
                        try:
                            px = float(c[-1])
                        except ValueError:
                            continue
                        R.append((int(c[0]), c[1], c[2].strip(), int(c[3] or 0), "|".join(c[4:-1])[:40], px))
            t = pl.DataFrame(R, schema=["date", "cusip", "sym", "q", "nom", "px"], orient="row")
            t.write_parquet(p, compression="zstd")
        except Exception as e:
            dire("ftd illisible", cle, e); continue
    dire("ftd fichiers", len(os.listdir(d)))
    return ok


def yahoo(cache):
    """clôture brute de division (Yahoo la donne ajustée des divisions, on garde les divisions) et ajustée des dividendes, en fin de mois"""
    d = os.path.join(cache, "yh"); os.makedirs(d, exist_ok=True)
    p = os.path.join(cache, "cotees.json")
    if not os.path.exists(p):
        open(p, "wb").write(get("https://www.sec.gov/files/company_tickers_exchange.json"))
    soc = [x for x in json.load(open(p))["data"] if x[3] in ("Nasdaq", "NYSE", "CBOE", "NYSE American", "NYSE Arca") and x[2]]
    T = ["SPY", "QQQ", "RSP", "IWM", "MDY", "^VIX", "HYG", "IEF"] + sorted({x[2].upper() for x in soc})
    manque = [t for t in T if not os.path.exists(os.path.join(d, t.replace("/", "_") + ".json"))]
    dire("Yahoo", len(T), "titres,", len(manque), "à lire")
    p1 = int(datetime.datetime(2007, 1, 1).timestamp())
    rate = [0]

    def un(t):
        if time.time() - T0 > LIMITE:
            return
        b = get(SERVEUR + "/yh?" + urllib.parse.urlencode({"s": t, "d": p1}), essais=3)
        try:
            r = json.loads(b)["chart"]["result"][0]
            off = r["meta"].get("gmtoffset", 0); q = r["indicators"]["quote"][0]
            adj = r["indicators"].get("adjclose", [{}])[0].get("adjclose") or q["close"]
            M, mv = {}, {}
            for i, ts in enumerate(r.get("timestamp") or []):
                c, a, v = q["close"][i], adj[i], q["volume"][i]
                if c is None or a is None or c <= 0:
                    continue
                j = datetime.datetime.fromtimestamp(ts + off, datetime.timezone.utc).strftime("%Y%m%d")
                M[j[:6]] = [int(j), round(c, 6), round(a, 6)]
                mv.setdefault(j[:6], []).append(c * (v or 0))
            L = [M[m] + [round(sum(mv[m]) / len(mv[m]))] for m in sorted(M)]
            sp = sorted([datetime.datetime.fromtimestamp(x["date"] + off, datetime.timezone.utc).strftime("%Y%m%d"), x["numerator"] / x["denominator"]]
                        for x in (r.get("events", {}).get("splits") or {}).values() if x.get("denominator"))
            o = {"l": L, "sp": sp, "cur": r["meta"].get("currency"), "type": r["meta"].get("instrumentType")}
        except Exception:
            rate[0] += 1
            o = {"l": [], "sp": []}
            if b is None:
                return   # panne réseau : à relire au prochain passage
        json.dump(o, open(os.path.join(d, t.replace("/", "_") + ".json"), "w"))
    with ThreadPoolExecutor(4) as pool:
        for k, _ in enumerate(pool.map(un, manque)):
            if k % 500 == 0:
                dire("  Yahoo", k, "ratés", rate[0])
    fait = sum(os.path.exists(os.path.join(d, t.replace("/", "_") + ".json")) for t in T)
    dire("Yahoo lus", fait, "sur", len(T))
    return fait > 0.97 * len(T)


def paquet(cache, sortie):
    os.makedirs(sortie, exist_ok=True)
    g = lambda s, suf: sorted(os.path.join(cache, s, f) for f in os.listdir(os.path.join(cache, s)) if f.endswith(suf))
    for f in KF_FICHIERS:
        p = os.path.join(cache, "french", f + ".csv")
        if os.path.exists(p):
            z = zipfile.ZipFile(os.path.join(sortie, "french.zip"), "a", zipfile.ZIP_DEFLATED); z.write(p, f + ".csv"); z.close()
    pl.concat([pl.read_parquet(f) for f in g("sym", ".parquet")], how="diagonal").write_parquet(os.path.join(sortie, "symboles.parquet"), compression="zstd")
    S = pl.concat([pl.read_parquet(f) for f in g("fsds", ".sub.pq")], how="diagonal").unique("adsh")
    S.write_parquet(os.path.join(sortie, "depots.parquet"), compression="zstd", compression_level=15)
    # valeurs : adsh remplacé par un numéro, découpage par année de dépôt
    N = pl.concat([pl.read_parquet(f) for f in g("fsds", "q1.parquet") + g("fsds", "q2.parquet") + g("fsds", "q3.parquet") + g("fsds", "q4.parquet")
                   + [f for f in g("fsds", ".parquet") if not re.search(r"q\d\.parquet$", f)]], how="diagonal")
    N = N.unique(["adsh", "tag", "ddate", "qtrs", "uom"]).drop("adsh").with_columns(pl.col("tag").cast(pl.Categorical), pl.col("uom").cast(pl.Categorical))
    for (a,), x in N.with_columns((pl.col("filed") // 10000).alias("an")).partition_by("an", as_dict=True).items():
        x.drop("an").sort("cik", "tag", "ddate").write_parquet(os.path.join(sortie, f"valeurs_{a}.parquet"), compression="zstd", compression_level=15)
    # FTD : dernier cours connu de chaque quinzaine par CUSIP
    F = pl.concat([pl.read_parquet(f) for f in g("ftd", ".parquet")])
    dire("ftd lignes", F.height)
    F = (F.filter(pl.col("px") > 0).with_columns((pl.col("date") // 100).alias("mois"), (pl.col("date") % 100 > 15).alias("fin"))
         .sort("date").group_by("cusip", "sym", "mois", "fin").agg(pl.col("date").last(), pl.col("px").last(), pl.col("nom").last(), pl.len().alias("n")))
    F.with_columns(pl.col("px").cast(pl.Float32)).sort("cusip", "date").write_parquet(os.path.join(sortie, "ftd.parquet"), compression="zstd", compression_level=15)
    R, SP = [], []
    for f in g("yh", ".json"):
        j = json.load(open(f)); t = os.path.basename(f)[:-5]
        R += [(t, *x) for x in j["l"]]; SP += [(t, int(a), float(b)) for a, b in j["sp"]]
    pl.DataFrame(R, schema={"t": pl.String, "date": pl.Int32, "c": pl.Float64, "a": pl.Float64, "dv": pl.Float64}, orient="row", strict=False).write_parquet(os.path.join(sortie, "yahoo.parquet"), compression="zstd", compression_level=15)
    pl.DataFrame(SP, schema={"t": pl.String, "date": pl.Int32, "r": pl.Float64}, orient="row").write_parquet(os.path.join(sortie, "divisions.parquet"))
    open(os.path.join(sortie, "cotees.json"), "wb").write(open(os.path.join(cache, "cotees.json"), "rb").read())
    for f in sorted(os.listdir(sortie)):
        dire(f, os.path.getsize(os.path.join(sortie, f)) // 1024, "Ko")


if __name__ == "__main__":
    if not CONTACT:
        raise SystemExit("SEC_CONTACT absent")
    cache, sortie = sys.argv[1:3]
    os.makedirs(cache, exist_ok=True)
    french(cache)
    ok = [symboles(cache), ftd(cache), fsds(cache), yahoo(cache)]
    dire("étapes", ok)
    if all(ok):
        paquet(cache, sortie)
        print("COLLECTE_COMPLETE", flush=True)
