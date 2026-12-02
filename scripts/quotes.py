"""Cours de repli pour la watchlist du Desk (indices, Europe, matières premières, devises, crypto).
Lit la watchlist dans le dépôt privé de données, interroge Yahoo Finance pour chaque titre
qui n'est pas une action américaine, et écrit data/cache/yahoo.json dans ce même dépôt.
Tourne dans GitHub Actions (voir .github/workflows/quotes.yml) avec le secret DATA_TOKEN."""
import base64, json, os, re, sys, time, urllib.parse, urllib.request

TOK = os.environ.get('DATA_TOKEN', '')
REPO = os.environ.get('DATA_REPO', 'thibaultgalzox-alt/le_desk_data')
OUT = 'data/cache/yahoo.json'
UA = {'User-Agent': 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36'}
# tickers du Desk dont le symbole Yahoo diffère
MAP = {'SPX': '^GSPC', 'NDQ': '^NDX', 'CAC40': '^FCHI', 'OMXC25': '^OMXC25', 'VIX': '^VIX', 'US10Y': '^TNX',
       'DXY': 'DX-Y.NYB', 'EURUSD': 'EURUSD=X', 'BTCUSD': 'BTC-USD', 'ETHUSD': 'ETH-USD', 'SOH1': 'SOI.PA',
       'NOVO_B': 'NOVO-B.CO', 'XAUUSD': 'GC=F', 'SILVER': 'SI=F', 'COPPER': 'HG=F', 'PALLADIUM': 'PA=F',
       'STLAP': 'STLAP.PA', 'NXI': 'NXI.PA', 'DAX': '^GDAXI', 'FTSE': '^FTSE', 'STOXX50': '^STOXX50E',
       'NIKKEI': '^N225', 'DJI': '^DJI', 'RUT': '^RUT', 'WTI': 'CL=F', 'BRENT': 'BZ=F', 'NATGAS': 'NG=F'}


def gh(path, method='GET', body=None):
    req = urllib.request.Request('https://api.github.com/repos/' + REPO + '/contents/' + path, method=method,
                                 data=json.dumps(body).encode() if body else None,
                                 headers={'Authorization': 'Bearer ' + TOK, 'Accept': 'application/vnd.github+json',
                                          'X-GitHub-Api-Version': '2022-11-28', 'User-Agent': 'le-desk-quotes'})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        if e.code == 404 and method == 'GET':
            return None
        raise


def read_json(path):
    j = gh(path)
    if not j:
        return None, None
    return json.loads(base64.b64decode(j['content']).decode()), j['sha']


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=20) as r:
        return json.loads(r.read())


def us_stock(i):
    t = i['t']
    return i.get('k') in ('stock', 'etf') and not i.get('eu') and not re.search(r'\.[A-Z]{2,}$', t) and t not in MAP


def guess(i):
    t, k = i['t'], i.get('k')
    if i.get('y'):
        return i['y']
    if t in MAP:
        return MAP[t]
    if re.search(r'\.[A-Z]{2,}$', t):
        return t
    if i.get('eu'):
        return t + '.PA'
    if k == 'crypto':
        return re.sub(r'USDT?$', '', t) + '-USD'
    if k == 'fx' and len(t) == 6:
        return t + '=X'
    return t


def chart(sym, prepost=False):
    j = get('https://query1.finance.yahoo.com/v8/finance/chart/' + urllib.parse.quote(sym) + '?range=1d&interval=' + ('5m&includePrePost=true' if prepost else '15m'))
    r = (j.get('chart') or {}).get('result') or []
    if not r:
        return None
    m = r[0]['meta']
    p = m.get('regularMarketPrice')
    if p is None:
        return None
    pc = m.get('previousClose') or m.get('chartPreviousClose')
    raw = ((r[0].get('indicators') or {}).get('quote') or [{}])[0].get('close') or []
    ts = r[0].get('timestamp') or []
    rt = m.get('regularMarketTime') or 0
    if prepost:
        # dernier échange hors séance (pré-marché ou après-Bourse), s'il est plus récent que la clôture de la séance
        ex = None
        for t_, c_ in zip(ts, raw):
            if c_ is not None and t_ > rt + 60:
                ex = {'p': round(c_, 4), 't': t_ * 1000}
        return {'y': sym, 'p': p, 'pc': m.get('previousClose') or m.get('chartPreviousClose'), 't': rt * 1000, 'ex': ex}
    closes = [c for c in raw if c is not None]
    return {'y': sym, 'p': p, 'pc': pc, 't': (m.get('regularMarketTime') or 0) * 1000, 'cur': m.get('currency'),
            'name': m.get('longName') or m.get('shortName') or '', 'pts': [round(c, 6) for c in closes][-40:]}


def search(q):
    j = get('https://query2.finance.yahoo.com/v1/finance/search?quotesCount=3&newsCount=0&q=' + urllib.parse.quote(q))
    for x in j.get('quotes') or []:
        if x.get('symbol'):
            return x['symbol']
    return None


def main():
    if not TOK:
        print('Secret DATA_TOKEN manquant : rien à faire.')
        return
    wl, _ = read_json('data/watchlist/main.json')
    old, sha = read_json(OUT)
    old = old or {'q': {}}
    allit = [i for s in (wl or {}).get('sections', []) for i in s.get('items', [])]
    items = [i for i in allit if not us_stock(i)]
    us = list(dict.fromkeys(i['t'] for i in allit if us_stock(i)))
    q, miss = {}, []
    for i in items:
        t = i['t']
        sym = (old['q'].get(t) or {}).get('y') or guess(i)
        res = None
        try:
            res = chart(sym)
        except Exception as e:
            print(t, sym, 'échec', e)
        if not res:
            try:
                alt = search(i.get('n') if i.get('eu') and i.get('n') else t) or search(t)
                if alt and alt != sym:
                    res = chart(alt)
            except Exception as e:
                print(t, 'recherche impossible', e)
        if res:
            q[t] = res
        else:
            miss.append(t)
            if t in old['q']:
                q[t] = old['q'][t]
        time.sleep(0.4)
    # actions américaines : clôture de la séance et dernier échange hors séance (pré-marché, après-Bourse)
    for t in us:
        try:
            res = chart(t.replace('.', '-'), prepost=True)
            if res:
                q[t] = res
        except Exception as e:
            print(t, 'échec', e)
            if t in old['q']:
                q[t] = old['q'][t]
        time.sleep(0.3)
    crypto = {i['t'] for i in items if i.get('k') == 'crypto'}
    changed = any((q[t].get('p'), q[t].get('t'), (q[t].get('ex') or {}).get('t')) != ((old['q'].get(t) or {}).get('p'), (old['q'].get(t) or {}).get('t'), ((old['q'].get(t) or {}).get('ex') or {}).get('t'))
                  for t in q if t not in crypto) or set(q) != set(old['q'])
    age = time.time() - (old.get('ts') or 0)
    print(len(q), 'cours,', len(miss), 'introuvables', miss, '| changement' if changed else '| rien de neuf')
    if not changed and age < 3600:
        return
    out = {'maj': time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime()), 'ts': int(time.time()), 'source': 'Yahoo Finance via GitHub Actions',
           'introuvables': miss, 'q': q}
    body = {'message': 'Cours de repli (Yahoo)', 'content': base64.b64encode(json.dumps(out, ensure_ascii=False).encode()).decode()}
    if sha:
        body['sha'] = sha
    gh(OUT, 'PUT', body)


if __name__ == '__main__':
    try:
        main()
    except Exception as e:
        print('Erreur', e)
        sys.exit(1)
