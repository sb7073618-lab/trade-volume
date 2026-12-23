import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/admin/login/route";
import { GET as liveGet } from "../src/app/api/live/route";
import { POST as refreshPost } from "../src/app/api/live/refresh/route";
import { GET as guaranteeGet } from "../src/app/api/guarantee-lookup/route";
import { GET as payoutGet } from "../src/app/api/payout-lookup/route";
import { extractClientIp, FALLBACK_CLIENT_KEY } from "../src/lib/client-ip";
import { RATE_LIMIT_MESSAGE } from "../src/lib/messages";
import {
  LOGIN_LOCK_MS,
  LOGIN_MAX_FAILURES,
  LoginLockoutStore,
  RATE_LIMITS,
  resetRateLimitState,
  SlidingWindowLimiter,
} from "../src/lib/rate-limit";
import { sql } from "../src/lib/db";

function ipRequest(url: string, ip: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", ip);
  return new Request(url, { ...init, headers });
}

describe("客户端 IP 提取", () => {
  it("优先使用 Cloudflare 头，其次取 X-Forwarded-For 最左侧合法地址", () => {
    const cf = extractClientIp(
      new Request("http://localhost/api/live", {
        headers: {
          "cf-connecting-ip": "203.0.113.10",
          "x-forwarded-for": "198.51.100.1, 192.0.2.8",
        },
      }),
    );
    assert.equal(cf, "203.0.113.10");

    const forwarded = extractClientIp(
      new Request("http://localhost/api/live", {
        headers: { "x-forwarded-for": "not-an-ip, 198.51.100.20, 192.0.2.9" },
      }),
    );
    assert.equal(forwarded, "198.51.100.20");
  });

  it("忽略伪造的超长或非法键，并回落到固定 fallback", () => {
    const spoofed = extractClientIp(
      new Request("http://localhost/api/live", {
        headers: { "x-forwarded-for": `${"a".repeat(4000)}, 999.1.1.1` },
      }),
    );
    assert.equal(spoofed, FALLBACK_CLIENT_KEY);
    assert.equal(extractClientIp(new Request("http://localhost/api/live")), FALLBACK_CLIENT_KEY);
  });
});

describe("滑动窗口限流器", () => {
  it("允许限额内请求，超出后给出 Retry-After", () => {
    let now = 1_000_000;
    const limiter = new SlidingWindowLimiter({ limit: 3, windowMs: 60_000, maxKeys: 8 });
    assert.equal(limiter.take("a", now).allowed, true);
    assert.equal(limiter.take("a", now + 10).allowed, true);
    assert.equal(limiter.take("a", now + 20).allowed, true);
    const blocked = limiter.take("a", now + 30);
    assert.equal(blocked.allowed, false);
    assert.equal(blocked.retryAfterSec > 0, true);
    now += 60_000;
    assert.equal(limiter.take("a", now + 30).allowed, true);
  });

  it("键数量有上限，过期项会被清理，伪造海量键不会无限膨胀", () => {
    const limiter = new SlidingWindowLimiter({ limit: 2, windowMs: 1_000, maxKeys: 5 });
    for (let index = 0; index < 40; index += 1) {
      limiter.take(`spoof-${index}`, 5_000);
    }
    assert.equal(limiter.size() <= 5, true);
    limiter.prune(7_000);
    assert.equal(limiter.size(), 0);
  });
});

describe("登录失败锁定存储", () => {
  it("连续失败达到上限后锁定，成功登录会清零", () => {
    const store = new LoginLockoutStore({ maxFailures: 5, lockMs: 15 * 60 * 1000, maxKeys: 8 });
    const now = 10_000;
    for (let index = 0; index < 4; index += 1) {
      assert.equal(store.recordFailure("ip-1", now + index).allowed, true);
    }
    const locked = store.recordFailure("ip-1", now + 4);
    assert.equal(locked.allowed, false);
    assert.equal(store.status("ip-1", now + 5).allowed, false);
    store.recordSuccess("ip-1");
    assert.equal(store.status("ip-1", now + 6).allowed, true);
    assert.equal(store.recordFailure("ip-1", now + 7).allowed, true);
  });

  it("锁定存储同样限制键数量", () => {
    const store = new LoginLockoutStore({ maxFailures: 5, lockMs: 60_000, maxKeys: 4 });
    for (let index = 0; index < 20; index += 1) {
      store.recordFailure(`login-${index}`, 1_000);
    }
    assert.equal(store.size() <= 4, true);
  });
});

