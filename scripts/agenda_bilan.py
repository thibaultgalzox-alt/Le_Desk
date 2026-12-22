"""Journal de l'Agenda (demande de tHIBS, 11 déc. 2026) : chaque jour, combien d'infos de l'Agenda ont reçu leur « Publié »
ou « Déposé », combien ont reçu l'analyse détaillée qu'elles devaient recevoir, et en combien de temps après leur parution.

Appelé par scripts/journal.py : toutes les heures pendant la veille (jour en cours, provisoire), puis au passage du matin
(7h00, avant le brief de 7h45) pour figer la veille et les jours non figés. Écrit data/meta/agenda_bilan.json (dépôt privé).

Une « info » = une carte de l'Agenda, comptée comme l'appli la montre :
  * chiffre macro ou banque centrale : toutes les lignes d'un même communiqué (même heure, même pays, même organisme) = 1 info ;
  * résultats au calendrier Nasdaq (cal:res) : le 8-K de résultats du même titre lui est rattaché (parution = heure EDGAR) ;
  * date limite d'un 10-Q, 10-K, 20-F (carte du brief) : le dépôt EDGAR du même titre lui est rattaché ;
  * tout autre dépôt EDGAR de type résultats ou dépôt réglementaire, et tout événement de société ou conférence = 1 info ;
  * annonce du brief de ce jour absente du journal = 1 info (« brief seul »).
Toutes comprises : 1/3, 2/3 et 3/3, watchlist ou non.

Heures : parution = heure de l'événement (heure EDGAR pour un dépôt) ; « Publié » reçu = première fois que le Desk a vu le
chiffre (donnees.publieVu posé par le veilleur, ou chiffreA de la carte du brief), ou heure où le veilleur a vu le dépôt EDGAR ;
analyse reçue = analyse.a (journal) ou resultat.majA (carte du brief). Une info sans heure précise n'entre pas dans les délais.
Doit recevoir une analyse (même règle que la vigie du serveur) : chiffre macro publié d'importance 2 ou 3 ; info de société
publiée d'un titre de la watchlist (résultats, carte du brief, tout dépôt SEC sauf la routine et les seules pièces jointes).
Chaque jour, « manques » liste une à une les infos privées de leur « Publié » ou de leur analyse due, avec la cause relevée,
et « enRetard » celles servies au-delà de 15 min (Publié) ou 30 min (analyse) après la parution.
Ce fichier ne lit que des données déjà rangées : aucune requête extérieure, aucune IA.
"""
import datetime, re

J_AG = ("chiffre_macro", "banque_centrale", "resultats", "depot_reglementaire", "evenement_societe", "conference")
FORME_RE = re.compile(r"\b(10-Q|10-K|20-F|40-F)\b", re.I)
P = "data/meta/agenda_bilan.json"
JOURS_GARDES = 120
SEUIL_PUB, SEUIL_AN = 15, 30    # minutes après la parution au-delà desquelles une info est notée en retard


def _t(x):
    try:
        return datetime.datetime.fromisoformat(str(x).replace("Z", "+00:00")).timestamp()
    except Exception:
        return None


def _tk(e):
    return ((e.get("tickers") or [None])[0]) or None


def _comm(e, wl):
    """22 déc. 2026 (IONQ, rubrique 3.02) : communiqué déposé à la SEC par un titre de la watchlist = dépôt comme les autres"""
    if e.get("type") == "communique" and str(e.get("id", "")).startswith("sec:") and _tk(e) in wl and not (e.get("donnees") or {}).get("routine"):
        return dict(e, type="depot_reglementaire")
    return e


def _depot_du(s):
    """dépôt SEC qui doit recevoir une analyse : même règle que jSocDue du serveur (tout sauf la routine et les seules pièces jointes)"""
    d = (s or {}).get("donnees") or {}
    if not s or d.get("routine"):
        return False
    r = d.get("rubriques") or []
    return not (str(d.get("forme", "")).upper().startswith("8-K") and r and all(x == "9.01" for x in r))


