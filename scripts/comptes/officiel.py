#!/usr/bin/env python3
"""Comptes officiels de la Bibliothèque (refonte du Desk, étape 5, 7 déc. 2026).

Lit les comptes déposés à la SEC (fichier groupé companyfacts.zip d'EDGAR, une seule requête) pour toutes les
fiches de la Bibliothèque qui ont un numéro SEC, garde une seule ligne du compte par chiffre, refait les
trimestres (le 4e = exercice moins les 9 premiers mois), et passe des contrôles à l'entrée :
  periode   4 trimestres qui se suivent et couvrent 12 mois
  ligne     une seule ligne du compte pour les 4 trimestres (pas de mélange de lignes)
  bpa       BPA 12 mois cohérent avec résultat net / nombre moyen d'actions diluées
  marge     marge brute entre -50 % et 100 %
  devise    comptes en dollars (sinon : conversion côté application, ou rien)
  fraicheur dernier trimestre clos il y a moins de 200 jours
Aucun jugement sur la fiche ici : l'application (scripts/officiel.py du dépôt de données) compare et corrige.

Écrit data/meta/officiel.json du dépôt privé de données par le relais du serveur Cloudflare (jeton OIDC de ce
workflow), ou data/meta/officiel_essai.json en mode essai. Le journal de ce workflow est public : il n'affiche
que des nombres.

Usage : python3 scripts/comptes/officiel.py [normal|essai]
"""
import base64, collections, datetime, io, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request, zipfile

SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev").rstrip("/")
CONTACT = os.environ.get("SEC_CONTACT", "").strip()
MODE = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("MODE", "")) or "normal"
ESSAI = MODE == "essai"
UA_SEC = {"User-Agent": ("LeDesk personal research " + CONTACT).strip()}
AUJ = datetime.date.today()
D = datetime.date.fromisoformat
OIDC = {"jeton": None, "exp": 0}

# lignes par ordre de priorité (la première qui couvre les 4 trimestres est retenue)
REV = ["Revenues", "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerExcludingAssessedTax",
       "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueNet", "RegulatedAndUnregulatedOperatingRevenue", "ElectricUtilityRevenue",
       "Revenue", "RevenueFromContractsWithCustomers"]
NI = ["NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent", "NetIncomeLossAvailableToCommonStockholdersBasic", "ProfitLoss"]
EPS = ["EarningsPerShareDiluted", "DilutedEarningsLossPerShare", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic",
       "BasicEarningsLossPerShare"]
GP = ["GrossProfit"]
COUT = ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfGoodsAndServiceExcludingDepreciationDepletionAndAmortization"]
RO = ["OperatingIncomeLoss", "ProfitLossFromOperatingActivities"]
SH_BASE = ["WeightedAverageNumberOfSharesOutstandingBasic"]
SH = ["WeightedAverageNumberOfDilutedSharesOutstanding", "WeightedAverageNumberOfShareOutstandingBasicAndDiluted",
      "AdjustedWeightedAverageShares"]
BANQUE = ["InterestIncomeExpenseNet", "InterestAndDividendIncomeOperating", "NoninterestIncome"]
EQ = ["StockholdersEquity", "EquityAttributableToOwnersOfParent", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest", "Equity"]
NI_ORD = ["NetIncomeLossAvailableToCommonStockholdersDiluted", "NetIncomeLossAvailableToCommonStockholdersBasic"]
CFO = ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations",
       "NetCashProvidedByOperatingActivities", "CashFlowsFromUsedInOperatingActivities"]
CAPEX = ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets", "PaymentsForCapitalImprovements",
         "PaymentsToAcquireOtherPropertyPlantAndEquipment", "PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities"]
CHARGES = ["CostsAndExpenses", "OperatingCostsAndExpenses"]        # total des coûts et charges d'exploitation (CA - ceci = résultat opérationnel)
OPEX = ["OperatingExpenses"]                                       # charges d'exploitation hors coût des ventes (marge brute - ceci = résultat opérationnel)
BILAN_L = {"cap": EQ, "act": ["Assets"], "pas": ["Liabilities"], "ac": ["AssetsCurrent"], "pc": ["LiabilitiesCurrent"],
           "tre": ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents"],
           "dlt": ["LongTermDebtNoncurrent", "LongTermDebt"]}
HIST = set(REV + GP + COUT + RO + CFO + CAPEX + NI + CHARGES + OPEX + ["InterestIncomeExpenseNet", "NoninterestIncome"])
UTILES = set(REV + NI + EPS + GP + COUT + RO + SH + EQ + BANQUE + NI_ORD)


# ---------------------------------------------------------------- relais (dépôt privé de données)
def jeton():
    if OIDC["jeton"] and time.time() < OIDC["exp"] - 60:
        return OIDC["jeton"]
    u, t = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL"), os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN")
    if not u or not t:
        raise SystemExit("pas de jeton OIDC : le workflow doit avoir la permission id-token: write")
    with urllib.request.urlopen(urllib.request.Request(u + "&audience=le-desk-veilleur", headers={"Authorization": "Bearer " + t}), timeout=30) as r:
        OIDC["jeton"] = json.loads(r.read())["value"]
    p = OIDC["jeton"].split(".")[1]
    OIDC["exp"] = json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4))).get("exp", time.time() + 300)
    return OIDC["jeton"]


def relais(path, method="GET", body=None, brut=False):
    req = urllib.request.Request(SERVEUR + "/relais-gh?p=" + urllib.parse.quote(path, safe="/"), method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": "Bearer " + jeton(), "Content-Type": "application/json", "User-Agent": "le-desk-officiel",
                                          "Accept": "application/vnd.github.raw+json" if brut else "application/vnd.github+json"})
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            b = r.read()
            return json.loads(b) if b else None
    except urllib.error.HTTPError as e:
        if e.code == 404 and method == "GET":
            return None
        raise SystemExit("relais refusé (%d) sur %s" % (e.code, path))


def ecrire(path, contenu, message):
    for k in range(5):
        j = relais(path)
        sha = (j or {}).get("sha")
        try:
            relais(path, "PUT", {"message": message, "content": base64.b64encode(contenu.encode()).decode(), **({"sha": sha} if sha else {})})
            return
        except SystemExit:
            if k == 4:
                raise
            time.sleep(2 + 2 * k)


