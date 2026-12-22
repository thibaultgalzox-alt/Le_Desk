#!/usr/bin/env python3
"""Veilleur du journal d'événements (refonte du Desk, étape 2, 7 déc. 2026).

Lancé par l'horloge du serveur Cloudflare (workflow « Veilleur du journal », GitHub Actions) :
  * mode veille, toutes les 5 min de 8h00 à 22h30 (Paris) en semaine :
      - dépôts EDGAR des sociétés suivies (8-K avec leurs rubriques, 10-Q, 10-K, 20-F, 40-F, 6-K, 13D, formulaire 4) ;
      - un passage sur trois : dépêches et communiqués des titres de la watchlist (flux Yahoo Finance par titre),
        gardés seulement si le titre de la dépêche cite la société (contrôle d'entrée contre les causes « hors sujet ») ;
  * mode matin, à 7h00 : en plus, calendriers des 14 jours suivants
      - résultats des sociétés suivies (calendrier public de Nasdaq, heure : avant l'ouverture, après la clôture) ;
      - chiffres macro et banques centrales (calendrier économique public de TradingView, avec la source officielle).

Chaque événement suit le format de data/journal/LISEZ-MOI.md (type fixe, heure, titre, source, rang, lien) et va dans
data/journal/AAAA-MM-JJ.json du dépôt privé de données (jour de Paris). L'état du veilleur (dernier dépôt lu, accessions
déjà vues, compteurs, erreurs) est dans data/meta/veilleur.json ; le tableau de santé du serveur le lit.

Les journaux d'un dépôt public étant publics, ce script n'affiche que des nombres : jamais un titre ni une société.

Usage : python3 scripts/journal.py [veille|matin|bilan|essai]   (bilan : recalcule aussi le journal de l'Agenda, voir agenda_bilan.py)
          (SEC_CONTACT dans l'environnement, permission id-token: write)
        essai : lit tout, n'écrit rien, affiche seulement les compteurs.
"""
import base64, datetime, html, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
import xml.etree.ElementTree as ET
from zoneinfo import ZoneInfo
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import mouvements
import agenda_bilan
import reactions

ICI = os.path.dirname(os.path.abspath(__file__))
# Aucun secret : le dépôt privé de données est lu et écrit par le relais du serveur Cloudflare (route /relais-gh),
# qui vérifie le jeton OIDC signé par GitHub pour ce workflow et n'ouvre que le journal, l'état du veilleur,
# la watchlist et l'index de la bibliothèque.
SERVEUR = os.environ.get("DESK_SERVEUR", "https://desk-agenda.thibault-galzox-f8f.workers.dev").rstrip("/")
OIDC = {"jeton": None, "exp": 0}
CONTACT = os.environ.get("SEC_CONTACT", "").strip()
MODE = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("MODE", "")) or "veille"
ESSAI = MODE == "essai"
UA_SEC = {"User-Agent": ("LeDesk personal research " + CONTACT).strip(), "Accept-Encoding": "identity"}
UA_WEB = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36",
          "Accept": "application/json, text/plain, */*"}
PARIS, NY = ZoneInfo("Europe/Paris"), ZoneInfo("America/New_York")
ETAT = "data/meta/veilleur.json"
MAINTENANT = datetime.datetime.now(datetime.timezone.utc)
ISO = lambda d: d.astimezone(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
JOUR_P = lambda d: d.astimezone(PARIS).strftime("%Y-%m-%d")
FORMES = ["8-K", "10-Q", "10-K", "20-F", "40-F", "6-K", "SC 13D", "SCHEDULE 13D", "4", "NT 10-Q", "NT 10-K"]
PAGES_MAX = {"4": 12, "8-K": 6}
COMPTE = {"n": 0}   # requêtes SEC de ce passage


# ---------------------------------------------------------------- réseau
_dern = [0.0]
def get(url, entetes=None, essais=3, delai=60):
    sec = "sec.gov" in url
    for k in range(essais):
        if sec:   # la SEC tolère 10 requêtes par seconde : on reste à 6
            d = _dern[0] + 0.17 - time.monotonic()
            if d > 0:
                time.sleep(d)
            _dern[0] = time.monotonic(); COMPTE["n"] += 1
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers=entetes or (UA_SEC if sec else UA_WEB)), timeout=delai) as r:
                return r.read()
        except urllib.error.HTTPError as e:
            if e.code == 404:
                return None
            if k == essais - 1:
                raise RuntimeError("HTTP %d sur %s" % (e.code, urllib.parse.urlsplit(url).netloc))
            time.sleep(2 * (k + 1) * (3 if e.code in (403, 429) else 1))
        except Exception as e:
            if k == essais - 1:
                raise RuntimeError("échec réseau sur %s (%s)" % (urllib.parse.urlsplit(url).netloc, type(e).__name__))
            time.sleep(2 * (k + 1))


def jeton():
    """jeton OIDC de GitHub Actions (audience le-desk-veilleur), renouvelé avant expiration"""
    if OIDC["jeton"] and time.time() < OIDC["exp"] - 60:
        return OIDC["jeton"]
    u, t = os.environ.get("ACTIONS_ID_TOKEN_REQUEST_URL"), os.environ.get("ACTIONS_ID_TOKEN_REQUEST_TOKEN")
    if not u or not t:
        raise SystemExit("pas de jeton OIDC : le workflow doit avoir la permission id-token: write")
    with urllib.request.urlopen(urllib.request.Request(u + "&audience=le-desk-veilleur", headers={"Authorization": "Bearer " + t}), timeout=30) as r:
        OIDC["jeton"] = json.loads(r.read())["value"]
    p = OIDC["jeton"].split(".")[1]
    OIDC["exp"] = json.loads(base64.urlsafe_b64decode(p + "=" * (-len(p) % 4))).get("exp", time.time() + 300)
    return OIDC["jeton"]


def relais(path, method="GET", body=None, brut=False):
    return urllib.request.Request(SERVEUR + "/relais-gh?p=" + urllib.parse.quote(path, safe="/"), method=method,
                                  data=json.dumps(body).encode() if body else None,
                                  headers={"Authorization": "Bearer " + jeton(), "Content-Type": "application/json", "User-Agent": "le-desk-veilleur",
                                           "Accept": "application/vnd.github.raw+json" if brut else "application/vnd.github+json"})


def gh(path, method="GET", body=None):
    # 10 déc. 2026 : GitHub (ou le relais) répond parfois 500, 502, 503 ou coupe la connexion quand plusieurs écritures
    # touchent le dépôt de données au même moment ; on reprend jusqu'à 4 fois avec une attente croissante au lieu d'échouer.
    for k in range(5):
        req = relais(path, method, body)
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 404 and method == "GET":
                return None
            if e.code >= 500 and k < 4:
                try:
                    detail = e.read()[:200].decode("utf-8", "replace")
                except Exception:
                    detail = ""
                print("relais " + method + " " + path + " : HTTP " + str(e.code) + " " + detail + ", nouvel essai", flush=True)
                time.sleep(3 * (k + 1))
                continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError) as e:
            if k < 4:
                print("relais " + method + " " + path + " : " + str(e)[:120] + ", nouvel essai", flush=True)
                time.sleep(3 * (k + 1))
                continue
            raise


def lire(path):
    j = gh(path)
    if not j:
        return None, None
    if j.get("content"):
        return json.loads(base64.b64decode(j["content"]).decode()), j["sha"]
    with urllib.request.urlopen(relais(path, brut=True), timeout=60) as r:
        return json.loads(r.read()), j["sha"]


def ecrire(path, fusion, message):
    """lit, applique fusion(ancien) -> nouveau (ou None : rien à écrire), écrit ; reprend si quelqu'un a écrit entre-temps"""
    for k in range(5):
        v, sha = lire(path)
        nv = fusion(v)
        if nv is None or ESSAI:
            return False
        corps = json.dumps(nv, ensure_ascii=False, indent=1) + "\n"
        try:
            gh(path, "PUT", {"message": message, "content": base64.b64encode(corps.encode()).decode(), **({"sha": sha} if sha else {})})
            return True
        except urllib.error.HTTPError as e:
            if e.code in (409, 422, 500, 502, 503, 504) and k < 4:
                time.sleep(1 + k)
                continue
            raise


# ---------------------------------------------------------------- journal
TYPES = {"chiffre_macro", "banque_centrale", "resultats", "depot_reglementaire", "evenement_societe", "conference",
         "initie", "communique", "depeche", "mouvement"}


def controle(e):
    """contrôle d'entrée : type connu, heure lisible, titre, source, et un lien pour tout ce qui vient d'un document"""
    if e.get("type") not in TYPES or not e.get("titre") or not e.get("source") or not e.get("id"):
        return False
    try:
        datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00"))
    except Exception:
        return False
    if e["type"] in ("depot_reglementaire", "initie", "communique", "depeche", "resultats") and not e.get("lien") and not e["id"].startswith("cal:"):
        return False
    e["titre"] = re.sub(r"\s+", " ", e["titre"]).strip()[:220]
    return True