def _imp_macro(e):
    i = (e.get("donnees") or {}).get("importance")
    return 3 if (i or -1) >= 1 else 2 if i == 0 else 1


def _cle(e):
    return "|".join([e.get("quand", ""), (e.get("donnees") or {}).get("pays", ""), re.sub(r"^TradingView \(calendrier\),\s*", "", e.get("source", ""))])


def _stats(L):
    L = sorted(x for x in L if x is not None)
    if not L:
        return {"n": 0}
    q = lambda p: L[min(len(L) - 1, int(round(p * (len(L) - 1))))]
    return {"n": len(L), "moy": round(sum(L) / len(L), 1), "med": q(.5), "p90": q(.9), "max": L[-1], "somme": round(sum(L), 1)}


def bilan_jour(jour, evD, evD1, brief, wl, paris):
    """evD : événements du journal du jour ; evD1 : ceux du lendemain (dépôts EDGAR arrivés après minuit à Paris)"""
    wl = set(wl)
    jparis = lambda iso: datetime.datetime.fromtimestamp(_t(iso), paris)
    idx = {e.get("id"): e for e in evD}
    bj = {}       # jid -> carte du brief de ce jour
    bseuls = []
    if brief and str(brief.get("date", ""))[:10] == jour:
        for x in brief.get("semaine") or []:
            if str(x.get("date", ""))[:10] != jour:
                continue
            if x.get("jid"):
                bj[x["jid"]] = x
            elif not any((e.get("donnees") or {}).get("briefNom") == x.get("nom") for e in evD):
                bseuls.append(x)
    evD, evD1 = [_comm(e, wl) for e in evD], [_comm(e, wl) for e in evD1]
    A = [e for e in evD if e.get("type") in J_AG]
    sec = [e for e in A if str(e.get("id", "")).startswith("sec:")]
    sec += [e for e in evD1 if str(e.get("id", "")).startswith("sec:") and e.get("type") in J_AG and jparis(e["quand"]).hour < 6]
    pris = set()
    infos = []

    def an_de(e):
        a = e.get("analyse") or {}
        if a.get("ref") and not a.get("texte"):
            a = (idx.get(a["ref"]) or {}).get("analyse") or a
        return a

    # 1. macro : un communiqué = une info
    G = {}
    for e in A:
        if e["type"] in ("chiffre_macro", "banque_centrale"):
            G.setdefault(_cle(e), []).append(e)
    for k, L in G.items():
        infos.append({"fam": "macro", "parts": L, "base": L[0]})
    # 2. résultats au calendrier + 8-K rattaché ; date limite de dépôt + dépôt rattaché
    for e in A:
        i = str(e.get("id", ""))
        if e["type"] in ("chiffre_macro", "banque_centrale") or i.startswith("sec:"):
            continue
        att = None
        if i.startswith("cal:res:"):
            att = next((s for s in sec if s["type"] == "resultats" and _tk(s) == _tk(e) and s["id"] not in pris), None)
            fam = "resultats"
        elif e["type"] == "depot_reglementaire" and FORME_RE.search(e.get("titre", "")):
            f = FORME_RE.search(e["titre"]).group(1).upper()
            att = next((s for s in sec if _tk(s) == _tk(e) and str((s.get("donnees") or {}).get("forme", "")).upper().replace("/A", "") == f and s["id"] not in pris), None)
            fam = "depot"
        else:
            fam = "evenement" if e["type"] in ("evenement_societe", "conference") else "resultats" if e["type"] == "resultats" else "depot"
        if att:
            pris.add(att["id"])
        infos.append({"fam": fam, "parts": [e], "base": e, "sec": att})
    # 3. dépôts EDGAR seuls (ceux du jour)
    for s in A:
        if str(s.get("id", "")).startswith("sec:") and s["id"] not in pris:
            infos.append({"fam": "resultats" if s["type"] == "resultats" else "depot", "parts": [s], "base": s, "sec": s})
    # 4. annonces du brief absentes du journal
    for x in bseuls:
        at = None
        if re.match(r"^\d{1,2}:\d{2}$", str(x.get("heure") or "")):
            hh, mm = map(int, x["heure"].split(":"))
            at = datetime.datetime.fromisoformat(jour).replace(hour=hh, minute=mm, tzinfo=paris).astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
        ty = x.get("type") if x.get("type") in J_AG else "?"
        fam = "macro" if ty in ("chiffre_macro", "banque_centrale") or not re.search(r"watchlist", x.get("zone") or "", re.I) and ty == "?" else \
            "resultats" if ty == "resultats" else "evenement" if ty in ("evenement_societe", "conference") else "depot" if ty == "depot_reglementaire" else "autre"
        e = {"id": "brief-seul", "type": ty, "quand": at, "titre": x.get("nom", ""), "donnees": {"sansHeure": not at, "importance": x.get("importance")},
             "_brief": x}
        infos.append({"fam": fam, "parts": [e], "base": e, "briefSeul": True})

    maint = datetime.datetime.now(datetime.timezone.utc).timestamp()
    sortie = []
    for I in infos:
        b0, parts, s = I["base"], I["parts"], I.get("sec")
        d0 = b0.get("donnees") or {}
        tk = _tk(b0)
        bc = b0.get("_brief") or next((bj[p["id"]] for p in parts if p.get("id") in bj), None)
        br = (bc or {}).get("resultat") or d0.get("resultat") or {}
        if I["fam"] == "macro" and not I.get("briefSeul"):
            imp = max(_imp_macro(p) for p in parts)
        else:
            dd = (s or {}).get("donnees") or {}
            if tk and tk in wl:
                imp = 3 if (b0["type"] == "resultats" or dd.get("comptes") or d0.get("comptes") or FORME_RE.search(b0.get("titre", "")) and b0["type"] == "depot_reglementaire") else 2
            else:
                imp = 1
            if bc and bc.get("importance"):
                imp = max(imp, int(bc["importance"]))
            elif d0.get("importance") and b0["type"] in ("evenement_societe", "conference"):
                imp = max(imp, int(d0["importance"]))
        approx = bool(d0.get("sansHeure") or d0.get("heureApprox"))
        t0 = _t(s["quand"]) if s else (None if approx or not b0.get("quand") else _t(b0["quand"]))
        tq = _t(b0["quand"]) if b0.get("quand") else None
        # « Publié » ou « Déposé »
        tp = []
        if I["fam"] == "macro":
            pub = any((p.get("donnees") or {}).get("publie") not in (None, "") for p in parts) or bool(br.get("valeur") and not br.get("provisoire"))
            tp += [_t((p.get("donnees") or {}).get("publieVu")) for p in parts if (p.get("donnees") or {}).get("publieVu")]
        elif s:
            pub = True
            tp.append(_t(s.get("vu")))
        else:
            pub = bool(br.get("valeur") and not br.get("provisoire"))
        if br.get("valeur") and not br.get("provisoire") and (br.get("chiffreA") or br.get("majA")):
            tp.append(_t(br.get("chiffreA") or br.get("majA")))
        tp = [x for x in tp if x]
        tpub = min(tp) if pub and tp else None
        enCours = bool(br.get("valeur") and br.get("provisoire"))
        # analyse
        an, ta, etq, refus, essais = False, None, None, None, 0
        for p in parts + ([s] if s and s not in parts else []):
            a = an_de(p)
            if a.get("texte"):
                an = True; ta = _t(a.get("a")) if ta is None else min(ta, _t(a.get("a")) or ta); etq = etq or a.get("etiquette")
            elif a.get("refus") or a.get("vide"):
                refus = refus or str(a.get("refus") or "rien à lire")[:140]; essais = max(essais, a.get("essais") or 1)
        if br.get("lecture") and (br.get("par") == "ia" or not br.get("provisoire")) and not an:
            an = True; ta = _t(br.get("majA")); etq = "carte du brief (" + str(br.get("par") or "?") + ")"
        dd = (s or {}).get("donnees") or {}
        if I["fam"] == "macro":
            doit = pub and imp >= 2
        else:
            doit = pub and bool(tk and tk in wl) and (b0["type"] == "resultats" or _depot_du(s) or bool(d0.get("comptes")) or bool(bc) or b0["type"] in ("evenement_societe", "conference"))
        passe = tq is not None and tq < maint
        dpub = round(max(0, tpub - t0) / 60, 1) if tpub and t0 else None
        dan = round(max(0, ta - t0) / 60, 1) if an and ta and t0 else None
        surpr = None
        if I["fam"] == "macro":
            p = max(parts, key=lambda x: (x.get("donnees") or {}).get("importance") if isinstance((x.get("donnees") or {}).get("importance"), int) else -9)
            y = p.get("donnees") or {}
            if isinstance(y.get("publie"), (int, float)) and isinstance(y.get("attendu"), (int, float)):
                surpr = "conforme" if abs(y["publie"] - y["attendu"]) <= max(1e-9, abs(y["attendu"]) * 1e-4) else "haut" if y["publie"] > y["attendu"] else "bas"
            elif pub:
                surpr = "sans attendu"
        # ce qui a manqué, et pourquoi (demande de tHIBS, 12 déc. 2026 : « c'est ça qui nous fera améliorer le modèle »)
        manque = []
        if passe and not pub:
            if enCours:
                why = "carte encore « En cours » (résultat provisoire du serveur, jamais passé en définitif)"
            elif I["fam"] == "macro":
                why = "aucun chiffre publié reçu des deux calendriers, TradingView et MQL5 (" + str(len(parts)) + " ligne(s), " + \
                      ("prévision connue" if any((p.get("donnees") or {}).get("attendu") is not None for p in parts) else "sans prévision") + ")" + \
                      (" ; carte du brief sans résultat" if bc else "")
            elif str(b0.get("id", "")).startswith("cal:res:"):
                why = ("société hors SEC : aucune source de résultats en continu" if tk and "." in tk else "aucun 8-K de résultats (rubrique 2.02) trouvé sur EDGAR ce jour") + \
                      (" ; carte du brief sans résultat" if bc else " ; pas de carte dans le brief")
            elif b0["type"] == "depot_reglementaire" and FORME_RE.search(b0.get("titre", "")):
                why = "aucun dépôt " + FORME_RE.search(b0["titre"]).group(1).upper() + " repéré sur EDGAR (ni le jour dit, ni avant 6h le lendemain)"
            else:
                why = "aucun résultat écrit par le serveur sur la carte" + (" (heure non précisée)" if approx else "")
            manque.append({"quoi": "Publié", "pourquoi": why})
        if doit and not an:
            manque.append({"quoi": "analyse", "pourquoi": refus or "aucun essai d'analyse enregistré", "essais": essais})
        retard = []
        if dpub is not None and dpub > SEUIL_PUB:
            retard.append("Publié reçu " + str(round(dpub)) + " min après la parution")
        if doit and dan is not None and dan > SEUIL_AN:
            retard.append("analyse reçue " + str(round(dan)) + " min après la parution")
        sortie.append({"titre": (I["parts"][0].get("titre") or "")[:120], "quand": (s or b0).get("quand"), "source": b0.get("source"),
                       "lien": (s or {}).get("lien") or b0.get("lien"), "tk": tk, "manque": manque, "retard": retard, "id": b0.get("id"), "fam": I["fam"], "imp": imp, "wl": bool(tk and tk in wl),
                       "passe": passe, "approx": approx, "pub": pub, "enCours": enCours, "dpub": dpub, "doit": doit, "an": an, "dan": dan,
                       "etq": etq, "refus": refus if not an else None, "essais": essais, "surprise": surpr, "briefSeul": bool(I.get("briefSeul")),
                       "lignes": len(parts)})
    return resume(jour, sortie, bool(bj or bseuls or (brief and str(brief.get("date", ""))[:10] == jour)))


