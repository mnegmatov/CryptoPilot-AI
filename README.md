# CryptoPilot AI

**CryptoPilot AI** is a research-oriented cryptocurrency market analysis and paper-trading platform. It combines deterministic market telemetry, quantitative technical analysis, multi-timeframe confluence, risk-management guardrails, historical backtesting, paper trading, an academic ML forecasting lab, and an optional AI-generated thesis.

This is an educational and research project. It does **not** place real orders and it is **not** a production trading system.

---

## Implementation status

| Area | Status | Evidence |
| :--- | :--- | :--- |
| Binance market data + indicators | **Implemented** | `src/core/data/`, `src/core/quant/` |
| Deterministic signal generator (V1/V2/V3) | **Implemented** | `src/core/signals/generator.ts` |
| Model D paper trading (4H trend following) | **Implemented and tested** | `src/core/paper/`, `src/__tests__/model-d.test.ts` |
| Breakout V2-AD paper trading | **Implemented and tested** | `src/core/breakout-paper/`, `src/__tests__/breakout-paper.test.ts` |
| Redis state + renewable distributed lease | **Implemented; Redis mocked in CI** | `src/core/storage/redis-lock.ts` |
| QStash scheduler integration | **Implemented; external account required** | `scripts/setup-qstash.mjs`, `docs/AUTOMATION_SCHEDULER.md` |
| GitHub Actions fallback scheduler | **Implemented; opt-in** | `.github/workflows/*.yml` |
| Historical backtesting | **Implemented** | `src/core/backtest/`, `src/__tests__/backtest.test.ts` |
| ML research pipeline (4 models) | **Implemented and evaluated** | `ml_prediction/` |
| ML LAB dashboard (English) | **Implemented** | `src/components/ml-lab/` |
| Multi-year strategy research reports | **Implemented; data files not committed** | `research/` |
| AI thesis generation | **Simulated/optional** | Deterministic fallback when `GEMINI_API_KEY` is absent |
| Live trading | **Not implemented by design** | No exchange order endpoints |

---

## Core principles

1. **No invented market data.** Prices, volumes, and indicators come from public exchange APIs. When data cannot be fetched, the API returns an explicit error instead of synthetic prices.
2. **Paper trading only.** No private API keys and no real-money order execution.
3. **Deterministic first, AI second.** AI explains a setup; it never produces the underlying numbers.
4. **Honest research.** Forecast accuracy is not presented as trading profitability.

---

## Strategies

### Model D — 4H trend following (automated paper)

Frozen rule set:

- **Timeframe:** 4H, decisions on the last **completed** candle.
- **Market gate:** close > EMA200 and EMA20 > EMA50.
- **Entry:** the completed candle's low touches EMA20 and its close is above EMA20.
- **Initial stop:** 2.5 × ATR(14).
- **Trailing:** minimum low of the last 5 completed 4H candles (ratchets upward only).
- **Risk:** 1.0% of paper equity per trade.
- **Take profit:** none; exit only by trailing/initial stop.
- **Universe:** BTCUSDT, ETHUSDT, SOLUSDT.

The production adapter (`generateModelDSignalFrom4hCandles`) drops the forming Binance kline before computing EMA/ATR, matching the frozen research baseline. Execution uses the first live price after the candle closes; the displayed stop is recomputed from that execution price and the closed-candle ATR.

### Breakout V2-AD — 4H channel breakout (automated paper)

- Breakout is detected on a completed candle **T** (20-bar high/low with volume confirmation).
- Entry occurs at candle **T+1 open** with adverse slippage.
- Stop: ATR-based; exit on a 10-bar channel break.
- Includes a cooldown after an exit and a per-candle processed marker.

### V1 / V2 / V3 — 1H discretionary signals (manual paper)

These signals power the Terminal tab and can be manually deployed to the same paper wallet. They are **not** used by the automated Model D scheduler.

> **Shared wallet:** Model D, Breakout, and manual V1/V2/V3 orders use separate paper accounts for Model D/Breakout, but manual V1/V2/V3 positions live in the same $10,000 wallet as Model D. Position rows are labelled `MODEL D 4H` or `V2/V3 1H` so the source is explicit.

---

## Scheduler architecture

**Primary scheduler: Upstash QStash.** Two UTC schedules (`*/10 * * * *`) call:

- `GET /api/cron/model-d`
- `GET /api/cron/breakout`

GitHub Actions is an **opt-in fallback** and only runs when the repository variable
`ENABLE_GITHUB_ACTIONS_CRON` is set to `true`. cron-job.org is a documented manual alternative.
Do not run more than one provider at a time.

Safety properties:

