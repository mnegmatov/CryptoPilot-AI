#!/usr/bin/env python3
"""Fast Stage 4: Complete reproducible research across 3 existing + 18 new strategies."""
from __future__ import annotations

import datetime as dt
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

from fast_sim import precompute_signals_for_asset, run_fast_sim
from indicators import compute_features
from simulator import compute_benchmarks
from strategies import ALL_STRATEGIES

DATA_DIR = ROOT / "data" / "historical"
OUT_DIR = ROOT / "research" / "ai_pilot" / "results"
OUT_DIR.mkdir(parents=True, exist_ok=True)

CORE = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]
FULL = [
    "BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "ADAUSDT",
    "AVAXUSDT", "LINKUSDT", "DOGEUSDT", "LTCUSDT", "DOTUSDT", "NEARUSDT", "SUIUSDT",
]
UNSEEN_ALTS = [s for s in FULL if s not in CORE]

def iso_ms(s: str) -> int:
    return int(dt.datetime.fromisoformat(s + "T00:00:00+00:00").timestamp() * 1000)

SPLITS = {
    "TRAIN": (iso_ms("2018-01-01"), iso_ms("2022-12-31")),
    "VAL": (iso_ms("2023-01-01"), iso_ms("2024-06-30")),
    "OOS": (iso_ms("2024-07-01"), iso_ms("2026-09-19")),
    "FRESH_HOLDOUT": (iso_ms("2026-09-20"), iso_ms("2026-12-23")),
    "FULL": (iso_ms("2018-01-01"), iso_ms("2026-12-23")),
}


def df_to_arrays(df: pd.DataFrame) -> Dict[str, np.ndarray]:
    return {
        "ts": df["timestamp"].to_numpy(dtype=np.int64),
        "o": df["open"].to_numpy(dtype=np.float64),
        "h": df["high"].to_numpy(dtype=np.float64),
        "l": df["low"].to_numpy(dtype=np.float64),
        "c": df["close"].to_numpy(dtype=np.float64),
        "atr": np.nan_to_num(df["atr14"].to_numpy(dtype=np.float64), nan=0.0),
        "hh10": np.nan_to_num(df["hh10_prev"].to_numpy(dtype=np.float64), nan=1e18),
        "ll10": np.nan_to_num(df["ll10_prev"].to_numpy(dtype=np.float64), nan=0.0),
    }


