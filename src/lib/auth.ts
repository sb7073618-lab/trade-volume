import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { sql } from "@/lib/db";

const COOKIE = "lv_session";
const SESSION_MS = 12 * 60 * 60 * 1000;
const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 8;

export function adminPassword(): string {
  const name = "ADMIN_PASSWORD";
  return (process.env[name] ?? "").trim();
}

export function passwordConfigured(): boolean {
  return adminPassword() !== "";
}

export function passwordMatches(input: string, expected: string): boolean {
  const left = Buffer.from(input);
  const right = Buffer.from(expected);
  const length = Math.max(left.length, right.length, 1);
  const a = Buffer.alloc(length);
  const b = Buffer.alloc(length);
  left.copy(a);
  right.copy(b);
  return timingSafeEqual(a, b) && left.length === right.length && left.length > 0;
}

export function readCookie(header: string | null, name = COOKIE): string {
  if (!header) return "";
  for (const part of header.split(";")) {
    const [key, ...rest] = part.trim().split("=");
    if (key === name) return decodeURIComponent(rest.join("="));
  }
  return "";
}

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function clientKey(req: Request): string {
  const forwarded = req.headers.get("x-forwarded-for") ?? "";
  const parts = forwarded.split(",").map((part) => part.trim()).filter(Boolean);
  const ip = parts.length > 0 ? parts[parts.length - 1] : "local";
  return createHash("sha256").update(ip).digest("hex");
}

export function writeAllowed(req: Request): boolean {
  const site = req.headers.get("sec-fetch-site");
  if (site) return site === "same-origin" || site === "none";
  const origin = req.headers.get("origin");
  return Boolean(origin) && origin !== "null";
}

function timeMs(value: unknown): number {
  if (value instanceof Date) return value.getTime();
  const parsed = new Date(String(value)).getTime();
  return Number.isFinite(parsed) ? parsed : 0;
}

export async function tooManyAttempts(key: string): Promise<boolean> {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  const rows = await sql<{ count: unknown }>(
    "select count(*)::int as count from login_attempts where ip_hash = $1 and created_at >= $2",
    [key, since],
  );
  return Number(rows[0]?.count ?? 0) >= MAX_FAILURES;
}

export async function recordFailure(key: string): Promise<void> {
  await sql("insert into login_attempts (ip_hash) values ($1)", [key]);
  await sql("delete from login_attempts where created_at < now() - interval '1 day'");
}

export async function createSession(): Promise<{ token: string; expiresAt: string }> {
  const token = randomBytes(32).toString("base64url");
  const expires = new Date(Date.now() + SESSION_MS);
  await sql("delete from admin_sessions where expires_at < now()");
  await sql("insert into admin_sessions (token_hash, expires_at) values ($1, $2)", [
    hashToken(token),
    expires.toISOString(),
  ]);
  return { token, expiresAt: expires.toISOString() };
}

export function sessionCookie(token: string, secure: boolean): string {
  const parts = [
    `${COOKIE}=${token}`,
    "HttpOnly",
    "Path=/",
    "SameSite=Lax",
    `Max-Age=${Math.floor(SESSION_MS / 1000)}`,
  ];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function clearCookie(secure: boolean): string {
  const parts = [`${COOKIE}=`, "HttpOnly", "Path=/", "SameSite=Lax", "Max-Age=0"];
  if (secure) parts.push("Secure");
  return parts.join("; ");
}

export function requestIsSecure(req: Request): boolean {
  const forwarded = req.headers.get("x-forwarded-proto");
  if (forwarded) return forwarded.split(",")[0]?.trim() === "https";
  return new URL(req.url).protocol === "https:";
}

export async function sessionValid(token: string): Promise<boolean> {
  if (!token) return false;
  const rows = await sql<{ expires_at: unknown }>(
    "select expires_at from admin_sessions where token_hash = $1",
    [hashToken(token)],
  );
  return rows.length > 0 && timeMs(rows[0]?.expires_at) > Date.now();
}

export async function destroySession(token: string): Promise<void> {
  if (!token) return;
  await sql("delete from admin_sessions where token_hash = $1", [hashToken(token)]);
}
