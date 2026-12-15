#!/usr/bin/env python3
"""Pistes nouvelles de l'Accueil, mesurées sur l'historique AVANT d'être montrées (9 déc. 2026).

Règles fixées avant le premier calcul (ne pas les retoucher après avoir vu le résultat) :

A. Prime d'annonce de résultats (« eap »)
   Une société publie ses résultats à peu près à la même date chaque année. Date prévue p = date d'une publication
   connue (formulaire 8-K rubrique 2.02 à la SEC) + 364 jours. Entrée à l'ouverture de la première séance à 7 jours
   calendaires ou moins de p, sortie à la clôture de la 2e séance après p (environ 7 séances). Aucune information
   postérieure à l'entrée n'est utilisée.
   Variante « eap_fav » : seulement si, sur ses 4 publications précédentes, la même fenêtre a battu QQQ en moyenne.
B. Qualité et prix bas face aux concurrents du même secteur (« qv »)
   Chaque début de mois, comptes officiels SEC (cadres XBRL trimestriels, utilisés 90 jours après la fin du trimestre) :
   qualité = rentabilité des actifs (marge brute ou résultat opérationnel sur actifs, résultat net sur actifs),
   prix = rendement du bénéfice (résultat net sur capitalisation) et fonds propres sur capitalisation.
   Rang dans le secteur (au moins 8 sociétés), note = moitié qualité, moitié prix. Panier égal des 10 % les mieux notés
   de chaque secteur, gardé le mois entier (« qv ») ou 10 séances (« qv10 »).
Frais : 0,6 % aller-retour (Trade Republic : 2 € d'ordres sur une ligne d'environ 400 € plus l'écart achat-vente), sur chaque titre entré.
Références : QQQ et le panier égal de tout l'univers sur les mêmes séances (ce second écart neutralise le biais
des titres d'aujourd'hui, l'univers étant celui des sociétés cotées aujourd'hui).
Statut : « prouve » si écart net > 0 contre QQQ ET contre le panier égal sur 2019 à la fin, t ≥ 2 contre le panier
égal, et écart net positif sur les deux moitiés (avant le 12 avr. 2024 et après). « prometteur » si t ≥ 1 et positif
sur les deux moitiés. Sinon « pas_prouve ».

  python3 scripts/pistes_test.py collecte DOSSIER   (réseau : Yahoo, SEC ; GitHub Actions)
  python3 scripts/pistes_test.py calcul DOSSIER      (écrit DOSSIER/pistes_stats.json)
  python3 scripts/pistes_test.py ecrire DOSSIER      (recopie dans le dépôt de données par le relais du serveur)
"""
import bisect, datetime, json, math, os, sys, time, urllib.parse
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import retro
import mesure_commune as mc

SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev").rstrip("/")
FRAIS = mc.REF_PCT   # moteur de frais commun : Trade Republic, 1 € par ordre sur ~400 € + écart achat-vente ~0,1 % = 0,6 %
COUPURE = "2024-04-12"
DUR = ["NetIncomeLoss", "GrossProfit", "OperatingIncomeLoss"]
INST = ["Assets", "StockholdersEquity"]
DIRECT = [True]


def yahoo(t, p1):   # Yahoo refuse souvent GitHub Actions (429) : au premier refus, tout passe par le serveur (route /yh)
    d = retro.yahoo_direct(t, p1) if DIRECT[0] else None
    if d:
        return d
    DIRECT[0] = False
    b = retro.get(SERVEUR + "/yh?" + urllib.parse.urlencode({"s": t.replace(".", "-"), "d": p1}))
    try:
        r = json.loads(b)["chart"]["result"][0]
        off = r["meta"].get("gmtoffset", 0); q = r["indicators"]["quote"][0]
        adj = r["indicators"].get("adjclose", [{}])[0].get("adjclose") or q["close"]
        out = []
        for i, ts in enumerate(r["timestamp"]):
            c, o, v, a = q["close"][i], q["open"][i], q["volume"][i], adj[i]
            if c is None or o is None or a is None or c <= 0:
                continue
            out.append([datetime.datetime.utcfromtimestamp(ts + off).strftime("%Y-%m-%d"), round(o * a / c, 5), round(a, 5), int(v or 0)])
        return out or None
    except Exception:
        return None


def trimestres():
    auj = datetime.date.today()
    for y in range(2017, auj.year + 1):
        for q in range(1, 5):
            if datetime.date(y, 3 * q, 28) < auj:
                yield y, q


