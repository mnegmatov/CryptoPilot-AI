# Hyperparameter Optimization & Experiment Log

## 1. Optimization Protocol

All hyperparameter experiments were evaluated **strictly on the 1,344-hour validation split** (`2026-08-08T06:00:00Z` to `2026-10-03T05:00:00Z`). The 1,346-hour test set remained completely untouched during optimization. Selection criterion: **lowest Validation MAE** (with Validation RMSE as tie-breaker).

Per cryptocurrency (`BTCUSDT` and `ETHUSDT`), **`47` structured experiments** were executed and logged (`9` Linear Regression + `27` Random Forest + `11` LSTM = **`94` total optimization runs** across both assets).

Full machine-readable logs are stored in:
- `ml_prediction/results/experiments/BTCUSDT_optimization.csv` (`.json`)
- `ml_prediction/results/experiments/ETHUSDT_optimization.csv` (`.json`)

---

## 2. Linear Regression Optimization (Feature Sets × Lag Windows)

We tested 3 feature sets (`lags_only`, `ohlcv_technical`, `full`) and 4 lag windows (`3, 6, 12, 24` hours).

### BTCUSDT Validation Results

| Exp ID | Feature Set | Lag Window | Features | Val MAE ($) | Val RMSE ($) | Val DirAcc (%) | Train Time (s) | Selected |
|--------|-------------|------------|----------|-------------|--------------|----------------|----------------|----------|
| `BTCUSDT_LR_01` | `lags_only` | 3 | 4 | **191.0644** | **309.2396** | 50.07% | 0.0033 | **Yes** |
| `BTCUSDT_LR_02` | `lags_only` | 6 | 5 | 191.2221 | 309.6034 | 50.30% | 0.0010 | No |
| `BTCUSDT_LR_03` | `lags_only` | 12 | 6 | 191.2218 | 309.5881 | 50.00% | 0.0009 | No |
| `BTCUSDT_LR_04` | `lags_only` | 24 | 7 | 191.2334 | 309.6521 | 49.78% | 0.0010 | No |
| `BTCUSDT_LR_05` | `ohlcv_technical` | 24 | 17 | 191.6854 | 309.5684 | 48.36% | 0.0023 | No |
| `BTCUSDT_LR_06` | `full` | 3 | 36 | 191.6907 | 309.5443 | 49.93% | 0.0040 | No |
| `BTCUSDT_LR_07` | `full` | 6 | 37 | 191.7675 | 309.5572 | 50.00% | 0.0038 | No |
| `BTCUSDT_LR_08` | `full` | 12 | 38 | 191.8138 | 309.5425 | 49.78% | 0.0038 | No |
| `BTCUSDT_LR_09` | `full` | 24 | 39 | 191.8429 | 309.5987 | 50.30% | 0.0043 | No |

### ETHUSDT Validation Results

| Exp ID | Feature Set | Lag Window | Features | Val MAE ($) | Val RMSE ($) | Val DirAcc (%) | Train Time (s) | Selected |
|--------|-------------|------------|----------|-------------|--------------|----------------|----------------|----------|
| `ETHUSDT_LR_01` | `lags_only` | 3 | 4 | **7.7209** | 12.7972 | 48.81% | 0.0016 | **Yes** |
| `ETHUSDT_LR_02` | `lags_only` | 6 | 5 | 7.7261 | 12.8159 | 48.74% | 0.0009 | No |
| `ETHUSDT_LR_03` | `lags_only` | 12 | 6 | 7.7214 | 12.8142 | 49.18% | 0.0009 | No |
| `ETHUSDT_LR_04` | `lags_only` | 24 | 7 | 7.7211 | 12.8072 | 50.22% | 0.0010 | No |
| `ETHUSDT_LR_05` | `ohlcv_technical` | 24 | 17 | 7.7554 | 12.7584 | 46.88% | 0.0021 | No |
| `ETHUSDT_LR_06` | `full` | 3 | 36 | 7.7526 | 12.7019 | 48.07% | 0.0059 | No |
| `ETHUSDT_LR_07` | `full` | 6 | 37 | 7.7509 | 12.6909 | 47.84% | 0.0042 | No |
| `ETHUSDT_LR_08` | `full` | 12 | 38 | 7.7493 | 12.6866 | 47.99% | 0.0038 | No |
| `ETHUSDT_LR_09` | `full` | 24 | 39 | 7.7513 | 12.6842 | 47.54% | 0.0037 | No |

