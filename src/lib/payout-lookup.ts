import { sql } from "@/lib/db";
import { formatShanghaiDateTime } from "@/lib/shanghai";
import { isTronAddress, parseUsdtRaw, rawToUsdt } from "@/lib/tron";
import { HttpError } from "@/lib/validators";

export const PAYOUT_LOOKUP_LIMIT = 50;
export const PAYOUT_QUERY_INVALID = "请输入有效的交易哈希（64位）或 TRC20（T开头）地址";
export const PAYOUT_NOT_FOUND = "该订单不在本平台交易";
export const PAYOUT_STATUS = "提款成功";

export type PayoutQuery =
  | { kind: "hash"; value: string }
  | { kind: "address"; value: string };

export type PayoutOrder = {
  timestampMs: number;
  timestamp: string;
  amount: number;
  address: string;
  txHash: string;
  status: typeof PAYOUT_STATUS;
};

export type PayoutLookupResult = {
  found: boolean;
  message: string;
  orders: PayoutOrder[];
  total: number;
  truncated: boolean;
};

type TransferRow = {
  transaction_id: string;
  to_address: string;
  amount_raw: string;
  block_timestamp: unknown;
};

export function parsePayoutQuery(raw: unknown): PayoutQuery {
  if (typeof raw !== "string") throw new HttpError(400, PAYOUT_QUERY_INVALID);
  const value = raw.trim();
  if (value === "") throw new HttpError(400, PAYOUT_QUERY_INVALID);
  if (/^[0-9a-fA-F]{64}$/.test(value)) return { kind: "hash", value: value.toLowerCase() };
  if (isTronAddress(value)) return { kind: "address", value };
  throw new HttpError(400, PAYOUT_QUERY_INVALID);
}

export async function lookupPayouts(rawQuery: unknown): Promise<PayoutLookupResult> {
  const query = parsePayoutQuery(rawQuery);
  const settings = await sql<{ exclude_internal: boolean }>(
    "select exclude_internal from app_settings where id = 1",
  );
  const excludeInternal = settings[0]?.exclude_internal !== false;
  const matchSql =
    query.kind === "hash" ? "lower(t.transaction_id) = $1" : "t.to_address = $1";
  const params = [query.value, excludeInternal];

  const countRows = await sql<{ count: unknown }>(
    `select count(*)::int as count
     from tron_transfers t
     inner join tron_addresses sender
       on sender.address = t.from_address
      and sender.enabled = true
      and sender.mode in ('both', 'outflow')
     where ${matchSql}
       and (
         $2::boolean is not true
         or not exists (
           select 1 from tron_addresses monitored
           where monitored.address = t.to_address
         )
       )`,
    params,
  );
  const total = Number(countRows[0]?.count ?? 0);
  if (!Number.isFinite(total) || total <= 0) {
    return { found: false, message: PAYOUT_NOT_FOUND, orders: [], total: 0, truncated: false };
  }

  const rows = await sql<TransferRow>(
    `select t.transaction_id, t.to_address, t.amount_raw, t.block_timestamp
     from tron_transfers t
     inner join tron_addresses sender
       on sender.address = t.from_address
      and sender.enabled = true
      and sender.mode in ('both', 'outflow')
     where ${matchSql}
       and (
         $2::boolean is not true
         or not exists (
           select 1 from tron_addresses monitored
           where monitored.address = t.to_address
         )
       )
     order by t.block_timestamp desc, t.transfer_key desc
     limit $3`,
    [...params, PAYOUT_LOOKUP_LIMIT],
  );

  const orders = rows.flatMap((row) => {
    const order = toPublicOrder(row);
    return order ? [order] : [];
  });
  if (orders.length === 0) {
    return { found: false, message: PAYOUT_NOT_FOUND, orders: [], total: 0, truncated: false };
  }
  return {
    found: true,
    message: "",
    orders,
    total,
    truncated: total > orders.length,
  };
}

function toPublicOrder(row: TransferRow): PayoutOrder | null {
  const amountRaw = parseUsdtRaw(row.amount_raw);
  const timestampMs = Number(row.block_timestamp);
  if (amountRaw === null || amountRaw <= 0n) return null;
  if (!Number.isFinite(timestampMs) || timestampMs <= 0) return null;
  if (typeof row.to_address !== "string" || typeof row.transaction_id !== "string") return null;
  return {
    timestampMs,
    timestamp: formatShanghaiDateTime(timestampMs),
    amount: rawToUsdt(amountRaw),
    address: row.to_address,
    txHash: row.transaction_id,
    status: PAYOUT_STATUS,
  };
}
