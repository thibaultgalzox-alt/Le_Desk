#!/usr/bin/env python3
"""Pistes du jour de l'Accueil (« Bonjour Thibaut, »), 9 déc. 2026. Sans IA, sans réseau.

Lit le dépôt de données et écrit data/meta/pistes.json : une courte liste de ce qui mérite d'être creusé aujourd'hui.
Chaque piste porte le signal qui l'a fait ressortir, et chaque signal son taux de réussite MESURÉ sur l'historique
(data/meta/retro.json pour les signaux du scanner et les initiés, data/meta/pistes_stats.json pour les pistes nouvelles),
frais Trade Republic déduits (FRAIS). En tête (« tete ») : seulement les signaux au statut « prouve ».
Tout le reste va dans « surveiller », clairement étiqueté. 5 pistes au plus, 3 moments à fort enjeu au plus.

Usage : python3 scripts/pistes.py CHEMIN/le_desk_data [AAAA-MM-JJ]
"""
import datetime, json, os, sys

FRAIS = 0.6   # Trade Republic : 1 € par ordre, lignes de 100 à 800 € (2 € l'aller-retour sur ~400 € = 0,5 %) + écart achat-vente LS Exchange ~0,1 %
MAX_PISTES, MAX_EVT = 5, 3
RANG = {"prouve": 0, "prometteur": 1, "pas_prouve": 2, "inconnu": 3}

# Ce que chaque signal mesure, en français simple (affiché sous la piste)
SIG = {
    "inities": ("Achats d'initiés groupés",
                "Des dirigeants ou administrateurs achètent des actions de leur propre société, avec leur argent, sur le marché. "
                "Ils connaissent l'entreprise mieux que personne : quand plusieurs le font en même temps, ou pour une grosse somme, "
                "c'est qu'ils jugent souvent le cours trop bas. Les ventes ne comptent pas : on vend pour mille raisons."),
    "eap": ("Fenêtre avant les résultats",
            "Une société publie ses résultats à peu près à la même date chaque année. Dans les jours qui précèdent, "
            "l'attention des investisseurs monte et le cours a tendance à grimper un peu : c'est la « prime d'annonce ». "
            "On entre environ 7 jours avant la date prévue, on sort 2 séances après."),
    "eap_fav": ("Fenêtre avant les résultats (historique favorable)",
                "Même idée que la prime d'annonce, mais seulement pour les sociétés dont le cours a battu l'indice en moyenne "
                "dans cette même fenêtre lors des 4 publications précédentes."),
    "qv": ("Solide et pas chère face à ses concurrents",
           "On compare la société aux autres de son secteur, avec ses comptes officiels déposés à la SEC. Qualité : combien "
           "elle gagne pour chaque dollar d'actifs. Prix : combien de bénéfice et de fonds propres on obtient pour chaque dollar "
           "payé en bourse. Une société à la fois rentable et bon marché face à ses pairs a, en moyenne, mieux fait que les autres "
           "sur des décennies, mais l'effet se mesure en mois, pas en jours."),
    "retenus": ("Retenu par le scanner",
                "Le scanner croise au moins deux familles de signaux (comptes de la fiche, graphique, résultats proches, veille). "
                "C'est un filtre pour savoir où regarder, pas une prévision."),
}


