#!/usr/bin/env python3
"""Règles de mesure communes à tous les tests de TRADY (15 déc. 2026, bloc « Fondations »).

Un seul endroit pour les frais et pour la façon de juger un écart, utilisé par retro.py, mesure.py, pistes_test.py
et inities_test.py. Avant cette date, chaque script avait ses propres frais (0,4 %, 0,5 %, 0,6 %) et un t de Student
naïf qui surestimait la confiance quand les positions se chevauchent.

1. Frais réels de tHIBS (Trade Republic) :
   1 € fixe par ordre, donc 2 € par aller-retour, sur une ligne type de 400 € (lignes de 100 à 800 €),
   plus l'écart achat-vente, qui dépend de la liquidité du titre (montant échangé chaque jour).
   Grande valeur liquide sans donnée de liquidité : 0,1 % d'écart, soit 0,6 % aller-retour au total.

2. Juger un écart sans se mentir :
   des positions gardées h séances et ouvertes chaque jour se chevauchent, donc leurs résultats ne sont pas
   indépendants. Le t de Student naïf compte chaque position comme une preuve séparée et surestime la confiance.
   On utilise le t de Newey-West (corrige l'autocorrélation jusqu'à `retards` pas) et un bootstrap par blocs
   (tire des blocs de séances consécutives, ce qui garde les grappes).

3. Biais à toujours rappeler dans un rapport : l'univers est celui des sociétés cotées AUJOURD'HUI
   (biais de survivance : les faillites et radiations manquent, ce qui flatte les stratégies qui achètent
   des titres en difficulté ou des petites valeurs).

Aucune dépendance (pas de numpy) : pistes_test.py tourne sans.
"""
import math
import random

FIXE_ORDRE_EUR = 1.0      # Trade Republic, par ordre
LIGNE_EUR = 400.0         # taille de ligne type (100 à 800 €)
ECART_DEFAUT = 0.001      # écart achat-vente aller-retour d'une grande valeur liquide (LS Exchange)

BIAIS_SURVIVANCE = ("Univers = sociétés cotées aujourd'hui : les sociétés disparues (faillites, rachats, radiations) "
                    "manquent, ce qui flatte surtout les stratégies sur petites valeurs ou titres en difficulté.")


def ecart_rt(dv_log10=None):
    """Écart achat-vente aller-retour (fraction) selon le montant échangé par jour, en log10 de dollars
    (moyenne 20 séances). None : grande valeur liquide. Sous 1 M$ par jour (log10 < 6) : titre écarté (nan)."""
    if dv_log10 is None:
        return ECART_DEFAUT
    try:
        dv = float(dv_log10)
    except (TypeError, ValueError):
        return ECART_DEFAUT
    if not math.isfinite(dv):
        return float("nan")
    if dv >= 8:
        return 0.001
    if dv >= 7.3:
        return 0.003
    if dv >= 6.7:
        return 0.006
    if dv >= 6:
        return 0.012
    return float("nan")


def fixe_rt(ligne_eur=LIGNE_EUR):
    """Part fixe d'un aller-retour (fraction) : 2 ordres à 1 €."""
    return 2 * FIXE_ORDRE_EUR / float(ligne_eur)


def aller_retour(ligne_eur=LIGNE_EUR, dv_log10=None):
    """Frais totaux d'un aller-retour, en fraction (0,006 = 0,6 %)."""
    return fixe_rt(ligne_eur) + ecart_rt(dv_log10)


REF = aller_retour()          # 0,006 : frais de référence, en fraction
REF_PCT = round(REF * 100, 4)  # 0,6 : les mêmes, en points de pourcentage


def texte_frais():
    return (f"frais réels Trade Republic : {FIXE_ORDRE_EUR:g} € par ordre sur une ligne de {LIGNE_EUR:g} € "
            f"plus l'écart achat-vente, soit {str(round(REF_PCT, 2)).replace('.', ',')} % par aller-retour pour un titre liquide")


