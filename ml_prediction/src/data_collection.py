"""Historical cryptocurrency OHLCV data collection and validation from Binance public API."""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
import requests

logger = logging.getLogger(__name__)

DEFAULT_ENDPOINTS = [
    "https://data-api.binance.vision",
    "https://api1.binance.com",
    "https://api2.binance.com",
    "https://api3.binance.com",
    "https://api.binance.com",
]

INTERVAL_MS = {
    "15m": 15 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "4h": 4 * 60 * 60 * 1000,
    "1d": 24 * 60 * 60 * 1000,
}

RAW_COLUMNS = [
    "open_time",
    "open",
    "high",
    "low",
    "close",
    "volume",
    "close_time",
    "quote_volume",
    "trades_count",
]


def normalize_symbol(symbol: str) -> str:
    """Normalize symbol format such as BTC/USDT -> BTCUSDT."""
    return "".join(ch for ch in symbol.upper() if ch.isalnum())


def relative_display_path(path: Path) -> str:
    """Return a repository-relative path when possible, never a machine-specific absolute path."""
    try:
        return str(Path(path).resolve().relative_to(Path.cwd().resolve()))
    except ValueError:
        return Path(path).name


def _fetch_klines_chunk(
    symbol: str,
    interval: str,
    limit: int,
    endpoints: List[str],
    end_time: Optional[int] = None,
    timeout_sec: int = 10,
    max_retries: int = 3,
) -> Tuple[List[List[Any]], str]:
    """Fetch a single chunk of klines from Binance public endpoints with fallback and retry."""
    params: Dict[str, Any] = {
        "symbol": normalize_symbol(symbol),
        "interval": interval,
        "limit": min(limit, 1000),
    }
    if end_time is not None:
        params["endTime"] = int(end_time)

    errors: List[str] = []
    headers = {"User-Agent": "CryptoPilot-ML-Research/1.0"}

    for attempt in range(max_retries):
        for base_url in endpoints:
            url = f"{base_url}/api/v3/klines"
            try:
                resp = requests.get(url, params=params, headers=headers, timeout=timeout_sec)
                if resp.status_code == 200:
                    payload = resp.json()
                    if isinstance(payload, list):
                        return payload, base_url
                    errors.append(f"{base_url}: unexpected JSON type {type(payload).__name__}")
                elif resp.status_code in (418, 429):
                    retry_after = float(resp.headers.get("Retry-After", 2 * (attempt + 1)))
                    errors.append(f"{base_url}: rate limited HTTP {resp.status_code}")
                    time.sleep(min(retry_after, 10.0))
                else:
                    errors.append(f"{base_url}: HTTP {resp.status_code}")
            except requests.RequestException as exc:
                errors.append(f"{base_url}: {exc}")

        time.sleep(0.5 * (2**attempt))

    raise RuntimeError(f"All Binance endpoints failed for {symbol}: {' | '.join(errors)}")


