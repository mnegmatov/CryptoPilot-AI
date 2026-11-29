"""CLI script: Prepare features and processed datasets from raw OHLCV."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml_prediction.src.training import load_config, prepare_symbol_dataset


def main() -> None:
    parser = argparse.ArgumentParser(description="Prepare engineered features and splits.")
    parser.add_argument("--config", default="ml_prediction/config/config.yaml")
    parser.add_argument("--force-download", action="store_true")
    args = parser.parse_args()

    cfg = load_config(ROOT / args.config)
    for sym in cfg["data"]["symbols"]:
        _, feat_df, meta = prepare_symbol_dataset(
            symbol=sym,
            cfg=cfg,
            base_dir=ROOT / "ml_prediction",
            force_download=args.force_download,
        )
        print(f"[{sym}] Prepared {len(feat_df)} feature rows:")
        print(json.dumps(meta, indent=2))


if __name__ == "__main__":
    main()
