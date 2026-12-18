import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildSeries, evaluateMetric, projectMetric, type Segment } from "../src/lib/engine";
import { formatAmount } from "../src/lib/format";
import { dayKey, dayStartMs } from "../src/lib/shanghai";
import { validateLogoUrl, validateSettings } from "../src/lib/validators";

const DAY = "2026-12-18";
const START = dayStartMs(DAY);

function factors(count: number, value = 1): Map<number, number> {
  const map = new Map<number, number>();
  for (let index = 0; index < count; index += 1) map.set(index, value);
  return map;
}

function segment(partial: Partial<Segment> & Pick<Segment, "startMs">): Segment {
  return {
    endMs: null,
    basePerMin: 100,
    ratioPercent: 100,
    volatilityPercent: 0,
    ...partial,
  };
}

describe("北京时间", () => {
  it("以 UTC+8 的午夜切日", () => {
    const midnight = START;
    assert.equal(dayKey(midnight), DAY);
    assert.equal(dayKey(midnight - 1), "2026-12-17");
    assert.equal(dayStartMs(dayKey(midnight)), midnight);
  });
});

describe("累计增长", () => {
  it("午夜为零，之后按分钟单调增加", () => {
    const map = factors(3, 1);
    const segments = [segment({ startMs: START, basePerMin: 3500 })];
    const atStart = evaluateMetric(START, segments, map, [], [START])[0];
    const half = evaluateMetric(START, segments, map, [], [START + 30_000])[0];
    const full = evaluateMetric(START, segments, map, [], [START + 60_000])[0];
    assert.equal(atStart, 0);
    assert.ok(Math.abs(half - 1750) < 1e-6);
    assert.ok(Math.abs(full - 3500) < 1e-6);
    assert.ok(atStart < half && half < full);
  });

  it("上升比例和波动因子进入每分钟增量", () => {
    const map = factors(1, 1.1);
    const segments = [segment({ startMs: START, basePerMin: 2800, ratioPercent: 50, volatilityPercent: 15 })];
    const value = evaluateMetric(START, segments, map, [], [START + 60_000])[0];
    assert.ok(Math.abs(value - 2800 * 0.5 * 1.1) < 1e-6);
  });

  it("比例为 0 时停止增长", () => {
    const map = factors(2, 1);
    const segments = [segment({ startMs: START, ratioPercent: 0, basePerMin: 9999 })];
    const value = evaluateMetric(START, segments, map, [], [START + 120_000])[0];
    assert.equal(value, 0);
  });

  it("中途修改速度不会重算已经累计的部分", () => {
    const changeAt = START + 10 * 60_000 + 30_000;
    const map = factors(12, 1);
    const segments = [
      segment({ startMs: START, endMs: changeAt, basePerMin: 100, ratioPercent: 100 }),
      segment({ startMs: changeAt, basePerMin: 10000, ratioPercent: 200 }),
    ];
    const atChange = evaluateMetric(START, segments, map, [], [changeAt])[0];
    const justAfter = evaluateMetric(START, segments, map, [], [changeAt + 1000])[0];
    const wholeNewRate = 20_000 * ((changeAt + 1000 - START) / 60_000);
    assert.ok(Math.abs(atChange - 100 * 10.5) < 1e-6);
    assert.ok(justAfter > atChange);
    assert.ok(justAfter - atChange < 20_000 * (1000 / 60_000) + 1e-6);
    assert.ok(Math.abs(justAfter - wholeNewRate) > 1000);
  });

  it("手动修正只影响修正时刻之后", () => {
    const map = factors(5, 1);
    const segments = [segment({ startMs: START, basePerMin: 100 })];
    const anchorAt = START + 2 * 60_000;
    const before = evaluateMetric(START, segments, map, [{ atMs: anchorAt, value: 5 }], [anchorAt - 60_000])[0];
    const at = evaluateMetric(START, segments, map, [{ atMs: anchorAt, value: 5 }], [anchorAt])[0];
    const after = evaluateMetric(START, segments, map, [{ atMs: anchorAt, value: 5 }], [anchorAt + 60_000])[0];
    assert.ok(Math.abs(before - 100) < 1e-6);
    assert.ok(Math.abs(at - 5) < 1e-6);
    assert.ok(Math.abs(after - 105) < 1e-6);
  });

  it("次日午夜重新从 0 计算", () => {
    const next = dayStartMs("2026-12-19");
    const built = buildSeries(
      next,
      next,
      { segments: [segment({ startMs: next, basePerMin: 3500 })], factors: factors(1, 1), anchors: [] },
      { segments: [segment({ startMs: next, basePerMin: 2800 })], factors: factors(1, 1), anchors: [] },
    );
    assert.equal(built.inflow, 0);
    assert.equal(built.outflow, 0);
    assert.equal(built.series.at(-1)?.inflow, built.inflow);
    assert.equal(built.series.at(-1)?.outflow, built.outflow);
  });

  it("曲线最后一个点与主数字一致", () => {
    const now = START + 90_000;
    const built = buildSeries(
      START,
      now,
      { segments: [segment({ startMs: START, basePerMin: 3500 })], factors: factors(2, 1), anchors: [] },
      { segments: [segment({ startMs: START, basePerMin: 2800 })], factors: factors(2, 1), anchors: [] },
    );
    assert.equal(built.series.at(-1)?.inflow, built.inflow);
    assert.equal(built.series.at(-1)?.outflow, built.outflow);
    assert.ok(built.series.every((point, index, all) => index === 0 || point.inflow >= all[index - 1].inflow));
  });
});

describe("展示格式", () => {
  it("默认按 USDT 后缀展示", () => {
    assert.equal(formatAmount(123456.78, "USDT", 2), "123,456.78 USDT");
    assert.equal(formatAmount(123456, "USDT", 0), "123,456 USDT");
    assert.equal(formatAmount(123456.78, "¥", 2), "¥123,456.78");
    assert.equal(formatAmount(99, "$", 0), "$99");
  });

  it("网站名称允许为空，货币不能为空", () => {
    const settings = validateSettings({
      title: "   ",
      subtitle: "",
      logoUrl: "",
      currency: "USDT",
      decimals: 2,
    });
    assert.equal(settings.title, "");
    assert.equal(settings.currency, "USDT");
    assert.throws(() => validateSettings({ ...settings, currency: "  " }));
  });

  it("只接受安全的图片", () => {
    assert.equal(validateLogoUrl(""), "");
    assert.equal(validateLogoUrl("https://cdn.example.com/a.png"), "https://cdn.example.com/a.png");
    assert.throws(() => validateLogoUrl("javascript:alert(1)"));
    assert.throws(() => validateLogoUrl("data:text/html;base64,abcd"));
  });

  it("预计全天总量按中枢速度乘以 1440 分钟", () => {
    const now = START + 60 * 60_000;
    const projection = projectMetric({ basePerMin: 3500, ratioPercent: 150, volatilityPercent: 0 }, 1000, now);
    assert.ok(Math.abs(projection.expectedPerMin - 5250) < 1e-6);
    assert.ok(Math.abs(projection.fullDayReference - 5250 * 1440) < 1e-6);
    assert.ok(projection.projectedClose > 1000);
  });
});