def _compte(L):
    return {"total": len(L), "publies": sum(x["pub"] for x in L), "doivent": sum(x["doit"] for x in L),
            "analysees": sum(x["doit"] and x["an"] for x in L), "bonus": sum(x["an"] and not x["doit"] for x in L)}


def resume(jour, S, brief_lu):
    passees = [x for x in S if x["passe"] or x["pub"]]
    R = {"jour": jour, "briefLu": brief_lu, **_compte(S)}
    R["passees"] = len(passees)
    R["tauxPublie"] = round(100 * R["publies"] / R["total"], 1) if R["total"] else None
    R["tauxPublieParmiPassees"] = round(100 * R["publies"] / len(passees), 1) if passees else None
    R["tauxAnalyse"] = round(100 * R["analysees"] / R["total"], 1) if R["total"] else None
    R["tauxAnalyseParmiDues"] = round(100 * R["analysees"] / R["doivent"], 1) if R["doivent"] else None
    R["delaiPublieMin"] = _stats([x["dpub"] for x in S])
    R["delaiAnalyseMin"] = _stats([x["dan"] for x in S if x["doit"]])
    R["delaiAnalyseToutesMin"] = _stats([x["dan"] for x in S])
    R["parImportance"] = {str(i): dict(_compte([x for x in S if x["imp"] == i]), delaiPublieMin=_stats([x["dpub"] for x in S if x["imp"] == i]),
                                       delaiAnalyseMin=_stats([x["dan"] for x in S if x["imp"] == i])) for i in (1, 2, 3)}
    R["parFamille"] = {f: dict(_compte([x for x in S if x["fam"] == f]), delaiPublieMin=_stats([x["dpub"] for x in S if x["fam"] == f]),
                               delaiAnalyseMin=_stats([x["dan"] for x in S if x["fam"] == f])) for f in sorted({x["fam"] for x in S})}
    R["watchlist"] = _compte([x for x in S if x["wl"]])
    et = {}
    for x in S:
        if x["an"]:
            et[x["etq"] or "?"] = et.get(x["etq"] or "?", 0) + 1
    R["analysesPar"] = et
    R["surprisesMacro"] = {k: sum(1 for x in S if x["surprise"] == k) for k in ("haut", "bas", "conforme", "sans attendu")}
    R["sansHeure"] = sum(x["approx"] for x in S)
    R["briefSeul"] = sum(x["briefSeul"] for x in S)
    R["enCours"] = sum(x["enCours"] for x in S)
    court = lambda x, k: {"titre": x["titre"], "imp": x["imp"], k: x[k]}
    R["passeesSansPublie"] = [{"titre": x["titre"], "imp": x["imp"], "fam": x["fam"]} for x in sorted(S, key=lambda x: -x["imp"]) if x["passe"] and not x["pub"]][:15]
    R["duesSansAnalyse"] = [{"titre": x["titre"], "imp": x["imp"], "raison": x["refus"] or "aucun essai", "essais": x["essais"]} for x in S if x["doit"] and not x["an"]][:15]
    R["refus"] = sum(1 for x in S if x["refus"])
    # fiche précise de chaque info à qui il a manqué ce qu'elle devait recevoir (aucune limite de nombre), puis celles en retard
    fiche = lambda x: {k: x[k] for k in ("titre", "id", "tk", "fam", "imp", "wl", "quand", "source", "lien", "manque", "retard", "dpub", "dan", "etq", "lignes") if x.get(k) not in (None, [], "")}
    R["manques"] = [fiche(x) for x in sorted(S, key=lambda x: (-x["imp"], x.get("quand") or "")) if x["manque"]]
    R["enRetard"] = [fiche(x) for x in sorted(S, key=lambda x: (-x["imp"], x.get("quand") or "")) if x["retard"] and not x["manque"]]
    R["seuilsRetardMin"] = {"publie": SEUIL_PUB, "analyse": SEUIL_AN}
    R["plusLentsPublie"] = [court(x, "dpub") for x in sorted([x for x in S if x["dpub"] is not None], key=lambda x: -x["dpub"])[:5]]
    R["plusLentsAnalyse"] = [court(x, "dan") for x in sorted([x for x in S if x["dan"] is not None], key=lambda x: -x["dan"])[:5]]
    R["infos"] = S
    return R


