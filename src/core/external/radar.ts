import { fetchFearAndGreedIndex } from "../data/sentiment";
import { getRedisClient } from "../paper/storage";
import { classifyExternalRiskDeterministic, classifyExternalRiskWithGemini } from "./classifier";
import { fetchMultiAssetDerivatives } from "./derivatives";
import { evaluateMacroGuard } from "./macro-calendar";
import { fetchCryptoNewsHeadlines } from "./news-fetcher";
import type { ExternalRadarSnapshot } from "./types";

export const EXTERNAL_RADAR_CACHE_KEY = "cryptopilot:external-radar:latest:v1";
export const EXTERNAL_RADAR_HISTORY_KEY = "cryptopilot:external-radar:history:v1";

const MEM_CACHE_TTL_MS = 5 * 60_000;
const REDIS_CACHE_TTL_MS = 10 * 60_000;
const HISTORY_STEP_MS = 30 * 60_000;
const MAX_HISTORY_POINTS = 500;

let memoryCache: { snapshot: ExternalRadarSnapshot; expiresAt: number } | null = null;

interface RadarHistoryPoint {
  t: number;
  riskLevel: ExternalRadarSnapshot["riskLevel"];
  sentimentScore: number;
  fearGreed: number | null;
  macroGuard: boolean;
}

export async function getCachedExternalRadarSnapshot(): Promise<ExternalRadarSnapshot | null> {
  const now = Date.now();
  if (memoryCache && memoryCache.expiresAt > now) {
    return memoryCache.snapshot;
  }
  try {
    const redis = getRedisClient();
    if (!redis) return memoryCache?.snapshot ?? null;
    const raw = await redis.get<ExternalRadarSnapshot | string>(EXTERNAL_RADAR_CACHE_KEY);
    if (!raw) return null;
    const parsed = (typeof raw === "string" ? JSON.parse(raw) : raw) as ExternalRadarSnapshot;
    if (parsed && typeof parsed.fetchedAt === "number" && parsed.riskLevel) {
      memoryCache = { snapshot: parsed, expiresAt: now + MEM_CACHE_TTL_MS };
      return parsed;
    }
    return null;
  } catch {
    return memoryCache?.snapshot ?? null;
  }
}

async function appendRadarHistory(snapshot: ExternalRadarSnapshot): Promise<void> {
  try {
    const redis = getRedisClient();
    if (!redis) return;
    const raw = await redis.get<RadarHistoryPoint[] | string>(EXTERNAL_RADAR_HISTORY_KEY);
    const list: RadarHistoryPoint[] = raw
      ? ((typeof raw === "string" ? JSON.parse(raw) : raw) as RadarHistoryPoint[])
      : [];
    const arr = Array.isArray(list) ? list : [];
    const last = arr[arr.length - 1];
    if (last && snapshot.fetchedAt - last.t < HISTORY_STEP_MS) return;

    arr.push({
      t: snapshot.fetchedAt,
      riskLevel: snapshot.riskLevel,
      sentimentScore: snapshot.sentimentScore,
      fearGreed: snapshot.fearGreed.score,
      macroGuard: Boolean(snapshot.activeMacroGuard),
    });
    if (arr.length > MAX_HISTORY_POINTS) arr.splice(0, arr.length - MAX_HISTORY_POINTS);
    await redis.set(EXTERNAL_RADAR_HISTORY_KEY, JSON.stringify(arr));
  } catch {
    // Non-fatal forward archive
  }
}

export async function getExternalRadarSnapshot(options?: {
  forceRefresh?: boolean;
  symbols?: readonly string[];
}): Promise<ExternalRadarSnapshot> {
  const now = Date.now();
  const force = Boolean(options?.forceRefresh);

  if (!force) {
    if (memoryCache && memoryCache.expiresAt > now) {
      return memoryCache.snapshot;
    }
    const cached = await getCachedExternalRadarSnapshot();
    if (cached && now - cached.fetchedAt < REDIS_CACHE_TTL_MS) {
      return cached;
    }
  }

  const symbols = options?.symbols ?? ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"];
  const [{ activeMacroGuard, upcomingEvents }, headlines, derivatives, fg] = await Promise.all([
    Promise.resolve(evaluateMacroGuard(now)),
    fetchCryptoNewsHeadlines(now).catch(() => []),
    fetchMultiAssetDerivatives(symbols).catch(() => ({})),
    fetchFearAndGreedIndex().catch(() => ({ score: null, sentiment: null, timestamp: now })),
  ]);

  const baseSnapshot = classifyExternalRiskDeterministic({
    headlines,
    macroEvents: upcomingEvents,
    activeMacroGuard,
    fearGreed: { score: fg.score, sentiment: fg.sentiment },
    derivatives,
    now,
  });

  const finalSnapshot = await classifyExternalRiskWithGemini(baseSnapshot);
  memoryCache = { snapshot: finalSnapshot, expiresAt: now + MEM_CACHE_TTL_MS };

  try {
    const redis = getRedisClient();
    if (redis) {
      await redis.set(EXTERNAL_RADAR_CACHE_KEY, JSON.stringify(finalSnapshot));
      await appendRadarHistory(finalSnapshot);
    }
  } catch {
    // Non-fatal cache write
  }

  return finalSnapshot;
}
