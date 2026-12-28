# TRADY, édition des stores

`construire.mjs` copie l'appli de la racine dans `www/`, y remplace `desk-shim.js` par `source/socle.js` (données par `/pub/` du serveur, données personnelles sur le téléphone), ajoute `source/offres.js` (offres, achats, limites) et retouche quelques textes. Une retouche introuvable arrête la construction : corriger alors le texte attendu dans `construire.mjs`.

- Essai en ligne : `npm ci && node construire.mjs --essai`, puis envoyer `essai-stores/` sur main (servi par le Worker sur /essai/).
- À remplir avant publication : `reglages.json` (éditeur, contact, clés publiques RevenueCat) et les passages « à compléter » de `pages/`.
- Publier : workflow « Appli des stores », case « Version à publier ». Secrets GitHub : STORES_CLE, STORES_CLE_PASSE (Android), ASC_CLE, ASC_CLE_ID, ASC_EMETTEUR, APPLE_EQUIPE (iPhone). Secret Cloudflare : RC_KEY.
- Textes, produits et prix : `textes-stores.md`.
- Absents de la première version : notifications et alertes de prix (le serveur ne connaît qu'un seul destinataire).
