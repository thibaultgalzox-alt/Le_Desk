#!/usr/bin/env python3
"""Macro du Desk : le SERVEUR tient les lignes de marché à jour, sans dépendre du brief Claude (18 déc. 2026).

Cause du 18 déc. : « en retard » se mesurait contre la date du brief (asOf), pas contre la dernière séance qui
existe vraiment. À 13h, la dernière clôture est celle de la veille : la ligne était à jour et l'alerte restait.
Règles maintenant :
  1. pour chaque ligne qui a une source (Yahoo, Bundesbank, Stooq), on relève les clôtures, SANS la barre du jour
     tant que la séance peut être ouverte (avant 23h, Paris) ;
  2. une ligne est « ajour » quand sa date égale la dernière clôture connue de la source, jamais contre le calendrier ;
  3. elle est « en retard » seulement si aucune source n'a répondu ET que sa date est plus vieille que la veille ouvrée ;
  4. le brief peut avoir échoué : le script marche quand même (majServeur, plus de dépendance à asOf).
Lancé par l'horloge du serveur (08h10, 09h35, 12h05, 18h00, 23h05, jours ouvrés) via GitHub Actions, sans secret : le
dépôt de données est lu et écrit par le relais /relais-gh (jeton OIDC). Sans jeton OIDC (essai local), il lit les fichiers
d'un dossier donné en argument. La santé de l'Accueil (étape « macro ») relance et signale si la macro n'a pas bougé."""
import base64, csv, io, json, os, re, sys, time, urllib.error, urllib.parse, urllib.request
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo

MACRO = 'data/macro/latest.json'
BRIEF = 'data/briefs/latest.json'
UA = {'User-Agent': 'Mozilla/5.0 (desk-macro)'}
SERVEUR = os.environ.get('DESK_SERVEUR', 'https://desk-agenda.thibault-galzox-f8f.workers.dev').rstrip('/')
OIDC = {'jeton': None, 'exp': 0}
DOSSIER = sys.argv[1] if len(sys.argv) > 1 else None   # essai local : dossier qui contient data/macro et data/briefs
SESSION = {'SPX', 'NDQ', 'CAC40', 'DAX', 'STOXX50', 'FTSE', 'NIKKEI', 'DJI', 'RUT', 'VIX', 'US10Y', 'BUND10Y'}   # séances à heures fixes
PARIS = ZoneInfo('Europe/Paris')

def maintenant():
    return datetime.now(PARIS)

def veille_ouvree(d):
    """dernier jour de semaine strictement avant d (AAAA-MM-JJ)"""
    x = datetime.strptime(d, '%Y-%m-%d') - timedelta(days=1)
    while x.weekday() > 4:
        x -= timedelta(days=1)
    return x.strftime('%Y-%m-%d')

def jeton():
    if OIDC['jeton'] and time.time() < OIDC['exp'] - 60:
        return OIDC['jeton']
    u, t = os.environ.get('ACTIONS_ID_TOKEN_REQUEST_URL'), os.environ.get('ACTIONS_ID_TOKEN_REQUEST_TOKEN')
    if not u or not t:
        raise SystemExit('pas de jeton OIDC : le workflow doit avoir id-token: write')
    with urllib.request.urlopen(urllib.request.Request(u + '&audience=le-desk-veilleur', headers={'Authorization': 'Bearer ' + t}), timeout=30) as r:
        OIDC['jeton'] = json.loads(r.read())['value']
    p = OIDC['jeton'].split('.')[1]
    OIDC['exp'] = json.loads(base64.urlsafe_b64decode(p + '=' * (-len(p) % 4))).get('exp', time.time() + 300)
    return OIDC['jeton']

def relais(path, method='GET', body=None, brut=False):
    return urllib.request.Request(SERVEUR + '/relais-gh?p=' + urllib.parse.quote(path, safe='/'), method=method,
                                  data=json.dumps(body).encode() if body else None,
                                  headers={'Authorization': 'Bearer ' + jeton(), 'Content-Type': 'application/json', 'User-Agent': 'le-desk-macro',
                                           'Accept': 'application/vnd.github.raw+json' if brut else 'application/vnd.github+json'})