**Observation:** For both BTC and ETH, the parsimonious `lags_only` set with `lag_window = 3` (`4` features: `close`, `close_lag_1`, `close_lag_2`, `close_lag_3`) achieved the lowest validation MAE. Adding 30+ collinear technical indicators slightly increased out-of-sample OLS variance in MAE.

---

## 3. Random Forest Optimization (`n_estimators` × `max_depth` × `min_samples_leaf`)

We ran a 3 × 3 × 3 grid (`27` combinations per asset): `n_estimators` ∈ {100, 200, 300}, `max_depth` ∈ {6, 10, 14}, `min_samples_leaf` ∈ {2, 5, 10}.

### Selected & Representative Validation Trials (BTCUSDT)

| Exp ID | `n_estimators` | `max_depth` | `min_samples_leaf` | Val MAE ($) | Val RMSE ($) | Val DirAcc (%) | Selected |
|--------|----------------|-------------|--------------------|-------------|--------------|----------------|----------|
| `BTCUSDT_RF_01` | 100 | 6 | 2 | 191.3106 | 310.2593 | 49.11% | No |
| `BTCUSDT_RF_02` | 100 | 6 | 5 | 191.3608 | 310.2734 | 49.85% | No |
| **`BTCUSDT_RF_03`** | **100** | **6** | **10** | **191.0047** | **309.2768** | **49.93%** | **Yes** |
| `BTCUSDT_RF_07` | 100 | 14 | 2 | 192.3074 | 312.0443 | 49.85% | No |
| `BTCUSDT_RF_12` | 200 | 6 | 10 | 191.1767 | 309.4798 | 50.45% | No |
| `BTCUSDT_RF_21` | 300 | 6 | 10 | 191.1777 | 309.6223 | 50.22% | No |
| `BTCUSDT_RF_25` | 300 | 14 | 2 | 192.3217 | 312.4646 | 49.63% | No |

### Selected & Representative Validation Trials (ETHUSDT)

| Exp ID | `n_estimators` | `max_depth` | `min_samples_leaf` | Val MAE ($) | Val RMSE ($) | Val DirAcc (%) | Selected |
|--------|----------------|-------------|--------------------|-------------|--------------|----------------|----------|
| `ETHUSDT_RF_01` | 100 | 6 | 2 | 7.7293 | 12.8209 | 48.96% | No |
| **`ETHUSDT_RF_02`** | **100** | **6** | **5** | **7.7243** | **12.8323** | **48.74%** | **Yes** |
| `ETHUSDT_RF_03` | 100 | 6 | 10 | 7.7286 | 12.8304 | 49.40% | No |
| `ETHUSDT_RF_07` | 100 | 14 | 2 | 7.7884 | 12.9377 | 49.18% | No |
| `ETHUSDT_RF_20` | 300 | 6 | 5 | 7.7249 | 12.8302 | 49.93% | No |
| `ETHUSDT_RF_25` | 300 | 14 | 2 | 7.7672 | 12.8914 | 50.22% | No |

**Observation:** Across all 27 runs on both BTC and ETH, **shallow regularized trees (`max_depth=6`, `min_samples_leaf=5` or `10`) consistently outperformed deeper trees (`max_depth=10, 14`)**, which overfit hourly return noise.

---

## 4. LSTM Hyperparameter Optimization (Apple Silicon MPS)

We evaluated `11` configurations per asset sweeping hidden sizes (`[32,16]`, `[64,32]`, `[96,48]`), learning rates (`0.0001, 0.0005, 0.001, 0.002`), batch sizes (`32, 64`), sequence lengths (`12, 24, 48`), and dropouts (`0.1, 0.2, 0.3`), with deterministic mini-batch shuffling of training sequences and early stopping (`patience=5` during search, `patience=7` for final training). All LSTM runs executed cleanly on `mps`.

### BTCUSDT LSTM Validation Trials

