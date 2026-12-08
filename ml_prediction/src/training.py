"""Reproducible training, hyperparameter optimization, and evaluation orchestration."""

from __future__ import annotations

import json
import logging
import platform
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import joblib
import matplotlib
import numpy as np
import pandas as pd
import sklearn
import torch
import yaml

from ml_prediction.models.baseline import NaivePersistenceModel
from ml_prediction.models.linear_regression import LinearRegressionModel
from ml_prediction.models.lstm import LSTMModel
from ml_prediction.models.random_forest import RandomForestModel
from ml_prediction.src.data_collection import collect_binance_ohlcv, normalize_symbol, relative_display_path
from ml_prediction.src.evaluation import evaluate_predictions
from ml_prediction.src.features import FEATURE_SETS, build_features_for_lag_window, engineer_features
from ml_prediction.src.preprocessing import chronological_split
from ml_prediction.src.visualization import (
    plot_actual_vs_predicted,
    plot_error_distributions,
    plot_lstm_training_history,
    plot_model_comparison_bars,
)

logger = logging.getLogger(__name__)


def load_config(config_path: Path = Path("ml_prediction/config/config.yaml")) -> Dict[str, Any]:
    with config_path.open("r", encoding="utf-8") as fh:
        return yaml.safe_load(fh)


def get_environment_metadata() -> Dict[str, Any]:
    """Capture exact Python, library, OS, and hardware details for reproducibility."""
    cpu_brand = platform.processor() or platform.machine()
    ram_gb: Optional[float] = None
    if sys.platform == "darwin":
        try:
            cpu_brand = subprocess.check_output(
                ["sysctl", "-n", "machdep.cpu.brand_string"], text=True
            ).strip()
            mem_bytes = int(
                subprocess.check_output(["sysctl", "-n", "hw.memsize"], text=True).strip()
            )
            ram_gb = round(mem_bytes / (1024**3), 2)
        except Exception:
            pass

    return {
        "python_version": platform.python_version(),
        "os": f"{platform.system()} {platform.release()}",
        "architecture": platform.machine(),
        "cpu": cpu_brand,
        "ram_gb": ram_gb,
        "mps_available": bool(torch.backends.mps.is_available()),
        "libraries": {
            "numpy": np.__version__,
            "pandas": pd.__version__,
            "scikit_learn": sklearn.__version__,
            "torch": torch.__version__,
            "matplotlib": matplotlib.__version__,
            "joblib": joblib.__version__,
        },
        "recorded_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
    }


def prepare_symbol_dataset(
    symbol: str,
    cfg: Dict[str, Any],
    base_dir: Path = Path("ml_prediction"),
    force_download: bool = False,
) -> Tuple[pd.DataFrame, pd.DataFrame, Dict[str, Any]]:
    """Collect (or load cached) raw data, engineer features, and save processed CSV."""
    sym = normalize_symbol(symbol)
    data_cfg = cfg["data"]
    raw_dir = base_dir / "data" / "raw"
    processed_dir = base_dir / "data" / "processed"
    processed_dir.mkdir(parents=True, exist_ok=True)

    raw_df, raw_meta = collect_binance_ohlcv(
        symbol=sym,
        interval=data_cfg["interval"],
        target_bars=int(data_cfg["target_bars"]),
        raw_dir=raw_dir,
        endpoints=data_cfg.get("binance_endpoints"),
        request_timeout_sec=int(data_cfg.get("request_timeout_sec", 10)),
        rate_limit_delay_sec=float(data_cfg.get("rate_limit_delay_sec", 0.12)),
        max_retries=int(data_cfg.get("max_retries", 3)),
        cache_max_age_hours=float(data_cfg.get("cache_max_age_hours", 24)),
        force=force_download,
    )

    feat_df = engineer_features(raw_df, include_target=True)
    processed_csv = processed_dir / f"{sym}_{data_cfg['interval']}_features.csv"
    feat_df.to_csv(processed_csv, index=False)

    proc_meta = {
        **raw_meta,
        "processed_file": relative_display_path(processed_csv),
        "processed_observations": int(len(feat_df)),
        "processed_start_utc": str(feat_df["timestamp_utc"].iloc[0]),
        "processed_end_utc": str(feat_df["timestamp_utc"].iloc[-1]),
        "feature_count_full": len(FEATURE_SETS["full"]),
        "prediction_horizon": "t+1 (next 1h candle close)",
    }
    (processed_dir / f"{sym}_{data_cfg['interval']}_processed_meta.json").write_text(
        json.dumps(proc_meta, indent=2), encoding="utf-8"
    )
    return raw_df, feat_df, proc_meta


