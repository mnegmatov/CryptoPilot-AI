# Methodology — CryptoPilot AI ML Price Prediction Module

## 1. Dataset & Data Collection

- **Source:** Binance Public Spot REST API (`https://data-api.binance.vision`, with automatic fallback to `api1–api3.binance.com` and `api.binance.com`). Zero private credentials are required.
- **Assets:** `BTCUSDT` and `ETHUSDT`
- **Timeframe:** 1-hour (`1h`) OHLCV candlesticks
- **Collection Timestamp:** `2026-11-28T09:05Z`
- **Raw Volume:** `9,000` closed historical hourly candles per asset spanning **`2025-11-18T09:00:00Z` to `2026-11-28T08:00:00Z`** (~12.3 months of continuous market history).
- **Data Cleaning & Validation (`ml_prediction/src/data_collection.py`):**
  1. Dropped the in-progress candle (`incomplete_candles_dropped = 1`) whose `close_time >= now_ms` so only finalized closed bars are used.
  2. Sorted chronologically by `open_time` and checked for duplicate timestamps (`0` duplicates found).
  3. Validated finite numeric types and OHLC price invariants (`low <= open, close <= high`, `low > 0`, `volume >= 0` — `0` anomalies).
  4. Checked hourly timestamp continuity (`0` missing hourly gaps detected in either asset).

## 2. Feature Engineering

All features are computed **strictly causally** in `ml_prediction/src/features.py` using only information available at or before candle timestamp $t$, to predict the next-hour closing price $P_{t+1}$ (`target_close`).

The full feature set (`39` features) comprises:
- **Raw OHLCV (5):** `open`, `high`, `low`, `close`, `volume`
- **Returns & Log Returns (6):** `return_1h`, `log_return_1h`, `return_3h`, `return_6h`, `return_12h`, `return_24h`
- **Moving Averages & Trend Spreads (6):** `sma_7`, `sma_24`, `ema_12`, `ema_26`, `close_to_sma_24`, `ema_12_26_diff`
- **Momentum & Volatility Indicators (8):** Wilder `rsi_14`, price-normalized `macd`, `macd_signal`, `macd_hist`, `atr_14`, `atr_pct_14`, `rolling_vol_12`, `rolling_vol_24`
- **Candlestick, Volume & Time Structure (5):** `hl_range_pct`, `oc_return`, `volume_ratio_24`, cyclical `hour_sin`, `hour_cos`
- **Lagged Observations (9):** `close_lag_{1,2,3,6,12,24}` and `return_lag_{1,2,3}`

After dropping the initial warmup rows required for 24-hour rolling windows and the final row lacking $t+1$, **`8,966` clean feature-engineered observations** remain per asset (`2025-11-19T18:00:00Z` to `2026-11-28T07:00:00Z`).

## 3. Chronological Data Splitting & Leakage Prevention

Observations are partitioned **strictly chronologically** without random shuffling (`70% / 15% / 15%`):

| Split | Ratio | Observations | UTC Date Range | Purpose |
|-------|-------|--------------|----------------|---------|
| **Train** | 70% | 6,276 | `2025-11-19T18:00Z` → `2026-08-08T05:00Z` | Fit model parameters and scalers |
| **Validation** | 15% | 1,344 | `2026-08-08T06:00Z` → `2026-10-03T05:00Z` | Hyperparameter optimization & LSTM early stopping |
| **Test** | 15% | 1,346 | `2026-10-03T06:00Z` → `2026-11-28T07:00Z` | Untouched final out-of-sample evaluation |

**Why chronological splitting is essential:** Randomly shuffling time-series rows allows future candles (and overlapping rolling/lagged indicators) to appear in the training set while adjacent timestamps appear in the test set, causing severe lookahead leakage and unrealistically optimistic accuracy. Chronological splitting simulates real-world deployment where models are trained on the past and evaluated on unseen future regimes.

**Leakage Controls Implemented:**
1. `StandardScaler` instances (for both inputs `X` and LSTM target `y`) are fit **strictly on `train_df`** and applied via `.transform()` only to validation and test splits.
2. For sequence models (LSTM with `sequence_length = L`), the first predictions in `val_df` and `test_df` prepend the immediately preceding `L - 1` historical rows from the prior split (`train_df` for `val_df`, and `val_df` for `test_df`) as purely causal past context. Consequently, **all four models are evaluated on the exact same `1,346` test timestamps**.
3. The test set is never used during feature selection, hyperparameter tuning, or LSTM early stopping.

