#!/usr/bin/env python3
"""« Ça bouge » sur le journal (refonte du Desk, étape 4, 7 déc. 2026).

Appelé par le veilleur (scripts/journal.py) à chaque passage. Pour chaque action de la watchlist :
  1. rendement depuis la clôture précédente (pré-marché et après-Bourse compris), cours Yahoo toutes les 5 min ;
  2. rendement ANORMAL : ce qui reste une fois retiré ce que le marché explique (Nasdaq 100 via QQQ pour les titres
     américains, indice local pour les autres), avec le bêta du titre mesuré sur 6 mois ; puis face à son groupe
     (le fonds sectoriel qui lui ressemble le plus sur 6 mois : semi-conducteurs, logiciels, uranium, quantique…) ;
  3. heure du décrochage : la fenêtre de 15 min (ou la période de Bourse fermée) où le rendement anormal a le plus bougé,
     et la part du mouvement qu'elle porte ;
  4. cause datée : un événement du journal (dépôt SEC, communiqué, résultats, dépêche citant la société) publié autour
     de cette heure. Sinon, rien : « cause non trouvée », dit honnêtement.
Un mouvement retenu devient un événement « mouvement » du journal (id mvt:<titre>:<séance>), mis à jour au fil de la séance.

Les journaux du workflow sont publics : rien d'autre que des nombres n'est affiché.
"""
import datetime, json, math, re, urllib.parse

NY = None   # posé par init()
COURBES = {}   # courbes 5 min lues pendant ce passage (reprises par scripts/reactions.py, sans nouvelle requête)
UTC = datetime.timezone.utc
ISO = lambda d: d.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
YMAP = {"SOH1": "SOI.PA", "NOVO_B": "NOVO-B.CO", "STLAP": "STLAP.PA", "NXI": "NXI.PA"}
INDICES = {".PA": ("^FCHI", "CAC 40"), ".CO": ("^OMXC25", "OMX Copenhague 25"), ".AS": ("^AEX", "AEX"), ".DE": ("^GDAXI", "DAX"),
           ".L": ("^FTSE", "FTSE 100"), ".SW": ("^SSMI", "SMI"), ".MC": ("^IBEX", "Ibex 35"), ".MI": ("FTSEMIB.MI", "FTSE MIB"),
           ".BR": ("^BFX", "Bel 20"), ".ST": ("^OMX", "OMX Stockholm 30"), ".HE": ("^OMXH25", "OMX Helsinki 25")}
MARCHE_US = ("QQQ", "Nasdaq 100")
GROUPES = {"SMH": "semi-conducteurs", "IGV": "logiciels", "CIBR": "cybersécurité", "XLK": "technologie", "XLC": "communication et internet",
           "XLY": "consommation cyclique", "XLP": "consommation courante", "XLV": "santé", "XBI": "biotechnologies", "IHI": "matériel médical",
           "XLE": "énergie", "XLU": "services aux collectivités", "URA": "uranium et nucléaire", "GDX": "mines d'or", "XLI": "industrie",
           "XLB": "matériaux", "XLF": "finance", "XLRE": "immobilier", "QTUM": "quantique et calcul avancé", "WGMI": "mineurs de bitcoin",
           "ITA": "défense et aéronautique", "UFO": "spatial", "KWEB": "internet chinois", "TAN": "solaire", "ARKK": "valeurs d'innovation (ARK)"}
