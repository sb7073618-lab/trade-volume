import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import { GET as adminList, POST as adminCreate } from "../src/app/api/admin/guarantees/route";
import { POST as adminDelete } from "../src/app/api/admin/guarantees/delete/route";
import { POST as adminSettings } from "../src/app/api/admin/guarantees/settings/route";
import { POST as adminUpdate } from "../src/app/api/admin/guarantees/update/route";
import { GET as lookupGet } from "../src/app/api/guarantee-lookup/route";
import { GET as settingsGet } from "../src/app/api/guarantee-settings/route";
import { createSession, sessionCookie } from "../src/lib/auth";
import { sql } from "../src/lib/db";
import {
  createGuaranteePlatform,
  getGuaranteeCopy,
  lookupGuarantee,
  saveGuaranteeCopy,
} from "../src/lib/guarantee";
import {
  GUARANTEE_NOT_FOUND,
  GUARANTEE_QUERY_INVALID,
  normalizeDomain,
  parseDomainList,
  validateGuaranteePlatform,
} from "../src/lib/guarantee-input";
import { resetRateLimitState } from "../src/lib/rate-limit";
import { HttpError } from "../src/lib/validators";

const OTHER_MERCHANT = "另一家未查询商家";

async function resetDb(): Promise<void> {
  await sql("delete from guarantee_platforms");
  await saveGuaranteeCopy({
    subtitle: "首创担保与理赔一体化服务！",
    notice: "使用前请先验证网址是否加入担保，确认无误后再进行操作。",
  });
}

function samplePlatform(overrides: Record<string, unknown> = {}) {
  return validateGuaranteePlatform({
    merchantName: "6G全球",
    logoUrl: "",
    domains: "https://www.6g.com/home\n6g88.com",
    guaranteeLevel: "全方位保障",
    depositAmount: "10,000,000 USDT",
    depositNote: "等值10,000,000美金",
    verifiedNotice: "以上网址已加入本平台担保，享受【全方位保障】，可放心大胆的充值！",
    effectiveTime: "2026/07/04 22:21:32",
    statusLabel: "担保中",
    intro: "商家简介示例",
    guaranteeContent: "担保内容示例",
    guaranteeRules: "担保规则示例",
    enabled: true,
    ...overrides,
  });
}

function assertNoDump(payload: unknown, hidden: string[]): void {
  const text = JSON.stringify(payload);
  for (const value of hidden) {
    assert.equal(text.includes(value), false, `leaked ${value}`);
  }
  if (payload && typeof payload === "object") {
    assert.equal(Object.hasOwn(payload, "platforms"), false);
    assert.equal(Object.hasOwn(payload, "id"), false);
  }
}

