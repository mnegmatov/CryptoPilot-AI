# STRATEGY_RESEARCH.md — Исследование 21 стратегии (3 существующих + 18 новых)

**Git commit:** `59afd6c` | **Seed:** `42` | **Активы:** 13 монет Binance Spot/Perp (`4H`).
**Разделение (UTC):** TRAIN `2018-01-01 → 2022-12-31` | VAL `2023-01-01 → 2024-06-30` | OOS `2024-07-01 → 2026-09-19` | FRESH HOLDOUT `2026-09-20 → 2026-12-23`.

> **Важная оговорка:** BTC/ETH/SOL за 2021–2026-09 ранее изучались в этом репозитории. Полностью новыми считаются период `2026-09-20 → 2026-12-23` и расширенная корзина 10 альткоинов (`unseen_alts_results.csv`).

## 1. Топ-15 комбинаций по устойчивости (Train + Validation + OOS)

| strategy | train_ret | train_pf | val_ret | val_pf | oos_ret | oos_pf | oos_dd | oos_sharpe | oos_trades | composite_score |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ModelD_LONG_ONLY | 42.43 | 1.387 | 8.21 | 1.243 | 5.84 | 1.152 | 7.68 | 0.545 | 522 | 1.029 |
| Vol_Compression_Breakout_LONG_ONLY | 27.32 | 1.458 | 2.24 | 1.112 | 6.98 | 1.24 | 5.44 | 0.583 | 226 | 0.891 |
| BreakoutV2_LONG_ONLY | 98.23 | 2.174 | 0.8 | 1.035 | 1.0 | 1.029 | 8.31 | 0.106 | 256 | 0.858 |
| Volume_Confirmed_Breakout_LONG_ONLY | 53.11 | 1.884 | 3.6 | 1.169 | 0.85 | 1.029 | 7.45 | 0.099 | 229 | 0.821 |
| EMA_Crossover_SHORT_ONLY | 10.21 | 1.354 | 1.53 | 1.149 | 3.65 | 1.203 | 5.18 | 0.455 | 178 | 0.772 |
| ModelD_BOTH | 26.24 | 1.168 | 10.85 | 1.249 | 3.06 | 1.052 | 6.63 | 0.282 | 931 | 0.675 |
| Donchian_Breakout_LONG_ONLY | 67.4 | 1.986 | 0.78 | 1.034 | -1.17 | 0.965 | 6.98 | -0.069 | 261 | 0.657 |
| Cross20_LONG_ONLY | 62.57 | 2.111 | 2.1 | 1.102 | -3.32 | 0.893 | 7.41 | -0.223 | 196 | 0.62 |
| ATR_Vol_Breakout_SHORT_ONLY | 7.85 | 1.272 | 4.64 | 1.36 | 1.22 | 1.061 | 3.8 | 0.172 | 173 | 0.589 |
| ATR_Vol_Breakout_ADAPTIVE | 20.0 | 1.315 | 4.51 | 1.194 | 1.99 | 1.05 | 6.07 | 0.174 | 307 | 0.578 |
| MACD_Momentum_LONG_ONLY | 27.79 | 1.484 | 1.97 | 1.087 | 0.78 | 1.025 | 5.66 | 0.093 | 278 | 0.55 |
| EMA_Crossover_ADAPTIVE | 19.29 | 1.365 | 6.74 | 1.393 | -2.35 | 0.93 | 8.21 | -0.167 | 274 | 0.483 |
| Regime_Switching_LONG_ONLY | 27.01 | 1.422 | 2.94 | 1.106 | -0.3 | 0.991 | 4.73 | -0.01 | 488 | 0.479 |
| ATR_Vol_Breakout_LONG_ONLY | 20.04 | 1.367 | -3.31 | 0.844 | 4.56 | 1.142 | 5.08 | 0.4 | 256 | 0.468 |
| Adaptive_Trend_LONG_ONLY | 32.02 | 1.566 | 6.68 | 1.309 | -3.8 | 0.891 | 6.16 | -0.339 | 343 | 0.455 |

## 2. Проверка на 10 ранее не изучавшихся альткоинах (2024-07 → 2026-12)

