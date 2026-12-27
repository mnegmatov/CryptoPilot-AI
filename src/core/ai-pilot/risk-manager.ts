import type { AiPilotAccount, AiPilotPosition, MarketRegime, TradeDirection } from "./types";
import type { ExternalRadarSnapshot } from "../external/types";

/**
 * Independent, non-overridable Risk Manager for AI Pilot.
 * The AI model can NEVER disable these limits or increase risk caps.
 */
export const AI_PILOT_RISK_LIMITS = {
  initialCapital: 10_000,
  baseRiskPct: 0.0025, // 0.25%
  maxRiskPct: 0.005, // 0.50%
  maxOpenRiskPct: 0.02, // 2.00%
  maxOpenPositions: 4,
  maxDailyLossPct: 0.015, // 1.50%
  maxWeeklyLossPct: 0.04, // 4.00%
  maxDrawdownPct: 0.10, // 10.0%
  maxNominalExposurePct: 1.0, // 100% — zero leverage
  feeRate: 0.0005, // 0.05% per side
  slippageRate: 0.0005, // 0.05% normal
  highVolSlippageRate: 0.0015, // 0.15% high vol
  halfSpread: 0.0002, // 0.02%
  minNotionalUsd: 10,
  postExitCooldownBars: 3, // 12h
  lossStreakLimit: 3,
  lossStreakPauseBars: 3, // 12h
  maxQuoteAgeMs: 25 * 60 * 1000,
  correlationBlockThreshold: 0.85,
  correlationSoftScaleThreshold: 0.75,
  correlationHardBlockThreshold: 0.90,
} as const;

export interface RiskCheckInput {
  account: AiPilotAccount;
  asset: string;
  direction: TradeDirection;
  entryPrice: number;
  stopDist: number;
  regime: MarketRegime;
  btcCorrelation: number;
  candleTimestamp: number;
  now: number;
  quoteTimestamp: number;
  isHighVolBar: boolean;
  externalRadar?: ExternalRadarSnapshot | null;
  maxOpenPairwiseCorr?: number | null;
  mostCorrelatedOpenAsset?: string | null;
}

export interface RiskCheckResult {
  allowed: boolean;
  reasonRu: string;
  qty: number;
  notional: number;
  riskDollar: number;
  riskPercent: number;
  entryFee: number;
  stopPrice: number;
  effectiveRiskScale: number;
}

const FOUR_HOURS_MS = 4 * 3_600_000;

export function roundQtyForPrice(qty: number, price: number): number {
  if (!Number.isFinite(qty) || qty <= 0) return 0;
  if (price >= 1000) return Math.floor(qty * 10000) / 10000;
  if (price >= 10) return Math.floor(qty * 1000) / 1000;
  if (price >= 1) return Math.floor(qty * 100) / 100;
  return Math.floor(qty * 10) / 10;
}