# ---------------------------------------------------------------- SEC
def sec(url, flux=False):
    for k in range(4):
        try:
            r = urllib.request.urlopen(urllib.request.Request(url, headers=UA_SEC), timeout=600)
            return r if flux else r.read()
        except Exception as e:
            if k == 3:
                raise SystemExit("SEC injoignable (%s)" % type(e).__name__)
            time.sleep(5 * (k + 1))


def duree(st, en):
    return (D(en) - D(st)).days


def faits(f, noms, ok_unit, depuis="2022-01-01"):
    """{concept: {"unit", "rows": [(start, end, valeur, forme, déposé, accès, valeur_actuelle)]}}
    valeur = chiffre tel que publié la première fois (dépôt de la période elle-même) ; valeur_actuelle = dernière version
    déposée (comparatifs retraités, divisions d'actions). Le Desk retient la première : 4 trimestres d'un même millésime."""
    out = {}
    for tax in ("us-gaap", "ifrs-full"):
        for nom, c in ((f.get("facts") or {}).get(tax) or {}).items():
            if nom not in noms:
                continue
            for unit, rows in (c.get("units") or {}).items():
                if not ok_unit(unit):
                    continue
                prem, dern = {}, {}
                for r in rows:
                    if r.get("end", "") < depuis or not str(r.get("form") or "").startswith(("10-", "20-F", "40-F", "6-K", "8-K")):
                        continue
                    k = (r.get("start"), r["end"])
                    fi = r.get("filed") or ""
                    if k not in prem or fi < (prem[k].get("filed") or ""):
                        prem[k] = r
                    if k not in dern or fi > (dern[k].get("filed") or ""):
                        dern[k] = r
                if prem and nom not in out:
                    out[nom] = {"unit": unit, "rows": [(r.get("start"), r["end"], r["val"], r.get("form"), r.get("filed"), r.get("accn"), dern[k]["val"])
                                                       for k, r in prem.items()]}
    return out


