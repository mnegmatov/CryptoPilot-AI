"""Chronological dataset splitting, leakage-free scaling, and sequence building."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
from sklearn.preprocessing import StandardScaler


@dataclass
class ChronologicalSplits:
    """Container for strictly chronological train, validation, and test splits."""

    train_df: pd.DataFrame
    val_df: pd.DataFrame
    test_df: pd.DataFrame
    split_metadata: Dict[str, object]


def chronological_split(
    df: pd.DataFrame,
    train_ratio: float = 0.70,
    val_ratio: float = 0.15,
    test_ratio: float = 0.15,
) -> ChronologicalSplits:
    """
    Split a time-ordered DataFrame into chronological train / validation / test sets.
    Never shuffles observations.
    """
    if not np.isclose(train_ratio + val_ratio + test_ratio, 1.0, atol=1e-6):
        raise ValueError("Split ratios must sum to 1.0.")
    if df.empty or len(df) < 100:
        raise ValueError(f"Dataset too small to split reliably: {len(df)} rows.")
    if not df["open_time"].is_monotonic_increasing:
        raise ValueError("DataFrame must be sorted chronologically by open_time before splitting.")

    n = len(df)
    train_end = int(n * train_ratio)
    val_end = train_end + int(n * val_ratio)

    train_df = df.iloc[:train_end].copy().reset_index(drop=True)
    val_df = df.iloc[train_end:val_end].copy().reset_index(drop=True)
    test_df = df.iloc[val_end:].copy().reset_index(drop=True)

    def _fmt_date(frame: pd.DataFrame) -> Tuple[str, str]:
        if frame.empty:
            return ("—", "—")
        start = pd.to_datetime(int(frame["open_time"].iloc[0]), unit="ms", utc=True).strftime("%Y-%m-%dT%H:%M:%SZ")
        end = pd.to_datetime(int(frame["open_time"].iloc[-1]), unit="ms", utc=True).strftime("%Y-%m-%dT%H:%M:%SZ")
        return start, end

    tr_s, tr_e = _fmt_date(train_df)
    va_s, va_e = _fmt_date(val_df)
    te_s, te_e = _fmt_date(test_df)

    meta = {
        "total_observations": int(n),
        "train_size": int(len(train_df)),
        "val_size": int(len(val_df)),
        "test_size": int(len(test_df)),
        "train_range_utc": [tr_s, tr_e],
        "val_range_utc": [va_s, va_e],
        "test_range_utc": [te_s, te_e],
    }
    return ChronologicalSplits(train_df=train_df, val_df=val_df, test_df=test_df, split_metadata=meta)


def fit_scalers(
    train_df: pd.DataFrame,
    feature_cols: List[str],
    target_col: str = "target_log_return",
) -> Tuple[StandardScaler, StandardScaler]:
    """
    Fit feature and target StandardScalers strictly on training data only.
    Returns (feature_scaler, target_scaler).
    """
    x_scaler = StandardScaler()
    y_scaler = StandardScaler()

    x_train = train_df[feature_cols].to_numpy(dtype=np.float64)
    y_train = train_df[[target_col]].to_numpy(dtype=np.float64)

    x_scaler.fit(x_train)
    y_scaler.fit(y_train)
    return x_scaler, y_scaler


def build_sequences_with_context(
    target_df: pd.DataFrame,
    context_df: Optional[pd.DataFrame],
    feature_cols: List[str],
    x_scaler: StandardScaler,
    sequence_length: int,
    target_col: Optional[str] = "target_log_return",
) -> Tuple[np.ndarray, np.ndarray, np.ndarray, np.ndarray]:
    """
    Build 3D chronological sequences (N, sequence_length, F) for LSTM.

    When `context_df` (the immediately preceding chronological split, e.g. train before val,
    or val before test) is provided, its final (sequence_length - 1) rows are prepended as
    purely historical context so that EVERY row in `target_df` receives a prediction and all
    models are evaluated on the exact same timestamps.
    When `context_df` is None (training split), the first (sequence_length - 1) rows cannot
    form a full window and are skipped.
    """
    if sequence_length < 1:
        raise ValueError("sequence_length must be >= 1")

    if context_df is not None and not context_df.empty:
        needed_ctx = sequence_length - 1
        if len(context_df) < needed_ctx:
            raise ValueError(
                f"Context DataFrame has {len(context_df)} rows, fewer than required {needed_ctx}."
            )
        prefix = context_df.iloc[-needed_ctx:] if needed_ctx > 0 else context_df.iloc[0:0]
        combined = pd.concat([prefix, target_df], axis=0, ignore_index=True)
        start_idx = needed_ctx
    else:
        combined = target_df.reset_index(drop=True)
        start_idx = sequence_length - 1

    x_scaled = x_scaler.transform(combined[feature_cols].to_numpy(dtype=np.float64))
    has_target = target_col is not None and target_col in combined.columns
    y_target = (
        combined[target_col].to_numpy(dtype=np.float64)
        if has_target
        else np.zeros(len(combined), dtype=np.float64)
    )
    prev_close = combined["close"].to_numpy(dtype=np.float64)
    actual_next_close = (
        combined["target_close"].to_numpy(dtype=np.float64)
        if "target_close" in combined.columns
        else np.zeros(len(combined), dtype=np.float64)
    )

    sequences: List[np.ndarray] = []
    targets: List[float] = []
    prev_closes: List[float] = []
    next_closes: List[float] = []

    for idx in range(start_idx, len(combined)):
        window = x_scaled[idx - sequence_length + 1 : idx + 1]
        sequences.append(window)
        targets.append(y_target[idx])
        prev_closes.append(prev_close[idx])
        next_closes.append(actual_next_close[idx])

    return (
        np.asarray(sequences, dtype=np.float32),
        np.asarray(targets, dtype=np.float32),
        np.asarray(prev_closes, dtype=np.float64),
        np.asarray(next_closes, dtype=np.float64),
    )
