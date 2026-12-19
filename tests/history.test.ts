import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { sql } from "../src/lib/db";
import { dayEndMs, dayKey, dayStartMs, previousDayKey } from "../src/lib/shanghai";
import { transferKey } from "../src/lib/tron";
import type { ChainTransfer } from "../src/lib/types";
import { validatePublicDate } from "../src/lib/validators";
import {
  addAddresses,
  getLiveSnapshot,
  setAddressTransferFetcher,
  waitForSyncIdle,
} from "../src/lib/volume";

const ADDRESS = "TLUULRDEkQXcM4LLutbuoBUfkNVUKZSWua";
const OUTSIDE = "TN3W4H6rK2ce4vX9YnFQHwKENnHjoxb3m9";

function tx(id: string, atMs: number, raw = "1500000"): ChainTransfer {
  const transactionId = id.padEnd(64, "c").slice(0, 64);
  return {
    transferKey: transferKey(transactionId, OUTSIDE, ADDRESS, raw, atMs),
    transactionId,
    from: OUTSIDE,
    to: ADDRESS,
    amountRaw: raw,
    blockTimestamp: atMs,
  };
}

async function resetDb(): Promise<void> {
  await waitForSyncIdle();
  await sql("delete from tron_transfers");
  await sql("delete from day_sync_state");
  await sql("delete from tron_addresses");
  await sql(
    `update sync_state
     set day_key = '', last_sync_ms = null, last_attempt_ms = null, last_manual_ms = null,
         status = 'idle', message = '', needs_full_sync = true, sync_generation = 0
     where id = 1`,
  );
}

describe("历史日期查询", { concurrency: 1 }, () => {
  const calls: { minTimestamp: number; maxTimestamp: number; address: string }[] = [];
  let payload: ChainTransfer[] = [];

  before(async () => {
    process.env.TRONGRID_API_KEY = "test-key";
    setAddressTransferFetcher(async (options) => {
      calls.push({
        minTimestamp: options.minTimestamp,
        maxTimestamp: options.maxTimestamp,
        address: options.address,
      });
      return payload.filter(
        (item) => item.blockTimestamp >= options.minTimestamp && item.blockTimestamp <= options.maxTimestamp,
      );
    });
    await sql("select 1");
  });

  after(async () => {
    setAddressTransferFetcher(null);
    await waitForSyncIdle().catch(() => undefined);
  });

  it("跨过北京时间零点后仍保留上一自然日流水，并可从数据库读取", async () => {
    await resetDb();
    calls.length = 0;
    const now = Date.now();
    const today = dayKey(now);
    const yesterday = previousDayKey(today);
    const yesterdayStart = dayStartMs(yesterday);
    const yesterdayEnd = dayEndMs(yesterday);
    const lateNight = tx("late", yesterdayEnd - 500, "2500000");
    payload = [tx("today", now - 4_000, "1500000")];
    await addAddresses([ADDRESS], "", "both");
    await waitForSyncIdle();

    await sql(
      `insert into tron_transfers
        (transfer_key, transaction_id, from_address, to_address, amount_raw, block_timestamp, day_key)
       values ($1, $2, $3, $4, $5, $6, $7)`,
      [
        lateNight.transferKey,
        lateNight.transactionId,
        lateNight.from,
        lateNight.to,
        lateNight.amountRaw,
        lateNight.blockTimestamp,
        yesterday,
      ],
    );
    await sql(
      `update sync_state
       set day_key = $1, last_sync_ms = $2, status = 'ok', needs_full_sync = false
       where id = 1`,
      [yesterday, yesterdayEnd - 80_000],
    );
    payload = [lateNight, tx("tail", yesterdayEnd - 100, "1000000"), tx("today2", now - 2_000, "1500000")];
    calls.length = 0;

    const rolled = await getLiveSnapshot(now);
    assert.equal(rolled.date, today);
    assert.equal(rolled.isToday, true);
    await waitForSyncIdle();

    const kept = await sql<{ count: unknown }>("select count(*)::int as count from tron_transfers where day_key = $1", [
      yesterday,
    ]);
    assert.ok(Number(kept[0]?.count) >= 1);
    const finalized = await sql<{ finalized: boolean; last_sync_ms: unknown }>(
      "select finalized, last_sync_ms from day_sync_state where day_key = $1",
      [yesterday],
    );
    assert.equal(finalized[0]?.finalized, true);
    assert.equal(Number(finalized[0]?.last_sync_ms), yesterdayEnd);

    const yesterdayCalls = calls.filter((item) => item.maxTimestamp === yesterdayEnd);
    assert.ok(yesterdayCalls.length >= 1);
    assert.ok(yesterdayCalls.every((item) => item.minTimestamp >= yesterdayStart));
    assert.ok(yesterdayCalls.some((item) => item.maxTimestamp === yesterdayEnd));

    calls.length = 0;
    const historical = await getLiveSnapshot(now, { date: yesterday });
    await waitForSyncIdle();
    assert.equal(historical.date, yesterday);
    assert.equal(historical.isToday, false);
    assert.equal(historical.finalized, true);
    assert.equal(historical.inflow, 3.5);
    assert.equal(historical.series.at(-1)?.label, "23:59");
    assert.equal(calls.length, 0);
    const publicText = JSON.stringify(historical);
    assert.equal(publicText.includes(ADDRESS), false);
    assert.equal(Object.hasOwn(historical, "addresses"), false);
  });

  it("未入库的历史日期会后台补齐该日完整窗口，完成后再次查询不再访问链上", async () => {
    await resetDb();
    calls.length = 0;
    const now = Date.now();
    const today = dayKey(now);
    const yesterday = previousDayKey(today);
    const start = dayStartMs(yesterday);
    const end = dayEndMs(yesterday);
    payload = [tx("live", now - 3_000, "1500000")];
    await addAddresses([ADDRESS], "", "both");
    await waitForSyncIdle();

    payload = [tx("hist", start + 60_000, "4000000"), tx("end", end, "1000000")];
    calls.length = 0;
    const pending = await getLiveSnapshot(now, { date: yesterday });
    assert.equal(pending.date, yesterday);
    assert.equal(pending.isToday, false);
    assert.equal(pending.finalized, false);
    assert.equal(pending.syncing, true);
    await waitForSyncIdle();

    assert.ok(calls.length >= 1);
    assert.equal(calls[0]?.minTimestamp, start);
    assert.equal(calls[0]?.maxTimestamp, end);

    const ready = await getLiveSnapshot(now, { date: yesterday });
    assert.equal(ready.finalized, true);
    assert.equal(ready.inflow, 5);
    assert.equal(ready.syncing, false);
    calls.length = 0;
    const cached = await getLiveSnapshot(now, { date: yesterday });
    await waitForSyncIdle();
    assert.equal(cached.inflow, 5);
    assert.equal(calls.length, 0);
  });

  it("公开日期参数默认今天，并拒绝未来日期", () => {
    const now = Date.now();
    const today = dayKey(now);
    assert.equal(validatePublicDate(undefined, now), today);
    assert.equal(validatePublicDate(previousDayKey(today), now), previousDayKey(today));
    assert.throws(() => validatePublicDate("2099-01-01", now));
  });
});
