import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { POST as loginPost } from "../src/app/api/admin/login/route";
import { POST as settingsPost } from "../src/app/api/admin/settings/route";
import { GET as stateGet } from "../src/app/api/admin/state/route";
import { POST as ipPost } from "../src/app/api/admin/security/ip/route";
import { POST as totpSetupPost } from "../src/app/api/admin/security/totp/setup/route";
import { POST as totpEnablePost } from "../src/app/api/admin/security/totp/enable/route";
import { POST as totpDisablePost } from "../src/app/api/admin/security/totp/disable/route";
import { POST as opPasswordPost } from "../src/app/api/admin/security/operation-password/route";
import {
  adminIpAllowed,
  hashOperationPassword,
  loadAdminSecurity,
  OPERATION_PASSWORD_CURRENT_WRONG_MESSAGE,
  resetAdminSecurityDefaults,
  saveIpWhitelist,
  verifyOperationPassword,
} from "../src/lib/admin-security";
import { ADMIN_IP_DENIED_MESSAGE, ipAllowedByList, parseWhitelist, parseWhitelistEntry } from "../src/lib/admin-ip";
import { extractClientIp, normalizeIp } from "../src/lib/client-ip";
import { sql } from "../src/lib/db";
import { resetRateLimitState } from "../src/lib/rate-limit";
import {
  base32Decode,
  base32Encode,
  totpCode,
  totpCodeFromRawSecret,
  totpOtpauthUrl,
  verifyTotp,
} from "../src/lib/totp";
import { HttpError } from "../src/lib/validators";

const ADMIN_PASS = "admin-security-pass";
const previousPassword = process.env.ADMIN_PASSWORD;
const previousReset = process.env.ADMIN_SECURITY_RESET;
const previousWhitelist = process.env.ADMIN_IP_WHITELIST;

function ipRequest(url: string, ip: string, init: RequestInit = {}): Request {
  const headers = new Headers(init.headers);
  headers.set("cf-connecting-ip", ip);
  return new Request(url, { ...init, headers });
}

function writeHeaders(ip: string, cookie = "", extra: Record<string, string> = {}): HeadersInit {
  return {
    "content-type": "application/json",
    origin: "http://localhost",
    "sec-fetch-site": "same-origin",
    "cf-connecting-ip": ip,
    ...(cookie ? { cookie } : {}),
    ...extra,
  };
}

function sessionCookie(response: Response): string {
  const raw = response.headers.get("set-cookie") ?? "";
  const found = raw.split(",").map((item) => item.trim()).find((item) => item.startsWith("lv_session=")) ?? raw;
  assert.match(found, /^lv_session=/);
  return found.split(";")[0] ?? "";
}

async function login(ip: string, password = ADMIN_PASS, totp?: string): Promise<Response> {
  return loginPost(
    ipRequest("http://localhost/api/admin/login", ip, {
      method: "POST",
      headers: writeHeaders(ip),
      body: JSON.stringify(totp === undefined ? { password } : { password, totp }),
    }),
  );
}

describe("IP 规范化与白名单解析", () => {
  it("把 IPv4 映射的 IPv6 还原成 IPv4，并支持精确地址和网段", () => {
    assert.equal(normalizeIp("::ffff:1.2.3.4"), "1.2.3.4");
    assert.equal(normalizeIp("::ffff:c000:0201"), "192.0.2.1");
    assert.equal(
      extractClientIp(
        new Request("http://localhost/admin", {
          headers: { "x-forwarded-for": "::ffff:203.0.113.9, 192.0.2.8" },
        }),
      ),
      "203.0.113.9",
    );
    assert.equal(parseWhitelistEntry("1.2.3.4"), "1.2.3.4");
    assert.equal(parseWhitelistEntry("1.2.3.0/24"), "1.2.3.0/24");
    assert.equal(parseWhitelistEntry("2001:db8::1"), "2001:db8::1");
    assert.equal(parseWhitelistEntry("not-an-ip"), null);
    assert.deepEqual(parseWhitelist("1.2.3.4\n1.2.3.0/24"), ["1.2.3.4", "1.2.3.0/24"]);
    assert.equal(ipAllowedByList("1.2.3.40", ["1.2.3.0/24"]), true);
    assert.equal(ipAllowedByList("1.2.4.40", ["1.2.3.0/24"]), false);
    assert.equal(ipAllowedByList("::ffff:1.2.3.4", ["1.2.3.4"]), true);
    assert.equal(ipAllowedByList("2001:db8::1", ["2001:db8::1"]), true);
  });
});