def gh(path, method='GET', body=None):
    for k in range(5):
        try:
            with urllib.request.urlopen(relais(path, method, body), timeout=60) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 404 and method == 'GET':
                return None
            if e.code >= 500 and k < 4:
                time.sleep(3 * (k + 1)); continue
            raise
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            if k < 4:
                time.sleep(3 * (k + 1)); continue
            raise

def lire(path):
    if DOSSIER:
        f = os.path.join(DOSSIER, path)
        return (json.load(open(f, encoding='utf-8')), None) if os.path.exists(f) else (None, None)
    j = gh(path)
    if not j:
        return None, None
    if j.get('content'):
        return json.loads(base64.b64decode(j['content']).decode()), j['sha']
    with urllib.request.urlopen(relais(path, brut=True), timeout=60) as r:
        return json.loads(r.read()), j['sha']

def ecrire(path, fusion, message):
    """lit, applique fusion(ancien) -> nouveau (None : rien à écrire), écrit ; reprend si quelqu'un a écrit entre-temps"""
    for k in range(5):
        v, sha = lire(path)
        nv = fusion(v)
        if nv is None:
            return False
        if DOSSIER:
            json.dump(nv, open(os.path.join(DOSSIER, path), 'w', encoding='utf-8'), ensure_ascii=False, indent=2)
            return True
        corps = json.dumps(nv, ensure_ascii=False, indent=2) + '\n'
        try:
            gh(path, 'PUT', {'message': message, 'content': base64.b64encode(corps.encode()).decode(), **({'sha': sha} if sha else {})})
            return True
        except urllib.error.HTTPError as e:
            if e.code in (409, 422, 500, 502, 503, 504) and k < 4:
                time.sleep(1 + k); continue
            raise
YSYM = {'SPX': '^GSPC', 'NDQ': '^NDX', 'CAC40': '^FCHI', 'DAX': '^GDAXI', 'STOXX50': '^STOXX50E', 'FTSE': '^FTSE',
        'NIKKEI': '^N225', 'DJI': '^DJI', 'RUT': '^RUT', 'VIX': '^VIX', 'US10Y': '^TNX', 'DXY': 'DX-Y.NYB',
        'EURUSD': 'EURUSD=X', 'XAUUSD': 'GC=F', 'SILVER': 'SI=F', 'WTI': 'CL=F', 'BRENT': 'BZ=F', 'COPPER': 'HG=F',
        'NATGAS': 'NG=F', 'BTCUSD': 'BTC-USD'}
NOMS = {'NDQ': 'le Nasdaq 100', 'BUND10Y': 'le taux allemand', 'COPPER': 'le cuivre'}

def get(url):
    with urllib.request.urlopen(urllib.request.Request(url, headers=UA), timeout=20) as r:
        return r.read().decode('utf-8', 'replace')

def yahoo(sym):
    d = json.loads(get('https://query1.finance.yahoo.com/v8/finance/chart/%s?range=1mo&interval=1d' % urllib.request.quote(sym)))
    r = d['chart']['result'][0]
    off = r['meta'].get('gmtoffset', 0)
    out = []
    for t, c in zip(r['timestamp'], r['indicators']['quote'][0]['close']):
        if c is not None:
            out.append((datetime.fromtimestamp(t + off, timezone.utc).strftime('%Y-%m-%d'), float(c)))
    if sym == '^TNX':  # ancien format de Yahoo (taux x10)
        out = [(a, b / 10 if b > 20 else b) for a, b in out]
    return out, 'Yahoo Finance'

