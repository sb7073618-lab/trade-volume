import { aggregateVolume, emptySeries } from "@/lib/aggregate";
import { sql, withTx, type Query } from "@/lib/db";
import { dayKey, dayStartMs } from "@/lib/shanghai";
import { fetchAddressTransfers, TronGridError } from "@/lib/trongrid";
import type {
  AddressMode,
  AdminState,
  ChainTransfer,
  DisplaySettings,
  LiveSnapshot,
  SyncStatus,
  TrackedAddress,
} from "@/lib/types";
import { HttpError } from "@/lib/validators";

const STALE_MS = 60_000;
const REFRESH_COOLDOWN_MS = 10_000;
const MAX_ADDRESSES = 40;

type SyncRow = {
  day_key: string;
  last_sync_ms: unknown;
  last_attempt_ms: unknown;
  last_manual_ms: unknown;
  status: SyncStatus;
  message: string;
};

let syncFlight: Promise<void> | null = null;

function num(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function nullableMs(value: unknown): number | null {
  if (value === null || value === undefined || value === "") return null;
  const parsed = num(value);
  return parsed > 0 ? parsed : null;
}

function envApiKey(): string {
  return (process.env.TRONGRID_API_KEY ?? "").trim();
}

async function readSettings(query: Query): Promise<DisplaySettings & { excludeInternal: boolean; storedApiKey: string }> {
  const rows = await query<{
    title: string;
    subtitle: string;
    logo_url: string;
    currency: string;
    decimals: number;
    exclude_internal: boolean;
    trongrid_api_key: string;
  }>(
    "select title, subtitle, logo_url, currency, decimals, exclude_internal, trongrid_api_key from app_settings where id = 1",
  );
  const row = rows[0];
  return {
    title: row?.title ?? "",
    subtitle: row?.subtitle ?? "",
    logoUrl: row?.logo_url ?? "",
    currency: row?.currency?.trim() || "USDT",
    decimals: num(row?.decimals) === 0 ? 0 : 2,
    excludeInternal: row?.exclude_internal !== false,
    storedApiKey: row?.trongrid_api_key?.trim() ?? "",
  };
}

async function readAddresses(query: Query): Promise<TrackedAddress[]> {
  const rows = await query<{
    id: unknown;
    address: string;
    note: string;
    enabled: boolean;
    mode: AddressMode;
  }>("select id, address, note, enabled, mode from tron_addresses order by id asc");
  return rows.map((row) => ({
    id: num(row.id),
    address: row.address,
    note: row.note ?? "",
    enabled: row.enabled !== false,
    mode: row.mode === "inflow" || row.mode === "outflow" ? row.mode : "both",
  }));
}

async function readSync(query: Query): Promise<SyncRow> {
  const rows = await query<SyncRow>(
    "select day_key, last_sync_ms, last_attempt_ms, last_manual_ms, status, message from sync_state where id = 1",
  );
  return (
    rows[0] ?? {
      day_key: "",
      last_sync_ms: null,
      last_attempt_ms: null,
      last_manual_ms: null,
      status: "idle",
      message: "",
    }
  );
}

async function readTransfers(query: Query, key: string): Promise<ChainTransfer[]> {
  const rows = await query<{
    transfer_key: string;
    transaction_id: string;
    from_address: string;
    to_address: string;
    amount_raw: string;
    block_timestamp: unknown;
  }>(
    `select transfer_key, transaction_id, from_address, to_address, amount_raw, block_timestamp
     from tron_transfers where day_key = $1 order by block_timestamp asc, transfer_key asc`,
    [key],
  );
  return rows.map((row) => ({
    transferKey: row.transfer_key,
    transactionId: row.transaction_id,
    from: row.from_address,
    to: row.to_address,
    amountRaw: row.amount_raw,
    blockTimestamp: num(row.block_timestamp),
  }));
}

function publicSettings(settings: DisplaySettings): DisplaySettings {
  return {
    title: settings.title,
    subtitle: settings.subtitle,
    logoUrl: settings.logoUrl,
    currency: settings.currency,
    decimals: settings.decimals,
  };
}

async function buildLive(query: Query, nowMs: number): Promise<{ live: LiveSnapshot; addresses: TrackedAddress[]; excludeInternal: boolean; apiKeyFromEnv: boolean; apiKeyConfigured: boolean }> {
  const key = dayKey(nowMs);
  const start = dayStartMs(key);
  const settings = await readSettings(query);
  const addresses = await readAddresses(query);
  const sync = await readSync(query);
  const enabled = addresses.some((item) => item.enabled);
  const transfers = enabled && sync.day_key === key ? await readTransfers(query, key) : [];
  const aggregated = enabled
    ? aggregateVolume(transfers, addresses, settings.excludeInternal, start, nowMs)
    : { totals: { inflow: 0, outflow: 0, total: 0 }, series: emptySeries(nowMs, start), byAddress: [] };
  const status: SyncStatus = !enabled ? "idle" : sync.status === "error" ? "error" : sync.day_key === key && sync.status === "ok" ? "ok" : "idle";
  const message = status === "error" ? sync.message || "链上数据暂时无法读取" : "";
  return {
    live: {
      ...publicSettings(settings),
      nowMs,
      inflow: aggregated.totals.inflow,
      outflow: aggregated.totals.outflow,
      total: aggregated.totals.total,
      series: aggregated.series,
      lastSyncMs: enabled ? nullableMs(sync.last_sync_ms) : null,
      syncStatus: status,
      syncMessage: message,
    },
    addresses,
    excludeInternal: settings.excludeInternal,
    apiKeyFromEnv: envApiKey() !== "",
    apiKeyConfigured: envApiKey() !== "" || settings.storedApiKey !== "",
  };
}

export async function getLiveSnapshot(nowMs = Date.now(), options?: { refresh?: boolean }): Promise<LiveSnapshot> {
  await syncIfNeeded(nowMs, options?.refresh === true);
  return withTx(async (query) => (await buildLive(query, nowMs)).live);
}

export async function getAdminState(nowMs = Date.now()): Promise<AdminState> {
  await syncIfNeeded(nowMs, false);
  return withTx(async (query) => {
    const built = await buildLive(query, nowMs);
    const key = dayKey(nowMs);
    const start = dayStartMs(key);
    const transfers = built.addresses.some((item) => item.enabled) ? await readTransfers(query, key) : [];
    const aggregated = aggregateVolume(transfers, built.addresses, built.excludeInternal, start, nowMs);
    const totals = new Map(aggregated.byAddress.map((item) => [item.id, item]));
    return {
      ...built.live,
      excludeInternal: built.excludeInternal,
      apiKeyConfigured: built.apiKeyConfigured,
      apiKeyFromEnv: built.apiKeyFromEnv,
      addresses: built.addresses.map((item) => ({
        ...item,
        inflow: totals.get(item.id)?.inflow ?? 0,
        outflow: totals.get(item.id)?.outflow ?? 0,
      })),
    };
  });
}

export async function saveSettings(settings: DisplaySettings): Promise<void> {
  await sql(
    `update app_settings
     set title = $1, subtitle = $2, logo_url = $3, currency = $4, decimals = $5
     where id = 1`,
    [settings.title, settings.subtitle, settings.logoUrl, settings.currency, settings.decimals],
  );
}

export async function saveExcludeInternal(excludeInternal: boolean): Promise<void> {
  await sql("update app_settings set exclude_internal = $1 where id = 1", [excludeInternal]);
}

export async function saveStoredApiKey(apiKey: string): Promise<void> {
  await sql("update app_settings set trongrid_api_key = $1 where id = 1", [apiKey]);
}

export async function addAddresses(addresses: string[], note: string, mode: AddressMode): Promise<void> {
  await withTx(async (query) => {
    const existing = await query<{ count: unknown }>("select count(*)::int as count from tron_addresses");
    const current = num(existing[0]?.count);
    const fresh: string[] = [];
    for (const address of addresses) {
      const rows = await query("select id from tron_addresses where address = $1", [address]);
      if (rows.length === 0 && !fresh.includes(address)) fresh.push(address);
    }
    if (current + fresh.length > MAX_ADDRESSES) throw new HttpError(400, `最多配置 ${MAX_ADDRESSES} 个地址`);
    for (const address of fresh) {
      await query(
        "insert into tron_addresses (address, note, enabled, mode) values ($1, $2, true, $3)",
        [address, note, mode],
      );
    }
  });
  await markSyncDirty();
}

export async function updateAddress(
  id: number,
  patch: { address?: string; note?: string; enabled?: boolean; mode?: AddressMode },
): Promise<void> {
  const rows = await sql<{ id: unknown }>("select id from tron_addresses where id = $1", [id]);
  if (rows.length === 0) throw new HttpError(404, "地址不存在");
  if (patch.address) {
    const clash = await sql("select id from tron_addresses where address = $1 and id <> $2", [patch.address, id]);
    if (clash.length > 0) throw new HttpError(400, "该地址已存在");
  }
  await sql(
    `update tron_addresses
     set address = coalesce($2, address),
         note = coalesce($3, note),
         enabled = coalesce($4, enabled),
         mode = coalesce($5, mode),
         updated_at = now()
     where id = $1`,
    [id, patch.address ?? null, patch.note ?? null, patch.enabled ?? null, patch.mode ?? null],
  );
  await markSyncDirty();
}

export async function deleteAddress(id: number): Promise<void> {
  const rows = await sql("delete from tron_addresses where id = $1 returning id", [id]);
  if (rows.length === 0) throw new HttpError(404, "地址不存在");
  await markSyncDirty();
}

async function markSyncDirty(): Promise<void> {
  await sql("update sync_state set last_sync_ms = null, status = 'idle', message = '' where id = 1");
}

async function syncIfNeeded(nowMs: number, manual: boolean): Promise<void> {
  const key = dayKey(nowMs);
  const addresses = await readAddresses(sql);
  const enabled = addresses.filter((item) => item.enabled);
  if (enabled.length === 0) {
    await sql(
      `update sync_state
       set day_key = $1, status = 'idle', message = '', last_sync_ms = null
       where id = 1`,
      [key],
    );
    return;
  }
  const sync = await readSync(sql);
  const lastSync = nullableMs(sync.last_sync_ms);
  const lastManual = nullableMs(sync.last_manual_ms);
  const fresh = sync.day_key === key && sync.status === "ok" && lastSync !== null && nowMs - lastSync < STALE_MS;
  if (manual) {
    const cooling =
      (lastManual !== null && nowMs - lastManual < REFRESH_COOLDOWN_MS) ||
      (lastSync !== null && sync.day_key === key && nowMs - lastSync < REFRESH_COOLDOWN_MS);
    if (cooling) return;
    await sql("update sync_state set last_manual_ms = $1 where id = 1", [nowMs]);
  } else if (fresh) {
    return;
  }
  await runSync(nowMs);
}

async function runSync(nowMs: number): Promise<void> {
  if (syncFlight) {
    await syncFlight;
    return;
  }
  syncFlight = performSync(nowMs).finally(() => {
    syncFlight = null;
  });
  await syncFlight;
}

async function performSync(nowMs: number): Promise<void> {
  const key = dayKey(nowMs);
  const start = dayStartMs(key);
  await sql("update sync_state set last_attempt_ms = $1 where id = 1", [nowMs]);
  const settings = await readSettings(sql);
  const addresses = (await readAddresses(sql)).filter((item) => item.enabled);
  const apiKey = envApiKey() || settings.storedApiKey;
  const collected: ChainTransfer[] = [];
  try {
    for (const item of addresses) {
      const rows = await fetchAddressTransfers({
        address: item.address,
        minTimestamp: start,
        maxTimestamp: nowMs,
        apiKey,
      });
      collected.push(...rows);
      await delay(400);
    }
    const unique = new Map<string, ChainTransfer>();
    for (const transfer of collected) unique.set(transfer.transferKey, transfer);
    await withTx(async (query) => {
      await query("delete from tron_transfers where day_key <> $1", [key]);
      await query("delete from tron_transfers where day_key = $1", [key]);
      for (const transfer of unique.values()) {
        await query(
          `insert into tron_transfers
            (transfer_key, transaction_id, from_address, to_address, amount_raw, block_timestamp, day_key)
           values ($1, $2, $3, $4, $5, $6, $7)
           on conflict (transfer_key) do nothing`,
          [
            transfer.transferKey,
            transfer.transactionId,
            transfer.from,
            transfer.to,
            transfer.amountRaw,
            transfer.blockTimestamp,
            key,
          ],
        );
      }
      await query(
        `update sync_state
         set day_key = $1, last_sync_ms = $2, status = 'ok', message = ''
         where id = 1`,
        [key, nowMs],
      );
    });
  } catch (error) {
    const message = error instanceof TronGridError ? error.message : "链上数据暂时无法读取";
    await sql("update sync_state set status = 'error', message = $1 where id = 1", [message]);
  }
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
