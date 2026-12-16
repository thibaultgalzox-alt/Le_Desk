#!/usr/bin/env python3
"""Test à l'aveugle de signaux tirés des réactions mesurées (bloc 2 suite, 16 déc. 2026).

Question : une fois la réaction à un événement CONNUE (clôture qui suit l'événement), reste-t-il un mouvement
exploitable sur 1 séance (clot -> j1) ou 5 séances (clot -> j5), après les frais réels de tHIBS ?

Règles fixées AVANT de lancer le calcul (ne pas les retoucher après coup) :
- Entrée à la 1re clôture après l'événement (réaction déjà connue), sortie 1 ou 5 séances plus tard.
- Rendement d'un titre mesuré contre le contrat Nasdaq 100 (NQ, équivalent de QQQ) sur la même période.
- Frais : mesure_commune.REF (0,6 % aller-retour) retirés à chaque position.
- Seuil « grosse réaction » : 70e centile des réactions PASSÉES seulement (au moins 30 cas avant), jamais du futur.
- Positions du même jour d'entrée moyennées (portefeuille du jour), t de Newey-West sur la série des jours,
  p unilatéral (gain net > 0), Benjamini-Hochberg à 10 % sur l'ensemble des essais.
- Trade Republic ne permet pas la vente à découvert : les variantes « acheteur seulement » sont celles qui comptent.

Usage : python3 reactions_signaux.py CHEMIN/le_desk_data/data/reactions [sortie.json]
"""
import glob, json, math, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mesure_commune as mc

FRAIS = mc.REF


def num(x):
    return isinstance(x, (int, float)) and not isinstance(x, bool) and math.isfinite(x)


def apres(v, h):
    """rendement (fraction) de la 1re clôture après l'événement jusqu'à l'horizon h (j1 ou j5)."""
    if not v or not num(v.get("clot")) or not num(v.get(h)):
        return None
    return (1 + v[h] / 100) / (1 + v["clot"] / 100) - 1


def charger(dossier):
    out = []
    for f in sorted(glob.glob(os.path.join(dossier, "20??-??.json"))):
        out += list(json.load(open(f))["items"].values())
    out.sort(key=lambda r: r["quand"])
    return out


def p_uni(t):
    return 0.5 * math.erfc(t / math.sqrt(2)) if t is not None else None


def centile_passe(hist, x, q=0.70, mini=30):
    if len(hist) < mini:
        return None
    s = sorted(hist)
    return s[int(q * (len(s) - 1))]


def juger(nom, positions, h):
    """positions : liste de (jour d'entrée, gain brut en fraction). Portefeuille du jour, puis série des jours."""
    jours = {}
    for j, g in positions:
        jours.setdefault(j, []).append(g)
    serie = [sum(v) / len(v) for _, v in sorted(jours.items())]
    nets = [g - FRAIS for g in serie]
    n = len(nets)
    r = {"nom": nom, "h": h, "positions": len(positions), "jours": n}
    if n < 10:
        r["note"] = "moins de 10 jours : rien n'est conclu"
        return r
    retards = 5 if h == "j5" else 1
    t = mc.nw_t(nets, retards)
    r.update({"brutMoyPct": round(100 * sum(serie) / n, 3), "netMoyPct": round(100 * sum(nets) / n, 3),
              "tNW": round(t, 2) if t is not None else None, "p": p_uni(t),
              "gagnants": round(sum(1 for g in nets if g > 0) / n, 3)})
    m = n // 2
    r["moitiesNetPct"] = [round(100 * sum(nets[:m]) / m, 3), round(100 * sum(nets[m:]) / (n - m), 3)]
    return r


