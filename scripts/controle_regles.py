#!/usr/bin/env python3
"""Contrôle quotidien des règles de TRADY (fiche regles-trady.md, section 11).
Usage : python3 controle_regles.py DOSSIER_DATA [sortie.json]
Lit un dépôt le_desk_data (dossier racine), ne modifie rien sauf la sortie demandée.
Chaque règle : {id, regle, ok, detail}. Code de sortie 1 si une règle est rouge."""
import json, os, re, sys
from datetime import datetime, timedelta, timezone

RACINE = sys.argv[1] if len(sys.argv) > 1 else "."
SORTIE = sys.argv[2] if len(sys.argv) > 2 else None
MAINTENANT = datetime.now(timezone.utc)
PARIS = MAINTENANT + timedelta(hours=1)          # approximation hiver ; suffit pour la date
AUJ = PARIS.strftime("%Y-%m-%d")
OUVRE = PARIS.weekday() < 5
TIRETS = ("\u2014", "\u2013")                      # cadratin, demi-cadratin
MENSUELS = {"CPI", "PCECORE", "UNRATE", "HICP"}    # publiés une fois par mois

def lire(chemin):
    try:
        with open(os.path.join(RACINE, chemin), encoding="utf-8") as f:
            return json.load(f)
    except Exception:
        return None

def textes(o):
    if isinstance(o, str):
        yield o
    elif isinstance(o, dict):
        for v in o.values():
            yield from textes(v)
    elif isinstance(o, list):
        for v in o:
            yield from textes(v)

def jours(a, b):
    try:
        return (datetime.strptime(a, "%Y-%m-%d") - datetime.strptime(b, "%Y-%m-%d")).days
    except Exception:
        return None

R = []
def regle(id_, texte, ok, detail=""):
    R.append({"id": id_, "regle": texte, "ok": bool(ok), "detail": detail})

brief = lire("data/briefs/latest.json") or {}
soir = brief.get("hier") or {}
macro = lire("data/macro/latest.json") or {}
sante = lire("data/meta/sante.json") or {}

# 3.4 le brief est publié chaque jour ouvré (après 9h Paris, le filet du serveur est passé)
if OUVRE and PARIS.hour >= 9:
    regle("3.4", "Brief publié avec la date du jour", brief.get("date") == AUJ, "date du brief : %s" % brief.get("date"))
    regle("3.7", "Brief écrit par Claude, pas par le filet", not brief.get("secours"),
          "brief de secours (IA gratuites)" if brief.get("secours") else "")

# 1.2 aucun tiret cadratin ou demi-cadratin dans les textes rédigés du jour
for nom, doc in (("brief", brief), ("bilan du soir", soir), ("macro", macro)):
    n = sum(1 for t in textes(doc) if any(c in t for c in TIRETS))
    regle("1.2", "Aucun tiret cadratin (%s)" % nom, n == 0, "%d texte(s) fautif(s)" % n if n else "")

# 1.4 aucune source citée dans les textes rédigés
mots_source = re.compile(r"\b(selon|d'après)\s+(Reuters|Bloomberg|CNBC|AFP|Les Échos|Yahoo|le Wall Street Journal|le Financial Times)", re.I)
n = sum(1 for k in ("titre", "contexte", "dossiers", "secteurs") for t in textes(brief.get(k)) if mots_source.search(t))
regle("1.4", "Aucun média cité dans le brief", n == 0, "%d citation(s)" % n if n else "")

# 2.2 / 4.2 macro : aucune ligne de marché périmée de plus de 4 jours
vieux = []
for it in macro.get("items", []):
    if it.get("id") in MENSUELS or not it.get("date"):
        continue
    if "ajour" in it:                      # le serveur dit si la ligne égale la dernière clôture de sa source
        if it["ajour"] is False:
            vieux.append("%s (%s)" % (it.get("id"), it["date"]))
        continue
    d = jours(AUJ, it["date"])
    if d is not None and d > 4:
        vieux.append("%s (%s)" % (it.get("id"), it["date"]))
regle("4.2", "Macro : lignes de marché à jour (4 jours au plus)", not vieux, ", ".join(vieux))

# 7.2 santé : toutes les étapes vertes
mauvaises = [e.get("nom", e.get("id")) for e in sante.get("etapes", []) if e.get("statut") != "ok" and e.get("id") != "regles"]
age = None
if sante.get("maj"):
    try:
        age = (MAINTENANT - datetime.fromisoformat(sante["maj"].replace("Z", "+00:00"))).total_seconds() / 60
    except Exception:
        pass
regle("7.2", "Santé : toutes les étapes à l'heure", not mauvaises, ", ".join(mauvaises))
regle("7.2b", "Santé : tableau relevé il y a moins de 45 min", age is not None and age < 45,
      "pas de relevé" if age is None else "%d min" % age)

# 6.1 scanner du matin passé (du lundi au samedi)
sc = lire("data/meta/scanner.json") or {}
dsc = str(sc.get("asOf") or sc.get("date") or sc.get("maj") or "")[:10]
if PARIS.weekday() < 6 and PARIS.hour >= 9:
    regle("6.1", "Scanner passé aujourd'hui", dsc == AUJ, "dernier : %s" % (dsc or "inconnu"))

out = {"maj": MAINTENANT.strftime("%Y-%m-%dT%H:%M:%SZ"), "jour": AUJ,
       "ok": all(r["ok"] for r in R), "regles": R}
for r in R:
    print(("OK    " if r["ok"] else "ROUGE ") + r["id"] + " " + r["regle"] + ((" : " + r["detail"]) if r["detail"] else ""))
if SORTIE:
    with open(SORTIE, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False, indent=2)
sys.exit(0 if out["ok"] else 1)
