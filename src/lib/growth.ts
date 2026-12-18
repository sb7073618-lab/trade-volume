import type { Query } from "@/lib/db";
import { withTx } from "@/lib/db";
import {
  buildSeries,
  drawFactor,
  MINUTE_MS,
  projectMetric,
  type Anchor,
  type Segment,
} from "@/lib/engine";
import { dayKey, dayStartMs } from "@/lib/shanghai";
import type { AdminState, DisplaySettings, LiveSnapshot, MetricConfig, MetricKey } from "@/lib/types";
import { METRICS } from "@/lib/types";

type MetricState = {
  segments: Segment[];
  factors: Map<number, number>;
  anchors: Anchor[];
};

function num(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function nullableMs(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  return num(value);
}

function sameConfig(left: MetricConfig, right: MetricConfig): boolean {
  return (
    left.basePerMin === right.basePerMin &&
    left.ratioPercent === right.ratioPercent &&
    left.volatilityPercent === right.volatilityPercent
  );
}

async function lockSettings(query: Query): Promise<void> {
  await query("select id from app_settings where id = 1 for update");
}

async function readSettings(query: Query): Promise<DisplaySettings> {
  const rows = await query<{
    title: string;
    subtitle: string;
    logo_url: string;
    currency: string;
    decimals: number;
  }>("select title, subtitle, logo_url, currency, decimals from app_settings where id = 1");
  const row = rows[0];
  const decimals = num(row?.decimals) === 0 ? 0 : 2;
  return {
    title: row?.title ?? "",
    subtitle: row?.subtitle ?? "",
    logoUrl: row?.logo_url ?? "",
    currency: row?.currency?.trim() || "USDT",
    decimals,
  };
}

async function readConfigs(query: Query): Promise<Record<MetricKey, MetricConfig>> {
  const rows = await query<{
    metric: MetricKey;
    base_per_min: number;
    ratio_percent: number;
    volatility_percent: number;
  }>("select metric, base_per_min, ratio_percent, volatility_percent from metric_config");
  const configs = {
    inflow: { basePerMin: 3500, ratioPercent: 100, volatilityPercent: 15 },
    outflow: { basePerMin: 2800, ratioPercent: 100, volatilityPercent: 15 },
  };
  for (const row of rows) {
    if (row.metric !== "inflow" && row.metric !== "outflow") continue;
    configs[row.metric] = {
      basePerMin: num(row.base_per_min),
      ratioPercent: num(row.ratio_percent),
      volatilityPercent: num(row.volatility_percent),
    };
  }
  return configs;
}

async function readSegments(query: Query, metric: MetricKey, key: string): Promise<Segment[]> {
  const rows = await query<{
    start_ms: unknown;
    end_ms: unknown;
    base_per_min: unknown;
    ratio_percent: unknown;
    volatility_percent: unknown;
  }>(
    `select start_ms, end_ms, base_per_min, ratio_percent, volatility_percent
     from growth_segments
     where metric = $1 and day_key = $2
     order by start_ms asc, id asc`,
    [metric, key],
  );
  return rows.map((row) => ({
    startMs: num(row.start_ms),
    endMs: nullableMs(row.end_ms),
    basePerMin: num(row.base_per_min),
    ratioPercent: num(row.ratio_percent),
    volatilityPercent: num(row.volatility_percent),
  }));
}

async function ensureOpenSegment(
  query: Query,
  metric: MetricKey,
  key: string,
  start: number,
  config: MetricConfig,
): Promise<void> {
  const open = await query(
    "select id from growth_segments where metric = $1 and day_key = $2 and end_ms is null",
    [metric, key],
  );
  if (open.length > 0) return;
  await query(
    `insert into growth_segments
      (metric, day_key, start_ms, end_ms, base_per_min, ratio_percent, volatility_percent)
     values ($1, $2, $3, null, $4, $5, $6)
     on conflict (metric, day_key) where end_ms is null do nothing`,
    [metric, key, start, config.basePerMin, config.ratioPercent, config.volatilityPercent],
  );
}

function segmentAt(segments: Segment[], ms: number): Segment | undefined {
  return segments.find((segment) => segment.startMs <= ms && (segment.endMs === null || segment.endMs > ms));
}

async function ensureFactors(
  query: Query,
  metric: MetricKey,
  key: string,
  start: number,
  nowMs: number,
  config: MetricConfig,
  segments: Segment[],
): Promise<Map<number, number>> {
  const currentIdx = Math.min(1439, Math.max(0, Math.floor((nowMs - start) / MINUTE_MS)));
  const existingRows = await query<{ minute_index: unknown; factor: unknown }>(
    "select minute_index, factor from minute_factors where day_key = $1 and metric = $2",
    [key, metric],
  );
  const factors = new Map<number, number>();
  for (const row of existingRows) factors.set(num(row.minute_index), num(row.factor));
  const missing: { minute: number; factor: number }[] = [];
  for (let minute = 0; minute <= currentIdx; minute += 1) {
    if (factors.has(minute)) continue;
    const minuteStart = start + minute * MINUTE_MS;
    const segment = segmentAt(segments, minuteStart);
    const volatility = segment?.volatilityPercent ?? config.volatilityPercent;
    const factor = drawFactor(volatility);
    factors.set(minute, factor);
    missing.push({ minute, factor });
  }
  if (missing.length > 0) {
    const params: unknown[] = [];
    const values = missing.map((row, index) => {
      const base = index * 4;
      params.push(key, metric, row.minute, row.factor);
      return `($${base + 1}, $${base + 2}, $${base + 3}, $${base + 4})`;
    });
    await query(
      `insert into minute_factors (day_key, metric, minute_index, factor)
       values ${values.join(", ")}
       on conflict (day_key, metric, minute_index) do nothing`,
      params,
    );
    const refreshed = await query<{ minute_index: unknown; factor: unknown }>(
      "select minute_index, factor from minute_factors where day_key = $1 and metric = $2",
      [key, metric],
    );
    factors.clear();
    for (const row of refreshed) factors.set(num(row.minute_index), num(row.factor));
  }
  return factors;
}

async function readAnchors(query: Query, metric: MetricKey, key: string): Promise<Anchor[]> {
  const rows = await query<{ at_ms: unknown; value: unknown }>(
    `select at_ms, value from value_anchors
     where metric = $1 and day_key = $2
     order by at_ms asc, id asc`,
    [metric, key],
  );
  return rows.map((row) => ({ atMs: num(row.at_ms), value: num(row.value) }));
}

async function prepareMetric(
  query: Query,
  metric: MetricKey,
  key: string,
  start: number,
  nowMs: number,
  config: MetricConfig,
): Promise<MetricState> {
  await ensureOpenSegment(query, metric, key, start, config);
  const segments = await readSegments(query, metric, key);
  const factors = await ensureFactors(query, metric, key, start, nowMs, config, segments);
  const anchors = await readAnchors(query, metric, key);
  return { segments, factors, anchors };
}

async function buildSnapshot(query: Query, nowMs: number): Promise<{
  settings: DisplaySettings;
  configs: Record<MetricKey, MetricConfig>;
  live: Omit<LiveSnapshot, keyof DisplaySettings | "status"> & { status: "live" };
}> {
  await lockSettings(query);
  const key = dayKey(nowMs);
  const start = dayStartMs(key);
  const settings = await readSettings(query);
  const configs = await readConfigs(query);
  const prepared = {
    inflow: await prepareMetric(query, "inflow", key, start, nowMs, configs.inflow),
    outflow: await prepareMetric(query, "outflow", key, start, nowMs, configs.outflow),
  };
  const computed = buildSeries(start, nowMs, prepared.inflow, prepared.outflow);
  return {
    settings,
    configs,
    live: {
      nowMs,
      inflow: computed.inflow,
      outflow: computed.outflow,
      total: computed.inflow + computed.outflow,
      series: computed.series,
      status: "live",
    },
  };
}

function toLive(settings: DisplaySettings, live: Omit<LiveSnapshot, keyof DisplaySettings>): LiveSnapshot {
  return { ...settings, ...live };
}

export async function getLiveSnapshot(nowMs = Date.now()): Promise<LiveSnapshot> {
  return withTx(async (query) => {
    const built = await buildSnapshot(query, nowMs);
    return toLive(built.settings, built.live);
  });
}

export async function getAdminState(nowMs = Date.now()): Promise<AdminState> {
  return withTx(async (query) => {
    const built = await buildSnapshot(query, nowMs);
    return {
      ...toLive(built.settings, built.live),
      metrics: built.configs,
      projection: {
        inflow: projectMetric(built.configs.inflow, built.live.inflow, nowMs),
        outflow: projectMetric(built.configs.outflow, built.live.outflow, nowMs),
      },
    };
  });
}

export async function saveSettings(settings: DisplaySettings): Promise<void> {
  await withTx(async (query) => {
    await lockSettings(query);
    await query(
      `update app_settings
       set title = $1, subtitle = $2, logo_url = $3, currency = $4, decimals = $5
       where id = 1`,
      [settings.title, settings.subtitle, settings.logoUrl, settings.currency, settings.decimals],
    );
  });
}

async function applyConfig(query: Query, metric: MetricKey, next: MetricConfig, nowMs: number): Promise<void> {
  const key = dayKey(nowMs);
  const start = dayStartMs(key);
  const currentRows = await query<{
    base_per_min: unknown;
    ratio_percent: unknown;
    volatility_percent: unknown;
  }>("select base_per_min, ratio_percent, volatility_percent from metric_config where metric = $1 for update", [
    metric,
  ]);
  const current: MetricConfig = {
    basePerMin: num(currentRows[0]?.base_per_min),
    ratioPercent: num(currentRows[0]?.ratio_percent),
    volatilityPercent: num(currentRows[0]?.volatility_percent),
  };
  await prepareMetric(query, metric, key, start, nowMs, current);
  if (sameConfig(current, next)) return;
  const open = await query<{ id: unknown; start_ms: unknown }>(
    "select id, start_ms from growth_segments where metric = $1 and day_key = $2 and end_ms is null order by id desc limit 1",
    [metric, key],
  );
  if (open.length > 0 && num(open[0]?.start_ms) >= nowMs) {
    await query(
      `update growth_segments
       set base_per_min = $2, ratio_percent = $3, volatility_percent = $4
       where id = $1`,
      [open[0]?.id, next.basePerMin, next.ratioPercent, next.volatilityPercent],
    );
  } else {
    await query(
      "update growth_segments set end_ms = $1 where metric = $2 and day_key = $3 and end_ms is null",
      [nowMs, metric, key],
    );
    await query(
      `insert into growth_segments
        (metric, day_key, start_ms, end_ms, base_per_min, ratio_percent, volatility_percent)
       values ($1, $2, $3, null, $4, $5, $6)`,
      [metric, key, nowMs, next.basePerMin, next.ratioPercent, next.volatilityPercent],
    );
  }
  await query(
    `update metric_config
     set base_per_min = $2, ratio_percent = $3, volatility_percent = $4, updated_at = now()
     where metric = $1`,
    [metric, next.basePerMin, next.ratioPercent, next.volatilityPercent],
  );
}

export async function saveMetrics(metrics: Record<MetricKey, MetricConfig>, nowMs = Date.now()): Promise<void> {
  await withTx(async (query) => {
    await lockSettings(query);
    for (const metric of METRICS) {
      await applyConfig(query, metric, metrics[metric], nowMs);
    }
  });
}

export async function setAnchor(metric: MetricKey, value: number, nowMs = Date.now()): Promise<void> {
  await withTx(async (query) => {
    await lockSettings(query);
    const key = dayKey(nowMs);
    const configs = await readConfigs(query);
    await prepareMetric(query, metric, key, dayStartMs(key), nowMs, configs[metric]);
    await query("insert into value_anchors (metric, day_key, at_ms, value) values ($1, $2, $3, $4)", [
      metric,
      key,
      nowMs,
      value,
    ]);
  });
}

export async function resetToday(nowMs = Date.now()): Promise<void> {
  await withTx(async (query) => {
    await lockSettings(query);
    const key = dayKey(nowMs);
    const configs = await readConfigs(query);
    for (const metric of METRICS) {
      await prepareMetric(query, metric, key, dayStartMs(key), nowMs, configs[metric]);
      await query("insert into value_anchors (metric, day_key, at_ms, value) values ($1, $2, $3, 0)", [
        metric,
        key,
        nowMs,
      ]);
    }
  });
}
