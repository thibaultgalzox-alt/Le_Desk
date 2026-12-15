# TRADY (Le Desk) : description complète du projet

Document de référence, rédigé le 15 décembre 2026. Aucune valeur de clé n'y figure : seuls les noms des secrets et l'endroit où les saisir sont indiqués. Le journal détaillé, chronologique, reste le fichier `lisez-moi-le-desk.md` du dossier partagé du projet.

## 1. Vue d'ensemble

- **Quoi** : outil d'investissement personnel de tHIBS (débutant en finance). Il consulte des titres, apprend, suit un agenda économique, lit des analyses fondamentale et technique, et dispose d'un assistant IA. Nom affiché « TRADY » depuis le 9 déc. 2026 ; dépôts, URL, Worker, paquet Android et clés de stockage gardent « desk ».
- **Objectif** : viser à battre l'efficience du marché, ou au moins la frôler, horizon court terme (1 jour à 2 semaines), avec un « mange-tout » de connaissances fiables en petites doses quotidiennes. Les tests faits à l'aveugle sont sévères : la plupart des signaux échouent après frais (voir section 9).
- **Règles de travail** : tout en français, aucun tiret cadratin, jamais de conseil d'achat ou de vente (mécanismes, scénarios, ce qui confirme ou invalide), dire ce qui a été testé ou non, corriger la cause générale et jamais le seul cas, économiser les tokens de l'abonnement Claude.
- **Courtier** : Trade Republic, 1 € par ordre, soit environ 0,6 % par aller-retour sur des lignes de 100 à 800 €. Les mesures de signaux utilisent ce coût.

## 2. Architecture

```
Sources de données (Yahoo, SEC EDGAR, Finnhub, TradingView calendrier, Nasdaq, DOL, Census, Fed, BCE, RSS)
        |
        v
Worker Cloudflare « desk-agenda » (cron chaque minute, horloge unique, IA gratuites, API Claude)
        |  écrit via l'API Git de GitHub
        v
Dépôt privé le_desk_data  (data/<collection>/<id>.json)  <---  GitHub Actions (veilleur, scanner, initiés, mesure, officiel...)
        |
        v
PWA « Le_Desk » (GitHub Pages)  ->  APK Android (Capacitor) qui charge le site en ligne
```

- **Appli (PWA)** : dépôt public `Le_Desk`, publiée sur https://thibaultgalzox-alt.github.io/Le_Desk/ . Envoi direct sur `main`, sans PR. À chaque envoi touchant l'appli, on change `DESK_VER` (index.html) et `version.txt` ; Réglages affiche la version et un bouton « Forcer la mise à jour ».
- **Données** : dépôt privé `le_desk_data`, un fichier JSON par document.
- **Serveur** : Worker Cloudflare gratuit `desk-agenda`, déployé tout seul par GitHub Actions (« Déployer le serveur Cloudflare ») à chaque envoi sur `main` de `cloudflare/agenda-worker.js`. Ne jamais faire coller le code à la main.
- **Horloge** : le cron du Worker déclenche aussi les workflows GitHub Actions (`workflow_dispatch`), car les crons « schedule » de GitHub n'ont jamais démarré sur ce dépôt.
- **Santé** : `data/meta/sante.json` toutes les 15 min compare 8 étapes (brief, macro, graphiques, veille, bilan, scanner, initiés, mesure) à leur heure attendue ; une pastille ronde dans la barre du haut est verte ou rouge ; une ligne « Brief du matin » propose « Forcer » (lien vers le projet Claude).
- **Journal d'événements** : `data/journal/` un fichier par jour, types fixes (chiffre_macro, banque_centrale, resultats, depot_reglementaire, evenement_societe, conference, initie, communique, depeche, mouvement). Tous les écrans (Agenda, « Ça bouge », « Pourquoi ça bouge ») le lisent.

## 3. Fonctionnalités de l'appli

