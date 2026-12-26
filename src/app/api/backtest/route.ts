import { NextRequest, NextResponse } from "next/server";
import { runBacktest } from "@/core/backtest/engine";
import { getMarketCandles } from "@/core/data/market-feed";
import { Timeframe } from "@/core/types";
import { rateLimitDistributed } from "@/core/http/rate-limit";

export const dynamic = "force-dynamic";

const TIMEFRAMES: Timeframe[] = ["15m", "1h", "4h", "1d"];
const FILL_MODELS = ["PENETRATION", "CONSERVATIVE_TOUCH"] as const;
const TRAILING_STOP_TYPES = ["CHANDELIER_ATR", "BREAKEVEN_ONLY"] as const;
const SYMBOL_PATTERN = /^[A-Z0-9]{5,20}$/;

type FillModel = (typeof FILL_MODELS)[number];
type TrailingStopType = (typeof TRAILING_STOP_TYPES)[number];

function readNumber(
  value: unknown,
  fallback: number,
  min: number,
  max: number
): { value: number } | { error: string } {
  if (value === undefined || value === null || value === "") return { value: fallback };
  const parsed = typeof value === "number" ? value : parseFloat(String(value));
  if (!Number.isFinite(parsed)) return { error: "must be a finite number" };
  if (parsed < min || parsed > max) return { error: `must be between ${min} and ${max}` };
  return { value: parsed };
}

function invalid(error: string) {
  return NextResponse.json(
    { success: false, error, code: "INVALID_PAYLOAD", timestamp: Date.now() },
    { status: 400 }
  );
}

export async function POST(request: NextRequest) {
  const limited = await rateLimitDistributed(request, "backtest", 10, 60_000);
  if (limited) return limited;

  let body: Record<string, unknown>;
  try {
    body = await request.json();
  } catch {
    return invalid("Request body must be valid JSON");
  }

  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return invalid("Request body must be a JSON object");
  }

  const symbol = String(body.symbol ?? "BTCUSDT").toUpperCase();
  if (!SYMBOL_PATTERN.test(symbol)) {
    return invalid("symbol must match an exchange pair such as BTCUSDT");
  }

  const timeframe = String(body.timeframe ?? "1h");
  if (!TIMEFRAMES.includes(timeframe as Timeframe)) {
    return invalid(`timeframe must be one of: ${TIMEFRAMES.join(", ")}`);
  }

  const fillModel = String(body.fillModel ?? "PENETRATION") as FillModel;
  if (!FILL_MODELS.includes(fillModel)) {
    return invalid(`fillModel must be one of: ${FILL_MODELS.join(", ")}`);
  }

  const trailingStopType = String(body.trailingStopType ?? "CHANDELIER_ATR") as TrailingStopType;
  if (!TRAILING_STOP_TYPES.includes(trailingStopType)) {
    return invalid(`trailingStopType must be one of: ${TRAILING_STOP_TYPES.join(", ")}`);
  }

  const numericFields: Array<[string, unknown, number, number, number]> = [
    ["initialBalance", body.initialBalance, 10000, 100, 1_000_000_000],
    ["riskPerTrade", body.riskPerTrade, 1.5, 0.1, 100],
    ["adxThreshold", body.adxThreshold, 20, 0, 100],
    ["takerFeePercent", body.takerFeePercent, 0.05, 0, 5],
    ["slippagePercent", body.slippagePercent, 0.05, 0, 5],
    ["chandelierMultiplier", body.chandelierMultiplier, 2.5, 0.5, 10],
    ["normalRiskPercent", body.normalRiskPercent, 1.5, 0.1, 100],
    ["lowAdxRiskPercent", body.lowAdxRiskPercent, 0.75, 0.1, 100],
    ["adxRegimeThreshold", body.adxRegimeThreshold, 25, 0, 100],
  ];

  const parsed: Record<string, number> = {};
  for (const [name, raw, fallback, min, max] of numericFields) {
    const result = readNumber(raw, fallback, min, max);
    if ("error" in result) return invalid(`${name} ${result.error}`);
    parsed[name] = result.value;
  }

  const enableShorts = body.enableShorts !== undefined ? Boolean(body.enableShorts) : true;
  const enableAdxFilter = body.enableAdxFilter !== undefined ? Boolean(body.enableAdxFilter) : true;
  const enableLiquidityConfirmation =
    body.enableLiquidityConfirmation !== undefined ? Boolean(body.enableLiquidityConfirmation) : true;
  const enableHtfGate = body.enableHtfGate !== undefined ? Boolean(body.enableHtfGate) : true;
  const enableRegimeRisk = body.enableRegimeRisk !== undefined ? Boolean(body.enableRegimeRisk) : true;

  try {
    const [candles, candles4h] = await Promise.all([
      getMarketCandles(symbol, timeframe as Timeframe, 500),
      timeframe === "1h" ? getMarketCandles(symbol, "4h", 300).catch(() => []) : Promise.resolve([]),
    ]);

    const summary = runBacktest(symbol, timeframe as Timeframe, candles, {
      initialBalance: parsed.initialBalance,
      riskPerTradePercent: parsed.riskPerTrade,
      takerFeePercent: parsed.takerFeePercent,
      slippagePercent: parsed.slippagePercent,
      enableShorts,
      enableAdxFilter,
      adxThreshold: parsed.adxThreshold,
      enableLiquidityConfirmation,
      fillModel,
      enableHtfGate,
      candlesHTF: candles4h.length > 0 ? candles4h : undefined,
      trailingStopType,
      chandelierMultiplier: parsed.chandelierMultiplier,
      enableRegimeRisk,
      normalRiskPercent: parsed.normalRiskPercent,
      lowAdxRiskPercent: parsed.lowAdxRiskPercent,
      adxRegimeThreshold: parsed.adxRegimeThreshold,
    });

    return NextResponse.json({
      success: true,
      summary,
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to execute backtest";
    console.error("Backtest execution failed:", message);
    const isTimeout = message.toLowerCase().includes("timeout");
    return NextResponse.json(
      {
        success: false,
        error: isTimeout
          ? "Market data provider timed out"
          : "Backtest could not be completed with the current market data",
        code: isTimeout ? "UPSTREAM_TIMEOUT" : "INTERNAL_ERROR",
        timestamp: Date.now(),
      },
      { status: isTimeout ? 504 : 500 }
    );
  }
}
