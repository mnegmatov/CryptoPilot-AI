import { describe, expect, it } from "vitest";
import { createInitialAiPilotAccount } from "../core/ai-pilot/storage";
import { evaluateNewEntryRisk } from "../core/ai-pilot/risk-manager";
import {
  classifyDerivativesCrowding,
  classifyExternalRiskDeterministic,
  detectMentionedAssets,
  evaluateMacroGuard,
  parseRssItems,
} from "../core/external";

describe("External Radar (News, Macro Guard, Derivatives & Risk Manager)", () => {
  it("parses RSS 2.0 CDATA and Atom feeds and detects mentioned assets", () => {
    const now = Date.parse("2026-12-26T20:00:00Z");
    const rssXml = `
      <rss><channel>
        <item>
          <title><![CDATA[Major Solana exploit drains $50M from DEX]]></title>
          <link>https://example.com/sol-exploit</link>
          <pubDate>Sat, 26 Dec 2026 19:00:00 GMT</pubDate>
        </item>
      </channel></rss>
    `;
    const atomXml = `
      <feed>
        <entry>
          <title>Bitcoin ETF inflow hits weekly record &amp; surges</title>
          <link href="https://example.com/btc-etf" />
          <updated>2026-12-26T18:30:00Z</updated>
        </entry>
      </feed>
    `;

    const solItems = parseRssItems(rssXml, "CoinDesk", now);
    expect(solItems).toHaveLength(1);
    expect(solItems[0].assets).toContain("SOLUSDT");
    expect(solItems[0].link).toBe("https://example.com/sol-exploit");

    const btcItems = parseRssItems(atomXml, "Decrypt", now);
    expect(btcItems).toHaveLength(1);
    expect(btcItems[0].title).toContain("& surges");
    expect(btcItems[0].assets).toContain("BTCUSDT");
    expect(btcItems[0].link).toBe("https://example.com/btc-etf");
  });

  it("activates macro guard window 2 hours before FOMC/CPI and stays clear 24 hours away", () => {
    const schedule = [
      { id: "fomc-test", title: "FOMC Rate Decision", category: "FOMC" as const, isoUtc: "2027-01-27T19:00:00Z" },
    ];
    const twoHoursBefore = Date.parse("2027-01-27T17:00:00Z");
    const dayBefore = Date.parse("2027-01-26T17:00:00Z");

    const guardActive = evaluateMacroGuard(twoHoursBefore, schedule);
    expect(guardActive.activeMacroGuard).not.toBeNull();
    expect(guardActive.activeMacroGuard!.category).toBe("FOMC");
    expect(guardActive.activeMacroGuard!.inGuardWindow).toBe(true);

    const guardClear = evaluateMacroGuard(dayBefore, schedule);
    expect(guardClear.activeMacroGuard).toBeNull();
    expect(guardClear.upcomingEvents).toHaveLength(1);
  });

  it("classifies Binance Futures derivatives crowding signals", () => {
    expect(
      classifyDerivativesCrowding({ oiChange4hPct: null, topLongShortRatio: null, takerBuySellRatio: null })
    ).toBe("UNAVAILABLE");
    expect(
      classifyDerivativesCrowding({ oiChange4hPct: 7.5, topLongShortRatio: 2.5, takerBuySellRatio: 1.4 })
    ).toBe("OVERHEATED_LONG");
    expect(
      classifyDerivativesCrowding({ oiChange4hPct: 6.2, topLongShortRatio: 0.5, takerBuySellRatio: 0.65 })
    ).toBe("OVERHEATED_SHORT");
    expect(
      classifyDerivativesCrowding({ oiChange4hPct: 1.2, topLongShortRatio: 1.1, takerBuySellRatio: 1.0 })
    ).toBe("NEUTRAL");
  });

  it("classifies fresh critical news as CRITICAL, stale critical news as ELEVATED, and macro guard as ELEVATED", () => {
    const now = Date.parse("2026-12-26T20:00:00Z");
    const baseInput = {
      macroEvents: [],
      activeMacroGuard: null,
      fearGreed: { score: 50, sentiment: "Neutral" },
      derivatives: {},
      now,
    };

    const crit = classifyExternalRiskDeterministic({
      ...baseInput,
      headlines: [
        {
          id: "h1",
          title: "Major crypto exchange hacked and halts withdrawals",
          source: "CoinDesk",
          link: "https://example.com/1",
          publishedAt: now - 30 * 60_000, // 30m old -> CRITICAL
          assets: ["ALL"],
        },
      ],
    });
    expect(crit.riskLevel).toBe("CRITICAL");
    expect(crit.blockNewEntries).toBe(true);
    expect(crit.riskMultiplier).toBe(0);
    expect(crit.blockedAssets).toContain("ALL");

    const staleCrit = classifyExternalRiskDeterministic({
      ...baseInput,
      headlines: [
        {
          id: "h2",
          title: "Major exchange hacked earlier today",
          source: "CoinDesk",
          link: "https://example.com/2",
          publishedAt: now - 8 * 3_600_000, // 8h old -> elevated, not full block
          assets: ["BTCUSDT"],
        },
      ],
    });
    expect(staleCrit.riskLevel).not.toBe("CRITICAL");

    const macroElevated = classifyExternalRiskDeterministic({
      ...baseInput,
      headlines: [],
      activeMacroGuard: {
        id: "fomc-1",
        title: "FOMC Rate Decision",
        category: "FOMC",
        scheduledAt: now + 2 * 3_600_000,
        impact: "HIGH",
        hoursUntil: 2,
        inGuardWindow: true,
      },
    });
    expect(macroElevated.riskLevel).toBe("ELEVATED");
    expect(macroElevated.riskMultiplier).toBe(0.5);
    expect(macroElevated.blockNewEntries).toBe(false);
  });

  it("blocks CRITICAL entries per asset scope and halves risk on ELEVATED in Risk Manager", () => {
    const now = Date.parse("2026-12-26T20:00:00Z");
    const acc = createInitialAiPilotAccount(now);
    const common = {
      account: acc,
      direction: "LONG" as const,
      entryPrice: 100,
      stopDist: 5,
      regime: "BULL" as const,
      btcCorrelation: 0.5,
      candleTimestamp: now - 4 * 3_600_000,
      now,
      quoteTimestamp: now,
      isHighVolBar: false,
    };

    const solCritical = classifyExternalRiskDeterministic({
      headlines: [
        {
          id: "h_sol",
          title: "Solana exploit drained liquidity pool",
          source: "Decrypt",
          link: "https://example.com/sol",
          publishedAt: now - 15 * 60_000,
          assets: ["SOLUSDT"],
        },
      ],
      macroEvents: [],
      activeMacroGuard: null,
      fearGreed: { score: 50, sentiment: "Neutral" },
      derivatives: {},
      now,
    });

    const solCheck = evaluateNewEntryRisk({ ...common, asset: "SOLUSDT", externalRadar: solCritical });
    expect(solCheck.allowed).toBe(false);
    expect(solCheck.reasonRu).toContain("CRITICAL");

    const btcCheck = evaluateNewEntryRisk({ ...common, asset: "BTCUSDT", externalRadar: solCritical });
    expect(btcCheck.allowed).toBe(true);

    const elevated = classifyExternalRiskDeterministic({
      headlines: [],
      macroEvents: [],
      activeMacroGuard: {
        id: "cpi-1",
        title: "US CPI Inflation Release",
        category: "CPI",
        scheduledAt: now + 3_600_000,
        impact: "HIGH",
        hoursUntil: 1,
        inGuardWindow: true,
      },
      fearGreed: { score: 50, sentiment: "Neutral" },
      derivatives: {},
      now,
    });

    const normalRisk = evaluateNewEntryRisk({ ...common, asset: "BTCUSDT", externalRadar: null });
    const elevatedRisk = evaluateNewEntryRisk({ ...common, asset: "BTCUSDT", externalRadar: elevated });
    expect(elevatedRisk.allowed).toBe(true);
    expect(elevatedRisk.effectiveRiskScale).toBe(0.5);
    expect(elevatedRisk.riskDollar).toBeLessThan(normalRisk.riskDollar);
    expect(elevatedRisk.reasonRu).toContain("ELEVATED");
  });

  it("detects newly added AI Pilot and terminal tokens in news headlines", () => {
    expect(detectMentionedAssets("Ripple XRP rallies as SEC drops case")).toContain("XRPUSDT");
    expect(detectMentionedAssets("Sui network hits record TVL")).toContain("SUIUSDT");
    expect(detectMentionedAssets("Aave v4 liquidity module launches")).toContain("AAVEUSDT");
  });
});
