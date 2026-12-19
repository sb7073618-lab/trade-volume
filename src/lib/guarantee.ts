import { sql } from "@/lib/db";
import {
  defaultVerifiedNotice,
  GUARANTEE_DEFAULT_NOTICE,
  GUARANTEE_DEFAULT_STATUS,
  GUARANTEE_DEFAULT_SUBTITLE,
  GUARANTEE_NOT_FOUND,
  type GuaranteeCopyInput,
  type GuaranteePlatformInput,
  normalizeDomain,
} from "@/lib/guarantee-input";
import { HttpError, visibleLogo } from "@/lib/validators";

export type GuaranteePlatform = GuaranteePlatformInput & {
  id: number;
  createdAt: string;
  updatedAt: string;
};

export type GuaranteeCopy = GuaranteeCopyInput;

export type PublicGuaranteePlatform = {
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
};

export type GuaranteeLookupResult =
  | { found: true; matchedDomain: string; platform: PublicGuaranteePlatform }
  | { found: false; message: string };

export type GuaranteeAdminState = {
  platforms: GuaranteePlatform[];
  subtitle: string;
  notice: string;
};

type PlatformRow = {
  id: unknown;
  merchant_name: string;
  logo_url: string;
  domains: unknown;
  guarantee_level: string;
  deposit_amount: string;
  deposit_note: string;
  verified_notice: string;
  effective_time: string;
  status_label: string;
  intro: string;
  guarantee_content: string;
  guarantee_rules: string;
  enabled: boolean;
  created_at: unknown;
  updated_at: unknown;
};

function num(value: unknown): number {
  if (typeof value === "number") return value;
  if (typeof value === "bigint") return Number(value);
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : 0;
}

function asIso(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  const parsed = new Date(String(value ?? ""));
  return Number.isFinite(parsed.getTime()) ? parsed.toISOString() : "";
}

export function parseStoredDomains(value: unknown): string[] {
  let raw: unknown = value;
  if (typeof value === "string") {
    try {
      raw = JSON.parse(value) as unknown;
    } catch {
      return [];
    }
  }
  if (!Array.isArray(raw)) return [];
  const unique: string[] = [];
  for (const item of raw) {
    if (typeof item !== "string") continue;
    const domain = item.trim().toLowerCase();
    if (domain && !unique.includes(domain)) unique.push(domain);
  }
  return unique;
}

function toPlatform(row: PlatformRow): GuaranteePlatform {
  return {
    id: num(row.id),
    merchantName: row.merchant_name ?? "",
    logoUrl: row.logo_url ?? "",
    domains: parseStoredDomains(row.domains),
    guaranteeLevel: row.guarantee_level ?? "",
    depositAmount: row.deposit_amount ?? "",
    depositNote: row.deposit_note ?? "",
    verifiedNotice: row.verified_notice ?? "",
    effectiveTime: row.effective_time ?? "",
    statusLabel: row.status_label?.trim() || GUARANTEE_DEFAULT_STATUS,
    intro: row.intro ?? "",
    guaranteeContent: row.guarantee_content ?? "",
    guaranteeRules: row.guarantee_rules ?? "",
    enabled: row.enabled !== false,
    createdAt: asIso(row.created_at),
    updatedAt: asIso(row.updated_at),
  };
}

function toPublicPlatform(platform: GuaranteePlatform): PublicGuaranteePlatform {
  return {
    merchantName: platform.merchantName,
    logoUrl: visibleLogo(platform.logoUrl),
    domains: platform.domains,
    guaranteeLevel: platform.guaranteeLevel,
    depositAmount: platform.depositAmount,
    depositNote: platform.depositNote,
    verifiedNotice: platform.verifiedNotice || defaultVerifiedNotice(platform.guaranteeLevel),
    effectiveTime: platform.effectiveTime,
    statusLabel: platform.statusLabel || GUARANTEE_DEFAULT_STATUS,
    intro: platform.intro,
    guaranteeContent: platform.guaranteeContent,
    guaranteeRules: platform.guaranteeRules,
  };
}

const PLATFORM_COLUMNS = `id, merchant_name, logo_url, domains, guarantee_level, deposit_amount, deposit_note,
  verified_notice, effective_time, status_label, intro, guarantee_content, guarantee_rules,
  enabled, created_at, updated_at`;

export async function listGuaranteePlatforms(): Promise<GuaranteePlatform[]> {
  const rows = await sql<PlatformRow>(
    `select ${PLATFORM_COLUMNS} from guarantee_platforms order by id asc`,
  );
  return rows.map(toPlatform);
}

