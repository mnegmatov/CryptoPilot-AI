import { updateShorts } from "@/core/paper/shorts";
import { updateShadow } from "@/core/paper/shadow";
import { AI_PILOT_UNIVERSE, updateAiPilot } from "@/core/ai-pilot/engine";
import { fetchBinanceFundingRate } from "@/core/data/binance";
import type { Candle } from "@/core/types";
import { NextRequest, NextResponse } from "next/server";
import { getMarketCandles, getMarketContext } from "@/core/data/market-feed";
import { PaperTradingService } from "@/core/paper/service";
import { verifyCronAuthorization } from "@/core/security/cron-auth";
import { getRequestId, logError, logInfo, logWarn } from "@/core/observability/logger";
import { isLockContentionError } from "@/core/storage/redis-lock";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const MONITORED_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];

/**
 * Protected execution endpoint for Model D automatic paper trading.
 *
 * Supports exactly one active scheduler (QStash is the documented primary;
 * GitHub Actions and cron-job.org are alternatives). The endpoint itself is
 * idempotent: completed 4H candles are tracked in Redis, so overlapping
 * triggers cannot open the same trade twice.
 */
async function handleModelDCron(request: NextRequest) {
  const requestId = getRequestId(request);
  const startedAt = Date.now();
  const auth = await verifyCronAuthorization(request);
  if (!auth.authorized) {
    logWarn("cron.model_d.unauthorized", { requestId });
    return NextResponse.json(
      { success: false, error: auth.reason || "Unauthorized: Invalid CRON_SECRET" },
      { status: 401 }
    );
  }

  const results: Record<string, any> = {};
  const feeds: Record<string,Candle[]> = {};
  let hadLockContention = false;

  try {
    for (const symbol of MONITORED_SYMBOLS) {
      const symbolStartedAt = Date.now();
      try {
        const [candles4h, context] = await Promise.all([
          getMarketCandles(symbol, "4h", 220, true),
          getMarketContext(symbol),
        ]);

        if (candles4h.length < 51) {
          results[symbol] = {
            success: false,
            error: "Insufficient 4H candles (<51, including the forming candle)",
          };
          logWarn("cron.model_d.insufficient_candles", {
            requestId,
            symbol,
            candles: candles4h.length,
          });
          continue;
        }

        feeds[symbol] = candles4h;
        const report = await PaperTradingService.executeModelDAutoCycle(
          symbol,
          candles4h,
          context,
          true
        );

        results[symbol] = {
          success: true,
          trend: report.telemetry.trend4h,
          currentPrice: report.telemetry.currentPrice,
          signalStance: report.signal.stance,
          trailingUpdated: report.trailingUpdated,
          closedCount: report.closedPositions.length,
          opened: report.openedPosition ? report.openedPosition.id : null,
          skippedDuplicateCandle: report.skippedDuplicateCandle,
        };

        logInfo("cron.model_d.symbol_completed", {
          requestId,
          symbol,
          stance: report.signal.stance,
          opened: Boolean(report.openedPosition),
          closed: report.closedPositions.length,
          durationMs: Date.now() - symbolStartedAt,
        });
      } catch (assetErr: any) {
        if (isLockContentionError(assetErr)) {
          hadLockContention = true;
          results[symbol] = {
            success: false,
            locked: true,
            error: "Another execution cycle holds the paper-trading lock",
          };
          logWarn("cron.model_d.symbol_locked", { requestId, symbol });
          continue;
        }

        logError("cron.model_d.symbol_failed", {
          requestId,
          symbol,
          error: assetErr?.message || String(assetErr),
          durationMs: Date.now() - symbolStartedAt,
        });
        results[symbol] = {
          success: false,
          error: assetErr.message || "Execution error",
        };
      }
    }

    const updatedAccount = await PaperTradingService.getAccount();
    let shadow = "incomplete";
    const validFeeds = Object.fromEntries(
      Object.entries(feeds).filter(([, bars]) => bars.length >= 205)
    );
    if (Object.keys(validFeeds).length > 0) {
      try {
        shadow = await updateShadow(validFeeds, updatedAccount.equity);
        if (shadow === "updated" && Object.keys(validFeeds).length < MONITORED_SYMBOLS.length) {
          shadow = "partial";
        }
      } catch (err) {
        shadow = "failed";
        logError("cron.cross20.failed", { requestId, stale: err instanceof Error && err.message === "Invalid or stale feed" });
      }
    }
    let shortStatus = "incomplete";
    if (Object.keys(validFeeds).length === MONITORED_SYMBOLS.length) {
      try {
        shortStatus = await updateShorts(validFeeds);
      } catch {
        shortStatus = "failed";
        logError("cron.shorts.failed", { requestId });
      }
    }

    // Isolated Bot #7 (AI Pilot) execution reusing existing BTC/ETH/SOL feeds.
    // Never fails or blocks the 6 existing bots.
    let aiPilotStatus = "skipped";
    if (Object.keys(validFeeds).length > 0) {
      try {
        const aiFeeds: Record<string, Candle[]> = { ...validFeeds };
        const aiFunding: Record<string, number | null> = {};
        const extraSymbols = AI_PILOT_UNIVERSE.filter((s) => !(s in aiFeeds));
        await Promise.all([
          ...extraSymbols.map(async (sym) => {
            try {
              const bars = await getMarketCandles(sym, "4h", 230, true);
              if (bars.length >= 206) aiFeeds[sym] = bars;
            } catch {
              // Extra coin optional
            }
          }),
          ...AI_PILOT_UNIVERSE.map(async (sym) => {
            aiFunding[sym] = await fetchBinanceFundingRate(sym).catch(() => null);
          }),
        ]);
        aiPilotStatus = await updateAiPilot(aiFeeds, aiFunding);
      } catch (err) {
        aiPilotStatus = "failed";
        logError("cron.ai_pilot.failed", { requestId, error: err instanceof Error ? err.message : String(err) });
      }
    }

    const status = hadLockContention ? 409 : Object.values(results).some(r => !r.success) || shadow === "failed" || shortStatus === "failed" || (process.env.VERCEL && shortStatus !== "updated") ? 503 : 200;

    logInfo("cron.model_d.completed", {
      requestId,
      authMethod: auth.method,
      hadLockContention,
      durationMs: Date.now() - startedAt,
      openPositions: updatedAccount.positions.length,
    });

    return NextResponse.json(
      {
        success: status === 200,
        shadow,
        shortStatus,
        aiPilotStatus,
        timestamp: Date.now(),
        mode: process.env.UPSTASH_REDIS_REST_URL ? "upstash_redis" : "local_file_dev",
        authMethod: auth.method,
        skipped: false,
        locked: hadLockContention,
        accountSummary: {
          balance: updatedAccount.balance,
          equity: updatedAccount.equity,
          realizedPnl: updatedAccount.realizedPnl,
          openPositionsCount: updatedAccount.positions.length,
          closedTradesCount: updatedAccount.tradeHistory.length,
          version: updatedAccount.version,
        },
        results,
      },
      { status }
    );
  } catch (error: any) {
    logError("cron.model_d.failed", {
      requestId,
      error: error?.message || String(error),
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      { success: false, error: error.message || "Failed Model D cron execution" },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return handleModelDCron(request);
}

export async function POST(request: NextRequest) {
  return handleModelDCron(request);
}
