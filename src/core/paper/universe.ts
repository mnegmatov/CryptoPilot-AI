export const CORE_BOT_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"] as const;

/**
 * Unified 13-coin universe audited across Binance Spot + Perpetual Futures
 * in DATA_QUALITY_REPORT.md. Shared by all 7 paper-trading bots.
 */
export const BOT_UNIVERSE = [
  "BTCUSDT",
  "ETHUSDT",
  "SOLUSDT",
  "BNBUSDT",
  "LINKUSDT",
  "AVAXUSDT",
  "XRPUSDT",
  "DOGEUSDT",
  "ADAUSDT",
  "SUIUSDT",
  "NEARUSDT",
  "DOTUSDT",
  "LTCUSDT",
] as const;

export type BotSymbol = (typeof BOT_UNIVERSE)[number];
