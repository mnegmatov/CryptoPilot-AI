export function quotePrecision(value: number) {
  return value >= 1 ? 2 : value >= 0.01 ? 4 : value >= 0.0001 ? 6 : 8;
}

export function formatQuote(value: number) {
  if (!Number.isFinite(value) || value <= 0) return "—";
  const digits = quotePrecision(value);
  return "$" + value.toLocaleString("en-US", {minimumFractionDigits: digits, maximumFractionDigits: digits});
}