SEUIL_BRUT = 3.0          # % : le seuil historique des bulles « Ça bouge »
SEUIL_ANORMAL = 2.0       # % : rendement anormal minimal…
SEUIL_SIGMA = 2.5         # … et au moins 2,5 fois l'écart quotidien habituel du titre
FEN = 15 * 60             # fenêtre du décrochage, en secondes
AVANT, APRES = 45 * 60, 10 * 60   # tolérance autour de la fenêtre pour rattacher un événement du journal
RESUME = re.compile(r"\b(why (is|are|did)|what'?s going on|here'?s why|stock (is )?(soar|jump|surg|plung|tumbl|sink|fall|drop|rall|climb|slid)\w*|shares (are )?(soar|jump|surg|plung|tumbl|sink|fall|drop|rall|climb|slid)\w*|(is|are) (up|down|higher|lower) today|trending|movers?)\b", re.I)
OPINION = re.compile(r"\b(should you|is it time|buy now|could|prediction|top \d+|best stocks?|stocks? to (buy|watch)|why I|I'm|my |motley|reddit contributors|famous investor|hedge fund (took|bought|sold)|own .* here'?s who|takeaways|long-term investors|things to know|reasons? (to|why)|\d+ (key|things|reasons|stocks)|vs\.?|or\b.*\bwhich|buying opportunity|millionaire|retire|dividend stocks?|forever|before you buy|turned \$|\$[\d,]+ (invested|investment)|history says|here'?s (what|how|why)|what to know|facts to know|explained|compared|is it (cheap|a buy|too late)|cheap for a reason|stock has been|cut in half|all-time|in \d+ years|valuation|bull case|bear case|analysis:|opinion|commentary|column|watchlist|sees (a )?(more|less) significant)\b|\?\s*$", re.I)
# sens d'une dépêche : bonne ou mauvaise nouvelle pour la société (titre seul) ; une dépêche nettement de sens contraire au mouvement n'en est pas la cause
POS = re.compile(r"\b(beats?|tops|surpass\w*|exceed\w*|raises?|raised|lifts?|boosts?|upgrad\w*|outperform|overweight|record|wins?|won|awarded|selected|approv\w*|clearance|cleared|breakthrough|expan\w*|buyback|repurchase|soar\w*|surg\w*|jump\w*|rall\w*|spik\w*|climb\w*|rocket\w*|higher|gains?|rises?|rose|strong|ends? (restriction|ban|probe))\b", re.I)
NEG = re.compile(r"\b(miss(es|ed)?|cuts?|lowers?|lowered|downgrad\w*|underperform|underweight|weak\w*|warn\w*|disappoint\w*|delay\w*|recall\w*|halt\w*|suspend\w*|lawsuit|sued|probe|investigat\w*|subpoena|fraud|short seller|offering|dilut\w*|resign\w*|steps down|layoffs?|plung\w*|tumbl\w*|sink\w*|sank|slid\w*|slump\w*|drops?|dropped|falls?|fell|crash\w*|lower|declin\w*|reject\w*|fail\w*|terminat\w*|fines?|penalt\w*|risks?|collapse\w*)\b", re.I)
def sens_titre(brut):
    p, n = len(POS.findall(brut)), len(NEG.findall(brut))
    return 1 if p > n else -1 if n > p else 0
FAIT = re.compile(r"\b(announc\w*|report\w*|results?|earnings|revenue|guidance|forecast|outlook|contract|deal|agreement|acqui\w*|merger|takeover|buyout|partner\w*|upgrad\w*|downgrad\w*|price target|rating|initiat\w*|fda|approv\w*|clearance|trial|recall|lawsuit|sue[sd]?|probe|investigat\w*|subpoena|settle\w*|offering|stake|buyback|repurchase|dividend|split|launch\w*|unveil\w*|order|award\w*|wins?|won|selected|cuts?|raises?|lifts?|lowers?|layoffs?|resign\w*|steps down|appoint\w*|ceo|tariff\w*|ban\w*|sanction\w*|halt\w*|suspend\w*|delist\w*|bankrupt\w*|default|downturn|warn\w*|short seller|hack\w*|breach|outage|data|sales|deliveries|shipments?|miss\w*|filing|deadline|delay\w*|weakness\w*|restat\w*|accounting|talks|call(s|ed)? off|ends?|terminat\w*|cancel\w*)\b", re.I)
MOUV = re.compile(r"\b(soar|jump|surg|plung|tumbl|sink|sank|fall|fell|drop|rall|climb|slid|slump|rise|rises|rose|gain|spike|pop|crater|dive|dip|down \d|up \d)\w*", re.I)
EXPLI = 150 * 60          # une dépêche qui explique le mouvement (« X chute de 6 % après … ») peut paraître jusqu'à 2 h 30 après
CAUSE_DANS = re.compile(r"\b(after|on|following|amid|as|over|despite)\b\s+(.{8,})$", re.I)


