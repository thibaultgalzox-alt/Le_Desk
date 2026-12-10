#!/usr/bin/env python3
"""Bilan du « Pourquoi ça bouge » (prévu vers le 10 janv. 2027, demandé par tHIBS le 10 déc. 2026).

Lit le journal des attributions (data/pourquoi/<séance>.json, écrit par le serveur) et le compare, après coup, à trois juges
indépendants de l'attribution elle-même :
  1. la presse du lendemain : dépêches « X recule après Y » parues dans les 30 h (journal du veilleur) ;
  2. le bilan Claude du brief (raison gardée dans chaque attribution, champ brief) ;
  3. le marché : un mouvement dû à une vraie information a tendance à se prolonger, un mouvement sans nouvelle à se corriger
     (Chan, 2003). Si l'appli trie bien, l'écart entre « cause trouvée » et « cause inconnue » doit se voir à J+1 et J+5 face au QQQ.
Sorties : un rapport Markdown et un CSV (une ligne par mouvement) pour une relecture à l'aveugle, cas par cas.

Usage : python3 scripts/bilan_pourquoi.py <chemin du dépôt le_desk_data> [date de début] [date de fin]
Sans IA, sans clé. Cours : Yahoo (si joignable, sinon la partie 3 est sautée).
"""
import csv, datetime, glob, json, os, re, sys, urllib.request

MOUV = re.compile(r"\b(soar|jump|surg|plung|tumbl|sink|sank|fall|fell|drop|rall|climb|slid|slump|rise|rose|gain|spike|pop|dive|dip|slip|sag|tank|crater|rebound|up|down|higher|lower)\w*", re.I)
CAUSE = re.compile(r"\b(after|as|on|following|amid|over|despite|thanks to|due to)\b\s+(.{8,})$", re.I)
VIDES = set("the a an of to in on for and as after with its it is are be by from at over amid following stock stocks shares share company inc corp".split())


def mots(x):
    return {w for w in re.findall(r"[a-z0-9]{3,}", (x or "").lower()) if w not in VIDES}


def lire(p):
    try:
        return json.load(open(p))
    except Exception:
        return None


def presse_apres(base, t, seance, debut):
    """explications de la presse parues de 0 à 30 h après le début du décrochage, la société en sujet"""
    out = []
    for j in (seance, (datetime.date.fromisoformat(seance) + datetime.timedelta(days=1)).isoformat()):
        J = lire(os.path.join(base, "data/journal", j + ".json")) or {}
        for e in J.get("evenements") or []:
            if e.get("type") != "depeche" or t not in (e.get("tickers") or []):
                continue
            ti = (e.get("titre") or "").split(" : ", 1)[-1]
            try:
                q = datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00")).timestamp()
            except Exception:
                continue
            if not (debut <= q <= debut + 30 * 3600):
                continue
            m = CAUSE.search(ti)
            if MOUV.search(ti) and m:
                out.append({"titre": ti, "raison": m.group(2), "quand": e["quand"]})
    return out


def cours(sym, d0, d1):
    try:
        a = int(datetime.datetime.fromisoformat(d0).timestamp()) - 86400 * 3
        b = int(datetime.datetime.fromisoformat(d1).timestamp()) + 86400 * 12
        u = "https://query1.finance.yahoo.com/v8/finance/chart/" + sym + "?period1=" + str(a) + "&period2=" + str(b) + "&interval=1d"
        r = json.loads(urllib.request.urlopen(urllib.request.Request(u, headers={"User-Agent": "Mozilla/5.0"}), timeout=20).read())["chart"]["result"][0]
        return {datetime.datetime.utcfromtimestamp(t).strftime("%Y-%m-%d"): c for t, c in zip(r["timestamp"], r["indicators"]["quote"][0]["close"]) if c}
    except Exception:
        return None


