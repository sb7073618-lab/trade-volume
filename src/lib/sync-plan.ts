export const STALE_MS = 60_000;
export const REFRESH_COOLDOWN_MS = 10_000;
export const ERROR_COOLDOWN_MS = 60_000;
export const SYNC_OVERLAP_MS = 3 * 60_000;
export const INSERT_CHUNK = 1_000;

export type SyncMode = "full" | "incremental";

export type SyncPlan = {
  mode: SyncMode;
  minTimestamp: number;
  maxTimestamp: number;
};

export function planSyncWindow(input: {
  dayKey: string;
  storedDayKey: string;
  lastSyncMs: number | null;
  needsFullSync: boolean;
  nowMs: number;
  dayStartMs: number;
  overlapMs?: number;
}): SyncPlan {
  const overlapMs = input.overlapMs ?? SYNC_OVERLAP_MS;
  const full =
    input.needsFullSync ||
    input.storedDayKey !== input.dayKey ||
    input.lastSyncMs === null ||
    input.lastSyncMs < input.dayStartMs;
  if (full) {
    return { mode: "full", minTimestamp: input.dayStartMs, maxTimestamp: input.nowMs };
  }
  const lastSyncMs = input.lastSyncMs ?? input.dayStartMs;
  return {
    mode: "incremental",
    minTimestamp: Math.max(input.dayStartMs, lastSyncMs - overlapMs),
    maxTimestamp: input.nowMs,
  };
}

export function planClosedDayWindow(input: {
  dayStartMs: number;
  dayEndMs: number;
  lastSyncMs: number | null;
  needsFullSync: boolean;
  overlapMs?: number;
}): SyncPlan {
  const overlapMs = input.overlapMs ?? SYNC_OVERLAP_MS;
  const full =
    input.needsFullSync || input.lastSyncMs === null || input.lastSyncMs < input.dayStartMs;
  if (full) {
    return { mode: "full", minTimestamp: input.dayStartMs, maxTimestamp: input.dayEndMs };
  }
  const lastSyncMs = input.lastSyncMs ?? input.dayStartMs;
  return {
    mode: "incremental",
    minTimestamp: Math.max(input.dayStartMs, lastSyncMs - overlapMs),
    maxTimestamp: input.dayEndMs,
  };
}

export function isSnapshotFresh(input: {
  dayKey: string;
  storedDayKey: string;
  status: string;
  lastSyncMs: number | null;
  needsFullSync: boolean;
  nowMs: number;
  staleMs?: number;
}): boolean {
  const staleMs = input.staleMs ?? STALE_MS;
  return (
    !input.needsFullSync &&
    input.storedDayKey === input.dayKey &&
    input.status === "ok" &&
    input.lastSyncMs !== null &&
    input.nowMs - input.lastSyncMs < staleMs
  );
}

export function isRefreshCooling(input: {
  nowMs: number;
  lastManualMs: number | null;
  lastSyncMs: number | null;
  storedDayKey: string;
  dayKey: string;
  cooldownMs?: number;
}): boolean {
  const cooldownMs = input.cooldownMs ?? REFRESH_COOLDOWN_MS;
  if (input.lastManualMs !== null && input.nowMs - input.lastManualMs < cooldownMs) return true;
  return (
    input.lastSyncMs !== null &&
    input.storedDayKey === input.dayKey &&
    input.nowMs - input.lastSyncMs < cooldownMs
  );
}

export function isErrorCooling(input: {
  status: string;
  lastAttemptMs: number | null;
  nowMs: number;
  cooldownMs?: number;
}): boolean {
  if (input.status !== "error") return false;
  if (input.lastAttemptMs === null) return false;
  const cooldownMs = input.cooldownMs ?? ERROR_COOLDOWN_MS;
  return input.nowMs - input.lastAttemptMs < cooldownMs;
}

export function chunkItems<T>(items: T[], size: number): T[][] {
  if (size <= 0) throw new Error("chunk size must be positive");
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

export function keyedPace(apiKey: string): { concurrency: number; pageDelayMs: number; addressDelayMs: number } {
  if (apiKey.trim() !== "") {
    return { concurrency: 1, pageDelayMs: 180, addressDelayMs: 250 };
  }
  return { concurrency: 1, pageDelayMs: 300, addressDelayMs: 400 };
}
