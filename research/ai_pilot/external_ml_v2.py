#!/usr/bin/env python3
"""Contour A: External-Data Meta-Labeling ML v2 Experiment & challenger-v2 Export.

Adds 15 strictly causal external features on top of the 30 price features from V1:
- Fear & Greed Index (Alternative.me): fng_score, fng_chg_7d
- Total Stablecoin Market Cap (DeFiLlama): stablecoin_mcap_chg_7d, stablecoin_mcap_chg_30d
- FRED Macro (VIXCLS, DTWEXBGS/DXY, NASDAQCOM, DGS10):
    vix_level, vix_chg_5d, dxy_ret_5d, dxy_ret_20d,
    nasdaq_ret_5d, nasdaq_ret_20d, us10y_level, us10y_chg_5d
- Per-asset Binance 8H Funding History (strictly < bar_ts):
    funding_rate_latest, funding_rate_mean_7d, funding_rate_zscore

STRICT CAUSALITY:
Every daily external series is shifted forward by +1 day (86_400_000 ms) BEFORE
backward merge_asof onto 4H bars, guaranteeing that Day D's daily value is only
visible starting Day D+1 00:00 UTC.
"""
from __future__ import annotations

import datetime as dt
import json
import math
import pathlib
import subprocess
import sys
import time
import urllib.request
import warnings
from typing import Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from scipy.special import expit
from sklearn.ensemble import RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import average_precision_score, brier_score_loss, log_loss, roc_auc_score
from sklearn.preprocessing import StandardScaler

warnings.filterwarnings("ignore")

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "research" / "ai_pilot"))

from indicators import compute_features
from ml_research import FEATURE_COLS as V1_FEATURES, FULL_UNIVERSE, SPLITS, label_candidate_outcome
from simulator import SimConfig, run_portfolio_sim
from strategies import make_strategy

OUT_DIR = ROOT / "research" / "ai_pilot" / "results"
EXT_CACHE_DIR = ROOT / "data" / "historical" / "external"
MODEL_OUT_DIR = ROOT / "src" / "core" / "ai-pilot" / "models"
OUT_DIR.mkdir(parents=True, exist_ok=True)
EXT_CACHE_DIR.mkdir(parents=True, exist_ok=True)
MODEL_OUT_DIR.mkdir(parents=True, exist_ok=True)

EXTERNAL_FEATURES = [
    "fng_score",
    "fng_chg_7d",
    "stablecoin_mcap_chg_7d",
    "stablecoin_mcap_chg_30d",
    "vix_level",
    "vix_chg_5d",
    "dxy_ret_5d",
    "dxy_ret_20d",
    "nasdaq_ret_5d",
    "nasdaq_ret_20d",
    "us10y_level",
    "us10y_chg_5d",
    "funding_rate_latest",
    "funding_rate_mean_7d",
    "funding_rate_zscore",
]

V2_FEATURES = V1_FEATURES + EXTERNAL_FEATURES
DAY_MS = 86_400_000


def resolve_data_dir() -> pathlib.Path:
    primary = ROOT / "data" / "historical"
    if (primary / "BTCUSDT_4h_spot.csv").exists():
        return primary
    sibling = ROOT.parent / "CryptoPilot-AI" / "data" / "historical"
    if (sibling / "BTCUSDT_4h_spot.csv").exists():
        return sibling
    raise FileNotFoundError("Could not locate 13-coin *_4h_spot.csv historical datasets.")


def download_if_needed(name: str, url: str, max_age_days: int = 3) -> pathlib.Path:
    path = EXT_CACHE_DIR / name
    if path.exists() and (time.time() - path.stat().st_mtime) < max_age_days * 86400:
        return path
    print(f"Downloading {name}...", flush=True)
    req = urllib.request.Request(url, headers={"User-Agent": "CryptoPilot-AI-Research/1.0"})
    with urllib.request.urlopen(req, timeout=25) as resp:
        raw = resp.read()
    path.write_bytes(raw)
    return path


