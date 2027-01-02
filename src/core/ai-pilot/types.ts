import type { TradeCycle } from "../paper/archive";
import type { ExternalRadarSnapshot } from "../external/types";

export type MarketRegime =
  | "STRONG_BULL"
  | "BULL"
  | "SIDEWAYS"
  | "BEAR"
  | "STRONG_BEAR"
  | "HIGH_VOLATILITY"
  | "EXTREME_RISK"
  | "UNKNOWN";

export type AiPilotRuntimeStatus =
  | "ONLINE"
  | "DEGRADED"
  | "OFFLINE"
  | "WAITING"
  | "RISK_PAUSED"
  | "MODEL_UNAVAILABLE";

export type AiPilotFilterMode = "ml_filter" | "ml_shadow_only";

export type TradeDirection = "LONG" | "SHORT";
export type DecisionAction = "LONG" | "SHORT" | "WAIT";

export interface AiPilotFeatures {
  dist_ema20: number;
  dist_ema50: number;
  dist_ema200: number;
  ema20_slope5: number;
  ema50_slope5: number;
  ema200_slope5: number;
  ema20_50_spread: number;
  ema50_200_spread: number;
  natr14: number;
  natr_pct_rank: number;
  rsi14: number;
  adx14: number;
  di_diff: number;
  macd_hist: number;
  bb_width: number;
  bb_width_pct_rank: number;
  bb_z: number;
  range_pos60: number;
  hh_hl_score: number;
  vol_ratio20_prev: number;
  dist_vwap48: number;
  ret_1: number;
  ret_6: number;
  ret_18: number;
  rvol_ratio: number;
  dd_90: number;
  btc_corr_60: number;
  rel_strength_18: number;
  body_ratio: number;
  direction_num: number;
  // Optional live external features consumed by challenger-v2 when present
  fng_score?: number;
  fng_chg_7d?: number;
  stablecoin_mcap_chg_7d?: number;
  stablecoin_mcap_chg_30d?: number;
  vix_level?: number;
  vix_chg_5d?: number;
  dxy_ret_5d?: number;
  dxy_ret_20d?: number;
  nasdaq_ret_5d?: number;
  nasdaq_ret_20d?: number;
  us10y_level?: number;
  us10y_chg_5d?: number;
  funding_rate_latest?: number;
  funding_rate_mean_7d?: number;
  funding_rate_zscore?: number;
}

export interface CompactTreeNode {
  leaf?: number;
  f?: number;
  thr?: number;
  l?: CompactTreeNode;
  r?: CompactTreeNode;
}

export interface ModelArtifact {
  version: string;
  kind: "logistic_regression" | "random_forest";
  trainedAt: string;
  gitCommit: string;
  trainPeriod?: string;
  valPeriod?: string;
  oosPeriod?: string;
  featureNames: string[];
  medians: number[];
  scalerMean: number[];
  scalerScale: number[];
  coefficients?: number[];
  intercept?: number;
  trees?: CompactTreeNode[];
  plattA: number;
  plattB: number;
  threshold: number;
  expectedWinR: number;
  expectedLossR: number;
  calibrated: boolean;
  experimental: boolean;
  metrics: Record<string, number | string>;
  calibrationCurve?: Array<{ predicted: number; observed: number }>;
  candidateStrategies?: string[];
  driftBaseline?: {
    means: number[];
    stds: number[];
    medians: number[];
  };
}

export interface InferenceResult {
  available: boolean;
  modelVersion: string;
  experimental: boolean;
  calibrated: boolean;
  rawScore: number;
  winProbability: number | null; // null if uncalibrated (never show fake win %)
  expectedProfitR: number;
  expectedLossR: number;
  netExpectedValueR: number;
  uncertainty: number;
  falseBreakoutRisk: number;
  regimeFit: number;
  approved: boolean;
  threshold: number;
  topFactors: Array<{ feature: string; labelRu: string; contribution: number }>;
  error?: string;
}

export interface AiPilotPosition {
  id: string;
  asset: string;
  direction: TradeDirection;
  strategy: string;
  entryTimestamp: number;
  entryBarTimestamp: number;
  entryPrice: number;
  currentPrice: number;
  stopPrice: number;
  stopActiveSince?: number;
  initialStopPrice: number;
  trailingStopPrice: number | null;
  exitMode: "swing5" | "swing20" | "channel10" | "atr_trail";
  atrMult: number;
  qty: number;
  notional: number;
  riskDollar: number;
  riskPercent: number;
  openFee: number;
  slippagePaid: number;
  fundingAccrued: number;
  lastFundingTimestamp: number;
  unrealizedPnl: number;
  unrealizedPnlPercent: number;
  highestSinceEntry: number;
  lowestSinceEntry: number;
  regimeAtEntry: MarketRegime;
  modelVersion: string;
  aiScore: number;
  aiCalibrated: boolean;
  entryReason: string;
}

