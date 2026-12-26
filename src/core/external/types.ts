export type ExternalRiskLevel = "NORMAL" | "ELEVATED" | "CRITICAL";

export interface RawNewsHeadline {
  id: string;
  title: string;
  source: string;
  link: string;
  publishedAt: number;
  assets: string[];
}

export interface NewsHeadline extends RawNewsHeadline {
  severity: ExternalRiskLevel;
  sentiment: number;
  matchedKeywords: string[];
}

export interface MacroEventItem {
  id: string;
  title: string;
  category: "FOMC" | "CPI" | "NFP";
  scheduledAt: number;
  impact: "HIGH";
  hoursUntil: number;
  inGuardWindow: boolean;
}

export interface AssetDerivativesMetrics {
  symbol: string;
  openInterestUsd: number | null;
  oiChange4hPct: number | null;
  topLongShortRatio: number | null;
  takerBuySellRatio: number | null;
  crowdingSignal: "OVERHEATED_LONG" | "OVERHEATED_SHORT" | "NEUTRAL" | "UNAVAILABLE";
}

export interface ExternalRadarSnapshot {
  fetchedAt: number;
  riskLevel: ExternalRiskLevel;
  riskMultiplier: number;
  blockNewEntries: boolean;
  blockedAssets: string[];
  sentimentScore: number;
  classifierSource: "gemini" | "deterministic";
  summaryRu: string;
  reasonsRu: string[];
  fearGreed: {
    score: number | null;
    sentiment: string | null;
  };
  macroEvents: MacroEventItem[];
  activeMacroGuard: MacroEventItem | null;
  headlines: NewsHeadline[];
  derivatives: Record<string, AssetDerivativesMetrics>;
}