export async function getGuaranteeCopy(): Promise<GuaranteeCopy> {
  const rows = await sql<{ subtitle: string; notice: string }>(
    "select subtitle, notice from guarantee_settings where id = 1",
  );
  const row = rows[0];
  return {
    subtitle: row ? (row.subtitle ?? "") : GUARANTEE_DEFAULT_SUBTITLE,
    notice: row ? (row.notice ?? "") : GUARANTEE_DEFAULT_NOTICE,
  };
}

export async function getGuaranteeAdminState(): Promise<GuaranteeAdminState> {
  const [platforms, copy] = await Promise.all([listGuaranteePlatforms(), getGuaranteeCopy()]);
  return { platforms, subtitle: copy.subtitle, notice: copy.notice };
}

async function assertDomainsAvailable(domains: string[], excludeId = 0): Promise<void> {
  const platforms = await listGuaranteePlatforms();
  for (const platform of platforms) {
    if (platform.id === excludeId) continue;
    const clash = domains.find((domain) => platform.domains.includes(domain));
    if (clash) throw new HttpError(400, `担保网址 ${clash} 已配置给其他商家`);
  }
}

export async function createGuaranteePlatform(input: GuaranteePlatformInput): Promise<GuaranteePlatform> {
  await assertDomainsAvailable(input.domains);
  const rows = await sql<PlatformRow>(
    `insert into guarantee_platforms (
       merchant_name, logo_url, domains, guarantee_level, deposit_amount, deposit_note,
       verified_notice, effective_time, status_label, intro, guarantee_content, guarantee_rules, enabled
     ) values ($1, $2, $3::jsonb, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13)
     returning ${PLATFORM_COLUMNS}`,
    [
      input.merchantName,
      input.logoUrl,
      JSON.stringify(input.domains),
      input.guaranteeLevel,
      input.depositAmount,
      input.depositNote,
      input.verifiedNotice,
      input.effectiveTime,
      input.statusLabel,
      input.intro,
      input.guaranteeContent,
      input.guaranteeRules,
      input.enabled,
    ],
  );
  const row = rows[0];
  if (!row) throw new HttpError(500, "保存失败");
  return toPlatform(row);
}

export async function updateGuaranteePlatform(
  id: number,
  input: GuaranteePlatformInput,
): Promise<GuaranteePlatform> {
  await assertDomainsAvailable(input.domains, id);
  const rows = await sql<PlatformRow>(
    `update guarantee_platforms set
       merchant_name = $2,
       logo_url = $3,
       domains = $4::jsonb,
       guarantee_level = $5,
       deposit_amount = $6,
       deposit_note = $7,
       verified_notice = $8,
       effective_time = $9,
       status_label = $10,
       intro = $11,
       guarantee_content = $12,
       guarantee_rules = $13,
       enabled = $14,
       updated_at = now()
     where id = $1
     returning ${PLATFORM_COLUMNS}`,
    [
      id,
      input.merchantName,
      input.logoUrl,
      JSON.stringify(input.domains),
      input.guaranteeLevel,
      input.depositAmount,
      input.depositNote,
      input.verifiedNotice,
      input.effectiveTime,
      input.statusLabel,
      input.intro,
      input.guaranteeContent,
      input.guaranteeRules,
      input.enabled,
    ],
  );
  const row = rows[0];
  if (!row) throw new HttpError(404, "担保商家不存在");
  return toPlatform(row);
}

export async function deleteGuaranteePlatform(id: number): Promise<void> {
  const rows = await sql<{ id: unknown }>("delete from guarantee_platforms where id = $1 returning id", [id]);
  if (rows.length === 0) throw new HttpError(404, "担保商家不存在");
}

export async function saveGuaranteeCopy(input: GuaranteeCopyInput): Promise<GuaranteeCopy> {
  await sql(
    `insert into guarantee_settings (id, subtitle, notice)
     values (1, $1, $2)
     on conflict (id) do update set subtitle = excluded.subtitle, notice = excluded.notice`,
    [input.subtitle, input.notice],
  );
  return getGuaranteeCopy();
}

export async function lookupGuarantee(rawQuery: unknown): Promise<GuaranteeLookupResult> {
  const matchedDomain = normalizeDomain(rawQuery);
  const rows = await sql<PlatformRow>(
    `select ${PLATFORM_COLUMNS}
     from guarantee_platforms
     where enabled = true
       and domains @> $1::jsonb
     order by id asc
     limit 1`,
    [JSON.stringify([matchedDomain])],
  );
  const row = rows[0];
  if (!row) return { found: false, message: GUARANTEE_NOT_FOUND };
  const platform = toPlatform(row);
  if (!platform.domains.includes(matchedDomain)) {
    return { found: false, message: GUARANTEE_NOT_FOUND };
  }
  return {
    found: true,
    matchedDomain,
    platform: toPublicPlatform(platform),
  };
}
