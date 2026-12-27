import { archiveCycle } from "../paper/archive";
import { Candle, MarketContextData, PaperPosition, TradingSignal } from "../types";
import { generateModelDSignalFrom4hCandles } from "../signals/generator";
import { computeModelDTelemetry, ModelDTelemetry } from "./model-d-tracker";
import { getRedisClient, PAPER_STORAGE_KEY, getPaperAccount, mutatePaperAccount, PersistentPaperAccount } from "./storage";
import { PaperTradingWallet } from "./wallet";
import { allowEntry } from "./risk";
import { MAX_BOT_OPEN_POSITIONS } from "./universe";

export interface ModelDExecutionCycleReport {
  symbol: string;
  signal: TradingSignal;
  telemetry: ModelDTelemetry;
  trailingUpdated: boolean;
  closedPositions: PaperPosition[];
  openedPosition?: PaperPosition;
  activePosition?: PaperPosition;
  skippedDuplicateCandle: boolean;
  account: PersistentPaperAccount;
}

/**
 * Production Paper Trading Service:
 * Wraps paper operations with atomic distributed locking and durable storage (Upstash Redis / local file fallback).
 */
export class PaperTradingService {
  /**
   * Fetches the current authoritative paper trading account.
   */
  public static async getAccount(): Promise<PersistentPaperAccount> {
    return getPaperAccount();
  }

  /**
   * Opens a paper position under atomic lock.
   */
  public static async openPosition(
    signal: TradingSignal,
    riskPercentage?: number,
    orderType: "MARKET" | "LIMIT" = "MARKET",
    trailingOptions?: {
      trailingStopType?: "BREAKEVEN_ONLY" | "CHANDELIER_ATR" | "STRUCTURAL_SWING";
      chandelierMultiplier?: number;
      swingTrailingBars?: number;
    }
  ): Promise<{ position: PaperPosition; account: PersistentPaperAccount }> {
    const { result, account } = await mutatePaperAccount((acc) => {
      if (acc.positions.filter((p) => p.status === "OPEN").length >= MAX_BOT_OPEN_POSITIONS) {
        throw new Error(`Maximum open positions limit reached (${MAX_BOT_OPEN_POSITIONS})`);
      }
      const allowed = allowEntry(
        acc.equity,
        acc.peakEquity ?? acc.initialBalance,
        acc.tradeHistory.map((t) => ({ time: t.closedAt ?? 0, pnl: t.realizedPnl })),
        Date.now()
      );
      if (!allowed) {
        throw new Error(
          "Risk guard active: new entries temporarily blocked due to drawdown or realized loss limits"
        );
      }
      const wallet = new PaperTradingWallet(acc, false);
      const position = wallet.openPositionFromSignal(signal, riskPercentage, orderType, trailingOptions);
      return { result: position, modified: true };
    });

    return { position: result, account };
  }

  /**
   * Closes an open position manually under atomic lock.
   */
  public static async closePosition(
    positionId: string,
    currentPrice?: number
  ): Promise<{ position: PaperPosition; account: PersistentPaperAccount }> {
    const { result, account } = await mutatePaperAccount((acc) => {
      const wallet = new PaperTradingWallet(acc, false);
      const position = wallet.closePosition(positionId, currentPrice);
      return { result: position, modified: true };
    });

    return { position: result, account };
  }

  /**
   * Updates market prices and evaluates stop exits under atomic lock.
   */
  public static async updateMarketPrices(
    symbol: string,
    currentPrice: number,
    currentATR?: number
  ): Promise<{ closed: PaperPosition[]; account: PersistentPaperAccount }> {
    const { result, account } = await mutatePaperAccount((acc) => {
      const wallet = new PaperTradingWallet(acc, false);
      const closed = wallet.updateMarketPrices(symbol, currentPrice, currentATR);
      return { result: closed, modified: true };
    });

    return { closed: result, account };
  }

  /**
   * Updates structural trailing stops using closed 4H candles under atomic lock.
   */
  public static async updateStructuralTrailingStop(
    symbol: string,
    closedCandles: Array<{ low: number; high: number }>
  ): Promise<{ updated: PaperPosition[]; account: PersistentPaperAccount }> {
    const { result, account } = await mutatePaperAccount((acc) => {
      const wallet = new PaperTradingWallet(acc, false);
      const updated = wallet.updateStructuralTrailingStop(symbol, closedCandles);
      return { result: updated, modified: updated.length > 0 };
    });

    return { updated: result, account };
  }

  /**
   * Resets the paper account - ONLY upon explicit user request.
   */
  public static async resetAccount(initialBalance: number = 10000): Promise<PersistentPaperAccount> {
    const { account } = await mutatePaperAccount(async (acc) => {
      if (acc.positions.length || acc.tradeHistory.length) {
        await getRedisClient()?.set(PAPER_STORAGE_KEY + ":backup:" + acc.version, JSON.stringify(acc), { nx: true });
      }
      acc.archive = archiveCycle(acc);
      acc.balance = initialBalance;
      acc.initialBalance = initialBalance;
      acc.peakEquity = initialBalance;
      acc.equity = initialBalance;
      acc.unrealizedPnl = 0;
      acc.realizedPnl = 0;
      acc.positions = [];
      acc.tradeHistory = [];
      acc.lastProcessedCandles = {};
      return { result: null, modified: true };
    });

    return account;
  }

