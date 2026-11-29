"""CLI helper: Predict next-hour closing price using latest closed Binance 1h candles and saved models."""

from __future__ import annotations

import argparse
import json
import sys
import time
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Dict

import pandas as pd

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml_prediction.models.baseline import NaivePersistenceModel
from ml_prediction.models.linear_regression import LinearRegressionModel
from ml_prediction.models.lstm import LSTMModel
from ml_prediction.models.random_forest import RandomForestModel
from ml_prediction.src.data_collection import (
    DEFAULT_ENDPOINTS,
    _fetch_klines_chunk,
    clean_and_validate_ohlcv,
    normalize_symbol,
)
from ml_prediction.src.features import engineer_features

ALLOWED_SYMBOLS = {"BTCUSDT", "ETHUSDT"}


def predict_next_hour(symbol: str, base_dir: Path = ROOT / "ml_prediction") -> Dict[str, Any]:
    sym = normalize_symbol(symbol)
    if sym not in ALLOWED_SYMBOLS:
        raise ValueError(f"Unsupported symbol '{symbol}'. Allowed: {sorted(ALLOWED_SYMBOLS)}")

    artifacts_dir = base_dir / "artifacts" / sym
    if not artifacts_dir.exists():
        raise FileNotFoundError(f"Trained artifacts not found for {sym} in {artifacts_dir}")

    now_ms = int(time.time() * 1000)
    raw_rows, endpoint = _fetch_klines_chunk(
        symbol=sym,
        interval="1h",
        limit=120,
        endpoints=DEFAULT_ENDPOINTS,
        end_time=now_ms,
        timeout_sec=8,
        max_retries=2,
    )
    raw_df = pd.DataFrame(
        [
            {
                "open_time": row[0],
                "open": row[1],
                "high": row[2],
                "low": row[3],
                "close": row[4],
                "volume": row[5],
                "close_time": row[6],
                "quote_volume": row[7],
                "trades_count": row[8],
            }
            for row in raw_rows
        ]
    )
    cleaned_df, _ = clean_and_validate_ohlcv(raw_df, interval="1h", now_ms=now_ms, fill_missing_bars=True)
    feat_df = engineer_features(cleaned_df, include_target=False)
    latest_row = feat_df.iloc[[-1]]
    latest_close = float(latest_row["close"].iloc[0])
    latest_open_time = int(latest_row["open_time"].iloc[0])
    target_time_ms = latest_open_time + 3600 * 1000

    baseline = NaivePersistenceModel.load(artifacts_dir / "naive_persistence.json")
    linreg = LinearRegressionModel.load(artifacts_dir / "linear_regression.joblib")
    rf = RandomForestModel.load(artifacts_dir / "random_forest.joblib")
    lstm = LSTMModel.load(artifacts_dir / "lstm.pt")

    pred_base = float(baseline.predict(latest_row)[0][0])
    pred_lr = float(linreg.predict(latest_row)[0][0])
    pred_rf = float(rf.predict(latest_row)[0][0])
    pred_lstm = float(lstm.predict_next_price_from_tail(feat_df))

    def _entry(val: float) -> Dict[str, Any]:
        delta = val - latest_close
        pct = (delta / latest_close) * 100.0 if latest_close > 0 else 0.0
        return {
            "predicted_close": round(val, 4),
            "delta_usd": round(delta, 4),
            "delta_pct": round(pct, 4),
            "direction": "UP" if delta > 0 else ("DOWN" if delta < 0 else "FLAT"),
        }

    recent_candles = [
        {
            "open_time": int(r["open_time"]),
            "timestamp_utc": str(r["timestamp_utc"]),
            "close": round(float(r["close"]), 4),
        }
        for _, r in cleaned_df.tail(48).iterrows()
    ]

    return {
        "symbol": sym,
        "interval": "1h",
        "source": f"Binance Public API ({endpoint})",
        "generated_at_utc": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "latest_closed_candle_utc": str(latest_row["timestamp_utc"].iloc[0]),
        "latest_close": round(latest_close, 4),
        "target_candle_utc": datetime.fromtimestamp(target_time_ms / 1000, tz=timezone.utc).strftime(
            "%Y-%m-%dT%H:%M:%SZ"
        ),
        "predictions": {
            "Naive Persistence": _entry(pred_base),
            "Linear Regression": _entry(pred_lr),
            "Random Forest": _entry(pred_rf),
            "LSTM": _entry(pred_lstm),
        },
        "recent_candles": recent_candles,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Live next-hour price forecast from saved ML models.")
    parser.add_argument("--symbol", default="BTCUSDT", choices=sorted(ALLOWED_SYMBOLS))
    args = parser.parse_args()
    result = predict_next_hour(args.symbol)
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    main()
