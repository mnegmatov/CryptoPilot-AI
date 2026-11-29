"""Causal feature engineering for hourly cryptocurrency price prediction."""

from __future__ import annotations

from typing import Dict, List, Tuple

import numpy as np
import pandas as pd


def compute_rsi(series: pd.Series, period: int = 14) -> pd.Series:
    """Compute Wilder's Relative Strength Index (RSI) strictly causally."""
    delta = series.diff()
    gain = delta.clip(lower=0.0)
    loss = (-delta).clip(lower=0.0)
    avg_gain = gain.ewm(alpha=1.0 / period, min_periods=period, adjust=False).mean()
    avg_loss = loss.ewm(alpha=1.0 / period, min_periods=period, adjust=False).mean()
    rs = avg_gain / avg_loss.replace(0.0, np.nan)
    rsi = 100.0 - (100.0 / (1.0 + rs))
    # When avg_loss is 0 and avg_gain > 0, RSI is 100; when both are 0, RSI is 50
    rsi = rsi.where(avg_loss > 0, np.where(avg_gain > 0, 100.0, 50.0))
    rsi.iloc[:period] = np.nan
    return rsi


def compute_atr(df: pd.DataFrame, period: int = 14) -> pd.Series:
    """Compute Average True Range (ATR) strictly causally."""
    prev_close = df["close"].shift(1)
    tr1 = df["high"] - df["low"]
    tr2 = (df["high"] - prev_close).abs()
    tr3 = (df["low"] - prev_close).abs()
    true_range = pd.concat([tr1, tr2, tr3], axis=1).max(axis=1)
    atr = true_range.ewm(alpha=1.0 / period, min_periods=period, adjust=False).mean()
    atr.iloc[: period - 1] = np.nan
    return atr


def compute_macd(
    series: pd.Series, fast: int = 12, slow: int = 26, signal: int = 9
) -> Tuple[pd.Series, pd.Series, pd.Series]:
    """Compute MACD line, signal line, and histogram strictly causally."""
    ema_fast = series.ewm(span=fast, min_periods=fast, adjust=False).mean()
    ema_slow = series.ewm(span=slow, min_periods=slow, adjust=False).mean()
    macd_line = ema_fast - ema_slow
    signal_line = macd_line.ewm(span=signal, min_periods=signal, adjust=False).mean()
    hist = macd_line - signal_line
    return macd_line, signal_line, hist


FEATURE_SETS: Dict[str, List[str]] = {
    "lags_only": [
        "close",
        "close_lag_1",
        "close_lag_2",
        "close_lag_3",
        "close_lag_6",
        "close_lag_12",
        "close_lag_24",
    ],
    "ohlcv_technical": [
        "open",
        "high",
        "low",
        "close",
        "volume",
        "return_1h",
        "log_return_1h",
        "sma_7",
        "sma_24",
        "ema_12",
        "ema_26",
        "rsi_14",
        "macd",
        "macd_signal",
        "macd_hist",
        "atr_14",
        "rolling_vol_24",
    ],
    "full": [
        "open",
        "high",
        "low",
        "close",
        "volume",
        "return_1h",
        "log_return_1h",
        "return_3h",
        "return_6h",
        "return_12h",
        "return_24h",
        "sma_7",
        "sma_24",
        "ema_12",
        "ema_26",
        "close_to_sma_24",
        "ema_12_26_diff",
        "rsi_14",
        "macd",
        "macd_signal",
        "macd_hist",
        "atr_14",
        "atr_pct_14",
        "rolling_vol_12",
        "rolling_vol_24",
        "hl_range_pct",
        "oc_return",
        "volume_ratio_24",
        "hour_sin",
        "hour_cos",
        "close_lag_1",
        "close_lag_2",
        "close_lag_3",
        "close_lag_6",
        "close_lag_12",
        "close_lag_24",
        "return_lag_1",
        "return_lag_2",
        "return_lag_3",
    ],
}


def build_features_for_lag_window(lag_window: int, base_set: str = "full") -> List[str]:
    """Return feature list dynamically filtered to respect a maximum lag window."""
    base_cols = list(FEATURE_SETS[base_set])
    filtered: List[str] = []
    for col in base_cols:
        if col.startswith("close_lag_"):
            lag = int(col.split("_")[-1])
            if lag <= lag_window:
                filtered.append(col)
        else:
            filtered.append(col)
    return filtered


