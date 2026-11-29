"""CLI script: Download and validate historical Binance 1h OHLCV data."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml_prediction.src.data_collection import collect_binance_ohlcv
from ml_prediction.src.training import load_config


def main() -> None:
    parser = argparse.ArgumentParser(description="Collect historical Binance 1h OHLCV data.")
    parser.add_argument("--config", default="ml_prediction/config/config.yaml")
    parser.add_argument("--force", action="store_true", help="Re-download even if valid cache exists.")
    args = parser.parse_args()

    cfg = load_config(ROOT / args.config)
    data_cfg = cfg["data"]
    raw_dir = ROOT / "ml_prediction" / "data" / "raw"

    for sym in data_cfg["symbols"]:
        _, meta = collect_binance_ohlcv(
            symbol=sym,
            interval=data_cfg["interval"],
            target_bars=int(data_cfg["target_bars"]),
            raw_dir=raw_dir,
            endpoints=data_cfg.get("binance_endpoints"),
            request_timeout_sec=int(data_cfg.get("request_timeout_sec", 10)),
            rate_limit_delay_sec=float(data_cfg.get("rate_limit_delay_sec", 0.12)),
            max_retries=int(data_cfg.get("max_retries", 3)),
            cache_max_age_hours=float(data_cfg.get("cache_max_age_hours", 24)),
            force=args.force,
        )
        print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
