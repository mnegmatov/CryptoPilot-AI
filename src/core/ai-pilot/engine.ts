import fs from "fs";
import path from "path";
import type { Candle } from "../types";
import type { ExternalRadarSnapshot } from "../external/types";
import { compactEquityHistory } from "../paper/equity-history";
import { BOT_UNIVERSE } from "../paper/universe";
import { computeAiPilotBarContext, REGIME_LABELS_RU } from "./features";
import { evaluatePortfolioCorrelation } from "./correlation";
import { runModelInference, validateArtifact } from "./inference";
import { computeDriftMetrics } from "./monitoring";
import { AI_PILOT_RISK_LIMITS, evaluateNewEntryRisk } from "./risk-manager";
import { getAiPilotAccount, mutateAiPilotAccount } from "./storage";
import { describeWaitCondition, fmtAdaptivePrice, generateCandidates, selectRegimeAllowed } from "./strategies";
import type {
  AiPilotAccount,
  AiPilotAssetTelemetry,
  AiPilotClosedTrade,
  AiPilotDecision,
  AiPilotPosition,
  AiPilotRuntimeStatus,
  ModelArtifact,
} from "./types";

export const AI_PILOT_UNIVERSE = BOT_UNIVERSE;
const FOUR_HOURS_MS = 4 * 3_600_000;
const EIGHT_HOURS_MS = 8 * 3_600_000;
const FIFTEEN_MINUTES_MS = 15 * 60_000;
const TEN_MINUTES_MS = 10 * 60_000;

function readModelFile(fileName: string): ModelArtifact | null {
  try {
    const p = path.join(process.cwd(), "src", "core", "ai-pilot", "models", fileName);
    if (!fs.existsSync(p)) return null;
    const raw = JSON.parse(fs.readFileSync(p, "utf-8"));
    return validateArtifact(raw) ? raw : null;
  } catch {
    return null;
  }
}

export function loadModels(activeVersion: "champion-v1" | "challenger-v1" | "challenger-v2" = "champion-v1"): {
  active: ModelArtifact | null;
  shadow: ModelArtifact | null;
  champion: ModelArtifact | null;
  challenger: ModelArtifact | null;
  challengerV2: ModelArtifact | null;
} {
  const champion = readModelFile("champion-v1.json");
  const challenger = readModelFile("challenger-v1.json");
  const challengerV2 = readModelFile("challenger-v2.json");
  const active =
    activeVersion === "challenger-v2"
      ? challengerV2 ?? champion
      : activeVersion === "challenger-v1"
        ? challenger
        : champion;
  const shadow =
    activeVersion === "champion-v1"
      ? challengerV2 ?? challenger
      : challenger;
  return {
    active,
    shadow,
    champion,
    challenger,
    challengerV2,
  };
}

function nextCheckMinutes(now: number): number {
  const secs = 600 - (Math.floor(now / 1000) % 600);
  return Math.max(1, Math.ceil(secs / 60));
}

function recomputeAccountTotals(account: AiPilotAccount, now: number) {
  let unrealized = 0;
  let reservedNotional = 0;
  for (const p of account.positions) {
    unrealized += p.unrealizedPnl - p.fundingAccrued;
    reservedNotional += p.notional;
  }
  account.unrealizedPnl = Number(unrealized.toFixed(2));
  account.equity = Number((account.cash + reservedNotional + unrealized).toFixed(2));
  const closedRealized = account.tradeHistory.reduce((s, t) => s + t.netPnl, 0);
  account.realizedPnl = Number(closedRealized.toFixed(2));
  if (account.equity > account.peakEquity) account.peakEquity = account.equity;
  account.currentDrawdownPct = account.peakEquity > 0
    ? Number((((account.peakEquity - account.equity) / account.peakEquity) * 100).toFixed(2))
    : 0;
  account.maxDrawdownPct = Math.max(account.maxDrawdownPct, account.currentDrawdownPct);

  const dayPnl = account.tradeHistory
    .filter((t) => t.exitTimestamp > now - 86_400_000)
    .reduce((s, t) => s + t.netPnl, 0);

  account.snapshots.push({
    timestamp: now,
    equity: account.equity,
    cash: Number(account.cash.toFixed(2)),
    unrealizedPnl: account.unrealizedPnl,
    realizedPnl: account.realizedPnl,
    drawdownPct: account.currentDrawdownPct,
    openPositions: account.positions.length,
    dailyPnl: Number(dayPnl.toFixed(2)),
  });
  account.snapshots = compactEquityHistory(account.snapshots, (p) => p.timestamp, (p) => p.equity, now);
}

