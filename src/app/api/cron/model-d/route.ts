import { updateShorts, readShorts } from "@/core/paper/shorts";
import { updateShadow, readShadow } from "@/core/paper/shadow";
import { recordAllBotsEquitySnapshot } from "@/core/paper/equity-history";
import { BOT_UNIVERSE, CORE_BOT_SYMBOLS } from "@/core/paper/universe";
import { BreakoutPaperService } from "@/core/breakout-paper/service";
import { AI_PILOT_UNIVERSE, updateAiPilot } from "@/core/ai-pilot/engine";
import { getAiPilotAccount } from "@/core/ai-pilot/storage";
import { getExternalRadarSnapshot } from "@/core/external/radar";
import { fetchBinanceFundingRate } from "@/core/data/binance";
import { fetchFearAndGreedIndex } from "@/core/data/sentiment";
import type { Candle, MarketContextData } from "@/core/types";
import { NextRequest, NextResponse } from "next/server";
import { getMarketCandles } from "@/core/data/market-feed";
import { PaperTradingService } from "@/core/paper/service";
import { verifyCronAuthorization } from "@/core/security/cron-auth";
import { getRequestId, logError, logInfo, logWarn } from "@/core/observability/logger";
import { isLockContentionError } from "@/core/storage/redis-lock";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const MONITORED_SYMBOLS = BOT_UNIVERSE;

function buildMarketContext(
  fng: { score: number | null; sentiment: string | null },
  fundingRate: number | null
): MarketContextData {
  let regime: MarketContextData["marketRegime"] = "CHOPPY_RANGE";
  if (fundingRate !== null && fundingRate > 0.0003) {
    regime = "HIGH_VOLATILITY_EXPANSION";
  } else if (fng.score !== null && fng.score > 65) {
    regime = "TRENDING_BULL";
  } else if (fng.score !== null && fng.score < 35) {
    regime = "TRENDING_BEAR";
  }
  return {
    fearGreedIndex: fng.score,
    fearGreedSentiment: fng.sentiment,
    fundingRate,
    marketRegime: regime,
  };
}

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
    // Prefetch shared Fear & Greed once + all 13 symbols' 4H candles & funding in parallel
    const prefetchedCandles: Record<string, Candle[]> = {};
    const prefetchedFunding: Record<string, number | null> = {};
    const fetchErrors: Record<string, string> = {};

    const [fng] = await Promise.all([
      fetchFearAndGreedIndex().catch(() => ({ score: null, sentiment: null, timestamp: Date.now() })),
      Promise.all(
        MONITORED_SYMBOLS.map(async (symbol) => {
          try {
            const [candles4h, fundingRate] = await Promise.all([
              getMarketCandles(symbol, "4h", 220, true),
              fetchBinanceFundingRate(symbol).catch(() => null),
            ]);
            prefetchedCandles[symbol] = candles4h;
            prefetchedFunding[symbol] = fundingRate;
          } catch (err: any) {
            fetchErrors[symbol] = err?.message || "Failed to fetch 4H candles";
          }
        })
      ),
    ]);

    for (const symbol of MONITORED_SYMBOLS) {
      const symbolStartedAt = Date.now();
      try {
        const candles4h = prefetchedCandles[symbol];
        if (!candles4h) {
          results[symbol] = {
            success: false,
            error: fetchErrors[symbol] || "Failed to fetch 4H candles",
          };
          logError("cron.model_d.symbol_failed", {
            requestId,
            symbol,
            error: results[symbol].error,
            durationMs: Date.now() - symbolStartedAt,
          });
          continue;
        }
        const context = buildMarketContext(fng, prefetchedFunding[symbol] ?? null);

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
    if (Object.keys(validFeeds).length >= 3) {
      try {
        shortStatus = await updateShorts(validFeeds);
      } catch {
        shortStatus = "failed";
        logError("cron.shorts.failed", { requestId });
      }
    }

    // Isolated Bot #7 (AI Pilot) execution reusing all prefetched 13-coin feeds & funding.
    // Never fails or blocks the 6 existing bots.
    let aiPilotStatus = "skipped";
    if (Object.keys(validFeeds).length > 0) {
      try {
        const aiFeeds: Record<string, Candle[]> = { ...validFeeds };
        const aiFunding: Record<string, number | null> = {};
        const aiIntrabar15m: Record<string, Candle[]> = {};
        const extraSymbols = AI_PILOT_UNIVERSE.filter((s) => !(s in aiFeeds));
        const currentAi = await getAiPilotAccount().catch(() => null);
        const openAiAssets = [...new Set((currentAi?.positions ?? []).map((p) => p.asset))];

        const externalRadarPromise = getExternalRadarSnapshot().catch(() => null);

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
            aiFunding[sym] =
              sym in prefetchedFunding
                ? prefetchedFunding[sym]
                : await fetchBinanceFundingRate(sym).catch(() => null);
          }),
          ...openAiAssets.map(async (sym) => {
            try {
              const bars15m = await getMarketCandles(sym, "15m", 16, true);
              if (bars15m.length > 0) aiIntrabar15m[sym] = bars15m;
            } catch {
              // Optional intrabar check
            }
          }),
        ]);
        const externalRadar = await externalRadarPromise;
        aiPilotStatus = await updateAiPilot(aiFeeds, aiFunding, aiIntrabar15m, externalRadar);
      } catch (err) {
        aiPilotStatus = "failed";
        logError("cron.ai_pilot.failed", { requestId, error: err instanceof Error ? err.message : String(err) });
      }
    }

    // Record compact multi-bot equity snapshot non-fatally for 7-bot comparison charts
    try {
      const [shadowSnap, shortsSnap, breakoutSnap, aiSnap] = await Promise.all([
        readShadow().catch(() => null),
        readShorts().catch(() => null),
        BreakoutPaperService.getAccount().catch(() => null),
        getAiPilotAccount().catch(() => null),
      ]);
      await recordAllBotsEquitySnapshot({
        "model-d-long": updatedAccount.equity,
        "cross20-long": shadowSnap?.equity ?? null,
        "breakout-long": breakoutSnap?.equity ?? null,
        "cross20-short": shortsSnap?.cross?.equity ?? null,
        "model-d-short": shortsSnap?.model?.equity ?? null,
        "breakout-short": shortsSnap?.breakout?.equity ?? null,
        "ai-pilot": aiSnap?.equity ?? null,
      });
    } catch {
      // Never fail cron on snapshot recording
    }

    const coreHealthy = CORE_BOT_SYMBOLS.every((s) => results[s]?.success);
    const status = hadLockContention
      ? 409
      : !coreHealthy || shadow === "failed" || shortStatus === "failed" || (process.env.VERCEL && shortStatus !== "updated")
        ? 503
        : 200;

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