def bundesbank():
    s = get('https://api.statistiken.bundesbank.de/rest/data/BBSIS/D.I.ZST.ZI.EUR.S1311.B.A604.R10XX.R.A.A._Z._Z.A?format=csv&lastNObservations=15&lang=en')
    out = []
    for line in s.splitlines():
        m = re.match(r'"?(\d{4}-\d{2}-\d{2})"?[;,]"?(-?\d+[.,]\d+)', line)
        if m:
            out.append((m.group(1), float(m.group(2).replace(',', '.'))))
    return out, 'Bundesbank'

def stooq(s):
    rows = list(csv.reader(io.StringIO(get('https://stooq.com/q/d/l/?s=%s&i=d' % s))))
    out = [(r[0], float(r[4])) for r in rows[1:] if len(r) > 4 and re.match(r'\d{4}-\d{2}-\d{2}', r[0])]
    if not out:
        raise ValueError('Stooq n\'a rien renvoyé pour ' + s)
    return out[-30:], 'Stooq'

def cnbc(sym):
    """taux d'État par CNBC (cours courant + clôture de la veille) : sert au 10 ans français, que Yahoo et la Bundesbank n'ont pas"""
    d = json.loads(get('https://quote.cnbc.com/quote-html-webservice/restQuote/symbolType/symbol?symbols=%s&requestMethod=itv&noform=1&partnerId=2&fund=1&exthrs=1&output=json&events=1' % sym))
    q = d['FormattedQuoteResult']['FormattedQuote'][0]
    num = lambda x: float(re.sub(r'[^0-9.\-]', '', str(x)))
    last, prev = num(q['last']), num(q['previous_day_closing'])
    print('CNBC', sym, {k: q.get(k) for k in ('last', 'previous_day_closing', 'last_time', 'last_timedate', 'change')}, file=sys.stderr)
    m = re.search(r'(\d{4}-\d{2}-\d{2})', json.dumps(q.get('last_time', '')))
    dj = m.group(1) if m else maintenant().strftime('%Y-%m-%d')
    return [(veille_ouvree(dj), prev), (dj, last)], 'CNBC'

def treasury(col):
    """rendement du Trésor américain (courbe officielle du jour, home.treasury.gov), colonne « 2 Yr » ou « 10 Yr »"""
    an = maintenant().year
    out = []
    for a in (an, an - 1) if maintenant().month == 1 else (an,):
        s = get('https://home.treasury.gov/resource-center/data-chart-center/interest-rates/daily-treasury-rates.csv/%d/all'
                '?type=daily_treasury_yield_curve&field_tdr_date_value=%d&page&_format=csv' % (a, a))
        rows = list(csv.reader(io.StringIO(s)))
        k = rows[0].index(col)
        for r in rows[1:]:
            m = re.match(r'(\d\d)/(\d\d)/(\d{4})', r[0])
            if m and r[k].strip():
                out.append(('%s-%s-%s' % (m.group(3), m.group(1), m.group(2)), float(r[k])))
    return sorted(out)[-30:], 'Trésor américain'

def sources(i):
    if i == 'US2Y':
        return [lambda: treasury('2 Yr'), lambda: yahoo('2YY=F')]
    if i == 'BUND10Y':
        return [bundesbank, lambda: stooq('10dey.b')]
    if i == 'FR10Y':
        return [lambda: stooq('10fry.b'), lambda: cnbc('FR10Y')]
    if i in YSYM:
        return [lambda: yahoo(YSYM[i])]
    return []

def jour(d):
    m = ['janv.', 'févr.', 'mars', 'avr.', 'mai', 'juin', 'juil.', 'août', 'sept.', 'oct.', 'nov.', 'déc.']
    a = datetime.strptime(d, '%Y-%m-%d')
    return '%d %s' % (a.day, m[a.month - 1])