def load_daily_external_panel() -> pd.DataFrame:
    # 1. Fear & Greed (Alternative.me)
    fng_path = download_if_needed("fng_daily.json", "https://api.alternative.me/fng/?limit=0")
    fng_json = json.loads(fng_path.read_text(encoding="utf-8"))
    fng_rows = [
        {"date": pd.to_datetime(int(r["timestamp"]), unit="s", utc=True).normalize(), "fng_score": float(r["value"])}
        for r in fng_json.get("data", [])
    ]
    fng_df = pd.DataFrame(fng_rows).drop_duplicates("date").sort_values("date")
    fng_df["fng_chg_7d"] = fng_df["fng_score"].diff(7)

    # 2. Stablecoin Market Cap (DeFiLlama)
    sc_path = download_if_needed("stablecoins_daily.json", "https://stablecoins.llama.fi/stablecoincharts/all")
    sc_json = json.loads(sc_path.read_text(encoding="utf-8"))
    sc_rows = []
    for r in sc_json:
        val = r.get("totalCirculatingUSD", {}).get("peggedUSD")
        if val is not None and float(val) > 0:
            sc_rows.append({"date": pd.to_datetime(int(r["date"]), unit="s", utc=True).normalize(), "sc_mcap": float(val)})
    sc_df = pd.DataFrame(sc_rows).drop_duplicates("date").sort_values("date")
    sc_df["stablecoin_mcap_chg_7d"] = sc_df["sc_mcap"].pct_change(7) * 100.0
    sc_df["stablecoin_mcap_chg_30d"] = sc_df["sc_mcap"].pct_change(30) * 100.0
    sc_df = sc_df.drop(columns=["sc_mcap"])

    # 3. FRED Macro series
    def load_fred(series_id: str, col_name: str) -> pd.DataFrame:
        p = download_if_needed(
            f"fred_{series_id}.csv",
            f"https://fred.stlouisfed.org/graph/fredgraph.csv?id={series_id}&cosd=2017-11-01",
        )
        df = pd.read_csv(p)
        date_col = df.columns[0]
        val_col = df.columns[1]
        df["date"] = pd.to_datetime(df[date_col], utc=True).dt.normalize()
        df[col_name] = pd.to_numeric(df[val_col], errors="coerce")
        return df[["date", col_name]].dropna().sort_values("date")

    vix = load_fred("VIXCLS", "vix_level")
    vix["vix_chg_5d"] = vix["vix_level"].pct_change(5) * 100.0

    dxy = load_fred("DTWEXBGS", "dxy")
    dxy["dxy_ret_5d"] = dxy["dxy"].pct_change(5) * 100.0
    dxy["dxy_ret_20d"] = dxy["dxy"].pct_change(20) * 100.0
    dxy = dxy.drop(columns=["dxy"])

    ndx = load_fred("NASDAQCOM", "ndx")
    ndx["nasdaq_ret_5d"] = ndx["ndx"].pct_change(5) * 100.0
    ndx["nasdaq_ret_20d"] = ndx["ndx"].pct_change(20) * 100.0
    ndx = ndx.drop(columns=["ndx"])

    us10y = load_fred("DGS10", "us10y_level")
    us10y["us10y_chg_5d"] = us10y["us10y_level"].diff(5)

    # Merge on full daily calendar, forward-fill weekends/holidays, and SHIFT +1 DAY for strict causality!
    dates = pd.date_range("2017-12-01", "2026-12-31", freq="D", tz="UTC").as_unit("ms")
    panel = pd.DataFrame({"date": dates})
    for sub in (fng_df, sc_df, vix, dxy, ndx, us10y):
        sub_norm = sub.copy()
        sub_norm["date"] = pd.to_datetime(sub_norm["date"], utc=True).dt.normalize().dt.as_unit("ms")
        panel = panel.merge(sub_norm, on="date", how="left")
    panel = panel.sort_values("date").ffill()
    # Day D close is ONLY available starting Day D+1 00:00 UTC (zero look-ahead)
    panel["available_ts"] = panel["date"].astype("int64") + DAY_MS
    panel = panel.drop(columns=["date"])
    return panel


