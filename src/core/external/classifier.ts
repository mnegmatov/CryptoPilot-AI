import { GoogleGenAI } from "@google/genai";
import type {
  AssetDerivativesMetrics,
  ExternalRadarSnapshot,
  ExternalRiskLevel,
  MacroEventItem,
  NewsHeadline,
  RawNewsHeadline,
} from "./types";

const CRITICAL_KEYWORDS = [
  "bankrupt",
  "insolvent",
  "halts withdrawals",
  "freezes withdrawals",
  "exchange hack",
  "hacked",
  "exploit",
  "drained",
  "depeg",
  "loses peg",
  "usdt collapse",
  "usdc depeg",
  "crypto ban",
  "emergency rate",
  "flash crash",
  "sec sues binance",
  "sec sues coinbase",
];

const ELEVATED_KEYWORDS = [
  "sec investigation",
  "lawsuit",
  "liquidation",
  "sell-off",
  "selloff",
  "plunge",
  "crashes",
  "tariff",
  "recession",
  "inflation surge",
  "outage",
  "network halt",
  "etf outflow",
  "fomc",
  "cpi",
  "war",
  "sanctions",
];

const POSITIVE_KEYWORDS = [
  "etf inflow",
  "approved",
  "rally",
  "surge",
  "adoption",
  "rate cut",
  "bullish",
  "partnership",
  "all-time high",
];

const RISK_ORDER: Record<ExternalRiskLevel, number> = {
  NORMAL: 0,
  ELEVATED: 1,
  CRITICAL: 2,
};

function scoreHeadline(raw: RawNewsHeadline, now: number): NewsHeadline {
  const lower = raw.title.toLowerCase();
  const ageHours = (now - raw.publishedAt) / 3_600_000;

  const matchedCritical = CRITICAL_KEYWORDS.filter((kw) => lower.includes(kw));
  const matchedElevated = ELEVATED_KEYWORDS.filter((kw) => lower.includes(kw));
  const matchedPositive = POSITIVE_KEYWORDS.filter((kw) => lower.includes(kw));

  let severity: ExternalRiskLevel = "NORMAL";
  if (matchedCritical.length > 0 && ageHours <= 4) {
    severity = "CRITICAL";
  } else if (matchedElevated.length > 0 && ageHours <= 6) {
    severity = "ELEVATED";
  } else if (matchedCritical.length > 0 && ageHours <= 12) {
    // Older critical news remains elevated rather than full block
    severity = "ELEVATED";
  }

  let sentiment = 0;
  sentiment -= matchedCritical.length * 0.7;
  sentiment -= matchedElevated.length * 0.3;
  sentiment += matchedPositive.length * 0.3;
  sentiment = Math.max(-1, Math.min(1, Number(sentiment.toFixed(2))));

  return {
    ...raw,
    severity,
    sentiment,
    matchedKeywords: [...matchedCritical, ...matchedElevated, ...matchedPositive],
  };
}

export interface DeterministicClassifierInput {
  headlines: RawNewsHeadline[];
  macroEvents: MacroEventItem[];
  activeMacroGuard: MacroEventItem | null;
  fearGreed: { score: number | null; sentiment: string | null };
  derivatives: Record<string, AssetDerivativesMetrics>;
  now?: number;
}

