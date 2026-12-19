import { isIP } from "node:net";

export const FALLBACK_CLIENT_KEY = "unknown";

const MAX_IP_LENGTH = 45;

export type HeaderReader = { get(name: string): string | null };

export function extractClientIp(req: Request): string {
  return extractClientIpFromHeaders(req.headers);
}

export function extractClientIpFromHeaders(headers: HeaderReader): string {
  const cloudflare = normalizeIp(headers.get("cf-connecting-ip"));
  if (cloudflare) return cloudflare;

  const forwarded = headers.get("x-forwarded-for") ?? "";
  for (const part of forwarded.split(",")) {
    const ip = normalizeIp(part);
    if (ip) return ip;
  }

  return FALLBACK_CLIENT_KEY;
}

export function normalizeIp(raw: string | null | undefined): string {
  if (!raw) return "";
  let value = raw.trim();
  if (value === "" || value.length > 64) return "";

  if (value.startsWith("[")) {
    const end = value.indexOf("]");
    if (end <= 1) return "";
    value = value.slice(1, end);
  } else if (value.includes(".") && value.includes(":")) {
    const colon = value.lastIndexOf(":");
    const host = value.slice(0, colon);
    const port = value.slice(colon + 1);
    if (isIP(host) === 4 && /^\d{1,5}$/.test(port)) value = host;
  }

  const mapped = ipv4FromMappedIpv6(value);
  if (mapped) return mapped;

  if (value.length > MAX_IP_LENGTH) return "";
  const version = isIP(value);
  if (version === 4 || version === 6) return value.toLowerCase();
  return "";
}

function ipv4FromMappedIpv6(value: string): string {
  const lower = value.toLowerCase();
  const dotted = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(lower);
  if (dotted?.[1] && isIP(dotted[1]) === 4) return dotted[1];
  const hex = /^::ffff:([0-9a-f]{1,4}):([0-9a-f]{1,4})$/.exec(lower);
  if (!hex?.[1] || !hex[2]) return "";
  const high = Number.parseInt(hex[1], 16);
  const low = Number.parseInt(hex[2], 16);
  if (!Number.isFinite(high) || !Number.isFinite(low)) return "";
  return `${(high >> 8) & 255}.${high & 255}.${(low >> 8) & 255}.${low & 255}`;
}
