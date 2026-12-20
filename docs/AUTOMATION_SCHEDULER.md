# CryptoPilot AI — Scheduler Architecture

## 1. Decision: one primary scheduler

CryptoPilot supports several ways to trigger the two paper-trading cycles, but **exactly one scheduler must be active at a time**:

| Priority | Provider | Status | How it runs |
| :--- | :--- | :--- | :--- |
| **Primary** | **Upstash QStash** | Enabled by default in this repository | Two schedules (`*/10 * * * *`, UTC) call `/api/cron/model-d` and `/api/cron/breakout` |
| Fallback | GitHub Actions | **Opt-in** — disabled unless `ENABLE_GITHUB_ACTIONS_CRON=true` | `.github/workflows/model-d-cron.yml`, `.github/workflows/breakout-cron.yml` |
| Manual alternative | cron-job.org | Not configured in the repository | Two HTTP jobs created in the cron-job.org web UI |

The application is safe even if two providers fire at the same time: the execution endpoints are
idempotent per completed 4H candle and guarded by a renewable Redis lease. Running two providers
is still discouraged because it doubles Binance traffic and log noise.

### Why QStash is primary

A historical audit of 229 GitHub Actions runs found a median interval of **4.70–4.77 hours** for a
workflow declared as `*/10 * * * *`, with a maximum delay of **9.48 hours**. Model D and Breakout
evaluate completed 4H candles, so a multi-hour delay can miss the valid execution window of a
candle. QStash triggers within seconds and retries failed deliveries.

---

## 2. Enable exactly one provider

### Option A — Upstash QStash (recommended, current default)

