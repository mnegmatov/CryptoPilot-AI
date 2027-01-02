"""Conservative event-driven multi-asset portfolio simulator & 27-metric evaluator.

Strictly causal: signals computed on closed bar T execute at bar T+1 OPEN with adverse
slippage, half-spread, taker fees, real perpetual funding (when available) or conservative
funding scenarios, gap-aware stops, conservative stop-first intrabar conflict resolution,
zero leverage (<=100% notional), max 2 positions, and strict Risk Manager caps.
"""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from typing import Callable, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd


@dataclass
class SimConfig:
    initial_capital: float = 10_000.0
    base_risk_pct: float = 0.0025      # 0.25%
    max_risk_pct: float = 0.005        # 0.50%
    max_open_risk_pct: float = 0.01    # 1.00%
    max_positions: int = 2
    max_daily_loss_pct: float = 0.015  # 1.50%
    max_weekly_loss_pct: float = 0.04  # 4.00%
    max_drawdown_pct: float = 0.10     # 10.0%
    fee_rate: float = 0.0005           # 0.05% taker per side
    slippage_rate: float = 0.0005      # 0.05% normal
    high_vol_slippage: float = 0.0015  # 0.15% high vol bar (>3% range)
    half_spread: float = 0.0002        # 0.02% half-spread
    min_notional: float = 10.0
    short_funding_scenario: str = "real"  # "real" | "0" | "0.01" | "0.03" (% per 8h)
    delay_bars: int = 0                # 0 = next bar open, 1 = extra 4h delay stress
    missed_signal_prob: float = 0.0    # stress test random signal skip
    cooldown_bars: int = 3
    loss_streak_limit: int = 3
    loss_streak_cooldown: int = 3
    enforce_risk_limits: bool = True
    seed: int = 42


@dataclass
class TradeRecord:
    asset: str
    strategy: str
    direction: str
    entry_ts: int
    exit_ts: int
    entry_price: float
    exit_price: float
    stop_price: float
    qty: float
    notional: float
    risk_dollar: float
    gross_pnl: float
    fees: float
    slippage: float
    funding: float
    net_pnl: float
    r_multiple: float
    exit_reason: str
    regime: str
    holding_hours: float


@dataclass
class OpenPos:
    asset: str
    strategy: str
    direction: str  # "LONG" | "SHORT"
    entry_ts: int
    entry_bar_idx: int
    entry_price: float
    stop_price: float
    initial_stop: float
    qty: float
    notional: float
    risk_dollar: float
    entry_fee: float
    entry_slippage: float
    funding_accrued: float
    highest: float
    lowest: float
    regime: str
    exit_mode: str  # "swing5" | "swing20" | "channel10" | "atr_trail" | "tp_sl"
    tp_price: Optional[float] = None
    atr_mult: float = 2.5
    max_hold_bars: int = 120
    last_funding_ts: int = 0


def round_qty(qty: float, price: float) -> float:
    if price >= 1000:
        return math.floor(qty * 10000) / 10000
    if price >= 10:
        return math.floor(qty * 1000) / 1000
    if price >= 1:
        return math.floor(qty * 100) / 100
    return math.floor(qty * 10) / 10


def compute_funding_rate_at(
    funding_map: Optional[Dict[str, Tuple[np.ndarray, np.ndarray]]],
    asset: str,
    ts: int,
    scenario: str,
) -> float:
    """Returns per-8h funding rate. Positive means LONG pays SHORT."""
    if scenario == "0":
        return 0.0
    if scenario == "0.01":
        return -0.0001  # Conservative penalty against SHORT (+0.01% cost / 8h)
    if scenario == "0.03":
        return -0.0003  # Severe stress penalty against SHORT (+0.03% cost / 8h)
    if funding_map and asset in funding_map:
        f_ts, f_rate = funding_map[asset]
        idx = np.searchsorted(f_ts, ts, side="right") - 1
        if idx >= 0:
            return float(f_rate[idx])
    return -0.0001  # Conservative fallback when real funding unavailable


