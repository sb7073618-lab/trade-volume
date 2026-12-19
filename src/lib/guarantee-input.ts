import { HttpError, validateLogoUrl } from "@/lib/validators";

export const GUARANTEE_QUERY_INVALID = "请输入有效的平台网址";
export const GUARANTEE_NOT_FOUND = "该网址未在本平台担保名单中，请谨慎核实";
export const GUARANTEE_DEFAULT_SUBTITLE = "首创担保与理赔一体化服务！";
export const GUARANTEE_DEFAULT_NOTICE = "使用前请先验证网址是否加入担保，确认无误后再进行操作。";
export const GUARANTEE_DEFAULT_STATUS = "担保中";

const DOMAIN_PATTERN =
  /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)+$/;
const MAX_DOMAINS = 20;

export type GuaranteePlatformInput = {
  merchantName: string;
  logoUrl: string;
  domains: string[];
  guaranteeLevel: string;
  depositAmount: string;
  depositNote: string;
  verifiedNotice: string;
  effectiveTime: string;
  statusLabel: string;
  intro: string;
  guaranteeContent: string;
  guaranteeRules: string;
  enabled: boolean;
};

export type GuaranteeCopyInput = {
  subtitle: string;
  notice: string;
};

function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return Number.NaN;
}

function cleanLine(value: unknown, max: number, label: string, allowEmpty: boolean): string {
  if (value === undefined || value === null) {
    if (allowEmpty) return "";
    throw new HttpError(400, `请填写${label}`);
  }
  if (typeof value !== "string") throw new HttpError(400, `${label}格式无效`);
  const text = value.replace(/\s+/g, " ").trim();
  if (!allowEmpty && text === "") throw new HttpError(400, `请填写${label}`);
  if (text.length > max) throw new HttpError(400, `${label}过长`);
  if (/[\u0000-\u001f]/.test(text)) throw new HttpError(400, `${label}包含无效字符`);
  return text;
}

function cleanMultiline(value: unknown, max: number, label: string): string {
  if (value === undefined || value === null || value === "") return "";
  if (typeof value !== "string") throw new HttpError(400, `${label}格式无效`);
  const text = value.replace(/\r\n/g, "\n").replace(/\r/g, "\n").trim();
  if (text.length > max) throw new HttpError(400, `${label}过长`);
  if (/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/.test(text)) throw new HttpError(400, `${label}包含无效字符`);
  return text;
}

export function normalizeDomain(raw: unknown): string {
  if (typeof raw !== "string") throw new HttpError(400, GUARANTEE_QUERY_INVALID);
  let value = raw.trim();
  if (value === "") throw new HttpError(400, GUARANTEE_QUERY_INVALID);
  if (value.length > 500) throw new HttpError(400, GUARANTEE_QUERY_INVALID);
  if (/[\u0000-\u001f]/.test(value)) throw new HttpError(400, GUARANTEE_QUERY_INVALID);
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) value = `https://${value}`;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, GUARANTEE_QUERY_INVALID);
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    throw new HttpError(400, GUARANTEE_QUERY_INVALID);
  }
  let host = url.hostname.trim().toLowerCase();
  if (host.endsWith(".")) host = host.slice(0, -1);
  if (host.startsWith("www.")) host = host.slice(4);
  if (!DOMAIN_PATTERN.test(host) || host.length > 253) {
    throw new HttpError(400, GUARANTEE_QUERY_INVALID);
  }
  return host;
}

export function parseDomainList(input: unknown): string[] {
  const parts: string[] = [];
  if (typeof input === "string") {
    parts.push(
      ...input
        .split(/[\n,，;；]+/)
        .map((item) => item.trim())
        .filter(Boolean),
    );
  } else if (Array.isArray(input)) {
    for (const item of input) {
      if (typeof item !== "string") throw new HttpError(400, "担保网址格式无效");
      const text = item.trim();
      if (text) parts.push(text);
    }
  } else {
    throw new HttpError(400, "请填写担保网址");
  }
  if (parts.length === 0) throw new HttpError(400, "请填写担保网址");
  if (parts.length > MAX_DOMAINS) throw new HttpError(400, `每个商家最多配置 ${MAX_DOMAINS} 个担保网址`);
  const unique: string[] = [];
  for (const part of parts) {
    let domain: string;
    try {
      domain = normalizeDomain(part);
    } catch {
      throw new HttpError(400, "存在无效的担保网址");
    }
    if (!unique.includes(domain)) unique.push(domain);
  }
  return unique;
}

export function validateGuaranteeId(input: unknown): number {
  const id = asNumber(input);
  if (!Number.isInteger(id) || id <= 0) throw new HttpError(400, "担保编号无效");
  return id;
}

export function validateGuaranteePlatform(input: unknown): GuaranteePlatformInput {
  if (!input || typeof input !== "object") throw new HttpError(400, "请求格式无效");
  const body = input as Record<string, unknown>;
  const enabled = body.enabled === undefined ? true : body.enabled;
  if (typeof enabled !== "boolean") throw new HttpError(400, "启用状态无效");
  const statusLabel = cleanLine(
    body.statusLabel === undefined || body.statusLabel === "" ? GUARANTEE_DEFAULT_STATUS : body.statusLabel,
    20,
    "担保状态",
    false,
  );
  const logoRaw = body.logoUrl === undefined || body.logoUrl === null ? "" : body.logoUrl;
  return {
    merchantName: cleanLine(body.merchantName, 80, "所属商家", false),
    logoUrl: validateLogoUrl(logoRaw),
    domains: parseDomainList(body.domains),
    guaranteeLevel: cleanLine(body.guaranteeLevel ?? "", 40, "担保等级", true),
    depositAmount: cleanLine(body.depositAmount ?? "", 80, "已缴保证金", true),
    depositNote: cleanLine(body.depositNote ?? "", 80, "保证金备注", true),
    verifiedNotice: cleanLine(body.verifiedNotice ?? "", 200, "验证成功提示语", true),
    effectiveTime: cleanLine(body.effectiveTime ?? "", 40, "生效时间", true),
    statusLabel,
    intro: cleanMultiline(body.intro, 4000, "商家简介"),
    guaranteeContent: cleanMultiline(body.guaranteeContent, 4000, "担保内容"),
    guaranteeRules: cleanMultiline(body.guaranteeRules, 4000, "担保规则"),
    enabled,
  };
}

export function validateGuaranteeCopy(input: unknown): GuaranteeCopyInput {
  if (!input || typeof input !== "object") throw new HttpError(400, "请求格式无效");
  const body = input as Record<string, unknown>;
  return {
    subtitle: cleanLine(body.subtitle ?? "", 80, "担保验证副标题", true),
    notice: cleanLine(body.notice ?? "", 200, "担保验证提示", true),
  };
}

export function defaultVerifiedNotice(level: string): string {
  if (level) return `以上网址已加入本平台担保，享受【${level}】，可放心使用！`;
  return "以上网址已加入本平台担保，可放心使用！";
}
