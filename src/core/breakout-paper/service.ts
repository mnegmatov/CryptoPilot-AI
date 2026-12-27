import { allowEntry } from "../paper/risk";
import { crossedStop } from "../paper/observed-stop";
import { BOT_UNIVERSE, CORE_BOT_SYMBOLS, MAX_BOT_OPEN_POSITIONS, MAX_BOT_OPEN_RISK_FRACTION } from "../paper/universe";
import { Candle } from "../types";
import { fetchBinanceKlines, fetchBinance24hrTicker, fetchBinanceBatchTickers } from "../data/binance";
import { validateCandles } from "../data/market-feed";
import { BreakoutStorageService } from "./storage";
import { evaluateBreakoutLevels, checkPositionExit, PAPER_BREAKOUT, StrategyConfig } from "./strategy";
import {
  BreakoutAccount,
  BreakoutAssetState,
  BreakoutClosedTrade,
  BreakoutCycleReport,
  BreakoutPosition,
  BreakoutSnapshot,
  BreakoutTelemetry,
} from "./types";

export const BREAKOUT_UNIVERSE = BOT_UNIVERSE;
const FOUR_HOURS_MS = 4 * 3600 * 1000;
const BREAKOUT_ENTRY_WINDOW_MS = 60 * 60 * 1000;

export class BreakoutPaperService {
  /**
   * Returns the current Breakout Paper Trading account
   */
  static async getAccount(): Promise<BreakoutAccount> {
    return BreakoutStorageService.loadAccount();
  }

  /**
   * Resets the Breakout Paper Trading account back to initial $10,000 balance
   */
  static async resetAccount(): Promise<BreakoutAccount> {
    return BreakoutStorageService.resetAccount();
  }

  /**
   * Returns recent snapshots
   */
  static async getSnapshots(limit: number = 100): Promise<BreakoutSnapshot[]> {
    return BreakoutStorageService.getSnapshots(limit);
  }

  /**
   * Fetches real public candles from Binance without synthetic or fallback fake values
   */
  static async fetchRealCandles(symbol: string, limit: number = 60): Promise<Candle[]> {
    try {
      const raw = await fetchBinanceKlines(symbol, "4h", limit, true);
      return validateCandles(raw);
    } catch (err: any) {
      console.error(`[BreakoutPaper] Binance public data fetch failed for ${symbol}:`, err);
      throw new Error(`Real Binance 4H data unavailable for ${symbol}: ${err.message}`);
    }
  }

  /**
   * Fetches real live price from Binance ticker
   */
  static async fetchLivePrice(symbol: string): Promise<number> {
    try {
      const ticker = await fetchBinance24hrTicker(symbol);
      if (!ticker || typeof ticker.lastPrice !== "number" || ticker.lastPrice <= 0) {
        throw new Error(`Invalid ticker response for ${symbol}`);
      }
      return ticker.lastPrice;
    } catch (err: any) {
      console.error(`[BreakoutPaper] Failed to fetch live price for ${symbol}:`, err);
      throw new Error(`Real Binance live price unavailable for ${symbol}: ${err.message}`);
    }
  }

  /**
   * Recalculates account-level performance statistics
   */
  static updateAccountStats(account: BreakoutAccount): void {
    const trades = account.tradeHistory;
    const totalTrades = trades.length;
    const wins = trades.filter((t) => t.netPnl > 0);
    const losses = trades.filter((t) => t.netPnl <= 0);

    const winningTrades = wins.length;
    const losingTrades = losses.length;
    const winRate = totalTrades > 0 ? (winningTrades / totalTrades) * 100 : 0;

    const totalWinDollar = wins.reduce((sum, t) => sum + t.netPnl, 0);
    const totalLossDollar = Math.abs(losses.reduce((sum, t) => sum + t.netPnl, 0));
    const profitFactor = totalLossDollar > 0 ? totalWinDollar / totalLossDollar : totalWinDollar > 0 ? 99.9 : 0;

    const expectancy =
      totalTrades > 0 ? trades.reduce((sum, t) => sum + t.rMultiple, 0) / totalTrades : 0;

    const largestWin = wins.length > 0 ? Math.max(...wins.map((t) => t.netPnl)) : 0;
    const largestLoss = losses.length > 0 ? Math.min(...losses.map((t) => t.netPnl)) : 0;

    let longestStreak = 0;
    let currentStreak = 0;
    for (const t of trades) {
      if (t.netPnl <= 0) {
        currentStreak++;
        if (currentStreak > longestStreak) longestStreak = currentStreak;
      } else {
        currentStreak = 0;
      }
    }

    if (account.equity > account.stats.peakEquity) {
      account.stats.peakEquity = account.equity;
    }
    const currentDrawdown =
      account.stats.peakEquity > 0
        ? ((account.stats.peakEquity - account.equity) / account.stats.peakEquity) * 100
        : 0;
    const maxDrawdown = Math.max(account.stats.maxDrawdown, currentDrawdown);

    account.stats = {
      totalTrades,
      winningTrades,
      losingTrades,
      winRate,
      profitFactor,
      expectancy,
      maxDrawdown,
      currentDrawdown,
      peakEquity: account.stats.peakEquity,
      largestWin,
      largestLoss,
      longestLosingStreak: longestStreak,
      currentLosingStreak: currentStreak,
    };
  }