export interface AiPilotClosedTrade {
  id: string;
  asset: string;
  direction: TradeDirection;
  strategy: string;
  entryTimestamp: number;
  exitTimestamp: number;
  entryPrice: number;
  exitPrice: number;
  stopPrice: number;
  qty: number;
  notional: number;
  riskDollar: number;
  grossPnl: number;
  fees: number;
  slippage: number;
  funding: number;
  netPnl: number;
  pnlPercent: number;
  rMultiple: number;
  exitReason: "STOP_LOSS" | "TRAILING_STOP" | "CHANNEL_EXIT" | "MANUAL_CLOSE";
  regimeAtEntry: MarketRegime;
  modelVersion: string;
  aiScore: number;
  entryReason: string;
  durationHours: number;
}

export interface AiPilotDecision {
  id: string;
  timestamp: number;
  candleTimestamp: number;
  asset: string;
  strategy: string;
  proposedDirection: TradeDirection;
  action: "TAKEN" | "REJECTED";
  regime: MarketRegime;
  aiScore: number | null;
  winProbability: number | null;
  calibrated: boolean;
  expectedValueR: number | null;
  riskPercentPlanned: number;
  reasonRu: string;
  factors: string[];
  modelVersion: string;
  challengerScore?: number | null;
  challengerWouldTake?: boolean;
  entryPriceRef: number;
  stopPriceRef: number;
  counterfactual?: {
    status: "PENDING" | "WIN" | "LOSS" | "FLAT";
    evaluatedAt?: number;
    exitPrice?: number;
    simulatedR?: number;
    simulatedNetPct?: number;
  };
}

export interface AiPilotAssetTelemetry {
  asset: string;
  price: number;
  direction: "UP" | "DOWN" | "SIDEWAYS";
  regime: MarketRegime;
  regimeLabelRu: string;
  volatilityNatrPct: number;
  volumeRatio: number;
  ema20: number;
  ema50: number;
  ema200: number;
  rsi14: number;
  adx14: number;
  atr14: number;
  selectedStrategy: string;
  action: DecisionAction;
  modelScore: number | null;
  winProbability: number | null;
  calibrated: boolean;
  reasonRu: string;
  nextConditionRu: string;
  distanceToLevelPct: number | null;
  humanSummaryRu: string;
  lastClosedBarTime: number;
  fundingRatePct?: number | null;
}

export interface AiPilotSnapshot {
  timestamp: number;
  equity: number;
  cash: number;
  unrealizedPnl: number;
  realizedPnl: number;
  drawdownPct: number;
  openPositions: number;
  dailyPnl: number;
}

export interface DriftMetrics {
  checkedAt: number;
  maxZScore: number;
  featureDriftStatus: "OK" | "WATCH" | "DRIFT";
  driftedFeatures: string[];
  regimeDistribution: Record<string, number>;
  recentWinRatePct: number | null;
  predictedAvgProbPct: number | null;
  calibrationGapPct: number | null;
}

export interface ChampionChallengerSummary {
  championVersion: string;
  challengerVersion: string;
  shadowObservations: number;
  agreementRatePct: number | null;
  championExperimental: boolean;
  challengerExperimental: boolean;
  rollbackHistory: Array<{ timestamp: number; fromVersion: string; toVersion: string; reason: string }>;
}

export interface AiPilotAccount {
  id: "ai-pilot";
  startedAt: number;
  initialBalance: number;
  cash: number;
  equity: number;
  peakEquity: number;
  unrealizedPnl: number;
  realizedPnl: number;
  feesPaid: number;
  slippagePaid: number;
  fundingPaid: number;
  maxDrawdownPct: number;
  currentDrawdownPct: number;
  positions: AiPilotPosition[];
  tradeHistory: AiPilotClosedTrade[];
  decisions: AiPilotDecision[];
  snapshots: AiPilotSnapshot[];
  telemetries: Record<string, AiPilotAssetTelemetry>;
  lastProcessedCandles: Record<string, number>;
  lastExitTimestamps: Record<string, number>;
  lossStreak: number;
  streakPauseUntil: number;
  emergencyStop: boolean;
  emergencyStopReason?: string;
  activeModelVersion: "champion-v1" | "challenger-v1" | "challenger-v2";
  filterMode?: AiPilotFilterMode;
  status: AiPilotRuntimeStatus;
  statusMessageRu: string;
  lastUpdated: number;
  lastSuccessfulCycleAt: number;
  missedCyclesEstimate: number;
  cycleCount: number;
  lastError?: string | null;
  drift?: DriftMetrics;
  externalRadar?: ExternalRadarSnapshot | null;
  challengerSummary: ChampionChallengerSummary;
  archive: TradeCycle[];
  version: number;
}
