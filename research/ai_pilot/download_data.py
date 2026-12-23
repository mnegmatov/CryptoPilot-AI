#!/usr/bin/env python3
"""Download real public Binance Spot & Futures OHLCV + Funding Rate history.

Strictly public endpoints, zero API keys, zero synthetic data.
"""
from __future__ import annotations

import concurrent.futures
import csv
import datetime as dt
import hashlib
import json
import pathlib
import time
from typing import Any, Dict, List, Optional, Tuple

import requests

ROOT = pathlib.Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data" / "historical"
DATA_DIR.mkdir(parents=True, exist_ok=True)

SPOT_BASE = "https://data-api.binance.vision"
SPOT_FALLBACKS = [SPOT_BASE, "https://api1.binance.com", "https://api2.binance.com", "https://api3.binance.com"]
FUTURES_BASE = "https://fapi.binance.com"

ASSETS = [
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT",
    "AVAXUSDT", "LINKUSDT", "DOGEUSDT", "LTCUSDT", "DOTUSDT", "NEARUSDT", "SUIUSDT",
]

INTERVAL_MS = {
    "15m": 15 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "4h": 4 * 60 * 60 * 1000,
    "1d": 24 * 60 * 60 * 1000,
}

NOW_MS = int(dt.datetime(2026, 12, 23, 0, 0, 0, tzinfo=dt.timezone.utc).timestamp() * 1000)


def iso_ms(date_str: str) -> int:
    return int(dt.datetime.fromisoformat(date_str + "T00:00:00+00:00").timestamp() * 1000)


def make_session() -> requests.Session:
    s = requests.Session()
    s.headers.update({"User-Agent": "CryptoPilot-Research/2.0"})
    return s


def get_json(session: requests.Session, urls: List[str], params: Dict[str, Any], retries: int = 3) -> Any:
    last_err: Optional[Exception] = None
    for attempt in range(retries):
        for base in urls:
            try:
                resp = session.get(base, params=params, timeout=20)
                if resp.status_code == 429:
                    time.sleep(2.0 * (attempt + 1))
                    continue
                if resp.status_code == 400:
                    return []
                resp.raise_for_status()
                return resp.json()
            except Exception as exc:
                last_err = exc
                time.sleep(0.3)
    if last_err:
        raise last_err
    return []


def download_klines(
    symbol: str,
    interval: str,
    start_ms: int,
    end_ms: int,
    market: str = "spot",
) -> List[List[Any]]:
    session = make_session()
    step = INTERVAL_MS[interval]
    if market == "spot":
        urls = [f"{b}/api/v3/klines" for b in SPOT_FALLBACKS]
        limit = 1000
    else:
        urls = [f"{FUTURES_BASE}/fapi/v1/klines"]
        limit = 1500

    rows: List[List[Any]] = []
    seen = set()
    cursor = start_ms
    while cursor < end_ms:
        params = {"symbol": symbol, "interval": interval, "startTime": cursor, "endTime": end_ms, "limit": limit}
        data = get_json(session, urls, params)
        if not isinstance(data, list) or not data:
            break
        for r in data:
            ts = int(r[0])
            if ts >= end_ms:
                break
            if ts not in seen:
                seen.add(ts)
                rows.append([ts, r[1], r[2], r[3], r[4], r[5], r[7]])  # ts, o, h, l, c, vol, quoteVol
        last_ts = int(data[-1][0])
        if last_ts < cursor:
            break
        cursor = last_ts + step
        if len(data) < limit:
            break
        time.sleep(0.03)
    rows.sort(key=lambda x: x[0])
    return rows


def download_funding(symbol: str, start_ms: int, end_ms: int) -> List[List[Any]]:
    session = make_session()
    urls = [f"{FUTURES_BASE}/fapi/v1/fundingRate"]
    rows: List[List[Any]] = []
    seen = set()
    cursor = start_ms
    while cursor < end_ms:
        params = {"symbol": symbol, "startTime": cursor, "endTime": end_ms, "limit": 1000}
        try:
            data = get_json(session, urls, params)
        except Exception:
            break
        if not isinstance(data, list) or not data:
            break
        for r in data:
            ts = int(r["fundingTime"])
            if ts not in seen:
                seen.add(ts)
                rows.append([ts, r["fundingRate"], r.get("markPrice", "")])
        last_ts = int(data[-1]["fundingTime"])
        if last_ts <= cursor:
            break
        cursor = last_ts + 1
        if len(data) < 1000:
            break
        time.sleep(0.04)
    rows.sort(key=lambda x: x[0])
    return rows


