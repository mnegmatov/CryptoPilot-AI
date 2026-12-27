import { calculateEMA, calculateATR } from "../quant/indicators";
import { generateModelDSignalFrom4hCandles } from "../signals/generator";
import { acquireRedisLease, commitWithLease } from "../storage/redis-lock";
import type { Candle } from "../types";
import { createInitialAccount, getRedisClient, type PersistentPaperAccount } from "./storage";
import { PaperTradingWallet } from "./wallet";
import { roundPrice } from "./universe";

const key = "cryptopilot:shadow:cross20:v1";
const step = 14400000;
export interface ShadowAccount extends PersistentPaperAccount {
  startedAt: number;
  observations?: {day: string; equity: number; modelD: number; cycles: number; maxGapMinutes: number}[];
  signals: Record<string,string>;
  averages?: Record<string,{fast:number;slow:number}>;
}

export function replayCross(account: ShadowAccount, feeds: Record<string,Candle[]>, now: number, mode: "long" | "short" | "model-short" = "long") {
  const wallet = new PaperTradingWallet(account, false);
  const processed = account.lastProcessedCandles ??= {};
  for (const [asset,bars] of Object.entries(feeds)) {
    const current = bars.at(-1)!;
    if (bars.length < 205 || current.timestamp !== Math.floor(now/step)*step ||
        bars.some((b,i)=>!(b.low>0 && b.high>=b.close && b.low<=b.close) ||
          (i && b.timestamp-bars[i-1].timestamp!==step))) throw Error("Invalid or stale feed");
    const closed = bars.slice(0,-1);
    const closes = closed.map(b=>b.close);
    const fast = calculateEMA(closes,20), slow = calculateEMA(closes,50);
    (account.averages ??= {})[asset]={fast:fast.at(-1)!,slow:slow.at(-1)!};
    const atr = calculateATR(closed,14).at(-1)!;
    const { closedPositions } = wallet.observeModelD(asset,bars,atr);
    if (processed[asset] >= current.timestamp) continue;
    processed[asset] = current.timestamp;
    const short = mode !== "long";
    const model = mode === "model-short";
    const signal = generateModelDSignalFrom4hCandles(asset,bars,undefined,{enableShorts:short});
    const cross = model ? signal.stance === "SHORT" : short ?
      fast.at(-2)! >= slow.at(-2)! && fast.at(-1)! < slow.at(-1)! :
      fast.at(-2)! <= slow.at(-2)! && fast.at(-1)! > slow.at(-1)!;
    account.signals[asset] = cross ? "SKIPPED" : "WAIT";
    if (!cross || closedPositions.length || account.positions.some(p=>p.asset === asset) ||
        now-current.timestamp > 45*60000) continue;
    const price = current.close * (short ? 0.9995 : 1.0005);
    const stop = short ? Math.min(price+2.5*atr,price*1.06) : Math.max(price-2.5*atr,price*.94);
    const pos = model ? wallet.openModelD(signal,current,5,0.005) :
      wallet.openModelD({...signal, asset, stance:short?"SHORT":"BUY", type:short?"SHORT":"LONG",
        id:"Cross20-"+mode+"-"+asset+"-"+current.timestamp, currentPrice:current.close,
        stopLoss: roundPrice(stop) }, current,20,0.004);
    if (pos) {
      if (!model) pos.strategyVersion = "Cross20";
      account.signals[asset] = "OPENED";
    }
  }
  account.lastUpdated = now;
  account.version++;
}

export async function readShadow() {
  const raw = await getRedisClient()?.get<ShadowAccount|string>(key);
  return typeof raw === "string" ? JSON.parse(raw) as ShadowAccount : raw;
}

export async function updateShadow(feeds: Record<string,Candle[]>, modelD: number) {
  const redis = getRedisClient();
  if (!redis) return "offline";
  const lease = await acquireRedisLease(redis,key+":lock",{failFastOnRedisError:true});
  try {
    const now = Date.now();
    const account: ShadowAccount = await readShadow() ?? {...createInitialAccount(),startedAt:now,signals:{}};
    const gap = Math.round((now - account.lastUpdated) / 60000);
    replayCross(account,feeds,now);
    const day = new Date(now).toISOString().slice(0,10);
    const observations = account.observations ??= [];
    if (observations.at(-1)?.day !== day) {
      observations.push({day,equity:account.equity,modelD,cycles:0,maxGapMinutes:0});
      if (observations.length > 365) observations.shift();
    }
    const last = observations.at(-1)!;
    last.cycles++;
    last.maxGapMinutes = Math.max(last.maxGapMinutes,gap);
    await commitWithLease(redis,lease,key,JSON.stringify(account));
    return "updated";
  } finally { await lease.release(); }
}
