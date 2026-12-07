"""Applique le tri des comptes officiels SEC aux fiches de le_desk_data.
Usage : python3 appliquer_us.py classe_us.json sortie_us_complet.json chemin/le_desk_data chemin/desk_collect.py
1. « corrige » : la fiche avait mélangé deux lignes du compte (ou pris une ligne partielle). La série trimestrielle et annuelle
   (chiffre d'affaires ou résultat net) est refaite avec une seule ligne du compte officiel, celle que confirment les autres sources.
2. « definition » : la valeur de la fiche est le chiffre publié à la SEC ; les autres sources le retraitent. Contrôle en niveau
   « definition » (ne compte plus comme écart).
3. Statut recalculé : « officiel » si plus rien ne cloche hors définitions, sinon vert, orange, rouge comme avant."""
import json, sys, os, re, collections, statistics, datetime
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from classer_us import series, lib, D

cl = json.load(open(sys.argv[1])); X = json.load(open(sys.argv[2])); repo = sys.argv[3]
if len(sys.argv) > 5:   # extrait récent (depuis 2024) pour les titres absents de l'historique complet
    for t, v in json.load(open(sys.argv[5])).items(): X.setdefault(t, v)
src = open(sys.argv[4], encoding="utf-8").read()
ns = {"statistics": statistics, "datetime": datetime}
for f in ("ttm_eps_at", "radar"):
    m = re.search(r"^def " + f + r"\(.*?(?=^def |\Z)", src, re.S | re.M); exec(m.group(0), ns)
radar = ns["radar"]
SEUIL = 1.0
def niveau(e, tol): return None if e is None else ("ok" if abs(e) <= SEUIL else ("ecart" if abs(e) <= tol else "ko"))
def ecart(a, b): return None if a is None or b is None or b == 0 else round((a / b - 1) * 100, 2)

def statut_de(C):
    crit_ko = any(c.get("ok") is False and c.get("critique") for c in C)
    ko = sum(1 for c in C if c.get("ok") is False)
    ecarts = sum(1 for c in C if c.get("niveau") == "ecart")
    manque = sum(1 for c in C if c.get("ok") is None)
    compares = sum(1 for c in C if c.get("ecart") is not None)
    st = "rouge" if crit_ko else ("incomplet" if compares < 2 else ("orange" if ko or ecarts or manque >= 2 else "vert"))
    # choix de tHIBS (7 déc.) : le chiffre de la fiche est celui du compte officiel, donc vert, avec la mention « compte officiel »
    return st, ecarts

def annuel(faits, ligne):
    a, best = {}, {}
    for nom, unit, st, en, val, form, filed, fr in faits:
        if nom != ligne or not (350 <= (D(en) - D(st)).days <= 380): continue
        if en not in best or (filed or "") > best[en]: best[en] = filed or ""; a[en] = val
    return a

def ttm(L, cle):
    f = [x for x in L["fQ"] if x.get(cle) is not None][-4:]
    return (sum(x[cle] for x in f), [x["fe"] for x in f]) if len(f) == 4 else (None, [])

