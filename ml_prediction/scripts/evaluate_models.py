"""CLI script: Load saved trained models and evaluate on the untouched chronological test set."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

import numpy as np
import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml_prediction.models.baseline import NaivePersistenceModel
from ml_prediction.models.linear_regression import LinearRegressionModel
from ml_prediction.models.lstm import LSTMModel
from ml_prediction.models.random_forest import RandomForestModel
from ml_prediction.src.data_collection import normalize_symbol
from ml_prediction.src.evaluation import evaluate_predictions
from ml_prediction.src.preprocessing import chronological_split
from ml_prediction.src.training import load_config


def main() -> None:
    parser = argparse.ArgumentParser(description="Evaluate saved ML models on the untouched test set.")
    parser.add_argument("--config", default="ml_prediction/config/config.yaml")
    args = parser.parse_args()

    cfg = load_config(ROOT / args.config)
    base_dir = ROOT / "ml_prediction"
    split_cfg = cfg["split"]

    for symbol in cfg["data"]["symbols"]:
        sym = normalize_symbol(symbol)
        proc_csv = base_dir / "data" / "processed" / f"{sym}_{cfg['data']['interval']}_features.csv"
        if not proc_csv.exists():
            raise FileNotFoundError(f"Processed dataset not found: {proc_csv}. Run prepare_data.py first.")

        feat_df = pd.read_csv(proc_csv)
        splits = chronological_split(
            feat_df,
            train_ratio=float(split_cfg["train_ratio"]),
            val_ratio=float(split_cfg["val_ratio"]),
            test_ratio=float(split_cfg["test_ratio"]),
        )
        val_df = splits.val_df
        test_df = splits.test_df
        test_true = test_df["target_close"].to_numpy(dtype=np.float64)
        test_prev = test_df["close"].to_numpy(dtype=np.float64)

        artifacts_dir = base_dir / "artifacts" / sym
        baseline = NaivePersistenceModel.load(artifacts_dir / "naive_persistence.json")
        linreg = LinearRegressionModel.load(artifacts_dir / "linear_regression.joblib")
        rf = RandomForestModel.load(artifacts_dir / "random_forest.joblib")
        lstm = LSTMModel.load(artifacts_dir / "lstm.pt")

        p_base, t_base = baseline.predict(test_df)
        p_lr, t_lr = linreg.predict(test_df)
        p_rf, t_rf = rf.predict(test_df)
        p_lstm, t_lstm = lstm.predict(test_df, context_df=val_df)

        results = {
            "Naive Persistence": evaluate_predictions(test_true, p_base, test_prev, baseline.training_time_sec, t_base),
            "Linear Regression": evaluate_predictions(test_true, p_lr, test_prev, linreg.training_time_sec, t_lr),
            "Random Forest": evaluate_predictions(test_true, p_rf, test_prev, rf.training_time_sec, t_rf),
            "LSTM": evaluate_predictions(test_true, p_lstm, test_prev, lstm.training_time_sec, t_lstm),
        }
        print(f"\n=== {sym} Untouched Test Evaluation ({len(test_df)} samples) ===")
        print(json.dumps(results, indent=2))


if __name__ == "__main__":
    main()