function closePosition(
  account: AiPilotAccount,
  pos: AiPilotPosition,
  rawExitPrice: number,
  exitTs: number,
  reason: AiPilotClosedTrade["exitReason"],
  isHighVol: boolean
): AiPilotClosedTrade {
  const L = AI_PILOT_RISK_LIMITS;
  const slipRate = (isHighVol ? L.highVolSlippageRate : L.slippageRate) + L.halfSpread;
  const exitPrice = pos.direction === "LONG" ? rawExitPrice * (1 - slipRate) : rawExitPrice * (1 + slipRate);
  const exitSlippage = Math.abs(exitPrice - rawExitPrice) * pos.qty;
  const exitFee = exitPrice * pos.qty * L.feeRate;
  const grossPnl = pos.direction === "LONG"
    ? (exitPrice - pos.entryPrice) * pos.qty
    : (pos.entryPrice - exitPrice) * pos.qty;
  const totalFees = pos.openFee + exitFee;
  const netPnl = grossPnl - totalFees - pos.fundingAccrued;
  const rMultiple = pos.riskDollar > 0 ? netPnl / pos.riskDollar : 0;

  account.cash += pos.notional + grossPnl - exitFee - pos.fundingAccrued;
  account.feesPaid += exitFee;
  account.slippagePaid += exitSlippage;
  account.fundingPaid += pos.fundingAccrued;
  account.lastExitTimestamps[pos.asset] = exitTs;

  if (netPnl < 0) {
    account.lossStreak += 1;
    if (account.lossStreak >= L.lossStreakLimit) {
      account.streakPauseUntil = exitTs + L.lossStreakPauseBars * FOUR_HOURS_MS;
      account.lossStreak = 0;
    }
  } else {
    account.lossStreak = 0;
  }

  const closed: AiPilotClosedTrade = {
    id: `aip_${pos.asset}_${pos.entryTimestamp}`,
    asset: pos.asset,
    direction: pos.direction,
    strategy: pos.strategy,
    entryTimestamp: pos.entryTimestamp,
    exitTimestamp: exitTs,
    entryPrice: pos.entryPrice,
    exitPrice,
    stopPrice: pos.stopPrice,
    qty: pos.qty,
    notional: pos.notional,
    riskDollar: pos.riskDollar,
    grossPnl: Number(grossPnl.toFixed(2)),
    fees: Number(totalFees.toFixed(2)),
    slippage: Number((pos.slippagePaid + exitSlippage).toFixed(2)),
    funding: Number(pos.fundingAccrued.toFixed(4)),
    netPnl: Number(netPnl.toFixed(2)),
    pnlPercent: Number(((netPnl / pos.notional) * 100).toFixed(2)),
    rMultiple: Number(rMultiple.toFixed(2)),
    exitReason: reason,
    regimeAtEntry: pos.regimeAtEntry,
    modelVersion: pos.modelVersion,
    aiScore: pos.aiScore,
    entryReason: pos.entryReason,
    durationHours: Number(Math.max(0.05, (exitTs - pos.entryTimestamp) / 3_600_000).toFixed(2)),
  };

  account.tradeHistory.unshift(closed);
  account.positions = account.positions.filter((p) => p.id !== pos.id);
  return closed;
}

function updateCounterfactuals(account: AiPilotAccount, feeds: Record<string, Candle[]>, now: number) {
  for (const dec of account.decisions) {
    if (dec.action !== "REJECTED" || dec.counterfactual?.status !== "PENDING") continue;
    const bars = feeds[dec.asset];
    if (!bars || bars.length < 2) continue;
    const ageHours = (now - dec.timestamp) / 3_600_000;
    const stopDist = Math.abs(dec.entryPriceRef - dec.stopPriceRef);
    if (stopDist <= 0) continue;

    const after = bars.filter((b) => b.timestamp >= dec.timestamp);
    for (const b of after) {
      if (dec.proposedDirection === "LONG" && b.low <= dec.stopPriceRef) {
        dec.counterfactual = { status: "LOSS", evaluatedAt: now, exitPrice: dec.stopPriceRef, simulatedR: -1.0, simulatedNetPct: Number(((-stopDist / dec.entryPriceRef) * 100).toFixed(2)) };
        break;
      }
      if (dec.proposedDirection === "SHORT" && b.high >= dec.stopPriceRef) {
        dec.counterfactual = { status: "LOSS", evaluatedAt: now, exitPrice: dec.stopPriceRef, simulatedR: -1.0, simulatedNetPct: Number(((-stopDist / dec.entryPriceRef) * 100).toFixed(2)) };
        break;
      }
    }
    if (dec.counterfactual.status === "PENDING" && ageHours >= 48) {
      const last = bars[bars.length - 1].close;
      const diff = dec.proposedDirection === "LONG" ? last - dec.entryPriceRef : dec.entryPriceRef - last;
      const r = diff / stopDist;
      const netR = r - 0.08;
      dec.counterfactual = {
        status: netR > 0.05 ? "WIN" : netR < -0.05 ? "LOSS" : "FLAT",
        evaluatedAt: now,
        exitPrice: last,
        simulatedR: Number(netR.toFixed(2)),
        simulatedNetPct: Number(((diff / dec.entryPriceRef - 0.0015) * 100).toFixed(2)),
      };
    }
  }
}

