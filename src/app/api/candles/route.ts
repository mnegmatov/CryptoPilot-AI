import { NextRequest, NextResponse } from "next/server";
import { getMarketCandles } from "@/core/data/market-feed";
import { ApiErrorResponse, Timeframe } from "@/core/types";

export const dynamic = "force-dynamic";

const TIMEFRAMES: Timeframe[] = ["15m", "1h", "4h", "1d"];
const SYMBOL_PATTERN = /^[A-Z0-9]{5,20}$/;

export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const rawSymbol = (searchParams.get("symbol") || "BTCUSDT").toUpperCase();
  const rawTimeframe = searchParams.get("timeframe") || "1h";
  const parsedLimit = parseInt(searchParams.get("limit") || "150", 10);

  if (!SYMBOL_PATTERN.test(rawSymbol)) {
    const payload: ApiErrorResponse = {
      success: false,
      error: "Invalid symbol format",
      code: "INVALID_PARAMETER",
      timestamp: Date.now(),
    };
    return NextResponse.json(payload, { status: 400 });
  }

  if (!TIMEFRAMES.includes(rawTimeframe as Timeframe)) {
    const payload: ApiErrorResponse = {
      success: false,
      error: `Unsupported timeframe. Allowed: ${TIMEFRAMES.join(", ")}`,
      code: "INVALID_PARAMETER",
      timestamp: Date.now(),
    };
    return NextResponse.json(payload, { status: 400 });
  }

  const symbol = rawSymbol;
  const timeframe = rawTimeframe as Timeframe;
  const limit = Number.isFinite(parsedLimit)
    ? Math.min(Math.max(parsedLimit, 1), 1000)
    : 150;

  try {
    const candles = await getMarketCandles(symbol, timeframe, limit);
    return NextResponse.json({
      success: true,
      symbol,
      timeframe,
      candles,
      timestamp: Date.now(),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to fetch candles";
    const isTimeout = message.toLowerCase().includes("timeout");
    const errorPayload: ApiErrorResponse = {
      success: false,
      error: message || "Failed to fetch candles",
      code: isTimeout ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE",
      timestamp: Date.now(),
    };

    return NextResponse.json(errorPayload, {
      status: isTimeout ? 504 : 502,
    });
  }
}
