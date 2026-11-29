"""Evaluation metrics for price-scale forecasting and directional accuracy."""

from __future__ import annotations

from typing import Any, Dict, Optional

import numpy as np


def compute_mae(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """Mean Absolute Error in original USD price scale."""
    y_t = np.asarray(y_true, dtype=np.float64)
    y_p = np.asarray(y_pred, dtype=np.float64)
    return float(np.mean(np.abs(y_t - y_p)))


def compute_rmse(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """Root Mean Squared Error in original USD price scale."""
    y_t = np.asarray(y_true, dtype=np.float64)
    y_p = np.asarray(y_pred, dtype=np.float64)
    return float(np.sqrt(np.mean((y_t - y_p) ** 2)))


def compute_mape(y_true: np.ndarray, y_pred: np.ndarray) -> float:
    """Mean Absolute Percentage Error (%) in original price scale."""
    y_t = np.asarray(y_true, dtype=np.float64)
    y_p = np.asarray(y_pred, dtype=np.float64)
    denom = np.where(np.abs(y_t) > 1e-12, np.abs(y_t), 1e-12)
    return float(np.mean(np.abs(y_t - y_p) / denom) * 100.0)


def compute_directional_accuracy(
    y_true_next: np.ndarray,
    y_pred_next: np.ndarray,
    prev_close: np.ndarray,
) -> Optional[float]:
    """
    Directional Accuracy (%): percentage of steps where the predicted non-zero
    price change agrees in sign with the actual price change:
        (y_pred_next - prev_close) * (y_true_next - prev_close) > 0

    If a model produces zero directional calls across the evaluation period
    (i.e. y_pred_next == prev_close everywhere, as in Naive Persistence),
    directional accuracy is undefined and returns None rather than reporting
    accidental matches on rare exact-zero-change candles.
    """
    y_t = np.asarray(y_true_next, dtype=np.float64)
    y_p = np.asarray(y_pred_next, dtype=np.float64)
    p_c = np.asarray(prev_close, dtype=np.float64)

    pred_delta = y_p - p_c
    actual_delta = y_t - p_c
    active_calls = pred_delta != 0.0
    if not np.any(active_calls):
        return None

    hits = (pred_delta * actual_delta) > 0.0
    return float(np.mean(hits) * 100.0)


def evaluate_predictions(
    y_true_next: np.ndarray,
    y_pred_next: np.ndarray,
    prev_close: np.ndarray,
    training_time_sec: float = 0.0,
    inference_time_sec: float = 0.0,
) -> Dict[str, Any]:
    """Compute complete set of price-scale evaluation metrics."""
    y_t = np.asarray(y_true_next, dtype=np.float64)
    y_p = np.asarray(y_pred_next, dtype=np.float64)
    p_c = np.asarray(prev_close, dtype=np.float64)

    if not (len(y_t) == len(y_p) == len(p_c)):
        raise ValueError(
            f"Length mismatch in evaluate_predictions: true={len(y_t)}, pred={len(y_p)}, prev={len(p_c)}"
        )

    errors = y_p - y_t
    pred_delta = y_p - p_c
    actual_delta = y_t - p_c
    directional_calls = int(np.sum(pred_delta != 0.0))
    strict_hits = int(np.sum((pred_delta * actual_delta) > 0.0))
    dir_acc = compute_directional_accuracy(y_t, y_p, p_c)

    return {
        "mae": round(compute_mae(y_t, y_p), 4),
        "rmse": round(compute_rmse(y_t, y_p), 4),
        "mape_pct": round(compute_mape(y_t, y_p), 4),
        "directional_accuracy_pct": round(dir_acc, 2) if dir_acc is not None else None,
        "directional_calls_pct": round(float(directional_calls / max(len(y_t), 1) * 100.0), 2),
        "strict_directional_hits": strict_hits,
        "mean_error": round(float(np.mean(errors)), 4),
        "std_error": round(float(np.std(errors)), 4),
        "training_time_sec": round(float(training_time_sec), 4),
        "inference_time_sec": round(float(inference_time_sec), 6),
        "inference_ms_per_sample": round(float(inference_time_sec * 1000.0 / max(len(y_t), 1)), 6),
        "n_samples": int(len(y_t)),
    }
