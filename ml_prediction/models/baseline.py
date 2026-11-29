"""Model 1: Naive Persistence Baseline (predicts next close equals current close)."""

from __future__ import annotations

import json
import time
from pathlib import Path
from typing import Any, Dict, Tuple

import numpy as np
import pandas as pd


class NaivePersistenceModel:
    """Reference baseline: P_hat(t+1) = P(t)."""

    name = "Naive Persistence"

    def __init__(self) -> None:
        self.training_time_sec: float = 0.0
        self.is_fitted: bool = False

    def fit(self, train_df: pd.DataFrame) -> "NaivePersistenceModel":
        t0 = time.perf_counter()
        if "close" not in train_df.columns or train_df.empty:
            raise ValueError("train_df must be non-empty and contain 'close'.")
        self.is_fitted = True
        self.training_time_sec = time.perf_counter() - t0
        return self

    def predict(self, df: pd.DataFrame) -> Tuple[np.ndarray, float]:
        if not self.is_fitted:
            raise RuntimeError("NaivePersistenceModel must be fitted before calling predict.")
        t0 = time.perf_counter()
        preds = df["close"].to_numpy(dtype=np.float64).copy()
        elapsed = time.perf_counter() - t0
        return preds, elapsed

    def get_config(self) -> Dict[str, Any]:
        return {"rule": "y_hat[t+1] = close[t]"}

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        payload = {
            "name": self.name,
            "config": self.get_config(),
            "training_time_sec": self.training_time_sec,
        }
        path.write_text(json.dumps(payload, indent=2), encoding="utf-8")

    @classmethod
    def load(cls, path: Path) -> "NaivePersistenceModel":
        payload = json.loads(path.read_text(encoding="utf-8"))
        inst = cls()
        inst.is_fitted = True
        inst.training_time_sec = float(payload.get("training_time_sec", 0.0))
        return inst