- `CRON_SECRET` bearer authentication with constant-time comparison; query-string auth is disabled in production.
- Renewable 30-second Redis lease with heartbeat and Lua compare-and-delete release.
- Ownership-checked state commit (stale workers cannot overwrite newer state).
- Per-candle idempotency (`lastProcessedCandles`), so overlapping triggers cannot duplicate a trade.
- HTTP `409` on lock contention so the scheduler can retry.
- Structured JSON logs with secret redaction.
- All schedules and 4H candle logic are UTC.

Full setup and verification: [`docs/AUTOMATION_SCHEDULER.md`](docs/AUTOMATION_SCHEDULER.md).

---

## Paper-trading accounting

- **Starting balance:** $10,000 per account.
- **Fees:** 0.05% taker fee on entry notional and on exit notional, charged once.
- **Slippage:** 0.05% adverse on market entries; Breakout also models adverse entry slippage.
- **Position sizing:** `risk$ / |entry − stop|`; Model D uses a fixed 1.0% risk.
- **Margin:** each position reserves `notional / 2` (2× leverage) against free balance, so several symbols cannot silently over-allocate the account.
- **PnL:** `balance` is cash; `equity = balance + unrealized PnL`. Realized position PnL includes both fees, and the account's `realizedPnl` equals the cumulative balance change once positions close.
- **Stop/TP resolution:** if a single price update touches both stop and take profit, the stop is executed first (conservative).

Paper results are a simulation. They do not model order-book depth, funding, liquidation, or exchange outages.

---

## ML research module (`ml_prediction/`)

An independent, reproducible study that forecasts the next 1-hour close for BTCUSDT and ETHUSDT.

- **Data:** 9,000 closed Binance 1h candles per asset (≈12 months).
- **Features:** 39 strictly causal OHLCV, return, technical, and lag features.
- **Split:** 70/15/15 chronological (6,276 / 1,344 / 1,346 observations). No shuffling.
- **Scalers:** fit on the training split only.
- **Models:** Naive Persistence, Linear Regression, Random Forest, 2-layer LSTM (PyTorch).
- **Evaluation:** identical untouched test timestamps for all models; price-scale MAE/RMSE/MAPE and directional accuracy.

Recorded test-set results (2026-10-03 → 2026-11-28):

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

**Interpretation:** the naive random-walk baseline is competitive, and directional accuracy is close
to chance. The study does **not** claim a profitable edge. Fees and slippage would erase the small
differences observed. See `ml_prediction/documentation/results_analysis.md` for the full discussion.

The ML LAB tab is an English-language research dashboard. When the local Python inference service
is unavailable, it clearly labels the fallback as a **saved test-set snapshot**, not a live forecast.

---

## Technology stack

- **Framework:** Next.js 15 (App Router) + React 19 + TypeScript.
- **State:** Upstash Redis (production) / local JSON files (development).
- **Scheduling:** Upstash QStash (primary), GitHub Actions (opt-in fallback).
- **Styling:** Tailwind CSS, custom dark terminal palette.
- **Charts:** TradingView `lightweight-charts`, custom SVG for the ML lab.
- **Validation:** `zod`.
- **Testing:** Vitest (TypeScript), pytest (Python ML).
- **AI:** `@google/genai` with a deterministic quantitative fallback.

---

## Market data

| Feed | Provider | Purpose | Auth |
| :--- | :--- | :--- | :--- |
| OHLCV candlesticks | Binance Spot public API | 15m, 1h, 4h, 1d | None |
| 24h tickers | Binance public REST | Prices, change, volume | None |
| Funding rate | Binance Futures public API | Perpetual funding regime | None |
| Fear & Greed | Alternative.me | Sentiment context | None |
| Thesis text | Gemini | Narrative explanation | Optional `GEMINI_API_KEY` |

All Binance calls use a multi-endpoint fallback (`data-api.binance.vision`, `api1`–`api3`, `api.binance.com`) with timeouts. A total failure produces an explicit API error; it is never replaced by fabricated candles.

---

## Quick start

```bash
npm ci
npm run dev
```

