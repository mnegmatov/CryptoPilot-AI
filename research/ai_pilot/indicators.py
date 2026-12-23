"""Strictly causal technical indicators & feature engineering matching src/core/quant/indicators.ts."""
from __future__ import annotations

import numpy as np
import pandas as pd


def ema(series: np.ndarray, period: int) -> np.ndarray:
    n = len(series)
    out = np.full(n, np.nan, dtype=np.float64)
    if n < period:
        return out
    mult = 2.0 / (period + 1.0)
    out[period - 1] = np.mean(series[:period])
    for i in range(period, n):
        out[i] = (series[i] - out[i - 1]) * mult + out[i - 1]
    return out


def sma(series: np.ndarray, period: int) -> np.ndarray:
    return pd.Series(series).rolling(period, min_periods=period).mean().to_numpy(dtype=np.float64)


def rsi_wilder(closes: np.ndarray, period: int = 14) -> np.ndarray:
    n = len(closes)
    out = np.full(n, np.nan, dtype=np.float64)
    if n <= period:
        return np.full(n, 50.0, dtype=np.float64)
    diff = np.diff(closes)
    gains = np.where(diff >= 0.0, diff, 0.0)
    losses = np.where(diff < 0.0, -diff, 0.0)
    avg_gain = np.mean(gains[:period])
    avg_loss = np.mean(losses[:period])
    out[period] = 50.0 if (avg_loss == 0.0 and avg_gain == 0.0) else (100.0 if avg_loss == 0.0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss))
    for i in range(period, len(diff)):
        avg_gain = (avg_gain * (period - 1) + gains[i]) / period
        avg_loss = (avg_loss * (period - 1) + losses[i]) / period
        out[i + 1] = 50.0 if (avg_loss == 0.0 and avg_gain == 0.0) else (100.0 if avg_loss == 0.0 else 100.0 - 100.0 / (1.0 + avg_gain / avg_loss))
    return out


def atr_wilder(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14) -> np.ndarray:
    n = len(closes)
    tr = np.empty(n, dtype=np.float64)
    tr[0] = highs[0] - lows[0]
    if n > 1:
        prev_c = closes[:-1]
        tr[1:] = np.maximum(highs[1:] - lows[1:], np.maximum(np.abs(highs[1:] - prev_c), np.abs(lows[1:] - prev_c)))
    out = np.full(n, np.nan, dtype=np.float64)
    if n < period:
        return out
    cur = np.mean(tr[:period])
    out[period - 1] = cur
    for i in range(period, n):
        cur = (cur * (period - 1) + tr[i]) / period
        out[i] = cur
    return out


def adx_wilder(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 14):
    n = len(closes)
    adx = np.full(n, np.nan, dtype=np.float64)
    plus_di = np.full(n, np.nan, dtype=np.float64)
    minus_di = np.full(n, np.nan, dtype=np.float64)
    if n <= period * 2:
        return adx, plus_di, minus_di
    tr = np.zeros(n, dtype=np.float64)
    pdm = np.zeros(n, dtype=np.float64)
    mdm = np.zeros(n, dtype=np.float64)
    tr[0] = highs[0] - lows[0]
    for i in range(1, n):
        tr[i] = max(highs[i] - lows[i], abs(highs[i] - closes[i - 1]), abs(lows[i] - closes[i - 1]))
        up = highs[i] - highs[i - 1]
        dn = lows[i - 1] - lows[i]
        pdm[i] = up if (up > dn and up > 0) else 0.0
        mdm[i] = dn if (dn > up and dn > 0) else 0.0
    str_ = float(np.sum(tr[1 : period + 1]))
    spdm = float(np.sum(pdm[1 : period + 1]))
    smdm = float(np.sum(mdm[1 : period + 1]))
    dx_list = []
    for i in range(period, n):
        if i > period:
            str_ = str_ - str_ / period + tr[i]
            spdm = spdm - spdm / period + pdm[i]
            smdm = smdm - smdm / period + mdm[i]
        pdi = 0.0 if str_ == 0.0 else (spdm / str_) * 100.0
        mdi = 0.0 if str_ == 0.0 else (smdm / str_) * 100.0
        plus_di[i] = pdi
        minus_di[i] = mdi
        dx = 0.0 if (pdi + mdi) == 0.0 else abs(pdi - mdi) / (pdi + mdi) * 100.0
        dx_list.append(dx)
        if len(dx_list) == period:
            adx[i] = float(np.mean(dx_list))
        elif len(dx_list) > period:
            adx[i] = (adx[i - 1] * (period - 1) + dx) / period
    return adx, plus_di, minus_di


