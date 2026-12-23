"""All 3 existing CryptoPilot strategies + 18 new quantitative strategies.

Every signal uses strictly closed-bar values at index `i` (executed at bar `i+1` open).
Supports LONG_ONLY, SHORT_ONLY, BOTH, and ADAPTIVE direction modes.
"""
from __future__ import annotations

from typing import Callable, Dict, Optional

import numpy as np
import pandas as pd


def _allow_dir(direction: str, mode: str, regime: str) -> bool:
    if mode == "LONG_ONLY":
        return direction == "LONG"
    if mode == "SHORT_ONLY":
        return direction == "SHORT"
    if mode == "BOTH":
        return True
    if mode == "ADAPTIVE":
        if regime in ("EXTREME_RISK", "UNKNOWN"):
            return False
        if direction == "LONG":
            return regime in ("STRONG_BULL", "BULL", "SIDEWAYS")
        return regime in ("STRONG_BEAR", "BEAR")
    return True


def _sig(strategy: str, direction: str, stop_dist: float, exit_mode: str = "swing5", **kw) -> Dict:
    return {"strategy": strategy, "direction": direction, "stop_dist": max(stop_dist, 1e-8), "exit_mode": exit_mode, **kw}


def _finite(*vals) -> bool:
    return all(np.isfinite(v) for v in vals)


