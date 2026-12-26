import type { MacroEventItem } from "./types";

interface ScheduledMacroEvent {
  id: string;
  title: string;
  category: "FOMC" | "CPI" | "NFP";
  isoUtc: string;
}

/**
 * Curated high-impact US macro release schedule (FOMC rate decisions, CPI inflation, NFP payrolls).
 * All timestamps are UTC. Guard window: 3 hours before to 1 hour after release.
 */
const MACRO_SCHEDULE: ScheduledMacroEvent[] = [
  // Late 2026
  { id: "nfp-2026-12", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2026-12-04T13:30:00Z" },
  { id: "fomc-2026-12", title: "FOMC Rate Decision", category: "FOMC", isoUtc: "2026-12-09T19:00:00Z" },
  { id: "cpi-2026-12", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2026-12-10T13:30:00Z" },

  // 2027 — NFP (first Friday of each month, 13:30 UTC winter / 12:30 UTC summer)
  { id: "nfp-2027-01", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-01-08T13:30:00Z" },
  { id: "nfp-2027-02", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-02-05T13:30:00Z" },
  { id: "nfp-2027-03", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-03-05T13:30:00Z" },
  { id: "nfp-2027-04", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-04-02T12:30:00Z" },
  { id: "nfp-2027-05", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-05-07T12:30:00Z" },
  { id: "nfp-2027-06", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-06-04T12:30:00Z" },
  { id: "nfp-2027-07", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-07-02T12:30:00Z" },
  { id: "nfp-2027-08", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-08-06T12:30:00Z" },
  { id: "nfp-2027-09", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-09-03T12:30:00Z" },
  { id: "nfp-2027-10", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-10-01T12:30:00Z" },
  { id: "nfp-2027-11", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-11-05T12:30:00Z" },
  { id: "nfp-2027-12", title: "US Nonfarm Payrolls (NFP)", category: "NFP", isoUtc: "2027-12-03T13:30:00Z" },

  // 2027 — CPI (~mid-month, 13:30 UTC winter / 12:30 UTC summer)
  { id: "cpi-2027-01", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-01-13T13:30:00Z" },
  { id: "cpi-2027-02", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-02-10T13:30:00Z" },
  { id: "cpi-2027-03", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-03-10T13:30:00Z" },
  { id: "cpi-2027-04", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-04-14T12:30:00Z" },
  { id: "cpi-2027-05", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-05-12T12:30:00Z" },
  { id: "cpi-2027-06", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-06-10T12:30:00Z" },
  { id: "cpi-2027-07", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-07-14T12:30:00Z" },
  { id: "cpi-2027-08", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-08-11T12:30:00Z" },
  { id: "cpi-2027-09", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-09-15T12:30:00Z" },
  { id: "cpi-2027-10", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-10-13T12:30:00Z" },
  { id: "cpi-2027-11", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-11-10T13:30:00Z" },
  { id: "cpi-2027-12", title: "US CPI Inflation Release", category: "CPI", isoUtc: "2027-12-14T13:30:00Z" },

  // 2027 — FOMC rate decisions (19:00 UTC winter / 18:00 UTC summer)
  { id: "fomc-2027-01", title: "FOMC Rate Decision", category: "FOMC", isoUtc: "2027-01-27T19:00:00Z" },
  { id: "fomc-2027-03", title: "FOMC Rate Decision", category: "FOMC", isoUtc: "2027-03-17T18:00:00Z" },
  { id: "fomc-2027-04", title: "FOMC Rate Decision", category: "FOMC", isoUtc: "2027-04-28T18:00:00Z" },
  { id: "fomc-2027-06", title: "FOMC Rate Decision", category: "FOMC", isoUtc: "2027-06-09T18:00:00Z" },
  { id: "fomc-2027-07", title: "FOMC Rate Decision", category: "FOMC", isoUtc: "2027-07-28T18:00:00Z" },
  { id: "fomc-2027-09", title: "FOMC Rate Decision", category: "FOMC", isoUtc: "2027-09-15T18:00:00Z" },
  { id: "fomc-2027-10", title: "FOMC Rate Decision", category: "FOMC", isoUtc: "2027-10-27T18:00:00Z" },
  { id: "fomc-2027-12", title: "FOMC Rate Decision", category: "FOMC", isoUtc: "2027-12-08T19:00:00Z" },
];

export function getUpcomingMacroEvents(
  now = Date.now(),
  lookaheadDays = 21,
  schedule: ScheduledMacroEvent[] = MACRO_SCHEDULE
): MacroEventItem[] {
  const maxAheadMs = lookaheadDays * 86_400_000;
  const minBehindMs = -3_600_000; // keep active post-release window up to 1h

  const items: MacroEventItem[] = [];
  for (const ev of schedule) {
    const scheduledAt = Date.parse(ev.isoUtc);
    if (!Number.isFinite(scheduledAt)) continue;
    const diffMs = scheduledAt - now;
    if (diffMs < minBehindMs || diffMs > maxAheadMs) continue;

    const hoursUntil = Number((diffMs / 3_600_000).toFixed(1));
    const inGuardWindow = hoursUntil <= 3 && hoursUntil >= -1;
    items.push({
      id: ev.id,
      title: ev.title,
      category: ev.category,
      scheduledAt,
      impact: "HIGH",
      hoursUntil,
      inGuardWindow,
    });
  }

  items.sort((a, b) => a.scheduledAt - b.scheduledAt);
  return items;
}

export function evaluateMacroGuard(
  now = Date.now(),
  schedule: ScheduledMacroEvent[] = MACRO_SCHEDULE
): { activeMacroGuard: MacroEventItem | null; upcomingEvents: MacroEventItem[] } {
  const upcomingEvents = getUpcomingMacroEvents(now, 21, schedule);
  const activeMacroGuard = upcomingEvents.find((ev) => ev.inGuardWindow) ?? null;
  return { activeMacroGuard, upcomingEvents };
}