def run_portfolio_sim(
    assets_data: Dict[str, pd.DataFrame],
    signal_fn: Callable[[str, pd.DataFrame, int], Optional[Dict]],
    cfg: SimConfig,
    start_ts: int,
    end_ts: int,
    funding_map: Optional[Dict[str, Tuple[np.ndarray, np.ndarray]]] = None,
    allowed_regimes: Optional[set] = None,
    signal_gate_fn: Optional[Callable[[Dict, str, pd.DataFrame, int], bool]] = None,
    strategy_name: str = "strategy",
) -> Tuple[Dict, List[TradeRecord], List[Tuple[int, float]]]:
    rng = np.random.default_rng(cfg.seed)
    # Build aligned timestamp union inside [start_ts, end_ts]
    ts_to_idx: Dict[str, Dict[int, int]] = {}
    all_ts = set()
    for sym, df in assets_data.items():
        t_arr = df["timestamp"].to_numpy(dtype=np.int64)
        mask = (t_arr >= start_ts) & (t_arr <= end_ts)
        idxs = np.where(mask)[0]
        if len(idxs) == 0:
            continue
        ts_to_idx[sym] = {int(t_arr[i]): int(i) for i in idxs}
        all_ts.update(int(t_arr[i]) for i in idxs)

    timeline = sorted(all_ts)
    if not timeline:
        return empty_metrics(cfg.initial_capital, strategy_name), [], []

    cash = cfg.initial_capital
    peak_equity = cfg.initial_capital
    positions: Dict[str, OpenPos] = {}
    pending_orders: Dict[str, Tuple[int, Dict]] = {}  # sym -> (exec_ts, signal)
    trades: List[TradeRecord] = []
    equity_curve: List[Tuple[int, float]] = []
    cooldown_until: Dict[str, int] = {}
    loss_streak = 0
    streak_pause_until = 0
    exposure_bars = 0
    total_bars = len(timeline)

    def current_equity(ts: int, price_column: str = "close") -> float:
        eq = cash
        for sym, pos in positions.items():
            idx = ts_to_idx.get(sym, {}).get(ts)
            if idx is None:
                mark = pos.entry_price
            else:
                mark = float(assets_data[sym][price_column].iat[idx])
            upnl = (mark - pos.entry_price) * pos.qty if pos.direction == "LONG" else (pos.entry_price - mark) * pos.qty
            eq += pos.notional + upnl - pos.funding_accrued
        return eq

    def close_pos(sym: str, pos: OpenPos, raw_exit: float, exit_ts: int, reason: str, is_high_vol: bool):
        nonlocal cash, loss_streak, streak_pause_until
        slip_r = (cfg.high_vol_slippage if is_high_vol else cfg.slippage_rate) + cfg.half_spread
        exit_price = raw_exit * (1.0 - slip_r) if pos.direction == "LONG" else raw_exit * (1.0 + slip_r)
        exit_slip = abs(exit_price - raw_exit) * pos.qty
        exit_fee = exit_price * pos.qty * cfg.fee_rate
        gross = (exit_price - pos.entry_price) * pos.qty if pos.direction == "LONG" else (pos.entry_price - exit_price) * pos.qty
        net = gross - pos.entry_fee - exit_fee - pos.funding_accrued
        cash += pos.notional + gross - exit_fee - pos.funding_accrued
        r_mult = net / pos.risk_dollar if pos.risk_dollar > 0 else 0.0
        trades.append(TradeRecord(
            asset=sym,
            strategy=pos.strategy,
            direction=pos.direction,
            entry_ts=pos.entry_ts,
            exit_ts=exit_ts,
            entry_price=pos.entry_price,
            exit_price=exit_price,
            stop_price=pos.stop_price,
            qty=pos.qty,
            notional=pos.notional,
            risk_dollar=pos.risk_dollar,
            gross_pnl=gross,
            fees=pos.entry_fee + exit_fee,
            slippage=pos.entry_slippage + exit_slip,
            funding=pos.funding_accrued,
            net_pnl=net,
            r_multiple=r_mult,
            exit_reason=reason,
            regime=pos.regime,
            holding_hours=(exit_ts - pos.entry_ts) / 3_600_000.0,
        ))
        cooldown_until[sym] = exit_ts + cfg.cooldown_bars * 14_400_000
        if net < 0:
            loss_streak += 1
            if cfg.enforce_risk_limits and loss_streak >= cfg.loss_streak_limit:
                streak_pause_until = exit_ts + cfg.loss_streak_cooldown * 14_400_000
                loss_streak = 0
        else:
            loss_streak = 0
        del positions[sym]

    def can_open_risk_ok(ts: int, eq: float) -> Tuple[bool, float]:
        if not cfg.enforce_risk_limits:
            return True, cfg.max_risk_pct
        if eq <= 0 or eq <= peak_equity * (1.0 - cfg.max_drawdown_pct):
            return False, 0.0
        if ts < streak_pause_until:
            return False, 0.0
        day_pnl = sum(t.net_pnl for t in trades if t.exit_ts > ts - 86_400_000)
        if day_pnl < 0 and -day_pnl >= (eq - day_pnl) * cfg.max_daily_loss_pct:
            return False, 0.0
        wk_pnl = sum(t.net_pnl for t in trades if t.exit_ts > ts - 7 * 86_400_000)
        if wk_pnl < 0 and -wk_pnl >= (eq - wk_pnl) * cfg.max_weekly_loss_pct:
            return False, 0.0
        # Automatic drawdown de-risking
        dd = (peak_equity - eq) / peak_equity if peak_equity > 0 else 0.0
        risk_pct = cfg.base_risk_pct
        if dd >= 0.06:
            risk_pct = max(0.001, risk_pct * 0.5)
        elif dd >= 0.03:
            risk_pct = max(0.0015, risk_pct * 0.75)
        return True, min(risk_pct, cfg.max_risk_pct)

    for ts in timeline:
        # 1. Execute pending orders at this bar's OPEN (T+1 strictly causal)
        for sym in list(pending_orders.keys()):
            exec_ts, sig = pending_orders[sym]
            if ts < exec_ts:
                continue
            del pending_orders[sym]
            if sym in positions or len(positions) >= cfg.max_positions:
                continue
            idx = ts_to_idx.get(sym, {}).get(ts)
            if idx is None or idx == 0:
                continue
            if ts < cooldown_until.get(sym, 0):
                continue
            eq = current_equity(ts, price_column="open")
            ok, risk_pct = can_open_risk_ok(ts, eq)
            if not ok:
                continue
            if "risk_scale" in sig:
                risk_pct = min(cfg.max_risk_pct, max(0.001, risk_pct * float(sig["risk_scale"])))
            open_risk = sum(p.risk_dollar for p in positions.values())
            budget = min(eq * risk_pct, eq * cfg.max_open_risk_pct - open_risk)
            if budget <= 0 or cash <= cfg.min_notional:
                continue

            row = assets_data[sym].iloc[idx]
            raw_open = float(row["open"])
            prev_atr = float(assets_data[sym]["atr14"].iat[idx - 1])
            if not np.isfinite(raw_open) or raw_open <= 0 or not np.isfinite(prev_atr) or prev_atr <= 0:
                continue
            prev_bar = assets_data[sym].iloc[idx - 1]
            is_hvol = (float(prev_bar["high"]) - float(prev_bar["low"])) / float(prev_bar["close"]) > 0.03
            slip_r = (cfg.high_vol_slippage if is_hvol else cfg.slippage_rate) + cfg.half_spread
            direction = sig["direction"]
            entry_price = raw_open * (1.0 + slip_r) if direction == "LONG" else raw_open * (1.0 - slip_r)
            stop_dist = float(sig["stop_dist"])
            if stop_dist <= 0 or stop_dist / entry_price > 0.12:
                continue
            stop_price = entry_price - stop_dist if direction == "LONG" else entry_price + stop_dist
            if direction == "LONG" and stop_price <= 0:
                continue
            raw_qty = min(budget / stop_dist, cash / (entry_price * (1.0 + cfg.fee_rate)))
            qty = round_qty(raw_qty, entry_price)
            notional = qty * entry_price
            if qty <= 0 or notional < cfg.min_notional:
                continue
            entry_fee = notional * cfg.fee_rate
            if cash < notional + entry_fee:
                continue
            entry_slip = abs(entry_price - raw_open) * qty
            cash -= notional + entry_fee
            tp_price = None
            if sig.get("tp_mult"):
                tp_price = entry_price + stop_dist * sig["tp_mult"] if direction == "LONG" else entry_price - stop_dist * sig["tp_mult"]
            pos = OpenPos(
                asset=sym,
                strategy=sig.get("strategy", strategy_name),
                direction=direction,
                entry_ts=ts,
                entry_bar_idx=idx,
                entry_price=entry_price,
                stop_price=stop_price,
                initial_stop=stop_price,
                qty=qty,
                notional=notional,
                risk_dollar=qty * stop_dist,
                entry_fee=entry_fee,
                entry_slippage=entry_slip,
                funding_accrued=0.0,
                highest=float(row["high"]),
                lowest=float(row["low"]),
                regime=str(sig.get("regime", "UNKNOWN")),
                exit_mode=str(sig.get("exit_mode", "swing5")),
                tp_price=tp_price,
                atr_mult=float(sig.get("atr_mult", 2.5)),
                max_hold_bars=int(sig.get("max_hold_bars", 120)),
                last_funding_ts=ts,
            )
            positions[sym] = pos
            # Conservative same-bar stop check on entry bar
            bar_h, bar_l = float(row["high"]), float(row["low"])
            if direction == "LONG" and bar_l <= pos.stop_price:
                close_pos(sym, pos, pos.stop_price, ts, "STOP_LOSS", is_hvol)
            elif direction == "SHORT" and bar_h >= pos.stop_price:
                close_pos(sym, pos, pos.stop_price, ts, "STOP_LOSS", is_hvol)

        # 2. Manage open positions (funding, stop-first conflict, trailing update at bar close)
        for sym in list(positions.keys()):
            idx = ts_to_idx.get(sym, {}).get(ts)
            if idx is None or idx == 0:
                continue
            pos = positions[sym]
            if pos.entry_ts == ts:
                continue  # Already handled entry bar above
            df = assets_data[sym]
            row = df.iloc[idx]
            bar_o, bar_h, bar_l, bar_c = float(row["open"]), float(row["high"]), float(row["low"]), float(row["close"])
            prev_bar = df.iloc[idx - 1]
            is_hvol = (float(prev_bar["high"]) - float(prev_bar["low"])) / max(float(prev_bar["close"]), 1e-12) > 0.03

            # Accrue 8h funding every 2x 4h bars
            if ts - pos.last_funding_ts >= 8 * 3_600_000:
                rate = compute_funding_rate_at(funding_map, sym, ts, cfg.short_funding_scenario)
                # Positive funding: LONG pays, SHORT receives (except negative synthetic stress penalty)
                cost = pos.notional * rate if pos.direction == "LONG" else -pos.notional * rate
                if cfg.short_funding_scenario in ("0.01", "0.03") and pos.direction == "SHORT":
                    cost = abs(cost)  # Ensure stress scenario strictly penalizes SHORT
                pos.funding_accrued += cost
                pos.last_funding_ts = ts

            # Stop-loss ALWAYS checked BEFORE target (conservative intrabar ordering)
            if pos.direction == "LONG":
                if bar_l <= pos.stop_price:
                    raw_exit = min(bar_o, pos.stop_price)
                    reason = "TRAILING_STOP" if pos.stop_price > pos.initial_stop else "STOP_LOSS"
                    close_pos(sym, pos, raw_exit, ts, reason, is_hvol)
                    continue
                if pos.tp_price is not None and bar_h >= pos.tp_price:
                    close_pos(sym, pos, pos.tp_price, ts, "TAKE_PROFIT", is_hvol)
                    continue
            else:
                if bar_h >= pos.stop_price:
                    raw_exit = max(bar_o, pos.stop_price)
                    reason = "TRAILING_STOP" if pos.stop_price < pos.initial_stop else "STOP_LOSS"
                    close_pos(sym, pos, raw_exit, ts, reason, is_hvol)
                    continue
                if pos.tp_price is not None and bar_l <= pos.tp_price:
                    close_pos(sym, pos, pos.tp_price, ts, "TAKE_PROFIT", is_hvol)
                    continue

            # Channel exit / max hold check at closed bar
            if pos.exit_mode == "channel10":
                ll10 = float(df["ll10_prev"].iat[idx])
                hh10 = float(df["hh10_prev"].iat[idx])
                if pos.direction == "LONG" and np.isfinite(ll10) and bar_c < ll10:
                    close_pos(sym, pos, bar_c, ts, "CHANNEL_EXIT", is_hvol)
                    continue
                if pos.direction == "SHORT" and np.isfinite(hh10) and bar_c > hh10:
                    close_pos(sym, pos, bar_c, ts, "CHANNEL_EXIT", is_hvol)
                    continue

            if idx - pos.entry_bar_idx >= pos.max_hold_bars:
                close_pos(sym, pos, bar_c, ts, "TIME_EXIT", is_hvol)
                continue

            # Update trailing stop strictly AFTER bar close (effective next bar)
            pos.highest = max(pos.highest, bar_h)
            pos.lowest = min(pos.lowest, bar_l)
            atr_now = float(df["atr14"].iat[idx])
            if pos.exit_mode == "swing5" and idx >= 5:
                if pos.direction == "LONG":
                    sw = float(df["low"].iloc[idx - 4 : idx + 1].min())
                    pos.stop_price = max(pos.stop_price, sw)
                else:
                    sw = float(df["high"].iloc[idx - 4 : idx + 1].max())
                    pos.stop_price = min(pos.stop_price, sw)
            elif pos.exit_mode == "swing20" and idx >= 20:
                if pos.direction == "LONG":
                    sw = float(df["low"].iloc[idx - 19 : idx + 1].min())
                    pos.stop_price = max(pos.stop_price, sw)
                else:
                    sw = float(df["high"].iloc[idx - 19 : idx + 1].max())
                    pos.stop_price = min(pos.stop_price, sw)
            elif pos.exit_mode == "atr_trail" and np.isfinite(atr_now) and atr_now > 0:
                if pos.direction == "LONG":
                    pos.stop_price = max(pos.stop_price, pos.highest - pos.atr_mult * atr_now)
                else:
                    pos.stop_price = min(pos.stop_price, pos.lowest + pos.atr_mult * atr_now)

        # 3. Generate new signals at bar T CLOSE -> schedule for bar T+1 OPEN
        for sym, df in assets_data.items():
            if sym in positions or sym in pending_orders:
                continue
            idx = ts_to_idx.get(sym, {}).get(ts)
            if idx is None or idx < 210 or idx + 1 + cfg.delay_bars >= len(df):
                continue
            if ts < cooldown_until.get(sym, 0):
                continue
            sig = signal_fn(sym, df, idx)
            if sig is None:
                continue
            regime = str(df["regime"].iat[idx])
            if allowed_regimes is not None and regime not in allowed_regimes:
                continue
            if cfg.missed_signal_prob > 0.0 and rng.random() < cfg.missed_signal_prob:
                continue
            sig["regime"] = regime
            if signal_gate_fn is not None and not signal_gate_fn(sig, sym, df, idx):
                continue
            exec_ts = int(df["timestamp"].iat[idx + 1 + cfg.delay_bars])
            pending_orders[sym] = (exec_ts, sig)

        if positions:
            exposure_bars += 1
        eq = current_equity(ts)
        if eq > peak_equity:
            peak_equity = eq
        equity_curve.append((ts, eq))

    # Close any remaining open positions at end of period (mark-to-market liquidation)
    for sym in list(positions.keys()):
        df = assets_data[sym]
        last_ts = timeline[-1]
        idx = ts_to_idx.get(sym, {}).get(last_ts)
        if idx is None:
            idx = len(df) - 1
        close_pos(sym, positions[sym], float(df["close"].iat[idx]), last_ts, "END_OF_TEST", False)

    metrics = compute_metrics(trades, equity_curve, cfg.initial_capital, exposure_bars / max(1, total_bars), strategy_name)
    return metrics, trades, equity_curve