def complete(macro):
    """met à jour chaque ligne qui a une source ; renvoie (lignes mises à jour, lignes vraiment en retard)"""
    now = maintenant()
    auj = now.strftime('%Y-%m-%d')
    attendu = veille_ouvree(auj) if now.hour < 23 or now.weekday() > 4 else auj   # dernière clôture qui doit exister
    if now.weekday() > 4:
        attendu = veille_ouvree(auj)
    fixed, still = [], []
    for it in macro.get('items', []):
        i = it.get('id')
        if not sources(i):
            continue
        cur = str(it.get('date') or '')
        pts, derniere = None, ''
        for f in sources(i):
            try:
                p, src = f()
                if i in SESSION and now.hour < 23:
                    p = [x for x in p if x[0] < auj]      # pas de barre partielle de la séance en cours
                else:
                    p = [x for x in p if x[0] <= auj]
                if p:
                    derniere = max(derniere, p[-1][0])
                if p and (p[-1][0] > cur or (p[-1][0] <= cur and round(p[-1][1], max(it.get('dec', 2), 2)) != it.get('valeur'))):
                    pts = (p, src)       # plus récent, ou même jour / jour trop avancé (barre partielle) avec une autre valeur : la source fait foi
                    break
                if p and p[-1][0] == cur:
                    break                                   # la source confirme : la ligne est à jour
            except Exception as e:
                print('source en échec pour', i, ':', e, file=sys.stderr)
        if not pts:
            it['ajour'] = bool(derniere and cur >= derniere) or cur >= attendu
            if not it['ajour']:
                still.append(it)
            continue
        p, src = pts
        d, c = p[-1]
        prev = p[-2][1] if len(p) > 1 else None
        u = it.get('unite') or ''
        dec = it.get('dec', 2)
        c = round(c, max(dec, 2))
        var = None
        if prev:
            var = round(c - prev, 2) if u == '%' else round((c / prev - 1) * 100, 2) if u == 'pts' else round(c - prev, max(dec, 2))
        serie = list(it.get('serie') or [])
        if cur >= d and serie:          # même jour ou jour trop avancé : on remplace la dernière valeur au lieu d'en ajouter une
            serie.pop()
            cur = d if cur > d else (p[-2][0] if len(p) > 1 else '')   # jour trop avancé : la série garde déjà la valeur de d
        for dd, cc in p:
            if dd > cur:
                serie.append(round(cc, max(dec, 2)))
        it.update(valeur=c, var1j=var, date=d, serie=serie[-60:], ajour=True,
                  source='%s, clôture du %s (complété par le serveur)' % (src, jour(d)))
        it['lecture'] = 'Clôture du %s : %s %s%s. Chiffre relevé par le serveur.' % (
            jour(d), str(c).replace('.', ','), u, '' if var is None else ', soit %s%s %s sur la séance' % ('+' if var > 0 else '', str(var).replace('.', ','), 'pt' if u == '%' else '%' if u == 'pts' else u))
        fixed.append(i)
    courbe(macro, fixed)
    return fixed, still

def courbe(macro, fixed):
    """courbe 2 ans 10 ans = 10 ans moins 2 ans, calculée par le serveur quand les deux lignes ont la même date"""
    m = {x.get('id'): x for x in macro.get('items', [])}
    a, b, c = m.get('US10Y'), m.get('US2Y'), m.get('CURVE')
    if not (a and b and c) or a.get('date') != b.get('date') or c.get('date') == a.get('date'):
        return
    sa, sb = a.get('serie') or [], b.get('serie') or []
    n = min(len(sa), len(sb))
    serie = [round(sa[-n + k] - sb[-n + k], 2) for k in range(n)] if n else []
    v = round(a['valeur'] - b['valeur'], 2)
    c.update(valeur=v, date=a['date'], serie=serie[-60:] or [v], ajour=True, source='Calcul serveur : 10 ans moins 2 ans',
             var1j=round(v - serie[-2], 2) if len(serie) > 1 else None)
    c['lecture'] = 'Écart de %s pt entre le 10 ans et le 2 ans au %s.' % (str(v).replace('.', ','), jour(a['date']))
    fixed.append('CURVE')

