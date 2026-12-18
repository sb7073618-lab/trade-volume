export type MetricKey = "inflow" | "outflow";

export const METRICS: MetricKey[] = ["inflow", "outflow"];

export type MetricConfig = {
  basePerMin: number;
  ratioPercent: number;
  volatilityPercent: number;
};

export type DisplaySettings = {
  title: string;
  subtitle: string;
  logoUrl: string;
  currency: string;
  decimals: 0 | 2;
};

export type SeriesPoint = {
  atMs: number;
  label: string;
  inflow: number;
  outflow: number;
};

export type LiveSnapshot = DisplaySettings & {
  nowMs: number;
  inflow: number;
  outflow: number;
  total: number;
  series: SeriesPoint[];
  status: "live";
};

export type Projection = {
  expectedPerMin: number;
  lowPerMin: number;
  highPerMin: number;
  projectedClose: number;
  fullDayReference: number;
};

export type AdminState = LiveSnapshot & {
  metrics: Record<MetricKey, MetricConfig>;
  projection: Record<MetricKey, Projection>;
};
