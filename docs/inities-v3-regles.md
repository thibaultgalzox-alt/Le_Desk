# Initiés v3 : règles fixées AVANT le calcul (29 déc. 2026)

Déjà testé et raté : grappes fraîches, grappes sous le prix payé (r1 à r6, 3 312 règles), et le « modèle C »
(aucun acquéreur au même mois les 3 ans d'avant, 1 035 titres, 2019 à 2026 : +0,5 pt par an, t 0,3).
Le modèle C ne suivait pas la définition de l'étude d'origine. La v3 teste donc ce qui n'a jamais été essayé.

## Données
Formulaires 4 de 2006 à aujourd'hui, opérations d'achat (P) ET de cession (S) par personne ; hors plans 10b5-1 déclarés ;
acquisitions de 10 000 $ et plus. Titres à 1 M$ échangés par jour et plus. Univers : sociétés cotées aujourd'hui (biais de survivance).

## Définition d'un initié routinier ou opportuniste (Cohen, Malloy et Pomorski, 2012)
Au 1er janvier de chaque année, on ne classe que les personnes ayant opéré (P ou S) dans une même société
pendant chacune des 3 années précédentes. Routinier : au moins un mois calendaire commun aux 3 années. Sinon opportuniste.

## Les 9 hypothèses, une seule version de chacune
| N° | Signal | Garde (séances) |
|---|---|---|
| S1 | acquisition par un opportuniste | 21 |
| S2 | acquisition par un opportuniste | 126 |
| S3 | S2 sans les seuls fonds à plus de 10 %, titres à 20 M$ par jour et plus | 252 |
| S4 | initié au bon palmarès : 3 acquisitions passées ou plus (mois distincts) dont le résultat à 126 séances est connu, écart moyen contre SPY positif avec t > 1 | 126 |
| S5 | retournement : personne qui a cédé dans les 24 mois d'avant, sans aucune acquisition sur cette période | 126 |
| S6 | 3 personnes ou plus en 30 jours, fonds exclus | 252 |
| S7 | silence rompu : 1re acquisition (100 000 $ et plus) dans la société depuis 3 ans, tous initiés confondus | 252 |
| S8 | évitement : les 100 titres les plus échangés, sauf ceux où 3 opportunistes ou plus ont cédé depuis 126 séances | mensuel |
| S9 | baromètre : part des sociétés avec acquisitions parmi celles avec acquisitions ou cessions (63 séances) ; si elle est dans les 20 % les plus hauts des 756 séances d'avant, exposition 2 au Nasdaq 100, sinon 1 | mensuel |

## Mesure
Panier égal décidé au dernier soir du mois, pris à l'ouverture suivante, revu chaque mois. Moins de 5 titres : le reste est en QQQ.
Frais : mesure_commune.py (1 € par ordre sur 400 €, plus écart selon liquidité), sur chaque entrée et chaque sortie.
S9 : contre une exposition constante de même moyenne, emprunt à 3 % par an, 0,6 % de frais par changement.

- **Critère A (utile)** : écart mensuel net contre QQQ.
- **Critère B (information)** : écart brut contre des titres comparables (même cinquième de liquidité, même tiers de performance sur 12 mois).
- Exploration : 2010 à 2018. **Période cachée : 2019 à décembre 2026.**
- Correction : p unilatérale par bootstrap de blocs de 3 mois du maximum des t sur les 9 hypothèses (max-t), critère par critère.

**Tient** : A et B positifs en exploration, et A et B positifs en période cachée avec p corrigée < 5 %.
**Piste** : seulement B dans ces conditions. **Échec** : tout le reste. Aucune règle ne sera retouchée après lecture.

Réserve : la période cachée 2019 à 2026 a déjà servi aux tests v2, on sait donc que les grappes simples y échouent.
Elle est cachée pour ces 9 règles, pas vierge. Contrôles du moteur : signaux tirés au sort (doit donner 0) et signal truqué (doit être détecté).
