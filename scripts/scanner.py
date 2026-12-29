#!/usr/bin/env python3
"""Scanner du soir du Desk (chantier 5 de la feuille de route).

Lit le dépôt de données (le_desk_data) et écrit data/meta/scanner.json :
les 3 à 5 titres où se croisent au moins deux familles de signaux parmi
  1. radar fondamental (signaux de la fiche : meta/libIndex.json),
  2. signal technique (charts/T.json : RSI 14, moyenne 50 jours, moyenne 40 semaines, plus haut 3 mois, volume),
  3. événement proche (résultats dans les 14 jours : lib/T.json cons.next.d, cache/cal2.json),
  4. veille événements (meta/veille.json, écrite chaque soir par le serveur Cloudflare) : réaction aux résultats confirmée
     (dérive post-résultats), achats d'initiés groupés, dépêches inhabituellement nombreuses ou nettement orientées.
Depuis le 29 déc. 2026, scripts/danger.py passe avant : cours du jour de toute la Bibliothèque (dossier _cours) et risque de chute à 2 semaines
(meta/danger.json). Le cinquième des titres le plus dangereux et ceux qui s'échangent à peine sont écartés de la liste, et montrés à part.
C'est la seule partie qui a tenu au test à l'aveugle (scripts/scanner_test/RESULTATS.md) : elle évite des chutes, elle ne prédit pas de gain.
Aucun conseil : le scanner montre où regarder, la raison en une ligne, et rien d'autre.

Usage : python3 scripts/scanner.py CHEMIN/le_desk_data [AAAA-MM-JJ]
Sans appel réseau, sans clé. Calcul déterministe, relançable autant de fois que voulu.
"""
import json, os, re, sys, glob, datetime

MOIS = ["janv.", "févr.", "mars", "avr.", "mai", "juin", "juil.", "août", "sept.", "oct.", "nov.", "déc."]


