# STRESS_TEST_RESULTS.md — Стресс-тестирование (12 сценариев)

Проверены комиссии ×2/×3, проскальзывание ×2/×3, задержка входа на 1 бар (4H — консервативный худший сценарий для 10–30м задержки), пропуск 20% сигналов, 3 сценария стоимости SHORT funding (`0%`, `+0.01%/8h`, `+0.03%/8h`), крах 2022 и боковик 2023.

> Примечание: ошибка знака синтетического funding для LONG в раннем прогоне была найдена и исправлена до формирования этой таблицы; для `ModelD_LONG_ONLY` все 3 сценария `short_funding_*` корректно идентичны (`+5.84%`, funding `$0.00`).

| strategy | scenario | trades | total_return_pct | profit_factor | max_drawdown_pct | sharpe | total_fees | total_slippage | total_funding |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| ModelD_LONG_ONLY | baseline | 520 | 5.33 | 1.14 | 7.87 | 0.504 | 250.19 | 484.75 | 54.4 |
| ModelD_LONG_ONLY | fees_x2 | 522 | 3.75 | 1.098 | 8.62 | 0.372 | 478.9 | 465.71 | 52.51 |
| ModelD_LONG_ONLY | fees_x3 | 519 | 2.26 | 1.059 | 9.27 | 0.237 | 706.98 | 454.91 | 51.62 |
| ModelD_LONG_ONLY | slippage_x2 | 521 | 3.2 | 1.084 | 8.79 | 0.323 | 238.97 | 826.02 | 52.14 |
| ModelD_LONG_ONLY | slippage_x3 | 479 | -1.3 | 0.963 | 10.08 | -0.118 | 211.63 | 1058.46 | 46.02 |
| ModelD_LONG_ONLY | entry_delay_4h_worst | 506 | 1.44 | 1.039 | 7.22 | 0.163 | 235.21 | 461.27 | 47.65 |
| ModelD_LONG_ONLY | missed_signals_20pct | 502 | 4.02 | 1.111 | 7.88 | 0.407 | 237.4 | 465.53 | 51.37 |
| ModelD_LONG_ONLY | short_funding_0pct | 522 | 5.84 | 1.152 | 7.68 | 0.545 | 252.89 | 488.76 | 0.0 |
| ModelD_LONG_ONLY | short_funding_0.01pct_8h | 522 | 5.84 | 1.152 | 7.68 | 0.545 | 252.89 | 488.76 | 0.0 |
| ModelD_LONG_ONLY | short_funding_0.03pct_8h | 522 | 5.84 | 1.152 | 7.68 | 0.545 | 252.89 | 488.76 | 0.0 |
| ModelD_LONG_ONLY | bear_crash_2022 | 171 | -6.07 | 0.483 | 6.6 | -2.473 | 51.87 | 123.52 | 6.53 |
| ModelD_LONG_ONLY | sideways_chop_2023 | 261 | 10.07 | 1.532 | 4.19 | 1.447 | 147.98 | 293.56 | 39.14 |
