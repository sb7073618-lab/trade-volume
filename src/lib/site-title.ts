export const DEFAULT_SITE_TITLE = "大资本实时交易金流";

export function siteTitle(custom: string | null | undefined): string {
  const trimmed = custom?.trim() ?? "";
  return trimmed || DEFAULT_SITE_TITLE;
}
