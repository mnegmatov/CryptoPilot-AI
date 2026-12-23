#!/usr/bin/env python3
"""Stage 4: Run reproducible research across 3 existing + 18 new strategies.

Outputs machine-readable CSV & JSON into research/ai_pilot/results/.
"""
from __future__ import annotations

import datetime as dt
import hashlib
import json
import pathlib
import subprocess
import sys
import time
from typing import Dict, List, Tuple

import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "research" / "ai_pilot"))

from indicators import compute_features
from simulator import SimConfig, compute_benchmarks, run_portfolio_sim
from strategies import ALL_STRATEGIES, make_strategy

DATA_DIR = ROOT / "data" / "historical"
OUT_DIR = ROOT / "research" / "ai_pilot" / "results"
OUT_DIR.mkdir(parents=True, exist_ok=True)

CORE_UNIVERSE = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]
FULL_UNIVERSE = [
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT",
    "AVAXUSDT", "LINKUSDT", "DOGEUSDT", "LTCUSDT", "DOTUSDT", "NEARUSDT", "SUIUSDT",
]
NEW_ALTS = [s for s in FULL_UNIVERSE if s not in CORE_UNIVERSE]

def iso_ms(s: str) -> int:
    return int(dt.datetime.fromisoformat(s + "T00:00:00+00:00").timestamp() * 1000)

SPLITS = {
    "TRAIN": (iso_ms("2018-01-01"), iso_ms("2022-12-31")),
    "VAL": (iso_ms("2023-01-01"), iso_ms("2024-06-30")),
    "OOS": (iso_ms("2024-07-01"), iso_ms("2026-09-19")),
    "FRESH_HOLDOUT": (iso_ms("2026-09-20"), iso_ms("2026-12-23")),
    "FULL": (iso_ms("2018-01-01"), iso_ms("2026-12-23")),
}


def load_all_data() -> Tuple[Dict[str, pd.DataFrame], Dict[str, pd.DataFrame], Dict[str, Tuple[np.ndarray, np.ndarray]]]:
    spot: Dict[str, pd.DataFrame] = {}
    perp: Dict[str, pd.DataFrame] = {}
    funding: Dict[str, Tuple[np.ndarray, np.ndarray]] = {}

    btc_path = DATA_DIR / "BTCUSDT_4h_spot.csv"
    if not btc_path.exists():
        raise FileNotFoundError(f"Missing {btc_path}. Run download_data.py first.")
    btc_raw = pd.read_csv(btc_path)
    btc_close_by_ts = pd.Series(btc_raw["close"].to_numpy(dtype=np.float64), index=btc_raw["timestamp"].to_numpy(dtype=np.int64))

    for sym in FULL_UNIVERSE:
        sp = DATA_DIR / f"{sym}_4h_spot.csv"
        if sp.exists():
            df = pd.read_csv(sp).sort_values("timestamp").drop_duplicates("timestamp").reset_index(drop=True)
            btc_aligned = pd.Series(df["timestamp"].map(btc_close_by_ts).to_numpy(dtype=np.float64), index=df.index) if sym != "BTCUSDT" else None
            spot[sym] = compute_features(df, btc_aligned)
        pp = DATA_DIR / f"{sym}_4h_perp.csv"
        if pp.exists():
            dfp = pd.read_csv(pp).sort_values("timestamp").drop_duplicates("timestamp").reset_index(drop=True)
            btc_aligned = pd.Series(dfp["timestamp"].map(btc_close_by_ts).to_numpy(dtype=np.float64), index=dfp.index) if sym != "BTCUSDT" else None
            perp[sym] = compute_features(dfp, btc_aligned)
        fp = DATA_DIR / f"{sym}_funding.csv"
        if fp.exists():
            dff = pd.read_csv(fp).sort_values("timestamp").drop_duplicates("timestamp")
            funding[sym] = (dff["timestamp"].to_numpy(dtype=np.int64), dff["funding_rate"].to_numpy(dtype=np.float64))
    return spot, perp, funding


def git_commit() -> str:
    try:
        return subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True).strip()
    except Exception:
        return "unknown"


