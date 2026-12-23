# PROJECT_AUDIT.md — Полный технический аудит CryptoPilot-AI

**Дата аудита:** 2026-12-23
**Целевой репозиторий:** `/Users/itsnegmatov/Documents/CryptoPilot-AI` (ветка `main`, базовый коммит `59afd6c`)
**Production URL:** `https://crypto-pilot-ai-beta.vercel.app`
**Проект Vercel:** `itsnegmatov/crypto-pilot-ai`
**Режим торговли:** Исключительно PAPER TRADING (виртуальные средства, без реальных API-ключей биржи и ордеров).

---

## 1. Подтверждённая архитектура проекта

- **Frontend / Full-stack:** Next.js 15 (App Router), React 19, TypeScript, Tailwind CSS, TradingView `lightweight-charts`, `zod`, `sonner`.
- **Хранение состояния (production):** Upstash Redis с возобновляемыми распределёнными блокировками (30s TTL, heartbeat 10s, Lua compare-and-set commit / compare-and-delete release). В локальной разработке — JSON-файлы в `data/`.
- **Автоматизация 24/7:** Upstash QStash (две UTC-задачи `*/10 * * * *` на `/api/cron/model-d` и `/api/cron/breakout`).
- **Рыночные данные:** Публичный Binance Spot REST (`data-api.binance.vision` + зеркала `api1`–`api3`, `api.binance.com`), Binance Futures `fundingRate`, Alternative.me Fear & Greed.
- **ML-модуль (`ml_prediction/`):** Отдельное исследование прогнозирования следующего 1H закрытия (BTC/ETH). Результаты честные: Naive Persistence конкурентоспособен, edge после комиссий отсутствует.
- **6 существующих торговых ботов (все с отдельным виртуальным счётом $10 000, 4H, BTC/ETH/SOL):**
  1. `Cross20 LONG` — `cryptopilot:shadow:cross20:v1` (обновляется в `/api/cron/model-d`).
  2. `Model D LONG` — `cryptopilot:paper:v1` (основной `/api/cron/model-d`).
  3. `Breakout LONG` — `cryptopilot:paper:breakout:v1` (`/api/cron/breakout`, `PAPER_BREAKOUT`, риск 0.25%).
  4. `Cross20 SHORT` — `cryptopilot:paper:shorts:v1` (`book.cross`).
  5. `Model D SHORT` — `cryptopilot:paper:shorts:v1` (`book.model`).
  6. `Breakout SHORT` — `cryptopilot:paper:shorts:v1` (`book.breakout`).

Снимок production API до начала изменений (2026-12-23, read-only):
- `Model D LONG`: equity `10000.00`, open `0`, closed `0`, archive cycles `2`.
- `Breakout LONG`: equity `9953.72`, cash `8940.16`, open `2`, closed `1`, archive cycles `2`.
- `Cross20 LONG`: equity `10000.00`, open `0`, closed `0`, observations `4`, fresh `true`.
- `SHORT book (cycles=85)`: Cross20 SHORT `10000.00` (0/0), Model D SHORT `9947.34` (0/1), Breakout SHORT `10000.00` (0/0).

---

## 2. Найденные проблемы и статус исправлений

