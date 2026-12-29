# Rendre le scanner utile : règles du test, écrites AVANT tout calcul (29 déc. 2026)

Deux questions séparées, sur 1 jour à 2 semaines :
- **G (gains)** : une liste courte de titres peut-elle battre le Nasdaq 100 (QQQ, dividendes compris) après les frais de Trade Republic ?
- **D (danger)** : le scanner peut-il dire à l'avance quels titres risquent une forte chute dans les 2 semaines, et les écarter sert-il à quelque chose ?

## Données
Branche recherche-inities-donnees (collecte du 10 déc. 2026) : 4 530 sociétés cotées aux États-Unis, ouverture, clôture et montant
échangé chaque séance, 1er juin 2009 au 9 déc. 2026. Limites connues d'avance : sociétés cotées AUJOURD'HUI (les disparues manquent)
et ayant eu au moins un achat d'initié depuis 2007. Contrôle sur les disparues : cours de la SEC (« fails to deliver », deux par mois).

## Périodes
- Étude : signaux de janvier 2012 à décembre 2019. Période cachée : janvier 2020 au 9 déc. 2026, ouverte UNE fois, code figé.
- Modèles appris : réappris chaque 1er janvier sur le passé seul (3 ans au moins), 10 séances d'écart entre apprentissage et usage.
- Aveu : d'autres idées ont déjà été testées sur 2020-2026 dans ce projet. Ces douze-ci, non.

## Règles communes de G
- Univers du jour : montant échangé moyen (20 séances) d'au moins 20 M$ par jour, au moins 252 séances d'historique.
- Signal à la clôture, entrée à l'ouverture suivante, sortie à l'ouverture H séances plus tard, 10 titres à parts égales.
- Un panier chaque jour (paniers chevauchants) ; écart moyen avec QQQ sur les mêmes ouvertures ; t de Newey-West (au moins H retards).
- Frais : scripts/mesure_commune.py (1 € par ordre, ligne de 400 €, écart selon la liquidité), soit 0,6 à 0,8 % par aller-retour.
  « Avec garde » : un titre reste tant qu'il est dans les 30 premiers (révision toutes les 10 séances), frais payés sur les seuls changements.

| essai | règle | H |
|---|---|---|
| G1 | jours de peur (volatilité 20 j de QQQ au-dessus du 80e centile de son passé) : plus fortes baisses sur 5 séances, titres à 100 M$ par jour | 5 |
| G2 | même règle | 10 |
| G3 | baisse sans volume : baisse propre (hors marché) sur 5 séances la plus forte, volume 5 j sous la moyenne 60 j | 10 |
| G4 | afflux de volume sans mouvement : volume 5 j / 60 j le plus haut, mouvement 5 j inférieur à un écart type | 10 |
| G5 | saisonnalité : rendement moyen des mêmes 10 séances du calendrier les années passées (3 ans au moins) | 10 |
| G6 | tendance calme : hausse 12 mois hors dernier mois dans le meilleur cinquième, puis part de séances en hausse la plus forte, avec garde | 10 |
| G7 | tendance propre (hausse 12 mois hors dernier mois, marché retiré, divisée par sa volatilité), avec garde | 10 |
| G8 | hausse de nuit moins hausse de jour, 20 séances, la plus forte | 10 |
| G9 | modèle appris (LightGBM, rang du rendement 10 séances, tous les critères ci-dessus et ceux de D) | 10 |
| G10 | G9 avec garde | 10 |
| G11 | G9 parmi les titres hors du cinquième le plus dangereux (D) | 10 |
| G12 | G7 parmi la moitié la moins dangereuse (D), avec garde | 10 |

