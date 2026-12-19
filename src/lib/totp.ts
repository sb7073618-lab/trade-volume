import { createHmac, randomBytes, timingSafeEqual } from "node:crypto";

export const TOTP_DIGITS = 6;
export const TOTP_PERIOD_SEC = 30;
export const TOTP_WINDOW = 1;
export const TOTP_SECRET_BYTES = 20;
export const TOTP_ISSUER = "大资本管理后台";
export const TOTP_ACCOUNT = "admin";

const BASE32_ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";

export function generateTotpSecret(): string {
  return base32Encode(randomBytes(TOTP_SECRET_BYTES));
}

export function base32Encode(bytes: Buffer): string {
  let bits = 0;
  let value = 0;
  let output = "";
  for (const byte of bytes) {
    value = (value << 8) | byte;
    bits += 8;
    while (bits >= 5) {
      output += BASE32_ALPHABET[(value >>> (bits - 5)) & 31];
      bits -= 5;
    }
  }
  if (bits > 0) output += BASE32_ALPHABET[(value << (5 - bits)) & 31];
  return output;
}

export function base32Decode(input: string): Buffer {
  const cleaned = input.toUpperCase().replace(/=+$/g, "").replace(/[\s-]+/g, "");
  if (cleaned === "" || /[^A-Z2-7]/.test(cleaned)) {
    throw new Error("invalid base32");
  }
  let bits = 0;
  let value = 0;
  const bytes: number[] = [];
  for (const char of cleaned) {
    const index = BASE32_ALPHABET.indexOf(char);
    value = (value << 5) | index;
    bits += 5;
    if (bits >= 8) {
      bytes.push((value >>> (bits - 8)) & 255);
      bits -= 8;
    }
  }
  return Buffer.from(bytes);
}

export function hotp(secret: Buffer, counter: number | bigint, digits = TOTP_DIGITS): string {
  const buf = Buffer.alloc(8);
  buf.writeBigUInt64BE(BigInt(counter));
  const hmac = createHmac("sha1", secret).update(buf).digest();
  const offset = hmac[hmac.length - 1]! & 0x0f;
  const binary =
    ((hmac[offset]! & 0x7f) << 24) |
    ((hmac[offset + 1]! & 0xff) << 16) |
    ((hmac[offset + 2]! & 0xff) << 8) |
    (hmac[offset + 3]! & 0xff);
  const modulo = 10 ** digits;
  return String(binary % modulo).padStart(digits, "0");
}

export function totpCode(secretBase32: string, nowMs = Date.now(), digits = TOTP_DIGITS): string {
  const secret = base32Decode(secretBase32);
  const counter = Math.floor(nowMs / 1000 / TOTP_PERIOD_SEC);
  return hotp(secret, counter, digits);
}

export function totpCodeFromRawSecret(secret: Buffer, nowMs = Date.now(), digits = TOTP_DIGITS): string {
  const counter = Math.floor(nowMs / 1000 / TOTP_PERIOD_SEC);
  return hotp(secret, counter, digits);
}

export function normalizeTotpCode(input: unknown): string {
  if (typeof input !== "string" && typeof input !== "number") return "";
  return String(input).replace(/\s+/g, "").trim();
}

export function verifyTotp(secretBase32: string, code: unknown, nowMs = Date.now()): boolean {
  const normalized = normalizeTotpCode(code);
  if (!/^\d{6}$/.test(normalized) || !secretBase32) return false;
  let secret: Buffer;
  try {
    secret = base32Decode(secretBase32);
  } catch {
    return false;
  }
  if (secret.length === 0) return false;
  const counter = Math.floor(nowMs / 1000 / TOTP_PERIOD_SEC);
  const expected = Buffer.from(normalized);
  let matched = false;
  for (let drift = -TOTP_WINDOW; drift <= TOTP_WINDOW; drift += 1) {
    const candidate = Buffer.from(hotp(secret, counter + drift));
    if (candidate.length === expected.length && timingSafeEqual(candidate, expected)) {
      matched = true;
    }
  }
  return matched;
}

export function totpOtpauthUrl(secretBase32: string): string {
  const label = `${TOTP_ISSUER}:${TOTP_ACCOUNT}`;
  const params = new URLSearchParams({
    secret: secretBase32,
    issuer: TOTP_ISSUER,
    algorithm: "SHA1",
    digits: String(TOTP_DIGITS),
    period: String(TOTP_PERIOD_SEC),
  });
  return `otpauth://totp/${encodeURIComponent(label)}?${params.toString()}`;
}