def _build_lstm_search_space(opt_cfg: Dict[str, Any]) -> List[Dict[str, Any]]:
    """
    Construct a focused, computationally affordable search space on MacBook Air M2
    covering hidden sizes, learning rates, batch sizes, sequence lengths, and dropouts.
    """
    lstm_cfg = opt_cfg["lstm"]
    configs: List[Dict[str, Any]] = []
    seen = set()

    def add_cfg(h1: int, h2: int, lr: float, bs: int, seq: int, drop: float, tag: str) -> None:
        key = (h1, h2, lr, bs, seq, drop)
        if key not in seen:
            seen.add(key)
            configs.append(
                {
                    "hidden_size_1": h1,
                    "hidden_size_2": h2,
                    "learning_rate": lr,
                    "batch_size": bs,
                    "sequence_length": seq,
                    "dropout": drop,
                    "sweep_group": tag,
                }
            )

    # 1. Hidden size sweep (default lr=0.001, bs=64, seq=24, drop=0.2)
    for h1, h2 in lstm_cfg["hidden_configs"]:
        add_cfg(h1, h2, 0.001, 64, 24, 0.2, "hidden_size")

    # 2. Learning rate sweep
    for lr in lstm_cfg["learning_rates"]:
        add_cfg(64, 32, lr, 64, 24, 0.2, "learning_rate")

    # 3. Batch size sweep
    for bs in lstm_cfg["batch_sizes"]:
        add_cfg(64, 32, 0.001, bs, 24, 0.2, "batch_size")

    # 4. Sequence length sweep
    for seq in lstm_cfg["sequence_lengths"]:
        add_cfg(64, 32, 0.001, 64, seq, 0.2, "sequence_length")

    # 5. Dropout sweep
    for drop in lstm_cfg["dropouts"]:
        add_cfg(64, 32, 0.001, 64, 24, drop, "dropout")

    return configs


