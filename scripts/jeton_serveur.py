"""Preuve d'identité envoyée au serveur Cloudflare par mesure.py et inities.py : jeton OIDC de GitHub Actions
(audience le-desk-veilleur), aucun secret. Le workflow doit avoir la permission id-token: write.
Hors GitHub Actions, rien n'est ajouté et le serveur refuse l'appel."""
import json
import os
import urllib.request


def entetes(base):
    u, t = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL"), os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN")
    if not u or not t:
        return dict(base)
    req = urllib.request.Request(u + "&audience=le-desk-veilleur", headers={"Authorization": "Bearer " + t})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return {**base, "Authorization": "Bearer " + json.loads(r.read())["value"]}
    except Exception as e:   # le calcul continue ; le refus du serveur sera noté dans les erreurs
        print("Jeton GitHub indisponible :", type(e).__name__, flush=True)
        return dict(base)