| strategy | trades | total_return_pct | profit_factor | max_drawdown_pct | sharpe | win_rate_pct |
| --- | --- | --- | --- | --- | --- | --- |
| ModelD_LONG_ONLY | 496 | 0.09 | 1.003 | 8.84 | 0.028 | 28.63 |
| Vol_Compression_Breakout_LONG_ONLY | 239 | -0.12 | 0.996 | 7.07 | 0.011 | 28.87 |
| BreakoutV2_LONG_ONLY | 273 | -0.93 | 0.973 | 7.77 | -0.05 | 26.74 |
| Cross20_LONG_ONLY | 203 | 4.1 | 1.162 | 7.6 | 0.362 | 24.14 |

## 3. Чувствительность соседних параметров (±20%, OOS)

| strategy | trades | total_return_pct | profit_factor | max_drawdown_pct | sharpe |
| --- | --- | --- | --- | --- | --- |
| BreakoutV2_{'min_vol_ratio': 0.95} | 354 | -6.29 | 0.849 | 8.26 | -0.47 |
| BreakoutV2_{'min_vol_ratio': 1.1} | 345 | -1.33 | 0.969 | 8.71 | -0.059 |
| BreakoutV2_{'min_vol_ratio': 1.2} | 347 | -2.13 | 0.949 | 8.71 | -0.135 |
| BreakoutV2_{'min_vol_ratio': 1.35} | 321 | -5.08 | 0.865 | 10.1 | -0.427 |
| BreakoutV2_{'min_vol_ratio': 1.5} | 341 | -4.84 | 0.874 | 10.04 | -0.391 |
| ADX_Trend_{'adx_thr': 18} | 541 | -9.53 | 0.69 | 9.55 | -1.402 |
| ADX_Trend_{'adx_thr': 22} | 409 | -4.71 | 0.839 | 7.25 | -0.585 |
| ADX_Trend_{'adx_thr': 25} | 338 | -4.85 | 0.765 | 5.79 | -0.899 |
| ADX_Trend_{'adx_thr': 28} | 258 | -1.94 | 0.878 | 4.88 | -0.361 |
| ADX_Trend_{'adx_thr': 32} | 176 | -1.33 | 0.892 | 3.18 | -0.277 |
| ATR_Vol_Breakout_{'k': 1.2} | 446 | -1.36 | 0.972 | 7.07 | -0.086 |
| ATR_Vol_Breakout_{'k': 1.4} | 370 | 7.39 | 1.171 | 5.93 | 0.55 |
| ATR_Vol_Breakout_{'k': 1.6} | 307 | 1.99 | 1.05 | 6.07 | 0.174 |
| ATR_Vol_Breakout_{'k': 1.8} | 250 | -2.18 | 0.936 | 6.6 | -0.173 |
| ATR_Vol_Breakout_{'k': 2.0} | 192 | -4.37 | 0.826 | 8.31 | -0.498 |
| Volume_Confirmed_Breakout_{'min_vol_ratio': 1.2} | 318 | 1.37 | 1.033 | 6.52 | 0.13 |
| Volume_Confirmed_Breakout_{'min_vol_ratio': 1.35} | 320 | -2.55 | 0.929 | 8.29 | -0.199 |
| Volume_Confirmed_Breakout_{'min_vol_ratio': 1.5} | 309 | -4.81 | 0.849 | 10.18 | -0.468 |
| Volume_Confirmed_Breakout_{'min_vol_ratio': 1.7} | 309 | -0.3 | 0.991 | 8.78 | 0.0 |
| Volume_Confirmed_Breakout_{'min_vol_ratio': 2.0} | 296 | -1.61 | 0.954 | 8.62 | -0.111 |

## 4. Честные выводы

- Наиболее устойчивой по Train/Val/OOS оказалась **`ModelD_LONG_ONLY`** (composite `1.029`, OOS PF `1.152`, DD `7.68%`, 522 сделки).
- Лучший Profit Factor и Sharpe на OOS среди всех 84 комбинаций показала **`Vol_Compression_Breakout_LONG_ONLY`** (OOS `+6.98%`, PF `1.240`, DD `5.44%`, Sharpe `0.583`).
- Среди SHORT-стратегий выделилась **`EMA_Crossover_SHORT_ONLY`** (OOS `+3.65%`, PF `1.203`, DD `5.18%`).
- **`Cross20_LONG_ONLY`** показала хороший результат на 10 новых альткоинах (`+4.10%`, PF `1.162`), хотя на полной корзине 13 монет OOS был отрицательным (`-3.32%`).
- Ни одна стратегия не достигла PF `> 1.3` одновременно на OOS и Fresh Holdout — поэтому жёсткий риск-менеджмент остаётся критичнее поиска «идеальной» кривой.