def init(ny, get):
    global NY, GET
    NY, GET = ny, get


def ysym(i):
    t = i["t"]
    if i.get("y"):
        return i["y"]
    if t in YMAP:
        return YMAP[t]
    if re.search(r"\.[A-Z]{1,3}$", t):
        return t
    if i.get("eu"):
        return t.replace("_", "-") + ".PA"
    return t.replace(".", "-")


def marche_de(sym):
    for suf, v in INDICES.items():
        if sym.endswith(suf):
            return v
    return MARCHE_US


def chart(sym, q):
    b = GET("https://query1.finance.yahoo.com/v8/finance/chart/" + urllib.parse.quote(sym) + "?" + q, delai=20, essais=2)
    r = json.loads(b)["chart"]["result"][0] if b else None
    return r


# ---------------------------------------------------------------- profils (une fois par jour)
def quotidien(sym):
    r = chart(sym, "range=6mo&interval=1d")
    if not r:
        return {}
    ts, cl = r.get("timestamp") or [], ((r.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
    S, prec = {}, None
    for t, c in zip(ts, cl):
        if c is None:
            continue
        d = datetime.datetime.fromtimestamp(t, UTC).strftime("%Y-%m-%d")
        if prec:
            S[d] = c / prec - 1
        prec = c
    return S


def reg(a, b):
    """bêta de a sur b, corrélation, écart type du résidu (rendements quotidiens, dates communes)"""
    d = [k for k in a if k in b]
    if len(d) < 40:
        return None
    x, y = [b[k] for k in d], [a[k] for k in d]
    mx, my = sum(x) / len(x), sum(y) / len(y)
    vx = sum((v - mx) ** 2 for v in x) / len(x)
    vy = sum((v - my) ** 2 for v in y) / len(y)
    c = sum((x[i] - mx) * (y[i] - my) for i in range(len(x))) / len(x)
    if vx <= 0 or vy <= 0:
        return None
    be = c / vx
    res = [y[i] - be * x[i] for i in range(len(x))]
    mr = sum(res) / len(res)
    return {"beta": round(be, 3), "corr": round(c / math.sqrt(vx * vy), 3), "sig": round(math.sqrt(sum((v - mr) ** 2 for v in res) / len(res)) * 100, 3)}


def profils(items, anciens, jour, erreurs):
    """bêta face au marché, groupe le plus proche (corrélation sur 6 mois) et écart habituel ; gardés pour la journée"""
    P = {t: p for t, p in (anciens or {}).items() if p.get("jour") == jour and t in items}
    manque = [t for t in items if t not in P]
    if not manque:
        return P
    cache = {}
    def serie(s):
        if s not in cache:
            try:
                cache[s] = quotidien(s)
            except Exception:
                cache[s] = {}
        return cache[s]
    for t in manque:
        s = items[t]
        a = serie(s)
        if len(a) < 40:
            P[t] = {"jour": jour, "y": s, "ko": True}
            continue
        ms, mn = marche_de(s)
        m = reg(a, serie(ms)) or {"beta": 1.0, "corr": None, "sig": None}
        # 10 déc. 2026 : bêta brut sur 6 mois trop haut pour les titres agités (MU 2,67 : un repli de 4,2 % devenait « +5,9 points propres »).
        # Bêta ajusté de Blume (2/3 du brut + 1/3 de 1), borné entre 0 et 2
        m["beta"] = round(max(0.0, min(2.0, 0.67 * m["beta"] + 0.33)), 3)
        meilleur = None
        for g in GROUPES:
            r = reg(a, serie(g))
            if r and r["corr"] is not None and (not meilleur or r["corr"] > meilleur[1]["corr"]):
                meilleur = (g, r)
        p = {"jour": jour, "y": s, "marche": ms, "marcheNom": mn, "beta": m["beta"], "sig": m["sig"]}
        if meilleur and meilleur[1]["corr"] >= 0.45:
            p.update(groupe=meilleur[0], groupeNom=GROUPES[meilleur[0]], betaG=round(max(0.0, min(2.0, 0.67 * meilleur[1]["beta"] + 0.33)), 3), corrG=meilleur[1]["corr"], sigG=meilleur[1]["sig"])
        P[t] = p
    if sum(1 for t in manque if P[t].get("ko")) > len(manque) / 2:
        erreurs.append("mouvements : historiques Yahoo illisibles pour " + str(sum(1 for t in manque if P[t].get("ko"))) + " titres")
    return P


# ---------------------------------------------------------------- séance et courbe du jour
def jour_5m(sym):
    """points 5 min des 5 derniers jours (pré et après-Bourse compris) et séances régulières"""
    r = chart(sym, "range=5d&interval=5m&includePrePost=true")
    if not r:
        return None
    ts, cl = r.get("timestamp") or [], ((r.get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
    pts = [(t, c) for t, c in zip(ts, cl) if c is not None]
    tp = (r.get("meta") or {}).get("tradingPeriods") or {}
    regs = tp.get("regular") if isinstance(tp, dict) else tp
    seances = sorted({(p["start"], p["end"]) for jour in (regs or []) for p in (jour if isinstance(jour, list) else [jour]) if isinstance(p, dict)})
    return {"pts": pts, "seances": seances}


def reference(c):
    """séance étudiée et cours de référence.
    En séance : la séance en cours, référence = clôture de la précédente.
    Hors séance, le jour même (après-Bourse) : la séance du jour, après-Bourse compris.
    Avant l'ouverture (pré-marché d'un nouveau jour) : depuis la clôture de la dernière séance."""
    pts, S = c["pts"], c["seances"]
    if not pts or not S:
        return None
    dernier = pts[-1][0]
    dny = lambda x: datetime.datetime.fromtimestamp(x, NY).strftime("%Y-%m-%d")
    cur = next((s for s in S if s[0] <= dernier < s[1]), None)
    finies = [s for s in S if s[1] <= dernier]
    if cur:
        prec = [s for s in finies if s[1] <= cur[0]]
        etudiee = cur
    elif finies and dny(finies[-1][0]) == dny(dernier):
        etudiee, prec = finies[-1], finies[:-1]
    else:
        etudiee, prec = None, finies
    if not prec:
        return None
    t0 = prec[-1][1]
    ref = prix_a(pts, t0 + 60)
    if not ref:
        return None
    return {"t0": t0, "ref": ref, "jour": dny(etudiee[0]) if etudiee else dny(dernier), "pts": [(t, p) for t, p in pts if t > t0 + 60]}


def rdt(C, t0, tt):
    """rendement (en %) d'une courbe entre t0 et tt"""
    if not C:
        return None
    a, b = prix_a(C["pts"], t0 + 60), prix_a(C["pts"], tt)
    return (b / a - 1) * 100 if a and b else None


def prix_a(pts, t):
    """dernier cours connu à l'instant t"""
    v = None
    for u, p in pts:
        if u > t:
            break
        v = p
    return v


def decrochage(serie, total):
    """fenêtre (15 min, ou période sans cotation) où le rendement anormal a le plus bougé dans le sens du mouvement"""
    sg = 1 if total >= 0 else -1
    best = None
    for i in range(1, len(serie)):
        t, a = serie[i]
        j = i - 1
        while j > 0 and t - serie[j - 1][0] <= FEN:
            j -= 1
        d = (a - serie[j][1]) * sg
        if best is None or d > best[0]:
            ferme = t - serie[i - 1][0] > 40 * 60 and j == i - 1
            # un point Yahoo de 5 min porte l'heure de son début : son cours est celui de la fin, 5 min plus tard
            best = (d, serie[j][0] + (300 if j > 0 else 0), t + (0 if ferme else 300), ferme, j, i)
    if not best or best[0] <= 0:
        return None
    # resserrer sur le pas de 5 min qui porte l'essentiel de la fenêtre
    j, i = best[4], best[5]
    if i - j > 1:
        k = max(range(j + 1, i + 1), key=lambda k: (serie[k][1] - serie[k - 1][1]) * sg)
        if (serie[k][1] - serie[k - 1][1]) * sg >= 0.6 * best[0]:
            ferme = serie[k][0] - serie[k - 1][0] > 40 * 60
            best = (best[0], serie[k - 1][0] + (300 if k > 1 else 0), serie[k][0] + (0 if ferme else 300), ferme)
    return {"debut": best[1], "fin": best[2], "part": min(1.0, round(best[0] / abs(total), 2)) if total else 0, "ferme": best[3]}


# ---------------------------------------------------------------- cause datée tirée du journal
def pos_sujet(brut, t, nom):
    tk = t.split(".")[0]
    P = [m.start() for m in [re.search(r"(?<![A-Za-z])\(?\$?" + re.escape(tk) + r"\)?(?![A-Za-z])", brut)] if m]
    mots = [m for m in re.findall(r"[A-Za-zÀ-ÿ0-9&]+", nom or "") if m.lower() not in ("inc", "corp", "corporation", "company", "co", "ltd", "plc", "group", "holdings", "the", "sa", "se", "nv", "ag", "class", "and") and len(m) > 2]
    if mots:
        m = re.search(r"\b" + re.escape(mots[0]) + r"\b", brut, re.I)
        if m:
            P.append(m.start())
    return min(P) if P else None


def sujet(brut, t, nom):
    """la société est-elle le sujet de la dépêche (citée dans les 35 premiers caractères, ou sous la forme (TICKER)) ?"""
    tk = t.split(".")[0]
    if re.search(r"[($:]" + re.escape(tk) + r"\b", brut):
        return True
    debut = brut[:35]
    if re.search(r"(?<![A-Za-z])" + re.escape(tk) + r"(?![A-Za-z])", debut):
        return True
    mots = [m for m in re.findall(r"[A-Za-zÀ-ÿ0-9&]+", nom or "") if m.lower() not in ("inc", "corp", "corporation", "company", "co", "ltd", "plc", "group", "holdings", "the", "sa", "se", "nv", "ag", "class", "and") and len(m) > 2]
    return bool(mots) and re.search(r"\b" + re.escape(mots[0]) + r"\b", debut, re.I) is not None


def poids(e, t="", nom="", sens=0):
    d = e.get("donnees") or {}
    ty, ti = e.get("type"), e.get("titre") or ""
    if ty == "initie" or d.get("routine"):
        return None
    if ty in ("chiffre_macro", "banque_centrale", "mouvement"):
        return None
    brut = ti.split(" : ", 1)[-1]
    if ty == "depeche" and OPINION.search(brut):
        return None
    resume = ty == "depeche" and (RESUME.search(brut) or MOUV.search(brut))
    if resume and not CAUSE_DANS.search(brut):
        return None    # « pourquoi l'action monte » : décrit le mouvement, ne dit pas sa cause
    if ty == "depeche":
        if resume:
            m, ps = MOUV.search(brut) or RESUME.search(brut), pos_sujet(brut, t, nom)
            if ps is None or ps > m.start():
                return None    # « Shopify monte grâce à Meta » explique Shopify, pas Meta
        if not sujet(brut, t, nom):
            return None    # la société n'est citée qu'en passant (« trivago … sur Muse, de Meta »)
        if (e.get("rang") or 3) >= 3 and not FAIT.search(brut) and not resume:
            return None    # presse sans fait daté (annonce, chiffre, décision) : pas une cause
        if sens and sens_titre(brut) == -sens:
            return None    # 10 déc. 2026 : MU +10,5 % « expliqué » par une baisse d'objectif de cours ; une nouvelle de sens contraire n'est pas la cause
    p = {1: 30, 2: 20, 3: 10}.get(e.get("rang") or 3, 10)
    if ty == "resultats":
        p += 25
    elif ty == "depot_reglementaire":
        if re.search(r"rubrique 5\.07|assembl", ti):
            return None    # votes d'assemblée : routine, jamais la cause d'un mouvement (MSFT, 8 et 9 déc.)
        p += 15 if d.get("important") else 0
        if d.get("comptes") and not d.get("important"):
            p -= 10
    elif ty in ("evenement_societe", "conference"):
        p += 12
    elif ty == "communique":
        p += 8
    if resume:
        p -= 5
        e["_expli"] = True
    return p


def cause(t, deb, fin, ferme, lire_jour, nom="", macro=False, sens=0, t0=None):
    """événements du titre publiés dans la fenêtre du décrochage (élargie de 45 min avant et 10 min après).
    10 déc. 2026 : un décrochage au pré-marché ou dans les 20 premières minutes de séance est un trou d'ouverture, qui digère tout
    ce qui est paru depuis la clôture précédente (IREN : l'avertissement de Nvidia à 5h, décrochage à 15h35) : fenêtre depuis cette clôture."""
    a, b = deb - AVANT, fin + (APRES if macro else EXPLI)
    if ferme:
        a = deb - 15 * 60
    if t0 and not macro and deb - t0 < 18 * 3600:
        ouv = ouverture_apres(t0)
        if ouv and deb <= ouv + 20 * 60:
            a = min(a, t0 - 30 * 60)
    jours = sorted({datetime.datetime.fromtimestamp(x, NY).astimezone(PARIS).strftime("%Y-%m-%d") for x in (a, b, (a + b) / 2)})
    cand = []
    for j in jours:
        for e in lire_jour(j):
            if macro:
                if e.get("type") not in ("chiffre_macro", "banque_centrale"):
                    continue
                dd = e.get("donnees") or {}
                if dd.get("publie") in (None, "") and e.get("type") == "chiffre_macro":
                    continue    # chiffre pas encore publié
            elif t not in (e.get("tickers") or []):
                continue
            try:
                q = datetime.datetime.fromisoformat(e["quand"].replace("Z", "+00:00")).timestamp()
            except Exception:
                continue
            if not (a <= q <= b):
                continue
            # résultats au calendrier : heure approchée (8h00 ou 16h05 à New York), acceptée dans une fenêtre fermée ou proche
            e.pop("_expli", None)
            p = (20 + 5 * int((e.get("donnees") or {}).get("importance") or 0)) if macro else poids(e, t, nom, sens)
            expli = bool(e.pop("_expli", False))
            if p is None or (q > fin + APRES and not expli):
                continue
            ecart = 0 if deb <= q <= fin else (deb - q if q < deb else q - fin)
            # une explication après coup compte moins qu'un fait publié avant ou pendant le décrochage
            cand.append((p - ecart / (1800 if expli else 600) - (8 if expli else 0), q, e, expli))
    cand.sort(key=lambda x: (-x[0], x[1]))
    vus, L = set(), []
    for s, q, e, expli in cand:
        k = re.sub(r"[^a-z0-9]", "", (e.get("titre") or "").lower())[:50]
        if k in vus:
            continue
        vus.add(k)
        L.append({"id": e.get("id"), "type": e.get("type"), "titre": e.get("titre"), "quand": e.get("quand"), "source": e.get("source"),
                  "rang": e.get("rang"), "lien": e.get("lien"), "titreOriginal": (e.get("donnees") or {}).get("titreOriginal"),
                  "ecartMin": round((q - deb) / 60) if q < deb else round((q - fin) / 60) if q > fin else 0, "apresCoup": expli})
    return L[:3], (a, b)


PARIS = None


def ouverture_apres(t0):
    """ouverture de la séance de New York qui suit la clôture t0 (9h30, jour ouvré suivant)"""
    d = datetime.datetime.fromtimestamp(t0, NY)
    for k in range(1, 5):
        j = (d + datetime.timedelta(days=k)).replace(hour=9, minute=30, second=0, microsecond=0)
        if j.weekday() < 5:
            return j.timestamp()
    return None


def fr(x, n=1):
    return (("+" if x > 0 else "") + ("%." + str(n) + "f") % x).replace(".", ",").replace("-", "−")


def heure(t):
    return datetime.datetime.fromtimestamp(t, PARIS).strftime("%Hh%M")


def analyser(items, noms, E, lire_jour, maintenant, erreurs, paris):
    global PARIS
    PARIS = paris
    jour = maintenant.astimezone(paris).strftime("%Y-%m-%d")
    P = profils(items, E.get("profils"), jour, erreurs)
    E["profils"] = P
    global COURBES
    courbes, evs, cpt = {}, [], {"titres": 0, "lus": 0, "retenus": 0, "avecCause": 0}
    COURBES = courbes
    def courbe(s):
        if s not in courbes:
            try:
                courbes[s] = jour_5m(s)
            except Exception:
                courbes[s] = None
        return courbes[s]
    for t, s in items.items():
        p = P.get(t) or {}
        if p.get("ko"):
            continue
        cpt["titres"] += 1
        c = courbe(s)
        if not c:
            continue
        R = reference(c)
        if not R or not R["pts"]:
            continue
        cpt["lus"] += 1
        der_t, der_p = R["pts"][-1]
        brut = (der_p / R["ref"] - 1) * 100
        M = courbe(p.get("marche") or MARCHE_US[0])
        G = courbe(p["groupe"]) if p.get("groupe") else None
        t0 = R["t0"]
        be = p.get("beta") if p.get("beta") is not None else 1.0
        rm = rdt(M, t0, der_t) or 0.0
        anorm = brut - be * rm
        rg = rdt(G, t0, der_t)
        anorm_g = brut - p.get("betaG", 1.0) * rg if rg is not None else None
        sig = p.get("sig") or None
        mult = abs(anorm) / sig if sig else None
        fort = abs(anorm) >= SEUIL_ANORMAL and (mult is None or mult >= SEUIL_SIGMA)
        if abs(brut) < SEUIL_BRUT and not fort:
            continue
        serie = [(t0, 0.0)] + [(tt, (pp / R["ref"] - 1) * 100 - be * (rdt(M, t0, tt) or 0.0)) for tt, pp in R["pts"]]
        # verdict : propre au titre, porté par son groupe, ou par le marché
        expl_m = be * rm
        resiste = anorm * brut < 0
        if resiste:
            verdict = "marche"   # le titre recule avec le marché mais moins que son habitude (ou l'inverse) : le mouvement vient du marché
        elif abs(anorm) < 1.0 or (abs(expl_m) >= 0.5 * abs(brut) and expl_m * brut > 0 and abs(anorm) < (sig or 1.5)):
            verdict = "marche"
        elif anorm_g is not None and abs(anorm_g) < max(1.0, (p.get("sigG") or 1.5)) and rg is not None and rg * anorm > 0:
            verdict = "groupe"
        elif abs(anorm) < (sig or 1.5):
            verdict = "habituel"   # écart propre dans sa marge d'un jour ordinaire
        else:
            verdict = "propre"
        D, C, F, X = None, [], None, None
        # décrochage : du rendement anormal, ou du cours lui-même si le marché explique l'essentiel ;
        # puis, toujours, les événements du titre autour de cette heure (une nouvelle propre peut entraîner tout un secteur)
        brute = [(t0, 0.0)] + [(tt, (pp / R["ref"] - 1) * 100) for tt, pp in R["pts"]]
        D = decrochage(serie, anorm) if verdict != "marche" else decrochage(brute, brut)
        sgc = (1 if anorm > 0 else -1) if verdict != "marche" or resiste else (1 if brut > 0 else -1)
        if D and D["part"] >= 0.3:
            C, F = cause(t, D["debut"], D["fin"], D["ferme"], lire_jour, noms.get(t, ""), sens=sgc, t0=t0)
        else:
            C, F = cause(t, t0, der_t, True, lire_jour, noms.get(t, ""), sens=sgc, t0=t0)   # mouvement progressif : toute la période
        # ce qui a fait bouger le marché (ou le groupe) : son propre décrochage et un chiffre macro publié autour
        if verdict in ("marche", "groupe"):
            B, nomB = (M, p.get("marcheNom") or MARCHE_US[1]) if verdict == "marche" else (G, p.get("groupeNom"))
            if B:
                sb = [(t0, 0.0)] + [(tt, rdt(B, t0, tt) or 0.0) for tt, _ in B["pts"] if t0 < tt <= der_t]
                tot = sb[-1][1] if len(sb) > 1 else 0
                DB = decrochage(sb, tot) if abs(tot) >= 0.3 else None
                Cm, Fm = (cause("", DB["debut"], DB["fin"], DB["ferme"], lire_jour, macro=True) if DB and DB["part"] >= 0.3 else ([], None))
                X = {"qui": verdict, "nom": nomB, "var": round(tot, 2),
                     "decrochage": {"debut": ISO(datetime.datetime.fromtimestamp(DB["debut"], UTC)), "fin": ISO(datetime.datetime.fromtimestamp(DB["fin"], UTC)),
                                    "part": DB["part"], "ferme": DB["ferme"]} if DB and DB["part"] >= 0.3 else None,
                     "macro": Cm[:2]}
        net = bool(D and D["part"] >= 0.3)
        cpt["retenus"] += 1
        cpt["avecCause"] += 1 if C else 0
        quand = D["debut"] if net else t0
        mn = p.get("marcheNom") or MARCHE_US[1]
        if resiste:
            titre = t + " : " + fr(brut) + " %, porté par le marché (" + mn + " " + fr(rm) + " %), mais " + ("moins" if abs(brut) < abs(be * rm) else "plus") + " que son habitude face à lui"
        elif verdict == "marche":
            titre = t + " : " + fr(brut) + " %, dans la ligne du marché (" + mn + " " + fr(rm) + " %, " + t + " bouge d'habitude " + ("%.1f" % be).replace(".", ",") + " fois plus)"
        else:
            titre = t + " : " + fr(brut) + " %, dont " + fr(anorm) + " points hors effet du " + mn \
                + (", décrochage " + ("Bourse fermée, entre " if D["ferme"] else "entre ") + heure(D["debut"]) + " et " + heure(D["fin"]) if net else ", mouvement progressif")
        iso = lambda x: ISO(datetime.datetime.fromtimestamp(x, UTC))
        d = {"seance": R["jour"], "nom": noms.get(t, ""), "ref": round(R["ref"], 4), "dernier": round(der_p, 4), "depuis": iso(t0), "a": iso(der_t),
             "var": round(brut, 2), "marche": {"sym": p.get("marche") or MARCHE_US[0], "nom": mn, "var": round(rm, 2), "beta": round(be, 2)},
             "anormal": round(anorm, 2), "habituel": sig, "resiste": resiste, "multiple": round(mult, 1) if mult else None, "verdict": verdict,
             "groupe": {"sym": p["groupe"], "nom": p["groupeNom"], "var": round(rg, 2), "anormal": round(anorm_g, 2), "corr": p.get("corrG")} if rg is not None else None,
             "decrochage": {"debut": iso(D["debut"]), "fin": iso(D["fin"]), "part": D["part"], "ferme": D["ferme"]} if D else None,
             "net": net, "fenetre": [iso(F[0]), iso(F[1])] if F else None,
             "cause": C[0] if C else None, "autres": C[1:], "contexte": X,
             "courbe": [round(v, 2) for _, v in serie[::max(1, len(serie) // 60)]][-60:]}
        evs.append({"id": "mvt:" + t + ":" + R["jour"], "type": "mouvement", "quand": iso(quand),
                    "titre": titre, "source": "TRADY (cours Yahoo, toutes les 5 min)", "rang": 1, "tickers": [t],
                    "lien": "https://finance.yahoo.com/quote/" + urllib.parse.quote(s), "donnees": d})
    return evs, cpt


def a_ecrire(evs, E, maintenant):
    """n'écrit un mouvement que s'il a changé de façon visible (cause, heure, verdict, 0,5 point) ou toutes les 30 min"""
    M = E.setdefault("mvt", {})
    sortie = []
    for e in evs:
        d = e["donnees"]
        sig = [round(d["var"] * 2) / 2, round(d["anormal"] * 2) / 2, d["verdict"], (d.get("cause") or {}).get("id"), (d.get("decrochage") or {}).get("debut")]
        anc = M.get(e["id"]) or {}
        vieux = not anc.get("at") or (maintenant - datetime.datetime.fromisoformat(anc["at"].replace("Z", "+00:00"))).total_seconds() > 1800
        if anc.get("sig") != sig or vieux:
            sortie.append((e, anc.get("jour")))
            M[e["id"]] = {"sig": sig, "at": ISO(maintenant)}
    lim = (maintenant - datetime.timedelta(days=5)).strftime("%Y-%m-%d")
    E["mvt"] = {k: v for k, v in M.items() if k.rsplit(":", 1)[-1] >= lim}
    return sortie