| Exp ID | Hidden Sizes | LR | Batch | Seq Len | Dropout | Best Epoch | Val MAE ($) | Val RMSE ($) | Val DirAcc (%) | Train Time (s) | Selected |
|--------|--------------|----|-------|---------|---------|------------|-------------|--------------|----------------|----------------|----------|
| `BTCUSDT_LSTM_01` | 32 → 16 | 0.001 | 64 | 24 | 0.2 | 1 | 191.1452 | 309.8300 | 48.36% | 5.42 | No |
| `BTCUSDT_LSTM_02` | 64 → 32 | 0.001 | 64 | 24 | 0.2 | 1 | 191.6008 | 309.8883 | 47.99% | 5.23 | No |
| `BTCUSDT_LSTM_03` | 96 → 48 | 0.001 | 64 | 24 | 0.2 | 1 | 191.4209 | 309.7213 | 49.26% | 5.71 | No |
| `BTCUSDT_LSTM_04` | 64 → 32 | 0.0001 | 64 | 24 | 0.2 | 1 | 191.2460 | 309.4662 | 48.66% | 5.18 | No |
| `BTCUSDT_LSTM_05` | 64 → 32 | 0.0005 | 64 | 24 | 0.2 | 1 | 191.5500 | 309.9332 | 47.84% | 4.75 | No |
| `BTCUSDT_LSTM_06` | 64 → 32 | 0.002 | 64 | 24 | 0.2 | 1 | 191.5622 | 309.6358 | 48.07% | 4.87 | No |
| `BTCUSDT_LSTM_07` | 64 → 32 | 0.001 | 32 | 24 | 0.2 | 4 | 191.2996 | 310.0524 | 49.70% | 14.85 | No |
| **`BTCUSDT_LSTM_08`** | **64 → 32** | **0.001** | **64** | **12** | **0.2** | **2** | **191.1378** | **309.6740** | **49.78%** | **4.56** | **Yes** |
| `BTCUSDT_LSTM_09` | 64 → 32 | 0.001 | 64 | 48 | 0.2 | 1 | 191.4584 | 309.9084 | 50.07% | 8.43 | No |
| `BTCUSDT_LSTM_10` | 64 → 32 | 0.001 | 64 | 24 | 0.1 | 1 | 191.6240 | 309.9583 | 48.21% | 4.83 | No |
| `BTCUSDT_LSTM_11` | 64 → 32 | 0.001 | 64 | 24 | 0.3 | 4 | 191.1758 | 309.9297 | 49.48% | 7.40 | No |

### ETHUSDT LSTM Validation Trials

| Exp ID | Hidden Sizes | LR | Batch | Seq Len | Dropout | Best Epoch | Val MAE ($) | Val RMSE ($) | Val DirAcc (%) | Train Time (s) | Selected |
|--------|--------------|----|-------|---------|---------|------------|-------------|--------------|----------------|----------------|----------|
| `ETHUSDT_LSTM_01` | 32 → 16 | 0.001 | 64 | 24 | 0.2 | 1 | 7.7119 | 12.8186 | 48.59% | 4.70 | No |
| `ETHUSDT_LSTM_02` | 64 → 32 | 0.001 | 64 | 24 | 0.2 | 1 | 7.7166 | 12.8165 | 49.55% | 4.72 | No |
| `ETHUSDT_LSTM_03` | 96 → 48 | 0.001 | 64 | 24 | 0.2 | 1 | 7.7192 | 12.8114 | 48.44% | 5.22 | No |
| **`ETHUSDT_LSTM_04`** | **64 → 32** | **0.0001** | **64** | **24** | **0.2** | **3** | **7.7102** | **12.8157** | **48.96%** | **6.36** | **Yes** |
| `ETHUSDT_LSTM_05` | 64 → 32 | 0.0005 | 64 | 24 | 0.2 | 1 | 7.7154 | 12.8205 | 49.63% | 4.64 | No |
| `ETHUSDT_LSTM_06` | 64 → 32 | 0.002 | 64 | 24 | 0.2 | 7 | 7.7303 | 12.8113 | 49.55% | 9.95 | No |
| `ETHUSDT_LSTM_07` | 64 → 32 | 0.001 | 32 | 24 | 0.2 | 2 | 7.7112 | 12.8157 | 49.03% | 11.54 | No |
| `ETHUSDT_LSTM_08` | 64 → 32 | 0.001 | 64 | 12 | 0.2 | 5 | 7.7190 | 12.8222 | 49.93% | 6.85 | No |
| `ETHUSDT_LSTM_09` | 64 → 32 | 0.001 | 64 | 48 | 0.2 | 2 | 7.7102 | 12.8160 | 49.26% | 9.67 | No |
| `ETHUSDT_LSTM_10` | 64 → 32 | 0.001 | 64 | 24 | 0.1 | 1 | 7.7164 | 12.8193 | 48.51% | 4.68 | No |
| `ETHUSDT_LSTM_11` | 64 → 32 | 0.001 | 64 | 24 | 0.3 | 1 | 7.7179 | 12.8201 | 48.81% | 4.88 | No |
