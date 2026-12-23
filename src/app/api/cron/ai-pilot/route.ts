import { NextRequest, NextResponse } from "next/server";
import { AI_PILOT_UNIVERSE, getAiPilotDashboardState, updateAiPilot } from "@/core/ai-pilot/engine";
import { getMarketCandles } from "@/core/data/market-feed";
import { fetchBinanceFundingRate } from "@/core/data/binance";
import { verifyCronAuthorization } from "@/core/security/cron-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

async function handle(request: NextRequest) {
  const auth = await verifyCronAuthorization(request);
  if (!auth.authorized) {
    return NextResponse.json({ success: false, error: auth.reason || "Unauthorized" }, { status: 401 });
  }
  const feeds: Record<string, any> = {};
  const funding: Record<string, number | null> = {};
  await Promise.all(
    AI_PILOT_UNIVERSE.map(async (sym) => {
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
    })
  );
  const status = await updateAiPilot(feeds, funding);
  const state = await getAiPilotDashboardState();
  return NextResponse.json({ success: !status.startsWith("error:"), status, account: state.account });
}

export async function GET(request: NextRequest) {
  return handle(request);
}

export async function POST(request: NextRequest) {
  return handle(request);
}
