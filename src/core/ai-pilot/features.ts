import type { Candle } from "../types";
import { calculateADX, calculateATR, calculateBollingerBands, calculateEMA, calculateMACD, calculateRSI } from "../quant/indicators";
import type { AiPilotFeatures, MarketRegime } from "./types";

export const REGIME_LABELS_RU: Record<MarketRegime, string> = {
  STRONG_BULL: "Сильный рост",
  BULL: "Умеренный рост",
  SIDEWAYS: "Боковое движение",
  BEAR: "Умеренное падение",
  STRONG_BEAR: "Сильное падение",
  HIGH_VOLATILITY: "Повышенная волатильность",
  EXTREME_RISK: "Аномальный риск",
  UNKNOWN: "Недостаточно данных",
};

export interface ComputedBarContext {
  features: AiPilotFeatures;
  regime: MarketRegime;
  ema20: number;
  ema50: number;
  ema100: number;
  ema200: number;
  prevEma20: number;
  prevEma50: number;
  atr14: number;
  natr14: number;
  rsi14: number;
  adx14: number;
  plusDI: number;
  minusDI: number;
  bbUpper: number;
  bbMiddle: number;
  bbLower: number;
  bbWidth: number;
  prevBbWidthPctRank: number;
  hh20Prev: number;
  ll20Prev: number;
  hh10Prev: number;
  ll10Prev: number;
  volRatioInc: number;
  volRatioPrev: number;
  close: number;
  prevClose: number;
  open: number;
  high: number;
  low: number;
  timestamp: number;
}

function safeDiv(a: number, b: number, fallback = 0): number {
  return Number.isFinite(a) && Number.isFinite(b) && Math.abs(b) > 1e-12 ? a / b : fallback;
}

function pctRank(arr: number[], window: number, minPeriods: number): number {
  const valid = arr.slice(-window).filter((x) => Number.isFinite(x));
  if (valid.length < minPeriods) return 0.5;
  const cur = valid[valid.length - 1];
  const leq = valid.filter((x) => x <= cur).length;
  return leq / valid.length;
}

/**
 * Strictly causal feature computation on CLOSED 4H candles only.
 * Mirrors research/ai_pilot/indicators.py identically for Python/TS parity.
 */
