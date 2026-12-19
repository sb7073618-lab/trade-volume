const OFFSET_MS = 8 * 60 * 60 * 1000;

export type ShanghaiParts = {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
};

function pad(value: number): string {
  return String(value).padStart(2, "0");
}

export function shanghaiParts(utcMs: number): ShanghaiParts {
  const shifted = new Date(utcMs + OFFSET_MS);
  return {
    year: shifted.getUTCFullYear(),
    month: shifted.getUTCMonth() + 1,
    day: shifted.getUTCDate(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    second: shifted.getUTCSeconds(),
  };
}

export function dayKey(utcMs: number): string {
  const parts = shanghaiParts(utcMs);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)}`;
}

export function dayStartMs(key: string): number {
  const [year, month, day] = key.split("-").map(Number);
  return Date.UTC(year, month - 1, day, 0, 0, 0, 0) - OFFSET_MS;
}

export function dayEndMs(key: string): number {
  return dayStartMs(key) + 86_400_000 - 1;
}

export function isDayKey(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const start = dayStartMs(value);
  return Number.isFinite(start) && dayKey(start) === value;
}

export function shiftDayKey(key: string, deltaDays: number): string {
  return dayKey(dayStartMs(key) + deltaDays * 86_400_000);
}

export function previousDayKey(key: string): string {
  return shiftDayKey(key, -1);
}

export function formatShanghaiDateTime(utcMs: number): string {
  const parts = shanghaiParts(utcMs);
  return `${parts.year}-${pad(parts.month)}-${pad(parts.day)} ${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
}

export function formatShanghaiClock(utcMs: number): string {
  const parts = shanghaiParts(utcMs);
  return `${pad(parts.hour)}:${pad(parts.minute)}:${pad(parts.second)}`;
}

export function formatShanghaiMinute(utcMs: number): string {
  const parts = shanghaiParts(utcMs);
  return `${pad(parts.hour)}:${pad(parts.minute)}`;
}
