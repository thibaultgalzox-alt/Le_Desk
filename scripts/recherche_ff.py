"""Test des modeles A (momentum lent) et B (tendance 10 mois) sur la bibliotheque Ken French.
Regles fixees avant le test (doc « Battre le marche : ce qui tient vraiment », 8 dec. 2026)."""
import io, json, math, urllib.request, zipfile
B = "https://mba.tuck.dartmouth.edu/pages/faculty/ken.french/ftp/"
def lire(nom):
    req = urllib.request.Request(B + nom, headers={"User-Agent": "Mozilla/5.0"})
    z = zipfile.ZipFile(io.BytesIO(urllib.request.urlopen(req, timeout=60).read()))
    txt = z.read(z.namelist()[0]).decode("latin-1")
    out, debut = {}, False
    for l in txt.splitlines():
        p = [x.strip() for x in l.split(",")]
        if len(p[0]) == 6 and p[0].isdigit():
            debut = True
            out[p[0]] = [float(x) / 100 for x in p[1:]]
        elif debut and not l.strip():
            break  # fin du premier bloc mensuel (pondere par la taille)
    return out
ff = lire("F-F_Research_Data_Factors_CSV.zip")
mom = lire("10_Portfolios_Prior_12_2_CSV.zip")
mois = sorted(set(ff) & set(mom))
mkt = {m: ff[m][0] + ff[m][3] for m in ff}
rf = {m: ff[m][3] for m in ff}
def stats(r, rfs):
    n = len(r); cagr = math.prod(1 + x for x in r) ** (12 / n) - 1
    ex = [a - b for a, b in zip(r, rfs)]; mu = sum(ex) / n
    sd = math.sqrt(sum((x - mu) ** 2 for x in ex) / (n - 1))
    v, pic, dd = 1, 1, 0
    for x in r:
        v *= 1 + x; pic = max(pic, v); dd = min(dd, v / pic - 1)
    return {"cagr": round(cagr * 100, 2), "sharpe": round(mu / sd * math.sqrt(12), 2), "pire_chute": round(dd * 100, 1)}
def ecart(a, b):
    d = [x - y for x, y in zip(a, b)]; n = len(d); mu = sum(d) / n
    sd = math.sqrt(sum((x - mu) ** 2 for x in d) / (n - 1))
    return {"ecart_annuel": round(mu * 12 * 100, 2), "t": round(mu / (sd / math.sqrt(n)), 2)}
res = {"donnees_jusqu_a": mois[-1]}
# Modele A
for rot in (0.40, 0.60):
    cout = rot * 0.004
    for nom, sel in (("1927-1993", [m for m in mois if m < "199401"]),
                     ("1994-fin", [m for m in mois if m >= "199401"]),
                     ("15_dernieres_annees", mois[-180:])):
        a = [mom[m][-1] - cout for m in sel]; k = [mkt[m] for m in sel]; r0 = [rf[m] for m in sel]
        res[f"A_rot{int(rot*100)}_{nom}"] = {"A": stats(a, r0), "marche": stats(k, r0), **ecart(a, k)}
# Modele B
tous = sorted(ff); idx, v = {}, 1
for m in tous:
    v *= 1 + mkt[m]; idx[m] = v
b, bascules, investi = {}, 0, True
for i, m in enumerate(tous):
    if i < 11: continue
    prev = tous[i - 1]; fen = [idx[x] for x in tous[i - 10:i]]
    signal = idx[prev] > sum(fen) / 10
    r = mkt[m] if signal else rf[m]
    if signal != investi:
        bascules += 1; r -= 0.004; investi = signal
    b[m] = r
for nom, sel in (("1927-fin", sorted(b)), ("2007-fin", [m for m in b if m >= "200701"]), ("15_dernieres_annees", sorted(b)[-180:])):
    x = [b[m] for m in sel]; k = [mkt[m] for m in sel]; r0 = [rf[m] for m in sel]
    res[f"B_{nom}"] = {"B": stats(x, r0), "marche": stats(k, r0), **ecart(x, k)}
res["B_bascules_total"] = bascules
print("RECHERCHE_DEBUT"); print(json.dumps(res, indent=1)); print("RECHERCHE_FIN")
