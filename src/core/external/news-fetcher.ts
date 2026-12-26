import crypto from "crypto";
import type { RawNewsHeadline } from "./types";

const RSS_FEEDS: Array<{ source: string; url: string }> = [
  { source: "CoinDesk", url: "https://www.coindesk.com/arc/outboundfeeds/rss/" },
  { source: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  { source: "Decrypt", url: "https://decrypt.co/feed" },
];

const ASSET_PATTERNS: Array<{ asset: string; regex: RegExp }> = [
  { asset: "BTCUSDT", regex: /\b(bitcoin|btc)\b/i },
  { asset: "ETHUSDT", regex: /\b(ethereum|ether|eth)\b/i },
  { asset: "SOLUSDT", regex: /\b(solana|sol)\b/i },
  { asset: "BNBUSDT", regex: /\b(bnb|binance coin)\b/i },
  { asset: "LINKUSDT", regex: /\b(chainlink|link)\b/i },
  { asset: "AVAXUSDT", regex: /\b(avalanche|avax)\b/i },
  { asset: "XRPUSDT", regex: /\b(xrp|ripple)\b/i },
  { asset: "DOGEUSDT", regex: /\b(dogecoin|doge)\b/i },
  { asset: "ADAUSDT", regex: /\b(cardano|ada)\b/i },
  { asset: "SUIUSDT", regex: /\bsui\b/i },
  { asset: "NEARUSDT", regex: /\bnear protocol|\bnear\b/i },
  { asset: "DOTUSDT", regex: /\b(polkadot|dot)\b/i },
  { asset: "LTCUSDT", regex: /\b(litecoin|ltc)\b/i },
  { asset: "AAVEUSDT", regex: /\baave\b/i },
  { asset: "TAOUSDT", regex: /\b(bittensor|tao)\b/i },
  { asset: "TONUSDT", regex: /\b(toncoin|ton)\b/i },
  { asset: "TRXUSDT", regex: /\b(tron|trx)\b/i },
  { asset: "XLMUSDT", regex: /\b(stellar|xlm)\b/i },
  { asset: "SHIBUSDT", regex: /\b(shiba inu|shib)\b/i },
];

const MARKET_WIDE_PATTERN = /\b(crypto|market|fed|fomc|cpi|sec|binance|coinbase|tether|usdt|usdc|stablecoin|tariff|recession|macro|ban|exchange)\b/i;

function decodeHtmlEntities(text: string): string {
  return text
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .replace(/<[^>]+>/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, code) => {
      const n = Number(code);
      return Number.isFinite(n) ? String.fromCharCode(n) : "";
    })
    .replace(/\s+/g, " ")
    .trim();
}

function extractTag(block: string, tag: string): string {
  const re = new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`, "i");
  const m = block.match(re);
  return m ? decodeHtmlEntities(m[1]) : "";
}

function extractLink(block: string): string {
  const tagLink = extractTag(block, "link");
  if (tagLink && /^https?:\/\//i.test(tagLink)) return tagLink;
  const atomHref = block.match(/<link[^>]+href=["'](https?:\/\/[^"']+)["'][^>]*\/?>/i);
  return atomHref ? atomHref[1].replace(/&amp;/g, "&") : "";
}

export function detectMentionedAssets(text: string): string[] {
  const found: string[] = [];
  for (const { asset, regex } of ASSET_PATTERNS) {
    if (regex.test(text)) found.push(asset);
  }
  if (MARKET_WIDE_PATTERN.test(text) || found.length === 0) {
    if (!found.includes("ALL")) found.push("ALL");
  }
  return found;
}

function buildHeadlineId(source: string, title: string, publishedAt: number): string {
  const hash = crypto
    .createHash("sha1")
    .update(`${source}:${title.toLowerCase()}:${Math.floor(publishedAt / 60_000)}`)
    .digest("hex")
    .slice(0, 10);
  return `news_${hash}`;
}

/**
 * Parses RSS 2.0 (<item>) or Atom (<entry>) XML safely with zero external XML dependencies.
 */
export function parseRssItems(xml: string, source: string, now = Date.now()): RawNewsHeadline[] {
  if (!xml || typeof xml !== "string") return [];

  const blocks: string[] = [];
  const itemMatches = xml.match(/<item(?:\s[^>]*)?>[\s\S]*?<\/item>/gi) ?? [];
  const entryMatches = xml.match(/<entry(?:\s[^>]*)?>[\s\S]*?<\/entry>/gi) ?? [];
  blocks.push(...itemMatches, ...entryMatches);

  const items: RawNewsHeadline[] = [];
  for (const block of blocks) {
    const title = extractTag(block, "title");
    if (!title || title.length < 6) continue;

    const link = extractLink(block);
    const rawDate =
      extractTag(block, "pubDate") ||
      extractTag(block, "updated") ||
      extractTag(block, "published") ||
      extractTag(block, "dc:date");
    const parsedTs = rawDate ? Date.parse(rawDate) : NaN;
    const publishedAt = Number.isFinite(parsedTs) ? parsedTs : now;
    const assets = detectMentionedAssets(title);

    items.push({
      id: buildHeadlineId(source, title, publishedAt),
      title,
      source,
      link,
      publishedAt,
      assets,
    });
  }

  return items;
}

async function fetchSingleFeed(source: string, url: string, now: number): Promise<RawNewsHeadline[]> {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 4000);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        "User-Agent": "CryptoPilot-AI/1.0 (+https://crypto-pilot-ai-beta.vercel.app)",
        Accept: "application/rss+xml, application/atom+xml, application/xml, text/xml",
      },
      cache: "no-store",
    });
    if (!res.ok) return [];
    const xml = await res.text();
    return parseRssItems(xml, source, now);
  } catch {
    return [];
  } finally {
    clearTimeout(timeoutId);
  }
}

/**
 * Fetches recent crypto news headlines from public RSS feeds in parallel.
 * Filters to last 24h, deduplicates titles, sorts newest-first, caps at 15.
 */
export async function fetchCryptoNewsHeadlines(now = Date.now()): Promise<RawNewsHeadline[]> {
  const cutoff = now - 24 * 3_600_000;
  const results = await Promise.all(
    RSS_FEEDS.map((f) => fetchSingleFeed(f.source, f.url, now))
  );

  const seen = new Set<string>();
  const merged: RawNewsHeadline[] = [];

  for (const list of results) {
    for (const item of list) {
      if (item.publishedAt < cutoff || item.publishedAt > now + 3_600_000) continue;
      const key = item.title.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
      if (!key || seen.has(key)) continue;
      seen.add(key);
      merged.push(item);
    }
  }

  merged.sort((a, b) => b.publishedAt - a.publishedAt);
  return merged.slice(0, 15);
}
