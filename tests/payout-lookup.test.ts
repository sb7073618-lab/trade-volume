import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { GET } from "../src/app/api/payout-lookup/route";
import { sql } from "../src/lib/db";
import {
  lookupPayouts,
  parsePayoutQuery,
  PAYOUT_LOOKUP_LIMIT,
  PAYOUT_NOT_FOUND,
  PAYOUT_QUERY_INVALID,
} from "../src/lib/payout-lookup";
import { dayKey } from "../src/lib/shanghai";
import { transferKey } from "../src/lib/tron";
import { HttpError } from "../src/lib/validators";
import { resetRateLimitState } from "../src/lib/rate-limit";
import { saveExcludeInternal } from "../src/lib/volume";

const PLATFORM = "TLUULRDEkQXcM4LLutbuoBUfkNVUKZSWua";
const PLATFORM_B = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const RECIPIENT = "TN3W4H6rK2ce4vX9YnFQHwKENnHjoxb3m9";
const HASH = "a1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff00";
const HASH_INFLOW = "b1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff11";
const HASH_INTERNAL = "c1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff22";
const HASH_OTHER = "d1b2c3d4e5f60718293a4b5c6d7e8f90112233445566778899aabbccddeeff33";

async function resetDb(): Promise<void> {
  await sql("delete from tron_transfers");
  await sql("delete from tron_addresses");
  await saveExcludeInternal(true);
}

async function addAddress(address: string, mode: "both" | "inflow" | "outflow", enabled = true): Promise<void> {
  await sql("insert into tron_addresses (address, note, enabled, mode) values ($1, '', $2, $3)", [
    address,
    enabled,
    mode,
  ]);
}

async function addTransfer(options: {
  hash: string;
  from: string;
  to: string;
  raw?: string;
  atMs?: number;
}): Promise<void> {
  const raw = options.raw ?? "1234560000";
  const atMs = options.atMs ?? Date.now() - 60_000;
  await sql(
    `insert into tron_transfers
      (transfer_key, transaction_id, from_address, to_address, amount_raw, block_timestamp, day_key)
     values ($1, $2, $3, $4, $5, $6, $7)`,
    [
      transferKey(options.hash, options.from, options.to, raw, atMs),
      options.hash,
      options.from,
      options.to,
      raw,
      atMs,
      dayKey(atMs),
    ],
  );
}

function assertNoPlatformLeak(payload: unknown, platformAddresses: string[]): void {
  const text = JSON.stringify(payload);
  for (const address of platformAddresses) {
    assert.equal(text.includes(address), false, `leaked platform address ${address}`);
  }
  assert.equal(text.includes("from_address"), false);
  assert.equal(text.includes("fromAddress"), false);
  if (payload && typeof payload === "object") {
    assert.equal(Object.hasOwn(payload, "from"), false);
    assert.equal(Object.hasOwn(payload, "from_address"), false);
    const orders = (payload as { orders?: unknown }).orders;
    if (Array.isArray(orders)) {
      for (const order of orders) {
        assert.equal(typeof order, "object");
        assert.deepEqual(Object.keys(order as object).sort(), [
          "address",
          "amount",
          "status",
          "timestamp",
          "timestampMs",
          "txHash",
        ]);
      }
    }
  }
}

describe("出款订单查询参数", () => {
  it("接受大小写哈希并规范为小写，也接受合法 TRC20 地址", () => {
    assert.deepEqual(parsePayoutQuery(`  ${HASH.toUpperCase()}  `), { kind: "hash", value: HASH });
    assert.deepEqual(parsePayoutQuery(RECIPIENT), { kind: "address", value: RECIPIENT });
  });

  it("拒绝空值、残缺哈希、通配符和非法地址", () => {
    for (const value of ["", "   ", HASH.slice(0, 32), `${HASH}%`, "T*", "not-an-address", "0x" + HASH]) {
      assert.throws(() => parsePayoutQuery(value), (error: unknown) => {
        assert.equal(error instanceof HttpError, true);
        assert.equal((error as HttpError).status, 400);
        assert.equal((error as HttpError).message, PAYOUT_QUERY_INVALID);
        return true;
      });
    }
  });
});