def macd(closes: np.ndarray, fast: int = 12, slow: int = 26, signal: int = 9):
    fe = ema(closes, fast)
    se = ema(closes, slow)
    line = fe - se
    n = len(closes)
    sig = np.full(n, np.nan, dtype=np.float64)
    valid_idx = np.where(~np.isnan(line))[0]
    if len(valid_idx) >= signal:
        s_vals = ema(line[valid_idx], signal)
        sig[valid_idx] = s_vals
    hist = line - sig
    return line, sig, hist


def bollinger(closes: np.ndarray, period: int = 20, mult: float = 2.0):
    s = pd.Series(closes)
    mid = s.rolling(period, min_periods=period).mean()
    std = s.rolling(period, min_periods=period).std(ddof=0)
    up = mid + mult * std
    lo = mid - mult * std
    bw = np.where(mid > 0, ((up - lo) / mid) * 100.0, 0.0)
    return up.to_numpy(dtype=np.float64), mid.to_numpy(dtype=np.float64), lo.to_numpy(dtype=np.float64), bw


def supertrend(highs: np.ndarray, lows: np.ndarray, closes: np.ndarray, period: int = 10, mult: float = 3.0):
    n = len(closes)
    atr = atr_wilder(highs, lows, closes, period)
    hl2 = (highs + lows) * 0.5
    upper = hl2 + mult * atr
    lower = hl2 - mult * atr
    f_up = np.full(n, np.nan)
    f_lo = np.full(n, np.nan)
    direction = np.zeros(n, dtype=np.int8)
    for i in range(period - 1, n):
        if i == period - 1 or np.isnan(f_up[i - 1]):
            f_up[i] = upper[i]
            f_lo[i] = lower[i]
            direction[i] = 1
            continue
        f_up[i] = upper[i] if (upper[i] < f_up[i - 1] or closes[i - 1] > f_up[i - 1]) else f_up[i - 1]
        f_lo[i] = lower[i] if (lower[i] > f_lo[i - 1] or closes[i - 1] < f_lo[i - 1]) else f_lo[i - 1]
        if direction[i - 1] == 1:
            direction[i] = -1 if closes[i] < f_lo[i] else 1
        else:
            direction[i] = 1 if closes[i] > f_up[i] else -1
    return direction, np.where(direction == 1, f_lo, f_up)


