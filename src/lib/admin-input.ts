import { isTronAddress } from "@/lib/tron";
import type { AddressMode } from "@/lib/types";
import { HttpError } from "@/lib/validators";

export function validateMode(input: unknown): AddressMode {
  if (input === "both" || input === "inflow" || input === "outflow") return input;
  throw new HttpError(400, "统计方式无效");
}

export function validateNote(input: unknown): string {
  if (input === undefined || input === null || input === "") return "";
  if (typeof input !== "string") throw new HttpError(400, "备注格式无效");
  const text = input.replace(/\s+/g, " ").trim();
  if (text.length > 40) throw new HttpError(400, "备注过长");
  if (/[\u0000-\u001f]/.test(text)) throw new HttpError(400, "备注包含无效字符");
  return text;
}

export function validateAddressList(input: unknown): string[] {
  if (typeof input !== "string") throw new HttpError(400, "地址格式无效");
  const parts = input
    .split(/[\s,，;；]+/)
    .map((item) => item.trim())
    .filter(Boolean);
  if (parts.length === 0) throw new HttpError(400, "请填写 TRON 地址");
  if (parts.length > 40) throw new HttpError(400, "一次最多添加 40 个地址");
  const unique: string[] = [];
  for (const part of parts) {
    if (!isTronAddress(part)) throw new HttpError(400, "存在无效的 TRON 地址");
    if (!unique.includes(part)) unique.push(part);
  }
  return unique;
}

export function validateAddress(input: unknown): string {
  if (typeof input !== "string" || !isTronAddress(input.trim())) throw new HttpError(400, "TRON 地址无效");
  return input.trim();
}

export function validateId(input: unknown): number {
  const id = typeof input === "number" ? input : typeof input === "string" && input.trim() !== "" ? Number(input) : Number.NaN;
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "地址编号无效");
  return id;
}

export function validateApiKey(input: unknown): string {
  if (typeof input !== "string") throw new HttpError(400, "API Key 格式无效");
  const value = input.trim();
  if (value === "") return "";
  if (value.length > 128 || !/^[A-Za-z0-9._-]+$/.test(value)) throw new HttpError(400, "API Key 格式无效");
  return value;
}

export function validateExcludeInternal(input: unknown): boolean {
  if (typeof input !== "boolean") throw new HttpError(400, "内部互转选项无效");
  return input;
}
