"""Comprehensive unit & integration tests for the CryptoPilot AI ML prediction module."""

from __future__ import annotations

import time
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from ml_prediction.models.baseline import NaivePersistenceModel
from ml_prediction.models.linear_regression import LinearRegressionModel
from ml_prediction.models.lstm import LSTMModel
from ml_prediction.models.random_forest import RandomForestModel
from ml_prediction.src.data_collection import clean_and_validate_ohlcv
from ml_prediction.src.evaluation import (
    compute_directional_accuracy,
    compute_mae,
    compute_rmse,
    evaluate_predictions,
)
from ml_prediction.src.features import FEATURE_SETS, engineer_features
from ml_prediction.src.preprocessing import (
    build_sequences_with_context,
    chronological_split,
    fit_scalers,
)


def _make_synthetic_ohlcv(n_bars: int = 360, seed: int = 123) -> pd.DataFrame:
    rng = np.random.default_rng(seed)
    start_ms = 1_700_000_000_000
    hour_ms = 3_600_000
    times = start_ms + np.arange(n_bars, dtype=np.int64) * hour_ms

    returns = rng.normal(0.0002, 0.006, size=n_bars)
    closes = 50000.0 * np.exp(np.cumsum(returns))
    opens = np.concatenate([[closes[0]], closes[:-1]])
    spread = np.abs(rng.normal(0.002, 0.001, size=n_bars)) * closes
    highs = np.maximum(opens, closes) + spread
    lows = np.minimum(opens, closes) - spread
    volumes = rng.uniform(100.0, 2000.0, size=n_bars)

    return pd.DataFrame(
        {
            "open_time": times,
            "open": opens,
            "high": highs,
            "low": lows,
            "close": closes,
            "volume": volumes,
            "close_time": times + hour_ms - 1,
            "quote_volume": volumes * closes,
            "trades_count": rng.integers(500, 5000, size=n_bars),
        }
    )


def test_data_cleaning_dedup_incomplete_and_gap_filling() -> None:
    df = _make_synthetic_ohlcv(40)
    # Introduce duplicate row, out-of-order row, incomplete candle, and a 1-hour gap
    gap_dropped = df.drop(index=[10]).reset_index(drop=True)
    dup_added = pd.concat([gap_dropped, gap_dropped.iloc[[5]]], ignore_index=True)
    shuffled = dup_added.sample(frac=1.0, random_state=7).reset_index(drop=True)

    # Set now_ms before the last row's close_time so the last row is considered incomplete
    now_ms = int(df["open_time"].iloc[-1]) + 1000
    cleaned, audit = clean_and_validate_ohlcv(shuffled, interval="1h", now_ms=now_ms, fill_missing_bars=True)

    assert audit["incomplete_candles_dropped"] == 1
    assert audit["duplicates_removed"] == 1
    assert audit["missing_bars_detected"] == 1
    assert audit["missing_bars_filled"] == 1
    assert cleaned["open_time"].is_monotonic_increasing
    assert cleaned["open_time"].is_unique
    assert len(cleaned) == 39
    assert (cleaned["low"] <= cleaned["open"]).all()
    assert (cleaned["low"] <= cleaned["close"]).all()
    assert (cleaned["high"] >= cleaned["open"]).all()
    assert (cleaned["high"] >= cleaned["close"]).all()


def test_feature_engineering_is_strictly_causal() -> None:
    df = _make_synthetic_ohlcv(120)
    feat_full = engineer_features(df, include_target=True)

    # Perturb a future candle (row 95) and verify features at earlier rows (< 95) are identical
    df_perturbed = df.copy()
    df_perturbed.loc[95, "close"] *= 1.35
    df_perturbed.loc[95, "high"] *= 1.35
    feat_pert = engineer_features(df_perturbed, include_target=True)

    check_time = int(df.loc[90, "open_time"])
    row_a = feat_full[feat_full["open_time"] == check_time][FEATURE_SETS["full"]].iloc[0]
    row_b = feat_pert[feat_pert["open_time"] == check_time][FEATURE_SETS["full"]].iloc[0]
    np.testing.assert_allclose(row_a.to_numpy(), row_b.to_numpy(), rtol=1e-12, atol=1e-12)


def test_chronological_split_and_zero_scaler_leakage() -> None:
    df = _make_synthetic_ohlcv(260)
    feat_df = engineer_features(df, include_target=True)
    splits = chronological_split(feat_df, 0.70, 0.15, 0.15)

    assert splits.train_df["open_time"].max() < splits.val_df["open_time"].min()
    assert splits.val_df["open_time"].max() < splits.test_df["open_time"].min()

    # Scale with train-only scaler; verify train mean ~ 0 while perturbed test does not alter scaler
    cols = FEATURE_SETS["full"]
    x_scaler, _ = fit_scalers(splits.train_df, cols)
    train_mean = x_scaler.transform(splits.train_df[cols].to_numpy()).mean(axis=0)
    np.testing.assert_allclose(train_mean, 0.0, atol=1e-10)

    test_extreme = splits.test_df.copy()
    test_extreme[cols] = test_extreme[cols] * 100.0
    x_scaler_2, _ = fit_scalers(splits.train_df, cols)
    np.testing.assert_allclose(x_scaler.mean_, x_scaler_2.mean_, rtol=0, atol=0)
    np.testing.assert_allclose(x_scaler.scale_, x_scaler_2.scale_, rtol=0, atol=0)