def collecte(dos):
    import scanner_relais as sr   # secteur et capitalisation actuelle de chaque fiche (libIndex du dépôt de données)
    os.makedirs(dos, exist_ok=True)
    it = json.loads(sr.relais("data/meta/libIndex.json", brut=True))["items"]
    # sociétés seulement (fondations, 15 déc. 2026) : un fonds fermé n'a pas sa place dans un classement par secteur
    json.dump({t: [v.get("secteur"), v.get("capi")] for t, v in it.items() if v.get("secteur") and v.get("capi")
               and v.get("type") not in ("etf", "fonds_ferme", "fiducie", "dette")}, open(os.path.join(dos, "lib.json"), "w"))
    retro.yahoo_direct, retro.yahoo = retro.yahoo, yahoo
    retro.collecte(dos)
    fr = os.path.join(dos, "frames"); os.makedirs(fr, exist_ok=True)
    tq = list(trimestres())
    recents = set(tq[-3:])
    cles = [(c, f"CY{y}Q{q}") for c in DUR for (y, q) in tq] + [(c, f"CY{y}Q{q}I") for c in INST for (y, q) in tq]
    cles += [(c, f"CY{y}") for c in DUR for y in sorted({y for y, _ in tq})]
    n = 0
    for c, per in cles:
        p = os.path.join(fr, f"{c}_{per}.json")
        yq = (int(per[2:6]), int(per[7])) if "Q" in per else None
        if os.path.exists(p) and yq not in recents and not (yq is None and int(per[2:6]) >= datetime.date.today().year - 1):
            continue
        b = retro.get(f"https://data.sec.gov/api/xbrl/frames/us-gaap/{c}/USD/{per}.json")
        time.sleep(0.15)
        try:
            d = {str(x["cik"]): x["val"] for x in json.loads(b)["data"]} if b else {}
        except Exception:
            d = {}
        json.dump(d, open(p, "w")); n += 1
    tick = json.loads(retro.get("https://www.sec.gov/files/company_tickers.json") or b"{}")
    json.dump({v["ticker"].upper().replace("-", "."): str(v["cik_str"]) for v in tick.values()}, open(os.path.join(dos, "cik.json"), "w"))
    print("Cadres XBRL relus :", n, "sur", len(cles), flush=True)


# ---------------------------------------------------------------- outils
def stats(xs):
    n = len(xs)
    if n < 3:
        return {"n": n}
    m = sum(xs) / n
    sd = math.sqrt(sum((x - m) ** 2 for x in xs) / (n - 1)) or 1e-9
    # 15 déc. 2026 : t de Newey-West (1 retard : semaines ou mois voisins liés par des positions qui se chevauchent)
    t = mc.nw_t(xs, retards=1)
    return {"n": n, "moy": round(m, 3), "t": round(t, 2) if t is not None else 0.0, "tNaif": round(m / sd * math.sqrt(n), 2),
            "pos": round(100 * sum(1 for x in xs if x > 0) / n, 1)}


def statut(tout, avant, apres, tq):
    ok2 = (avant.get("moy", -1) > 0 and apres.get("moy", -1) > 0)
    if tout.get("moy", -1) > 0 and tq.get("moy", -1) > 0 and tout.get("t", 0) >= 2 and ok2:
        return "prouve"
    if tout.get("moy", -1) > 0 and tout.get("t", 0) >= 1 and ok2:
        return "prometteur"
    return "pas_prouve"


def charge(dos):
    univ = [l.strip() for l in open(os.path.join(retro.ICI, "retro_univers.txt")) if l.strip()]
    C = {}
    for t in ["QQQ"] + univ:
        p = os.path.join(dos, "cours", t + ".json")
        if os.path.exists(p):
            d = json.load(open(p))
            C[t] = ({r[0]: i for i, r in enumerate(d)}, d)
    D = [r[0] for r in C["QQQ"][1]]
    return univ, C, D


def ret(C, t, d0, d1):   # ouverture de d0 à clôture de d1
    if t not in C:
        return None
    ix, d = C[t]
    if d0 not in ix or d1 not in ix:
        return None
    o, c = d[ix[d0]][1], d[ix[d1]][2]
    return (c / o - 1) * 100 if o > 0 else None


