#!/usr/bin/env python3
"""MediaRadar: ринкові дані для віджетів.

Збирає в data/markets.json:
  • Brent, WTI, газ TTF — ф'ючерси через Yahoo Finance (затримка біржі ~15 хв);
    якщо Yahoo недоступний, Brent і WTI беруться з Мінфіну (закриття попереднього дня);
  • Urals — Мінфін (ціна за попередній торговий день);
  • середні ціни на АЗС — Мінфін (дані Консалтингової групи А-95);
  • офіційний курс НБУ: долар, євро.
Помилка одного джерела не зупиняє інші: що не вдалося оновити, лишається з минулого прогону.
"""

import json
import re
import time
from datetime import date, datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path

import requests

ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "data" / "markets.json"
HIST = ROOT / "data" / "markets_history.json"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124 Safari/537.36"
TIMEOUT = 20
MINFIN = "https://index.minfin.com.ua/ua/markets"

STATUS = []


def now():
    return datetime.now(timezone.utc)


def iso(d):
    return d.isoformat(timespec="seconds")


def load(p, d):
    try:
        return json.loads(p.read_text(encoding="utf-8"))
    except Exception:
        return d


def get(url, **kw):
    r = requests.get(url, headers={"User-Agent": UA, "Accept-Language": "uk,en;q=0.8"}, timeout=TIMEOUT, **kw)
    r.raise_for_status()
    return r


def num(s):
    """«1 234,56» / «-0.79» / «−1,2» → float; None, якщо числа немає."""
    if s is None:
        return None
    s = str(s).replace("\xa0", "").replace(" ", "").replace("−", "-").replace("–", "-")
    m = re.search(r"[-+]?\d+(?:[.,]\d+)?", s)
    return float(m.group(0).replace(",", ".")) if m else None


def ok(name, note=None):
    STATUS.append({"name": name, "ok": True, "note": note})


def fail(name, ex):
    STATUS.append({"name": name, "ok": False, "error": str(ex)[:180]})
    print(f"  ✗ {name}: {str(ex)[:180]}")


# ---------- таблиці з HTML ----------

class Tables(HTMLParser):
    def __init__(self):
        super().__init__()
        self.tables, self._row, self._cell, self._depth = [], None, None, 0

    def handle_starttag(self, tag, a):
        if tag == "table":
            self._depth += 1
            self.tables.append([])
        elif tag == "tr" and self._depth:
            self._row = []
        elif tag in ("td", "th") and self._row is not None:
            self._cell = []

    def handle_endtag(self, tag):
        if tag in ("td", "th") and self._cell is not None and self._row is not None:
            self._row.append(re.sub(r"\s+", " ", "".join(self._cell)).strip())
            self._cell = None
        elif tag == "tr" and self._row is not None:
            if self._row and self.tables:
                self.tables[-1].append(self._row)
            self._row = None
        elif tag == "table" and self._depth:
            self._depth -= 1

    def handle_data(self, d):
        if self._cell is not None:
            self._cell.append(d)


def tables_of(html):
    p = Tables()
    p.feed(html)
    return [t for t in p.tables if t]


DATE_RX = re.compile(r"(\d{2})\.(\d{2})\.(\d{4})")


def minfin_series(path, lo, hi):
    """Сторінка Мінфіну з цінами нафти: рядки «дата | ціна | зміна | %». → [(YYYY-MM-DD, ціна)], новіші першими."""
    html = get(f"{MINFIN}/{path}").text
    out = []
    for t in tables_of(html):
        for row in t:
            if len(row) < 2:
                continue
            m = DATE_RX.search(row[0])
            p = num(row[1])
            if m and p is not None and lo <= p <= hi:
                out.append((f"{m.group(3)}-{m.group(2)}-{m.group(1)}", p))
    seen, res = set(), []
    for d, p in sorted(out, key=lambda x: x[0], reverse=True):
        if d not in seen:
            seen.add(d)
            res.append((d, p))
    if not res:
        raise ValueError("на сторінці не знайдено таблиці з цінами")
    return res


def series_quote(series, unit, currency):
    """[(дата, ціна)] (новіші першими) → котирування з графіком."""
    (d0, p0) = series[0]
    prev = series[1][1] if len(series) > 1 else None
    chg = round(p0 - prev, 2) if prev else None
    return {"price": p0, "chg": chg, "chg_pct": round(chg / prev * 100, 2) if prev else None,
            "currency": currency, "unit": unit, "date": d0,
            "spark": [p for _, p in reversed(series[:20])]}


# ---------- Yahoo Finance ----------

