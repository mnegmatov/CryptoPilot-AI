"""Matplotlib visualization utilities for ML forecasting research results."""

from __future__ import annotations

from pathlib import Path
from typing import Any, Dict, List

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd

plt.rcParams.update(
    {
        "figure.facecolor": "#0B0E14",
        "axes.facecolor": "#111623",
        "axes.edgecolor": "#263046",
        "axes.labelcolor": "#CBD5E1",
        "text.color": "#E2E8F0",
        "xtick.color": "#94A3B8",
        "ytick.color": "#94A3B8",
        "grid.color": "#1E293B",
        "grid.linestyle": "--",
        "grid.alpha": 0.6,
        "legend.facecolor": "#0E131F",
        "legend.edgecolor": "#263046",
    }
)

MODEL_COLORS = {
    "Naive Persistence": "#94A3B8",
    "Linear Regression": "#38BDF8",
    "Random Forest": "#10B981",
    "LSTM": "#F59E0B",
}


def plot_actual_vs_predicted(
    symbol: str,
    predictions_df: pd.DataFrame,
    output_path: Path,
    tail_points: int = 240,
) -> None:
    """Plot actual vs predicted prices on the untouched test set (plus zoomed tail)."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    df = predictions_df.tail(tail_points).copy()
    dates = pd.to_datetime(df["target_timestamp_utc"])

    fig, axes = plt.subplots(2, 1, figsize=(13, 8), gridspec_kw={"height_ratios": [2.2, 1]})
    ax1, ax2 = axes

    ax1.plot(dates, df["actual_close"], color="#FFFFFF", linewidth=1.8, label="Actual Close", zorder=5)
    for model_name, col in [
        ("Naive Persistence", "pred_naive_persistence"),
        ("Linear Regression", "pred_linear_regression"),
        ("Random Forest", "pred_random_forest"),
        ("LSTM", "pred_lstm"),
    ]:
        if col in df.columns:
            ls = ":" if model_name == "Naive Persistence" else "-"
            alpha = 0.7 if model_name == "Naive Persistence" else 0.9
            ax1.plot(
                dates,
                df[col],
                color=MODEL_COLORS[model_name],
                linestyle=ls,
                linewidth=1.2,
                alpha=alpha,
                label=model_name,
            )

    ax1.set_title(
        f"{symbol} (1h) — Actual vs Predicted Next-Hour Close (Last {len(df)} Test Hours)",
        fontsize=12,
        fontweight="bold",
        pad=10,
    )
    ax1.set_ylabel("Price (USD)")
    ax1.grid(True)
    ax1.legend(loc="upper left", ncol=3, fontsize=9)

    # Prediction residual error (pred - actual)
    for model_name, col in [
        ("Linear Regression", "pred_linear_regression"),
        ("Random Forest", "pred_random_forest"),
        ("LSTM", "pred_lstm"),
    ]:
        if col in df.columns:
            err = df[col] - df["actual_close"]
            ax2.plot(dates, err, color=MODEL_COLORS[model_name], linewidth=1.0, alpha=0.85, label=model_name)
    ax2.axhline(0.0, color="#64748B", linewidth=1.0, linestyle="--")
    ax2.set_title("Forecast Error (Predicted - Actual, USD)", fontsize=10)
    ax2.set_ylabel("Error (USD)")
    ax2.set_xlabel("UTC Timestamp")
    ax2.grid(True)
    ax2.legend(loc="upper left", ncol=3, fontsize=8)

    fig.autofmt_xdate()
    plt.tight_layout()
    plt.savefig(output_path, dpi=150)
    plt.close(fig)


def plot_lstm_training_history(
    symbol: str,
    history: List[Dict[str, float]],
    best_epoch: int,
    output_path: Path,
) -> None:
    """Plot LSTM training vs validation MSE loss per epoch with early-stopping marker."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    epochs = [h["epoch"] for h in history]
    train_loss = [h["train_loss"] for h in history]
    val_loss = [h["val_loss"] for h in history]

    fig, ax = plt.subplots(figsize=(9, 4.8))
    ax.plot(epochs, train_loss, color="#38BDF8", linewidth=2.0, marker="o", markersize=3, label="Train MSE Loss")
    ax.plot(epochs, val_loss, color="#F59E0B", linewidth=2.0, marker="s", markersize=3, label="Validation MSE Loss")
    if best_epoch > 0:
        ax.axvline(best_epoch, color="#10B981", linestyle="--", linewidth=1.4, label=f"Best Checkpoint (Epoch {best_epoch})")

    ax.set_title(f"{symbol} — LSTM Training & Validation Loss Curve", fontsize=12, fontweight="bold")
    ax.set_xlabel("Epoch")
    ax.set_ylabel("Normalized Target MSE Loss")
    ax.grid(True)
    ax.legend()
    plt.tight_layout()
    plt.savefig(output_path, dpi=150)
    plt.close(fig)


