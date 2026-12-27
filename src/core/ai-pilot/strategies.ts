import type { ComputedBarContext } from "./features";
import type { MarketRegime, TradeDirection } from "./types";

export interface StrategyCandidate {
  strategy: "ModelD" | "Cross20" | "BreakoutV2" | "Vol_Compression_Breakout";
  direction: TradeDirection;
  stopDist: number;
  exitMode: "swing5" | "swing20" | "channel10" | "atr_trail";
  atrMult: number;
  reasonRu: string;
}

export function fmtAdaptivePrice(price: number): string {
  if (!Number.isFinite(price)) return "—";
  if (price >= 100) return price.toLocaleString("ru-RU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (price >= 1) return price.toLocaleString("ru-RU", { minimumFractionDigits: 3, maximumFractionDigits: 4 });
  return price.toLocaleString("ru-RU", { minimumFractionDigits: 4, maximumFractionDigits: 6 });
}

export function selectRegimeAllowed(
  direction: TradeDirection,
  regime: MarketRegime,
  strategy?: StrategyCandidate["strategy"]
): boolean {
  if (regime === "EXTREME_RISK" || regime === "UNKNOWN") return false;
  if (
    (strategy === "BreakoutV2" || strategy === "Vol_Compression_Breakout") &&
    regime === "SIDEWAYS"
  ) {
    return true;
  }
  if (direction === "LONG") return regime === "STRONG_BULL" || regime === "BULL" || regime === "HIGH_VOLATILITY";
  return regime === "STRONG_BEAR" || regime === "BEAR" || regime === "HIGH_VOLATILITY";
}

/**
 * Generates deterministic candidate signals from closed 4H bar context.
 * Never looks ahead; returns all triggered candidates sorted by strategy priority.
 */
export function generateCandidates(ctx: ComputedBarContext): StrategyCandidate[] {
  const cands: StrategyCandidate[] = [];
  const { close: c, low: l, high: h, ema20: e20, prevEma20: pe20, ema50: e50, prevEma50: pe50, ema200: e200, atr14: atr, hh20Prev, ll20Prev, volRatioInc, volRatioPrev, prevBbWidthPctRank, bbUpper, bbLower } = ctx;

  // 1. Model D — 4H trend pullback to EMA20
  if (c > e200 && e20 > e50 && l <= e20 && c > e20) {
    cands.push({
      strategy: "ModelD",
      direction: "LONG",
      stopDist: Math.min(2.5 * atr, c * 0.06),
      exitMode: "swing5",
      atrMult: 2.5,
      reasonRu: `Model D: восходящий 4H-тренд, откат к EMA20 (${fmtAdaptivePrice(e20)}) и закрытие выше неё`,
    });
  } else if (c < e200 && e20 < e50 && h >= e20 && c < e20) {
    cands.push({
      strategy: "ModelD",
      direction: "SHORT",
      stopDist: Math.min(2.5 * atr, c * 0.06),
      exitMode: "swing5",
      atrMult: 2.5,
      reasonRu: `Model D: нисходящий 4H-тренд, откат вверх к EMA20 (${fmtAdaptivePrice(e20)}) и закрытие ниже неё`,
    });
  }

  // 2. Cross20 — EMA20/EMA50 crossover
  if (pe20 <= pe50 && e20 > e50) {
    cands.push({
      strategy: "Cross20",
      direction: "LONG",
      stopDist: Math.min(2.5 * atr, c * 0.06),
      exitMode: "swing20",
      atrMult: 2.5,
      reasonRu: `Cross20: пересечение EMA20 (${fmtAdaptivePrice(e20)}) выше EMA50 (${fmtAdaptivePrice(e50)})`,
    });
  } else if (pe20 >= pe50 && e20 < e50) {
    cands.push({
      strategy: "Cross20",
      direction: "SHORT",
      stopDist: Math.min(2.5 * atr, c * 0.06),
      exitMode: "swing20",
      atrMult: 2.5,
      reasonRu: `Cross20: пересечение EMA20 (${fmtAdaptivePrice(e20)}) ниже EMA50 (${fmtAdaptivePrice(e50)})`,
    });
  }

  // 3. Breakout V2 — 20-bar Donchian channel breakout + volume >= 1.2x
  if (volRatioInc >= 1.2) {
    if (h > hh20Prev && c > hh20Prev) {
      cands.push({
        strategy: "BreakoutV2",
        direction: "LONG",
        stopDist: 2.0 * atr,
        exitMode: "channel10",
        atrMult: 2.0,
        reasonRu: `Breakout V2: пробой 20-свечного максимума ${fmtAdaptivePrice(hh20Prev)} при объёме ${volRatioInc.toFixed(2)}×`,
      });
    } else if (l < ll20Prev && c < ll20Prev) {
      cands.push({
        strategy: "BreakoutV2",
        direction: "SHORT",
        stopDist: 2.0 * atr,
        exitMode: "channel10",
        atrMult: 2.0,
        reasonRu: `Breakout V2: пробой 20-свечного минимума ${fmtAdaptivePrice(ll20Prev)} при объёме ${volRatioInc.toFixed(2)}×`,
      });
    }
  }

  // 4. Vol_Compression_Breakout — Bollinger Band squeeze breakout + volume >= 1.2x
  if (Number.isFinite(prevBbWidthPctRank) && prevBbWidthPctRank < 0.25 && volRatioPrev >= 1.2) {
    if (c > bbUpper) {
      cands.push({
        strategy: "Vol_Compression_Breakout",
        direction: "LONG",
        stopDist: 2.0 * atr,
        exitMode: "atr_trail",
        atrMult: 2.8,
        reasonRu: `Vol Compression Breakout: выход из сжатия BB (${(prevBbWidthPctRank * 100).toFixed(0)}%-й перцентиль) вверх выше ${fmtAdaptivePrice(bbUpper)} при объёме ${volRatioPrev.toFixed(2)}×`,
      });
    } else if (c < bbLower) {
      cands.push({
        strategy: "Vol_Compression_Breakout",
        direction: "SHORT",
        stopDist: 2.0 * atr,
        exitMode: "atr_trail",
        atrMult: 2.8,
        reasonRu: `Vol Compression Breakout: выход из сжатия BB (${(prevBbWidthPctRank * 100).toFixed(0)}%-й перцентиль) вниз ниже ${fmtAdaptivePrice(bbLower)} при объёме ${volRatioPrev.toFixed(2)}×`,
      });
    }
  }

  return cands;
}

/**
 * Computes human-readable "next condition" and distance (%) when waiting.
 */
export function describeWaitCondition(ctx: ComputedBarContext): {
  strategy: string;
  nextConditionRu: string;
  distancePct: number | null;
} {
  const { close: c, ema20, ema50, ema200, hh20Prev, ll20Prev, regime } = ctx;
  if (regime === "EXTREME_RISK") {
    return {
      strategy: "Ожидание",
      nextConditionRu: "Аномальная волатильность — новые входы временно заблокированы Risk Manager.",
      distancePct: null,
    };
  }
  if (c > ema200 && ema20 > ema50) {
    const dist = Math.abs((c - ema20) / c) * 100;
    return {
      strategy: "Model D",
      nextConditionRu:
        c > ema20
          ? `Ожидание отката к 4H EMA20 (${fmtAdaptivePrice(ema20)}) и закрытия выше неё`
          : `Цена ниже EMA20 (${fmtAdaptivePrice(ema20)}), ждём уверенного возврата вверх`,
      distancePct: Number(dist.toFixed(2)),
    };
  }
  if (c < ema200 && ema20 < ema50) {
    const dist = Math.abs((ema20 - c) / c) * 100;
    return {
      strategy: "Model D SHORT",
      nextConditionRu:
        c < ema20
          ? `Ожидание отката вверх к 4H EMA20 (${fmtAdaptivePrice(ema20)}) и закрытия ниже неё`
          : `Цена выше EMA20 (${fmtAdaptivePrice(ema20)}), ждём разворота вниз`,
      distancePct: Number(dist.toFixed(2)),
    };
  }
  const distHigh = Math.abs((hh20Prev - c) / c) * 100;
  const distLow = Math.abs((c - ll20Prev) / c) * 100;
  return {
    strategy: "Breakout V2",
    nextConditionRu: `Боковик: ждём пробоя ${fmtAdaptivePrice(hh20Prev)} (вверх) или ${fmtAdaptivePrice(ll20Prev)} (вниз) с объёмом ≥1,2×`,
    distancePct: Number(Math.min(distHigh, distLow).toFixed(2)),
  };
}
