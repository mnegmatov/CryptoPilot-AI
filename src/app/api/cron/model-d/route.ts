import { updateShorts, readShorts } from "@/core/paper/shorts";
import { updateShadow, readShadow } from "@/core/paper/shadow";
import { recordAllBotsEquitySnapshot } from "@/core/paper/equity-history";
import { BOT_UNIVERSE, CORE_BOT_SYMBOLS } from "@/core/paper/universe";
import { BreakoutPaperService } from "@/core/breakout-paper/service";
import { AI_PILOT_UNIVERSE, updateAiPilotWithReport } from "@/core/ai-pilot/engine";
import { getAiPilotAccount } from "@/core/ai-pilot/storage";
import { getExternalRadarSnapshot } from "@/core/external/radar";
import { mirrorLongTradesToTestnet } from "@/core/execution/mirror";
import { formatBotCycleAlert, sendTelegramAlert } from "@/core/observability/telegram";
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
export const maxDuration = 60;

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

    const batchEntries: Array<{ symbol: string; candles4h: Candle[]; context: MarketContextData }> = [];

    for (const symbol of MONITORED_SYMBOLS) {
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
        });
        continue;
      }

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
      const context = buildMarketContext(fng, prefetchedFunding[symbol] ?? null);
      batchEntries.push({ symbol, candles4h, context });
    }

    const modelDOpened: Array<{
      symbol: string;
      direction: "LONG" | "SHORT";
      quantity: number;
      entryPrice: number;
      stopPrice: number;
      candleTimestamp: number;
      id: string;
    }> = [];
    const modelDClosed: Array<{
      symbol: string;
      direction: "LONG" | "SHORT";
      quantity: number;
      exitPrice: number;
      candleTimestamp: number;
      pnl: number;
    }> = [];

    if (batchEntries.length > 0) {
      const batchStartedAt = Date.now();
      try {
        const { reports } = await PaperTradingService.executeModelDAutoCycleBatch(batchEntries, true);

        for (const entry of batchEntries) {
          const report = reports[entry.symbol];
          if (!report) continue;

          results[entry.symbol] = {
            success: true,
            trend: report.telemetry.trend4h,
            currentPrice: report.telemetry.currentPrice,
            signalStance: report.signal.stance,
            trailingUpdated: report.trailingUpdated,
            closedCount: report.closedPositions.length,
            opened: report.openedPosition ? report.openedPosition.id : null,
            skippedDuplicateCandle: report.skippedDuplicateCandle,
          };

          if (report.openedPosition) {
            modelDOpened.push({
              id: report.openedPosition.id,
              symbol: report.openedPosition.asset,
              direction: report.openedPosition.type,
              quantity: report.openedPosition.sizeUnits,
              entryPrice: report.openedPosition.entryPrice,
              stopPrice: report.openedPosition.stopLoss,
              candleTimestamp: entry.candles4h[entry.candles4h.length - 2]?.timestamp ?? report.openedPosition.openedAt,
            });
          }

          for (const closed of report.closedPositions) {
            modelDClosed.push({
              symbol: closed.asset,
              direction: closed.type,
              quantity: closed.sizeUnits,
              exitPrice: closed.exitPrice ?? closed.currentPrice,
              candleTimestamp: closed.closedAt ?? Date.now(),
              pnl: closed.realizedPnl,
            });
          }

          logInfo("cron.model_d.symbol_completed", {
            requestId,
            symbol: entry.symbol,
            stance: report.signal.stance,
            opened: Boolean(report.openedPosition),
            closed: report.closedPositions.length,
            durationMs: Date.now() - batchStartedAt,
          });
        }
      } catch (batchErr: any) {
        if (isLockContentionError(batchErr)) {
          hadLockContention = true;
          for (const entry of batchEntries) {
            results[entry.symbol] = {
              success: false,
              locked: true,
              error: "Another execution cycle holds the paper-trading lock",
            };
          }
          logWarn("cron.model_d.symbol_locked", { requestId, symbols: batchEntries.length });
        } else {
          const message = batchErr?.message || String(batchErr);
          for (const entry of batchEntries) {
            results[entry.symbol] = {
              success: false,
              error: message,
            };
          }
          logError("cron.model_d.batch_failed", {
            requestId,
            error: message,
            symbols: batchEntries.length,
            durationMs: Date.now() - batchStartedAt,
          });
        }
      }
    }

    // Opt-in Binance Spot Testnet LONG mirror for Model D (non-fatal)
    if (modelDOpened.length > 0 || modelDClosed.length > 0) {
      try {
        await mirrorLongTradesToTestnet({
          botId: "modeld",
          opened: modelDOpened,
          closed: modelDClosed,
        });
      } catch (mirrorErr) {
        logWarn("execution.testnet.mirror_failed", {
          requestId,
          botId: "modeld",
          error: mirrorErr instanceof Error ? mirrorErr.message : String(mirrorErr),
        });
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
    const aiOpenedLines: string[] = [];
    const aiClosedLines: string[] = [];
    const alertLines: string[] = [];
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
        const aiReport = await updateAiPilotWithReport(aiFeeds, aiFunding, aiIntrabar15m, externalRadar);
        aiPilotStatus = aiReport.status;

        if (externalRadar?.riskLevel === "CRITICAL") {
          alertLines.push("External Radar: CRITICAL риск на рынке");
        }
        if (aiReport.account?.status === "RISK_PAUSED") {
          alertLines.push(`Autopilot: RISK_PAUSED (${aiReport.account.statusMessageRu})`);
        }
        for (const p of aiReport.opened) {
          aiOpenedLines.push(`Autopilot ${p.direction} ${p.asset} (${p.strategy}) @ ${p.entryPrice}`);
        }
        for (const t of aiReport.closed) {
          aiClosedLines.push(`Autopilot ${t.direction} ${t.asset} (${t.exitReason}) PnL ${t.netPnl >= 0 ? "+" : ""}$${t.netPnl.toFixed(2)}`);
        }

        // Opt-in Binance Spot Testnet LONG mirror for AI Pilot (non-fatal)
        if (aiReport.opened.length > 0 || aiReport.closed.length > 0) {
          try {
            await mirrorLongTradesToTestnet({
              botId: "aipilot",
              opened: aiReport.opened.map((p) => ({
                symbol: p.asset,
                direction: p.direction,
                quantity: p.qty,
                entryPrice: p.entryPrice,
                stopPrice: p.stopPrice,
                candleTimestamp: p.entryBarTimestamp,
              })),
              closed: aiReport.closed.map((t) => ({
                symbol: t.asset,
                direction: t.direction,
                quantity: t.qty,
                exitPrice: t.exitPrice,
                candleTimestamp: t.exitTimestamp,
              })),
            });
          } catch (mirrorErr) {
            logWarn("execution.testnet.mirror_failed", {
              requestId,
              botId: "aipilot",
              error: mirrorErr instanceof Error ? mirrorErr.message : String(mirrorErr),
            });
          }
        }
      } catch (err) {
        aiPilotStatus = "failed";
        logError("cron.ai_pilot.failed", { requestId, error: err instanceof Error ? err.message : String(err) });
      }
    }

    // Non-fatal Telegram summary alert on meaningful events
    try {
      const openedLines = [
        ...modelDOpened.map((p) => `Cruise ${p.direction} ${p.symbol} @ ${p.entryPrice}`),
        ...aiOpenedLines,
      ];
      const closedLines = [
        ...modelDClosed.map((t) => `Cruise ${t.direction} ${t.symbol} PnL ${t.pnl >= 0 ? "+" : ""}$${t.pnl.toFixed(2)}`),
        ...aiClosedLines,
      ];
      const alertText = formatBotCycleAlert({ opened: openedLines, closed: closedLines, alerts: alertLines });
      if (alertText) {
        await sendTelegramAlert(alertText);
      }
    } catch {
      // Never fail cron on Telegram alert error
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