def lire(p, defaut=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return defaut


def jour_fr(d):
    y, m, j = map(int, d.split("-"))
    return f"{j} {MOIS[m - 1]}"


def rsi14(c):
    if len(c) < 15:
        return None
    g = p = 0.0
    for i in range(1, 15):
        x = c[i] - c[i - 1]
        g += max(x, 0); p += max(-x, 0)
    g /= 14; p /= 14
    for i in range(15, len(c)):
        x = c[i] - c[i - 1]
        g = (g * 13 + max(x, 0)) / 14; p = (p * 13 + max(-x, 0)) / 14
    return 100.0 if p == 0 else 100 - 100 / (1 + g / p)


def mm(c, n, fin=None):
    s = c[:fin] if fin else c
    return sum(s[-n:]) / n if len(s) >= n else None


def graphe(data, t):
    """Cours d'un titre : le plus frais entre le graphique gardé (data/charts) et le téléchargement du matin (_cours, scripts/danger.py)"""
    a = lire(os.path.join(data, f"charts/{t}.json"), {}) or {}
    b = lire(os.path.join(data, "..", "_cours", f"{t}.json"), {}) or {}
    der = lambda x: (x.get("d") or [[""]])[-1][0]
    return b if der(b) > der(a) or (b and der(b) == der(a) and len(b["d"]) > len(a["d"])) else a


def technique(ch):
    """Signaux techniques à partir des cours journaliers (environ 100 séances) et hebdomadaires (3 ans)."""
    out = []
    d = [r for r in (ch.get("d") or []) if r and r[4] is not None]
    if len(d) < 30:
        return out, {}
    c = [r[4] for r in d]
    v = [r[5] or 0 for r in d]
    info = {"c": c[-1], "d": d[-1][0]}
    r = rsi14(c)
    if r is not None:
        info["rsi"] = round(r)
        if r <= 32:
            out.append(("rsi_bas", f"RSI à {round(r)} : fortes baisses récentes, zone dite de survente", 2))
        elif r >= 72:
            out.append(("rsi_haut", f"RSI à {round(r)} : fortes hausses récentes, zone dite de surachat", 1))
    # croisement de la moyenne 50 jours dans les 3 dernières séances
    for k in range(1, 4):
        a, b = mm(c, 50, len(c) - k + 1), mm(c, 50, len(c) - k)
        if a is None or b is None:
            break
        hier, auj = c[-k - 1], c[-k]
        if hier < b and auj > a:
            out.append(("mm50_up", "repasse au-dessus de sa moyenne 50 jours", 2)); break
        if hier > b and auj < a:
            out.append(("mm50_down", "passe sous sa moyenne 50 jours", 1)); break
    if mm(c, 50):
        info["e50"] = round((c[-1] / mm(c, 50) - 1) * 100, 1)
    # moyenne 40 semaines (proche de la moyenne 200 jours) : croisement sur les 2 dernières semaines
    w = [x[1] for x in (ch.get("w") or []) if x and x[1] is not None]
    if len(w) >= 42:
        m40 = sum(w[-40:]) / 40
        info["e200"] = round((c[-1] / m40 - 1) * 100, 1)
        avant = w[-3]
        m40a = sum(w[-42:-2]) / 40
        if avant < m40a and c[-1] > m40:
            out.append(("mm200_up", "repasse au-dessus de sa moyenne longue (200 jours)", 3))
        elif avant > m40a and c[-1] < m40:
            out.append(("mm200_down", "passe sous sa moyenne longue (200 jours)", 1))
    # plus haut de 3 mois franchi lors des 2 dernières séances
    if len(c) >= 65 and max(c[-2:]) > max(c[-65:-2]):
        out.append(("haut3m", "au plus haut depuis 3 mois", 2))
    # volume inhabituel (séance complète seulement : on écarte la dernière si elle est très faible)
    if len(v) > 22:
        moy = sum(v[-22:-2]) / 20
        if moy and max(v[-2:]) >= 2 * moy:
            out.append(("volume", f"volume {max(v[-2:]) / moy:.1f} fois la normale".replace(".", ","), 1))
    return out, info


def fr1(x):
    return f"{x:+.1f}".replace(".", ",")


def veille_signaux(V, t, auj):
    """Signaux de la veille événements pour un titre : liste de (id, texte, poids)."""
    out = []
    R = (V.get("res") or {}).get(t) or {}
    px = R.get("px") or {}
    if px.get("sig") and (px.get("seances") or 99) <= 40 and px.get("au") and px["au"] >= (datetime.date.fromisoformat(auj) - datetime.timedelta(days=5)).isoformat():
        out.append(("pead_up" if px["sig"] > 0 else "pead_down",
                    f"résultats du {jour_fr(R['d'])} : surprise de {fr1(R['sp'])} % et réaction de {fr1(px['reaX'])} points contre QQQ ; "
                    f"depuis : {fr1(px['deriveX'])} points en {px['seances']} séances", 1))   # poids 3 jusqu'au 29 déc. 2026 : la dérive après résultats a échoué à tous les tests du projet
    I = (V.get("ins") or {}).get(t) or {}
    if (I.get("acheteurs30") or 0) >= 2 or (I.get("vAch30") or 0) >= 250000:
        v = I["vAch30"]
        vt = f"{v / 1e6:.1f} M$".replace(".", ",") if v >= 1e6 else f"{round(v / 1000)} k$"
        out.append(("inities", f"achats d'initiés sur le marché : {I['acheteurs30']} personne{'s' if I['acheteurs30'] > 1 else ''} pour {vt} en 30 jours", 3))
    N = (V.get("news") or {}).get(t) or {}
    if N.get("maj") == auj:
        if N.get("moy") and N.get("n", 0) >= 5 and N["n"] >= 2 * N["moy"]:
            out.append(("news_att", f"{N['n']} dépêches dans la journée, {N['n'] / N['moy']:.1f} fois plus que d'habitude".replace(".", ","), 1))
        if N.get("ia") and N.get("ton") is not None and abs(N["ton"]) >= 1:
            out.append(("news_pos" if N["ton"] > 0 else "news_neg", "dépêches du jour " + ("nettement favorables" if N["ton"] > 0 else "nettement défavorables"), 1))
    return out


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else "."
    data = os.path.join(base, "data")
    auj = sys.argv[2] if len(sys.argv) > 2 else datetime.date.today().isoformat()
    lim = (datetime.date.fromisoformat(auj) + datetime.timedelta(days=14)).isoformat()
    idx = (lire(os.path.join(data, "meta/libIndex.json"), {}) or {}).get("items", {})
    cal = {r["s"]: r for r in (lire(os.path.join(data, "cache/cal2.json"), {}) or {}).get("rows", []) if r.get("s")}
    wl = lire(os.path.join(data, "watchlist/main.json"), {}) or {}
    V = lire(os.path.join(data, "meta/veille.json"), {}) or {}
    DG = lire(os.path.join(data, "meta/danger.json"), {}) or {}
    # un danger de plus de 5 jours ne vaut plus rien : le scanner repasse alors sans tri, et le dit
    dg = DG.get("items") or {} if (DG.get("au") or "") >= (datetime.date.fromisoformat(auj) - datetime.timedelta(days=5)).isoformat() else {}
    hors = (DG.get("hors") or {}) if dg else {}   # titres européens : aucun niveau de risque, le test n'a pas atteint la barre
    noms = {i["t"]: i.get("n") for s in wl.get("sections", []) for i in s.get("items", [])}
    titres = sorted(set(idx) | {os.path.basename(p)[:-5] for p in glob.glob(os.path.join(data, "charts/*.json"))}
                    | set(V.get("ins") or {}) | {t for t, r in (V.get("res") or {}).items() if (r.get("px") or {}).get("sig")})
    res, vus = [], 0
    for t in titres:
        fiche = idx.get(t) or {}
        fam, raisons, pts = [], [], 0
        # 1. radar fondamental
        # 15 déc. 2026 (fondations) : signaux fondamentaux seulement sur une fiche fiable (vert honnête) d'une société,
        # jamais sur des chiffres non recoupés, incomplets ou périmés, ni sur un fonds ou un titre de dette
        fiable = fiche.get("fiable") if "fiable" in fiche else (fiche.get("verif") or {}).get("statut") == "vert"
        sig = (fiche.get("signaux") or []) if fiable and fiche.get("type") not in ("etf", "fonds_ferme", "fiducie", "dette") else []
        if sig:
            fam.append("fond"); pts += len(sig) * 2
            raisons.append(sig[0]["titre"][0].lower() + sig[0]["titre"][1:] + (f" (+{len(sig) - 1} autre{'s' if len(sig) > 2 else ''})" if len(sig) > 1 else ""))
        # 2. technique
        ch = graphe(data, t)
        tech, info = technique(ch)
        if ch:
            vus += 1
        if tech:
            fam.append("tech"); pts += sum(x[2] for x in tech)
            raisons.append(", ".join(x[1] for x in tech[:2]))
        # 3. événement proche
        lib = lire(os.path.join(data, f"lib/{t}.json"), {}) or {}
        nd = ((lib.get("cons") or {}).get("next") or {}).get("d") or (cal.get(t) or {}).get("d")
        if nd and auj <= nd <= lim:
            fam.append("even"); pts += 2
            raisons.append("résultats le " + jour_fr(nd))
        # 4. veille événements
        vs = veille_signaux(V, t, auj)
        if vs:
            fam.append("veille"); pts += sum(x[2] for x in vs)
            raisons.append(", ".join(x[1] for x in vs[:2]))
        if len(fam) < 2:
            continue
        if fiche.get("alertes"):
            raisons.append("attention : " + fiche["alertes"][0]["titre"][0].lower() + fiche["alertes"][0]["titre"][1:])
        res.append({"t": t, "nom": fiche.get("nom") or noms.get(t) or ch.get("nom") or (V.get("noms") or {}).get(t) or t, "familles": fam, "points": pts + len(fam) * 3,
                    "raison": (lambda r: r[:1].upper() + r[1:])(" · ".join(raisons)),
                    "signaux": [{"id": x[0], "texte": x[1]} for x in tech + vs] + [{"id": s["id"], "texte": s["titre"], "detail": s.get("texte")} for s in sig],
                    "resultats": nd if nd and auj <= nd <= lim else None, "cours": info.get("c"), "rsi": info.get("rsi"),
                    "e50": info.get("e50"), "e200": info.get("e200"), "coursAu": info.get("d"), "verif": (fiche.get("verif") or {}).get("statut"),
                    "fiable": fiche.get("fiable"), "type": fiche.get("type"),
                    "danger": dg[t][0] if t in dg else None,
                    "sansRisque": t in hors, "ecarte": None if not dg else ("peu" if hors[t] else None) if t in hors else "inconnu" if t not in dg else "peu" if dg[t][4] else "danger" if dg[t][2] else None})
    res.sort(key=lambda x: (-len(x["familles"]), -x["points"], x["t"]))
    tous, res = res, [x for x in res if not x["ecarte"]]
    ecartes = [x for x in tous if x["ecarte"] in ("danger", "peu")]
    out = {"date": auj, "genereA": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
           "titresScannes": len(titres), "avecCours": vus, "retenus": res[:5], "autres": [{"t": x["t"], "raison": x["raison"], "danger": x["danger"], "sansRisque": x["sansRisque"]} for x in res[5:15]],
           "tri": bool(dg), "nEcartes": len(ecartes), "ecartes": [{"t": x["t"], "nom": x["nom"], "raison": x["raison"], "danger": x["danger"], "motif": x["ecarte"]} for x in ecartes[:10]],
           "methode": "Au moins deux familles parmi : radar fondamental de la fiche, signal technique (RSI, moyennes 50 jours et 40 semaines, plus haut 3 mois, volume), résultats dans les 14 jours, veille événements (réaction aux résultats confirmée, achats d'initiés groupés, dépêches inhabituelles). Sont écartés le cinquième des titres le plus exposé à une forte chute sur 2 semaines et ceux qui s'échangent à peine. Classement par nombre de familles puis par force des signaux. Ce n'est pas un conseil : une liste de titres à regarder de plus près."}
    p = os.path.join(data, "meta/scanner.json")
    anc = lire(p, {}) or {}
    hist = [h for h in (anc.get("hist") or []) if h.get("date") != auj][-19:]
    hist.append({"date": auj, "t": [x["t"] for x in out["retenus"]]})
    out["hist"] = hist
    with open(p, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    try:
        n_suivi = suivi(data, auj, res[:15], [x for x in ecartes if x["ecarte"] == "danger"][:10])
    except Exception as e:  # le suivi ne doit jamais empêcher le scanner
        n_suivi = "erreur " + str(e)
    try:
        n_arc = archive_agenda(data, auj)
    except Exception as e:  # l'archive de l'agenda ne doit jamais empêcher le scanner
        n_arc = "erreur " + str(e)
    print(f"Scanner {auj} : {len(titres)} titres, {len(res)} avec au moins deux familles, retenus : " + ", ".join(x["t"] for x in out["retenus"]) + f" ; écartés : {len(ecartes)} ; suivi : {n_suivi} ; archive agenda : {n_arc}")


# ---------- Archive de l'Agenda (jours passés, affichés par « Voir les 30 derniers jours ») ----------
MOIS_NUM = {"jan": 1, "fév": 2, "fev": 2, "mar": 3, "avr": 4, "mai": 5, "juin": 6, "juil": 7, "aoû": 8, "aou": 8, "sep": 9, "oct": 10, "nov": 11, "déc": 12, "dec": 12}


def jour_iso(jour, ref):
    """« Jeu 3 déc » -> date ISO, l'année prise au plus près de la date du brief (ref)."""
    m = re.search(r"(\d{1,2})\s+([a-zéû]+)", str(jour or "").lower())
    if not m:
        return None
    mo = next((v for k, v in MOIS_NUM.items() if m.group(2).startswith(k)), None)
    if not mo:
        return None
    r = datetime.date.fromisoformat(ref[:10])
    best = None
    for y in (r.year - 1, r.year, r.year + 1):
        try:
            d = datetime.date(y, mo, int(m.group(1)))
        except ValueError:
            continue
        if best is None or abs((d - r).days) < abs((best - r).days):
            best = d
    return best.isoformat() if best else None


def fusion_archive(arc, brief, cal, auj, garder=45, veille=None):
    """Ajoute à l'archive les annonces macro du brief, les publications du calendrier et celles de la veille (chiffre publié, réaction) passées (date < auj)."""
    mac = {(e.get("d"), e.get("nom")): e for e in arc.get("macro") or []}
    res = {(r.get("d"), r.get("s")): r for r in arc.get("res") or []}
    ref = (brief or {}).get("date") or auj
    for e in (brief or {}).get("semaine") or []:
        d = jour_iso(e.get("jour"), ref)
        if d and d < auj and e.get("nom"):
            anc = mac.get((d, e["nom"])) or {}
            if anc.get("resultat") and not e.get("resultat"):
                continue
            mac[(d, e["nom"])] = dict(e, d=d)
    for r in (cal or {}).get("rows") or []:
        if r.get("d") and r.get("s") and r["d"] < auj:
            res[(r["d"], r["s"])] = dict(res.get((r["d"], r["s"])) or {}, **r)
    for t, v in ((veille or {}).get("res") or {}).items():
        if v.get("d") and v["d"] < auj:
            o = res.get((v["d"], t)) or {}
            res[(v["d"], t)] = dict(o, s=t, d=v["d"], tm={"bmo": "pre-market", "amc": "post-market"}.get(v.get("h"), o.get("tm", "")),
                                    est=v.get("e", o.get("est")), a=v.get("a"), sp=v.get("sp"), rea=(v.get("px") or {}).get("rea"))
    lim = (datetime.date.fromisoformat(auj) - datetime.timedelta(days=garder)).isoformat()
    cle = lambda e: (e.get("d") or "", str(e.get("heure") or ""))
    return {"macro": sorted([e for k, e in mac.items() if k[0] >= lim], key=cle),
            "res": sorted([r for k, r in res.items() if k[0] >= lim], key=lambda r: (r["d"], r["s"]))}


def archive_agenda(data, auj):
    p = os.path.join(data, "agenda/archive.json")
    arc = fusion_archive(lire(p, {}) or {}, lire(os.path.join(data, "briefs/latest.json"), {}),
                         lire(os.path.join(data, "cache/cal2.json"), {}), auj, veille=lire(os.path.join(data, "meta/veille.json"), {}))
    arc["majA"] = datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")
    os.makedirs(os.path.dirname(p), exist_ok=True)
    with open(p, "w", encoding="utf-8") as f:
        json.dump(arc, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    return f"{len(arc['macro'])} annonces, {len(arc['res'])} publications"


# ---------- Suivi des signaux (mesure honnête du scanner) ----------
# Chaque titre signalé (retenus et autres) est noté une fois par séance de cours (clé titre + date du cours).
# Entrée : ouverture de la séance qui suit le signal (ce qu'on aurait réellement pu payer le lendemain matin).
# Mesures : clôture de la 1re, 5e et 10e séance après le signal (J+1, J+5, J+10, horizon court terme 1 jour à 2 semaines),
# comparées à QQQ (ETF du Nasdaq 100) sur exactement les mêmes séances. Écart = performance du titre moins celle de QQQ.
# Lecture du signal : +1 haussière, -1 baissière, 0 neutre ; « juste » = écart dans le sens de la lecture.
HAUSSE = {"pead_up": 1, "pead_down": -1, "inities": 1, "news_pos": 1, "news_neg": -1, "rsi_bas": 1, "mm50_up": 1, "mm200_up": 1, "haut3m": 1, "rsi_haut": -1, "mm50_down": -1, "mm200_down": -1}
HORIZONS = (1, 5, 10)
BENCH = "QQQ"


def lecture(x):
    s = sum(HAUSSE.get(g["id"], 0) for g in x.get("signaux", []) if g["id"] in HAUSSE)
    if "fond" in x.get("familles", []):
        s += 1  # les 4 signaux du radar fondamental sont des lectures favorables
    return 1 if s > 0 else -1 if s < 0 else 0


def seances(data, t):
    ch = graphe(data, t)
    return [r for r in (ch.get("d") or []) if r and r[1] is not None and r[4] is not None]


def suivi(data, auj, res, ecartes=()):
    p = os.path.join(data, "meta/suivi.json")
    S = lire(p, {}) or {}
    sig = S.get("signaux") or []
    vus = {x["id"] for x in sig}
    for rang, x in enumerate(list(res) + list(ecartes)):
        if not x.get("coursAu"):
            continue
        k = x["t"] + "|" + x["coursAu"]
        if k in vus:
            continue
        vus.add(k)
        sig.append({"id": k, "t": x["t"], "date": auj, "au": x["coursAu"], "dir": lecture(x), "fam": x["familles"],
                    "ids": [g["id"] for g in x.get("signaux", [])], "rang": "ecarte" if x.get("ecarte") else "retenu" if rang < 5 else "autre", "dg": x.get("danger")})
    bench = {r[0]: r for r in seances(data, BENCH)}
    cache = {}
    for x in sig:
        if all(str(h) in (x.get("m") or {}) for h in HORIZONS):
            continue
        d = cache.setdefault(x["t"], seances(data, x["t"]))
        i = next((j for j, r in enumerate(d) if r[0] > x["au"]), None)
        if i is None:
            continue
        e = d[i]
        if e[0] not in bench:
            continue
        x["e"] = {"d": e[0], "p": e[1], "b": bench[e[0]][1]}
        m = x.setdefault("m", {})
        for h in HORIZONS:
            if str(h) in m or i + h - 1 >= len(d):
                continue
            f = d[i + h - 1]
            if f[0] not in bench:
                continue
            r = (f[4] / e[1] - 1) * 100
            b = (bench[f[0]][4] / bench[e[0]][1] - 1) * 100
            if h == 10:  # pire clôture des 10 séances contre le cours du signal : la chute que le tri du danger cherche à éviter
                x["pire"] = round((min(r0[4] for r0 in d[i:i + 10]) / d[i - 1][4] - 1) * 100, 2) if i else None
            m[str(h)] = {"d": f[0], "r": round(r, 2), "b": round(b, 2), "x": round(r - b, 2)}
    sig = sig[-600:]
    stats = {}
    for h in HORIZONS:
        for nom, filtre in (("tous", lambda x: x["rang"] != "ecarte"), ("ecartes", lambda x: x["rang"] == "ecarte"), ("retenus", lambda x: x["rang"] == "retenu"),
                            ("hausse", lambda x: x["dir"] == 1), ("baisse", lambda x: x["dir"] == -1),
                            ("fond", lambda x: "fond" in x["fam"]), ("tech", lambda x: "tech" in x["fam"]), ("even", lambda x: "even" in x["fam"]),
                            ("veille", lambda x: "veille" in x["fam"]), ("pead", lambda x: any(i.startswith("pead") for i in x.get("ids", []))),
                            ("inities", lambda x: "inities" in x.get("ids", []))):
            L = [x for x in sig if filtre(x) and (nom == "ecartes" or x["rang"] != "ecarte") and str(h) in (x.get("m") or {})]
            if not L:
                continue
            ex = [x["m"][str(h)]["x"] * (x["dir"] or 1) for x in L]  # écart dans le sens de la lecture
            dirs = [v for x, v in zip(L, ex) if x["dir"]]
            stats.setdefault(str(h), {})[nom] = {"n": len(L), "ecart": round(sum(ex) / len(ex), 2),
                                                 "justes": round(100 * sum(1 for v in dirs if v > 0) / len(dirs)) if dirs else None}
            P = [x["pire"] for x in L if x.get("pire") is not None] if h == 10 else []
            if P:
                stats[str(h)][nom]["chutes"] = round(100 * sum(1 for v in P if v <= -10) / len(P))
    S = {"maj": auj, "bench": BENCH, "horizons": list(HORIZONS), "signaux": sig, "stats": stats,
         "methode": "Entrée à l'ouverture de la séance qui suit le signal. Mesure à la clôture de la 1re, 5e et 10e séance, comparée à QQQ sur les mêmes séances. Écart dans le sens de la lecture du signal (haussière ou baissière) ; juste = écart favorable."}
    with open(p, "w", encoding="utf-8") as f:
        json.dump(S, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    mes = sum(1 for x in sig if x.get("m"))
    return f"{len(sig)} signaux notés, {mes} déjà mesurés"


if __name__ == "__main__":
    main()