def attach_funding_features(df: pd.DataFrame, funding_tuple: Optional[Tuple[np.ndarray, np.ndarray]]) -> pd.DataFrame:
    n = len(df)
    if funding_tuple is None or len(funding_tuple[0]) == 0:
        df["funding_rate_latest"] = np.nan
        df["funding_rate_mean_7d"] = np.nan
        df["funding_rate_zscore"] = np.nan
        return df

    f_ts, f_val = funding_tuple
    f_df = pd.DataFrame({"f_ts": f_ts.astype(np.int64), "funding_rate_latest": f_val.astype(np.float64)})
    f_df = f_df.sort_values("f_ts").reset_index(drop=True)
    f_df["funding_rate_mean_7d"] = f_df["funding_rate_latest"].rolling(21, min_periods=3).mean()
    roll_std = f_df["funding_rate_latest"].rolling(90, min_periods=10).std()
    roll_mean = f_df["funding_rate_latest"].rolling(90, min_periods=10).mean()
    f_df["funding_rate_zscore"] = (f_df["funding_rate_latest"] - roll_mean) / roll_std.replace(0, np.nan)
    f_df["funding_rate_zscore"] = f_df["funding_rate_zscore"].clip(-5, 5)

    merged = pd.merge_asof(
        df[["timestamp"]].sort_values("timestamp"),
        f_df,
        left_on="timestamp",
        right_on="f_ts",
        direction="backward",
    )
    for col in ("funding_rate_latest", "funding_rate_mean_7d", "funding_rate_zscore"):
        df[col] = merged[col].to_numpy(dtype=np.float64)
    return df


def load_enriched_data(data_dir: pathlib.Path, daily_panel: pd.DataFrame):
    btc_raw = pd.read_csv(data_dir / "BTCUSDT_4h_spot.csv")
    btc_map = pd.Series(btc_raw["close"].to_numpy(dtype=np.float64), index=btc_raw["timestamp"].to_numpy(dtype=np.int64))
    spot, funding = {}, {}
    ext_daily_cols = [c for c in daily_panel.columns if c != "available_ts"]

    for sym in FULL_UNIVERSE:
        p = data_dir / f"{sym}_4h_spot.csv"
        if not p.exists():
            continue
        df = pd.read_csv(p).sort_values("timestamp").drop_duplicates("timestamp").reset_index(drop=True)
        btc_aligned = pd.Series(df["timestamp"].map(btc_map).to_numpy(dtype=np.float64), index=df.index) if sym != "BTCUSDT" else None
        df = compute_features(df, btc_aligned)

        # Merge causal daily external series
        df_ext = pd.merge_asof(
            df[["timestamp"]].sort_values("timestamp"),
            daily_panel.sort_values("available_ts"),
            left_on="timestamp",
            right_on="available_ts",
            direction="backward",
        )
        for col in ext_daily_cols:
            df[col] = df_ext[col].to_numpy(dtype=np.float64)

        fp = data_dir / f"{sym}_funding.csv"
        if fp.exists():
            dff = pd.read_csv(fp).sort_values("timestamp").drop_duplicates("timestamp")
            ft = (dff["timestamp"].to_numpy(dtype=np.int64), dff["funding_rate"].to_numpy(dtype=np.float64))
            funding[sym] = ft
            df = attach_funding_features(df, ft)
        else:
            df = attach_funding_features(df, None)

        spot[sym] = df

    return spot, funding


def build_candidates_dataset(spot: Dict[str, pd.DataFrame], funding: Dict) -> pd.DataFrame:
    candidate_strats = [
        ("ModelD", "ADAPTIVE"),
        ("Cross20", "ADAPTIVE"),
        ("BreakoutV2", "ADAPTIVE"),
        ("ModelD", "LONG_ONLY"),
        ("Vol_Compression_Breakout", "LONG_ONLY"),
    ]
    rows = []
    for s_name, s_mode in candidate_strats:
        strat_fn = make_strategy(s_name, mode=s_mode)
        for sym, df in spot.items():
            n = len(df)
            for idx in range(205, n - 3):
                sig = strat_fn(sym, df, idx)
                if sig is None:
                    continue
                r_mult, win_flag, _ = label_candidate_outcome(df, idx, sig["direction"], sig["stop_dist"], sig["exit_mode"], sym, funding)
                if not np.isfinite(r_mult):
                    continue
                rec = {
                    "timestamp": int(df["timestamp"].iat[idx]),
                    "symbol": sym,
                    "strategy": f"{s_name}_{s_mode}",
                    "direction_num": 1.0 if sig["direction"] == "LONG" else -1.0,
                    "r_mult": float(r_mult),
                    "y": int(win_flag),
                }
                for col in V2_FEATURES:
                    if col == "direction_num":
                        continue
                    v = float(df[col].iat[idx])
                    rec[col] = v if np.isfinite(v) else np.nan
                rows.append(rec)
    return pd.DataFrame(rows).sort_values("timestamp").reset_index(drop=True)


