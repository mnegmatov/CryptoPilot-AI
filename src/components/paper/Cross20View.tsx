"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, History, Radio, RefreshCw } from "lucide-react";
import { TradeArchive } from "./TradeArchive";
import { AutoClock, distance, fmtPrice } from "./AutoClock";
import type { ShadowAccount } from "@/core/paper/shadow";
import type { BreakoutAccount } from "@/core/breakout-paper/types";
import type { PersistentPaperAccount } from "@/core/paper/storage";
import type { WatchlistAsset } from "@/core/data/market-feed";
import { compareAccount } from "@/core/paper/comparison";
import { BOT_UNIVERSE } from "@/core/paper/universe";

const bots = ["Cross20", "Model D", "Breakout"] as const;
const paths = ["/api/paper/cross20", "/api/paper", "/api/breakout"];
const symbols: readonly string[] = BOT_UNIVERSE;

const number = (v: number) =>
  v.toLocaleString("ru-RU", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });

const signed = (v: number) =>
  (v >= 0.005 ? "+" : "") + number(Math.abs(v) < 0.005 ? 0 : v);

const color = (v: number) =>
  Math.abs(v) < 0.005
    ? "text-[#F3F4F6]"
    : v > 0
      ? "text-[#10B981]"
      : "text-[#F43F5E]";