class Panier:
    def __init__(s, C, univ):
        s.C, s.univ, s.cache = C, univ, {}

    def egal(s, d0, d1):
        k = (d0, d1)
        if k not in s.cache:
            r = [x for x in (ret(s.C, t, d0, d1) for t in s.univ) if x is not None and -90 < x < 400]
            s.cache[k] = sum(r) / len(r) if r else None
        return s.cache[k]


# ---------------------------------------------------------------- A. prime d'annonce
def annonces(dos, D):
    res = json.load(open(os.path.join(dos, "resultats.json")))
    out = {}
    for t, lst in res.items():
        jours = []
        for a in lst:
            d = a[:10]
            if a[11:16] >= "16:00":   # publié après la clôture : la séance qui réagit est la suivante
                i = bisect.bisect_right(D, d)
                d = D[i] if i < len(D) else d
            if not jours or (datetime.date.fromisoformat(d) - datetime.date.fromisoformat(jours[-1])).days > 20:
                jours.append(d)
        out[t] = jours
    return out


def fenetre(D, p):
    """Entrée : 1re séance >= p - 7 jours ; sortie : 2e séance après p. p en date ISO."""
    e = bisect.bisect_left(D, (datetime.date.fromisoformat(p) - datetime.timedelta(days=7)).isoformat())
    x = bisect.bisect_right(D, p) + 1
    if e >= len(D) or x >= len(D) or x <= e:
        return None
    return D[e], D[x]


def test_eap(dos, univ, C, D, P):
    A = annonces(dos, D)
    trades = {"eap": [], "eap_fav": []}
    for t, jours in A.items():
        if t not in C:
            continue
        passe = []   # écarts des fenêtres autour des vraies publications passées
        for k, a in enumerate(jours):
            fa = fenetre(D, a)
            if fa:
                r, q = ret(C, t, *fa), ret(C, "QQQ", *fa)
                if r is not None and q is not None:
                    passe.append((fa[1], r - q))
            p = (datetime.date.fromisoformat(a) + datetime.timedelta(days=364)).isoformat()
            fw = fenetre(D, p)
            if fw and fw[0] >= retro.MESURE:
                r, q, u = ret(C, t, *fw), ret(C, "QQQ", *fw), P.egal(*fw)
                if r is not None and q is not None and u is not None and -90 < r < 400:
                    tr = (fw[0], r - q - FRAIS, r - u - FRAIS)
                    trades["eap"].append(tr)
                    anciens = [x for (dx, x) in passe if dx < fw[0]][-4:]
                    if len(anciens) == 4 and sum(anciens) / 4 > 0:
                        trades["eap_fav"].append(tr)
    return trades, A


def resume(trades, pas="semaine"):
    """trades : (date d'entrée, écart net QQQ, écart net panier égal). Agrégés par semaine d'entrée pour le t."""
    def grp(lst, i):
        g = {}
        for tr in lst:
            k = datetime.date.fromisoformat(tr[0]).isocalendar()[:2] if pas == "semaine" else tr[0][:7]
            g.setdefault(k, []).append(tr[i])
        return [sum(v) / len(v) for v in g.values()]
    out = {}
    for nom, lst in (("tout", trades), ("avant", [x for x in trades if x[0] < COUPURE]), ("apres", [x for x in trades if x[0] >= COUPURE])):
        out[nom] = {"qqq": stats(grp(lst, 1)), "egal": stats(grp(lst, 2)), "n": len(lst),
                    "justes": round(100 * sum(1 for x in lst if x[1] > 0) / len(lst), 1) if lst else None}
    out["statut"] = statut(out["tout"]["egal"], out["avant"]["egal"], out["apres"]["egal"], out["tout"]["qqq"])
    return out


# ---------------------------------------------------------------- B. qualité et prix dans le secteur
def frames(dos):
    F = {}
    fr = os.path.join(dos, "frames")
    for f in os.listdir(fr):
        c, per = f[:-5].split("_")
        F[(c, per)] = json.load(open(os.path.join(fr, f)))
    return F


def fin_trim(y, q):
    return datetime.date(y, 3 * q, 30 if q in (2, 3) else 31)


