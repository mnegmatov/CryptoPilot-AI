"""Model 3: Random Forest Regressor using scikit-learn."""

from __future__ import annotations

import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple, Union

import joblib
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestRegressor
from sklearn.preprocessing import StandardScaler


class RandomForestModel:
    """
    Random Forest Regressor predicting next-hour log return and reconstructing
    the next closing price via P_hat(t+1) = P(t) * exp(r_hat(t+1)).
    Predicting log returns avoids tree extrapolation clipping when asset prices
    move outside the training price range.
    """

    name = "Random Forest"

    def __init__(
        self,
        feature_cols: List[str],
        n_estimators: int = 200,
        max_depth: Optional[int] = 10,
        min_samples_split: int = 5,
        min_samples_leaf: int = 5,
        max_features: Union[str, float, int] = "sqrt",
        random_state: int = 42,
        n_jobs: int = -1,
    ) -> None:
        self.feature_cols = list(feature_cols)
        self.n_estimators = n_estimators
        self.max_depth = max_depth
        self.min_samples_split = min_samples_split
        self.min_samples_leaf = min_samples_leaf
        self.max_features = max_features
        self.random_state = random_state
        self.n_jobs = n_jobs

        self.scaler = StandardScaler()
        self.model = RandomForestRegressor(
            n_estimators=n_estimators,
            max_depth=max_depth,
            min_samples_split=min_samples_split,
            min_samples_leaf=min_samples_leaf,
            max_features=max_features,
            random_state=random_state,
            n_jobs=n_jobs,
        )
        self.training_time_sec: float = 0.0
        self.is_fitted: bool = False

    def fit(self, train_df: pd.DataFrame) -> "RandomForestModel":
        t0 = time.perf_counter()
        x_train = train_df[self.feature_cols].to_numpy(dtype=np.float64)
        y_train = train_df["target_log_return"].to_numpy(dtype=np.float64)

        x_scaled = self.scaler.fit_transform(x_train)
        self.model.fit(x_scaled, y_train)
        self.training_time_sec = time.perf_counter() - t0
        self.is_fitted = True
        return self

    def predict(self, df: pd.DataFrame) -> Tuple[np.ndarray, float]:
        if not self.is_fitted:
            raise RuntimeError("RandomForestModel must be fitted before calling predict.")
        t0 = time.perf_counter()
        x = df[self.feature_cols].to_numpy(dtype=np.float64)
        x_scaled = self.scaler.transform(x)
        pred_log_ret = self.model.predict(x_scaled).astype(np.float64)
        pred_log_ret = np.clip(pred_log_ret, -0.5, 0.5)
        current_close = df["close"].to_numpy(dtype=np.float64)
        preds = current_close * np.exp(pred_log_ret)
        elapsed = time.perf_counter() - t0
        return preds, elapsed

    def get_top_features(self, top_k: int = 10) -> List[Dict[str, float]]:
        if not self.is_fitted:
            return []
        importances = self.model.feature_importances_
        pairs = sorted(
            zip(self.feature_cols, importances),
            key=lambda item: item[1],
            reverse=True,
        )[:top_k]
        return [{"feature": name, "importance": round(float(val), 6)} for name, val in pairs]

    def get_config(self) -> Dict[str, Any]:
        return {
            "n_estimators": self.n_estimators,
            "max_depth": self.max_depth,
            "min_samples_split": self.min_samples_split,
            "min_samples_leaf": self.min_samples_leaf,
            "max_features": self.max_features,
            "random_state": self.random_state,
            "target_representation": "log_return -> P_t * exp(r_hat)",
            "num_features": len(self.feature_cols),
        }

    def save(self, path: Path) -> None:
        path.parent.mkdir(parents=True, exist_ok=True)
        joblib.dump(
            {
                "feature_cols": self.feature_cols,
                "n_estimators": self.n_estimators,
                "max_depth": self.max_depth,
                "min_samples_split": self.min_samples_split,
                "min_samples_leaf": self.min_samples_leaf,
                "max_features": self.max_features,
                "random_state": self.random_state,
                "n_jobs": self.n_jobs,
                "scaler": self.scaler,
                "model": self.model,
                "training_time_sec": self.training_time_sec,
            },
            path,
        )

    @classmethod
    def load(cls, path: Path) -> "RandomForestModel":
        data = joblib.load(path)
        inst = cls(
            feature_cols=data["feature_cols"],
            n_estimators=data["n_estimators"],
            max_depth=data["max_depth"],
            min_samples_split=data["min_samples_split"],
            min_samples_leaf=data["min_samples_leaf"],
            max_features=data["max_features"],
            random_state=data["random_state"],
            n_jobs=data["n_jobs"],
        )
        inst.scaler = data["scaler"]
        inst.model = data["model"]
        inst.training_time_sec = float(data["training_time_sec"])
        inst.is_fitted = True
        return inst