describe("出款订单查询", { concurrency: 1 }, () => {
  before(async () => {
    resetRateLimitState();
    await sql("select 1");
  });

  after(async () => {
    await resetDb();
  });

  it("按哈希精确匹配出款，且不返回平台出款地址", async () => {
    await resetDb();
    await addAddress(PLATFORM, "outflow");
    const atMs = Date.UTC(2026, 11, 18, 4, 5, 6);
    await addTransfer({ hash: HASH.toUpperCase(), from: PLATFORM, to: RECIPIENT, raw: "2500000", atMs });

    const result = await lookupPayouts(` ${HASH} `);
    assert.equal(result.found, true);
    assert.equal(result.orders.length, 1);
    assert.equal(result.orders[0]?.txHash.toLowerCase(), HASH);
    assert.equal(result.orders[0]?.address, RECIPIENT);
    assert.equal(result.orders[0]?.amount, 2.5);
    assert.equal(result.orders[0]?.status, "提款成功");
    assert.equal(result.orders[0]?.timestamp, "2026-12-18 12:05:06");
    assertNoPlatformLeak(result, [PLATFORM]);
  });

  it("按收款 TRC20 地址返回最新出款，并忽略收款充值", async () => {
    await resetDb();
    await addAddress(PLATFORM, "both");
    const older = Date.now() - 120_000;
    const newer = Date.now() - 30_000;
    await addTransfer({ hash: HASH, from: PLATFORM, to: RECIPIENT, raw: "1000000", atMs: older });
    await addTransfer({ hash: HASH_OTHER, from: PLATFORM, to: RECIPIENT, raw: "3000000", atMs: newer });
    await addTransfer({ hash: HASH_INFLOW, from: RECIPIENT, to: PLATFORM, raw: "9000000", atMs: newer + 1_000 });

    const result = await lookupPayouts(RECIPIENT);
    assert.equal(result.found, true);
    assert.equal(result.total, 2);
    assert.equal(result.orders[0]?.txHash, HASH_OTHER);
    assert.equal(result.orders[1]?.txHash, HASH);
    assert.equal(result.orders.every((item) => item.address === RECIPIENT), true);
    assertNoPlatformLeak(result, [PLATFORM]);
  });

  it("未登记哈希或地址返回该订单不在本平台交易", async () => {
    await resetDb();
    await addAddress(PLATFORM, "both");
    await addTransfer({ hash: HASH, from: PLATFORM, to: RECIPIENT });

    const missingHash = await lookupPayouts(HASH_OTHER);
    assert.deepEqual(missingHash, {
      found: false,
      message: PAYOUT_NOT_FOUND,
      orders: [],
      total: 0,
      truncated: false,
    });
    const missingAddress = await lookupPayouts(PLATFORM_B);
    assert.equal(missingAddress.found, false);
    assert.equal(missingAddress.message, PAYOUT_NOT_FOUND);
    assertNoPlatformLeak(missingHash, [PLATFORM]);
    assertNoPlatformLeak(missingAddress, [PLATFORM]);
  });

  it("仅统计收款、已停用地址以及内部互转在排除开启时都不会命中", async () => {
    await resetDb();
    await addAddress(PLATFORM, "inflow");
    await addTransfer({ hash: HASH, from: PLATFORM, to: RECIPIENT });
    assert.equal((await lookupPayouts(HASH)).found, false);

    await resetDb();
    await addAddress(PLATFORM, "outflow", false);
    await addTransfer({ hash: HASH, from: PLATFORM, to: RECIPIENT });
    assert.equal((await lookupPayouts(HASH)).found, false);

    await resetDb();
    await addAddress(PLATFORM, "both");
    await addAddress(PLATFORM_B, "both");
    await addTransfer({ hash: HASH_INTERNAL, from: PLATFORM, to: PLATFORM_B });
    await saveExcludeInternal(true);
    const hidden = await lookupPayouts(HASH_INTERNAL);
    assert.equal(hidden.found, false);
    assert.equal(hidden.message, PAYOUT_NOT_FOUND);
    assertNoPlatformLeak(hidden, [PLATFORM, PLATFORM_B]);

    await saveExcludeInternal(false);
    const shown = await lookupPayouts(HASH_INTERNAL);
    assert.equal(shown.found, true);
    assert.equal(shown.orders[0]?.address, PLATFORM_B);
    assertNoPlatformLeak(shown, [PLATFORM]);
  });

  it("超过上限时只返回最近记录，并给出总数", async () => {
    await resetDb();
    await addAddress(PLATFORM, "outflow");
    const start = Date.now() - 200_000;
    for (let index = 0; index < PAYOUT_LOOKUP_LIMIT + 3; index += 1) {
      const hash = index.toString(16).padStart(64, "e");
      await addTransfer({
        hash,
        from: PLATFORM,
        to: RECIPIENT,
        raw: "1000000",
        atMs: start + index * 1_000,
      });
    }
    const result = await lookupPayouts(RECIPIENT);
    assert.equal(result.found, true);
    assert.equal(result.total, PAYOUT_LOOKUP_LIMIT + 3);
    assert.equal(result.orders.length, PAYOUT_LOOKUP_LIMIT);
    assert.equal(result.truncated, true);
    assert.equal(result.orders[0]?.timestampMs, start + (PAYOUT_LOOKUP_LIMIT + 2) * 1_000);
    assertNoPlatformLeak(result, [PLATFORM]);
  });

  it("公开接口拒绝非法输入，命中时不泄露平台地址", async () => {
    await resetDb();
    await addAddress(PLATFORM, "both");
    await addTransfer({ hash: HASH, from: PLATFORM, to: RECIPIENT, raw: "1500000" });

    const invalid = await GET(new Request("http://localhost/api/payout-lookup?q="));
    assert.equal(invalid.status, 400);
    const invalidBody = (await invalid.json()) as { error?: string };
    assert.equal(invalidBody.error, PAYOUT_QUERY_INVALID);

    const partial = await GET(new Request(`http://localhost/api/payout-lookup?q=${HASH.slice(0, 16)}`));
    assert.equal(partial.status, 400);

    const missing = await GET(new Request(`http://localhost/api/payout-lookup?q=${HASH_OTHER}`));
    assert.equal(missing.status, 200);
    const missingBody = await missing.json();
    assert.equal(missingBody.found, false);
    assert.equal(missingBody.message, PAYOUT_NOT_FOUND);
    assertNoPlatformLeak(missingBody, [PLATFORM]);

    const found = await GET(new Request(`http://localhost/api/payout-lookup?q=${HASH.toUpperCase()}`));
    assert.equal(found.status, 200);
    const foundBody = await found.json();
    assert.equal(foundBody.found, true);
    assert.equal(foundBody.orders[0]?.address, RECIPIENT);
    assert.equal(foundBody.orders[0]?.status, "提款成功");
    assertNoPlatformLeak(foundBody, [PLATFORM]);

    const byAddress = await GET(new Request(`http://localhost/api/payout-lookup?q=${RECIPIENT}`));
    assert.equal(byAddress.status, 200);
    const addressBody = await byAddress.json();
    assert.equal(addressBody.found, true);
    assertNoPlatformLeak(addressBody, [PLATFORM]);
  });
});