def yahoo(symbol):
    last_ex = None
    for host in ("query1", "query2"):
        try:
            daily = get(f"https://{host}.finance.yahoo.com/v8/finance/chart/{symbol}",
                        params={"range": "1mo", "interval": "1d"}).json()["chart"]["result"][0]
            intra = get(f"https://{host}.finance.yahoo.com/v8/finance/chart/{symbol}",
                        params={"range": "5d", "interval": "60m"}).json()["chart"]["result"][0]
            meta = daily["meta"]
            closes = [c for c in daily["indicators"]["quote"][0]["close"] if c is not None]
            price = meta.get("regularMarketPrice") or closes[-1]
            # попереднє закриття: остання денна свічка — поточний день, передостання — вчора
            prev = closes[-2] if len(closes) >= 2 else meta.get("chartPreviousClose")
            spark = [round(c, 3) for c in intra["indicators"]["quote"][0]["close"] if c is not None]
            t = meta.get("regularMarketTime")
            return {"price": round(price, 3), "chg": round(price - prev, 3) if prev else None,
                    "chg_pct": round((price - prev) / prev * 100, 2) if prev else None,
                    "time": iso(datetime.fromtimestamp(t, tz=timezone.utc)) if t else None,
                    "spark": spark[-60:]}
        except Exception as ex:
            last_ex = ex
            time.sleep(1)
    raise last_ex


# ---------- АЗС ----------

FUEL = [  # id, назва, як може бути підписано на сторінці
    ("a95p", "А-95 преміум", r"^(а|a)[\s-]*95\s*(\+|преміум|премиум|premium)"),
    ("a95", "А-95", r"^(а|a)[\s-]*95$"),
    ("a92", "А-92", r"^(а|a)[\s-]*92$"),
    ("dp", "Дизпальне", r"^(дп|дт|диз)"),
    ("lpg", "Автогаз", r"^(газ|lpg|автогаз|суг)"),
]
FUEL_RX = [(i, n, re.compile(rx, re.I)) for i, n, rx in FUEL]


def fuel_label(cell):
    c = cell.strip().lower().replace("бензин", "").replace("марки", "").strip()
    for i, n, rx in FUEL_RX:
        if rx.search(c):
            return i, n
    return None


def parse_fuel_avg(html):
    """Сторінка «середні по Україні». Підтримує дві розкладки таблиці:
    рядки = марки пального, або стовпці = марки пального."""
    found = {}
    for t in tables_of(html):
        # (а) марки в першому стовпці
        for row in t:
            lab = fuel_label(row[0]) if row else None
            if not lab:
                continue
            nums = [num(c) for c in row[1:]]
            nums = [x for x in nums if x is not None]
            price = next((x for x in nums if 20 <= x <= 250), None)
            if price is None or lab[0] in found:
                continue
            rest = nums[nums.index(price) + 1:]
            chg = next((x for x in rest if abs(x) < 20), None)
            found[lab[0]] = {"id": lab[0], "name": lab[1], "price": price, "chg": chg}
        if len(found) >= 3:
            return found
        # (б) марки в заголовку, ціни — у рядку нижче
        for hi, row in enumerate(t):
            labs = [fuel_label(c) for c in row]
            if sum(1 for x in labs if x) >= 3:
                for row2 in t[hi + 1:]:
                    vals = [num(c) for c in row2]
                    if sum(1 for v in vals if v and 20 <= v <= 250) >= 3:
                        for lab, v in zip(labs, vals):
                            if lab and v and 20 <= v <= 250:
                                found[lab[0]] = {"id": lab[0], "name": lab[1], "price": v, "chg": None}
                        break
                if len(found) >= 3:
                    return found
    if len(found) < 3:
        raise ValueError("не вдалося розпізнати таблицю середніх цін")
    return found


def fuel():
    html = get(f"{MINFIN}/fuel/").text
    found = parse_fuel_avg(html)
    m = re.search(r"оновлення:\s*(\d{2})\.(\d{2})\.(\d{4})", html)
    d = f"{m.group(3)}-{m.group(2)}-{m.group(1)}" if m else date.today().isoformat()
    items = [found[i] for i, _, _ in FUEL if i in found]
    return {"date": d, "items": items}


# ---------- НБУ ----------