def cumul(jours):
    C = {"jours": 0, "total": 0, "publies": 0, "passees": 0, "doivent": 0, "analysees": 0, "bonus": 0, "refus": 0,
         "pubN": 0, "pubSomme": 0.0, "anN": 0, "anSomme": 0.0, "parImportance": {}}
    for j in jours.values():
        C["jours"] += 1
        for k in ("total", "publies", "passees", "doivent", "analysees", "bonus", "refus"):
            C[k] += j.get(k) or 0
        C["pubN"] += j["delaiPublieMin"].get("n", 0); C["pubSomme"] += j["delaiPublieMin"].get("somme", 0)
        C["anN"] += j["delaiAnalyseMin"].get("n", 0); C["anSomme"] += j["delaiAnalyseMin"].get("somme", 0)
        for i, v in (j.get("parImportance") or {}).items():
            c = C["parImportance"].setdefault(i, {"total": 0, "publies": 0, "doivent": 0, "analysees": 0})
            for k in c:
                c[k] += v.get(k) or 0
    C["tauxPublie"] = round(100 * C["publies"] / C["total"], 1) if C["total"] else None
    C["tauxAnalyseParmiDues"] = round(100 * C["analysees"] / C["doivent"], 1) if C["doivent"] else None
    C["delaiPublieMoyMin"] = round(C["pubSomme"] / C["pubN"], 1) if C["pubN"] else None
    C["delaiAnalyseMoyMin"] = round(C["anSomme"] / C["anN"], 1) if C["anN"] else None
    C["pubSomme"], C["anSomme"] = round(C["pubSomme"], 1), round(C["anSomme"], 1)
    return C


