import { isIP } from "node:net";
import { FALLBACK_CLIENT_KEY, normalizeIp } from "@/lib/client-ip";

export const ADMIN_IP_DENIED_MESSAGE = "当前 IP 不在后台允许访问的白名单内";
export const MAX_WHITELIST_ENTRIES = 40;

export function parseWhitelistEntry(raw: string): string | null {
  const value = raw.trim();
  if (value === "" || value.length > 64) return null;
  if (value.includes("/")) {
    const slash = value.indexOf("/");
    const ip = normalizeIp(value.slice(0, slash));
    const prefixRaw = value.slice(slash + 1).trim();
    if (!ip || isIP(ip) !== 4) return null;
    if (!/^\d{1,2}$/.test(prefixRaw)) return null;
    const prefix = Number(prefixRaw);
    if (!Number.isInteger(prefix) || prefix < 0 || prefix > 32) return null;
    return `${ip}/${prefix}`;
  }
  const ip = normalizeIp(value);
  if (!ip || (isIP(ip) !== 4 && isIP(ip) !== 6)) return null;
  return ip;
}

export function parseWhitelist(input: unknown): string[] {
  const parts = Array.isArray(input)
    ? input.flatMap((item) => (typeof item === "string" ? item.split(/[\s,，;；]+/) : []))
    : typeof input === "string"
      ? input.split(/[\s,，;；]+/)
      : [];
  const unique: string[] = [];
  for (const part of parts) {
    const parsed = parseWhitelistEntry(part);
    if (!parsed) {
      if (part.trim() !== "") throw new Error("invalid");
      continue;
    }
    if (!unique.includes(parsed)) unique.push(parsed);
  }
  if (unique.length > MAX_WHITELIST_ENTRIES) throw new Error("too-many");
  return unique;
}

export function ipv4ToInt(ip: string): number | null {
  if (isIP(ip) !== 4) return null;
  return ip.split(".").reduce((acc, octet) => ((acc << 8) + Number(octet)) >>> 0, 0);
}

export function ipMatchesEntry(ip: string, entry: string): boolean {
  const normalized = normalizeIp(ip);
  if (!normalized) return false;
  if (entry.includes("/")) {
    const [network, prefixRaw] = entry.split("/");
    const prefix = Number(prefixRaw);
    const left = ipv4ToInt(normalized);
    const right = ipv4ToInt(network ?? "");
    if (left === null || right === null || !Number.isInteger(prefix)) return false;
    const mask = prefix === 0 ? 0 : (~0 << (32 - prefix)) >>> 0;
    return (left & mask) === (right & mask);
  }
  return normalized === normalizeIp(entry);
}

export function ipAllowedByList(ip: string, entries: string[]): boolean {
  if (!ip || ip === FALLBACK_CLIENT_KEY) return false;
  return entries.some((entry) => ipMatchesEntry(ip, entry));
}

export function envFlagEnabled(name: string): boolean {
  const value = (process.env[name] ?? "").trim().toLowerCase();
  return value === "true" || value === "1" || value === "yes";
}

export function securityResetEnabled(): boolean {
  return envFlagEnabled("ADMIN_SECURITY_RESET");
}

export function envIpWhitelist(): string[] | null {
  const raw = (process.env.ADMIN_IP_WHITELIST ?? "").trim();
  if (raw === "") return null;
  try {
    return parseWhitelist(raw);
  } catch {
    return [];
  }
}