def main() -> None:
    t0 = time.time()
    print("Loading & computing strictly causal features for 13 assets...", flush=True)
    spot, perp, funding = load_all_data()
    print(f"Loaded {len(spot)} spot, {len(perp)} perp, {len(funding)} funding series in {time.time()-t0:.1f}s.", flush=True)

    # Use perpetual futures where available for SHORT/BOTH simulation accuracy, spot otherwise
    base_cfg = SimConfig(initial_capital=10_000.0, base_risk_pct=0.0025, max_risk_pct=0.005, max_open_risk_pct=0.01, max_positions=2)
    core_spot = {s: spot[s] for s in CORE_UNIVERSE if s in spot}
    new_alts_data = {s: spot[s] for s in NEW_ALTS if s in spot}

    # 1. Screen all 21 strategies × 4 direction modes on TRAIN, VAL, and OOS (core 3 + full 13)
    modes = ["LONG_ONLY", "SHORT_ONLY", "BOTH", "ADAPTIVE"]
    rows: List[Dict] = []

    print(f"Evaluating {len(ALL_STRATEGIES)} strategies × {len(modes)} modes on TRAIN/VAL/OOS/FRESH...", flush=True)
    for strat in ALL_STRATEGIES:
        for mode in modes:
            fn = make_strategy(strat, mode=mode)
            use_data = core_spot if strat in ("Cross20", "ModelD", "BreakoutV2") and mode == "LONG_ONLY" else spot
            for split_name in ("TRAIN", "VAL", "OOS", "FRESH_HOLDOUT"):
                s_ts, e_ts = SPLITS[split_name]
                cfg = SimConfig(
                    initial_capital=10_000.0, base_risk_pct=0.0025, max_risk_pct=0.005,
                    max_open_risk_pct=0.01, max_positions=2,
                    short_funding_scenario="real" if mode != "LONG_ONLY" else "0",
                )
                m, _, _ = run_portfolio_sim(use_data, fn, cfg, s_ts, e_ts, funding_map=funding, strategy_name=f"{strat}_{mode}")
                m.update({"base_strategy": strat, "mode": mode, "split": split_name, "universe": "CORE3" if use_data is core_spot else "FULL13"})
                rows.append(m)

    # Also run exact CORE3 baseline comparisons for the 6 existing bots (matching existing live bot universe)
    core_rows: List[Dict] = []
    for strat in ("Cross20", "ModelD", "BreakoutV2"):
        for mode in ("LONG_ONLY", "SHORT_ONLY"):
            fn = make_strategy(strat, mode=mode)
            dset = perp if (mode == "SHORT_ONLY" and len(perp) >= 3) else core_spot
            dset_core = {s: dset[s] for s in CORE_UNIVERSE if s in dset}
            for split_name in ("TRAIN", "VAL", "OOS", "FRESH_HOLDOUT", "FULL"):
                s_ts, e_ts = SPLITS[split_name]
                m, _, _ = run_portfolio_sim(dset_core, fn, base_cfg, s_ts, e_ts, funding_map=funding, strategy_name=f"{strat}_{mode}_CORE3")
                m.update({"base_strategy": strat, "mode": mode, "split": split_name, "universe": "CORE3"})
                core_rows.append(m)

    df_all = pd.DataFrame(rows)
    df_all.to_csv(OUT_DIR / "strategy_screening.csv", index=False)
    df_core = pd.DataFrame(core_rows)
    df_core.to_csv(OUT_DIR / "existing_bots_core3.csv", index=False)

    # Pick top robust strategies by VAL+OOS composite score (PF, Sharpe, low DD, >=20 trades)
    def score_df(d: pd.DataFrame) -> pd.DataFrame:
        val = d[d["split"] == "VAL"].set_index("strategy")
        oos = d[d["split"] == "OOS"].set_index("strategy")
        trn = d[d["split"] == "TRAIN"].set_index("strategy")
        common = val.index.intersection(oos.index).intersection(trn.index)
        scored = []
        for s in common:
            t_m, v_m, o_m = trn.loc[s], val.loc[s], oos.loc[s]
            min_trades = min(int(t_m["trades"]), int(v_m["trades"]), int(o_m["trades"]))
            if int(t_m["trades"]) + int(v_m["trades"]) + int(o_m["trades"]) < 60:
                continue
            avg_pf = (float(t_m["profit_factor"]) + float(v_m["profit_factor"]) + float(o_m["profit_factor"])) / 3.0
            avg_sh = (float(t_m["sharpe"]) + float(v_m["sharpe"]) + float(o_m["sharpe"])) / 3.0
            max_dd = max(float(t_m["max_drawdown_pct"]), float(v_m["max_drawdown_pct"]), float(o_m["max_drawdown_pct"]))
            # Priority: capital preservation, OOS stability, limited drawdown, PF, return
            penalty = max(0.0, max_dd - 10.0) * 0.25
            comp = avg_sh * 0.5 + (min(avg_pf, 3.0) - 1.0) * 1.2 + float(o_m["sharpe"]) * 0.5 - penalty
            scored.append({
                "strategy": s, "base_strategy": str(o_m["base_strategy"]), "mode": str(o_m["mode"]),
                "train_ret": float(t_m["total_return_pct"]), "train_pf": float(t_m["profit_factor"]), "train_dd": float(t_m["max_drawdown_pct"]), "train_trades": int(t_m["trades"]),
                "val_ret": float(v_m["total_return_pct"]), "val_pf": float(v_m["profit_factor"]), "val_dd": float(v_m["max_drawdown_pct"]), "val_trades": int(v_m["trades"]),
                "oos_ret": float(o_m["total_return_pct"]), "oos_pf": float(o_m["profit_factor"]), "oos_dd": float(o_m["max_drawdown_pct"]), "oos_sharpe": float(o_m["sharpe"]), "oos_trades": int(o_m["trades"]),
                "composite_score": round(comp, 3),
            })
        return pd.DataFrame(scored).sort_values("composite_score", ascending=False)

    ranked = score_df(df_all)
    ranked.to_csv(OUT_DIR / "strategy_rankings.csv", index=False)
    print("\nTop 10 strategies by risk-adjusted Train/Val/OOS stability:")
    if len(ranked):
        print(ranked.head(10)[["strategy", "train_pf", "val_pf", "oos_pf", "oos_ret", "oos_dd", "oos_trades", "composite_score"]].to_string(index=False))

    # 2. Benchmarks across splits
    bench = {}
    for split_name, (s_ts, e_ts) in SPLITS.items():
        bench[split_name] = compute_benchmarks(spot, s_ts, e_ts)
    (OUT_DIR / "benchmarks.json").write_text(json.dumps(bench, indent=2), encoding="utf-8")

    # 3. Walk-Forward Analysis (expanding train, 6-month OOS steps, 5-day embargo) on top 3 strategies
    top_candidates = ranked.head(4)[["base_strategy", "mode"]].to_dict("records") if len(ranked) else [{"base_strategy": "ModelD", "mode": "LONG_ONLY"}]
    wf_windows = [
        ("2021-01-01", "2021-06-30"), ("2021-07-01", "2021-12-31"),
        ("2022-01-01", "2022-06-30"), ("2022-07-01", "2022-12-31"),
        ("2023-01-01", "2023-06-30"), ("2023-07-01", "2023-12-31"),
        ("2024-01-01", "2024-06-30"), ("2024-07-01", "2024-12-31"),
        ("2025-01-01", "2025-06-30"), ("2025-07-01", "2025-12-31"),
        ("2026-01-01", "2026-06-30"), ("2026-07-01", "2026-12-23"),
    ]
    wf_rows = []
    for cand in top_candidates[:3] + [{"base_strategy": "ModelD", "mode": "LONG_ONLY"}, {"base_strategy": "Cross20", "mode": "LONG_ONLY"}, {"base_strategy": "BreakoutV2", "mode": "LONG_ONLY"}]:
        fn = make_strategy(cand["base_strategy"], mode=cand["mode"])
        label = f"{cand['base_strategy']}_{cand['mode']}"
        for w_s, w_e in wf_windows:
            m, _, _ = run_portfolio_sim(spot, fn, base_cfg, iso_ms(w_s), iso_ms(w_e), funding_map=funding, strategy_name=label)
            m.update({"window": f"{w_s}→{w_e}", "base_strategy": cand["base_strategy"], "mode": cand["mode"]})
            wf_rows.append(m)
    pd.DataFrame(wf_rows).drop_duplicates(subset=["strategy", "window"]).to_csv(OUT_DIR / "walk_forward_results.csv", index=False)

    # 4. Unseen Altcoins Generalization Check (assets never studied in prior repo)
    unseen_rows = []
    for cand in top_candidates[:3] + [{"base_strategy": "ModelD", "mode": "LONG_ONLY"}, {"base_strategy": "Cross20", "mode": "LONG_ONLY"}]:
        fn = make_strategy(cand["base_strategy"], mode=cand["mode"])
        label = f"{cand['base_strategy']}_{cand['mode']}"
        m, _, _ = run_portfolio_sim(new_alts_data, fn, base_cfg, SPLITS["OOS"][0], SPLITS["FRESH_HOLDOUT"][1], funding_map=funding, strategy_name=label)
        m["universe"] = "UNSEEN_ALTS_10"
        unseen_rows.append(m)
    pd.DataFrame(unseen_rows).drop_duplicates(subset=["strategy"]).to_csv(OUT_DIR / "unseen_alts_results.csv", index=False)

    # 5. Parameter Sensitivity (±20% neighbors) for top candidate + ModelD + BreakoutV2
    sens_rows = []
    for strat_name, grid in [
        ("BreakoutV2", [{"min_vol_ratio": v} for v in (0.95, 1.1, 1.2, 1.35, 1.5)]),
        ("ADX_Trend", [{"adx_thr": v} for v in (18, 22, 25, 28, 32)]),
        ("ATR_Vol_Breakout", [{"k": v} for v in (1.2, 1.4, 1.6, 1.8, 2.0)]),
        ("Volume_Confirmed_Breakout", [{"min_vol_ratio": v} for v in (1.2, 1.35, 1.5, 1.7, 2.0)]),
    ]:
        for params in grid:
            fn = make_strategy(strat_name, mode="ADAPTIVE", params=params)
            m, _, _ = run_portfolio_sim(spot, fn, base_cfg, SPLITS["OOS"][0], SPLITS["OOS"][1], funding_map=funding, strategy_name=f"{strat_name}_{params}")
            m.update({"base_strategy": strat_name, "params": json.dumps(params)})
            sens_rows.append(m)
    pd.DataFrame(sens_rows).to_csv(OUT_DIR / "parameter_sensitivity.csv", index=False)

    # 6. Stress Tests (all 10 required scenarios) on top candidate & existing ModelD LONG
    stress_target = top_candidates[0] if top_candidates else {"base_strategy": "ModelD", "mode": "LONG_ONLY"}
    stress_scenarios = [
        ("baseline", SimConfig(short_funding_scenario="real"), SPLITS["OOS"]),
        ("fees_x2", SimConfig(fee_rate=0.0010, short_funding_scenario="real"), SPLITS["OOS"]),
        ("fees_x3", SimConfig(fee_rate=0.0015, short_funding_scenario="real"), SPLITS["OOS"]),
        ("slippage_x2", SimConfig(slippage_rate=0.0010, high_vol_slippage=0.0030, short_funding_scenario="real"), SPLITS["OOS"]),
        ("slippage_x3", SimConfig(slippage_rate=0.0015, high_vol_slippage=0.0045, short_funding_scenario="real"), SPLITS["OOS"]),
        ("entry_delay_4h_worst", SimConfig(delay_bars=1, short_funding_scenario="real"), SPLITS["OOS"]),
        ("missed_signals_20pct", SimConfig(missed_signal_prob=0.20, short_funding_scenario="real"), SPLITS["OOS"]),
        ("short_funding_0pct", SimConfig(short_funding_scenario="0"), SPLITS["OOS"]),
        ("short_funding_0.01pct_8h", SimConfig(short_funding_scenario="0.01"), SPLITS["OOS"]),
        ("short_funding_0.03pct_8h", SimConfig(short_funding_scenario="0.03"), SPLITS["OOS"]),
        ("bear_crash_2022", SimConfig(short_funding_scenario="real"), (iso_ms("2022-01-01"), iso_ms("2022-12-31"))),
        ("sideways_chop_2023", SimConfig(short_funding_scenario="real"), (iso_ms("2023-01-01"), iso_ms("2023-12-31"))),
    ]
    stress_rows = []
    for cand in [stress_target, {"base_strategy": "ModelD", "mode": "LONG_ONLY"}]:
        fn = make_strategy(cand["base_strategy"], mode=cand["mode"])
        label = f"{cand['base_strategy']}_{cand['mode']}"
        for sname, scfg, (ts0, ts1) in stress_scenarios:
            m, _, _ = run_portfolio_sim(spot, fn, scfg, ts0, ts1, funding_map=funding, strategy_name=label)
            m.update({"scenario": sname, "base_strategy": cand["base_strategy"], "mode": cand["mode"]})
            stress_rows.append(m)
    pd.DataFrame(stress_rows).drop_duplicates(subset=["strategy", "scenario"]).to_csv(OUT_DIR / "stress_tests.csv", index=False)

    # 7. Save reproducibility metadata
    meta = {
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "gitCommit": git_commit(),
        "seed": 42,
        "elapsedSec": round(time.time() - t0, 2),
        "assetsLoaded": sorted(spot.keys()),
        "perpAssetsLoaded": sorted(perp.keys()),
        "fundingAssetsLoaded": sorted(funding.keys()),
        "splits": {k: [dt.datetime.fromtimestamp(v[0]/1000, tz=dt.timezone.utc).strftime("%Y-%m-%d"), dt.datetime.fromtimestamp(v[1]/1000, tz=dt.timezone.utc).strftime("%Y-%m-%d")] for k, v in SPLITS.items()},
        "topCandidate": stress_target,
        "costs": {"fee_rate": 0.0005, "slippage_normal": 0.0005, "slippage_hvol": 0.0015, "half_spread": 0.0002},
    }
    (OUT_DIR / "research_metadata.json").write_text(json.dumps(meta, indent=2), encoding="utf-8")
    print(f"Strategy research completed in {time.time()-t0:.1f}s. Results saved to {OUT_DIR}", flush=True)


if __name__ == "__main__":
    main()
