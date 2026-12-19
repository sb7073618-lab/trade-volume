import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { insertTransfersBatch } from "../src/lib/batch";
import { sql } from "../src/lib/db";
import { dayKey, dayStartMs } from "../src/lib/shanghai";
import {
  chunkItems,
  isRefreshCooling,
  isSnapshotFresh,
  keyedPace,
  planSyncWindow,
  shouldDeferSyncRetry,
  SYNC_OVERLAP_MS,
} from "../src/lib/sync-plan";
import { transferKey } from "../src/lib/tron";
import { TronGridError } from "../src/lib/trongrid";
import type { ChainTransfer } from "../src/lib/types";
import {
  addAddresses,
  getAdminState,
  getLiveSnapshot,
  setAddressTransferFetcher,
  waitForSyncIdle,
} from "../src/lib/volume";

const ADDRESS = "TLUULRDEkQXcM4LLutbuoBUfkNVUKZSWua";
const OUTSIDE = "TN3W4H6rK2ce4vX9YnFQHwKENnHjoxb3m9";

function tx(id: string, atMs: number, raw = "1500000"): ChainTransfer {
  const transactionId = id.padEnd(64, "b").slice(0, 64);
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
  await sql("delete from tron_addresses");
  await sql(
    `update sync_state
     set day_key = '', last_sync_ms = null, last_attempt_ms = null, last_manual_ms = null,
         status = 'idle', message = '', needs_full_sync = true, sync_generation = 0
     where id = 1`,
  );
}

describe("同步计划", () => {
  const day = "2026-12-18";
  const start = dayStartMs(day);
  const now = start + 3 * 60 * 60 * 1000;

  it("地址未变化且仍在当日时走增量窗口，并保留重叠时间", () => {
    const lastSyncMs = now - 30_000;
    const plan = planSyncWindow({
      dayKey: day,
      storedDayKey: day,
      lastSyncMs,
      needsFullSync: false,
      nowMs: now,
      dayStartMs: start,
    });
    assert.equal(plan.mode, "incremental");
    assert.equal(plan.minTimestamp, lastSyncMs - SYNC_OVERLAP_MS);
    assert.equal(plan.maxTimestamp, now);
  });

  it("跨日、地址变更或从未同步时回退到全日同步", () => {
    assert.equal(
      planSyncWindow({
        dayKey: day,
        storedDayKey: "2026-12-17",
        lastSyncMs: now - 30_000,
        needsFullSync: false,
        nowMs: now,
        dayStartMs: start,
      }).mode,
      "full",
    );
    assert.equal(
      planSyncWindow({
        dayKey: day,
        storedDayKey: day,
        lastSyncMs: now - 30_000,
        needsFullSync: true,
        nowMs: now,
        dayStartMs: start,
      }).minTimestamp,
      start,
    );
    assert.equal(
      planSyncWindow({
        dayKey: day,
        storedDayKey: day,
        lastSyncMs: null,
        needsFullSync: false,
        nowMs: now,
        dayStartMs: start,
      }).mode,
      "full",
    );
  });

  it("新鲜快照与手动刷新冷却可独立判断", () => {
    assert.equal(
      isSnapshotFresh({
        dayKey: day,
        storedDayKey: day,
        status: "ok",
        lastSyncMs: now - 10_000,
        needsFullSync: false,
        nowMs: now,
      }),
      true,
    );
    assert.equal(
      isSnapshotFresh({
        dayKey: day,
        storedDayKey: day,
        status: "ok",
        lastSyncMs: now - 10_000,
        needsFullSync: true,
        nowMs: now,
      }),
      false,
    );
    assert.equal(
      isRefreshCooling({
        nowMs: now,
        lastManualMs: now - 3_000,
        lastSyncMs: now - 40_000,
        storedDayKey: day,
        dayKey: day,
      }),
      true,
    );
  });

  it("配置了 API Key 时提高并发并缩短间隔", () => {
    assert.deepEqual(keyedPace(""), { concurrency: 1, pageDelayMs: 280, addressDelayMs: 400 });
    assert.deepEqual(keyedPace("abc"), { concurrency: 2, pageDelayMs: 120, addressDelayMs: 60 });
    assert.deepEqual(chunkItems([1, 2, 3, 4, 5], 2), [[1, 2], [3, 4], [5]]);
  });

  it("同步失败后短时间内不再立刻重试", () => {
    assert.equal(
      shouldDeferSyncRetry({ status: "error", lastAttemptMs: now - 5_000, nowMs: now }),
      true,
    );
    assert.equal(
      shouldDeferSyncRetry({ status: "error", lastAttemptMs: now - 25_000, nowMs: now }),
      false,
    );
    assert.equal(
      shouldDeferSyncRetry({ status: "ok", lastAttemptMs: now - 5_000, nowMs: now }),
      false,
    );
  });
});

