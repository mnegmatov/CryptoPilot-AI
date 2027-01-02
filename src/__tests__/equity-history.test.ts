import { expect, it } from "vitest";
import { compactEquityHistory } from "../core/paper/equity-history";

it("keeps daily extrema and drawdown order while retaining every recent observation", () => {
  const day = 86_400_000;
  const old = [100, 98, 99, 120, 110, 105, 117].map((eq, i) => ({ t: day + i, eq }));
  const recent = [102, 101, 100].map((eq, i) => ({ t: 10 * day + i, eq }));
  const points = compactEquityHistory([...old, ...recent], (p) => p.t, (p) => p.eq, 10 * day);
  expect(points.map((p) => p.eq)).toEqual([100, 98, 120, 105, 117, 102, 101, 100]);
  expect(compactEquityHistory(points, (p) => p.t, (p) => p.eq, 10 * day)).toEqual(points);
});