| Écran | Contenu |
|---|---|
| Accueil | « Bonjour Thibault », anneau de routine, sommaire (brief du matin, hier soir, scanner, initiés groupés), brief, macro en un coup d'œil, cartes « Attention », météo du marché (emoji à droite de TRADY), « Ça bouge ». Les « pistes hyper intéressantes » sont EN PAUSE (`PISTES_ON=false`) tant que scanner et initiés ne sont pas au point. |
| Watchlist | Titres suivis, cours Yahoo en direct, carte du marché (bouton Blocs), alertes de prix façon plateformes de trading avec sonnerie (APK appli-v5), barre de recherche. |
| Agenda | Une carte par événement, 6 types fixes, heure en haut à gauche, Attendu ou « La question », Publié, scénarios « si plus haut / si plus bas », analyse selon l'importance, étiquettes perso, journal de l'Agenda (taux publié/déposé, analyses dues, délais, fiche de chaque info manquante). |
| Analyse | 1 325 fiches de la première Bibliothèque (extension à 2 305 le 10 déc.) classées par place de cotation, fiche : fondamentaux, graphique, consensus des analystes, texte FR, statut de vérification, comptes officiels. Onglet Fondamentaux par le Worker `/fond` quand il n'y a pas de fiche. Seules les fiches vertes sont visibles ; les autres s'ouvrent au passage au vert. Bloc « Où ça coince » pour la fiabilité des données. |
| Apprendre | 138 fiches, 16 parcours, 3 niveaux (`apprendre/lib-1 à 4.js`, `app.js`). Moteur de maîtrise caché (mémoire FSRS, niveau Elo par thème), QCM à 4 choix illimité, 61 modèles de calcul, calculette, formulaire « Ta façon d'apprendre ». Sans IA. |
| Scanner | Signaux techniques, suivi à J+1, J+5, J+10 contre QQQ, mesure honnête (QuantStats, Ken French). |
| Initiés groupés | Radar d'information (sans promesse) sur les achats groupés d'initiés cotés US, notification seulement si PDG, directeur financier ou 3 initiés et plus. |
| Trader | Portefeuille, plans de trade, journal. À refaire plus tard en vrai suivi de portefeuille. |
| Assistant IA | Barre flottante qui répond sur place via `/ia` (voir section 5). Les cartes d'Apprendre ouvrent un lien Claude pré-rempli (jamais d'API). |
| Réglages | Saisie des clés par appareil (5 touches en haut à droite), version, mise à jour forcée. Les clés ne sont jamais conservées ailleurs. |

## 4. Worker Cloudflare « desk-agenda »

Code : `Le_Desk/cloudflare/agenda-worker.js`. Routes principales :

- Cours et recherche : `/yq`, `/ys`, `/yh` (Yahoo), `/fh` (Finnhub), `/fond` (fondamentaux Finnhub + SEC), `/fred`, `/earnings-surprise`.
- Assistant : `/ia`, modèles : `/models`, `/groq-modeles`, `/cerebras-modeles`, `/mistral-modeles`.
- Agenda : `/analyse-test`, `/analyse-go`, `/analyse-annuler`, `/scenarios-test`, `/scenarios-go`, `/evenement-test`, `/veille-test`, `/veille-go`, `/journal-analyses-go`.
- Pourquoi ça bouge : `/pourquoi-test`, `/pourquoi-go`.
- Brief de secours : `/brief-secours-test`, `/brief-secours-go`.
- Données et graphiques : `/graphiques-test`, `/graphiques-go`, `/meteo-test`, `/meteo-go`, `/mesure-donnees`, `/mesure-copier`.
- Santé et horloge : `/sante`, `/sante-go`, `/horloge-go`, `/relais-gh` (relais des écritures des Actions, jeton OIDC GitHub vérifié, liste blanche de fichiers).
- Notifications : `/push-test`, `/alertes-test`, `/vapid`, `/inities-notifier`.
- Diagnostic général : adresse du serveur + `?test=1`. Pas de `toLocaleString` ni de fuseaux Intl dans le code (le plan gratuit coupe à « exceeded resource limits »).

**Travaux du Worker** : analyse après le chiffre (API Claude), scénarios de l'Agenda (IA gratuites relues), graphiques du soir (dès 22h08 Paris, 5 titres par minute), « Pourquoi ça bouge » (journal `data/pourquoi/`, bilan prévu vers le 10 janv. 2027), météo du marché toutes les 30 min, alertes de prix, suivi en direct des événements sans chiffre, horloge, santé, brief de secours.

## 5. IA, API et sources de données

**Modèles et fournisseurs**

