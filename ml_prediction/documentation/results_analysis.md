# Results Analysis — Untouched Test Set Evaluation

All models were evaluated on the **exact same untouched chronological test split** (`1,346` 1-hour closed candles from `2026-10-03T06:00:00Z` to `2026-11-28T07:00:00Z`). All error metrics are calculated in **original USD price scale**.

---

## 1. Final Model Comparison Tables

### BTC/USDT (`1,346` Test Hours)

| Model | MAE (USD) | RMSE (USD) | MAPE (%) | Directional Accuracy | Training Time | Inference Time (1,346 samples) |
|-------|-----------|------------|----------|----------------------|---------------|--------------------------------|
| Naive Persistence | $217.14 | $346.30 | 0.2998% | N/A ($\Delta P = 0$) | 0.0000s | 0.007 ms |
| Linear Regression | $217.43 | $346.28 | 0.3003% | 51.11% (688/1346) | 0.0064s | 0.248 ms |
| **Random Forest** | **$216.72** | **$344.52** | **0.2994%** | **51.49% (693/1346)** | 0.1759s | 12.247 ms |
| LSTM (`seq=12`, MPS) | $217.53 | $346.35 | 0.3005% | 50.59% (681/1346) | 5.7972s | 14.441 ms |

### ETH/USDT (`1,346` Test Hours)

| Model | MAE (USD) | RMSE (USD) | MAPE (%) | Directional Accuracy | Training Time | Inference Time (1,346 samples) |
|-------|-----------|------------|----------|----------------------|---------------|--------------------------------|
| **Naive Persistence** | **$7.9916** | $13.0151 | **0.3761%** | N/A ($\Delta P = 0$) | 0.0000s | 0.007 ms |
| Linear Regression | $7.9938 | $13.0036 | 0.3762% | 50.15% (675/1346) | 0.0162s | 0.241 ms |
| **Random Forest** | $8.0092 | $13.0051 | 0.3771% | **51.71% (696/1346)** | 0.1713s | 16.493 ms |
| **LSTM (`seq=24`, MPS)** | $7.9959 | **$13.0030** | 0.3763% | 50.07% (674/1346) | 8.7832s | 29.772 ms |

---

## 2. Visual Artifacts

- `ml_prediction/plots/btcusdt_actual_vs_predicted.png` — BTC/USDT test-set actual vs predicted prices & forecast residuals
- `ml_prediction/plots/ethusdt_actual_vs_predicted.png` — ETH/USDT test-set actual vs predicted prices & forecast residuals
- `ml_prediction/plots/btcusdt_lstm_training_loss.png` — BTC/USDT LSTM train/val MSE curve (best checkpoint at epoch 2 of 9)
- `ml_prediction/plots/ethusdt_lstm_training_loss.png` — ETH/USDT LSTM train/val MSE curve (best checkpoint at epoch 3 of 10)
- `ml_prediction/plots/model_comparison_btc_eth.png` — Side-by-side MAE, RMSE, and Directional Accuracy bar chart
- `ml_prediction/plots/error_distribution_btc_eth.png` — Percentage forecast error density histograms for BTC & ETH

---

## 3. Answers to Research Questions

### 1. Does LSTM outperform Linear Regression?
**No on BTC, and essentially tied on ETH — demonstrating that higher neural complexity does not guarantee better 1-hour forecasts.**
- On **BTCUSDT**, Linear Regression outperformed LSTM on MAE (`$217.43` vs `$217.53`), RMSE (`$346.28` vs `$346.35`), and Directional Accuracy (`51.11%` vs `50.59%`), while training ~900× faster (`0.0064s` vs `5.80s`).
- On **ETHUSDT**, Linear Regression had slightly lower MAE (`$7.9938` vs `$7.9959`) and higher Directional Accuracy (`50.15%` vs `50.07%`), while LSTM had marginally lower RMSE (`$13.0030` vs `$13.0036`).

### 2. Does Random Forest outperform the Naive Persistence baseline?
**Yes on BTCUSDT across MAE and RMSE; mixed on ETHUSDT.**
- On **BTCUSDT**, Random Forest beat Naive Persistence on **MAE** (`$216.72` vs `$217.14`), **RMSE** (`$344.52` vs `$346.30`), and **MAPE** (`0.2994%` vs `0.2998%`), while achieving `51.49%` Directional Accuracy.
- On **ETHUSDT**, Random Forest had slightly higher MAE (`$8.0092` vs `$7.9916`), lower RMSE (`$13.0051` vs `$13.0151`), and the highest Directional Accuracy (`51.71%`).

### 3. Does increasing the LSTM hidden size improve validation performance?
**No — increasing capacity degraded validation MAE on both BTC and ETH.**
- On **BTCUSDT** validation (holding `lr=0.001, batch=64, seq=24, dropout=0.2`):
  - `32 → 16`: Val MAE = **`$191.15`**
  - `64 → 32`: Val MAE = `$191.60`
  - `96 → 48`: Val MAE = `$191.42`
