import { archiveCycle } from "../paper/archive";
import { allowEntry } from "./risk";
import { crossedStop } from "./observed-stop";
import { MAX_BOT_OPEN_POSITIONS, MAX_BOT_OPEN_RISK_FRACTION, roundPrice } from "./universe";
import fs from "fs";
import path from "path";
import { Candle, PaperAccount, PaperPosition, TradingSignal } from "../types";

const INITIAL_BALANCE = 10000;
const TAKER_FEE_RATE = 0.0005; // 0.05%
const SLIPPAGE_RATE = 0.0005; // 0.05%

function canActivateStructuralSwing(pos: PaperPosition, slice: Array<{ low: number; high: number }>): boolean {
  const initStop = pos.initialStopLoss ?? pos.stopLoss;
  const initRisk = Math.abs(pos.entryPrice - initStop);
  if (initRisk <= 0) return true;
  if (pos.type === "LONG") {
    const peak = Math.max(pos.highestHigh ?? pos.entryPrice, ...slice.map((c) => c.high));
    return peak - pos.entryPrice >= 0.5 * initRisk;
  }
  const trough = Math.min(pos.lowestLow ?? pos.entryPrice, ...slice.map((c) => c.low));
  return pos.entryPrice - trough >= 0.5 * initRisk;
}

export class PaperTradingWallet {
  private account: PaperAccount;
  private readonly persist: boolean;
  private readonly stateFilePath: string;
  private lastLoadedMtimeMs: number = 0;

  constructor(initialOrAccount: number | PaperAccount = INITIAL_BALANCE, persist: boolean = false) {
    this.persist = persist;
    this.stateFilePath = path.join(process.cwd(), "data", "paper_trading_state.json");

    if (typeof initialOrAccount === "object" && initialOrAccount !== null) {
      this.account = initialOrAccount;
    } else {
      const initialBalance = typeof initialOrAccount === "number" ? initialOrAccount : INITIAL_BALANCE;
      if (this.persist) {
        const loaded = this.loadState();
        if (loaded) {
          this.account = loaded;
        } else {
          this.account = {
            balance: initialBalance,
            initialBalance,
            equity: initialBalance,
            unrealizedPnl: 0,
            realizedPnl: 0,
            positions: [],
            tradeHistory: [],
          };
          this.saveState();
        }
      } else {
        this.account = {
          balance: initialBalance,
          initialBalance,
          equity: initialBalance,
          unrealizedPnl: 0,
          realizedPnl: 0,
          positions: [],
          tradeHistory: [],
        };
      }
    }
  }

  /**
   * Rehydrates in-memory state from disk if file was touched/updated externally
   */
  public syncFromDisk(): boolean {
    if (!this.persist) return false;
    try {
      if (fs.existsSync(this.stateFilePath)) {
        const stat = fs.statSync(this.stateFilePath);
        if (stat.mtimeMs > this.lastLoadedMtimeMs) {
          const raw = fs.readFileSync(this.stateFilePath, "utf-8");
          if (raw && raw.trim().length > 0) {
            const parsed = JSON.parse(raw);
            if (
              parsed &&
              typeof parsed.balance === "number" &&
              typeof parsed.equity === "number" &&
              Array.isArray(parsed.positions) &&
              Array.isArray(parsed.tradeHistory)
            ) {
              this.account = parsed;
              this.lastLoadedMtimeMs = stat.mtimeMs;
              this.recalculateEquity(false);
              return true;
            }
          }
        }
      }
    } catch (e) {
      // Non-fatal, keep existing in-memory state
    }
    return false;
  }

  public getAccount(): PaperAccount {
    this.syncFromDisk();
    this.recalculateEquity(false);
    return {
      ...this.account,
      positions: [...this.account.positions],
      tradeHistory: [...this.account.tradeHistory],
    };
  }

