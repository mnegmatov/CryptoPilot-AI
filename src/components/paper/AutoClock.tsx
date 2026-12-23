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

export function AutoClock() {
  const [now, setNow] = useState(0);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  if (!now) return null;
  const seconds = 600 - (Math.floor(now / 1000) % 600);
  const nextClose = (Math.floor(now / 14400000) + 1) * 14400000;
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1.5 items-center text-xs text-[#8E95A2] my-2.5">
      <span className="inline-flex items-center gap-1.5 text-[#10B981] font-medium">
        <Clock size={13} className="shrink-0" />
        Расписание · каждые 10 минут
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
