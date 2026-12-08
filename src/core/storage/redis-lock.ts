import type { Redis } from "@upstash/redis";

export const DEFAULT_LOCK_TTL_MS = 30_000;
export const DEFAULT_LOCK_ACQUIRE_TIMEOUT_MS = 8_000;
export const DEFAULT_LOCK_POLL_MS = 75;

const RELEASE_IF_OWNER_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("DEL", KEYS[1])
end
return 0
`;

const EXTEND_IF_OWNER_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  return redis.call("PEXPIRE", KEYS[1], ARGV[2])
end
return 0
`;

const SET_IF_OWNER_SCRIPT = `
if redis.call("GET", KEYS[1]) == ARGV[1] then
  redis.call("SET", KEYS[2], ARGV[2])
  return 1
end
return 0
`;

export class LockAcquisitionTimeoutError extends Error {
  readonly code = "LOCK_TIMEOUT";

  constructor(key: string, timeoutMs: number) {
    super(`Timed out after ${timeoutMs}ms waiting for distributed lock ${key}`);
    this.name = "LockAcquisitionTimeoutError";
  }
}

export class LockLostError extends Error {
  readonly code = "LOCK_LOST";

  constructor(key: string) {
    super(`Distributed lock ${key} is no longer owned by this worker; commit aborted`);
    this.name = "LockLostError";
  }
}

export interface RedisLease {
  readonly key: string;
  readonly token: string;
  readonly ttlMs: number;
  readonly supportsAtomicScripts: boolean;
  extend(): Promise<boolean>;
  release(): Promise<void>;
  stopRenewal(): void;
}

export interface AcquireLeaseOptions {
  ttlMs?: number;
  acquireTimeoutMs?: number;
  pollMs?: number;
  autoRenew?: boolean;
  errorContext?: string;
  failFastOnRedisError?: boolean;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function canEval(redis: Redis): boolean {
  return typeof (redis as unknown as { eval?: unknown }).eval === "function";
}

export async function acquireRedisLease(
  redis: Redis,
  key: string,
  options: AcquireLeaseOptions = {}
): Promise<RedisLease> {
  const ttlMs = options.ttlMs ?? DEFAULT_LOCK_TTL_MS;
  const acquireTimeoutMs = options.acquireTimeoutMs ?? DEFAULT_LOCK_ACQUIRE_TIMEOUT_MS;
  const pollMs = options.pollMs ?? DEFAULT_LOCK_POLL_MS;
  const autoRenew = options.autoRenew ?? true;
  const supportsAtomicScripts = canEval(redis);
  const token = `${Date.now()}_${Math.random().toString(36).slice(2)}_${process.pid ?? 0}`;
  const startedAt = Date.now();

  while (Date.now() - startedAt < acquireTimeoutMs) {
    try {
      const acquired = await redis.set(key, token, { nx: true, px: ttlMs });
      if (acquired === "OK") {
        let lost = false;
        let renewalTimer: ReturnType<typeof setInterval> | null = null;

        const extend = async (): Promise<boolean> => {
          if (lost) return false;
          try {
            if (supportsAtomicScripts) {
              const result = await redis.eval<[string, number], number>(
                EXTEND_IF_OWNER_SCRIPT,
                [key],
                [token, ttlMs]
              );
              if (result !== 1) {
                lost = true;
                return false;
              }
              return true;
            }
            const current = await redis.get<string>(key);
            if (current !== token) {
              lost = true;
              return false;
            }
            return true;
          } catch {
            return false;
          }
        };

        if (autoRenew) {
          renewalTimer = setInterval(() => {
            void extend();
          }, Math.max(1_000, Math.floor(ttlMs / 3)));
          if (typeof renewalTimer.unref === "function") {
            renewalTimer.unref();
          }
        }

        const stopRenewal = () => {
          if (renewalTimer) {
            clearInterval(renewalTimer);
            renewalTimer = null;
          }
        };

        return {
          key,
          token,
          ttlMs,
          supportsAtomicScripts,
          extend,
          stopRenewal,
          release: async () => {
            stopRenewal();
            if (lost) return;
            try {
              if (supportsAtomicScripts) {
                await redis.eval<[string], number>(RELEASE_IF_OWNER_SCRIPT, [key], [token]);
                return;
              }
              const current = await redis.get<string>(key);
              if (current === token) {
                await redis.del(key);
              }
            } catch {
              // The lease expires automatically even if an explicit release fails.
            }
          },
        };
      }
    } catch (error: any) {
      if (options.failFastOnRedisError) {
        const context = options.errorContext ? `${options.errorContext} ` : "";
        throw new Error(
          `Upstash Redis error acquiring ${context}lock: ${error?.message || String(error)}`
        );
      }
    }
    await sleep(pollMs + Math.floor(Math.random() * pollMs));
  }

  throw new LockAcquisitionTimeoutError(key, acquireTimeoutMs);
}

export async function commitWithLease(
  redis: Redis,
  lease: RedisLease,
  stateKey: string,
  serializedState: string
): Promise<void> {
  if (lease.supportsAtomicScripts) {
    const committed = await redis.eval<[string, string], number>(
      SET_IF_OWNER_SCRIPT,
      [lease.key, stateKey],
      [lease.token, serializedState]
    );
    if (committed !== 1) {
      throw new LockLostError(lease.key);
    }
    return;
  }

  const current = await redis.get<string>(lease.key);
  if (current !== lease.token) {
    throw new LockLostError(lease.key);
  }
  await redis.set(stateKey, serializedState);
}

export function isLockContentionError(error: unknown): boolean {
  return (
    error instanceof LockAcquisitionTimeoutError ||
    (typeof error === "object" &&
      error !== null &&
      (error as { code?: string }).code === "LOCK_TIMEOUT")
  );
}