describe("后台同步与批量写入", { concurrency: 1 }, () => {
  const calls: { minTimestamp: number; address: string }[] = [];
  let delayMs = 0;
  let payload: ChainTransfer[] = [];

  before(async () => {
    process.env.TRONGRID_API_KEY = "test-key";
    setAddressTransferFetcher(async (options) => {
      calls.push({ minTimestamp: options.minTimestamp, address: options.address });
      if (delayMs > 0) await new Promise((resolve) => setTimeout(resolve, delayMs));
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

  it("批量插入按 transfer_key 去重", async () => {
    await resetDb();
    const now = Date.now();
    const key = dayKey(now);
    const rows = [tx("aa", now - 1000), tx("aa", now - 1000), tx("bb", now - 500)];
    await insertTransfersBatch(sql, rows, key, 2);
    const stored = await sql<{ count: unknown }>("select count(*)::int as count from tron_transfers");
    assert.equal(Number(stored[0]?.count), 2);
    await insertTransfersBatch(sql, [tx("bb", now - 500), tx("cc", now - 200)], key, 2);
    const again = await sql<{ count: unknown }>("select count(*)::int as count from tron_transfers");
    assert.equal(Number(again[0]?.count), 3);
  });

  it("页面读取立即返回缓存快照，不等待链上同步结束", async () => {
    await resetDb();
    calls.length = 0;
    delayMs = 400;
    const now = Date.now();
    payload = [tx("d1", now - 5_000)];
    await addAddresses([ADDRESS], "", "both");
    const started = Date.now();
    const snapshot = await getLiveSnapshot(now);
    const elapsed = Date.now() - started;
    assert.ok(elapsed < 250, `snapshot blocked for ${elapsed}ms`);
    assert.equal(snapshot.syncing, true);
    assert.equal(snapshot.total, 0);
    const adminStarted = Date.now();
    const admin = await getAdminState(now);
    assert.ok(Date.now() - adminStarted < 250);
    assert.equal(admin.addresses[0]?.address, ADDRESS);
    await waitForSyncIdle();
    const synced = await getLiveSnapshot(Date.now());
    assert.equal(synced.syncing, false);
    assert.equal(synced.inflow, 1.5);
    assert.equal(synced.syncStatus, "ok");
    delayMs = 0;
  });

  it("当日再次同步只拉取增量窗口，并保留已入库流水", async () => {
    await resetDb();
    calls.length = 0;
    delayMs = 0;
    const firstNow = Date.now();
    const start = dayStartMs(dayKey(firstNow));
    payload = [tx("e1", firstNow - 20_000, "2000000")];
    await addAddresses([ADDRESS], "", "both");
    await waitForSyncIdle();
    const first = await getLiveSnapshot(firstNow);
    assert.equal(first.inflow, 2);
    assert.equal(calls[0]?.minTimestamp, start);

    const later = firstNow + 61_000;
    payload = [tx("e1", firstNow - 20_000, "2000000"), tx("e2", firstNow + 10_000, "3000000")];
    calls.length = 0;
    const pending = await getLiveSnapshot(later);
    assert.ok(pending.syncing || pending.inflow === 2);
    await waitForSyncIdle();
    assert.equal(calls.length, 1);
    assert.ok(calls[0].minTimestamp > start);
    assert.ok(calls[0].minTimestamp <= firstNow - 60_000 + SYNC_OVERLAP_MS + 5_000);
    const stored = await sql<{ count: unknown }>("select count(*)::int as count from tron_transfers where day_key = $1", [
      dayKey(later),
    ]);
    assert.equal(Number(stored[0]?.count), 2);
    const synced = await getLiveSnapshot(later);
    assert.equal(synced.inflow, 5);
    const publicText = JSON.stringify(synced);
    assert.equal(publicText.includes(ADDRESS), false);
    assert.equal(Object.hasOwn(synced, "addresses"), false);
  });

  it("同步失败后立即读取不会再次卡住，并保留上次成功快照", async () => {
    await resetDb();
    calls.length = 0;
    delayMs = 0;
    const now = Date.now();
    payload = [tx("f1", now - 4_000, "2500000")];
    await addAddresses([ADDRESS], "", "both");
    await waitForSyncIdle();
    const ok = await getLiveSnapshot(now);
    assert.equal(ok.inflow, 2.5);

    setAddressTransferFetcher(async () => {
      calls.push({ minTimestamp: 0, address: ADDRESS });
      throw new TronGridError("链上接口暂时不可用");
    });
    const staleAt = now + 61_000;
    const firstFail = await getLiveSnapshot(staleAt);
    assert.ok(firstFail.syncing || firstFail.syncStatus === "error" || firstFail.inflow === 2.5);
    await waitForSyncIdle();
    const callsAfterFail = calls.length;
    const started = Date.now();
    const cached = await getLiveSnapshot(staleAt + 1_000);
    assert.ok(Date.now() - started < 250);
    assert.equal(cached.syncing, false);
    assert.equal(cached.syncStatus, "error");
    assert.equal(cached.inflow, 2.5);
    assert.equal(calls.length, callsAfterFail);

    setAddressTransferFetcher(async (options) => {
      calls.push({ minTimestamp: options.minTimestamp, address: options.address });
      return payload.filter(
        (item) => item.blockTimestamp >= options.minTimestamp && item.blockTimestamp <= options.maxTimestamp,
      );
    });
  });
});