  /**
   * Main execution cycle for Model Breakout V2-AD.
   * Can be invoked by scheduler every 10 minutes or manually via API.
   */
  static async executeCycle(
    config: StrategyConfig = PAPER_BREAKOUT,
    customCandlesMap?: Record<string, Candle[]>,
    customPricesMap?: Record<string, number>,
    isolated?: BreakoutAccount
  ): Promise<BreakoutCycleReport> {
    const lease = isolated ? null : await BreakoutStorageService.acquireLease();

    try {
      const account = isolated ?? await BreakoutStorageService.loadAccount();
      const telemetries: Record<string, BreakoutTelemetry> = {};
      const closedTradesThisCycle: BreakoutClosedTrade[] = [];
      const openedPositionsThisCycle: BreakoutPosition[] = [];
      const now = Date.now();

      // Track prices for snapshot
      const priceMap: Record<string, number> = {};

      // Debounce Guard: prevent redundant execution within 60 seconds if no custom test data is supplied
      const DEBOUNCE_INTERVAL_MS = 60 * 1000;
      if (!customCandlesMap && account.lastUpdated && (now - account.lastUpdated < DEBOUNCE_INTERVAL_MS)) {
        return {
          timestamp: now,
          success: true,
          skipped: true,
          skipReason: `Cycle skipped: already executed ${Math.round((now - account.lastUpdated) / 1000)}s ago (debounce threshold is 60s)`,
          telemetries: {},
          account,
          closedTradesThisCycle: [],
          openedPositionsThisCycle: [],
        };
      }

      const symbolsToProcess = customCandlesMap
        ? Object.keys(customCandlesMap)
        : [...BREAKOUT_UNIVERSE];

      const prefetchedCandles: Record<string, Candle[]> = {};
      const prefetchedPrices: Record<string, number> = {};

      if (!customCandlesMap) {
        const coreSet = new Set<string>(CORE_BOT_SYMBOLS);
        const [batchTickers] = await Promise.all([
          customPricesMap
            ? Promise.resolve([])
            : fetchBinanceBatchTickers(symbolsToProcess).catch(() => []),
          Promise.all(
            symbolsToProcess.map(async (sym) => {
              try {
                prefetchedCandles[sym] = await this.fetchRealCandles(sym, 60);
              } catch (err) {
                if (coreSet.has(sym)) {
                  throw err;
                }
                console.warn(`[BreakoutPaper] Skipping ${sym} due to candle fetch error:`, err instanceof Error ? err.message : String(err));
              }
            })
          ),
        ]);
        for (const t of batchTickers) {
          if (Number.isFinite(t.lastPrice) && t.lastPrice > 0) {
            prefetchedPrices[t.symbol] = t.lastPrice;
          }
        }
        const okSymbols = symbolsToProcess.filter((s) => prefetchedCandles[s]);
        if (okSymbols.length < 3) {
          throw new Error(`Real Binance 4H data unavailable across universe (only ${okSymbols.length}/${symbolsToProcess.length} loaded)`);
        }
      }

      const activeSymbols = customCandlesMap
        ? symbolsToProcess
        : symbolsToProcess.filter((s) => prefetchedCandles[s]);

      for (const symbol of activeSymbols) {
        // 1. Resolve market data
        const candles = customCandlesMap?.[symbol] ?? prefetchedCandles[symbol];
        let livePrice = customPricesMap?.[symbol] ?? prefetchedPrices[symbol];
        if (!Number.isFinite(livePrice) || livePrice <= 0) {
          livePrice = await this.fetchLivePrice(symbol);
        }
        priceMap[symbol] = livePrice;

        // 2. Separate completed 4H candles from forming candle
        const completedCandles = candles.filter((c) => c.timestamp + FOUR_HOURS_MS <= now);
        const formingCandles = candles.filter((c) => c.timestamp + FOUR_HOURS_MS > now);
        const formingCandle = formingCandles.length > 0 ? formingCandles[formingCandles.length - 1] : null;

        if (completedCandles.length < 25) {
          throw new Error(`Insufficient completed candles for ${symbol} (need >= 25)`);
        }

        const latestCompleted = completedCandles[completedCandles.length - 1]; // Candle T
        const existingPosition = account.positions.find((p) => p.asset === symbol) || null;

        // 3. Compute cooldown
        const lastExitTs = account.lastExitTimestamps[symbol] || 0;
        const barsSinceExit = lastExitTs > 0 ? Math.floor((latestCompleted.timestamp - lastExitTs) / FOUR_HOURS_MS) : 999;
        const cooldownRemainingBars = Math.max(0, config.cooldownCandles - barsSinceExit);

        // 4. Evaluate technical levels & breakout
        const techLevels = evaluateBreakoutLevels(
          symbol,
          completedCandles,
          existingPosition !== null,
          cooldownRemainingBars,
          config
        );

        let state: BreakoutAssetState = "WAIT";

        // 5. Handle existing open position (Intra-candle stop loss & completed candle channel exit)
        if (existingPosition) {
          state = "POSITION OPEN";

          // Update position live metrics
          existingPosition.currentPrice = livePrice;
          if (livePrice > existingPosition.highestPriceSinceEntry) {
            existingPosition.highestPriceSinceEntry = livePrice;
          }
          if (livePrice < existingPosition.lowestPriceSinceEntry) {
            existingPosition.lowestPriceSinceEntry = livePrice;
          }

          if (existingPosition.direction === "LONG") {
            existingPosition.unrealizedPnl =
              existingPosition.units * (livePrice - existingPosition.entryPrice);
          } else {
            existingPosition.unrealizedPnl =
              existingPosition.units * (existingPosition.entryPrice - livePrice);
          }
          existingPosition.unrealizedPnlPercent =
            (existingPosition.unrealizedPnl / existingPosition.positionSizeDollar) * 100;
          existingPosition.unrealizedR =
            existingPosition.riskDollar > 0
              ? existingPosition.unrealizedPnl / existingPosition.riskDollar
              : 0;
          existingPosition.channelExitLevel =
            existingPosition.direction === "LONG" ? techLevels.ll10 : techLevels.hh10;

          // Check if exit condition is triggered
          const exitCheck = checkPositionExit(
            existingPosition,
            latestCompleted,
            livePrice,
            { hh10: techLevels.hh10, ll10: techLevels.ll10 },
            config,
            crossedStop(candles, existingPosition.entryTimestamp, existingPosition.entryBar,
              existingPosition.direction, existingPosition.stopPrice)
          );

          if (exitCheck && exitCheck.shouldExit) {
            state = "EXIT";
            const exitPrice = exitCheck.exitPrice;
            const exitNotional = existingPosition.units * exitPrice;
            const exitFee = exitNotional * config.feeRate;
            const exitSlippage =
              existingPosition.units * Math.abs(exitPrice - (exitCheck.exitReason === "STOP_LOSS" ? existingPosition.stopPrice : livePrice));

            const totalFees = existingPosition.feesPaid + exitFee;
            const totalSlippage = existingPosition.slippagePaid + exitSlippage;

            let grossPnl = 0;
            if (existingPosition.direction === "LONG") {
              grossPnl = existingPosition.units * (exitPrice - existingPosition.entryPrice);
            } else {
              grossPnl = existingPosition.units * (existingPosition.entryPrice - exitPrice);
            }
            const netPnl = grossPnl - totalFees;
            const rMultiple = existingPosition.riskDollar > 0 ? netPnl / existingPosition.riskDollar : 0;
            const holdingDurationHours = Math.max(
              0.01,
              Number(((now - existingPosition.entryTimestamp) / (3600 * 1000)).toFixed(2))
            );

            const closedTrade: BreakoutClosedTrade = {
              id: `trade_${symbol}_${existingPosition.entryTimestamp}`,
              asset: symbol,
              direction: existingPosition.direction,
              breakoutTimestamp: existingPosition.breakoutTimestamp,
              breakoutLevel: existingPosition.breakoutLevel,
              entryTimestamp: existingPosition.entryTimestamp,
              entryPrice: existingPosition.entryPrice,
              stopPrice: existingPosition.stopPrice,
              exitTimestamp: now,
              exitPrice,
              exitReason: exitCheck.exitReason,
              quantity: existingPosition.units,
              riskDollar: existingPosition.riskDollar,
              fees: totalFees,
              slippage: totalSlippage,
              grossPnl,
              netPnl,
              pnlPercent: (netPnl / existingPosition.positionSizeDollar) * 100,
              rMultiple,
              holdingDurationHours,
            };

            // Update cash and account
            // Entry notional was reserved from cash when the position opened.
            // At close, release that reserved capital plus gross PnL, then subtract only the exit fee.
            // Entry fee was already deducted from cash at entry and is included in realizedPnl via netPnl.
            account.cash += existingPosition.positionSizeDollar + grossPnl - exitFee;
            account.realizedPnl += netPnl;
            account.fees += exitFee;
            account.slippagePaid += exitSlippage;
            account.tradeHistory.push(closedTrade);
            closedTradesThisCycle.push(closedTrade);

            // Record exit timestamp for cooldown
            account.lastExitTimestamps[symbol] = latestCompleted.timestamp;

            // Remove from open positions
            account.positions = account.positions.filter((p) => p.id !== existingPosition.id);
          }
        } else {
          // 6. No existing position: check for new breakout execution
          if (techLevels.signal && techLevels.signal.status === "ACTIVE" && (!config.shortOnly || techLevels.signal.direction === "SHORT") && (!config.longOnly || techLevels.signal.direction === "LONG")) {
            state = "BREAKOUT DETECTED";

            const sig = techLevels.signal;
            const lastProcessed = account.lastProcessedCandles[symbol] || 0;

            // Execution Rule:
            // Breakout occurs on completed candle T.
            // Entry is ONLY on next 4H candle T+1 at the observed price.
            // Check if candle T has not yet been traded, and we are currently on T+1
            const isNewSignalCandle = sig.breakoutTimestamp > lastProcessed;
            const isCandleTPlus1 =
              formingCandle !== null && formingCandle.timestamp === sig.breakoutTimestamp + FOUR_HOURS_MS;

            // Check timing: must be within the initial 60-minute entry window of candle T+1
            const isWithinTPlus1Window =
              now >= sig.breakoutTimestamp + FOUR_HOURS_MS &&
              now < sig.breakoutTimestamp + FOUR_HOURS_MS + BREAKOUT_ENTRY_WINDOW_MS;

            if (isNewSignalCandle && isCandleTPlus1 && isWithinTPlus1Window) {
              // Execute entry at T+1 at the observed price with slippage
              const rawEntryPrice = livePrice;
              const actualEntryPrice =
                sig.direction === "LONG"
                  ? rawEntryPrice * (1 + config.slippageRate)
                  : rawEntryPrice * (1 - config.slippageRate);

              const stopDist = config.atrMultiplier * sig.atr;
              const stopPrice =
                sig.direction === "LONG"
                  ? actualEntryPrice - stopDist
                  : actualEntryPrice + stopDist;

              const currentEquity =
                account.cash +
                account.positions.reduce(
                  (acc, p) => acc + p.positionSizeDollar + p.unrealizedPnl,
                  0
                );
              const riskDollar = currentEquity * (Math.min(config.riskPerTradePercent, 0.5) / 100);
              const units = riskDollar / stopDist;
              const positionSizeDollar = units * actualEntryPrice;
              const entryFee = positionSizeDollar * config.feeRate;
              const entrySlippage = units * Math.abs(actualEntryPrice - rawEntryPrice);
              const requiredCapital = positionSizeDollar + entryFee;

              // Mark this breakout candle processed before risk/exposure checks so rejected
              // entries are not retried repeatedly at stale prices later in the window.
              account.lastProcessedCandles[symbol] = sig.breakoutTimestamp;

              const allowed = allowEntry(currentEquity, account.stats.peakEquity,
                account.tradeHistory.map(t => ({time: t.exitTimestamp, pnl: t.netPnl})), now);
              const openRisk = account.positions.reduce((sum,p) => sum + p.riskDollar, 0);
              if (!allowed || openRisk + riskDollar > currentEquity * MAX_BOT_OPEN_RISK_FRACTION || account.positions.length >= MAX_BOT_OPEN_POSITIONS || account.cash < requiredCapital) {
                console.warn(
                  `[BreakoutPaper] Exposure or cash limit prevents opening ${symbol} position. Required: $${requiredCapital.toFixed(2)}, Available cash: $${account.cash.toFixed(2)}. Skipping entry.`
                );
              } else {
                const mark = units * (livePrice - actualEntryPrice) * (sig.direction === "LONG" ? 1 : -1);
                const newPosition: BreakoutPosition = {
                  id: `pos_${symbol}_${formingCandle.timestamp}`,
                  asset: symbol,
                  direction: sig.direction,
                  entryTimestamp: now,
                  entryBar: { timestamp: formingCandle.timestamp, low: formingCandle.low, high: formingCandle.high },
                  entryPrice: actualEntryPrice,
                  stopPrice,
                  initialStopDistance: stopDist,
                  units,
                  riskDollar,
                  positionSizeDollar,
                  feesPaid: entryFee,
                  slippagePaid: entrySlippage,
                  currentPrice: livePrice,
                  unrealizedPnl: mark,
                  unrealizedPnlPercent: mark * 100 / positionSizeDollar,
                  unrealizedR: mark / riskDollar,
                  highestPriceSinceEntry: actualEntryPrice,
                  lowestPriceSinceEntry: actualEntryPrice,
                  breakoutTimestamp: sig.breakoutTimestamp,
                  breakoutLevel: sig.breakoutLevel,
                  breakoutVolRatio: sig.volRatio,
                  channelExitLevel: sig.direction === "LONG" ? techLevels.ll10 : techLevels.hh10,
                };

                // Reserve the position notional in cash. Entry fee is an additional cash outflow.
                // This keeps cash + marked position value consistent with equity while the trade is open.
                account.cash -= requiredCapital;
                account.fees += entryFee;
                account.slippagePaid += entrySlippage;
                account.positions.push(newPosition);
                openedPositionsThisCycle.push(newPosition);

                sig.status = "EXECUTED";
                state = "POSITION OPEN";
              }
            }
          }
        }

        // 7. Store telemetry for asset
        telemetries[symbol] = {
          asset: symbol,
          state,
          currentPrice: livePrice,
          hh20: techLevels.hh20,
          ll20: techLevels.ll20,
          channelExitLevel: existingPosition?.direction === "SHORT" ? techLevels.hh10 : techLevels.ll10,
          nextHigh: Math.max(...completedCandles.slice(-20).map(c=>c.high)),
          trendUp: latestCompleted.close >= completedCandles[completedCandles.length-21].close,
          volumeRatio: techLevels.volRatio,
          atr14: techLevels.atr14,
          cooldownRemainingBars,
          lastCompletedCandle: {
            timestamp: latestCompleted.timestamp,
            open: latestCompleted.open,
            high: latestCompleted.high,
            low: latestCompleted.low,
            close: latestCompleted.close,
            volume: latestCompleted.volume,
          },
          formingCandle: formingCandle
            ? {
                timestamp: formingCandle.timestamp,
                open: formingCandle.open,
                high: formingCandle.high,
                low: formingCandle.low,
                close: formingCandle.close,
              }
            : null,
          pendingSignal: techLevels.signal,
          activePosition: account.positions.find((p) => p.asset === symbol) || null,
          lastExitTimestamp: lastExitTs > 0 ? lastExitTs : null,
        };
      }

      // 8. Recompute total account equity & unrealized PnL
      const totalUnrealizedPnl = account.positions.reduce((sum, p) => sum + p.unrealizedPnl, 0);
      const reservedPositionCapital = account.positions.reduce(
        (sum, p) => sum + p.positionSizeDollar,
        0
      );
      account.unrealizedPnl = totalUnrealizedPnl;
      // Equity = free cash + reserved position capital + marked unrealized PnL.
      // This is consistent with cash being reduced when a position is opened.
      account.equity = account.cash + reservedPositionCapital + totalUnrealizedPnl;

      // 9. Update stats
      this.updateAccountStats(account);

      // 10. Persist the authoritative account state first. The snapshot is
      // ancillary telemetry and must never block durable state persistence.
      account.telemetries = telemetries;
      if (lease) await BreakoutStorageService.saveAccount(account, lease);
      else {
        account.lastUpdated = now;
        account.version++;
      }

      const snapshot: BreakoutSnapshot = {
        timestamp: now,
        equity: account.equity,
        cash: account.cash,
        unrealizedPnl: account.unrealizedPnl,
        realizedPnl: account.realizedPnl,
        openPositions: account.positions.length,
        btcPrice: priceMap["BTCUSDT"] || 0,
        ethPrice: priceMap["ETHUSDT"] || 0,
        solPrice: priceMap["SOLUSDT"] || 0,
      };

      try {
        if (lease) await BreakoutStorageService.saveSnapshot(snapshot);
      } catch (snapshotError: any) {
        console.error(
          "[BreakoutPaper] Account saved, but snapshot persistence failed:",
          snapshotError?.message || snapshotError
        );
      }

      return {
        timestamp: now,
        success: true,
        telemetries,
        account,
        closedTradesThisCycle,
        openedPositionsThisCycle,
      };
    } finally {
      await lease?.release();
    }
  }
}