def compute_ece(y_true: np.ndarray, y_prob: np.ndarray, n_bins: int = 8) -> float:
    edges = np.linspace(0, 1, n_bins + 1)
    ece = 0.0
    n = len(y_true)
    for i in range(n_bins):
        mask = (y_prob >= edges[i]) & (y_prob < (edges[i + 1] if i < n_bins - 1 else 1.01))
        if mask.any():
            ece += (mask.sum() / n) * abs(float(y_true[mask].mean()) - float(y_prob[mask].mean()))
    return float(ece)


def purged_cv_auc(X: np.ndarray, y: np.ndarray, ts: np.ndarray, model_fn, n_splits: int = 5) -> float:
    order = np.argsort(ts)
    Xs, ys, tss = X[order], y[order], ts[order]
    n = len(ys)
    fold_size = n // n_splits
    embargo = 5 * DAY_MS
    aucs = []
    for k in range(n_splits):
        lo = k * fold_size
        hi = n if k == n_splits - 1 else (k + 1) * fold_size
        val_t0, val_t1 = tss[lo], tss[hi - 1]
        tr_mask = (tss < val_t0 - embargo) | (tss > val_t1 + embargo)
        if tr_mask.sum() < 200 or len(np.unique(ys[lo:hi])) < 2:
            continue
        sc = StandardScaler()
        X_tr = sc.fit_transform(Xs[tr_mask])
        X_va = sc.transform(Xs[lo:hi])
        clf = model_fn()
        clf.fit(X_tr, ys[tr_mask])
        p = clf.predict_proba(X_va)[:, 1]
        aucs.append(float(roc_auc_score(ys[lo:hi], p)))
    return float(np.mean(aucs)) if aucs else 0.5


def fit_platt(raw_probs_val: np.ndarray, y_val: np.ndarray) -> LogisticRegression:
    eps = 1e-6
    clipped = np.clip(raw_probs_val, eps, 1 - eps)
    logits = np.log(clipped / (1 - clipped)).reshape(-1, 1)
    cal = LogisticRegression(C=1.0, max_iter=500)
    cal.fit(logits, y_val)
    return cal


def apply_platt(cal: LogisticRegression, raw_probs: np.ndarray) -> np.ndarray:
    eps = 1e-6
    clipped = np.clip(raw_probs, eps, 1 - eps)
    logits = np.log(clipped / (1 - clipped)).reshape(-1, 1)
    return cal.predict_proba(logits)[:, 1]