def main() -> None:
    t0 = time.time()
    btc_raw = pd.read_csv(DATA_DIR / "BTCUSDT_4h_spot.csv")
    btc_map = pd.Series(btc_raw["close"].to_numpy(dtype=np.float64), index=btc_raw["timestamp"].to_numpy(dtype=np.int64))
    spot, perp, funding = {}, {}, {}
    for sym in FULL:
        sp = DATA_DIR / f"{sym}_4h_spot.csv"
        if sp.exists():
            df = pd.read_csv(sp).sort_values("timestamp").drop_duplicates("timestamp").reset_index(drop=True)
            ba = pd.Series(df["timestamp"].map(btc_map).to_numpy(dtype=np.float64), index=df.index) if sym != "BTCUSDT" else None
            spot[sym] = compute_features(df, ba)
        pp = DATA_DIR / f"{sym}_4h_perp.csv"
        if pp.exists():
            dfp = pd.read_csv(pp).sort_values("timestamp").drop_duplicates("timestamp").reset_index(drop=True)
            ba = pd.Series(dfp["timestamp"].map(btc_map).to_numpy(dtype=np.float64), index=dfp.index) if sym != "BTCUSDT" else None
            perp[sym] = compute_features(dfp, ba)
        fp = DATA_DIR / f"{sym}_funding.csv"
        if fp.exists():
            dff = pd.read_csv(fp).sort_values("timestamp").drop_duplicates("timestamp")
            funding[sym] = (dff["timestamp"].to_numpy(dtype=np.int64), dff["funding_rate"].to_numpy(dtype=np.float64))

    spot_arr = {s: df_to_arrays(d) for s, d in spot.items()}
    perp_arr = {s: df_to_arrays(d) for s, d in perp.items()}
    print(f"Loaded features for {len(spot)} spot, {len(perp)} perp, {len(funding)} funding in {time.time()-t0:.1f}s", flush=True)

    # 1. Screen all 21 strategies × 4 modes × 4 splits
    rows = []
    for strat in ALL_STRATEGIES:
        for mode in ("LONG_ONLY", "SHORT_ONLY", "BOTH", "ADAPTIVE"):
            smap = {s: precompute_signals_for_asset(strat, mode, d, s) for s, d in spot.items()}
            for split_name in ("TRAIN", "VAL", "OOS", "FRESH_HOLDOUT"):
                ts0, ts1 = SPLITS[split_name]
                m, _, _ = run_fast_sim(spot_arr, smap, ts0, ts1, funding_map=funding, short_funding="real" if mode != "LONG_ONLY" else "0", strategy_name=f"{strat}_{mode}")
                m.update({"base_strategy": strat, "mode": mode, "split": split_name, "universe": "FULL13"})
                rows.append(m)
    df_all = pd.DataFrame(rows)
    df_all.to_csv(OUT_DIR / "strategy_screening.csv", index=False)
    print(f"Screening 21×4×4 done in {time.time()-t0:.1f}s", flush=True)

    # 2. Exact 6 existing bots on CORE3 (BTC/ETH/SOL), using perp futures for SHORTs
    core_rows = []
    for strat in ("Cross20", "ModelD", "BreakoutV2"):
        for mode in ("LONG_ONLY", "SHORT_ONLY"):
            use_df = {s: perp[s] for s in CORE} if mode == "SHORT_ONLY" else {s: spot[s] for s in CORE}
            use_ar = {s: perp_arr[s] for s in CORE} if mode == "SHORT_ONLY" else {s: spot_arr[s] for s in CORE}
            smap = {s: precompute_signals_for_asset(strat, mode, d, s) for s, d in use_df.items()}
            for split_name, (ts0, ts1) in SPLITS.items():
                m, _, _ = run_fast_sim(use_ar, smap, ts0, ts1, funding_map=funding, short_funding="real" if mode == "SHORT_ONLY" else "0", strategy_name=f"{strat}_{mode}_CORE3")
                m.update({"base_strategy": strat, "mode": mode, "split": split_name, "market": "PERP" if mode == "SHORT_ONLY" else "SPOT"})
                core_rows.append(m)
    pd.DataFrame(core_rows).to_csv(OUT_DIR / "existing_bots_core3.csv", index=False)

    # 3. Rank strategies by Train/Val/OOS stability
    val = df_all[df_all["split"] == "VAL"].set_index("strategy")
    oos = df_all[df_all["split"] == "OOS"].set_index("strategy")
    trn = df_all[df_all["split"] == "TRAIN"].set_index("strategy")
    ranked = []
    for s in trn.index.intersection(val.index).intersection(oos.index):
        tm, vm, om = trn.loc[s], val.loc[s], oos.loc[s]
        if int(tm["trades"]) + int(vm["trades"]) + int(om["trades"]) < 60:
            continue
        avg_pf = (float(tm["profit_factor"]) + float(vm["profit_factor"]) + float(om["profit_factor"])) / 3.0
        avg_sh = (float(tm["sharpe"]) + float(vm["sharpe"]) + float(om["sharpe"])) / 3.0
        max_dd = max(float(tm["max_drawdown_pct"]), float(vm["max_drawdown_pct"]), float(om["max_drawdown_pct"]))
        comp = avg_sh * 0.5 + (min(avg_pf, 3.0) - 1.0) * 1.2 + float(om["sharpe"]) * 0.5 - max(0.0, max_dd - 10.0) * 0.25
        ranked.append({
            "strategy": s, "base_strategy": str(om["base_strategy"]), "mode": str(om["mode"]),
            "train_ret": float(tm["total_return_pct"]), "train_pf": float(tm["profit_factor"]), "train_dd": float(tm["max_drawdown_pct"]), "train_trades": int(tm["trades"]),
            "val_ret": float(vm["total_return_pct"]), "val_pf": float(vm["profit_factor"]), "val_dd": float(vm["max_drawdown_pct"]), "val_trades": int(vm["trades"]),
            "oos_ret": float(om["total_return_pct"]), "oos_pf": float(om["profit_factor"]), "oos_dd": float(om["max_drawdown_pct"]), "oos_sharpe": float(om["sharpe"]), "oos_trades": int(om["trades"]),
            "composite_score": round(comp, 3),
        })
    rdf = pd.DataFrame(ranked).sort_values("composite_score", ascending=False)
    rdf.to_csv(OUT_DIR / "strategy_rankings.csv", index=False)
    print("\nTop 10 strategies (risk-adjusted Train/Val/OOS stability):")
    print(rdf.head(10)[["strategy", "train_pf", "val_pf", "oos_pf", "oos_ret", "oos_dd", "oos_sharpe", "oos_trades", "composite_score"]].to_string(index=False))

    # 4. Benchmarks
    bench = {k: compute_benchmarks(spot, v[0], v[1]) for k, v in SPLITS.items()}
    (OUT_DIR / "benchmarks.json").write_text(json.dumps(bench, indent=2), encoding="utf-8")

    # 5. Walk-Forward (12 semi-annual OOS windows, 2021-2026)
    wf_windows = [
        ("2021-01-01", "2021-06-30"), ("2021-07-01", "2021-12-31"),
        ("2022-01-01", "2022-06-30"), ("2022-07-01", "2022-12-31"),
        ("2023-01-01", "2023-06-30"), ("2023-07-01", "2023-12-31"),
        ("2024-01-01", "2024-06-30"), ("2024-07-01", "2024-12-31"),
        ("2025-01-01", "2025-06-30"), ("2025-07-01", "2025-12-31"),
        ("2026-01-01", "2026-06-30"), ("2026-07-01", "2026-12-23"),
    ]
    top_pairs = [(str(r["base_strategy"]), str(r["mode"])) for _, r in rdf.head(3).iterrows()]
    for base_p in [("ModelD", "LONG_ONLY"), ("Cross20", "LONG_ONLY"), ("BreakoutV2", "LONG_ONLY")]:
        if base_p not in top_pairs:
            top_pairs.append(base_p)
    wf_rows = []
    for strat, mode in top_pairs:
        smap = {s: precompute_signals_for_asset(strat, mode, d, s) for s, d in spot.items()}
        for ws, we in wf_windows:
            m, _, _ = run_fast_sim(spot_arr, smap, iso_ms(ws), iso_ms(we), funding_map=funding, strategy_name=f"{strat}_{mode}")
            m.update({"window": f"{ws}→{we}", "base_strategy": strat, "mode": mode})
            wf_rows.append(m)
    pd.DataFrame(wf_rows).to_csv(OUT_DIR / "walk_forward_results.csv", index=False)

    # 6. Unseen altcoins generalization
    ua_arr = {s: spot_arr[s] for s in UNSEEN_ALTS}
    ua_rows = []
    for strat, mode in top_pairs:
        smap = {s: precompute_signals_for_asset(strat, mode, spot[s], s) for s in UNSEEN_ALTS}
        m, _, _ = run_fast_sim(ua_arr, smap, SPLITS["OOS"][0], SPLITS["FRESH_HOLDOUT"][1], funding_map=funding, strategy_name=f"{strat}_{mode}")
        m["universe"] = "UNSEEN_ALTS_10"
        ua_rows.append(m)
    pd.DataFrame(ua_rows).to_csv(OUT_DIR / "unseen_alts_results.csv", index=False)

    # 7. Parameter Sensitivity (±20% neighbors)
    sens_rows = []
    for strat, grid in [
        ("BreakoutV2", [{"min_vol_ratio": v} for v in (0.95, 1.1, 1.2, 1.35, 1.5)]),
        ("ADX_Trend", [{"adx_thr": v} for v in (18, 22, 25, 28, 32)]),
        ("ATR_Vol_Breakout", [{"k": v} for v in (1.2, 1.4, 1.6, 1.8, 2.0)]),
        ("Volume_Confirmed_Breakout", [{"min_vol_ratio": v} for v in (1.2, 1.35, 1.5, 1.7, 2.0)]),
    ]:
        for prm in grid:
            smap = {s: precompute_signals_for_asset(strat, "ADAPTIVE", d, s, prm) for s, d in spot.items()}
            m, _, _ = run_fast_sim(spot_arr, smap, SPLITS["OOS"][0], SPLITS["OOS"][1], funding_map=funding, strategy_name=f"{strat}_{prm}")
            m.update({"base_strategy": strat, "params": json.dumps(prm)})
            sens_rows.append(m)
    pd.DataFrame(sens_rows).to_csv(OUT_DIR / "parameter_sensitivity.csv", index=False)

    # 8. All 10 Stress Tests on top candidate & ModelD LONG
    top_c = top_pairs[0]
    stress_scenarios = [
        ("baseline", {}, SPLITS["OOS"]),
        ("fees_x2", {"fee_rate": 0.0010}, SPLITS["OOS"]),
        ("fees_x3", {"fee_rate": 0.0015}, SPLITS["OOS"]),
        ("slippage_x2", {"slip_rate": 0.0010, "hvol_slip": 0.0030}, SPLITS["OOS"]),
        ("slippage_x3", {"slip_rate": 0.0015, "hvol_slip": 0.0045}, SPLITS["OOS"]),
        ("entry_delay_4h_worst", {"delay_bars": 1}, SPLITS["OOS"]),
        ("missed_signals_20pct", {"missed_prob": 0.20}, SPLITS["OOS"]),
        ("short_funding_0pct", {"short_funding": "0"}, SPLITS["OOS"]),
        ("short_funding_0.01pct_8h", {"short_funding": "0.01"}, SPLITS["OOS"]),
        ("short_funding_0.03pct_8h", {"short_funding": "0.03"}, SPLITS["OOS"]),
        ("bear_crash_2022", {}, (iso_ms("2022-01-01"), iso_ms("2022-12-31"))),
        ("sideways_chop_2023", {}, (iso_ms("2023-01-01"), iso_ms("2023-12-31"))),
    ]
    st_rows = []
    for strat, mode in [top_c, ("ModelD", "LONG_ONLY")]:
        smap = {s: precompute_signals_for_asset(strat, mode, d, s) for s, d in spot.items()}
        for sname, kw, (ts0, ts1) in stress_scenarios:
            m, _, _ = run_fast_sim(spot_arr, smap, ts0, ts1, funding_map=funding, strategy_name=f"{strat}_{mode}", **kw)
            m.update({"scenario": sname, "base_strategy": strat, "mode": mode})
            st_rows.append(m)
    pd.DataFrame(st_rows).drop_duplicates(subset=["strategy", "scenario"]).to_csv(OUT_DIR / "stress_tests.csv", index=False)

    # 9. Reproducibility metadata
    rev = "unknown"
    try:
        rev = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT, text=True).strip()
    except Exception:
        pass
    (OUT_DIR / "research_metadata.json").write_text(json.dumps({
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "gitCommit": rev, "seed": 42, "elapsedSec": round(time.time() - t0, 2),
        "topCandidate": {"base_strategy": top_c[0], "mode": top_c[1]},
        "assetsSpot": sorted(spot.keys()), "assetsPerp": sorted(perp.keys()), "assetsFunding": sorted(funding.keys()),
    }, indent=2), encoding="utf-8")
    print(f"\nALL Stage 4 research finished in {time.time()-t0:.1f}s!", flush=True)


if __name__ == "__main__":
    main()