describe("公开接口限流", { concurrency: 1 }, () => {
  before(() => {
    resetRateLimitState();
  });

  after(() => {
    resetRateLimitState();
  });

  it("正常流量可以通过，超出后返回 429 与 Retry-After", async () => {
    resetRateLimitState();
    const ip = "203.0.113.40";
    for (let index = 0; index < RATE_LIMITS.payoutLookup.limit; index += 1) {
      const response = await payoutGet(ipRequest(`http://localhost/api/payout-lookup?q=`, ip));
      assert.equal(response.status, 400);
    }
    const blocked = await payoutGet(ipRequest("http://localhost/api/payout-lookup?q=", ip));
    assert.equal(blocked.status, 429);
    assert.equal(blocked.headers.get("Retry-After") !== null, true);
    const body = (await blocked.json()) as { error?: string };
    assert.equal(body.error, RATE_LIMIT_MESSAGE);

    const otherIp = await payoutGet(ipRequest("http://localhost/api/payout-lookup?q=", "203.0.113.41"));
    assert.equal(otherIp.status, 400);
  });

  it("担保查询、首页拉取和手动刷新使用各自限额", async () => {
    resetRateLimitState();
    const guaranteeIp = "203.0.113.50";
    for (let index = 0; index < RATE_LIMITS.guaranteeLookup.limit; index += 1) {
      const response = await guaranteeGet(ipRequest("http://localhost/api/guarantee-lookup?q=", guaranteeIp));
      assert.equal(response.status, 400);
    }
    const guaranteeBlocked = await guaranteeGet(ipRequest("http://localhost/api/guarantee-lookup?q=", guaranteeIp));
    assert.equal(guaranteeBlocked.status, 429);

    const liveIp = "203.0.113.51";
    const liveOk = await liveGet(ipRequest("http://localhost/api/live", liveIp));
    assert.equal(liveOk.status, 200);

    const refreshIp = "203.0.113.52";
    const refreshHeaders = {
      origin: "http://localhost",
      "sec-fetch-site": "same-origin",
    };
    for (let index = 0; index < RATE_LIMITS.liveRefresh.limit; index += 1) {
      const response = await refreshPost(
        ipRequest("http://localhost/api/live/refresh", refreshIp, { method: "POST", headers: refreshHeaders }),
      );
      assert.equal(response.status, 200);
    }
    const refreshBlocked = await refreshPost(
      ipRequest("http://localhost/api/live/refresh", refreshIp, { method: "POST", headers: refreshHeaders }),
    );
    assert.equal(refreshBlocked.status, 429);
    assert.equal((await refreshBlocked.json() as { error?: string }).error, RATE_LIMIT_MESSAGE);
  });

  it("过长查询字符串会被拒绝", async () => {
    resetRateLimitState();
    const response = await liveGet(
      ipRequest(`http://localhost/api/live?date=${"1".repeat(2000)}`, "203.0.113.60"),
    );
    assert.equal(response.status, 414);
  });
});

describe("管理员登录锁定", { concurrency: 1 }, () => {
  const previousPassword = process.env.ADMIN_PASSWORD;

  before(async () => {
    process.env.ADMIN_PASSWORD = "rate-limit-admin-pass";
    resetRateLimitState();
    await sql("delete from login_attempts");
    await sql(
      `update admin_security
       set totp_enabled = false, totp_secret = '', totp_pending_secret = '',
           ip_whitelist_enabled = false, ip_whitelist = '[]'::jsonb,
           operation_password_hash = '', updated_at = now()
       where id = 1`,
    ).catch(() => undefined);
  });

  after(async () => {
    resetRateLimitState();
    await sql("delete from login_attempts");
    if (previousPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previousPassword;
  });

  function loginRequest(ip: string, password: string): Request {
    return ipRequest("http://localhost/api/admin/login", ip, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        origin: "http://localhost",
        "sec-fetch-site": "same-origin",
      },
      body: JSON.stringify({ password }),
    });
  }

  it("连续 5 次失败后锁定，正确密码也会在锁定期内被拒绝", async () => {
    resetRateLimitState();
    await sql("delete from login_attempts");
    const ip = "203.0.113.70";
    for (let index = 0; index < LOGIN_MAX_FAILURES - 1; index += 1) {
      const failed = await loginPost(loginRequest(ip, "wrong-password"));
      assert.equal(failed.status, 401);
    }
    const locked = await loginPost(loginRequest(ip, "wrong-password"));
    assert.equal(locked.status, 429);
    assert.equal(locked.headers.get("Retry-After") !== null, true);
    assert.equal(((await locked.json()) as { error?: string }).error, RATE_LIMIT_MESSAGE);

    const stillLocked = await loginPost(loginRequest(ip, "rate-limit-admin-pass"));
    assert.equal(stillLocked.status, 429);
    assert.equal(LOGIN_LOCK_MS, 15 * 60 * 1000);
  });

  it("成功登录会重置失败计数", async () => {
    resetRateLimitState();
    await sql("delete from login_attempts");
    const ip = "203.0.113.71";
    for (let index = 0; index < LOGIN_MAX_FAILURES - 1; index += 1) {
      const failed = await loginPost(loginRequest(ip, "wrong-password"));
      assert.equal(failed.status, 401);
    }
    const success = await loginPost(loginRequest(ip, "rate-limit-admin-pass"));
    assert.equal(success.status, 200);
    const cookie = success.headers.get("set-cookie") ?? "";
    assert.match(cookie, /HttpOnly/i);
    assert.match(cookie, /SameSite=Lax/i);
    const again = await loginPost(loginRequest(ip, "wrong-password"));
    assert.equal(again.status, 401);
  });
});
