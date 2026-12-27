export function fmtMoney(v: number | null | undefined, digits = 2): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return v.toLocaleString("ru-RU", {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  });
}

export function fmtUsd(v: number | null | undefined, digits = 2): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  return `$${fmtMoney(v, digits)}`;
}

export function fmtSignedUsd(v: number | null | undefined, digits = 2): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  const eps = 0.5 * Math.pow(10, -digits);
  if (Math.abs(v) < eps) return `$${fmtMoney(0, digits)}`;
  return `${v > 0 ? "+" : "−"}$${fmtMoney(Math.abs(v), digits)}`;
}

export function fmtSignedMoney(v: number | null | undefined, digits = 2): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  const eps = 0.5 * Math.pow(10, -digits);
  if (Math.abs(v) < eps) return fmtMoney(0, digits);
  return `${v > 0 ? "+" : "−"}${fmtMoney(Math.abs(v), digits)}`;
}

export function fmtPct(v: number | null | undefined, digits = 2): string {
  if (typeof v !== "number" || !Number.isFinite(v)) return "—";
  const sign = v > 0 ? "+" : v < 0 ? "−" : "";
  return `${sign}${Math.abs(v).toFixed(digits).replace(".", ",")}%`;
}

export function fmtDateTime(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return "—";
  return new Date(ts).toLocaleString("ru-RU", {
    dateStyle: "short",
    timeStyle: "short",
  });
}

export function fmtDate(ts?: number | null): string {
  if (!ts || !Number.isFinite(ts)) return "—";
  return new Date(ts).toLocaleDateString("ru-RU");
}

const EXIT_REASON_MAP: Record<string, string> = {
  STOP_LOSS: "Стоп-лосс",
  STOP_LOSS_HIT: "Стоп-лосс",
  TRAILING_STOP: "Трейлинг-стоп",
  TRAILING_STOP_HIT: "Трейлинг-стоп",
  TAKE_PROFIT: "Цель",
  TAKE_PROFIT_HIT: "Цель",
  CHANNEL_EXIT: "Выход из канала",
  MANUAL: "Вручную",
  MANUAL_CLOSE: "Вручную",
};

export function fmtExitReason(reason?: string | null): string {
  if (!reason) return "—";
  return EXIT_REASON_MAP[reason] ?? reason;
}

const STANCE_MAP: Record<string, string> = {
  BUY: "LONG",
  LONG: "LONG",
  SHORT: "SHORT",
  WAIT: "ОЖИДАНИЕ",
  AVOID: "ПРОПУСК",
};

export function fmtStance(stance?: string | null): string {
  if (!stance) return "—";
  return STANCE_MAP[stance] ?? stance;
}

export function pnlColor(v: number | null | undefined): string {
  if (typeof v !== "number" || !Number.isFinite(v) || Math.abs(v) < 0.005) {
    return "text-[#F3F4F6]";
  }
  return v > 0 ? "text-[#10B981]" : "text-[#F43F5E]";
}
