#!/usr/bin/env python3
"""Diagnostic ESEF (23 déc. 2026) : pour quelques sociétés européennes déjà reliées à un LEI, liste les dépôts de filings.xbrl.org et ce que
eu_compte en tire. Journal public : seulement des noms de lignes et des nombres."""
import importlib.util, json, os, re, sys
sys.argv = [sys.argv[0], "essai"]
spec = importlib.util.spec_from_file_location("o", os.path.join(os.path.dirname(os.path.abspath(__file__)), "officiel.py"))
o = importlib.util.module_from_spec(spec); spec.loader.exec_module(o)
ent = {}
for l, nm in json.load(open(os.path.join(os.path.dirname(os.path.abspath(__file__)), "esef_entites.json"))):
    ent.setdefault(o.norm(nm), l)
NOMS = [x for x in os.environ.get("NOMS", "SAP SE|Allianz SE|Siemens Aktiengesellschaft|Deutsche Telekom AG").split("|") if x]
for nm in NOMS:
    l = ent.get(o.norm(nm))
    print("=====", nm, l)
    if not l:
        continue
    ds = (o.web(f"{o.FX}/api/filings?filter[entity.identifier]={l}&page[size]=50", 2) or {}).get("data", [])
    ds = sorted([d["attributes"] for d in ds], key=lambda a: (a.get("period_end") or "", a.get("date_added") or ""), reverse=True)
    print(len(ds), "dépôts :", [(a.get("period_end"), (a.get("date_added") or "")[:10]) for a in ds[:8]])
    for a in [a for a in ds if a.get("json_url")][:2]:
        j = o.web(o.FX + a["json_url"], 2)
        if not j:
            print("  json illisible", a["json_url"]); continue
        faits = []
        for f in (j.get("facts") or {}).values():
            d = f.get("dimensions", {})
            if set(d) - {"concept", "entity", "period", "unit", "language"} or not o.RX_EU.search(d.get("concept", "").split(":")[-1]):
                continue
            faits.append([d.get("concept"), d.get("unit"), d.get("period", ""), f.get("value"), f.get("decimals")])
        print("  faits utiles :", len(faits), "sur", len(j.get("facts") or {}))
        print("  concepts :", sorted({x[0] for x in faits})[:25])
        R = o.eu_compte(faits)
        print("  eu_compte :", json.dumps(R)[:400] if R else None)