export function computeAiPilotBarContext(
  closedCandles: Candle[],
  direction: "LONG" | "SHORT" = "LONG",
  btcClosedCandles?: Candle[]
): ComputedBarContext | null {
  if (closedCandles.length < 205) return null;

  const n = closedCandles.length;
  const i = n - 1;
  const closes = closedCandles.map((c) => c.close);
  const highs = closedCandles.map((c) => c.high);
  const lows = closedCandles.map((c) => c.low);
  const vols = closedCandles.map((c) => c.volume);

  const e20 = calculateEMA(closes, 20);
  const e50 = calculateEMA(closes, 50);
  const e100 = calculateEMA(closes, 100);
  const e200 = calculateEMA(closes, 200);
  const rsiArr = calculateRSI(closes, 14);
  const atrArr = calculateATR(closedCandles, 14);
  const adxObj = calculateADX(closedCandles, 14);
  const macdObj = calculateMACD(closes);
  const bb = calculateBollingerBands(closes, 20, 2);

  const c = closes[i];
  const pc = closes[i - 1];
  const o = closedCandles[i].open;
  const h = highs[i];
  const l = lows[i];
  const atr14 = atrArr[i];
  if (!Number.isFinite(e200[i]) || !Number.isFinite(atr14) || atr14 <= 0) return null;

  const natrSeries = atrArr.map((a, idx) => (closes[idx] > 0 && Number.isFinite(a) ? (a / closes[idx]) * 100 : NaN));
  const natr14 = natrSeries[i];
  const natrPctRank = pctRank(natrSeries, 180, 30);
  const bbWidthPctRank = pctRank(bb.bandwidth, 120, 20);
  const prevBbWidthPctRank = pctRank(bb.bandwidth.slice(0, i), 120, 20);

  const bu = bb.upper[i];
  const bm = bb.middle[i];
  const bl = bb.lower[i];
  const bbZ = bu - bm > 1e-12 ? (c - bm) / ((bu - bm) / 2) : 0;

  const prior20 = closedCandles.slice(i - 20, i);
  const hh20Prev = Math.max(...prior20.map((b) => b.high));
  const ll20Prev = Math.min(...prior20.map((b) => b.low));
  const prior10 = closedCandles.slice(i - 10, i);
  const hh10Prev = Math.max(...prior10.map((b) => b.high));
  const ll10Prev = Math.min(...prior10.map((b) => b.low));

  const win60Hi = Math.max(...highs.slice(Math.max(0, i - 59), i + 1));
  const win60Lo = Math.min(...lows.slice(Math.max(0, i - 59), i + 1));
  const rangePos60 = safeDiv(c - win60Lo, win60Hi - win60Lo, 0.5);

  const prev20Hi = Math.max(...highs.slice(Math.max(0, i - 39), Math.max(1, i - 19)));
  const prev20Lo = Math.min(...lows.slice(Math.max(0, i - 39), Math.max(1, i - 19)));
  const cur20Hi = Math.max(...highs.slice(i - 19, i + 1));
  const cur20Lo = Math.min(...lows.slice(i - 19, i + 1));
  const hhHlScore =
    (cur20Hi > prev20Hi ? 1 : 0) -
    (cur20Hi < prev20Hi ? 1 : 0) +
    (cur20Lo > prev20Lo ? 1 : 0) -
    (cur20Lo < prev20Lo ? 1 : 0);

  const volPrevSlice = vols.slice(i - 20, i);
  const volPrevAvg = volPrevSlice.reduce((s, v) => s + v, 0) / Math.max(1, volPrevSlice.length);
  const volRatioPrev = safeDiv(vols[i], volPrevAvg, 1);

  const volIncSlice = vols.slice(i - 19, i + 1);
  const volIncAvg = volIncSlice.reduce((s, v) => s + v, 0) / Math.max(1, volIncSlice.length);
  const volRatioInc = safeDiv(vols[i], volIncAvg, 1);

  // 48-bar rolling VWAP
  const vwSlice = closedCandles.slice(Math.max(0, i - 47), i + 1);
  let tpvSum = 0;
  let vSum = 0;
  for (const b of vwSlice) {
    tpvSum += ((b.high + b.low + b.close) / 3) * b.volume;
    vSum += b.volume;
  }
  const vwap48 = vSum > 0 ? tpvSum / vSum : c;
  const distVwap48 = safeDiv(c - vwap48, vwap48, 0);

  const ret1 = safeDiv(c - closes[i - 1], closes[i - 1], 0);
  const ret6 = safeDiv(c - closes[i - 6], closes[i - 6], 0);
  const ret18 = safeDiv(c - closes[i - 18], closes[i - 18], 0);

  // Log returns for realized volatility & BTC correlation
  const logRets: number[] = [];
  for (let k = Math.max(1, i - 60); k <= i; k++) {
    logRets.push(closes[k] > 0 && closes[k - 1] > 0 ? Math.log(closes[k] / closes[k - 1]) : 0);
  }
  const stdOf = (xs: number[]) => {
    if (xs.length < 2) return 0;
    const m = xs.reduce((s, x) => s + x, 0) / xs.length;
    const v = xs.reduce((s, x) => s + (x - m) ** 2, 0) / (xs.length - 1);
    return Math.sqrt(v);
  };
  const rvol18 = stdOf(logRets.slice(-18)) * Math.sqrt(6 * 365.25);
  const rvol60 = stdOf(logRets) * Math.sqrt(6 * 365.25);
  const rvolRatio = safeDiv(rvol18, rvol60, 1);

  const pk90 = Math.max(...closes.slice(Math.max(0, i - 89), i + 1));
  const dd90 = safeDiv(c - pk90, pk90, 0);

  let btcCorr60 = 1;
  let relStrength18 = 0;
  if (btcClosedCandles && btcClosedCandles.length >= 65) {
    const btcMap = new Map(btcClosedCandles.map((b) => [b.timestamp, b.close]));
    const xs: number[] = [];
    const ys: number[] = [];
    for (let k = Math.max(1, i - 60); k <= i; k++) {
      const bc = btcMap.get(closedCandles[k].timestamp);
      const bp = btcMap.get(closedCandles[k - 1].timestamp);
      if (bc && bp && bc > 0 && bp > 0 && closes[k] > 0 && closes[k - 1] > 0) {
        xs.push(Math.log(closes[k] / closes[k - 1]));
        ys.push(Math.log(bc / bp));
      }
    }
    if (xs.length >= 20) {
      const mx = xs.reduce((a, b) => a + b, 0) / xs.length;
      const my = ys.reduce((a, b) => a + b, 0) / ys.length;
      let num = 0;
      let dx = 0;
      let dy = 0;
      for (let m = 0; m < xs.length; m++) {
        num += (xs[m] - mx) * (ys[m] - my);
        dx += (xs[m] - mx) ** 2;
        dy += (ys[m] - my) ** 2;
      }
      btcCorr60 = dx > 0 && dy > 0 ? Math.max(-1, Math.min(1, num / Math.sqrt(dx * dy))) : 1;
    }
    const btcNow = btcMap.get(closedCandles[i].timestamp);
    const btc18 = btcMap.get(closedCandles[i - 18].timestamp);
    if (btcNow && btc18 && btc18 > 0) {
      relStrength18 = ret18 - (btcNow - btc18) / btc18;
    }
  }

  const adx14 = Number.isFinite(adxObj.adx[i]) ? adxObj.adx[i] : 20;
  const plusDI = Number.isFinite(adxObj.plusDI[i]) ? adxObj.plusDI[i] : 20;
  const minusDI = Number.isFinite(adxObj.minusDI[i]) ? adxObj.minusDI[i] : 20;
  const rsi14 = Number.isFinite(rsiArr[i]) ? rsiArr[i] : 50;
  const macdHist = Number.isFinite(macdObj.histogram[i]) ? safeDiv(macdObj.histogram[i], c, 0) * 100 : 0;
  const bodyRatio = safeDiv(Math.abs(c - o), Math.max(h - l, 1e-12), 0);

  const features: AiPilotFeatures = {
    dist_ema20: safeDiv(c - e20[i], e20[i], 0),
    dist_ema50: safeDiv(c - e50[i], e50[i], 0),
    dist_ema200: safeDiv(c - e200[i], e200[i], 0),
    ema20_slope5: safeDiv(e20[i] - e20[i - 5], e20[i], 0),
    ema50_slope5: safeDiv(e50[i] - e50[i - 5], e50[i], 0),
    ema200_slope5: safeDiv(e200[i] - e200[i - 5], e200[i], 0),
    ema20_50_spread: safeDiv(e20[i] - e50[i], e50[i], 0),
    ema50_200_spread: safeDiv(e50[i] - e200[i], e200[i], 0),
    natr14,
    natr_pct_rank: natrPctRank,
    rsi14,
    adx14,
    di_diff: plusDI - minusDI,
    macd_hist: macdHist,
    bb_width: Number.isFinite(bb.bandwidth[i]) ? bb.bandwidth[i] : 0,
    bb_width_pct_rank: bbWidthPctRank,
    bb_z: bbZ,
    range_pos60: rangePos60,
    hh_hl_score: hhHlScore,
    vol_ratio20_prev: volRatioPrev,
    dist_vwap48: distVwap48,
    ret_1: ret1,
    ret_6: ret6,
    ret_18: ret18,
    rvol_ratio: rvolRatio,
    dd_90: dd90,
    btc_corr_60: btcCorr60,
    rel_strength_18: relStrength18,
    body_ratio: bodyRatio,
    direction_num: direction === "LONG" ? 1 : -1,
  };

  // Deterministic 8-state Market Regime classifier (exact parity with Python indicators.py)
  let regime: MarketRegime = "UNKNOWN";
  if (natr14 > 10 || rvolRatio > 2.8 || Math.abs(ret6) > 0.22) {
    regime = "EXTREME_RISK";
  } else if (natrPctRank > 0.88 || rvolRatio > 1.8) {
    regime = "HIGH_VOLATILITY";
  } else {
    const bullStack = c > e200[i] && e20[i] > e50[i] && e50[i] > e200[i];
    const bearStack = c < e200[i] && e20[i] < e50[i] && e50[i] < e200[i];
    if (bullStack && adx14 >= 28) regime = "STRONG_BULL";
    else if ((c > e200[i] && e20[i] > e50[i]) || (bullStack && adx14 >= 18)) regime = "BULL";
    else if (bearStack && (adx14 >= 28 || dd90 < -0.25)) regime = "STRONG_BEAR";
    else if ((c < e200[i] && e20[i] < e50[i]) || (bearStack && adx14 >= 18)) regime = "BEAR";
    else regime = "SIDEWAYS";
  }

  return {
    features,
    regime,
    ema20: e20[i],
    ema50: e50[i],
    ema100: e100[i],
    ema200: e200[i],
    prevEma20: e20[i - 1],
    prevEma50: e50[i - 1],
    atr14,
    natr14,
    rsi14,
    adx14,
    plusDI,
    minusDI,
    bbUpper: bu,
    bbMiddle: bm,
    bbLower: bl,
    bbWidth: bb.bandwidth[i],
    prevBbWidthPctRank,
    hh20Prev,
    ll20Prev,
    hh10Prev,
    ll10Prev,
    volRatioInc,
    volRatioPrev,
    close: c,
    prevClose: pc,
    open: o,
    high: h,
    low: l,
    timestamp: closedCandles[i].timestamp,
  };
}