  /**
   * Opens a paper position (LONG or SHORT) from a verified signal
   */
  public openPositionFromSignal(
    signal: TradingSignal,
    riskPercentage?: number,
    orderType: "MARKET" | "LIMIT" = "MARKET",
    trailingOptions?: {
      trailingStopType?: "BREAKEVEN_ONLY" | "CHANDELIER_ATR" | "STRUCTURAL_SWING";
      chandelierMultiplier?: number;
      swingTrailingBars?: number;
    }
  ): PaperPosition {
    this.syncFromDisk();
    this.recalculateEquity(false);

    // Duplicate position protection
    const normAsset = signal.asset.replace("/", "");
    const existing = this.account.positions.find(
      (p) => p.asset.replace("/", "") === normAsset && p.status === "OPEN"
    );
    if (existing) {
      throw new Error(`Position for ${signal.asset} is already open (id: ${existing.id})`);
    }

    const isShort = signal.stance === "SHORT" || signal.type === "SHORT";
    const posType: "LONG" | "SHORT" = isShort ? "SHORT" : "LONG";

    const basePrice = orderType === "MARKET" ? signal.currentPrice : signal.entryRange.ideal;
    const entryPrice = isShort
      ? roundPrice(basePrice * (1 - SLIPPAGE_RATE))
      : roundPrice(basePrice * (1 + SLIPPAGE_RATE));

    const stopLoss = signal.stopLoss;
    const stopDistance = Math.abs(entryPrice - stopLoss);

    if (stopDistance <= 0) {
      throw new Error("Invalid stop loss distance");
    }

    const effectiveRisk = riskPercentage ?? signal.recommendedRiskPercent ?? 1.5;
    const riskDollar = this.account.equity * (effectiveRisk / 100);
    const sizeUnits = Number((riskDollar / stopDistance).toFixed(4));

    if (!Number.isFinite(sizeUnits) || sizeUnits <= 0) {
      throw new Error("Calculated position size is zero; stop distance is too wide for the available equity");
    }

    const notionalValue = Number((sizeUnits * entryPrice).toFixed(2));
    const marginUsed = Number((notionalValue / 2.0).toFixed(2)); // conservative 2x margin

    // Deduct entry fee
    const openFee = Number((notionalValue * TAKER_FEE_RATE).toFixed(2));

    const reservedMargin = this.account.positions.reduce(
      (total, position) => total + (position.marginUsed || 0),
      0
    );

    if (reservedMargin + marginUsed + openFee > this.account.balance) {
      throw new Error(
        `Insufficient free virtual margin: required $${(marginUsed + openFee).toFixed(2)}, ` +
          `available $${(this.account.balance - reservedMargin).toFixed(2)}`
      );
    }

    this.account.balance = Number((this.account.balance - openFee).toFixed(2));
    this.account.realizedPnl = Number((this.account.balance - this.account.initialBalance).toFixed(2));

    const isModelD = signal.strategyVersion === "MODEL_D";
    // Model D has NO fixed Take Profit (exits strictly by trailing stop)
    const defaultTP = isModelD
      ? (isShort ? roundPrice(entryPrice * 0.1) : roundPrice(entryPrice * 10))
      : isShort
      ? signal.takeProfitTargets[1]?.price || entryPrice * 0.94
      : signal.takeProfitTargets[1]?.price || entryPrice * 1.06;

    const defaultTrailingType = isModelD
      ? "STRUCTURAL_SWING"
      : "CHANDELIER_ATR";

    const position: PaperPosition = {
      id: `pos_${signal.asset.replace("/", "")}_${Date.now()}`,
      signalId: signal.id,
      asset: signal.asset,
      type: posType,
      status: "OPEN",
      entryPrice,
      currentPrice: entryPrice,
      stopLoss,
      initialStopLoss: stopLoss,
      trailingStopPrice: isModelD ? stopLoss : undefined,
      takeProfit: defaultTP,
      sizeUnits,
      notionalValue,
      marginUsed,
      unrealizedPnl: 0,
      unrealizedPnlPercent: 0,
      realizedPnl: -openFee,
      openFee,
      openedAt: Date.now(),
      tp1Hit: false,
      breakevenMoved: false,
      highestHigh: entryPrice,
      lowestLow: entryPrice,
      trailingStopType: trailingOptions?.trailingStopType ?? defaultTrailingType,
      chandelierMultiplier: trailingOptions?.chandelierMultiplier ?? 2.5,
      swingTrailingBars: trailingOptions?.swingTrailingBars ?? 5,
      strategyVersion: signal.strategyVersion,
      recentCandles: [],
    };

    this.account.positions.push(position);
    this.recalculateEquity(false);
    this.saveState();
    return position;
  }

