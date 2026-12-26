import { BreakoutPaperService, BREAKOUT_UNIVERSE } from "../breakout-paper/service";
import { createInitialBreakoutAccount } from "../breakout-paper/storage";
import { PAPER_BREAKOUT } from "../breakout-paper/strategy";
import { acquireRedisLease, commitWithLease } from "../storage/redis-lock";
import type { Candle } from "../types";
import { replayCross, type ShadowAccount } from "./shadow";
import { createInitialAccount, getRedisClient } from "./storage";

const key = "cryptopilot:paper:shorts:v1";

export function newShortBook() {
  const startedAt = Date.now();
  const wallet = (): ShadowAccount => ({...createInitialAccount(), startedAt, signals:{}});
  return { startedAt, cycles:0, cross:wallet(), model:wallet(), breakout:createInitialBreakoutAccount() };
}
type Book = ReturnType<typeof newShortBook>;

export async function replayShorts(book: Book, feeds: Record<string,Candle[]>) {
  const now = Date.now();
  const prices: Record<string,number> = {};
  const recent: Record<string,Candle[]> = {};
  for (const asset of Object.keys(feeds)) {
    recent[asset] = feeds[asset].slice(-60);
    prices[asset] = feeds[asset].at(-1)!.close;
  }
  replayCross(book.cross,feeds,now,"short");
  replayCross(book.model,feeds,now,"model-short");
  await BreakoutPaperService.executeCycle({...PAPER_BREAKOUT,longOnly:false,shortOnly:true},
    recent,prices,book.breakout);
  book.cycles++;
}

export async function readShorts() {
  const raw = await getRedisClient()?.get<Book|string>(key);
  return typeof raw === "string" ? JSON.parse(raw) as Book : raw;
}

export async function updateShorts(feeds: Record<string,Candle[]>) {
  const redis = getRedisClient();
  if (!redis) return "offline";
  const lease = await acquireRedisLease(redis,key+":lock",{failFastOnRedisError:true});
  try {
    const book = await readShorts() ?? newShortBook();
    await replayShorts(book,feeds);
    await commitWithLease(redis,lease,key,JSON.stringify(book));
    return "updated";
  } finally { await lease.release(); }
}