Verdict G : seuls les essais positifs après frais avec t >= 1,5 sur l'étude ont le droit d'ouvrir la période cachée. Les autres
sont abandonnés sans la regarder. En période cachée, un essai tient si l'écart net est positif, passe Benjamini-Hochberg à 5 %
(unilatéral, nombre d'essais ouverts) et reste positif dans chacune des deux moitiés.

## Règles de D
- Chute = une clôture au moins 10 % sous le cours du signal dans les 10 séances suivantes. Chute grave : 20 %.
- Univers : au moins 1 M$ par jour, 60 séances d'historique (tout ce que le scanner peut montrer).
- Trois candidats : volatilité 60 séances seule ; régression logistique ; LightGBM. Critères : volatilités 5, 20, 60, 250 séances, pire et plus
  forte séance sur 60, mouvements 5, 20, 60, 250 séances, écart au plus haut 250, montant échangé, afflux de volume, bêta, volatilité de QQQ,
  mouvement de QQQ sur 20 séances. Le plus simple est gardé si le suivant gagne moins de 0,01 d'AUC sur l'étude.
- D tient si, en période cachée : AUC >= 0,70, AUC >= 0,65 chaque année, et, par dixième, fréquence observée à moins d'un quart
  (en relatif) du risque annoncé pour les dixièmes où le risque annoncé dépasse 5 %.
- Utilité : signaux graphiques du scanner actuel (RSI bas, passage de la moyenne 50 j, de la moyenne 200 j, plus haut 3 mois, volume double),
  H = 10, avec et sans le cinquième le plus dangereux de l'univers. Utile si la part de chutes baisse d'au moins un tiers
  et si l'écart net avec QQQ ne se dégrade pas de façon significative (t > -2). « Améliore le gain » seulement si t >= 2, BH sur 5 signaux.
- Contrôle disparues : même tri fait avec les seuls cours de la SEC, sociétés disparues comprises ; l'ordre des cinquièmes doit rester le même.

## Deuxième vague de G (29 déc., 12h30, écrite après l'échec des 12 premières sur l'étude, avant tout calcul de celle-ci)
Aucun des 12 premiers essais n'ouvre la période cachée. Cinq pistes de plus, avec des données jamais utilisées ici pour un signal
de deux semaines (comptes trimestriels de la SEC à leur date de dépôt, secteurs). Mêmes univers, frais, périodes et barrière. Total : 17 essais.

| essai | règle | H |
|---|---|---|
| V1 | surprise de bénéfice : BPA du trimestre moins celui du même trimestre un an avant, divisé par l'écart type des 8 derniers écarts (4 au moins), plus fortes surprises parmi les 10-Q déposés dans les 3 dernières séances | 10 |
| V2 | V1 parmi les titres qui ont battu QQQ sur 5 séances et hors du cinquième le plus dangereux | 10 |
| V3 | retour face au secteur : mouvement 5 séances moins celui des voisins (code SIC à 2 chiffres, 5 titres au moins), les plus en retard, sans compte déposé depuis 10 séances | 10 |
| V4 | rattrapage : voisins les plus en hausse sur 5 séances, titre qui a bougé de moins d'un demi écart type | 10 |
| V5 | modèle appris G9 réappris sur les 300 titres les plus échangés, choix parmi les 100 premiers, avec garde | 10 |

Résultat de la deuxième vague : les 5 perdent aussi sur l'étude (meilleure : V2, +0,36 % avant frais, -0,37 % après). Aucun essai G
n'ouvre la période cachée. On arrête là : une troisième vague ne ferait qu'augmenter les chances d'un faux positif.

## Ajout à D (29 déc., 12h45, avant toute ouverture de la période cachée)
La volatilité 60 séances seule fait aussi bien que les modèles (AUC 0,784 contre 0,787 et 0,786) : elle est gardée, selon la règle.
Un seul complément est essayé, car le scanner connaît cette information : des comptes attendus dans les 10 séances. Date attendue sans regarder le
futur : dépôt du même trimestre un an avant, plus 364 jours. Modèle : volatilité, comptes attendus (oui ou non), produit des deux. Gardé si,
sur l'étude, il corrige un écart de calibrage d'au moins un cinquième (en relatif) entre titres avec et sans comptes attendus.
La période cachée est ensuite ouverte une fois pour ce modèle final et pour la volatilité seule.

Étude : sans ce complément, le risque des titres qui attendent des comptes était annoncé à 7,8 % pour 11,0 % observés ; avec, 11,2 %. Gardé.
**Code figé ici (12h50). La période cachée est ouverte juste après cet envoi, pour D seulement.**

## Titres européens (29 déc., 13h, écrit avant tout téléchargement d'historique européen)
Question : le niveau de risque appris sur des titres américains vaut-il aussi en Europe ? Rien n'est réappris.
- Titres : univers_eu.txt (Bibliothèque, sociétés cotées en Europe). Cours quotidiens Yahoo, 10 ans, dividendes compris. Sociétés cotées aujourd'hui seulement.
- Modèle : volatilité 60 séances seule, avec les coefficients américains de chaque année (resultat-danger-finale.json, « vol »), donc connus avant l'année jugée.
  Les dates de résultats passées ne sont pas disponibles gratuitement en Europe : cet effet n'est PAS testé.
- Même univers du jour (1 M$ par jour, 60 séances) et même chute (10 % en 10 séances). Janvier 2020 au dernier cours complet.
- Nettoyage fixé d'avance : une clôture isolée, à plus de 20 % de ses deux voisines qui sont elles à moins de 5 % l'une de l'autre, est une erreur de Yahoo et saute.
- Critères : ceux de D sont tous donnés, tenus ou non. Décision d'affichage : le niveau reste pour l'Europe seulement si
  (1) AUC globale >= 0,70, (2) AUC du classement du jour >= 0,65 chaque année, (3) le cinquième le plus dangereux du jour chute au moins deux fois plus que les autres, chaque année.
  Sinon il est retiré pour ces titres. S'il reste, l'appli montre les fréquences observées EN EUROPE, pour les niveaux qui ont au moins 1 000 cas.