  public observeModelD(symbol: string, bars: Candle[], atr: number) {
    const position = this.getAccount().positions.find(p => p.asset.replace("/", "") === symbol.replace("/", ""));
    const closedPositions: PaperPosition[] = [];
    let trailingUpdated = false;
    if (position) {
      // Replay missed bars with the stop that was active then, never a later ratchet.
      const window = position.swingTrailingBars ?? 5;
      const since = position.lastObservedBar ?? position.entryBar?.timestamp ?? position.openedAt;
      for (let i = 0; i < bars.length; i++) {
        const bar = bars[i];
        if (bar.timestamp < since && i !== bars.length - 1) continue;
        if (bar.timestamp > position.openedAt && i >= window) {
          const updated = this.updateStructuralTrailingStop(symbol, bars.slice(i - window, i));
          trailingUpdated ||= updated.length > 0;
        }
        position.lastObservedBar = bar.timestamp;
        closedPositions.push(...this.updateMarketPrices(symbol, bar.close, atr, [bar]));
        if (closedPositions.length) break;
      }
    }
    return { closedPositions, trailingUpdated };
  }

  public openModelD(signal: TradingSignal, bar: Candle, swingTrailingBars = 5, riskFraction = 0.005) {
    const account = this.getAccount();
    if (!allowEntry(account.equity, account.peakEquity ?? account.initialBalance,
      account.tradeHistory.map(t => ({time: t.closedAt ?? 0, pnl: t.realizedPnl})), Date.now())) return;
    const used = account.positions.reduce((sum,p) => sum + p.notionalValue, 0);
    const risk = account.positions.reduce((sum,p) => sum + Math.max(0,
      (p.type === "LONG" ? p.entryPrice - p.stopLoss : p.stopLoss - p.entryPrice) * p.sizeUnits), 0);
    const budget = Math.min(account.equity * Math.min(0.005, riskFraction), account.equity * MAX_BOT_OPEN_RISK_FRACTION - risk);
    const free = account.balance - used;
    if (budget <= 0 || free <= 0 || account.positions.length >= MAX_BOT_OPEN_POSITIONS) return;
    const side = signal.stance === "SHORT" ? -1 : 1;
    const entry = roundPrice(signal.currentPrice * (1 + side * SLIPPAGE_RATE));
    const distance = side * (entry - signal.stopLoss);
    if (distance <= 0) return;
    const units = Math.floor(Math.min(budget / distance, free / (entry * (1 + TAKER_FEE_RATE))) * 10000) / 10000;
    if (!units) return;
    const pos = this.openPositionFromSignal(signal, units * distance * 100 / account.equity,
      "MARKET", { trailingStopType: "STRUCTURAL_SWING", swingTrailingBars });
    pos.entryBar = { timestamp: bar.timestamp, low: bar.low, high: bar.high };
    pos.marginUsed = pos.notionalValue;
    pos.currentPrice = signal.currentPrice;
    pos.unrealizedPnl = Number(((signal.currentPrice - entry) * side * units).toFixed(2));
    pos.unrealizedPnlPercent = 100 * side * (signal.currentPrice - entry) / entry;
    this.recalculateEquity(false);
    this.saveState();
    return pos;
  }