def empty_metrics(initial: float, name: str) -> Dict:
    return {
        "strategy": name, "trades": 0, "total_return_pct": 0.0, "cagr_pct": 0.0,
        "net_profit": 0.0, "gross_profit": 0.0, "gross_loss": 0.0, "win_rate_pct": 0.0,
        "profit_factor": 0.0, "expectancy_usd": 0.0, "expectancy_r": 0.0,
        "max_drawdown_pct": 0.0, "sharpe": 0.0, "sortino": 0.0, "calmar": 0.0,
        "recovery_factor": 0.0, "avg_win": 0.0, "avg_loss": 0.0, "avg_r": 0.0,
        "worst_trade": 0.0, "max_consec_losses": 0, "avg_hold_hours": 0.0,
        "exposure_pct": 0.0, "total_fees": 0.0, "total_funding": 0.0, "total_slippage": 0.0,
        "final_equity": initial, "ci_low_return_pct": 0.0, "ci_high_return_pct": 0.0,
        "mc_p5_equity": initial, "mc_p95_equity": initial, "mc_max_dd_p95_pct": 0.0,
    }


def compute_metrics(
    trades: List[TradeRecord],
    equity_curve: List[Tuple[int, float]],
    initial: float,
    exposure_frac: float,
    name: str,
) -> Dict:
    if not equity_curve:
        return empty_metrics(initial, name)

    eq_vals = np.array([e for _, e in equity_curve], dtype=np.float64)
    ts_vals = np.array([t for t, _ in equity_curve], dtype=np.int64)
    final_eq = float(eq_vals[-1])
    net_profit = final_eq - initial
    total_ret = (net_profit / initial) * 100.0
    days = max(1.0, (ts_vals[-1] - ts_vals[0]) / 86_400_000.0)
    years = days / 365.25
    cagr = ((max(final_eq, 1e-6) / initial) ** (1.0 / max(years, 0.05)) - 1.0) * 100.0

    # Max drawdown from equity curve
    running_max = np.maximum.accumulate(eq_vals)
    dd_arr = (running_max - eq_vals) / np.where(running_max > 0, running_max, 1.0) * 100.0
    max_dd = float(np.max(dd_arr))

    # Daily equity returns for Sharpe/Sortino
    eq_df = pd.DataFrame({"ts": pd.to_datetime(ts_vals, unit="ms", utc=True), "eq": eq_vals})
    daily_eq = eq_df.set_index("ts").resample("1D").last().ffill()["eq"]
    dret = daily_eq.pct_change().dropna().to_numpy(dtype=np.float64)
    sharpe = float(np.mean(dret) / np.std(dret, ddof=1) * math.sqrt(365.25)) if len(dret) > 2 and np.std(dret, ddof=1) > 1e-12 else 0.0
    neg = dret[dret < 0]
    down_std = float(np.sqrt(np.mean(neg ** 2))) if len(neg) > 0 else 0.0
    sortino = float(np.mean(dret) / down_std * math.sqrt(365.25)) if down_std > 1e-12 else 0.0
    calmar = cagr / max_dd if max_dd > 0.01 else 0.0
    recovery = net_profit / (max_dd / 100.0 * initial) if max_dd > 0.01 else 0.0

    n_trades = len(trades)
    if n_trades == 0:
        m = empty_metrics(initial, name)
        m["final_equity"] = round(final_eq, 2)
        m["max_drawdown_pct"] = round(max_dd, 2)
        return m

    pnls = np.array([t.net_pnl for t in trades], dtype=np.float64)
    rs = np.array([t.r_multiple for t in trades], dtype=np.float64)
    wins = pnls[pnls > 0]
    losses = pnls[pnls <= 0]
    gross_profit = float(np.sum(wins))
    gross_loss = float(np.abs(np.sum(losses)))
    pf = gross_profit / gross_loss if gross_loss > 0 else (99.9 if gross_profit > 0 else 0.0)
    win_rate = (len(wins) / n_trades) * 100.0
    avg_win = float(np.mean(wins)) if len(wins) else 0.0
    avg_loss = float(np.mean(losses)) if len(losses) else 0.0
    worst = float(np.min(pnls))

    max_streak = cur = 0
    for p in pnls:
        if p <= 0:
            cur += 1
            max_streak = max(max_streak, cur)
        else:
            cur = 0

    # Fast Block Bootstrap & Monte Carlo on trade PnLs (500 resamples)
    rng = np.random.default_rng(42)
    block = min(5, max(1, n_trades // 10))
    boot_totals = np.empty(500)
    mc_dds = np.empty(500)
    for b in range(500):
        sampled = []
        while len(sampled) < n_trades:
            s_idx = int(rng.integers(0, max(1, n_trades - block + 1)))
            sampled.extend(pnls[s_idx : s_idx + block])
        arr = np.array(sampled[:n_trades])
        eq_b = initial + np.cumsum(arr)
        boot_totals[b] = eq_b[-1]
        pk = np.maximum.accumulate(np.maximum(initial, eq_b))
        mc_dds[b] = float(np.max((pk - eq_b) / pk) * 100.0)

    ci_lo = float((np.percentile(boot_totals, 2.5) - initial) / initial * 100.0)
    ci_hi = float((np.percentile(boot_totals, 97.5) - initial) / initial * 100.0)

    return {
        "strategy": name,
        "trades": n_trades,
        "total_return_pct": round(total_ret, 2),
        "cagr_pct": round(cagr, 2),
        "net_profit": round(net_profit, 2),
        "gross_profit": round(gross_profit, 2),
        "gross_loss": round(gross_loss, 2),
        "win_rate_pct": round(win_rate, 2),
        "profit_factor": round(min(pf, 99.9), 3),
        "expectancy_usd": round(float(np.mean(pnls)), 2),
        "expectancy_r": round(float(np.mean(rs)), 4),
        "max_drawdown_pct": round(max_dd, 2),
        "sharpe": round(sharpe, 3),
        "sortino": round(sortino, 3),
        "calmar": round(calmar, 3),
        "recovery_factor": round(recovery, 3),
        "avg_win": round(avg_win, 2),
        "avg_loss": round(avg_loss, 2),
        "avg_r": round(float(np.mean(rs)), 4),
        "worst_trade": round(worst, 2),
        "max_consec_losses": int(max_streak),
        "avg_hold_hours": round(float(np.mean([t.holding_hours for t in trades])), 1),
        "exposure_pct": round(exposure_frac * 100.0, 2),
        "total_fees": round(float(sum(t.fees for t in trades)), 2),
        "total_funding": round(float(sum(t.funding for t in trades)), 2),
        "total_slippage": round(float(sum(t.slippage for t in trades)), 2),
        "final_equity": round(final_eq, 2),
        "ci_low_return_pct": round(ci_lo, 2),
        "ci_high_return_pct": round(ci_hi, 2),
        "mc_p5_equity": round(float(np.percentile(boot_totals, 5)), 2),
        "mc_p95_equity": round(float(np.percentile(boot_totals, 95)), 2),
        "mc_max_dd_p95_pct": round(float(np.percentile(mc_dds, 95)), 2),
    }


def compute_benchmarks(assets_data: Dict[str, pd.DataFrame], start_ts: int, end_ts: int, initial: float = 10_000.0) -> Dict[str, Dict]:
    out = {}
    for label, syms in [
        ("BTC_BuyHold", ["BTCUSDT"]),
        ("ETH_BuyHold", ["ETHUSDT"]),
        ("EW3_BuyHold", ["BTCUSDT", "ETHUSDT", "SOLUSDT"]),
        ("EW13_BuyHold", list(assets_data.keys())),
    ]:
        series = []
        for s in syms:
            if s not in assets_data:
                continue
            df = assets_data[s]
            sub = df[(df["timestamp"] >= start_ts) & (df["timestamp"] <= end_ts)]
            if len(sub) < 2:
                continue
            ret = sub["close"].to_numpy() / float(sub["close"].iat[0])
            series.append(pd.Series(ret, index=sub["timestamp"].to_numpy()))
        if not series:
            continue
        combined = pd.concat(series, axis=1).sort_index().ffill().bfill()
        eq = combined.mean(axis=1).to_numpy() * initial
        ts = combined.index.to_numpy(dtype=np.int64)
        days = max(1.0, (ts[-1] - ts[0]) / 86_400_000.0)
        cagr = ((eq[-1] / initial) ** (365.25 / days) - 1.0) * 100.0
        pk = np.maximum.accumulate(eq)
        dd = float(np.max((pk - eq) / pk) * 100.0)
        eq_df = pd.DataFrame({"ts": pd.to_datetime(ts, unit="ms", utc=True), "eq": eq}).set_index("ts").resample("1D").last().ffill()["eq"]
        dret = eq_df.pct_change().dropna().to_numpy()
        sharpe = float(np.mean(dret) / np.std(dret, ddof=1) * math.sqrt(365.25)) if len(dret) > 2 and np.std(dret, ddof=1) > 1e-12 else 0.0
        out[label] = {
            "strategy": label,
            "total_return_pct": round((eq[-1] / initial - 1.0) * 100.0, 2),
            "cagr_pct": round(cagr, 2),
            "max_drawdown_pct": round(dd, 2),
            "sharpe": round(sharpe, 3),
            "final_equity": round(float(eq[-1]), 2),
            "net_profit": round(float(eq[-1] - initial), 2),
        }
    out["USDT_Cash"] = {"strategy": "USDT_Cash", "total_return_pct": 0.0, "cagr_pct": 0.0, "max_drawdown_pct": 0.0, "sharpe": 0.0, "final_equity": initial, "net_profit": 0.0}
    return out