function adminRequest(path: string, cookie: string, body?: unknown, method = "POST"): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: {
      "content-type": "application/json",
      origin: "http://localhost",
      "sec-fetch-site": "same-origin",
      cookie,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe("担保网址规范化", () => {
  it("去掉协议、www、路径、端口和大小写后得到同一域名", () => {
    for (const value of [
      "6g.com",
      " 6G.COM ",
      "https://6g.com",
      "http://www.6g.com",
      "https://www.6g.com/home",
      "https://WWW.6G.COM:443/path?x=1#top",
      "www.6g.com/",
    ]) {
      assert.equal(normalizeDomain(value), "6g.com");
    }
  });

  it("拒绝空值、非法协议和残缺域名", () => {
    for (const value of ["", "   ", "not a domain", "javascript:alert(1)", "https://", "localhost", "6g"]) {
      assert.throws(() => normalizeDomain(value), (error: unknown) => {
        assert.equal(error instanceof HttpError, true);
        assert.equal((error as HttpError).status, 400);
        assert.equal((error as HttpError).message, GUARANTEE_QUERY_INVALID);
        return true;
      });
    }
  });

  it("保存时拆分多行或逗号网址并去重", () => {
    assert.deepEqual(parseDomainList("https://www.6g.com/home, 6g88.com\n6G.COM"), ["6g.com", "6g88.com"]);
  });
});

describe("担保验证查询", { concurrency: 1 }, () => {
  before(async () => {
    resetRateLimitState();
    await sql("select 1");
  });

  after(async () => {
    await resetDb();
  });

  it("精确匹配已启用商家，并兼容常见网址写法", async () => {
    await resetDb();
    await createGuaranteePlatform(samplePlatform());
    await createGuaranteePlatform(
      samplePlatform({
        merchantName: OTHER_MERCHANT,
        domains: "other-secret.example",
        intro: "不应出现在另一次查询里",
      }),
    );

    for (const query of ["6g.com", "https://6g.com", "www.6g.com", "https://www.6g.com/home"]) {
      const result = await lookupGuarantee(query);
      assert.equal(result.found, true);
      if (!result.found) return;
      assert.equal(result.matchedDomain, "6g.com");
      assert.equal(result.platform.merchantName, "6G全球");
      assert.deepEqual(result.platform.domains, ["6g.com", "6g88.com"]);
      assertNoDump(result, [OTHER_MERCHANT, "other-secret.example", "不应出现在另一次查询里"]);
    }
  });

  it("未配置、部分匹配和已停用商家都视为未验证", async () => {
    await resetDb();
    const created = await createGuaranteePlatform(samplePlatform());
    const miss = await lookupGuarantee("missing.example");
    assert.deepEqual(miss, { found: false, message: GUARANTEE_NOT_FOUND });
    const partial = await lookupGuarantee("6g.co");
    assert.equal(partial.found, false);

    await sql("update guarantee_platforms set enabled = false where id = $1", [created.id]);
    const disabled = await lookupGuarantee("6g.com");
    assert.deepEqual(disabled, { found: false, message: GUARANTEE_NOT_FOUND });
    assertNoDump(disabled, ["6G全球", "6g88.com"]);
  });

  it("公开接口不接受空查询，未命中不返回名单，命中不泄露其他商家", async () => {
    await resetDb();
    await createGuaranteePlatform(samplePlatform());
    await createGuaranteePlatform(samplePlatform({ merchantName: OTHER_MERCHANT, domains: "hidden.example" }));

    const invalid = await lookupGet(new Request("http://localhost/api/guarantee-lookup?q="));
    assert.equal(invalid.status, 400);

    const listing = await lookupGet(new Request("http://localhost/api/guarantee-lookup"));
    assert.equal(listing.status, 400);
    const listingBody = await listing.json();
    assertNoDump(listingBody, ["6G全球", OTHER_MERCHANT, "hidden.example"]);

    const missing = await lookupGet(new Request("http://localhost/api/guarantee-lookup?q=unknown.example"));
    assert.equal(missing.status, 200);
    const missingBody = await missing.json();
    assert.equal(missingBody.found, false);
    assert.equal(missingBody.message, GUARANTEE_NOT_FOUND);
    assertNoDump(missingBody, ["6G全球", OTHER_MERCHANT, "6g.com", "hidden.example"]);

    const found = await lookupGet(
      new Request("http://localhost/api/guarantee-lookup?q=" + encodeURIComponent("https://www.6g.com/home")),
    );
    assert.equal(found.status, 200);
    const foundBody = await found.json();
    assert.equal(foundBody.found, true);
    assert.equal(foundBody.matchedDomain, "6g.com");
    assert.equal(foundBody.platform.merchantName, "6G全球");
    assertNoDump(foundBody, [OTHER_MERCHANT, "hidden.example"]);

    const copy = await settingsGet(new Request("http://localhost/api/guarantee-settings"));
    assert.equal(copy.status, 200);
    const copyBody = await copy.json();
    assert.equal(typeof copyBody.subtitle, "string");
    assert.equal(typeof copyBody.notice, "string");
    assertNoDump(copyBody, ["6G全球", OTHER_MERCHANT, "6g.com"]);
  });
});

describe("担保验证后台", { concurrency: 1 }, () => {
  const previousPassword = process.env.ADMIN_PASSWORD;

  before(async () => {
    process.env.ADMIN_PASSWORD = "guarantee-admin-pass";
    await sql("select 1");
  });

  after(async () => {
    await resetDb();
    if (previousPassword === undefined) delete process.env.ADMIN_PASSWORD;
    else process.env.ADMIN_PASSWORD = previousPassword;
  });

  it("未登录不能读写担保配置", async () => {
    const list = await adminList(new Request("http://localhost/api/admin/guarantees"));
    assert.equal(list.status, 401);
    const created = await adminCreate(
      new Request("http://localhost/api/admin/guarantees", {
        method: "POST",
        headers: { "content-type": "application/json", "sec-fetch-site": "cross-site", origin: "https://evil.example" },
        body: JSON.stringify({ merchantName: "6G全球", domains: "6g.com" }),
      }),
    );
    assert.equal(created.status, 403);
  });

  it("登录后可以增改停用删除，并校验无效输入", async () => {
    await resetDb();
    const session = await createSession();
    const cookie = sessionCookie(session.token, false).split(";")[0] ?? "";

    const invalid = await adminCreate(adminRequest("/api/admin/guarantees", cookie, { merchantName: "", domains: "6g.com" }));
    assert.equal(invalid.status, 400);

    const badLogo = await adminCreate(
      adminRequest("/api/admin/guarantees", cookie, {
        merchantName: "6G全球",
        domains: "6g.com",
        logoUrl: "javascript:alert(1)",
      }),
    );
    assert.equal(badLogo.status, 400);

    const created = await adminCreate(
      adminRequest("/api/admin/guarantees", cookie, {
        merchantName: "6G全球",
        domains: "https://www.6g.com/\n6g88.com",
        guaranteeLevel: "全方位保障",
        depositAmount: "10,000,000 USDT",
        enabled: true,
      }),
    );
    assert.equal(created.status, 200);
    const createdBody = (await created.json()) as { platforms: { id: number; domains: string[] }[] };
    assert.equal(createdBody.platforms.length, 1);
    assert.deepEqual(createdBody.platforms[0]?.domains, ["6g.com", "6g88.com"]);
    const id = createdBody.platforms[0]?.id ?? 0;

    const duplicate = await adminCreate(
      adminRequest("/api/admin/guarantees", cookie, { merchantName: "重复商家", domains: "6g.com" }),
    );
    assert.equal(duplicate.status, 400);

    const updated = await adminUpdate(
      adminRequest("/api/admin/guarantees/update", cookie, {
        id,
        merchantName: "6G全球",
        domains: "6g.com",
        enabled: false,
        statusLabel: "担保中",
      }),
    );
    assert.equal(updated.status, 200);
    const disabledLookup = await lookupGuarantee("6g.com");
    assert.equal(disabledLookup.found, false);

    const copySaved = await adminSettings(
      adminRequest("/api/admin/guarantees/settings", cookie, { subtitle: "", notice: "请先核验网址" }),
    );
    assert.equal(copySaved.status, 200);
    const copy = await getGuaranteeCopy();
    assert.equal(copy.subtitle, "");
    assert.equal(copy.notice, "请先核验网址");

    const listed = await adminList(adminRequest("/api/admin/guarantees", cookie, undefined, "GET"));
    assert.equal(listed.status, 200);

    const removed = await adminDelete(adminRequest("/api/admin/guarantees/delete", cookie, { id }));
    assert.equal(removed.status, 200);
    const afterDelete = (await removed.json()) as { platforms: unknown[] };
    assert.equal(afterDelete.platforms.length, 0);
  });
});
