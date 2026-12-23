import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";

const base = process.env.BASE_URL ?? "http://127.0.0.1:3210";
const password = (process.env.TEST_ADMIN_PASSWORD ?? readFileSync("/tmp/lv-admin-pass", "utf8")).trim();
const tinyPng =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";
const addressA = "TLUULRDEkQXcM4LLutbuoBUfkNVUKZSWua";
const addressB = "TN3W4H6rK2ce4vX9YnFQHwKENnHjoxb3m9";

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

function assertNoWalletLeak(payload) {
  const text = JSON.stringify(payload);
  assert.equal(text.includes(addressA), false);
  assert.equal(text.includes(addressB), false);
  assert.equal(/T[1-9A-HJ-NP-Za-km-z]{33}/.test(text), false);
  assert.equal(/[0-9a-fA-F]{64}/.test(text), false);
  assert.equal(Object.hasOwn(payload, "addresses"), false);
  assert.equal(Object.hasOwn(payload, "note"), false);
  assert.equal(Object.hasOwn(payload, "transactionId"), false);
}

async function login(value) {
  return fetch(`${base}/api/admin/login`, {
    method: "POST",
    headers: headers(),
    body: JSON.stringify({ password: value }),
  });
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
      assert.match(html, /今天/);
      assert.match(html, /昨天/);
      assert.match(html, /前天/);
      assert.match(html, /日期选择/);
      assert.match(html, /出款订单查询/);
      assert.match(html, /担保验证/);
      assert.match(html, /0\.00 USDT/);
      assert.equal(html.includes("/admin"), false);
      assert.equal(html.includes("请设置名称"), false);
      assert.equal(html.includes(addressA), false);
    });

    it("未配置地址时公开接口返回 0，且不泄露地址", async () => {
      const body = await live();
      assert.equal(body.currency, "USDT");
      assert.equal(body.decimals, 2);
      assert.equal(body.title, "");
      assert.equal(body.subtitle, "");
      assert.equal(body.logoUrl, "");
      assert.equal(body.inflow, 0);
      assert.equal(body.outflow, 0);
      assert.equal(body.total, 0);
      assert.equal(body.series.at(-1).inflow, 0);
      assert.equal(body.series.at(-1).outflow, 0);
      assertNoWalletLeak(body);
    });

    it("公开接口支持北京时间历史日期，并拒绝无效或未来日期", async () => {
      const todayBody = await live();
      assert.equal(typeof todayBody.date, "string");
      assert.equal(todayBody.isToday, true);
      const [year, month, day] = todayBody.date.split("-").map(Number);
      const y = new Date(Date.UTC(year, month - 1, day) - 86_400_000).toISOString().slice(0, 10);
      const historical = await fetch(`${base}/api/live?date=${y}`, { cache: "no-store" });
      assert.equal(historical.status, 200);
      const historyBody = await historical.json();
      assert.equal(historyBody.date, y);
      assert.equal(historyBody.isToday, false);
      assertNoWalletLeak(historyBody);
      const invalid = await fetch(`${base}/api/live?date=2026-13-40`, { cache: "no-store" });
      assert.equal(invalid.status, 400);
      const future = await fetch(`${base}/api/live?date=2099-01-01`, { cache: "no-store" });
      assert.equal(future.status, 400);
    });
  });

  describe("后台保护", () => {
    it("未登录不能读取或修改配置", async () => {
      const page = await fetch(`${base}/admin`);
      const html = await page.text();
      assert.match(html, /配置管理/);
      assert.equal(html.includes("添加地址"), false);
      const state = await fetch(`${base}/api/admin/state`);
      assert.equal(state.status, 401);
      const blocked = await fetch(`${base}/api/admin/addresses`, {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "cross-site", origin: "https://evil.example" },
        body: JSON.stringify({ addresses: addressA, note: "", mode: "both" }),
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
      assert.equal(body.currency, "USDT");
      assert.equal(Array.isArray(body.addresses), true);
    });
  });

  describe("地址管理", () => {
    it("可以批量添加地址，公开接口仍不返回地址", async () => {
      const cookie = await signedIn();
      const added = await fetch(`${base}/api/admin/addresses`, {
        method: "POST",
        headers: headers(cookie),
        body: JSON.stringify({
          addresses: `${addressA}\n${addressB}`,
          note: "归集",
          mode: "both",
        }),
      });
      assert.equal(added.status, 200);
      const state = await added.json();
      assert.equal(state.addresses.length, 2);
      assert.equal(state.addresses[0].address, addressA);
      const invalid = await fetch(`${base}/api/admin/addresses`, {
        method: "POST",
        headers: headers(cookie),
        body: JSON.stringify({ addresses: "Tinvalid", note: "", mode: "both" }),
      });
      assert.equal(invalid.status, 400);
      const updated = await fetch(`${base}/api/admin/addresses/update`, {
        method: "POST",
        headers: headers(cookie),
        body: JSON.stringify({ id: state.addresses[1].id, mode: "inflow", enabled: true, note: "收款" }),
      });
      assert.equal(updated.status, 200);
      const afterUpdate = await updated.json();
      assert.equal(afterUpdate.addresses[1].mode, "inflow");
      const options = await fetch(`${base}/api/admin/options`, {
        method: "POST",
        headers: headers(cookie),
        body: JSON.stringify({ excludeInternal: true }),
      });
      assert.equal(options.status, 200);
      const publicBody = await live();
      assertNoWalletLeak(publicBody);
      const home = await (await fetch(`${base}/`)).text();
      assert.equal(home.includes(addressA), false);
      assert.equal(home.includes(addressB), false);
      assert.equal(home.includes("归集"), false);
      for (const item of afterUpdate.addresses) {
        const removed = await fetch(`${base}/api/admin/addresses/delete`, {
          method: "POST",
          headers: headers(cookie),
          body: JSON.stringify({ id: item.id }),
        });
        assert.equal(removed.status, 200);
      }
      const cleared = await live();
      assert.equal(cleared.total, 0);
      assertNoWalletLeak(cleared);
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
      const cleared = await fetch(`${base}/api/admin/settings`, {
        method: "POST",
        headers: headers(cookie),
        body: JSON.stringify({ title: "", subtitle: "", logoUrl: "", currency: "USDT", decimals: 2 }),
      });
      assert.equal(cleared.status, 200);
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
