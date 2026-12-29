#!/usr/bin/env python3
"""Suivi en direct de la seule piste du test « initiés v3 » (S3, docs/inities-v3-regles.md), appelé par scripts/inities.py.

Panier du mois : titres à 20 M$ échangés par jour et plus où, depuis un an, un initié sans habitude de calendrier
(classé dans scripts/inities_classement.json) a acquis au moins 10 000 $ hors plan programmé, fonds à plus de 10 % exclus.
Le panier est figé au premier passage du mois et jamais réécrit : c'est une vraie mesure à l'aveugle, faite d'avance.
Résultat du mois : de la première ouverture à la dernière clôture, poids égal, frais réels sur les entrées et les sorties, contre QQQ.
"""
import datetime, json, math, os
import mesure_commune as mc

ICI = os.path.dirname(os.path.abspath(__file__))
DEBUT = "2027-01"            # premier mois suivi : rien n'est reconstitué
LIQ = math.log10(2e7)
MIN_TITRES = 5
_T = None


def table():
    global _T
    if _T is None:
        try:
            _T = json.load(open(os.path.join(ICI, "inities_classement.json")))
        except Exception:
            _T = {}
    return _T


def sans_habitude(t, qui, dep):
    """vrai si l'initié a opéré chacune des 3 années d'avant, sans mois commun aux trois"""
    return str(qui).lstrip("0") in table().get(dep[:4], {}).get(t, ())


def candidats(faits, avant):
    """titres avec un signal déposé dans les 365 jours qui précèdent la date `avant` (exclue)"""
    lim = (datetime.date.fromisoformat(avant) - datetime.timedelta(days=365)).isoformat()
    return sorted({f[0] for f in faits if lim <= f[1] < avant and f[3] >= 10000 and not f[12] and f[8] != "T" and sans_habitude(f[0], f[2], f[1])})


def liquidite(L):
    """moyenne sur 20 séances du log10 du montant échangé ; L : [date, ouverture ajustée, clôture ajustée, clôture, volume]"""
    v = [math.log10(max(1.0, x[3] * x[4])) for x in L[-20:]]
    return sum(v) / len(v) if len(v) >= 15 else None


def rendement(L, mois):
    """première ouverture à dernière clôture du mois ; None si le titre n'a pas coté"""
    S = [x for x in L if x[0][:7] == mois]
    return S[-1][2] / S[0][1] - 1 if S and S[0][1] > 0 else None


def panier(cands, cours, avant):
    out = {}
    for t in cands:
        L = [x for x in cours.get(t) or [] if x[0] < avant]
        if not L or L[-1][0] < (datetime.date.fromisoformat(avant) - datetime.timedelta(days=10)).isoformat():
            continue
        q = liquidite(L)
        if q is not None and q >= LIQ:
            out[t] = round(mc.aller_retour(dv_log10=q), 5)
    return out


def bilan_mois(m, precedent, cours):
    """complète le mois m : rendement brut, frais, net, QQQ"""
    P, A = m["panier"], (precedent or {}).get("panier", {})
    n = len(P)
    r = {t: rendement(cours.get(t) or [], m["mois"]) for t in P}
    lus = [v for v in r.values() if v is not None]
    q = rendement(cours.get("QQQ") or [], m["mois"])
    if q is None or (n and len(lus) < 0.8 * n):
        return False              # cours manquants : nouvel essai au prochain passage, jamais de chiffre bancal
    w, wa = 1 / max(MIN_TITRES, n), 1 / max(MIN_TITRES, len(A))
    # un titre sans cours compte pour la moyenne des autres et reste signalé
    moy = sum(lus) / len(lus) if lus else 0.0
    brut = sum(w * (v if v is not None else moy) for v in r.values()) + (1 - w * n) * q
    frais = sum(w * f / 2 for t, f in P.items() if t not in A) + sum(wa * f / 2 for t, f in A.items() if t not in P)
    m.update({"brut": round(100 * brut, 2), "frais": round(100 * frais, 2), "net": round(100 * (brut - frais), 2),
              "qqq": round(100 * q, 2), "sansCours": sorted(t for t, v in r.items() if v is None)})
    return True


def maj(E, auj, lire):
    """E : état de inities.py ; lire(liste) -> {titre: séances}. Fige le panier du mois et complète le mois fini."""
    S = E.setdefault("suivi", [])
    mois = auj[:7]
    if mois < DEBUT:
        return S
    if not any(m["mois"] == mois for m in S):
        if auj[:4] not in table():
            print("Suivi : classement absent pour", auj[:4], ": relancer scripts/recherche/classer_inities.py", flush=True)
        else:
            c = candidats(E["faits"], auj)
            S.append({"mois": mois, "fige": auj, "panier": panier(c, lire(c), auj)})
            print(f"Suivi : panier {mois} figé, {len(S[-1]['panier'])} titres sur {len(c)}", flush=True)
    for k, m in enumerate(S):
        if m["mois"] < mois and "net" not in m:
            print("Suivi :", m["mois"], "complété" if bilan_mois(m, S[k - 1] if k else None, lire(sorted(m["panier"]) + ["QQQ"])) else "cours manquants", flush=True)
    return S


def resume(S):
    """ce que lit l'appli"""
    F = [m for m in S if "net" in m]
    cum = lambda k: round(100 * (math.prod(1 + m[k] / 100 for m in F) - 1), 1) if F else None
    return {"debut": DEBUT, "mois": len(F), "net": cum("net"), "qqq": cum("qqq"), "titres": sorted(S[-1]["panier"]) if S else [],
            "detail": [{k: m[k] for k in ("mois", "net", "qqq")} for m in F][-24:]}
