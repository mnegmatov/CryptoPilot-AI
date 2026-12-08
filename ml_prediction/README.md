# CryptoPilot AI — Machine Learning Price Prediction Research Module

## Project Overview

This module extends **CryptoPilot AI** with an independent, reproducible Machine Learning research pipeline for short-term cryptocurrency price prediction (`t+1` hourly closing price). It is designed as an academic research module to evaluate whether linear, tree-based ensemble, and recurrent deep-learning models outperform a naive random-walk baseline on unseen chronological market data.

> **Educational Disclaimer:** This module is strictly for academic research and educational demonstration. Model predictions are statistical estimates, not guaranteed future prices or trading advice, and are completely decoupled from CryptoPilot AI's existing trading strategies (`Model D`, `V1–V3`) and order execution logic.

## Research Objective

Investigate and honestly compare four forecasting approaches on 1-hour (`1h`) historical **BTC/USDT** and **ETH/USDT** data from Binance:

1. **Naive Persistence Baseline**: $\hat{P}_{t+1} = P_t$ (reference random-walk benchmark)
2. **Linear Regression** (`scikit-learn`): Ordinary Least Squares on scaled lagged observations and engineered indicators
3. **Random Forest Regressor** (`scikit-learn`): Non-linear tree ensemble predicting next-hour log return and reconstructing USD closing price
4. **LSTM Neural Network** (`PyTorch`): Two-layer recurrent neural network trained on 24-hour chronological sequences with Adam, MSELoss, early stopping, and Apple Silicon MPS acceleration (with safe CPU fallback)

## Technologies

- **Language:** Python 3.11 (`3.11.17`)
- **ML & Deep Learning:** `scikit-learn 1.9.1`, `torch 2.15.0` (MPS + CPU), `numpy 2.4.6`, `pandas 3.1.1`
- **Visualization & Serialization:** `matplotlib 3.11.2`, `joblib 1.6.0`, `pyyaml 6.0.4`
- **Testing:** `pytest 9.2.0` (Python ML pipeline) + `vitest 3.2.7` (Next.js integration)
- **Dashboard Integration:** Next.js 15 + TypeScript + React 19 (`ML Lab` tab)

## Repository Structure

```text
ml_prediction/
├── README.md
├── requirements.txt
├── config/
│   └── config.yaml                  # Reproducible hyperparameters, split ratios, search spaces
├── data/
│   ├── raw/                         # Raw downloaded Binance 1h CSVs + collection metadata JSON
│   └── processed/                   # Engineered causal feature CSVs + metadata
├── models/
│   ├── baseline.py                  # Model 1: Naive Persistence
│   ├── linear_regression.py         # Model 2: Linear Regression (scikit-learn)
│   ├── random_forest.py             # Model 3: Random Forest Regressor (scikit-learn)
│   └── lstm.py                      # Model 4: PyTorch 2-layer LSTM (MPS + CPU fallback)
├── src/
│   ├── data_collection.py           # Binance public API pagination, validation & gap handling
│   ├── features.py                  # 39 strictly causal OHLCV, return, technical & lag features
│   ├── preprocessing.py             # 70/15/15 chronological split, train-only scaler, sequences
│   ├── evaluation.py                # Price-scale MAE, RMSE, MAPE, Directional Accuracy, timing
│   ├── training.py                  # Optimization, training, checkpointing & summary generation
│   └── visualization.py             # Matplotlib plots
├── scripts/
│   ├── collect_data.py              # Step 1: Fetch & validate Binance 1h data
│   ├── prepare_data.py              # Step 2: Build features & processed datasets
│   ├── optimize_models.py           # Step 3: Run validation hyperparameter search (46 trials/coin)
│   ├── train_models.py              # Step 4: Train final models & evaluate on test set
│   ├── evaluate_models.py           # Load saved checkpoints & evaluate on test set
│   ├── run_experiments.py           # Run complete end-to-end pipeline
│   ├── predict_live.py              # CLI next-hour forecast from latest Binance candles
│   └── serve_api.py                 # Optional local HTTP prediction server (port 8001)
├── artifacts/                       # Saved trained models, scalers & feature configs
├── results/
│   ├── metrics/                     # summary.json, BTCUSDT_metrics.json, ETHUSDT_metrics.json
│   ├── experiments/                 # Full hyperparameter optimization logs (CSV & JSON)
│   └── predictions/                 # Aligned test-set predictions (CSV & JSON)
├── plots/                           # Saved PNG charts
├── tests/
│   └── test_ml_pipeline.py          # Unit tests (cleaning, causality, leakage, shapes, metrics)
└── documentation/
    ├── methodology.md
    ├── experiments.md
    ├── results_analysis.md
    └── defense_questions.md
```

## Installation & Environment Setup

Tested on **Apple M2 (8 GB RAM, macOS)** using Python 3.11:

```bash
# 1. Create Python virtual environment inside ml_prediction/
/opt/homebrew/bin/python3.11 -m venv ml_prediction/.venv

# 2. Install ML dependencies
ml_prediction/.venv/bin/pip install --upgrade pip
ml_prediction/.venv/bin/pip install -r ml_prediction/requirements.txt
```

## Running the ML Pipeline

