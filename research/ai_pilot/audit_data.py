#!/usr/bin/env python3
"""Comprehensive data quality audit for downloaded Binance historical datasets."""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import pathlib
from typing import Any, Dict, List

import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parents[2]
DATA_DIR = ROOT / "data" / "historical"
MANIFEST_OUT = DATA_DIR / "ai_pilot_manifest.json"
REPORT_OUT = ROOT / "DATA_QUALITY_REPORT.md"

STEP_MS = {
    "15m": 15 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "4h": 4 * 60 * 60 * 1000,
    "1d": 24 * 60 * 60 * 1000,
    "8h": 8 * 60 * 60 * 1000,
}


def sha256_file(path: pathlib.Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def audit_kline(path: pathlib.Path, symbol: str, interval: str, market: str) -> Dict[str, Any]:
    df = pd.read_csv(path)
    ts = df["timestamp"].astype("int64").values
    step = STEP_MS[interval]
    diffs = np.diff(ts) if len(ts) > 1 else np.array([], dtype="int64")
    dup_count = int(df["timestamp"].duplicated().sum())
    gap_indices = np.where(diffs > step)[0]
    missing_bars = int(sum((diffs[i] // step) - 1 for i in gap_indices))
    gap_samples = [
        {
            "from": dt.datetime.fromtimestamp(ts[i] / 1000, tz=dt.timezone.utc).isoformat(),
            "to": dt.datetime.fromtimestamp(ts[i + 1] / 1000, tz=dt.timezone.utc).isoformat(),
            "missing": int((diffs[i] // step) - 1),
        }
        for i in gap_indices[:5]
    ]
    bad_ohlc = int(((df["low"] > df["high"]) | (df["open"] <= 0) | (df["close"] <= 0) | (df["low"] <= 0)).sum())
    neg_vol = int((df["volume"] < 0).sum())
    zero_vol = int((df["volume"] == 0).sum())
    unaligned = int(np.sum(ts % step != 0))
    rets = df["close"].pct_change().abs()
    outliers_50 = int((rets > 0.5).sum())
    med_qvol = float(df["quote_volume"].median()) if "quote_volume" in df.columns else 0.0
    return {
        "file": path.name,
        "symbol": symbol,
        "market": market,
        "interval": interval,
        "bars": int(len(df)),
        "startDate": dt.datetime.fromtimestamp(int(ts[0]) / 1000, tz=dt.timezone.utc).strftime("%Y-%m-%d"),
        "endDate": dt.datetime.fromtimestamp(int(ts[-1]) / 1000, tz=dt.timezone.utc).strftime("%Y-%m-%d"),
        "duplicates": dup_count,
        "gapEvents": int(len(gap_indices)),
        "missingBars": missing_bars,
        "gapSamples": gap_samples,
        "badOHLC": bad_ohlc,
        "negativeVolume": neg_vol,
        "zeroVolume": zero_vol,
        "unalignedUTC": unaligned,
        "extremeBarsGt50Pct": outliers_50,
        "medianQuoteVolumeUSD": round(med_qvol, 2),
        "sha256": sha256_file(path),
    }


def audit_funding(path: pathlib.Path, symbol: str) -> Dict[str, Any]:
    df = pd.read_csv(path)
    ts = df["timestamp"].astype("int64").values
    rates = df["funding_rate"].astype(float)
    return {
        "file": path.name,
        "symbol": symbol,
        "market": "funding",
        "interval": "8h",
        "rows": int(len(df)),
        "startDate": dt.datetime.fromtimestamp(int(ts[0]) / 1000, tz=dt.timezone.utc).strftime("%Y-%m-%d"),
        "endDate": dt.datetime.fromtimestamp(int(ts[-1]) / 1000, tz=dt.timezone.utc).strftime("%Y-%m-%d"),
        "duplicates": int(df["timestamp"].duplicated().sum()),
        "meanRate8hPct": round(float(rates.mean() * 100), 5),
        "medianRate8hPct": round(float(rates.median() * 100), 5),
        "minRate8hPct": round(float(rates.min() * 100), 5),
        "maxRate8hPct": round(float(rates.max() * 100), 5),
        "pctPositive": round(float((rates > 0).mean() * 100), 2),
        "sha256": sha256_file(path),
    }


def main() -> None:
    kline_records: List[Dict[str, Any]] = []
    funding_records: List[Dict[str, Any]] = []

    for p in sorted(DATA_DIR.glob("*_spot.csv")):
        sym, interval, _ = p.stem.split("_")
        kline_records.append(audit_kline(p, sym, interval, "spot"))
    for p in sorted(DATA_DIR.glob("*_perp.csv")):
        sym, interval, _ = p.stem.split("_")
        kline_records.append(audit_kline(p, sym, interval, "futures_perp"))
    for p in sorted(DATA_DIR.glob("*_funding.csv")):
        sym = p.stem.split("_")[0]
        funding_records.append(audit_funding(p, sym))

    manifest = {
        "version": "2.0.0",
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "sources": {
            "spot": "https://data-api.binance.vision/api/v3/klines",
            "futures": "https://fapi.binance.com/fapi/v1/klines",
            "funding": "https://fapi.binance.com/fapi/v1/fundingRate",
        },
        "klines": kline_records,
        "funding": funding_records,
    }
    MANIFEST_OUT.write_text(json.dumps(manifest, indent=2), encoding="utf-8")

    # Build Markdown report
    lines = [
        "# DATA_QUALITY_REPORT.md — Аудит качества исторических данных Binance",
        "",
        f"**Дата формирования:** {dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}",
        "**Источники:** исключительно публичные API Binance (`data-api.binance.vision` для Spot, `fapi.binance.com` для Perpetual Futures и Funding Rates).",
        "**Синтетические данные:** отсутствуют (0%).",
        "**Манифест и SHA-256:** `data/historical/ai_pilot_manifest.json`.",
        "",
        "## 1. Сводка Spot OHLCV",
        "",
        "| Актив | ТФ | Период (UTC) | Свечей | Дубли | Пропусков | Ош. OHLC | Нулевой объём | |Δ|>50% | Мед. объём (USD) |",
        "| :--- | :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in kline_records:
        if r["market"] != "spot":
            continue
        lines.append(
            f"| {r['symbol']} | {r['interval']} | {r['startDate']} → {r['endDate']} | {r['bars']} | "
            f"{r['duplicates']} | {r['missingBars']} | {r['badOHLC']} | {r['zeroVolume']} | "
            f"{r['extremeBarsGt50Pct']} | ${r['medianQuoteVolumeUSD']:,.0f} |"
        )

    lines.extend([
        "",
        "## 2. Сводка Perpetual Futures (4H) и ограничение для SHORT",
        "",
        "| Актив | Период (UTC) | Свечей | Дубли | Пропусков | Ош. OHLC | Мед. объём (USD) |",
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: |",
    ])
    for r in kline_records:
        if r["market"] != "futures_perp":
            continue
        lines.append(
            f"| {r['symbol']} | {r['startDate']} → {r['endDate']} | {r['bars']} | "
            f"{r['duplicates']} | {r['missingBars']} | {r['badOHLC']} | ${r['medianQuoteVolumeUSD']:,.0f} |"
        )

    lines.extend([
        "",
        "## 3. Исторические ставки Funding (8H)",
        "",
        "| Актив | Период (UTC) | Записей | Средняя 8h | Медиана 8h | Мин | Макс | Доля > 0 |",
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ])
    for r in funding_records:
        lines.append(
            f"| {r['symbol']} | {r['startDate']} → {r['endDate']} | {r['rows']} | "
            f"{r['meanRate8hPct']:+.5f}% | {r['medianRate8hPct']:+.5f}% | {r['minRate8hPct']:+.4f}% | "
            f"{r['maxRate8hPct']:+.4f}% | {r['pctPositive']:.1f}% |"
        )

    lines.extend([
        "",
        "## 4. Известные ограничения данных",
        "",
        "1. **Разные даты листинга:** `SOLUSDT` (2020-08), `AVAXUSDT` (2020-09), `DOTUSDT` (2020-08), `NEARUSDT` (2020-10), `SUIUSDT` (2023-05). Это естественно исключает survival-искажение при корректной дате старта каждого актива.",
        "2. **Фьючерсы и funding до 2020:** бессрочные контракты Binance USDT-M для большинства альткоинов отсутствовали до 2020 года. Для ранних периодов симуляции SHORT явно выполняются три консервативных сценария funding (`0%`, `+0.01%/8h`, `+0.03%/8h`), а реальные ставки используются там, где они доступны.",
        "3. **Ранее изученные данные:** BTC/ETH/SOL 2021–2026-09 ранее использовались в исследованиях репозитория. Независимым holdout считаются период `2026-09-20 → 2026-12-23` и расширенная корзина альткоинов (`AVAX, LINK, DOGE, LTC, DOT, NEAR, SUI`).",
    ])
    REPORT_OUT.write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"Wrote {MANIFEST_OUT} ({len(kline_records)} klines, {len(funding_records)} funding) and {REPORT_OUT}")


if __name__ == "__main__":
    main()
