#!/usr/bin/env python3
"""Scanner dans GitHub Actions (8 déc. 2026, remplace le miroir Claude supprimé).

Lit le dépôt privé de données en une archive par le relais du serveur Cloudflare (jeton OIDC de ce workflow, aucun secret),
lance scripts/danger.py (cours du matin, risque de chute à 2 semaines) puis scripts/scanner.py dessus, et réécrit par le même relais
les fichiers produits : data/meta/danger.json, data/danger/AAAA-MM-JJ.json (une photo par semaine), data/meta/scanner.json, data/meta/suivi.json, data/agenda/archive.json. Zéro IA.
Usage : python3 scripts/scanner_relais.py [normal|essai]   (essai : calcule et affiche, n'écrit rien)
"""
import base64, glob, io, json, os, subprocess, sys, tarfile, tempfile, time, urllib.error, urllib.parse, urllib.request

SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev").rstrip("/")
FICHIERS = ["data/meta/danger.json", "data/meta/pistes.json", "data/meta/scanner.json", "data/meta/suivi.json", "data/agenda/archive.json"]


def jeton():
    u, t = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL"), os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN")
    if not u or not t:
        raise SystemExit("pas de jeton OIDC : le workflow doit avoir la permission id-token: write")
    with urllib.request.urlopen(urllib.request.Request(u + "&audience=le-desk-veilleur", headers={"Authorization": "Bearer " + t}), timeout=30) as r:
        return json.loads(r.read())["value"]


def relais(path, method="GET", body=None, brut=False, timeout=120):
    req = urllib.request.Request(SERVEUR + "/relais-gh?p=" + urllib.parse.quote(path, safe="/@"), method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={"Authorization": "Bearer " + jeton(), "Content-Type": "application/json", "User-Agent": "le-desk-scanner",
                                          "Accept": "application/vnd.github.raw+json" if brut else "application/vnd.github+json"})
    try:
        with urllib.request.urlopen(req, timeout=timeout) as r:
            return r.read()
    except urllib.error.HTTPError as e:
        if e.code == 404 and method == "GET":
            return None
        raise SystemExit("relais refusé (%d) sur %s : %s" % (e.code, path, e.read()[:200]))


def ecrire(path, contenu, message):
    for k in range(5):
        j = json.loads(relais(path) or b"null")
        sha = (j or {}).get("sha")
        try:
            relais(path, "PUT", {"message": message, "content": base64.b64encode(contenu).decode(), **({"sha": sha} if sha else {})})
            return
        except SystemExit:
            if k == 4:
                raise
            time.sleep(2 + 2 * k)


def main():
    mode = (sys.argv[1] if len(sys.argv) > 1 else "essai").strip() or "essai"
    tgz = None
    for k in range(3):
        tgz = relais("@archive", timeout=300)
        if tgz:
            break
        time.sleep(10)
    if not tgz:
        raise SystemExit("archive du dépôt de données illisible")
    dossier = tempfile.mkdtemp()
    with tarfile.open(fileobj=io.BytesIO(tgz), mode="r:gz") as t:
        t.extractall(dossier, filter="data")
    racine = os.path.join(dossier, os.listdir(dossier)[0])
    avant = {f: open(os.path.join(racine, f), "rb").read() if os.path.exists(os.path.join(racine, f)) else None for f in FICHIERS}
    ici = os.path.dirname(os.path.abspath(__file__))
    photos = set(glob.glob(os.path.join(racine, "data/danger/*.json")))
    try:   # cours du matin et danger à 2 semaines, avant le scanner ; un échec laisse le scanner sur les graphiques gardés
        subprocess.run([sys.executable, os.path.join(ici, "danger.py"), racine], check=True, timeout=1200)
    except Exception as e:
        print("::warning::danger : échec", e)
    nouvelles = ["data/danger/" + os.path.basename(p) for p in glob.glob(os.path.join(racine, "data/danger/*.json")) if p not in photos]
    subprocess.run([sys.executable, os.path.join(ici, "scanner.py"), racine], check=True)
    try:   # pistes du jour de l'Accueil (scripts/pistes.py), après le scanner ; un échec n'empêche pas d'écrire le scanner
        subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "pistes.py"), racine], check=True)
    except Exception as e:
        print("pistes : échec", e)
    for f in FICHIERS + nouvelles:   # photo de la semaine du danger : écrite une fois, jamais réécrite
        if not os.path.exists(os.path.join(racine, f)):
            print(f, ": absent"); continue
        apres = open(os.path.join(racine, f), "rb").read()
        if apres == avant.get(f):
            print(f, ": inchangé"); continue
        if mode != "normal":
            print(f, ": calculé (essai, non écrit),", len(apres), "octets"); continue
        ecrire(f, apres, "Scanner (GitHub Actions) : " + f.split("/")[-1])
        print(f, ": écrit,", len(apres), "octets")


if __name__ == "__main__":
    main()
