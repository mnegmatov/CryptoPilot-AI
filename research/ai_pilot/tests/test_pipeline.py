"""Pytest checks for AI Pilot Python research pipeline invariants."""
from __future__ import annotations

import json
import pathlib
import sys

import numpy as np
import pandas as pd

ROOT = pathlib.Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "research" / "ai_pilot"))

from indicators import atr_wilder, compute_features, rsi_wilder
from ml_research import label_candidate_outcome, purged_tscv_splits
from simulator import SimConfig, round_qty


def test_rsi_flat_and_rising():
    flat = np.full(40, 100.0)
    r = rsi_wilder(flat, 14)
    assert np.all(r[14:] == 50.0)

    up = np.arange(100.0, 140.0)
    r2 = rsi_wilder(up, 14)
    assert np.all(r2[14:] == 100.0)


def test_compute_features_is_strictly_causal():
    rng = np.random.default_rng(7)
    n = 260
    close = 100.0 + np.cumsum(rng.normal(0.0, 1.0, n))
    df = pd.DataFrame({
        "timestamp": np.arange(n, dtype=np.int64) * 14_400_000 + 1_700_000_000_000,
        "open": close - 0.2,
        "high": close + 1.0,
        "low": close - 1.0,
        "close": close,
        "volume": rng.uniform(100, 1000, n),
    })
    f_full = compute_features(df)
    f_cut = compute_features(df.iloc[:240].reset_index(drop=True))
    for col in ("ema20", "ema50", "ema200", "rsi14", "atr14", "adx14", "bb_width", "hh20_prev", "ll20_prev"):
        v1 = f_full[col].iloc[239]
        v2 = f_cut[col].iloc[239]
        assert np.isclose(v1, v2, rtol=1e-9, atol=1e-9), f"Lookahead detected in {col}: {v1} vs {v2}"


def test_purged_tscv_respects_embargo():
    n = 400
    ts = np.arange(n, dtype=np.int64) * 14_400_000
    exit_ts = ts + 20 * 14_400_000  # overlapping 20-bar labels
    embargo = 5 * 86_400_000
    splits = purged_tscv_splits(ts, exit_ts, n_splits=4, embargo_ms=embargo)
    assert len(splits) > 0
    for tr_i, va_i in splits:
        val_start = ts[va_i[0]]
        assert np.all(exit_ts[tr_i] < val_start - embargo)


def test_round_qty_and_model_schema():
    assert round_qty(1.234567, 50000.0) == 1.2345
    assert round_qty(12.3456, 20.0) == 12.345
    assert round_qty(123.456, 0.5) == 123.4
    champ = ROOT / "src" / "core" / "ai-pilot" / "models" / "champion-v1.json"
    if champ.exists():
        data = json.loads(champ.read_text(encoding="utf-8"))
        assert data["kind"] == "logistic_regression"
        assert len(data["featureNames"]) == len(data["coefficients"]) == len(data["scalerMean"])

def test_long_and_short_swing_labels_do_not_use_a_fixed_profit_target():
    candles = pd.DataFrame({
        "timestamp": np.arange(4) * 14_400_000,
        "open": [100., 100., 103., 101.],
        "high": [100., 103., 103., 101.],
        "low": [100., 100., 101., 100.],
        "close": [100., 103., 101., 101.],
    })
    mirrored = candles.copy()
    mirrored["open"] = 200 - candles["open"]
    mirrored["high"] = 200 - candles["low"]
    mirrored["low"] = 200 - candles["high"]
    mirrored["close"] = 200 - candles["close"]
    funding = {"BTCUSDT": (np.array([0]), np.array([0.0]))}
    args = (1., "swing5", "BTCUSDT", funding)
    long_result = label_candidate_outcome(candles, 0, "LONG", *args, fee_rate=0., slip_rate=0.)
    short_result = label_candidate_outcome(mirrored, 0, "SHORT", *args, fee_rate=0., slip_rate=0.)
    assert long_result == short_result
    assert long_result[2] == 3
