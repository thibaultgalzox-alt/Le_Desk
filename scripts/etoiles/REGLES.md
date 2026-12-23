# Noter les entreprises en étoiles : règles du test, écrites AVANT tout résultat (23 déc. 2026)

Question : une note de 1 à 5 étoiles, calculée seulement avec ce qui était public à la date de la note, désigne-t-elle
des sociétés qui font mieux que l'indice sur 3 mois, 1 an ou 3 ans, frais réels compris ?

## Révision du 23 déc. 2026, 0h40, avant toute lecture de résultat (demande de tHIBS)
tHIBS précise : 5 étoiles doit être RARE et dire « tous les signaux sont au vert, dans le semestre » ; 1 étoile = « à fuir ».
La note principale devient donc un système d'accord entre trois juges, à horizon 6 mois. Les notes en cinquièmes du test B restent en second rang.

### Les trois juges (chacun en rang 0 à 100 dans l'univers du mois)
- Fondamentaux : moyenne des piliers Valeur 30, Qualité 35, Discipline 15, Progrès 20 (définis au test B, par secteur).
- Technique : moyenne égale de quatre rangs : cours 12 mois hors dernier mois, cours / moyenne 10 mois, cours / plus haut 12 mois, calme (volatilité 24 mois inversée).
- Climat (macro), trois feux : marché (SPY au-dessus de sa moyenne 10 mois), crédit (HYG/IEF au-dessus de sa moyenne 10 mois),
  secteur (rendement médian 6 mois du secteur hors du tiers le plus faible des secteurs). Vert = au moins 2 feux sur 3 dont le secteur.

### Drapeaux rouges
1. Pertes ET flux d'exploitation négatif sur 12 mois. 2. Nombre d'actions en hausse de plus de 10 % en un an.
3. Cours à plus de 50 % sous son plus haut de 12 mois. 4. Dettes totales > 90 % des actifs hors finance, avec perte sur 12 mois.

### Étoiles
- 5 : fondamentaux >= 80, technique >= 70, climat vert, aucun drapeau.
- 4 : fondamentaux >= 60, technique >= 50, aucun drapeau (et pas 5).
- 1 : (fondamentaux <= 20 et technique <= 30) ou au moins 2 drapeaux.
- 2 : (fondamentaux < 40 et technique < 50) ou 1 drapeau (et pas 1).
- 3 : tout le reste.

### Essais principaux (cohortes mensuelles gardées 6 mois, frais compris)
P1 : les 5 étoiles battent l'univers à poids égaux ET SPY. P2 : les 1 étoile font moins bien que l'univers à poids égaux (avant frais).
Un mois sans aucune 5 étoiles, l'argent de la cohorte reste en SPY.
Même critère de réussite que plus bas. Benjamini-Hochberg sur 8 essais (P1, P2 et les 6 du second rang).

### Essai de risque R, ajouté le 23 déc. 2026 après le développement mais AVANT l'ouverture de la période finale
Le développement montre déjà que les étoiles ne trient pas les gains. Question distincte : trient-elles le DANGER ?
Mesure : part des titres de chaque étoile qui perdent au moins 30 % dans les 6 mois (disparitions brutales comprises), contre l'univers du même mois.
Réussite : en période finale, 1 étoile au-dessus de l'univers et 5 étoiles au-dessous, t de Newey-West (6 retards) >= 2 dans les deux cas,
même signe sur le développement. Si c'est réussi, l'appli peut dire que la note trie le risque de forte chute, rien de plus.
Précision : première cohorte en juin 2012 (il faut un an de comptes pour les critères de progrès).

## Test A : 60 ans, sans biais de survivance (Ken French, base CRSP, sociétés disparues comprises)
- Portefeuilles 5x5 taille x critère : valorisation (BM), rentabilité (OP), investissement (INV), émissions d'actions (NI),
  accruals (AC), risque (VAR), dynamique 12-2. Seulement les deux plus grandes tranches de taille (4 et 5), pondération par capitalisation.
- 5 étoiles = moyenne égale des bonnes extrémités des 7 critères ; 1 étoile = moyenne des mauvaises ; 3 = tranche du milieu.
- Émissions : bonne extrémité = tranche 1 des émissions positives si les émissions nettes négatives sont à part, sinon la plus basse
  (émissions négatives = rachats = bonne extrémité).
