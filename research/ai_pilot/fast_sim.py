"""Fast vectorized signal precomputation + numpy-backed conservative portfolio simulator.

Strictly causal: signals at bar `i` depend only on closed bars `<= i` and execute at bar `i+1` open.
"""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import numpy as np
import pandas as pd


def precompute_signals_for_asset(name: str, mode: str, df: pd.DataFrame, sym: str, params: Optional[Dict] = None) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """Returns arrays of length N:
    dir_arr: int8 (0=none, 1=LONG, -1=SHORT)
    stop_dist: float64
    exit_code: int8 (0=swing5, 1=swing20, 2=channel10, 3=atr_trail, 4=tp_sl)
    tp_mult: float64 (0 if none)
    atr_mult: float64
    """
    p = params or {}
    n = len(df)
    dirs = np.zeros(n, dtype=np.int8)
    sdist = np.zeros(n, dtype=np.float64)
    ecode = np.zeros(n, dtype=np.int8)
    tpm = np.zeros(n, dtype=np.float64)
    amult = np.full(n, 2.5, dtype=np.float64)

    c = df["close"].to_numpy(dtype=np.float64)
    o = df["open"].to_numpy(dtype=np.float64)
    h = df["high"].to_numpy(dtype=np.float64)
    l = df["low"].to_numpy(dtype=np.float64)
    atr = df["atr14"].to_numpy(dtype=np.float64)
    e20 = df["ema20"].to_numpy(dtype=np.float64)
    e50 = df["ema50"].to_numpy(dtype=np.float64)
    e100 = df["ema100"].to_numpy(dtype=np.float64)
    e200 = df["ema200"].to_numpy(dtype=np.float64)
    rsi = df["rsi14"].to_numpy(dtype=np.float64)
    adx = df["adx14"].to_numpy(dtype=np.float64)
    pdi = df["plus_di"].to_numpy(dtype=np.float64)
    mdi = df["minus_di"].to_numpy(dtype=np.float64)
    mh = df["macd_hist"].to_numpy(dtype=np.float64)
    bu = df["bb_upper"].to_numpy(dtype=np.float64)
    bl = df["bb_lower"].to_numpy(dtype=np.float64)
    bz = df["bb_z"].to_numpy(dtype=np.float64)
    bwr = df["bb_width_pct_rank"].to_numpy(dtype=np.float64)
    hh20 = df["hh20_prev"].to_numpy(dtype=np.float64)
    ll20 = df["ll20_prev"].to_numpy(dtype=np.float64)
    vi = df["vol_ratio20_inc"].to_numpy(dtype=np.float64)
    vp = df["vol_ratio20_prev"].to_numpy(dtype=np.float64)
    dv = df["dist_vwap48"].to_numpy(dtype=np.float64)
    st = df["supertrend_dir"].to_numpy(dtype=np.int8)
    rs18 = df["rel_strength_18"].to_numpy(dtype=np.float64)
    ret18 = df["ret_18"].to_numpy(dtype=np.float64)
    htfb = df["htf_bull"].to_numpy(dtype=np.int8)
    htfs = df["htf_bear"].to_numpy(dtype=np.int8)
    reg = df["regime"].to_numpy()

    def shift1(arr):
        out = np.empty_like(arr)
        out[0] = np.nan if arr.dtype.kind == "f" else 0
        out[1:] = arr[:-1]
        return out

    pc = shift1(c)
    pe20 = shift1(e20)
    pe50 = shift1(e50)
    prsi = shift1(rsi)
    pmh = shift1(mh)
    pbu = shift1(bu)
    pbl = shift1(bl)
    pbwr = shift1(bwr)
    pst = shift1(st)

    long_m = np.zeros(n, dtype=bool)
    short_m = np.zeros(n, dtype=bool)

    if name == "Cross20":
        long_m = (pe20 <= pe50) & (e20 > e50)
        short_m = (pe20 >= pe50) & (e20 < e50)
        sdist[:] = np.minimum(2.5 * atr, c * 0.06)
        ecode[:] = 1
    elif name == "ModelD":
        long_m = (c > e200) & (e20 > e50) & (l <= e20) & (c > e20)
        short_m = (c < e200) & (e20 < e50) & (h >= e20) & (c < e20)
        sdist[:] = np.minimum(2.5 * atr, c * 0.06)
        ecode[:] = 0
    elif name == "BreakoutV2":
        mv = float(p.get("min_vol_ratio", 1.2))
        long_m = (vi >= mv) & (h > hh20) & (c > hh20)
        short_m = (vi >= mv) & (l < ll20) & (c < ll20)
        sdist[:] = 2.0 * atr
        ecode[:] = 2
    elif name == "EMA_Crossover":
        long_m = (pe20 <= pe50) & (e20 > e50) & (c > e200)
        short_m = (pe20 >= pe50) & (e20 < e50) & (c < e200)
        sdist[:] = 2.2 * atr
        ecode[:] = 3
        amult[:] = 2.8
    elif name == "Mean_Reversion":
        long_m = (adx < 24) & (bz < -2.1) & (c > o)
        short_m = (adx < 24) & (bz > 2.1) & (c < o)
        sdist[:] = 1.8 * atr
        ecode[:] = 4
        tpm[:] = 2.0
    elif name == "Bollinger_Bands":
        long_m = (adx < 28) & (pc <= pbl) & (c > bl) & (rsi < 42)
        short_m = (adx < 28) & (pc >= pbu) & (c < bu) & (rsi > 58)
        sdist[:] = 2.0 * atr
        ecode[:] = 4
        tpm[:] = 2.2
    elif name == "RSI_Reversal":
        long_m = (prsi < 30) & (rsi >= 30) & (c > o)
        short_m = (prsi > 70) & (rsi <= 70) & (c < o)
        sdist[:] = 2.0 * atr
        ecode[:] = 4
        tpm[:] = 2.5
    elif name == "MACD_Momentum":
        long_m = (pmh <= 0) & (mh > 0) & (c > e200)
        short_m = (pmh >= 0) & (mh < 0) & (c < e200)
        sdist[:] = 2.2 * atr
        ecode[:] = 3
        amult[:] = 2.8
    elif name == "Donchian_Breakout":
        long_m = c > hh20
        short_m = c < ll20
        sdist[:] = 2.2 * atr
        ecode[:] = 2
    elif name == "Supertrend":
        long_m = (pst == -1) & (st == 1)
        short_m = (pst == 1) & (st == -1)
        sdist[:] = 2.5 * atr
        ecode[:] = 3
        amult[:] = 3.0
    elif name == "ADX_Trend":
        thr = float(p.get("adx_thr", 25))
        long_m = (adx >= thr) & (pdi > mdi) & (pc <= pe20) & (c >= e20) & (c > e50)
        short_m = (adx >= thr) & (mdi > pdi) & (pc >= pe20) & (c <= e20) & (c < e50)
        sdist[:] = 2.5 * atr
        ecode[:] = 0
    elif name == "ATR_Vol_Breakout":
        k = float(p.get("k", 1.6))
        long_m = (c > pc + k * atr) & (c > e50)
        short_m = (c < pc - k * atr) & (c < e50)
        sdist[:] = 2.0 * atr
        ecode[:] = 3
        amult[:] = 2.5
    elif name == "VWAP_Reversion":
        long_m = (dv < -0.04) & (c > o) & (rsi < 40)
        short_m = (dv > 0.04) & (c < o) & (rsi > 60)
        sdist[:] = 1.8 * atr
        ecode[:] = 4
        tpm[:] = 2.0
    elif name == "MTF_Trend":
        long_m = (htfb == 1) & (l <= e20) & (c > e20) & (e20 > e50)
        short_m = (htfs == 1) & (h >= e20) & (c < e20) & (e20 < e50)
        sdist[:] = np.minimum(2.5 * atr, c * 0.06)
        ecode[:] = 0
    elif name == "Relative_Strength":
        if sym != "BTCUSDT":
            long_m = (rs18 > 0.04) & (c > e50) & (c > e200)
            short_m = (rs18 < -0.04) & (c < e50) & (c < e200)
            sdist[:] = 2.5 * atr
            ecode[:] = 3
            amult[:] = 3.0
        else:
            long_m = (c > hh20) & (c > e200)
            short_m = (c < ll20) & (c < e200)
            sdist[:] = 2.5 * atr
            ecode[:] = 2
    elif name == "Vol_Compression_Breakout":
        long_m = (pbwr < 0.25) & (c > bu) & (vp >= 1.2)
        short_m = (pbwr < 0.25) & (c < bl) & (vp >= 1.2)
        sdist[:] = 2.0 * atr
        ecode[:] = 3
        amult[:] = 2.8
    elif name == "Volume_Confirmed_Breakout":
        mv = float(p.get("min_vol_ratio", 1.5))
        long_m = (vp >= mv) & (c > hh20) & (c > e50)
        short_m = (vp >= mv) & (c < ll20) & (c < e50)
        sdist[:] = 2.2 * atr
        ecode[:] = 2
    elif name == "Adaptive_Trend":
        long_m = (c > e200) & (e20 > e100) & (l <= e20) & (c > e20)
        short_m = (c < e200) & (e20 < e100) & (h >= e20) & (c < e20)
        sdist[:] = np.where(adx >= 28, 2.0 * atr, 2.8 * atr)
        ecode[:] = 3
        amult[:] = np.where(adx >= 28, 3.2, 2.4)
    elif name == "Regime_Switching":
        bull = np.isin(reg, ["STRONG_BULL", "BULL"])
        bear = np.isin(reg, ["STRONG_BEAR", "BEAR"])
        side = reg == "SIDEWAYS"
        long_m = (bull & (l <= e20) & (c > e20)) | (side & (bz < -2.1) & (c > o))
        short_m = (bear & (h >= e20) & (c < e20)) | (side & (bz > 2.1) & (c < o))
        sdist[:] = np.where(side, 1.8 * atr, 2.5 * atr)
        ecode[:] = np.where(side, 4, 0)
        tpm[:] = np.where(side, 2.0, 0.0)
    elif name == "Momentum_Pullback":
        long_m = (ret18 > 0.05) & (l <= e20) & (c > e20) & (rsi >= 40) & (rsi <= 62)
        short_m = (ret18 < -0.05) & (h >= e20) & (c < e20) & (rsi >= 38) & (rsi <= 60)
        sdist[:] = 2.2 * atr
        ecode[:] = 3
        amult[:] = 2.8
    elif name == "Ensemble":
        vl = ((c > e200) & (e20 > e50)).astype(int) + (st == 1).astype(int) + (mh > 0).astype(int) + (c > hh20).astype(int)
        vs = ((c < e200) & (e20 < e50)).astype(int) + (st == -1).astype(int) + (mh < 0).astype(int) + (c < ll20).astype(int)
        long_m = (l <= e20) & (c > e20) & (vl >= 2)
        short_m = (h >= e20) & (c < e20) & (vs >= 2)
        sdist[:] = 2.5 * atr
        ecode[:] = 0

    valid = np.isfinite(c) & np.isfinite(atr) & (atr > 0) & np.isfinite(e200) & np.isfinite(sdist) & (sdist > 0)
    valid[:210] = False
    long_m &= valid
    short_m &= valid & (~long_m)

    if mode == "LONG_ONLY":
        short_m[:] = False
    elif mode == "SHORT_ONLY":
        long_m[:] = False
    elif mode == "ADAPTIVE":
        long_m &= np.isin(reg, ["STRONG_BULL", "BULL", "SIDEWAYS"])
        short_m &= np.isin(reg, ["STRONG_BEAR", "BEAR"])

    dirs[long_m] = 1
    dirs[short_m] = -1
    return dirs, sdist, ecode, tpm, amult