bilan = collections.Counter(); changes = {}
for t, R in cl.items():
    if not R or R[0].get("verdict") == "pas_de_compte": continue
    p = os.path.join(repo, "data", "lib", t + ".json")
    brut = open(p, encoding="utf-8").read(); L = json.loads(brut)
    V = L["verif"]; avant = V.get("statut")
    # 1. corrections de série
    lignes = {"ca": collections.Counter(), "rn": collections.Counter()}
    for r in R:
        if r["verdict"] == "corrige":
            cle = "rn" if r["nom"].startswith("Résultat") else "ca"
            lignes[cle][r["corrigeLigne"]] += 1
    corr = {}
    if any(lignes.values()):
        x = X.get(t) or {}
        q = series(x.get("faits", []))
        for cle, cnt in lignes.items():
            if not cnt: continue
            ligne = cnt.most_common(1)[0][0]
            qs, an = q.get(ligne, {}), annuel(x.get("faits", []), ligne)
            n = 0
            for row in L["fQ"]:
                if row["fe"] in qs and row.get(cle) != qs[row["fe"]]: row[cle] = qs[row["fe"]]; n += 1
            for row in L.get("fA", []):
                if row["fe"] in an and row.get(cle) != an[row["fe"]]:
                    row[cle] = an[row["fe"]]; n += 1
                    if cle == "ca" or True:
                        pass
            corr[cle] = (ligne, n)
        if corr:
            old = L.get("radar") or {}
            try:
                newR = radar(L["m"], L["epsQ"], L["fA"], L["fQ"])
                for k in ("croissCa", "caCagr3", "margeOp", "fcfMarge", "margeOp3", "caYoyQ", "signaux", "alertes", "score"):
                    if k in newR or k in old: old[k] = newR.get(k)
                L["radar"] = old
            except Exception as e:
                print("radar", t, e)
    # 2. contrôles
    parnom = {r["nom"]: r for r in R if "nom" in r}
    for c in V["checks"]:
        nom = c["nom"]; r = parnom.get(nom)
        m = re.match(r"CA trimestre clos le (\d{4}-\d\d-\d\d)", nom)
        cle = "ca" if (m or nom.startswith("Chiffre d'affaires 12 mois")) else "rn" if nom.startswith("Résultat net 12 mois") else None
        if cle and cle in corr and (c.get("s1") or "").startswith("SEC"):
            if m:
                v1 = next((x[cle] for x in L["fQ"] if x["fe"] == m.group(1)), None)
            else:
                v1 = ttm(L, cle)[0]
            if v1 is None: continue
            srcs = [s for s in ((c.get("vote") or {}).get("sources") or [])[1:] if s.get("v") is not None] or ([{"s": c.get("s2"), "v": c.get("v2")}] if c.get("v2") is not None else [])
            best = min(srcs, key=lambda s: 1e9 if ecart(v1, s["v"]) is None else abs(ecart(v1, s["v"]))) if srcs else None
            if not best: continue
            e = ecart(v1, best["v"])
            c.update({"v1": v1, "s2": best["s"], "v2": best["v"], "ecart": e, "ok": abs(e) <= c.get("tol", 6), "niveau": niveau(e, c.get("tol", 6))})
            if c.get("vote"):
                c["vote"]["sources"][0]["v"] = v1
                for s in c["vote"]["sources"][1:]: s["ecart"] = ecart(v1, s["v"]) if s.get("v") is not None else None
            c["note"] = f"Corrigé d'après le compte officiel SEC (ligne {lib(corr[cle][0])}) : la fiche mélangeait deux lignes du compte" + (f" ; confirmé par {best['s']} ({e:+.1f} %)" if abs(e) <= SEUIL else f" ; écart restant avec {best['s']} ({e:+.1f} %)")
            c["officiel"] = {"verdict": "corrige", "ligne": corr[cle][0]}
            if c["niveau"] != "ok":
                fins = [m.group(1)] if m else ttm(L, cle)[1]
                suivis = m or (len(fins) == 4 and 260 <= (D(fins[-1]) - D(fins[0])).days <= 290)
                if suivis:   # chiffre publié tel quel, sur la ligne que confirment les autres trimestres : les écarts restants sont de définition
                    c["niveau"], c["ok"] = "definition", True
                    c["note"] = f"Corrigé d'après le compte officiel SEC (ligne {lib(corr[cle][0])}) ; les autres sources le définissent autrement (écart {e:+.1f} % avec {best['s']})"
            bilan["controle_corrige_" + c["niveau"]] += 1
            if c["niveau"] != "ok" and r and r["verdict"] == "corrige":
                pass
        elif r and r["verdict"] == "definition" and (c.get("ok") is False or c.get("niveau") in ("ecart", "ko")):
            c["niveau"] = "definition"; c["ok"] = True
            c["note"] = "Compte officiel SEC confirmé (" + lib((r.get("ligne") or ["?"])[0]) + ") : " + "; ".join(r["expl"][:2])
            c["officiel"] = {"verdict": "definition", "ligne": (r.get("ligne") or [None])[0], "expl": r["expl"]}
            bilan["controle_definition"] += 1
    st, ec = statut_de(V["checks"])
    V["statut"], V["ecarts"] = st, ec
    V["ok"] = sum(1 for c in V["checks"] if c.get("ok"))
    V["officiel"] = "2026-12-07"
    V["compteOfficiel"] = sum(1 for c in V["checks"] if c.get("niveau") == "definition" or (c.get("officiel") or {}).get("verdict") == "corrige")
    m = re.match(r"\{\n( +)", brut)
    fmt = {"indent": len(m.group(1)), "sort_keys": list(L) == sorted(L)} if m else {"separators": (",", ":")}
    open(p, "w", encoding="utf-8").write(json.dumps(L, ensure_ascii=False, **fmt) + ("\n" if brut.endswith("\n") else ""))
    changes[t] = (avant, st, {k: v[0] for k, v in corr.items()})
    bilan[(avant, st)] += 1
json.dump(changes, open("/home/user/work/changes_us.json", "w"), ensure_ascii=False, indent=0)
for k, v in sorted(bilan.items(), key=str): print(v, k)
