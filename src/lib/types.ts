export type AddressMode = "both" | "inflow" | "outflow";

export type SyncStatus = "idle" | "ok" | "error";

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
  date: string;
  isToday: boolean;
  finalized: boolean;
  inflow: number;
  outflow: number;
  total: number;
  series: SeriesPoint[];
  lastSyncMs: number | null;
  syncStatus: SyncStatus;
  syncMessage: string;
  syncing: boolean;
};

export type AdminAddress = {
  id: number;
  address: string;
  note: string;
  enabled: boolean;
  mode: AddressMode;
  inflow: number;
  outflow: number;
};

export type AdminState = LiveSnapshot & {
  addresses: AdminAddress[];
  excludeInternal: boolean;
  apiKeyConfigured: boolean;
  apiKeyFromEnv: boolean;
};

export type ChainTransfer = {
  transferKey: string;
  transactionId: string;
  from: string;
  to: string;
  amountRaw: string;
  blockTimestamp: number;
};

export type TrackedAddress = {
  id: number;
  address: string;
  note: string;
  enabled: boolean;
  mode: AddressMode;
};