export interface RunAiPilotOptions {
  feeds: Record<string, Candle[]>;
  fundingRates?: Record<string, number | null>;
  intrabarFeeds15m?: Record<string, Candle[]>;
  externalRadar?: ExternalRadarSnapshot | null;
  now?: number;
  overrideModel?: ModelArtifact | null; // Used for MODEL_UNAVAILABLE testing
  isolatedAccount?: AiPilotAccount;
}

/**
 * Pure core cycle execution (can run in-memory on isolated account for tests or persisted via Redis).
 */
export function runAiPilotCycleInMemory(account: AiPilotAccount, opts: RunAiPilotOptions): {
  opened: AiPilotPosition[];
  closed: AiPilotClosedTrade[];
  decisionsThisCycle: AiPilotDecision[];
  status: AiPilotRuntimeStatus;
} {
  const now = opts.now ?? Date.now();
  const opened: AiPilotPosition[] = [];
  const closed: AiPilotClosedTrade[] = [];
  const decisionsThisCycle: AiPilotDecision[] = [];

  if (opts.externalRadar) {
    account.externalRadar = opts.externalRadar;
  }

  const models = opts.overrideModel !== undefined
    ? { active: opts.overrideModel, shadow: null, champion: opts.overrideModel, challenger: null, challengerV2: null }
    : loadModels(account.activeModelVersion);

  const modelAvailable = Boolean(models.active && validateArtifact(models.active));
  if (models.active) {
    account.challengerSummary.championVersion = models.active.version;
    account.challengerSummary.championExperimental = models.active.experimental;
  }
  if (models.shadow) {
    if (account.challengerSummary.challengerVersion !== models.shadow.version) {
      account.challengerSummary.challengerVersion = models.shadow.version;
      account.challengerSummary.shadowObservations = 0;
      account.challengerSummary.agreementRatePct = null;
    }
    account.challengerSummary.challengerExperimental = models.shadow.experimental;
  }

  // Estimate missed cycles from heartbeat gap
  if (account.lastSuccessfulCycleAt > 0) {
    const gap = now - account.lastSuccessfulCycleAt;
    if (gap > 2 * TEN_MINUTES_MS) {
      account.missedCyclesEstimate += Math.max(0, Math.floor(gap / TEN_MINUTES_MS) - 1);
    }
  }

  // 1. Update open positions FIRST (even if AI model is unavailable or Risk Manager paused!)
  for (const pos of [...account.positions]) {
    const bars = opts.feeds[pos.asset];
    if (!bars || bars.length < 2) continue;
    const forming = bars[bars.length - 1];
    const closedBars = bars.slice(0, -1);
    const livePrice = forming.close;
    const previousBar = closedBars[closedBars.length - 1];
    const isHighVol = (previousBar.high - previousBar.low) / Math.max(previousBar.close, 1e-12) > 0.03;

    pos.currentPrice = livePrice;
    pos.highestSinceEntry = Math.max(pos.highestSinceEntry, livePrice);
    pos.lowestSinceEntry = Math.min(pos.lowestSinceEntry, livePrice);

    // Causal post-entry 15m intrabar candles for tighter stop-loss replay between 10m cron ticks
    const post15m = (opts.intrabarFeeds15m?.[pos.asset] ?? []).filter(
      (b) => b.timestamp >= pos.entryTimestamp && b.timestamp + FIFTEEN_MINUTES_MS <= now
    );
    for (const b15 of post15m) {
      pos.highestSinceEntry = Math.max(pos.highestSinceEntry, b15.high);
      pos.lowestSinceEntry = Math.min(pos.lowestSinceEntry, b15.low);
    }

    const newestClosed = closedBars[closedBars.length - 1];
    if (newestClosed.timestamp >= pos.entryTimestamp && newestClosed.timestamp + FOUR_HOURS_MS <= now) {
      pos.highestSinceEntry = Math.max(pos.highestSinceEntry, newestClosed.high);
      pos.lowestSinceEntry = Math.min(pos.lowestSinceEntry, newestClosed.low);
    }

    // Accrue funding every 8h using real funding rate or conservative fallback
    if (now - pos.lastFundingTimestamp >= EIGHT_HOURS_MS) {
      const fRate = opts.fundingRates?.[pos.asset];
      const effRate = typeof fRate === "number" && Number.isFinite(fRate) ? fRate : 0.0001;
      const cost = pos.direction === "LONG" ? pos.notional * effRate : -pos.notional * effRate;
      pos.fundingAccrued += cost;
      pos.lastFundingTimestamp = now;
    }

    // Legacy trailing positions lack a ratchet timestamp. Start their candle
    // checks at the last persisted cycle, and check the current mark immediately.
    const activeSince = pos.stopActiveSince ?? (pos.stopPrice === pos.initialStopPrice
      ? pos.entryTimestamp
      : Math.max(pos.entryTimestamp, account.lastSuccessfulCycleAt || now));
    pos.stopActiveSince = activeSince;
    const crossesStop = (bar: Candle) =>
      pos.direction === "LONG" ? bar.low <= pos.stopPrice : bar.high >= pos.stopPrice;
    const fineHit = post15m
      .filter((bar) => bar.timestamp >= activeSince)
      .sort((a, b) => a.timestamp - b.timestamp)
      .find(crossesStop);
    const coarseHit = closedBars.find((bar) =>
      bar.timestamp >= activeSince && bar.timestamp + FOUR_HOURS_MS <= now && crossesStop(bar)
    );
    // Prefer the finer opening price when the coarse candle spans that breach.
    const stopBar = coarseHit && (!fineHit || coarseHit.timestamp + FOUR_HOURS_MS <= fineHit.timestamp)
      ? coarseHit
      : fineHit;
    const markBreached = pos.direction === "LONG" ? livePrice <= pos.stopPrice : livePrice >= pos.stopPrice;
    if (stopBar || markBreached) {
      const observedPrice = stopBar?.open ?? livePrice;
      const rawExit = pos.direction === "LONG"
        ? Math.min(observedPrice, pos.stopPrice)
        : Math.max(observedPrice, pos.stopPrice);
      const improved = pos.direction === "LONG" ? pos.stopPrice > pos.initialStopPrice : pos.stopPrice < pos.initialStopPrice;
      closed.push(closePosition(account, pos, rawExit, now, improved ? "TRAILING_STOP" : "STOP_LOSS", isHighVol));
      continue;
    }

    // Channel exit on latest closed bar
    const ctx = computeAiPilotBarContext(closedBars, pos.direction);
    if (ctx && pos.exitMode === "channel10" && closedBars[closedBars.length - 1].timestamp > pos.entryBarTimestamp) {
      if (pos.direction === "LONG" && ctx.close < ctx.ll10Prev) {
        closed.push(closePosition(account, pos, livePrice, now, "CHANNEL_EXIT", isHighVol));
        continue;
      }
      if (pos.direction === "SHORT" && ctx.close > ctx.hh10Prev) {
        closed.push(closePosition(account, pos, livePrice, now, "CHANNEL_EXIT", isHighVol));
        continue;
      }
    }

    // Ratchet the stop only after checking breaches at the previous level.
    const previousStop = pos.stopPrice;
    if (ctx && closedBars.length >= 20) {
      const latestClosedBarTs = closedBars[closedBars.length - 1]?.timestamp ?? 0;
      if (pos.exitMode === "swing5") {
        const initRisk = Math.abs(pos.entryPrice - pos.initialStopPrice);
        const favorableMove = pos.direction === "LONG"
          ? pos.highestSinceEntry - pos.entryPrice
          : pos.entryPrice - pos.lowestSinceEntry;
        if (latestClosedBarTs >= pos.entryBarTimestamp && (initRisk <= 0 || favorableMove >= 0.5 * initRisk)) {
          const slice = closedBars.slice(-5);
          if (pos.direction === "LONG") {
            const sw = Math.min(...slice.map((b) => b.low));
            if (sw > pos.stopPrice) {
              pos.stopPrice = sw;
              pos.trailingStopPrice = sw;
            }
          } else {
            const sw = Math.max(...slice.map((b) => b.high));
            if (sw < pos.stopPrice) {
              pos.stopPrice = sw;
              pos.trailingStopPrice = sw;
            }
          }
        }
      } else if (pos.exitMode === "swing20") {
        if (latestClosedBarTs >= pos.entryBarTimestamp) {
          const slice = closedBars.slice(-20);
          if (pos.direction === "LONG") {
            const sw = Math.min(...slice.map((b) => b.low));
            if (sw > pos.stopPrice) {
              pos.stopPrice = sw;
              pos.trailingStopPrice = sw;
            }
          } else {
            const sw = Math.max(...slice.map((b) => b.high));
            if (sw < pos.stopPrice) {
              pos.stopPrice = sw;
              pos.trailingStopPrice = sw;
            }
          }
        }
      } else if (pos.exitMode === "atr_trail") {
        const mult = pos.atrMult > 0 ? pos.atrMult : 2.8;
        if (pos.direction === "LONG") {
          const trail = pos.highestSinceEntry - mult * ctx.atr14;
          if (trail > pos.stopPrice) {
            pos.stopPrice = trail;
            pos.trailingStopPrice = trail;
          }
        } else {
          const trail = pos.lowestSinceEntry + mult * ctx.atr14;
          if (trail < pos.stopPrice) {
            pos.stopPrice = trail;
            pos.trailingStopPrice = trail;
          }
        }
      }
    }

    if (pos.stopPrice !== previousStop) pos.stopActiveSince = now;

    const diff = pos.direction === "LONG" ? livePrice - pos.entryPrice : pos.entryPrice - livePrice;
    pos.unrealizedPnl = Number((diff * pos.qty).toFixed(2));
    pos.unrealizedPnlPercent = Number(((diff / pos.entryPrice) * 100).toFixed(2));
  }

  // 2. Evaluate counterfactual outcomes for previously rejected decisions
  updateCounterfactuals(account, opts.feeds, now);

  // 3. Evaluate market regime, signals, AI filter, and Risk Manager per asset
  const btcClosed = opts.feeds["BTCUSDT"]?.slice(0, -1);
  const closedFeedsMap: Record<string, Candle[]> = {};
  for (const [sym, bars] of Object.entries(opts.feeds)) {
    if (bars && bars.length >= 22) closedFeedsMap[sym] = bars.slice(0, -1);
  }
  const featureSnapshots: number[][] = [];
  const nextMin = nextCheckMinutes(now);

  for (const asset of Object.keys(opts.feeds)) {
    const bars = opts.feeds[asset];
    if (!bars || bars.length < 206) continue;
    const forming = bars[bars.length - 1];
    const closedBars = bars.slice(0, -1);
    const livePrice = forming.close;
    const previousBar = closedBars[closedBars.length - 1];
    const isHighVol = (previousBar.high - previousBar.low) / Math.max(previousBar.close, 1e-12) > 0.03;

    const ctx = computeAiPilotBarContext(closedBars, "LONG", asset === "BTCUSDT" ? undefined : btcClosed);
    if (!ctx) continue;

    if (models.active) {
      const fRec = ctx.features as unknown as Record<string, number>;
      featureSnapshots.push(models.active.featureNames.map((fn) => fRec[fn] ?? 0));
    }

    const dirLabel = ctx.close > ctx.ema200 && ctx.ema20 > ctx.ema50
      ? "UP"
      : ctx.close < ctx.ema200 && ctx.ema20 < ctx.ema50
        ? "DOWN"
        : "SIDEWAYS";
    const candidates = generateCandidates(ctx);
    const waitInfo = describeWaitCondition(ctx);
    const existingOpen = account.positions.find((p) => p.asset === asset);

    const fundingRateVal = opts.fundingRates?.[asset];
    const fundingRatePct = typeof fundingRateVal === "number" && Number.isFinite(fundingRateVal)
      ? Number((fundingRateVal * 100).toFixed(4))
      : null;

    let telemetry: AiPilotAssetTelemetry = {
      asset,
      price: livePrice,
      direction: dirLabel,
      regime: ctx.regime,
      regimeLabelRu: REGIME_LABELS_RU[ctx.regime],
      volatilityNatrPct: Number(ctx.natr14.toFixed(2)),
      volumeRatio: Number(ctx.volRatioInc.toFixed(2)),
      ema20: Number(ctx.ema20.toFixed(4)),
      ema50: Number(ctx.ema50.toFixed(4)),
      ema200: Number(ctx.ema200.toFixed(4)),
      rsi14: Number(ctx.rsi14.toFixed(1)),
      adx14: Number(ctx.adx14.toFixed(1)),
      atr14: Number(ctx.atr14.toFixed(4)),
      selectedStrategy: existingOpen ? existingOpen.strategy : waitInfo.strategy,
      action: existingOpen ? existingOpen.direction : "WAIT",
      modelScore: null,
      winProbability: null,
      calibrated: Boolean(models.active?.calibrated),
      reasonRu: existingOpen
        ? `Открыта ${existingOpen.direction}-позиция (${existingOpen.strategy}), стоп ${fmtAdaptivePrice(existingOpen.stopPrice)}`
        : waitInfo.nextConditionRu,
      nextConditionRu: waitInfo.nextConditionRu,
      distanceToLevelPct: waitInfo.distancePct,
      humanSummaryRu: "",
      lastClosedBarTime: ctx.timestamp,
      fundingRatePct,
    };

    const alreadyProcessed = (account.lastProcessedCandles[asset] || 0) >= ctx.timestamp;

    if (!existingOpen && candidates.length > 0 && !alreadyProcessed) {
      const filterMode = account.filterMode ?? "ml_filter";
      // In shadow mode, the model is observed only. Strategy order breaks ties.
      const liveExternalFeats = {
        funding_rate_latest: typeof fundingRateVal === "number" && Number.isFinite(fundingRateVal) ? fundingRateVal : undefined,
        fng_score: typeof opts.externalRadar?.fearGreed?.score === "number" ? opts.externalRadar.fearGreed.score : undefined,
      };
      const evaluated = candidates.map((c, idx) => {
        const cDir = computeAiPilotBarContext(closedBars, c.direction, asset === "BTCUSDT" ? undefined : btcClosed) ?? ctx;
        const enrichedFeatures = { ...cDir.features, ...liveExternalFeats };
        const cInf = runModelInference(models.active, enrichedFeatures, ctx.regime, c.direction);
        const cRegimeOk = selectRegimeAllowed(c.direction, ctx.regime, c.strategy);
        const cScore = cInf.winProbability ?? cInf.rawScore;
        return { cand: c, ctxDir: cDir, enrichedFeatures, inf: cInf, regimeOk: cRegimeOk, score: cScore, idx };
      });
      evaluated.sort((a, b) => {
        if (a.regimeOk !== b.regimeOk) return a.regimeOk ? -1 : 1;
        if (filterMode === "ml_filter" && Math.abs(b.score - a.score) > 1e-9) return b.score - a.score;
        return a.idx - b.idx;
      });
      const best = evaluated[0];
      const { cand, ctxDir, enrichedFeatures, inf, regimeOk } = best;
      const shadowInf = models.shadow ? runModelInference(models.shadow, enrichedFeatures, ctx.regime, cand.direction) : null;

      if (shadowInf && shadowInf.available && inf.available) {
        account.challengerSummary.shadowObservations += 1;
        const prevObs = account.challengerSummary.shadowObservations - 1;
        const agree = shadowInf.approved === inf.approved ? 100 : 0;
        const prevRate = account.challengerSummary.agreementRatePct ?? agree;
        account.challengerSummary.agreementRatePct = Number(((prevRate * prevObs + agree) / account.challengerSummary.shadowObservations).toFixed(1));
      }

      telemetry.selectedStrategy = cand.strategy;
      telemetry.modelScore = inf.available ? inf.rawScore : null;
      telemetry.winProbability = inf.available ? inf.winProbability : null;
      telemetry.calibrated = inf.calibrated;

      const pairCorr = evaluatePortfolioCorrelation(asset, cand.direction, account.positions, closedFeedsMap);
      const riskCheck = evaluateNewEntryRisk({
        account,
        asset,
        direction: cand.direction,
        entryPrice: livePrice,
        stopDist: cand.stopDist,
        regime: ctx.regime,
        btcCorrelation: ctxDir.features.btc_corr_60,
        candleTimestamp: ctx.timestamp,
        now,
        quoteTimestamp: forming.timestamp + FOUR_HOURS_MS > now ? now : forming.timestamp + FOUR_HOURS_MS,
        isHighVolBar: isHighVol,
        externalRadar: opts.externalRadar ?? null,
        maxOpenPairwiseCorr: pairCorr.maxSameDirCorr,
        mostCorrelatedOpenAsset: pairCorr.mostCorrelatedAsset,
      });

      const factors = inf.topFactors.map((f) => `${f.labelRu}: ${f.contribution >= 0 ? "+" : ""}${f.contribution.toFixed(2)}`);
      const stopRef = cand.direction === "LONG" ? livePrice - cand.stopDist : livePrice + cand.stopDist;

      const effectiveProb = inf.winProbability ?? inf.rawScore;
      const probLabel = inf.calibrated && inf.winProbability !== null ? "вероятность" : "оценка";
      let rejectReason: string | null = null;
      if (filterMode === "ml_filter" && !modelAvailable) rejectReason = "Модель AI недоступна — новые входы заблокированы";
      else if (!regimeOk) rejectReason = `Режим рынка «${REGIME_LABELS_RU[ctx.regime]}» не подходит для ${cand.direction}`;
      else if (filterMode === "ml_filter" && !inf.approved) rejectReason = `AI Filter отклонил сигнал (${probLabel} ${(effectiveProb * 100).toFixed(1)}% < порог ${(inf.threshold * 100).toFixed(1)}%)`;
      else if (!riskCheck.allowed) rejectReason = riskCheck.reasonRu;

      // Mark candle processed so we never re-enter or spam duplicate decision logs on same 4H bar
      account.lastProcessedCandles[asset] = ctx.timestamp;

      if (rejectReason) {
        const dec: AiPilotDecision = {
          id: `dec_${asset}_${ctx.timestamp}_${cand.strategy}`,
          timestamp: now,
          candleTimestamp: ctx.timestamp,
          asset,
          strategy: cand.strategy,
          proposedDirection: cand.direction,
          action: "REJECTED",
          regime: ctx.regime,
          aiScore: inf.available ? inf.rawScore : null,
          winProbability: inf.winProbability,
          calibrated: inf.calibrated,
          expectedValueR: inf.available ? inf.netExpectedValueR : null,
          riskPercentPlanned: AI_PILOT_RISK_LIMITS.baseRiskPct * 100,
          reasonRu: rejectReason,
          factors,
          modelVersion: inf.modelVersion,
          challengerScore: shadowInf?.available ? shadowInf.rawScore : null,
          challengerWouldTake: shadowInf?.available ? shadowInf.approved : undefined,
          entryPriceRef: livePrice,
          stopPriceRef: stopRef,
          counterfactual: { status: "PENDING" },
        };
        account.decisions.unshift(dec);
        decisionsThisCycle.push(dec);
        telemetry.reasonRu = rejectReason;
      } else {
        // Execute virtual fill with adverse slippage + half-spread
        const L = AI_PILOT_RISK_LIMITS;
        const slipRate = (isHighVol ? L.highVolSlippageRate : L.slippageRate) + L.halfSpread;
        const entryPrice = cand.direction === "LONG" ? livePrice * (1 + slipRate) : livePrice * (1 - slipRate);
        const stopPrice = cand.direction === "LONG" ? entryPrice - cand.stopDist : entryPrice + cand.stopDist;
        const entrySlippage = Math.abs(entryPrice - livePrice) * riskCheck.qty;

        account.cash -= riskCheck.notional + riskCheck.entryFee;
        account.feesPaid += riskCheck.entryFee;
        account.slippagePaid += entrySlippage;

        const pos: AiPilotPosition = {
          id: `aip_pos_${asset}_${ctx.timestamp}`,
          asset,
          direction: cand.direction,
          strategy: cand.strategy,
          entryTimestamp: now,
          entryBarTimestamp: forming.timestamp,
          entryPrice,
          currentPrice: livePrice,
          stopPrice,
          initialStopPrice: stopPrice,
          stopActiveSince: now,
          trailingStopPrice: null,
          exitMode: cand.exitMode,
          atrMult: cand.atrMult,
          qty: riskCheck.qty,
          notional: riskCheck.notional,
          riskDollar: riskCheck.riskDollar,
          riskPercent: Number(riskCheck.riskPercent.toFixed(2)),
          openFee: riskCheck.entryFee,
          slippagePaid: entrySlippage,
          fundingAccrued: 0,
          lastFundingTimestamp: now,
          unrealizedPnl: Number((((cand.direction === "LONG" ? livePrice - entryPrice : entryPrice - livePrice)) * riskCheck.qty).toFixed(2)),
          unrealizedPnlPercent: Number((((cand.direction === "LONG" ? livePrice - entryPrice : entryPrice - livePrice) / entryPrice) * 100).toFixed(2)),
          highestSinceEntry: entryPrice,
          lowestSinceEntry: entryPrice,
          regimeAtEntry: ctx.regime,
          modelVersion: inf.modelVersion,
          aiScore: inf.rawScore,
          aiCalibrated: inf.calibrated,
          entryReason: filterMode === "ml_shadow_only"
            ? `${cand.reasonRu} (ML в теневом режиме: Base + Regime)`
            : cand.reasonRu,
        };
        account.positions.push(pos);
        opened.push(pos);

        const dec: AiPilotDecision = {
          id: `dec_${asset}_${ctx.timestamp}_${cand.strategy}`,
          timestamp: now,
          candleTimestamp: ctx.timestamp,
          asset,
          strategy: cand.strategy,
          proposedDirection: cand.direction,
          action: "TAKEN",
          regime: ctx.regime,
          aiScore: inf.available ? inf.rawScore : null,
          winProbability: inf.available ? inf.winProbability : null,
          calibrated: inf.calibrated,
          expectedValueR: inf.available ? inf.netExpectedValueR : null,
          riskPercentPlanned: pos.riskPercent,
          reasonRu: filterMode === "ml_shadow_only"
            ? `${cand.reasonRu}. ${riskCheck.reasonRu} (ML в теневом режиме: Base + Regime)`
            : `${cand.reasonRu}. ${riskCheck.reasonRu}`,
          factors,
          modelVersion: inf.modelVersion,
          challengerScore: shadowInf?.available ? shadowInf.rawScore : null,
          challengerWouldTake: shadowInf?.available ? shadowInf.approved : undefined,
          entryPriceRef: entryPrice,
          stopPriceRef: stopPrice,
        };
        account.decisions.unshift(dec);
        decisionsThisCycle.push(dec);
        telemetry.action = cand.direction;
        telemetry.reasonRu = `Открыт ${cand.direction} по ${cand.strategy} (${riskCheck.riskPercent.toFixed(2)}% риска)`;
      }
      if (account.decisions.length > 500) account.decisions.length = 500;
    }

    const distText = waitInfo.distancePct !== null ? ` До ориентира осталось ${waitInfo.distancePct.toFixed(2).replace(".", ",")}%.` : "";
    telemetry.humanSummaryRu = existingOpen
      ? `${asset.replace("USDT", "")} в позиции ${existingOpen.direction} (${existingOpen.strategy}). Стоп на ${fmtAdaptivePrice(existingOpen.stopPrice)}. Следующая проверка через ${nextMin} мин.`
      : `${asset.replace("USDT", "")}: режим «${REGIME_LABELS_RU[ctx.regime]}». ${telemetry.reasonRu}.${distText} Следующая проверка через ${nextMin} мин.`;

    account.telemetries[asset] = telemetry;
  }

  // 4. Drift monitoring
  account.drift = computeDriftMetrics(account, models.active, featureSnapshots);

  // 5. Recompute equity & honest runtime status
  recomputeAccountTotals(account, now);
  account.cycleCount += 1;
  account.lastSuccessfulCycleAt = now;
  account.lastError = null;

  let status: AiPilotRuntimeStatus = "ONLINE";
  let statusMsg = `Проверка завершена. Режим мониторинга активен (проверено активов: ${Object.keys(account.telemetries).length}).`;
  if (!modelAvailable) {
    status = "MODEL_UNAVAILABLE";
    statusMsg = "Модель AI недоступна — новые входы заблокированы, открытые позиции сопровождаются.";
  } else if (
    account.emergencyStop ||
    account.currentDrawdownPct >= AI_PILOT_RISK_LIMITS.maxDrawdownPct * 100 ||
    now < account.streakPauseUntil
  ) {
    status = "RISK_PAUSED";
    const pauseUntilStr = new Date(account.streakPauseUntil).toLocaleTimeString("ru-RU", {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    });
    statusMsg = account.emergencyStop
      ? `Emergency Stop активен (${account.emergencyStopReason || "вручную"}). Сопровождение открытых позиций продолжается.`
      : account.currentDrawdownPct >= AI_PILOT_RISK_LIMITS.maxDrawdownPct * 100
        ? "Достигнут лимит просадки 10% — новые входы остановлены, открытые позиции сопровождаются."
        : `Пауза после серии убытков (до ${pauseUntilStr} UTC). Новые входы временно приостановлены, открытые позиции сопровождаются.`;
  } else if (Object.keys(account.telemetries).length < 3) {
    status = "DEGRADED";
    statusMsg = "Получены данные не по всем активам — AI Pilot работает в ограниченном режиме.";
  } else if (account.positions.length === 0) {
    status = "WAITING";
    statusMsg = `Ожидание подходящего сетапа и подтверждения AI-фильтра. Следующая проверка через ${nextMin} мин.`;
  }

  account.status = status;
  account.statusMessageRu = statusMsg;
  return { opened, closed, decisionsThisCycle, status };
}

