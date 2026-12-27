import { BinanceTestnetBroker } from "./binance-testnet-broker";
import { PaperExecutionBroker } from "./paper-broker";
import { resolveExecutionMode } from "./safety";
import type { ExecutionBroker } from "./types";

export * from "./types";
export * from "./safety";
export * from "./paper-broker";
export * from "./binance-testnet-broker";
export * from "./mirror";

export function createExecutionBroker(env: NodeJS.ProcessEnv = process.env): ExecutionBroker {
  const mode = resolveExecutionMode(env);
  if (mode === "binance_testnet") {
    return new BinanceTestnetBroker({
      apiKey: env.BINANCE_TESTNET_API_KEY!,
      apiSecret: env.BINANCE_TESTNET_API_SECRET!,
    });
  }
  return new PaperExecutionBroker();
}
