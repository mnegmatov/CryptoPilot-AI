"""Model 2: Linear Regression Predictor using scikit-learn."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Dict, List, Tuple

import joblib
import numpy as np
import pandas as pd
from sklearn.linear_model import LinearRegression
from sklearn.preprocessing import StandardScaler


class LinearRegressionModel:
    """Ordinary Least Squares Linear Regression predicting next-hour closing price."""

    name = "Linear Regression"

    def __init__(
        self,
        feature_cols: List[str],
        fit_intercept: bool = True,
        feature_set_name: str = "full",
        lag_window: int = 24,
    ) -> None:
        self.feature_cols = list(feature_cols)
        self.fit_intercept = fit_intercept
        self.feature_set_name = feature_set_name
        self.lag_window = lag_window
        self.scaler = StandardScaler()
        self.model = LinearRegression(fit_intercept=fit_intercept)
        self.training_time_sec: float = 0.0
        self.is_fitted: bool = False

    def fit(self, train_df: pd.DataFrame) -> "LinearRegressionModel":
        t0 = time.perf_counter()
        x_train = train_df[self.feature_cols].to_numpy(dtype=np.float64)
        y_train = train_df["target_close"].to_numpy(dtype=np.float64)

        x_scaled = self.scaler.fit_transform(x_train)
        self.model.fit(x_scaled, y_train)
        self.training_time_sec = time.perf_counter() - t0
        self.is_fitted = True
        return self

    def predict(self, df: pd.DataFrame) -> Tuple[np.ndarray, float]:
        if not self.is_fitted:
            raise RuntimeError("LinearRegressionModel must be fitted before calling predict.")
        t0 = time.perf_counter()
        x = df[self.feature_cols].to_numpy(dtype=np.float64)
        x_scaled = self.scaler.transform(x)
        preds = self.model.predict(x_scaled).astype(np.float64)
        elapsed = time.perf_counter() - t0
        return preds, elapsed

    def get_config(self) -> Dict[str, Any]:
        return {
            "fit_intercept": self.fit_intercept,
            "feature_set": self.feature_set_name,
            "lag_window": self.lag_window,
            "num_features": len(self.feature_cols),
        }

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(
            {
                "feature_cols": self.feature_cols,
                "fit_intercept": self.fit_intercept,
                "feature_set_name": self.feature_set_name,
                "lag_window": self.lag_window,
                "scaler": self.scaler,
                "model": self.model,
                "training_time_sec": self.training_time_sec,
            },
            path,
        )

    @classmethod
    def load(cls, path: Path) -> "LinearRegressionModel":
        data = joblib.load(path)
        inst = cls(
            feature_cols=data["feature_cols"],
            fit_intercept=data["fit_intercept"],
            feature_set_name=data["feature_set_name"],
            lag_window=data["lag_window"],
        )
        inst.scaler = data["scaler"]
        inst.model = data["model"]
        inst.training_time_sec = float(data["training_time_sec"])
        inst.is_fitted = True
        return inst
