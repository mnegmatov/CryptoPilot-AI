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
    <div className="flex flex-wrap gap-x-4 gap-y-1 items-center text-xs text-slate-400 my-3">
      <span className="flex items-center gap-1.5 text-emerald-300">
        <Clock size={14} />
        Автоматически · 24/7
      </span>
      <span>
        Следующая проверка по плану через{" "}
        <b className="font-mono text-slate-200">
          {Math.floor(seconds / 60)}:{String(seconds % 60).padStart(2, "0")}
        </b>
      </span>
      <span>
        Закрытие свечи 4ч в{" "}
        {new Date(nextClose).toLocaleTimeString("ru-RU", {
          hour: "2-digit",
          minute: "2-digit",
        })}{" "}
        по местному времени
      </span>
    </div>
  );
}
