# Note en étoiles : résultats (23 déc. 2026)

Règles figées dans REGLES.md. Période finale (janvier 2020 à novembre 2026) ouverte une seule fois, code gelé au commit 5af6a5f.

**Verdict : la note ne prédit pas les gains. Elle trie nettement le risque de forte chute.**

## Les étoiles, gardées 6 mois (rendement par an, frais compris)
| | 2012 à 2019 | t contre l'univers | 2020 à 2026 | t contre l'univers |
|---|---|---|---|---|
| 5 étoiles | 12,9 % | -0,4 | 11,9 % | 0,5 |
| 4 étoiles | 12,5 % | -1,0 | 11,9 % | 0,4 |
| 3 étoiles | 13,3 % | -0,2 | 9,9 % | -0,7 |
| 2 étoiles | 11,1 % | -2,8 | 10,2 % | 0,1 |
| 1 étoiles | 12,1 % | -0,0 | 4,0 % | -0,8 |
| Univers à poids égaux (sans frais) | 13,3 % | | 10,6 % | |
| S&P 500 (SPY) | 14,4 % | | 14,2 % | |
| Nasdaq 100 (QQQ) | 18,6 % | | 18,4 % | |

## Part des titres perdant au moins 30 % en 6 mois
| | 2012 à 2019 | t | 2020 à 2026 | t |
|---|---|---|---|---|
| 5 étoiles | 2,3 % | -4,1 | 3,0 % | -8,2 |
| 4 étoiles | 2,2 % | -5,5 | 3,8 % | -6,5 |
| 3 étoiles | 3,4 % | -6,3 | 5,8 % | -3,9 |
| 2 étoiles | 5,7 % | 4,6 | 10,3 % | 6,8 |
| 1 étoiles | 12,2 % | 6,0 | 19,4 % | 5,6 |
| Univers | 4,5 % |  | 8,0 % |  |

## Second rang : les 5 meilleurs cinquièmes, période finale (net par an)
- 3 mois, fixe : 12,1 % contre 10,5 % pour l'univers et 14,2 % pour SPY (t 0,5)
- 3 mois, appris : 8,0 % contre 10,5 % pour l'univers et 14,2 % pour SPY (t -0,9)
- 12 mois, fixe : 11,7 % contre 10,8 % pour l'univers et 14,2 % pour SPY (t 0,3)
- 12 mois, appris : 7,5 % contre 10,8 % pour l'univers et 14,2 % pour SPY (t -1,1)
- 36 mois, fixe : 11,2 % contre 10,5 % pour l'univers et 14,2 % pour SPY (t 0,3)
- 36 mois, appris : 8,1 % contre 10,4 % pour l'univers et 14,2 % pour SPY (t -0,8)

## Test A, Ken French
5 étoiles contre le marché, net par an : 13,3 % contre 10,8 % de 1963 à 1993 (t 4,9), puis 11,5 % contre 10,9 % de 1994 à 2026 (t 0,6). L'avantage a disparu.

## Limites
- L'essai de risque a été ajouté après la lecture du développement, avant l'ouverture de la période finale.
- Le risque est en bonne partie celui des titres déjà très agités ou déjà en forte baisse : c'est attendu, et c'est utile.
- Sociétés américaines seulement, parmi les 1 500 plus grosses, cours d'au moins 5 $. Dans l'appli, la note est aussi donnée à des sociétés plus petites ou étrangères : non testé.
- L'appli recalcule les critères depuis les fiches (secteurs Yahoo, exercices annuels pour la trésorerie), le test depuis les dépôts SEC : mêmes règles, sources un peu différentes.
- Cours des sociétés disparues relevés à quelques jours près de la fin du mois ; scissions et liquidations comptées comme des baisses.