def run_fast_sim(
    arrays_map: Dict[str, Dict[str, np.ndarray]],
    signals_map: Dict[str, Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray, np.ndarray]],
    start_ts: int,
    end_ts: int,
    funding_map: Optional[Dict[str, Tuple[np.ndarray, np.ndarray]]] = None,
    initial_capital: float = 10_000.0,
    base_risk_pct: float = 0.0025,
    max_risk_pct: float = 0.005,
    max_open_risk_pct: float = 0.01,
    max_positions: int = 2,
    fee_rate: float = 0.0005,
    slip_rate: float = 0.0005,
    hvol_slip: float = 0.0015,
    half_spread: float = 0.0002,
    delay_bars: int = 0,
    missed_prob: float = 0.0,
    short_funding: str = "real",
    seed: int = 42,
    strategy_name: str = "strategy",
) -> Tuple[Dict, List[float], List[Tuple[int, float]]]:
    rng = np.random.default_rng(seed)
    syms = sorted(arrays_map.keys())
    # Align all timestamps onto BTC-style master sorted union
    all_ts_parts = []
    idx_maps: Dict[str, Dict[int, int]] = {}
    for s in syms:
        ts = arrays_map[s]["ts"]
        mask = (ts >= start_ts) & (ts <= end_ts)
        ii = np.where(mask)[0]
        if len(ii) == 0:
            continue
        all_ts_parts.append(ts[ii])
        idx_maps[s] = {int(ts[k]): int(k) for k in ii}
    if not all_ts_parts:
        return {"strategy": strategy_name, "trades": 0, "total_return_pct": 0.0, "cagr_pct": 0.0, "net_profit": 0.0, "gross_profit": 0.0, "gross_loss": 0.0, "win_rate_pct": 0.0, "profit_factor": 0.0, "expectancy_usd": 0.0, "expectancy_r": 0.0, "max_drawdown_pct": 0.0, "sharpe": 0.0, "sortino": 0.0, "calmar": 0.0, "recovery_factor": 0.0, "avg_win": 0.0, "avg_loss": 0.0, "worst_trade": 0.0, "max_consec_losses": 0, "avg_hold_hours": 0.0, "exposure_pct": 0.0, "total_fees": 0.0, "total_funding": 0.0, "total_slippage": 0.0, "final_equity": initial_capital, "ci_low_return_pct": 0.0, "ci_high_return_pct": 0.0, "mc_max_dd_p95_pct": 0.0}, [], []

    timeline = np.unique(np.concatenate(all_ts_parts))
    t_len = len(timeline)
    cash = initial_capital
    peak = initial_capital
    # Open positions: sym -> tuple/list
    pos: Dict[str, list] = {}
    pending: Dict[str, Tuple[int, int, float, int, float, float]] = {}  # sym -> (exec_ts, dir, sdist, ecode, tpm, amult)
    cooldown: Dict[str, int] = {}
    streak = 0
    pause_until = 0
    eq_vals = np.empty(t_len, dtype=np.float64)
    trade_pnls: List[float] = []
    trade_rs: List[float] = []
    trade_exits: List[int] = []
    trade_holds: List[float] = []
    total_fees = 0.0
    total_fund = 0.0
    total_slip = 0.0
    exp_bars = 0

    def fund_rate_at(sym: str, ts: int) -> float:
        if short_funding == "0":
            return 0.0
        if short_funding == "0.01":
            return -0.0001
        if short_funding == "0.03":
            return -0.0003
        if funding_map and sym in funding_map:
            fts, fr = funding_map[sym]
            j = int(np.searchsorted(fts, ts, side="right")) - 1
            if j >= 0:
                return float(fr[j])
        return -0.0001

    def close_p(sym: str, p: list, raw_exit: float, ts: int, is_hvol: bool):
        nonlocal cash, streak, pause_until, total_fees, total_fund, total_slip
        d = p[0]
        sl = (hvol_slip if is_hvol else slip_rate) + half_spread
        ep = raw_exit * (1.0 - sl) if d == 1 else raw_exit * (1.0 + sl)
        eslip = abs(ep - raw_exit) * p[4]
        efee = ep * p[4] * fee_rate
        gross = (ep - p[2]) * p[4] if d == 1 else (p[2] - ep) * p[4]
        net = gross - p[7] - efee - p[8]
        cash += p[5] + gross - efee - p[8]
        total_fees += p[7] + efee
        total_fund += p[8]
        total_slip += eslip + p[9]
        trade_pnls.append(net)
        trade_rs.append(net / p[6] if p[6] > 0 else 0.0)
        trade_exits.append(ts)
        trade_holds.append((ts - p[1]) / 3_600_000.0)
        cooldown[sym] = ts + 3 * 14_400_000
        if net < 0:
            streak += 1
            if streak >= 3:
                pause_until = ts + 3 * 14_400_000
                streak = 0
        else:
            streak = 0
        del pos[sym]

    active_syms = list(idx_maps.keys())

    for ti in range(t_len):
        ts = int(timeline[ti])

        # 1. Execute pending orders at bar open
        if pending:
            for sym in list(pending.keys()):
                exec_ts, d, sd, ec, tp_m, a_m = pending[sym]
                if ts < exec_ts:
                    continue
                del pending[sym]
                if sym in pos or len(pos) >= max_positions or ts < cooldown.get(sym, 0) or ts < pause_until:
                    continue
                idx = idx_maps[sym].get(ts)
                if idx is None or idx == 0:
                    continue
                eq = cash
                for psym, pv in pos.items():
                    pi = idx_maps[psym].get(ts)
                    mk = float(arrays_map[psym]["o"][pi]) if pi is not None else pv[2]
                    eq += pv[5] + ((mk - pv[2]) * pv[4] if pv[0] == 1 else (pv[2] - mk) * pv[4]) - pv[8]
                if eq <= 0 or eq <= peak * 0.90:
                    continue
                # Rolling 24h & 7d realized loss limits
                dpnl = 0.0
                wpnl = 0.0
                for j in range(len(trade_exits) - 1, -1, -1):
                    dt_ms = ts - trade_exits[j]
                    if dt_ms > 7 * 86_400_000:
                        break
                    wpnl += trade_pnls[j]
                    if dt_ms <= 86_400_000:
                        dpnl += trade_pnls[j]
                if (dpnl < 0 and -dpnl >= (eq - dpnl) * 0.015) or (wpnl < 0 and -wpnl >= (eq - wpnl) * 0.04):
                    continue
                dd = (peak - eq) / peak if peak > 0 else 0.0
                rp = base_risk_pct * (0.5 if dd >= 0.06 else (0.75 if dd >= 0.03 else 1.0))
                rp = min(rp, max_risk_pct)
                open_r = sum(pv[6] for pv in pos.values())
                budget = min(eq * rp, eq * max_open_risk_pct - open_r)
                if budget <= 0 or cash <= 10.0:
                    continue
                arr = arrays_map[sym]
                raw_o = float(arr["o"][idx])
                bar_h = float(arr["h"][idx - 1])
                bar_l = float(arr["l"][idx - 1])
                if raw_o <= 0 or sd <= 0 or sd / raw_o > 0.12:
                    continue
                hv = (bar_h - bar_l) / float(arr["c"][idx - 1]) > 0.03
                sl = (hvol_slip if hv else slip_rate) + half_spread
                ep = raw_o * (1.0 + sl) if d == 1 else raw_o * (1.0 - sl)
                sp = ep - sd if d == 1 else ep + sd
                if d == 1 and sp <= 0:
                    continue
                qty = min(budget / sd, cash / (ep * (1.0 + fee_rate)))
                notional = qty * ep
                if notional < 10.0:
                    continue
                efee = notional * fee_rate
                if cash < notional + efee:
                    continue
                cash -= notional + efee
                tp = (ep + sd * tp_m if d == 1 else ep - sd * tp_m) if tp_m > 0 else 0.0
                # [0:dir, 1:entry_ts, 2:entry_p, 3:stop_p, 4:qty, 5:notional, 6:risk$, 7:entry_fee, 8:fund, 9:eslip, 10:hi, 11:lo, 12:ec, 13:tp, 14:amult, 15:entry_idx, 16:last_fund_ts]
                p = [d, ts, ep, sp, qty, notional, qty * sd, efee, 0.0, abs(ep - raw_o) * qty, bar_h, bar_l, ec, tp, a_m, idx, ts]
                pos[sym] = p
                if (d == 1 and bar_l <= sp) or (d == -1 and bar_h >= sp):
                    close_p(sym, p, sp, ts, hv)

        # 2. Manage open positions
        if pos:
            for sym in list(pos.keys()):
                p = pos[sym]
                if p[1] == ts:
                    continue
                idx = idx_maps[sym].get(ts)
                if idx is None or idx == 0:
                    continue
                arr = arrays_map[sym]
                bo, bh, bl, bc = float(arr["o"][idx]), float(arr["h"][idx]), float(arr["l"][idx]), float(arr["c"][idx])
                hv = (float(arr["h"][idx - 1]) - float(arr["l"][idx - 1])) / max(float(arr["c"][idx - 1]), 1e-12) > 0.03
                d = p[0]
                if ts - p[16] >= 28_800_000:
                    rt = fund_rate_at(sym, ts)
                    if short_funding in ("0.01", "0.03"):
                        fc = abs(p[5] * rt) if d == -1 else 0.0
                    else:
                        fc = p[5] * rt if d == 1 else -p[5] * rt
                    p[8] += fc
                    p[16] = ts
                if d == 1:
                    if bl <= p[3]:
                        close_p(sym, p, min(bo, p[3]), ts, hv)
                        continue
                    if p[13] > 0 and bh >= p[13]:
                        close_p(sym, p, p[13], ts, hv)
                        continue
                else:
                    if bh >= p[3]:
                        close_p(sym, p, max(bo, p[3]), ts, hv)
                        continue
                    if p[13] > 0 and bl <= p[13]:
                        close_p(sym, p, p[13], ts, hv)
                        continue
                ec = p[12]
                if ec == 2:
                    if d == 1 and bc < float(arr["ll10"][idx]):
                        close_p(sym, p, bc, ts, hv)
                        continue
                    if d == -1 and bc > float(arr["hh10"][idx]):
                        close_p(sym, p, bc, ts, hv)
                        continue
                if idx - p[15] >= (30 if ec == 4 else 120):
                    close_p(sym, p, bc, ts, hv)
                    continue
                if bh > p[10]:
                    p[10] = bh
                if bl < p[11]:
                    p[11] = bl
                if ec == 0 and idx >= 5:
                    p[3] = max(p[3], float(arr["l"][idx - 4 : idx + 1].min())) if d == 1 else min(p[3], float(arr["h"][idx - 4 : idx + 1].max()))
                elif ec == 1 and idx >= 20:
                    p[3] = max(p[3], float(arr["l"][idx - 19 : idx + 1].min())) if d == 1 else min(p[3], float(arr["h"][idx - 19 : idx + 1].max()))
                elif ec == 3:
                    a_now = float(arr["atr"][idx])
                    if a_now > 0:
                        p[3] = max(p[3], p[10] - p[14] * a_now) if d == 1 else min(p[3], p[11] + p[14] * a_now)

        # 3. Schedule new signals (bar T close -> T+1 open)
        if len(pos) + len(pending) < max_positions * 2:
            for sym in active_syms:
                if sym in pos or sym in pending or ts < cooldown.get(sym, 0):
                    continue
                idx = idx_maps[sym].get(ts)
                if idx is None or idx + 1 + delay_bars >= len(arrays_map[sym]["ts"]):
                    continue
                d_arr, sd_arr, ec_arr, tp_arr, am_arr = signals_map[sym]
                d = int(d_arr[idx])
                if d == 0:
                    continue
                if missed_prob > 0.0 and rng.random() < missed_prob:
                    continue
                exec_ts = int(arrays_map[sym]["ts"][idx + 1 + delay_bars])
                pending[sym] = (exec_ts, d, float(sd_arr[idx]), int(ec_arr[idx]), float(tp_arr[idx]), float(am_arr[idx]))

        if pos:
            exp_bars += 1
        eq = cash
        for psym, pv in pos.items():
            pi = idx_maps[psym].get(ts)
            mk = float(arrays_map[psym]["o"][pi]) if pi is not None else pv[2]
            eq += pv[5] + ((mk - pv[2]) * pv[4] if pv[0] == 1 else (pv[2] - mk) * pv[4]) - pv[8]
        if eq > peak:
            peak = eq
        eq_vals[ti] = eq

    # Force close remaining positions
    last_ts = int(timeline[-1])
    for sym in list(pos.keys()):
        close_p(sym, pos[sym], float(arrays_map[sym]["c"][-1]), last_ts, False)
    eq_vals[-1] = cash

    final_eq = float(eq_vals[-1])
    net_profit = final_eq - initial_capital
    ret_pct = net_profit / initial_capital * 100.0
    days = max(1.0, (timeline[-1] - timeline[0]) / 86_400_000.0)
    years = max(days / 365.25, 0.05)
    cagr = ((max(final_eq, 1e-6) / initial_capital) ** (1.0 / years) - 1.0) * 100.0
    rmax = np.maximum.accumulate(eq_vals)
    dd_pct = float(np.max((rmax - eq_vals) / np.where(rmax > 0, rmax, 1.0)) * 100.0)
    # Daily approx (every 6th 4h bar)
    d_eq = eq_vals[::6]
    dret = np.diff(d_eq) / np.where(d_eq[:-1] > 0, d_eq[:-1], 1.0) if len(d_eq) > 3 else np.array([])
    sharpe = float(np.mean(dret) / np.std(dret, ddof=1) * math.sqrt(365.25)) if len(dret) > 2 and np.std(dret, ddof=1) > 1e-12 else 0.0
    neg = dret[dret < 0]
    down_s = float(np.sqrt(np.mean(neg ** 2))) if len(neg) > 0 else 0.0
    sortino = float(np.mean(dret) / down_s * math.sqrt(365.25)) if down_s > 1e-12 else 0.0

    nt = len(trade_pnls)
    if nt == 0:
        return {"strategy": strategy_name, "trades": 0, "total_return_pct": round(ret_pct, 2), "cagr_pct": round(cagr, 2), "net_profit": 0.0, "gross_profit": 0.0, "gross_loss": 0.0, "win_rate_pct": 0.0, "profit_factor": 0.0, "expectancy_usd": 0.0, "expectancy_r": 0.0, "max_drawdown_pct": round(dd_pct, 2), "sharpe": 0.0, "sortino": 0.0, "calmar": 0.0, "recovery_factor": 0.0, "avg_win": 0.0, "avg_loss": 0.0, "worst_trade": 0.0, "max_consec_losses": 0, "avg_hold_hours": 0.0, "exposure_pct": 0.0, "total_fees": 0.0, "total_funding": 0.0, "total_slippage": 0.0, "final_equity": round(final_eq, 2), "ci_low_return_pct": 0.0, "ci_high_return_pct": 0.0, "mc_max_dd_p95_pct": 0.0}, [], []

    pnls = np.array(trade_pnls, dtype=np.float64)
    wins = pnls[pnls > 0]
    losses = pnls[pnls <= 0]
    gp = float(wins.sum())
    gl = float(abs(losses.sum()))
    pf = gp / gl if gl > 0 else (99.9 if gp > 0 else 0.0)
    ms = cs = 0
    for x in pnls:
        if x <= 0:
            cs += 1
            ms = max(ms, cs)
        else:
            cs = 0

    # 300-run Block Bootstrap CI
    brng = np.random.default_rng(42)
    bsize = min(5, max(1, nt // 10))
    bt_ret = np.empty(300)
    bt_dd = np.empty(300)
    for b in range(300):
        idx_b = brng.integers(0, max(1, nt - bsize + 1), size=(nt // bsize) + 1)
        samp = np.concatenate([pnls[k : k + bsize] for k in idx_b])[:nt]
        eqb = initial_capital + np.cumsum(samp)
        bt_ret[b] = (eqb[-1] - initial_capital) / initial_capital * 100.0
        pkb = np.maximum.accumulate(np.maximum(initial_capital, eqb))
        bt_dd[b] = float(np.max((pkb - eqb) / pkb) * 100.0)

    metrics = {
        "strategy": strategy_name,
        "trades": nt,
        "total_return_pct": round(ret_pct, 2),
        "cagr_pct": round(cagr, 2),
        "net_profit": round(net_profit, 2),
        "gross_profit": round(gp, 2),
        "gross_loss": round(gl, 2),
        "win_rate_pct": round(len(wins) / nt * 100.0, 2),
        "profit_factor": round(min(pf, 99.9), 3),
        "expectancy_usd": round(float(pnls.mean()), 2),
        "expectancy_r": round(float(np.mean(trade_rs)), 4),
        "max_drawdown_pct": round(dd_pct, 2),
        "sharpe": round(sharpe, 3),
        "sortino": round(sortino, 3),
        "calmar": round(cagr / dd_pct, 3) if dd_pct > 0.01 else 0.0,
        "recovery_factor": round(net_profit / (dd_pct / 100.0 * initial_capital), 3) if dd_pct > 0.01 else 0.0,
        "avg_win": round(float(wins.mean()), 2) if len(wins) else 0.0,
        "avg_loss": round(float(losses.mean()), 2) if len(losses) else 0.0,
        "worst_trade": round(float(pnls.min()), 2),
        "max_consec_losses": ms,
        "avg_hold_hours": round(float(np.mean(trade_holds)), 1),
        "exposure_pct": round(exp_bars / max(1, t_len) * 100.0, 2),
        "total_fees": round(total_fees, 2),
        "total_funding": round(total_fund, 2),
        "total_slippage": round(total_slip, 2),
        "final_equity": round(final_eq, 2),
        "ci_low_return_pct": round(float(np.percentile(bt_ret, 2.5)), 2),
        "ci_high_return_pct": round(float(np.percentile(bt_ret, 97.5)), 2),
        "mc_max_dd_p95_pct": round(float(np.percentile(bt_dd, 95)), 2),
    }
    step = max(1, t_len // 120)
    curve = [(int(timeline[k]), float(eq_vals[k])) for k in range(0, t_len, step)]
    return metrics, trade_pnls, curve