FR10Y = {'id': 'FR10Y', 'groupe': 'Taux', 'nom': 'Taux 10 ans français', 'unite': '%', 'dec': 2, 'valeur': None, 'var1j': None,
         'var1m': None, 'date': '', 'serie': [], 'source': 'Stooq'}

def preparer(macro):
    """19 déc. : ajoute la ligne FR10Y (10 ans français) si elle manque ; le 2 ans US reste relevé pour la courbe mais n'est plus affiché"""
    its = macro.setdefault('items', [])
    if not any(x.get('id') == 'FR10Y' for x in its):
        k = next((n for n, x in enumerate(its) if x.get('id') == 'US10Y'), -1)
        its.insert(k + 1, dict(FR10Y))
    for x in its:
        if x.get('id') == 'US2Y':
            x['cache'] = True

def vir(x, d=2, signe=False):
    t = ('%+.*f' if signe else '%.*f') % (d, x)
    return t.replace('.', ',')

def regime(macro):
    """titre et texte du haut du bloc macro, calculés sur les mêmes chiffres que les tuiles (plus de texte figé du brief)"""
    m = {x.get('id'): x for x in macro.get('items', []) if isinstance(x.get('valeur'), (int, float))}
    spx, ndq, vix = m.get('SPX'), m.get('NDQ'), m.get('VIX')
    vs = [x['var1j'] for x in (spx, ndq) if x and x.get('var1j') is not None]
    if not vs:
        return None
    moy = sum(vs) / len(vs)
    titre = ('Les actions rebondissent fortement' if moy >= 1.2 else 'Les actions progressent nettement' if moy >= 0.7 else 'Les actions montent légèrement' if moy >= 0.2
             else 'Les actions reculent fortement' if moy <= -1.2 else 'Les actions reculent nettement' if moy <= -0.7 else 'Les actions reculent légèrement' if moy <= -0.2
             else 'Les actions sont stables')
    ph = []
    d = (spx or ndq).get('date')
    a = []
    for n, x in (('le S&P 500', spx), ('le Nasdaq 100', ndq), ('le CAC 40', m.get('CAC40'))):
        if x and x.get('var1j') is not None:
            a.append('%s %s %%' % (n, vir(x['var1j'], 2, True)))
    ph.append('Séance du %s : %s.' % (jour(d), ', '.join(a)))
    if vix:
        v = vix['valeur']
        niv = 'calme' if v < 15 else 'modérée' if v < 20 else 'élevée' if v < 30 else 'extrême'
        titre += ', ' + ('la peur reste faible' if v < 15 else 'la peur reste modérée' if v < 20 else 'la peur reste élevée' if v < 30 else 'la peur est extrême')
        ph.append('L\'indice de la peur (VIX) est à %s, ' % vir(v) + ('en baisse' if (vix.get('var1j') or 0) < 0 else 'en hausse') + ' de %s %% (tension %s).' % (vir(abs(vix.get('var1j') or 0), 1), niv))
    t = []
    for n, k in (('américain', 'US10Y'), ('français', 'FR10Y'), ('allemand', 'BUND10Y')):
        x = m.get(k)
        if x:
            t.append('%s %s %%' % (n, vir(x['valeur'])) + ('' if x.get('var1j') is None else ' (%s pt)' % vir(x['var1j'], 2, True)))
    if t:
        ph.append('Taux à 10 ans : ' + ', '.join(t) + '.')
    return {'titre': titre, 'texte': ' '.join(ph), 'date': d, 'source': 'Calculé par le serveur sur les chiffres des tuiles'}

def _stats(serie, var):
    """(position 0..1 dans la fourchette récente, nombre de séances, mouvement du jour en multiple de l'écart type habituel)"""
    v = [x for x in (serie or []) if isinstance(x, (int, float))]
    if len(v) < 6:
        return None, len(v), None
    mn, mx = min(v), max(v)
    pos = (v[-1] - mn) / (mx - mn) if mx > mn else 0.5
    d = [b - a for a, b in zip(v, v[1:])]
    mu = sum(d) / len(d)
    sd = (sum((x - mu) ** 2 for x in d) / len(d)) ** 0.5
    ref = v[-1] - v[-2] if var is None else None
    return pos, len(v), (abs(d[-1]) / sd if sd else None)

