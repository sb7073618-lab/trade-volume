import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3210";
const password = (process.env.TEST_ADMIN_PASSWORD ?? readFileSync("/tmp/lv-admin-pass", "utf8")).trim();
const tinyPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

function headers(cookie = "", extra = {}) {
  return {
    "content-type": "application/json",
    origin: base,
    "sec-fetch-site": "same-origin",
    ...(cookie ? { cookie } : {}),
    ...extra,
  };
}

async function live() {
  const response = await fetch(`${base}/api/live`, { cache: "no-store" });
  assert.equal(response.status, 200);
  return response.json();
}

async function login(value) {
  const response = await fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ password: value }),
  });
  return response;
}

describe("服务", { concurrency: 1 }, () => {
describe("公开展示", () => {
  it("首页使用 USDT，且没有后台入口和占位名称", async () => {
    const response = await fetch(`${base}/`);
    assert.equal(response.status, 200);
    const html = await response.text();
    assert.match(html, /收款充值交易量/);
    assert.match(html, /出款交易量/);
    assert.match(html, /点击刷新/);
    assert.match(html, /USDT/);
    assert.equal(html.includes("模拟"), false);
    assert.equal(html.includes("假数据"), false);
    assert.equal(html.includes("测试"), false);
    assert.equal(html.includes("/admin"), false);
    assert.equal(html.includes("请设置名称"), false);
    assert.equal(html.includes("实时交易数据中心"), false);
  });

  it("默认展示设置为空名称和 USDT", async () => {
    const body = await live();
    assert.equal(body.currency, "USDT");
    assert.equal(body.decimals, 2);
    assert.equal(body.title, "");
    assert.equal(body.subtitle, "");
    assert.equal(body.logoUrl, "");
    assert.equal(body.series.at(-1).inflow, body.inflow);
    assert.equal(body.series.at(-1).outflow, body.outflow);
    assert.ok(body.total >= 0);
  });

  it("同一时刻的读取保持一致且不回退", async () => {
    const [first, second] = await Promise.all([live(), live()]);
    const later = await live();
    assert.ok(later.total + 1e-6 >= Math.min(first.total, second.total));
    const shared = first.series.slice(0, -1);
    for (const point of shared) {
      const match = second.series.find((item) => item.atMs === point.atMs);
      assert.ok(match);
      assert.ok(Math.abs(match.inflow - point.inflow) < 1e-4);
      assert.ok(Math.abs(match.outflow - point.outflow) < 1e-4);
    }
  });
});

describe("后台保护", () => {
  it("未登录不能读取或修改配置", async () => {
    const page = await fetch(`${base}/admin`);
    const html = await page.text();
    assert.match(html, /配置管理/);
    assert.equal(html.includes("每分钟基础增量"), false);
    const state = await fetch(`${base}/api/admin/state`);
    assert.equal(state.status, 401);
    const blocked = await fetch(`${base}/api/admin/reset`, {
      method: "POST",
      headers: { "content-type": "application/json", "sec-fetch-site": "cross-site", origin: "https://evil.example" },
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(blocked.status, 403);
    const missingOrigin = await fetch(`${base}/api/admin/login`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ password }),
    });
    assert.equal(missingOrigin.status, 403);
  });

  it("错误密码被拒绝，正确密码可以进入", async () => {
    const wrong = await login("not-the-password");
    assert.equal(wrong.status, 401);
    const right = await login(password);
    assert.equal(right.status, 200);
    const cookie = sessionCookie(right);
    assert.ok(cookie.startsWith("lv_session="));
    const state = await fetch(`${base}/api/admin/state`, { headers: { cookie } });
    assert.equal(state.status, 200);
    const body = await state.json();
    assert.equal(body.metrics.inflow.basePerMin, 3500);
    assert.equal(body.metrics.outflow.basePerMin, 2800);
    assert.equal(body.currency, "USDT");
  });
});

describe("配置生效", () => {
  it("修改上升比例后历史累计不跳变", async () => {
    const cookie = await signedIn();
    const before = await live();
    const changed = await fetch(`${base}/api/admin/metrics`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({
        inflow: { basePerMin: 9000000, ratioPercent: 100, volatilityPercent: 0 },
        outflow: { basePerMin: 2800, ratioPercent: 100, volatilityPercent: 15 },
      }),
    });
    assert.equal(changed.status, 200);
    const after = await live();
    for (const point of before.series.slice(0, -1)) {
      const match = after.series.find((item) => item.atMs === point.atMs);
      assert.ok(match);
      assert.ok(Math.abs(match.inflow - point.inflow) < 1e-3);
      assert.ok(Math.abs(match.outflow - point.outflow) < 1e-3);
    }
    assert.ok(after.inflow + 1e-6 >= before.inflow);
    assert.ok(after.inflow - before.inflow < 9000000);
    assert.ok(after.outflow - before.outflow < 2800 * 1.2);
    const restored = await fetch(`${base}/api/admin/metrics`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({
        inflow: { basePerMin: 3500, ratioPercent: 100, volatilityPercent: 15 },
        outflow: { basePerMin: 2800, ratioPercent: 100, volatilityPercent: 15 },
      }),
    });
    assert.equal(restored.status, 200);
    const settled = await live();
    for (const point of before.series.slice(0, -1)) {
      const match = settled.series.find((item) => item.atMs === point.atMs);
      assert.ok(match);
      assert.ok(Math.abs(match.inflow - point.inflow) < 1e-3);
    }
    assert.ok(settled.inflow + 1e-6 >= after.inflow);
  });

  it("可以修正当前累计，并在确认后归零", async () => {
    const cookie = await signedIn();
    const target = 1234567.25;
    const anchored = await fetch(`${base}/api/admin/anchor`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({ metric: "inflow", value: target }),
    });
    assert.equal(anchored.status, 200);
    const current = await live();
    assert.ok(current.inflow + 1e-6 >= target);
    assert.ok(current.inflow - target < 3500 * 1.2);
    const reset = await fetch(`${base}/api/admin/reset`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({ confirm: true }),
    });
    assert.equal(reset.status, 200);
    const cleared = await live();
    assert.ok(cleared.inflow >= 0);
    assert.ok(cleared.inflow < 3500 * 1.2);
    assert.ok(cleared.outflow >= 0);
    assert.ok(cleared.outflow < 2800 * 1.2);
  });

  it("名称、副标题和标识可留空，也可保存后出现在首页", async () => {
    const cookie = await signedIn();
    const hostile = "<img src=x onerror=alert(1)>";
    const saved = await fetch(`${base}/api/admin/settings`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({
        title: "星河结算",
        subtitle: "全天候清算",
        logoUrl: tinyPng,
        currency: "USDT",
        decimals: 2,
      }),
    });
    assert.equal(saved.status, 200);
    const shown = await (await fetch(`${base}/`)).text();
    assert.match(shown, /星河结算/);
    assert.match(shown, /全天候清算/);
    assert.match(shown, /data:image\/png/);
    assert.equal(shown.includes("<img src=x"), false);
    const injected = await fetch(`${base}/api/admin/settings`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({
        title: hostile,
        subtitle: "",
        logoUrl: "",
        currency: "USDT",
        decimals: 2,
      }),
    });
    assert.equal(injected.status, 200);
    const escaped = await (await fetch(`${base}/`)).text();
    assert.equal(escaped.includes("<img src=x"), false);
    assert.match(escaped, /&lt;img/);
    const rejected = await fetch(`${base}/api/admin/settings`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({
        title: "",
        subtitle: "",
        logoUrl: "javascript:alert(1)",
        currency: "USDT",
        decimals: 2,
      }),
    });
    assert.equal(rejected.status, 400);
    const emptyCurrency = await fetch(`${base}/api/admin/settings`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({ title: "", subtitle: "", logoUrl: "", currency: " ", decimals: 2 }),
    });
    assert.equal(emptyCurrency.status, 400);
    const cleared = await fetch(`${base}/api/admin/settings`, {
      method: "POST",
      headers: headers(cookie),
      body: JSON.stringify({ title: "", subtitle: "", logoUrl: "", currency: "USDT", decimals: 2 }),
    });
    assert.equal(cleared.status, 200);
    const home = await (await fetch(`${base}/`)).text();
    assert.equal(home.includes("星河结算"), false);
    assert.equal(home.includes("全天候清算"), false);
    assert.match(home, /USDT/);
  });
});
});

function sessionCookie(response) {
  const list = typeof response.headers.getSetCookie === "function" ? response.headers.getSetCookie() : [];
  const found = list.find((item) => item.startsWith("lv_session="));
  assert.ok(found);
  return found.split(";")[0];
}

async function signedIn() {
  const response = await login(password);
  assert.equal(response.status, 200);
  return sessionCookie(response);
}
