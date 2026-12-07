"""Tri des contrôles SEC en désaccord, d'après l'extrait des comptes officiels (sortie_us.json).
Usage : python3 classer_us.py sortie_us.json chemin/le_desk_data [--ecrire]
Règle (choix de tHIBS, 7 déc. 2026) : le compte officiel fait foi. Un contrôle dont la valeur de la fiche est
retrouvée telle quelle dans les comptes déposés à la SEC, sur la bonne ligne (la ligne totale que la société publie),
passe en « définition différente » : les autres sources retraitent le chiffre (autre ligne, autre période, autre calcul).
Si la fiche a pris une ligne partielle alors que la ligne totale existe, ou si la valeur est introuvable, rien ne change."""
import json, sys, os, re, datetime, collections

D = lambda s: datetime.date.fromisoformat(s)
# lignes par ordre de priorité : la première trouvée pour la période est « la ligne totale » de la société
REV = ["Revenues", "RevenuesNetOfInterestExpense", "RevenueFromContractWithCustomerIncludingAssessedTax",
       "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet", "RegulatedAndUnregulatedOperatingRevenue",
       "ElectricUtilityRevenue", "Revenue", "RevenueFromContractsWithCustomers"]
NI = ["NetIncomeLoss", "ProfitLossAttributableToOwnersOfParent", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic",
      "NetIncomeLossAvailableToCommonStockholdersDiluted", "IncomeLossFromContinuingOperations"]
EPS = ["EarningsPerShareDiluted", "DilutedEarningsLossPerShare", "EarningsPerShareBasicAndDiluted", "EarningsPerShareBasic", "BasicEarningsLossPerShare",
       "IncomeLossFromContinuingOperationsPerDilutedShare", "IncomeLossFromContinuingOperationsPerBasicShare"]
LIB = {"Revenues": "chiffre d'affaires total", "RevenuesNetOfInterestExpense": "revenus nets des intérêts versés",
       "RevenueFromContractWithCustomerExcludingAssessedTax": "ventes aux clients hors taxes refacturées",
       "RevenueFromContractWithCustomerIncludingAssessedTax": "ventes aux clients taxes comprises",
       "NetIncomeLoss": "résultat net part du groupe", "ProfitLoss": "résultat net y compris minoritaires",
       "NetIncomeLossAvailableToCommonStockholdersBasic": "résultat revenant aux actionnaires ordinaires",
       "IncomeLossFromContinuingOperations": "résultat des activités poursuivies",
       "EarningsPerShareDiluted": "BPA dilué", "EarningsPerShareBasic": "BPA de base",
       "IncomeLossFromContinuingOperationsPerDilutedShare": "BPA dilué des activités poursuivies",
       "InterestAndDividendIncomeOperating": "intérêts et dividendes reçus", "NoninterestIncome": "revenus hors intérêts",
       "InterestIncomeExpenseNet": "marge d'intérêts", "BRUT_BANQUE": "revenu brut bancaire (intérêts reçus + autres revenus)",
       "NET_BANQUE": "produit net bancaire (marge d'intérêts + autres revenus)", "NI_SUR_ACTIONS": "résultat net / nombre moyen d'actions"}
lib = lambda c: LIB.get(c, c)

