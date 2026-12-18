import { randomInt } from "node:crypto";
import { dayKey, dayStartMs, formatShanghaiMinute } from "@/lib/shanghai";
import type { MetricConfig, Projection, SeriesPoint } from "@/lib/types";

export const MINUTE_MS = 60_000;
export const DAY_MINUTES = 1440;

export type Segment = {
  startMs: number;
  endMs: number | null;
  basePerMin: number;
  ratioPercent: number;
  volatilityPercent: number;
};

export type Anchor = {
  atMs: number;
  value: number;
};

export function drawFactor(volatilityPercent: number): number {
  const span = Math.min(100, Math.max(0, volatilityPercent)) / 100;
  if (span === 0) return 1;
  const unit = randomInt(0, 0x100000000) / 0xffffffff;
  return 1 - span + unit * 2 * span;
}

export function naturalIntegralAt(
  dayStart: number,
  segments: Segment[],
  factors: Map<number, number>,
  targets: number[],
): number[] {
  const ordered = [...segments].sort((a, b) => a.startMs - b.startMs);
  const results: number[] = [];
  let acc = 0;
  let cursor = dayStart;
  let index = 0;
  for (const target of targets) {
    if (target < cursor) {
      results.push(acc);
      continue;
    }
    while (cursor < target) {
      while (index < ordered.length && (ordered[index].endMs ?? Number.POSITIVE_INFINITY) <= cursor) index += 1;
      const segment = ordered[index];
      if (!segment || segment.startMs > cursor) {
        cursor = segment && segment.startMs > cursor ? Math.min(segment.startMs, target) : target;
        continue;
      }
      const segmentEnd = segment.endMs ?? Number.POSITIVE_INFINITY;
      const minuteIndex = Math.floor((cursor - dayStart) / MINUTE_MS);
      const minuteEnd = dayStart + (minuteIndex + 1) * MINUTE_MS;
      const sliceEnd = Math.min(target, segmentEnd, minuteEnd);
      const factor = factors.get(minuteIndex) ?? 1;
      const perMinute = segment.basePerMin * (segment.ratioPercent / 100) * factor;
      acc += perMinute * ((sliceEnd - cursor) / MINUTE_MS);
      cursor = sliceEnd;
    }
    results.push(acc);
  }
  return results;
}

export function evaluateMetric(
  dayStart: number,
  segments: Segment[],
  factors: Map<number, number>,
  anchors: Anchor[],
  times: number[],
): number[] {
  const needed = [dayStart, ...times];
  for (const anchor of anchors) {
    if (anchor.atMs >= dayStart) needed.push(anchor.atMs);
  }
  const unique = [...new Set(needed)].sort((a, b) => a - b);
  const integrated = naturalIntegralAt(dayStart, segments, factors, unique);
  const natural = new Map<number, number>();
  unique.forEach((time, index) => natural.set(time, integrated[index] ?? 0));
  const sorted = [...anchors].filter((anchor) => anchor.atMs >= dayStart).sort((a, b) => a.atMs - b.atMs);
  return times.map((time) => {
    let originMs = dayStart;
    let originVal = 0;
    for (const anchor of sorted) {
      if (anchor.atMs <= time) {
        originMs = anchor.atMs;
        originVal = anchor.value;
      } else {
        break;
      }
    }
    return originVal + (natural.get(time) ?? 0) - (natural.get(originMs) ?? 0);
  });
}

export function seriesTimes(dayStart: number, nowMs: number): number[] {
  const elapsed = Math.floor((nowMs - dayStart) / MINUTE_MS);
  const currentIdx = Math.min(DAY_MINUTES - 1, Math.max(0, elapsed));
  const times: number[] = [];
  for (let minute = 0; minute <= currentIdx; minute += 1) times.push(dayStart + minute * MINUTE_MS);
  if (times[times.length - 1] !== nowMs) times.push(nowMs);
  return times;
}

export function buildSeries(
  dayStart: number,
  nowMs: number,
  inflow: { segments: Segment[]; factors: Map<number, number>; anchors: Anchor[] },
  outflow: { segments: Segment[]; factors: Map<number, number>; anchors: Anchor[] },
): { series: SeriesPoint[]; inflow: number; outflow: number } {
  const times = seriesTimes(dayStart, nowMs);
  const inflowValues = evaluateMetric(dayStart, inflow.segments, inflow.factors, inflow.anchors, times);
  const outflowValues = evaluateMetric(dayStart, outflow.segments, outflow.factors, outflow.anchors, times);
  const series = times.map((atMs, index) => ({
    atMs,
    label: formatShanghaiMinute(atMs),
    inflow: inflowValues[index] ?? 0,
    outflow: outflowValues[index] ?? 0,
  }));
  return {
    series,
    inflow: inflowValues[inflowValues.length - 1] ?? 0,
    outflow: outflowValues[outflowValues.length - 1] ?? 0,
  };
}

export function projectMetric(config: MetricConfig, current: number, nowMs: number): Projection {
  const start = dayStartMs(dayKey(nowMs));
  const dayEnd = start + DAY_MINUTES * MINUTE_MS;
  const expectedPerMin = config.basePerMin * (config.ratioPercent / 100);
  const span = config.volatilityPercent / 100;
  const remainingMin = Math.max(0, (dayEnd - nowMs) / MINUTE_MS);
  return {
    expectedPerMin,
    lowPerMin: expectedPerMin * (1 - span),
    highPerMin: expectedPerMin * (1 + span),
    projectedClose: current + expectedPerMin * remainingMin,
    fullDayReference: expectedPerMin * DAY_MINUTES,
  };
}