  /**
   * Updates all open positions against the latest real market price,
   * handles Structural Swing / Chandelier ATR stop ratcheting / breakeven ratcheting, and executes SL / TP exits.
   */
  public updateMarketPrices(symbol: string, currentPrice: number, currentATR?: number, observedBars: Candle[] = []): PaperPosition[] {
    this.syncFromDisk();
    const closedPositions: PaperPosition[] = [];
    const normSymbol = symbol.replace("/", "");

    for (let i = this.account.positions.length - 1; i >= 0; i--) {
      const pos = this.account.positions[i];
      if (pos.asset.replace("/", "") !== normSymbol) {
        continue;
      }

      pos.currentPrice = currentPrice;

      // Track extreme excursions for trailing stop
      if (pos.type === "LONG") {
        pos.highestHigh = Math.max(pos.highestHigh ?? pos.entryPrice, currentPrice);
      } else {
        pos.lowestLow = Math.min(pos.lowestLow ?? pos.entryPrice, currentPrice);
      }

      // PnL Calculation
      const priceDiff = pos.type === "LONG"
        ? currentPrice - pos.entryPrice
        : pos.entryPrice - currentPrice;

      pos.unrealizedPnl = Number((priceDiff * pos.sizeUnits).toFixed(2));
      pos.unrealizedPnlPercent = Number(((priceDiff / pos.entryPrice) * 100).toFixed(2));

      // Trailing stop management
      if (pos.trailingStopType === "STRUCTURAL_SWING") {
        if (pos.recentCandles && pos.recentCandles.length > 0) {
          const barsToUse = pos.swingTrailingBars ?? 5;
          const slice = pos.recentCandles.slice(-barsToUse);
          if (canActivateStructuralSwing(pos, slice)) {
            if (pos.type === "LONG") {
              const swingLow = Math.min(...slice.map((c) => c.low));
              const effectiveStop = Math.max(pos.stopLoss, pos.trailingStopPrice ?? 0, pos.initialStopLoss ?? 0);
              if (swingLow > effectiveStop) {
                pos.stopLoss = roundPrice(swingLow);
                pos.trailingStopPrice = pos.stopLoss;
              }
            } else {
              const swingHigh = Math.max(...slice.map((c) => c.high));
              const effectiveStop = Math.min(pos.stopLoss, pos.trailingStopPrice ?? Infinity, pos.initialStopLoss ?? Infinity);
              if (swingHigh < effectiveStop) {
                pos.stopLoss = roundPrice(swingHigh);
                pos.trailingStopPrice = pos.stopLoss;
              }
            }
          }
        }
      } else if (pos.trailingStopType === "CHANDELIER_ATR" && currentATR && currentATR > 0) {
        const mult = pos.chandelierMultiplier ?? 2.5;
        if (pos.type === "LONG") {
          const chandelierStop = roundPrice(pos.highestHigh! - mult * currentATR);
          if (chandelierStop > pos.stopLoss) {
            pos.stopLoss = chandelierStop;
            pos.trailingStopPrice = chandelierStop;
          }
        } else {
          const chandelierStop = roundPrice(pos.lowestLow! + mult * currentATR);
          if (chandelierStop < pos.stopLoss) {
            pos.stopLoss = chandelierStop;
            pos.trailingStopPrice = chandelierStop;
          }
        }
      } else {
        // Automatic Breakeven Ratchet: if trade reaches 1.5R profit, move Stop Loss to Breakeven
        const initialRiskDistance = Math.abs(pos.entryPrice - (pos.initialStopLoss ?? pos.stopLoss));
        if (!pos.breakevenMoved && priceDiff >= initialRiskDistance * 1.5) {
          pos.stopLoss = pos.entryPrice;
          pos.breakevenMoved = true;
          pos.tp1Hit = true;
        }
      }

      // Check Stop Loss hit
      const isStopHit = crossedStop(observedBars, pos.openedAt, pos.entryBar, pos.type, pos.stopLoss) ||
        (pos.type === "LONG" ? currentPrice <= pos.stopLoss : currentPrice >= pos.stopLoss);

      // Check Take Profit hit
      const isTakeProfitHit = pos.type === "LONG"
        ? currentPrice >= pos.takeProfit
        : currentPrice <= pos.takeProfit;

      if (isStopHit) {
        const fill = pos.type === "LONG"
          ? Math.min(currentPrice, pos.stopLoss) * (1 - SLIPPAGE_RATE)
          : Math.max(currentPrice, pos.stopLoss) * (1 + SLIPPAGE_RATE);
        const exitFee = Number((fill * pos.sizeUnits * TAKER_FEE_RATE).toFixed(2));
        pos.status = "CLOSED";
        pos.closedAt = Date.now();
        pos.exitPrice = fill;
        pos.exitFee = exitFee;

        const stopImproved = pos.type === "LONG"
          ? pos.stopLoss > (pos.initialStopLoss ?? 0)
          : pos.stopLoss < (pos.initialStopLoss ?? Infinity);
        const isTrailing =
          (pos.trailingStopPrice !== undefined && stopImproved) ||
          pos.breakevenMoved;
        pos.closeReason = isTrailing ? "TRAILING_STOP_HIT" : "STOP_LOSS_HIT";

        const grossCashPnl = (pos.type === "LONG" ? fill - pos.entryPrice : pos.entryPrice - fill) * pos.sizeUnits;
        pos.realizedPnl = Number((grossCashPnl - (pos.openFee ?? 0) - exitFee).toFixed(2));
        pos.unrealizedPnl = 0;
        pos.unrealizedPnlPercent = 0;

        this.account.balance = Number((this.account.balance + grossCashPnl - exitFee).toFixed(2));
        this.account.realizedPnl = Number((this.account.balance - this.account.initialBalance).toFixed(2));

        this.account.tradeHistory.unshift(pos);
        this.account.positions.splice(i, 1);
        closedPositions.push(pos);
      } else if (isTakeProfitHit) {
        const exitFee = Number((currentPrice * pos.sizeUnits * TAKER_FEE_RATE).toFixed(2));
        pos.status = "CLOSED";
        pos.closedAt = Date.now();
        pos.exitPrice = currentPrice;
        pos.exitFee = exitFee;
        pos.closeReason = "TAKE_PROFIT_HIT";

        const grossCashPnl = priceDiff * pos.sizeUnits;
        pos.realizedPnl = Number((grossCashPnl - (pos.openFee ?? 0) - exitFee).toFixed(2));
        pos.unrealizedPnl = 0;
        pos.unrealizedPnlPercent = 0;

        this.account.balance = Number((this.account.balance + grossCashPnl - exitFee).toFixed(2));
        this.account.realizedPnl = Number((this.account.balance - this.account.initialBalance).toFixed(2));

        this.account.tradeHistory.unshift(pos);
        this.account.positions.splice(i, 1);
        closedPositions.push(pos);
      }
    }

    this.recalculateEquity(false);
    // Always persist state if prices updated or positions closed
    if (this.account.positions.length > 0 || closedPositions.length > 0) {
      this.saveState();
    }
    return closedPositions;
  }

