import { extractClientIp } from "@/lib/client-ip";
import { RATE_LIMIT_MESSAGE } from "@/lib/messages";
import { HttpError } from "@/lib/validators";

export const RATE_LIMITS = {
  live: { limit: 60, windowMs: 60_000 },
  liveRefresh: { limit: 6, windowMs: 60_000 },
  payoutLookup: { limit: 20, windowMs: 60_000 },
  guaranteeLookup: { limit: 30, windowMs: 60_000 },
} as const;

export type RateLimitBucket = keyof typeof RATE_LIMITS;

export const LOGIN_MAX_FAILURES = 5;
export const LOGIN_LOCK_MS = 15 * 60 * 1000;

const DEFAULT_MAX_KEYS = 8_192;

type WindowEntry = {
  hits: number[];
  touchedAt: number;
};

type LockEntry = {
  failures: number;
  lockedUntil: number;
  touchedAt: number;
};

export type RateLimitDecision = {
  allowed: boolean;
  retryAfterSec: number;
};

type Clock = () => number;

const runtime = globalThis as unknown as {
  rateLimiters?: Map<string, SlidingWindowLimiter>;
  loginLockout?: LoginLockoutStore;
  rateLimitClock?: Clock;
};

function nowMs(): number {
  return runtime.rateLimitClock ? runtime.rateLimitClock() : Date.now();
}

export function setRateLimitClock(clock: Clock | null): void {
  runtime.rateLimitClock = clock ?? undefined;
}

function pruneMap<T extends { touchedAt: number }>(
  store: Map<string, T>,
  maxKeys: number,
  ttlMs: number,
  now: number,
): void {
  for (const [key, entry] of store) {
    if (now - entry.touchedAt >= ttlMs) store.delete(key);
  }
  while (store.size > maxKeys) {
    const oldest = store.keys().next().value;
    if (oldest === undefined) break;
    store.delete(oldest);
  }
}

function touch<T>(store: Map<string, T>, key: string, value: T): void {
  store.delete(key);
  store.set(key, value);
}

export class SlidingWindowLimiter {
  readonly limit: number;
  readonly windowMs: number;
  readonly maxKeys: number;
  private readonly store = new Map<string, WindowEntry>();

  constructor(options: { limit: number; windowMs: number; maxKeys?: number }) {
    this.limit = options.limit;
    this.windowMs = options.windowMs;
    this.maxKeys = options.maxKeys ?? DEFAULT_MAX_KEYS;
  }

  take(key: string, now = nowMs()): RateLimitDecision {
    this.prune(now);
    const safeKey = boundKey(key);
    const windowStart = now - this.windowMs;
    const current = this.store.get(safeKey);
    const hits = (current?.hits ?? []).filter((stamp) => stamp > windowStart);
    if (hits.length >= this.limit) {
      const retryAfterMs = Math.max(1, hits[0]! + this.windowMs - now);
      touch(this.store, safeKey, { hits, touchedAt: now });
      this.enforceBound(now);
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(retryAfterMs / 1000)) };
    }
    hits.push(now);
    touch(this.store, safeKey, { hits, touchedAt: now });
    this.enforceBound(now);
    return { allowed: true, retryAfterSec: 0 };
  }

  prune(now = nowMs()): void {
    pruneMap(this.store, this.maxKeys, this.windowMs, now);
  }

  size(): number {
    return this.store.size;
  }

  reset(): void {
    this.store.clear();
  }

  private enforceBound(now: number): void {
    if (this.store.size <= this.maxKeys) return;
    pruneMap(this.store, this.maxKeys, this.windowMs, now);
  }
}

export class LoginLockoutStore {
  readonly maxFailures: number;
  readonly lockMs: number;
  readonly maxKeys: number;
  private readonly store = new Map<string, LockEntry>();

