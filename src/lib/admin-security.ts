import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import {
  ADMIN_IP_DENIED_MESSAGE,
  envIpWhitelist,
  ipAllowedByList,
  parseWhitelist,
  securityResetEnabled,
} from "@/lib/admin-ip";
import { extractClientIp, FALLBACK_CLIENT_KEY } from "@/lib/client-ip";
import { sql } from "@/lib/db";
import { generateTotpSecret, totpOtpauthUrl, verifyTotp } from "@/lib/totp";
import { HttpError } from "@/lib/validators";

export const OPERATION_PASSWORD_HEADER = "x-operation-password";
export const OPERATION_PASSWORD_MIN = 6;
export const OPERATION_PASSWORD_MAX = 200;
export const OPERATION_PASSWORD_REQUIRED_MESSAGE = "请输入操作密码";
export const OPERATION_PASSWORD_WRONG_MESSAGE = "操作密码错误";
export const OPERATION_PASSWORD_CURRENT_WRONG_MESSAGE = "当前操作密码错误";

const SCRYPT_KEYLEN = 32;
const OP_WINDOW_MS = 15 * 60 * 1000;
const OP_MAX_FAILURES = 8;

export type AdminSecurityRecord = {
  ipWhitelistEnabled: boolean;
  ipWhitelist: string[];
  totpEnabled: boolean;
  totpSecret: string;
  totpPendingSecret: string;
  operationPasswordHash: string;
};

export type AdminSecurityPublic = {
  currentIp: string;
  ipWhitelistEnabled: boolean;
  ipWhitelist: string[];
  ipWhitelistFromEnv: boolean;
  securityResetActive: boolean;
  totpEnabled: boolean;
  totpPending: boolean;
  operationPasswordEnabled: boolean;
};

type SecurityRow = {
  ip_whitelist_enabled: unknown;
  ip_whitelist: unknown;
  totp_enabled: unknown;
  totp_secret: unknown;
  totp_pending_secret: unknown;
  operation_password_hash: unknown;
};

function asBoolean(value: unknown): boolean {
  return value === true || value === "t" || value === "true";
}

function asText(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function asStringList(value: unknown): string[] {
  if (Array.isArray(value)) return value.filter((item): item is string => typeof item === "string");
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value) as unknown;
      return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === "string") : [];
    } catch {
      return [];
    }
  }
  return [];
}

async function ensureSecurityRow(): Promise<void> {
  await sql(
    `insert into admin_security (id, ip_whitelist_enabled, ip_whitelist, totp_enabled, totp_secret, totp_pending_secret, operation_password_hash)
     values (1, false, '[]'::jsonb, false, '', '', '')
     on conflict (id) do nothing`,
  );
}

export async function loadAdminSecurity(): Promise<AdminSecurityRecord> {
  await ensureSecurityRow();
  const rows = await sql<SecurityRow>(
    `select ip_whitelist_enabled, ip_whitelist, totp_enabled, totp_secret, totp_pending_secret, operation_password_hash
     from admin_security where id = 1`,
  );
  const row = rows[0];
  return {
    ipWhitelistEnabled: asBoolean(row?.ip_whitelist_enabled),
    ipWhitelist: asStringList(row?.ip_whitelist),
    totpEnabled: asBoolean(row?.totp_enabled),
    totpSecret: asText(row?.totp_secret),
    totpPendingSecret: asText(row?.totp_pending_secret),
    operationPasswordHash: asText(row?.operation_password_hash),
  };
}

export async function resetAdminSecurityDefaults(): Promise<void> {
  await ensureSecurityRow();
  await sql(
    `update admin_security
     set ip_whitelist_enabled = false,
         ip_whitelist = '[]'::jsonb,
         totp_enabled = false,
         totp_secret = '',
         totp_pending_secret = '',
         operation_password_hash = '',
         updated_at = now()
     where id = 1`,
  );
}

export function hashOperationPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, SCRYPT_KEYLEN);
  return `${salt.toString("hex")}:${hash.toString("hex")}`;
}

