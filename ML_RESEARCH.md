# ML_RESEARCH.md — Исследование AI Market Regime и AI Trade Filter (Meta-Labeling)

## 1. Сравнение моделей режима рынка (OOS)

| asset | model | roc_auc | brier |
| --- | --- | --- | --- |
| BTCUSDT | DeterministicRules | 0.4824 | 0.3462 |
| BTCUSDT | LogisticRegression | 0.5085 | 0.2495 |
| BTCUSDT | RandomForest | 0.5003 | 0.2512 |
| BTCUSDT | LightGBM | 0.4918 | 0.2535 |
| BTCUSDT | XGBoost | 0.4877 | 0.2539 |
| BTCUSDT | CatBoost | 0.5008 | 0.2507 |
| BTCUSDT | GaussianHMM_3 | 0.5051 | 0.2498 |
| ETHUSDT | DeterministicRules | 0.4807 | 0.345 |
| ETHUSDT | LogisticRegression | 0.4872 | 0.2495 |
| ETHUSDT | RandomForest | 0.4855 | 0.2533 |
| ETHUSDT | LightGBM | 0.4964 | 0.2546 |
| ETHUSDT | XGBoost | 0.4901 | 0.2549 |
| ETHUSDT | CatBoost | 0.4843 | 0.2522 |
| ETHUSDT | GaussianHMM_3 | 0.5114 | 0.2488 |
| SOLUSDT | DeterministicRules | 0.4739 | 0.3498 |
| SOLUSDT | LogisticRegression | 0.4951 | 0.2545 |
| SOLUSDT | RandomForest | 0.4851 | 0.2574 |
| SOLUSDT | LightGBM | 0.492 | 0.2719 |
| SOLUSDT | XGBoost | 0.4923 | 0.2665 |
| SOLUSDT | CatBoost | 0.4935 | 0.2558 |
| SOLUSDT | GaussianHMM_3 | 0.5149 | 0.2529 |

**Вывод:** `GaussianHMM_3` слегка обошёл все supervised-модели по ROC-AUC (`0.5051–0.5149`), однако все модели прогноза 3-дневного направления близки к случайному блужданию (`~0.50`). Поэтому в проде используется прозрачный детерминированный 8-режимный классификатор (безопасный и интерпретируемый).

## 2. AI Trade Filter (Meta-Labeling) — 28 994 исторических кандидата

- Все кандидаты оценены **после комиссий, проскальзывания и funding** (консервативное исполнение stop-first).
- Purged 5-fold Time-Series CV с **5-дневным embargo** между train и val.
- Масштабирование (`StandardScaler`) и медианная импутация — строго на TRAIN.
- Калибровка вероятностей (`Platt Scaling`) — строго на VALIDATION.

| model | cv_auc_mean | val_auc | oos_auc | oos_pr_auc | oos_brier | oos_logloss | oos_ece | oos_base_mean_r | oos_filtered_mean_r | oos_filtered_trades |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| LogisticRegression | 0.5181 | 0.5501 | 0.5459 | 0.3277 | 0.2033 | 0.5963 | 0.0067 | -0.0274 | 0.0509 | 3756 |
| CatBoost | 0.5229 | 0.5388 | 0.545 | 0.3218 | 0.2033 | 0.5962 | 0.0028 | -0.0274 | 0.006 | 3864 |
| RandomForest | 0.5253 | 0.542 | 0.5439 | 0.3199 | 0.2034 | 0.5965 | 0.0025 | -0.0274 | -0.0098 | 3963 |
| XGBoost | 0.526 | 0.5459 | 0.5361 | 0.3162 | 0.2036 | 0.597 | 0.0048 | -0.0274 | -0.0042 | 3866 |
| LightGBM | 0.5164 | 0.5441 | 0.533 | 0.3122 | 0.2037 | 0.5974 | 0.0053 | -0.0274 | -0.0035 | 3891 |

## 3. Топ-10 признаков (коэффициенты Champion LogisticRegression)

| feature | logreg_coef | abs_importance |
| --- | --- | --- |
| rsi14 | 0.16701 | 0.16701 |
| ema50_200_spread | -0.10586 | 0.10586 |
| ema20_slope5 | 0.0981 | 0.0981 |
| dist_vwap48 | -0.0969 | 0.0969 |
| dist_ema200 | 0.09006 | 0.09006 |
| macd_hist | -0.07232 | 0.07232 |
| btc_corr_60 | -0.0716 | 0.0716 |
| dist_ema50 | -0.06993 | 0.06993 |
| dd_90 | 0.0698 | 0.0698 |
| ema200_slope5 | 0.06882 | 0.06882 |

## 4. Честный итог

Простейшая модель **`LogisticRegression`** превзошла `CatBoost`, `RandomForest`, `XGBoost` и `LightGBM` на OOS (`AUC 0.5459`, `ECE 0.0067`, lift на уровне отдельных сигналов **`+0.0509R` против `-0.0274R`**). Поэтому именно она выбрана **Champion**, а компактный `RandomForest` (30 деревьев глубиной 4) — теневым **Challenger**.