  /**
   * Read-only Model D evaluation used by the dashboard.
   * Computes the same signal and telemetry as the execution cycle without
   * mutating wallet state, so polling the UI can never place a paper trade.
   */
  public static async previewModelDCycle(
    symbol: string,
    candles4h: Candle[],
    context: MarketContextData
  ): Promise<{
    signal: TradingSignal;
    telemetry: ModelDTelemetry;
    activePosition?: PaperPosition;
    account: PersistentPaperAccount;
  }> {
    if (candles4h.length < 51) {
      throw new Error("Insufficient 4H candles for Model D preview (minimum 51 required)");
    }

    const telemetry = computeModelDTelemetry(symbol, candles4h);
    const signal = generateModelDSignalFrom4hCandles(symbol, candles4h, context);
    const account = await getPaperAccount();
    const normSymbol = symbol.replace("/", "");
    const activePosition = account.positions.find(
      (p) => p.asset.replace("/", "") === normSymbol && p.status === "OPEN"
    );

    return { signal, telemetry, activePosition, account };
  }

  /**
   * Complete automated Model D execution cycle:
   * 1. Evaluates 4H closed candles strictly (zero lookahead).
   * 2. Ratchets structural 5-bar swing trailing stop.
   * 3. Evaluates market price against stops and executes any pending exits.
   * 4. Enforces duplicate candle prevention: same 4H closed bar cannot trigger twice.
   * 5. Opens up to 0.5% risk position if signal is BUY and asset is not currently in market.
   * 6. Persists all changes under atomic lock.
   */
  /**
   * Batched automated Model D execution cycle under a SINGLE distributed Redis lock.
   * Precomputes telemetry and signals outside the lock, then observes stops and
   * opens eligible positions for every symbol in one atomic commit.
   */
  public static async executeModelDAutoCycleBatch(
    entries: Array<{ symbol: string; candles4h: Candle[]; context: MarketContextData }>,
    autoTrade: boolean = true
  ): Promise<{
    reports: Record<string, Omit<ModelDExecutionCycleReport, "account">>;
    account: PersistentPaperAccount;
  }> {
    const prepared: Array<{
      symbol: string;
      candles4h: Candle[];
      telemetry: ModelDTelemetry;
      signal: TradingSignal;
    }> = [];

    for (const entry of entries) {
      if (entry.candles4h.length < 51) {
        throw new Error(`Insufficient 4H candles for Model D auto cycle (${entry.symbol}: minimum 51 required)`);
      }
      const telemetry = computeModelDTelemetry(entry.symbol, entry.candles4h);
      const signal = generateModelDSignalFrom4hCandles(entry.symbol, entry.candles4h, entry.context);
      prepared.push({ symbol: entry.symbol, candles4h: entry.candles4h, telemetry, signal });
    }

    if (prepared.length === 0) {
      return { reports: {}, account: await getPaperAccount() };
    }

    const { result, account } = await mutatePaperAccount((acc) => {
      const wallet = new PaperTradingWallet(acc, false);
      const batchReports: Record<string, Omit<ModelDExecutionCycleReport, "account">> = {};

      if (!acc.lastProcessedCandles) {
        acc.lastProcessedCandles = {};
      }

      for (const item of prepared) {
        const { symbol, candles4h, telemetry, signal } = item;
        const { closedPositions, trailingUpdated } = wallet.observeModelD(symbol, candles4h, telemetry.atr14);

        // Duplicate closed bar check: last completed bar before active bar
        const lastClosedBar = candles4h[candles4h.length - 2];
        const lastClosedBarTimestamp = lastClosedBar?.timestamp;
        const normSymbol = symbol.replace("/", "").toUpperCase();

        const prevProcessed = Math.max(
          acc.lastProcessedCandles[normSymbol] ?? 0,
          acc.lastProcessedCandles[symbol] ?? 0
        );
        const alreadyProcessed =
          lastClosedBarTimestamp !== undefined && prevProcessed >= lastClosedBarTimestamp;

        let openedPosition: PaperPosition | undefined;
        let skippedDuplicateCandle = false;

        const hasOpenPosition = acc.positions.some(
          (p) => p.asset.replace("/", "").toUpperCase() === normSymbol && p.status === "OPEN"
        );

        if (autoTrade && signal.stance === "BUY" && !alreadyProcessed) {
          // Mark the completed signal candle as processed even when a position is
          // already open. This prevents a same-bar re-entry after an intra-candle
          // trailing-stop exit.
          if (lastClosedBarTimestamp !== undefined) {
            acc.lastProcessedCandles[normSymbol] = lastClosedBarTimestamp;
          }

          if (!hasOpenPosition && !closedPositions.length) {
            openedPosition = wallet.openModelD(signal, candles4h[candles4h.length - 1]);
          }
        } else if (autoTrade && signal.stance === "BUY" && alreadyProcessed) {
          skippedDuplicateCandle = true;
        }

        const activePosition = acc.positions.find(
          (p) => p.asset.replace("/", "").toUpperCase() === normSymbol && p.status === "OPEN"
        );

        batchReports[symbol] = {
          symbol,
          signal,
          telemetry,
          trailingUpdated,
          closedPositions,
          openedPosition,
          activePosition,
          skippedDuplicateCandle,
        };
      }

      return {
        result: batchReports,
        modified: true,
      };
    });

    return {
      reports: result,
      account,
    };
  }

  public static async executeModelDAutoCycle(
    symbol: string,
    candles4h: Candle[],
    context: MarketContextData,
    autoTrade: boolean = true
  ): Promise<ModelDExecutionCycleReport> {
    if (candles4h.length < 51) {
      throw new Error("Insufficient 4H candles for Model D auto cycle (minimum 51 required)");
    }

    const { reports, account } = await this.executeModelDAutoCycleBatch(
      [{ symbol, candles4h, context }],
      autoTrade
    );

    return {
      ...reports[symbol],
      account,
    };
  }
}