- Frais : 0,6 % par aller-retour ; rotation supposée 60 % par an pour les critères annuels, 300 % par an pour dynamique et risque (mensuels).
- Développement juillet 1963 à décembre 1993 ; période finale janvier 1994 à la dernière date.
- Réussite : écart net contre le marché (Mkt) positif, t de Newey-West >= 2 sur la période finale.

## Test B : société par société, 2011 à 2026 (comptes SEC à leur date de dépôt)
- Univers à chaque fin de mois : les 1 500 plus grosses capitalisations des sociétés US déposant des 10-K/10-Q, cours >= 5 $,
  sociétés disparues COMPRISES (comptes de la SEC à l'époque, cours des fichiers « fails to deliver » de la SEC).
- Un compte n'est utilisable qu'à partir du lendemain de son dépôt. Comptes de plus de 200 jours (date de dépôt) : société non notée.
- Critères, chacun en rang de 0 à 1 dans son secteur (groupes SIC) :
  Valeur : bénéfice 12 mois / capi, flux de trésorerie libre / capi, chiffre d'affaires / capi, fonds propres / capi.
  Qualité : résultat opérationnel (à défaut résultat net) / actifs, marge brute / actifs, flux d'exploitation moins résultat net / actifs,
            dette sur actifs (inversée).
  Discipline : croissance des actifs sur 1 an (inversée), croissance du nombre d'actions sur 1 an (inversée).
  Dynamique : cours 12 mois hors dernier mois ; Progrès : hausse du bénéfice 12 mois sur 1 an / actifs, croissance du chiffre d'affaires.
  Risque : volatilité mensuelle sur 24 mois (inversée, 12 mois au moins).
  Pilier = moyenne des critères disponibles ; note = moyenne pondérée des piliers disponibles (4 piliers sur 6 au moins).
- Poids fixés d'avance (en %) :
  | horizon | Valeur | Qualité | Discipline | Dynamique | Progrès | Risque |
  | 3 mois | 10 | 20 | 0 | 40 | 20 | 10 |
  | 1 an | 25 | 25 | 15 | 20 | 5 | 10 |
  | 3 ans | 30 | 35 | 25 | 0 | 0 | 10 |
- Rang en cinquièmes de la note dans l'univers du mois (5 = meilleurs 20 %).
- Variante apprise (une par horizon) : chaque année, les poids des 6 piliers sont réappris (régression ridge du rang du rendement
  futur) uniquement sur les cohortes dont le résultat était déjà connu ; au moins 36 mois d'apprentissage.
- Portefeuille : une cohorte par mois à poids égaux, gardée 3, 12 ou 36 mois (cohortes qui se chevauchent), entrée à la clôture de fin
  de mois. Frais 0,6 % par aller-retour, comptés sur les lignes réellement changées au renouvellement.
- Société qui disparaît : dernier cours connu, puis trésorerie à 0 % jusqu'au renouvellement ; -30 % de plus si rien n'indique un rachat
  (cours final en baisse de plus de 50 % sur 12 mois ou inférieur à 2 $).
- Second rang : 6 essais (3 horizons x poids fixes ou appris) ; Benjamini-Hochberg à 5 % sur les 8 essais au total.
- Développement : cohortes et rendements jusqu'à décembre 2019. Période finale : janvier 2020 à novembre 2026, ouverte UNE fois,
  après gel du code. Les corrections de données sont permises avant l'ouverture, jamais un changement de critères ou de poids.

## Verdict
« La note prédit » seulement si, en période finale, les 5 étoiles d'un horizon :
1. battent SPY dividendes compris après frais, et
2. battent l'univers à poids égaux après frais avec t de Newey-West >= 2 et passent Benjamini-Hochberg, et
3. font mieux que les 3 étoiles, qui font mieux que la 1 étoile ;
et si les points 1 et 2 ont le bon signe sur le développement.
Sinon la note ne sert qu'à DÉCRIRE la solidité, et l'appli le dit clairement. QQQ est donné pour information.
Aussi donné, sans valeur de preuve : ce que donnent 20 titres tirés au hasard parmi les 5 étoiles (portefeuille réaliste).

## Limites connues d'avance
- Les critères viennent de la recherche publiée, qui a déjà vu une partie de ces années : le test est propre dans son calcul,
  pas dans le choix des idées. Environ 7 ans de période finale détectent seulement un gros écart (de l'ordre de 4 points par an).
- Actions US seulement.
