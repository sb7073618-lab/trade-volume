import type { DisplaySettings, MetricConfig, MetricKey } from "@/lib/types";

export class HttpError extends Error {
  status: number;

  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

function asNumber(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "string" && value.trim() !== "") return Number(value);
  return Number.NaN;
}

function cleanText(value: unknown, max: number, label: string, allowEmpty: boolean): string {
  if (typeof value !== "string") throw new HttpError(400, `${label}格式无效`);
  const text = value.replace(/\s+/g, " ").trim();
  if (!allowEmpty && text === "") throw new HttpError(400, `请填写${label}`);
  if (text.length > max) throw new HttpError(400, `${label}过长`);
  if (/[\u0000-\u001f]/.test(text)) throw new HttpError(400, `${label}包含无效字符`);
  return text;
}

export function validateLogoUrl(input: unknown): string {
  if (typeof input !== "string") throw new HttpError(400, "图片格式无效");
  const value = input.trim();
  if (value === "") return "";
  if (value.length > 700000) throw new HttpError(413, "图片过大");
  if (value.startsWith("data:")) {
    const matched = /^data:image\/(png|jpeg|jpg|webp|gif);base64,([a-z0-9+/=\s]+)$/i.exec(value);
    if (!matched) throw new HttpError(400, "仅支持 PNG、JPEG、WEBP、GIF 图片");
    const payload = matched[2].replace(/\s/g, "");
    const bytes = Math.floor((payload.length * 3) / 4);
    if (bytes > 512 * 1024) throw new HttpError(400, "图片不能超过 512KB");
    const subtype = matched[1].toLowerCase() === "jpg" ? "jpeg" : matched[1].toLowerCase();
    return `data:image/${subtype};base64,${payload}`;
  }
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new HttpError(400, "图片链接无效");
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    throw new HttpError(400, "图片链接需以 http 或 https 开头");
  }
  return url.toString();
}

export function validateSettings(input: unknown): DisplaySettings {
  if (!input || typeof input !== "object") throw new HttpError(400, "展示设置格式无效");
  const body = input as Record<string, unknown>;
  const decimals = asNumber(body.decimals);
  if (decimals !== 0 && decimals !== 2) throw new HttpError(400, "小数位数仅支持 0 或 2");
  return {
    title: cleanText(body.title, 40, "网站名称", true),
    subtitle: cleanText(body.subtitle, 80, "副标题", true),
    logoUrl: validateLogoUrl(body.logoUrl),
    currency: cleanText(body.currency, 12, "货币单位", false),
    decimals,
  };
}

function validateMetric(input: unknown, label: string): MetricConfig {
  if (!input || typeof input !== "object") throw new HttpError(400, `${label}格式无效`);
  const body = input as Record<string, unknown>;
  const basePerMin = asNumber(body.basePerMin);
  const ratioPercent = asNumber(body.ratioPercent);
  const volatilityPercent = asNumber(body.volatilityPercent);
  if (!Number.isFinite(basePerMin) || basePerMin < 0 || basePerMin > 1000000000) {
    throw new HttpError(400, `${label}的每分钟基础增量无效`);
  }
  if (!Number.isFinite(ratioPercent) || ratioPercent < 0 || ratioPercent > 10000) {
    throw new HttpError(400, `${label}的上升比例无效`);
  }
  if (!Number.isFinite(volatilityPercent) || volatilityPercent < 0 || volatilityPercent > 100) {
    throw new HttpError(400, `${label}的随机波动幅度无效`);
  }
  return {
    basePerMin: Math.round(basePerMin * 10000) / 10000,
    ratioPercent: Math.round(ratioPercent * 10000) / 10000,
    volatilityPercent: Math.round(volatilityPercent * 10000) / 10000,
  };
}

export function validateMetrics(input: unknown): Record<MetricKey, MetricConfig> {
  if (!input || typeof input !== "object") throw new HttpError(400, "增长配置格式无效");
  const body = input as Record<string, unknown>;
  return {
    inflow: validateMetric(body.inflow, "收款充值交易量"),
    outflow: validateMetric(body.outflow, "出款交易量"),
  };
}

export function validateAmount(input: unknown): number {
  const amount = asNumber(input);
  if (!Number.isFinite(amount) || amount < 0 || amount > 1e15) {
    throw new HttpError(400, "请输入有效数值");
  }
  return Math.round(amount * 10000) / 10000;
}

export function validateMetricKey(input: unknown): MetricKey {
  if (input === "inflow" || input === "outflow") return input;
  throw new HttpError(400, "未知的交易类型");
}

export function visibleLogo(url: string): string {
  if (!url) return "";
  if (url.startsWith("https://") || url.startsWith("http://")) return url;
  if (/^data:image\/(png|jpeg|webp|gif);base64,[a-z0-9+/=]+$/i.test(url)) return url;
  return "";
}
