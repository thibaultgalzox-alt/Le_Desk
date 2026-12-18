#!/usr/bin/env python3
"""Contrôle quotidien des règles dans GitHub Actions : lit le dépôt de données par le relais du serveur (OIDC, aucun secret),
lance controle_regles.py puis écrit data/meta/regles.json par le même relais. Zéro IA. Usage : [normal|essai]"""
import io, os, subprocess, sys, tarfile, tempfile, time
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from scanner_relais import relais, ecrire

mode = (sys.argv[1] if len(sys.argv) > 1 else "essai").strip() or "essai"
tgz = None
for _ in range(3):
    tgz = relais("@archive", timeout=300)
    if tgz:
        break
    time.sleep(10)
if not tgz:
    raise SystemExit("archive du dépôt de données illisible")
d = tempfile.mkdtemp()
with tarfile.open(fileobj=io.BytesIO(tgz), mode="r:gz") as t:
    t.extractall(d, filter="data")
racine = os.path.join(d, os.listdir(d)[0])
sortie = os.path.join(d, "regles.json")
subprocess.run([sys.executable, os.path.join(os.path.dirname(os.path.abspath(__file__)), "controle_regles.py"), racine, sortie])  # code 1 = règle rouge, normal
if mode == "normal":
    ecrire("data/meta/regles.json", open(sortie, "rb").read(), "Contrôle quotidien des règles")
    print("data/meta/regles.json écrit")
else:
    print("essai : non écrit")