export function classifyExternalRiskDeterministic(
  input: DeterministicClassifierInput
): ExternalRadarSnapshot {
  const now = input.now ?? Date.now();
  const scoredHeadlines = input.headlines.map((h) => scoreHeadline(h, now));

  const freshCritical = scoredHeadlines.filter((h) => h.severity === "CRITICAL");
  const freshElevated = scoredHeadlines.filter((h) => h.severity === "ELEVATED");

  const avgSentiment = scoredHeadlines.length
    ? scoredHeadlines.reduce((s, h) => s + h.sentiment, 0) / scoredHeadlines.length
    : 0;
  const sentimentScore = Number(Math.max(-1, Math.min(1, avgSentiment)).toFixed(2));

  const crowdedAssets = Object.values(input.derivatives).filter(
    (d) => d.crowdingSignal === "OVERHEATED_LONG" || d.crowdingSignal === "OVERHEATED_SHORT"
  );

  const reasonsRu: string[] = [];
  let riskLevel: ExternalRiskLevel = "NORMAL";
  let blockNewEntries = false;
  let riskMultiplier = 1.0;
  const blockedAssetSet = new Set<string>();

  if (freshCritical.length > 0) {
    riskLevel = "CRITICAL";
    blockNewEntries = true;
    riskMultiplier = 0;
    for (const h of freshCritical) {
      for (const a of h.assets) blockedAssetSet.add(a);
    }
    if (blockedAssetSet.size === 0) blockedAssetSet.add("ALL");
    reasonsRu.push(
      `Критические новости за последние 4ч (${freshCritical.length}): «${freshCritical[0].title}»`
    );
  } else {
    if (input.activeMacroGuard) {
      riskLevel = "ELEVATED";
      reasonsRu.push(
        `Окно защиты макро-события: ${input.activeMacroGuard.title} (${input.activeMacroGuard.hoursUntil >= 0 ? `через ${input.activeMacroGuard.hoursUntil}ч` : "только что вышел"})`
      );
    }
    if (freshElevated.length >= 2) {
      riskLevel = "ELEVATED";
      reasonsRu.push(`Повышенный тревожный новостной фон (${freshElevated.length} заметных заголовка за 6ч)`);
    }
    if (
      input.fearGreed.score !== null &&
      (input.fearGreed.score <= 15 || input.fearGreed.score >= 88) &&
      crowdedAssets.length > 0
    ) {
      riskLevel = "ELEVATED";
      reasonsRu.push(
        `Экстремальный Fear & Greed (${input.fearGreed.score}/100) + перегретые деривативы (${crowdedAssets.map((c) => c.symbol.replace("USDT", "")).join(", ")})`
      );
    }
    if (crowdedAssets.length >= 2) {
      riskLevel = "ELEVATED";
      reasonsRu.push(
        `Перекос позиций на фьючерсах сразу по ${crowdedAssets.length} активам (${crowdedAssets.map((c) => c.symbol.replace("USDT", "")).join(", ")})`
      );
    }
    if (riskLevel === "ELEVATED") {
      riskMultiplier = 0.5;
    }
  }

  let summaryRu = "Внешний фон спокойный: критических новостей и активных макро-событий нет, риск-лимиты работают в штатном режиме (1.0×).";
  if (riskLevel === "CRITICAL") {
    const scope = blockedAssetSet.has("ALL")
      ? "всех активов"
      : [...blockedAssetSet].map((a) => a.replace("USDT", "")).join(", ");
    summaryRu = `Обнаружен критический новостной риск — новые входы временно заблокированы для ${scope}.`;
  } else if (riskLevel === "ELEVATED") {
    summaryRu = `Повышенный внешний риск — размер риска на новые сделки автоматически снижен вдвое (0.5×).`;
  }

  return {
    fetchedAt: now,
    riskLevel,
    riskMultiplier,
    blockNewEntries,
    blockedAssets: [...blockedAssetSet],
    sentimentScore,
    classifierSource: "deterministic",
    summaryRu,
    reasonsRu,
    fearGreed: input.fearGreed,
    macroEvents: input.macroEvents,
    activeMacroGuard: input.activeMacroGuard,
    headlines: scoredHeadlines,
    derivatives: input.derivatives,
  };
}

/**
 * Optional Gemini 2.5 Flash refinement over fetched headlines.
 * Safety invariant: NEVER downgrades an active macro guard below ELEVATED and
 * NEVER downgrades deterministic CRITICAL risk to NORMAL.
 */