def clean_and_validate_ohlcv(
    df: pd.DataFrame,
    interval: str = "1h",
    now_ms: Optional[int] = None,
    fill_missing_bars: bool = True,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """
    Clean raw OHLCV data deterministically:
    1. Convert numeric columns and drop non-finite rows.
    2. Exclude incomplete/future candles where close_time >= now_ms.
    3. Sort chronologically and remove duplicate open_time entries.
    4. Validate OHLC price invariants (low <= open, close <= high, low > 0, volume >= 0).
    5. Detect and optionally fill missing interval timestamps without lookahead leakage.
    """
    if df.empty:
        raise ValueError("Cannot clean an empty OHLCV DataFrame.")

    interval_ms = INTERVAL_MS.get(interval)
    if interval_ms is None:
        raise ValueError(f"Unsupported interval: {interval}")

    work = df.copy()
    numeric_cols = [
        "open_time",
        "open",
        "high",
        "low",
        "close",
        "volume",
        "close_time",
        "quote_volume",
        "trades_count",
    ]
    for col in numeric_cols:
        if col in work.columns:
            work[col] = pd.to_numeric(work[col], errors="coerce")

    required_cols = ["open_time", "open", "high", "low", "close", "volume"]
    initial_rows = len(work)
    work = work.dropna(subset=required_cols)
    work = work[np.isfinite(work[["open", "high", "low", "close", "volume"]]).all(axis=1)]
    invalid_numeric_dropped = initial_rows - len(work)

    work["open_time"] = work["open_time"].astype("int64")
    if "close_time" not in work.columns or work["close_time"].isna().any():
        work["close_time"] = work["open_time"] + interval_ms - 1
    else:
        work["close_time"] = work["close_time"].astype("int64")

    # Drop incomplete or future candles (must be strictly closed before now_ms)
    current_ms = now_ms if now_ms is not None else int(time.time() * 1000)
    before_closed = len(work)
    work = work[work["close_time"] < current_ms]
    incomplete_dropped = before_closed - len(work)

    # Sort chronologically and deduplicate
    work = work.sort_values("open_time", kind="mergesort")
    before_dedup = len(work)
    work = work.drop_duplicates(subset=["open_time"], keep="last").reset_index(drop=True)
    duplicates_removed = before_dedup - len(work)

    # Enforce OHLC invariants
    valid_ohlc = (
        (work["low"] > 0)
        & (work["open"] > 0)
        & (work["high"] > 0)
        & (work["close"] > 0)
        & (work["volume"] >= 0)
        & (work["low"] <= work["open"])
        & (work["low"] <= work["close"])
        & (work["high"] >= work["open"])
        & (work["high"] >= work["close"])
        & (work["low"] <= work["high"])
    )
    anomalies_dropped = int((~valid_ohlc).sum())
    work = work[valid_ohlc].reset_index(drop=True)

    if work.empty:
        raise ValueError("No valid closed OHLCV observations remained after validation.")

    # Detect gaps and fill missing hourly timestamps using previous known close (causal)
    diffs = work["open_time"].diff()
    gap_mask = diffs > interval_ms
    missing_bars_detected = int(((diffs[gap_mask] // interval_ms) - 1).sum()) if gap_mask.any() else 0
    missing_bars_filled = 0

    if fill_missing_bars and missing_bars_detected > 0:
        expected_times = np.arange(
            work["open_time"].iloc[0],
            work["open_time"].iloc[-1] + interval_ms,
            interval_ms,
            dtype=np.int64,
        )
        work = work.set_index("open_time").reindex(expected_times)
        missing_mask = work["close"].isna()
        missing_bars_filled = int(missing_mask.sum())

        # Forward-fill previous close only (strictly causal, zero future info)
        work["close"] = work["close"].ffill()
        for price_col in ("open", "high", "low"):
            work.loc[missing_mask, price_col] = work.loc[missing_mask, "close"]
        work.loc[missing_mask, "volume"] = 0.0
        if "quote_volume" in work.columns:
            work.loc[missing_mask, "quote_volume"] = 0.0
        if "trades_count" in work.columns:
            work.loc[missing_mask, "trades_count"] = 0
        work["close_time"] = work.index + interval_ms - 1
        work["is_imputed"] = missing_mask.astype(int)
        work = work.reset_index().rename(columns={"index": "open_time"})
    else:
        work["is_imputed"] = 0

    work["timestamp_utc"] = pd.to_datetime(work["open_time"], unit="ms", utc=True).dt.strftime(
        "%Y-%m-%dT%H:%M:%SZ"
    )

    audit = {
        "initial_rows": int(initial_rows),
        "invalid_numeric_dropped": int(invalid_numeric_dropped),
        "incomplete_candles_dropped": int(incomplete_dropped),
        "duplicates_removed": int(duplicates_removed),
        "ohlc_anomalies_dropped": int(anomalies_dropped),
        "missing_bars_detected": int(missing_bars_detected),
        "missing_bars_filled": int(missing_bars_filled),
        "final_observations": int(len(work)),
        "first_open_time_ms": int(work["open_time"].iloc[0]),
        "last_open_time_ms": int(work["open_time"].iloc[-1]),
        "start_date_utc": str(work["timestamp_utc"].iloc[0]),
        "end_date_utc": str(work["timestamp_utc"].iloc[-1]),
    }
    return work, audit


def is_local_cache_valid(
    raw_csv_path: Path,
    meta_path: Path,
    min_bars: int,
    max_age_hours: float = 24.0,
) -> bool:
    """Check whether cached local CSV and metadata exist, are fresh, and meet min_bars."""
    if not raw_csv_path.exists() or not meta_path.exists():
        return False
    try:
        meta = json.loads(meta_path.read_text(encoding="utf-8"))
        if int(meta.get("final_observations", 0)) < min_bars:
            return False
        collected_at = meta.get("collection_date_utc")
        if not collected_at:
            return False
        collected_dt = datetime.fromisoformat(collected_at.replace("Z", "+00:00"))
        age_hours = (datetime.now(timezone.utc) - collected_dt).total_seconds() / 3600.0
        if age_hours > max_age_hours:
            return False
        df = pd.read_csv(raw_csv_path, nrows=5)
        return all(col in df.columns for col in ["open_time", "open", "high", "low", "close", "volume"])
    except Exception:
        return False


def collect_binance_ohlcv(
    symbol: str,
    interval: str = "1h",
    target_bars: int = 9000,
    raw_dir: Path = Path("ml_prediction/data/raw"),
    endpoints: Optional[List[str]] = None,
    request_timeout_sec: int = 10,
    rate_limit_delay_sec: float = 0.12,
    max_retries: int = 3,
    cache_max_age_hours: float = 24.0,
    force: bool = False,
) -> Tuple[pd.DataFrame, Dict[str, Any]]:
    """
    Collect historical closed OHLCV bars from Binance public REST API (or valid local cache).
    Saves raw CSV and collection metadata JSON.
    """
    sym = normalize_symbol(symbol)
    raw_dir.mkdir(parents=True, exist_ok=True)
    raw_csv_path = raw_dir / f"{sym}_{interval}.csv"
    meta_path = raw_dir / f"{sym}_{interval}_meta.json"

    if not force and is_local_cache_valid(
        raw_csv_path, meta_path, min_bars=int(target_bars * 0.95), max_age_hours=cache_max_age_hours
    ):
        logger.info("Using cached raw data for %s (%s) from %s", sym, interval, raw_csv_path)
        df_cached = pd.read_csv(raw_csv_path)
        meta_cached = json.loads(meta_path.read_text(encoding="utf-8"))
        meta_cached["loaded_from_cache"] = True
        return df_cached, meta_cached

    endpoint_pool = endpoints or DEFAULT_ENDPOINTS
    interval_ms = INTERVAL_MS[interval]
    now_ms = int(time.time() * 1000)

    all_rows: List[List[Any]] = []
    # Start slightly before now_ms so we paginate cleanly backwards
    current_end_time: Optional[int] = now_ms
    used_endpoint = ""

    # Fetch slightly more than target_bars to account for incomplete bar removal
    desired_raw = target_bars + 10
    while len(all_rows) < desired_raw:
        chunk_limit = min(1000, desired_raw - len(all_rows))
        chunk, used_endpoint = _fetch_klines_chunk(
            symbol=sym,
            interval=interval,
            limit=chunk_limit,
            endpoints=endpoint_pool,
            end_time=current_end_time,
            timeout_sec=request_timeout_sec,
            max_retries=max_retries,
        )
        if not chunk:
            break

        all_rows = chunk + all_rows
        earliest_open = int(chunk[0][0])
        current_end_time = earliest_open - 1

        if len(chunk) < chunk_limit:
            break
        time.sleep(rate_limit_delay_sec)

    raw_df = pd.DataFrame(
        [
            {
                "open_time": row[0],
                "open": row[1],
                "high": row[2],
                "low": row[3],
                "close": row[4],
                "volume": row[5],
                "close_time": row[6],
                "quote_volume": row[7],
                "trades_count": row[8],
            }
            for row in all_rows
        ],
        columns=RAW_COLUMNS,
    )

    cleaned_df, audit = clean_and_validate_ohlcv(raw_df, interval=interval, now_ms=now_ms, fill_missing_bars=True)
    if len(cleaned_df) > target_bars:
        cleaned_df = cleaned_df.iloc[-target_bars:].reset_index(drop=True)
        audit["final_observations"] = int(len(cleaned_df))
        audit["first_open_time_ms"] = int(cleaned_df["open_time"].iloc[0])
        audit["last_open_time_ms"] = int(cleaned_df["open_time"].iloc[-1])
        audit["start_date_utc"] = str(cleaned_df["timestamp_utc"].iloc[0])
        audit["end_date_utc"] = str(cleaned_df["timestamp_utc"].iloc[-1])

    cleaned_df.to_csv(raw_csv_path, index=False)

    metadata = {
        "symbol": sym,
        "interval": interval,
        "source": f"Binance Public Spot API ({used_endpoint})",
        "collection_date_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "raw_file": relative_display_path(raw_csv_path),
        "loaded_from_cache": False,
        **audit,
    }
    meta_path.write_text(json.dumps(metadata, indent=2), encoding="utf-8")
    return cleaned_df, metadata