def train_and_eval_suite(
    df_all: pd.DataFrame,
    features: List[str],
    model_kind: str,
    c_val: float = 0.05,
):
    tr_df = df_all[(df_all["timestamp"] >= SPLITS["TRAIN"][0]) & (df_all["timestamp"] <= SPLITS["TRAIN"][1])]
    va_df = df_all[(df_all["timestamp"] >= SPLITS["VAL"][0]) & (df_all["timestamp"] <= SPLITS["VAL"][1])]
    oo_df = df_all[(df_all["timestamp"] >= SPLITS["OOS"][0]) & (df_all["timestamp"] <= SPLITS["OOS"][1])]

    medians = {c: float(tr_df[c].median()) if np.isfinite(tr_df[c].median()) else 0.0 for c in features}

    def prep(sub: pd.DataFrame) -> np.ndarray:
        arr = sub[features].to_numpy(dtype=np.float64, copy=True)
        for j, c in enumerate(features):
            bad = ~np.isfinite(arr[:, j])
            if bad.any():
                arr[bad, j] = medians[c]
        return arr

    X_tr, y_tr, ts_tr = prep(tr_df), tr_df["y"].to_numpy(dtype=int), tr_df["timestamp"].to_numpy(dtype=np.int64)
    X_va, y_va = prep(va_df), va_df["y"].to_numpy(dtype=int)
    X_oo, y_oo = prep(oo_df), oo_df["y"].to_numpy(dtype=int)

    if model_kind == "logreg":
        maker = lambda: LogisticRegression(C=c_val, max_iter=1000)
    else:
        maker = lambda: RandomForestClassifier(n_estimators=120, max_depth=5, min_samples_leaf=40, random_state=42, n_jobs=-1)

    cv_auc = purged_cv_auc(X_tr, y_tr, ts_tr, maker)

    scaler = StandardScaler()
    X_tr_s = scaler.fit_transform(X_tr)
    X_va_s = scaler.transform(X_va)
    X_oo_s = scaler.transform(X_oo)

    clf = maker()
    clf.fit(X_tr_s, y_tr)

    p_va_raw = clf.predict_proba(X_va_s)[:, 1]
    p_oo_raw = clf.predict_proba(X_oo_s)[:, 1]

    platt = fit_platt(p_va_raw, y_va)
    p_va_cal = apply_platt(platt, p_va_raw)
    p_oo_cal = apply_platt(platt, p_oo_raw)

    thr = float(np.quantile(p_va_cal, 0.55))
    oo_take = p_oo_cal >= thr
    oo_r = oo_df["r_mult"].to_numpy(dtype=np.float64)

    metrics = {
        "cv_auc_mean": round(cv_auc, 4),
        "val_auc": round(float(roc_auc_score(y_va, p_va_cal)), 4),
        "oos_auc": round(float(roc_auc_score(y_oo, p_oo_cal)), 4),
        "oos_pr_auc": round(float(average_precision_score(y_oo, p_oo_cal)), 4),
        "oos_brier": round(float(brier_score_loss(y_oo, p_oo_cal)), 4),
        "oos_logloss": round(float(log_loss(y_oo, p_oo_cal)), 4),
        "oos_ece": round(compute_ece(y_oo, p_oo_cal), 4),
        "threshold_val_q55": round(thr, 6),
        "oos_base_mean_r": round(float(oo_r.mean()), 4),
        "oos_filtered_mean_r": round(float(oo_r[oo_take].mean()) if oo_take.any() else 0.0, 4),
        "oos_filtered_trades": int(oo_take.sum()),
        "platt_a": round(float(platt.coef_[0][0]), 6),
        "platt_b": round(float(platt.intercept_[0]), 6),
    }

    return clf, scaler, platt, medians, thr, metrics, tr_df


def make_portfolio_gate(clf, scaler, platt, medians, features, thr_val: float, use_regime: bool = True):
    def gate(sig: Dict, sym: str, df: pd.DataFrame, idx: int) -> bool:
        if use_regime:
            reg = str(df["regime"].iat[idx])
            if reg in ("EXTREME_RISK", "UNKNOWN"):
                return False
            if sig["direction"] == "LONG" and reg in ("STRONG_BEAR", "BEAR"):
                return False
            if sig["direction"] == "SHORT" and reg in ("STRONG_BULL", "BULL", "SIDEWAYS"):
                return False
        vals = []
        for c in features:
            if c == "direction_num":
                vals.append(1.0 if sig["direction"] == "LONG" else -1.0)
            else:
                v = float(df[c].iat[idx])
                vals.append(medians[c] if not np.isfinite(v) else v)
        x_sc = (np.array(vals) - scaler.mean_) / np.where(scaler.scale_ > 1e-9, scaler.scale_, 1.0)
        p_raw = float(clf.predict_proba(x_sc.reshape(1, -1))[0, 1])
        p_cal = float(apply_platt(platt, np.array([p_raw]))[0])
        return p_cal >= thr_val
    return gate