export async function classifyExternalRiskWithGemini(
  baseSnapshot: ExternalRadarSnapshot
): Promise<ExternalRadarSnapshot> {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || baseSnapshot.headlines.length === 0) {
    return baseSnapshot;
  }

  try {
    const ai = new GoogleGenAI({ apiKey });
    const headlinesText = baseSnapshot.headlines
      .slice(0, 12)
      .map((h, i) => `${i + 1}. [${h.source}] ${h.title} (активы: ${h.assets.join(", ")})`)
      .join("\n");

    const prompt = `
Ты — модуль риск-контроля крипто-терминала CryptoPilot AI.
Оцени свежие заголовки крипто-новостей с точки зрения риска внезапного обвала или высокой волатильности.
НЕ придумывай новости. Анализируй ТОЛЬКО переданный список.

ЗАГОЛОВКИ:
${headlinesText}

ПРАВИЛА:
- CRITICAL: только реальные свежие шоки (взлом крупной биржи/протокола, банкротство, остановка выводов, депег USDT/USDC, экстренный запрет или удар регулятора).
- ELEVATED: серьёзное регуляторное давление, крупные ликвидации, паника, важные макро-шоки.
- NORMAL: обычный рыночный фон.

Верни строгий JSON:
{
  "riskLevel": "NORMAL" | "ELEVATED" | "CRITICAL",
  "sentimentScore": number от -1 до 1,
  "affectedAssets": массив символов (например ["ALL"] или ["SOLUSDT"]),
  "summaryRu": "1 короткое предложение на русском для панели риск-менеджмента"
}
`;

    const geminiPromise = ai.models.generateContent({
      model: "gemini-2.5-flash",
      contents: prompt,
      config: { responseMimeType: "application/json" },
    });

    const timeoutPromise = new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error("Gemini external radar timeout")), 5000)
    );

    const result = await Promise.race([geminiPromise, timeoutPromise]);
    const text = (result.text || "").trim().replace(/^```json\n?/, "").replace(/\n?```$/, "");
    const parsed = JSON.parse(text);

    const aiRisk: ExternalRiskLevel =
      parsed.riskLevel === "CRITICAL" || parsed.riskLevel === "ELEVATED" || parsed.riskLevel === "NORMAL"
        ? parsed.riskLevel
        : baseSnapshot.riskLevel;

    // Enforce monotonic safety floor
    let finalRisk: ExternalRiskLevel =
      RISK_ORDER[aiRisk] >= RISK_ORDER[baseSnapshot.riskLevel] ? aiRisk : baseSnapshot.riskLevel;
    if (baseSnapshot.activeMacroGuard && RISK_ORDER[finalRisk] < RISK_ORDER.ELEVATED) {
      finalRisk = "ELEVATED";
    }
    if (baseSnapshot.riskLevel === "CRITICAL") {
      finalRisk = "CRITICAL";
    }

    const aiSent = Number(parsed.sentimentScore);
    const sentimentScore = Number.isFinite(aiSent)
      ? Number(Math.max(-1, Math.min(1, aiSent)).toFixed(2))
      : baseSnapshot.sentimentScore;

    const affected = Array.isArray(parsed.affectedAssets) && parsed.affectedAssets.length > 0
      ? parsed.affectedAssets.filter((x: unknown): x is string => typeof x === "string")
      : baseSnapshot.blockedAssets;

    const mergedBlocked =
      finalRisk === "CRITICAL"
        ? [...new Set([...baseSnapshot.blockedAssets, ...(affected.length > 0 ? affected : ["ALL"])])]
        : [];

    const reasonsRu = [...baseSnapshot.reasonsRu];
    if (typeof parsed.summaryRu === "string" && parsed.summaryRu.trim()) {
      reasonsRu.unshift(`Gemini 2.5 Flash: ${parsed.summaryRu.trim()}`);
    }

    return {
      ...baseSnapshot,
      riskLevel: finalRisk,
      riskMultiplier: finalRisk === "CRITICAL" ? 0 : finalRisk === "ELEVATED" ? 0.5 : 1.0,
      blockNewEntries: finalRisk === "CRITICAL",
      blockedAssets: mergedBlocked,
      sentimentScore,
      classifierSource: "gemini",
      summaryRu:
        typeof parsed.summaryRu === "string" && parsed.summaryRu.trim()
          ? parsed.summaryRu.trim()
          : baseSnapshot.summaryRu,
      reasonsRu: reasonsRu.slice(0, 5),
    };
  } catch {
    return baseSnapshot;
  }
}
