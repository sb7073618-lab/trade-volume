import { formatShanghaiMinute } from "@/lib/shanghai";
import { parseUsdtRaw, rawToUsdt } from "@/lib/tron";
import type { AddressMode, ChainTransfer, SeriesPoint, TrackedAddress } from "@/lib/types";

const MINUTE_MS = 60_000;

export type VolumeTotals = {
  inflowRaw: bigint;
  outflowRaw: bigint;
  inflow: number;
  outflow: number;
  total: number;
};

export type AddressTotals = {
  id: number;
  inflow: number;
  outflow: number;
};

export function dedupeTransfers(transfers: ChainTransfer[]): ChainTransfer[] {
  const seen = new Map<string, ChainTransfer>();
  for (const transfer of transfers) {
    if (!seen.has(transfer.transferKey)) seen.set(transfer.transferKey, transfer);
  }
  return [...seen.values()];
}

export function inBeijingDay(timestamp: number, dayStart: number, nowMs: number): boolean {
  return timestamp >= dayStart && timestamp <= nowMs;
}

export function aggregateVolume(
  transfers: ChainTransfer[],
  addresses: TrackedAddress[],
  excludeInternal: boolean,
  dayStart: number,
  nowMs: number,
): { totals: VolumeTotals; byAddress: AddressTotals[]; series: SeriesPoint[] } {
  const configured = new Set(addresses.map((item) => item.address));
  const enabled = new Map(addresses.filter((item) => item.enabled).map((item) => [item.address, item]));
  const unique = dedupeTransfers(transfers).filter((transfer) =>
    inBeijingDay(transfer.blockTimestamp, dayStart, nowMs),
  );
  unique.sort((left, right) => left.blockTimestamp - right.blockTimestamp || left.transferKey.localeCompare(right.transferKey));

  const addressRaw = new Map<number, { inflow: bigint; outflow: bigint }>();
  for (const item of addresses) addressRaw.set(item.id, { inflow: 0n, outflow: 0n });

  let inflowRaw = 0n;
  let outflowRaw = 0n;
  const events: { atMs: number; inflow: bigint; outflow: bigint }[] = [];

  for (const transfer of unique) {
    const amount = parseUsdtRaw(transfer.amountRaw);
    if (amount === null || amount <= 0n) continue;
    const internal = configured.has(transfer.from) && configured.has(transfer.to);
    if (excludeInternal && internal) continue;

    let addIn = 0n;
    let addOut = 0n;
    const receiver = enabled.get(transfer.to);
    if (receiver && countsInflow(receiver.mode)) {
      addIn = amount;
      const bucket = addressRaw.get(receiver.id);
      if (bucket) bucket.inflow += amount;
    }
    const sender = enabled.get(transfer.from);
    if (sender && countsOutflow(sender.mode)) {
      addOut = amount;
      const bucket = addressRaw.get(sender.id);
      if (bucket) bucket.outflow += amount;
    }
    if (addIn === 0n && addOut === 0n) continue;
    inflowRaw += addIn;
    outflowRaw += addOut;
    events.push({ atMs: transfer.blockTimestamp, inflow: addIn, outflow: addOut });
  }

  return {
    totals: {
      inflowRaw,
      outflowRaw,
      inflow: rawToUsdt(inflowRaw),
      outflow: rawToUsdt(outflowRaw),
      total: rawToUsdt(inflowRaw + outflowRaw),
    },
    byAddress: addresses.map((item) => {
      const bucket = addressRaw.get(item.id) ?? { inflow: 0n, outflow: 0n };
      return { id: item.id, inflow: rawToUsdt(bucket.inflow), outflow: rawToUsdt(bucket.outflow) };
    }),
    series: buildSeries(dayStart, nowMs, events),
  };
}

function countsInflow(mode: AddressMode): boolean {
  return mode === "both" || mode === "inflow";
}

function countsOutflow(mode: AddressMode): boolean {
  return mode === "both" || mode === "outflow";
}

function buildSeries(
  dayStart: number,
  nowMs: number,
  events: { atMs: number; inflow: bigint; outflow: bigint }[],
): SeriesPoint[] {
  const end = Math.max(dayStart, nowMs);
  const lastMinute = Math.min(1439, Math.max(0, Math.floor((end - dayStart) / MINUTE_MS)));
  const points: SeriesPoint[] = [];
  let inflow = 0n;
  let outflow = 0n;
  let index = 0;
  for (let minute = 0; minute <= lastMinute; minute += 1) {
    const atMs = minute === lastMinute ? end : dayStart + minute * MINUTE_MS;
    while (index < events.length && events[index].atMs <= atMs) {
      inflow += events[index].inflow;
      outflow += events[index].outflow;
      index += 1;
    }
    points.push({
      atMs,
      label: formatShanghaiMinute(atMs),
      inflow: rawToUsdt(inflow),
      outflow: rawToUsdt(outflow),
    });
  }
  if (points.length === 0) {
    points.push({ atMs: dayStart, label: formatShanghaiMinute(dayStart), inflow: 0, outflow: 0 });
  }
  return points;
}

export function emptySeries(nowMs: number, dayStart: number): SeriesPoint[] {
  return buildSeries(dayStart, nowMs, []);
}
