import { NextResponse } from "next/server";
import { PaperTradingService } from "@/core/paper/service";
import { BreakoutPaperService } from "@/core/breakout-paper/service";
import { readShadow } from "@/core/paper/shadow";
import { readShorts } from "@/core/paper/shorts";
import { getAiPilotAccount } from "@/core/ai-pilot/storage";
import { fetchBinanceBatchTickers } from "@/core/data/binance";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE = { "Cache-Control": "no-store, no-cache, must-revalidate" };

export interface BotComparisonRow {
  id: string;
  name: string;
  side: "LONG" | "SHORT" | "ADAPTIVE";
  equity: number | null;
  initialBalance: number;
  netProfit: number | null;
  returnPct: number | null;
  realizedPnl: number | null;
  unrealizedPnl: number | null;
  maxDrawdownPct: number | null;
  closedTrades: number;
  openPositions: number;
  winRatePct: number | null;
  profitFactor: number | null;
  startedAt: number | null;
  lastUpdated: number | null;
  fresh: boolean;
  archivedCycles: number;
  archivedTrades: number;
  status: string;
  experimental?: boolean;
}

function summarizeLedger(
  id: string,
  name: string,
  side: BotComparisonRow["side"],
  account: any,
  now: number,
  overrideStatus?: string,
  experimental?: boolean
): BotComparisonRow {
  if (!account) {
    return {
      id, name, side, equity: null, initialBalance: 10000, netProfit: null, returnPct: null,
      realizedPnl: null, unrealizedPnl: null, maxDrawdownPct: null, closedTrades: 0, openPositions: 0,
      winRatePct: null, profitFactor: null, startedAt: null, lastUpdated: null, fresh: false,
      archivedCycles: 0, archivedTrades: 0, status: "Недостаточно данных", experimental,
    };
  }
  const initial = Number(account.initialBalance ?? 10000);
  const equity = Number(account.equity ?? initial);
  const netProfit = equity - initial;
  const trades: any[] = Array.isArray(account.tradeHistory) ? account.tradeHistory : [];
  const pnls = trades.map((t) => Number("netPnl" in t ? t.netPnl : t.realizedPnl ?? 0));
  const wins = pnls.filter((p) => p > 0);
  const losses = pnls.filter((p) => p <= 0);
  const gp = wins.reduce((s, p) => s + p, 0);
  const gl = Math.abs(losses.reduce((s, p) => s + p, 0));
  const pf = gl > 0 ? gp / gl : gp > 0 ? 99.9 : null;
  const lastUpdated = Number(account.lastUpdated ?? 0) || null;
  const fresh = lastUpdated !== null && now - lastUpdated < 25 * 60_000;
  const arch: any[] = Array.isArray(account.archive) ? account.archive : [];
  const archivedTrades = arch.reduce((s, c) => s + (Array.isArray(c.tradeHistory) ? c.tradeHistory.length : 0), 0);
  const firstTradeTs = trades.length
    ? Math.min(...trades.map((t) => Number(t.entryTimestamp ?? t.openedAt ?? now)))
    : null;
  const startedAt = Number(account.startedAt ?? firstTradeTs ?? 0) || null;
  const maxDd = Number(account.maxDrawdownPct ?? account.stats?.maxDrawdown ?? 0);

  return {
    id,
    name,
    side,
    equity: Number(equity.toFixed(2)),
    initialBalance: initial,
    netProfit: Number(netProfit.toFixed(2)),
    returnPct: Number(((netProfit / initial) * 100).toFixed(2)),
    realizedPnl: Number((account.realizedPnl ?? 0).toFixed(2)),
    unrealizedPnl: Number((account.unrealizedPnl ?? 0).toFixed(2)),
    maxDrawdownPct: Number.isFinite(maxDd) ? Number(maxDd.toFixed(2)) : null,
    closedTrades: trades.length,
    openPositions: Array.isArray(account.positions) ? account.positions.length : 0,
    winRatePct: trades.length ? Number(((wins.length / trades.length) * 100).toFixed(1)) : null,
    profitFactor: pf !== null ? Number(pf.toFixed(2)) : null,
    startedAt,
    lastUpdated,
    fresh,
    archivedCycles: arch.length,
    archivedTrades,
    status: overrideStatus ?? (fresh ? "ONLINE" : lastUpdated ? "DEGRADED" : "WAITING"),
    experimental,
  };
}

export async function GET() {
  const now = Date.now();
  const [modelD, breakout, cross20, shorts, aiPilot, tickers] = await Promise.all([
    PaperTradingService.getAccount().catch(() => null),
    BreakoutPaperService.getAccount().catch(() => null),
    readShadow().catch(() => null),
    readShorts().catch(() => null),
    getAiPilotAccount().catch(() => null),
    fetchBinanceBatchTickers(["BTCUSDT", "ETHUSDT", "SOLUSDT"]).catch(() => []),
  ]);

  const bots: BotComparisonRow[] = [
    summarizeLedger("cross20-long", "Cross20 LONG", "LONG", cross20, now),
    summarizeLedger("model-d-long", "Model D LONG", "LONG", modelD, now),
    summarizeLedger("breakout-long", "Breakout LONG", "LONG", breakout, now),
    summarizeLedger("cross20-short", "Cross20 SHORT", "SHORT", shorts?.cross, now),
    summarizeLedger("model-d-short", "Model D SHORT", "SHORT", shorts?.model, now),
    summarizeLedger("breakout-short", "Breakout SHORT", "SHORT", shorts?.breakout, now),
    summarizeLedger(
      "ai-pilot",
      "AI Pilot",
      "ADAPTIVE",
      aiPilot,
      now,
      aiPilot?.status,
      aiPilot?.challengerSummary?.championExperimental ?? true
    ),
  ];

  const validStarts = bots.map((b) => b.startedAt).filter((v): v is number => v !== null);
  const startSpreadDays = validStarts.length >= 2
    ? Number(((Math.max(...validStarts) - Math.min(...validStarts)) / 86_400_000).toFixed(1))
    : 0;

  const buyHold24h = tickers.map((t) => ({
    symbol: t.symbol,
    price: t.lastPrice,
    change24hPct: Number(t.priceChangePercent.toFixed(2)),
  }));

  return NextResponse.json(
    {
      success: true,
      generatedAt: now,
      bots,
      differentStartDatesWarning: startSpreadDays >= 1,
      startSpreadDays,
      buyHold24h,
      independentAccountsNotice:
        "Каждый бот ведёт независимый виртуальный счёт на 10 000 USDT. Балансы нельзя суммировать как единый инвестиционный портфель.",
    },
    { headers: NO_CACHE }
  );
}