describe("TOTP RFC 6238", () => {
  const rfcSecret = Buffer.from("12345678901234567890");
  const rfcSecretBase32 = base32Encode(rfcSecret);

  it("按 RFC 6238 生成 6 位验证码，并允许 ±1 个时间步", () => {
    assert.equal(base32Decode(rfcSecretBase32).equals(rfcSecret), true);
    assert.equal(totpCodeFromRawSecret(rfcSecret, 59_000, 8), "94287082");
    assert.equal(totpCodeFromRawSecret(rfcSecret, 59_000), "287082");
    assert.equal(totpCodeFromRawSecret(rfcSecret, 1_111_111_109_000), "081804");
    assert.equal(totpCodeFromRawSecret(rfcSecret, 1_111_111_111_000), "050471");
    assert.equal(verifyTotp(rfcSecretBase32, "287082", 59_000), true);
    assert.equal(verifyTotp(rfcSecretBase32, totpCode(rfcSecretBase32, 59_000 - 30_000), 59_000), true);
    assert.equal(verifyTotp(rfcSecretBase32, totpCode(rfcSecretBase32, 59_000 + 30_000), 59_000), true);
    assert.equal(verifyTotp(rfcSecretBase32, "000000", 59_000), false);
    assert.equal(verifyTotp(rfcSecretBase32, "28708", 59_000), false);
    const url = totpOtpauthUrl("JBSWY3DPEHPK3PXP");
    assert.match(url, /^otpauth:\/\/totp\//);
    assert.match(url, /secret=JBSWY3DPEHPK3PXP/);
    assert.equal(url.includes("大资本管理后台") || url.includes(encodeURIComponent("大资本管理后台")), true);
    assert.equal(url.includes("chart.googleapis.com"), false);
    assert.equal(url.includes("qrserver"), false);
  });
});

describe("操作密码哈希", () => {
  it("使用随机盐保存 scrypt 哈希，错误密码无法通过", () => {
    const hash = hashOperationPassword("secret-op");
    assert.equal(hash.includes("secret-op"), false);
    assert.equal(hash.split(":")[0]?.length, 32);
    assert.equal(verifyOperationPassword("secret-op", hash), true);
    assert.equal(verifyOperationPassword("wrong-op", hash), false);
    assert.notEqual(hashOperationPassword("secret-op"), hash);
  });
});

describe("后台安全接口", { concurrency: 1 }, () => {
  before(async () => {
    process.env.ADMIN_PASSWORD = ADMIN_PASS;
    delete process.env.ADMIN_SECURITY_RESET;
    delete process.env.ADMIN_IP_WHITELIST;
    resetRateLimitState();
    await resetAdminSecurityDefaults();
    await sql("delete from login_attempts");
  });

  after(async () => {
    resetRateLimitState();
    await resetAdminSecurityDefaults();
    await sql("delete from login_attempts");
    if (previousPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previousPassword;
    if (previousReset === undefined) delete process.env.ADMIN_SECURITY_RESET;
    else process.env.ADMIN_SECURITY_RESET = previousReset;
    if (previousWhitelist === undefined) delete process.env.ADMIN_IP_WHITELIST;
    else process.env.ADMIN_IP_WHITELIST = previousWhitelist;
  });

  it("迁移后三项防护默认关闭，管理员仍可登录", async () => {
    await resetAdminSecurityDefaults();
    const record = await loadAdminSecurity();
    assert.equal(record.ipWhitelistEnabled, false);
    assert.deepEqual(record.ipWhitelist, []);
    assert.equal(record.totpEnabled, false);
    assert.equal(record.totpSecret, "");
    assert.equal(record.operationPasswordHash, "");
    const response = await login("203.0.113.80");
    assert.equal(response.status, 200);
  });

  it("启用白名单时若当前 IP 不在名单内则拒绝保存", async () => {
    await resetAdminSecurityDefaults();
    const req = ipRequest("http://localhost/api/admin/security/ip", "203.0.113.81", {
      method: "POST",
      headers: writeHeaders("203.0.113.81"),
    });
    await assert.rejects(
      () => saveIpWhitelist(req, { enabled: true, whitelist: ["198.51.100.10"] }),
      (error: unknown) => error instanceof HttpError && error.status === 400,
    );
    await assert.rejects(
      () => saveIpWhitelist(req, { enabled: true, whitelist: [] }),
      (error: unknown) => error instanceof HttpError && error.status === 400,
    );
    const saved = await saveIpWhitelist(req, { enabled: true, whitelist: ["203.0.113.81"] });
    assert.equal(saved.ipWhitelistEnabled, true);
    assert.equal(await adminIpAllowed("203.0.113.81"), true);
    assert.equal(await adminIpAllowed("198.51.100.10"), false);
  });

  it("非白名单 IP 访问后台接口返回 403，且不泄露名单", async () => {
    await resetAdminSecurityDefaults();
    const allowedIp = "203.0.113.82";
    const blockedIp = "198.51.100.82";
    const loginOk = await login(allowedIp);
    assert.equal(loginOk.status, 200);
    const cookie = sessionCookie(loginOk);
    const saved = await ipPost(
      ipRequest("http://localhost/api/admin/security/ip", allowedIp, {
        method: "POST",
        headers: writeHeaders(allowedIp, cookie),
        body: JSON.stringify({ enabled: true, whitelist: `${allowedIp}\n203.0.113.0/24` }),
      }),
    );
    assert.equal(saved.status, 200);

    const blockedState = await stateGet(
      ipRequest("http://localhost/api/admin/state", blockedIp, { headers: { cookie, "cf-connecting-ip": blockedIp } }),
    );
    assert.equal(blockedState.status, 403);
    const blockedBody = (await blockedState.json()) as { error?: string };
    assert.equal(blockedBody.error, ADMIN_IP_DENIED_MESSAGE);
    assert.equal(JSON.stringify(blockedBody).includes(allowedIp), false);
    assert.equal(JSON.stringify(blockedBody).includes("203.0.113.0/24"), false);

    const blockedLogin = await login(blockedIp);
    assert.equal(blockedLogin.status, 403);
    assert.equal(((await blockedLogin.json()) as { error?: string }).error, ADMIN_IP_DENIED_MESSAGE);

    const allowedState = await stateGet(
      ipRequest("http://localhost/api/admin/state", allowedIp, { headers: { cookie, "cf-connecting-ip": allowedIp } }),
    );
    assert.equal(allowedState.status, 200);
  });

  it("环境变量可在紧急情况下恢复访问", async () => {
    await resetAdminSecurityDefaults();
    const req = ipRequest("http://localhost/api/admin/security/ip", "203.0.113.83");
    await saveIpWhitelist(req, { enabled: true, whitelist: ["203.0.113.83"] });
    assert.equal(await adminIpAllowed("198.51.100.83"), false);
    process.env.ADMIN_IP_WHITELIST = "198.51.100.83";
    assert.equal(await adminIpAllowed("198.51.100.83"), true);
    delete process.env.ADMIN_IP_WHITELIST;
    process.env.ADMIN_SECURITY_RESET = "true";
    assert.equal(await adminIpAllowed("198.51.100.83"), true);
    delete process.env.ADMIN_SECURITY_RESET;
  });

  it("可生成并启用谷歌验证，启用后登录必须提供正确验证码", async () => {
    await resetAdminSecurityDefaults();
    resetRateLimitState();
    await sql("delete from login_attempts");
    const ip = "203.0.113.84";
    const loginOk = await login(ip);
    assert.equal(loginOk.status, 200);
    const cookie = sessionCookie(loginOk);

    const setup = await totpSetupPost(
      ipRequest("http://localhost/api/admin/security/totp/setup", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: "{}",
      }),
    );
    assert.equal(setup.status, 200);
    const setupBody = (await setup.json()) as { secret?: string; qrSvg?: string; otpauthUrl?: string };
    assert.equal(typeof setupBody.secret, "string");
    assert.match(setupBody.qrSvg ?? "", /<svg/i);
    assert.equal((setupBody.qrSvg ?? "").includes("chart.googleapis.com"), false);
    assert.equal((setupBody.qrSvg ?? "").includes("qrserver"), false);
    assert.equal((setupBody.otpauthUrl ?? "").includes("chart.googleapis.com"), false);

    const pending = await loadAdminSecurity();
    assert.equal(pending.totpPendingSecret, setupBody.secret);
    assert.equal(pending.totpEnabled, false);

    const badEnable = await totpEnablePost(
      ipRequest("http://localhost/api/admin/security/totp/enable", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({ code: "000000" }),
      }),
    );
    assert.equal(badEnable.status, 400);

    const enable = await totpEnablePost(
      ipRequest("http://localhost/api/admin/security/totp/enable", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({ code: totpCode(setupBody.secret ?? "") }),
      }),
    );
    assert.equal(enable.status, 200);
    const enabled = await loadAdminSecurity();
    assert.equal(enabled.totpEnabled, true);
    assert.equal(enabled.totpSecret, setupBody.secret);
    assert.equal(enabled.totpPendingSecret, "");

    const missingTotp = await login(ip, ADMIN_PASS);
    assert.equal(missingTotp.status, 401);
    const wrongTotp = await login(ip, ADMIN_PASS, "000000");
    assert.equal(wrongTotp.status, 401);
    const withTotp = await login(ip, ADMIN_PASS, totpCode(enabled.totpSecret));
    assert.equal(withTotp.status, 200);

    const disableCookie = sessionCookie(withTotp);
    const badDisable = await totpDisablePost(
      ipRequest("http://localhost/api/admin/security/totp/disable", ip, {
        method: "POST",
        headers: writeHeaders(ip, disableCookie),
        body: JSON.stringify({ code: "000000" }),
      }),
    );
    assert.equal(badDisable.status, 400);

    const disable = await totpDisablePost(
      ipRequest("http://localhost/api/admin/security/totp/disable", ip, {
        method: "POST",
        headers: writeHeaders(ip, disableCookie),
        body: JSON.stringify({ code: totpCode(enabled.totpSecret) }),
      }),
    );
    assert.equal(disable.status, 200);
    const disabledTotp = await loadAdminSecurity();
    assert.equal(disabledTotp.totpEnabled, false);
    assert.equal(disabledTotp.totpSecret, "");
  });

  it("启用操作密码后，修改类接口必须校验请求头", async () => {
    await resetAdminSecurityDefaults();
    resetRateLimitState();
    await sql("delete from login_attempts");
    const ip = "203.0.113.85";
    const loginOk = await login(ip);
    assert.equal(loginOk.status, 200);
    const cookie = sessionCookie(loginOk);

    const tooShort = await opPasswordPost(
      ipRequest("http://localhost/api/admin/security/operation-password", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({ currentLoginPassword: ADMIN_PASS, nextOperationPassword: "123" }),
      }),
    );
    assert.equal(tooShort.status, 400);

    const wrongLogin = await opPasswordPost(
      ipRequest("http://localhost/api/admin/security/operation-password", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({ currentLoginPassword: "nope", nextOperationPassword: "operate-1" }),
      }),
    );
    assert.equal(wrongLogin.status, 401);

    const enabled = await opPasswordPost(
      ipRequest("http://localhost/api/admin/security/operation-password", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({ currentLoginPassword: ADMIN_PASS, nextOperationPassword: "operate-1" }),
      }),
    );
    assert.equal(enabled.status, 200);
    const record = await loadAdminSecurity();
    assert.equal(record.operationPasswordHash.includes("operate-1"), false);
    assert.equal(verifyOperationPassword("operate-1", record.operationPasswordHash), true);

    const missing = await settingsPost(
      ipRequest("http://localhost/api/admin/settings", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({ title: "", subtitle: "", logoUrl: "", currency: "USDT", decimals: 2 }),
      }),
    );
    assert.equal(missing.status, 403);
    assert.equal(((await missing.json()) as { error?: string }).error, "请输入操作密码");

    const wrong = await settingsPost(
      ipRequest("http://localhost/api/admin/settings", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie, { "x-operation-password": "bad-password" }),
        body: JSON.stringify({ title: "", subtitle: "", logoUrl: "", currency: "USDT", decimals: 2 }),
      }),
    );
    assert.equal(wrong.status, 403);
    assert.equal(((await wrong.json()) as { error?: string }).error, "操作密码错误");

    const ok = await settingsPost(
      ipRequest("http://localhost/api/admin/settings", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie, { "x-operation-password": "operate-1" }),
        body: JSON.stringify({ title: "", subtitle: "", logoUrl: "", currency: "USDT", decimals: 2 }),
      }),
    );
    assert.equal(ok.status, 200);

    const readOk = await stateGet(
      ipRequest("http://localhost/api/admin/state", ip, { headers: { cookie, "cf-connecting-ip": ip } }),
    );
    assert.equal(readOk.status, 200);

    const changed = await opPasswordPost(
      ipRequest("http://localhost/api/admin/security/operation-password", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({
          currentOperationPassword: "operate-1",
          nextOperationPassword: "operate-2",
        }),
      }),
    );
    assert.equal(changed.status, 200);
    const changedRecord = await loadAdminSecurity();
    assert.equal(verifyOperationPassword("operate-2", changedRecord.operationPasswordHash), true);
    assert.equal(verifyOperationPassword("operate-1", changedRecord.operationPasswordHash), false);

    const staleHeader = await settingsPost(
      ipRequest("http://localhost/api/admin/settings", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie, { "x-operation-password": "operate-1" }),
        body: JSON.stringify({ title: "", subtitle: "", logoUrl: "", currency: "USDT", decimals: 2 }),
      }),
    );
    assert.equal(staleHeader.status, 403);
    assert.equal(((await staleHeader.json()) as { error?: string }).error, "操作密码错误");

    const nextHeader = await settingsPost(
      ipRequest("http://localhost/api/admin/settings", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie, { "x-operation-password": "operate-2" }),
        body: JSON.stringify({ title: "", subtitle: "", logoUrl: "", currency: "USDT", decimals: 2 }),
      }),
    );
    assert.equal(nextHeader.status, 200);

    const wrongCurrent = await opPasswordPost(
      ipRequest("http://localhost/api/admin/security/operation-password", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({
          currentOperationPassword: "operate-1",
          nextOperationPassword: "operate-3",
        }),
      }),
    );
    assert.equal(wrongCurrent.status, 403);
    assert.equal(((await wrongCurrent.json()) as { error?: string }).error, OPERATION_PASSWORD_CURRENT_WRONG_MESSAGE);

    const disabled = await opPasswordPost(
      ipRequest("http://localhost/api/admin/security/operation-password", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({ currentOperationPassword: "operate-2", disable: true }),
      }),
    );
    assert.equal(disabled.status, 200);
    const disabledRecord = await loadAdminSecurity();
    assert.equal(disabledRecord.operationPasswordHash, "");

    const afterDisable = await settingsPost(
      ipRequest("http://localhost/api/admin/settings", ip, {
        method: "POST",
        headers: writeHeaders(ip, cookie),
        body: JSON.stringify({ title: "", subtitle: "", logoUrl: "", currency: "USDT", decimals: 2 }),
      }),
    );
    assert.equal(afterDisable.status, 200);
  });
});
