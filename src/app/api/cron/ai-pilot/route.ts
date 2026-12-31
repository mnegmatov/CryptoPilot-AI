import { NextRequest, NextResponse } from "next/server";
import { AI_PILOT_UNIVERSE, getAiPilotDashboardState, updateAiPilotWithReport } from "@/core/ai-pilot/engine";
import { getAiPilotAccount } from "@/core/ai-pilot/storage";
import { getExternalRadarSnapshot } from "@/core/external/radar";
import { mirrorLongTradesToTestnet } from "@/core/execution/mirror";
import { getMarketCandles } from "@/core/data/market-feed";
import { fetchBinanceFundingRate } from "@/core/data/binance";
import { verifyCronAuthorization } from "@/core/security/cron-auth";
import { logWarn } from "@/core/observability/logger";
import { formatBotCycleAlert, sendTelegramAlert } from "@/core/observability/telegram";

export const dynamic = "force-dynamic";
export const revalidate = 0;
export const maxDuration = 60;

async function handle(request: NextRequest) {
  const auth = await verifyCronAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json({ success: false, error: auth.reason || "Unauthorized" }, { status: 401 });
  }
  const feeds: Record<string, any> = {};
  const funding: Record<string, number | null> = {};
  const intrabarFeeds15m: Record<string, any> = {};
  const currentAcc = await getAiPilotAccount().catch(() => null);
  const openAssets = [...new Set((currentAcc?.positions ?? []).map((p) => p.asset))];

  const externalRadarPromise = getExternalRadarSnapshot().catch(() => null);

  await Promise.all([
    ...AI_PILOT_UNIVERSE.map(async (sym) => {
      try {
        const [bars, fr] = await Promise.all([
          getMarketCandles(sym, "4h", 230, true),
          fetchBinanceFundingRate(sym),
        ]);
        if (bars.length >= 206) feeds[sym] = bars;
        funding[sym] = fr;
      } catch {
        // Non-fatal: partial feeds reported as DEGRADED
      }
    }),
    ...openAssets.map(async (sym) => {
      try {
        const bars15m = await getMarketCandles(sym, "15m", 16, true);
        if (bars15m.length > 0) intrabarFeeds15m[sym] = bars15m;
      } catch {
        // Optional intrabar check
      }
    }),
  ]);
  const externalRadar = await externalRadarPromise;
  const report = await updateAiPilotWithReport(feeds, funding, intrabarFeeds15m, externalRadar);
  const status = report.status;

  // Opt-in Binance Spot Testnet LONG mirror (non-fatal)
  if (report.opened.length > 0 || report.closed.length > 0) {
    try {
      await mirrorLongTradesToTestnet({
        botId: "aipilot",
        opened: report.opened.map((p) => ({
          symbol: p.asset,
          direction: p.direction,
          quantity: p.qty,
          entryPrice: p.entryPrice,
          stopPrice: p.stopPrice,
          candleTimestamp: p.entryBarTimestamp,
        })),
        closed: report.closed.map((t) => ({
          symbol: t.asset,
          direction: t.direction,
          quantity: t.qty,
          exitPrice: t.exitPrice,
          candleTimestamp: t.exitTimestamp,
        })),
      });
    } catch (mirrorErr) {
      logWarn("execution.testnet.mirror_failed", {
        botId: "aipilot",
        error: mirrorErr instanceof Error ? mirrorErr.message : String(mirrorErr),
      });
    }
  }

  // Non-fatal Telegram summary alert
  try {
    const alerts: string[] = [];
    if (externalRadar?.riskLevel === "CRITICAL") {
      alerts.push("External Radar: CRITICAL риск на рынке");
    }
    if (report.account?.status === "RISK_PAUSED") {
      alerts.push(`Autopilot: RISK_PAUSED (${report.account.statusMessageRu})`);
    }
    const alertText = formatBotCycleAlert({
      opened: report.opened.map((p) => `Autopilot ${p.direction} ${p.asset} (${p.strategy}) @ ${p.entryPrice}`),
      closed: report.closed.map(
        (t) => `Autopilot ${t.direction} ${t.asset} (${t.exitReason}) PnL ${t.netPnl >= 0 ? "+" : ""}$${t.netPnl.toFixed(2)}`
      ),
      alerts,
    });
    if (alertText) {
      await sendTelegramAlert(alertText);
    }
  } catch {
    // Never fail cron on Telegram alert error
  }

  const state = await getAiPilotDashboardState();
  return NextResponse.json({ success: !status.startsWith("error:"), status, account: state.account });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