def optimize_symbol_models(
    symbol: str,
    feat_df: pd.DataFrame,
    cfg: Dict[str, Any],
    base_dir: Path = Path("ml_prediction"),
) -> Tuple[List[Dict[str, Any]], Dict[str, Dict[str, Any]]]:
    """
    Run structured validation-set hyperparameter optimization for Linear Regression,
    Random Forest, and LSTM. Strictly never touches the test set.
    """
    sym = normalize_symbol(symbol)
    seed = int(cfg["project"]["random_seed"])
    split_cfg = cfg["split"]
    splits = chronological_split(
        feat_df,
        train_ratio=float(split_cfg["train_ratio"]),
        val_ratio=float(split_cfg["val_ratio"]),
        test_ratio=float(split_cfg["test_ratio"]),
    )

    train_df = splits.train_df
    val_df = splits.val_df
    val_true = val_df["target_close"].to_numpy(dtype=np.float64)
    val_prev = val_df["close"].to_numpy(dtype=np.float64)

    experiments: List[Dict[str, Any]] = []
    best_configs: Dict[str, Dict[str, Any]] = {}
    opt_cfg = cfg["optimization"]

    # ------------------------------------------------------------------
    # 1. Linear Regression Optimization: feature sets x lag windows
    # ------------------------------------------------------------------
    lr_records: List[Dict[str, Any]] = []
    lr_exp_idx = 0
    for feat_set in opt_cfg["linear_regression"]["feature_sets"]:
        lag_options = (
            [24] if feat_set == "ohlcv_technical" else opt_cfg["linear_regression"]["lag_windows"]
        )
        for lag_win in lag_options:
            lr_exp_idx += 1
            exp_id = f"{sym}_LR_{lr_exp_idx:02d}"
            cols = build_features_for_lag_window(lag_window=int(lag_win), base_set=feat_set)
            try:
                model = LinearRegressionModel(
                    feature_cols=cols,
                    fit_intercept=True,
                    feature_set_name=feat_set,
                    lag_window=int(lag_win),
                )
                model.fit(train_df)
                preds, inf_time = model.predict(val_df)
                metrics = evaluate_predictions(
                    val_true, preds, val_prev, model.training_time_sec, inf_time
                )
                rec = {
                    "experiment_id": exp_id,
                    "symbol": sym,
                    "model": "Linear Regression",
                    "hyperparameters": {
                        "feature_set": feat_set,
                        "lag_window": int(lag_win),
                        "num_features": len(cols),
                    },
                    "val_mae": metrics["mae"],
                    "val_rmse": metrics["rmse"],
                    "val_directional_accuracy": metrics["directional_accuracy_pct"],
                    "training_time_sec": metrics["training_time_sec"],
                    "status": "ok",
                    "error": "",
                    "selected": False,
                    "selection_reason": "",
                }
            except Exception as exc:
                rec = {
                    "experiment_id": exp_id,
                    "symbol": sym,
                    "model": "Linear Regression",
                    "hyperparameters": {"feature_set": feat_set, "lag_window": int(lag_win)},
                    "val_mae": float("inf"),
                    "val_rmse": float("inf"),
                    "val_directional_accuracy": 0.0,
                    "training_time_sec": 0.0,
                    "status": "failed",
                    "error": str(exc),
                    "selected": False,
                    "selection_reason": "",
                }
            lr_records.append(rec)

    best_lr = min(lr_records, key=lambda r: (r["val_mae"], r["val_rmse"]))
    best_lr["selected"] = True
    best_lr["selection_reason"] = (
        f"Lowest validation MAE ({best_lr['val_mae']:.4f}) and RMSE ({best_lr['val_rmse']:.4f}) across {len(lr_records)} feature/lag trials."
    )
    best_configs["Linear Regression"] = best_lr["hyperparameters"]
    experiments.extend(lr_records)

    # ------------------------------------------------------------------
    # 2. Random Forest Optimization: n_estimators x max_depth x min_samples_leaf
    # ------------------------------------------------------------------
    rf_records: List[Dict[str, Any]] = []
    rf_cols = FEATURE_SETS["full"]
    rf_exp_idx = 0
    for n_est in opt_cfg["random_forest"]["n_estimators"]:
        for max_d in opt_cfg["random_forest"]["max_depth"]:
            for min_leaf in opt_cfg["random_forest"]["min_samples_leaf"]:
                rf_exp_idx += 1
                exp_id = f"{sym}_RF_{rf_exp_idx:02d}"
                try:
                    model = RandomForestModel(
                        feature_cols=rf_cols,
                        n_estimators=int(n_est),
                        max_depth=int(max_d),
                        min_samples_split=max(2, int(min_leaf) * 2),
                        min_samples_leaf=int(min_leaf),
                        max_features="sqrt",
                        random_state=seed,
                        n_jobs=-1,
                    )
                    model.fit(train_df)
                    preds, inf_time = model.predict(val_df)
                    metrics = evaluate_predictions(
                        val_true, preds, val_prev, model.training_time_sec, inf_time
                    )
                    rec = {
                        "experiment_id": exp_id,
                        "symbol": sym,
                        "model": "Random Forest",
                        "hyperparameters": {
                            "n_estimators": int(n_est),
                            "max_depth": int(max_d),
                            "min_samples_leaf": int(min_leaf),
                            "max_features": "sqrt",
                        },
                        "val_mae": metrics["mae"],
                        "val_rmse": metrics["rmse"],
                        "val_directional_accuracy": metrics["directional_accuracy_pct"],
                        "training_time_sec": metrics["training_time_sec"],
                        "status": "ok",
                        "error": "",
                        "selected": False,
                        "selection_reason": "",
                    }
                except Exception as exc:
                    rec = {
                        "experiment_id": exp_id,
                        "symbol": sym,
                        "model": "Random Forest",
                        "hyperparameters": {
                            "n_estimators": int(n_est),
                            "max_depth": int(max_d),
                            "min_samples_leaf": int(min_leaf),
                        },
                        "val_mae": float("inf"),
                        "val_rmse": float("inf"),
                        "val_directional_accuracy": 0.0,
                        "training_time_sec": 0.0,
                        "status": "failed",
                        "error": str(exc),
                        "selected": False,
                        "selection_reason": "",
                    }
                rf_records.append(rec)

    best_rf = min(rf_records, key=lambda r: (r["val_mae"], r["val_rmse"]))
    best_rf["selected"] = True
    best_rf["selection_reason"] = (
        f"Lowest validation MAE ({best_rf['val_mae']:.4f}) and RMSE ({best_rf['val_rmse']:.4f}) across {len(rf_records)} tree configurations."
    )
    best_configs["Random Forest"] = best_rf["hyperparameters"]
    experiments.extend(rf_records)

    # ------------------------------------------------------------------
    # 3. LSTM Optimization: hidden sizes, lr, batch size, seq_len, dropout
    # ------------------------------------------------------------------
    lstm_records: List[Dict[str, Any]] = []
    lstm_cols = FEATURE_SETS["full"]
    search_epochs = int(opt_cfg["lstm"].get("search_epochs", 25))
    search_patience = int(opt_cfg["lstm"].get("search_patience", 5))
    lstm_space = _build_lstm_search_space(opt_cfg)

    for idx, hp in enumerate(lstm_space, start=1):
        exp_id = f"{sym}_LSTM_{idx:02d}"
        try:
            model = LSTMModel(
                feature_cols=lstm_cols,
                hidden_size_1=int(hp["hidden_size_1"]),
                hidden_size_2=int(hp["hidden_size_2"]),
                dropout=float(hp["dropout"]),
                learning_rate=float(hp["learning_rate"]),
                batch_size=int(hp["batch_size"]),
                sequence_length=int(hp["sequence_length"]),
                epochs=search_epochs,
                early_stopping_patience=search_patience,
                weight_decay=float(cfg["models"]["lstm"]["weight_decay"]),
                grad_clip=float(cfg["models"]["lstm"]["grad_clip"]),
                random_seed=seed,
                prefer_mps=True,
            )
            model.fit(train_df, val_df)
            preds, inf_time = model.predict(val_df, context_df=train_df)
            metrics = evaluate_predictions(
                val_true, preds, val_prev, model.training_time_sec, inf_time
            )
            rec = {
                "experiment_id": exp_id,
                "symbol": sym,
                "model": "LSTM",
                "hyperparameters": {
                    **hp,
                    "best_epoch": model.best_epoch,
                    "device_used": model.device_used,
                },
                "val_mae": metrics["mae"],
                "val_rmse": metrics["rmse"],
                "val_directional_accuracy": metrics["directional_accuracy_pct"],
                "training_time_sec": metrics["training_time_sec"],
                "status": "ok",
                "error": "",
                "selected": False,
                "selection_reason": "",
            }
        except Exception as exc:
            rec = {
                "experiment_id": exp_id,
                "symbol": sym,
                "model": "LSTM",
                "hyperparameters": hp,
                "val_mae": float("inf"),
                "val_rmse": float("inf"),
                "val_directional_accuracy": 0.0,
                "training_time_sec": 0.0,
                "status": "failed",
                "error": str(exc),
                "selected": False,
                "selection_reason": "",
            }
        lstm_records.append(rec)

    best_lstm = min(lstm_records, key=lambda r: (r["val_mae"], r["val_rmse"]))
    best_lstm["selected"] = True
    best_lstm["selection_reason"] = (
        f"Lowest validation MAE ({best_lstm['val_mae']:.4f}) and RMSE ({best_lstm['val_rmse']:.4f}) across {len(lstm_records)} neural configurations."
    )
    best_configs["LSTM"] = best_lstm["hyperparameters"]
    experiments.extend(lstm_records)

    # Save experiment logs (JSON + flat CSV)
    exp_dir = base_dir / "results" / "experiments"
    exp_dir.mkdir(parents=True, exist_ok=True)
    (exp_dir / f"{sym}_optimization.json").write_text(
        json.dumps(experiments, indent=2), encoding="utf-8"
    )
    flat_rows = [
        {
            "experiment_id": e["experiment_id"],
            "symbol": e["symbol"],
            "model": e["model"],
            "hyperparameters": json.dumps(e["hyperparameters"]),
            "val_mae": e["val_mae"],
            "val_rmse": e["val_rmse"],
            "val_directional_accuracy": e["val_directional_accuracy"],
            "training_time_sec": e["training_time_sec"],
            "status": e["status"],
            "selected": e["selected"],
            "selection_reason": e["selection_reason"],
            "error": e["error"],
        }
        for e in experiments
    ]
    pd.DataFrame(flat_rows).to_csv(exp_dir / f"{sym}_optimization.csv", index=False)

    return experiments, best_configs


