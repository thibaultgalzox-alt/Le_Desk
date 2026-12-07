"""Europe : un contrôle en désaccord passe en « compte officiel » (niveau definition) si le chiffre de la fiche colle à 1 % près
au chiffre du dernier rapport annuel officiel ESEF (filings.xbrl.org). Usage : python3 appliquer_eu.py sortie_eu.json le_desk_data"""
import json, sys, os, re, collections, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from eu_tab import off
def statut_de(C):
    crit_ko = any(c.get("ok") is False and c.get("critique") for c in C)
    ko = sum(1 for c in C if c.get("ok") is False); ecarts = sum(1 for c in C if c.get("niveau") == "ecart")
    manque = sum(1 for c in C if c.get("ok") is None); compares = sum(1 for c in C if c.get("ecart") is not None)
    return ("rouge" if crit_ko else ("incomplet" if compares < 2 else ("orange" if ko or ecarts or manque >= 2 else "vert"))), ecarts
X = json.load(open(sys.argv[1])); repo = sys.argv[2]
bilan = collections.Counter(); changes = {}
for t, x in X.items():
    if not x.get("depots"): continue
    o = off(x)
    if not o: continue
    p = os.path.join(repo, "data", "lib", t + ".json"); brut = open(p, encoding="utf-8").read(); L = json.loads(brut); V = L["verif"]
    sh = o["nsh"] or o["wsh"]
    offv = {"Bénéfice": [o["eps"], o["epsd"]], "Chiffre": [o["rev"] / o["wsh"] if o["rev"] and o["wsh"] else None],
            "Valeur": [o["eq"] / sh if o["eq"] and sh else None, o["eq"] / o["wsh"] if o["eq"] and o["wsh"] else None]}
    fin = (datetime.date.fromisoformat(o["fin"]) - datetime.timedelta(days=1)).isoformat()
    touche = 0
    for c in V["checks"]:
        if not (c.get("ok") is False or c.get("niveau") in ("ecart", "ko")): continue
        k = c["nom"].split()[0]; v1 = c.get("v1")
        if k not in offv or v1 is None: continue
        cands = [v for v in offv[k] if v]
        if t.endswith(".L") and o["dev"] == "GBP": cands += [v * 100 for v in cands]   # cours en pence
        m = [v for v in cands if v and abs(v1 / v - 1) <= 0.01]
        if not m: bilan["eu_reste"] += 1; continue
        e = round((v1 / m[0] - 1) * 100, 2)
        c["niveau"], c["ok"] = "definition", True
        c["note"] = f"Compte officiel ESEF (exercice clos le {fin}) : la fiche reprend le chiffre publié ({e:+.1f} %) ; les autres sources le calculent sur une autre période ou autrement"
        c["officiel"] = {"verdict": "definition", "source": "ESEF", "valeur": round(m[0], 4), "fin": fin}
        touche += 1; bilan["eu_definition"] += 1
    if touche:
        avant = V["statut"]; st, ec = statut_de(V["checks"]); V["statut"], V["ecarts"] = st, ec
        V["ok"] = sum(1 for c in V["checks"] if c.get("ok")); V["officiel"] = "2026-12-07"
        V["compteOfficiel"] = sum(1 for c in V["checks"] if c.get("niveau") == "definition")
        mm = re.match(r"\{\n( +)", brut)
        fmt = {"indent": len(mm.group(1)), "sort_keys": list(L) == sorted(L)} if mm else {"separators": (",", ":")}
        open(p, "w", encoding="utf-8").write(json.dumps(L, ensure_ascii=False, **fmt) + ("\n" if brut.endswith("\n") else ""))
        changes[t] = (avant, st, {}); bilan[(avant, st)] += 1
json.dump(changes, open("/home/user/work/changes_eu.json", "w"), ensure_ascii=False)
for k, v in sorted(bilan.items(), key=str): print(v, k)