## 4. Target Formulation & Models

### Model 1: Naive Persistence Baseline (`models/baseline.py`)
Predicts $\hat{P}_{t+1} = P_t$. In financial time-series forecasting, asset prices closely follow a random walk / martingale over short horizons; any ML model must beat this zero-cost benchmark to demonstrate genuine predictive skill.

### Model 2: Linear Regression (`models/linear_regression.py`)
`sklearn.linear_model.LinearRegression` (OLS with `StandardScaler`). Predicts `target_close` directly as a linear combination of scaled lagged closing prices and/or engineered features. Because linear models extrapolate linearly across price levels, direct price regression remains valid even when test prices drift outside the training range.

### Model 3: Random Forest Regressor (`models/random_forest.py`)
`sklearn.ensemble.RandomForestRegressor` trained on `target_log_return` $= \ln(P_{t+1} / P_t)$ and converted back to USD price via:
$$\hat{P}_{t+1} = P_t \cdot \exp(\hat{r}_{t+1})$$
*Design justification:* Decision trees partition feature space into constant leaf regions and **cannot extrapolate** outside the minimum/maximum target values observed in the training set. Predicting stationary log returns and reconstructing USD prices allows Random Forest to generalize cleanly to any unseen price level.

### Model 4: LSTM Neural Network (`models/lstm.py`)
Implemented in PyTorch (`LSTMRegressorNet`) specifically sized for an Apple M2 (8 GB RAM) laptop:
- **Architecture:** `Input(N, seq_len, 39)` → `LSTM(hidden_size_1)` → `Dropout(p)` → `LSTM(hidden_size_2)` → `Dropout(p)` → `Linear(hidden_size_2, 1)` taking the final timestep hidden state.
- **Target Representation:** Standardized `target_log_return` trained with `nn.MSELoss()`, then inverse-transformed and reconstructed to USD price via $\hat{P}_{t+1} = P_t \cdot \exp(\hat{r}_{t+1})$.
- **Optimization & Regularization:** `Adam` optimizer (`weight_decay = 1e-4`), gradient norm clipping (`1.0`), deterministic mini-batch shuffling of pre-built training sequences inside the training split (`DataLoader(..., shuffle=True)` with seeded `torch.Generator`), early stopping (`patience = 7` on validation MSE loss), best validation checkpoint restoration, and deterministic seed (`42`).
- **Compute Device:** Automatically uses Apple Silicon `mps` (`torch.backends.mps.is_available() == True`), with automatic safe fallback to `cpu` if an MPS error occurs. Both final BTC and ETH LSTM models trained on `mps`. Note: repeated runs on `mps` with seed `42` are bit-for-bit identical (`0.0` max prediction difference), while `mps` vs `cpu` floating-point backends can differ slightly due to hardware kernel differences.

## 5. Evaluation Metrics (Original Price Scale)

All metrics are computed on reconstructed **USD closing prices** on the untouched `1,346`-hour test set:

1. **MAE (Mean Absolute Error):** $\frac{1}{N} \sum_{i=1}^N |y_i - \hat{y}_i|$ — average dollar error magnitude.
2. **RMSE (Root Mean Squared Error):** $\sqrt{\frac{1}{N} \sum_{i=1}^N (y_i - \hat{y}_i)^2}$ — penalizes large outlier errors (volatility spikes) more heavily than MAE.
3. **MAPE (%):** $\frac{100}{N} \sum_{i=1}^N \frac{|y_i - \hat{y}_i|}{|y_i|}$ — scale-independent error percentage allowing cross-asset comparison between BTC and ETH.
4. **Directional Accuracy (%):** Percentage of test steps where the model predicts a non-zero price movement that strictly agrees in direction with the actual movement from the latest known close $P_t$:
   $$\text{DirAcc} = \frac{100}{N} \sum_{i=1}^N \mathbf{1}\big((\hat{P}_{t+1} - P_t)(P_{t+1} - P_t) > 0\big)$$
   *Zero-movement handling:* If a model makes **zero directional calls** across the entire evaluation period ($\hat{P}_{t+1} = P_t$ everywhere, as in **Naive Persistence**), Directional Accuracy is reported as **`N/A` (`null`, `directional_calls_pct = 0.0%`)** rather than counting accidental matches on rare flat candles where $P_{t+1} = P_t$ (`1/1346` bars = `0.07%` in both BTC and ETH).
5. **Training Time & Inference Time:** Measured in seconds (`time.perf_counter`) for model fitting and full test-batch inference.
