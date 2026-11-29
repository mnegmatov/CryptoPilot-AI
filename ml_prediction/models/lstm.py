"""Model 4: PyTorch 2-Layer LSTM Neural Network with Apple Silicon MPS + CPU fallback."""

from __future__ import annotations

import copy
import random
import time
from pathlib import Path
from typing import Any, Dict, List, Optional, Tuple

import numpy as np
import pandas as pd
import torch
import torch.nn as nn
from sklearn.preprocessing import StandardScaler
from torch.utils.data import DataLoader, TensorDataset

from ml_prediction.src.preprocessing import build_sequences_with_context, fit_scalers


def set_deterministic_seed(seed: int) -> None:
    """Fix Python, NumPy, and PyTorch random seeds for reproducibility."""
    random.seed(seed)
    np.random.seed(seed)
    torch.manual_seed(seed)
    if torch.backends.mps.is_available():
        try:
            torch.mps.manual_seed(seed)
        except Exception:
            pass


def select_compute_device(prefer_mps: bool = True) -> torch.device:
    """
    Select Apple Silicon MPS if available and functional, otherwise fall back safely to CPU.
    """
    if prefer_mps and torch.backends.mps.is_available():
        try:
            probe = torch.zeros((2, 2), device="mps")
            _ = (probe + 1.0).cpu()
            return torch.device("mps")
        except Exception:
            return torch.device("cpu")
    return torch.device("cpu")


class LSTMRegressorNet(nn.Module):
    """Two-layer stacked LSTM architecture for next-hour return regression."""

    def __init__(
        self,
        input_size: int,
        hidden_size_1: int = 64,
        hidden_size_2: int = 32,
        dropout: float = 0.2,
    ) -> None:
        super().__init__()
        self.lstm1 = nn.LSTM(
            input_size=input_size,
            hidden_size=hidden_size_1,
            num_layers=1,
            batch_first=True,
        )
        self.drop1 = nn.Dropout(dropout)
        self.lstm2 = nn.LSTM(
            input_size=hidden_size_1,
            hidden_size=hidden_size_2,
            num_layers=1,
            batch_first=True,
        )
        self.drop2 = nn.Dropout(dropout)
        self.fc = nn.Linear(hidden_size_2, 1)

    def forward(self, x: torch.Tensor) -> torch.Tensor:
        out, _ = self.lstm1(x)
        out = self.drop1(out)
        out, _ = self.lstm2(out)
        last_hidden = out[:, -1, :]
        last_hidden = self.drop2(last_hidden)
        return self.fc(last_hidden).squeeze(-1)


