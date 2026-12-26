import type { AssetDerivativesMetrics } from "./types";

const BINANCE_FUTURES_URL = "https://fapi.binance.com";
const TIMEOUT_MS = 4000;

export function classifyDerivativesCrowding(m: {
  oiChange4hPct: number | null;
  topLongShortRatio: number | null;
  takerBuySellRatio: number | null;
}): AssetDerivativesMetrics["crowdingSignal"] {
  if (
    m.oiChange4hPct === null &&
    m.topLongShortRatio === null &&
    m.takerBuySellRatio === null
  ) {
    return "UNAVAILABLE";
  }

  if (
    (m.topLongShortRatio ?? 0) >= 2.2 &&
    ((m.oiChange4hPct ?? 0) >= 5 || (m.takerBuySellRatio ?? 0) >= 1.35)
  ) {
    return "OVERHEATED_LONG";
  }

  if (
    m.topLongShortRatio !== null &&
    m.topLongShortRatio <= 0.6 &&
    ((m.oiChange4hPct ?? 0) >= 5 || (m.takerBuySellRatio !== null && m.takerBuySellRatio <= 0.72))
  ) {
    return "OVERHEATED_SHORT";
  }

  return "NEUTRAL";
}

async function fetchJsonSafe(url: string): Promise<any | null> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: { "User-Agent": "CryptoPilot-AI/1.0" },
      cache: "no-store",
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    clearTimeout(timeoutId);
  }
}

export async function fetchAssetDerivatives(symbol: string): Promise<AssetDerivativesMetrics> {
  const sym = symbol.toUpperCase().replace(/[^A-Z0-9]/g, "");
  const [oiData, lsData, takerData] = await Promise.all([
    fetchJsonSafe(`${BINANCE_FUTURES_URL}/futures/data/openInterestHist?symbol=${sym}&period=4h&limit=2`),
    fetchJsonSafe(`${BINANCE_FUTURES_URL}/futures/data/topLongShortPositionRatio?symbol=${sym}&period=4h&limit=1`),
    fetchJsonSafe(`${BINANCE_FUTURES_URL}/futures/data/takerlongshortRatio?symbol=${sym}&period=4h&limit=1`),
  ]);

  let openInterestUsd: number | null = null;
  let oiChange4hPct: number | null = null;
  if (Array.isArray(oiData) && oiData.length > 0) {
    const latest = Number(oiData[oiData.length - 1]?.sumOpenInterestValue);
    if (Number.isFinite(latest) && latest > 0) {
      openInterestUsd = Number(latest.toFixed(0));
      if (oiData.length >= 2) {
        const prev = Number(oiData[oiData.length - 2]?.sumOpenInterestValue);
        if (Number.isFinite(prev) && prev > 0) {
          oiChange4hPct = Number((((latest - prev) / prev) * 100).toFixed(2));
        }
      }
    }
  }

  let topLongShortRatio: number | null = null;
  if (Array.isArray(lsData) && lsData.length > 0) {
    const val = Number(lsData[lsData.length - 1]?.longShortRatio);
    if (Number.isFinite(val) && val > 0) topLongShortRatio = Number(val.toFixed(2));
  }

  let takerBuySellRatio: number | null = null;
  if (Array.isArray(takerData) && takerData.length > 0) {
    const val = Number(takerData[takerData.length - 1]?.buySellRatio);
    if (Number.isFinite(val) && val > 0) takerBuySellRatio = Number(val.toFixed(2));
  }

  return {
    symbol: sym,
    openInterestUsd,
    oiChange4hPct,
    topLongShortRatio,
    takerBuySellRatio,
    crowdingSignal: classifyDerivativesCrowding({
      oiChange4hPct,
      topLongShortRatio,
      takerBuySellRatio,
    }),
  };
}

export async function fetchMultiAssetDerivatives(
  symbols: readonly string[] = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]
): Promise<Record<string, AssetDerivativesMetrics>> {
  const entries = await Promise.all(
    symbols.map(async (sym) => [sym, await fetchAssetDerivatives(sym)] as const)
  );
  return Object.fromEntries(entries);
}
