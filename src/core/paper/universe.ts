export const CORE_BOT_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"] as const;

export const MAX_BOT_OPEN_POSITIONS = 4;
export const MAX_BOT_OPEN_RISK_FRACTION = 0.02; // 2.0% aggregate open risk (zero leverage still enforced)

export function roundPrice(price: number): number {
  if (!Number.isFinite(price)) return 0;
  const abs = Math.abs(price);
  if (abs >= 100) return Number(price.toFixed(2));
  if (abs >= 1) return Number(price.toFixed(4));
  if (abs >= 0.01) return Number(price.toFixed(5));
  return Number(price.toFixed(6));
}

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
