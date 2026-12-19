import type { Query } from "@/lib/db";
import { chunkItems, INSERT_CHUNK } from "@/lib/sync-plan";
import type { ChainTransfer } from "@/lib/types";

export async function insertTransfersBatch(
  query: Query,
  transfers: Iterable<ChainTransfer>,
  dayKey: string,
  chunkSize = INSERT_CHUNK,
): Promise<void> {
  const rows = [...transfers];
  if (rows.length === 0) return;
  for (const chunk of chunkItems(rows, chunkSize)) {
    const keys: string[] = [];
    const txids: string[] = [];
    const froms: string[] = [];
    const tos: string[] = [];
    const amounts: string[] = [];
    const timestamps: number[] = [];
    const days: string[] = [];
    for (const transfer of chunk) {
      keys.push(transfer.transferKey);
      txids.push(transfer.transactionId);
      froms.push(transfer.from);
      tos.push(transfer.to);
      amounts.push(transfer.amountRaw);
      timestamps.push(transfer.blockTimestamp);
      days.push(dayKey);
    }
    await query(
      `insert into tron_transfers
        (transfer_key, transaction_id, from_address, to_address, amount_raw, block_timestamp, day_key)
       select * from unnest(
         $1::text[], $2::text[], $3::text[], $4::text[], $5::text[], $6::bigint[], $7::text[]
       )
       on conflict (transfer_key) do nothing`,
      [keys, txids, froms, tos, amounts, timestamps, days],
    );
  }
}