| Fournisseur | Usage | Secret (nom seulement) | Coût et limites |
|---|---|---|---|
| Claude API (Sonnet 5.5 sans réflexion) | Analyse après le chiffre, analyses 3/3 de l'Agenda | `ANTHROPIC_KEY` | Payant, crédit 5 $ chargé le 2 déc. ; environ 1 centime par analyse ; seule utilisation de l'API payante acceptée par tHIBS ; plafond `AN_MAX_JOUR`. |
| Gemini (flash, flash-lite) | Assistant, scénarios, débat d'IA, brief de secours | `GEMINI_KEY` | Gratuit, quotas variables ; Google peut utiliser les questions. |
| Groq (gpt-oss-120b, 20b) | Secours de l'assistant, relecture | `GROQ_KEY` | Gratuit, limite passée à 100 requêtes/jour le 14 déc. |
| Cerebras, Mistral | Débat d'IA, relecteurs | `CEREBRAS_KEY`, `MISTRAL_KEY` | Gratuits, quotas souvent épuisés. |
| Réglages : `IA_MAX_JOUR` 300, `IA_MAX_MINUTE` 8, compteur `data/meta/ia.json`, `GEMINI_MODELES`, `GROQ_MODELES`, `SCEN_MAX_JOUR`, `SCEN_RELECTEURS`, `SCEN_RECHERCHE` | | | |

**Données de marché**

| Source | Utilisée pour | Remarque |
|---|---|---|
| Yahoo Finance | Cours, graphiques, profils, dépêches, cours 5 min | Bloqué depuis le cloud Claude, appelé par le Worker, les Actions et le PC. |
| SEC EDGAR (data.sec.gov, flux des dépôts, index trimestriels) | Comptes officiels, 8-K, 10-Q, formulaire 4, NT 10-Q | Refuse Cloudflare : passe par GitHub Actions. Secret Actions `SEC_CONTACT`. |
| ESEF (comptes européens) | Comptes officiels hors US | Voir `comptes-officiels`. |
| Finnhub | Cours US, profils, logos, métriques, recherche | `FINNHUB_KEY`, gratuit : actions US seulement, Europe refusée (403), environ 25 appels/min. |
| TradingView | Calendrier économique (sans clé) ; export manuel CSV du screener pour l'Europe | Jamais d'extraction automatique du screener. |
| Nasdaq.com | Calendrier des résultats, 2e source de cours | |
| DOL, Census, Fed, BCE, BLS, BEA | Chiffres macro à la minute | `BLS_KEY`, `BEA_KEY`. |
| Alpha Vantage | Secours, taux, pétrole, consensus à la demande | Gratuit, 25 requêtes/jour. |
| Twelve Data | Mini courbes, secours graphiques | Gratuit, 800/jour, 8/min. Statistics payant. |
| StockAnalysis | 2e source de la vérification | PC. |
| Binance | Crypto en direct | Sans clé. |
| Google et Bing Actualités | Suivi des événements sans chiffre | Google refuse parfois (503). |
| Écartés | CNBC (refuse la France), Financial Datasets (solde 0 $) | |

**Notifications** : Firebase Cloud Messaging seulement (secret `FCM_SA`), abonnements dans `data/meta/push.json`. Web Push coupé le 9 déc. 2026.