export function evaluateNewEntryRisk(input: RiskCheckInput): RiskCheckResult {
  const deny = (reasonRu: string): RiskCheckResult => ({
    allowed: false,
    reasonRu,
    qty: 0,
    notional: 0,
    riskDollar: 0,
    riskPercent: 0,
    entryFee: 0,
    stopPrice: 0,
    effectiveRiskScale: 0,
  });

  const {
    account, asset, direction, entryPrice, stopDist, regime, btcCorrelation,
    candleTimestamp, now, quoteTimestamp, isHighVolBar, externalRadar,
    maxOpenPairwiseCorr, mostCorrelatedOpenAsset,
  } = input;
  const L = AI_PILOT_RISK_LIMITS;

  if (account.emergencyStop) {
    return deny(`Активирован Emergency Stop: ${account.emergencyStopReason || "новые входы приостановлены"}`);
  }
  if (
    externalRadar &&
    externalRadar.riskLevel === "CRITICAL" &&
    externalRadar.blockNewEntries &&
    (externalRadar.blockedAssets.includes("ALL") || externalRadar.blockedAssets.includes(asset))
  ) {
    return deny(`Внешний радар (CRITICAL): ${externalRadar.summaryRu}`);
  }
  if (now - quoteTimestamp > L.maxQuoteAgeMs) {
    return deny("Устаревшие рыночные котировки (>25 мин) — вход заблокирован");
  }
  if (regime === "EXTREME_RISK") {
    return deny("Аномальная волатильность (EXTREME_RISK) — вход заблокирован");
  }
  if (regime === "UNKNOWN") {
    return deny("Недостаточно данных для определения режима рынка");
  }
  if (!Number.isFinite(entryPrice) || entryPrice <= 0 || !Number.isFinite(stopDist) || stopDist <= 0) {
    return deny("Некорректные уровни входа или стоп-лосса");
  }
  if (account.equity <= 0 || account.peakEquity <= 0) {
    return deny("Недостаточный виртуальный капитал");
  }
  if (account.equity <= account.peakEquity * (1 - L.maxDrawdownPct)) {
    return deny(`Достигнут лимит максимальной просадки ${(L.maxDrawdownPct * 100).toFixed(0)}%`);
  }
  if (now < account.streakPauseUntil) {
    return deny("Cooldown после серии убыточных сделок");
  }
  if (account.lastProcessedCandles[asset] !== undefined && account.lastProcessedCandles[asset] >= candleTimestamp) {
    return deny("Свеча уже обработана (защита от повторного входа)");
  }
  if (account.positions.some((p) => p.asset === asset)) {
    return deny(`Позиция по ${asset} уже открыта (усреднение и пирамидинг запрещены)`);
  }
  if (account.positions.length >= L.maxOpenPositions) {
    return deny(`Достигнут лимит открытых позиций (${L.maxOpenPositions})`);
  }

  const lastExit = account.lastExitTimestamps[asset] || 0;
  if (lastExit > 0 && now - lastExit < L.postExitCooldownBars * FOUR_HOURS_MS) {
    return deny(`Пауза после закрытия сделки по ${asset} (${L.postExitCooldownBars * 4} ч)`);
  }

  // Rolling daily & weekly realized loss limits
  const dayPnl = account.tradeHistory
    .filter((t) => t.exitTimestamp > now - 86_400_000 && t.exitTimestamp <= now)
    .reduce((s, t) => s + t.netPnl, 0);
  if (dayPnl < 0 && -dayPnl >= (account.equity - dayPnl) * L.maxDailyLossPct) {
    return deny(`Достигнут дневной лимит убытка (${(L.maxDailyLossPct * 100).toFixed(1)}%)`);
  }

  const weekPnl = account.tradeHistory
    .filter((t) => t.exitTimestamp > now - 7 * 86_400_000 && t.exitTimestamp <= now)
    .reduce((s, t) => s + t.netPnl, 0);
  if (weekPnl < 0 && -weekPnl >= (account.equity - weekPnl) * L.maxWeeklyLossPct) {
    return deny(`Достигнут недельный лимит убытка (${(L.maxWeeklyLossPct * 100).toFixed(1)}%)`);
  }

  // Correlation control: pairwise portfolio matrix hard-blocks >= 0.90 and scales down >= 0.75
  let corrScale = 1.0;
  let pairwiseScaled = false;
  const sameDirOpen = account.positions.filter((p) => p.direction === direction);
  if (sameDirOpen.length > 0) {
    if (
      typeof maxOpenPairwiseCorr === "number" &&
      Number.isFinite(maxOpenPairwiseCorr)
    ) {
      if (maxOpenPairwiseCorr >= L.correlationHardBlockThreshold) {
        return deny(
          `Высокая корреляция с открытой позицией ${mostCorrelatedOpenAsset ?? "портфеля"} (ρ=${maxOpenPairwiseCorr.toFixed(2)} ≥ ${L.correlationHardBlockThreshold.toFixed(2)}) — дублирующая ставка заблокирована`
        );
      }
      if (maxOpenPairwiseCorr >= L.correlationSoftScaleThreshold) {
        corrScale = 0.65;
        pairwiseScaled = true;
      }
    } else if (Math.abs(btcCorrelation) >= L.correlationBlockThreshold) {
      corrScale = 0.65;
    }
  }

  // Automatic drawdown de-risking (never increases risk after a loss!)
  const dd = Math.max(0, (account.peakEquity - account.equity) / account.peakEquity);
  let ddScale = 1.0;
  if (dd >= 0.06) ddScale = 0.5;
  else if (dd >= 0.03) ddScale = 0.75;

  // External news / macro / derivatives guard (halves risk on ELEVATED)
  const externalRiskScale = externalRadar?.riskLevel === "ELEVATED" ? 0.5 : 1.0;

  const targetRiskPct = Math.min(L.maxRiskPct, L.baseRiskPct * ddScale * corrScale * externalRiskScale);
  const openRisk = account.positions.reduce((s: number, p: AiPilotPosition) => s + p.riskDollar, 0);
  const maxAllowedRisk = account.equity * L.maxOpenRiskPct - openRisk;
  const riskBudget = Math.min(account.equity * targetRiskPct, maxAllowedRisk);
  if (riskBudget <= 0) {
    return deny(`Исчерпан лимит совокупного открытого риска (${(L.maxOpenRiskPct * 100).toFixed(1).replace(".", ",")}%)`);
  }

  // Reserve round-trip fees + adverse slippage in effective stop distance
  const slipRate = (isHighVolBar ? L.highVolSlippageRate : L.slippageRate) + L.halfSpread;
  const roundTripCostPerUnit = entryPrice * (2 * L.feeRate + slipRate);
  const effectiveStopDist = stopDist + roundTripCostPerUnit;

  // Enforce zero leverage (max 100% nominal exposure across entire account)
  const usedNotional = account.positions.reduce((s, p) => s + p.notional, 0);
  const freeExposure = Math.max(0, Math.min(account.cash, account.equity * L.maxNominalExposurePct - usedNotional));
  if (freeExposure < L.minNotionalUsd) {
    return deny("Недостаточно свободного капитала (лимит экспозиции 100%, без плеча)");
  }

  const rawQty = Math.min(riskBudget / effectiveStopDist, freeExposure / (entryPrice * (1 + L.feeRate)));
  const qty = roundQtyForPrice(rawQty, entryPrice);
  const notional = qty * entryPrice;
  if (qty <= 0 || notional < L.minNotionalUsd) {
    return deny("Расчётный объём позиции ниже минимального ордера ($10)");
  }

  const entryFee = notional * L.feeRate;
  if (account.cash < notional + entryFee) {
    return deny("Недостаточно свободных средств для резервирования номинала и комиссии");
  }

  const stopPrice = direction === "LONG" ? entryPrice - stopDist : entryPrice + stopDist;
  if (direction === "LONG" && stopPrice <= 0) {
    return deny("Некорректный стоп-лосс ≤ 0");
  }

  const actualRiskDollar = qty * effectiveStopDist;
  const actualRiskPercent = (actualRiskDollar / account.equity) * 100;

  return {
    allowed: true,
    reasonRu: externalRiskScale < 1
      ? `Риск снижен вдвое внешним радаром (ELEVATED) до ${actualRiskPercent.toFixed(2)}%`
      : ddScale < 1
        ? `Риск снижен до ${actualRiskPercent.toFixed(2)}% (автозащита при просадке ${(dd * 100).toFixed(1)}%)`
        : corrScale < 1
          ? pairwiseScaled
            ? `Риск снижен до ${actualRiskPercent.toFixed(2)}% (корреляция с ${mostCorrelatedOpenAsset ?? "портфелем"} ρ=${(maxOpenPairwiseCorr ?? 0).toFixed(2)})`
            : `Риск снижен до ${actualRiskPercent.toFixed(2)}% (корреляционный контроль к BTC)`
          : `Одобрено Risk Manager (риск ${actualRiskPercent.toFixed(2)}%)`,
    qty,
    notional,
    riskDollar: actualRiskDollar,
    riskPercent: actualRiskPercent,
    entryFee,
    stopPrice,
    effectiveRiskScale: ddScale * corrScale * externalRiskScale,
  };
}