  /**
   * Updates structural swing trailing stops for all open positions using newly completed 4H bars.
   * Zero lookahead: Only accepts closed 4H candles.
   */
  public updateStructuralTrailingStop(
    symbol: string,
    closedCandles: Array<{ low: number; high: number }>
  ): PaperPosition[] {
    this.syncFromDisk();
    const updatedPositions: PaperPosition[] = [];
    const normSymbol = symbol.replace("/", "");

    for (const pos of this.account.positions) {
      if (pos.asset.replace("/", "") !== normSymbol) {
        continue;
      }
      if (pos.trailingStopType !== "STRUCTURAL_SWING") {
        continue;
      }

      pos.recentCandles = [...closedCandles];
      const barsToUse = pos.swingTrailingBars ?? 5;
      const slice = closedCandles.slice(-barsToUse);

      if (slice.length > 0 && canActivateStructuralSwing(pos, slice)) {
        if (pos.type === "LONG") {
          const swingLow = Math.min(...slice.map((c) => c.low));
          const effectiveStop = Math.max(pos.stopLoss, pos.trailingStopPrice ?? 0, pos.initialStopLoss ?? 0);
          if (swingLow > effectiveStop) {
            pos.stopLoss = roundPrice(swingLow);
            pos.trailingStopPrice = pos.stopLoss;
            updatedPositions.push(pos);
          }
        } else {
          const swingHigh = Math.max(...slice.map((c) => c.high));
          const effectiveStop = Math.min(pos.stopLoss, pos.trailingStopPrice ?? Infinity, pos.initialStopLoss ?? Infinity);
          if (swingHigh < effectiveStop) {
            pos.stopLoss = roundPrice(swingHigh);
            pos.trailingStopPrice = pos.stopLoss;
            updatedPositions.push(pos);
          }
        }
      }
    }

    if (updatedPositions.length > 0) {
      this.saveState();
    }
    return updatedPositions;
  }

