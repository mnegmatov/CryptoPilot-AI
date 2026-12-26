import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { PaperTradingService } from "@/core/paper/service";
import { ApiErrorResponse, TradingSignal } from "@/core/types";
import { getRequestId, logInfo, logWarn } from "@/core/observability/logger";
import { isLockContentionError } from "@/core/storage/redis-lock";
import { rateLimitDistributed } from "@/core/http/rate-limit";
import { verifyAdminAuthorization } from "@/core/security/admin-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

const symbolSchema = z
  .string()
  .trim()
  .regex(/^[A-Za-z0-9/]{5,21}$/, "Invalid trading symbol");

const signalSchema = z
  .object({
    id: z.string().min(1).max(200),
    asset: symbolSchema,
    stance: z.enum(["BUY", "SHORT", "WAIT", "AVOID"]),
    type: z.enum(["LONG", "SHORT", "NONE"]),
    currentPrice: z.number().finite().positive(),
    stopLoss: z.number().finite().positive(),
    entryRange: z.object({
      min: z.number().finite().positive(),
      max: z.number().finite().positive(),
      ideal: z.number().finite().positive(),
    }),
    takeProfitTargets: z
      .array(
        z
          .object({
            level: z.number(),
            price: z.number().finite().positive(),
            percentage: z.number(),
            rewardRisk: z.number(),
            description: z.string(),
          })
          .passthrough()
      )
      .max(10)
      .default([]),
    recommendedRiskPercent: z.number().finite().positive().max(10).optional(),
    strategyVersion: z.enum(["V1", "V2", "V3", "MODEL_D"]).optional(),
  })
  .passthrough();

const openSchema = z.object({
  action: z.literal("OPEN"),
  signal: signalSchema,
  riskPercentage: z.number().finite().positive().max(10).optional(),
  orderType: z.enum(["MARKET", "LIMIT"]).optional(),
  trailingStopType: z.enum(["BREAKEVEN_ONLY", "CHANDELIER_ATR", "STRUCTURAL_SWING"]).optional(),
  chandelierMultiplier: z.number().finite().positive().max(20).optional(),
  swingTrailingBars: z.number().int().positive().max(50).optional(),
});

const closeSchema = z.object({
  action: z.literal("CLOSE"),
  positionId: z.string().min(1).max(200),
  currentPrice: z.number().finite().positive().optional(),
});

const updatePriceSchema = z.object({
  action: z.literal("UPDATE_PRICE"),
  symbol: symbolSchema,
  price: z.number().finite().positive(),
  atr: z.number().finite().positive().optional(),
});

const trailingSchema = z.object({
  action: z.literal("UPDATE_4H_TRAILING"),
  symbol: symbolSchema,
  closedCandles: z
    .array(
      z
        .object({
          low: z.number().finite().positive(),
          high: z.number().finite().positive(),
        })
        .refine((candle) => candle.low <= candle.high, "Candle low must not exceed high")
    )
    .max(20)
    .default([]),
});

const resetSchema = z.object({
  action: z.literal("RESET"),
  initialBalance: z.number().finite().min(100).max(1_000_000).optional(),
});

const requestSchema = z.discriminatedUnion("action", [
  openSchema,
  closeSchema,
  updatePriceSchema,
  trailingSchema,
  resetSchema,
]);

function invalidPayload(error: z.ZodError): NextResponse {
  const payload: ApiErrorResponse = {
    success: false,
    error: `Invalid paper trading request: ${error.issues
      .map((issue) => `${issue.path.join(".") || "body"}: ${issue.message}`)
      .join("; ")}`,
    code: "INVALID_PAYLOAD",
    timestamp: Date.now(),
  };
  return NextResponse.json(payload, { status: 400, headers: NO_CACHE_HEADERS });
}

