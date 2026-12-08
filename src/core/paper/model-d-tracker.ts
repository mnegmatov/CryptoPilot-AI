import { Candle, MarketContextData, PaperPosition, TradingSignal } from "../types";
import { calculateATR, calculateEMA } from "../quant/indicators";
import { generateModelDSignalFrom4hCandles } from "../signals/generator";
import { PaperTradingWallet, getGlobalPaperWallet } from "./wallet";

export interface ModelDTelemetry {
  symbol: string;
  currentPrice: number;
  lastClosedClose: number;
  ema20: number;
  ema50: number;
  ema200: number;
  atr14: number;
  trend4h: "BULLISH" | "BEARISH" | "RANGING";
  isMacroBull: boolean;
  isMacroBear: boolean;
  isTrendBull: boolean;
  isTrendBear: boolean;
  swingTrailingLevelLong: number;
  swingTrailingLevelShort: number;
  lastClosedBarTime: number;
}

export interface ModelDAutoExecutionResult {
  symbol: string;
  signal: TradingSignal;
  telemetry: ModelDTelemetry;
  trailingUpdated: boolean;
  closedPositions: PaperPosition[];
  openedPosition?: PaperPosition;
  activePosition?: PaperPosition;
}

/**
 * Computes deterministic 4H Model D indicator telemetry from real 4H candles.
 * Strict zero-lookahead: trailing levels use strictly completed bars before the latest bar.
 */
export function computeModelDTelemetry(symbol: string, candles4h: Candle[]): ModelDTelemetry {
  if (candles4h.length < 51) {
    throw new Error("Insufficient 4H candles for Model D telemetry (minimum 51 required)");
  }

  // The final Binance kline is still forming. Strategy decisions must use only
  // completed bars; the live price is used exclusively for mark-to-market exits.
  const closedCandles = candles4h.slice(0, -1);
  const closes = closedCandles.map((c) => c.close);
  const ema20Arr = calculateEMA(closes, 20);
  const ema50Arr = calculateEMA(closes, 50);
  const ema200Arr = calculateEMA(closes, Math.min(200, closes.length - 1));
  const atrArr = calculateATR(closedCandles, 14);

  const lastIdx = closes.length - 1;
  const lastClosedClose = closes[lastIdx];
  const currentPrice = candles4h[candles4h.length - 1]?.close ?? lastClosedClose;
  const ema20 = ema20Arr[lastIdx] ?? lastClosedClose;
  const ema50 = ema50Arr[lastIdx] ?? lastClosedClose;
  const ema200 = ema200Arr[lastIdx] ?? lastClosedClose;
  const atr14 = atrArr[lastIdx] ?? (lastClosedClose * 0.02);

  const isMacroBull = lastClosedClose > ema200;
  const isMacroBear = lastClosedClose < ema200;
  const isTrendBull = ema20 > ema50;
  const isTrendBear = ema20 < ema50;

  let trend4h: "BULLISH" | "BEARISH" | "RANGING" = "RANGING";
  if (isMacroBull && isTrendBull) {
    trend4h = "BULLISH";
  } else if (isMacroBear && isTrendBear) {
    trend4h = "BEARISH";
  }

  // Most recent five completed bars (T-5 … T-1).
  const completedBars = closedCandles.slice(-5);
  const swingTrailingLevelLong = completedBars.length > 0
    ? Math.min(...completedBars.map((b) => b.low))
    : lastClosedClose - 2.5 * atr14;

  const swingTrailingLevelShort = completedBars.length > 0
    ? Math.max(...completedBars.map((b) => b.high))
    : lastClosedClose + 2.5 * atr14;

  return {
    symbol,
    currentPrice,
    lastClosedClose,
    ema20: Number(ema20.toFixed(2)),
    ema50: Number(ema50.toFixed(2)),
    ema200: Number(ema200.toFixed(2)),
    atr14: Number(atr14.toFixed(2)),
    trend4h,
    isMacroBull,
    isMacroBear,
    isTrendBull,
    isTrendBear,
    swingTrailingLevelLong: Number(swingTrailingLevelLong.toFixed(2)),
    swingTrailingLevelShort: Number(swingTrailingLevelShort.toFixed(2)),
    lastClosedBarTime: closedCandles[closedCandles.length - 1]?.timestamp ?? 0,
  };
}

/**
 * Synchronizes structural swing trailing stop updates across open Model D paper positions
 */
export function syncModelDTrailingStops(
  symbol: string,
  candles4h: Candle[],
  wallet?: PaperTradingWallet
) {
  const activeWallet = wallet ?? getGlobalPaperWallet();
  if (candles4h.length < 6) return [];
  // Use the five most recent completed 4H bars (excluding the active forming bar).
  const closedBars = candles4h.slice(0, -1).slice(-5).map((c) => ({ low: c.low, high: c.high }));
  return activeWallet.updateStructuralTrailingStop(symbol, closedBars);
}

/**
 * Complete automated Model D execution cycle:
 * Market Data → Signal → Trailing Ratchet → Live Price Exits → Auto-Entry → State
 */
export function processModelDAutoCycle(
  symbol: string,
  candles4h: Candle[],
  context: MarketContextData,
  autoTrade: boolean = true,
  wallet?: PaperTradingWallet
): ModelDAutoExecutionResult {
  const activeWallet = wallet ?? getGlobalPaperWallet();
  if (candles4h.length < 51) {
    throw new Error("Insufficient 4H candles for Model D auto cycle (minimum 51 required)");
  }

  // 1. Generate deterministic Model D signal
  const signal = generateModelDSignalFrom4hCandles(symbol, candles4h, context);

  // 2. Compute 4H telemetry
  const telemetry = computeModelDTelemetry(symbol, candles4h);

  // 3. Keep paper wallet trailing stops synchronized with the latest five closed 4H bars.
  const closedBars = candles4h.slice(0, -1).slice(-5).map((c) => ({ low: c.low, high: c.high }));
  const updatedTrailing = activeWallet.updateStructuralTrailingStop(symbol, closedBars);
  const trailingUpdated = updatedTrailing.length > 0;

  // 4. Update market prices with latest price and check for trailing stop / stop loss / TP exits
  const closedPositions = activeWallet.updateMarketPrices(symbol, telemetry.currentPrice, telemetry.atr14);

  // 5. If autoTrade is enabled and signal is BUY (Model D is LONG-ONLY official baseline),
  // check if a position is already OPEN for this symbol
  let openedPosition: PaperPosition | undefined;
  const currentPositions = activeWallet.getAccount().positions;
  const normSymbol = symbol.replace("/", "");
  const hasOpenPosition = currentPositions.some(
    (p) => p.asset.replace("/", "") === normSymbol && p.status === "OPEN"
  );

  if (autoTrade && signal.stance === "BUY" && !hasOpenPosition) {
    openedPosition = activeWallet.openPositionFromSignal(
      signal,
      1.0, // Fixed 1.0% institutional risk per Model D spec
      "MARKET",
      {
        trailingStopType: "STRUCTURAL_SWING",
        swingTrailingBars: 5,
      }
    );
  }

  const activePosition = activeWallet.getAccount().positions.find(
    (p) => p.asset.replace("/", "") === normSymbol && p.status === "OPEN"
  );

  return {
    symbol,
    signal,
    telemetry,
    trailingUpdated,
    closedPositions,
    openedPosition,
    activePosition,
  };
}
