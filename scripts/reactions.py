#!/usr/bin/env python3
"""Réaction mesurée des marchés et de la watchlist à chaque événement de l'Agenda (bloc 2, 16 déc. 2026).

But : apprendre, chiffres à l'appui, quels événements font vraiment bouger quels titres (priorité 1 de TRADY :
un avantage mesurable). Aucune IA, aucun secret, aucune API payante : cours Yahoo, calendrier TradingView, Nasdaq, SEC.

Trois couches séparées dans chaque fiche de réaction (data/reactions/AAAA-MM.json du dépôt de données) :
  * faits    : chiffres tels que la source les donne (publié, attendu, précédent) et l'historique du consensus relevé AVANT
               la parution (attenduFige = dernier relevé avant l'heure de l'événement : aucune fuite d'information) ;
  * calculs  : surprise (publié moins attendu figé), réaction des marchés et des titres à 5 min, 30 min, 1 h (depuis le
               cours juste avant l'événement), puis à la clôture, J+1 et J+5 (depuis la clôture d'avant l'événement) ;
  * l'interprétation reste l'analyse de la carte de l'Agenda (écrite ailleurs) : ce script ne réécrit aucun chiffre publié.
Une valeur absente = pas encore mesurable ; une chaîne = mesure impossible pour de bon, avec sa raison en code court
(RAISONS ci-dessous, reprises par l'appli).

Marchés : S&P 500 et Nasdaq 100 par leurs contrats à terme (cotés presque 24 h sur 24, donc mesurables à 8h30 à New York),
VIX (points), taux 10 ans américain (points de base), indice dollar et euro contre dollar (en %).
Titres : toute la watchlist pour les chiffres macro forts et les banques centrales ; pour des résultats, la société,
son fonds sectoriel et les titres de la watchlist qui lui sont liés.

Modes :
  suivi  (appelé par scripts/journal.py à chaque passage du veilleur) : consensus relevé, réactions dues complétées ;
  histo  (workflow « Réactions », à la main) : 3 ans de chiffres macro (TradingView), résultats des titres américains de la
         watchlist (heure exacte du 8-K rubrique 2.02 à la SEC), cours Yahoo : quotidien sur 3 ans, 5 min sur 60 jours ;
  stats  (workflow « Réactions », chaque matin) : data/reactions/stats.json, comparaison avec un jour ordinaire ;
  essai  : comme histo sur 2 mois et stats, rien n'est écrit sauf data/reactions/essai.json.
Les journaux Actions de ce dépôt sont publics : seuls des nombres sont affichés.
"""
import datetime, json, math, re, statistics, sys, time, urllib.parse
from zoneinfo import ZoneInfo

