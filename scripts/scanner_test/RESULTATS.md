# Rendre le scanner utile : résultats (29 déc. 2026)

## Gains : ÉCHEC des 17 essais
Étude 2012 à 2019 (2014 à 2019 pour les modèles appris), écart moyen avec QQQ par panier de 10 titres. Aucun essai n'est positif après frais,
donc aucun n'a ouvert la période cachée (2020 à 2026 reste intacte pour ces 17 idées).
Avant frais, 14 essais sur 17 faisaient déjà moins bien que QQQ, un était à +0,1 % et deux dépassaient +0,25 % en deux semaines (surprises de
bénéfice : V1 +0,27 %, V2 +0,36 %), pour 0,72 % de frais. Détail : resultat-etudeG0.json, resultat-etudeGML.json, resultat-etudeV.json.

## Danger : le classement tient, le pourcentage annoncé non
Modèle gardé : volatilité 60 séances et comptes attendus (régression logistique, réapprise chaque année). Période cachée, 4,2 millions de cas :
- cinquième écarté : 41,2 % de chutes de 10 % en 10 séances ; les autres : 11,9 %. Chutes de 20 % : 2,1 % chez les gardés, 4,8 % dans tout l'univers.
- AUC 0,748 (critère 0,70 : tenu).

**Critères écrits d'avance qui ne sont PAS tous tenus, à ne pas cacher :**
- AUC d'au moins 0,65 chaque année : raté en 2020 (0,595), tenu de 2021 à 2026 (0,74 à 0,81). Le krach de mars 2020 a tout fait chuter ensemble.
- Calibrage à moins d'un quart : raté de peu pour un dixième (annoncé 21,4 %, observé 26,9 %). Le risque annoncé est en général trop bas.
- Un tiers de chutes en moins parmi les signaux du scanner : tenu pour le volume double seulement (-38 %) ; moyennes 50 et 200 jours et plus haut 3 mois
  -31 à -32 %, RSI bas -23 %. Sur les chutes de 20 %, la baisse va de 28 % (RSI bas) à 65 % (plus haut 3 mois).
- Écart net avec QQQ non dégradé : tenu partout. Amélioré de façon sûre pour deux signaux (moyenne 200 jours +0,38 point, t 3,5 ; plus haut 3 mois +0,26, t 2,4),
  mais ces signaux restent tous perdants contre QQQ après frais.

Regardé APRÈS l'ouverture, donc descriptif : en classant les titres jour par jour, l'AUC va de 0,76 (2020) à 0,83 (2024). C'est ce classement du jour que
le scanner utilise pour écarter ; l'appli montre un niveau et ce qui est arrivé aux titres de ce niveau, jamais une chance exacte.

Sociétés disparues comprises (cours SEC, 2020 à 2026) : même ordre, de 3,0 % de chutes (cinquième calme) à 26,7 % (dangereux), un cours tous les 15 jours environ.

## Limites
Volatilité = secousses, pas sens. Univers principal sans les sociétés disparues. Coefficients figés dans scripts/danger.py (appris jusqu'à fin 2025).
Preuve suivante : le suivi réel (data/danger, une photo par semaine ; signaux « écartés » dans meta/suivi.json).

## Titres européens : barre NON atteinte, niveau retiré (29 déc., 13h)
521 titres assez échangés (sur 748), 682 710 cas, janvier 2020 au 11 déc. 2026, coefficients américains tels quels, volatilité seule.
- AUC globale 0,666 pour 0,70 exigés : RATÉ. C'est le critère qui décide du retrait, fixé avant de télécharger l'historique.
- Classement du jour : AUC de 0,69 (2022) à 0,79 (2024), barre de 0,65 tenue chaque année. Cinquième dangereux 16,6 % de chutes contre 5,6 % pour les autres,
  au moins deux fois plus chaque année (le plus juste : 2020, 24,6 % contre 11,9 %). Tenus.
- Autres critères de D : AUC par année sous 0,65 en 2020 (0,49) et 2022 (0,62) ; dernier dixième annoncé 24,5 %, observé 18,8 % (écart d'un peu moins d'un quart, tenu).
- Le classement existe donc aussi en Europe, mais moins net, et les niveaux élevés y exagèrent le risque (niveau 5 : 41,7 % annoncés, 29,0 % observés).
- Conséquence : plus de niveau pour ces titres, le scanner les montre avec « Risque non évalué », et le cinquième écarté se calcule sur les seuls titres américains.
- Limites : sociétés cotées aujourd'hui seulement ; effet des résultats non testé en Europe, faute de dates passées gratuites.
Une relance devrait apprendre des coefficients européens et se juger sur des données futures : 2020 à 2026 est maintenant connu pour l'Europe.
