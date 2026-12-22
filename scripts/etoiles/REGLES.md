# Noter les entreprises en étoiles : règles du test, écrites AVANT tout résultat (23 déc. 2026)

Question : une note de 1 à 5 étoiles, calculée seulement avec ce qui était public à la date de la note, désigne-t-elle
des sociétés qui font mieux que l'indice sur 3 mois, 1 an ou 3 ans, frais réels compris ?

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
- Étoiles = cinquièmes de la note dans l'univers du mois (5 = meilleurs 20 %).
- Variante apprise (une par horizon) : chaque année, les poids des 6 piliers sont réappris (régression ridge du rang du rendement
  futur) uniquement sur les cohortes dont le résultat était déjà connu ; au moins 36 mois d'apprentissage.
- Portefeuille : une cohorte par mois à poids égaux, gardée 3, 12 ou 36 mois (cohortes qui se chevauchent), entrée à la clôture de fin
  de mois. Frais 0,6 % par aller-retour, comptés sur les lignes réellement changées au renouvellement.
- Société qui disparaît : dernier cours connu, puis trésorerie à 0 % jusqu'au renouvellement ; -30 % de plus si rien n'indique un rachat
  (cours final en baisse de plus de 50 % sur 12 mois ou inférieur à 2 $).
- 6 essais en tout (3 horizons x poids fixes ou appris) ; Benjamini-Hochberg à 5 % sur les 6.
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
