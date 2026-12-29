#!/usr/bin/env python3
"""Lit à la SEC de quoi écrire les thèses des fiches cachées : fonds fermés (N-CSR, N-PORT) et sociétés (8-K, 6-K, 10-Q...).
Ajoute l'historique de valeur liquidative et de versements (Yahoo). Sorties dans cachees2/. Le journal n'affiche que des nombres."""
import concurrent.futures as cf, collections, gzip, html, json, os, re, sys, threading, time, urllib.error, urllib.request
import xml.etree.ElementTree as ET
UA = {"User-Agent": ("LeDesk personal research " + os.environ.get("SEC_CONTACT", "")).strip()}
ICI = os.path.dirname(os.path.abspath(__file__)); V = threading.Lock(); der = [0.0]
DEPUIS = "2026-09-01"; AVEC_RAPPORT = False


def lire(url, n=4):
    for k in range(n):
        with V:
            a = der[0] + 0.2 - time.time()
            if a > 0: time.sleep(a)
            der[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=90) as r: return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            time.sleep(4 * (k + 1))
        except Exception: time.sleep(3 * (k + 1))


def yahoo(s, rg="5y", iv="1d"):
    for h in ("query1", "query2"):
        try:
            q = urllib.request.Request(f"https://{h}.finance.yahoo.com/v8/finance/chart/{s}?range={rg}&interval={iv}&events=div%2Csplit", headers={"User-Agent": "Mozilla/5.0"})
            with urllib.request.urlopen(q, timeout=40) as r: j = json.load(r)["chart"]["result"][0]
            t = j["timestamp"]; c = j["indicators"]["quote"][0]["close"]
            return dict(p=[[time.strftime("%Y-%m-%d", time.gmtime(a)), round(b, 4)] for a, b in zip(t, c) if b],
                        div=sorted([[time.strftime("%Y-%m-%d", time.gmtime(x["date"])), x["amount"]] for x in (j.get("events") or {}).get("dividends", {}).values()]),
                        sp=[[time.strftime("%Y-%m-%d", time.gmtime(x["date"])), x.get("splitRatio")] for x in (j.get("events") or {}).get("splits", {}).values()],
                        nom=j["meta"].get("longName") or j["meta"].get("shortName"))
        except Exception: time.sleep(1)


def texte(b):
    s = b[:6000000].decode("utf-8", "replace")
    s = re.sub(r"(?is)<(script|style|ix:header)\b.*?</\1>", " ", s)
    s = re.sub(r"(?i)</t[dh]>", " | ", s); s = re.sub(r"(?i)</(p|div|tr|li|h\d)>|<br\s*/?>", "\n", s)
    s = html.unescape(re.sub(r"<[^<>]{1,3000}>", "", s)).replace("\xa0", " ")
    s = re.sub(r"[ \t]+", " ", s); s = re.sub(r"\|[ \t|]*\|", "|", s)
    return "\n".join(l for l in s.split("\n") if l.strip(" |$%()\t\r"))


def docs(c, acc):
    b = lire(f"https://www.sec.gov/Archives/edgar/data/{c}/{acc.replace('-', '')}/{acc}-index.htm"); out = []
    for l in re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", (b or b"").decode("utf-8", "replace")):
        q = re.findall(r"(?is)<td[^>]*>(.*?)</td>", l)
        if len(q) < 4: continue
        m = re.search(r'href="([^"]+\.(?:htm|html|txt))"', q[2])
        if m: out.append((re.sub(r"<[^>]+>", "", q[3]).strip(), "https://www.sec.gov" + m.group(1).replace("/ix?doc=", "")))
    return out


