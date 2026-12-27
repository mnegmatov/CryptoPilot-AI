import type { Candle } from "../types";
import type { AiPilotPosition, TradeDirection } from "./types";

/**
 * Computes strictly causal Pearson correlation of aligned log returns
 * between two closed 4H candle series over the last `lookback` returns.
 * Returns null if fewer than 20 overlapping bars exist or variance is zero.
 */
export function computePairwiseReturnCorrelation(
  barsA: Candle[],
  barsB: Candle[],
  lookback = 60
): number | null {
  if (!Array.isArray(barsA) || !Array.isArray(barsB) || barsA.length < 21 || barsB.length < 21) {
    return null;
  }

  const mapB = new Map<number, number>();
  for (const b of barsB) {
    if (Number.isFinite(b.timestamp) && Number.isFinite(b.close) && b.close > 0) {
      mapB.set(b.timestamp, b.close);
    }
  }

  const alignedA: number[] = [];
  const alignedB: number[] = [];
  for (const a of barsA) {
    if (!Number.isFinite(a.timestamp) || !Number.isFinite(a.close) || a.close <= 0) continue;
    const cb = mapB.get(a.timestamp);
    if (cb !== undefined) {
      alignedA.push(a.close);
      alignedB.push(cb);
    }
  }

  const maxLen = lookback + 1;
  const start = Math.max(0, alignedA.length - maxLen);
  const sA = alignedA.slice(start);
  const sB = alignedB.slice(start);
  if (sA.length < 20) return null;

  const retA: number[] = [];
  const retB: number[] = [];
  for (let i = 1; i < sA.length; i++) {
    retA.push(Math.log(sA[i] / sA[i - 1]));
    retB.push(Math.log(sB[i] / sB[i - 1]));
  }

  const n = retA.length;
  const meanA = retA.reduce((s, v) => s + v, 0) / n;
  const meanB = retB.reduce((s, v) => s + v, 0) / n;

  let cov = 0;
  let varA = 0;
  let varB = 0;
  for (let i = 0; i < n; i++) {
    const da = retA[i] - meanA;
    const db = retB[i] - meanB;
    cov += da * db;
    varA += da * da;
    varB += db * db;
  }

  const denom = Math.sqrt(varA * varB);
  if (!Number.isFinite(denom) || denom <= 1e-12) return null;
  const corr = cov / denom;
  return Number(Math.max(-1, Math.min(1, corr)).toFixed(3));
}

export interface PortfolioCorrelationSummary {
  maxSameDirCorr: number | null;
  mostCorrelatedAsset: string | null;
  pairs: Array<{ openAsset: string; corr: number }>;
}

/**
 * Evaluates pairwise return correlation between a candidate entry and all
 * currently open same-direction positions to prevent duplicating correlated altcoin beta.
 */
export function evaluatePortfolioCorrelation(
  candidateAsset: string,
  candidateDirection: TradeDirection,
  openPositions: AiPilotPosition[],
  closedFeeds: Record<string, Candle[]>,
  lookback = 60
): PortfolioCorrelationSummary {
  const candBars = closedFeeds[candidateAsset];
  if (!candBars || candBars.length < 21) {
    return { maxSameDirCorr: null, mostCorrelatedAsset: null, pairs: [] };
  }

  const sameDir = openPositions.filter(
    (p) => p.direction === candidateDirection && p.asset !== candidateAsset
  );

  const pairs: Array<{ openAsset: string; corr: number }> = [];
  let maxSameDirCorr: number | null = null;
  let mostCorrelatedAsset: string | null = null;

  for (const pos of sameDir) {
    const openBars = closedFeeds[pos.asset];
    if (!openBars) continue;
    const corr = computePairwiseReturnCorrelation(candBars, openBars, lookback);
    if (corr === null) continue;
    pairs.push({ openAsset: pos.asset, corr });
    if (maxSameDirCorr === null || corr > maxSameDirCorr) {
      maxSameDirCorr = corr;
      mostCorrelatedAsset = pos.asset;
    }
  }

  return { maxSameDirCorr, mostCorrelatedAsset, pairs };
}
