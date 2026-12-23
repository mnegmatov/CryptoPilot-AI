import type { AiPilotFeatures, CompactTreeNode, InferenceResult, MarketRegime, ModelArtifact } from "./types";

const FEATURE_LABELS_RU: Record<string, string> = {
  dist_ema20: "Отклонение от EMA20",
  dist_ema50: "Отклонение от EMA50",
  dist_ema200: "Отклонение от EMA200",
  ema20_slope5: "Наклон EMA20",
  ema50_slope5: "Наклон EMA50",
  ema200_slope5: "Наклон EMA200",
  ema20_50_spread: "Спред EMA20/50",
  ema50_200_spread: "Спред EMA50/200",
  natr14: "Волатильность NATR14",
  natr_pct_rank: "Ранг волатильности",
  rsi14: "Индекс RSI14",
  adx14: "Сила тренда ADX14",
  di_diff: "Баланс +DI / −DI",
  macd_hist: "Гистограмма MACD",
  bb_width: "Ширина Боллинджера",
  bb_width_pct_rank: "Сжатие диапазона",
  bb_z: "Положение в полосах BB",
  range_pos60: "Позиция в диапазоне 60 свечей",
  hh_hl_score: "Структура HH/HL",
  vol_ratio20_prev: "Относительный объём",
  dist_vwap48: "Отклонение от VWAP",
  ret_1: "Доходность 4ч",
  ret_6: "Доходность 24ч",
  ret_18: "Доходность 3 дня",
  rvol_ratio: "Ускорение волатильности",
  dd_90: "Просадка за 15 дней",
  btc_corr_60: "Корреляция с BTC",
  rel_strength_18: "Относительная сила к BTC",
  body_ratio: "Доля тела свечи",
  direction_num: "Направление сделки",
};

function sigmoid(x: number): number {
  if (x >= 0) {
    const z = Math.exp(-Math.min(x, 60));
    return 1 / (1 + z);
  }
  const z = Math.exp(Math.max(x, -60));
  return z / (1 + z);
}

function evalTree(node: CompactTreeNode, x: number[]): number {
  if (node.leaf !== undefined) return node.leaf;
  if (node.f === undefined || node.thr === undefined || !node.l || !node.r) return 0.5;
  return x[node.f] <= node.thr ? evalTree(node.l, x) : evalTree(node.r, x);
}

export function validateArtifact(artifact: unknown): artifact is ModelArtifact {
  if (!artifact || typeof artifact !== "object") return false;
  const a = artifact as ModelArtifact;
  if (!a.version || !Array.isArray(a.featureNames) || a.featureNames.length === 0) return false;
  if (!Array.isArray(a.scalerMean) || !Array.isArray(a.scalerScale) || !Array.isArray(a.medians)) return false;
  if (a.scalerMean.length !== a.featureNames.length || a.scalerScale.length !== a.featureNames.length) return false;
  if (a.kind === "logistic_regression") {
    return Array.isArray(a.coefficients) && a.coefficients.length === a.featureNames.length && Number.isFinite(a.intercept);
  }
  if (a.kind === "random_forest") {
    return Array.isArray(a.trees) && a.trees.length > 0;
  }
  return false;
}

export function runModelInference(
  artifact: ModelArtifact | null | undefined,
  features: AiPilotFeatures,
  regime: MarketRegime,
  direction: "LONG" | "SHORT",
  estimatedRoundTripCostR = 0.08
): InferenceResult {
  if (!artifact || !validateArtifact(artifact)) {
    return {
      available: false,
      modelVersion: "unavailable",
      experimental: true,
      calibrated: false,
      rawScore: 0,
      winProbability: null,
      expectedProfitR: 0,
      expectedLossR: 0,
      netExpectedValueR: 0,
      uncertainty: 1,
      falseBreakoutRisk: 1,
      regimeFit: 0,
      approved: false,
      threshold: 1,
      topFactors: [],
      error: "Модель недоступна или не прошла проверку целостности",
    };
  }

  const featureRecord = features as unknown as Record<string, number>;
  const xScaled: number[] = [];
  const contributions: Array<{ feature: string; labelRu: string; contribution: number }> = [];

  for (let i = 0; i < artifact.featureNames.length; i++) {
    const name = artifact.featureNames[i];
    const raw = featureRecord[name];
    const val = Number.isFinite(raw) ? raw : artifact.medians[i] ?? 0;
    const scale = artifact.scalerScale[i] > 1e-9 ? artifact.scalerScale[i] : 1;
    const sc = (val - artifact.scalerMean[i]) / scale;
    xScaled.push(sc);
    if (artifact.kind === "logistic_regression" && artifact.coefficients) {
      contributions.push({
        feature: name,
        labelRu: FEATURE_LABELS_RU[name] ?? name,
        contribution: Number((sc * artifact.coefficients[i]).toFixed(4)),
      });
    }
  }

  let rawProb = 0.5;
  if (artifact.kind === "logistic_regression" && artifact.coefficients && artifact.intercept !== undefined) {
    let z = artifact.intercept;
    for (let i = 0; i < xScaled.length; i++) {
      z += xScaled[i] * artifact.coefficients[i];
    }
    rawProb = sigmoid(z);
  } else if (artifact.kind === "random_forest" && artifact.trees) {
    let sum = 0;
    for (const tree of artifact.trees) sum += evalTree(tree, xScaled);
    rawProb = sum / artifact.trees.length;
  }

  const clipped = Math.min(Math.max(rawProb, 1e-6), 1 - 1e-6);
  const logit = Math.log(clipped / (1 - clipped));
  const calProb = sigmoid(artifact.plattA * logit + artifact.plattB);

  const expWin = artifact.expectedWinR > 0 ? artifact.expectedWinR : 1.5;
  const expLoss = artifact.expectedLossR > 0 ? artifact.expectedLossR : 1.0;
  const netEV = calProb * expWin - (1 - calProb) * expLoss - estimatedRoundTripCostR;

  const uncertainty = Number((4 * calProb * (1 - calProb)).toFixed(3)); // 1.0 at p=0.5, 0.0 at extremes
  const falseBreakoutRisk = Number(Math.max(0, Math.min(1, 1 - calProb)).toFixed(3));
  const regimeFit =
    regime === "EXTREME_RISK" || regime === "UNKNOWN"
      ? 0
      : direction === "LONG"
        ? regime === "STRONG_BULL" ? 1.0 : regime === "BULL" ? 0.85 : regime === "SIDEWAYS" ? 0.45 : regime === "HIGH_VOLATILITY" ? 0.35 : 0.1
        : regime === "STRONG_BEAR" ? 1.0 : regime === "BEAR" ? 0.85 : regime === "SIDEWAYS" ? 0.45 : regime === "HIGH_VOLATILITY" ? 0.35 : 0.1;

  contributions.sort((a, b) => Math.abs(b.contribution) - Math.abs(a.contribution));

  return {
    available: true,
    modelVersion: artifact.version,
    experimental: artifact.experimental,
    calibrated: artifact.calibrated,
    rawScore: Number(rawProb.toFixed(6)),
    winProbability: artifact.calibrated ? Number(calProb.toFixed(6)) : null,
    expectedProfitR: Number(expWin.toFixed(3)),
    expectedLossR: Number(expLoss.toFixed(3)),
    netExpectedValueR: Number(netEV.toFixed(4)),
    uncertainty,
    falseBreakoutRisk,
    regimeFit,
    approved: calProb >= artifact.threshold && regime !== "EXTREME_RISK" && regime !== "UNKNOWN",
    threshold: artifact.threshold,
    topFactors: contributions.slice(0, 5),
  };
}