  /**
   * Manually closes an open paper trade
   */
  public closePosition(positionId: string, currentPrice?: number): PaperPosition {
    this.syncFromDisk();
    const idx = this.account.positions.findIndex((p) => p.id === positionId);
    if (idx === -1) {
      throw new Error(`Position ${positionId} not found`);
    }

    const pos = this.account.positions[idx];
    const finalPrice = currentPrice ?? pos.currentPrice;
    pos.currentPrice = finalPrice;
    pos.exitPrice = finalPrice;
    pos.status = "CLOSED";
    pos.closedAt = Date.now();
    pos.closeReason = "MANUAL_CLOSE";

    const priceDiff = pos.type === "LONG"
      ? finalPrice - pos.entryPrice
      : pos.entryPrice - finalPrice;

    const exitFee = Number((finalPrice * pos.sizeUnits * TAKER_FEE_RATE).toFixed(2));
    pos.exitFee = exitFee;
    const grossCashPnl = priceDiff * pos.sizeUnits;
    pos.realizedPnl = Number((grossCashPnl - (pos.openFee ?? 0) - exitFee).toFixed(2));
    pos.unrealizedPnl = 0;
    pos.unrealizedPnlPercent = 0;

    this.account.balance = Number((this.account.balance + grossCashPnl - exitFee).toFixed(2));
    this.account.realizedPnl = Number((this.account.balance - this.account.initialBalance).toFixed(2));

    this.account.tradeHistory.unshift(pos);
    this.account.positions.splice(idx, 1);

    this.recalculateEquity(false);
    this.saveState();
    return pos;
  }

  /**
   * Resets virtual paper trading account - ONLY called upon explicit user request
   */
  public resetAccount(balance: number = INITIAL_BALANCE) {
    this.syncFromDisk();
    this.account = {
      archive: archiveCycle(this.account),
      balance,
      initialBalance: balance,
      equity: balance,
      unrealizedPnl: 0,
      realizedPnl: 0,
      positions: [],
      tradeHistory: [],
    };
    this.saveState();
  }

  private recalculateEquity(save: boolean = false) {
    let totalUnrealized = 0;
    for (const pos of this.account.positions) {
      totalUnrealized += pos.unrealizedPnl;
    }
    this.account.unrealizedPnl = Number(totalUnrealized.toFixed(2));
    this.account.equity = Number((this.account.balance + totalUnrealized).toFixed(2));
    this.account.peakEquity = Math.max(this.account.initialBalance, this.account.peakEquity ?? 0, this.account.equity);
    if (save) {
      this.saveState();
    }
  }

  private saveState() {
    if (!this.persist) return;
    try {
      const dir = path.dirname(this.stateFilePath);
      if (!fs.existsSync(dir)) {
        fs.mkdirSync(dir, { recursive: true });
      }
      // Atomic write via unique temp file and renameSync
      const tempPath = `${this.stateFilePath}.${process.pid}.${Date.now()}.${Math.random().toString(36).slice(2)}.tmp`;
      fs.writeFileSync(tempPath, JSON.stringify(this.account, null, 2), "utf-8");
      fs.renameSync(tempPath, this.stateFilePath);
      const stat = fs.statSync(this.stateFilePath);
      this.lastLoadedMtimeMs = stat.mtimeMs;
    } catch (e) {
      console.error("Failed to persist paper trading state:", e);
    }
  }

  private loadState(): PaperAccount | null {
    try {
      if (fs.existsSync(this.stateFilePath)) {
        const raw = fs.readFileSync(this.stateFilePath, "utf-8");
        if (raw && raw.trim().length > 0) {
          const parsed = JSON.parse(raw);
          if (
            parsed &&
            typeof parsed.balance === "number" &&
            typeof parsed.equity === "number" &&
            Array.isArray(parsed.positions) &&
            Array.isArray(parsed.tradeHistory)
          ) {
            const stat = fs.statSync(this.stateFilePath);
            this.lastLoadedMtimeMs = stat.mtimeMs;
            return parsed;
          }
        }
      }
    } catch (e) {
      // Ignore load errors and fallback to fresh state
    }
    return null;
  }
}

// Ensure single authoritative in-memory instance across Next.js webpack chunks and re-renders
const globalForPaper = globalThis as unknown as {
  __globalPaperTradingWallet?: PaperTradingWallet;
};

export function getGlobalPaperWallet(): PaperTradingWallet {
  if (!globalForPaper.__globalPaperTradingWallet) {
    globalForPaper.__globalPaperTradingWallet = new PaperTradingWallet(10000, true);
  }
  return globalForPaper.__globalPaperTradingWallet;
}