### Run All Experiments End-to-End (Recommended)
```bash
ml_prediction/.venv/bin/python ml_prediction/scripts/run_experiments.py
```

### Run Individual Pipeline Stages
```bash
# 1. Collect 12+ months (9,000 bars) of 1h closed OHLCV candles from Binance public API
ml_prediction/.venv/bin/python ml_prediction/scripts/collect_data.py

# 2. Engineer causal features and save processed datasets
ml_prediction/.venv/bin/python ml_prediction/scripts/prepare_data.py

# 3. Run validation-only hyperparameter optimization (47 experiments per symbol, 94 total)
ml_prediction/.venv/bin/python ml_prediction/scripts/optimize_models.py

# 4. Train final models with best validation configs and evaluate on test set
ml_prediction/.venv/bin/python ml_prediction/scripts/train_models.py

# 5. Re-evaluate saved model artifacts without retraining
ml_prediction/.venv/bin/python ml_prediction/scripts/evaluate_models.py
```

### Run ML Unit Tests
```bash
ml_prediction/.venv/bin/pytest ml_prediction/tests/test_ml_pipeline.py -v
```

## Starting the Demonstration (CryptoPilot AI Dashboard + ML Lab)

1. Start the Next.js application (automatically reads saved experiment results and runs live Python CLI inference via `ml_prediction/.venv/bin/python`):
   ```bash
   npm run dev
   ```
   Open [http://localhost:3000](http://localhost:3000) and click the **ML Lab** tab in the top navigation bar.

2. *(Optional)* Run the standalone lightweight Python inference server on port `8001` so live forecasts stay warm in memory:
   ```bash
   ml_prediction/.venv/bin/python ml_prediction/scripts/serve_api.py --port 8001
   ```

## Expected Output Files

- `ml_prediction/results/metrics/summary.json` — Unified evaluation report and environment metadata
- `ml_prediction/results/experiments/{SYMBOL}_optimization.{csv,json}` — All 47 optimization trials per symbol (94 total)
- `ml_prediction/results/predictions/{SYMBOL}_test_predictions.csv` — Aligned actual vs predicted prices on the 1,346-hour untouched test set
- `ml_prediction/artifacts/{SYMBOL}/` — Saved `naive_persistence.json`, `linear_regression.joblib`, `random_forest.joblib`, `lstm.pt`, and `feature_config.json`
- `ml_prediction/plots/` — 6 PNG charts (Actual vs Predicted, LSTM loss curves, model comparisons, error distributions)

## Recorded Test-Set Results

The numbers below were produced by the pipeline recorded in
`results/metrics/summary.json` (test window 2026-10-03 → 2026-11-28, 1,346 hourly rows).
They are reported here exactly as generated; this repository does not re-tune models to improve them.

| Asset | Model | MAE (USD) | RMSE (USD) | Directional accuracy |
| :--- | :--- | ---: | ---: | ---: |
| BTC | Naive Persistence | 217.14 | 346.30 | N/A (no directional calls) |
| BTC | Linear Regression | 217.43 | 346.28 | 51.11% |
| BTC | Random Forest | **216.72** | **344.52** | **51.49%** |
| BTC | LSTM | 217.53 | 346.35 | 50.59% |
| ETH | **Naive Persistence** | **7.9916** | 13.0151 | N/A |
| ETH | Linear Regression | 7.9938 | 13.0036 | 50.15% |
| ETH | Random Forest | 8.0092 | 13.0051 | 51.71% |
| ETH | LSTM | 7.9959 | **13.0030** | 50.07% |

**Honest reading of these results:** the naive persistence baseline is competitive with, and on ETH
better than, every trained model on MAE. Directional accuracy sits close to chance (50–52%), which is
what a 1-hour horizon on liquid crypto pairs typically allows. The LSTM does not beat the simpler
baselines; that outcome is reported as-is rather than explained away.

## Research Limitations

- **Forecasting accuracy is not trading profitability.** The metrics measure next-hour price error, not
  risk-adjusted returns. Transaction fees, spread, slippage, and funding would erase the small
  differences between models, and no backtest of a strategy built on these forecasts is included.
- **Single market regime.** The test window covers roughly 8 weeks of one market regime; results are not
  evidence of robustness across bull, bear, and ranging conditions.
- **One random seed per model.** Reported scores are single-run values without confidence intervals, so
  ranking differences of a few dollars MAE should be treated as inconclusive.
- **No exogenous inputs.** Features are derived only from OHLCV history; there is no order-book,
  on-chain, or macro data, which limits any real edge.
- **Environment sensitivity.** Results were recorded on the environment listed in `summary.json`
  (Python 3.11.17, scikit-learn 1.9.1, torch 2.15.0). Re-running on other library versions may shift
  scores slightly.

## Relationship to the Trading System

The ML module is deliberately separated from the trading logic:

- `Model D` and the `V1–V3` strategies in the Next.js app use rule-based technical logic, not these models.
- Nothing in `ml_prediction/` places, sizes, or closes paper trades.
- The `ML Lab` dashboard renders these saved results read-only, alongside an optional live inference
  call. If the local Python service is not running, the UI labels the shown row as a **saved test-set
  snapshot** instead of presenting it as a live forecast.
