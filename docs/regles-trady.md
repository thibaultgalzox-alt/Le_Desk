# Les règles de TRADY, en une seule fiche

Fiche unique, rédigée le 18 déc. 2026 à partir du lisez-moi, de la mémoire du projet, du prompt du brief, du Worker et des workflows. Elle remplace toutes les règles dispersées. Toute nouvelle règle s'ajoute ICI, jamais ailleurs. Sections : 1 Écrire, 2 Données, 3 Brief, 4 Macro, 5 Agenda, 6 Scanner et initiés, 7 Santé et horloge, 8 IA et coûts, 9 Façon de travailler, 10 Contradictions tranchées, 11 Vérification quotidienne.

## 1. Écrire (tout texte affiché ou rédigé)
1. Tout en français simple, termes techniques expliqués en quelques mots. Jamais « risk-on », « dovish », « hawkish », « pricing » tels quels.
2. Aucun tiret cadratin ni demi-cadratin : virgules, deux-points, parenthèses.
3. Jamais de conseil d'achat ou de vente : mécanismes, scénarios, ce qui confirme ou invalide. Mots à éviter dans les fiches de la Bibliothèque : vend*, invendus, achat*, achète, acheteur, revend*, revente, racheter, opportunité, pouvoir d'achat. Aucun filtre automatique dans le Worker (retiré le 9 déc. à la demande de tHIBS, ne pas le remettre sans qu'il le demande) : la règle vit dans les consignes données aux IA.
4. Aucun texte rédigé ne cite de source, de média ou d'agence. Les sources vont seulement dans les champs source, sourceNom, lien, sources.
5. Phrases complètes avec mots de liaison, jamais télégraphiques (blocs « Attention », questions d'Apprendre).
6. « Attention » : seulement si pertinent, 0 à 2, 30 à 45 mots, taille réduite d'environ 20 %.
7. Pas de félicitations pour une action simple. Des faits, concis. Dire ce qui a été testé et ce qui ne l'a pas été.
8. Interface : jamais de case ni de texte d'attente vide (« non précisé »), une case sans contenu réel est masquée, pas d'information en double sur une carte, pas de dégradé ni d'arc-en-ciel (aplats, icônes, gros blocs), « Source » tout en bas.

## 2. Données (fiabilité)
1. On n'invente jamais un chiffre. Chaque chiffre vient d'une source nommée dans les données (comptes officiels SEC/ESEF, Yahoo, Alpha Vantage, Finnhub, dépôt). Sinon champ vide ou null.
2. Une valeur périmée n'est jamais réécrite avec la date du jour.
3. Une fiche de la Bibliothèque n'est visible que si elle est « fiable » (vert honnête : recoupement, fraîcheur, complétude, provenance). Non vert = cachée, sauf sa thèse développée, toujours lisible (accord de tHIBS du 22 déc. 2026 : elle s'appuie sur les résultats publiés, sourcés dans la thèse). Périmé = cours de plus de 10 jours, ratios non recalés de plus de 30 jours, comptes de plus de 220 jours (trimestriel) ou 560 jours (annuel).
4. En cas d'écart entre sources, la référence est le compte officiel (SEC, ESEF). Écart de 1 % ou moins : vert ; au-delà : orange ; chiffre clé hors tolérance : rouge ; jamais vert sans comptes.
5. Les BPA de la SEC sont ajustés des divisions d'actions. ADR, devises mélangées et séries interrompues : PER historique désactivé.
6. Toute fiche réimportée repart de la fiche en ligne et garde profil.description, profil.creation, chrono, these, sources, redacFr.
7. Les frais de TOUS les tests : Trade Republic, 1 € par ordre, soit 0,6 % par aller-retour (script mesure_commune.py, REF 0,6 %). Ne jamais coder de frais en dur.
8. Comparateur de concurrents (23 déc. 2026) : seulement de vrais concurrents (groupes tenus dans le_desk_data/scripts/concurrents_groupes.txt), des critères propres au métier et la même base de calcul pour tout le groupe. Une fiche non fiable n'y entre qu'avec ses chiffres recoupés un par un, avec la mention « chiffres partiels ». Le cours (PER et autres) est montré, jamais noté. On dit qui est devant « sur ces chiffres », jamais quoi faire.
9. Notes en étoiles (23 déc. 2026, demandées par tHIBS) : calculées chaque matin par le_desk_data/scripts/etoiles.py, sans IA, règles dans scripts/etoiles/REGLES.md, seuils jamais retouchés après coup. La note trie le risque de forte chute, elle ne prédit pas les gains (test à l'aveugle, scripts/etoiles/RESULTATS.md) : l'appli le dit toujours. Le journal data/etoiles/ (un relevé par séance de Bourse, une photo complète par semaine, format dans son LISEZ-MOI.md) n'est jamais réécrit ; tout changement de règles change VERSION dans etoiles.py. Les événements de l'Agenda affichés à côté n'entrent pas dans la note.

## 3. Brief du matin (un seul brief : rappel d'hier puis aujourd'hui, depuis le 19 déc. 2026)
1. Une seule tâche Claude planifiée : trig_01YRRMUap7tF46uaWyxPgwfz (remplace trig_014PtqUTS6XeZKzBE5ngLjpT et trig_018bxNMpoGWqkR2Ammbk4UZa le 19 déc. 2026), 7h45 Paris, du lundi au vendredi, nouveau fil à chaque passage. Consigne en cours : /mnt/project-files/brief/consigne-brief-v6.txt (22 déc. 2026). Pour la changer : modifier la tâche sur place.
2. Elle lit et écrit seulement le dépôt le_desk_data : data/briefs/latest.json seul (champ hier = rappel de la séance de la veille ; plus de soir.json). La macro est tenue par le serveur seul, la tâche n'y touche plus. Jamais l'artefact, jamais le lisez-moi, jamais data/charts, meta ou scenarios, jamais Le_Desk.
3. Contenu (22 déc. 2026, demande de tHIBS) : 2 paragraphes hier, 2 aujourd'hui, 2 à 4 « dossiers » (À la une) et 6 à 8 « secteurs ». Matière : scripts/matiere_brief.py du dépôt le_desk_data, lu en entier (journal depuis la dernière séance, pas seulement celui du jour). Un titre de dépêche est une piste : on ouvre l'article et on vérifie sa date. Économie : 6 recherches et 8 pages au plus, aucune relance, aucune carte, aucun autre fil rouvert.
4. Le brief doit TOUJOURS être publié. Une donnée macro manquante n'est jamais un échec. Seul un échec d'écriture dans le dépôt est un vrai échec.
5. Envoi non destructif : git pull --rebase puis push, 3 essais, repli par l'API GitHub contents. Jamais reset --hard, push --force ni clean. On garde le resultat déjà écrit par le serveur dans la semaine.
6. L'Agenda du brief vient du journal d'événements. Les scénarios (pourquoi, siPlusHaut, siPlusBas) sont écrits par le serveur, pas par le brief.
7. Filet : si latest.json n'a pas la date du jour à 8h30 Paris (jour ouvré), le Worker écrit un brief de secours par IA gratuites (marqué secours:true, tout nombre doit venir des données, 4 essais par jour).
8. Une limite d'usage de l'abonnement Claude fait échouer le brief : ce n'est pas un bug. Aucun brief n'est relancé automatiquement.

## 4. Macro
1. Depuis le 18 déc., la macro de marché est tenue à jour par le serveur seul (scripts/macro.py, workflow macro.yml, créneaux 8h10, 9h35, 12h05, 18h00, 23h05 en semaine : clôtures Yahoo, Bundesbank, Stooq, taux 2 ans et courbe du Trésor). Le brief ne gère plus la macro de marché (sa consigne l'écrit encore : à retirer à la prochaine création de tâche). En secours le brief garde l'ancienne valeur avec sa date, jamais la date du jour.
2. Une ligne est « à jour » (champ ajour) quand sa date égale la dernière clôture de sa source. Retard seulement si aucune source et plus vieille que la veille ouvrée. Un seul bloc retard, jamais en double. Indicateurs mensuels (CPI, PCE, chômage, inflation euro) : mis à jour seulement à la nouvelle publication.

## 5. Agenda, analyses, scénarios
1. Une carte par événement (le CPI fusionné, une date limite 10-Q et son dépôt SEC = une carte). Six types fixes plus initié, communiqué, dépêche, mouvement.
2. Toute carte publiée ou déposée doit lire seule le contenu réel (communiqué, 10-Q) et produire l'analyse de son importance. Un contrôle automatique (la vigie, toutes les 3 min) relance jusqu'à 3 fois puis signale. Corriger toujours la cause générale, jamais le seul cas.
3. Importance (22 déc. 2026) : calculée par le veilleur (pertinence, journal.py), jamais recopiée du calendrier ni du brief ; les données de niche (porc, adjudications, crédit immobilier MBA) sont 1/3 sans analyse. 3/3 = Claude Sonnet 5.5, 1/3 et 2/3 = Claude Haiku 5.5 qui écrit, se relit, corrige, et en dernier recours n'écrit que les faits ; IA gratuites en secours. Plafond 1 $ par mois en tout, dont 0,60 $ de Sonnet au plus (ensuite les 3/3 passent sur Haiku).
4. Chaque analyse : 200 à 1 100 caractères, chiffre et ticker présents dans les données, aucune source citée. Un avis NT 10-Q déposé plus de 2 jours avant l'échéance = délai prolongé, on attend le vrai rapport.
5. Journal de l'Agenda (bloc en bas de l'Agenda) : publiés, analyses dues, délais, et fiche de chaque info manquante avec sa cause. Retard : Publié après 15 min, analyse après 30 min.
6. La réaction mesurée est masquée dans l'Agenda (RX_AGENDA_ON = false) : jamais de cause présumée.
7. Tout dépôt officiel d'un titre de la watchlist (8-K, 6-K, 13D, retard) est montré et analysé, sauf la routine et les pièces jointes seules, et jamais avant que son texte soit lu.
8. Chiffre macro absent de TradingView : seconde source MQL5, seulement si pays, indicateur, variante et heure concordent. Sinon la carte dit « pas encore publié ».
9. Ordre des cartes d'un jour (demandé par tHIBS le 22 déc. 2026) : ce qui est tombé dans la nuit (de 0h à 6h, heure de Paris) est toujours tout en haut, dans l'ordre des heures ; ensuite 3/3, 2/3, 1/3, puis l'heure. Une carte sans heure sûre garde sa place.

## 6. Scanner, initiés, mesure honnête
1. Scanner : GitHub Actions 7h10, du lundi au samedi, sans IA. Avant lui, danger.py écarte le cinquième des titres le plus exposé à une chute de 10 % en 2 semaines ; afficher un niveau de risque, jamais une chance exacte ni un gain attendu. Initiés groupés : 11h20 et 13h50 en semaine (formulaire 4, achats code P, au moins 10 k$, hors plans 10b5-1, grappe de 30 jours). Mesure honnête : 7h30 du mardi au samedi. Le veilleur du journal : toutes les 5 min de 8h à 22h30, puis jusqu'à 4h.
2. Ce sont des radars d'information, sans promesse : les tests à l'aveugle les ont déclarés non prouvés après frais. Pistes de l'Accueil EN PAUSE jusqu'à ce que tHIBS dise de les remettre (lui rappeler).
3. Tout test de signal : seuils fixés avant, sans regarder le futur, frais 0,6 %, correction Benjamini-Hochberg, contre un indice bas coût comme référence.
4. Notifications : seulement Firebase (FCM) ; Web Push coupé. Alerte initiés seulement pour PDG, dir. financier ou au moins 3 initiés.
5. Mes idées (23 déc. 2026, demandé par tHIBS) : l'appli écrit data/idees/main.json, le serveur data/idees/mesures.json (scripts/idees.py, 22h35 et 6h20), jamais l'inverse. Titre, sens, départ et échéance sont figés ; une idée ne s'efface plus après 24 h et une idée arrêtée reste mesurée jusqu'au bout. Bourse fermée : départ à l'ouverture suivante. Comparaison au Nasdaq 100 (QQQ), dividendes et devise compris, frais du moteur commun. Une raison n'est jugée qu'à partir de 10 idées finies sur 6 périodes qui ne se chevauchent pas, avec correction de Benjamini-Hochberg ; avant, on écrit « trop tôt pour conclure ». Ne pas changer ces seuils en regardant les résultats.

## 7. Santé et horloge
1. Horloge unique : le Worker desk-agenda lance lui-même les workflows (les crons de GitHub n'ont jamais démarré). Le Worker se déploie tout seul à chaque envoi sur main de cloudflare/agenda-worker.js, jamais de code à coller.
2. data/meta/sante.json toutes les 15 min compare chaque étape à son heure attendue. Retard de plus d'une heure : notification, une fois par jour par étape.
3. Compteurs et santé : écriture GitHub au plus toutes les heures (compteurs) ou 14 min (santé). Jamais toLocaleString ni Intl en boucle dans le Worker.

## 8. IA et coûts
1. Priorité absolue : économiser les jetons (tHIBS a perdu 28 % puis 50 % de session en un jour). Une seule tâche Claude planifiée. Le routinier passe sur le serveur (Cloudflare, GitHub Actions).
2. API Claude payante seulement pour les analyses de l'Agenda (Sonnet et Haiku), plafond de 1 $ par mois (5.3), crédit restant à faire durer. Le brief sur API payante est annulé. Sinon : IA gratuites (Groq, Gemini, Mistral Experiment, Cerebras sans auto-recharge). Quotas gratuits épuisés = analyses en retard, ce n'est pas un bug de code.
3. Assistant flottant : Worker /ia, Gemini puis Groq gratuits. Cartes d'Apprendre : lien Claude pré-rempli, jamais d'API.

## 9. Façon de travailler (pour Claude)
1. Questions à tHIBS par cartes de décision. Étapes pour lui : toujours le lien direct, jamais une clé recopiée ou conservée.
2. Retouches d'interface regroupées en un lot, dans un fil neuf et court, avec fichier et endroit précis. Jamais dans un vieux fil chargé. Pas de capture ni de test téléphone sauf demande.
3. Chaque envoi sur main de Le_Desk touchant l'appli change DESK_VER (index.html) et version.txt, puis on prévient de recharger.
4. Le lisez-moi se met à jour sur place dans /mnt/project-files, sans le renvoyer en pièce jointe.
5. Corriger la cause, jamais un pansement. Chaque fonctionnalité est un modèle qui s'affine.
6. Prévenir tHIBS s'il privilégie le visuel aux fonctionnalités ou croit l'appli finie ; le pousser au-delà de ses connaissances.
7. Tests : relancer seulement ce qui a échoué.

## 10. Contradictions tranchées le 18 déc. 2026
| Avant | Décision |
|---|---|
| Lisez-moi : renvoyer le lisez-moi en pièce jointe | Mise à jour sur place, sans renvoi (9.4) |
| Lisez-moi : l'artefact Le Desk se met à jour à chaque publication | L'artefact n'est plus la source ; tout passe par le_desk_data (3.2) |
| Macro écrite par le brief | Le serveur seul, 5 fois par jour (4.1) |
| Objectif de départ : « conseiller sur d'éventuels achats » | Jamais de conseil d'achat (1.3), décision de tHIBS |
| Filtre anti conseil dans le Worker | Supprimé le 9 déc., la règle reste dans les consignes (1.3) |
| Frais de 0,3 %, 0,4 %, 0,6 % selon les tests | 0,6 % partout (2.7) |
| Mesure « chaque samedi » | Mardi à samedi 7h30, l'horloge fait foi (6.1) |
| Initiés « alerte » v1 | Radar d'information sans promesse (6.2) |
| Plusieurs tâches Claude (miroir, bilan du soir, rattrapage) | Une seule : le brief 7h45 (3.1) |
| Web Push et FCM | FCM seul (6.4) |

## 11. Vérification quotidienne
Le script scripts/controle_regles.py (dépôt Le_Desk) relit les données et contrôle les règles qui se mesurent : brief du jour publié, aucun tiret cadratin, macro à jour, analyses sans retard, santé verte, scanner et initiés passés. Il tourne à 8h45 (jours ouvrés, lancé par l'horloge du serveur, workflow controle-regles.yml), écrit data/meta/regles.json avec, pour chaque règle, vert ou rouge et la raison, et la santé affiche une étape « Règles de TRADY » qui passe en retard (notification) si une règle est rouge.

## Ajouter ou changer une règle
1. L'écrire ici, dans la bonne section, avec la date et la raison en une ligne.
2. Si elle se mesure, ajouter son contrôle dans controle_regles.py.
3. Si elle touche le prompt du brief, modifier la tâche sur place et mettre à jour brief/consigne-brief-v6.txt.
