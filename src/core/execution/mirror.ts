import { logWarn } from "../observability/logger";
import { BinanceTestnetBroker } from "./binance-testnet-broker";
import { buildDeterministicClientOrderId, resolveExecutionMode } from "./safety";
import type { ExecutionBroker, SymbolExchangeRules } from "./types";

export interface MirrorTradeOpenIntent {
  symbol: string;
  direction: "LONG" | "SHORT";
  quantity: number;
  entryPrice: number;
  stopPrice: number;
  candleTimestamp: number;
}

export interface MirrorTradeCloseIntent {
  symbol: string;
  direction: "LONG" | "SHORT";
  quantity: number;
  exitPrice: number;
  candleTimestamp: number;
}

export interface TestnetMirrorReport {
  active: boolean;
  executed: number;
  skippedShorts: number;
  errors: string[];
}

export function defaultSpotRules(referencePrice: number, symbol: string): SymbolExchangeRules {
  const stepSize =
    referencePrice >= 1000 ? 0.0001 : referencePrice >= 10 ? 0.001 : referencePrice >= 1 ? 0.01 : 0.1;
  const tickSize = referencePrice >= 100 ? 0.01 : referencePrice >= 1 ? 0.0001 : 0.00001;
  return {
    symbol: symbol.replace("/", "").toUpperCase(),
    stepSize,
    tickSize,
    minNotional: 10,
  };
}

/**
 * Opt-in Binance Spot Testnet mirror for LONG paper trades.
 * - Inactive unless EXECUTION_MODE=binance_testnet and Testnet keys are set (or a broker is injected).
 * - Safely skips SHORT trades because Binance Spot Testnet has no shorting.
 * - Never throws; isolates each order failure and logs warnings.
 */
export async function mirrorLongTradesToTestnet(params: {
  botId: string;
  opened?: MirrorTradeOpenIntent[];
  closed?: MirrorTradeCloseIntent[];
  env?: NodeJS.ProcessEnv;
  broker?: ExecutionBroker;
}): Promise<TestnetMirrorReport> {
  const { botId, opened = [], closed = [], env = process.env } = params;
  const report: TestnetMirrorReport = {
    active: false,
    executed: 0,
    skippedShorts: 0,
    errors: [],
  };

  let broker = params.broker;
  if (!broker) {
    let mode: "paper" | "binance_testnet" = "paper";
    try {
      mode = resolveExecutionMode(env);
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logWarn("execution.testnet.mirror_failed", { botId, error: message });
      report.errors.push(message);
      return report;
    }

    if (mode !== "binance_testnet") {
      return report;
    }

    try {
      broker = new BinanceTestnetBroker({
        apiKey: env.BINANCE_TESTNET_API_KEY!,
        apiSecret: env.BINANCE_TESTNET_API_SECRET!,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      logWarn("execution.testnet.mirror_failed", { botId, error: message });
      report.errors.push(message);
      return report;
    }
  }

  report.active = true;

  for (const trade of opened) {
    if (trade.direction !== "LONG") {
      report.skippedShorts += 1;
      continue;
    }
    const symbol = trade.symbol.replace("/", "").toUpperCase();
    const rules = defaultSpotRules(trade.entryPrice, symbol);
    try {
      await broker.placeMarketOrder(
        {
          botId,
          symbol,
          side: "BUY",
          quantity: trade.quantity,
          referencePrice: trade.entryPrice,
          candleTimestamp: trade.candleTimestamp,
          clientOrderId: buildDeterministicClientOrderId(botId, symbol, trade.candleTimestamp, "BUY"),
        },
        rules
      );
      report.executed += 1;

      if (trade.stopPrice > 0 && trade.stopPrice < trade.entryPrice) {
        const stopClientOrderId = buildDeterministicClientOrderId(
          `${botId}S`,
          symbol,
          trade.candleTimestamp,
          "SELL"
        );
        await broker.placeProtectiveStop(
          {
            botId,
            symbol,
            side: "SELL",
            quantity: trade.quantity,
            stopPrice: trade.stopPrice,
            limitPrice: trade.stopPrice * 0.995,
            candleTimestamp: trade.candleTimestamp,
            clientOrderId: stopClientOrderId,
          },
          rules
        );
        report.executed += 1;
      }
    } catch (err) {
      const message = `${symbol} open: ${err instanceof Error ? err.message : String(err)}`;
      report.errors.push(message);
      logWarn("execution.testnet.mirror_failed", { botId, symbol, phase: "open", error: message });
    }
  }

  for (const trade of closed) {
    if (trade.direction !== "LONG") {
      report.skippedShorts += 1;
      continue;
    }
    const symbol = trade.symbol.replace("/", "").toUpperCase();
    const rules = defaultSpotRules(trade.exitPrice, symbol);
    try {
      await broker.placeMarketOrder(
        {
          botId,
          symbol,
          side: "SELL",
          quantity: trade.quantity,
          referencePrice: trade.exitPrice,
          candleTimestamp: trade.candleTimestamp,
          clientOrderId: buildDeterministicClientOrderId(`${botId}X`, symbol, trade.candleTimestamp, "SELL"),
        },
        rules
      );
      report.executed += 1;
    } catch (err) {
      const message = `${symbol} close: ${err instanceof Error ? err.message : String(err)}`;
      report.errors.push(message);
      logWarn("execution.testnet.mirror_failed", { botId, symbol, phase: "close", error: message });
    }
  }

  return report;
}