1. In the [Upstash Console](https://console.upstash.com), open **QStash** and copy `QSTASH_TOKEN`.
2. Make sure the Vercel project has `CRON_SECRET`, `UPSTASH_REDIS_REST_URL`, and
   `UPSTASH_REDIS_REST_TOKEN` configured.
3. Inspect existing schedules (read-only):

   ```bash
   export QSTASH_TOKEN="<token>"
   npm run qstash:setup -- --action=list
   ```

4. Create or replace the two CryptoPilot schedules:

   ```bash
   export QSTASH_TOKEN="<token>"
   export CRON_SECRET="<secret>"
   export VERCEL_PROJECT_URL="https://<your-domain>"
   npm run qstash:setup
   ```

   The script deletes only schedules whose destination matches the two CryptoPilot endpoints.
   Other schedules in the QStash account are untouched.

5. Confirm that the repository variable `ENABLE_GITHUB_ACTIONS_CRON` is **absent or not `true`**.
   The GitHub workflows then skip their scheduled runs (manual `workflow_dispatch` still works).

To remove the CryptoPilot QStash schedules:

```bash
npm run qstash:setup -- --action=delete
```

### Option B — GitHub Actions (fallback)

Use this only if QStash is unavailable.

1. Add repository **variables** (`Settings → Secrets and variables → Actions → Variables`):
   - `ENABLE_GITHUB_ACTIONS_CRON = true`
   - `MODEL_D_CRON_URL = https://<domain>/api/cron/model-d`
   - `BREAKOUT_CRON_URL = https://<domain>/api/cron/breakout`
2. Add the repository **secret** `CRON_SECRET`.
3. Disable the QStash schedules (Option A, `--action=delete`).
4. Expect irregular timing. The workflow has a concurrency group, so two GitHub runs cannot
   overlap, but the platform can still delay a run by hours.

### Option C — cron-job.org (manual)

1. Create two jobs in the cron-job.org dashboard:
   - `https://<domain>/api/cron/model-d`, every 10 minutes, method `GET`,
     header `Authorization: Bearer <CRON_SECRET>`.
   - `https://<domain>/api/cron/breakout`, every 10 minutes, method `GET`,
     header `Authorization: Bearer <CRON_SECRET>`.
2. Make sure QStash schedules are deleted and `ENABLE_GITHUB_ACTIONS_CRON` is not `true`.

---

## 3. Authentication of scheduled endpoints

`src/core/security/cron-auth.ts` accepts, in order:

1. `Authorization: Bearer <CRON_SECRET>` (QStash forwarded header, cron-job.org, GitHub Actions).
2. `Upstash-Forward-Authorization: Bearer <CRON_SECRET>` (QStash custom header).
3. A cryptographic `Upstash-Signature` verified with `QSTASH_CURRENT_SIGNING_KEY` and
   `QSTASH_NEXT_SIGNING_KEY` (optional, recommended for production).
4. `?key=<CRON_SECRET>` **only in development**. Query-string authentication is disabled in
   production to avoid leaking secrets into browser history, proxy logs, and CDN traces.
5. A development bypass when no secret and no QStash keys are configured and `NODE_ENV !== "production"`.

Token comparison uses `crypto.timingSafeEqual`. Secrets are never logged or returned in responses.

---

## 4. Idempotency and concurrency protection

Both trading accounts use the same three-layer model:

1. **Renewable distributed lease** (`src/core/storage/redis-lock.ts`)
   - Atomic `SET key token NX PX 30000`.
   - A heartbeat renews the lease every 10 seconds while the cycle runs.
   - Release uses a Lua compare-and-delete, so a worker cannot delete another worker's lease.
2. **Ownership-checked commit**
   - The final state write is a Lua compare-and-set: the write succeeds only if the caller still
     owns the lease. A stale worker whose lease expired cannot overwrite newer state.
3. **Business-level idempotency**
   - Model D records the timestamp of the last completed 4H candle processed per symbol in
     `lastProcessedCandles`. The same closed candle cannot open a second position, including
     after an intra-candle stop-out.
   - Breakout records `lastProcessedCandles` for the breakout candle and only enters during the
     T+1 window. Exits remove the position, so a repeated exit is a no-op.

A second scheduler that arrives while a cycle is running receives **HTTP 409**; QStash retries it
with backoff. The 60-second debounce guard remains in the Breakout cycle to avoid redundant
Binance requests; Model D intentionally evaluates stops and trailing levels on every trigger.

---

## 5. Time zone and candle timing

- All cron expressions (`*/10 * * * *`) are evaluated in **UTC** by QStash, GitHub Actions, and cron-job.org.
- 4H candle boundaries are UTC (`00:00`, `04:00`, `08:00`, …).
- Strategy decisions use only **completed** candles. Binance returns the active, still-forming
  candle last; `generateModelDSignalFrom4hCandles()` and `computeModelDTelemetry()` drop it before
  computing EMA/ATR values. The forming candle's last price is used only for mark-to-market exits
  and for the live execution price.
- Breakout filters candles with `timestamp + 4h <= now` and enters at the next candle's open.

There is no local-time or daylight-saving logic in the scheduler path.

---

## 6. Logs and error handling

Cron routes emit one JSON object per event (`src/core/observability/logger.ts`):

```json
{"level":"info","event":"cron.model_d.symbol_completed","timestamp":"…","requestId":"…","symbol":"BTCUSDT","stance":"WAIT","opened":false,"closed":0,"durationMs":812}
```

- Keys matching `secret|token|authorization|password|signature|key` are redacted.
- `requestId` comes from `x-request-id` or is generated.
- Per-symbol failures do not abort the other symbols.
- Lock contention returns `409` so the scheduler can retry.
- Upstream Binance failures return `502`/`504` on signal endpoints and a per-symbol error object on cron endpoints.

---

## 7. Environment variables

| Variable | Where | Required | Purpose |
| :--- | :--- | :--- | :--- |
| `CRON_SECRET` | Vercel + scheduler | **Yes** | Bearer token for `/api/cron/*` |
| `UPSTASH_REDIS_REST_URL` | Vercel | **Yes in production** | Paper state and distributed leases |
| `UPSTASH_REDIS_REST_TOKEN` | Vercel | **Yes in production** | Redis REST token |
| `QSTASH_TOKEN` | Local shell only | Only for `qstash:setup` | Creates QStash schedules |
| `QSTASH_CURRENT_SIGNING_KEY` | Vercel | Optional | Verifies QStash HMAC signatures |
| `QSTASH_NEXT_SIGNING_KEY` | Vercel | Optional | Key rotation for QStash signatures |
| `VERCEL_PROJECT_URL` | Local shell only | Optional | Overrides the default deployment URL in `qstash:setup` |
| `ENABLE_GITHUB_ACTIONS_CRON` | GitHub repository variable | Optional | Set to `true` to enable the GitHub fallback |
| `MODEL_D_CRON_URL` | GitHub repository variable | GitHub fallback | Model D endpoint URL |
| `BREAKOUT_CRON_URL` | GitHub repository variable | GitHub fallback | Breakout endpoint URL |
| `GEMINI_API_KEY` | Vercel | Optional | AI thesis generation; deterministic fallback otherwise |

---

## 8. Verification checklist

```bash
# 1. Unauthorized request must be rejected
curl -i https://<domain>/api/cron/model-d

# 2. Authorized request must return 200 (or 409 while another cycle runs)
curl -i -H "Authorization: Bearer $CRON_SECRET" https://<domain>/api/cron/model-d

# 3. Dashboard preview must not trade (GET without execute=true)
curl -s "https://<domain>/api/signal-model-d?symbol=BTCUSDT" | jq '.executed'
# expected: false

# 4. QStash schedule audit
npm run qstash:setup -- --action=list
```

The `/api/signal-model-d` endpoint is read-only by default. Passing `execute=true` (or the legacy
`autoTrade=true`) runs the same cycle as the cron endpoint and is used only by the explicit
"Run cycle" button in the Paper Trading tab.

## Cross20 forward test

The existing authenticated Model D job passes the same BTC, ETH and SOL 4h feeds to a separate paper wallet. The Redis key is `cryptopilot:shadow:cross20:v1` with its own lease. No additional scheduler or exchange keys are needed. Entries use a completed EMA20/50 upward crossover, a 20-minute entry window, 0.4% risk before costs, at most two positions, and a 20-bar trailing low. Cross20 only buys. Its balance is independent of Model D and V2-AD.

Read `/api/paper/cross20` to see the last update, signals, positions, completed trades and the 90-day review date. The endpoint returns HTTP 503 before initialization, during storage failures or when the latest update is over 25 minutes old. UTC daily observations record the first equity for each strategy, number of successful updates and maximum gap in rounded minutes. Retries may raise the count. Compare returns relative to each strategy's first observation. Check for missing dates and delayed jobs before interpreting performance. A quiet account may simply be waiting for a crossover.

Run `python3 scripts/history.py` and then `node_modules/.bin/vite-node scripts/compare.ts` with and without `--extra` to rebuild the historical portfolio reports. Run `node_modules/.bin/vite-node scripts/replay-breakout.ts` separately. The V2-AD replay substitutes in-memory storage and public historical bars for all external calls. Use a disposable project copy for the integration test suite because it manipulates local paper ledgers. Historical runner tests expect separate CSV files named like `BTCUSDT_4h_2021_present.csv` with a header. The six-column spot files are compatible once a timestamp,open,high,low,close,volume header is prepended.