def train_and_evaluate_symbol(
    symbol: str,
    feat_df: pd.DataFrame,
    proc_meta: Dict[str, Any],
    cfg: Dict[str, Any],
    best_configs: Optional[Dict[str, Dict[str, Any]]] = None,
    base_dir: Path = Path("ml_prediction"),
) -> Dict[str, Any]:
    """
    Train all four models with selected validation configurations, save artifacts,
    and evaluate strictly on the untouched chronological test set.
    """
    sym = normalize_symbol(symbol)
    seed = int(cfg["project"]["random_seed"])
    split_cfg = cfg["split"]
    splits = chronological_split(
        feat_df,
        train_ratio=float(split_cfg["train_ratio"]),
        val_ratio=float(split_cfg["val_ratio"]),
        test_ratio=float(split_cfg["test_ratio"]),
    )

    train_df = splits.train_df
    val_df = splits.val_df
    test_df = splits.test_df

    val_true = val_df["target_close"].to_numpy(dtype=np.float64)
    val_prev = val_df["close"].to_numpy(dtype=np.float64)
    test_true = test_df["target_close"].to_numpy(dtype=np.float64)
    test_prev = test_df["close"].to_numpy(dtype=np.float64)

    artifacts_dir = base_dir / "artifacts" / sym
    artifacts_dir.mkdir(parents=True, exist_ok=True)

    # Resolve configurations (fall back to config.yaml defaults if best_configs not supplied)
    lr_hp = (best_configs or {}).get("Linear Regression", cfg["models"]["linear_regression"])
    rf_hp = (best_configs or {}).get("Random Forest", cfg["models"]["random_forest"])
    lstm_hp = (best_configs or {}).get("LSTM", cfg["models"]["lstm"])

    # 1. Naive Persistence Baseline
    baseline = NaivePersistenceModel().fit(train_df)
    base_val_pred, base_val_inf = baseline.predict(val_df)
    base_test_pred, base_test_inf = baseline.predict(test_df)
    baseline.save(artifacts_dir / "naive_persistence.json")

    # 2. Linear Regression
    lr_cols = build_features_for_lag_window(
        lag_window=int(lr_hp.get("lag_window", 24)),
        base_set=str(lr_hp.get("feature_set", "full")),
    )
    linreg = LinearRegressionModel(
        feature_cols=lr_cols,
        fit_intercept=bool(cfg["models"]["linear_regression"].get("fit_intercept", True)),
        feature_set_name=str(lr_hp.get("feature_set", "full")),
        lag_window=int(lr_hp.get("lag_window", 24)),
    ).fit(train_df)
    lr_val_pred, lr_val_inf = linreg.predict(val_df)
    lr_test_pred, lr_test_inf = linreg.predict(test_df)
    linreg.save(artifacts_dir / "linear_regression.joblib")

    # 3. Random Forest Regressor
    rf_cols = FEATURE_SETS["full"]
    rf = RandomForestModel(
        feature_cols=rf_cols,
        n_estimators=int(rf_hp.get("n_estimators", 200)),
        max_depth=int(rf_hp["max_depth"]) if rf_hp.get("max_depth") is not None else None,
        min_samples_split=max(2, int(rf_hp.get("min_samples_leaf", 5)) * 2),
        min_samples_leaf=int(rf_hp.get("min_samples_leaf", 5)),
        max_features=rf_hp.get("max_features", "sqrt"),
        random_state=seed,
        n_jobs=-1,
    ).fit(train_df)
    rf_val_pred, rf_val_inf = rf.predict(val_df)
    rf_test_pred, rf_test_inf = rf.predict(test_df)
    rf.save(artifacts_dir / "random_forest.joblib")

    # 4. LSTM Neural Network
    lstm_cols = FEATURE_SETS["full"]
    lstm = LSTMModel(
        feature_cols=lstm_cols,
        hidden_size_1=int(lstm_hp.get("hidden_size_1", 64)),
        hidden_size_2=int(lstm_hp.get("hidden_size_2", 32)),
        dropout=float(lstm_hp.get("dropout", 0.2)),
        learning_rate=float(lstm_hp.get("learning_rate", 0.001)),
        batch_size=int(lstm_hp.get("batch_size", 64)),
        sequence_length=int(lstm_hp.get("sequence_length", 24)),
        epochs=int(cfg["models"]["lstm"].get("epochs", 40)),
        early_stopping_patience=int(cfg["models"]["lstm"].get("early_stopping_patience", 7)),
        weight_decay=float(cfg["models"]["lstm"].get("weight_decay", 1e-4)),
        grad_clip=float(cfg["models"]["lstm"].get("grad_clip", 1.0)),
        random_seed=seed,
        prefer_mps=True,
    ).fit(train_df, val_df)
    lstm_val_pred, lstm_val_inf = lstm.predict(val_df, context_df=train_df)
    lstm_test_pred, lstm_test_inf = lstm.predict(test_df, context_df=val_df)
    lstm.save(artifacts_dir / "lstm.pt")

    # Save feature configuration alongside artifacts
    (artifacts_dir / "feature_config.json").write_text(
        json.dumps(
            {
                "symbol": sym,
                "linear_regression_features": lr_cols,
                "random_forest_features": rf_cols,
                "lstm_features": lstm_cols,
                "lstm_sequence_length": lstm.sequence_length,
            },
            indent=2,
        ),
        encoding="utf-8",
    )

    val_metrics = {
        "Naive Persistence": evaluate_predictions(val_true, base_val_pred, val_prev, baseline.training_time_sec, base_val_inf),
        "Linear Regression": evaluate_predictions(val_true, lr_val_pred, val_prev, linreg.training_time_sec, lr_val_inf),
        "Random Forest": evaluate_predictions(val_true, rf_val_pred, val_prev, rf.training_time_sec, rf_val_inf),
        "LSTM": evaluate_predictions(val_true, lstm_val_pred, val_prev, lstm.training_time_sec, lstm_val_inf),
    }

    test_metrics = {
        "Naive Persistence": evaluate_predictions(test_true, base_test_pred, test_prev, baseline.training_time_sec, base_test_inf),
        "Linear Regression": evaluate_predictions(test_true, lr_test_pred, test_prev, linreg.training_time_sec, lr_test_inf),
        "Random Forest": evaluate_predictions(test_true, rf_test_pred, test_prev, rf.training_time_sec, rf_test_inf),
        "LSTM": evaluate_predictions(test_true, lstm_test_pred, test_prev, lstm.training_time_sec, lstm_test_inf),
    }

    # Save test predictions on exact aligned timestamps
    target_ts_ms = test_df["open_time"].astype("int64") + 3600 * 1000
    target_ts_utc = pd.to_datetime(target_ts_ms, unit="ms", utc=True).dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    preds_df = pd.DataFrame(
        {
            "open_time": test_df["open_time"].astype("int64"),
            "timestamp_utc": test_df["timestamp_utc"],
            "target_timestamp_utc": target_ts_utc,
            "prev_close": test_prev,
            "actual_close": test_true,
            "pred_naive_persistence": np.round(base_test_pred, 4),
            "pred_linear_regression": np.round(lr_test_pred, 4),
            "pred_random_forest": np.round(rf_test_pred, 4),
            "pred_lstm": np.round(lstm_test_pred, 4),
        }
    )

    preds_dir = base_dir / "results" / "predictions"
    preds_dir.mkdir(parents=True, exist_ok=True)
    preds_df.to_csv(preds_dir / f"{sym}_test_predictions.csv", index=False)
    preds_df.tail(240).to_json(preds_dir / f"{sym}_test_predictions_recent.json", orient="records", indent=2)

    # Save individual symbol metrics & training details
    metrics_dir = base_dir / "results" / "metrics"
    metrics_dir.mkdir(parents=True, exist_ok=True)

    symbol_report = {
        "symbol": sym,
        "interval": cfg["data"]["interval"],
        "trained_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "random_seed": seed,
        "dataset": proc_meta,
        "split": splits.split_metadata,
        "models": {
            "Naive Persistence": {
                "config": baseline.get_config(),
                "hardware": "cpu",
                "val_metrics": val_metrics["Naive Persistence"],
                "test_metrics": test_metrics["Naive Persistence"],
            },
            "Linear Regression": {
                "config": linreg.get_config(),
                "hardware": "cpu",
                "val_metrics": val_metrics["Linear Regression"],
                "test_metrics": test_metrics["Linear Regression"],
            },
            "Random Forest": {
                "config": rf.get_config(),
                "hardware": "cpu",
                "top_features": rf.get_top_features(10),
                "val_metrics": val_metrics["Random Forest"],
                "test_metrics": test_metrics["Random Forest"],
            },
            "LSTM": {
                "config": lstm.get_config(),
                "hardware": lstm.device_used,
                "history": lstm.history,
                "val_metrics": val_metrics["LSTM"],
                "test_metrics": test_metrics["LSTM"],
            },
        },
    }

    (metrics_dir / f"{sym}_metrics.json").write_text(
        json.dumps(symbol_report, indent=2), encoding="utf-8"
    )

    # Generate symbol plots
    plots_dir = base_dir / "plots"
    plot_actual_vs_predicted(
        symbol=sym,
        predictions_df=preds_df,
        output_path=plots_dir / f"{sym.lower()}_actual_vs_predicted.png",
    )
    plot_lstm_training_history(
        symbol=sym,
        history=lstm.history,
        best_epoch=lstm.best_epoch,
        output_path=plots_dir / f"{sym.lower()}_lstm_training_loss.png",
    )

    return {
        "report": symbol_report,
        "predictions_df": preds_df,
        "test_metrics": test_metrics,
    }