def write_csv(path: pathlib.Path, header: List[str], rows: List[List[Any]]) -> str:
    with path.open("w", newline="", encoding="utf-8") as f:
        w = csv.writer(f)
        w.writerow(header)
        w.writerows(rows)
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def fetch_job(job: Tuple[str, str, str, int]) -> Dict[str, Any]:
    kind, symbol, interval, start_ms = job
    try:
        if kind == "spot":
            out = DATA_DIR / f"{symbol}_{interval}_spot.csv"
            rows = download_klines(symbol, interval, start_ms, NOW_MS, market="spot")
            if not rows:
                return {"job": f"{kind}:{symbol}:{interval}", "ok": False, "rows": 0}
            sha = write_csv(out, ["timestamp", "open", "high", "low", "close", "volume", "quote_volume"], rows)
            # Also write legacy 6-column 2021-present files for existing Vitest research tests
            if interval == "4h" and symbol in {"BTCUSDT", "ETHUSDT", "SOLUSDT"}:
                start_2021 = iso_ms("2021-01-01")
                legacy_rows = [r[:6] for r in rows if r[0] >= start_2021]
                write_csv(
                    DATA_DIR / f"{symbol}_4h_2021_present.csv",
                    ["timestamp", "open", "high", "low", "close", "volume"],
                    legacy_rows,
                )
            return {"job": f"{kind}:{symbol}:{interval}", "ok": True, "rows": len(rows), "file": out.name, "sha256": sha}
        elif kind == "futures":
            out = DATA_DIR / f"{symbol}_{interval}_perp.csv"
            rows = download_klines(symbol, interval, start_ms, NOW_MS, market="futures")
            if not rows:
                return {"job": f"{kind}:{symbol}:{interval}", "ok": False, "rows": 0}
            sha = write_csv(out, ["timestamp", "open", "high", "low", "close", "volume", "quote_volume"], rows)
            return {"job": f"{kind}:{symbol}:{interval}", "ok": True, "rows": len(rows), "file": out.name, "sha256": sha}
        else:
            out = DATA_DIR / f"{symbol}_funding.csv"
            rows = download_funding(symbol, start_ms, NOW_MS)
            if not rows:
                return {"job": f"{kind}:{symbol}:8h", "ok": False, "rows": 0}
            sha = write_csv(out, ["timestamp", "funding_rate", "mark_price"], rows)
            return {"job": f"{kind}:{symbol}:8h", "ok": True, "rows": len(rows), "file": out.name, "sha256": sha}
    except Exception as exc:
        return {"job": f"{kind}:{symbol}:{interval}", "ok": False, "error": str(exc)}


def main() -> None:
    jobs: List[Tuple[str, str, str, int]] = []
    start_2018 = iso_ms("2018-01-01")
    start_2020 = iso_ms("2020-01-01")
    start_2021 = iso_ms("2021-01-01")
    start_15m = iso_ms("2024-07-01")

    for sym in ASSETS:
        jobs.append(("spot", sym, "4h", start_2018))
        jobs.append(("spot", sym, "1d", start_2018))
        jobs.append(("spot", sym, "1h", start_2020 if sym in {"BTCUSDT", "ETHUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT", "LTCUSDT"} else start_2021))
        jobs.append(("futures", sym, "4h", start_2020))
        jobs.append(("funding", sym, "8h", start_2020))
    for sym in ["BTCUSDT", "ETHUSDT", "SOLUSDT"]:
        jobs.append(("spot", sym, "15m", start_15m))

    print(f"Starting {len(jobs)} real public Binance download jobs...", flush=True)
    t0 = time.time()
    results = []
    with concurrent.futures.ThreadPoolExecutor(max_workers=6) as pool:
        for res in pool.map(fetch_job, jobs):
            results.append(res)
            status = "OK" if res.get("ok") else f"FAIL({res.get('error', 'empty')})"
            print(f"  [{status}] {res['job']} -> {res.get('rows', 0)} rows", flush=True)

    summary_path = DATA_DIR / "download_summary.json"
    summary_path.write_text(
        json.dumps({"downloadedAt": dt.datetime.now(dt.timezone.utc).isoformat(), "elapsedSec": round(time.time() - t0, 2), "results": results}, indent=2),
        encoding="utf-8",
    )
    ok_count = sum(1 for r in results if r.get("ok"))
    print(f"Done in {time.time()-t0:.1f}s: {ok_count}/{len(results)} succeeded.")


if __name__ == "__main__":
    main()