| # | Компонент | Проблема | Критичность | Статус |
| :--- | :--- | :--- | :--- | :--- |
| 1 | `src/core/backtest/engine.ts` | Стоп-лосс исполнялся по цене стопа без учёта ценового разрыва (gap-down/gap-up при открытии свечи). | Высокая | Исправлено (gap-aware fill) |
| 2 | `src/core/backtest/engine.ts` | `maxHoldingHours` сравнивался с количеством баров `i - entryBarIndex`, что на 4H/1D увеличивало лимит удержания в 4×/24×. | Высокая | Исправлено (реальные часы по `timestamp`) |
| 3 | `src/core/backtest/engine.ts` | Sharpe и Sortino умножались на фиксированный `Math.sqrt(365)` для доходностей *по сделкам*, что искажало метрики при любой частоте торговли. | Средняя | Исправлено (масштабирование по фактическому числу сделок в год) |
| 4 | `src/core/backtest/engine.ts` | В бэктесте разрешалось до 3× плечо (`positionSizeDollar <= balance * 3.0`), что расходилось с ограничениями paper-ботов (без плеча, ≤100%). | Высокая | Исправлено (`<= balance`) |
| 5 | `src/core/backtest/engine.ts` | На свече входа не проверялся консервативный стоп-лосс, если цена после входа в ту же свечу пробивала уровень стопа. | Высокая | Исправлено (проверка стопа на свече входа) |
| 6 | `src/core/quant/indicators.ts` | `calculateRSI`: при `avgLoss === 0` возвращалось ~99.01 даже на полностью плоской цене (`avgGain === 0`). | Средняя | Исправлено (`avgGain === 0 ? 50 : 100`) |
| 7 | `src/core/quant/indicators.ts` | `calculateADX`: цикл инициализации начинался с `i = 0` и завершался на `period - 1`, пропуская `tr[period]` перед сглаживанием. | Средняя | Исправлено (`i = 1..period`) |
| 8 | `src/core/paper/storage.ts` & `src/core/breakout-paper/storage.ts` | Первичная инициализация ключа в Redis выполнялась через `redis.set(...)` без `{ nx: true }`, создавая теоретическую гонку перезаписи при холодном старте. | Высокая | Исправлено (`{ nx: true }` + повторное чтение) |
| 9 | `src/core/quant/structure.ts` | `analyzeMarketStructure` использовала `Date.now()` для фильтрации 4H свечей вместо явного `asOfTimestamp`, что приводило к недетерминизму при историческом прогоне. | Средняя | Исправлено (добавлен опциональный `asOfTimestamp`) |
| 10 | `src/core/breakout-paper/strategy.ts` | `volRatio` включает текущую свечу `T` в 20-свечное среднее объёма (`slice(n - 20, n)`). Это задокументированная особенность Breakout V2-AD. | Низкая | Зафиксировано (правила существующего живого бота НЕ менялись) |
| 11 | `src/components/paper/AutoClock.tsx` | Зелёный статус расписания «каждые 10 минут» отображался всегда, даже если серверные проверки устарели или не выполняются. | Средняя | Исправлено в Этапе 8 (честный статус по `lastUpdated`) |
| 12 | `src/core/quant/indicators.ts` | `extractTechnicalIndicators` при `< 201` свечах молча подменяет период `EMA200` на `closes.length - 1`. | Низкая | Зафиксировано; в новом AI Pilot требуется строго ≥205 закрытых свечей |

---

## 3. Проверки, подтвердившие корректность (ошибок не найдено)

- **Двойной учёт комиссий:** отсутствует. В `wallet.ts` при входе списывается `openFee`, при выходе списывается `exitFee`, а `realizedPnl` позиции включает обе комиссии (`gross - openFee - exitFee`). В `BreakoutPaperService` резервируется номинал + `entryFee`, при выходе возвращается номинал + `grossPnl - exitFee`, а `realizedPnl` равен `netPnl = grossPnl - totalFees`.
- **Защита от перезаписи и дублирования:** `redis-lock.ts` корректно использует `SET NX PX`, периодическое продление lease, Lua compare-and-delete и Lua compare-and-set commit (`SET_IF_OWNER_SCRIPT`). При конфликте блокировки API возвращают HTTP `409`.
- **Идемпотентность по свечам:** `lastProcessedCandles` в Model D, Cross20, Shorts и Breakout предотвращает повторную обработку одной и той же закрытой 4H свечи.
- **Авторизация:** `verifyCronAuthorization` и `verifyAdminAuthorization` используют `crypto.timingSafeEqual`; в production параметр `?key=` отключён, неавторизованные мутации отклоняются с `401`.
- **Сохранение истории при сбросе:** `archiveCycle` и резервная копия `:backup:<ver>` сохраняются в Redis до очистки текущего цикла.
- **Причинность пивотов:** `identifyPivots(candles, lookback)` ищет пивоты только до `candles.length - lookback`, используя уже закрытые бары.
- **Баг локального окружения:** два существующих теста (`research-runner.test.ts` и `research-oos.test.ts`) падали из-за отсутствия локальных CSV-файлов `data/historical/*_4h_2021_present.csv`. Будет устранено в Этапе 2 загрузкой реальных исторических данных.
- **Чистота репозитория:** обнаружена копия проекта `/Users/itsnegmatov/Documents/CryptoPilot AI` с невыполненными локальными файлами. Все работы ведутся строго в актуальном репозитории `/Users/itsnegmatov/Documents/CryptoPilot-AI`.