def nport(c, acc):
    b = lire(f"https://www.sec.gov/Archives/edgar/data/{c}/{acc.replace('-', '')}/primary_doc.xml")
    if not b: return None
    r = ET.fromstring(re.sub(rb'\sxmlns(:\w+)?="[^"]+"', b"", b).replace(b"xsi:", b"").replace(b"nport:", b"").replace(b"ncom:", b"").replace(b"n1:", b""))
    g = lambda p, x=r: (x.findtext(p) or "").strip()
    f = lambda s: float(s) if re.fullmatch(r"-?[\d.]+(E-?\d+)?", s or "") else None
    o = dict(date=g(".//repPdDate"), fin=g(".//repPdEnd"))
    fi = r.find(".//fundInfo")
    for ch in list(fi):
        if len(ch) == 0 and f(ch.text): o[ch.tag] = f(ch.text)
    o["ret"] = [dict(x.attrib) for x in r.iter("monthlyTotReturn")]
    H = []; A = collections.Counter(); P = collections.Counter(); D = collections.Counter(); K = collections.Counter(); mat = tm = tx = txm = 0; prv = 0
    for i in r.iter("invstOrSec"):
        p = f(g("pctVal", i)) or 0; v = f(g("valUSD", i)) or 0
        a = g("assetCat", i) or (i.find("assetConditional").get("desc") if i.find("assetConditional") is not None else "?")
        is_ = g("issuerCat", i) or (i.find("issuerConditional").get("desc") if i.find("issuerConditional") is not None else "")
        A[a] += p; P[g("invCountry", i)] += p
        if g("fairValLevel", i) == "3": prv += p
        d = i.find("debtSec")
        if d is not None and p > 0:
            m = g("maturityDt", d); rt = f(g("annualizedRt", d))
            if m[:4].isdigit(): tm += p; mat += p * (int(m[:4]) + int(m[5:7]) / 12)
            if rt is not None: tx += p * rt; txm += p
            K[g("couponKind", d)] += p
            if g("isDefault", d) == "Y": D["defaut"] += p
        H.append([round(p, 3), g("name", i), g("title", i), a, is_, v])
    H.sort(key=lambda x: -x[0])
    # regroupement par émetteur
    E = collections.Counter()
    for h in H: E[h[1]] += h[0]
    o.update(n=len(H), top=H[:15], emet=[[round(b, 2), a] for a, b in E.most_common(12)], cat={k: round(v, 1) for k, v in A.most_common(10)}, pays={k: round(v, 1) for k, v in P.most_common(8)},
             coupon={k: round(v, 1) for k, v in K.items()}, ech=round(mat / tm, 1) if tm else None, taux=round(tx / txm, 2) if txm else None, defaut=round(D["defaut"], 2), niv3=round(prv, 1), optneg=round(sum(h[0] for h in H if h[3] == "DE" and h[0] < 0), 2))
    return o


def cikde(t, c, nom):
    if c: return int(c)
    if t.upper() in CIK: return CIK[t.upper()]
    b = lire(f"https://www.sec.gov/cgi-bin/browse-edgar?action=getcompany&CIK={t}&type=N-CSR&dateb=&owner=include&count=10&output=atom", 2)
    m = re.search(rb"<cik>(\d+)</cik>", b or b"")
    return int(m.group(1)) if m else None


