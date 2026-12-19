import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { aggregateVolume, dedupeTransfers } from "../src/lib/aggregate";
import { formatAmount } from "../src/lib/format";
import { dayEndMs, dayKey, dayStartMs, isDayKey, previousDayKey, shiftDayKey } from "../src/lib/shanghai";
import { isTronAddress, rawToUsdt, transferKey } from "../src/lib/tron";
import type { ChainTransfer, TrackedAddress } from "../src/lib/types";
import { validateLogoUrl, validatePublicDate, validateSettings } from "../src/lib/validators";

const DAY = "2026-12-18";
const START = dayStartMs(DAY);
const NOW = START + 3 * 60 * 60 * 1000;

const A = "TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t";
const B = "TLUULRDEkQXcM4LLutbuoBUfkNVUKZSWua";
const OUTSIDE = "TN3W4H6rK2ce4vX9YnFQHwKENnHjoxb3m9";

function addr(id: number, address: string, mode: TrackedAddress["mode"] = "both", enabled = true): TrackedAddress {
  return { id, address, note: "", enabled, mode };
}

function tx(
  id: string,
  from: string,
  to: string,
  raw: string,
  atMs: number,
): ChainTransfer {
  const transactionId = id.padEnd(64, "a").slice(0, 64);
  return {
    transferKey: transferKey(transactionId, from, to, raw, atMs),
    transactionId,
    from,
    to,
    amountRaw: raw,
    blockTimestamp: atMs,
  };
}

describe("北京时间", () => {
  it("以 UTC+8 的午夜切日", () => {
    assert.equal(dayKey(START), DAY);
    assert.equal(dayKey(START - 1), "2026-12-17");
    assert.equal(dayStartMs(dayKey(START)), START);
    assert.equal(dayEndMs(DAY), START + 86_400_000 - 1);
    assert.equal(dayKey(dayEndMs(DAY)), DAY);
    assert.equal(dayKey(dayEndMs(DAY) + 1), "2026-12-19");
    assert.equal(previousDayKey(DAY), "2026-12-17");
    assert.equal(shiftDayKey(DAY, -2), "2026-12-16");
    assert.equal(isDayKey(DAY), true);
    assert.equal(isDayKey("2026-02-30"), false);
    assert.equal(isDayKey("2026-12-18T00:00:00"), false);
  });
});

describe("地址与金额", () => {
  it("只接受校验通过的 TRON 地址", () => {
    assert.equal(isTronAddress(A), true);
    assert.equal(isTronAddress(B), true);
    assert.equal(isTronAddress("T" + "1".repeat(33)), false);
    assert.equal(isTronAddress("not-an-address"), false);
  });

  it("按 6 位小数还原，不做放大", () => {
    assert.equal(rawToUsdt(1_500_000n), 1.5);
    assert.equal(formatAmount(0, "USDT", 2), "0.00 USDT");
  });
});

describe("当日汇总", () => {
  it("多地址双向统计会合计收款和出款", () => {
    const result = aggregateVolume(
      [
        tx("1", OUTSIDE, A, "2000000", START + 60_000),
        tx("2", B, OUTSIDE, "500000", START + 120_000),
      ],
      [addr(1, A), addr(2, B)],
      true,
      START,
      NOW,
    );
    assert.equal(result.totals.inflow, 2);
    assert.equal(result.totals.outflow, 0.5);
    assert.equal(result.totals.total, 2.5);
    assert.equal(result.series.at(-1)?.inflow, 2);
    assert.equal(result.series.at(-1)?.outflow, 0.5);
  });

  it("仅收款或仅出款时忽略另一侧", () => {
    const transfers = [
      tx("3", OUTSIDE, A, "3000000", START + 60_000),
      tx("4", A, OUTSIDE, "1000000", START + 90_000),
    ];
    const inflowOnly = aggregateVolume(transfers, [addr(1, A, "inflow")], true, START, NOW);
    assert.equal(inflowOnly.totals.inflow, 3);
    assert.equal(inflowOnly.totals.outflow, 0);
    const outflowOnly = aggregateVolume(transfers, [addr(1, A, "outflow")], true, START, NOW);
    assert.equal(outflowOnly.totals.inflow, 0);
    assert.equal(outflowOnly.totals.outflow, 1);
  });

  it("排除内部互转，并按交易去重", () => {
    const internal = tx("5", A, B, "4000000", START + 60_000);
    const duplicated = [internal, { ...internal }, tx("6", OUTSIDE, A, "1000000", START + 80_000)];
    assert.equal(dedupeTransfers(duplicated).length, 2);
    const excluded = aggregateVolume(duplicated, [addr(1, A), addr(2, B)], true, START, NOW);
    assert.equal(excluded.totals.inflow, 1);
    assert.equal(excluded.totals.outflow, 0);
    const included = aggregateVolume(duplicated, [addr(1, A), addr(2, B)], false, START, NOW);
    assert.equal(included.totals.inflow, 5);
    assert.equal(included.totals.outflow, 4);
  });

  it("北京时间零点之前和当前时刻之后的转账不计入", () => {
    const result = aggregateVolume(
      [
        tx("7", OUTSIDE, A, "9000000", START - 1),
        tx("8", OUTSIDE, A, "1000000", START),
        tx("9", OUTSIDE, A, "8000000", NOW + 1),
      ],
      [addr(1, A)],
      true,
      START,
      NOW,
    );
    assert.equal(result.totals.inflow, 1);
    assert.equal(result.totals.outflow, 0);
  });

  it("历史自然日计入 23:59:59 的转账，不含次日零点", () => {
    const end = dayEndMs(DAY);
    const result = aggregateVolume(
      [
        tx("10", OUTSIDE, A, "1000000", START),
        tx("11", OUTSIDE, A, "2000000", end),
        tx("12", OUTSIDE, A, "4000000", end + 1),
      ],
      [addr(1, A)],
      true,
      START,
      end,
    );
    assert.equal(result.totals.inflow, 3);
    assert.equal(result.series.at(-1)?.label, "23:59");
  });

  it("没有计入的转账时合计为 0", () => {
    const result = aggregateVolume([], [addr(1, A)], true, START, NOW);
    assert.equal(result.totals.total, 0);
    assert.equal(result.series[0]?.inflow, 0);
  });
});

describe("展示校验", () => {
  it("拒绝危险标识链接，并允许留空名称", () => {
    assert.throws(() => validateLogoUrl("javascript:alert(1)"));
    const settings = validateSettings({
      title: "",
      subtitle: "",
      logoUrl: "",
      currency: "USDT",
      decimals: 2,
    });
    assert.equal(settings.title, "");
    assert.equal(settings.currency, "USDT");
  });

  it("公开日期只接受北京时间的有效日历日，且不能是未来", () => {
    const now = START + 3 * 60 * 60 * 1000;
    assert.equal(validatePublicDate(null, now), DAY);
    assert.equal(validatePublicDate("2026-12-17", now), "2026-12-17");
    assert.throws(() => validatePublicDate("2026-12-19", now));
    assert.throws(() => validatePublicDate("2026-13-01", now));
    assert.throws(() => validatePublicDate("yesterday", now));
  });
});