def valeurs(F, cik, jour):
    """Comptes connus au jour donné (trimestres clos depuis 90 jours au moins)."""
    tq = [(y, q) for y in range(2017, jour.year + 1) for q in range(1, 5) if fin_trim(y, q) + datetime.timedelta(days=90) <= jour]
    if len(tq) < 4:
        return None
    def trim(c, y, q):
        v = F.get((c, f"CY{y}Q{q}"), {}).get(cik)
        if v is None and q == 4:
            an = F.get((c, f"CY{y}"), {}).get(cik)
            parts = [F.get((c, f"CY{y}Q{k}"), {}).get(cik) for k in (1, 2, 3)]
            if an is not None and None not in parts:
                v = an - sum(parts)
        return v
    def ttm(c):
        v = [trim(c, y, q) for (y, q) in tq[-4:]]
        v = [x for x in v if x is not None]
        return None if len(v) < 2 else sum(v) * 4 / len(v)
    def inst(c):
        for (y, q) in reversed(tq[-3:]):
            v = F.get((c, f"CY{y}Q{q}I"), {}).get(cik)
            if v is not None:
                return v
        return None
    ni, ass = ttm("NetIncomeLoss"), inst("Assets")
    if ni is None or not ass or ass <= 0:
        return None
    gp = ttm("GrossProfit")
    if gp is None:
        gp = ttm("OperatingIncomeLoss")
    return {"ni": ni, "gp": gp, "ass": ass, "eq": inst("StockholdersEquity")}


def rangs(vals):   # percentile 0..100, None = dernier
    ok = sorted(v for v in vals if v is not None)
    return [None if v is None else 100.0 * bisect.bisect_left(ok, v) / max(1, len(ok) - 1) for v in vals]


def noter(lib, F, cik, jour, cap):
    """Note de chaque titre dans son secteur. cap : fonction titre -> capitalisation au jour."""
    lignes = {}
    for t, (sect, _) in lib.items():
        if t not in cik:
            continue
        v = valeurs(F, cik[t], jour)
        k = cap(t)
        if v and k and k > 0:
            lignes[t] = (sect, v, k)
    out = {}
    for sect in {s for s, _, _ in lignes.values()}:
        ts = [t for t, x in lignes.items() if x[0] == sect]
        if len(ts) < 8:
            continue
        V = [lignes[t][1] for t in ts]; K = [lignes[t][2] for t in ts]
        r1 = rangs([v["gp"] / v["ass"] if v["gp"] is not None else None for v in V])
        r2 = rangs([v["ni"] / v["ass"] for v in V])
        r3 = rangs([v["ni"] / k for v, k in zip(V, K)])
        r4 = rangs([v["eq"] / k if v["eq"] is not None else None for v, k in zip(V, K)])
        for i, t in enumerate(ts):
            ql = [x for x in (r1[i], r2[i]) if x is not None]; pr = [x for x in (r3[i], r4[i]) if x is not None]
            if ql and pr:
                q, p = sum(ql) / len(ql), sum(pr) / len(pr)
                out[t] = {"s": sect, "q": round(q), "p": round(p), "note": round((q + p) / 2, 1), "n": len(ts)}
    return out


def choisir(notes):
    par = {}
    for t, x in notes.items():
        par.setdefault(x["s"], []).append((x["note"], t))
    sel = []
    for s, l in par.items():
        l.sort(reverse=True)
        sel += [t for _, t in l[:max(1, round(len(l) / 10))]]
    return sel