def test_sequence_generation_with_context_aligns_all_models() -> None:
    df = _make_synthetic_ohlcv(260)
    feat_df = engineer_features(df, include_target=True)
    splits = chronological_split(feat_df, 0.70, 0.15, 0.15)
    cols = FEATURE_SETS["full"]
    x_scaler, _ = fit_scalers(splits.train_df, cols)

    seq_len = 24
    x_train, y_train, _, _ = build_sequences_with_context(
        splits.train_df, None, cols, x_scaler, sequence_length=seq_len
    )
    x_val, y_val, _, _ = build_sequences_with_context(
        splits.val_df, splits.train_df, cols, x_scaler, sequence_length=seq_len
    )
    x_test, y_test, prev_c, actual_c = build_sequences_with_context(
        splits.test_df, splits.val_df, cols, x_scaler, sequence_length=seq_len
    )

    assert x_train.shape == (len(splits.train_df) - seq_len + 1, seq_len, len(cols))
    assert x_val.shape == (len(splits.val_df), seq_len, len(cols))
    assert x_test.shape == (len(splits.test_df), seq_len, len(cols))
    assert len(y_test) == len(splits.test_df)
    np.testing.assert_allclose(prev_c, splits.test_df["close"].to_numpy())
    np.testing.assert_allclose(actual_c, splits.test_df["target_close"].to_numpy())


def test_metrics_calculations() -> None:
    prev = np.array([100.0, 100.0, 100.0, 100.0])
    true = np.array([102.0, 98.0, 105.0, 100.0])
    pred = np.array([101.0, 99.0, 99.0, 101.0])

    assert np.isclose(compute_mae(true, pred), 2.25)
    assert np.isclose(compute_rmse(true, pred), np.sqrt((1 + 1 + 36 + 1) / 4.0))
    # Strict movement agreement: (+,+)=hit, (-,-)=hit, (+,-)=miss, (0,+)=miss -> 2/4 = 50%
    assert np.isclose(compute_directional_accuracy(true, pred, prev), 50.0)
    summary = evaluate_predictions(true, pred, prev, training_time_sec=0.5, inference_time_sec=0.01)
    assert summary["n_samples"] == 4
    assert summary["directional_accuracy_pct"] == 50.0
    assert summary["directional_calls_pct"] == 100.0

    # Zero-change baseline (y_pred == prev_close everywhere) makes 0 directional calls -> None
    assert compute_directional_accuracy(true, prev.copy(), prev) is None
    base_summary = evaluate_predictions(true, prev.copy(), prev)
    assert base_summary["directional_accuracy_pct"] is None
    assert base_summary["directional_calls_pct"] == 0.0
    assert base_summary["strict_directional_hits"] == 0


def test_all_four_models_fit_predict_and_save_load(tmp_path: Path) -> None:
    df = _make_synthetic_ohlcv(260)
    feat_df = engineer_features(df, include_target=True)
    splits = chronological_split(feat_df, 0.70, 0.15, 0.15)
    cols = FEATURE_SETS["full"]
    n_test = len(splits.test_df)

    # 1. Baseline
    base = NaivePersistenceModel().fit(splits.train_df)
    p_base, _ = base.predict(splits.test_df)
    assert p_base.shape == (n_test,)
    base.save(tmp_path / "base.json")
    p_base_loaded, _ = NaivePersistenceModel.load(tmp_path / "base.json").predict(splits.test_df)
    np.testing.assert_allclose(p_base, p_base_loaded)

    # 2. Linear Regression
    lr = LinearRegressionModel(feature_cols=cols).fit(splits.train_df)
    p_lr, _ = lr.predict(splits.test_df)
    assert p_lr.shape == (n_test,)
    lr.save(tmp_path / "lr.joblib")
    p_lr_loaded, _ = LinearRegressionModel.load(tmp_path / "lr.joblib").predict(splits.test_df)
    np.testing.assert_allclose(p_lr, p_lr_loaded)

    # 3. Random Forest
    rf = RandomForestModel(feature_cols=cols, n_estimators=20, max_depth=5, n_jobs=1).fit(splits.train_df)
    p_rf, _ = rf.predict(splits.test_df)
    assert p_rf.shape == (n_test,)
    rf.save(tmp_path / "rf.joblib")
    p_rf_loaded, _ = RandomForestModel.load(tmp_path / "rf.joblib").predict(splits.test_df)
    np.testing.assert_allclose(p_rf, p_rf_loaded)

    # 4. LSTM
    lstm = LSTMModel(
        feature_cols=cols,
        hidden_size_1=16,
        hidden_size_2=8,
        sequence_length=12,
        epochs=3,
        batch_size=32,
        prefer_mps=False,
    ).fit(splits.train_df, splits.val_df)
    p_lstm, _ = lstm.predict(splits.test_df, context_df=splits.val_df)
    assert p_lstm.shape == (n_test,)
    assert len(lstm.history) >= 1
    lstm.save(tmp_path / "lstm.pt")
    lstm_loaded = LSTMModel.load(tmp_path / "lstm.pt")
    p_lstm_loaded, _ = lstm_loaded.predict(splits.test_df, context_df=splits.val_df)
    np.testing.assert_allclose(p_lstm, p_lstm_loaded, rtol=1e-5, atol=1e-5)
    next_live = lstm_loaded.predict_next_price_from_tail(splits.test_df)
    assert np.isfinite(next_live) and next_live > 0