def trimestres(rows, additif=True, version=6):
    """{fin: (valeur, dérivé?)} trimestriels. Trimestre publié seul : dernière version déposée (version=6) ou première
    (version=2). T4 = exercice - 9 mois, tous deux dans leur première version (même millésime), ou - 3 trimestres.
    Nombre moyen d'actions (non additif) : le T4 prend la moyenne de l'exercice."""
    q, ann, ytd9, ytd6 = {}, {}, {}, {}
    for r in rows:
        st, en = r[0], r[1]
        if not st:
            continue
        d = duree(st, en)
        if 80 <= d <= 100:
            q[en] = (r[version], False)
        elif 350 <= d <= 380:
            ann[en] = (st, r[2])
        elif 260 <= d <= 285:
            ytd9[en] = (st, r[2])
        elif 170 <= d <= 195:
            ytd6[en] = (st, r[2])
    if additif:
        # trimestre absent du compte (10-Q d'un trimestre non repris par la SEC) reconstitué par différence avec le cumul à 6 ou 9 mois
        for en6, (st, v6) in ytd6.items():
            try:
                d0 = D(st)
                m3 = d0.month + 2
                fin1 = (datetime.date(d0.year + (m3 - 1) // 12, (m3 - 1) % 12 + 1, 1) + datetime.timedelta(days=32)).replace(day=1) - datetime.timedelta(days=1)
            except Exception:
                continue
            q1 = next((e for e in q if abs((D(e) - fin1).days) <= 7), None)
            if en6 in q and q1 is None:
                q[fin1.isoformat()] = (v6 - q[en6][0], True)
            elif q1 in q and en6 not in q:
                q[en6] = (v6 - q[q1][0], True)
        for en9, (st, v9) in ytd9.items():
            if en9 not in q:
                s6 = [x for e, x in ytd6.items() if x[0] == st and 80 <= (D(en9) - D(e)).days <= 100]
                if s6:
                    q[en9] = (v9 - s6[0][1], True)
    for en, (st, v) in ann.items():
        if en in q:
            continue
        if not additif:
            q[en] = (v, True)
            continue
        neuf = [x for e, x in ytd9.items() if x[0] == st and 0 < (D(en) - D(e)).days < 110]
        if neuf:
            q[en] = (v - neuf[0][1], True)
            continue
        prev = sorted(e for e in q if not q[e][1] and 0 < (D(en) - D(e)).days < 300)
        if len(prev) == 3:
            q[en] = (v - sum(q[e][0] for e in prev), True)
    return q


def annuels(rows):
    return {en: v for st, en, v, *_ in rows if st and 350 <= duree(st, en) <= 380}


def suivis(fins):
    """4 fins de trimestre qui se suivent (environ 91 jours d'écart) et couvrent 12 mois"""
    if len(fins) != 4:
        return False
    ec = [(D(b) - D(a)).days for a, b in zip(fins, fins[1:])]
    return all(75 <= e <= 105 for e in ec) and 260 <= (D(fins[-1]) - D(fins[0])).days <= 290


def choisir(F, lignes, n=4, additif=True):
    """première ligne (par priorité) dont les n derniers trimestres se suivent ; sinon la plus récente"""
    cands = []
    for i, c in enumerate(lignes):
        if c not in F:
            continue
        q = trimestres(F[c]["rows"], additif)
        fins = sorted(q)[-n:]
        cands.append((suivis(fins), fins[-1] if fins else "", -i, c, q))
    if not cands:
        return None, {}
    # la ligne qui va le plus loin dans le temps, puis la plus prioritaire ; une suite complète passe avant
    fin_max = max(x[1] for x in cands)
    bons = [x for x in cands if x[1] == fin_max]
    bons.sort(key=lambda x: (x[0], x[2]), reverse=True)
    return bons[0][3], bons[0][4]


def combler(F, fam, l, q, additif=True):
    """trimestres absents de la ligne retenue, repris d'une autre ligne de la même famille SEULEMENT si les deux lignes donnent
    les mêmes chiffres (à 0,5 %) sur tous leurs trimestres communs (au moins 3) : même définition, pas un mélange de lignes"""
    if not l or l not in F or not q:
        return q
    q = dict(q)
    for c in fam:
        if c == l or c not in F:
            continue
        q2 = trimestres(F[c]["rows"], additif)
        com = [e for e in q if e in q2]
        if len(com) >= 3 and all(q[e][0] and abs(q2[e][0] / q[e][0] - 1) <= 0.005 for e in com):
            for e, v in q2.items():
                if e not in q and e >= min(q):
                    q[e] = v
    return q


def instant(F, lignes):
    """dernière valeur à date (bilan) : (date, valeur, ligne)"""
    best = None
    for c in lignes:
        for st, en, v, *_ in (F.get(c) or {}).get("rows", []):
            if st:
                continue
            if best is None or en > best[0]:
                best = (en, v, c)
        if best:
            return best
    return best


def depot(F, c, fin):
    """forme, date de dépôt et numéro d'accès du dépôt qui porte ce trimestre"""
    for st, en, v, form, filed, accn, _ in (F.get(c) or {}).get("rows", []):
        if en == fin and st:
            return form, filed, accn
    return None, None, None


JOLIS = [2, 3, 4, 5, 6, 8, 10, 15, 20, 25, 30, 40, 50, 1.5, 2.5, 1 / 2, 1 / 3, 1 / 4, 1 / 5, 1 / 8, 1 / 10, 1 / 15, 1 / 20, 1 / 25, 1 / 50, 2 / 3]


def preuves_division(rows):
    """rapports de division confirmés par la société elle-même : un nombre d'actions d'une période déjà publiée,
    republié plus tard (comparatif) multiplié par un rapport de division courant"""
    out = set()
    for r in rows:
        if r[2] and r[6] and not (0.75 < r[6] / r[2] < 1.33):
            x = r[6] / r[2]
            n = min(JOLIS, key=lambda j: abs(x / j - 1))
            if abs(x / n - 1) <= 0.05:
                out.add(n)
    return out


def divisions(qsh, fins, preuves=None):
    """division ou regroupement d'actions entre un trimestre et le dernier : {fin: facteur} (nombre d'actions du dernier
    trimestre / celui du trimestre, arrondi à un rapport de division courant à 5 % près, sinon 1)"""
    if not fins or fins[-1] not in qsh or not qsh[fins[-1]][0]:
        return {}
    der = qsh[fins[-1]][0]
    out = {}
    for e in fins:
        if e not in qsh or not qsh[e][0]:
            continue
        r = der / qsh[e][0]
        if 0.7 < r < 1.35:
            continue
        n = min(JOLIS, key=lambda x: abs(r / x - 1))
        if abs(r / n - 1) <= 0.05 and (preuves is None or any(abs(n / p - 1) < 0.01 for p in preuves)):
            out[e] = n
    return out


def retraites(F, l, fins):
    """trimestres retraités depuis leur première publication (écart de plus de 1 %)"""
    out = []
    for st, en, v, fo, fi, ac, vd in (F.get(l) or {}).get("rows", []):
        if st and en in fins and 80 <= duree(st, en) <= 100 and v and abs(vd / v - 1) > 0.01:
            out.append(en)
    return sorted(out)


def historique(f):
    """Historique long (depuis 2010) pour combler les n.d. des fiches : marge brute (mb), résultat opérationnel (ro),
    flux d'exploitation (cfo) et investissements (capex) par exercice, et mb / ro par trimestre. Une ligne du compte par
    chiffre et par période, priorité de la liste, première valeur publiée ; jamais d'estimation : absent => absent.
    Renvoie {"a": {fin: {ca, mb, ro, cfo, capex}}, "q": {fin: {ca, mb, ro}}, "lignes": {...}} ou None."""
    usd = lambda u: u == "USD" or re.fullmatch(r"[A-Z]{3}", u or "")
    F = faits(f, HIST, usd, depuis="2010-01-01")
    if not F:
        return None
    def annee(lignes):
        out, quelle = {}, None
        for c in lignes:
            if c in F:
                for fin, v in annuels(F[c]["rows"]).items():
                    if fin not in out:
                        out[fin] = v
                        quelle = quelle or c
        return out, quelle
    ca, l_ca = annee(REV)
    # banques sans ligne de revenus : produit net bancaire annuel (marge d'intérêts + autres revenus), comme les trimestres de la fiche
    caF = {}
    if "InterestIncomeExpenseNet" in F and "NoninterestIncome" in F and F["InterestIncomeExpenseNet"]["unit"] == F["NoninterestIncome"]["unit"]:
        ia, ib = annuels(F["InterestIncomeExpenseNet"]["rows"]), annuels(F["NoninterestIncome"]["rows"])
        for fin in ib:
            if fin in ia and fin not in ca:
                ca[fin], caF[fin] = ia[fin] + ib[fin], "NET_BANQUE"
    gp, l_gp = annee(GP)
    co, l_co = annee(COUT)
    ro, l_ro = annee(RO)
    ch, _ = annee(CHARGES)
    ox, _ = annee(OPEX)
    cfo, l_cfo = annee(CFO)
    cx, l_cx = annee(CAPEX)
    A = {}
    for fin in sorted(set(ca) | set(gp) | set(ro) | set(cfo) | set(cx)):
        r = {"ca": ca.get(fin), "mb": gp.get(fin) if fin in gp else (ca[fin] - co[fin] if fin in ca and fin in co else None),
             "ro": ro.get(fin), "cfo": cfo.get(fin), "capex": cx.get(fin)}
        if r["ro"] is None:   # résultat opérationnel recalculé SEULEMENT si le compte publie tous les composants
            if fin in ca and fin in ch:
                r["ro"], r["roF"] = ca[fin] - ch[fin], "CA - coûts et charges"
            elif r["mb"] is not None and fin in ox:
                r["ro"], r["roF"] = r["mb"] - ox[fin], "marge brute - charges d'exploitation"
        if fin in caF and r["ca"] is not None:
            r["caF"] = caF[fin]
        r = {k: v for k, v in r.items() if v is not None}
        if r:
            A[fin] = r
    # trimestres : mb et ro
    def trim(lignes):
        out = {}
        for c in lignes:
            if c in F:
                for fin, (v, _) in trimestres(F[c]["rows"]).items():
                    out.setdefault(fin, v)
        return out
    qca, qgp, qco, qro = trim(REV), trim(GP), trim(COUT), trim(RO)
    qch, qox = trim(CHARGES), trim(OPEX)
    Q = {}
    for fin in sorted(set(qgp) | set(qro) | set(qco)):
        mb = qgp.get(fin) if fin in qgp else (qca[fin] - qco[fin] if fin in qca and fin in qco else None)
        r = {"ca": qca.get(fin), "mb": mb, "ro": qro.get(fin)}
        if r["ro"] is None:
            if fin in qca and fin in qch:
                r["ro"], r["roF"] = qca[fin] - qch[fin], "CA - coûts et charges"
            elif mb is not None and fin in qox:
                r["ro"], r["roF"] = mb - qox[fin], "marge brute - charges d'exploitation"
        r = {k: v for k, v in r.items() if v is not None}
        if len(r) > 1:
            Q[fin] = r
    return {"a": A, "q": Q, "b": bilan_instants(f, usd)} if (A or Q) else None


def bilan_instants(f, usd):
    """{fin: {cap, act, pas, ac, pc, tre, dlt}} : valeurs à date du bilan, depuis 2015, dernière version déposée ;
    une ligne par rubrique (priorité de la liste), jamais d'estimation."""
    out = {}
    g = (f.get("facts") or {}).get("us-gaap") or {}
    for cle, lignes in BILAN_L.items():
        vus = set()
        for nom in lignes:
            for unit, rows in ((g.get(nom) or {}).get("units") or {}).items():
                if not usd(unit):
                    continue
                best = {}
                for r in rows:
                    if r.get("start") or r.get("end", "") < "2015-01-01" or not str(r.get("form") or "").startswith(("10-", "20-F", "40-F")):
                        continue
                    if r["end"] not in best or (r.get("filed") or "") > (best[r["end"]].get("filed") or ""):
                        best[r["end"]] = r
                for en, r in best.items():
                    if en not in vus:
                        vus.add(en)
                        out.setdefault(en, {})[cle] = r["val"]
    return out


def une_societe(f):
    usd = lambda u: u == "USD" or re.fullmatch(r"[A-Z]{3}", u or "")
    # lignes de BPA que la société utilise sans être dans la liste connue (ex. Baker Hughes, Monster, AST SpaceMobile : le BPA publié
    # est sous un autre nom après 2022) : toute ligne de bénéfice par action des comptes, rangée après les lignes connues. Le contrôle
    # « bpa » (BPA publié contre résultat / actions, à 3 %) écarte une ligne qui n'est pas le BPA total.
    eps_x = sorted((n for n in ((f.get("facts") or {}).get("us-gaap") or {}) if n not in EPS
                   and re.search(r"PerDilutedShare|PerBasicAndDilutedShare|PerBasicShare|EarningsLossPerShare|EarningsPerShare", n)
                   and not re.search(r"Antidilut|Dividend|ProForma|Discontinued|Extraordinary|Cumulative|Declared|Distributed|Undistributed|Segment|Noncontrolling|Preferred", n)),
                   key=lambda n: ("Diluted" not in n, n))   # diluée d'abord
    eps_all = EPS + eps_x
    F = faits(f, UTILES - set(SH) - set(EPS), usd)
    F.update(faits(f, set(eps_all), lambda u: bool(re.fullmatch(r"[A-Z]{3}/shares", u or ""))))
    F.update(faits(f, set(SH + SH_BASE), lambda u: u == "shares"))
    dei = ((f.get("facts") or {}).get("dei") or {})
    so = []
    for u, rows in ((dei.get("EntityCommonStockSharesOutstanding") or {}).get("units") or {}).items():
        so += [(r["end"], r["val"], r.get("filed")) for r in rows]
    R = {"nom": f.get("entityName"), "ctl": {}}
    # lignes bancaires reconstituées : produit net bancaire (marge d'intérêts + autres revenus) et revenu brut
    for nom, a, b in (("NET_BANQUE", "InterestIncomeExpenseNet", "NoninterestIncome"), ("BRUT_BANQUE", "InterestAndDividendIncomeOperating", "NoninterestIncome")):
        if a in F and b in F and F[a]["unit"] == F[b]["unit"]:
            ia = {(r[0], r[1]): r for r in F[a]["rows"]}
            F[nom] = {"unit": F[a]["unit"], "rows": [(r[0], r[1], r[2] + ia[(r[0], r[1])][2], r[3], max(r[4] or "", ia[(r[0], r[1])][4] or ""), r[5], r[6] + ia[(r[0], r[1])][6])
                                                    for r in F[b]["rows"] if (r[0], r[1]) in ia]}
    lca, qca = choisir(F, REV)
    lrn, qrn = choisir(F, NI)
    lbpa, qbpa = choisir(F, eps_all)
    lsh, qsh = choisir(F, SH, additif=False)
    qca, qrn, qbpa = combler(F, REV, lca, qca), combler(F, NI, lrn, qrn), combler(F, eps_all, lbpa, qbpa)
    lgp, qgp = choisir(F, GP)
    lro, qro = choisir(F, RO)
    if not lgp:
        lco, qco = choisir(F, COUT)
        if lco and lca:
            qgp = {e: (qca[e][0] - qco[e][0], qca[e][1] or qco[e][1]) for e in set(qca) & set(qco)}
            lgp = "CA-" + lco
    if not lca and not lrn:
        return None
    # divisions d'actions : BPA et nombre d'actions ramenés à la base du dernier trimestre
    fsh = sorted(qsh)[-8:]
    preuves = preuves_division(F[lsh]["rows"]) if lsh else set()
    div = divisions(qsh, fsh, preuves)
    if div:
        qbpa = {e: ((v / div[e]) if e in div else v, d) for e, (v, d) in qbpa.items()}
        qsh = {e: ((v * div[e]) if e in div else v, d) for e, (v, d) in qsh.items()}
    # BPA absent des comptes récents (la société ne le publie plus sous un nom lisible) : résultat net / nombre moyen d'actions,
    # trimestre par trimestre, seulement pour les trimestres sans BPA publié, et signalé comme calculé
    derive = False
    if qrn and lsh and (not qbpa or max(qbpa) < max(qrn)):
        base = dict(qbpa)
        for e in sorted(qrn)[-8:]:
            if e in qsh and qsh[e][0] and (not qbpa or e > max(qbpa)):
                base[e] = (qrn[e][0] / qsh[e][0], True)
        if suivis(sorted(base)[-4:]) and max(base) == max(qrn):
            qbpa, lbpa, derive = base, "CALCULE : résultat net / nombre moyen d'actions", True
    fins = sorted(set(qca) | set(qrn))[-8:]
    R["lignes"] = {"ca": lca, "rn": lrn, "bpa": lbpa, "actions": lsh, "mb": lgp, "ro": lro}
    if div:
        R["divisions"] = div
    # toutes les lignes du compte candidates, pour que l'application retrouve celle de la fiche ou des autres sources
    cand = {}
    l_sh = R["lignes"]["actions"]
    q_sh0 = trimestres(F[l_sh]["rows"], additif=False, version=2) if l_sh else {}
    div0 = divisions(q_sh0, sorted(q_sh0)[-8:], preuves)
    for k, fam in (("ca", REV + ["NET_BANQUE", "BRUT_BANQUE"]), ("rn", NI), ("bpa", eps_all)):
        for l in fam:
            if l not in F:
                continue
            a_, b_ = trimestres(F[l]["rows"], version=6), trimestres(F[l]["rows"], version=2)
            ff = sorted(a_)[-6:]
            if not ff or ff[-1] < (fins[-1] if fins else ""):
                continue
            ad = lambda v, e, dv: (v / dv[e]) if (k == "bpa" and e in dv) else v
            cand.setdefault(k, {})[l] = [[e, ad(a_[e][0], e, div), ad(b_[e][0], e, div0) if e in b_ else None] for e in ff]
    if derive:
        cand.setdefault("bpa", {})["calcule"] = [[e, qbpa[e][0], qbpa[e][0]] for e in sorted(qbpa)[-6:]]
        R["lignes"]["bpa"] = "calcule"
    R["cand"] = cand
    R["devise"] = (F.get(lca) or F.get(lrn) or {}).get("unit")
    g = lambda q, e: None if e not in q else q[e][0]
    R["q"] = [[e, g(qca, e), g(qrn, e), g(qbpa, e), g(qgp, e), g(qro, e), g(qsh, e), int(any(e in q and q[e][1] for q in (qca, qrn, qbpa)))] for e in fins]
    A = {k: annuels(F[l]["rows"]) for k, l in (("ca", lca), ("rn", lrn), ("bpa", lbpa)) if l and l in F}
    fa = sorted(set().union(*[set(v) for v in A.values()]) if A else set())[-3:]
    R["a"] = [[e] + [A.get(k, {}).get(e) for k in ("ca", "rn", "bpa")] for e in fa]
    eq = instant(F, EQ)
    if eq:
        R["capitaux"] = [eq[0], eq[1]]
    if so:
        dmax = max(x[0] for x in so)
        R["actions"] = [dmax, sum(v for e, v, _ in so if e == dmax)]   # plusieurs catégories d'actions : somme
    last = fins[-1] if fins else None
    if last:
        fo, fi, ac = depot(F, lca or lrn, last)
        R["depot"] = {"forme": fo, "le": fi, "accn": ac, "fin": last}
    # ---------------- contrôles à l'entrée
    C = R["ctl"]
    for k, l, q in (("ca", lca, qca), ("rn", lrn, qrn), ("bpa", lbpa, qbpa)):
        if not l:
            C["periode_" + k] = [False, "ligne absente du compte"]
            continue
        f4 = sorted(q)[-4:]
        C["periode_" + k] = [suivis(f4), "4 trimestres " + (f4[0] + " à " + f4[-1] if f4 else "absents")]
        # une seule ligne : les autres lignes de la même famille ne doivent pas avoir de trimestres plus récents
        autres = [c for c in (REV if k == "ca" else NI if k == "rn" else eps_all) if c != l and c in F]
        plus_recent = [c for c in autres if sorted(trimestres(F[c]["rows"]))[-1:] > f4[-1:]]
        C["ligne_" + k] = [not plus_recent, l + (" ; ligne plus récente ailleurs : " + plus_recent[0] if plus_recent else "")]
    rt = sorted(set(retraites(F, lca, sorted(qca)[-4:])) | set(retraites(F, lrn, sorted(qrn)[-4:])))
    C["retraite"] = [not rt, ("trimestres retraités depuis par la société : " + ", ".join(rt) + " (dernière version retenue)") if rt else "aucun trimestre retraité"]
    f4 = [e for e in sorted(qbpa)[-4:]]
    # résultat revenant aux actionnaires ordinaires (après dividendes des actions de préférence) s'il est publié
    lord, qord = choisir(F, NI_ORD)
    if not (lord and all(e in qord for e in f4)):
        lord, qord = lrn, qrn
    if lbpa and lord and lsh and len(f4) == 4 and all(e in qord and e in qsh and qsh[e][0] for e in f4):
        lb, qb = choisir(F, SH_BASE, additif=False)
        if lb and div:
            qb = {e: ((v * div[e]) if e in div else v, d) for e, (v, d) in qb.items()}
        # trimestre en perte : le BPA dilué se calcule sur le nombre d'actions de base (pas de dilution d'une perte)
        calc = sum(qord[e][0] / (qb[e][0] if qord[e][0] < 0 and e in qb and qb[e][0] else qsh[e][0]) for e in f4)
        pub = sum(qbpa[e][0] for e in f4)
        ok = abs(calc - pub) <= max(0.03 * abs(pub), 0.04)
        C["bpa"] = [ok, "BPA publié %.2f, résultat / actions %.2f" % (pub, calc)]
    else:
        C["bpa"] = [None, "pas assez de données pour recouper"]
    if lgp and lca:
        mbs = [qgp[e][0] / qca[e][0] for e in sorted(qgp)[-4:] if e in qca and qca[e][0]]
        C["marge"] = [all(-0.5 <= m <= 1 for m in mbs) if mbs else None, "marges brutes " + ", ".join("%.0f %%" % (m * 100) for m in mbs)]
    try:
        h = historique(f)
        if h:
            h["dev"] = R.get("devise")
            R["hist"] = h
    except Exception as e:
        print("  historique : échec", type(e).__name__, flush=True)
    if derive:
        C["bpa"] = [None, "BPA calculé : résultat net / nombre moyen d'actions (le compte ne publie plus le BPA sous un nom lisible)"]
    C["devise"] = [R["devise"] == "USD", R["devise"] or "?"]
    C["fraicheur"] = [bool(last) and (AUJ - D(last)).days <= 200, "dernier trimestre clos le " + (last or "?")]
    return R


# ---------------------------------------------------------------- Europe : rapports annuels ESEF (filings.xbrl.org)
# Choix de tHIBS (7 déc. 2026) : en Europe, la Bibliothèque affiche le dernier exercice officiel déposé (daté).
FX = "https://filings.xbrl.org"
UA_WEB = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36", "Accept": "application/json, text/plain, */*"}
SOC = re.compile(r"\b(s\.?a\.?|se|plc|n\.?v\.?|ag|asa|ab|a/s|s\.?p\.?a\.?|oyj|ltd|limited|group|holding|holdings|kgaa|co|the|company|sa/nv|nv/sa|publ)\b", re.I)


def web(url, essais=3, delai=45):
    for k in range(essais):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=UA_WEB), timeout=delai) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code in (400, 403, 404):
                return None
            time.sleep(3 * (k + 1))
        except Exception:
            time.sleep(3 * (k + 1))
    return None


SOC2 = re.compile(r"^(societe|europeenne|aktiengesellschaft|aktiebolag|aktiebolaget|publ|spa|sas|nv|bv|oyj|asa|plc|ag|kgaa|se|sa|ab|as|a|s)$")


def norm(s):
    import unicodedata
    s = unicodedata.normalize("NFKD", (s or "").lower().replace("&", " ")).encode("ascii", "ignore").decode()   # Moët -> moet, L'Oréal -> l'oreal
    s = re.sub(r"[^a-z0-9 ]", " ", s)
    return " ".join(w for w in s.split() if not SOC.fullmatch(w) and not SOC2.fullmatch(w))


RX_EU = re.compile(r"Revenue|Sales|Turnover|ProfitLoss|EarningsLossPerShare|Equity|NumberOfShares|WeightedAverage|Income$|GrossProfit|CashFlowsFromUsedInOperatingActivities|PurchaseOfPropertyPlantAndEquipment")
REVS = ["ifrs-full:Revenue", "ifrs-full:RevenueFromContractsWithCustomers", "ifrs-full:RevenueFromSaleOfGoods"]

def eu_compte(faits):
    """dernier exercice annuel d'un rapport ESEF : chiffres consolidés (sans ventilation)"""
    dur, inst, unit = {}, {}, {}
    for c, u, p, v, dec in faits or []:
        try:
            v = float(v)
        except Exception:
            continue
        if "/" in p:
            a, b = p.split("/")
            n = (D(b[:10]) - D(a[:10])).days
            if 350 <= n <= 380:
                fin = (D(b[:10]) - datetime.timedelta(days=1)).isoformat() if b[10:11] == "T" and b[11:13] == "00" else b[:10]
                dur.setdefault(fin, {}).setdefault(c, v); unit[c] = u
        else:
            d = p[:10]
            if p[10:11] == "T" and p[11:13] == "00":
                d = (D(d) - datetime.timedelta(days=1)).isoformat()
            inst.setdefault(d, {}).setdefault(c, v); unit[c] = u
    if not dur:
        return None
    fin = max(dur)
    S, I = dur[fin], inst.get(fin, {})
    g = lambda ks, X=S: next((X[k] for k in ks if k in X), None)
    ca, lca = None, None
    for k in REVS:
        if k in S:
            ca, lca = S[k], k; break
    if ca is None:   # banques, assurances : revenus propres au secteur (ligne de l'émetteur)
        rv = [(k, v) for k, v in S.items() if re.search(r"(Revenue|Revenues|Sales|Turnover|TotalIncome|NetBankingIncome|OperatingIncome)$", k.split(":")[-1]) and "Cost" not in k and "Other" not in k]
        if rv:
            lca, ca = max(rv, key=lambda kv: abs(kv[1]))
    rn = g(["ifrs-full:ProfitLossAttributableToOwnersOfParent"])
    bpa = g(["ifrs-full:BasicEarningsLossPerShare"])
    bpad = g(["ifrs-full:DilutedEarningsLossPerShare"])
    cap = g(["ifrs-full:EquityAttributableToOwnersOfParent"], I)
    nsh = g(["ifrs-full:NumberOfSharesOutstanding"], I)
    wsh = g(["ifrs-full:WeightedAverageShares"])
    dev = None
    for k in ("ifrs-full:ProfitLossAttributableToOwnersOfParent", lca):
        u = unit.get(k) or ""
        m = re.search(r"([A-Z]{3})$", u)
        if m:
            dev = m.group(1); break
    # exercices du rapport (en général 2 : l'actuel et le précédent) pour remplir les comptes annuels de la fiche :
    # seulement les lignes standard (pas la ligne « revenus » choisie pour une banque), jamais d'estimation
    annuel = {}
    for f_, X in sorted(dur.items())[-3:]:
        gg = lambda ks: next((X[k] for k in ks if k in X), None)
        r_ = {"ca": gg(REVS), "mb": gg(["ifrs-full:GrossProfit"]), "ro": gg(["ifrs-full:ProfitLossFromOperatingActivities"]),
              "rn": gg(["ifrs-full:ProfitLossAttributableToOwnersOfParent", "ifrs-full:ProfitLoss"]), "bpa": gg(["ifrs-full:DilutedEarningsLossPerShare", "ifrs-full:BasicEarningsLossPerShare"]),
              "cfo": gg(["ifrs-full:CashFlowsFromUsedInOperatingActivities"]),
              "capex": gg(["ifrs-full:PurchaseOfPropertyPlantAndEquipmentClassifiedAsInvestingActivities", "ifrs-full:PurchaseOfPropertyPlantAndEquipment"])}
        r_ = {k: v for k, v in r_.items() if v is not None}
        if "rn" in r_ and "ifrs-full:ProfitLossAttributableToOwnersOfParent" not in X:
            r_["rnF"] = "ProfitLoss (ensemble, intérêts minoritaires inclus)"
        if r_:
            annuel[f_] = r_
    return {"fin": fin, "devise": dev, "ca": ca, "ligneCa": lca, "rn": rn, "bpa": bpa, "bpad": bpad, "capitaux": cap, "actions": nsh, "actionsMoy": wsh, "annuel": annuel}


PREC = {}


# ---------------------------------------------------------------- cours : clôture Yahoo recoupée par Nasdaq (titres US)
def cours(items):
    """{ticker: {"d": date, "y": clôture Yahoo, "n": clôture Nasdaq du même jour (titres US)}}"""
    NQ = {"essais": 0, "ok": 0}
    fin_max = time.time() + 12 * 60     # 12 min au plus pour les cours

    def un(t):
        out = {}
        if time.time() > fin_max:
            return t, None
        j = web("https://query1.finance.yahoo.com/v8/finance/chart/%s?range=10d&interval=1d" % urllib.parse.quote(t), 1, 15) or {}
        try:
            r = j["chart"]["result"][0]
            ts, cl = r["timestamp"], r["indicators"]["quote"][0]["close"]
            off = r["meta"].get("gmtoffset", 0)
            jours = {datetime.datetime.utcfromtimestamp(a + off).date().isoformat(): c for a, c in zip(ts, cl) if c is not None}
        except Exception:
            return t, None
        if not jours:
            return t, None
        d = max(jours)
        if d == datetime.date.today().isoformat() and len(jours) > 1:
            d = sorted(jours)[-2]          # séance du jour pas finie : la veille
        out = {"d": d, "y": round(jours[d], 4)}
        if not re.search(r"\.[A-Z]{1,3}$", t) and not (NQ["essais"] >= 30 and NQ["ok"] == 0):
            NQ["essais"] += 1
            dd = datetime.date.fromisoformat(d)
            n = web("https://api.nasdaq.com/api/quote/%s/historical?assetclass=stocks&fromdate=%s&todate=%s&limit=5" % (t.replace("-", "."), (dd - datetime.timedelta(days=6)).isoformat(), d), 1, 12) or {}
            for row in (((n.get("data") or {}).get("tradesTable") or {}).get("rows") or []):
                try:
                    m, j_, a = row["date"].split("/")
                    if "%s-%s-%s" % (a, m, j_) == d:
                        out["n"] = float(row["close"].replace("$", "").replace(",", "")); NQ["ok"] += 1
                except Exception:
                    pass
        return t, out

    from concurrent.futures import ThreadPoolExecutor
    res, st = {}, collections.Counter()
    with ThreadPoolExecutor(6) as ex:
        # 15 déc. 2026 : les cours les plus anciens d'abord (sinon, avec la limite de 12 min, les titres après « L » n'étaient jamais relus)
        ordre = sorted(items, key=lambda t: (str((items[t] or {}).get("asOf") or "") if isinstance(items, dict) and isinstance(items[t], dict) else "", t))
        for i, (t, o) in enumerate(ex.map(un, ordre)):
            if i % 200 == 0:
                print("  cours", i, dict(st), flush=True)
            if o:
                res[t] = o; st["yahoo"] += 1; st["nasdaq"] += "n" in o
    print("cours :", dict(st), flush=True)
    return res


def sauts(demande):
    """clôtures de fin de mois d'une 2e source autour des sauts de plus de 60 % relevés dans la fiche (data/meta/sauts.json) :
    Stooq (mensuel, toute l'histoire, ajusté) puis Nasdaq (journalier, 10 ans, non ajusté)"""
    SQ = {"L": "uk", "DE": "de", "PA": "fr", "AS": "nl", "MI": "it", "MC": "es", "SW": "ch", "HE": "fi", "ST": "se", "OL": "no", "CO": "dk", "BR": "be"}
    fin_max = time.time() + 6 * 60
    ET = {"stooq": 0, "stooq_ok": 0}

    def mois_prec(mo):
        a, m = map(int, mo.split("-"))
        return "%04d-%02d" % (a - (m == 1), 12 if m == 1 else m - 1)

    def un(t_mois):
        t, mois = t_mois
        if time.time() > fin_max:
            return t, None
        voulus = set(mois) | {mois_prec(m) for m in mois}
        out = {}
        if not (ET["stooq"] >= 15 and ET["stooq_ok"] == 0):
            b, _, suf = t.partition(".")
            sym = (b.replace("-", ".") + "." + (SQ.get(suf) or "us" if not suf else SQ.get(suf, ""))).lower()
            if not sym.endswith("."):
                ET["stooq"] += 1
                try:
                    with urllib.request.urlopen(urllib.request.Request("https://stooq.com/q/d/l/?s=%s&i=m" % sym, headers=UA_WEB), timeout=15) as r:
                        txt = r.read().decode("utf-8", "replace")
                    for l in txt.splitlines()[1:]:
                        c = l.split(",")
                        if len(c) >= 5 and c[0][:7] in voulus:
                            out[c[0][:7]] = float(c[4])
                    if out:
                        ET["stooq_ok"] += 1
                        return t, {"src": "Stooq", "m": out}
                except Exception:
                    pass
        if "." not in t:
            recents = sorted(m for m in voulus if m >= (datetime.date.today() - datetime.timedelta(days=3640)).strftime("%Y-%m"))
            if recents:
                n = web("https://api.nasdaq.com/api/quote/%s/historical?assetclass=stocks&fromdate=%s-01&todate=%s&limit=9999" % (t.replace("-", "."), recents[0], datetime.date.today().isoformat()), 1, 20) or {}
                for row in (((n.get("data") or {}).get("tradesTable") or {}).get("rows") or []):
                    try:
                        m_, j_, a_ = row["date"].split("/")
                        k = "%s-%s" % (a_, m_)
                        if k in voulus and (k not in out or j_ > out[k][0]):
                            out[k] = (j_, float(row["close"].replace("$", "").replace(",", "")))
                    except Exception:
                        pass
                if out:
                    return t, {"src": "Nasdaq", "m": {k: v[1] for k, v in out.items()}}
        return t, None

    from concurrent.futures import ThreadPoolExecutor
    res = {}
    with ThreadPoolExecutor(4) as ex:
        for t, o in ex.map(un, sorted(demande.items())):
            if o:
                res[t] = o
    print("sauts : %d demandés, %d lus (Stooq %d sur %d essais)" % (len(demande), len(res), ET["stooq_ok"], ET["stooq"]), flush=True)
    return res


def lire_europe(lib):
    """{ticker: compte annuel} pour les fiches européennes : identifiant LEI (scripts/comptes/lei.json, sinon nom exact
    dans la liste des sociétés de filings.xbrl.org), dernier rapport annuel déposé, chiffres consolidés"""
    lei = json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "lei.json")))
    eu = {t: v for t, v in lib.items() if re.search(r"\.[A-Z]{1,3}$", t)}
    # liste des sociétés de filings.xbrl.org (LEI, nom) gardée dans le dépôt : la relire en entier prend plus de 10 min
    ent = {}
    for l, nm in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "esef_entites.json"))):
        ent.setdefault(norm(nm), l)
    out, st = {}, collections.Counter()

    def un(t_it):
        t, it = t_it
        l = lei.get(t) or ent.get(norm(it.get("nom")))
        if not l:
            return t, None, "sans_lei"
        ds = []
        for _ in range(3):     # le registre répond parfois une liste vide pour une société qui a des dépôts (Hermès, 23 déc.) : redemander
            ds = (web(f"{FX}/api/filings?filter[entity.identifier]={l}&page[size]=50", 2) or {}).get("data", [])
            if ds:
                break
            time.sleep(4)
        ds = sorted([d["attributes"] for d in ds if d["attributes"].get("json_url")], key=lambda a: (a.get("period_end") or "", a.get("date_added") or ""), reverse=True)
        p = PREC.get(t)
        if p and ds and p.get("json") == ds[0]["json_url"] and "annuel" in p:
            return t, p, "lu"          # même rapport qu'hier : pas de nouveau téléchargement
        for a in ds[:2]:
            j = web(FX + a["json_url"], 2)
            if not j:
                continue
            faits = []
            for f in (j.get("facts") or {}).values():
                d = f.get("dimensions", {})
                if set(d) - {"concept", "entity", "period", "unit", "language"} or not RX_EU.search(d.get("concept", "").split(":")[-1]):
                    continue
                faits.append([d.get("concept"), d.get("unit"), d.get("period", ""), f.get("value"), f.get("decimals")])
            R = eu_compte(faits)
            if R:
                R.update({"json": a["json_url"], "lei": l, "rapport": (FX + a["report_url"]) if a.get("report_url") else None, "depose": (a.get("date_added") or "")[:10], "pays": a.get("country")})
                return t, R, "lu"
        if p:
            return t, p, "garde"       # filings.xbrl.org n'a pas répondu : le compte annuel lu avant reste valable
        return t, None, "sans_rapport"

    from concurrent.futures import ThreadPoolExecutor
    with ThreadPoolExecutor(8) as ex:
        for i, (t, R, etat) in enumerate(ex.map(un, sorted(eu.items()))):
            st[etat] += 1
            if i % 40 == 0:
                print("  Europe", i, dict(st), flush=True)
            if R:
                out[t] = R
    print("Europe :", dict(st), flush=True)
    return out


def change():
    """taux BCE du jour (base euro), par frankfurter.app"""
    r = web("https://api.frankfurter.app/latest?from=EUR") or {}
    t = dict(r.get("rates") or {}); t["EUR"] = 1.0
    return {"date": r.get("date"), "taux": t}


def main():
    lib = relais("data/meta/libIndex.json", brut=True) or {}
    items = lib.get("items") or lib
    tickers = sorted(items.keys())
    print("fiches de la Bibliothèque :", len(tickers), flush=True)
    tick = json.loads(sec("https://www.sec.gov/files/company_tickers.json"))
    CIK = {v["ticker"].upper(): int(v["cik_str"]) for v in tick.values()}
    voulus = {}
    for t in tickers:
        c = CIK.get(t.replace(".", "-")) or CIK.get(t)
        if c and not re.search(r"\.[A-Z]{1,3}$", t):
            voulus.setdefault(c, []).append(t)
    print("avec numéro SEC :", sum(len(v) for v in voulus.values()), flush=True)
    t0 = time.time()
    tmp = "/tmp/companyfacts.zip"
    with sec("https://www.sec.gov/Archives/edgar/daily-index/xbrl/companyfacts.zip", flux=True) as r, open(tmp, "wb") as o:
        while True:
            b = r.read(1 << 22)
            if not b:
                break
            o.write(b)
    print("fichier groupé SEC : %.0f Mo en %.0f s" % (os.path.getsize(tmp) / 1e6, time.time() - t0), flush=True)
    out, stats = {}, collections.Counter()
    with zipfile.ZipFile(tmp) as z:
        noms = set(z.namelist())
        for cik, ts in voulus.items():
            n = "CIK%010d.json" % cik
            if n not in noms:
                stats["absent"] += len(ts)
                continue
            try:
                R = une_societe(json.loads(z.read(n)))
            except Exception as e:
                stats["erreur"] += len(ts)
                print("  erreur de lecture", type(e).__name__, flush=True)
                continue
            if not R:
                stats["sans_compte"] += len(ts)
                continue
            R["cik"] = cik
            for t in ts:
                out[t] = R
                stats["lu"] += 1
                for k, v in R["ctl"].items():
                    stats[k + ("_ok" if v[0] else "_non" if v[0] is False else "_nd")] += 1
    os.remove(tmp)
    for k in sorted(stats):
        print(" ", k, stats[k])
    try:   # comptes européens de la veille : un rapport déjà lu n'est pas retéléchargé
        PREC.update((relais("data/meta/officiel.json", brut=True) or {}).get("europe") or {})
    except SystemExit:
        pass
    europe = lire_europe(items)
    try:
        prix = cours(items)
    except Exception as e:
        print("cours : échec", type(e).__name__); prix = {}
    try:
        sa = sauts((relais("data/meta/sauts.json", brut=True) or {}).get("mois") or {})
    except Exception as e:
        print("sauts : échec", type(e).__name__); sa = {}
    doc = {"sauts": sa, "cours": prix, "europe": europe, "change": change(), "maj": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "source": "SEC EDGAR companyfacts",
           "n": len(out), "fiches": out}
    s = json.dumps(doc, ensure_ascii=False, separators=(",", ":"))
    print("taille : %.0f ko" % (len(s) / 1e3))
    ecrire("data/meta/officiel_essai.json" if ESSAI else "data/meta/officiel.json", s, "Comptes officiels : %d fiches lues à la SEC" % len(out))
    print("écrit")


if __name__ == "__main__":
    main()