# ---------------------------------------------------------------- statistiques robustes aux chevauchements
def _moy(x):
    return sum(x) / len(x)


def retards_auto(n):
    """Nombre de retards de Newey-West par défaut (règle de Newey et West, 1994)."""
    return max(1, int(4 * (n / 100.0) ** (2 / 9)))


def nw_t(x, retards=None):
    """t de la moyenne avec l'erreur type de Newey-West (noyau de Bartlett).
    `retards` : au moins la durée de garde moins 1 quand x est une série quotidienne de positions chevauchantes.
    Renvoie None si moins de 3 valeurs ou variance nulle."""
    x = [float(v) for v in x if v is not None and math.isfinite(float(v))]
    n = len(x)
    if n < 3:
        return None
    L = retards_auto(n) if retards is None else max(0, min(int(retards), n - 1))
    m = _moy(x)
    e = [v - m for v in x]
    s = sum(v * v for v in e) / n
    for l in range(1, L + 1):
        g = sum(e[i] * e[i - l] for i in range(l, n)) / n
        s += 2 * (1 - l / (L + 1)) * g
    if s <= 0:
        return None
    return m / math.sqrt(s / n)


def bootstrap_blocs(x, bloc=None, tirages=2000, graine=12345):
    """Bootstrap par blocs mobiles de la moyenne : garde les grappes de séances consécutives.
    Renvoie {"p": probabilité d'une moyenne <= 0 (unilatérale), "ic90": [bas, haut]} ou None."""
    x = [float(v) for v in x if v is not None and math.isfinite(float(v))]
    n = len(x)
    if n < 10:
        return None
    b = bloc or max(2, int(round(n ** (1 / 3))))
    b = min(b, n)
    rnd = random.Random(graine)
    nb = int(math.ceil(n / b))
    moys = []
    for _ in range(tirages):
        s, c = 0.0, 0
        for _ in range(nb):
            i = rnd.randrange(0, n - b + 1)
            blk = x[i:i + b]
            s += sum(blk); c += len(blk)
        moys.append(s / c)
    moys.sort()
    p = sum(1 for v in moys if v <= 0) / tirages
    return {"p": round(p, 4), "ic90": [moys[int(0.05 * tirages)], moys[int(0.95 * tirages) - 1]]}


def resume_serie(x, retards=None, bloc=None):
    """Résumé honnête d'une série d'écarts (dans l'ordre du temps) : n, moyenne, t naïf, t Newey-West, bootstrap."""
    x = [float(v) for v in x if v is not None and math.isfinite(float(v))]
    n = len(x)
    if n < 3:
        return {"n": n}
    m = _moy(x)
    sd = math.sqrt(sum((v - m) ** 2 for v in x) / (n - 1))
    out = {"n": n, "moy": m, "tNaif": (m / sd * math.sqrt(n)) if sd > 0 else None, "tNW": nw_t(x, retards)}
    bs = bootstrap_blocs(x, bloc)
    if bs:
        out["pBoot"], out["ic90"] = bs["p"], bs["ic90"]
    return out


def ols_nw(y, X, retards=None):
    """Moindres carrés avec covariance de Newey-West : coefficients, t robustes, R². Demande numpy."""
    import numpy as np
    y, X = np.asarray(y, float), np.asarray(X, float)
    n, k = X.shape
    b, *_ = np.linalg.lstsq(X, y, rcond=None)
    e = y - X @ b
    L = retards_auto(n) if retards is None else int(retards)
    Xe = X * e[:, None]
    S = Xe.T @ Xe
    for l in range(1, L + 1):
        G = Xe[l:].T @ Xe[:-l]
        S += (1 - l / (L + 1)) * (G + G.T)
    XtXi = np.linalg.pinv(X.T @ X)
    cov = XtXi @ S @ XtXi
    t = b / np.sqrt(np.maximum(np.diag(cov), 1e-30))
    r2 = 1 - (e @ e) / max(((y - y.mean()) ** 2).sum(), 1e-30)
    return b, t, r2
