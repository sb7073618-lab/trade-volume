import assert from "node:assert/strict";
import { afterEach, describe, it } from "node:test";
import { USDT_CONTRACT, USDT_DECIMALS } from "../src/lib/tron";
import {
  fetchAddressTransfers,
  resolveTronGridMaxPages,
  sanitizeTronGridSnippet,
  TRONGRID_DEFAULT_MAX_PAGES,
  TRONGRID_KEY_INVALID,
  TRONGRID_MAX_PAGES_MAX,
  TRONGRID_MAX_PAGES_MIN,
  TRONGRID_RATE_LIMITED,
  TRONGRID_UNAVAILABLE,
  TronGridError,
  tronGridErrorMessage,
} from "../src/lib/trongrid";

const ADDRESS = "TLUULRDEkQXcM4LLutbuoBUfkNVUKZSWua";
const OUTSIDE = "TN3W4H6rK2ce4vX9YnFQHwKENnHjoxb3m9";
const API_KEY = "secret-trongrid-key";
const PAGE_LIMIT_ERROR = "当日链上记录过多，本次未能完整读取";

function jsonResponse(status: number, body: unknown, headers?: Record<string, string>): Response {
  const text = typeof body === "string" ? body : JSON.stringify(body);
  return new Response(text, {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function transferRow(index: number): Record<string, unknown> {
  return {
    type: "Transfer",
    transaction_id: index.toString(16).padStart(64, "a"),
    from: OUTSIDE,
    to: ADDRESS,
    value: "1500000",
    block_timestamp: 1,
    token_info: { address: USDT_CONTRACT, decimals: USDT_DECIMALS },
  };
}

function pagedFetch(totalPages: number, rowsPerPage = 1): { fetchImpl: typeof fetch; pages: () => number } {
  let pages = 0;
  const fetchImpl: typeof fetch = async () => {
    pages += 1;
    const hasMore = pages < totalPages;
    return jsonResponse(200, {
      data: Array.from({ length: rowsPerPage }, (_, offset) => transferRow((pages - 1) * rowsPerPage + offset + 1)),
      meta: hasMore ? { fingerprint: `page${String(pages).padStart(4, "0")}` } : {},
    });
  };
  return { fetchImpl, pages: () => pages };
}

describe("TronGrid 错误与节奏", () => {
  const errors: unknown[][] = [];
  const originalError = console.error;
  const originalMaxPages = process.env.TRONGRID_MAX_PAGES;

  afterEach(() => {
    console.error = originalError;
    errors.length = 0;
    if (originalMaxPages === undefined) delete process.env.TRONGRID_MAX_PAGES;
    else process.env.TRONGRID_MAX_PAGES = originalMaxPages;
  });

  function captureErrors(): void {
    console.error = (...args: unknown[]) => {
      errors.push(args);
    };
  }

  it("按状态区分 Key 无效、限流和其他故障", () => {
    assert.equal(tronGridErrorMessage(401), TRONGRID_KEY_INVALID);
    assert.equal(tronGridErrorMessage(403), TRONGRID_KEY_INVALID);
    assert.equal(tronGridErrorMessage(429), TRONGRID_RATE_LIMITED);
    assert.equal(tronGridErrorMessage(500), TRONGRID_UNAVAILABLE);
    assert.equal(tronGridErrorMessage(0), TRONGRID_UNAVAILABLE);
  });

  it("错误摘要会去掉地址和 API Key，并截断到 200 字", () => {
    const snippet = sanitizeTronGridSnippet(
      `denied for ${ADDRESS} using ${API_KEY} ${"x".repeat(240)}`,
      API_KEY,
    );
    assert.equal(snippet.includes(ADDRESS), false);
    assert.equal(snippet.includes(API_KEY), false);
    assert.ok(snippet.length <= 200);
    assert.match(snippet, /\[address\]/);
    assert.match(snippet, /\[redacted\]/);
  });

  it("HTTP 401/403 立即返回 Key 无效，且日志不含地址或 Key", async () => {
    captureErrors();
    for (const status of [401, 403]) {
      errors.length = 0;
      await assert.rejects(
        () =>
          fetchAddressTransfers({
            address: ADDRESS,
            minTimestamp: 0,
            maxTimestamp: 1,
            apiKey: API_KEY,
            keySource: "env",
            pageDelayMs: 0,
            sleep: async () => undefined,
            fetchImpl: async () => jsonResponse(status, `invalid key ${API_KEY} for ${ADDRESS}`),
          }),
        (error: unknown) => error instanceof TronGridError && error.message === TRONGRID_KEY_INVALID,
      );
      assert.equal(errors.length, 1);
      const logged = JSON.stringify(errors[0]);
      assert.equal(logged.includes(API_KEY), false);
      assert.equal(logged.includes(ADDRESS), false);
      assert.match(logged, /"status":401|"status":403/);
      assert.match(logged, /"keySource":"env"/);
      assert.match(logged, /"attempt":1/);
    }
  });

  it("HTTP 429 在重试耗尽后返回限流提示", async () => {
    captureErrors();
    let attempts = 0;
    await assert.rejects(
      () =>
        fetchAddressTransfers({
          address: ADDRESS,
          minTimestamp: 0,
          maxTimestamp: 1,
          apiKey: API_KEY,
          keySource: "db",
          pageDelayMs: 0,
          sleep: async () => undefined,
          fetchImpl: async () => {
            attempts += 1;
            return jsonResponse(429, `rate limited ${ADDRESS} ${API_KEY}`, { "retry-after": "1" });
          },
        }),
      (error: unknown) => error instanceof TronGridError && error.message === TRONGRID_RATE_LIMITED,
    );
    assert.equal(attempts, 6);
    assert.equal(errors.length, 6);
    const logged = JSON.stringify(errors);
    assert.equal(logged.includes(API_KEY), false);
    assert.equal(logged.includes(ADDRESS), false);
    assert.match(logged, /"status":429/);
    assert.match(logged, /"keySource":"db"/);
  });

  it("HTTP 429 在遵守 Retry-After 后可以恢复", async () => {
    const sleeps: number[] = [];
    let attempts = 0;
    const rows = await fetchAddressTransfers({
      address: ADDRESS,
      minTimestamp: 0,
      maxTimestamp: 1,
      apiKey: API_KEY,
      keySource: "none",
      pageDelayMs: 0,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        attempts += 1;
        if (attempts === 1) {
          return jsonResponse(429, "The key is suspended for 2 s", { "retry-after": "2" });
        }
        return jsonResponse(200, { data: [] });
      },
    });
    assert.deepEqual(rows, []);
    assert.equal(attempts, 2);
    assert.ok(sleeps[0] >= 3_000);
  });

  it("分页之间按给定间隔等待", async () => {
    const sleeps: number[] = [];
    let pages = 0;
    await fetchAddressTransfers({
      address: ADDRESS,
      minTimestamp: 0,
      maxTimestamp: 1,
      apiKey: API_KEY,
      pageDelayMs: 180,
      sleep: async (ms) => {
        sleeps.push(ms);
      },
      fetchImpl: async () => {
        pages += 1;
        if (pages === 1) {
          return jsonResponse(200, {
            data: [{ type: "skip" }],
            meta: { fingerprint: "abcdefgh" },
          });
        }
        return jsonResponse(200, { data: [] });
      },
    });
    assert.equal(pages, 2);
    assert.deepEqual(sleeps, [180]);
  });

  it("TRONGRID_MAX_PAGES 默认 500，并限制在合理范围内", () => {
    assert.equal(resolveTronGridMaxPages(undefined), TRONGRID_DEFAULT_MAX_PAGES);
    assert.equal(resolveTronGridMaxPages(""), TRONGRID_DEFAULT_MAX_PAGES);
    assert.equal(resolveTronGridMaxPages("0"), TRONGRID_DEFAULT_MAX_PAGES);
    assert.equal(resolveTronGridMaxPages("-8"), TRONGRID_DEFAULT_MAX_PAGES);
    assert.equal(resolveTronGridMaxPages("abc"), TRONGRID_DEFAULT_MAX_PAGES);
    assert.equal(resolveTronGridMaxPages("40"), 40);
    assert.equal(resolveTronGridMaxPages("1.9"), TRONGRID_MAX_PAGES_MIN);
    assert.equal(resolveTronGridMaxPages("9999"), TRONGRID_MAX_PAGES_MAX);
  });

  it("超过旧的 40 页上限时仍能完整读取", async () => {
    delete process.env.TRONGRID_MAX_PAGES;
    const pager = pagedFetch(45);
    const rows = await fetchAddressTransfers({
      address: ADDRESS,
      minTimestamp: 0,
      maxTimestamp: 1,
      apiKey: API_KEY,
      pageDelayMs: 0,
      sleep: async () => undefined,
      fetchImpl: pager.fetchImpl,
    });
    assert.equal(pager.pages(), 45);
    assert.equal(rows.length, 45);
  });

  it("达到新的分页上限且仍有下一页时返回记录过多错误", async () => {
    process.env.TRONGRID_MAX_PAGES = "3";
    const pager = pagedFetch(8);
    await assert.rejects(
      () =>
        fetchAddressTransfers({
          address: ADDRESS,
          minTimestamp: 0,
          maxTimestamp: 1,
          apiKey: API_KEY,
          pageDelayMs: 0,
          sleep: async () => undefined,
          fetchImpl: pager.fetchImpl,
        }),
      (error: unknown) => error instanceof TronGridError && error.message === PAGE_LIMIT_ERROR,
    );
    assert.equal(pager.pages(), 3);
  });
});
