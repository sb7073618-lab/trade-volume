import { isIP } from "node:net";

export const FALLBACK_CLIENT_KEY = "unknown";

const MAX_IP_LENGTH = 45;

export function extractClientIp(req: Request): string {
  const cloudflare = normalizeIp(req.headers.get("cf-connecting-ip"));
  if (cloudflare) return cloudflare;

  const forwarded = req.headers.get("x-forwarded-for") ?? "";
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

  if (value.length > MAX_IP_LENGTH) return "";
  const version = isIP(value);
  if (version === 4 || version === 6) return value.toLowerCase();
  return "";
}
