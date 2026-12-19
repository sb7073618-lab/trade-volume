import { USDT_CONTRACT, USDT_DECIMALS, isTronAddress, parseUsdtRaw, transferKey } from "@/lib/tron";
import type { ChainTransfer } from "@/lib/types";

const TRONGRID_ORIGIN = "https://api.trongrid.io";
const PAGE_LIMIT = 200;
const MAX_PAGES = 40;
const TIMEOUT_MS = 12_000;
const MAX_ATTEMPTS = 6;

export class TronGridError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TronGridError";
  }
}

type FetchLike = typeof fetch;

export async function fetchAddressTransfers(options: {
  address: string;
  minTimestamp: number;
  maxTimestamp: number;
  apiKey: string;
  fetchImpl?: FetchLike;
  pageDelayMs?: number;
}): Promise<ChainTransfer[]> {
  if (!isTronAddress(options.address)) throw new TronGridError("地址无效");
  const fetchImpl = options.fetchImpl ?? fetch;
  const pageDelayMs = options.pageDelayMs ?? (options.apiKey.trim() !== "" ? 120 : 280);
  const found: ChainTransfer[] = [];
  let fingerprint = "";
  for (let page = 0; page < MAX_PAGES; page += 1) {
    const url = accountTransfersUrl(options.address, options.minTimestamp, options.maxTimestamp, fingerprint);
    const payload = await requestJson(url, options.apiKey, fetchImpl);
    const rows = Array.isArray(payload.data) ? payload.data : null;
    if (!rows) throw new TronGridError("链上数据格式无效");
    for (const row of rows) {
      const transfer = readTransfer(row, options.minTimestamp, options.maxTimestamp);
      if (transfer) found.push(transfer);
    }
    const next = readFingerprint(payload);
    if (!next || rows.length === 0) return found;
    fingerprint = next;
    if (pageDelayMs > 0) await delay(pageDelayMs);
    if (page === MAX_PAGES - 1) throw new TronGridError("当日链上记录过多，本次未能完整读取");
  }
  return found;
}

export async function mapPool<T, R>(items: T[], concurrency: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results: R[] = new Array(items.length);
  let next = 0;
  async function run(): Promise<void> {
    while (next < items.length) {
      const index = next;
      next += 1;
      results[index] = await worker(items[index], index);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => run()));
  return results;
}

function accountTransfersUrl(address: string, minTimestamp: number, maxTimestamp: number, fingerprint: string): string {
  const url = new URL(`/v1/accounts/${encodeURIComponent(address)}/transactions/trc20`, TRONGRID_ORIGIN);
  url.searchParams.set("only_confirmed", "true");
  url.searchParams.set("limit", String(PAGE_LIMIT));
  url.searchParams.set("contract_address", USDT_CONTRACT);
  url.searchParams.set("min_timestamp", String(minTimestamp));
  url.searchParams.set("max_timestamp", String(maxTimestamp));
  url.searchParams.set("order_by", "block_timestamp,asc");
  if (fingerprint) url.searchParams.set("fingerprint", fingerprint);
  return url.toString();
}

async function requestJson(url: string, apiKey: string, fetchImpl: FetchLike): Promise<Record<string, unknown>> {
  let lastError: unknown;
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt += 1) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
    try {
      const headers: Record<string, string> = { accept: "application/json" };
      if (apiKey) headers["TRON-PRO-API-KEY"] = apiKey;
      const response = await fetchImpl(url, { headers, signal: controller.signal, cache: "no-store" });
      if (response.status === 429 || response.status >= 500) {
        lastError = new TronGridError("链上接口暂时不可用");
        const body = await response.text().catch(() => "");
        await delay(retryDelay(response, attempt, body));
        continue;
      }
      if (!response.ok) throw new TronGridError("链上接口暂时不可用");
      const payload = (await response.json()) as unknown;
      if (!payload || typeof payload !== "object") throw new TronGridError("链上数据格式无效");
      return payload as Record<string, unknown>;
    } catch (error) {
      if (error instanceof TronGridError && error.message === "链上数据格式无效") throw error;
      lastError = error;
      if (attempt < MAX_ATTEMPTS - 1) await delay(400 * 2 ** attempt);
    } finally {
      clearTimeout(timer);
    }
  }
  throw lastError instanceof TronGridError ? lastError : new TronGridError("链上接口暂时不可用");
}

function readTransfer(row: unknown, minTimestamp: number, maxTimestamp: number): ChainTransfer | null {
  if (!row || typeof row !== "object") return null;
  const item = row as Record<string, unknown>;
  if (item.type !== "Transfer") return null;
  const token = item.token_info;
  if (!token || typeof token !== "object") return null;
  const info = token as Record<string, unknown>;
  if (info.address !== USDT_CONTRACT) return null;
  if (Number(info.decimals) !== USDT_DECIMALS) return null;
  const transactionId = typeof item.transaction_id === "string" ? item.transaction_id : "";
  const from = typeof item.from === "string" ? item.from : "";
  const to = typeof item.to === "string" ? item.to : "";
  const amountRaw = typeof item.value === "string" ? item.value : "";
  const timestamp = typeof item.block_timestamp === "number" ? item.block_timestamp : Number(item.block_timestamp);
  if (!/^[0-9a-fA-F]{64}$/.test(transactionId)) return null;
  if (!isTronAddress(from) || !isTronAddress(to)) return null;
  if (parseUsdtRaw(amountRaw) === null) return null;
  if (!Number.isFinite(timestamp) || timestamp < minTimestamp || timestamp > maxTimestamp) return null;
  return {
    transferKey: transferKey(transactionId, from, to, amountRaw, timestamp),
    transactionId,
    from,
    to,
    amountRaw,
    blockTimestamp: timestamp,
  };
}

function readFingerprint(payload: Record<string, unknown>): string {
  const meta = payload.meta;
  if (!meta || typeof meta !== "object") return "";
  const fingerprint = (meta as Record<string, unknown>).fingerprint;
  if (typeof fingerprint !== "string") return "";
  if (!/^[A-Za-z0-9+/=_-]{8,512}$/.test(fingerprint)) return "";
  return fingerprint;
}

function retryDelay(response: Response, attempt: number, body: string): number {
  const header = response.headers.get("retry-after");
  const headerSeconds = header ? Number(header) : Number.NaN;
  const suspended = /suspended for (\d+)\s*s/i.exec(body);
  const suspendedSeconds = suspended ? Number(suspended[1]) : Number.NaN;
  const seconds = Math.max(
    Number.isFinite(headerSeconds) ? headerSeconds : 0,
    Number.isFinite(suspendedSeconds) ? suspendedSeconds : 0,
    response.status === 429 ? 6 : 0,
  );
  if (seconds > 0) return Math.min(12_000, (seconds + 1) * 1000);
  return 800 * 2 ** attempt;
}

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