const date = (v?: number) =>
  v
    ? new Date(v).toLocaleString("ru-RU", {
        dateStyle: "medium",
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

export function Cross20View({
  shortOnly = false,
  watchlist,
  marketTime,
}: {
  shortOnly?: boolean;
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
  const details = useRef<HTMLElement>(null);
  const refresh = useRef(() => {});

  useEffect(() => {
    let stopped = false;
    let running = false;
    const controller = new AbortController();

    async function read() {
      if (stopped || running || document.hidden) return;
      running = true;
      setBusy(true);
      if (shortOnly) {
        try {
          const res = await fetch("/api/paper/shorts", {
            cache:"no-store", signal:AbortSignal.any([controller.signal,AbortSignal.timeout(12000)])
          });
          const data = await res.json();
          if (!res.ok || (!data.pending && !bots.every((_,i)=>Number.isFinite(data.accounts?.[i]?.equity)))) throw Error();
          if (!stopped) setFeeds(bots.map((_,i)=>data.pending
            ? {error:"Ожидание первого запуска"} : {account:data.accounts[i]}));
        } catch {
          if (!stopped) setFeeds(old=>bots.map((_,i)=>({...old[i],error:"Нет связи со счётом"})));
        }
      } else await Promise.all(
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
        })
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
  }, [shortOnly]);

  useEffect(() => {
    let ws: WebSocket | undefined;
    let retry: ReturnType<typeof setTimeout>;
    let stopped = false;

    function connect() {
      try {
        ws = new WebSocket(
          "wss://stream.binance.com:443/stream?streams=" +
            symbols.map((s) => s.toLowerCase() + "@miniTicker").join("/")
        );
        ws.onmessage = (e) => {
          try {
            const { s, c, E } = JSON.parse(e.data).data;
            if (
              symbols.includes(s) &&
              Number.isFinite(+c) &&
              +c > 0 &&
              Math.abs(Date.now() - E) < 15000
            ) {
              setTicks((old) => ({ ...old, [s]: { price: +c, time: E } }));
            }
          } catch {
            /* use REST quote */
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
  if (marketTime && now - marketTime < 35000) {
    for (const w of watchlist) {
      if (w.lastPrice > 0) prices[w.symbol] = w.lastPrice;
    }
  }
  let live = 0;
  for (const s of symbols) {
    if (ticks[s] && now - ticks[s].time < 12000) {
      prices[s] = ticks[s].price;
      live++;
    }
  }

  const cross = feeds[0]?.account as ShadowAccount | undefined;
  const stats = bots.map((_, i) =>
    feeds[i]?.account ? compareAccount(feeds[i].account!, prices) : null
  );
  const current = stats[selected];
  const status =
    live === symbols.length
      ? "Поток котировок"
      : symbols.some((s) => prices[s])
        ? "Резервные котировки"
        : "Часть цен недоступна";

  return (
    <div className="flex-1 overflow-y-auto terminal-panel-scroll bg-[#0C0D0F] min-h-0 w-full max-w-full min-w-0">
      <div className="mx-auto max-w-7xl p-3.5 sm:p-5 lg:p-6 pb-[max(1.5rem,env(safe-area-inset-bottom))] space-y-5 text-[#F3F4F6] tabular-nums">
        {/* Header */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-[#24272E] pb-4">
          <div className="space-y-1">
            <div className="flex items-center gap-2.5 flex-wrap">
              <h1 className="text-lg font-semibold tracking-tight text-[#F3F4F6]">
                {shortOnly ? "На падение" : "Cross20"} · Сравнение 3 ботов
              </h1>
              <span className="text-[11px] font-mono text-[#F59E0B] bg-[#F59E0B]/10 border border-[#F59E0B]/30 px-2 py-0.5 rounded">
                4H · {shortOnly ? "SHORT" : "LONG"}
              </span>
            </div>
            <p className="text-xs text-[#8E95A2]">
              {shortOnly ? "Демо · Отдельные счета по 10 000 USDT · Без фандинга и ликвидаций" : "EMA 20/50 · Трейлинг по 20 свечам · Риск до 0,4% на вход"}
            </p>
          </div>
          <div className="flex items-center gap-3 self-start sm:self-auto">
            <span className="text-xs text-[#8E95A2] flex items-center gap-1.5">
              <Radio
                size={14}
                className={live >= 3 ? "text-[#10B981]" : "text-[#F59E0B]"}
              />
              {status}
            </span>
            <button
              type="button"
              onClick={() => refresh.current()}
              disabled={busy}
              aria-label="Обновить счета"
              className="min-h-[44px] min-w-[44px] sm:min-h-[38px] sm:min-w-[38px] flex items-center justify-center rounded-md bg-[#131518] hover:bg-[#1A1D22] border border-[#24272E] text-[#8E95A2] hover:text-[#F3F4F6] transition-colors active:scale-95 disabled:opacity-50"
            >
              <RefreshCw size={15} className={busy ? "animate-spin text-[#F59E0B]" : ""} />
            </button>
          </div>
        </div>

        {shortOnly ? (
          <section className="rounded-lg border border-[#24272E] bg-[#131518] p-4 text-xs space-y-2">
            <h2 className="font-semibold">Условия входа в SHORT</h2>
            <AutoClock lastUpdated={cross?.lastUpdated} />
            <p className="text-[#AEB6C3]">Сигнал проверяется по закрытой свече. Чем ниже цена относительно входа, тем лучше результат SHORT. В расчёте учтена комиссия входа.</p>
            <p className="text-[#AEB6C3]">Старт наблюдения · {date(cross?.startedAt)}</p>
          </section>
        ) : (
        <section className="rounded-lg border border-[#24272E] bg-[#131518] p-4">
          <div className="flex flex-wrap gap-2 justify-between items-center">
            <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
              Сигналы Cross20
            </h2>
            <span className="text-xs text-[#8E95A2]">
              Последний цикл ·{" "}
              <span className="font-mono text-[#F3F4F6]">{date(cross?.lastUpdated)}</span>
            </span>
          </div>
          <AutoClock lastUpdated={cross?.lastUpdated} className="my-2" />
          <p className="text-xs text-[#8E95A2] leading-relaxed">
            Только LONG · EMA20 должна пересечь EMA50 снизу вверх на закрытии
            4ч. Вход возможен в первые 45 минут следующей свечи.
          </p>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 mt-4 pt-4 border-t border-[#24272E]">
            {symbols.map((s) => {
              const signal = cross?.signals?.[s];
              const open = cross?.positions.find((p) => p.asset === s);
              const levels = cross?.averages?.[s];
              const threshold = levels
                ? ((1 - 2 / 51) * levels.slow - (1 - 2 / 21) * levels.fast) /
                  (2 / 21 - 2 / 51)
                : 0;

              return (
                <div
                  key={s}
                  className={`border-l-2 pl-3 space-y-1.5 ${
                    open
                      ? "border-[#10B981]"
                      : signal === "OPENED"
                        ? "border-[#F59E0B]"
                        : "border-[#323640]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div>
                      <span className="text-sm font-semibold text-[#F3F4F6]">
                        {s.slice(0, -4)}
                      </span>
                      <span className="text-xs text-[#5F6673]">/USDT</span>
                      <div className="font-mono tabular-nums text-sm text-[#F3F4F6] mt-0.5">
                        {prices[s] ? `$${number(prices[s])}` : "—"}
                      </div>
                    </div>
                    <span
                      className={`text-[10px] font-mono px-1.5 py-0.5 rounded border whitespace-nowrap ${
                        open
                          ? "bg-[#10B981]/12 text-[#10B981] border-[#10B981]/30"
                          : signal === "OPENED"
                            ? "bg-[#F59E0B]/12 text-[#F59E0B] border-[#F59E0B]/30"
                            : "bg-[#1A1D22] text-[#8E95A2] border-[#24272E]"
                      }`}
                    >
                      {open
                        ? "В ПОЗИЦИИ"
                        : signal === "WAIT"
                          ? "НЕТ СИГНАЛА"
                          : signal === "SKIPPED"
                            ? "ПРОПУЩЕН"
                            : signal === "OPENED"
                              ? "ЗАКРЫТА"
                              : "—"}
                    </span>
                  </div>
                  {levels && (
                    <div className="text-xs leading-relaxed text-[#8E95A2] space-y-0.5">
                      <div className="text-[#CBD5E1]">
                        {levels.fast > levels.slow
                          ? "Восходящий"
                          : levels.fast < levels.slow
                            ? "Нисходящий"
                            : "Нейтральный"}{" "}
                        тренд ·{" "}
                        <span className="font-mono tabular-nums text-[11px]">
                          EMA20 {fmtPrice(levels.fast)} / EMA50 {fmtPrice(levels.slow)}
                        </span>
                      </div>
                      <p>
                        {open ? (
                          <>
                            Стоп{" "}
                            <span className="font-mono text-[#F43F5E]">
                              {fmtPrice(open.stopLoss)}
                            </span>{" "}
                            · до стопа {distance(prices[s], open.stopLoss)}
                          </>
                        ) : levels.fast > levels.slow ? (
                          "EMA20 выше EMA50. Ждём возврата к EMA50 и нового пересечения вверх."
                        ) : (
                          <>
                            Для входа нужно закрытие выше{" "}
                            <span className="font-mono text-[#F59E0B]">
                              {fmtPrice(threshold)}
                            </span>{" "}
                            USDT ·{" "}
                            {prices[s] > threshold
                              ? "цена выше порога, ждём закрытия"
                              : "до порога " + distance(prices[s], threshold)}
                          </>
                        )}
                      </p>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </section>)}

        {/* Bot Comparison Cards */}
        <section className="space-y-3">
          <div>
            <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
              Сравнение ботов <span className="text-[#5F6673] font-normal">· USDT</span>
            </h2>
            <p className="text-xs text-[#8E95A2] mt-0.5">
              Нажмите на карточку, чтобы увидеть позиции и историю ниже. Цены меняются в реальном времени, снимок счёта — раз в 10 минут.
            </p>
          </div>
          <div className="grid gap-3 md:grid-cols-3">
            {bots.map((name, i) => {
              const a = feeds[i]?.account;
              const m = stats[i];
              const isSelected = selected === i;
              const warning =
                feeds[i]?.error ||
                (a && now - a.lastUpdated > 1500000 ? "Данные устарели" : null);

              return (
                <button
                  type="button"
                  aria-pressed={isSelected}
                  disabled={!m}
                  key={name}
                  onClick={() => {
                    setSelected(i);
                    requestAnimationFrame(() => details.current?.scrollIntoView({block:"start"}));
                  }}
                  className={`rounded-lg border p-4 text-left transition-colors active:scale-[0.99] ${
                    isSelected
                      ? "bg-[#1A1D22] border-[#F59E0B]"
                      : "bg-[#131518] border-[#24272E] hover:bg-[#1A1D22]/60 hover:border-[#323640]"
                  }`}
                >
                  <span className="flex justify-between items-center text-sm font-semibold text-[#F3F4F6]">
                    {name} · {shortOnly ? "SHORT" : "LONG"}
                    <ArrowUpRight
                      size={16}
                      className={isSelected ? "text-[#F59E0B]" : "text-[#5F6673]"}
                    />
                  </span>
                  {m && (
                    <>
                      <span className="flex items-baseline flex-wrap gap-2 mt-2.5">
                        <span className="text-xl font-mono tabular-nums font-semibold text-[#F3F4F6]">
                          ${number(m.equity)}
                        </span>
                        <span className={`font-mono tabular-nums text-xs font-semibold ${color(m.percent)}`}>
                          {signed(m.percent)}%
                        </span>
                      </span>
                      <span className="text-[11px] text-[#939BAC] block mt-0.5">
                        Старт <span className="font-mono">${number(a!.initialBalance)}</span>
                      </span>
                      <span className="grid gap-1.5 text-xs border-t border-[#24272E] mt-3 pt-3">
                        {(
                          [
                            ["Итого", m.profit],
                            ["Итог закрытых", m.closed],
                            ["По открытым (" + m.positions.length + ")", m.open],
                          ] as const
                        ).map(([label, v]) => (
                          <span className="flex justify-between gap-2" key={label}>
                            <span className="text-[#8E95A2]">{label}</span>
                            <span className={`font-mono tabular-nums font-medium ${color(v)}`}>
                              {signed(v)}
                            </span>
                          </span>
                        ))}
                        <span className="flex justify-between gap-2 text-[#8E95A2]">
                          <span>Закрыто / винрейт</span>
                          <span className="font-mono tabular-nums text-[#F3F4F6]">
                            {m.trades.length} /{" "}
                            {m.winRate === null ? "—" : number(m.winRate) + "%"}
                          </span>
                        </span>
                      </span>
                      <span className="block mt-3 text-xs leading-relaxed text-[#B9C1CD]">
                        {!warning && !m.positions.length && <b>{m.trades.length ? "Вне рынка. " : "Сделок пока нет. "}</b>}
                        {i===0 ? "Вход при пересечении EMA20 и EMA50 " + (shortOnly ? "сверху вниз" : "снизу вверх")
                          : i===1 ? (shortOnly ? "Нисходящий тренд, возврат к EMA20 и закрытие ниже неё" : "Восходящий тренд, откат к EMA20 и закрытие выше неё")
                          : "Пробой " + (shortOnly ? "минимума" : "максимума") + " 20 свечей при объёме от 1,2× среднего"}
                      </span>
                      {shortOnly && (
                        <span className="flex items-center justify-between gap-2 text-[11px] font-mono text-[#8E95A2] mt-2 pt-2 border-t border-[#24272E]">
                          <span>Открытых SHORT: {m.positions.length}</span>
                          <span>В ожидании: {Math.max(0, symbols.length - m.positions.length)}</span>
                        </span>
                      )}
                      <span className="text-[11px] font-mono text-[#939BAC] block mt-3">
                        Снимок · {date(a?.lastUpdated)}
                      </span>
                    </>
                  )}
                  {!m && !warning && (
                    <span className="text-xs text-[#8E95A2] block mt-2">Загрузка…</span>
                  )}
                  {(warning || m?.positions.some((p) => !p.quoted)) && (
                    <span className="block text-[11px] mt-2 text-[#F59E0B]">
                      {warning || "Часть цен взята из снимка счёта"}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </section>

        {/* Selected Bot Positions & History */}
        {current && (
          <section ref={details} className="rounded-lg border border-[#24272E] bg-[#131518] p-4 space-y-4">
            <h2 className="text-[13px] font-semibold text-[#F3F4F6]">
              {bots[selected]} · Открытые позиции ({current.positions.length})
            </h2>
            {shortOnly && feeds[selected]?.account && (
              <div className="rounded-md border border-[#24272E] bg-[#0C0D0F] p-3 space-y-2">
                <div className="text-[11px] font-medium text-[#8E95A2]">Статус монет ({bots[selected]} · SHORT)</div>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-1.5 text-xs">
                  {symbols.map((symbol) => {
                    const accSel = feeds[selected]!.account!;
                    const t = (accSel as BreakoutAccount).telemetries?.[symbol];
                    const sig = (accSel as ShadowAccount).signals?.[symbol];
                    const open = current.positions.some((p) => p.symbol === symbol);
                    const label = open
                      ? "Открыт SHORT"
                      : t?.cooldownRemainingBars
                        ? "Пауза"
                        : sig === "SKIPPED" || t?.pendingSignal
                          ? "Без входа"
                          : sig === "OPENED"
                            ? "Закрыта"
                            : "Ожидание";
                    return (
                      <div key={symbol} className="flex items-center justify-between gap-2 py-0.5 border-b border-[#24272E]/40">
                        <span className="font-mono text-[#CBD5E1]">{symbol.replace("USDT", "")}</span>
                        <span className={`text-[11px] ${open ? "text-[#F43F5E] font-medium" : "text-[#8E95A2]"}`}>
                          {label}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
            {!current.positions.length && (
              <p className="text-xs text-[#8E95A2]">Открытых позиций нет.</p>
            )}
            {current.positions.map((p) => (
              <div
                key={p.id}
                className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 text-xs border-t border-[#24272E] pt-3"
              >
                <div>
                  <span className="font-semibold text-[#F3F4F6]">
                    {p.symbol} · {p.side}
                  </span>
                  <div className="text-[11px] text-[#939BAC] font-mono mt-0.5">
                    Вход · {date(p.time)}
                  </div>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E95A2]">Объём</div>
                  <span className="font-mono tabular-nums text-[#F3F4F6]">
                    {p.units.toFixed(6)}
                  </span>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E95A2]">Вход</div>
                  <span className="font-mono tabular-nums text-[#F3F4F6]">
                    ${number(p.entry)}
                  </span>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E95A2]">
                    {p.quoted ? "Сейчас" : "Снимок"}
                  </div>
                  <span className="font-mono tabular-nums text-[#F3F4F6]">
                    ${number(p.price)}
                  </span>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E95A2]">Стоп</div>
                  <span className="font-mono tabular-nums text-[#F43F5E]">
                    ${number(p.stop)}
                  </span>
                </div>
                <div>
                  <div className="text-[11px] text-[#8E95A2]">Результат</div>
                  <span className={`font-mono tabular-nums font-semibold ${color(p.net)}`}>
                    {signed(p.net)}
                  </span>
                </div>
              </div>
            ))}

            <h2 className="flex items-center gap-2 text-[13px] font-semibold text-[#F3F4F6] pt-4 border-t border-[#24272E]">
              <History size={15} className="text-[#F59E0B]" />
              Текущий цикл · закрыто {current.trades.length}
            </h2>
            {!current.trades.length && (
              <p className="text-xs text-[#8E95A2]">
                Здесь появятся сделки после закрытия позиции.
              </p>
            )}
            {current.trades.map((t) => (
              <div
                key={t.id}
                className="grid grid-cols-2 lg:grid-cols-5 gap-3 text-xs border-t border-[#24272E]/70 pt-3"
              >
                <div>
                  <span className="font-semibold text-[#F3F4F6]">
                    {t.symbol} · {t.side}
                  </span>
                  <div className="text-[11px] text-[#8E95A2] mt-0.5">
                    {reason[t.reason ?? ""] ?? t.reason}
                  </div>
                </div>
                <div>
                  <span className="font-mono tabular-nums text-[#F3F4F6]">
                    ${number(t.entry)}
                  </span>
                  <div className="text-[11px] text-[#939BAC]">Вход · {date(t.time)}</div>
                </div>
                <div>
                  <span className="font-mono tabular-nums text-[#F3F4F6]">
                    {t.exit ? `$${number(t.exit)}` : "—"}
                  </span>
                  <div className="text-[11px] text-[#939BAC]">Выход · {date(t.end)}</div>
                </div>
                <div>
                  <span className="font-mono tabular-nums text-[#8E95A2]">
                    ${number(t.fees)}
                  </span>
                  <div className="text-[11px] text-[#939BAC]">Комиссии</div>
                </div>
                <div>
                  <span className={`font-mono tabular-nums font-semibold ${color(t.pnl)}`}>
                    {signed(t.pnl)}
                  </span>
                  <div className="text-[11px] text-[#939BAC]">Чистый результат</div>
                </div>
              </div>
            ))}
            <TradeArchive cycles={feeds[selected]?.account?.archive} />
          </section>
        )}

        <p className="text-[11px] text-[#939BAC] leading-relaxed">
          Сайт запрашивает счета и резервные цены каждые 15 секунд. Боты проверяют
          рынок каждые 10 минут. Открытые позиции оценены по доступным ценам с
          учётом комиссии входа. Время местное.
        </p>
      </div>
    </div>
  );
}
