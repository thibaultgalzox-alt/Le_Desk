"""Sonde temporaire : quelles sources publiques donnent les chiffres macro absents de TradingView (PMI, IDE chinois)."""
import json, re, urllib.request, urllib.parse
UA = {"User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131 Safari/537.36", "Accept": "application/json, text/plain, */*"}
def lire(u, h=None, data=None):
    try:
        with urllib.request.urlopen(urllib.request.Request(u, headers=dict(UA, **(h or {})), data=data), timeout=40) as r:
            return r.read().decode("utf-8", "replace")
    except Exception as x:
        print("ECHEC", u[:90], x); return ""
M = re.compile(r"pmi|foreign direct|FDI", re.I)
for j in ("2026-12-15", "2026-12-16", "2026-12-22", "2026-12-04"):
    b = lire("https://api.nasdaq.com/api/calendar/economicevents?date=" + j, {"Origin": "https://www.nasdaq.com", "Referer": "https://www.nasdaq.com/"})
    try:
        R = ((json.loads(b).get("data") or {}).get("rows")) or []
        print("NASDAQ", j, len(R)); [print("  ", {k: v for k, v in x.items() if k != "description"}) for x in R if M.search(x.get("eventName", ""))][:0]
    except Exception as x: print("nasdaq illisible", x, b[:200])
for a, z in (("2026-12-15", "2026-12-16"), ("2026-12-16", "2026-12-17"), ("2026-12-22", "2026-12-23")):
    d = urllib.parse.urlencode({"date_mode": 1, "from": a + "T00:00:00", "to": z + "T00:00:00", "importance": 15, "currencies": 262143}).encode()
    b = lire("https://www.mql5.com/en/economic-calendar/content", {"X-Requested-With": "XMLHttpRequest", "Content-Type": "application/x-www-form-urlencoded", "Referer": "https://www.mql5.com/en/economic-calendar"}, d)
    try:
        R = json.loads(b); print("MQL5", a, len(R)); print("   clés", list(R[0]) if R else None)
        for x in R:
            if M.search(x.get("EventName", "")): print("  ", {k: x.get(k) for k in ("EventName", "CountryName", "CurrencyCode", "FullDate", "ReleaseDate", "ActualValue", "ForecastValue", "PreviousValue", "Processed")})
    except Exception as x: print("mql5 illisible", x, b[:300])
u = "https://economic-calendar.tradingview.com/events?from=2026-12-15T00:00:00Z&to=2026-12-23T00:00:00Z&countries=US,EU,DE,GB,CN"
for x in json.loads(lire(u, {"Origin": "https://www.tradingview.com", "Referer": "https://www.tradingview.com/"}) or "{}").get("result", []):
    if M.search(x["title"]): print("TV", {k: x.get(k) for k in ("title", "country", "date", "actual", "forecast", "previous", "importance", "period", "source")})