Open [http://localhost:3000](http://localhost:3000).

Production build:

```bash
npm run build
npm start
```

### Environment variables

| Variable | Required | Purpose |
| :--- | :--- | :--- |
| `UPSTASH_REDIS_REST_URL` | Production | Paper state + distributed leases |
| `UPSTASH_REDIS_REST_TOKEN` | Production | Redis REST token |
| `CRON_SECRET` | Production | Authorizes `/api/cron/*` |
| `GEMINI_API_KEY` | Optional | AI thesis generation |
| `QSTASH_CURRENT_SIGNING_KEY` | Optional | QStash signature verification |
| `QSTASH_NEXT_SIGNING_KEY` | Optional | QStash key rotation |
| `ENABLE_GITHUB_ACTIONS_CRON` | Optional (GitHub) | `true` enables the fallback workflow |

Development without Redis uses local JSON files under `data/`. Production without Redis fails explicitly rather than resetting the account.

---

## Tests and checks

```bash
# TypeScript
npx tsc --noEmit
npx next lint
npm test
npm run build

# Python ML module
python -m pytest ml_prediction -q
```

Last recorded results on a clean checkout:

| Check | Result |
| :--- | :--- |
| `npx tsc --noEmit` | passed, 0 errors |
| `npx next lint` | passed, 0 warnings |
| `npm run build` | passed (17 routes) |
| `npx vitest run` | 185 passed, 2 failed (historical CSVs missing) |
| `python -m pytest ml_prediction -q` | 6 passed |

Notes:

- `src/__tests__/research-runner.test.ts` and `research-oos.test.ts` require the large historical
  CSVs under `data/historical/` (gitignored). Run the research ingestion script first; without those
  files the two integration tests fail by design with “Historical data file not found”.
- The Python tests expect the packages in `ml_prediction/requirements.txt` (including PyTorch).

---

## Project structure

```text
src/
├── app/
│   ├── api/                 # market, candles, signal, paper, breakout, cron, ml-lab
│   ├── ml-lab/              # English ML research dashboard
│   └── page.tsx             # Terminal / Backtest / Paper / Breakout tabs
├── components/              # terminal, paper, breakout, ML lab UI
├── core/
│   ├── ai/                  # grounded thesis generation
│   ├── backtest/            # vectorized historical simulation
│   ├── breakout-paper/      # Breakout V2-AD state and execution
│   ├── data/                # Binance + sentiment clients
│   ├── http/                # in-process rate limiter
│   ├── observability/       # structured JSON logger
│   ├── paper/               # Model D wallet, persistence, execution
│   ├── quant/               # indicators and market structure
│   ├── security/            # cron authentication
│   ├── signals/             # V1/V2/V3 and Model D generators
│   └── storage/             # renewable Redis lease + ownership-checked commit
├── research/                # multi-year strategy research simulator
└── __tests__/               # Vitest suites
ml_prediction/               # Python ML research pipeline, artifacts, reports
docs/                        # scheduler and operational documentation
```

---

## Security notes

- Secrets live in environment variables or GitHub secrets; nothing is committed.
- Cron auth uses timing-safe comparison; production disables `?key=` auth.
- Paper-trading POST endpoints validate payloads with `zod` (symbols, prices, risk, balance).
- `/api/candles` validates the symbol pattern, restricts `timeframe` to `15m | 1h | 4h | 1d`, and clamps
  `limit` to 1–1000 instead of forwarding arbitrary values to the exchange.
- `/api/backtest` rejects invalid JSON, unknown enums, and out-of-range numbers with `400` rather than
  silently coercing them (for example a negative `initialBalance`).
- Expensive and mutating routes are rate limited per client address: `/api/backtest` 10/min,
  `/api/signal` 60/min, `/api/paper` 30/min, `/api/breakout` 30/min, `/api/signal-model-d` 40/min,
  answering `429` with `Retry-After`. The limiter is in-process, see the debt list below.
- API errors do not include secrets. Redis/upstream error text may appear in server logs.
- The paper account is intentionally a public demo: `POST /api/paper` and `POST /api/breakout` are not
  user-authenticated. Do not store anything sensitive in those endpoints.

---

## Known limitations and technical debt

1. **Two scheduler providers are supported.** The default is QStash with GitHub Actions disabled,
   but an operator can still enable both. Mitigation: the renewable lease and per-candle markers make
   duplicate trades impossible; documentation explains how to enable exactly one provider.
2. **No automated CI workflow.** Checks are run locally; there is no `.github/workflows/ci.yml`, so a
   broken build can be merged. Mitigation: add a CI job running `tsc`, `next lint`, `vitest`, and
   `pytest`.
3. **Paper fills are simplified.** Stop exits use the latest price, not a full intrabar path; funding,
   liquidation, and order-book depth are not modelled. Results are indicative, not execution-grade.
4. **Public mutable demo endpoints.** Anyone can reset or open a paper position. This is acceptable
   for an academic demo but would need authentication for a multi-user deployment.
5. **ML LAB live inference is environment-dependent.** On Vercel the local Python subprocess is not
   available, so the dashboard falls back to a clearly labelled saved snapshot. A hosted inference
   endpoint is required for true live forecasts.
6. **Research artifacts are machine-generated.** Historical CSV files are gitignored; two Vitest
   integration suites therefore fail in a clean checkout until ingestion is run.
7. **Rate limiting is per process.** The fixed-window limiter in `src/core/http/rate-limit.ts` lives in
   memory, so it does not coordinate across serverless instances or survive a restart. It blunts
   accidental request storms from one client but is not a distributed quota. Mitigation: move the
   counter to Redis (same Upstash instance) if the app is exposed publicly.

---

## Academic disclaimer

This project is for education and research. Forecasts, signals, backtests, and paper-trading results
are statistical simulations, not investment advice. Past performance does not guarantee future results.