def essais(fiches):
    R = [f for f in fiches if f["famille"].startswith("res|")]
    M = [f for f in fiches if not f["famille"].startswith("res|")]
    out = []
    for h in ("j1", "j5"):
        pos = {k: [] for k in ("A_suite", "A_suite_achat", "B_surprise", "B_surprise_achat", "C_retour",
                               "C_retour_achat", "D_lies", "D_lies_achat")}
        hist = []
        for r in R:
            tk = r["famille"].split("|")[1]
            t, nq = r["calculs"].get("t", {}), r["calculs"].get("m", {}).get("NQ")
            if not nq or not num(nq.get("clot")) or apres(nq, h) is None:
                continue
            jour = r["quand"][:10]
            q = apres(nq, h)
            v = t.get(tk)
            if not v or not num(v.get("clot")) or apres(v, h) is None:
                continue
            reac = v["clot"] - nq["clot"]                      # réaction propre contre le Nasdaq, en points
            suite = apres(v, h) - q                            # mouvement suivant contre le Nasdaq
            s = 1 if reac > 0 else -1
            # A : la réaction se prolonge (dérive après annonce)
            pos["A_suite"].append((jour, s * suite))
            if s > 0:
                pos["A_suite_achat"].append((jour, suite))
            # B : la surprise de BPA donne le sens
            sp = r["calculs"].get("surprisePct")
            if num(sp) and sp != 0:
                ss = 1 if sp > 0 else -1
                pos["B_surprise"].append((jour, ss * suite))
                if ss > 0:
                    pos["B_surprise_achat"].append((jour, suite))
            # C : grosse réaction puis retour (seuil tiré du passé seulement)
            seuil = centile_passe(hist, abs(reac))
            if seuil is not None and abs(reac) >= seuil:
                pos["C_retour"].append((jour, -s * suite))
                if s < 0:
                    pos["C_retour_achat"].append((jour, suite))
            hist.append(abs(reac))
            # D : titres liés (fonds sectoriel, concurrents, fournisseurs) suivent la réaction de la société
            for k, w in t.items():
                if k == tk or apply_none(w, h):
                    continue
                lie = apres(w, h) - q
                pos["D_lies"].append((jour, s * lie))
                if s > 0:
                    pos["D_lies_achat"].append((jour, lie))
        out += [juger(k, v, h) for k, v in pos.items()]

        # E : macro. Jour de chiffre ou de banque centrale : le Nasdaq poursuit-il une grosse réaction ?
        jours = {}
        for f in M:
            nq = f["calculs"].get("m", {}).get("NQ")
            if nq and num(nq.get("clot")) and apres(nq, h) is not None:
                jours.setdefault(f["quand"][:10], (nq["clot"], apres(nq, h)))
        hist, pe, pe_a = [], [], []
        for j, (c, a) in sorted(jours.items()):
            seuil = centile_passe(hist, abs(c))
            if seuil is not None and abs(c) >= seuil:
                pe.append((j, (1 if c > 0 else -1) * a))
                if c > 0:
                    pe_a.append((j, a))
            hist.append(abs(c))
        out += [juger("E_macro_suite", pe, h), juger("E_macro_suite_achat", pe_a, h),
                juger("E_macro_retour", [(j, -g) for j, g in pe], h)]
    # Benjamini-Hochberg à 10 % sur tous les essais jugés
    ps = sorted([(r["p"], i) for i, r in enumerate(out) if r.get("p") is not None])
    m, k_ok = len(ps), 0
    for k, (p, _) in enumerate(ps, 1):
        if p <= 0.10 * k / m:
            k_ok = k
    for k, (p, i) in enumerate(ps, 1):
        out[i]["retenuBH"] = k <= k_ok
        out[i]["p"] = round(p, 4)
    return out, len(R), len(M)


def apply_none(w, h):
    return not w or not num(w.get("clot")) or apres(w, h) is None


def main():
    dossier = sys.argv[1]
    fiches = charger(dossier)
    res, nr, nm = essais(fiches)
    doc = {"aide": __doc__.strip().split("\n\n")[1], "frais": mc.texte_frais(), "fichesResultats": nr,
           "fichesMacro": nm, "depuis": fiches[0]["quand"][:10], "jusque": fiches[-1]["quand"][:10],
           "biais": mc.BIAIS_SURVIVANCE + " Ici l'univers est la watchlist actuelle, choisie après coup.",
           "essais": res}
    if len(sys.argv) > 2:
        json.dump(doc, open(sys.argv[2], "w"), ensure_ascii=False, indent=1)
    for r in res:
        print(f"{r['nom']:22s} {r['h']}  pos {r['positions']:5d} jours {r['jours']:4d}  brut {r.get('brutMoyPct')}  "
              f"net {r.get('netMoyPct')}  t {r.get('tNW')}  p {r.get('p')}  BH {r.get('retenuBH')}  moitiés {r.get('moitiesNetPct')}")


if __name__ == "__main__":
    main()