def run_full_pipeline(
    config_path: Path = Path("ml_prediction/config/config.yaml"),
    base_dir: Path = Path("ml_prediction"),
    force_download: bool = False,
    skip_optimization: bool = False,
) -> Dict[str, Any]:
    """Execute end-to-end collection, preprocessing, optimization, training, evaluation, and plotting."""
    cfg = load_config(config_path)
    env_meta = get_environment_metadata()

    metrics_by_symbol: Dict[str, Dict[str, Dict[str, Any]]] = {}
    preds_by_symbol: Dict[str, pd.DataFrame] = {}
    reports_by_symbol: Dict[str, Any] = {}
    optimization_by_symbol: Dict[str, List[Dict[str, Any]]] = {}

    for symbol in cfg["data"]["symbols"]:
        sym = normalize_symbol(symbol)
        _, feat_df, proc_meta = prepare_symbol_dataset(
            symbol=sym, cfg=cfg, base_dir=base_dir, force_download=force_download
        )

        best_configs: Optional[Dict[str, Dict[str, Any]]] = None
        if not skip_optimization:
            exp_list, best_configs = optimize_symbol_models(
                symbol=sym, feat_df=feat_df, cfg=cfg, base_dir=base_dir
            )
            optimization_by_symbol[sym] = exp_list
        else:
            opt_file = base_dir / "results" / "experiments" / f"{sym}_optimization.json"
            if opt_file.exists():
                exp_list = json.loads(opt_file.read_text(encoding="utf-8"))
                optimization_by_symbol[sym] = exp_list
                best_configs = {}
                for row in exp_list:
                    if row.get("selected"):
                        best_configs[row["model"]] = row["hyperparameters"]

        res = train_and_evaluate_symbol(
            symbol=sym,
            feat_df=feat_df,
            proc_meta=proc_meta,
            cfg=cfg,
            best_configs=best_configs,
            base_dir=base_dir,
        )
        metrics_by_symbol[sym] = res["test_metrics"]
        preds_by_symbol[sym] = res["predictions_df"]
        reports_by_symbol[sym] = res["report"]

    plots_dir = base_dir / "plots"
    plot_model_comparison_bars(
        metrics_by_symbol=metrics_by_symbol,
        output_path=plots_dir / "model_comparison_btc_eth.png",
    )
    plot_error_distributions(
        predictions_by_symbol=preds_by_symbol,
        output_path=plots_dir / "error_distribution_btc_eth.png",
    )

    summary = {
        "project": cfg["project"]["name"],
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "environment": env_meta,
        "symbols": reports_by_symbol,
        "disclaimer": (
            "Educational ML research module only. Forecasts represent short-term statistical "
            "estimates and must not be treated as financial advice or automated trade signals."
        ),
    }
    summary_path = base_dir / "results" / "metrics" / "summary.json"
    summary_path.write_text(json.dumps(summary, indent=2), encoding="utf-8")
    return summary