def apres(C, seance, n):
    """rendement de la clôture de la séance à la n-ième clôture suivante"""
    if not C:
        return None
    ds = sorted(C)
    if seance not in C:
        return None
    i = ds.index(seance)
    return (C[ds[i + n]] / C[seance] - 1) * 100 if i + n < len(ds) else None


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else "../le_desk_data"
    d0 = sys.argv[2] if len(sys.argv) > 2 else "2026-12-10"
    d1 = sys.argv[3] if len(sys.argv) > 3 else datetime.date.today().isoformat()
    L = []
    for f in sorted(glob.glob(os.path.join(base, "data/pourquoi/*.json"))):
        s = os.path.basename(f)[:10]
        if not (d0 <= s <= d1):
            continue
        for k, it in ((lire(f) or {}).get("items") or {}).items():
            it["id"] = k
            L.append(it)
    if not L:
        sys.exit("aucune attribution entre " + d0 + " et " + d1)
    lignes, Q = [], {}
    for it in L:
        m, c = it.get("mesure") or {}, it.get("cause") or {}
        dec = (m.get("decrochage") or {}).get("debut") or m.get("depuis")
        debut = datetime.datetime.fromisoformat(dec.replace("Z", "+00:00")).timestamp() if dec else 0
        P = presse_apres(base, it["t"], it["seance"], debut) if debut else []
        src = (c.get("source") or {}).get("titre") or ""
        commun = max((len(mots(p["raison"]) & mots(src + " " + (c.get("preuve") or ""))) for p in P), default=0)
        if c.get("categorie") == "marche":
            juge = "marché"
        elif not P:
            juge = "presse muette"
        elif not c.get("oui"):
            juge = "manquée ?"
        else:
            juge = "accord" if commun >= 2 else "désaccord ?"
        lignes.append({"seance": it["seance"], "titre": it["t"], "variation": m.get("var"), "ecartPropre": m.get("anormal"), "verdict": m.get("verdict"),
                       "categorie": c.get("categorie"), "confiance": c.get("confiance"), "apresCoup": c.get("apresCoup"), "cause": c.get("texte"),
                       "source": src, "lien": (c.get("source") or {}).get("lien"), "premiere": (it.get("premiere") or {}).get("texte"),
                       "changee": (it.get("premiere") or {}).get("categorie") != c.get("categorie"), "presseApresCoup": " | ".join(p["titre"] for p in P[:3]),
                       "juge_presse": juge, "brief": (it.get("brief") or {}).get("pourquoi"), "j1": None, "j5": None, "verdict_humain": ""})
    # 3. le marché juge : suite du mouvement contre le QQQ (dans le sens du mouvement : positif = il s'est prolongé)
    qqq = cours("QQQ", d0, d1)
    if qqq:
        for x in lignes:
            if x["titre"] not in Q:
                Q[x["titre"]] = cours(x["titre"].replace(".", "-") if not re.search(r"\.[A-Z]{1,3}$", x["titre"]) else x["titre"], d0, d1)
            sg = 1 if (x["variation"] or 0) > 0 else -1
            for n, k in ((1, "j1"), (5, "j5")):
                a, b = apres(Q[x["titre"]], x["seance"], n), apres(qqq, x["seance"], n)
                x[k] = round(sg * (a - b), 2) if a is not None and b is not None else None
    # rapport
    sortie = os.path.join(base, "data/meta")
    os.makedirs(sortie, exist_ok=True)
    nom = "bilan-pourquoi-" + d1
    with open(os.path.join(sortie, nom + ".csv"), "w", newline="") as f:
        w = csv.DictWriter(f, fieldnames=list(lignes[0]))
        w.writeheader()
        w.writerows(lignes)
    hors = [x for x in lignes if x["verdict"] != "marche"]
    def part(f, L):
        return (str(round(100 * sum(1 for x in L if f(x)) / len(L))) + " %") if L else "n.d."
    def moy(L, k):
        v = [x[k] for x in L if x[k] is not None]
        return (("%+.2f" % (sum(v) / len(v))).replace(".", ",") + " pt (" + str(len(v)) + ")") if v else "n.d."
    tr = [x for x in hors if x["categorie"] not in (None, "inconnue")]
    inc = [x for x in hors if x["categorie"] == "inconnue"]
    R = ["# Bilan du « Pourquoi ça bouge », du " + d0 + " au " + d1, "",
         "Mouvements journalisés : " + str(len(lignes)) + " (dont " + str(len(lignes) - len(hors)) + " expliqués par le marché, sans IA).", "",
         "## 1. Ce que l'appli a répondu (hors marché)",
         "- Cause trouvée : " + part(lambda x: x["categorie"] not in (None, "inconnue"), hors) + " ; inconnue : " + part(lambda x: x["categorie"] == "inconnue", hors),
         "- Confiance forte : " + part(lambda x: x["confiance"] == "forte", tr) + " des causes trouvées ; rapportées après coup : " + part(lambda x: x["apresCoup"], tr),
         "- Cause changée en cours de séance : " + part(lambda x: x["changee"], hors), "",
         "## 2. La presse du lendemain (juge automatique, à confirmer cas par cas dans le CSV)",
         "- Accord : " + part(lambda x: x["juge_presse"] == "accord", hors) + " ; désaccord probable : " + part(lambda x: x["juge_presse"] == "désaccord ?", hors)
         + " ; cause manquée probable : " + part(lambda x: x["juge_presse"] == "manquée ?", hors) + " ; presse muette : " + part(lambda x: x["juge_presse"] == "presse muette", hors), "",
         "## 3. Le marché juge (suite du mouvement face au QQQ, dans son sens ; positif = il s'est prolongé)",
         "- Cause trouvée : J+1 " + moy(tr, "j1") + ", J+5 " + moy(tr, "j5"),
         "- Cause inconnue : J+1 " + moy(inc, "j1") + ", J+5 " + moy(inc, "j5"),
         "- Lecture attendue si l'appli trie bien : le premier groupe se prolonge plus (ou se corrige moins) que le second.", "",
         "## 4. À faire pour un bilan sérieux",
         "- Relire à l'aveugle un échantillon de 40 lignes du CSV (" + nom + ".csv) : remplir verdict_humain (juste, à côté, fausse, invérifiable) sans regarder la colonne juge_presse.",
         "- Comparer avec la colonne brief (bilan Claude du soir) : là où ils divergent, qui avait raison ?",
         "- Corriger la cause générale de chaque erreur (règle du serveur, consigne de l'IA, source manquante), jamais le seul cas."]
    open(os.path.join(sortie, nom + ".md"), "w").write("\n".join(R) + "\n")
    print("\n".join(R))


if __name__ == "__main__":
    main()
