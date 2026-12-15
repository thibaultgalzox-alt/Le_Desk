#!/usr/bin/env python3
"""Bilan rétrospectif des signaux du Desk contre QQQ (horizon 1 à 10 séances).

Reconstruit, jour par jour sur l'historique des cours, les signaux que le scanner du soir (scripts/scanner.py)
et la veille événements auraient montrés, puis mesure ce qui s'est passé ensuite :
entrée à l'ouverture de la séance qui suit le signal, sortie à la clôture de la 1re, 5e ou 10e séance,
écart avec QQQ (ETF du Nasdaq 100) sur exactement les mêmes séances, frais déduits.

Deux temps :
  python3 scripts/retro.py collecte DOSSIER   (réseau : Yahoo Finance, SEC EDGAR ; lancé par GitHub Actions)
  python3 scripts/retro.py calcul DOSSIER      (sans réseau : écrit DOSSIER/retro.json et DOSSIER/rapport.md)

Ce que la reconstruction ne peut pas refaire (dit dans le rapport) : le radar fondamental (il faudrait les comptes
tels qu'ils étaient connus à chaque date), la tonalité des dépêches, et le chiffre attendu des résultats
(la dérive post-résultats est reconstruite sur la seule réaction du cours, au moins 3 points contre QQQ).
"""
import bisect, csv, datetime, io, json, math, os, sys, time, urllib.request, zipfile
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mesure_commune as mc

DEBUT = "2018-01-01"         # cours chargés depuis cette date (200 séances de chauffe)
MESURE = "2019-01-02"        # signaux mesurés à partir de cette date
HORIZONS = (1, 5, 10)
FRAIS = mc.REF_PCT           # aller-retour en % : moteur de frais commun (Trade Republic, 0,6 % pour un titre liquide)
# La SEC demande un contact dans l'en-tête : adresse lue dans le secret GitHub SEC_CONTACT (jamais écrite dans le dépôt public)
UA = {"User-Agent": ("LeDesk personal research " + os.environ.get("SEC_CONTACT", "")).strip()}
ICI = os.path.dirname(os.path.abspath(__file__))


def get(url, essais=4, pause=1.5):
    h = UA if "sec.gov" in url else {"User-Agent": "LeDesk-retro/1.0"}
    for k in range(essais):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=h), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if k == essais - 1:
                print("  HTTP", e.code, url[:90], flush=True)
            time.sleep(pause * (k + 1) * (3 if e.code == 429 else 1))
        except Exception:
            time.sleep(pause * (k + 1))
    return None


# ---------------------------------------------------------------- collecte
def yahoo(t, p1):
    u = f"https://query2.finance.yahoo.com/v8/finance/chart/{t}?period1={p1}&period2={int(time.time())}&interval=1d&events=div%2Csplit"
    b = get(u)
    if not b:
        return None
    try:
        r = json.loads(b)["chart"]["result"][0]
        off = r["meta"].get("gmtoffset", 0)
        q = r["indicators"]["quote"][0]
        adj = r["indicators"].get("adjclose", [{}])[0].get("adjclose") or q["close"]
        out = []
        for i, ts in enumerate(r["timestamp"]):
            c, o, v, a = q["close"][i], q["open"][i], q["volume"][i], adj[i]
            if c is None or o is None or a is None or c <= 0:
                continue
            f = a / c
            out.append([datetime.datetime.utcfromtimestamp(ts + off).strftime("%Y-%m-%d"), round(o * f, 5), round(a, 5), int(v or 0)])
        return out
    except Exception:
        return None


