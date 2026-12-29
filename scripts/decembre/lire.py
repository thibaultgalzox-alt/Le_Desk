#!/usr/bin/env python3
"""Dépôts SEC faits depuis le 20 novembre 2026 par les titres de tickers.txt, pour repérer les thèses dépassées.
Résultat : decembre/depots.jsonl.gz (une ligne par titre). Le journal public n'affiche que des nombres."""
import concurrent.futures as cf, gzip, html, json, os, re, threading, time, urllib.request
UA = {"User-Agent": ("LeDesk personal research " + os.environ.get("SEC_CONTACT", "")).strip()}
DEPUIS = "2026-11-20"; ICI = os.path.dirname(os.path.abspath(__file__))
V = threading.Lock(); der = [0.0]


def lire(url):
    for k in range(4):
        with V:
            a = der[0] + 0.14 - time.time()
            if a > 0: time.sleep(a)
            der[0] = time.time()
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r: return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404: return None
            time.sleep(4 * (k + 1))
        except Exception: time.sleep(3 * (k + 1))


def texte(b):
    s = b.decode("utf-8", "replace")
    s = re.sub(r"(?is)<(script|style|ix:header)\b.*?</\1>", " ", s)
    s = re.sub(r"(?i)</t[dh]>", " | ", s); s = re.sub(r"(?i)</(p|div|tr|li|h\d)>|<br\s*/?>", "\n", s)
    s = html.unescape(re.sub(r"<[^>]+>", "", s)).replace("\xa0", " ")
    s = re.sub(r"[ \t]+", " ", s); s = re.sub(r"(\s*\|\s*)+\|", " |", s)
    return re.sub(r"\n[\s|$%)(]*\n", "\n", s).strip()


def docs(c, acc):
    b = lire(f"https://www.sec.gov/Archives/edgar/data/{c}/{acc.replace('-', '')}/{acc}-index.htm"); out = []
    for l in re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", (b or b"").decode("utf-8", "replace")):
        q = re.findall(r"(?is)<td[^>]*>(.*?)</td>", l)
        if len(q) < 4: continue
        m = re.search(r'href="([^"]+\.(?:htm|html|txt))"', q[2])
        if m: out.append((re.sub(r"<[^>]+>", "", q[3]).strip(), "https://www.sec.gov" + m.group(1).replace("/ix?doc=", "")))
    return out


AUTRES = ("10-Q", "10-K", "20-F", "40-F", "25", "25-NSE", "15-12G", "15-12B", "SC TO-T", "SC 14D9", "DEFM14A", "PREM14A", "425", "NT 10-Q", "NT 10-K", "S-4", "424B5", "424B3")


def titre(t):
    c = CIK.get(t.upper().replace(".", "-"))
    if not c: return dict(t=t, vide="cik")
    b = lire(f"https://data.sec.gov/submissions/CIK{c:010d}.json")
    if not b: return dict(t=t, vide="lecture")
    j = json.loads(b); r = j["filings"]["recent"]; D = []; n6 = 0; autres = []
    for f, d, acc, items, prim in zip(r["form"], r["filingDate"], r["accessionNumber"], r["items"], r["primaryDocument"]):
        if d < DEPUIS: break
        it = set(items.split(","))
        if f in AUTRES: autres.append([f, d]); continue
        if f.startswith("8-K") and not it <= {"5.07", "9.01", "5.03", ""}: pass
        elif f.startswith("6-K") and n6 < 10: n6 += 1
        else: continue
        L = docs(c, acc); res = "2.02" in it
        prin = [u for ty, u in L if ty == f][:1]; ex = [u for ty, u in L if ty.startswith("EX-99")][: 2]
        x = []
        for u, lim in [(u, 7000) for u in prin] + [(u, 60000 if res else 12000) for u in ex]:
            b2 = lire(u)
            if b2: x.append([u, texte(b2)[:lim]])
        D.append(dict(f=f, d=d, it=items, x=x))
    return dict(t=t, nom=j.get("name"), autres=autres, D=D)


base = json.loads(lire("https://www.sec.gov/files/company_tickers.json"))
CIK = {v["ticker"].upper(): v["cik_str"] for v in base.values()}
T = open(os.path.join(ICI, "tickers.txt")).read().split()
with cf.ThreadPoolExecutor(8) as ex: R = list(ex.map(titre, T))
os.makedirs("decembre", exist_ok=True)
with gzip.open("decembre/depots.jsonl.gz", "wt") as g:
    for r in R: g.write(json.dumps(r, ensure_ascii=False) + "\n")
print(len(R), "titres,", sum(1 for r in R if r.get("D")), "avec dépôts,", sum(1 for r in R if r.get("vide")), "sans lecture")
