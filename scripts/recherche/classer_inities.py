"""Table des initiés « sans habitude de calendrier » pour le radar (à refaire chaque mois de décembre).
Définition : docs/inities-v3-regles.md. Données : branche recherche-inities3-donnees.
  python3 scripts/recherche/classer_inities.py DOSSIER_DONNEES ANNEE [ANNEE...]  -> scripts/inities_classement.json"""
import json, os, sys
ICI = os.path.dirname(os.path.abspath(__file__)); sys.path.insert(0, os.path.join(ICI, ".."))
annees = [int(a) for a in sys.argv[2:]]
import inities_v3 as V
M, A, ces = V.charge()
T = {str(y): {} for y in annees}
for (q, t, y), c in V.classement(A, ces).items():
    if y in annees and c == "O":
        T[str(y)].setdefault(t, []).append(q.lstrip("0"))
for y in T:
    T[y] = {t: sorted(T[y][t]) for t in sorted(T[y])}
json.dump(T, open(os.path.join(ICI, "..", "inities_classement.json"), "w"), separators=(",", ":"))
print({y: (len(v), sum(map(len, v.values()))) for y, v in T.items()})
