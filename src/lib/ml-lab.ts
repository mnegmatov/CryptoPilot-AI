export const ML_LAB_ALLOWED_SYMBOLS = new Set(["BTCUSDT", "ETHUSDT"]);

export function normalizeMLLabSymbol(raw: string | null): string {
  const cleaned = (raw || "BTCUSDT").replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
  return ML_LAB_ALLOWED_SYMBOLS.has(cleaned) ? cleaned : "BTCUSDT";
}