def _fr(x, n=2):
    return ('%.*f' % (n, x)).replace('.', ',')

def analyser(macro):
    """19 déc. 2026 : lecture neutre de chaque ligne (calme / neutre / à surveiller), calculée par règles fixes, sans IA ni coût.
    Écrit it['analyse'] = {ton, texte} et renvoie la synthèse {ton, titre, texte}. Jamais de conseil : on décrit, on relativise ou on alerte."""
    its = {x.get('id'): x for x in macro.get('items', []) if isinstance(x.get('valeur'), (int, float))}
    vus = []   # (ton, phrase courte de synthèse)

    def poser(i, ton, texte):
        it = its[i]
        pos, n, z = _stats(it.get('serie'), None)
        ctx = ''
        if pos is not None and n >= 10:
            ctx = ' Le niveau actuel est ' + ('près du haut' if pos > 0.85 else 'près du bas' if pos < 0.15 else 'au milieu') + ' de sa fourchette des %d dernières séances.' % n
        inh = z is not None and z >= 2.5
        if inh:
            ctx += ' Le mouvement du jour est inhabituel (bien plus grand que d\'ordinaire).'
            ton = 'attention' if ton == 'neutre' else ton
        it['analyse'] = {'ton': ton, 'texte': texte + ctx, 'inhabituel': bool(inh)}

    vix = its.get('VIX')
    if vix:
        v, c = vix['valeur'], vix.get('var1j') or 0
        if v < 15:
            t, x = 'calme', 'Niveau bas : les investisseurs achètent peu de protection, le marché est confiant. Un VIX très bas peut aussi traduire de la complaisance.'
        elif v < 20:
            t, x = 'neutre', 'Niveau modéré, dans la zone habituelle : pas de stress particulier.'
        elif v < 30:
            t, x = 'attention', 'Niveau élevé : les investisseurs paient plus cher pour se protéger, signe de nervosité.'
        else:
            t, x = 'attention', 'Niveau de stress : les marchés anticipent de fortes variations.'
        if c <= -8:
            x += ' La chute du jour (%s %%) ressemble à un retour au calme après un pic : à relativiser tant qu\'elle ne dure pas plusieurs séances.' % _fr(c, 1)
        elif c >= 8:
            x += ' La hausse du jour (+%s %%) montre une tension qui monte vite.' % _fr(c, 1)
        poser('VIX', t, x)
        vus.append((t, 'la peur est ' + ('faible' if v < 15 else 'modérée' if v < 20 else 'élevée' if v < 30 else 'extrême') + ' (VIX ' + _fr(v) + ')'))
    for i, nom in (('US10Y', 'américain'), ('FR10Y', 'français'), ('BUND10Y', 'allemand')):
        if i in its:
            v, c = its[i]['valeur'], its[i].get('var1j') or 0
            t = 'neutre'
            x = 'Le taux à 10 ans %s est le coût d\'emprunt de l\'État à long terme, la référence des crédits et de la valorisation des actions.' % nom
            x += ' ' + ('Il monte, ce qui pèse plutôt sur les valeurs de croissance.' if c >= 0.05 else 'Il baisse, ce qui allège la pression sur les valeurs de croissance.' if c <= -0.05 else 'Peu de mouvement aujourd\'hui.')
            poser(i, t, x)
    fr, de, us = its.get('FR10Y'), its.get('BUND10Y'), its.get('US10Y')
    if fr and de:
        e = fr['valeur'] - de['valeur']
        t = 'attention' if e >= 1.0 else 'neutre'
        txt = 'Écart France moins Allemagne : %s pt. ' % _fr(e) + ('Au-dessus de 1 pt, le marché demande une prime de risque notable pour prêter à la France : à surveiller.' if e >= 1.0 else 'Écart dans la zone habituelle, sans signal particulier.')
        its['FR10Y']['analyse']['texte'] += ' ' + txt
        its['FR10Y']['analyse']['ton'] = t if its['FR10Y']['analyse']['ton'] == 'neutre' else its['FR10Y']['analyse']['ton']
        vus.append((t, 'l\'écart France Allemagne est de %s pt' % _fr(e)))
    cv = its.get('CURVE')
    if cv:
        v = cv['valeur']
        t = 'attention' if v < 0 else 'neutre'
        poser('CURVE', t, ('Courbe inversée (le 2 ans rapporte plus que le 10 ans) : historiquement un signal de ralentissement, mais imparfait et sans calendrier.' if v < 0 else
                           'Courbe positive, donc normale : le 10 ans rapporte plus que le 2 ans.' if v >= 0.5 else
                           'Courbe presque plate (%s pt) : le marché ne voit ni forte croissance ni récession imminente.' % _fr(v)))
    if 'DXY' in its:
        c = its['DXY'].get('var1j') or 0
        poser('DXY', 'neutre', 'Le dollar face à un panier de devises. Un dollar fort renchérit les matières premières et pèse sur les pays émergents et les multinationales américaines.' + (' Il progresse aujourd\'hui.' if c > 0.3 else ' Il recule aujourd\'hui.' if c < -0.3 else ''))
    if 'EURUSD' in its:
        poser('EURUSD', 'neutre', 'Combien de dollars vaut un euro. Un euro bas favorise les exportateurs européens et renchérit ce que l\'Europe importe en dollars (énergie).')
    if 'XAUUSD' in its:
        c = its['XAUUSD'].get('var1j'); sp = its.get('SPX', {}).get('var1j')
        x = 'Valeur refuge : elle monte quand les investisseurs cherchent de la sécurité ou doutent des monnaies.'
        if sp is not None and c is not None and sp > 0.5 and c < 0:
            x += ' Qu\'elle recule alors que les actions montent va dans le sens d\'un appétit pour le risque.'
        poser('XAUUSD', 'neutre', x)
        vus.append(('neutre', 'l\'or ' + ('recule' if (c or 0) < 0 else 'progresse')))
    if 'WTI' in its:
        v = its['WTI']['valeur']
        t = 'attention' if v >= 95 or v <= 55 else 'neutre'
        poser('WTI', t, 'Prix du baril américain. ' + ('Au-dessus de 95 $, il alimente l\'inflation et pèse sur les consommateurs.' if v >= 95 else 'Sous 55 $, il peut signaler une demande faible.' if v <= 55 else 'Niveau intermédiaire, sans pression marquée sur l\'inflation.'))
    if 'COPPER' in its:
        poser('COPPER', 'neutre', 'Le cuivre sert d\'indicateur de l\'activité industrielle mondiale : il suit la demande de l\'industrie et de la construction.')
    for i, nom in (('CPI', 'des prix à la consommation américains'), ('PCECORE', 'de l\'indice PCE de base, celui que suit la Fed'), ('HICP', 'des prix en zone euro')):
        if i in its:
            v = its[i]['valeur']
            t = 'attention' if v >= 3 else 'neutre'
            poser(i, t, 'Hausse sur un an %s : %s %%, pour une cible de 2 %% des banques centrales. ' % (nom, _fr(v, 1)) + ('Nettement au-dessus de la cible : les taux élevés peuvent durer.' if v >= 3 else 'Proche de la cible.' if v < 2.5 else 'Un peu au-dessus de la cible.'))
            if t == 'attention' and not any('inflation' in p for _, p in vus):
                vus.append((t, 'l\'inflation reste au-dessus de la cible de 2 %'))
    if 'UNRATE' in its:
        v = its['UNRATE']['valeur']
        poser('UNRATE', 'attention' if v >= 5 else 'neutre', 'Taux de chômage américain : ' + ('au-dessus de 5 %, le marché de l\'emploi se détend nettement.' if v >= 5 else 'niveau bas, signe d\'un marché de l\'emploi solide, ce qui entretient l\'inflation des salaires.'))
    spx, ndq = its.get('SPX'), its.get('NDQ')
    for x in (spx, ndq):
        if x and abs(x.get('var1j') or 0) >= 2:
            vus.append(('attention', 'séance forte sur les actions (%s %%)' % _fr(x['var1j'], 1).replace('-', '−')))
            break
    if not vus:
        return None
    ton = 'attention' if sum(1 for t, _ in vus if t == 'attention') >= 2 else 'neutre' if any(t == 'attention' for t, _ in vus) else 'calme' if all(t == 'calme' for t, _ in vus) else 'neutre'
    titre = {'calme': 'Lecture d\'ensemble : calme', 'neutre': 'Lecture d\'ensemble : neutre', 'attention': 'Lecture d\'ensemble : à surveiller'}[ton]
    a = [p for t, p in vus if t == 'attention']
    b = [p for t, p in vus if t != 'attention']
    texte = ''
    if a:
        texte += 'Points à surveiller : ' + ', '.join(a) + '. '
    if b:
        texte += 'Plutôt rassurant ou neutre : ' + ', '.join(b) + '. '
    texte += 'Description des chiffres, pas un conseil.'
    return {'ton': ton, 'titre': titre, 'texte': texte}

