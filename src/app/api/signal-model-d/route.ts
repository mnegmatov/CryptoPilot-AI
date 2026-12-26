import { NextRequest, NextResponse } from "next/server";
import { getMarketCandles, getMarketContext } from "@/core/data/market-feed";
import { PaperTradingService } from "@/core/paper/service";
import { ApiErrorResponse } from "@/core/types";
import { getRequestId, logError, logInfo, logWarn } from "@/core/observability/logger";
import { isLockContentionError } from "@/core/storage/redis-lock";
import { rateLimitDistributed } from "@/core/http/rate-limit";
import { verifyAdminAuthorization } from "@/core/security/admin-auth";

export const dynamic = "force-dynamic";
export const revalidate = 0;

const SYMBOL_PATTERN = /^[A-Z0-9]{5,20}$/;

const NO_CACHE_HEADERS = {
  "Cache-Control": "no-store, no-cache, must-revalidate, proxy-revalidate",
  Pragma: "no-cache",
  Expires: "0",
};

function buildModelDExplanation(signal: any, telemetry: any) {
  return {
    thesis: telemetry.trend4h === "BULLISH"
      ? `Model D 4H: Восходящая структура. Цена $${telemetry.currentPrice.toLocaleString()} выше EMA200 ($${telemetry.ema200.toLocaleString()}) и EMA20 > EMA50.`
      : telemetry.trend4h === "BEARISH"
      ? `Model D 4H: Нисходящая структура. Цена $${telemetry.currentPrice.toLocaleString()} ниже EMA200 ($${telemetry.ema200.toLocaleString()}) и EMA20 < EMA50.`
      : `Model D 4H: Рынок в боковике/консолидации относительно 4H EMA200/50/20. Ожидание направленного тренда.`,
    whySetupExists: signal.stance === "BUY"
      ? `Закрытая 4H свеча откатилась к EMA20 ($${telemetry.ema20.toLocaleString()}) и закрылась выше неё.`
      : signal.stance === "SHORT"
      ? `Закрытая 4H свеча откатилась вверх к EMA20 ($${telemetry.ema20.toLocaleString()}) и закрылась ниже неё.`
      : `Условия входа (откат и закрытие относительно EMA20) на последней закрытой 4H свече не сформированы.`,
    marketContextSummary: `4H EMA20: $${telemetry.ema20.toLocaleString()} | EMA50: $${telemetry.ema50.toLocaleString()} | EMA200: $${telemetry.ema200.toLocaleString()} | ATR14: $${telemetry.atr14.toLocaleString()} | Трейлинг Long: $${telemetry.swingTrailingLevelLong.toLocaleString()}`,
    invalidationDetail: signal.invalidationConditions.join(". "),
    executionPlan: `Исполнение по текущей рыночной цене после закрытия 4H свечи. Стоп: 2.5×ATR14 ($${signal.stopLoss.toLocaleString()}). Сопровождение: минимум последних 5 закрытых 4H свечей без фиксированного тейка.`,
  };
}