class LSTMModel:
    """
    Configurable PyTorch LSTM wrapper with leakage-free scaling, early stopping,
    best validation checkpointing, MPS/CPU support, and price-scale reconstruction.
    """

    name = "LSTM"

    def __init__(
        self,
        feature_cols: List[str],
        hidden_size_1: int = 64,
        hidden_size_2: int = 32,
        dropout: float = 0.2,
        learning_rate: float = 0.001,
        batch_size: int = 64,
        sequence_length: int = 24,
        epochs: int = 40,
        early_stopping_patience: int = 7,
        weight_decay: float = 1e-4,
        grad_clip: float = 1.0,
        random_seed: int = 42,
        prefer_mps: bool = True,
    ) -> None:
        self.feature_cols = list(feature_cols)
        self.hidden_size_1 = hidden_size_1
        self.hidden_size_2 = hidden_size_2
        self.dropout = dropout
        self.learning_rate = learning_rate
        self.batch_size = batch_size
        self.sequence_length = sequence_length
        self.epochs = epochs
        self.early_stopping_patience = early_stopping_patience
        self.weight_decay = weight_decay
        self.grad_clip = grad_clip
        self.random_seed = random_seed
        self.prefer_mps = prefer_mps

        self.x_scaler: Optional[StandardScaler] = None
        self.y_scaler: Optional[StandardScaler] = None
        self.net: Optional[LSTMRegressorNet] = None
        self.device_used: str = "cpu"
        self.training_time_sec: float = 0.0
        self.best_epoch: int = 0
        self.best_val_loss: float = float("inf")
        self.history: List[Dict[str, float]] = []
        self.is_fitted: bool = False

    def _build_net(self) -> LSTMRegressorNet:
        return LSTMRegressorNet(
            input_size=len(self.feature_cols),
            hidden_size_1=self.hidden_size_1,
            hidden_size_2=self.hidden_size_2,
            dropout=self.dropout,
        )

    def _train_on_device(
        self,
        device: torch.device,
        x_train_seq: np.ndarray,
        y_train_scaled: np.ndarray,
        x_val_seq: np.ndarray,
        y_val_scaled: np.ndarray,
    ) -> Tuple[LSTMRegressorNet, List[Dict[str, float]], int, float]:
        set_deterministic_seed(self.random_seed)
        net = self._build_net().to(device)
        optimizer = torch.optim.Adam(
            net.parameters(), lr=self.learning_rate, weight_decay=self.weight_decay
        )
        criterion = nn.MSELoss()

        train_ds = TensorDataset(
            torch.from_numpy(x_train_seq),
            torch.from_numpy(y_train_scaled.astype(np.float32)),
        )
        loader_gen = torch.Generator()
        loader_gen.manual_seed(self.random_seed)
        # Shuffle complete pre-built training sequences inside train_df only (zero val/test leakage)
        # so Adam updates are not biased toward the end of the training period every epoch.
        train_loader = DataLoader(
            train_ds,
            batch_size=self.batch_size,
            shuffle=True,
            generator=loader_gen,
        )

        x_val_t = torch.from_numpy(x_val_seq).to(device)
        y_val_t = torch.from_numpy(y_val_scaled.astype(np.float32)).to(device)

        best_val_loss = float("inf")
        best_epoch = 0
        best_state = copy.deepcopy(net.state_dict())
        patience_counter = 0
        history: List[Dict[str, float]] = []

        for epoch in range(1, self.epochs + 1):
            net.train()
            batch_losses: List[float] = []
            for xb, yb in train_loader:
                xb = xb.to(device)
                yb = yb.to(device)
                optimizer.zero_grad()
                preds = net(xb)
                loss = criterion(preds, yb)
                loss.backward()
                if self.grad_clip > 0:
                    nn.utils.clip_grad_norm_(net.parameters(), self.grad_clip)
                optimizer.step()
                batch_losses.append(float(loss.item()))

            train_loss = float(np.mean(batch_losses)) if batch_losses else float("nan")

            net.eval()
            with torch.no_grad():
                val_preds = net(x_val_t)
                val_loss = float(criterion(val_preds, y_val_t).item())

            history.append(
                {
                    "epoch": epoch,
                    "train_loss": round(train_loss, 6),
                    "val_loss": round(val_loss, 6),
                }
            )

            if val_loss < best_val_loss - 1e-7:
                best_val_loss = val_loss
                best_epoch = epoch
                best_state = copy.deepcopy(net.state_dict())
                patience_counter = 0
            else:
                patience_counter += 1
                if patience_counter >= self.early_stopping_patience:
                    break

        net.load_state_dict(best_state)
        net.eval()
        return net, history, best_epoch, best_val_loss

    def fit(self, train_df: pd.DataFrame, val_df: pd.DataFrame) -> "LSTMModel":
        t0 = time.perf_counter()
        self.x_scaler, self.y_scaler = fit_scalers(
            train_df, self.feature_cols, target_col="target_log_return"
        )

        x_train_seq, y_train_raw, _, _ = build_sequences_with_context(
            target_df=train_df,
            context_df=None,
            feature_cols=self.feature_cols,
            x_scaler=self.x_scaler,
            sequence_length=self.sequence_length,
            target_col="target_log_return",
        )
        x_val_seq, y_val_raw, _, _ = build_sequences_with_context(
            target_df=val_df,
            context_df=train_df,
            feature_cols=self.feature_cols,
            x_scaler=self.x_scaler,
            sequence_length=self.sequence_length,
            target_col="target_log_return",
        )

        y_train_scaled = self.y_scaler.transform(y_train_raw.reshape(-1, 1)).reshape(-1)
        y_val_scaled = self.y_scaler.transform(y_val_raw.reshape(-1, 1)).reshape(-1)

        device = select_compute_device(prefer_mps=self.prefer_mps)
        try:
            net, history, best_epoch, best_val_loss = self._train_on_device(
                device, x_train_seq, y_train_scaled, x_val_seq, y_val_scaled
            )
            self.device_used = str(device)
        except Exception:
            # Safe fallback to CPU if MPS encounters any runtime compatibility issue
            cpu_device = torch.device("cpu")
            net, history, best_epoch, best_val_loss = self._train_on_device(
                cpu_device, x_train_seq, y_train_scaled, x_val_seq, y_val_scaled
            )
            self.device_used = "cpu (mps_fallback)"

        # Keep model on CPU for consistent, portable inference & serialization
        self.net = net.to(torch.device("cpu"))
        self.history = history
        self.best_epoch = best_epoch
        self.best_val_loss = best_val_loss
        self.training_time_sec = time.perf_counter() - t0
        self.is_fitted = True
        return self

    def predict(
        self,
        target_df: pd.DataFrame,
        context_df: Optional[pd.DataFrame] = None,
    ) -> Tuple[np.ndarray, float]:
        if not self.is_fitted or self.net is None or self.x_scaler is None or self.y_scaler is None:
            raise RuntimeError("LSTMModel must be fitted before calling predict.")

        t0 = time.perf_counter()
        x_seq, _, prev_closes, _ = build_sequences_with_context(
            target_df=target_df,
            context_df=context_df,
            feature_cols=self.feature_cols,
            x_scaler=self.x_scaler,
            sequence_length=self.sequence_length,
            target_col=None,
        )
        self.net.eval()
        device = torch.device("cpu")
        with torch.no_grad():
            x_t = torch.from_numpy(x_seq).to(device)
            pred_scaled = self.net(x_t).cpu().numpy().reshape(-1, 1)

        pred_log_ret = self.y_scaler.inverse_transform(pred_scaled).reshape(-1)
        pred_log_ret = np.clip(pred_log_ret, -0.5, 0.5)
        preds = prev_closes * np.exp(pred_log_ret)
        elapsed = time.perf_counter() - t0
        return preds.astype(np.float64), elapsed

    def predict_next_price_from_tail(self, recent_features_df: pd.DataFrame) -> float:
        """Predict next closing price given the latest sequence_length rows (including current candle)."""
        if not self.is_fitted or self.net is None or self.x_scaler is None or self.y_scaler is None:
            raise RuntimeError("LSTMModel must be fitted before calling predict_next_price_from_tail.")
        if len(recent_features_df) < self.sequence_length:
            raise ValueError(
                f"Need at least {self.sequence_length} rows for LSTM inference, got {len(recent_features_df)}."
            )
        window_df = recent_features_df.iloc[-self.sequence_length :]
        x_scaled = self.x_scaler.transform(window_df[self.feature_cols].to_numpy(dtype=np.float64))
        x_t = torch.from_numpy(x_scaled[np.newaxis, :, :].astype(np.float32))
        self.net.eval()
        with torch.no_grad():
            pred_scaled = self.net(x_t).cpu().numpy().reshape(-1, 1)
        pred_log_ret = float(self.y_scaler.inverse_transform(pred_scaled)[0, 0])
        pred_log_ret = float(np.clip(pred_log_ret, -0.5, 0.5))
        latest_close = float(window_df["close"].iloc[-1])
        return float(latest_close * np.exp(pred_log_ret))

    def get_config(self) -> Dict[str, Any]:
        return {
            "hidden_size_1": self.hidden_size_1,
            "hidden_size_2": self.hidden_size_2,
            "dropout": self.dropout,
            "learning_rate": self.learning_rate,
            "batch_size": self.batch_size,
            "sequence_length": self.sequence_length,
            "epochs_max": self.epochs,
            "epochs_trained": len(self.history),
            "best_epoch": self.best_epoch,
            "best_val_loss": round(float(self.best_val_loss), 6),
            "early_stopping_patience": self.early_stopping_patience,
            "weight_decay": self.weight_decay,
            "grad_clip": self.grad_clip,
            "random_seed": self.random_seed,
            "device_used": self.device_used,
            "target_representation": "scaled_log_return -> P_t * exp(r_hat)",
            "num_features": len(self.feature_cols),
        }

    def save(self, path: Path) -> None:
        if not self.is_fitted or self.net is None:
            raise RuntimeError("Cannot save unfitted LSTMModel.")
        path.parent.mkdir(parents=True, exist_ok=True)
        torch.save(
            {
                "state_dict": self.net.state_dict(),
                "feature_cols": self.feature_cols,
                "hidden_size_1": self.hidden_size_1,
                "hidden_size_2": self.hidden_size_2,
                "dropout": self.dropout,
                "learning_rate": self.learning_rate,
                "batch_size": self.batch_size,
                "sequence_length": self.sequence_length,
                "epochs": self.epochs,
                "early_stopping_patience": self.early_stopping_patience,
                "weight_decay": self.weight_decay,
                "grad_clip": self.grad_clip,
                "random_seed": self.random_seed,
                "prefer_mps": self.prefer_mps,
                "x_scaler": self.x_scaler,
                "y_scaler": self.y_scaler,
                "device_used": self.device_used,
                "training_time_sec": self.training_time_sec,
                "best_epoch": self.best_epoch,
                "best_val_loss": self.best_val_loss,
                "history": self.history,
            },
            path,
        )

    @classmethod
    def load(cls, path: Path) -> "LSTMModel":
        ckpt = torch.load(path, map_location="cpu", weights_only=False)
        inst = cls(
            feature_cols=ckpt["feature_cols"],
            hidden_size_1=ckpt["hidden_size_1"],
            hidden_size_2=ckpt["hidden_size_2"],
            dropout=ckpt["dropout"],
            learning_rate=ckpt["learning_rate"],
            batch_size=ckpt["batch_size"],
            sequence_length=ckpt["sequence_length"],
            epochs=ckpt["epochs"],
            early_stopping_patience=ckpt["early_stopping_patience"],
            weight_decay=ckpt["weight_decay"],
            grad_clip=ckpt["grad_clip"],
            random_seed=ckpt["random_seed"],
            prefer_mps=ckpt.get("prefer_mps", True),
        )
        inst.x_scaler = ckpt["x_scaler"]
        inst.y_scaler = ckpt["y_scaler"]
        inst.net = inst._build_net()
        inst.net.load_state_dict(ckpt["state_dict"])
        inst.net.eval()
        inst.device_used = ckpt["device_used"]
        inst.training_time_sec = float(ckpt["training_time_sec"])
        inst.best_epoch = int(ckpt["best_epoch"])
        inst.best_val_loss = float(ckpt["best_val_loss"])
        inst.history = ckpt["history"]
        inst.is_fitted = True
        return inst
