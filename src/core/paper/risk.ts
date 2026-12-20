// Rolling realized losses and observed equity drawdown restrict new paper entries only.
export function allowEntry(equity: number, peak: number, history: {time: number; pnl: number}[], now: number) {
  if (!(equity > 0 && peak > 0 && equity > peak * 0.9)) return false;
  const day = 86400000;
  for (const [window, limit] of [[day, 0.015], [7 * day, 0.04]]) {
    const pnl = history.reduce((sum,t) => t.time > now - window && t.time <= now ? sum + t.pnl : sum, 0);
    if (pnl < 0 && -pnl >= (equity - pnl) * limit) return false;
  }
  return true;
}