export interface AiPilotCycleExecutionReport {
  status: string;
  opened: AiPilotPosition[];
  closed: AiPilotClosedTrade[];
  account: AiPilotAccount | null;
  error?: string;
}

export async function updateAiPilotWithReport(
  feeds: Record<string, Candle[]>,
  fundingRates: Record<string, number | null> = {},
  intrabarFeeds15m: Record<string, Candle[]> = {},
  externalRadar: ExternalRadarSnapshot | null = null
): Promise<AiPilotCycleExecutionReport> {
  try {
    const { result, account } = await mutateAiPilotAccount((acc) => {
      const r = runAiPilotCycleInMemory(acc, { feeds, fundingRates, intrabarFeeds15m, externalRadar });
      return { result: r, modified: true };
    });
    return {
      status: result.status.toLowerCase(),
      opened: result.opened,
      closed: result.closed,
      account,
    };
  } catch (err: any) {
    const msg = err?.message || "unknown";
    return {
      status: `error:${msg}`,
      opened: [],
      closed: [],
      account: null,
      error: msg,
    };
  }
}

export async function updateAiPilot(
  feeds: Record<string, Candle[]>,
  fundingRates: Record<string, number | null> = {},
  intrabarFeeds15m: Record<string, Candle[]> = {},
  externalRadar: ExternalRadarSnapshot | null = null
): Promise<string> {
  const report = await updateAiPilotWithReport(feeds, fundingRates, intrabarFeeds15m, externalRadar);
  return report.status;
}

