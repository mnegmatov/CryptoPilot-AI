import fs from "fs";
import path from "path";
import type { Candle } from "../types";
import { computeAiPilotBarContext, REGIME_LABELS_RU } from "./features";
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

export const AI_PILOT_UNIVERSE = ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "LINKUSDT", "AVAXUSDT"] as const;
const FOUR_HOURS_MS = 4 * 3_600_000;
const EIGHT_HOURS_MS = 8 * 3_600_000;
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

export function loadModels(activeVersion: "champion-v1" | "challenger-v1" = "champion-v1"): {
  active: ModelArtifact | null;
  shadow: ModelArtifact | null;
  champion: ModelArtifact | null;
  challenger: ModelArtifact | null;
} {
  const champion = readModelFile("champion-v1.json");
  const challenger = readModelFile("challenger-v1.json");
  return {
    active: activeVersion === "challenger-v1" ? challenger : champion,
    shadow: activeVersion === "challenger-v1" ? champion : challenger,
    champion,
    challenger,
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
  if (account.snapshots.length > 720) account.snapshots.splice(0, account.snapshots.length - 720);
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
  if (account.tradeHistory.length > 500) account.tradeHistory.length = 500;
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

  const models = opts.overrideModel !== undefined
    ? { active: opts.overrideModel, shadow: null, champion: opts.overrideModel, challenger: null }
    : loadModels(account.activeModelVersion);

  const modelAvailable = Boolean(models.active && validateArtifact(models.active));
  if (models.champion) {
    account.challengerSummary.championVersion = models.champion.version;
    account.challengerSummary.championExperimental = models.champion.experimental;
  }
  if (models.challenger) {
    account.challengerSummary.challengerVersion = models.challenger.version;
    account.challengerSummary.challengerExperimental = models.challenger.experimental;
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
    const isHighVol = (forming.high - forming.low) / Math.max(livePrice, 1e-12) > 0.03;

    pos.currentPrice = livePrice;
    pos.highestSinceEntry = Math.max(pos.highestSinceEntry, livePrice);
    pos.lowestSinceEntry = Math.min(pos.lowestSinceEntry, livePrice);

    // Accrue funding every 8h using real funding rate or conservative fallback
    if (now - pos.lastFundingTimestamp >= EIGHT_HOURS_MS) {
      const fRate = opts.fundingRates?.[pos.asset];
      const effRate = typeof fRate === "number" && Number.isFinite(fRate) ? fRate : 0.0001;
      const cost = pos.direction === "LONG" ? pos.notional * effRate : -pos.notional * effRate;
      pos.fundingAccrued += cost;
      pos.lastFundingTimestamp = now;
    }

    // Gap-aware stop check against live price & post-entry completed bars
    const postEntryBars = closedBars.filter((b) => b.timestamp > pos.entryBarTimestamp);
    const hitStop = pos.direction === "LONG"
      ? livePrice <= pos.stopPrice || postEntryBars.some((b) => b.low <= pos.stopPrice)
      : livePrice >= pos.stopPrice || postEntryBars.some((b) => b.high >= pos.stopPrice);

    if (hitStop) {
      const rawExit = pos.direction === "LONG" ? Math.min(livePrice, pos.stopPrice) : Math.max(livePrice, pos.stopPrice);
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

    // Ratchet trailing stop strictly on completed bars
    if (ctx && closedBars.length >= 20) {
      if (pos.exitMode === "swing5") {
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
      } else if (pos.exitMode === "swing20") {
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
    }

    const diff = pos.direction === "LONG" ? livePrice - pos.entryPrice : pos.entryPrice - livePrice;
    pos.unrealizedPnl = Number((diff * pos.qty).toFixed(2));
    pos.unrealizedPnlPercent = Number(((diff / pos.entryPrice) * 100).toFixed(2));
  }

  // 2. Evaluate counterfactual outcomes for previously rejected decisions
  updateCounterfactuals(account, opts.feeds, now);

  // 3. Evaluate market regime, signals, AI filter, and Risk Manager per asset
  const btcClosed = opts.feeds["BTCUSDT"]?.slice(0, -1);
  const featureSnapshots: number[][] = [];
  const nextMin = nextCheckMinutes(now);

  for (const asset of Object.keys(opts.feeds)) {
    const bars = opts.feeds[asset];
    if (!bars || bars.length < 206) continue;
    const forming = bars[bars.length - 1];
    const closedBars = bars.slice(0, -1);
    const livePrice = forming.close;
    const isHighVol = (forming.high - forming.low) / Math.max(livePrice, 1e-12) > 0.03;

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
    };

    const alreadyProcessed = (account.lastProcessedCandles[asset] || 0) >= ctx.timestamp;

    if (!existingOpen && candidates.length > 0 && !alreadyProcessed) {
      const cand = candidates[0];
      const ctxDir = computeAiPilotBarContext(closedBars, cand.direction, asset === "BTCUSDT" ? undefined : btcClosed) ?? ctx;
      const inf = runModelInference(models.active, ctxDir.features, ctx.regime, cand.direction);
      const shadowInf = models.shadow ? runModelInference(models.shadow, ctxDir.features, ctx.regime, cand.direction) : null;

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

      const regimeOk = selectRegimeAllowed(cand.direction, ctx.regime);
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
      });

      const factors = inf.topFactors.map((f) => `${f.labelRu}: ${f.contribution >= 0 ? "+" : ""}${f.contribution.toFixed(2)}`);
      const stopRef = cand.direction === "LONG" ? livePrice - cand.stopDist : livePrice + cand.stopDist;

      const effectiveProb = inf.winProbability ?? inf.rawScore;
      const probLabel = inf.calibrated && inf.winProbability !== null ? "вероятность" : "оценка";

      let rejectReason: string | null = null;
      if (!modelAvailable) rejectReason = "Модель AI недоступна — новые входы заблокированы";
      else if (!regimeOk) rejectReason = `Режим рынка «${REGIME_LABELS_RU[ctx.regime]}» не подходит для ${cand.direction}`;
      else if (!inf.approved) rejectReason = `AI Filter отклонил сигнал (${probLabel} ${(effectiveProb * 100).toFixed(1)}% < порог ${(inf.threshold * 100).toFixed(1)}%)`;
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
          entryReason: cand.reasonRu,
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
          aiScore: inf.rawScore,
          winProbability: inf.winProbability,
          calibrated: inf.calibrated,
          expectedValueR: inf.netExpectedValueR,
          riskPercentPlanned: pos.riskPercent,
          reasonRu: `${cand.reasonRu}. ${riskCheck.reasonRu}`,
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
  } else if (account.emergencyStop || account.currentDrawdownPct >= AI_PILOT_RISK_LIMITS.maxDrawdownPct * 100) {
    status = "RISK_PAUSED";
    statusMsg = account.emergencyStop
      ? `Emergency Stop активен (${account.emergencyStopReason || "вручную"}). Сопровождение открытых позиций продолжается.`
      : "Достигнут лимит просадки 10% — новые входы остановлены, открытые позиции сопровождаются.";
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

export async function updateAiPilot(
  feeds: Record<string, Candle[]>,
  fundingRates: Record<string, number | null> = {}
): Promise<string> {
  try {
    const { result } = await mutateAiPilotAccount((account) => {
      const r = runAiPilotCycleInMemory(account, { feeds, fundingRates });
      return { result: r, modified: true };
    });
    return result.status.toLowerCase();
  } catch (err: any) {
    return `error:${err?.message || "unknown"}`;
  }
}

export async function getAiPilotDashboardState() {
  const account = await getAiPilotAccount();
  const now = Date.now();
  const stale = account.lastSuccessfulCycleAt > 0 && now - account.lastSuccessfulCycleAt > 25 * 60_000;
  const effectiveStatus: AiPilotRuntimeStatus =
    account.cycleCount === 0
      ? "WAITING"
      : stale
        ? "OFFLINE"
        : account.status;
  const models = loadModels(account.activeModelVersion);
  return {
    account: { ...account, status: effectiveStatus },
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
