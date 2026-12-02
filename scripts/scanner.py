#!/usr/bin/env python3
"""Scanner du soir du Desk (chantier 5 de la feuille de route).

Lit le dépôt de données (le_desk_data) et écrit data/meta/scanner.json :
les 3 à 5 titres où se croisent au moins deux familles de signaux parmi
  1. radar fondamental (signaux de la fiche : meta/libIndex.json),
  2. signal technique (charts/T.json : RSI 14, moyenne 50 jours, moyenne 40 semaines, plus haut 3 mois, volume),
  3. événement proche (résultats dans les 14 jours : lib/T.json cons.next.d, cache/cal2.json).
Aucun conseil : le scanner montre où regarder, la raison en une ligne, et rien d'autre.

Usage : python3 scripts/scanner.py CHEMIN/le_desk_data [AAAA-MM-JJ]
Sans appel réseau, sans clé. Calcul déterministe, relançable autant de fois que voulu.
"""
import json, os, sys, glob, datetime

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


def main():
    base = sys.argv[1] if len(sys.argv) > 1 else "."
    data = os.path.join(base, "data")
    auj = sys.argv[2] if len(sys.argv) > 2 else datetime.date.today().isoformat()
    lim = (datetime.date.fromisoformat(auj) + datetime.timedelta(days=14)).isoformat()
    idx = (lire(os.path.join(data, "meta/libIndex.json"), {}) or {}).get("items", {})
    cal = {r["s"]: r for r in (lire(os.path.join(data, "cache/cal2.json"), {}) or {}).get("rows", []) if r.get("s")}
    wl = lire(os.path.join(data, "watchlist/main.json"), {}) or {}
    noms = {i["t"]: i.get("n") for s in wl.get("sections", []) for i in s.get("items", [])}
    titres = sorted(set(idx) | {os.path.basename(p)[:-5] for p in glob.glob(os.path.join(data, "charts/*.json"))})
    res, vus = [], 0
    for t in titres:
        fiche = idx.get(t) or {}
        fam, raisons, pts = [], [], 0
        # 1. radar fondamental
        sig = fiche.get("signaux") or []
        if sig:
            fam.append("fond"); pts += len(sig) * 2
            raisons.append(sig[0]["titre"][0].lower() + sig[0]["titre"][1:] + (f" (+{len(sig) - 1} autre{'s' if len(sig) > 2 else ''})" if len(sig) > 1 else ""))
        # 2. technique
        ch = lire(os.path.join(data, f"charts/{t}.json"), {}) or {}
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
        if len(fam) < 2:
            continue
        if fiche.get("alertes"):
            raisons.append("attention : " + fiche["alertes"][0]["titre"][0].lower() + fiche["alertes"][0]["titre"][1:])
        res.append({"t": t, "nom": fiche.get("nom") or noms.get(t) or ch.get("nom") or t, "familles": fam, "points": pts + len(fam) * 3,
                    "raison": (lambda r: r[:1].upper() + r[1:])(" · ".join(raisons)),
                    "signaux": [{"id": x[0], "texte": x[1]} for x in tech] + [{"id": s["id"], "texte": s["titre"], "detail": s.get("texte")} for s in sig],
                    "resultats": nd if nd and auj <= nd <= lim else None, "cours": info.get("c"), "rsi": info.get("rsi"),
                    "e50": info.get("e50"), "e200": info.get("e200"), "coursAu": info.get("d"), "verif": (fiche.get("verif") or {}).get("statut")})
    res.sort(key=lambda x: (-len(x["familles"]), -x["points"], x["t"]))
    out = {"date": auj, "genereA": datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds"),
           "titresScannes": len(titres), "avecCours": vus, "retenus": res[:5], "autres": [{"t": x["t"], "raison": x["raison"]} for x in res[5:15]],
           "methode": "Au moins deux familles parmi : radar fondamental de la fiche, signal technique (RSI, moyennes 50 jours et 40 semaines, plus haut 3 mois, volume), résultats dans les 14 jours. Classement par nombre de familles puis par force des signaux. Ce n'est pas un conseil : une liste de titres à regarder de plus près."}
    p = os.path.join(data, "meta/scanner.json")
    anc = lire(p, {}) or {}
    hist = [h for h in (anc.get("hist") or []) if h.get("date") != auj][-19:]
    hist.append({"date": auj, "t": [x["t"] for x in out["retenus"]]})
    out["hist"] = hist
    with open(p, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))
        f.write("\n")
    print(f"Scanner {auj} : {len(titres)} titres, {len(res)} avec au moins deux familles, retenus : " + ", ".join(x["t"] for x in out["retenus"]))


if __name__ == "__main__":
    main()