def test_qv(dos, univ, C, D, P, lib):
    F = frames(dos)
    cik = json.load(open(os.path.join(dos, "cik.json")))
    # cours ajustés : capitalisation du jour = capitalisation actuelle x (cours ajusté du jour / dernier)
    def cap_au(t, d):
        if t not in C or not lib[t][1]:
            return None
        ix, dd = C[t]
        i = ix.get(d)
        return lib[t][1] * dd[i][2] / dd[-1][2] if i is not None and dd[-1][2] > 0 else None
    mois = sorted({d[:7] for d in D if d >= retro.MESURE})
    tr = {"qv": [], "qv10": []}
    avant_sel = set()
    for m in mois:
        jours = [d for d in D if d[:7] == m]
        i0 = D.index(jours[0])
        if i0 == 0 or len(jours) < 15:
            continue
        veille = D[i0 - 1]
        notes = noter({t: lib[t] for t in lib if t in C}, F, cik, datetime.date.fromisoformat(jours[0]), lambda t: cap_au(t, veille))
        if len(notes) < 50:
            continue
        sel = choisir(notes)
        tous = list(notes)
        for var, d1 in (("qv", jours[-1]), ("qv10", D[min(i0 + 9, len(D) - 1)])):
            r = [x for x in (ret(C, t, jours[0], d1) for t in sel) if x is not None and -90 < x < 400]
            u = [x for x in (ret(C, t, jours[0], d1) for t in tous) if x is not None and -90 < x < 400]
            q = ret(C, "QQQ", jours[0], d1)
            if not r or not u or q is None:
                continue
            nouv = len([t for t in sel if t not in avant_sel]) / len(sel) if var == "qv" else 1.0
            rp = sum(r) / len(r) - FRAIS * nouv
            tr[var].append((jours[0], rp - q, rp - sum(u) / len(u), sum(1 for x in r if x - q > FRAIS) / len(r)))
        avant_sel = set(sel)
    out = {}
    for var, lst in tr.items():
        rs = resume([x[:3] for x in lst], pas="mois")
        rs["justesTitres"] = round(100 * sum(x[3] for x in lst) / len(lst), 1) if lst else None
        for per in ("tout", "avant", "apres"):
            for b in ("qqq", "egal"):
                s = rs[per][b]
                if "moy" in s:
                    s["an"] = round(s["moy"] * (12 if var == "qv" else 12), 1)
        out[var] = rs
    # liste du jour : derniers comptes connus, capitalisation actuelle
    notes = noter(lib, F, cik, datetime.date.today(), lambda t: lib[t][1])
    sel = set(choisir(notes))
    actuel = sorted(({"t": t, **notes[t], "haut": t in sel} for t in notes), key=lambda x: -x["note"])
    return out, actuel


def calcul(dos):
    univ, C, D = charge(dos)
    P = Panier(C, univ)
    lib = json.load(open(os.path.join(dos, "lib.json")))   # titre -> [secteur, capitalisation], tiré de libIndex
    ea, A = test_eap(dos, univ, C, D, P)
    stats_ = {k: resume(v) for k, v in ea.items()}
    for k in stats_:
        for per in ("tout", "avant", "apres"):
            for b in ("qqq", "egal"):
                s = stats_[k][per][b]
                if "moy" in s:
                    s["parTrade"] = s["moy"]
    qv, actuel = test_qv(dos, univ, C, D, P, lib)
    stats_.update(qv)
    # publications prévues dans les 16 prochains jours (prime d'annonce)
    auj = datetime.date.today()
    prevues = []
    for t, jours in A.items():
        if not jours or t not in C:
            continue
        cands = [datetime.date.fromisoformat(a) + datetime.timedelta(days=364) for a in jours]
        futur = [p for p in cands if auj - datetime.timedelta(days=2) <= p <= auj + datetime.timedelta(days=16)]
        deja = any(datetime.date.fromisoformat(a) >= auj - datetime.timedelta(days=25) for a in jours)
        if futur and not deja:
            p = futur[0]
            passe = []
            for a in jours[-5:]:
                fa = fenetre(D, a)
                if fa and fa[1] <= D[-1]:
                    r, q = ret(C, t, *fa), ret(C, "QQQ", *fa)
                    if r is not None and q is not None:
                        passe.append(r - q)
            passe = passe[-4:]
            prevues.append({"t": t, "prevue": p.isoformat(), "entree": (p - datetime.timedelta(days=7)).isoformat(),
                            "fav": len(passe) == 4 and sum(passe) / 4 > 0, "histo": [round(x, 1) for x in passe]})
    out = {"maj": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "frais": FRAIS, "coupure": COUPURE,
           "debut": retro.MESURE, "fin": D[-1], "biais": mc.BIAIS_SURVIVANCE, "regles": __doc__.split("  python3")[0].strip(),
           "pistes": stats_, "prevues": sorted(prevues, key=lambda x: x["prevue"]), "qv": actuel[:300]}
    json.dump(out, open(os.path.join(dos, "pistes_stats.json"), "w"), ensure_ascii=False, separators=(",", ":"))
    for k, v in stats_.items():
        print(k, v["statut"], "| tout", v["tout"], "| avant", v["avant"]["egal"], "| après", v["apres"]["egal"], flush=True)


def ecrire(dos):
    import scanner_relais as sr
    b = open(os.path.join(dos, "pistes_stats.json"), "rb").read()
    sr.ecrire("data/meta/pistes_stats.json", b, "Pistes : mesure sur l'historique (GitHub Actions)")
    print("écrit", len(b), "octets")


if __name__ == "__main__":
    {"collecte": collecte, "calcul": calcul, "ecrire": ecrire}[sys.argv[1]](sys.argv[2])
