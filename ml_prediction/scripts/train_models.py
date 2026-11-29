"""CLI script: Train final models using best validation configs and evaluate on test set."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml_prediction.src.training import load_config, prepare_symbol_dataset, train_and_evaluate_symbol


def main() -> None:
    parser = argparse.ArgumentParser(description="Train all 4 models using best validation hyperparameters.")
    parser.add_argument("--config", default="ml_prediction/config/config.yaml")
    args = parser.parse_args()

    cfg = load_config(ROOT / args.config)
    base_dir = ROOT / "ml_prediction"
    for sym in cfg["data"]["symbols"]:
        _, feat_df, meta = prepare_symbol_dataset(symbol=sym, cfg=cfg, base_dir=base_dir)
        opt_file = base_dir / "results" / "experiments" / f"{sym}_optimization.json"
        best_configs = None
        if opt_file.exists():
            exp_list = json.loads(opt_file.read_text(encoding="utf-8"))
            best_configs = {row["model"]: row["hyperparameters"] for row in exp_list if row.get("selected")}
        res = train_and_evaluate_symbol(
            symbol=sym, feat_df=feat_df, proc_meta=meta, cfg=cfg, best_configs=best_configs, base_dir=base_dir
        )
        print(f"[{sym}] Test metrics:")
        print(json.dumps(res["test_metrics"], indent=2))


if __name__ == "__main__":
    main()
