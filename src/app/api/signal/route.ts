import { NextRequest, NextResponse } from "next/server";
import { generateAIExplanation } from "@/core/ai/analyst";
import { getMarketCandles, getMarketContext } from "@/core/data/market-feed";
import { extractTechnicalIndicators } from "@/core/quant/indicators";
import { analyzeMarketStructure } from "@/core/quant/structure";
import { generateTradingSignal } from "@/core/signals/generator";
import { ApiErrorResponse } from "@/core/types";
import { rateLimitDistributed } from "@/core/http/rate-limit";

export const dynamic = "force-dynamic";

const SYMBOL_PATTERN = /^[A-Z0-9]{5,20}$/;

export async function GET(request: NextRequest) {
  const limited = await rateLimitDistributed(request, "signal", 60, 60_000);
  if (limited) return limited;

  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get("symbol") || "BTCUSDT").toUpperCase();

  if (!SYMBOL_PATTERN.test(symbol)) {
    const payload: ApiErrorResponse = {
      success: false,
      error: "Invalid symbol format",
      code: "INVALID_PARAMETER",
      timestamp: Date.now(),
    };
    return NextResponse.json(payload, { status: 400 });
  }

  try {
    const [candles1h, candles4h, context] = await Promise.all([
      getMarketCandles(symbol, "1h", 200),
      getMarketCandles(symbol, "4h", 100).catch(() => []),
      getMarketContext(symbol),
    ]);

    const indicators = extractTechnicalIndicators(candles1h);
    const structure = analyzeMarketStructure(candles1h, candles4h.length > 0 ? candles4h : undefined);
    const signal = generateTradingSignal(symbol, indicators, structure, context, {
      enableHtfGate: true,
    });

    // AI synthesis (grounded on deterministic facts)
    const explanation = await generateAIExplanation(signal);
    signal.aiExplanation = explanation;

    return NextResponse.json({
      success: true,
      signal,
      timestamp: Date.now(),
    });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : "Failed to generate signal";
    const isTimeout = message.toLowerCase().includes("timeout");
    console.error(`Error generating signal for ${symbol}:`, message);
    const errorPayload: ApiErrorResponse = {
      success: false,
      error: message || "Failed to generate signal",
      code: isTimeout ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE",
      timestamp: Date.now(),
    };

    return NextResponse.json(errorPayload, {
      status: isTimeout ? 504 : 502,
    });
  }
}