def journaliser(evs, remplacer=None, jours_remplaces=()):
    """range les événements par jour de Paris et les ajoute au journal ; remplacer = préfixe d'id dont les anciens
    événements des jours_remplaces sont retirés (un calendrier remplace sa version précédente)"""
    refus = [e for e in evs if not controle(e)]
    evs = [e for e in evs if e not in refus]
    par = {}
    for e in evs:
        par.setdefault(JOUR_P(datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00"))), []).append(e)
    for j in jours_remplaces:
        par.setdefault(j, [])
    ajoutes = 0
    for jour, L in sorted(par.items()):
        def fusion(v, L=L, jour=jour):
            nonlocal ajoutes
            J = v or {"jour": jour, "evenements": []}
            av = len(J["evenements"])
            if remplacer and jour in jours_remplaces:
                neufs = {e["id"] for e in L}
                J["evenements"] = [x for x in J["evenements"] if not (x.get("id", "").startswith(remplacer) and x["id"] not in neufs)]
            idx = {x.get("id"): i for i, x in enumerate(J["evenements"])}
            chg = len(J["evenements"]) != av
            for e in L:
                e.setdefault("vu", ISO(MAINTENANT))
                # heure à laquelle le Desk a vu le chiffre publié pour la première fois (journal de l'Agenda, 11 déc. 2026)
                dn = e.get("donnees")
                if isinstance(dn, dict) and dn.get("publie") not in (None, ""):
                    dn["publieVu"] = ISO(MAINTENANT)
                if e["id"] in idx:
                    anc = J["evenements"][idx[e["id"]]]
                    pv = (anc.get("donnees") or {}).get("publieVu")
                    if isinstance(dn, dict) and "publieVu" in dn:
                        if pv:
                            dn["publieVu"] = pv
                        elif (anc.get("donnees") or {}).get("publie") not in (None, ""):
                            del dn["publieVu"]      # chiffre déjà là avant ce relevé : heure inconnue, rien d'inventé
                    # 22 déc. 2026 : la relecture du calendrier remplaçait l'événement entier et effaçait son analyse, ainsi que
                    # le chiffre trouvé par la seconde source quand TradingView ne le donne pas (PMI)
                    da = anc.get("donnees") or {}
                    if isinstance(dn, dict) and dn.get("publie") in (None, "") and da.get("publie") not in (None, "") and da.get("publieSource"):
                        dn.update({k: da[k] for k in ("publie", "publieVu", "publieSource") if k in da})
                    for k in anc:
                        e.setdefault(k, anc[k])
                    if remplacer and e["id"].startswith(remplacer) and {k: anc.get(k) for k in e if k != "vu"} != {k: e[k] for k in e if k != "vu"}:
                        e["vu"] = anc.get("vu", e["vu"]); J["evenements"][idx[e["id"]]] = e; chg = True
                    continue
                J["evenements"].append(e); idx[e["id"]] = len(J["evenements"]) - 1; chg = True; ajoutes += 1
            if not chg:
                return None
            J["evenements"].sort(key=lambda x: (x.get("quand", ""), x.get("id", "")))
            J["maj"] = ISO(MAINTENANT)
            return J
        ecrire("data/journal/" + jour + ".json", fusion, "Journal : " + jour + ", " + str(len(L)) + " événement(s) du veilleur")
    return ajoutes, len(refus)


# ---------------------------------------------------------------- univers
YS = {}   # titre de la watchlist -> symbole Yahoo
WL_TICKERS = set()   # titres de la watchlist (extrait des rapports 10-Q / 10-K lu pour eux seuls : documents lourds)


def univers():
    """titres suivis : watchlist (privée) + bibliothèque + univers du bilan ; rien de tout cela n'est affiché"""
    U, noms, wl = set(), {}, []
    YS.clear()
    try:
        U |= {l.strip().upper() for l in open(os.path.join(ICI, "retro_univers.txt")) if l.strip()}
    except OSError:
        pass
    L, _ = lire("data/meta/libIndex.json")
    for t, x in ((L or {}).get("items") or {}).items():
        U.add(t.upper())
        if x.get("nom"):
            noms[t.upper()] = x["nom"]
    W, _ = lire("data/watchlist/main.json")
    for s in (W or {}).get("sections") or []:
        for i in s.get("items") or []:
            if i.get("k") == "stock" and i.get("t"):
                t = i["t"].upper(); U.add(t); wl.append(t); YS[t] = mouvements.ysym(i); WL_TICKERS.add(t)
                if i.get("n"):
                    noms.setdefault(t, i["n"])
    return U, noms, wl


def ciks(U):
    b = get("https://www.sec.gov/files/company_tickers.json")
    if not b:
        raise RuntimeError("liste des sociétés de la SEC illisible")
    m = {}
    for x in json.loads(b).values():
        t = str(x.get("ticker", "")).upper().replace("-", ".")
        if t in U:
            m.setdefault(int(x["cik_str"]), t)
    return m


# ---------------------------------------------------------------- EDGAR
A = "{http://www.w3.org/2005/Atom}"
RUB = {"1.01": "accord important signé", "1.02": "fin d'un accord important", "1.03": "faillite ou mise sous administration",
       "1.04": "incident minier", "1.05": "incident de cybersécurité", "2.01": "acquisition ou cession d'actifs achevée",
       "2.02": "résultats publiés", "2.03": "nouvelle dette importante", "2.04": "événement qui accélère une dette",
       "2.05": "plan de restructuration", "2.06": "dépréciation importante", "3.01": "avis de radiation ou non conformité de cotation",
       "3.02": "émission d'actions hors marché", "3.03": "droits des actionnaires modifiés", "4.01": "changement de commissaire aux comptes",
       "4.02": "comptes antérieurs à ne plus utiliser", "5.01": "changement de contrôle", "5.02": "départ ou nomination d'un dirigeant ou administrateur",
       "5.03": "statuts modifiés", "5.04": "suspension des plans d'épargne salariale", "5.05": "code de déontologie modifié",
       "5.07": "votes de l'assemblée générale", "5.08": "date d'assemblée fixée", "7.01": "communication au marché",
       "8.01": "autre événement", "9.01": "pièces jointes"}
FORTES = {"1.01", "1.02", "1.03", "1.05", "2.01", "2.02", "2.05", "2.06", "3.01", "4.02", "5.01", "5.02"}


def flux(forme, depuis):
    """entrées du flux des derniers dépôts EDGAR pour une forme, de la plus récente jusqu'à `depuis`"""
    out, fin = [], False
    for p in range(PAGES_MAX.get(forme, 3)):
        b = get("https://www.sec.gov/cgi-bin/browse-edgar?action=getcurrent&type=" + urllib.parse.quote(forme) +
                "&company=&dateb=&owner=include&start=%d&count=100&output=atom" % (p * 100))
        if not b:
            break
        try:
            racine = ET.fromstring(b)
        except ET.ParseError:
            break
        ents = racine.findall(A + "entry")
        for e in ents:
            u = (e.findtext(A + "updated") or "").strip()
            try:
                t = datetime.datetime.fromisoformat(u)
            except ValueError:
                continue
            if t <= depuis:
                fin = True; break
            cat = e.find(A + "category")
            titre = e.findtext(A + "title") or ""
            m = re.search(r"\((\d{10})\)\s*\((\w+)\)", titre)
            lien = e.find(A + "link")
            s = html.unescape(re.sub(r"<[^>]+>", " ", e.findtext(A + "summary") or ""))
            acc = re.search(r"AccNo:\s*([\d-]{20})", s)
            if not (m and acc and lien is not None):
                continue
            out.append({"forme": cat.get("term") if cat is not None else forme, "cik": int(m.group(1)), "role": m.group(2),
                        "acc": acc.group(1), "quand": t, "lien": lien.get("href"), "resume": s,
                        "rubriques": sorted(set(re.findall(r"Item (\d\.\d\d)", s)))})
        if fin or len(ents) < 100:
            break
    return out


def texte_piece(lien, types=("EX-99.1", "EX-99"), garder=None):
    """titre du communiqué joint (pièce 99.1) : première ligne utile du document.
    garder (dict) : reçoit aussi le début du texte (clé « texte »), pour que le serveur Cloudflare, que la SEC refuse,
    lise les chiffres publiés (9 déc. 2026, AVGO : sans lui, la carte attendait Finnhub et Nasdaq, à jour des heures plus tard)"""
    b = get(lien)
    if not b:
        return None
    s = b.decode("utf-8", "replace")
    for ty in types:
        for r in re.findall(r"<tr[^>]*>(.*?)</tr>", s, re.S | re.I):
            if re.search(r">\s*" + re.escape(ty) + r"\s*<", r):
                h = re.search(r'href="([^"]+\.(?:htm|html|txt))"', r, re.I)
                if not h:
                    continue
                u = urllib.parse.urljoin("https://www.sec.gov", h.group(1).replace("/ix?doc=", ""))
                d = get(u)
                if not d:
                    return None
                t = html.unescape(re.sub(r"<[^>]+>", "\n", d.decode("utf-8", "replace")[:60000]))
                if garder is not None:
                    tx = " ".join(y for y in (re.sub(r"\s+", " ", x).strip() for x in t.split("\n")) if y)
                    garder["texte"] = tx[:7000]
                for l in (re.sub(r"\s+", " ", x).strip() for x in t.split("\n")):
                    if 25 <= len(l) <= 220 and not re.search(r"^(exhibit|ex-?99|for immediate release|press release|news release|contact|media|investor|source:|\(?nyse|\(?nasdaq|page \d)", l, re.I) \
                            and not BANAL.search(l) \
                            and not re.match(r"^[\W\d]*(january|february|march|april|may|june|july|august|september|october|november|december)\b", l, re.I) \
                            and re.search(r"[a-z]", l):
                        return l
                return None
    return None


BANAL = re.compile(r"\.html?$|pursuant to rule|report of foreign|securities and exchange commission|incorporated in|commission file|"
                   r"form 6-k|form 20-f|washington, d\.?c|indicate by check|^\(?(state|address|name|exact name)|ltd\.?$|inc\.?$|plc$|limited$", re.I)
ROUTINE = re.compile(r"monthly return|next day disclosure|transaction in own shares|total voting rights|director/pdmr|form 8\.3|"
                     r"share ?buy ?backs?|weekly|block listing|holding\(s\) in company", re.I)
QUALITES = [(r"chief executive|\bceo\b", "le directeur général"), (r"chief financial|\bcfo\b", "le directeur financier"),
            (r"chief operating|\bcoo\b", "le directeur des opérations"), (r"chief technology|\bcto\b", "le directeur technique"),
            (r"general counsel|chief legal", "le directeur juridique"), (r"chief accounting", "le directeur comptable"),
            (r"chairman|chair\b", "le président du conseil"), (r"^president", "le président"), (r"vice president|\bevp\b|\bsvp\b", "un vice président")]


def qualite_fr(q):
    if q in ("administrateur", "dirigeant", "actionnaire de plus de 10 %", "initié"):
        return {"administrateur": "un administrateur", "dirigeant": "un dirigeant", "initié": "un initié"}.get(q, "un " + q)
    return next((v for k, v in QUALITES if re.search(k, q, re.I)), "un dirigeant")


def formulaire4(cik, acc):
    b = get("https://www.sec.gov/Archives/edgar/data/%d/%s.txt" % (cik, acc))
    if not b:
        return None
    s = b.decode("utf-8", "replace")
    i, j = s.find("<ownershipDocument"), s.find("</ownershipDocument>")
    if i < 0 or j < 0:
        return None
    try:
        doc = ET.fromstring(s[i:j + len("</ownershipDocument>")])
    except ET.ParseError:
        return None
    tx = lambda e, c: ((e.find(c).text or "").strip() if e is not None and e.find(c) is not None and e.find(c).text else "")
    ro = doc.find("reportingOwner")
    rel = ro.find("reportingOwnerRelationship") if ro is not None else None
    oui = lambda k: tx(rel, k) in ("1", "true", "True")
    q = tx(rel, "officerTitle") or ("dirigeant" if oui("isOfficer") else "administrateur" if oui("isDirector") else "actionnaire de plus de 10 %" if oui("isTenPercentOwner") else "initié")
    plan = tx(doc, "aff10b5One") in ("1", "true", "True")
    P = {"P": [0, 0.0], "S": [0, 0.0]}
    dt = ""
    for tr in doc.findall("nonDerivativeTable/nonDerivativeTransaction"):
        c = tx(tr, "transactionCoding/transactionCode")
        if c not in P:
            continue
        try:
            n = float(tx(tr, "transactionAmounts/transactionShares/value") or 0); px = float(tx(tr, "transactionAmounts/transactionPricePerShare/value") or 0)
        except ValueError:
            continue
        P[c][0] += n; P[c][1] += n * px; dt = dt or tx(tr, "transactionDate/value")[:10]
    return {"nom": tx(ro, "reportingOwnerId/rptOwnerName")[:60] if ro is not None else "", "qualite": q[:60], "plan": plan, "P": P, "date": dt}


def montant(x):
    return ("%.1f M$" % (x / 1e6)).replace(".", ",") if x >= 1e6 else "%d k$" % round(x / 1e3) if x >= 1e3 else "%d $" % round(x)


def evenement_sec(f, t, noms, pieces):
    """un dépôt EDGAR -> un événement typé (le type vient de la forme et des rubriques, jamais du texte)"""
    F, base = f["forme"].upper(), {"id": "sec:" + f["acc"], "quand": ISO(f["quand"]), "source": "SEC EDGAR", "rang": 1,
                                   "tickers": [t], "lien": f["lien"]}
    d = {"forme": f["forme"], "accession": f["acc"]}
    if F.startswith("8-K"):
        r = [x for x in f["rubriques"] if x != "9.01"] or f["rubriques"]
        d["rubriques"] = f["rubriques"]
        fortes = [x for x in r if x in FORTES]
        prin = (fortes or r or ["8.01"])[0]
        ty = "resultats" if "2.02" in r else "communique" if set(r) <= {"7.01", "8.01"} else "depot_reglementaire"
        if fortes:
            d["important"] = True
        if (ty in ("resultats", "communique") or prin in ("1.01", "2.01", "5.01")) and pieces[0] > 0:
            pieces[0] -= 1
            try:
                g = {} if ty == "resultats" else None
                to = texte_piece(f["lien"], garder=g)
                if to:
                    d["titreOriginal"] = to
                if g and g.get("texte"):
                    d["communique"] = g["texte"]
            except RuntimeError:
                pass
        # 22 déc. 2026 (IONQ, rubrique 3.02) : seules les rubriques « fortes » étaient lues ; tout 8-K de la watchlist l'est, tout de suite
        if ty != "resultats" and t in WL_TICKERS and a_lire(d) and pieces[0] > 0:
            pieces[0] -= 1
            try:
                x = texte_8k(f["lien"])
                if x:
                    d["texte"] = x
                elif x == "":
                    d["routine"] = d["sansContenu"] = True
            except RuntimeError:
                pass
        titre = t + " : " + RUB.get(prin, "dépôt") + (" (8-K, rubrique " + prin + ")" if prin in RUB else " (8-K)")
        if len(r) > 1:
            titre += ", et " + ", ".join(RUB.get(x, x) for x in r if x != prin)[:90]
        return dict(base, type=ty, titre=titre, donnees=d)
    if F.startswith(("10-Q", "10-K", "20-F", "40-F")):
        if pieces[0] > 0 and t in WL_TICKERS:
            pieces[0] -= 1
            try:
                x = extrait_rapport(f["lien"])
                if x:
                    d["extrait"] = x
            except RuntimeError:
                pass
        if F.startswith("10-Q"):
            return dict(base, type="depot_reglementaire", titre=t + " : comptes trimestriels déposés (10-Q)", donnees=dict(d, comptes=True))
        return dict(base, type="depot_reglementaire", titre=t + " : comptes annuels déposés (" + f["forme"] + ")", donnees=dict(d, comptes=True))
    if F.startswith("6-K"):
        if pieces[0] > 0:
            pieces[0] -= 1
            try:
                to = texte_piece(f["lien"], ("EX-99.1", "EX-99", "EX-99.2"))
                if to:
                    d["titreOriginal"] = to
            except RuntimeError:
                pass
        if ROUTINE.search(d.get("titreOriginal", "")):
            d["routine"] = True
        elif t in WL_TICKERS and pieces[0] > 0:
            pieces[0] -= 1
            try:
                x = texte_8k(f["lien"])
                if x:
                    d["texte"] = x
                elif x == "":
                    d["routine"] = d["sansContenu"] = True
            except RuntimeError:
                pass
        return dict(base, type="communique", titre=t + " : communication d'une société étrangère (6-K)", donnees=d)
    if F.startswith("NT "):
        return dict(base, type="depot_reglementaire", titre=t + " : annonce un retard dans le dépôt de ses comptes (" + f["forme"] + ")", donnees=dict(d, important=True))
    if "13D" in F:
        return dict(base, type="depot_reglementaire", titre=t + " : un investisseur déclare plus de 5 % du capital avec l'intention d'agir (13D)", donnees=dict(d, important=True))
    if F in ("4", "4/A"):
        x = formulaire4(f["cik"], f["acc"])
        if not x or not (x["P"]["P"][1] or x["P"]["S"][1]):
            return None
        c = "P" if x["P"]["P"][1] >= x["P"]["S"][1] else "S"
        n, v = x["P"][c]
        sens = "acquiert sur le marché" if c == "P" else "cède sur le marché"
        titre = t + " : " + qualite_fr(x["qualite"]) + " " + sens + " pour " + montant(v) + (" (plan programmé)" if x["plan"] and c == "S" else "")
        return dict(base, type="initie", titre=titre, donnees=dict(d, nom=x["nom"], qualite=x["qualite"], code=c, actions=round(n),
                                                                   montant=round(v), prixMoyen=round(v / n, 2) if n else None,
                                                                   plan10b51=x["plan"], dateTransaction=x["date"]))
    return None


MOTS_RAPPORT = re.compile(r"restat|material weakness|internal investigation|investigation|subpoena|department of justice|"
                          r"export control|going concern|impairment|non-reliance|audit committee|wells notice|settlement|class action", re.I)


def extrait_rapport(lien):
    """10-Q, 10-K, 20-F : partie II (procédures judiciaires, facteurs de risque, autres informations) et phrases qui parlent
    de correction des comptes, d'enquête ou de contrôle interne. Le serveur Cloudflare (refusé par la SEC) le lit dans le journal
    pour son analyse (9 déc. 2026, NVDA : l'analyse recopiait le scénario faute d'avoir le texte du rapport)."""
    b = get(lien)
    if not b:
        return None
    s = b.decode("utf-8", "replace")
    u = None
    for r in re.findall(r"<tr[^>]*>(.*?)</tr>", s, re.S | re.I):
        if re.search(r">\s*(10-Q|10-K|20-F|40-F)(/A)?\s*<", r):
            h = re.search(r'href="([^"]+\.htm)"', r, re.I)
            if h:
                u = urllib.parse.urljoin("https://www.sec.gov", h.group(1).replace("/ix?doc=", "")); break
    if not u:
        return None
    d = get(u, delai=120)
    if not d:
        return None
    t = d.decode("utf-8", "replace")
    t = re.sub(r"(?is)<(script|style|ix:header)[^>]*>.*?</\1>", " ", t)
    t = html.unescape(re.sub(r"<[^>]+>", " ", t))
    t = re.sub(r"\s+", " ", t)
    k = -1
    for m in re.finditer(r"PART II\W{0,10}OTHER INFORMATION", t, re.I):
        k = m.start()
    if k < 0:
        m = list(re.finditer(r"Item 1A\W{0,5}Risk Factors", t, re.I))
        k = m[-1].start() if m else -1
    partie2 = t[k:k + 5000] if k >= 0 else ""
    # 10 déc. 2026 : la lecture se limitait aux procès et risques. On y ajoute la conclusion sur le contrôle interne des comptes
    # (Item 4 / Item 9A) et le début du rapport de gestion (chiffres du trimestre comparés à l'an passé). Dernière occurrence :
    # la première est le sommaire.
    def section(motif, n):
        m = [x for x in re.finditer(motif, t, re.I) if k < 0 or x.start() < k]
        if not m:
            return ""
        d = m[-1].start()
        return t[d:min(d + n, k if k > d else d + n)]
    controle = section(r"Item\W{0,3}(4|9A)\W{0,5}Controls and Procedures", 1800)
    gestion = ""
    g = section(r"Item\W{0,3}(2|7)\W{0,5}Management.s Discussion and Analysis", 60000)
    if g:
        m = re.search(r"(Fiscal Year \d{4} Summary|Quarter(ly)? Summary|Summary of (Our )?Results|Results of Operations|Overview)", g[200:], re.I)
        d0 = 200 + m.start() if m else 0
        gestion = g[d0:d0 + 2500]
        chiffres = []
        for p in re.split(r"(?<=[.;])\s+", g[:40000]):
            if 40 <= len(p) <= 400 and re.search(r"\$\s?[\d.,]+\s?(billion|million)|\d+(\.\d+)?\s?%", p) and re.search(r"revenue|net income|gross margin|operating income|cash|earnings per", p, re.I) and p not in gestion:
                chiffres.append(p)
            if sum(len(x) for x in chiffres) > 1200:
                break
        if chiffres:
            gestion += " | " + " | ".join(chiffres)
    phrases, vus = [], set()
    for p in re.split(r"(?<=[.;])\s+", t):
        if 40 <= len(p) <= 600 and MOTS_RAPPORT.search(p) and p[:80] not in vus and p not in partie2:
            vus.add(p[:80]); phrases.append(p)
        if sum(len(x) for x in phrases) > 3000:
            break
    out = ("RAPPORT DE GESTION : " + gestion + " || " if gestion else "") + ("CONTRÔLE INTERNE : " + controle + " || " if controle else "") \
        + ("PARTIE II : " + partie2 if partie2 else "") + (" || PHRASES CLÉS : " + " | ".join(phrases) if phrases else "")
    return out[:14000] or None


def a_lire(d):
    """dépôt de société dont le texte doit être lu et analysé : 8-K (sauf pièces jointes seules), 6-K hors routine, 13D et avis de retard"""
    F = str(d.get("forme", "")).upper()
    if F.startswith("6-K"):
        return not d.get("routine")
    if "13D" in F or F.startswith("NT "):
        return True
    return F.startswith("8-K") and set(d.get("rubriques") or ["8.01"]) != {"9.01"}


def corps_6k(t):
    """texte d'un 6-K sans sa page de garde (cases à cocher, adresse) ; vide si le document n'est qu'une page de garde (TSM, images)"""
    fin = 0
    for m in re.finditer(r"Form\s+40-F\s*[xo☐☒✓✔]?(?=\W|$)|Rule\s+101\(b\)\(\d\)\s*\)?\s*:?\s*[xo☐☒✓✔]?(?=\W|$)", t[:6000], re.I):
        fin = m.end()
    t = t[fin:].strip(" .:_|")
    return t if len(t) >= 150 else ""


def texte_8k(lien):
    """texte d'un 8-K hors résultats (11 déc. 2026, NXPI 1.01 et 2.03 analysé sans son contenu, puis refusé) :
    corps du document 8-K à partir de la première rubrique (« Item 1.01 »…), puis début de la pièce 99.1 s'il y en a une.
    Le serveur Cloudflare, que la SEC refuse, en tire l'analyse. 7 000 caractères au plus. "" : dépôt lu, mais sans contenu (page de garde seule)."""
    b = get(lien)
    if not b:
        return None
    s = b.decode("utf-8", "replace")
    morceaux, garde = [], False
    for types, n in ((("8-K", "8-K/A", "6-K", "6-K/A", "SC 13D", "SC 13D/A", "SCHEDULE 13D", "SCHEDULE 13D/A", "NT 10-Q", "NT 10-K"), 5500), (("EX-99.1", "EX-99"), 2500)):
        u = None
        for r in re.findall(r"<tr[^>]*>(.*?)</tr>", s, re.S | re.I):
            if any(re.search(r">\s*" + re.escape(ty) + r"\s*<", r) for ty in types):
                h = re.search(r'href="([^"]+\.(?:htm|html|txt)|[^"]*/xsl[^"]+\.xml)"', r, re.I)
                if h:
                    u = urllib.parse.urljoin("https://www.sec.gov", h.group(1).replace("/ix?doc=", ""))
                    break
        if not u:
            continue
        d = get(u)
        if not d:
            continue
        t = html.unescape(re.sub(r"<[^>]+>", " ", d.decode("utf-8", "replace")[:400000]))
        t = re.sub(r"\s+", " ", t).strip()
        if types[0] == "8-K":
            # 8-K : à partir de la première rubrique ; 13D : à partir du but déclaré (Item 4)
            m = re.search(r"Item\s+[1-8]\.\d\d", t, re.I) or re.search(r"Item\s+4\.?\s+Purpose", t, re.I)
            t = t[m.start():] if m else t
            t = re.split(r"\bSIGNATURES?\b\s+Pursuant to", t, flags=re.I)[0]
            if re.search(r"FORM\s+6-K", t[:600], re.I):
                t = corps_6k(t); garde = not t
        if t:
            morceaux.append(("PIÈCE 99.1 : " if types[0] != "8-K" else "") + t[:n])
    return " | ".join(morceaux)[:7000] or ("" if garde else None)


def communiques_manquants(horaire=False):
    """textes officiels encore absents : aujourd'hui, et hier jusqu'à midi (dépôts du soir à New York)"""
    jours = [JOUR_P(MAINTENANT)]
    if MAINTENANT.astimezone(PARIS).hour < 12:
        jours.append(JOUR_P(MAINTENANT - datetime.timedelta(days=1)))
    if horaire:       # une fois par heure : les 8 jours d'avant (texte refusé ou jamais demandé ce jour-là)
        jours += [j for j in (JOUR_P(MAINTENANT - datetime.timedelta(days=k)) for k in range(1, 9)) if j not in jours]
    return sum(textes_du_jour(j) for j in jours)


def textes_du_jour(jour):
    J, _ = lire("data/journal/" + jour + ".json")
    rap = lambda x: x.get("type") == "depot_reglementaire" and (x.get("donnees") or {}).get("comptes")
    wl = lambda x: (x.get("tickers") or [""])[0] in WL_TICKERS
    garde_seule = lambda x: str(x["donnees"].get("forme", "")).upper().startswith("6-K") and " | " not in x["donnees"]["texte"] and re.search(r"FORM\s+6-K", x["donnees"]["texte"][:600], re.I) \
        and not corps_6k(x["donnees"]["texte"])
    k8 = lambda x: x.get("type") in ("depot_reglementaire", "communique") and wl(x) and a_lire(x.get("donnees") or {}) \
        and ("texte" not in (x.get("donnees") or {}) or garde_seule(x)) and (x.get("donnees") or {}).get("essaisTexte", 0) < 3
    # la watchlist d'abord : les dépôts des autres sociétés prenaient les 3 places de chaque passage
    tri = sorted((J or {}).get("evenements") or [], key=lambda y: (wl(y), y.get("quand", "")), reverse=True)
    K = [x for x in tri if str(x.get("id", "")).startswith("sec:") and x.get("lien") and k8(x)][:5]
    L = [x for x in tri if str(x.get("id", "")).startswith("sec:")
         and (x.get("type") == "resultats" or rap(x)) and x.get("lien") and "communique" not in (x.get("donnees") or {}) and "extrait" not in (x.get("donnees") or {})
         and (x.get("donnees") or {}).get("essaisCommunique", 0) < 3][:3]
    if not L and not K:
        return 0
    lus = {}
    for x in K:
        try:
            lus[x["id"]] = ("texte", texte_8k(x["lien"]))
        except RuntimeError:
            lus[x["id"]] = ("texte", None)
    for x in L:
        g = {}
        try:
            if rap(x):
                g["extrait"] = extrait_rapport(x["lien"])
            else:
                texte_piece(x["lien"], garder=g)
        except RuntimeError:
            pass
        lus[x["id"]] = ("extrait", g["extrait"]) if g.get("extrait") else ("communique", g.get("texte"))

    def fusion(v):
        if not v:
            return None
        for y in v.get("evenements") or []:
            if y.get("id") in lus:
                d = y.setdefault("donnees", {})
                cle_essais = "essaisTexte" if lus[y["id"]][0] == "texte" else "essaisCommunique"
                if lus[y["id"]] == ("texte", ""):        # page de garde seule : rien à montrer ni à analyser
                    d.pop("texte", None); d["routine"] = d["sansContenu"] = True
                elif lus[y["id"]][1]:
                    d[lus[y["id"]][0]] = lus[y["id"]][1]; d.pop(cle_essais, None)
                else:
                    d[cle_essais] = d.get(cle_essais, 0) + 1
        v["maj"] = ISO(MAINTENANT)
        return v
    ecrire("data/journal/" + jour + ".json", fusion, "Journal : texte de " + str(len(lus)) + " communiqué(s) de résultats")
    return sum(1 for t in lus.values() if t[1])


def veille_sec(E, U, noms):
    C = ciks(U)
    vus = E.setdefault("vus", {})
    dernier = E.setdefault("dernier", {})
    evs, pieces, compte = [], [25], {}
    for forme in FORMES:
        d0 = dernier.get(forme)
        depuis = max(datetime.datetime.fromisoformat(d0) if d0 else MAINTENANT - datetime.timedelta(hours=6),
                     MAINTENANT - datetime.timedelta(hours=30))
        L = flux(forme, depuis)
        if L:
            dernier[forme] = max(x["quand"] for x in L).isoformat()
        compte[forme] = [len(L), 0]
        faits = set()
        for f in sorted(L, key=lambda x: x["quand"]):
            if f["cik"] not in C or f["acc"] in vus or f["acc"] in faits:
                continue
            if forme == "4" and f["role"] not in ("Issuer",):
                continue
            if "13D" in forme and f["role"] not in ("Subject",):
                continue
            faits.add(f["acc"])
            try:
                e = evenement_sec(f, C[f["cik"]], noms, pieces)
            except RuntimeError as x:
                E.setdefault("erreurs", []).append(str(x)); continue
            vus[f["acc"]] = f["quand"].strftime("%Y-%m-%d")
            if e:
                evs.append(e); compte[forme][1] += 1
    lim = (MAINTENANT - datetime.timedelta(days=4)).strftime("%Y-%m-%d")
    E["vus"] = {k: v for k, v in vus.items() if v >= lim}
    return evs, compte


# ---------------------------------------------------------------- dépêches et communiqués (watchlist)
FILS = {"businesswire.com": "Business Wire", "globenewswire.com": "GlobeNewswire", "prnewswire.com": "PR Newswire",
        "accesswire.com": "Accesswire", "newsfilecorp.com": "Newsfile"}
AGENCES = re.compile(r"reuters|bloomberg|dow jones|associated press|\bap\b|marketwatch|wall street journal|barron", re.I)
STOP = {"inc", "corp", "corporation", "company", "co", "ltd", "plc", "group", "holdings", "the", "sa", "se", "nv", "ag", "class", "and"}


def cite(titre, t, nom):
    """le titre de la dépêche cite-t-il la société (symbole ou premier mot distinctif du nom) ?"""
    if re.search(r"(?<![A-Za-z])\(?\$?" + re.escape(t.split(".")[0]) + r"\)?(?![A-Za-z])", titre):
        return True
    mots = [m for m in re.findall(r"[A-Za-zÀ-ÿ0-9&]+", nom or "") if m.lower() not in STOP and len(m) > 2]
    return bool(mots) and re.search(r"\b" + re.escape(mots[0]) + r"\b", titre, re.I) is not None


def veille_depeches(E, wl, noms):
    evs, vus = [], E.setdefault("dep", {})
    lim = MAINTENANT - datetime.timedelta(hours=36)
    for t in wl:
        try:
            b = get("https://feeds.finance.yahoo.com/rss/2.0/headline?s=" + urllib.parse.quote(t) + "&region=US&lang=en-US", delai=20, essais=2)
        except RuntimeError:
            continue
        if not b:
            continue
        try:
            items = ET.fromstring(b).findall(".//item")
        except ET.ParseError:
            continue
        for it in items:
            ti, li, pd = (it.findtext("title") or "").strip(), (it.findtext("link") or "").strip(), it.findtext("pubDate") or ""
            try:
                q = datetime.datetime.strptime(pd.strip(), "%a, %d %b %Y %H:%M:%S %z")
            except ValueError:
                continue
            if q < lim or not ti or not li or not cite(ti, t, noms.get(t)):
                continue
            k = re.sub(r"[^a-z0-9]+", "", ti.lower())[:60]
            cle = t + ":" + k
            if cle in vus:
                continue
            vus[cle] = q.strftime("%Y-%m-%d")
            hote = urllib.parse.urlsplit(li).netloc.lower()
            fil = next((v for h, v in FILS.items() if hote.endswith(h)), None)
            src = (it.findtext("source") or "").strip()
            evs.append({"id": "dep:" + t + ":" + k[:40], "type": "communique" if fil else "depeche", "quand": ISO(q), "titre": t + " : " + ti,
                        "source": fil or src or "Yahoo Finance", "rang": 1 if fil else 2 if AGENCES.search(src + " " + ti) else 3,
                        "tickers": [t], "lien": li, "donnees": {"langue": "en", "citeSociete": True}})
    lim2 = (MAINTENANT - datetime.timedelta(days=3)).strftime("%Y-%m-%d")
    E["dep"] = {k: v for k, v in vus.items() if v >= lim2}
    return evs


# ---------------------------------------------------------------- calendriers (mode matin)
MACRO_FR = [
    (r"foreign direct investment", "Investissements directs étrangers"), (r"personal spending", "Dépenses des ménages"),
    (r"personal income", "Revenus des ménages"), (r"current account", "Balance des paiements courants"),
    (r"note auction|bond auction|bill auction|tips auction|frn auction", ""),   # adjudications : titre d'origine gardé
    (r"goods trade balance", "Balance commerciale des biens"), (r"pending home sales", "Promesses de ventes de logements"),
    (r"empire state", "Indice manufacturier de New York (Empire State)"), (r"philadelphia fed", "Indice manufacturier de Philadelphie"),
    (r"nahb", "Moral des constructeurs de logements (NAHB)"), (r"api crude oil", "Stocks de pétrole brut (API)"),
    (r"gasoline stocks", "Stocks d'essence (EIA)"), (r"import prices", "Prix à l'importation"), (r"export prices", "Prix à l'exportation"),
    (r"construction output", "Production dans la construction"), (r"m3 money", "Masse monétaire M3"),
    (r"chicago fed national", "Indice d'activité nationale (Fed de Chicago)"), (r"sentix", "Confiance des investisseurs Sentix"),
    (r"unit labour costs", "Coûts salariaux unitaires"), (r"business inventories", "Stocks des entreprises"),
    (r"case-shiller", "Prix des logements Case-Shiller"), (r"composite pmi", "PMI composite"), (r"construction pmi", "PMI de la construction"),
    (r"non ?farm payrolls", "Créations d'emplois non agricoles"), (r"unemployment rate", "Taux de chômage"),
    (r"average hourly earnings", "Salaire horaire moyen"), (r"initial jobless claims", "Inscriptions hebdomadaires au chômage"),
    (r"^exports", "Exportations"), (r"^imports", "Importations"), (r"adp", "Emplois privés ADP"), (r"jolts", "Offres d'emploi JOLTS"), (r"core pce", "Inflation PCE sous-jacente"),
    (r"pce", "Inflation PCE"), (r"core inflation rate|core cpi", "Inflation sous-jacente"), (r"inflation rate|cpi|hicp", "Inflation"),
    (r"ppi", "Prix à la production"), (r"gdp", "PIB"), (r"retail sales", "Ventes au détail"), (r"industrial production", "Production industrielle"),
    (r"durable goods", "Commandes de biens durables"), (r"ism manufacturing", "ISM manufacturier"), (r"ism services|ism non", "ISM des services"),
    (r"manufacturing pmi", "PMI manufacturier"), (r"services pmi", "PMI des services"), (r"composite pmi", "PMI composite"),
    (r"michigan", "Confiance des consommateurs (Michigan)"), (r"consumer confidence", "Confiance des consommateurs"),
    (r"ifo", "Climat des affaires Ifo"), (r"zew", "Sentiment économique ZEW"), (r"housing starts", "Mises en chantier"),
    (r"building permits", "Permis de construire"), (r"existing home sales", "Ventes de logements anciens"), (r"new home sales", "Ventes de logements neufs"),
    (r"balance of trade|trade balance", "Balance commerciale"), (r"crude oil inventories|eia crude", "Stocks de pétrole brut (EIA)"),
    (r"fomc minutes", "Compte rendu de la Fed"), (r"fomc economic projections", "Projections de la Fed"),
    (r"fed interest rate decision", "Décision de taux de la Fed"), (r"fed chair .*speech|powell", "Discours du président de la Fed"),
    (r"ecb interest rate decision|deposit facility rate|main refinancing rate", "Décision de taux de la BCE"),
    (r"ecb press conference", "Conférence de presse de la BCE"), (r"boe interest rate decision", "Décision de taux de la Banque d'Angleterre"),
    (r"boj interest rate decision", "Décision de taux de la Banque du Japon"), (r"interest rate decision", "Décision de taux"),
]
BC = re.compile(r"^interest rate|interest rate decision|deposit facility|rate projection|fomc|fed chair|ecb press|monetary policy|deposit facility|refinancing rate|rate statement|press conference|minutes", re.I)
# étape 3 : variantes d'un même chiffre (sur un mois, sur un an...) et période en français, banques centrales nommées
VARIANTES = [(r"\bMoM\b", "sur un mois"), (r"\bYoY\b", "sur un an"), (r"\bQoQ\b", "sur un trimestre"), (r"\bFlash\b", "première estimation"),
             (r"\bPrel\b", "préliminaire"), (r"\(YTD\)", "cumul de l'année"), (r"\bNSA\b", "non corrigé")]
BANQUE = {"US": "la Fed", "EU": "la BCE", "GB": "la Banque d'Angleterre", "JP": "la Banque du Japon", "CN": "la Banque populaire de Chine"}
MOIS_EN = {"Jan": "janv.", "Feb": "févr.", "Mar": "mars", "Apr": "avr.", "May": "mai", "Jun": "juin", "Jul": "juil.", "Aug": "août",
           "Sep": "sept.", "Oct": "oct.", "Nov": "nov.", "Dec": "déc."}


def periode_fr(x):
    x = str(x or "")
    x = re.sub(r"\b(Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)\b\.?", lambda m: MOIS_EN[m.group(1)], x)
    x = re.sub(r"^w/o\s*", "semaine au ", x)
    x = re.sub(r"([a-zéû]+\.?) (\d{1,2}), (\d{4})", r"\2 \1 \3", x)
    return re.sub(r"\bQ([1-4])\b", r"T\1", x)


# 22 déc. 2026 : importance propre à TRADY. Celle de TradingView met au même rang (2/3) les ventes de porc et l'indice PCE, ce qui
# noyait l'Agenda et usait les quotas d'analyse. 1 = 3/3, 0 = 2/3, -1 = 1/3 (carte repliée, sans analyse). La note d'origine reste
# dans donnees.importanceTV.
NICHE = re.compile(r"pork|beef|poultry|soybean|corn|wheat|cotton|ethanol|wasde|usda|distillate|heating oil|cushing|refinery|"
                   r"\bmba\b|rig count|tic flows|reserve assets|construction output|construction pmi|total accepted|bill auction|frn auction|tips auction|"
                   r"\b(2|3|5|7|20)-year (note|bond) auction|car sales|truck sales|cpi-w|machinery manufacturing|excluding tobacco|"
                   r"budget statement|redbook|crude oil exports|balance sheet|\byy \*|mortgage points|employed persons|real average weekly", re.I)
SECOND = re.compile(r"foreign direct investment|unemployed persons|gfk|^exports|^imports|personal income|building permits", re.I)
MAJEUR = [("US", re.compile(r"^(core )?pce price index|^(core )?inflation rate (mom|yoy)$|non ?farm payrolls|^unemployment rate|^ism (manufacturing|services) pmi$|"
                            r"^gdp growth rate|^retail sales mom|^core ppi mom|^ppi mom|interest rate decision|^interest rate$|fomc minutes|^jolts", re.I)),
          ("EU", re.compile(r"^(core )?inflation rate yoy|ecb interest rate|deposit facility|^gdp growth rate|composite pmi flash|ecb press", re.I))]


def pertinence(en, p, imp):
    if NICHE.search(en):
        return -1
    if any(p == z and m.search(en) for z, m in MAJEUR):
        return 1
    if SECOND.search(en):
        return min(imp, 0)
    return imp


def titre_macro(en, p, bc):
    if bc and re.match(r"(ecb |fed |boe |boj )?interest rate( decision)?$|deposit facility rate|main refinancing rate", en, re.I):
        return "Décision de taux de " + BANQUE.get(p, "la banque centrale")
    fr = next((v for k, v in MACRO_FR if re.search(k, en, re.I)), None)
    if not fr:
        return None
    var = [v for k, v in VARIANTES if re.search(k, en)]
    return fr + (", " + ", ".join(var) if var else "")


PAYS_FR = {"US": "États-Unis", "EU": "zone euro", "FR": "France", "DE": "Allemagne", "GB": "Royaume-Uni", "CN": "Chine", "JP": "Japon"}


def cal_macro(d0, d1):
    u = ("https://economic-calendar.tradingview.com/events?from=%s&to=%s&countries=US,EU,FR,DE,GB,CN,JP" % (ISO(d0), ISO(d1)))
    j = json.loads(get(u, {"Origin": "https://www.tradingview.com", "Referer": "https://www.tradingview.com/", "User-Agent": UA_WEB["User-Agent"]}))
    evs = []
    for x in j.get("result", j) or []:
        imp, p = x.get("importance", -1), x.get("country", "")
        if not x.get("date") or not x.get("title") or imp < (0 if p in ("US", "EU") else 1):
            continue
        en = x["title"].strip()
        bc = bool(BC.search(en))
        fr = titre_macro(en, p, bc)
        evs.append({"id": "cal:macro:" + str(x.get("id") or (p + en + x["date"]))[:80], "type": "banque_centrale" if bc else "chiffre_macro",
                    "quand": x["date"].replace(".000Z", "Z"), "titre": PAYS_FR.get(p, p) + " : " + (fr + (" (" + periode_fr(x["period"]) + ")" if x.get("period") else "") if fr else en),
                    "source": "TradingView (calendrier)" + (", " + x["source"] if x.get("source") else ""), "rang": 2,
                    "lien": x.get("source_url") or "https://www.tradingview.com/economic-calendar/",
                    "donnees": {k: v for k, v in {"pays": p, "titreOriginal": en, "importance": pertinence(en, p, imp), "importanceTV": imp, "attendu": x.get("forecast"),
                                                    "precedent": x.get("previous"), "publie": x.get("actual"), "unite": x.get("unit"),
                                                    "echelle": x.get("scale"), "periode": x.get("period")}.items() if v not in (None, "")}})
    return evs


# ---------------------------------------------------------------- seconde source des chiffres macro (22 déc. 2026)
# TradingView ne donne jamais les PMI de S&P Global (« publié » toujours vide) et tarde parfois sur d'autres chiffres. Le calendrier
# public de MQL5 les a. Une ligne n'est reprise que si le pays, l'indicateur, sa variante (mois, an) et l'heure concordent, et si le
# précédent ne contredit pas : dans le doute, la case reste vide.
MQL_DEVISE = {"USD": "US", "EUR": "EU", "GBP": "GB", "CNY": "CN", "JPY": "JP"}
MQL_PAYS = {"germany": "DE", "france": "FR", "european union": "EU", "united states": "US", "united kingdom": "GB", "china": "CN", "japan": "JP"}
INDIC = [(k, re.compile(v, re.I)) for k, v in [
    ("pmi_manuf_sp", r"(s&p global|markit|hcob|cips|ratingdog|caixin).*manufacturing pmi"), ("pmi_serv_sp", r"(s&p global|markit|hcob|cips|ratingdog|caixin).*services pmi"),
    ("pmi_comp_sp", r"(s&p global|markit|hcob|cips|ratingdog|caixin).*composite pmi"), ("pmi_constr", r"construction pmi"),
    ("pmi_nbs", r"^(nbs )?manufacturing pmi$"), ("ism_manuf", r"^ism manufacturing pmi$"), ("ism_serv", r"^ism (services|non-manufacturing) pmi$"),
    ("ide", r"foreign direct investment"), ("cpi_core", r"^core (cpi|hicp|inflation rate)"), ("cpi", r"^(cpi|hicp|inflation rate)\b"),
    ("ppi_core", r"^core ppi"), ("ppi", r"^ppi\b"), ("pce_core", r"^core pce"), ("pce", r"^pce price"),
    ("ventes_coeur", r"^(core retail sales|retail sales ex autos)"), ("ventes", r"^retail sales\b"), ("prod", r"^industrial production\b"),
    ("chomage", r"^unemployment rate"), ("pib", r"^gdp\b"), ("gfk", r"^gfk "), ("ifo", r"^ifo business climate"),
    ("zew", r"^zew (economic sentiment|indicator of economic sentiment)"), ("mich", r"^michigan consumer sentiment"),
    ("cb", r"^cb consumer confidence"), ("jolts", r"^jolts job openings")]]


def indic(nom):
    n = re.sub(r"\s+", " ", str(nom or "")).strip()
    k = next((k for k, m in INDIC if m.search(n)), None)
    if not k or re.search(r"ex[. ]|excluding", n, re.I) and k != "ventes_coeur":
        return None
    v = "m" if re.search(r"\bmom\b|m/m", n, re.I) else "q" if re.search(r"\bqoq\b|q/q", n, re.I) else "a" if re.search(r"\byoy\b|y/y", n, re.I) else ""
    return (k, v)


def nombre(x):
    """nombre d'un calendrier (« 52.1 », « -2.4% », « 1 234.5 ») ; une valeur avec multiplicateur (K, M, B) n'est pas reprise"""
    m = re.fullmatch(r"\s*(-?\d[\d\s\u00a0,]*(?:\.\d+)?)\s*%?\s*", str(x if x is not None else "").replace("\u2212", "-"))
    return float(re.sub(r"[\s\u00a0,]", "", m.group(1))) if m else None


def lire_mql5(d0, d1):
    corps = urllib.parse.urlencode({"date_mode": 1, "from": d0.strftime("%Y-%m-%dT00:00:00"), "to": d1.strftime("%Y-%m-%dT00:00:00"), "importance": 15, "currencies": 262143}).encode()
    q = urllib.request.Request("https://www.mql5.com/en/economic-calendar/content", data=corps, headers=dict(UA_WEB, **{
        "X-Requested-With": "XMLHttpRequest", "Content-Type": "application/x-www-form-urlencoded", "Referer": "https://www.mql5.com/en/economic-calendar"}))
    with urllib.request.urlopen(q, timeout=20) as r:
        return json.loads(r.read())


def completer_macro(evs, lignes):
    """pose le chiffre de la seconde source sur les événements passés sans « publié » ; renvoie le nombre de chiffres posés"""
    par = {}
    for x in lignes:
        v, k = nombre(x.get("ActualValue")), indic(x.get("EventName"))
        pays = MQL_PAYS.get(str(x.get("CountryName") or "").strip().lower()) or (MQL_DEVISE.get(x.get("CurrencyCode")) if not x.get("CountryName") else None)
        if v is None or not k or not pays or not x.get("FullDate"):
            continue
        par.setdefault((pays,) + k, []).append((datetime.datetime.fromisoformat(x["FullDate"][:19]).replace(tzinfo=datetime.timezone.utc), v, nombre(x.get("PreviousValue"))))
    n = 0
    for e in evs:
        d = e.get("donnees") or {}
        t = datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00"))
        k = indic(d.get("titreOriginal"))
        if d.get("publie") not in (None, "") or t > MAINTENANT or not k or d.get("echelle"):
            continue
        C = [c for c in par.get((d.get("pays"),) + k, []) if abs((c[0] - t).total_seconds()) <= 45 * 60]
        if len(C) != 1:
            continue
        _, v, prec = C[0]
        p = d.get("precedent")
        if isinstance(p, (int, float)) and prec is not None and abs(p - prec) > max(0.35, abs(p) * 0.05):
            continue          # les deux calendriers ne parlent pas de la même série
        d["publie"], d["publieSource"] = v, "MQL5 (calendrier)"
        if p in (None, "") and prec is not None:
            d["precedent"] = prec
        n += 1
    return n


def macro_jour(d0, d1):
    m = cal_macro(d0, d1)
    if any((e["donnees"].get("publie") in (None, "")) and indic(e["donnees"].get("titreOriginal")) and
           datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00")) < MAINTENANT for e in m):
        try:
            completer_macro(m, lire_mql5(d0.astimezone(datetime.timezone.utc), d1.astimezone(datetime.timezone.utc) + datetime.timedelta(days=1)))
        except Exception as x:       # la seconde source ne doit jamais bloquer la première
            print("seconde source macro indisponible : " + type(x).__name__, flush=True)
    return m


def cal_resultats(U, noms, jours):
    evs = []
    MOM = {"time-pre-market": ("avant l'ouverture", "08:00"), "time-after-hours": ("après la clôture", "16:05")}
    for j in jours:
        # 22 déc. 2026 : Nasdaq ne répond plus aux machines de GitHub depuis le 18 ; le serveur Cloudflare le lit (Finnhub en secours)
        source = "Nasdaq"
        try:
            R = json.loads(get(SERVEUR + "/cal-res?jour=" + j, essais=2, delai=30) or b"{}")
            rows, source = R["rows"], R["source"]
        except (RuntimeError, KeyError, ValueError):
            b = get("https://api.nasdaq.com/api/calendar/earnings?date=" + j,
                    dict(UA_WEB, Origin="https://www.nasdaq.com", Referer="https://www.nasdaq.com/"), essais=1, delai=20)
            rows = ((json.loads(b or b"{}").get("data") or {}).get("rows")) or []
        for r in rows:
            t = str(r.get("symbol", "")).upper().replace("-", ".")
            if t not in U:
                continue
            mom, hm = MOM.get(r.get("time"), ("heure non précisée", "12:00"))
            q = datetime.datetime.fromisoformat(j + "T" + hm).replace(tzinfo=NY)
            att = str(r.get("epsForecast") or "").strip()
            evs.append({"id": "cal:res:" + t + ":" + str(r.get("fiscalQuarterEnding", "")).replace("/", "").replace(" ", ""), "type": "resultats", "quand": ISO(q),
                        "titre": t + " : résultats trimestriels attendus, " + mom, "source": source + " (calendrier des résultats)", "rang": 2,
                        "tickers": [t], "lien": "https://www.nasdaq.com/market-activity/stocks/" + t.lower().replace(".", "-") + "/earnings",
                        "donnees": {k: v for k, v in {"moment": mom, "heureApprox": True, "trimestre": r.get("fiscalQuarterEnding"),
                                                        "bpaAttendu": att or None, "nbAnalystes": r.get("noOfEsts"),
                                                        "bpaAnPasse": r.get("lastYearEPS"), "nom": noms.get(t) or r.get("name")}.items() if v not in (None, "", "N/A")}})
    return evs


# ---------------------------------------------------------------- événements de société annoncés par le brief (étape 3)
# Aucune source gratuite et structurée ne donne les journées investisseurs, conférences et dates limites de dépôt.
# Le brief du matin les cherche sur le site de la société ; il doit donner le type (un des 4 ci-dessous) et le lien
# de l'annonce. Sans type ou sans lien, l'événement n'entre pas : le type n'est jamais deviné dans le nom.
TYPES_BRIEF = {"resultats", "depot_reglementaire", "evenement_societe", "conference"}
MOIS_FR = {"jan": 1, "fév": 2, "fev": 2, "mar": 3, "avr": 4, "mai": 5, "juin": 6, "juil": 7, "aoû": 8, "aou": 8, "sep": 9,
           "oct": 10, "nov": 11, "déc": 12, "dec": 12}


def date_brief(e, ref):
    if re.match(r"^\d{4}-\d{2}-\d{2}$", str(e.get("date") or "")):
        return datetime.date.fromisoformat(e["date"])
    m = re.search(r"(\d{1,2})\s+([a-zéû]+)", str(e.get("jour") or "").lower())
    if not m:
        return None
    mo = next((v for k, v in MOIS_FR.items() if m.group(2).startswith(k)), None)
    if not mo:
        return None
    cands = [datetime.date(y, mo, int(m.group(1))) for y in (ref.year - 1, ref.year, ref.year + 1)]
    return min(cands, key=lambda d: abs((d - ref).days))


def resultat_brief(e):
    """Résultat et analyse écrits par le serveur sur la carte du brief : recopiés dans le journal, car le brief du lendemain
    remplace celui du jour et l'analyse disparaissait de l'Agenda (10 déc. 2026, 10-Q de NVDA analysé à 23h02 puis invisible)."""
    r = e.get("resultat")
    if not isinstance(r, dict) or not (r.get("valeur") or r.get("lecture")) or r.get("essai"):
        return None
    return {k: r[k] for k in ("valeur", "lecture", "sens", "source", "par", "provisoire", "suivi", "reaction", "majA", "chiffreA") if r.get(k) not in (None, "")}


def evenements_brief():
    B, _ = lire("data/briefs/latest.json")
    if not B:
        return [], [], 0
    ref = datetime.date.fromisoformat(str(B.get("date") or JOUR_P(MAINTENANT))[:10])
    evs, jours, refus = [], set(), 0
    for e in B.get("semaine") or []:
        ty = e.get("type")
        if ty not in TYPES_BRIEF or e.get("jid"):
            continue                       # macro et banques : le calendrier TradingView fait foi ; jid : déjà dans le journal
        d = date_brief(e, ref)
        lien = str(e.get("lien") or "")
        if not d or not lien.startswith("http"):
            refus += 1
            continue
        h = re.search(r"(\d{1,2})[:h](\d{2})", str(e.get("heure") or ""))
        hs = str(e.get("heure") or "")
        if h:
            q, sans = datetime.datetime(d.year, d.month, d.day, int(h.group(1)), int(h.group(2)), tzinfo=PARIS), False
        elif re.search(r"apr[eè]s", hs, re.I):
            q, sans = datetime.datetime(d.year, d.month, d.day, 16, 5, tzinfo=NY), False
        elif re.search(r"avant", hs, re.I):
            q, sans = datetime.datetime(d.year, d.month, d.day, 8, 0, tzinfo=NY), False
        else:
            q, sans = datetime.datetime(d.year, d.month, d.day, 15, 30, tzinfo=PARIS), True
        nom = str(e.get("nom") or "").strip()
        t = str(e.get("ticker") or "").upper().strip() or (re.match(r"^([A-Z][A-Z0-9.\-]{0,9})\s*:", nom) or [None, ""])[1]
        cle = re.sub(r"[^a-z0-9]+", "-", (nom.split(":", 1)[-1] if t else nom).lower())[:40].strip("-")
        evs.append({"id": "brief:" + ty + ":" + (t or "x") + ":" + d.isoformat() + ":" + cle, "type": ty, "quand": ISO(q), "titre": nom,
                    "source": "Brief du matin, d'après " + (str(e.get("sourceNom") or "").strip() or urllib.parse.urlparse(lien).netloc),
                    "rang": 2, "tickers": [t] if t else [], "lien": lien,
                    "donnees": {k: v for k, v in {"sansHeure": sans or None, "heureTexte": hs or None, "attente": e.get("attente") or e.get("consensus") or None,
                                                    "precedent": e.get("precedent") or None, "importance": e.get("importance"),
                                                    "briefNom": nom, "briefJour": e.get("jour"),
                                                    "resultat": resultat_brief(e)}.items() if v not in (None, "")}})
        jours.add(d.isoformat())
    # le brief couvre aujourd'hui et les jours qu'il cite : un événement retiré du brief disparaît de ces jours-là
    auj = JOUR_P(MAINTENANT)
    if str(B.get("date") or "")[:10] == auj:
        jours |= {auj}
        der = max(jours) if jours else auj
        k = datetime.date.fromisoformat(auj)
        while k.isoformat() < der:
            k += datetime.timedelta(days=1); jours.add(k.isoformat())
    else:
        jours = set()                      # brief d'un autre jour : on ajoute sans rien retirer
    return evs, sorted(jours), refus


# ---------------------------------------------------------------- principal
def main():
    if not CONTACT:
        print("Attention : SEC_CONTACT absent, la SEC peut refuser les requêtes", flush=True)
    t0 = time.monotonic()
    E, _ = lire(ETAT)
    E = E or {}
    E["erreurs"] = []
    U, noms, wl = univers()
    tous, rapport = [], {"mode": MODE}
    # premier passage de chaque heure, quel que soit son retard : « minute < 5 » était manqué dès qu'un passage attendait le précédent (22 déc. 2026)
    heure = MAINTENANT.astimezone(PARIS).strftime("%Y-%m-%dT%H")
    horaire, E["heureFaite"] = E.get("heureFaite") != heure, heure
    # 1. EDGAR
    try:
        ev, compte = veille_sec(E, U, noms)
        tous += ev; rapport["sec"] = compte
    except Exception as x:
        E["erreurs"].append("SEC : " + str(x)[:160])
    # 1 bis. texte des communiqués de résultats du jour encore absent (dépôt rangé avant le 9 déc. 2026 au soir, ou budget de
    #       pièces épuisé) : le serveur Cloudflare en tire le chiffre publié ; 3 par passage, 3 essais par communiqué
    try:
        rapport["communiques"] = communiques_manquants(horaire)
    except Exception as x:
        E["erreurs"].append("communiqués : " + str(x)[:160])
    # 2. dépêches et communiqués de la watchlist, un passage sur trois
    E["passage"] = (E.get("passage") or 0) + 1
    if MODE in ("matin", "essai") or E["passage"] % 3 == 0:
        try:
            ev = veille_depeches(E, wl, noms); tous += ev; rapport["depeches"] = len(ev)
        except Exception as x:
            E["erreurs"].append("dépêches : " + str(x)[:160])
    n, refus = journaliser(tous) if tous else (0, 0)
    rapport.update(nouveaux=n, refuses=refus)
    # 3. calendriers : le matin, ou au premier passage du jour si celui de 7h00 a raté (rattrapage)
    cal_fait = ((E.get("calendrier") or {}).get("maj") or "")[:10] and JOUR_P(datetime.datetime.fromisoformat(E["calendrier"]["maj"].replace("Z", "+00:00"))) == JOUR_P(MAINTENANT)
    if MODE in ("matin", "essai") or ((not cal_fait or horaire and "resultats" not in E["calendrier"]) and MAINTENANT.astimezone(PARIS).weekday() < 5):
        loc = MAINTENANT.astimezone(PARIS)
        jours = [(loc + datetime.timedelta(days=k)).strftime("%Y-%m-%d") for k in range(0, 15)]
        ouvres = [j for j in jours if datetime.date.fromisoformat(j).weekday() < 5][:10]
        cal, C = [], {}
        if ESSAI:     # contrôle de la seconde source : lignes passées sans chiffre avant et après elle, sur 7 jours
            try:
                a7, z = loc - datetime.timedelta(days=7), loc + datetime.timedelta(days=1)
                sans = lambda L: sum(1 for e in L if e["quand"] < ISO(MAINTENANT) and e["donnees"].get("publie") in (None, ""))
                m7 = cal_macro(a7, z); avant = sans(m7)
                C["secondeSource"] = {"sansChiffreAvant": avant, "poses": completer_macro(m7, lire_mql5(a7, z)), "sansChiffreApres": sans(m7)}
                tous += [e for e in m7 if e["donnees"].get("publieSource") or e["donnees"].get("publie") in (None, "") and e["quand"] < ISO(MAINTENANT)]
            except Exception as x:
                E["erreurs"].append("seconde source : " + type(x).__name__)
        try:
            m = macro_jour(datetime.datetime.fromisoformat(jours[0]).replace(tzinfo=PARIS), datetime.datetime.fromisoformat(jours[-1]).replace(tzinfo=PARIS) + datetime.timedelta(days=1))
            cal += m; C["macro"] = len(m)
        except Exception as x:
            E["erreurs"].append("calendrier macro : " + str(x)[:160])
        try:
            r = cal_resultats(U, noms, ouvres); cal += r; C["resultats"] = len(r)
        except Exception as x:
            E["erreurs"].append("calendrier des résultats : " + str(x)[:160])
        if cal:
            nc, rc = journaliser(cal, remplacer="cal:", jours_remplaces=jours if "macro" in C and "resultats" in C else ())
            C.update(nouveaux=nc, refuses=rc)
        E["calendrier"] = dict(C, maj=ISO(MAINTENANT), jusqua=jours[-1])
        rapport["calendrier"] = C
    # 3 bis. chiffres macro du jour relus à chaque passage (TradingView) : le chiffre publié entre dans le journal
    elif MODE == "veille":
        try:
            loc = MAINTENANT.astimezone(PARIS)
            d0 = loc.replace(hour=0, minute=0, second=0, microsecond=0)
            # 22 déc. 2026 : une fois par heure, les 3 jours d'avant sont relus aussi (chiffre publié en retard, ou révélé après minuit)
            recul = 0 if not horaire else 3 if E.get("macro7") == JOUR_P(MAINTENANT) else 7      # 7 jours une fois par jour
            m = macro_jour(d0 - datetime.timedelta(days=recul), d0 + datetime.timedelta(days=1))
            jours_m = [(loc - datetime.timedelta(days=k)).strftime("%Y-%m-%d") for k in range(recul, -1, -1)]
            m = [e for e in m if JOUR_P(datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00"))) in jours_m]
            if m:
                # seul le jour même voit ses lignes retirées par le calendrier ; les jours passés sont seulement complétés
                journaliser(m, remplacer="cal:macro:", jours_remplaces=[JOUR_P(MAINTENANT)])
                rapport["macroDuJour"] = len(m)
                if recul == 7:
                    E["macro7"] = JOUR_P(MAINTENANT)
        except Exception as x:
            E["erreurs"].append("macro du jour : " + str(x)[:160])
    # 3 ter. événements de société annoncés par le brief (type et lien donnés par le brief), à chaque passage
    try:
        cal_res = set()
        evb, jb, rb = evenements_brief()
        # résultats déjà au calendrier de Nasdaq : lus dans les jours concernés
        jr = sorted({datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00")).astimezone(PARIS).strftime("%Y-%m-%d") for e in evb if e["type"] == "resultats"})
        for j in jr:
            Jj, _ = lire("data/journal/" + j + ".json")
            for x in (Jj or {}).get("evenements") or []:
                if x.get("id", "").startswith("cal:res:"):
                    for t in x.get("tickers") or []:
                        cal_res.add((t, j))
        if cal_res:
            evb = [e for e in evb if not (e["type"] == "resultats" and e["tickers"] and (e["tickers"][0], JOUR_P(datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00")))) in cal_res)]
        if evb or jb:
            nb, rbb = journaliser(evb, remplacer="brief:", jours_remplaces=jb)
            rapport["brief"] = {"evenements": len(evb), "nouveaux": nb, "sansLienNiDate": rb}
        E["brief"] = {"maj": ISO(MAINTENANT), "evenements": len(evb), "refuses": rb}
    except Exception as x:
        E["erreurs"].append("brief : " + str(x)[:160])
    # 3 quater. « Ça bouge » : rendement anormal, heure du décrochage, cause datée tirée du journal (étape 4)
    try:
        mouvements.init(NY, get)
        cache = {}
        def lire_jour(j):
            if j not in cache:
                J, _ = lire("data/journal/" + j + ".json")
                cache[j] = list((J or {}).get("evenements") or [])
                if ESSAI:   # en essai rien n'est écrit : on ajoute ce que ce passage a trouvé
                    cache[j] += [e for e in tous if JOUR_P(datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00"))) == j]
            return cache[j]
        mv, cm = mouvements.analyser(dict(YS), noms, E, lire_jour, MAINTENANT, E["erreurs"], PARIS)
        ecr = mouvements.a_ecrire(mv, E, MAINTENANT)
        if ecr:
            nm, _ = journaliser([e for e, _ in ecr], remplacer="mvt:")
            cm["ecrits"] = len(ecr)
        rapport["mouvements"] = cm
        if ESSAI:
            tous = mv + tous
    except Exception as x:
        E["erreurs"].append("mouvements : " + (type(x).__name__ + " " + str(x))[:160])
    # 3 quater bis. réaction mesurée des marchés et de la watchlist à chaque événement de l'Agenda (bloc 2, 16 déc. 2026)
    try:
        reactions.init(get, lire, gh, MAINTENANT, ESSAI)
        rapport["reactions"] = reactions.suivi(lire_jour, E.get("profils"), MAINTENANT, MODE == "matin")
    except Exception as x:
        E["erreurs"].append("réactions : " + (type(x).__name__ + " " + str(x))[:160])
    # 3 quinquies. journal de l'Agenda (publiés, analyses, délais) : le matin (veille figée), puis une fois par heure
    if MODE in ("matin", "bilan", "essai") or (MODE == "veille" and horaire):
        try:
            rapport["bilanAgenda"] = agenda_bilan.tourner(lire, ecrire, wl, MAINTENANT, PARIS, MODE in ("matin", "bilan", "essai"), ESSAI)
        except Exception as x:
            E["erreurs"].append("journal de l'Agenda : " + (type(x).__name__ + " " + str(x))[:160])
    # 4. état et compteurs du jour
    jour = JOUR_P(MAINTENANT)
    cj = E.get("compte") if (E.get("compte") or {}).get("jour") == jour else {"jour": jour, "sec": 0, "depeches": 0, "passages": 0}
    cj["passages"] += 1
    cj["sec"] += sum(v[1] for v in (rapport.get("sec") or {}).values())
    cj["depeches"] += rapport.get("depeches", 0)
    E["compte"] = cj
    E.update(maj=ISO(MAINTENANT), mode=MODE, duree=round(time.monotonic() - t0), requetesSec=COMPTE["n"], ok=not E["erreurs"])
    E["historique"] = ([{"maj": E["maj"], "mode": MODE, "n": n, "ok": E["ok"]}] + (E.get("historique") or []))[:30]
    if not ESSAI:
        ecrire(ETAT, lambda v: E, "Veilleur : " + MODE + ", " + str(n) + " nouvel(s) événement(s)")
    # journal public : seulement des nombres
    print(json.dumps({"rapport": rapport, "erreurs": E["erreurs"], "requetesSec": COMPTE["n"], "duree": E["duree"]}, ensure_ascii=False), flush=True)
    if ESSAI:
        ech = {}
        for e in tous:
            ech.setdefault(e["type"], e)
        # exemples gardés dans le dépôt privé de données (data/meta/veilleur_essai.json), jamais affichés
        corps = json.dumps({"maj": ISO(MAINTENANT), "rapport": rapport, "erreurs": E["erreurs"], "exemples": ech, "n": len(tous),
                            "tous": tous[:400]}, ensure_ascii=False, indent=1) + "\n"
        j = gh("data/meta/veilleur_essai.json")
        gh("data/meta/veilleur_essai.json", "PUT", {"message": "Veilleur : essai", "content": base64.b64encode(corps.encode()).decode(), **({"sha": j["sha"]} if j else {})})
    if E["erreurs"] and not tous and MODE != "essai":
        sys.exit(1)


if __name__ == "__main__":
    main()