def compute_features(df: pd.DataFrame, btc_close: pd.Series | None = None) -> pd.DataFrame:
    """Computes strictly causal indicator & market-regime feature dataframe on closed OHLCV bars."""
    c = df["close"].to_numpy(dtype=np.float64)
    h = df["high"].to_numpy(dtype=np.float64)
    l = df["low"].to_numpy(dtype=np.float64)
    o = df["open"].to_numpy(dtype=np.float64)
    v = df["volume"].to_numpy(dtype=np.float64)

    out = pd.DataFrame(index=df.index)
    out["timestamp"] = df["timestamp"].astype("int64")
    out["open"] = o
    out["high"] = h
    out["low"] = l
    out["close"] = c
    out["volume"] = v

    for p in (20, 50, 100, 200):
        out[f"ema{p}"] = ema(c, p)
        # 5-bar causal slope normalized by price
        out[f"ema{p}_slope5"] = (out[f"ema{p}"] - out[f"ema{p}"].shift(5)) / np.where(out[f"ema{p}"] > 0, out[f"ema{p}"], np.nan)

    out["dist_ema20"] = (c - out["ema20"]) / np.where(out["ema20"] > 0, out["ema20"], np.nan)
    out["dist_ema50"] = (c - out["ema50"]) / np.where(out["ema50"] > 0, out["ema50"], np.nan)
    out["dist_ema200"] = (c - out["ema200"]) / np.where(out["ema200"] > 0, out["ema200"], np.nan)
    out["ema20_50_spread"] = (out["ema20"] - out["ema50"]) / np.where(out["ema50"] > 0, out["ema50"], np.nan)
    out["ema50_200_spread"] = (out["ema50"] - out["ema200"]) / np.where(out["ema200"] > 0, out["ema200"], np.nan)

    atr14 = atr_wilder(h, l, c, 14)
    out["atr14"] = atr14
    out["natr14"] = np.where(c > 0, (atr14 / c) * 100.0, np.nan)
    out["natr_pct_rank"] = out["natr14"].rolling(180, min_periods=30).rank(pct=True)

    out["rsi14"] = rsi_wilder(c, 14)
    adx14, pdi, mdi = adx_wilder(h, l, c, 14)
    out["adx14"] = adx14
    out["plus_di"] = pdi
    out["minus_di"] = mdi
    out["di_diff"] = pdi - mdi

    ml, ms, mh = macd(c)
    out["macd_line"] = ml / np.where(c > 0, c, np.nan) * 100.0
    out["macd_signal"] = ms / np.where(c > 0, c, np.nan) * 100.0
    out["macd_hist"] = mh / np.where(c > 0, c, np.nan) * 100.0

    bu, bm, bl, bw = bollinger(c, 20, 2.0)
    out["bb_upper"] = bu
    out["bb_middle"] = bm
    out["bb_lower"] = bl
    out["bb_width"] = bw
    out["bb_width_pct_rank"] = out["bb_width"].rolling(120, min_periods=20).rank(pct=True)
    out["bb_z"] = np.where((bu - bm) > 0, (c - bm) / ((bu - bm) / 2.0), 0.0)

    # Prior Donchian channels (strictly EXCLUDING current bar for breakout detection)
    hs = pd.Series(h)
    ls = pd.Series(l)
    out["hh20_prev"] = hs.rolling(20, min_periods=20).max().shift(1)
    out["ll20_prev"] = ls.rolling(20, min_periods=20).min().shift(1)
    out["hh10_prev"] = hs.rolling(10, min_periods=10).max().shift(1)
    out["ll10_prev"] = ls.rolling(10, min_periods=10).min().shift(1)
    out["hh5_prev"] = hs.rolling(5, min_periods=5).max().shift(1)
    out["ll5_prev"] = ls.rolling(5, min_periods=5).min().shift(1)

    # 20-bar range position (0 = bottom, 1 = top)
    rng_hi = hs.rolling(60, min_periods=20).max()
    rng_lo = ls.rolling(60, min_periods=20).min()
    out["range_pos60"] = (c - rng_lo) / np.where((rng_hi - rng_lo) > 0, (rng_hi - rng_lo), np.nan)

    # Rolling structure highs/lows
    prev_hi20 = hs.rolling(20, min_periods=20).max().shift(20)
    prev_lo20 = ls.rolling(20, min_periods=20).min().shift(20)
    cur_hi20 = hs.rolling(20, min_periods=20).max()
    cur_lo20 = ls.rolling(20, min_periods=20).min()
    out["hh_hl_score"] = (cur_hi20 > prev_hi20).astype(float) - (cur_hi20 < prev_hi20).astype(float) + \
                         (cur_lo20 > prev_lo20).astype(float) - (cur_lo20 < prev_lo20).astype(float)

    # Volume features (strictly causal)
    vol_s = pd.Series(v)
    vol_ma20_prev = vol_s.rolling(20, min_periods=20).mean().shift(1)
    out["vol_ratio20_prev"] = np.where(vol_ma20_prev > 0, v / vol_ma20_prev, 1.0)
    vol_ma20_inc = vol_s.rolling(20, min_periods=20).mean()
    out["vol_ratio20_inc"] = np.where(vol_ma20_inc > 0, v / vol_ma20_inc, 1.0)  # matches Breakout V2-AD exact rule

    # Rolling 48-bar VWAP (~8 days on 4H)
    tp = (h + l + c) / 3.0
    tp_vol = pd.Series(tp * v).rolling(48, min_periods=12).sum()
    vol_sum = vol_s.rolling(48, min_periods=12).sum()
    out["vwap48"] = np.where(vol_sum > 0, tp_vol / vol_sum, c)
    out["dist_vwap48"] = (c - out["vwap48"]) / np.where(out["vwap48"] > 0, out["vwap48"], np.nan)

    # Multi-horizon returns & realized volatility
    cs = pd.Series(c)
    for k in (1, 3, 6, 18, 42, 120):
        out[f"ret_{k}"] = cs.pct_change(k)
    log_ret = np.log(cs / cs.shift(1))
    out["rvol_18"] = log_ret.rolling(18, min_periods=6).std() * np.sqrt(6 * 365.25)
    out["rvol_60"] = log_ret.rolling(60, min_periods=20).std() * np.sqrt(6 * 365.25)
    out["rvol_ratio"] = np.where(out["rvol_60"] > 0, out["rvol_18"] / out["rvol_60"], 1.0)

    # Rolling drawdown from 90-bar (15d) & 180-bar (30d) high
    pk90 = cs.rolling(90, min_periods=20).max()
    pk180 = cs.rolling(180, min_periods=30).max()
    out["dd_90"] = (c - pk90) / np.where(pk90 > 0, pk90, np.nan)
    out["dd_180"] = (c - pk180) / np.where(pk180 > 0, pk180, np.nan)

    # Supertrend
    st_dir, st_line = supertrend(h, l, c, 10, 3.0)
    out["supertrend_dir"] = st_dir
    out["supertrend_line"] = st_line

    # Candle body / wick ratios
    bar_rng = np.maximum(h - l, 1e-12)
    out["body_ratio"] = np.abs(c - o) / bar_rng
    out["upper_wick_ratio"] = (h - np.maximum(o, c)) / bar_rng
    out["lower_wick_ratio"] = (np.minimum(o, c) - l) / bar_rng

    # Rolling correlation to BTC (if provided)
    if btc_close is not None:
        btc_ret = btc_close.reindex(out.index).pct_change()
        out["btc_corr_60"] = log_ret.rolling(60, min_periods=20).corr(btc_ret)
        out["rel_strength_18"] = out["ret_18"] - btc_close.reindex(out.index).pct_change(18)
        out["rel_strength_42"] = out["ret_42"] - btc_close.reindex(out.index).pct_change(42)
    else:
        out["btc_corr_60"] = 1.0
        out["rel_strength_18"] = 0.0
        out["rel_strength_42"] = 0.0

    # Daily-proxy HTF trend (EMA50/200 on 6x slower bars ≈ 1D EMA50/200 — strictly causal)
    out["htf_ema50"] = ema(c, 50 * 6)
    out["htf_ema100"] = ema(c, 100 * 6)
    out["htf_bull"] = ((c > out["htf_ema50"]) & (out["ema200"] > out["htf_ema50"])).astype(np.int8)
    out["htf_bear"] = ((c < out["htf_ema50"]) & (out["ema200"] < out["htf_ema50"])).astype(np.int8)

    # Deterministic 8-state Market Regime label (strictly causal)
    out["regime"] = classify_regime_vectorized(out)
    return out