async function handleModelDSignal(request: NextRequest) {
  const limited = await rateLimitDistributed(request, "model-d", 40, 60_000);
  if (limited) return limited;

  const requestId = getRequestId(request);
  const startedAt = Date.now();
  const { searchParams } = new URL(request.url);
  const symbol = (searchParams.get("symbol") || "BTCUSDT").toUpperCase();
  const execute =
    searchParams.get("execute") === "true" || searchParams.get("autoTrade") === "true";

  if (!SYMBOL_PATTERN.test(symbol)) {
    const errorPayload: ApiErrorResponse = {
      success: false,
      error: "Invalid symbol format",
      code: "INVALID_PARAMETER",
      timestamp: Date.now(),
    };
    return NextResponse.json(errorPayload, { status: 400, headers: NO_CACHE_HEADERS });
  }

  if (execute) {
    const auth = verifyAdminAuthorization(request);
    if (!auth.authorized) {
      logWarn("model_d.manual_execution.unauthorized", { requestId, symbol });
      const errorPayload: ApiErrorResponse = {
        success: false,
        error: auth.reason || "Unauthorized: Admin secret required for state-changing bot operations",
        code: "UNAUTHORIZED",
        timestamp: Date.now(),
      };
      return NextResponse.json(errorPayload, { status: 401, headers: NO_CACHE_HEADERS });
    }

    if (request.method === "GET") {
      const errorPayload: ApiErrorResponse = {
        success: false,
        error: "Method Not Allowed: Use POST to execute a Model D cycle",
        code: "INVALID_PARAMETER",
        timestamp: Date.now(),
      };
      return NextResponse.json(errorPayload, {
        status: 405,
        headers: { ...NO_CACHE_HEADERS, Allow: "POST" },
      });
    }
  }

  try {
    const [candles4h, context] = await Promise.all([
      getMarketCandles(symbol, "4h", 220),
      getMarketContext(symbol),
    ]);

    if (candles4h.length < 51) {
      const errorPayload: ApiErrorResponse = {
        success: false,
        error: "Insufficient 4H candles from Binance (minimum 51 required)",
        code: "UPSTREAM_UNAVAILABLE",
        timestamp: Date.now(),
      };
      return NextResponse.json(errorPayload, { status: 502, headers: NO_CACHE_HEADERS });
    }

    if (execute) {
      const cycleResult = await PaperTradingService.executeModelDAutoCycle(
        symbol,
        candles4h,
        context,
        true
      );
      const {
        signal,
        telemetry,
        trailingUpdated,
        closedPositions,
        openedPosition,
        activePosition,
        skippedDuplicateCandle,
      } = cycleResult;

      signal.aiExplanation = buildModelDExplanation(signal, telemetry);

      logInfo("model_d.manual_execution", {
        requestId,
        symbol,
        stance: signal.stance,
        opened: Boolean(openedPosition),
        closed: closedPositions.length,
        trailingUpdated,
        durationMs: Date.now() - startedAt,
      });

      return NextResponse.json(
        {
          success: true,
          executed: true,
          signal,
          telemetry,
          autoExecution: {
            trailingUpdated,
            closedPositions,
            openedPosition,
            activePosition,
            skippedDuplicateCandle,
          },
          timestamp: Date.now(),
        },
        { headers: NO_CACHE_HEADERS }
      );
    }

    const preview = await PaperTradingService.previewModelDCycle(symbol, candles4h, context);
    preview.signal.aiExplanation = buildModelDExplanation(preview.signal, preview.telemetry);

    return NextResponse.json(
      {
        success: true,
        executed: false,
        signal: preview.signal,
        telemetry: preview.telemetry,
        autoExecution: {
          trailingUpdated: false,
          closedPositions: [],
          openedPosition: null,
          activePosition: preview.activePosition ?? null,
          skippedDuplicateCandle: false,
        },
        timestamp: Date.now(),
      },
      { headers: NO_CACHE_HEADERS }
    );
  } catch (error: any) {
    if (isLockContentionError(error)) {
      logWarn("model_d.manual_execution.locked", { requestId, symbol, durationMs: Date.now() - startedAt });
      const errorPayload: ApiErrorResponse = {
        success: false,
        error: "Another Model D execution cycle is currently running. Please retry shortly.",
        code: "INTERNAL_ERROR",
        timestamp: Date.now(),
      };
      return NextResponse.json(errorPayload, { status: 409, headers: NO_CACHE_HEADERS });
    }

    logError("model_d.manual_execution.failed", {
      requestId,
      symbol,
      error: error?.message || String(error),
      durationMs: Date.now() - startedAt,
    });

    const isTimeout = error.message?.toLowerCase().includes("timeout");
    const errorPayload: ApiErrorResponse = {
      success: false,
      error: error.message || "Failed to generate Model D signal",
      code: isTimeout ? "UPSTREAM_TIMEOUT" : "UPSTREAM_UNAVAILABLE",
      timestamp: Date.now(),
    };

    return NextResponse.json(errorPayload, {
      status: isTimeout ? 504 : 502,
      headers: NO_CACHE_HEADERS,
    });
  }
}

export async function GET(request: NextRequest) {
  return handleModelDSignal(request);
}

export async function POST(request: NextRequest) {
  return handleModelDSignal(request);
}