def lire(p, defaut=None):
    try:
        with open(p, encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return defaut


def m_fr(x):
    return f"{x / 1e6:.1f} M$".replace(".", ",") if x >= 1e6 else f"{round(x / 1e3)} k$"


def ligne_min(brut):
    """Montant par ligne pour que les 2 € d'ordres ne mangent pas plus de la moitié du gain moyen brut (écart achat-vente 0,1 % à part)."""
    if brut is None or brut <= 0.1:
        return None
    return int(round(2 / ((brut - 0.1) / 2 / 100), -1))


def statut_retro(m, h):
    """Signal du bilan rétrospectif : net = écart moyen contre QQQ moins les frais, sur tout, avant et après."""
    try:
        t, a, c = m["tout"][h], m["avant"][h], m["controle"][h]
    except Exception:
        return "inconnu", None
    net = lambda x: x["ecart"] - FRAIS
    st = "prouve" if net(t) > 0 and net(a) > 0 and net(c) > 0 and t["z"] >= 2 else \
         "prometteur" if net(t) > 0 and net(a) > 0 and net(c) > 0 and t["z"] >= 1 else "pas_prouve"
    return st, {"justes": t["justes"], "net": round(net(t), 2), "brut": t["ecart"], "ligneMin": ligne_min(t["ecart"]), "n": t["n"], "horizon": int(h), "recent": round(net(c), 2),
                "periode": "2019 à 2026", "contre": "QQQ"}


def statut_piste(p, h):
    if not p:
        return "inconnu", None
    t = p["tout"]
    e = t["egal"]
    b = None if t["qqq"].get("moy") is None else round(t["qqq"]["moy"] + FRAIS, 2)
    return p["statut"], {"brut": b, "ligneMin": ligne_min(b), "justes": t.get("justes") if p.get("justesTitres") is None else p["justesTitres"],
                         "net": e.get("moy"), "netQqq": t["qqq"].get("moy"), "n": t["n"], "t": e.get("t"), "horizon": h,
                         "recent": p["apres"]["egal"].get("moy"), "periode": "2019 à 2026", "contre": "le panier égal du marché américain"}


def main(rac, jour=None):
    jour = jour or datetime.date.today().isoformat()
    J = datetime.date.fromisoformat(jour)
    M = lambda n: os.path.join(rac, "data", "meta", n + ".json")
    retro = (lire(M("retro"), {}) or {}).get("signaux", {})
    ps = lire(M("pistes_stats"), {}) or {}
    P = ps.get("pistes", {})
    scan = lire(M("scanner"), {}) or {}
    ini = lire(M("inities"), {}) or {}
    lib = (lire(M("libIndex"), {}) or {}).get("items", {})
    wl = lire(os.path.join(rac, "data", "watchlist", "main.json"), {}) or {}
    mesw = {it.get("t") for s in wl.get("sections", []) for it in s.get("items", []) if it.get("k") != "index"}

    signaux = {}
    for k, (nom, mesure) in SIG.items():
        if k in ("inities", "retenus"):
            st, chiffres = statut_retro(retro.get(k, {}).get("m", {}), "10" if k == "inities" else "5")
        else:
            st, chiffres = statut_piste(P.get(k), 21 if k == "qv" else 7)
        signaux[k] = {"nom": nom, "mesure": mesure, "statut": st, "chiffres": chiffres}

    nomde = lambda t: (lib.get(t) or {}).get("nom") or t
    pistes = []

    # 1. Initiés sérieux : grappes des 7 derniers jours (2 personnes ou plus, ou 250 k$ ou plus en 30 jours)
    recents = [s for s in ini.get("signaux", []) if s.get("seance", "") >= (J - datetime.timedelta(days=7)).isoformat()]
    for s in sorted(recents, key=lambda s: -(s.get("montant") or 0)):
        pistes.append({"t": s["t"], "nom": nomde(s["t"]), "sig": "inities", "force": s.get("montant") or 0,
                       "pourquoi": f"{s.get('personnes', 1)} initié{'s' if s.get('personnes', 1) > 1 else ''} "
                                   f"{'ont' if s.get('personnes', 1) > 1 else 'a'} acheté pour {m_fr(s.get('montant') or 0)} sur le marché "
                                   f"(déposé le {s.get('d', '')[8:10]}/{s.get('d', '')[5:7]})."})
    # 2. Fenêtre avant résultats qui s'ouvre aujourd'hui ou dans les 2 jours
    for x in ps.get("prevues", []):
        e = datetime.date.fromisoformat(x["entree"])
        if J <= e <= J + datetime.timedelta(days=2) or (e < J <= datetime.date.fromisoformat(x["prevue"]) - datetime.timedelta(days=3)):
            k = "eap_fav" if x.get("fav") else "eap"
            pistes.append({"t": x["t"], "nom": nomde(x["t"]), "sig": k, "force": 1 + (1 if x.get("fav") else 0),
                           "pourquoi": f"Résultats attendus vers le {x['prevue'][8:10]}/{x['prevue'][5:7]} (même date qu'il y a un an)."
                                       + (f" Écart avec QQQ dans cette fenêtre les 4 dernières fois : {', '.join(('+' if v > 0 else '') + str(v).replace('.', ',') for v in x['histo'])} pts." if x.get("histo") else "")})
    # 3. Solides et pas chères face aux concurrents : les mieux notées qui croisent aussi un autre signal ou ta watchlist
    autres = {p["t"] for p in pistes} | {r["t"] for r in scan.get("retenus", [])} | mesw
    qv = [q for q in ps.get("qv", []) if q.get("haut")]
    qv = sorted(qv, key=lambda q: (q["t"] not in autres, -q["note"]))[:2]
    for q in qv:
        pistes.append({"t": q["t"], "nom": nomde(q["t"]), "sig": "qv", "force": q["note"],
                       "pourquoi": f"Plus rentable que {q['q']} % et moins chère que {q['p']} % des {q['n']} sociétés de son secteur "
                                   f"({q['s']})." + (" Elle ressort aussi ailleurs aujourd'hui." if q["t"] in autres else "")})
    # 4. Retenus du scanner
    for r in scan.get("retenus", [])[:2]:
        pistes.append({"t": r["t"], "nom": r.get("nom") or nomde(r["t"]), "sig": "retenus", "force": r.get("points", 0),
                       "pourquoi": (r.get("raison") or "").split(" · ")[0] + "."})

    # dédoublonnage par titre (on garde le signal le mieux mesuré), puis tri : statut, puis type, puis force
    ordre = {"inities": 0, "eap_fav": 1, "qv": 2, "eap": 3, "retenus": 4}
    pistes.sort(key=lambda p: (RANG[signaux[p["sig"]]["statut"]], ordre[p["sig"]], -p["force"]))
    vus, garde = set(), []
    for p in pistes:
        if p["t"] in vus:
            continue
        vus.add(p["t"]); p["wl"] = p["t"] in mesw; p.pop("force", None); garde.append(p)
    tete = [p for p in garde if signaux[p["sig"]]["statut"] == "prouve"][:MAX_PISTES]
    surv = [p for p in garde if signaux[p["sig"]]["statut"] != "prouve"][:max(0, MAX_PISTES - len(tete))]

    # 5. Moments à fort enjeu : aujourd'hui et demain, macro importante, banque centrale, résultats de ta watchlist
    evts = []
    for d in (J, J + datetime.timedelta(days=1)):
        for e in (lire(os.path.join(rac, "data", "journal", d.isoformat() + ".json"), {}) or {}).get("evenements", []):
            dn, tk = e.get("donnees") or {}, (e.get("tickers") or [None])[0]
            fort = (e.get("type") in ("chiffre_macro", "banque_centrale") and (dn.get("importance") or 0) >= 1) or \
                   (e.get("type") == "resultats" and tk in mesw)
            if fort and e.get("quand", "") >= datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M"):
                evts.append({"id": e.get("id"), "titre": e.get("titre"), "quand": e.get("quand"), "type": e.get("type")})
    evts = sorted(evts, key=lambda e: e["quand"])[:MAX_EVT]

    n_ini = len(recents)
    out = {"maj": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"), "jour": jour, "frais": FRAIS,
           "resume": {"inities": n_ini, "pistes": len(tete) + len(surv), "prouvees": len(tete), "evenements": len(evts)},
           "tete": tete, "surveiller": surv, "evenements": evts, "signaux": signaux,
           "mesureDu": ps.get("maj"), "regle": "En tête seulement si le signal a battu l'indice frais déduits, sur 2019 à 2026 "
           "et sur chacune des deux moitiés, avec un écart trop grand pour être le hasard. Sinon : « À surveiller »."}
    p = M("pistes")
    with open(p, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
    print("pistes :", len(tete), "en tête,", len(surv), "à surveiller,", len(evts), "moments ;",
          {k: v["statut"] for k, v in signaux.items()})


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None)