def classify_regime_vectorized(df: pd.DataFrame) -> np.ndarray:
    n = len(df)
    regimes = np.full(n, "UNKNOWN", dtype=object)
    close = df["close"].to_numpy()
    ema20 = df["ema20"].to_numpy()
    ema50 = df["ema50"].to_numpy()
    ema200 = df["ema200"].to_numpy()
    adx = df["adx14"].to_numpy()
    natr_rank = df["natr_pct_rank"].to_numpy()
    natr = df["natr14"].to_numpy()
    ret6 = df["ret_6"].to_numpy()
    dd90 = df["dd_90"].to_numpy()
    rvol_ratio = df["rvol_ratio"].to_numpy()

    for i in range(n):
        if np.isnan(ema200[i]) or np.isnan(adx[i]) or np.isnan(natr[i]):
            regimes[i] = "UNKNOWN"
            continue
        # Extreme anomaly check first (safety priority)
        if natr[i] > 10.0 or (not np.isnan(rvol_ratio[i]) and rvol_ratio[i] > 2.8) or (not np.isnan(ret6[i]) and abs(ret6[i]) > 0.22):
            regimes[i] = "EXTREME_RISK"
            continue
        if (not np.isnan(natr_rank[i]) and natr_rank[i] > 0.88) or (not np.isnan(rvol_ratio[i]) and rvol_ratio[i] > 1.8):
            regimes[i] = "HIGH_VOLATILITY"
            continue
        bull_stack = close[i] > ema200[i] and ema20[i] > ema50[i] and ema50[i] > ema200[i]
        bear_stack = close[i] < ema200[i] and ema20[i] < ema50[i] and ema50[i] < ema200[i]
        if bull_stack and adx[i] >= 28:
            regimes[i] = "STRONG_BULL"
        elif (close[i] > ema200[i] and ema20[i] > ema50[i]) or (bull_stack and adx[i] >= 18):
            regimes[i] = "BULL"
        elif bear_stack and (adx[i] >= 28 or (not np.isnan(dd90[i]) and dd90[i] < -0.25)):
            regimes[i] = "STRONG_BEAR"
        elif (close[i] < ema200[i] and ema20[i] < ema50[i]) or (bear_stack and adx[i] >= 18):
            regimes[i] = "BEAR"
        else:
            regimes[i] = "SIDEWAYS"
    return regimes