def collecte(dos):
    os.makedirs(os.path.join(dos, "cours"), exist_ok=True)
    univ = [l.strip() for l in open(os.path.join(ICI, "retro_univers.txt")) if l.strip()]
    p1 = int(datetime.datetime.fromisoformat(DEBUT).timestamp())
    ok = 0
    for t in ["QQQ"] + univ:
        p = os.path.join(dos, "cours", t + ".json")
        if os.path.exists(p):
            ok += 1
            continue
        d = yahoo(t, p1)
        if d:
            json.dump(d, open(p, "w"))
            ok += 1
        time.sleep(0.25)
    print(f"Cours : {ok} titres sur {len(univ) + 1}", flush=True)

    if not os.environ.get("SEC_CONTACT"):
        print("SEC : pas de contact (secret SEC_CONTACT), résultats et initiés non collectés", flush=True)
        for n, v in (("resultats.json", {}), ("inities.json", {"faits": [], "trimestres": []})):
            if not os.path.exists(os.path.join(dos, n)):
                json.dump(v, open(os.path.join(dos, n), "w"))
        return
    # Dates de publication des résultats : formulaires 8-K, rubrique 2.02 (« Results of Operations »), SEC EDGAR
    pe = os.path.join(dos, "resultats.json")
    res = json.load(open(pe)) if os.path.exists(pe) else {}
    tick = json.loads(get("https://www.sec.gov/files/company_tickers.json") or b"{}")
    cik = {v["ticker"].upper().replace("-", "."): v["cik_str"] for v in tick.values()}
    for t in univ:
        if t in res or t not in cik:
            continue
        lst = []
        b = get(f"https://data.sec.gov/submissions/CIK{cik[t]:010d}.json")
        time.sleep(0.15)
        if not b:
            continue
        j = json.loads(b)
        blocs = [j["filings"]["recent"]]
        for f in j["filings"].get("files", []):
            if f.get("filingTo", "9999") >= DEBUT:
                bb = get("https://data.sec.gov/submissions/" + f["name"])
                time.sleep(0.15)
                if bb:
                    blocs.append(json.loads(bb))
        for r in blocs:
            for fo, it, ac in zip(r.get("form", []), r.get("items", []), r.get("acceptanceDateTime", [])):
                if fo == "8-K" and "2.02" in (it or "") and ac[:10] >= DEBUT:
                    lst.append(ac[:16])
        res[t] = sorted(set(lst))
    json.dump(res, open(pe, "w"))
    print(f"Résultats : {sum(1 for v in res.values() if v)} sociétés avec dates", flush=True)

    # Achats d'initiés sur le marché (formulaire 4, code P) : jeux de données trimestriels de la SEC
    pi = os.path.join(dos, "inities.json")
    ins = json.load(open(pi)) if os.path.exists(pi) else {"faits": [], "trimestres": []}
    us = set(univ)
    an = int(DEBUT[:4])
    auj = datetime.date.today()
    for y in range(an, auj.year + 1):
        for q in range(1, 5):
            cle = f"{y}q{q}"
            if cle in ins["trimestres"] or datetime.date(y, 3 * q - 2, 1) > auj:
                continue
            b = get(f"https://www.sec.gov/files/structureddata/data/insider-transactions-data-sets/{cle}_form345.zip")
            time.sleep(0.5)
            if not b:
                print("  pas de fichier", cle, flush=True)
                continue
            z = zipfile.ZipFile(io.BytesIO(b))
            nom = {n.split("/")[-1].upper(): n for n in z.namelist()}

            def tsv(n):
                return csv.DictReader(io.TextIOWrapper(z.open(nom[n]), encoding="utf-8", errors="replace"), delimiter="\t")
            sub = {}
            for r in tsv("SUBMISSION.TSV"):
                s = (r.get("ISSUERTRADINGSYMBOL") or "").strip().upper()
                if s in us and r.get("DOCUMENT_TYPE", "").startswith("4"):
                    try:
                        d = datetime.datetime.strptime(r["FILING_DATE"], "%d-%b-%Y").date().isoformat()
                    except Exception:
                        continue
                    sub[r["ACCESSION_NUMBER"]] = [s, d]
            own = {}
            for r in tsv("REPORTINGOWNER.TSV"):
                if r["ACCESSION_NUMBER"] in sub:
                    own.setdefault(r["ACCESSION_NUMBER"], r.get("RPTOWNERCIK", ""))
            for r in tsv("NONDERIV_TRANS.TSV"):
                a = r["ACCESSION_NUMBER"]
                if a in sub and r.get("TRANS_CODE") == "P" and r.get("TRANS_ACQUIRED_DISP_CD", "A") == "A":
                    try:
                        v = float(r.get("TRANS_SHARES") or 0) * float(r.get("TRANS_PRICEPERSHARE") or 0)
                    except ValueError:
                        v = 0
                    ins["faits"].append([sub[a][0], sub[a][1], own.get(a, a), round(v)])
            ins["trimestres"].append(cle)
            print("  initiés", cle, len(ins["faits"]), flush=True)
    json.dump(ins, open(pi, "w"))