def series(faits):
    """{concept: {fin: valeur trimestrielle}} avec T4 = année - 3 trimestres, même ligne ; {concept: {fin: annuel}}"""
    q, a = collections.defaultdict(dict), collections.defaultdict(dict)
    best = {}
    for nom, unit, st, en, val, form, filed, frame in faits:
        d = (D(en) - D(st)).days
        k = "q" if 80 <= d <= 100 else "a" if 350 <= d <= 380 else None
        if not k: continue
        if unit not in ("USD", "USD/shares", "shares") and not re.fullmatch(r"[A-Z]{3}(/shares)?", unit): continue
        key = (k, nom, en)
        if key not in best or (filed or "") > best[key][1]:
            best[key] = (val, filed or "")
    for (k, nom, en), (val, _) in best.items():
        (q if k == "q" else a)[nom][en] = val
    for nom in list(a):
        for en, v in a[nom].items():
            if en in q[nom]: continue
            prev = [k for k in q[nom] if 0 < (D(en) - D(k)).days < 300]
            if len(prev) == 3:
                q[nom][en] = v - sum(q[nom][k] for k in prev)
    # lignes bancaires reconstituées
    for nom, A, B in (("BRUT_BANQUE", "InterestAndDividendIncomeOperating", "NoninterestIncome"),
                      ("NET_BANQUE", "InterestIncomeExpenseNet", "NoninterestIncome")):
        for en in set(q.get(A, {})) & set(q.get(B, {})):
            q[nom][en] = q[A][en] + q[B][en]
    return q

def proche(a, b, tol):
    return a is not None and b is not None and abs(a - b) <= tol * max(abs(a), abs(b), 1e-9) / 100

def cand(q, lignes, fins, extra=()):
    out = {}
    for c in list(lignes) + list(extra):
        s = q.get(c, {})
        if all(f in s for f in fins):
            out[c] = sum(s[f] for f in fins)
    return out

def fins_trimestres(L, n=4, cle="ca"):
    f = [x["fe"] for x in L.get("fQ", []) if x.get(cle) is not None]
    return f[-n:]