def est_retard(a):
    return bool(re.search(r'en retard|datent du|faute de clôture', (a.get('titre', '') + ' ' + a.get('texte', '')), re.I))

def bloc(still):
    if not still:
        return None
    noms = [NOMS.get(x['id'], x.get('nom', x['id'])) for x in still]
    dates = sorted({x.get('date') for x in still if x.get('date')})
    liste = ', '.join(noms[:-1]) + ' et ' + noms[-1] if len(noms) > 1 else noms[0]
    pl = len(still) > 1
    quand = (('datent' if pl else 'date') + ' du ' + jour(dates[0])) if len(dates) == 1 else ('ont' if pl else 'a') + ' une clôture ancienne'
    return {'titre': ('Plusieurs lignes macro ont' if len(still) > 1 else 'Une ligne macro a') + ' des données en retard',
            'texte': '%s %s, aucune source fiable n\'ayant donné la dernière clôture, donc à ne pas comparer avec les autres lignes.' % (liste[0].upper() + liste[1:], quand),
            'tickers': [x['id'] for x in still]}

def main():
    resume = {}

    def maj_macro(macro):
        if not macro:
            raise SystemExit('data/macro/latest.json introuvable')
        preparer(macro)
        fixed, still = complete(macro)
        r = regime(macro)
        if r:
            try:
                sy = analyser(macro)
            except Exception as e:
                print('analyse en échec :', e, file=sys.stderr); sy = None
            if sy:
                r['recap'] = r['texte']
                r.update(ton=sy['ton'], lecture=sy['titre'], synthese=sy['texte'])
            macro['regime'] = r
        b = bloc(still)
        macro['attention'] = [x for x in macro.get('attention', []) if not est_retard(x)] + ([b] if b else [])
        macro['majServeur'] = maintenant().isoformat(timespec='seconds')
        resume.update(fixed=fixed, still=[x['id'] for x in still])
        return macro

    def maj_brief(brief):
        att = (brief or {}).get('attention') or []
        n = [x for x in att if not est_retard(x)]   # le bloc unique vit dans la macro
        if len(n) == len(att):
            return None
        brief['attention'] = n
        return brief

    ecrire(MACRO, maj_macro, 'Macro : clôtures tenues à jour par le serveur')
    try:
        ecrire(BRIEF, maj_brief, 'Macro : blocs retard retirés du brief')
    except Exception as e:
        print('brief non réécrit :', e, file=sys.stderr)
    print('complétées :', resume.get('fixed') or 'aucune', '| encore en retard :', resume.get('still') or 'aucune')

if __name__ == '__main__':
    main()