  constructor(options?: { maxFailures?: number; lockMs?: number; maxKeys?: number }) {
    this.maxFailures = options?.maxFailures ?? LOGIN_MAX_FAILURES;
    this.lockMs = options?.lockMs ?? LOGIN_LOCK_MS;
    this.maxKeys = options?.maxKeys ?? DEFAULT_MAX_KEYS;
  }

  status(key: string, now = nowMs()): RateLimitDecision {
    this.prune(now);
    const entry = this.store.get(boundKey(key));
    if (!entry || entry.lockedUntil <= now) return { allowed: true, retryAfterSec: 0 };
    return {
      allowed: false,
      retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1000)),
    };
  }

  recordFailure(key: string, now = nowMs()): RateLimitDecision {
    this.prune(now);
    const safeKey = boundKey(key);
    const current = this.store.get(safeKey);
    if (current && current.lockedUntil > now) {
      touch(this.store, safeKey, { ...current, touchedAt: now });
      return {
        allowed: false,
        retryAfterSec: Math.max(1, Math.ceil((current.lockedUntil - now) / 1000)),
      };
    }
    const failures = (current?.failures ?? 0) + 1;
    const lockedUntil = failures >= this.maxFailures ? now + this.lockMs : 0;
    touch(this.store, safeKey, { failures, lockedUntil, touchedAt: now });
    this.enforceBound(now);
    if (lockedUntil > now) {
      return { allowed: false, retryAfterSec: Math.max(1, Math.ceil(this.lockMs / 1000)) };
    }
    return { allowed: true, retryAfterSec: 0 };
  }

  recordSuccess(key: string): void {
    this.store.delete(boundKey(key));
  }

  prune(now = nowMs()): void {
    for (const [key, entry] of this.store) {
      if (entry.lockedUntil > now) continue;
      const expiredLock = entry.lockedUntil > 0 && entry.lockedUntil <= now;
      const stale = now - entry.touchedAt >= this.lockMs;
      if (expiredLock || stale) this.store.delete(key);
    }
    while (this.store.size > this.maxKeys) {
      const oldest = this.store.keys().next().value;
      if (oldest === undefined) break;
      this.store.delete(oldest);
    }
  }

  size(): number {
    return this.store.size;
  }

  reset(): void {
    this.store.clear();
  }

  private enforceBound(now: number): void {
    if (this.store.size <= this.maxKeys) return;
    this.prune(now);
  }
}

function boundKey(key: string): string {
  const trimmed = key.trim().slice(0, 64);
  return trimmed === "" ? "unknown" : trimmed;
}

function limiterFor(bucket: RateLimitBucket): SlidingWindowLimiter {
  runtime.rateLimiters ??= new Map();
  const existing = runtime.rateLimiters.get(bucket);
  if (existing) return existing;
  const created = new SlidingWindowLimiter(RATE_LIMITS[bucket]);
  runtime.rateLimiters.set(bucket, created);
  return created;
}

function loginStore(): LoginLockoutStore {
  runtime.loginLockout ??= new LoginLockoutStore();
  return runtime.loginLockout;
}

export function takeRateLimit(bucket: RateLimitBucket, key: string): RateLimitDecision {
  return limiterFor(bucket).take(key);
}

export function enforceRateLimit(req: Request, bucket: RateLimitBucket): void {
  const decision = takeRateLimit(bucket, extractClientIp(req));
  if (!decision.allowed) {
    throw new HttpError(429, RATE_LIMIT_MESSAGE, decision.retryAfterSec);
  }
}

export function loginLockStatus(key: string): RateLimitDecision {
  return loginStore().status(key);
}

export function recordLoginFailure(key: string): RateLimitDecision {
  return loginStore().recordFailure(key);
}

export function recordLoginSuccess(key: string): void {
  loginStore().recordSuccess(key);
}

export function resetRateLimitState(): void {
  if (runtime.rateLimiters) {
    for (const limiter of runtime.rateLimiters.values()) limiter.reset();
  }
  runtime.loginLockout?.reset();
}

export function rateLimitStoreSize(bucket: RateLimitBucket): number {
  return limiterFor(bucket).size();
}
