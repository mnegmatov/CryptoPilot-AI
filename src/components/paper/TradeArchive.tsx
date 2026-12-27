import type { TradeCycle } from "@/core/paper/archive";
import { fmtExitReason, fmtMoney, fmtSignedMoney, pnlColor } from "@/lib/format";

export function tradeDate(time?: number) {
  return time ? new Date(time).toLocaleString("ru-RU") : "—";
}

export function TradeDates({ start, end }: { start: number; end?: number }) {
  return (
    <div className="text-[11px] font-normal text-[#8E95A2] leading-relaxed">
      <div>Вход · {tradeDate(start)}</div>
      <div>Выход · {tradeDate(end)}</div>
    </div>
  );
}

export function TradeArchive({ cycles = [] }: { cycles?: TradeCycle[] }) {
  if (!cycles.length) return null;
  const count = cycles.reduce((n, c) => n + c.tradeHistory.length, 0);
  return (
    <section className="p-3.5 text-xs space-y-3 rounded-lg bg-[#131518] border border-[#24272E] text-[#F3F4F6]">
      <h3 className="font-semibold text-sm">Архив · закрыто {count}</h3>
      <p className="text-[#8E95A2]">
        Время местное. Архив не влияет на баланс и риск текущего цикла. Снимки могут быть неполными.
      </p>
      {cycles.map((c, index) => {
        const reset = c.source === "reset";
        return (
          <details key={c.recordedAt + "-" + index} className="rounded-md border border-[#323640]">
            <summary className="cursor-pointer p-3 text-[#F59E0B] min-h-[44px] flex items-center">
              {reset ? "Сброс" : "Снимок"} · {tradeDate(c.recordedAt)} · закрыто {c.tradeHistory.length}
              {c.positions.length > 0 && " · без выхода " + c.positions.length}
            </summary>
            {[...c.tradeHistory]
              .sort(
                (a, b) =>
                  ("exitTimestamp" in b ? b.exitTimestamp : b.closedAt ?? 0) -
                  ("exitTimestamp" in a ? a.exitTimestamp : a.closedAt ?? 0)
              )
              .map((t) => {
                const breakout = "netPnl" in t;
                const pnl = breakout ? t.netPnl : t.realizedPnl;
                const reason = breakout ? t.exitReason : t.closeReason;
                const fee = breakout ? t.fees : (t.openFee ?? 0) + (t.exitFee ?? 0);
                return (
                  <div key={t.id} className="border-t border-[#24272E] p-3 grid gap-2 md:grid-cols-3">
                    <div>
                      <b>
                        {t.asset} · {breakout ? t.direction : t.type}
                      </b>
                      <TradeDates
                        start={breakout ? t.entryTimestamp : t.openedAt}
                        end={breakout ? t.exitTimestamp : t.closedAt}
                      />
                    </div>
                    <div className="font-mono tabular-nums">
                      {fmtMoney(t.entryPrice)} → {t.exitPrice ? fmtMoney(t.exitPrice) : "—"}
                      <div className="font-sans text-[#8E95A2]">
                        {reason ? fmtExitReason(reason) : "—"} · Комиссии {fmtMoney(fee)}
                      </div>
                    </div>
                    <b className={`font-mono tabular-nums ${pnlColor(pnl)}`}>
                      {fmtSignedMoney(pnl)} USDT
                    </b>
                  </div>
                );
              })}
            {c.positions.map((p) => (
              <div key={p.id} className="border-t border-[#24272E] p-3 space-y-1">
                <b>
                  {p.asset} · {"direction" in p ? p.direction : p.type} · {fmtMoney(p.entryPrice)} USDT
                </b>
                <div className="text-[#CBD5E1]">
                  Вход · {tradeDate("entryTimestamp" in p ? p.entryTimestamp : p.openedAt)}
                </div>
                <div className="text-[#8E95A2]">
                  {reset
                    ? "Прервана сбросом без сделки выхода"
                    : "Выход неизвестен · на момент снимка позиция была открыта"}
                </div>
              </div>
            ))}
          </details>
        );
      })}
    </section>
  );
}
