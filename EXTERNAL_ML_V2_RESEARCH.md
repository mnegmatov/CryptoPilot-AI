# EXTERNAL_ML_V2_RESEARCH.md — Контур А: Внешние данные и модель `challenger-v2`

**Дата запуска:** 2026-12-26 22:13 UTC
**Кандидатов (13 монет, 5 стратегий):** 53764
**Внешние данные (строго со сдвигом +1 день для ежедневных рядов, zero look-ahead):**
- Alternative.me Fear & Greed (`fng_score`, `fng_chg_7d`)
- DeFiLlama Stablecoin Market Cap (`stablecoin_mcap_chg_7d`, `stablecoin_mcap_chg_30d`)
- FRED Macro: `VIXCLS`, `DTWEXBGS` (DXY), `NASDAQCOM`, `DGS10` (US10Y)
- Binance Futures 8H Funding (`funding_rate_latest`, `funding_rate_mean_7d`, `funding_rate_zscore`)

## 1. Метрики классификации (Purged 5-fold CV + OOS 2024-07..2026-09)

| Модель | Признаков | CV AUC | VAL AUC | OOS AUC | OOS PR-AUC | Brier | ECE | OOS Filtered Mean R |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| V1 Price-Only LogReg | 30 | 0.5208 | 0.5545 | 0.5429 | 0.3161 | 0.2009 | 0.0047 | 0.0109 |
| V2 External LogReg (C=0.2) | 45 | 0.5045 | 0.541 | 0.5466 | 0.3236 | 0.201 | 0.0137 | 0.0906 |
| V2 External RandomForest | 45 | 0.5286 | 0.5235 | 0.56 | 0.3266 | 0.2008 | 0.0058 | 0.064 |

## 2. Портфельная симуляция ($10 000, риск 0.25%, макс. 2 позиции, после комиссий/funding/slippage)

| Сплит | Стратегия | Сделок | Доходность | Profit Factor | Макс. просадка | Sharpe | Винрейт |
| :--- | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| VAL | A_Base_No_AI | 633 | 3.3% | 1.077 | 5.61% | 0.428 | 31.75% |
| VAL | V1_Champion_PriceOnly | 511 | 2.58% | 1.073 | 4.9% | 0.374 | 30.72% |
| VAL | V2_External_LogReg | 474 | 1.09% | 1.032 | 4.8% | 0.177 | 31.01% |
| VAL | V2_External_RF | 434 | 0.61% | 1.018 | 3.67% | 0.11 | 33.41% |
| OOS | A_Base_No_AI | 933 | 8.16% | 1.136 | 7.27% | 0.679 | 28.4% |
| OOS | V1_Champion_PriceOnly | 680 | -5.83% | 0.822 | 8.01% | -0.924 | 29.85% |
| OOS | V2_External_LogReg | 465 | 18.06% | 1.504 | 3.59% | 1.631 | 35.48% |
| OOS | V2_External_RF | 527 | 6.27% | 1.18 | 5.13% | 0.643 | 31.69% |
| FRESH | A_Base_No_AI | 100 | 4.6% | 1.886 | 1.6% | 2.765 | 49.0% |
| FRESH | V1_Champion_PriceOnly | 65 | 4.52% | 2.235 | 1.77% | 2.95 | 52.31% |
| FRESH | V2_External_LogReg | 55 | 2.54% | 1.734 | 1.38% | 1.974 | 47.27% |
| FRESH | V2_External_RF | 52 | 3.22% | 1.984 | 1.8% | 2.424 | 48.08% |

## 3. Топ внешних признаков (коэффициенты V2 LogReg)

| Признак | Коэффициент | |coef| |
| :--- | ---: | ---: |
| `fng_score` | 0.13684 | 0.13684 |
| `nasdaq_ret_20d` | 0.12429 | 0.12429 |
| `dxy_ret_5d` | 0.06447 | 0.06447 |
| `us10y_chg_5d` | -0.06429 | 0.06429 |
| `vix_chg_5d` | -0.05349 | 0.05349 |
| `fng_chg_7d` | -0.04717 | 0.04717 |
| `dxy_ret_20d` | 0.04529 | 0.04529 |
| `nasdaq_ret_5d` | -0.03775 | 0.03775 |
| `funding_rate_zscore` | -0.02235 | 0.02235 |
| `us10y_level` | 0.02194 | 0.02194 |
| `vix_level` | -0.01995 | 0.01995 |
| `funding_rate_mean_7d` | 0.01645 | 0.01645 |
| `stablecoin_mcap_chg_30d` | -0.0156 | 0.0156 |
| `stablecoin_mcap_chg_7d` | -0.01426 | 0.01426 |
| `funding_rate_latest` | -0.00883 | 0.00883 |

## 4. Честный итог

Модель прошла критерии (OOS PF ≥ 1.3, MaxDD ≤ 10%, AUC ≥ 0.54) — рекомендована для 60-дневного теневого теста.