def titre(l):
    t, c, nom = l.split("|", 2); r = dict(t=t, nom=nom)
    try:
        c = cikde(t, c, nom)
        if not c: return dict(r, vide="cik")
        r["cik"] = c
        b = lire(f"https://data.sec.gov/submissions/CIK{c:010d}.json")
        if not b: return dict(r, vide="lecture")
        j = json.loads(b); q = j["filings"]["recent"]; r["nomsec"] = j.get("name"); r["tick"] = j.get("tickers"); r["sic"] = j.get("sicDescription"); r["fye"] = j.get("fiscalYearEnd")
        L = list(zip(q["form"], q["filingDate"], q["accessionNumber"], q["items"], q["primaryDocument"], q["reportDate"]))
        r["formes"] = [[f, d] for f, d, *_ in L if d >= DEPUIS and f not in ("4", "3", "5", "4/A", "3/A", "144")][:60]
        fonds = any(f.startswith(("N-CSR", "NPORT")) for f, *_ in L); r["fonds"] = fonds
        M = []; tot = 0; u0 = f"https://www.sec.gov/Archives/edgar/data/{c}/"
        if fonds:
            pq = [x for x in L if x[0] in ("NPORT-P", "NPORT-P/A")][:1]
            if pq: r["nport"] = nport(c, pq[0][2]); r["nport_acc"] = pq[0][2]
            k = 0
            for f, d, acc, it, prim, rep in L:
                if f in ("N-CSR", "N-CSRS") and k < 1 and AVEC_RAPPORT and d >= "2025-10-01":
                    k += 1; x = lire(u0 + acc.replace("-", "") + "/" + prim)
                    if x:
                        s = texte(x); s = s if len(s) < 330000 or k == 1 else s[:120000]
                        M.append(f"\n\n===== {f} du {d} (periode {rep}) : {u0}{acc.replace('-', '')}/{prim}\n{s[:1500000]}")
        n = nr = na = 0
        for f, d, acc, it, prim, rep in ([] if fonds else L):
            if d < DEPUIS: break
            res = "2.02" in it
            if f.startswith("8-K") and n < 14 and not set(it.split(",")) <= {"5.07", "9.01", "5.03", ""}:
                n += 1; D = docs(c, acc)
                us = [u for ty, u in D if ty.startswith("EX-99")][:3] if res else [u for ty, u in D if ty == f][:1] + [u for ty, u in D if ty.startswith("EX-99")][:1]
            elif f == "6-K" and n < 16:
                n += 1; D = docs(c, acc); us = [u for ty, u in D if ty.startswith("EX-99")][:3] or [u for ty, u in D if ty == f][:1]; res = True
            elif f in ("10-Q", "10-K", "20-F", "40-F") and nr < 1: nr += 1; us = [u0 + acc.replace("-", "") + "/" + prim]
            elif f in ("S-1", "424B4", "F-1", "DEFM14A", "N-14 8C", "SC TO-T", "SC 14D9", "PREM14A", "DEF 14A", "DEFA14A", "PRE 14A", "N-23C3A", "SC TO-I") and na < 4: na += 1; us = [u0 + acc.replace("-", "") + "/" + prim]
            elif f in ("497", "424B3", "424B5", "424B2") and na < 4 and fonds: na += 1; us = [u0 + acc.replace("-", "") + "/" + prim]
            else: continue
            lim = 700000 if f in ("10-Q", "10-K", "20-F", "40-F") else 100000 if res else 60000 if not f.startswith("8-K") else 12000
            for u in us:
                x = lire(u)
                if x: s = texte(x)[:lim]; M.append(f"\n\n===== {f} du {d} items {it} : {u}\n{s}"); tot += len(s)
            if tot > 1800000: break
        if not any("===== 10-K" in m[:20] or "===== 10-Q" in m[:20] or "===== 20-F" in m[:20] for m in M) and not fonds:
            for f, d, acc, it, prim, rep in L:
                if f in ("10-K", "20-F", "40-F", "10-K405", "20-F/A"):
                    x = lire(u0 + acc.replace("-", "") + "/" + prim)
                    if x: M.append(f"\n\n===== {f} du {d} : {u0}{acc.replace('-', '')}/{prim}\n{texte(x)[:500000]}")
                    break
        if M:
            with gzip.GzipFile(f"cachees2/txt/{t}.txt.gz", "wb", mtime=0) as g: g.write("".join(M).encode())
        r["nt"] = len(M)
        r["y"] = yahoo(t)
        if fonds: r["vl"] = next((v for v in (yahoo(s) for s in ("X" + t + "X",)) if v), None)
    except Exception as e: r["err"] = repr(e)[:200]
    return r


CIK = {}
for v in json.loads(lire("https://www.sec.gov/files/company_tickers.json")).values(): CIK[v["ticker"].upper()] = v["cik_str"]
for l in (lire("https://www.sec.gov/include/ticker.txt") or b"").decode().split("\n"):
    q = l.split("\t")
    if len(q) == 2: CIK.setdefault(q[0].upper(), int(q[1]))
T = [l for l in open(os.path.join(ICI, "titres.txt")).read().split("\n") if l]
os.makedirs("cachees2/txt", exist_ok=True)
R = []; DEBUT = time.time()
def ranger():
    with gzip.open("cachees2/index.jsonl.gz", "wt") as g:
        for r in R: g.write(json.dumps(r, ensure_ascii=False) + "\n")
    os.system('git add cachees2 && git commit -qm "Dépôts des fiches cachées, lot partiel" && git pull -q --rebase origin "$GITHUB_REF_NAME" && git push -q origin "HEAD:$GITHUB_REF_NAME"')
for a in range(0, len(T), 60):
    if time.time() - DEBUT > 3000: print("arret au titre", a); break
    with cf.ThreadPoolExecutor(4) as ex: R += list(ex.map(titre, T[a:a + 60]))
    ranger(); print(len(R), "titres", int(time.time() - DEBUT), "s", flush=True)
print(sum(1 for r in R if r.get("fonds")), "fonds", sum(1 for r in R if r.get("nport")), "nport", sum(1 for r in R if r.get("vl")), "vl", sum(1 for r in R if r.get("y")), "cours", sum(1 for r in R if r.get("vide")), "vides", sum(1 for r in R if r.get("err")), "erreurs")
