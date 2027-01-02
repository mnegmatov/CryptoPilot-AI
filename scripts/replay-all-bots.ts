import fs from "node:fs";
import path from "node:path";
import { runFastMultiBotReplay } from "../src/core/paper/fast-replay";
import { BOT_UNIVERSE } from "../src/core/paper/universe";
import type { Candle } from "../src/core/types";

function parseDaysArg(argv: string[]): number {
  const flag = argv.find((a) => a.startsWith("--days="));
  if (!flag) return 90;
  const n = Number(flag.slice("--days=".length));
  return Number.isFinite(n) && n > 0 ? Math.floor(n) : 90;
}

function loadCsvCandles(filePath: string): Candle[] {
  const lines = fs.readFileSync(filePath, "utf-8").trim().split(/\r?\n/);
  const out: Candle[] = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (!line || (i === 0 && line.startsWith("timestamp"))) continue;
    const cols = line.split(",");
    const timestamp = Number(cols[0]);
    const open = Number(cols[1]);
    const high = Number(cols[2]);
    const low = Number(cols[3]);
    const close = Number(cols[4]);
    const volume = Number(cols[5]);
    if (
      Number.isFinite(timestamp) &&
      Number.isFinite(open) &&
      Number.isFinite(high) &&
      Number.isFinite(low) &&
      Number.isFinite(close) &&
      Number.isFinite(volume) &&
      low > 0
    ) {
      out.push({ timestamp, open, high, low, close, volume });
    }
  }
  return out.sort((a, b) => a.timestamp - b.timestamp);
}

async function main() {
  const argv = process.argv.slice(2);
  const days = parseDaysArg(argv);
  const aiOnly = argv.includes("--autopilot");
  const suffix = aiOnly ? "_4h_spot.csv" : "_4h_2021_present.csv";
  const maxBars = days * 6; // 6 x 4H candles per day
  const dataDir = path.join(process.cwd(), "data", "historical");

  if (!fs.existsSync(dataDir)) {
    console.error(`Historical data directory not found: ${dataDir}`);
    process.exit(1);
  }

  const files = fs
    .readdirSync(dataDir)
    .filter((f) => f.endsWith(suffix))
    .sort();

  if (files.length === 0) {
    console.error(`No *${suffix} files found in ${dataDir}`);
    process.exit(1);
  }

  const feeds: Record<string, Candle[]> = {};
  for (const file of files) {
    const symbol = file.replace(suffix, "").toUpperCase();
    if (aiOnly && !BOT_UNIVERSE.some((asset) => asset === symbol)) continue;
    feeds[symbol] = loadCsvCandles(path.join(dataDir, file));
  }

  const funding: Record<string, Array<{ timestamp: number; rate: number }>> = {};
  if (aiOnly) {
    for (const symbol of BOT_UNIVERSE) {
      if (!feeds[symbol]?.length) throw new Error(`Missing historical candles for ${symbol}`);
      const file = path.join(dataDir, `${symbol}_funding.csv`);
      if (!fs.existsSync(file)) continue;
      funding[symbol] = fs.readFileSync(file, "utf-8").split(/\r?\n/).flatMap((line) => {
        const [rawTimestamp, rawRate] = line.split(",");
        const timestamp = Number(rawTimestamp);
        const rate = Number(rawRate);
        return timestamp > 0 && Number.isFinite(rate) ? [{ timestamp, rate }] : [];
      }).sort((a, b) => a.timestamp - b.timestamp);
    }
    const timestamps = Object.values(feeds).map((bars) => new Set(bars.map((bar) => bar.timestamp)));
    const common = [...timestamps[0]].filter((t) => timestamps.every((series) => series.has(t)));
    const window = common.slice(Math.max(210, common.length - maxBars));
    if (window.length === 0) throw new Error("No common replay window after warmup");
    console.log(`4H open marks UTC: ${new Date(window[0]).toISOString()} to ${new Date(window.at(-1)!).toISOString()}`);
  }
  const startedAt = Date.now();
  const summaries = await runFastMultiBotReplay(feeds, { warmupBars: 210, maxBars, aiOnly, funding });
  const elapsedSec = ((Date.now() - startedAt) / 1000).toFixed(2);

  console.log(`\n${aiOnly ? "Autopilot comparison" : "Fast 7-bot replay"} (${Object.keys(feeds).join(", ")}, last ${days} days / ${maxBars} 4H bars) — ${elapsedSec}s\n`);
  console.table(
    summaries.map((s) => ({
      Bot: s.label,
      Equity: `$${s.finalEquity.toFixed(2)}`,
      Return: `${s.returnPct >= 0 ? "+" : ""}${s.returnPct.toFixed(2)}%`,
      Closed: s.closedTrades,
      Open: s.openPositions,
      WinRate: `${s.winRatePct.toFixed(1)}%`,
      PF: s.profitFactor.toFixed(2),
      MaxDD: `${s.maxDrawdownPct.toFixed(2)}%`,
    }))
  );
}

main().catch((err) => {
  console.error("Replay failed:", err);
  process.exit(1);
});