def nbu(code):
    end = date.today() + timedelta(days=1)          # НБУ встановлює курс на завтра вже по обіді
    start = end - timedelta(days=20)
    try:
        rows = get("https://bank.gov.ua/NBU_Exchange/exchange_site",
                   params={"start": start.strftime("%Y%m%d"), "end": end.strftime("%Y%m%d"),
                           "valcode": code.lower(), "sort": "exchangedate", "order": "asc", "json": ""}).json()
        series = [(datetime.strptime(r["exchangedate"], "%d.%m.%Y").date().isoformat(), float(r["rate_per_unit"] if "rate_per_unit" in r else r["rate"]))
                  for r in rows]
    except Exception:
        series = []
        for k in range(12, -2, -1):                 # запасний шлях: по днях
            d = date.today() - timedelta(days=k)
            try:
                r = get("https://bank.gov.ua/NBUStatService/v1/statdirectory/exchange",
                        params={"valcode": code, "date": d.strftime("%Y%m%d"), "json": ""}).json()
                if r:
                    series.append((d.isoformat(), float(r[0]["rate"])))
            except Exception:
                pass
    series = sorted(dict(series).items())
    if not series:
        raise ValueError("НБУ не повернув курс")
    today = date.today().isoformat()
    cur = [s for s in series if s[0] <= today] or series
    d0, r0 = cur[-1]
    prev = cur[-2][1] if len(cur) > 1 else None
    nxt = next(((d, r) for d, r in series if d > today), None)
    return {"rate": round(r0, 4), "date": d0, "chg": round(r0 - prev, 4) if prev else None,
            "tomorrow": {"date": nxt[0], "rate": round(nxt[1], 4)} if nxt else None,
            "spark": [round(r, 4) for _, r in cur[-15:]]}


# ---------- головне ----------

def main():
    old = load(OUT, {})
    hist = load(HIST, {"fuel": {}})
    out = {"updated": iso(now()), "oil": dict(old.get("oil", {})), "gas": dict(old.get("gas", {})),
           "fuel": old.get("fuel", {}), "nbu": dict(old.get("nbu", {}))}

    for key, sym, name, unit, cur, minfin_path in [
        ("brent", "BZ=F", "Brent", "bbl", "USD", "oil/brent/"),
        ("wti", "CL=F", "WTI", "bbl", "USD", "oil/wti/"),
    ]:
        try:
            q = yahoo(sym)
            out["oil"][key] = {**q, "name": name, "unit": unit, "currency": cur, "source": "ICE/NYMEX через Yahoo Finance", "delayed": True}
            ok(name, "Yahoo Finance")
        except Exception as ex:
            try:
                q = series_quote(minfin_series(minfin_path, 10, 300), unit, cur)
                out["oil"][key] = {**q, "name": name, "source": "Мінфін (закриття дня)", "delayed": False}
                ok(name, "Мінфін (Yahoo недоступний)")
            except Exception as ex2:
                fail(name, f"Yahoo: {ex}; Мінфін: {ex2}")

    try:
        q = series_quote(minfin_series("oil/urals/", 10, 300), "bbl", "USD")
        out["oil"]["urals"] = {**q, "name": "Urals", "source": "Мінфін"}
        ok("Urals", "Мінфін")
    except Exception as ex:
        fail("Urals", ex)

    b, u = out["oil"].get("brent"), out["oil"].get("urals")
    if b and u and b.get("price") and u.get("price"):
        out["oil"]["spread"] = {"value": round(u["price"] - b["price"], 2),
                                "note": "Urals за " + u.get("date", "") + " мінус Brent зараз"}

    try:
        q = yahoo("TTF=F")
        out["gas"]["ttf"] = {**q, "name": "TTF", "unit": "MWh", "currency": "EUR", "source": "ICE Endex через Yahoo Finance", "delayed": True}
        ok("TTF", "Yahoo Finance")
    except Exception as ex:
        fail("TTF", ex)

    try:
        f = fuel()
        day = hist["fuel"].setdefault(f["date"], {})
        for it in f["items"]:
            day[it["id"]] = it["price"]
        # зміна до попереднього дня з нашої історії, якщо Мінфін її не дав
        days = sorted(hist["fuel"])
        prev = hist["fuel"][days[-2]] if len(days) > 1 else {}
        for it in f["items"]:
            if it.get("chg") is None and it["id"] in prev:
                it["chg"] = round(it["price"] - prev[it["id"]], 2)
            it["spark"] = [hist["fuel"][d][it["id"]] for d in days[-20:] if it["id"] in hist["fuel"][d]]
        hist["fuel"] = {d: hist["fuel"][d] for d in days[-60:]}
        out["fuel"] = {**f, "source": "Мінфін, дані Консалтингової групи А-95"}
        ok("Ціни на АЗС", f"{len(f['items'])} марок")
    except Exception as ex:
        fail("Ціни на АЗС", ex)

    for code in ("USD", "EUR"):
        try:
            out["nbu"][code.lower()] = nbu(code)
            ok(f"НБУ {code}")
        except Exception as ex:
            fail(f"НБУ {code}", ex)

    out["status"] = STATUS
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(out, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    HIST.write_text(json.dumps(hist, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Ринки: {sum(1 for s in STATUS if s['ok'])}/{len(STATUS)} джерел оновлено")


if __name__ == "__main__":
    main()