export async function GET() {
  try {
    const account = await PaperTradingService.getAccount();
    return NextResponse.json(
      {
        success: true,
        account,
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (error: any) {
    return NextResponse.json(
      { success: false, error: error.message || "Failed to fetch paper trading account" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}

export async function POST(request: NextRequest) {
  const limited = await rateLimitDistributed(request, "paper", 30, 60_000);
  if (limited) return limited;

  const requestId = getRequestId(request);
  const startedAt = Date.now();

  const auth = verifyAdminAuthorization(request);
  if (!auth.authorized) {
    logWarn("paper.unauthorized", { requestId });
    const payload: ApiErrorResponse = {
      success: false,
      error: auth.reason || "Unauthorized: Admin secret required for state-changing bot operations",
      code: "UNAUTHORIZED",
      timestamp: Date.now(),
    };
    return NextResponse.json(payload, { status: 401, headers: NO_CACHE_HEADERS });
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    const payload: ApiErrorResponse = {
      success: false,
      error: "Request body must be valid JSON",
      code: "INVALID_PAYLOAD",
      timestamp: Date.now(),
    };
    return NextResponse.json(payload, { status: 400, headers: NO_CACHE_HEADERS });
  }

  const parsed = requestSchema.safeParse(body);
  if (!parsed.success) {
    return invalidPayload(parsed.error);
  }

  try {
    const action = parsed.data.action;

    if (action === "OPEN") {
      const { signal, riskPercentage, orderType, trailingStopType, chandelierMultiplier, swingTrailingBars } =
        parsed.data;
      const { position, account } = await PaperTradingService.openPosition(
        signal as unknown as TradingSignal,
        riskPercentage,
        orderType || "MARKET",
        { trailingStopType, chandelierMultiplier, swingTrailingBars }
      );
      logInfo("paper.position_opened", {
        requestId,
        asset: position.asset,
        strategyVersion: position.strategyVersion,
        riskPercentage,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json(
        { success: true, position, account },
        { headers: NO_CACHE_HEADERS }
      );
    }

    if (action === "CLOSE") {
      const { positionId, currentPrice } = parsed.data;
      const { position, account } = await PaperTradingService.closePosition(positionId, currentPrice);
      logInfo("paper.position_closed", {
        requestId,
        positionId,
        durationMs: Date.now() - startedAt,
      });
      return NextResponse.json(
        { success: true, position, account },
        { headers: NO_CACHE_HEADERS }
      );
    }

    if (action === "UPDATE_PRICE") {
      const { symbol, price, atr } = parsed.data;
      const { closed, account } = await PaperTradingService.updateMarketPrices(symbol, price, atr);
      return NextResponse.json(
        { success: true, closed, account },
        { headers: NO_CACHE_HEADERS }
      );
    }

    if (action === "UPDATE_4H_TRAILING") {
      const { symbol, closedCandles } = parsed.data;
      const { updated, account } = await PaperTradingService.updateStructuralTrailingStop(
        symbol,
        closedCandles
      );
      return NextResponse.json(
        { success: true, updated, account },
        { headers: NO_CACHE_HEADERS }
      );
    }

    const account = await PaperTradingService.resetAccount(parsed.data.initialBalance || 10000);
    logWarn("paper.account_reset", {
      requestId,
      initialBalance: parsed.data.initialBalance || 10000,
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      { success: true, account },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (error: any) {
    if (isLockContentionError(error)) {
      const payload: ApiErrorResponse = {
        success: false,
        error: "The paper account is busy. Please retry shortly.",
        code: "INTERNAL_ERROR",
        timestamp: Date.now(),
      };
      return NextResponse.json(payload, { status: 409, headers: NO_CACHE_HEADERS });
    }

    logWarn("paper.operation_failed", {
      requestId,
      error: error?.message || String(error),
      durationMs: Date.now() - startedAt,
    });
    return NextResponse.json(
      { success: false, error: error.message || "Failed paper trade operation" },
      { status: 500, headers: NO_CACHE_HEADERS }
    );
  }
}