# ---------------------------------------------------------------- calcul
def calcul(dos):
    import numpy as np
    rng = np.random.default_rng(7)
    Q = json.load(open(os.path.join(dos, "cours", "QQQ.json")))
    dates = [r[0] for r in Q]
    D = len(dates)
    di = {d: i for i, d in enumerate(dates)}
    qo = np.array([r[1] for r in Q]); qc = np.array([r[2] for r in Q])
    univ = [l.strip() for l in open(os.path.join(ICI, "retro_univers.txt")) if l.strip()]
    T, O, C, V = [], [], [], []
    for t in univ:
        p = os.path.join(dos, "cours", t + ".json")
        if not os.path.exists(p):
            continue
        o = np.full(D, np.nan); c = np.full(D, np.nan); v = np.full(D, np.nan)
        for d, a, b, w in json.load(open(p)):
            if d in di:
                o[di[d]], c[di[d]], v[di[d]] = a, b, w
        if np.isfinite(c).sum() < 260:
            continue
        T.append(t); O.append(o); C.append(c); V.append(v)
    O, C, V = np.array(O), np.array(C), np.array(V)
    N = len(T)
    ti = {t: k for k, t in enumerate(T)}
    i0 = next(i for i, d in enumerate(dates) if d >= MESURE)
    print(f"{N} titres, {D} séances, mesure de {dates[i0]} à {dates[-1]}", flush=True)

    # performances futures : entrée ouverture i+1, sortie clôture i+h ; écart avec QQQ (points de %)
    X = {}
    for h in HORIZONS:
        x = np.full((N, D), np.nan)
        if D > h:
            r = C[:, h:] / O[:, 1:D - h + 1] - 1
            b = qc[h:] / qo[1:D - h + 1] - 1
            x[:, :D - h] = (r - b) * 100
        X[h] = x

    # indicateurs (mêmes seuils que le scanner)
    def sma(a, n):
        cs = np.nancumsum(np.nan_to_num(a), axis=1)
        out = np.full_like(a, np.nan)
        out[:, n - 1:] = (cs[:, n - 1:] - np.concatenate([np.zeros((a.shape[0], 1)), cs[:, :-n]], axis=1)) / n
        return out

    def ffill(a):
        a = a.copy()
        for j in range(1, a.shape[1]):
            m = np.isnan(a[:, j])
            a[m, j] = a[m, j - 1]
        return a
    Cf = ffill(C)
    dC = np.diff(Cf, axis=1, prepend=np.nan)
    up, dn = np.clip(np.nan_to_num(dC), 0, None), np.clip(-np.nan_to_num(dC), 0, None)
    rsi = np.full((N, D), np.nan)
    g = up[:, 1:15].mean(axis=1); l = dn[:, 1:15].mean(axis=1)
    for j in range(15, D):
        g = (g * 13 + up[:, j]) / 14; l = (l * 13 + dn[:, j]) / 14
        rsi[:, j] = np.where(l == 0, 100, 100 - 100 / (1 + g / np.where(l == 0, 1, l)))
    m50, m200 = sma(Cf, 50), sma(Cf, 200)
    hi63 = np.full((N, D), np.nan)
    for j in range(64, D):
        hi63[:, j] = np.nanmax(Cf[:, j - 63:j], axis=1)
    v20 = np.full((N, D), np.nan)
    Vf = np.nan_to_num(V)
    cv = np.cumsum(Vf, axis=1)
    v20[:, 21:] = (cv[:, 20:-1] - cv[:, :-21]) / 20
    vivant = np.isfinite(C)
    prev = lambda a: np.concatenate([np.full((N, 1), np.nan), a[:, :-1]], axis=1)
    with np.errstate(invalid="ignore", divide="ignore"):
        brut = {
            "rsi_bas": (rsi <= 32) & (prev(rsi) > 32),
            "rsi_haut": (rsi >= 72) & (prev(rsi) < 72),
            "mm50_up": (Cf > m50) & (prev(Cf) < prev(m50)),
            "mm50_down": (Cf < m50) & (prev(Cf) > prev(m50)),
            "mm200_up": (Cf > m200) & (prev(Cf) < prev(m200)),
            "mm200_down": (Cf < m200) & (prev(Cf) > prev(m200)),
            "haut3m": (Cf > hi63) & ~(prev(Cf) > prev(hi63)),
            "volume": (Vf >= 2 * v20) & (v20 > 0),
        }
    for k in brut:
        brut[k] = brut[k] & vivant

    # résultats : séance de réaction (avant 9h30 ou pendant la séance : le jour même ; après 16h : la séance suivante)
    RES = json.load(open(os.path.join(dos, "resultats.json")))
    reac = np.zeros((N, D), bool)
    reaX = np.full((N, D), np.nan)
    for t, L in RES.items():
        if t not in ti:
            continue
        k = ti[t]
        for ac in L:
            d, hm = ac[:10], ac[11:16]
            j = bisect.bisect_left(dates, d)
            if j >= D:
                continue
            if hm >= "16:00" and dates[j] == d:
                j += 1
            if j >= D or j < 1 or not (vivant[k, j] and vivant[k, j - 1]):
                continue
            reac[k, j] = True
            reaX[k, j] = ((C[k, j] / C[k, j - 1]) - (qc[j] / qc[j - 1])) * 100
    pead_up = reac & (reaX >= 3)
    pead_dn = reac & (reaX <= -3)
    # résultats dans les 14 jours (environ 10 séances) : signal 10 séances avant la publication PRÉVUE.
    # 15 déc. 2026 (audit) : l'ancienne version prenait la vraie date de publication future (even[:, :-10] = reac[:, 10:]),
    # une information que personne n'avait 10 séances avant. La date prévue n'utilise plus que le passé :
    # dernière publication connue + l'écart entre les deux dernières (borné à 55..70 séances, un trimestre ≈ 63).
    even = np.zeros((N, D), bool)
    for k in range(N):
        js = np.nonzero(reac[k])[0]
        for i in range(len(js)):
            gap = int(js[i] - js[i - 1]) if i >= 1 else 63
            gap = gap if 55 <= gap <= 70 else 63
            sig = js[i] + gap - 10
            if js[i] < sig < D and vivant[k, sig]:
                even[k, sig] = True

    # initiés : au moins 2 personnes ou 250 000 $ d'achats sur le marché en 30 jours, signal le jour où la condition devient vraie
    INS = json.load(open(os.path.join(dos, "inities.json")))["faits"]
    par = {}
    for s, d, o, v in INS:
        if s in ti:
            par.setdefault(s, []).append((d, o, v))
    inities = np.zeros((N, D), bool)
    ins_actif = np.zeros((N, D), bool)
    for s, L in par.items():
        k = ti[s]
        L.sort()
        jours = sorted({d for d, _, _ in L})
        for d in jours:
            lim = (datetime.date.fromisoformat(d) - datetime.timedelta(days=30)).isoformat()
            fen = [x for x in L if lim < x[0] <= d]
            if len({x[1] for x in fen}) >= 2 or sum(x[2] for x in fen) >= 250000:
                j = bisect.bisect_left(dates, d)
                if j < D and vivant[k, j]:
                    fin = min(D, j + 21)
                    if not ins_actif[k, max(0, j - 21):j].any():
                        inities[k, j] = True
                    ins_actif[k, j:fin] = True

    def refroidir(m, n):
        """garde le premier signal, ignore ceux des n séances suivantes"""
        out = np.zeros_like(m)
        for k in range(N):
            der = -10 ** 6
            for j in np.flatnonzero(m[k]):
                if j - der > n:
                    out[k, j] = True; der = j
        return out
    SIG = {
        "rsi_bas": (refroidir(brut["rsi_bas"], 10), 1, "RSI sous 32 (survente)", "tech"),
        "rsi_haut": (refroidir(brut["rsi_haut"], 10), -1, "RSI au-dessus de 72 (surachat)", "tech"),
        "mm50_up": (refroidir(brut["mm50_up"], 5), 1, "Repasse au-dessus de la moyenne 50 jours", "tech"),
        "mm50_down": (refroidir(brut["mm50_down"], 5), -1, "Passe sous la moyenne 50 jours", "tech"),
        "mm200_up": (refroidir(brut["mm200_up"], 10), 1, "Repasse au-dessus de la moyenne 200 jours", "tech"),
        "mm200_down": (refroidir(brut["mm200_down"], 10), -1, "Passe sous la moyenne 200 jours", "tech"),
        "haut3m": (refroidir(brut["haut3m"], 10), 1, "Plus haut de 3 mois", "tech"),
        "volume": (refroidir(brut["volume"], 5), 0, "Volume 2 fois la normale", "tech"),
        "even": (even, 0, "Résultats dans les 14 jours", "even"),
        "pead_up": (pead_up, 1, "Dérive après résultats, réaction en hausse", "veille"),
        "pead_down": (pead_dn, -1, "Dérive après résultats, réaction en baisse", "veille"),
        "inities": (inities, 1, "Achats d'initiés groupés", "veille"),
    }

    # scanner reconstruit : au moins 2 familles parmi technique (signal des 3 dernières séances), résultats proches, veille
    POIDS = {"rsi_bas": 2, "rsi_haut": 1, "mm50_up": 2, "mm50_down": 1, "mm200_up": 3, "mm200_down": 1, "haut3m": 2, "volume": 1}
    def recent(m, n):
        out = m.copy()
        for s in range(1, n):
            out[:, s:] |= m[:, :-s]
        return out
    tech_pts = np.zeros((N, D)); tech_dir = np.zeros((N, D)); tech_on = np.zeros((N, D), bool)
    for k_, w in POIDS.items():
        m = recent(brut[k_], 3) if k_.startswith("mm") else (brut[k_] if k_ != "haut3m" else recent(brut[k_], 2))
        if k_ == "rsi_bas":
            m = (rsi <= 32) & vivant
        if k_ == "rsi_haut":
            m = (rsi >= 72) & vivant
        tech_on |= m; tech_pts += m * w; tech_dir += m * SIG[k_][1]
    pead_on = recent(pead_up | pead_dn, 40)
    pead_sens = np.zeros((N, D))
    for s in range(39, -1, -1):  # le plus récent l'emporte
        pu = pead_up[:, :D - s]; pd_ = pead_dn[:, :D - s]
        pead_sens[:, s:] = np.where(pu, 1, np.where(pd_, -1, pead_sens[:, s:]))
    even_on = recent(even, 10)
    veille_on = pead_on | ins_actif
    nfam = tech_on.astype(int) + even_on + veille_on
    pts = tech_pts + even_on * 2 + pead_on * 3 + ins_actif * 3 + nfam * 3
    lect = np.sign(tech_dir + pead_on * pead_sens + ins_actif * 1)
    scan = (nfam >= 2) & vivant
    # retenus : les 5 meilleurs de chaque soir (familles puis points)
    score = np.where(scan, nfam * 1000 + pts, -1)
    retenus = np.zeros((N, D), bool)
    for j in range(D):
        cand = np.flatnonzero(score[:, j] > 0)
        if len(cand):
            top = cand[np.argsort(-score[cand, j], kind="stable")[:5]]
            retenus[top, j] = True
    debut_scan = scan.copy(); debut_scan[:, 1:] &= ~scan[:, :-1]
    SIG["scanner"] = (debut_scan, None, "Scanner : 2 familles ou plus (1re apparition)", "scan")
    SIG["retenus"] = (retenus, None, "Scanner : les 5 retenus de chaque soir", "scan")

    # ---------- mesures
    per = {"tout": (i0, D), "12mois": (next(i for i, d in enumerate(dates) if d >= (datetime.date.fromisoformat(dates[-1]) - datetime.timedelta(days=365)).isoformat()), D)}
    mi = i0 + (D - i0) * 2 // 3
    per["avant"] = (i0, mi); per["controle"] = (mi, D)
    NTESTS = len(SIG) * len(HORIZONS)

    def mesure(m, sens, h, a, b, decal=400):
        x = X[h]
        k, j = np.nonzero(m[:, a:b]); j = j + a
        if sens is None:
            s = lect[k, j]
        else:
            s = np.full(len(k), sens if sens else 1)
        s = np.where(s == 0, 1, s)
        v = x[k, j] * s
        ok = np.isfinite(v)
        k, j, s, v = k[ok], j[ok], s[ok], v[ok]
        if len(v) < 5:
            return None
        # hasard : on décale tout le calendrier des signaux d'un même nombre de séances (garde les grappes de signaux)
        L = b - a - h
        moyR = []
        for _ in range(decal):
            dd = rng.integers(20, max(21, L - 20))
            jj = a + (j - a + dd) % L
            w = x[k, jj] * s
            moyR.append(np.nanmean(w))
        moyR = np.array(moyR)
        moy = float(v.mean())
        z = (moy - moyR.mean()) / moyR.std() if moyR.std() > 0 else 0.0
        jours = len(set(j.tolist()))
        long = s > 0
        net = float((v[long] - FRAIS).mean()) if long.any() else None
        return {"n": int(len(v)), "jours": jours, "ecart": round(moy, 3), "med": round(float(np.median(v)), 3),
                "justes": round(float((v > 0).mean()) * 100, 1), "hasard": round(float(moyR.mean()), 3),
                "auDela": round(moy - float(moyR.mean()), 3), "z": round(float(z), 2), "p": float(f"{0.5 * math.erfc(z / math.sqrt(2)):.2g}"),
                "net": None if net is None else round(net, 3), "nLong": int(long.sum())}
    out = {}
    for nom, (m, sens, lib, fam) in SIG.items():
        out[nom] = {"lib": lib, "fam": fam, "sens": sens, "m": {}}
        for pn, (a, b) in per.items():
            for h in HORIZONS:
                r = mesure(m, sens, h, a, b)
                if r:
                    out[nom]["m"].setdefault(pn, {})[str(h)] = r
        print(nom, json.dumps(out[nom]["m"].get("tout", {}).get("5")), flush=True)

    # ---------- portefeuille : chaque soir, positions égales sur les signaux à lecture haussière, gardées h séances ;
    # la part sans signal reste investie dans QQQ. Frais : moitié du moteur commun à l'achat, moitié à la vente.
    def portefeuille(m, sens, h, a, b):
        dq = np.concatenate([[0], qc[1:] / qc[:-1] - 1])
        rj = np.zeros(D); poids = np.zeros(D)
        k, j = np.nonzero(m)
        s = lect[k, j] if sens is None else np.full(len(k), sens if sens else 1)
        keep = s > 0
        k, j = k[keep], j[keep]
        coh = {}
        for kk, jj in zip(k, j):
            coh.setdefault(jj, []).append(kk)
        tot = np.zeros(D); frais = np.zeros(D)
        for jj, ks in coh.items():
            e = jj + 1
            if e + h - 1 >= D or e < a or e >= b:
                continue
            ks = np.array(ks)
            for d in range(e, e + h):
                if d == e:
                    r = C[ks, d] / O[ks, d] - 1
                else:
                    r = C[ks, d] / C[ks, d - 1] - 1
                r = np.nan_to_num(r)
                fr = (FRAIS / 2 / 100 if d == e else 0) + (FRAIS / 2 / 100 if d == e + h - 1 else 0)
                tot[d] += (r.mean() - fr) / h; frais[d] += fr / h; poids[d] += 1 / h
        strat = tot + (1 - np.minimum(poids, 1)) * dq
        sr, br = strat[a:b], dq[a:b]
        ans = (b - a) / 252
        cs, cb = np.prod(1 + sr), np.prod(1 + br)
        csb = np.prod(1 + sr + frais[a:b])
        eq = np.cumprod(1 + sr); dd = float((eq / np.maximum.accumulate(eq) - 1).min())
        eqb = np.cumprod(1 + br); ddb = float((eqb / np.maximum.accumulate(eqb) - 1).min())
        ex = sr - br
        return {"annuel": round((cs ** (1 / ans) - 1) * 100, 1), "qqqAnnuel": round((cb ** (1 / ans) - 1) * 100, 1),
                "brut": round((csb ** (1 / ans) - 1) * 100, 1), "fraisAn": round(float(frais[a:b].sum()) / ans * 100, 1),
                "total": round((cs - 1) * 100, 1), "qqqTotal": round((cb - 1) * 100, 1), "baisseMax": round(dd * 100, 1),
                "qqqBaisseMax": round(ddb * 100, 1), "investi": round(float(np.minimum(poids[a:b], 1).mean()) * 100),
                "ir": round(float(ex.mean() / ex.std() * math.sqrt(252)), 2) if ex.std() > 0 else None}
    pf = {}
    for nom in ("scanner", "retenus", "pead_up", "inities", "rsi_bas", "mm200_up", "haut3m", "mm50_up", "even"):
        m, sens = SIG[nom][0], SIG[nom][1]
        pf[nom] = {pn: portefeuille(m, sens, 5, a, b) for pn, (a, b) in per.items()}
        print("pf", nom, pf[nom]["tout"], flush=True)
    # variantes exploratoires : garder plus longtemps les achats d'initiés (moins d'opérations, donc moins de frais)
    for h in (10, 20):
        m, sens = SIG["inities"][0], SIG["inities"][1]
        pf[f"inities_{h}"] = {pn: portefeuille(m, sens, h, a, b) for pn, (a, b) in per.items()}
        pf[f"inities_{h}"]["lib"] = f"Achats d'initiés groupés, gardés {h} séances"
        print("pf", f"inities_{h}", pf[f"inities_{h}"]["tout"], flush=True)

    R = {"genere": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"), "debut": dates[i0], "fin": dates[-1],
         "periodes": {k: [dates[a], dates[b - 1]] for k, (a, b) in per.items()}, "titres": N, "frais": FRAIS, "horizons": list(HORIZONS),
         "seuil": round(0.05 / NTESTS, 4), "ntests": NTESTS, "signaux": out, "portefeuilles": pf,
         "qqq": {pn: round((qc[b - 1] / qc[a] - 1) * 100, 1) for pn, (a, b) in per.items()},
         "methode": "Signaux reconstruits chaque soir sur les cours ajustés (Yahoo), dates de résultats SEC (8-K rubrique 2.02), achats d'initiés SEC (formulaire 4, code P). Entrée à l'ouverture de la séance suivante, sortie à la clôture de la 1re, 5e ou 10e séance, écart avec QQQ sur les mêmes séances, dans le sens de la lecture du signal. Hasard : 400 décalages du calendrier entier des signaux. " + mc.texte_frais().capitalize() + ". Publication à venir : date prévue d'après les seules publications passées. " + mc.BIAIS_SURVIVANCE, "biais": mc.BIAIS_SURVIVANCE}
    json.dump(R, open(os.path.join(dos, "retro.json"), "w"), ensure_ascii=False, separators=(",", ":"))
    print("écrit", os.path.join(dos, "retro.json"))


if __name__ == "__main__":
    {"collecte": collecte, "calcul": calcul}[sys.argv[1]](sys.argv[2])