UTC = datetime.timezone.utc
NY, PARIS, LONDRES = ZoneInfo("America/New_York"), ZoneInfo("Europe/Paris"), ZoneInfo("Europe/London")
ISO = lambda d: d.astimezone(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")
PD = lambda s: datetime.datetime.fromisoformat(str(s).replace("Z", "+00:00"))
DOSSIER = "data/reactions/"
# clé, symbole Yahoo, nom, unité de la mesure (pct = %, pts = points d'indice, pb = points de base de taux)
MARCHES = [("SP", "ES=F", "S&P 500", "pct"), ("NQ", "NQ=F", "Nasdaq 100", "pct"), ("VIX", "^VIX", "VIX", "pts"),
           ("US10Y", "^TNX", "Taux 10 ans US", "pb"), ("DXY", "DX-Y.NYB", "Indice dollar", "pct"), ("EURUSD", "EURUSD=X", "Euro / dollar", "pct")]
H_INTRA = [("5m", 5), ("30m", 30), ("1h", 60)]
H_JOUR = [("clot", 1), ("j1", 2), ("j5", 6)]      # n-ième clôture après l'événement, depuis la dernière clôture avant lui
TOUS_H = [h for h, _ in H_INTRA] + [h for h, _ in H_JOUR]
FRAIS = 20 * 60          # un cours de plus de 20 min avant l'instant voulu ne compte pas (marché fermé ou sans échange)
CLOT_EU = {".PA": ("17:30", PARIS), ".AS": ("17:30", PARIS), ".DE": ("17:30", PARIS), ".MI": ("17:30", PARIS), ".MC": ("17:30", PARIS),
           ".BR": ("17:30", PARIS), ".SW": ("17:30", PARIS), ".ST": ("17:30", PARIS), ".HE": ("18:30", PARIS), ".CO": ("17:00", PARIS),
           ".L": ("16:30", LONDRES)}
RAISONS = {"nr": "cours non relevés", "h5": "trop ancien pour les cours 5 min (60 jours)", "hq": "hors de l'historique quotidien",
           "f0": "marché fermé à l'heure de l'événement", "fh": "marché fermé à cet horizon"}
# chiffres sans portée sur les marchés (adjudications de bons du Trésor, ventes de porc, plates-formes de forage…) : pas mesurés
BRUIT = re.compile(r"auction|bid-to-cover|allotted|total accepted|usda|rig count|^mba |car sales|truck sales|redbook|cftc|"
                   r"money supply|treasury bill|budget statement|foreign bond investment|stock investment by foreigners", re.I)
G = {"get": None, "lire": None, "gh": None, "maintenant": None, "essai": False, "log": []}
C5, CJ = {}, {}          # cours 5 min et quotidiens déjà lus dans ce passage


def init(get, lire, gh, maintenant, essai=False):
    G.update(get=get, lire=lire, gh=gh, maintenant=maintenant, essai=essai)


# ---------------------------------------------------------------- cours
def _chart(sym, q):
    b = G["get"]("https://query1.finance.yahoo.com/v8/finance/chart/" + urllib.parse.quote(sym) + "?" + q, delai=30, essais=2)
    return json.loads(b)["chart"]["result"][0] if b else None


def s5(sym, rng="5d"):
    """points 5 min [(début de la barre, clôture de la barre)], pré et après-Bourse compris"""
    k = (sym, rng)
    if k not in C5:
        pts = None
        try:
            import mouvements
            c = (getattr(mouvements, "COURBES", {}) or {}).get(sym) if rng == "5d" else None
            if c:
                pts = list(c["pts"])
        except Exception:
            pass
        if pts is None:
            try:
                r = _chart(sym, "range=%s&interval=5m&includePrePost=true" % rng)
                ts, cl = (r or {}).get("timestamp") or [], (((r or {}).get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
                pts = [(t, c) for t, c in zip(ts, cl) if c is not None]
            except Exception:
                pts = []
        C5[k] = sorted(pts)
    return C5[k]


def sj(sym, rng="3mo"):
    """clôtures quotidiennes [(date locale de la Bourse, clôture)]"""
    k = (sym, rng)
    if k not in CJ:
        out = []
        try:
            r = _chart(sym, "range=%s&interval=1d" % rng)
            tz = ZoneInfo(((r or {}).get("meta") or {}).get("exchangeTimezoneName") or "America/New_York")
            ts, cl = (r or {}).get("timestamp") or [], (((r or {}).get("indicators") or {}).get("quote") or [{}])[0].get("close") or []
            vus = {}
            for t, c in zip(ts, cl):
                if c is not None:
                    vus[datetime.datetime.fromtimestamp(t, tz).date()] = c
            out = sorted(vus.items())
        except Exception:
            out = []
        CJ[k] = out
    return CJ[k]


def fermeture(sym, d):
    """instant de la clôture quotidienne retenue par Yahoo pour ce symbole"""
    if sym in ("ES=F", "NQ=F", "DX-Y.NYB"):
        return datetime.datetime(d.year, d.month, d.day, 17, 0, tzinfo=NY)
    if sym.endswith("=X"):
        return datetime.datetime(d.year, d.month, d.day, 23, 59, tzinfo=LONDRES)
    for suf, (hm, tz) in CLOT_EU.items():
        if sym.endswith(suf):
            return datetime.datetime(d.year, d.month, d.day, int(hm[:2]), int(hm[3:]), tzinfo=tz)
    return datetime.datetime(d.year, d.month, d.day, 16, 0, tzinfo=NY)


def mesure(u, p0, p1, chiffres=None):
    v = _mesure(u, p0, p1, chiffres)
    return 0.0 if v == 0 else v


def _mesure(u, p0, p1, chiffres=None):
    if not p0 or p1 is None:
        return None
    if u == "pts":
        return round(p1 - p0, 2)
    if u == "pb":
        return round((p1 - p0) * 100, 1)
    return round((p1 / p0 - 1) * 100, chiffres or 3)


def px(pts, t):
    """cours connu à l'instant t (clôture de la dernière barre 5 min finie), None si plus vieux que FRAIS"""
    lo, hi = 0, len(pts)
    while lo < hi:      # dernière barre dont la fin (début + 5 min) est <= t
        m = (lo + hi) // 2
        if pts[m][0] + 300 <= t:
            lo = m + 1
        else:
            hi = m
    if lo == 0:
        return None
    s, c = pts[lo - 1]
    return c if t - (s + 300) <= FRAIS else None


def remplir_intra(dest, sym, u, t0, maintenant, rng, chiffres=None):
    """5 min, 30 min, 1 h depuis le cours juste avant l'événement ; rien si pas encore mesurable"""
    if all(h in dest for h, _ in H_INTRA):
        return False
    pts = s5(sym, rng)
    chg = False
    garde = 3 * 86400 if rng == "5d" else 58 * 86400
    if not pts:
        if maintenant.timestamp() - t0 > garde:
            for h, _ in H_INTRA:
                dest.setdefault(h, "nr"); chg = True
        return chg
    if pts[0][0] > t0 - 300:
        if rng != "5d" or maintenant.timestamp() - t0 > garde:
            for h, _ in H_INTRA:
                dest.setdefault(h, "h5"); chg = True
        return chg
    p0 = px(pts, t0)
    for h, mn in H_INTRA:
        if h in dest:
            continue
        tt = t0 + mn * 60
        if pts[-1][0] + 300 < tt:          # les cours n'ont pas encore atteint l'instant voulu
            if maintenant.timestamp() - tt > garde:
                dest[h] = "nr"; chg = True
            continue
        if p0 is None:
            dest[h] = "f0"; chg = True
            continue
        p1 = px(pts, tt)
        dest[h] = mesure(u, p0, p1, chiffres) if p1 is not None else "fh"
        chg = True
    return chg


def remplir_jour(dest, sym, u, t0, maintenant, rng, chiffres=None):
    """clôture, J+1, J+5 depuis la dernière clôture avant l'événement"""
    if all(h in dest for h, _ in H_JOUR):
        return False
    S = sj(sym, rng)
    chg = False
    if not S:
        if maintenant.timestamp() - t0 > 20 * 86400:
            for h, _ in H_JOUR:
                dest.setdefault(h, "nr"); chg = True
        return chg
    i0 = None
    for i, (d, c) in enumerate(S):
        if fermeture(sym, d).timestamp() <= t0:
            i0 = i
        else:
            break
    if i0 is None:
        for h, _ in H_JOUR:
            dest.setdefault(h, "hq"); chg = True
        return chg
    base = S[i0][1]
    for h, k in H_JOUR:
        if h in dest:
            continue
        j = i0 + k
        if j < len(S) and fermeture(sym, S[j][0]).timestamp() + 20 * 60 <= maintenant.timestamp():
            dest[h] = mesure(u, base, S[j][1], chiffres); chg = True
        elif maintenant.timestamp() - t0 > 25 * 86400:
            dest[h] = "nr"; chg = True
    return chg


# ---------------------------------------------------------------- fiches de réaction
def num(x):
    if x is None or isinstance(x, bool):
        return None
    if isinstance(x, (int, float)):
        return float(x) if math.isfinite(x) else None
    m = re.search(r"-?\(?\$?\s*-?\d[\d,]*\.?\d*", str(x))
    if not m:
        return None
    s = m.group(0).replace("$", "").replace(",", "").replace(" ", "")
    neg = s.startswith("(") or s.startswith("-") or "(" in str(x)
    s = s.strip("()-")
    try:
        v = float(s)
    except ValueError:
        return None
    return -v if neg else v


def famille(e):
    d = e.get("donnees") or {}
    if e["type"] == "resultats":
        return "res|" + (e.get("tickers") or ["?"])[0]
    return (d.get("pays") or "?") + "|" + (d.get("titreOriginal") or e.get("titre") or "?")


def dans_portee(e, wl):
    if e.get("type") in ("chiffre_macro", "banque_centrale"):
        return bool(e.get("quand")) and not BRUIT.search(str((e.get("donnees") or {}).get("titreOriginal") or ""))
    if e.get("type") == "resultats":
        t = (e.get("tickers") or [None])[0]
        if not t or t not in wl:
            return False
        if e["id"].startswith("sec:"):
            return "2.02" in ((e.get("donnees") or {}).get("rubriques") or [])
        return e["id"].startswith(("cal:res:", "brief:"))
    return False


def rid_de(e):
    if e["type"] != "resultats":
        return e["id"]
    t = e["tickers"][0]
    q = PD(e["quand"]).astimezone(NY)
    # résultats publiés après la clôture : même séance de réaction que le lendemain matin, mais on range au jour de New York
    return "res:" + t + ":" + q.strftime("%Y-%m-%d")


def mois_de(rec):
    return PD(rec["quand"]).astimezone(PARIS).strftime("%Y-%m")


def titres_de(rec, e, prof, liens):
    """titres de la watchlist à mesurer pour cet événement"""
    d = (e or {}).get("donnees") or {}
    if rec["type"] == "resultats":
        t = rec["famille"].split("|", 1)[1]
        T = [t]
        g = (prof.get(t) or {}).get("groupe")
        if g:
            T.append(g)
        for x in ((liens or {}).get("societes") or {}).get(t) or []:
            if x and x[0] in prof:
                T.append(x[0])
        for x in (e or {}).get("lies") or []:
            s = x.get("t") if isinstance(x, dict) else (x[0] if isinstance(x, list) and x else None)
            if s in prof:
                T.append(s)
        return list(dict.fromkeys(T))
    if rec["type"] == "banque_centrale" and rec.get("pays") in ("US", "EU"):
        return sorted(prof)
    if (d.get("importance") if d else rec.get("imp")) == 1 or rec.get("imp") == 1:
        return sorted(prof)
    return []


def ysym(t, prof):
    p = prof.get(t) or {}
    return p.get("y") or t


def maj_faits(rec, e, maintenant):
    """chiffres de la source ; consensus et précédent relevés tant que l'événement n'a pas eu lieu (aucune fuite)"""
    d = e.get("donnees") or {}
    F = rec.setdefault("faits", {})
    q = PD(rec["quand"])
    avant = maintenant < q
    if rec["type"] == "resultats":
        att, prec = num(d.get("bpaAttendu")), num(d.get("bpaAnPasse"))
        if d.get("nbAnalystes") not in (None, ""):
            F["nbAnalystes"] = d.get("nbAnalystes")
    else:
        att, prec = num(d.get("attendu")), num(d.get("precedent"))
        for k in ("unite", "echelle", "periode"):
            if d.get(k) not in (None, ""):
                F[k] = d[k]
        pub = num(d.get("publie"))
        if pub is not None and F.get("publie") != pub:
            F["publie"] = pub
            if d.get("publieVu"):
                F["publieVu"] = d["publieVu"]
        if not avant and prec is not None and F.get("precedentFige") is not None and prec != F["precedentFige"]:
            F["precedentApres"] = prec        # précédent révisé au moment de la parution
    chg = False
    if avant and (att is not None or prec is not None):
        hist = F.setdefault("consensus", [])
        if not hist or hist[-1].get("attendu") != att or hist[-1].get("precedent") != prec:
            hist.append({"a": ISO(maintenant), "attendu": att, "precedent": prec}); chg = True
            F["consensus"] = hist[-30:]
        F["attenduFige"], F["precedentFige"] = att, prec
        F["source"] = "relevé avant la parution"
    elif F.get("attenduFige") is None and att is not None:
        # fiche créée après l'heure de l'événement : consensus final de la source, relevé après coup (dit tel quel)
        F["attenduFige"] = att
        F.setdefault("precedentFige", prec)
        F["source"] = "consensus final de la source, relevé après la parution"
        chg = True
    return chg


def surprise(rec):
    F, C = rec.get("faits") or {}, rec.setdefault("calculs", {})
    a, p = F.get("attenduFige"), F.get("publie")
    if a is None or p is None:
        return False
    s = round(p - a, 6)
    nv = {"surprise": s}
    if rec["type"] == "resultats" and a:
        nv["surprisePct"] = round(s / abs(a) * 100, 2)
    if any(C.get(k) != v for k, v in nv.items()):
        C.update(nv)
        return True
    return False


def mesurer(rec, symboles, maintenant, rng5, rngj, jour_ok=True):
    """complète les horizons dus ; symboles = {clé: (symbole Yahoo, unité, chiffres, rubrique)}.
    jour_ok : les clôtures (une requête quotidienne par symbole) ne sont relues qu'une fois par heure par le suivi"""
    t0 = PD(rec["quand"]).timestamp()
    if t0 > maintenant.timestamp():
        return False
    C = rec.setdefault("calculs", {})
    chg = False
    for cle, (sym, u, ch, rub) in symboles.items():
        dest = C.setdefault(rub, {}).setdefault(cle, {})
        if len(dest) >= len(TOUS_H):
            continue
        try:
            if any(h not in dest and t0 + mn * 60 <= maintenant.timestamp() for h, mn in H_INTRA):
                chg |= remplir_intra(dest, sym, u, t0, maintenant, rng5, ch)
            if jour_ok and any(h not in dest for h, _ in H_JOUR) and maintenant.timestamp() - t0 > 3600:
                chg |= remplir_jour(dest, sym, u, t0, maintenant, rngj, ch)
        except Exception as x:
            G["log"].append("mesure " + type(x).__name__)
    return chg


def complet(rec):
    C = rec.get("calculs") or {}
    if not C.get("m"):
        return False
    for rub in ("m", "t"):
        for v in (C.get(rub) or {}).values():
            if len(v) < len(TOUS_H):
                return False
    return True


def symboles_de(rec, e, prof, liens):
    S = {}
    marches = MARCHES if rec["type"] != "resultats" else [m for m in MARCHES if m[0] in ("SP", "NQ")]
    for k, sym, _, u in marches:
        S[k] = (sym, u, None, "m")
    for t in titres_de(rec, e, prof, liens):
        S[t] = (ysym(t, prof), "pct", 2, "t")
    return S


def nouvelle(e):
    d = e.get("donnees") or {}
    rec = {"id": rid_de(e), "type": e["type"], "famille": famille(e), "titre": e.get("titre"), "quand": e["quand"],
           "jid": [e["id"]], "faits": {}, "calculs": {}}
    if d.get("pays"):
        rec["pays"] = d["pays"]
    if d.get("importance") is not None:
        rec["imp"] = d["importance"]
    if e["type"] == "resultats":
        rec["heure"] = "approchée (calendrier)" if d.get("heureApprox") or e["id"].startswith(("cal:", "brief:")) else "heure du dépôt SEC"
    return rec


def fusion_evt(rec, e):
    """résultats : le dépôt 8-K (heure exacte) remplace l'heure approchée du calendrier, avant toute mesure"""
    if e["id"] not in rec["jid"]:
        rec["jid"].append(e["id"])
    if rec["type"] == "resultats" and e["id"].startswith("sec:") and rec.get("heure") != "heure du dépôt SEC":
        if not (rec.get("calculs") or {}).get("t") or PD(e["quand"]) > G["maintenant"] - datetime.timedelta(hours=2):
            rec["quand"], rec["heure"], rec["calculs"] = e["quand"], "heure du dépôt SEC", {}
            return True
    if rec["type"] != "resultats" and e.get("quand") and e["quand"] != rec["quand"] and PD(rec["quand"]) > G["maintenant"]:
        rec["quand"] = e["quand"]          # chiffre déplacé avant sa parution
        return True
    return False


# ---------------------------------------------------------------- lecture et écriture des mois
MOIS = {}


def mois(m):
    if m not in MOIS:
        v, _ = G["lire"](DOSSIER + m + ".json")
        MOIS[m] = {"doc": v or {"mois": m, "items": {}}, "chg": False}
    return MOIS[m]


def trouver(rid):
    for m in list(MOIS):
        it = MOIS[m]["doc"]["items"]
        if rid in it:
            return m, it[rid]
    return None, None


def ranger(rec):
    m = mois_de(rec)
    a, anc = trouver(rec["id"])
    if a and a != m:
        del MOIS[a]["doc"]["items"][rec["id"]]; MOIS[a]["chg"] = True
    mois(m)["doc"]["items"][rec["id"]] = rec
    MOIS[m]["chg"] = True


def fusion_fiche(a, b):
    """a = notre fiche, b = celle déjà écrite par un autre passage (veilleur ou workflow) : rien de mesuré n'est perdu"""
    if not isinstance(b, dict):
        return a
    r = dict(b)
    r.update({k: v for k, v in a.items() if k not in ("faits", "calculs", "jid")})
    r["jid"] = list(dict.fromkeys((b.get("jid") or []) + (a.get("jid") or [])))
    if a.get("quand") != b.get("quand"):
        return a                                # heure corrigée (dépôt 8-K) : nos mesures repartent de la bonne heure
    F = dict(b.get("faits") or {}); F.update(a.get("faits") or {})
    cs = {x.get("a"): x for x in (b.get("faits") or {}).get("consensus") or []}
    cs.update({x.get("a"): x for x in (a.get("faits") or {}).get("consensus") or []})
    if cs:
        F["consensus"] = [cs[k] for k in sorted(cs)][-30:]
    r["faits"] = F
    C = dict(b.get("calculs") or {}); Ca = a.get("calculs") or {}
    C.update({k: v for k, v in Ca.items() if k not in ("m", "t")})
    for rub in ("m", "t"):
        R = {k: dict(v) for k, v in ((b.get("calculs") or {}).get(rub) or {}).items()}
        for k, v in (Ca.get(rub) or {}).items():
            R.setdefault(k, {}).update(v)
        if R:
            C[rub] = R
    r["calculs"] = C
    return r


def ecrire_mois(maintenant, message):
    """écrit les mois modifiés en fusionnant avec la version du dépôt (le veilleur et le workflow peuvent se croiser)"""
    import base64
    n = 0
    for m, M in sorted(MOIS.items()):
        if not M["chg"]:
            continue
        M["doc"]["maj"] = ISO(maintenant)
        M["doc"]["aide"] = "Réactions mesurées par Le_Desk/scripts/reactions.py, voir data/reactions/LISEZ-MOI.md. Ne pas modifier à la main."
        if G["essai"]:
            n += 1
            continue
        for k in range(5):
            v, sha = G["lire"](DOSSIER + m + ".json")
            doc = M["doc"]
            if v and v.get("items"):
                it = dict(v["items"])
                for rid, rec in doc["items"].items():
                    it[rid] = fusion_fiche(rec, it.get(rid))
                doc = dict(doc, items=it)
            corps = json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n"
            try:
                G["gh"](DOSSIER + m + ".json", "PUT", {"message": message + " (" + m + ")", "content": base64.b64encode(corps.encode()).decode(),
                                                        **({"sha": sha} if sha else {})})
                M["doc"] = doc
                break
            except Exception:
                if k == 4:
                    raise
                time.sleep(2 + k)
        n += 1
        M["chg"] = False
    return n


# ---------------------------------------------------------------- résultats publiés (BPA) : Nasdaq, 4 derniers trimestres
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36",
      "Accept": "application/json, text/plain, */*", "Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"}
NQ_CACHE = {}


def surprises_nasdaq(t):
    if t not in NQ_CACHE:
        L = []
        try:
            b = G["get"]("https://api.nasdaq.com/api/company/" + urllib.parse.quote(t.replace(".", "-")) + "/earnings-surprise", UA, essais=2, delai=20)
            rows = ((((json.loads(b or b"{}").get("data") or {}).get("earningsSurpriseTable") or {}).get("rows")) or [])
            for r in rows:
                try:
                    d = datetime.datetime.strptime(str(r.get("dateReported")), "%m/%d/%Y").date()
                except ValueError:
                    continue
                L.append({"date": d, "bpa": num(r.get("eps")), "consensus": num(r.get("consensusForecast")), "trimestre": r.get("fiscalQtrEnding")})
        except Exception:
            pass
        NQ_CACHE[t] = L
    return NQ_CACHE[t]


def bpa_publie(rec, maintenant, budget):
    """BPA publié (Nasdaq) une fois la date passée ; 10 jours d'essais au plus"""
    F = rec.setdefault("faits", {})
    if rec["type"] != "resultats" or F.get("publie") is not None or F.get("publieAbsent"):
        return False
    q = PD(rec["quand"])
    if maintenant < q + datetime.timedelta(hours=1) or budget[0] <= 0:
        return False
    t = rec["famille"].split("|", 1)[1]
    if t not in NQ_CACHE:
        budget[0] -= 1
    d0 = q.astimezone(NY).date()
    for r in surprises_nasdaq(t):
        if abs((r["date"] - d0).days) <= 3 and r["bpa"] is not None:
            F["publie"] = r["bpa"]
            F["publieSource"] = "Nasdaq (BPA ajusté publié)"
            if r["consensus"] is not None:
                F["consensusNasdaq"] = r["consensus"]
            if F.get("attenduFige") is None and r["consensus"] is not None:
                F["attenduFige"], F["source"] = r["consensus"], "consensus final de Nasdaq, relevé après la parution"
            return True
    if maintenant > q + datetime.timedelta(days=10):
        F["publieAbsent"] = "BPA publié introuvable chez Nasdaq"
        return True
    return False


# ---------------------------------------------------------------- suivi (à chaque passage du veilleur)
def suivi(lire_jour, prof, maintenant, matin=False):
    """lire_jour(j) -> événements du journal du jour j (heure de Paris). Renvoie un petit rapport (nombres)."""
    prof = {t: p for t, p in (prof or {}).items() if not p.get("ko")}
    MOIS.clear()
    loc = maintenant.astimezone(PARIS)
    jours = [(loc + datetime.timedelta(days=k)).strftime("%Y-%m-%d") for k in range(-1, 8 if matin else 2)]
    # mois à tenir : de J-12 (mesures J+5 encore dues) à J+7
    for k in (-12, 0, 7):
        mois((loc + datetime.timedelta(days=k)).strftime("%Y-%m"))
    liens = None
    try:
        liens, _ = G["lire"]("data/meta/liens.json")
    except Exception:
        liens = None
    R = {"evenements": 0, "nouvelles": 0, "consensus": 0, "mesures": 0, "bpa": 0}
    evts = {}
    for j in jours:
        for e in lire_jour(j) or []:
            if dans_portee(e, prof):
                R["evenements"] += 1
                rid = rid_de(e)
                evts.setdefault(rid, []).append(e)
    for rid, L in evts.items():
        L.sort(key=lambda e: (0 if e["id"].startswith("sec:") else 1))   # le dépôt SEC d'abord (heure exacte)
        m, rec = trouver(rid)
        if not rec:
            rec = nouvelle(L[0]); R["nouvelles"] += 1
            ranger(rec)
        chg = False
        for e in L:
            chg |= fusion_evt(rec, e)
        e = next((x for x in L if x["id"].startswith(("cal:", "brief:"))), L[0]) if rec["type"] == "resultats" else L[0]
        if maj_faits(rec, e, maintenant):
            R["consensus"] += 1; chg = True
        if rec["type"] != "resultats" and e.get("titre") and rec.get("titre") != e["titre"]:
            rec["titre"] = e["titre"]; chg = True
        rec["_e"] = e
        if chg:
            ranger(rec)
    # mesures dues : toutes les fiches des mois tenus, pas encore complètes
    budget = [6]
    jour_ok = matin or loc.minute < 5 or 22 <= loc.hour <= 23 and loc.minute < 10
    for m in list(MOIS):
        for rec in list(MOIS[m]["doc"]["items"].values()):
            e = rec.pop("_e", None)
            if PD(rec["quand"]) > maintenant or (complet(rec) and rec["type"] != "resultats"):
                continue
            if maintenant - PD(rec["quand"]) > datetime.timedelta(days=30):
                continue
            chg = bpa_publie(rec, maintenant, budget)
            R["bpa"] += 1 if chg else 0
            chg |= surprise(rec)
            if not complet(rec):
                chg |= mesurer(rec, symboles_de(rec, e, prof, liens), maintenant, "5d", "3mo", jour_ok)
                R["mesures"] += 1 if chg else 0
            if chg:
                rec.setdefault("faits", {})
                rec["maj"] = ISO(maintenant)
                MOIS[m]["chg"] = True
    for M in MOIS.values():
        for rec in M["doc"]["items"].values():
            rec.pop("_e", None)
    R["ecrits"] = ecrire_mois(maintenant, "Réactions : suivi")
    return R


# ---------------------------------------------------------------- historique (une fois, à la main)
def histo(journal, prof, maintenant, mois_n=36):
    """3 ans de chiffres macro et de résultats, mesurés après coup avec les cours de l'époque.
    Consensus : valeur finale de la source (l'historique de ses révisions n'existe pas pour le passé, dit dans la fiche)."""
    prof = {t: p for t, p in (prof or {}).items() if not p.get("ko")}
    liens, _ = G["lire"]("data/meta/liens.json")
    R = {"macro": 0, "resultats": 0, "mois": 0}
    debut = (maintenant - datetime.timedelta(days=int(mois_n * 30.5))).astimezone(PARIS).replace(day=1, hour=0, minute=0, second=0, microsecond=0)
    recs = []
    # 1. calendrier macro, mois par mois (mêmes identifiants que le journal)
    d = debut
    while d < maintenant:
        f = (d + datetime.timedelta(days=32)).replace(day=1)
        try:
            for e in journal.cal_macro(d, min(f, maintenant.astimezone(PARIS))):
                if e["donnees"].get("publie") is None or not dans_portee(e, prof):
                    continue
                recs.append(e)
        except Exception as x:
            G["log"].append("calendrier " + d.strftime("%Y-%m") + " " + type(x).__name__)
        d = f
        time.sleep(0.5)
    R["macro"] = len(recs)
    # 2. résultats : heure exacte du 8-K rubrique 2.02 (sociétés américaines de la watchlist)
    try:
        cmap = json.loads(journal.get("https://www.sec.gov/files/company_tickers.json"))
        cik = {v["ticker"].upper(): int(v["cik_str"]) for v in cmap.values()}
    except Exception:
        cik = {}
    for t, p in sorted(prof.items()):
        if (p.get("y") or t) != t.replace(".", "-") or t not in cik:
            continue
        try:
            S = json.loads(journal.get("https://data.sec.gov/submissions/CIK%010d.json" % cik[t]))
            r = (S.get("filings") or {}).get("recent") or {}
            for fo, it, an, acc in zip(r.get("form", []), r.get("items", []), r.get("acceptanceDateTime", []), r.get("accessionNumber", [])):
                if fo != "8-K" or "2.02" not in str(it):
                    continue
                # heure d'acceptation EDGAR, en temps universel (vérifié le 16 déc. 2026 : AMZN 20:05Z = 16:05 à New York).
                # Le communiqué peut précéder le dépôt de quelques minutes à une heure : seules les clôtures sont sûres.
                q = datetime.datetime.fromisoformat(an[:19]).replace(tzinfo=UTC)
                if q < debut:
                    continue
                recs.append({"id": "sec:" + acc, "type": "resultats", "quand": ISO(q), "titre": t + " : résultats publiés (8-K, rubrique 2.02)",
                             "source": "SEC EDGAR", "tickers": [t], "donnees": {"rubriques": ["2.02"]}})
                R["resultats"] += 1
        except Exception as x:
            G["log"].append("sec " + type(x).__name__ + " " + re.sub(r"[A-Z]{2,}", "", str(x))[:60])
    # 3. fiches, puis mesures (cours 5 min sur 60 jours, quotidiens sur 3 ans et demi)
    for e in recs:
        rid = rid_de(e)
        m = mois_de({"quand": e["quand"]})
        mois(m)
        _, rec = trouver(rid)
        if not rec:
            rec = nouvelle(e)
        fusion_evt(rec, e)
        maj_faits(rec, e, maintenant)
        rec["_e"] = e
        ranger(rec)
    budget = [80]
    for m in sorted(MOIS):
        for rec in MOIS[m]["doc"]["items"].values():
            e = rec.pop("_e", None)
            if PD(rec["quand"]) > maintenant:
                continue
            bpa_publie(rec, maintenant, budget)
            surprise(rec)
            mesurer(rec, symboles_de(rec, e, prof, liens), maintenant, "60d", "5y")
            rec["maj"] = ISO(maintenant)
            MOIS[m]["chg"] = True
    R["mois"] = ecrire_mois(maintenant, "Réactions : historique")
    R["fiches"] = sum(len(M["doc"]["items"]) for M in MOIS.values())
    return R


# ---------------------------------------------------------------- statistiques : ce qui fait vraiment bouger quoi
def _med(x):
    return statistics.median(x) if x else None


def ecart(u, a, b):
    return abs(mesure(u, a, b) or 0.0)


def normal_jour(sym, u, k, rng="5y"):
    """écart absolu médian d'un jour ordinaire sur k clôtures (même horizon, même unité, jours pris au hasard du calendrier)"""
    c = [v for _, v in sj(sym, rng)]
    r = [ecart(u, c[i - k], c[i]) for i in range(k, len(c)) if c[i - k]]
    return _med(r) if len(r) >= 60 else None


def normal_intra(sym, u, hm, mn):
    """écart absolu médian sur mn minutes à la même heure de New York, chaque jour des 60 derniers jours"""
    pts = s5(sym, "60d")
    if not pts:
        return None
    jours = sorted({datetime.datetime.fromtimestamp(t, NY).date() for t, _ in pts})
    out = []
    for d in jours:
        t0 = datetime.datetime(d.year, d.month, d.day, hm[0], hm[1], tzinfo=NY).timestamp()
        a, b = px(pts, t0), px(pts, t0 + mn * 60)
        if a and b is not None:
            out.append(ecart(u, a, b))
    return _med(out) if len(out) >= 15 else None


def p_binom_sup(k, n):
    """probabilité d'au moins k jours « plus agités qu'un jour ordinaire » sur n si l'événement ne changeait rien (une chance sur deux)"""
    return sum(math.comb(n, i) for i in range(k, n + 1)) / 2 ** n


def p_t(t):
    return math.erfc(abs(t) / math.sqrt(2))      # bilatérale, loi normale (t de Newey-West)


def bh(refs, cle_p, cle_ok, q=0.10):
    """Benjamini-Hochberg : des centaines de couples (événement, titre) sont testés ; on ne garde que ce qui tient
    une fois le hasard de ces essais multiples pris en compte (taux de fausses découvertes 10 %)"""
    L = sorted((d[cle_p], i) for i, d in enumerate(refs) if d.get(cle_p) is not None)
    m, seuil = len(L), -1
    for r, (pv, i) in enumerate(L, 1):
        if pv <= q * r / m:
            seuil = r
    for r, (pv, i) in enumerate(L, 1):
        refs[i][cle_ok] = r <= seuil
    return m, max(seuil, 0)


def stats(maintenant, prof, mois_liste):
    import mesure_commune as mc
    prof = {t: p for t, p in (prof or {}).items() if not p.get("ko")}
    for m in mois_liste:
        mois(m)
    F = {}
    for m in sorted(MOIS):
        for rec in MOIS[m]["doc"]["items"].values():
            if PD(rec["quand"]) > maintenant:
                continue
            F.setdefault(rec["famille"], []).append(rec)
    unite = {k: u for k, _, _, u in MARCHES}
    msym = {k: s for k, s, _, _ in MARCHES}
    NORM = {}
    def norm(sym, u, h, hm):
        kk = (sym, h, hm if h in dict(H_INTRA) else None)
        if kk not in NORM:
            try:
                NORM[kk] = normal_intra(sym, u, hm, dict(H_INTRA)[h]) if h in dict(H_INTRA) else normal_jour(sym, u, dict(H_JOUR)[h], "5y")
            except Exception:
                NORM[kk] = None
        return NORM[kk]
    # résultats de chaque titre (fenêtres à écarter de ses statistiques macro)
    RES = {}
    for fam, L in F.items():
        if fam.startswith("res|"):
            RES[fam[4:]] = [PD(r["quand"]).timestamp() for r in L]
    SPAN = {"5m": 1, "30m": 1, "1h": 1, "clot": 2, "j1": 3, "j5": 9}
    def propres(t, t0, h):
        return any(t0 - 86400 <= e <= t0 + SPAN[h] * 86400 for e in RES.get(t, ()))
    out, par_titre = {}, {}
    for fam, L in F.items():
        L.sort(key=lambda r: r["quand"])
        if len(L) < 3:
            continue
        surp = [r["calculs"].get("surprise") for r in L if isinstance((r.get("calculs") or {}).get("surprise"), (int, float))]
        sd = statistics.pstdev(surp) if len(surp) >= 6 else None
        hm = (lambda q: (q.hour, q.minute))(PD(L[-1]["quand"]).astimezone(NY))
        fs = {"titre": L[-1].get("titre"), "type": L[-1]["type"], "pays": L[-1].get("pays"), "n": len(L), "heureNY": "%02d:%02d" % hm,
              "depuis": L[0]["quand"][:10], "sdSurprise": round(sd, 6) if sd else None, "m": {}, "t": {}}
        for rub in ("m", "t"):
            cles = sorted({c for r in L for c in ((r.get("calculs") or {}).get(rub) or {})})
            for cle in cles:
                sym = msym.get(cle) if rub == "m" else ysym(cle, prof)
                u = unite.get(cle, "pct") if rub == "m" else "pct"
                res = {}
                for h in TOUS_H:
                    xs, zs, exclus = [], [], 0
                    for r in L:
                        v = (((r.get("calculs") or {}).get(rub) or {}).get(cle) or {}).get(h)
                        if not isinstance(v, (int, float)):
                            continue
                        # un titre qui publie ses propres résultats dans la fenêtre : son mouvement ne dit rien du chiffre macro
                        # (ex. le PIB européen tombe souvent le jour des résultats de Microsoft)
                        if rub == "t" and fam != "res|" + cle and propres(cle, PD(r["quand"]).timestamp(), h):
                            exclus += 1
                            continue
                        xs.append(v)
                        s = (r.get("calculs") or {}).get("surprise")
                        zs.append(s / sd if sd and isinstance(s, (int, float)) else None)
                    if len(xs) < 5:
                        continue
                    med = _med([abs(v) for v in xs])
                    nrm = norm(sym, u, h, hm)
                    d = {"n": len(xs), "med": round(med, 3), "moy": round(sum(xs) / len(xs), 3)}
                    if exclus:
                        d["exclus"] = exclus
                    if nrm:
                        d["normal"], d["ratio"] = round(nrm, 3), round(med / nrm, 2)
                        if len(xs) >= 8:
                            d["sup"] = sum(1 for v in xs if abs(v) > nrm)
                            d["pAmp"] = p_binom_sup(d["sup"], len(xs))
                    pa = [(z, v) for z, v in zip(zs, xs) if z is not None]
                    # sens : au moins 20 cas dont 10 vraies surprises (sinon un ou deux écarts font toute la pente)
                    if len(pa) >= 20 and sum(1 for z, _ in pa if abs(z) > 1e-9) >= 10:
                        try:
                            b, t, r2 = mc.ols_nw([v for _, v in pa], [[1.0, z] for z, _ in pa], retards=0 if h in ("clot", "1h", "30m", "5m") or len(pa) < 60 else None)
                            d["pente"], d["tPente"] = round(float(b[1]), 3), round(float(t[1]), 2)
                            d["pPente"] = p_t(float(t[1]))
                            # sens juste : le mouvement va dans le sens que la pente prédit pour cette surprise
                            acc = [1 if (z * float(b[1]) > 0) == (v > 0) else 0 for z, v in pa if z != 0 and v != 0]
                            if acc:
                                d["accord"] = round(sum(acc) / len(acc) * 100)
                        except Exception:
                            pass
                    res[h] = d
                if res:
                    fs[rub][cle] = res
                    if rub == "t":
                        par_titre.setdefault(cle, []).append((fam, res))
        out[fam] = fs
    # essais multiples : amplitude et sens jugés ensemble, toutes familles, marchés et titres confondus
    # une correction par question posée, sur les seuls horizons affichés (1 h et clôture) : les autres restent descriptifs
    groupes = {}
    for f, x in out.items():
        for rub in ("m", "t"):
            for cle, res in x[rub].items():
                q = ("propres" if f == "res|" + cle else "resultats" if f.startswith("res|") else "macro") + ":" + rub
                for h, d in res.items():
                    if h in ("1h", "clot"):
                        groupes.setdefault(q, []).append(d)
    refs = [d for f in out.values() for rub in ("m", "t") for res in f[rub].values() for d in res.values()]
    nA = oA = nP = oP = 0
    for q, L in groupes.items():
        a, b = bh(L, "pAmp", "ampSure"); nA += a; oA += b
        a, b = bh(L, "pPente", "penteSure"); nP += a; oP += b
    for d in refs:
        for k in ("pAmp", "pPente"):
            if d.get(k) is not None:
                d[k] = round(d[k], 5)
    # titre par titre : les familles où il bouge plus qu'un jour ordinaire, de façon sûre (après Benjamini-Hochberg)
    T = {}
    for t, L in par_titre.items():
        rows, vus = [], set()
        for fam, res in L:
            for h in ("clot", "1h"):
                d = res.get(h)
                if d and d.get("ampSure") and d["n"] >= 8:
                    sig = (h, d["n"], d["med"])
                    if sig in vus:           # même jours que la famille déjà retenue (ex. inflation et inflation sous-jacente)
                        break
                    vus.add(sig)
                    rows.append({"f": fam, "h": h, "n": d["n"], "ratio": d["ratio"], "med": d["med"], "normal": d.get("normal"),
                                 "sup": d.get("sup"), "pente": d.get("pente"), "tPente": d.get("tPente"), "penteSure": d.get("penteSure"),
                                 "accord": d.get("accord")})
                    break
        rows.sort(key=lambda x: -x["ratio"])
        T[t] = rows[:8]
    doc = {"maj": ISO(maintenant), "aide": "Statistiques des réactions mesurées (Le_Desk/scripts/reactions.py stats). ratio = écart absolu médian "
           "après l'événement divisé par celui d'un jour ordinaire au même horizon ; sup = jours plus agités qu'un jour ordinaire ; "
           "pAmp = probabilité binomiale d'en voir autant par hasard ; pente = mouvement moyen pour une surprise d'un écart type "
           "(t de Newey-West, pPente) ; ampSure et penteSure = retenus après Benjamini-Hochberg à 10 % sur tous les essais. "
           "Au-dessous de 8 cas, rien n'est conclu.",
           "essais": {"amplitude": nA, "amplitudeSures": oA, "sens": nP, "sensSurs": oP},
           "familles": out, "titres": T, "nFiches": sum(len(L) for L in F.values())}
    return doc


def normaux(prof):
    """mouvement d'un jour ordinaire, pour dire dans l'appli si une réaction sort de l'ordinaire : écart absolu médian
    à 5 min, 30 min et 1 h pour chaque demi-heure de New York (60 derniers jours), et aux clôtures (5 ans)"""
    out = {"m": {}, "t": {}}
    def creneaux(sym, u, hs):
        pts = s5(sym, "60d")
        if not pts:
            return {}
        jours = sorted({datetime.datetime.fromtimestamp(t, NY).date() for t, _ in pts})
        R = {}
        for h, mn in hs:
            L = []
            for c in range(48):
                xs = []
                for d in jours:
                    t0 = datetime.datetime(d.year, d.month, d.day, c // 2, 30 * (c % 2), tzinfo=NY).timestamp()
                    a, b = px(pts, t0), px(pts, t0 + mn * 60)
                    if a and b is not None:
                        xs.append(ecart(u, a, b))
                L.append(round(_med(xs), 4) if len(xs) >= 10 else None)
            R[h] = L
        return R
    for k, sym, _, u in MARCHES:
        try:
            R = creneaux(sym, u, H_INTRA)
            for h, kk in H_JOUR:
                v = normal_jour(sym, u, kk, "5y")
                if v is not None:
                    R[h] = round(v, 4)
            out["m"][k] = R
        except Exception as x:
            G["log"].append("normaux " + type(x).__name__)
    for t, p in sorted(prof.items()):
        try:
            sym = p.get("y") or t
            R = creneaux(sym, "pct", [("1h", 60)])
            v = normal_jour(sym, "pct", 1, "5y")
            if v is not None:
                R["clot"] = round(v, 3)
            if R:
                out["t"][t] = R
            g = p.get("groupe")
            if g and g not in out["t"]:
                v = normal_jour(g, "pct", 1, "5y")
                if v is not None:
                    out["t"][g] = {"clot": round(v, 3)}
        except Exception as x:
            G["log"].append("normaux " + type(x).__name__)
    return out


def pour_appli(doc):
    """version légère lue par l'appli : marchés S&P 500, Nasdaq 100 et taux 10 ans à 1 h et à la clôture, titres seulement là
    où le mouvement tient après correction des essais multiples"""
    gk = ("n", "med", "normal", "ratio", "sup", "pente", "tPente", "accord", "ampSure", "penteSure")
    F = {}
    for f, x in doc["familles"].items():
        m = {c: {h: {k: d[k] for k in gk if d.get(k) is not None} for h, d in x["m"].get(c, {}).items() if h in ("1h", "clot")}
             for c in ("SP", "NQ", "US10Y") if x["m"].get(c)}
        t = {}
        for k, res in x["t"].items():
            r = {h: {kk: d[kk] for kk in gk if d.get(kk) is not None} for h, d in res.items() if h in ("1h", "clot") and (d.get("ampSure") or f == "res|" + k)}
            if r:
                t[k] = r
        F[f] = {k: x[k] for k in ("titre", "type", "pays", "n", "heureNY", "depuis") if x.get(k) is not None}
        F[f].update(m=m, t=t)
    return {"maj": doc["maj"], "essais": doc["essais"], "familles": F, "titres": doc["titres"], "nFiches": doc["nFiches"],
            "normaux": doc.get("normaux")}


# ---------------------------------------------------------------- lancement par le workflow « Réactions »
def main():
    mode = sys.argv[1] if len(sys.argv) > 1 else "stats"
    sys.argv = [sys.argv[0], "essai" if mode == "essai" else "veille"]
    import journal      # réseau, relais du serveur (jeton OIDC), calendrier TradingView
    import base64
    maint = datetime.datetime.now(UTC)
    init(journal.get, journal.lire, journal.gh, maint, essai=(mode == "essai"))
    E, _ = journal.lire("data/meta/veilleur.json")
    prof = (E or {}).get("profils") or {}
    t0 = time.monotonic()
    rap = {"mode": mode}
    if mode in ("histo", "essai"):
        rap["histo"] = histo(journal, prof, maint, 2 if mode == "essai" else 36)
    if mode in ("stats", "histo", "essai"):
        loc = maint.astimezone(PARIS)
        ml, d = [], loc.replace(day=1)
        for _ in range(3 if mode == "essai" else 40):
            ml.append(d.strftime("%Y-%m"))
            d = (d - datetime.timedelta(days=1)).replace(day=1)
        doc = stats(maint, prof, ml)
        doc["normaux"] = normaux({t: p for t, p in prof.items() if not p.get("ko")})
        rap["stats"] = {"familles": len(doc["familles"]), "titres": len(doc["titres"]), "fiches": doc["nFiches"]}
        corps = json.dumps(doc, ensure_ascii=False, separators=(",", ":")) + "\n"
        chemin = DOSSIER + ("essai.json" if mode == "essai" else "stats.json")
        if mode == "essai":
            ex = {}
            for m, M in MOIS.items():
                vus = {}
                for k, r in M["doc"]["items"].items():
                    if vus.get(r["type"], 0) < 3:
                        vus[r["type"]] = vus.get(r["type"], 0) + 1
                        ex.setdefault(m, {})[k] = r
            corps = json.dumps({"stats": doc, "exemples": ex}, ensure_ascii=False, separators=(",", ":")) + "\n"
        a_ecrire = [(chemin, corps)]
        if mode != "essai":
            a_ecrire.append((DOSSIER + "stats-appli.json", json.dumps(pour_appli(doc), ensure_ascii=False, separators=(",", ":")) + "\n"))
        rap["stats"]["essais"] = doc["essais"]
        for chemin, corps in a_ecrire:
            for k in range(5):      # 409 : quelqu'un a écrit dans le dépôt au même instant, on relit l'empreinte et on reprend
                j = journal.gh(chemin)
                try:
                    journal.gh(chemin, "PUT", {"message": "Réactions : " + mode, "content": base64.b64encode(corps.encode()).decode(), **({"sha": j["sha"]} if j else {})})
                    break
                except Exception:
                    if k == 4:
                        raise
                    time.sleep(3 + 2 * k)
    rap["duree"] = round(time.monotonic() - t0)
    rap["incidents"] = len(G["log"])
    rap["typesIncidents"] = sorted(set(G["log"]))[:12]
    print(json.dumps(rap, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