**Autres secrets** : Cloudflare : `GH_TOKEN`, `GH_ACTIONS_TOKEN` (jeton fin « desk-horloge »). GitHub (Le_Desk) : `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `SEC_CONTACT`, `FCM_SA`. Jeton de l'appli : saisi dans Réglages, non relisible, à recréer sur https://github.com/settings/personal-access-tokens/new (dépôt le_desk_data, Contents lecture et écriture).

## 6. Tâches automatiques

| Tâche | Où | Quand (Paris) |
|---|---|---|
| Brief du matin | Tâche Claude `trig_01SHqTdYyYnfNTSPpkDWWiUD` (allégée le 15 déc. : lit et écrit seulement le_desk_data, 4 WebSearch max, textes courts, s'arrête sans relance en cas d'erreur) | 7h45, lundi à vendredi |
| Brief de secours | Worker `briefSecours` (IA gratuites, nombres contrôlés, marqué `secours:true`) | Dès 8h30 si le brief du jour manque ; 4 essais par jour |
| Veilleur du journal | Actions `journal.yml`, lancé par l'horloge | 7h00 matin, toutes les 5 min de 8h00 à 22h30, puis toutes les 10 min jusqu'à 4h pour la SEC |
| Scanner | Actions `scanner.yml` | Chaque matin 7h10, sans IA |
| Initiés groupés | Actions `inities.yml` (branche `donnees-inities`) | 11h20 et 13h50 en semaine |
| Mesure honnête | Actions `mesure.yml` | 7h30 mardi à samedi |
| Pistes (mesure) | Actions `pistes.yml` | Samedi 9h |
| Où ça coince, comptes officiels, macro | `coince.yml`, `officiel.yml`, `macro.yml` (le_desk_data) | À chaque envoi sur `data/lib` ou à la demande |
| Graphiques du soir, météo, santé, alertes | Worker | 22h08 (graphiques), 30 min (météo), 15 min (santé) |
| Android | `appli-android.yml` | À la demande, APK dans les Releases GitHub |

Supprimées à la demande de tHIBS (économie de tokens, 8 et 15 déc.) : miroir artefact vers le_desk_data, rattrapage du brief, bilan du soir, analyse après le chiffre par abonnement, comptes SEC par Claude, ancien brief `trig_018us9...` et `trig_012VYD...`. Un brief sur API payante a été envisagé puis annulé (environ 8 $/mois).

**Pièges connus** : la tâche Claude ne se modifie pas par `update_trigger` pour les tâches à fil neuf (créer une nouvelle puis supprimer l'ancienne) ; le brief échoue quand la limite d'usage hebdomadaire de l'abonnement est atteinte ; le cloud Claude ne joint ni la SEC, ni Yahoo, ni workers.dev.

## 7. Appli Android

`Le_Desk/appli-android` : Capacitor + Firebase, en parallèle de la PWA. L'APK charge le site en ligne et s'installe lui-même depuis les Releases GitHub. Notifications Firebase, alertes de prix avec sonnerie (appli-v5).

## 8. Bibliothèque de fiches et scripts sur le PC

- 2 305 fiches dans `le_desk_data/data/lib/` (1 613 vertes, 410 orange, 187 rouges, 95 incomplètes au 10 déc.). Champs : profil, chrono, thèse, sources, consensus, `redacFr` (texte FR). Les 980 fiches ajoutées le 10 déc. n'ont pas encore de texte FR.
- Mots interdits dans les textes : vend*, achat*, achète, acheteur, revend*, racheter, opportunité, pouvoir d'achat ; « rachat » nom permis. Outils dans `fiches-fr/outils/` (`ecrire.py`, `poser.sh`, `reposer.py`).
- Vérification : vert seulement si écarts ≤ 1 %, orange au-delà, rouge si un chiffre clé est hors tolérance, jamais vert sans comptes ; un compte officiel SEC ou ESEF identique donne vert avec la mention « Compte officiel ».
- Dossier `collecte-v4/` (PC, Bureau\Nouveau dossier (2)) : `desk_collect.py` v4.8 (modes complet, consensus, etf, nuit, verif, departage), `lancer_arbitre.bat`, `lancer_departage.bat`, `charger_verif.py`, `ajouter_titres.bat` + `nouveaux_titres.txt` (ajout de titres sans session Claude), `tv_preparer.py`.

## 9. État, résultats de recherche et pistes

- Tests à l'aveugle : aucun signal technique ni dérive après résultats ne bat le hasard après frais ; fenêtre avant résultats et « solide et pas chère » échouent ; initiés groupés v2 : effet disparu depuis 2019, radar d'information sans promesse ; seule piste vivante : initiés groupés récents. Indice bas coût = référence ; tendance 10 mois = assurance.
- Priorité de tHIBS : tokens et coût. Petites retouches regroupées en un seul lot dans un fil neuf et court.
- Reste de la feuille de route (7 chantiers) : le 7 (testeur de règles) est fait ; le journal des « pourquoi ça bouge » sera analysé vers le 10 janv. 2027.
- Idées à rappeler : source X (Twitter) pour le ressenti ; notation en étoiles multi facteurs testée à l'aveugle sur le long terme ; suivi de portefeuille à partir de « Trader » ; PER et BPA en direct avec le cours ; comparaison des fondamentaux entre concurrents d'un secteur ; remettre à jour les « pistes hyper intéressantes » au-dessus du sommaire de l'Accueil.
- Texte FR des 980 fiches récentes : à rédiger.

## 10. Dépôts et fichiers

- `Le_Desk` (public) : `index.html`, `apprendre/`, `cloudflare/`, `scripts/` (journal, mouvements, scanner, inities, mesure, pistes, retro, officiel), `.github/workflows/`, `appli-android/`, `testeur/`, `sw.js`, `manifest.webmanifest`, `version.txt`.
- `le_desk_data` (privé) : `data/` (agenda, alerts, briefs, cache, charts, etiquettes, journal, learn, lib, macro, meta, plans, pourquoi, profils, routine, scenarios, watchlist), `scripts/` (`coince.py`, `macro_complete.py`, `officiel.py`).
- Dossier partagé du projet : `lisez-moi-le-desk.md` (journal détaillé), `feuille-de-route/`, `fiches-fr/`, `collecte-v4/`, `agenda-direct/`, `audit/`.
- Artefact historique Le Desk : https://claude.ai/code/artifact/84f19969-10ee-4009-bcd8-2c695827ef12 (n'est plus lu par le Worker ni par le brief).