export function verifyOperationPassword(password: string, stored: string): boolean {
  const [saltHex, hashHex] = stored.split(":");
  if (!saltHex || !hashHex) return false;
  if (!/^[0-9a-f]+$/i.test(saltHex) || !/^[0-9a-f]+$/i.test(hashHex)) return false;
  const salt = Buffer.from(saltHex, "hex");
  const expected = Buffer.from(hashHex, "hex");
  if (salt.length !== 16 || expected.length !== SCRYPT_KEYLEN) return false;
  const actual = scryptSync(password, salt, expected.length);
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export function operationPasswordEnabled(record: AdminSecurityRecord): boolean {
  return record.operationPasswordHash !== "";
}

export async function totpRequiredForLogin(): Promise<boolean> {
  if (securityResetEnabled()) return false;
  const record = await loadAdminSecurity();
  return record.totpEnabled && record.totpSecret !== "";
}

export async function publicAdminSecurity(currentIp: string): Promise<AdminSecurityPublic> {
  const record = await loadAdminSecurity();
  const envList = envIpWhitelist();
  return {
    currentIp: currentIp === FALLBACK_CLIENT_KEY ? "" : currentIp,
    ipWhitelistEnabled: envList ? envList.length > 0 : record.ipWhitelistEnabled,
    ipWhitelist: envList ?? record.ipWhitelist,
    ipWhitelistFromEnv: envList !== null,
    securityResetActive: securityResetEnabled(),
    totpEnabled: record.totpEnabled && record.totpSecret !== "",
    totpPending: record.totpPendingSecret !== "",
    operationPasswordEnabled: operationPasswordEnabled(record),
  };
}

export async function adminIpAllowed(ip: string): Promise<boolean> {
  if (securityResetEnabled()) return true;
  const envList = envIpWhitelist();
  if (envList) {
    if (envList.length === 0) return false;
    return ipAllowedByList(ip, envList);
  }
  const record = await loadAdminSecurity();
  if (!record.ipWhitelistEnabled || record.ipWhitelist.length === 0) return true;
  return ipAllowedByList(ip, record.ipWhitelist);
}

export async function assertAdminIp(req: Request): Promise<void> {
  if (await adminIpAllowed(extractClientIp(req))) return;
  throw new HttpError(403, ADMIN_IP_DENIED_MESSAGE);
}

export async function assertAdminIpValue(ip: string): Promise<void> {
  if (await adminIpAllowed(ip)) return;
  throw new HttpError(403, ADMIN_IP_DENIED_MESSAGE);
}

function operationAttemptKey(req: Request): string {
  return `op:${extractClientIp(req)}`;
}

async function tooManyOperationAttempts(key: string): Promise<boolean> {
  const since = new Date(Date.now() - OP_WINDOW_MS).toISOString();
  const rows = await sql<{ count: unknown }>(
    "select count(*)::int as count from login_attempts where ip_hash = $1 and created_at >= $2",
    [key, since],
  );
  return Number(rows[0]?.count ?? 0) >= OP_MAX_FAILURES;
}

async function recordOperationFailure(key: string): Promise<void> {
  await sql("insert into login_attempts (ip_hash) values ($1)", [key]);
  await sql("delete from login_attempts where created_at < now() - interval '1 day'");
}

async function clearOperationFailures(key: string): Promise<void> {
  await sql("delete from login_attempts where ip_hash = $1", [key]);
}

export async function requireOperationPassword(req: Request): Promise<void> {
  if (securityResetEnabled()) return;
  const record = await loadAdminSecurity();
  if (!operationPasswordEnabled(record)) return;
  const key = operationAttemptKey(req);
  if (await tooManyOperationAttempts(key)) {
    throw new HttpError(429, "尝试过于频繁，请稍后再试", Math.ceil(OP_WINDOW_MS / 1000));
  }
  const provided = req.headers.get(OPERATION_PASSWORD_HEADER) ?? "";
  if (provided === "") throw new HttpError(403, OPERATION_PASSWORD_REQUIRED_MESSAGE);
  if (!verifyOperationPassword(provided, record.operationPasswordHash)) {
    await recordOperationFailure(key);
    throw new HttpError(403, OPERATION_PASSWORD_WRONG_MESSAGE);
  }
  await clearOperationFailures(key);
}

export function validateOperationPassword(input: unknown, label = "操作密码"): string {
  if (typeof input !== "string") throw new HttpError(400, `${label}格式无效`);
  if (input.length < OPERATION_PASSWORD_MIN) throw new HttpError(400, `${label}至少 ${OPERATION_PASSWORD_MIN} 位`);
  if (input.length > OPERATION_PASSWORD_MAX) throw new HttpError(400, `${label}过长`);
  return input;
}

export async function saveIpWhitelist(
  req: Request,
  input: { enabled?: unknown; whitelist?: unknown },
): Promise<AdminSecurityPublic> {
  if (typeof input.enabled !== "boolean") throw new HttpError(400, "白名单开关无效");
  let entries: string[];
  try {
    entries = parseWhitelist(input.whitelist ?? []);
  } catch (error) {
    if (error instanceof Error && error.message === "too-many") {
      throw new HttpError(400, `白名单最多 ${40} 条`);
    }
    throw new HttpError(400, "白名单包含无效的 IP 或网段");
  }
  const currentIp = extractClientIp(req);
  if (input.enabled) {
    if (entries.length === 0) throw new HttpError(400, "启用白名单前请至少填写一个 IP");
    if (!ipAllowedByList(currentIp, entries)) {
      throw new HttpError(400, "启用白名单前，请先把当前 IP 加入名单，以免将自己锁在后台之外");
    }
  }
  await ensureSecurityRow();
  await sql(
    `update admin_security
     set ip_whitelist_enabled = $1, ip_whitelist = $2::jsonb, updated_at = now()
     where id = 1`,
    [input.enabled, JSON.stringify(entries)],
  );
  return publicAdminSecurity(currentIp);
}

export async function beginTotpSetup(): Promise<{ secret: string; otpauthUrl: string }> {
  const record = await loadAdminSecurity();
  if (record.totpEnabled && record.totpSecret !== "") {
    throw new HttpError(400, "谷歌验证已启用，请先关闭后再重新绑定");
  }
  const secret = generateTotpSecret();
  await sql(
    `update admin_security set totp_pending_secret = $1, updated_at = now() where id = 1`,
    [secret],
  );
  return { secret, otpauthUrl: totpOtpauthUrl(secret) };
}

export async function enableTotp(code: unknown): Promise<void> {
  const record = await loadAdminSecurity();
  if (record.totpEnabled && record.totpSecret !== "") {
    throw new HttpError(400, "谷歌验证已启用");
  }
  if (!record.totpPendingSecret) throw new HttpError(400, "请先生成谷歌验证二维码");
  if (!verifyTotp(record.totpPendingSecret, code)) throw new HttpError(400, "谷歌验证码错误");
  await sql(
    `update admin_security
     set totp_enabled = true,
         totp_secret = totp_pending_secret,
         totp_pending_secret = '',
         updated_at = now()
     where id = 1`,
  );
}

export async function disableTotp(code: unknown): Promise<void> {
  const record = await loadAdminSecurity();
  if (!record.totpEnabled || record.totpSecret === "") throw new HttpError(400, "谷歌验证尚未启用");
  if (!verifyTotp(record.totpSecret, code)) throw new HttpError(400, "谷歌验证码错误");
  await sql(
    `update admin_security
     set totp_enabled = false, totp_secret = '', totp_pending_secret = '', updated_at = now()
     where id = 1`,
  );
}

export async function verifyLoginTotp(code: unknown): Promise<boolean> {
  if (securityResetEnabled()) return true;
  const record = await loadAdminSecurity();
  if (!record.totpEnabled || record.totpSecret === "") return true;
  return verifyTotp(record.totpSecret, code);
}

export async function saveOperationPassword(input: {
  currentLoginPassword?: unknown;
  currentOperationPassword?: unknown;
  nextOperationPassword?: unknown;
  disable?: unknown;
  loginPasswordMatches: (value: string) => boolean;
}): Promise<void> {
  const record = await loadAdminSecurity();
  const enabled = operationPasswordEnabled(record);
  const disable = input.disable === true;
  if (!enabled) {
    const loginPassword = typeof input.currentLoginPassword === "string" ? input.currentLoginPassword : "";
    if (!input.loginPasswordMatches(loginPassword)) throw new HttpError(401, "当前登录密码错误");
    const next = validateOperationPassword(input.nextOperationPassword);
    await sql(`update admin_security set operation_password_hash = $1, updated_at = now() where id = 1`, [
      hashOperationPassword(next),
    ]);
    return;
  }
  const current = typeof input.currentOperationPassword === "string" ? input.currentOperationPassword : "";
  if (!verifyOperationPassword(current, record.operationPasswordHash)) {
    throw new HttpError(403, OPERATION_PASSWORD_CURRENT_WRONG_MESSAGE);
  }
  if (disable) {
    await sql(`update admin_security set operation_password_hash = '', updated_at = now() where id = 1`);
    return;
  }
  const next = validateOperationPassword(input.nextOperationPassword, "新操作密码");
  await sql(`update admin_security set operation_password_hash = $1, updated_at = now() where id = 1`, [
    hashOperationPassword(next),
  ]);
}