- On **ETHUSDT** validation:
  - `32 → 16`: Val MAE = **`$7.7119`**
  - `64 → 32`: Val MAE = `$7.7166`
  - `96 → 48`: Val MAE = `$7.7192`
- Larger recurrent layers memorize training-split noise more rapidly when the underlying 1-hour return signal-to-noise ratio is low.

### 4. How does sequence length affect prediction accuracy?
Holding `(64 → 32, lr=0.001, batch=64, dropout=0.2)` fixed across `seq_len ∈ {12, 24, 48}` on validation:
- **BTCUSDT:** `seq=12` achieved the best validation MAE (**`$191.14`**, winning overall selection), compared to `seq=24` (`$191.60`) and `seq=48` (`$191.46`), while training faster (`4.56s` vs `8.43s`).
- **ETHUSDT:** `seq=48` (`$7.7102`) and `seq=24` (`$7.7166`) slightly edged `seq=12` (`$7.7190`), though `seq=24` with `lr=0.0001` achieved the lowest overall ETH validation MAE (`$7.7102`, lower RMSE `12.8157` vs `12.8160`) in `6.36s` vs `9.67s`.

### 5. What is the relationship between model complexity and inference time?
**Inference latency scales directly with model complexity**, though all models remain well within real-time 1-hour limits:
- **Naive Persistence:** `0.007 ms` per 1,346-sample batch (`~0.000005 ms/sample`)
- **Linear Regression:** `0.241–0.248 ms` (`~0.00018 ms/sample`)
- **Random Forest (100 trees, depth 6):** `12.2–16.5 ms` (`~0.009–0.012 ms/sample`, ~50–68× slower than LinReg)
- **LSTM (2-layer recurrent pass):** `14.4–29.8 ms` (`~0.011–0.022 ms/sample`, ~60–124× slower than LinReg)

### 6. Do BTC and ETH produce different forecasting results?
**Yes, in both error scale and relative model ranking.**
- **Relative volatility:** ETH exhibits higher percentage 1-hour error (`~0.376%` MAPE vs `~0.300%` for BTC).
- **Model behavior:** On BTC, Random Forest won every metric (MAE, RMSE, and Directional Accuracy). On ETH, Naive Persistence won MAE (`$7.9916`), LSTM won RMSE (`$13.0030`), and Random Forest won Directional Accuracy (`51.71%`).

### 7. Does the best-performing model (MAE/RMSE) also have the best directional accuracy?
**Yes on BTCUSDT, No on ETHUSDT.**
- On **BTCUSDT**, **Random Forest** achieved both the best MAE (`$216.72`), best RMSE (`$344.52`), and best Directional Accuracy (`51.49%`).
- On **ETHUSDT**, Naive Persistence achieved the lowest MAE (`$7.9916`, with undefined/N/A directional accuracy because $\Delta \hat{P} = 0$) and LSTM achieved the lowest RMSE (`$13.0030`, `50.07%` DirAcc), whereas **Random Forest** achieved the highest Directional Accuracy (`51.71%`).

---

## 4. Strengths, Weaknesses & Limitations

### Model Strengths & Weaknesses
- **Naive Persistence:** Zero variance, instant execution, extremely hard to beat on MAE/RMSE in near-efficient hourly markets; makes no directional forecast ($\Delta \hat{P} = 0$, Directional Accuracy `N/A`).
- **Linear Regression:** Sub-20ms training, interpretable weights, extrapolates across price regimes; limited to linear relationships and sensitive to collinear features (`lags_only` beat `full`).
- **Random Forest:** Strongest overall empirical performer in this study (`BTC` winner across all metrics; `ETH` directional winner) once regularized (`max_depth=6`, `min_samples_leaf=5..10`) and formulated over stationary log returns.
- **LSTM:** Captures sequential context and achieved lowest ETH RMSE (`$13.0030`), but slowest to train/infer and triggered early stopping at epochs 2–3 due to low hourly signal-to-noise ratio.

### Project Limitations
1. **Low Signal-to-Noise Ratio (Near-Random-Walk Behavior):** Hourly cryptocurrency price changes are dominated by exogenous news, macro events, and order-flow shocks absent from historical OHLCV candles.
2. **OHLCV-Only Feature Space:** No order-book imbalance, funding rates, liquidations, or on-chain flows were included in this controlled experiment.
3. **Statistical vs Trading Utility:** A `51.5%–51.7%` directional accuracy with small predicted deltas is **not** sufficient for profitable live trading once exchange fees (~`0.05%–0.10%` per side) and slippage are accounted for.
4. **Hardware Backend Precision:** Repeated runs on Apple Silicon `mps` with seed `42` are bit-for-bit identical (`0.0` diff), though switching between `mps` and `cpu` introduces small floating-point differences.
