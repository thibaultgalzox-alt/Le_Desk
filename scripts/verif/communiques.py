#!/usr/bin/env python3
"""Lit à la SEC les communiqués de résultats récents (et les changements de direction) des titres de tickers.txt,
et les range en texte compressé dans verif/src/TICKER.txt.gz. Sert à vérifier les chiffres écrits dans les thèses.
Le journal est public : il n'affiche que des nombres."""
import gzip, html, json, os, re, sys, time, urllib.request
CONTACT = os.environ.get("SEC_CONTACT", "").strip()
UA = {"User-Agent": ("LeDesk personal research " + CONTACT).strip()}
DEPUIS = "2026-09-25"
ICI = os.path.dirname(os.path.abspath(__file__))


def lire(url):
    for k in range(4):
        time.sleep(0.15)
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=60) as r:
                return r.read()
        except Exception:
            time.sleep(3 * (k + 1))
    return None


def texte(b):
    s = b.decode("utf-8", "replace")
    s = re.sub(r"(?is)<(script|style|ix:header)\b.*?</\1>", " ", s)
    s = re.sub(r"(?i)</t[dh]>", " | ", s)
    s = re.sub(r"(?i)</(p|div|tr|li|h\d)>|<br\s*/?>", "\n", s)
    s = html.unescape(re.sub(r"<[^>]+>", "", s)).replace("\xa0", " ")
    s = re.sub(r"[ \t]+", " ", s)
    s = re.sub(r"(\s*\|\s*)+\|", " |", s)
    return re.sub(r"\n[\s|$%)(]*\n", "\n", s).strip()


def documents(cik, acc):
    """[(type, url)] de la page d'index d'un dépôt."""
    b = lire(f"https://www.sec.gov/Archives/edgar/data/{cik}/{acc.replace('-', '')}/{acc}-index.htm")
    if not b:
        return []
    out = []
    for ligne in re.findall(r"(?is)<tr[^>]*>(.*?)</tr>", b.decode("utf-8", "replace")):
        c = re.findall(r"(?is)<td[^>]*>(.*?)</td>", ligne)
        if len(c) < 4:
            continue
        m = re.search(r'href="([^"]+\.(?:htm|html|txt))"', c[2])
        if m:
            u = m.group(1).replace("/ix?doc=", "")
            out.append((re.sub(r"<[^>]+>", "", c[3]).strip(), "https://www.sec.gov" + u))
    return out


def main():
    voulus = open(os.path.join(ICI, "tickers.txt")).read().split()
    base = json.loads(lire("https://www.sec.gov/files/company_tickers.json"))
    cik = {v["ticker"].upper(): v["cik_str"] for v in base.values()}
    os.makedirs("verif/src", exist_ok=True)
    faits = vides = 0
    for t in voulus:
        c = cik.get(t.upper().replace(".", "-"))
        if not c:
            vides += 1
            continue
        b = lire(f"https://data.sec.gov/submissions/CIK{c:010d}.json")
        if not b:
            vides += 1
            continue
        r = json.loads(b)["filings"]["recent"]
        lignes = list(zip(r["form"], r["filingDate"], r["accessionNumber"], r["items"], r["primaryDocument"]))
        choisis, n6k = [], 0
        for f, d, acc, items, prim in lignes:
            if d < DEPUIS:
                continue
            it = set(items.split(","))
            if f.startswith("8-K") and it & {"2.02", "5.02", "1.01", "2.01", "7.01", "8.01"}:
                choisis.append((f, d, acc, items))
            elif f.startswith("6-K") and n6k < 8:
                n6k += 1
                choisis.append((f, d, acc, items))
        # les résultats d'abord, puis le reste par date
        choisis.sort(key=lambda x: (0 if "2.02" in x[3] else 1))
        morceaux, total = [], 0
        for f, d, acc, items in choisis[:12]:
            res = "2.02" in items or f.startswith("6-K")
            docs = documents(c, acc)
            ex = [u for ty, u in docs if ty.startswith("EX-99")][:3]
            if not res:
                ex = [u for ty, u in docs if ty in (f,)][:1] + ex[:1]
            for u in ex:
                x = lire(u)
                if not x:
                    continue
                s = texte(x)[: 90000 if res else 8000]
                morceaux.append(f"\n\n===== {f} du {d} items {items} : {u}\n{s}")
                total += len(s)
            if total > 250000:
                break
        if morceaux:
            with gzip.GzipFile(f"verif/src/{t}.txt.gz", "wb", mtime=0) as g:
                g.write("".join(morceaux).encode())
            faits += 1
        else:
            vides += 1
    print(faits, "titres lus,", vides, "sans document")


main()