def plot_model_comparison_bars(
    metrics_by_symbol: Dict[str, Dict[str, Dict[str, Any]]],
    output_path: Path,
) -> None:
    """Plot side-by-side MAE, RMSE, and Directional Accuracy across BTC & ETH."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    symbols = list(metrics_by_symbol.keys())
    models = ["Naive Persistence", "Linear Regression", "Random Forest", "LSTM"]

    fig, axes = plt.subplots(1, 3, figsize=(15, 4.8))
    x = np.arange(len(models))
    width = 0.35
    sym_colors = ["#38BDF8", "#A855F7"]

    for ax_idx, (metric_key, title, ylabel) in enumerate(
        [
            ("mae", "Test MAE (Lower is Better)", "MAE (USD)"),
            ("rmse", "Test RMSE (Lower is Better)", "RMSE (USD)"),
            ("directional_accuracy_pct", "Directional Accuracy (Higher is Better)", "Accuracy (%)"),
        ]
    ):
        ax = axes[ax_idx]
        for s_idx, sym in enumerate(symbols):
            raw_vals = [metrics_by_symbol[sym][m][metric_key] for m in models]
            vals = [0.0 if v is None else float(v) for v in raw_vals]
            offset = (s_idx - (len(symbols) - 1) / 2.0) * width
            bars = ax.bar(x + offset, vals, width, label=sym, color=sym_colors[s_idx % len(sym_colors)], alpha=0.9)
            for bar, raw_val, val in zip(bars, raw_vals, vals):
                label_txt = "N/A" if raw_val is None else f"{val:.1f}"
                ax.text(
                    bar.get_x() + bar.get_width() / 2,
                    bar.get_height(),
                    label_txt,
                    ha="center",
                    va="bottom",
                    fontsize=7.5,
                )

        if metric_key == "directional_accuracy_pct":
            ax.axhline(50.0, color="#F43F5E", linestyle="--", linewidth=1.0, label="50% Coin Flip")

        ax.set_title(title, fontsize=10.5, fontweight="bold")
        ax.set_ylabel(ylabel)
        ax.set_xticks(x)
        ax.set_xticklabels(["Naive", "LinReg", "RF", "LSTM"], fontsize=9)
        ax.grid(True, axis="y")
        ax.legend(fontsize=8)

    plt.tight_layout()
    plt.savefig(output_path, dpi=150)
    plt.close(fig)


def plot_error_distributions(
    predictions_by_symbol: Dict[str, pd.DataFrame],
    output_path: Path,
) -> None:
    """Plot forecast error histograms for BTC and ETH across models."""
    output_path.parent.mkdir(parents=True, exist_ok=True)
    symbols = list(predictions_by_symbol.keys())
    fig, axes = plt.subplots(1, len(symbols), figsize=(7 * len(symbols), 4.8))
    if len(symbols) == 1:
        axes = [axes]

    for ax, sym in zip(axes, symbols):
        df = predictions_by_symbol[sym]
        for model_name, col in [
            ("Naive Persistence", "pred_naive_persistence"),
            ("Linear Regression", "pred_linear_regression"),
            ("Random Forest", "pred_random_forest"),
            ("LSTM", "pred_lstm"),
        ]:
            if col in df.columns:
                pct_err = ((df[col] - df["actual_close"]) / df["actual_close"]) * 100.0
                ax.hist(
                    pct_err,
                    bins=45,
                    alpha=0.45,
                    label=model_name,
                    color=MODEL_COLORS[model_name],
                    density=True,
                )
        ax.axvline(0.0, color="#FFFFFF", linestyle="--", linewidth=1.0)
        ax.set_title(f"{sym} — Percentage Forecast Error Distribution", fontsize=11, fontweight="bold")
        ax.set_xlabel("Percentage Error ((Pred - Actual) / Actual * 100%)")
        ax.set_ylabel("Density")
        ax.grid(True)
        ax.legend(fontsize=8)

    plt.tight_layout()
    plt.savefig(output_path, dpi=150)
    plt.close(fig)
