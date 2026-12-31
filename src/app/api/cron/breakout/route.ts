import { NextRequest, NextResponse } from "next/server";
import { BreakoutPaperService } from "@/core/breakout-paper/service";
import { verifyCronAuthorization } from "@/core/security/cron-auth";
import { getRequestId, logError, logInfo, logWarn } from "@/core/observability/logger";
import { formatBotCycleAlert, sendTelegramAlert } from "@/core/observability/telegram";
import { isLockContentionError } from "@/core/storage/redis-lock";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

/**
 * Protected execution endpoint for Model Breakout V2-AD paper trading.
 * Evaluates completed 4H candles and enters on T+1 open. The execution cycle
 * is idempotent per breakout candle and guarded by a renewable Redis lease.
 */
async function handleBreakoutCron(request: NextRequest) {
  const requestId = getRequestId(request);
  const startedAt = Date.now();
  const auth = await verifyCronAuthorization(request);
  if (!auth.authorized) {
    logWarn("cron.breakout.unauthorized", { requestId });
    return NextResponse.json(
      { success: false, error: auth.reason || "Unauthorized" },
      { status: 401 }
    );
  }

  try {
    const report = await BreakoutPaperService.executeCycle();

    logInfo("cron.breakout.completed", {
      requestId,
      authMethod: auth.method,
      skipped: Boolean(report.skipped),
      opened: report.openedPositionsThisCycle.length,
      closed: report.closedTradesThisCycle.length,
      durationMs: Date.now() - startedAt,
    });

    // Non-fatal Telegram summary alert on Breakout opens/closes
    try {
      const alertText = formatBotCycleAlert({
        opened: report.openedPositionsThisCycle.map(
          (p) => `Afterburner ${p.direction} ${p.asset} @ ${p.entryPrice}`
        ),
        closed: report.closedTradesThisCycle.map(
          (t) => `Afterburner ${t.direction} ${t.asset} (${t.exitReason}) PnL ${t.netPnl >= 0 ? "+" : ""}$${t.netPnl.toFixed(2)}`
        ),
      });
      if (alertText) {
        await sendTelegramAlert(alertText);
      }
    } catch {
      // Never fail cron on Telegram alert error
    }

    return NextResponse.json({
      success: true,
      timestamp: report.timestamp,
      model: "Breakout V2-AD",
      mode: "PAPER TRADING",
      authMethod: auth.method,
      skipped: report.skipped || false,
      skipReason: report.skipReason || null,
      account: {
        equity: report.account.equity,
        cash: report.account.cash,
        realizedPnl: report.account.realizedPnl,
        unrealizedPnl: report.account.unrealizedPnl,
        openPositionsCount: report.account.positions.length,
        closedTradesCount: report.account.tradeHistory.length,
        winRate: report.account.stats.winRate,
        profitFactor: report.account.stats.profitFactor,
        maxDrawdown: report.account.stats.maxDrawdown,
        version: report.account.version,
      },
      openedPositions: report.openedPositionsThisCycle.map((p) => ({
        id: p.id,
        asset: p.asset,
        direction: p.direction,
        entryPrice: p.entryPrice,
        stopPrice: p.stopPrice,
      })),
      closedTrades: report.closedTradesThisCycle.map((t) => ({
        id: t.id,
        asset: t.asset,
        direction: t.direction,
        netPnl: t.netPnl,
        rMultiple: t.rMultiple,
        exitReason: t.exitReason,
      })),
      telemetry: Object.entries(report.telemetries).reduce(
        (acc, [asset, tel]) => {
          acc[asset] = {
            state: tel.state,
            currentPrice: tel.currentPrice,
            hh20: tel.hh20,
            ll20: tel.ll20,
            channelExitLevel: tel.channelExitLevel,
            volumeRatio: tel.volumeRatio,
            atr14: tel.atr14,
            cooldownRemainingBars: tel.cooldownRemainingBars,
            hasActivePosition: tel.activePosition !== null,
          };
          return acc;
        },
        {} as Record<string, any>
      ),
    });
  } catch (error: any) {
    if (isLockContentionError(error)) {
      logWarn("cron.breakout.locked", { requestId, durationMs: Date.now() - startedAt });
      return NextResponse.json(
        {
          success: false,
          error: "Another Breakout cycle is currently running. Please retry shortly.",
          model: "Breakout V2-AD",
        },
        { status: 409 }
      );
    }

    logError("cron.breakout.failed", {
      requestId,
      error: error?.message || String(error),
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      {
        success: false,
        error: error.message || "Breakout Paper Trading cycle failed",
        model: "Breakout V2-AD",
      },
      { status: 500 }
    );
  }
}

export async function GET(request: NextRequest) {
  return handleBreakoutCron(request);
}

export async function POST(request: NextRequest) {
  return handleBreakoutCron(request);
}