def tourner(lire, ecrire, wl, maintenant, paris, matin, essai=False):
    """jour en cours (provisoire) ; au matin : la veille et les jours non figés sont figés (brief encore celui de la veille)"""
    B, _ = lire(P)
    B = B or {"debut": "2026-12-11", "jours": {}}
    brief, _ = lire("data/briefs/latest.json")
    auj = maintenant.astimezone(paris).strftime("%Y-%m-%d")
    a_faire = [auj]
    if matin:
        d = datetime.date.fromisoformat(auj)
        for k in range(1, 8):
            j = (d - datetime.timedelta(days=k)).isoformat()
            if j < B["debut"]:
                break
            if not (B["jours"].get(j) or {}).get("fige"):
                a_faire.append(j)
    cache = {}
    def jr(j):
        if j not in cache:
            J, _ = lire("data/journal/" + j + ".json")
            cache[j] = (J or {}).get("evenements") or []
        return cache[j]
    faits = {}
    for j in a_faire:
        lend = (datetime.date.fromisoformat(j) + datetime.timedelta(days=1)).isoformat()
        r = bilan_jour(j, jr(j), jr(lend) if j < auj else [], brief, wl, paris)
        anc = B["jours"].get(j) or {}
        if not r["briefLu"] and anc.get("briefLu"):
            # le brief de ce jour a été remplacé : on garde les infos venues du brief déjà comptées
            r["note"] = "brief du jour déjà remplacé : chiffres du brief repris du dernier calcul"
            r = anc if r["total"] <= anc.get("total", 0) else r
        r["fige"] = j < auj
        r["calcule"] = maintenant.strftime("%Y-%m-%dT%H:%M:%SZ")
        faits[j] = r

    def fusion(v):
        V = v or {"debut": B["debut"], "jours": {}}
        V["jours"].update(faits)
        V["jours"] = dict(sorted(V["jours"].items())[-JOURS_GARDES:])
        V["cumul"] = cumul({k: x for k, x in V["jours"].items() if x.get("fige")})
        V["maj"] = maintenant.strftime("%Y-%m-%dT%H:%M:%SZ")
        V["regles"] = __doc__.strip().split("\n\n", 1)[1]
        return V
    if not essai:
        ecrire(P, fusion, "Journal de l'Agenda : " + ", ".join(sorted(faits)))
    return {j: {"total": r["total"], "publies": r["publies"], "doivent": r["doivent"], "analysees": r["analysees"]} for j, r in faits.items()}