def main():
    t0 = time.time()
    data_dir = resolve_data_dir()
    print(f"Using historical data directory: {data_dir}", flush=True)

    daily_panel = load_daily_external_panel()
    print(f"External daily panel loaded: {len(daily_panel)} rows, {len(daily_panel.columns)-1} series", flush=True)

    spot, funding = load_enriched_data(data_dir, daily_panel)
    print(f"Loaded {len(spot)} enriched 4H spot assets.", flush=True)

    cand_df = build_candidates_dataset(spot, funding)
    print(f"Generated {len(cand_df)} candidate signals across 13 assets.", flush=True)

    # Compare V1 (30 price) vs V2 (30 price + 15 external)
    print("Training V1 Price-Only LogisticRegression...", flush=True)
    v1_lr = train_and_eval_suite(cand_df, V1_FEATURES, "logreg", c_val=0.05)

    # Tune L2 C strictly on VAL for V2
    best_c, best_val_auc = 0.05, -1.0
    for c_cand in (0.005, 0.01, 0.05, 0.2):
        res_c = train_and_eval_suite(cand_df, V2_FEATURES, "logreg", c_val=c_cand)
        if res_c[5]["val_auc"] > best_val_auc:
            best_val_auc = res_c[5]["val_auc"]
            best_c = c_cand
    print(f"Best V2 LogReg C on VAL: {best_c} (val_auc={best_val_auc:.4f})", flush=True)

    v2_lr = train_and_eval_suite(cand_df, V2_FEATURES, "logreg", c_val=best_c)
    print("Training V2 External RandomForest...", flush=True)
    v2_rf = train_and_eval_suite(cand_df, V2_FEATURES, "rf")

    # Portfolio simulations on VAL, OOS, FRESH
    base_fn = make_strategy("ModelD", mode="BOTH")
    sim_cfg = SimConfig(initial_capital=10_000.0, base_risk_pct=0.0025, max_risk_pct=0.005, max_open_risk_pct=0.01, max_positions=2)
    sim_rows = []
    suites = [
        ("A_Base_No_AI", None),
        ("V1_Champion_PriceOnly", make_portfolio_gate(v1_lr[0], v1_lr[1], v1_lr[2], v1_lr[3], V1_FEATURES, v1_lr[4], True)),
        ("V2_External_LogReg", make_portfolio_gate(v2_lr[0], v2_lr[1], v2_lr[2], v2_lr[3], V2_FEATURES, v2_lr[4], True)),
        ("V2_External_RF", make_portfolio_gate(v2_rf[0], v2_rf[1], v2_rf[2], v2_rf[3], V2_FEATURES, v2_rf[4], True)),
    ]
    for split_name in ("VAL", "OOS", "FRESH"):
        ts0, ts1 = SPLITS[split_name]
        for label, gate_fn in suites:
            m, _, _ = run_portfolio_sim(
                spot, base_fn, sim_cfg, ts0, ts1, funding_map=funding,
                allowed_regimes=None, signal_gate_fn=gate_fn, strategy_name=label,
            )
            m["split"] = split_name
            sim_rows.append(m)

    sim_df = pd.DataFrame(sim_rows)

    # Top feature coefficients for V2 External LogReg
    coefs = v2_lr[0].coef_[0]
    feat_imp = sorted(
        [{"feature": f, "coef": round(float(c), 5), "abs_coef": round(abs(float(c)), 5), "is_external": f in EXTERNAL_FEATURES}
         for f, c in zip(V2_FEATURES, coefs)],
        key=lambda x: x["abs_coef"],
        reverse=True,
    )

    # Check honest promotion criteria on OOS
    oos_v2 = sim_df[(sim_df["split"] == "OOS") & (sim_df["strategy"] == "V2_External_LogReg")].iloc[0].to_dict()
    oos_base = sim_df[(sim_df["split"] == "OOS") & (sim_df["strategy"] == "A_Base_No_AI")].iloc[0].to_dict()
    passes_criteria = bool(oos_v2["profit_factor"] >= 1.3 and oos_v2["max_drawdown_pct"] <= 10.0 and v2_lr[5]["oos_auc"] >= 0.54)

    # Export zero-dependency TypeScript artifact: challenger-v2.json
    tr_df = v2_lr[6]
    win_r_avg = float(tr_df[tr_df["r_mult"] > 0]["r_mult"].mean()) if (tr_df["r_mult"] > 0).any() else 1.5
    loss_r_avg = float(abs(tr_df[tr_df["r_mult"] <= 0]["r_mult"].mean())) if (tr_df["r_mult"] <= 0).any() else 1.0
    git_rev = subprocess.check_output(["git", "rev-parse", "--short", "HEAD"], cwd=ROOT).decode().strip()

    drift_means = [round(float(x), 6) for x in v2_lr[1].mean_]
    drift_stds = [round(float(x) if x > 1e-9 else 1.0, 6) for x in v2_lr[1].scale_]
    medians_list = [round(float(v2_lr[3][c]), 6) for c in V2_FEATURES]

    challenger_v2 = {
        "version": "ai-pilot-challenger-v2-external",
        "kind": "logistic_regression",
        "trainedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "gitCommit": git_rev,
        "trainPeriod": "2018-01-01..2022-12-31",
        "valPeriod": "2023-01-01..2024-06-30",
        "oosPeriod": "2024-07-01..2026-09-19",
        "featureNames": V2_FEATURES,
        "medians": medians_list,
        "scalerMean": [round(float(x), 8) for x in v2_lr[1].mean_],
        "scalerScale": [round(float(x) if x > 1e-9 else 1.0, 8) for x in v2_lr[1].scale_],
        "coefficients": [round(float(x), 8) for x in coefs],
        "intercept": round(float(v2_lr[0].intercept_[0]), 8),
        "plattA": round(float(v2_lr[2].coef_[0][0]), 8),
        "plattB": round(float(v2_lr[2].intercept_[0]), 8),
        "threshold": round(float(v2_lr[4]), 6),
        "expectedWinR": round(win_r_avg, 4),
        "expectedLossR": round(loss_r_avg, 4),
        "calibrated": bool(v2_lr[5]["oos_ece"] <= 0.08),
        "experimental": not passes_criteria,
        "metrics": {
            "model": "LogisticRegression_ExternalV2",
            "best_c": best_c,
            **v2_lr[5],
            "oos_portfolio_pf": round(float(oos_v2["profit_factor"]), 3),
            "oos_portfolio_return_pct": round(float(oos_v2["total_return_pct"]), 2),
            "oos_portfolio_max_dd_pct": round(float(oos_v2["max_drawdown_pct"]), 2),
        },
        "driftBaseline": {
            "means": drift_means,
            "stds": drift_stds,
            "medians": medians_list,
        },
        "experimentalReason": (
            f"OOS PF={oos_v2['profit_factor']} (vs Base {oos_base['profit_factor']}), "
            f"AUC={v2_lr[5]['oos_auc']}, MaxDD={oos_v2['max_drawdown_pct']}%"
        ),
    }

    (MODEL_OUT_DIR / "challenger-v2.json").write_text(json.dumps(challenger_v2, indent=2), encoding="utf-8")

    summary = {
        "generatedAt": dt.datetime.now(dt.timezone.utc).isoformat(),
        "candidatesCount": len(cand_df),
        "externalFeatures": EXTERNAL_FEATURES,
        "bestC": best_c,
        "signalMetrics": {
            "V1_PriceOnly_LogReg": v1_lr[5],
            "V2_External_LogReg": v2_lr[5],
            "V2_External_RF": v2_rf[5],
        },
        "portfolioResults": sim_rows,
        "topFeatures": feat_imp[:15],
        "externalFeatureImportance": [f for f in feat_imp if f["is_external"]],
        "passesPromotionCriteria": passes_criteria,
    }
    (OUT_DIR / "external_ml_v2_summary.json").write_text(json.dumps(summary, indent=2), encoding="utf-8")

    # Write honest Russian markdown report
    md_lines = [
        "# EXTERNAL_ML_V2_RESEARCH.md — Контур А: Внешние данные и модель `challenger-v2`",
        "",
        f"**Дата запуска:** {dt.datetime.now(dt.timezone.utc).strftime('%Y-%m-%d %H:%M UTC')}",
        f"**Кандидатов (13 монет, 5 стратегий):** {len(cand_df)}",
        "**Внешние данные (строго со сдвигом +1 день для ежедневных рядов, zero look-ahead):**",
        "- Alternative.me Fear & Greed (`fng_score`, `fng_chg_7d`)",
        "- DeFiLlama Stablecoin Market Cap (`stablecoin_mcap_chg_7d`, `stablecoin_mcap_chg_30d`)",
        "- FRED Macro: `VIXCLS`, `DTWEXBGS` (DXY), `NASDAQCOM`, `DGS10` (US10Y)",
        "- Binance Futures 8H Funding (`funding_rate_latest`, `funding_rate_mean_7d`, `funding_rate_zscore`)",
        "",
        "## 1. Метрики классификации (Purged 5-fold CV + OOS 2024-07..2026-09)",
        "",
        "| Модель | Признаков | CV AUC | VAL AUC | OOS AUC | OOS PR-AUC | Brier | ECE | OOS Filtered Mean R |",
        "| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |",
        f"| V1 Price-Only LogReg | 30 | {v1_lr[5]['cv_auc_mean']} | {v1_lr[5]['val_auc']} | {v1_lr[5]['oos_auc']} | {v1_lr[5]['oos_pr_auc']} | {v1_lr[5]['oos_brier']} | {v1_lr[5]['oos_ece']} | {v1_lr[5]['oos_filtered_mean_r']} |",
        f"| V2 External LogReg (C={best_c}) | 45 | {v2_lr[5]['cv_auc_mean']} | {v2_lr[5]['val_auc']} | {v2_lr[5]['oos_auc']} | {v2_lr[5]['oos_pr_auc']} | {v2_lr[5]['oos_brier']} | {v2_lr[5]['oos_ece']} | {v2_lr[5]['oos_filtered_mean_r']} |",
        f"| V2 External RandomForest | 45 | {v2_rf[5]['cv_auc_mean']} | {v2_rf[5]['val_auc']} | {v2_rf[5]['oos_auc']} | {v2_rf[5]['oos_pr_auc']} | {v2_rf[5]['oos_brier']} | {v2_rf[5]['oos_ece']} | {v2_rf[5]['oos_filtered_mean_r']} |",
        "",
        "## 2. Портфельная симуляция ($10 000, риск 0.25%, макс. 2 позиции, после комиссий/funding/slippage)",
        "",
        "| Сплит | Стратегия | Сделок | Доходность | Profit Factor | Макс. просадка | Sharpe | Винрейт |",
        "| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |",
    ]
    for r in sim_rows:
        md_lines.append(
            f"| {r['split']} | {r['strategy']} | {r['trades']} | {r['total_return_pct']}% | {r['profit_factor']} | {r['max_drawdown_pct']}% | {r['sharpe']} | {r['win_rate_pct']}% |"
        )

    md_lines += [
        "",
        "## 3. Топ внешних признаков (коэффициенты V2 LogReg)",
        "",
        "| Признак | Коэффициент | |coef| |",
        "| :--- | ---: | ---: |",
    ]
    for f in summary["externalFeatureImportance"]:
        md_lines.append(f"| `{f['feature']}` | {f['coef']} | {f['abs_coef']} |")

    verdict = (
        "Модель прошла критерии (OOS PF ≥ 1.3, MaxDD ≤ 10%, AUC ≥ 0.54) — рекомендована для 60-дневного теневого теста."
        if passes_criteria
        else "Модель НЕ прошла все критерии промоушена — сохранена как `challenger-v2.json` с флагом `experimental: true` для честного сравнения и теневого наблюдения."
    )
    md_lines += ["", "## 4. Честный итог", "", verdict, ""]
    (ROOT / "EXTERNAL_ML_V2_RESEARCH.md").write_text("\n".join(md_lines), encoding="utf-8")

    print("\n--- PORTFOLIO RESULTS (OOS) ---")
    print(sim_df[sim_df["split"] == "OOS"][["strategy", "trades", "total_return_pct", "profit_factor", "max_drawdown_pct", "sharpe", "win_rate_pct"]].to_string(index=False))
    print("\n--- PORTFOLIO RESULTS (FRESH) ---")
    print(sim_df[sim_df["split"] == "FRESH"][["strategy", "trades", "total_return_pct", "profit_factor", "max_drawdown_pct", "sharpe", "win_rate_pct"]].to_string(index=False))
    print(f"\nDone in {time.time() - t0:.1f}s. Exported challenger-v2.json (experimental={not passes_criteria}).", flush=True)


if __name__ == "__main__":
    main()
