"use client";

import { useEffect, useState } from "react";
import { Clock } from "lucide-react";

export const fmtPrice = (n: number) =>
  n.toLocaleString("ru-RU", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

export const distance = (price: number, target: number) =>
  price > 0
    ? Math.abs(((target - price) / price) * 100)
        .toFixed(2)
        .replace(".", ",") + "%"
    : "—";

export function AutoClock({ lastUpdated, className = "" }: { lastUpdated?: number | null; className?: string }) {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!now) return null;
  const seconds = 600 - (Math.floor(now / 1000) % 600);
  const nextClose = (Math.floor(now / 14400000) + 1) * 14400000;
  const stale = typeof lastUpdated === "number" && lastUpdated > 0 && now - lastUpdated > 25 * 60_000;
  const statusColor = stale ? "text-[#F59E0B]" : lastUpdated === 0 ? "text-[#8E95A2]" : "text-[#10B981]";
  const statusText = stale
    ? "Задержка проверок (>25 мин)"
    : lastUpdated === 0
      ? "Ожидание первого цикла"
      : "Расписание · каждые 10 минут";
  return (
    <div className={`flex flex-wrap gap-x-4 gap-y-1.5 items-center text-xs text-[#8E95A2] ${className}`}>
      <span className={`inline-flex items-center gap-1.5 ${statusColor} font-medium`}>
        <Clock size={13} className="shrink-0" />
        {statusText}
      </span>
      <span>
        Плановая проверка через{" "}
        <b className="font-mono tabular-nums text-[#F3F4F6] font-medium">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </b>
      </span>
      <span>
        Закрытие 4ч свечи в{" "}
        <span className="font-mono tabular-nums text-[#F3F4F6]">
          {new Date(nextClose).toLocaleTimeString("ru-RU", {
            hour: "2-digit",
            minute: "2-digit",
          })}
        </span>
      </span>
    </div>
  );
}
