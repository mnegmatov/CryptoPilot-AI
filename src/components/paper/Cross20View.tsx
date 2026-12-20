"use client";

import { AutoClock, distance, fmtPrice } from "./AutoClock";
import { useEffect, useRef, useState } from "react";
import {
  Activity,
  RefreshCw,
  ArrowUpRight,
  Radio,
  History,
} from "lucide-react";
import type { ShadowAccount } from "@/core/paper/shadow";
import type { BreakoutAccount } from "@/core/breakout-paper/types";
import type { PersistentPaperAccount } from "@/core/paper/storage";
import type { WatchlistAsset } from "@/core/data/market-feed";
import { compareAccount } from "@/core/paper/comparison";

const bots = ["Cross20", "Model D", "Breakout"] as const;
const paths = ["/api/paper/cross20", "/api/paper", "/api/breakout"];
const symbols = ["BTCUSDT", "ETHUSDT", "SOLUSDT"];
const number = (v: number) =>
  v.toLocaleString("ru-RU", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
const signed = (v: number) =>
  (v >= 0.005 ? "+" : "") + number(Math.abs(v) < 0.005 ? 0 : v);
const color = (v: number) =>
  Math.abs(v) < 0.005
    ? "text-slate-200"
    : v > 0
      ? "text-emerald-400"
      : "text-rose-400";
const date = (v?: number) =>
  v
    ? new Date(v).toLocaleString("ru-RU", {
        dateStyle: "short",
        timeStyle: "medium",
      })
    : "—";
const reason: Record<string, string> = {
  STOP_LOSS: "Стоп",
  STOP_LOSS_HIT: "Стоп",
  TRAILING_STOP_HIT: "Трейлинг",
  TAKE_PROFIT_HIT: "Цель",
  CHANNEL_EXIT: "Выход из канала",
  MANUAL: "Вручную",
  MANUAL_CLOSE: "Вручную",
};
type Account = PersistentPaperAccount | BreakoutAccount | ShadowAccount;
type Feed = { account?: Account; error?: string };
const panel = "rounded-xl border border-[#222c40] bg-[#0e141f]";
const muted = "text-xs text-slate-400";

export function Cross20View({
  watchlist,
  marketTime,
}: {
  watchlist: WatchlistAsset[];
  marketTime: number | null;
}) {
  const [feeds, setFeeds] = useState<Feed[]>([]);
  const [selected, setSelected] = useState(0);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(Date.now);
  const [ticks, setTicks] = useState<
    Record<string, { price: number; time: number }>
  >({});
  const refresh = useRef(() => {});
  useEffect(() => {
    let stopped = false,
      running = false;
    const controller = new AbortController();
    async function read() {
      if (stopped || running || document.hidden) return;
      running = true;
      setBusy(true);
      await Promise.all(
        paths.map(async (path, i) => {
          let result: Feed;
          try {
            const res = await fetch(path, {
              cache: "no-store",
              signal: AbortSignal.any([
                controller.signal,
                AbortSignal.timeout(12000),
              ]),
            });
            const data = await res.json();
            if (
              !data.account ||
              !Number.isFinite(data.account.equity) ||
              !Array.isArray(data.account.positions) ||
              !Array.isArray(data.account.tradeHistory)
            )
              throw Error();
            result = {
              account: data.account,
              error: res.ok ? undefined : "Данные устарели",
            };
          } catch {
            result = { error: "Нет связи со счётом" };
          }
          if (!stopped)
            setFeeds((old) => {
              const next = [...old];
              next[i] = {
                ...result,
                account: result.account ?? old[i]?.account,
              };
              return next;
            });
        }),
      );
      running = false;
      if (!stopped) setBusy(false);
    }
    refresh.current = read;
    void read();
    const timer = setInterval(read, 15000);
    const clock = setInterval(() => setNow(Date.now()), 1000);
    document.addEventListener("visibilitychange", read);
    return () => {
      stopped = true;
      controller.abort();
      clearInterval(timer);
      clearInterval(clock);
      document.removeEventListener("visibilitychange", read);
    };
  }, []);
  useEffect(() => {
    let ws: WebSocket | undefined,
      retry: ReturnType<typeof setTimeout>,
      stopped = false;
    function connect() {
      try {
        ws = new WebSocket(
          "wss://stream.binance.com:443/stream?streams=" +
            symbols.map((s) => s.toLowerCase() + "@miniTicker").join("/"),
        );
        ws.onmessage = (e) => {
          try {
            const { s, c, E } = JSON.parse(e.data).data;
            if (
              symbols.includes(s) &&
              Number.isFinite(+c) &&
              +c > 0 &&
              Math.abs(Date.now() - E) < 15000
            )
              setTicks((old) => ({ ...old, [s]: { price: +c, time: E } }));
          } catch {
            /* use the REST quote */
          }
        };
        ws.onclose = () => {
          if (!stopped) retry = setTimeout(connect, 15000);
        };
      } catch {
        /* REST remains available */
      }
    }
    connect();
    return () => {
      stopped = true;
      clearTimeout(retry);
      ws?.close();
    };
  }, []);
  const prices: Record<string, number> = {};
  if (marketTime && now - marketTime < 35000)
    for (const w of watchlist)
      if (w.lastPrice > 0) prices[w.symbol] = w.lastPrice;
  let live = 0;
  for (const s of symbols)
    if (ticks[s] && now - ticks[s].time < 12000) {
      prices[s] = ticks[s].price;
      live++;
    }
  const cross = feeds[0]?.account as ShadowAccount | undefined;
  const stats = bots.map((_, i) =>
    feeds[i]?.account ? compareAccount(feeds[i].account!, prices) : null,
  );
  const current = stats[selected];
  const status =
    live === 3
      ? "Поток котировок"
      : symbols.every((s) => prices[s])
        ? "Резервные котировки"
        : "Часть цен недоступна";
  return (
    <div className="flex-1 overflow-y-auto min-h-0">
      <div className="mx-auto max-w-7xl p-3 sm:p-6 space-y-5 text-slate-100 tabular-nums pb-16">
        <div className="flex flex-wrap gap-3 justify-between items-center">
          <div>
            <div className="flex items-center gap-3">
              <Activity className="text-emerald-400" />
              <h1 className="text-2xl font-semibold">Cross20</h1>
              <span className="rounded bg-emerald-400/10 px-2 py-1 text-[11px] font-semibold text-emerald-300">
                ДЕМО · 4Ч
              </span>
            </div>
            <p className={muted + " mt-2"}>
              EMA 20/50 · Трейлинг по 20 свечам · Риск до 0,4% на вход
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span className={muted + " flex items-center gap-2"}>
              <Radio
                size={16}
                className={live === 3 ? "text-emerald-400" : "text-amber-400"}
              />
              {status}
            </span>
            <button
              onClick={() => refresh.current()}
              disabled={busy}
              aria-label="Обновить счета"
              className="p-3 rounded-lg bg-slate-800 hover:bg-slate-700"
            >
              <RefreshCw size={18} className={busy ? "animate-spin" : ""} />
            </button>
          </div>
        </div>
        <section className={panel + " p-4"}>
          <div className="flex flex-wrap gap-2 justify-between items-center">
            <h2 className="font-semibold">Сигналы Cross20</h2>
            <span className={muted}>
              Последний цикл · {date(cross?.lastUpdated)}
            </span>
          </div>
          <AutoClock />
          <p className="text-xs text-slate-400">
            Только LONG · EMA20 должна пересечь EMA50 снизу вверх на закрытии
            4ч. Вход возможен в первые 20 минут следующей свечи.
          </p>
          <div className="grid gap-3 md:grid-cols-3 mt-4">
            {symbols.map((s) => {
              const signal = cross?.signals?.[s];
              const open = cross?.positions.find((p) => p.asset === s);
              const levels = cross?.averages?.[s];
              // Solve EMA20(next close) = EMA50(next close).
              const threshold = levels
                ? ((1 - 2 / 51) * levels.slow - (1 - 2 / 21) * levels.fast) /
                  (2 / 21 - 2 / 51)
                : 0;
              return (
                <div
                  key={s}
                  className="grid grid-cols-2 items-center gap-2 border-l-2 border-slate-700 pl-3"
                >
                  <div className="text-sm font-semibold">
                    {s.slice(0, -4)}
                    <span className={muted}> / USDT</span>
                    <div className="font-mono font-normal mt-1">
                      {prices[s] ? number(prices[s]) : "—"}
                    </div>
                  </div>
                  <span className={open ? "text-emerald-300 text-xs" : muted}>
                    {open
                      ? "Позиция открыта"
                      : signal === "WAIT"
                        ? "Нет пересечения"
                        : signal === "SKIPPED"
                          ? "Вход пропущен"
                          : signal === "OPENED"
                            ? "Вход выполнен"
                            : "—"}
                  </span>
                  {levels && (
                    <div className="col-span-2 text-xs leading-relaxed text-slate-400">
                      <div className="text-slate-200">
                        {levels.fast > levels.slow
                          ? "Восходящий"
                          : levels.fast < levels.slow
                            ? "Нисходящий"
                            : "Нейтральный"}{" "}
                        тренд · EMA20 {fmtPrice(levels.fast)} / EMA50{" "}
                        {fmtPrice(levels.slow)}
                      </div>
                      {open ? (
                        <>
                          Стоп {fmtPrice(open.stopLoss)} · до стопа{" "}
                          {distance(prices[s], open.stopLoss)}
                        </>
                      ) : levels.fast > levels.slow ? (
                        "EMA20 уже выше EMA50. Ждём возврата к EMA50 и нового пересечения вверх."
                      ) : (
                        <>
                          Для сигнала нужно закрытие выше {fmtPrice(threshold)}{" "}
                          USDT ·{" "}
                          {prices[s] > threshold
                            ? "цена выше порога, ждём закрытия"
                            : "до порога " + distance(prices[s], threshold)}
                        </>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>
        <section>
          <h2 className="font-semibold text-lg">
            Сравнение ботов <span className={muted}>· USDT</span>
          </h2>
          <p className={muted + " mt-1 mb-3"}>
            С начала работы каждого счёта. Периоды различаются. Выберите бота,
            чтобы увидеть его сделки.
          </p>
          <div className="grid gap-3 md:grid-cols-3">
            {bots.map((name, i) => {
              const a = feeds[i]?.account,
                m = stats[i];
              const warning =
                feeds[i]?.error ||
                (a && now - a.lastUpdated > 1500000 ? "Данные устарели" : null);
              return (
                <button
                  aria-pressed={i === selected}
                  key={name}
                  onClick={() => setSelected(i)}
                  className={
                    panel +
                    " p-4 text-left transition-colors hover:bg-slate-800/80 " +
                    (selected === i
                      ? "ring-1 ring-emerald-400 !bg-emerald-400/[0.05]"
                      : "")
                  }
                >
                  <span className="flex justify-between items-center font-semibold">
                    {name}
                    <ArrowUpRight
                      size={17}
                      className={
                        selected === i ? "text-emerald-400" : "text-slate-500"
                      }
                    />
                  </span>
                  {m && (
                    <>
                      <span className="flex items-baseline flex-wrap gap-2 mt-3">
                        <span className="text-2xl font-medium">
                          {number(m.equity)}
                        </span>
                        <span className={color(m.percent) + " text-sm"}>
                          {signed(m.percent)}%
                        </span>
                      </span>
                      <span className={muted}>
                        Капитал · старт {number(a!.initialBalance)}
                      </span>
                      <span className="grid gap-2 text-sm border-t border-slate-700/60 mt-3 pt-3">
                        {(
                          [
                            ["Итого", m.profit],
                            ["Закрытые сделки", m.closed],
                            ["Открытые позиции", m.open],
                          ] as const
                        ).map(([label, v]) => (
                          <span
                            className="flex justify-between gap-1"
                            key={label}
                          >
                            <span className={muted}>{label}</span>
                            <span className={color(v)}>{signed(v)}</span>
                          </span>
                        ))}
                        <span className={muted + " flex justify-between"}>
                          Закрыто / прибыльных
                          <span>
                            {m.trades.length} /{" "}
                            {m.winRate === null ? "—" : number(m.winRate) + "%"}
                          </span>
                        </span>
                      </span>
                      <span className={muted + " block mt-3"}>
                        {date(a?.lastUpdated)}
                      </span>
                    </>
                  )}
                  {!m && !warning && <span className={muted}>Загрузка…</span>}
                  {(warning || m?.positions.some((p) => !p.quoted)) && (
                    <span className="block text-xs mt-2 text-amber-300">
                      {warning || "Часть цен взята из снимка счёта"}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>
        {current && (
          <section className={panel + " p-4 space-y-4"}>
            <h2 className="font-semibold">
              {bots[selected]} · Открытые позиции ({current.positions.length})
            </h2>
            {!current.positions.length && (
              <p className={muted}>Открытых позиций нет.</p>
            )}
            {current.positions.map((p) => (
              <div
                key={p.id}
                className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-sm border-t border-slate-700 pt-3"
              >
                <div>
                  {p.symbol} · {p.side}
                  <div className={muted}>{date(p.time)}</div>
                </div>
                <div>
                  <div className={muted}>Объём</div>
                  {p.units.toFixed(6)}
                </div>
                <div>
                  <div className={muted}>Вход</div>
                  {number(p.entry)}
                </div>
                <div>
                  <div className={muted}>{p.quoted ? "Сейчас" : "Снимок"}</div>
                  {number(p.price)}
                </div>
                <div>
                  <div className={muted}>Стоп</div>
                  {number(p.stop)}
                </div>
                <div className={color(p.net)}>
                  <div className={muted}>Результат</div>
                  {signed(p.net)}
                </div>
              </div>
            ))}
            <h2 className="flex items-center gap-2 font-semibold pt-4 border-t border-slate-700">
              <History size={17} />
              История сделок ({current.trades.length})
            </h2>
            {!current.trades.length && (
              <p className={muted}>
                Здесь появятся сделки после закрытия позиции.
              </p>
            )}
            {current.trades.map((t) => (
              <div
                key={t.id}
                className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-sm border-t border-slate-800 pt-3"
              >
                <div>
                  {t.symbol} · {t.side}
                  <div className={muted}>
                    {reason[t.reason ?? ""] ?? t.reason}
                  </div>
                </div>
                <div>
                  {number(t.entry)}
                  <div className={muted}>Вход · {date(t.time)}</div>
                </div>
                <div>
                  {t.exit ? number(t.exit) : "—"}
                  <div className={muted}>Выход · {date(t.end)}</div>
                </div>
                <div>
                  {number(t.fees)}
                  <div className={muted}>Комиссии</div>
                </div>
                <div className={color(t.pnl)}>
                  {signed(t.pnl)}
                  <div className={muted}>Чистый результат</div>
                </div>
              </div>
            ))}
          </section>
        )}
        <p className={muted + " leading-relaxed"}>
          Счета и резервные цены обновляются каждые 15 секунд. Боты проверяют
          рынок каждые 10 минут. Открытые позиции оценены по доступным ценам с
          учётом комиссии входа. Время местное.
        </p>
      </div>
    </div>
  );
}