def make_strategy(name: str, mode: str = "BOTH", params: Optional[Dict] = None) -> Callable[[str, pd.DataFrame, int], Optional[Dict]]:
    p = params or {}

    def fn(sym: str, df: pd.DataFrame, i: int) -> Optional[Dict]:
        c = float(df["close"].iat[i])
        pc = float(df["close"].iat[i - 1])
        h = float(df["high"].iat[i])
        l = float(df["low"].iat[i])
        o = float(df["open"].iat[i])
        atr = float(df["atr14"].iat[i])
        e20 = float(df["ema20"].iat[i])
        pe20 = float(df["ema20"].iat[i - 1])
        e50 = float(df["ema50"].iat[i])
        pe50 = float(df["ema50"].iat[i - 1])
        e100 = float(df["ema100"].iat[i])
        e200 = float(df["ema200"].iat[i])
        rsi = float(df["rsi14"].iat[i])
        prsi = float(df["rsi14"].iat[i - 1])
        adx = float(df["adx14"].iat[i])
        pdi = float(df["plus_di"].iat[i])
        mdi = float(df["minus_di"].iat[i])
        mh = float(df["macd_hist"].iat[i])
        pmh = float(df["macd_hist"].iat[i - 1])
        bu = float(df["bb_upper"].iat[i])
        bl = float(df["bb_lower"].iat[i])
        bm = float(df["bb_middle"].iat[i])
        bw_rank = float(df["bb_width_pct_rank"].iat[i])
        hh20 = float(df["hh20_prev"].iat[i])
        ll20 = float(df["ll20_prev"].iat[i])
        vol_inc = float(df["vol_ratio20_inc"].iat[i])
        vol_prev = float(df["vol_ratio20_prev"].iat[i])
        vwap = float(df["vwap48"].iat[i])
        st = int(df["supertrend_dir"].iat[i])
        pst = int(df["supertrend_dir"].iat[i - 1])
        rs18 = float(df["rel_strength_18"].iat[i])
        regime = str(df["regime"].iat[i])
        htf_bull = int(df["htf_bull"].iat[i])
        htf_bear = int(df["htf_bear"].iat[i])

        if not _finite(c, atr, e20, e50, e200) or atr <= 0:
            return None

        atr_mult = float(p.get("atr_mult", 2.5))
        cand: Optional[Dict] = None

        # --- EXISTING 3 STRATEGIES ---
        if name == "Cross20":
            if pe20 <= pe50 and e20 > e50:
                cand = _sig(name, "LONG", min(2.5 * atr, c * 0.06), "swing20")
            elif pe20 >= pe50 and e20 < e50:
                cand = _sig(name, "SHORT", min(2.5 * atr, c * 0.06), "swing20")

        elif name == "ModelD":
            if c > e200 and e20 > e50 and l <= e20 and c > e20:
                cand = _sig(name, "LONG", min(2.5 * atr, c * 0.06), "swing5")
            elif c < e200 and e20 < e50 and h >= e20 and c < e20:
                cand = _sig(name, "SHORT", min(2.5 * atr, c * 0.06), "swing5")

        elif name == "BreakoutV2":
            min_vr = float(p.get("min_vol_ratio", 1.2))
            if _finite(hh20, ll20) and vol_inc >= min_vr:
                if h > hh20 and c > hh20:
                    cand = _sig(name, "LONG", 2.0 * atr, "channel10")
                elif l < ll20 and c < ll20:
                    cand = _sig(name, "SHORT", 2.0 * atr, "channel10")

        # --- 18 NEW STRATEGIES ---
        elif name == "EMA_Crossover":
            if pe20 <= pe50 and e20 > e50 and c > e200:
                cand = _sig(name, "LONG", 2.2 * atr, "atr_trail", atr_mult=2.8)
            elif pe20 >= pe50 and e20 < e50 and c < e200:
                cand = _sig(name, "SHORT", 2.2 * atr, "atr_trail", atr_mult=2.8)

        elif name == "Mean_Reversion":
            z = float(df["bb_z"].iat[i])
            if _finite(z, bm) and adx < 24:
                if z < -2.1 and c > o:
                    cand = _sig(name, "LONG", 1.8 * atr, "tp_sl", tp_mult=2.0, max_hold_bars=24)
                elif z > 2.1 and c < o:
                    cand = _sig(name, "SHORT", 1.8 * atr, "tp_sl", tp_mult=2.0, max_hold_bars=24)

        elif name == "Bollinger_Bands":
            if _finite(bl, bu) and adx < 28:
                if pc <= float(df["bb_lower"].iat[i - 1]) and c > bl and rsi < 42:
                    cand = _sig(name, "LONG", 2.0 * atr, "tp_sl", tp_mult=2.2, max_hold_bars=30)
                elif pc >= float(df["bb_upper"].iat[i - 1]) and c < bu and rsi > 58:
                    cand = _sig(name, "SHORT", 2.0 * atr, "tp_sl", tp_mult=2.2, max_hold_bars=30)

        elif name == "RSI_Reversal":
            if _finite(rsi, prsi):
                if prsi < 30 and rsi >= 30 and c > o:
                    cand = _sig(name, "LONG", 2.0 * atr, "tp_sl", tp_mult=2.5, max_hold_bars=30)
                elif prsi > 70 and rsi <= 70 and c < o:
                    cand = _sig(name, "SHORT", 2.0 * atr, "tp_sl", tp_mult=2.5, max_hold_bars=30)

        elif name == "MACD_Momentum":
            if _finite(mh, pmh):
                if pmh <= 0 and mh > 0 and c > e200:
                    cand = _sig(name, "LONG", 2.2 * atr, "atr_trail", atr_mult=2.8)
                elif pmh >= 0 and mh < 0 and c < e200:
                    cand = _sig(name, "SHORT", 2.2 * atr, "atr_trail", atr_mult=2.8)

        elif name == "Donchian_Breakout":
            if _finite(hh20, ll20):
                if c > hh20:
                    cand = _sig(name, "LONG", 2.2 * atr, "channel10")
                elif c < ll20:
                    cand = _sig(name, "SHORT", 2.2 * atr, "channel10")

        elif name == "Supertrend":
            if pst == -1 and st == 1:
                cand = _sig(name, "LONG", 2.5 * atr, "atr_trail", atr_mult=3.0)
            elif pst == 1 and st == -1:
                cand = _sig(name, "SHORT", 2.5 * atr, "atr_trail", atr_mult=3.0)

        elif name == "ADX_Trend":
            adx_thr = float(p.get("adx_thr", 25))
            if _finite(adx, pdi, mdi) and adx >= adx_thr:
                if pdi > mdi and pe20 <= c and pc <= pe20 and c > e50:
                    cand = _sig(name, "LONG", 2.5 * atr, "swing5")
                elif mdi > pdi and pe20 >= c and pc >= pe20 and c < e50:
                    cand = _sig(name, "SHORT", 2.5 * atr, "swing5")

        elif name == "ATR_Vol_Breakout":
            prev_c = pc
            k = float(p.get("k", 1.6))
            if c > prev_c + k * atr and c > e50:
                cand = _sig(name, "LONG", 2.0 * atr, "atr_trail", atr_mult=2.5)
            elif c < prev_c - k * atr and c < e50:
                cand = _sig(name, "SHORT", 2.0 * atr, "atr_trail", atr_mult=2.5)

        elif name == "VWAP_Reversion":
            dv = float(df["dist_vwap48"].iat[i])
            if _finite(dv, vwap):
                if dv < -0.04 and c > o and rsi < 40:
                    cand = _sig(name, "LONG", 1.8 * atr, "tp_sl", tp_mult=2.0, max_hold_bars=24)
                elif dv > 0.04 and c < o and rsi > 60:
                    cand = _sig(name, "SHORT", 1.8 * atr, "tp_sl", tp_mult=2.0, max_hold_bars=24)

        elif name == "MTF_Trend":
            if htf_bull == 1 and l <= e20 and c > e20 and e20 > e50:
                cand = _sig(name, "LONG", min(2.5 * atr, c * 0.06), "swing10" if False else "swing5")
            elif htf_bear == 1 and h >= e20 and c < e20 and e20 < e50:
                cand = _sig(name, "SHORT", min(2.5 * atr, c * 0.06), "swing5")

        elif name == "Relative_Strength":
            if _finite(rs18, e50) and sym != "BTCUSDT":
                if rs18 > 0.04 and c > e50 and c > e200:
                    cand = _sig(name, "LONG", 2.5 * atr, "atr_trail", atr_mult=3.0)
                elif rs18 < -0.04 and c < e50 and c < e200:
                    cand = _sig(name, "SHORT", 2.5 * atr, "atr_trail", atr_mult=3.0)
            elif sym == "BTCUSDT" and _finite(hh20, ll20):
                if c > hh20 and c > e200:
                    cand = _sig(name, "LONG", 2.5 * atr, "channel10")
                elif c < ll20 and c < e200:
                    cand = _sig(name, "SHORT", 2.5 * atr, "channel10")

        elif name == "Vol_Compression_Breakout":
            prev_bw_rank = float(df["bb_width_pct_rank"].iat[i - 1])
            if _finite(prev_bw_rank, bu, bl) and prev_bw_rank < 0.25:
                if c > bu and vol_prev >= 1.2:
                    cand = _sig(name, "LONG", 2.0 * atr, "atr_trail", atr_mult=2.8)
                elif c < bl and vol_prev >= 1.2:
                    cand = _sig(name, "SHORT", 2.0 * atr, "atr_trail", atr_mult=2.8)

        elif name == "Volume_Confirmed_Breakout":
            min_vr = float(p.get("min_vol_ratio", 1.5))
            if _finite(hh20, ll20) and vol_prev >= min_vr:
                if c > hh20 and c > e50:
                    cand = _sig(name, "LONG", 2.2 * atr, "channel10")
                elif c < ll20 and c < e50:
                    cand = _sig(name, "SHORT", 2.2 * atr, "channel10")

        elif name == "Adaptive_Trend":
            if _finite(e100, adx):
                mult = 2.0 if adx >= 28 else 2.8
                if c > e200 and e20 > e100 and l <= e20 and c > e20:
                    cand = _sig(name, "LONG", mult * atr, "atr_trail", atr_mult=3.2 if adx >= 28 else 2.4)
                elif c < e200 and e20 < e100 and h >= e20 and c < e20:
                    cand = _sig(name, "SHORT", mult * atr, "atr_trail", atr_mult=3.2 if adx >= 28 else 2.4)

        elif name == "Regime_Switching":
            if regime in ("STRONG_BULL", "BULL") and l <= e20 and c > e20:
                cand = _sig(name, "LONG", 2.5 * atr, "swing5")
            elif regime in ("STRONG_BEAR", "BEAR") and h >= e20 and c < e20:
                cand = _sig(name, "SHORT", 2.5 * atr, "swing5")
            elif regime == "SIDEWAYS":
                z = float(df["bb_z"].iat[i])
                if _finite(z):
                    if z < -2.1 and c > o:
                        cand = _sig(name, "LONG", 1.8 * atr, "tp_sl", tp_mult=2.0, max_hold_bars=24)
                    elif z > 2.1 and c < o:
                        cand = _sig(name, "SHORT", 1.8 * atr, "tp_sl", tp_mult=2.0, max_hold_bars=24)

        elif name == "Momentum_Pullback":
            ret18 = float(df["ret_18"].iat[i])
            if _finite(ret18, rsi):
                if ret18 > 0.05 and l <= e20 and c > e20 and 40 <= rsi <= 62:
                    cand = _sig(name, "LONG", 2.2 * atr, "atr_trail", atr_mult=2.8)
                elif ret18 < -0.05 and h >= e20 and c < e20 and 38 <= rsi <= 60:
                    cand = _sig(name, "SHORT", 2.2 * atr, "atr_trail", atr_mult=2.8)

        elif name == "Ensemble":
            votes_l = 0
            votes_s = 0
            if c > e200 and e20 > e50:
                votes_l += 1
            elif c < e200 and e20 < e50:
                votes_s += 1
            if st == 1:
                votes_l += 1
            elif st == -1:
                votes_s += 1
            if _finite(mh) and mh > 0:
                votes_l += 1
            elif _finite(mh) and mh < 0:
                votes_s += 1
            if _finite(hh20, ll20):
                if c > hh20:
                    votes_l += 1
                elif c < ll20:
                    votes_s += 1
            if l <= e20 and c > e20 and votes_l >= 2:
                cand = _sig(name, "LONG", 2.5 * atr, "swing5")
            elif h >= e20 and c < e20 and votes_s >= 2:
                cand = _sig(name, "SHORT", 2.5 * atr, "swing5")

        if cand is None:
            return None
        if not _allow_dir(cand["direction"], mode, regime):
            return None
        return cand

    return fn


ALL_STRATEGIES = [
    "Cross20", "ModelD", "BreakoutV2",
    "EMA_Crossover", "Mean_Reversion", "Bollinger_Bands", "RSI_Reversal",
    "MACD_Momentum", "Donchian_Breakout", "Supertrend", "ADX_Trend",
    "ATR_Vol_Breakout", "VWAP_Reversion", "MTF_Trend", "Relative_Strength",
    "Vol_Compression_Breakout", "Volume_Confirmed_Breakout",
    "Adaptive_Trend", "Regime_Switching", "Momentum_Pullback", "Ensemble",
]