def engineer_features(df: pd.DataFrame, include_target: bool = True) -> pd.DataFrame:
    """
    Create strictly causal features from cleaned OHLCV DataFrame.
    Every feature at row t depends ONLY on candles <= t.
    Target at row t is close[t+1] (and log_return[t+1] for stationary training).
    """
    required = ["open_time", "open", "high", "low", "close", "volume"]
    missing = [c for c in required if c not in df.columns]
    if missing:
        raise ValueError(f"Missing required OHLCV columns: {missing}")

    feat = df.copy().sort_values("open_time", kind="mergesort").reset_index(drop=True)

    close = feat["close"].astype(float)
    open_p = feat["open"].astype(float)
    high = feat["high"].astype(float)
    low = feat["low"].astype(float)
    volume = feat["volume"].astype(float)

    # Returns & log returns
    feat["return_1h"] = close.pct_change(1)
    feat["log_return_1h"] = np.log(close / close.shift(1))
    feat["return_3h"] = close.pct_change(3)
    feat["return_6h"] = close.pct_change(6)
    feat["return_12h"] = close.pct_change(12)
    feat["return_24h"] = close.pct_change(24)

    # Moving averages & trend spread
    feat["sma_7"] = close.rolling(window=7, min_periods=7).mean()
    feat["sma_24"] = close.rolling(window=24, min_periods=24).mean()
    feat["ema_12"] = close.ewm(span=12, min_periods=12, adjust=False).mean()
    feat["ema_26"] = close.ewm(span=26, min_periods=26, adjust=False).mean()
    feat["close_to_sma_24"] = (close - feat["sma_24"]) / feat["sma_24"]
    feat["ema_12_26_diff"] = (feat["ema_12"] - feat["ema_26"]) / close

    # Oscillators & Volatility
    feat["rsi_14"] = compute_rsi(close, period=14)
    macd_line, macd_signal, macd_hist = compute_macd(close, fast=12, slow=26, signal=9)
    feat["macd"] = macd_line / close
    feat["macd_signal"] = macd_signal / close
    feat["macd_hist"] = macd_hist / close

    atr_14 = compute_atr(feat, period=14)
    feat["atr_14"] = atr_14
    feat["atr_pct_14"] = atr_14 / close

    feat["rolling_vol_12"] = feat["log_return_1h"].rolling(window=12, min_periods=12).std()
    feat["rolling_vol_24"] = feat["log_return_1h"].rolling(window=24, min_periods=24).std()

    # Intraday candlestick & volume structure
    feat["hl_range_pct"] = (high - low) / close
    feat["oc_return"] = (close - open_p) / open_p
    vol_sma_24 = volume.rolling(window=24, min_periods=24).mean()
    feat["volume_ratio_24"] = np.where(vol_sma_24 > 0, volume / vol_sma_24, 1.0)

    # Cyclical UTC hour encoding
    utc_dt = pd.to_datetime(feat["open_time"], unit="ms", utc=True)
    hour_float = utc_dt.dt.hour + utc_dt.dt.minute / 60.0
    feat["hour_sin"] = np.sin(2.0 * np.pi * hour_float / 24.0)
    feat["hour_cos"] = np.cos(2.0 * np.pi * hour_float / 24.0)

    # Lagged closing prices and lagged returns
    for lag in (1, 2, 3, 6, 12, 24):
        feat[f"close_lag_{lag}"] = close.shift(lag)
    for lag in (1, 2, 3):
        feat[f"return_lag_{lag}"] = feat["log_return_1h"].shift(lag)

    if include_target:
        feat["target_close"] = close.shift(-1)
        feat["target_log_return"] = np.log(feat["target_close"] / close)
        feat = feat.dropna(subset=FEATURE_SETS["full"] + ["target_close", "target_log_return"]).reset_index(
            drop=True
        )
    else:
        feat = feat.dropna(subset=FEATURE_SETS["full"]).reset_index(drop=True)

    return feat