def classe(t, L, X):
    q = series(X["faits"])
    res = []
    secteur = ((L.get("profil") or {}).get("secteur") or "")
    for c in L["verif"]["checks"]:
        if not (c.get("ok") is False or c.get("niveau") in ("ecart", "ko")): continue
        if not (c.get("s1") or "").startswith("SEC"): continue
        nom, v1 = c["nom"], c.get("v1")
        m = re.match(r"CA trimestre clos le (\d{4}-\d\d-\d\d)", nom)
        if m:
            fins, lignes, extra, tol = [m.group(1)], REV, ["BRUT_BANQUE", "NET_BANQUE", "InterestAndDividendIncomeOperating", "NoninterestIncome"], 0.05
        elif nom.startswith("Chiffre d'affaires 12 mois"):
            fins, lignes, extra, tol = fins_trimestres(L, 4, "ca"), REV, ["BRUT_BANQUE", "NET_BANQUE"], 0.05
        elif nom.startswith("Résultat net 12 mois"):
            fins, lignes, extra, tol = fins_trimestres(L, 4, "rn"), NI, [], 0.05
        elif nom.startswith("Bénéfice par action 12 mois"):
            fins = [e[0] for e in L.get("epsQ", [])][-4:]
            lignes, extra, tol = EPS, [], 0.7
        else:
            continue
        C = cand(q, lignes, fins, extra)
        if nom.startswith("Bénéfice"):
            ni = cand(q, ["NetIncomeLoss"], fins); sh = q.get("WeightedAverageNumberOfDilutedSharesOutstanding", {})
            if ni and fins and fins[-1] in sh and sh[fins[-1]]:
                C["NI_SUR_ACTIONS"] = ni["NetIncomeLoss"] / sh[fins[-1]]
        principale = next((l for l in lignes if l in C), None)
        trouve = [k for k, v in C.items() if proche(v, v1, tol if not nom.startswith("Bénéfice") else 0) or (nom.startswith("Bénéfice") and v is not None and v1 is not None and abs(v - v1) <= 0.025)]
        autres = [s for s in (c.get("vote") or {}).get("sources", [])[1:] if s.get("v") is not None]
        if not autres and c.get("v2") is not None: autres = [{"s": c.get("s2"), "v": c["v2"]}]
        expl = []
        for s in autres:
            lig = [k for k, v in C.items() if k not in trouve and proche(v, s["v"], 1.0)]
            mf = re.search(r"12 mois au (\d{4}-\d\d-\d\d)", s["s"] or "")
            if lig: expl.append(f"{s['s']} retient une autre ligne du compte officiel : {lib(lig[0])}")
            elif mf and fins and mf.group(1) != fins[-1]: expl.append(f"{s['s']} couvre une autre période (12 mois au {mf.group(1)}, la fiche au {fins[-1]})")
        PUB = [k for k in C if k in lignes]          # lignes publiées telles quelles (pas de reconstitution)
        accord = collections.Counter()
        for s in autres:
            mf = re.search(r"12 mois au (\d{4}-\d\d-\d\d)", s["s"] or "")
            if mf and fins and mf.group(1) != fins[-1]:
                continue                               # autre période : ne départage pas
            for k in PUB:
                if proche(C[k], s["v"], 1.0): accord[k] += 1
        meilleure = max(accord, key=lambda k: (accord[k], -lignes.index(k))) if accord else None
        if not fins or not C:
            verdict = "introuvable"
        elif not trouve:
            verdict = "non_retrouve"
        elif principale and principale not in trouve and not proche(C[principale], v1, 0.05):
            verdict = "ligne_partielle"
        else:
            verdict = "definition"
        # fiche hors compte, ou au moins deux autres sources d'accord sur une autre ligne publiée : la fiche a pris la mauvaise ligne
        if meilleure and meilleure not in trouve and not nom.startswith("Bénéfice") and (verdict != "definition" or accord[meilleure] >= 2):
            verdict = "corrige"
        # garde-fou (contrôle du 7 déc.) : la ligne retenue n'est crédible que si elle reste dans la fourchette des autres sources
        # (15 % autour) ; sinon c'est une ligne partielle ou un fait mal étiqueté (chiffre nul, commissions seules d'une banque...)
        vals = [s["v"] for s in autres if s.get("v") is not None]
        if verdict == "definition":
            lo, hi = (min(vals), max(vals)) if vals else (None, None)
            if not vals or not v1 or (v1 > 0 and not (lo * 0.85 <= v1 <= hi * 1.15)) or (v1 < 0 and not (lo * 1.15 <= v1 <= hi * 0.85)):
                verdict = "hors_fourchette"
        if verdict == "definition" and not expl:
            vals = [s["v"] for s in autres]
            if len(vals) >= 2 and max(vals) > 0 and (max(vals) - min(vals)) / abs(max(vals)) * 100 > 2:
                expl.append("les autres sources ne concordent pas entre elles")
            elif secteur in ("Financial Services", "Utilities", "Real Estate"):
                expl.append("définition propre au secteur (" + {"Financial Services": "banque, assurance", "Utilities": "service public", "Real Estate": "immobilier"}[secteur] + ")")
            else:
                expl.append("les autres sources retraitent le chiffre publié")
        res.append({"nom": nom, "v1": v1, "verdict": verdict, "corrigeLigne": meilleure if verdict == "corrige" else None, "corrigeV": C.get(meilleure) if verdict == "corrige" else None, "accord": accord.get(meilleure, 0), "ligne": trouve[:2], "principale": principale,
                    "principaleV": C.get(principale), "fins": fins, "expl": expl, "autres": [(s["s"], s["v"]) for s in autres]})
    return res

if __name__ == "__main__" and sys.argv[0].endswith("classer_us.py"):
    X = json.load(open(sys.argv[1])); repo = sys.argv[2]
    out = {}
    for t, x in X.items():
        if "faits" not in x: out[t] = [{"verdict": "pas_de_compte", "erreur": x.get("erreur")}]; continue
        L = json.load(open(os.path.join(repo, "data", "lib", t + ".json"), encoding="utf-8"))
        out[t] = classe(t, L, x)
    json.dump(out, open("/home/user/work/classe_us.json", "w"), ensure_ascii=False, indent=1)
    cnt = collections.Counter(r["verdict"] for v in out.values() for r in v)
    print(cnt)
