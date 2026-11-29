"""CLI script: Run validation hyperparameter optimization across Linear Regression, RF, and LSTM."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml_prediction.src.training import load_config, optimize_symbol_models, prepare_symbol_dataset


def main() -> None:
    parser = argparse.ArgumentParser(description="Run hyperparameter optimization on validation split.")
    parser.add_argument("--config", default="ml_prediction/config/config.yaml")
    args = parser.parse_args()

    cfg = load_config(ROOT / args.config)
    base_dir = ROOT / "ml_prediction"
    for sym in cfg["data"]["symbols"]:
        _, feat_df, _ = prepare_symbol_dataset(symbol=sym, cfg=cfg, base_dir=base_dir)
        experiments, best = optimize_symbol_models(symbol=sym, feat_df=feat_df, cfg=cfg, base_dir=base_dir)
        print(f"[{sym}] Completed {len(experiments)} optimization experiments. Best configs:")
        print(json.dumps(best, indent=2))


if __name__ == "__main__":
    main()