export async function getAiPilotDashboardState() {
  const account = await getAiPilotAccount();
  const now = Date.now();
  const stale = account.lastSuccessfulCycleAt > 0 && now - account.lastSuccessfulCycleAt > 25 * 60_000;
  const isStreakPaused = !stale && account.cycleCount > 0 && now < account.streakPauseUntil;
  const effectiveStatus: AiPilotRuntimeStatus =
    account.cycleCount === 0
      ? "WAITING"
      : stale
        ? "OFFLINE"
        : isStreakPaused && account.status === "WAITING"
          ? "RISK_PAUSED"
          : account.status;
  const pauseUntilStr = isStreakPaused
    ? new Date(account.streakPauseUntil).toLocaleTimeString("ru-RU", {
        hour: "2-digit",
        minute: "2-digit",
        timeZone: "UTC",
      })
    : null;
  const effectiveStatusMessageRu =
    effectiveStatus === "RISK_PAUSED" && isStreakPaused && account.status === "WAITING"
      ? `Пауза после серии убытков (до ${pauseUntilStr} UTC). Новые входы временно приостановлены, открытые позиции сопровождаются.`
      : account.statusMessageRu;
  const models = loadModels(account.activeModelVersion);
  return {
    account: { ...account, status: effectiveStatus, statusMessageRu: effectiveStatusMessageRu },
    fresh: !stale && account.cycleCount > 0,
    riskLimits: AI_PILOT_RISK_LIMITS,
    modelMeta: models.active
      ? {
          version: models.active.version,
          kind: models.active.kind,
          trainedAt: models.active.trainedAt,
          experimental: models.active.experimental,
          calibrated: models.active.calibrated,
          threshold: models.active.threshold,
          metrics: models.active.metrics,
          calibrationCurve: models.active.calibrationCurve ?? [],
          oosPeriod: models.active.oosPeriod,
        }
      : null,
    challengerMeta: models.challenger
      ? {
          version: models.challenger.version,
          kind: models.challenger.kind,
          experimental: models.challenger.experimental,
          calibrated: models.challenger.calibrated,
          metrics: models.challenger.metrics,
        }
      : null,
  };
}
