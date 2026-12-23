import assert from "node:assert/strict";
import { describe, it } from "node:test";
import nextConfig from "../next.config";
import { passwordMatches, requestIsSecure, sessionCookie, writeAllowed } from "../src/lib/auth";
import { jsonError, readBody } from "../src/lib/http";
import { adminPrivacyHeaders, contentSecurityPolicy, securityHeaderEntries } from "../src/lib/security-headers";
import { HttpError } from "../src/lib/validators";

describe("安全响应头", () => {
  it("生产环境包含约定的安全头，开发环境不强制 HSTS", () => {
    const production = Object.fromEntries(securityHeaderEntries(true).map((item) => [item.key, item.value]));
    assert.equal(production["X-Frame-Options"], "DENY");
    assert.equal(production["X-Content-Type-Options"], "nosniff");
    assert.equal(production["Referrer-Policy"], "strict-origin-when-cross-origin");
    assert.equal(production["Permissions-Policy"], "camera=(), microphone=(), geolocation=()");
    assert.equal(production["Strict-Transport-Security"], "max-age=31536000; includeSubDomains");
    const csp = production["Content-Security-Policy"] ?? "";
    assert.match(csp, /img-src 'self' data: https: http:/);
    assert.match(csp, /style-src 'self' 'unsafe-inline' https:\/\/fonts.googleapis.com/);
    assert.match(csp, /font-src 'self' https:\/\/fonts.gstatic.com/);
    assert.match(csp, /frame-ancestors 'none'/);
    assert.equal(contentSecurityPolicy(true).includes("unsafe-eval"), false);

    const development = Object.fromEntries(securityHeaderEntries(false).map((item) => [item.key, item.value]));
    assert.equal(development["Strict-Transport-Security"], undefined);
  });

  it("Next 配置关闭 X-Powered-By，并为后台加上 no-store 与 noindex", async () => {
    assert.equal(nextConfig.poweredByHeader, false);
    const headers = await nextConfig.headers?.();
    assert.ok(headers);
    const admin = headers.find((item) => item.source === "/admin");
    const adminApi = headers.find((item) => item.source === "/api/admin/:path*");
    const privacy = Object.fromEntries(adminPrivacyHeaders().map((item) => [item.key, item.value]));
    assert.equal(privacy["Cache-Control"], "no-store");
    assert.equal(privacy["X-Robots-Tag"], "noindex, nofollow");
    assert.deepEqual(
      admin?.headers.map((item) => item.key).sort(),
      ["Cache-Control", "X-Robots-Tag"],
    );
    assert.deepEqual(
      adminApi?.headers.map((item) => item.key).sort(),
      ["Cache-Control", "X-Robots-Tag"],
    );
  });
});

describe("请求防护", () => {
  it("同源写请求可通过，跨站或伪造 Origin 会被拒绝", () => {
    const allowed = writeAllowed(
      new Request("http://localhost/api/admin/login", {
        method: "POST",
        headers: { origin: "http://localhost", "sec-fetch-site": "same-origin" },
      }),
    );
    assert.equal(allowed, true);

    const proxied = writeAllowed(
      new Request("http://localhost/api/admin/login", {
        method: "POST",
        headers: {
          origin: "https://dzb66.vip",
          host: "localhost",
          "x-forwarded-host": "dzb66.vip",
          "sec-fetch-site": "same-origin",
        },
      }),
    );
    assert.equal(proxied, true);

    const crossSite = writeAllowed(
      new Request("http://localhost/api/admin/login", {
        method: "POST",
        headers: { origin: "https://evil.example", "sec-fetch-site": "cross-site" },
      }),
    );
    assert.equal(crossSite, false);

    const forged = writeAllowed(
      new Request("http://localhost/api/admin/login", {
        method: "POST",
        headers: { origin: "https://evil.example", "sec-fetch-site": "same-origin" },
      }),
    );
    assert.equal(forged, false);
  });

  it("会话 Cookie 带 HttpOnly 与 SameSite，HTTPS 请求会加上 Secure", () => {
    const plain = sessionCookie("token", false);
    assert.match(plain, /HttpOnly/);
    assert.match(plain, /SameSite=Lax/);
    assert.equal(plain.includes("Secure"), false);
    const secure = sessionCookie("token", true);
    assert.match(secure, /Secure/);
    assert.equal(
      requestIsSecure(
        new Request("http://localhost/api/admin/login", { headers: { "x-forwarded-proto": "https" } }),
      ),
      true,
    );
  });

  it("密码比较拒绝错误值，错误响应不泄露内部细节", async () => {
    assert.equal(passwordMatches("secret", "secret"), true);
    assert.equal(passwordMatches("secret", "other"), false);
    assert.equal(passwordMatches("x".repeat(500), "secret"), false);
    const hidden = jsonError(new Error("relation tron_addresses failed: TLUULRDEkQXcM4LLutbuoBUfkNVUKZSWua"));
    assert.equal(hidden.status, 500);
    const body = (await hidden.json()) as { error?: string };
    assert.equal(body.error, "服务暂时不可用");
    assert.equal(JSON.stringify(body).includes("tron_addresses"), false);
  });

  it("JSON 请求体超过上限时返回 413", async () => {
    const huge = "a".repeat(200);
    await assert.rejects(
      () =>
        readBody(
          new Request("http://localhost/api/admin/login", {
            method: "POST",
            headers: { "content-type": "application/json", "content-length": "200" },
            body: JSON.stringify({ password: huge }),
          }),
          32,
        ),
      (error: unknown) => error instanceof HttpError && error.status === 413,
    );
  });
});
