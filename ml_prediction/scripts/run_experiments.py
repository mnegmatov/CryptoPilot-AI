"""CLI script: Run complete reproducible ML pipeline (collect -> features -> optimize -> train -> evaluate -> plot)."""

from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from ml_prediction.src.training import run_full_pipeline


def main() -> None:
    parser = argparse.ArgumentParser(description="Run all CryptoPilot AI ML experiments end-to-end.")
    parser.add_argument("--config", default="ml_prediction/config/config.yaml")
    parser.add_argument("--force-download", action="store_true", help="Ignore raw data cache and re-fetch.")
    parser.add_argument("--skip-optimization", action="store_true", help="Reuse existing optimization results.")
    args = parser.parse_args()

    summary = run_full_pipeline(
        config_path=ROOT / args.config,
        base_dir=ROOT / "ml_prediction",
        force_download=args.force_download,
        skip_optimization=args.skip_optimization,
    )

    for sym, sym_data in summary["symbols"].items():
        print(f"\n=== {sym} Final Test Set Results ===")
        for model_name, model_info in sym_data["models"].items():
            tm = model_info["test_metrics"]
            dir_str = (
                f"{tm['directional_accuracy_pct']:>5.2f}%"
                if tm["directional_accuracy_pct"] is not None
                else "  N/A "
            )
            print(
                f"  {model_name:<20} | MAE: ${tm['mae']:>9.2f} | RMSE: ${tm['rmse']:>9.2f} | "
                f"DirAcc: {dir_str} | Train: {tm['training_time_sec']:.3f}s | Inf: {tm['inference_time_sec']*1000:.3f}ms"
            )


if __name__ == "__main__":
    main()
