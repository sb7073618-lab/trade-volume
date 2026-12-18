export function formatGrouped(value: number, decimals: 0 | 1 | 2): string {
  const safe = Number.isFinite(value) ? value : 0;
  const negative = safe < 0;
  const fixed = Math.abs(safe).toFixed(decimals);
  const [whole, fraction] = fixed.split(".");
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
  const body = fraction !== undefined ? `${grouped}.${fraction}` : grouped;
  return negative ? `-${body}` : body;
}

export function formatAmount(value: number, currency: string, decimals: 0 | 2): string {
  const formatted = formatGrouped(value, decimals);
  const unit = currency.trim() || "USDT";
  if (/^[A-Za-z0-9]/.test(unit)) return `${formatted} ${unit}`;
  return `${unit}${formatted}`;
}

export function formatCompact(value: number): string {
  const abs = Math.abs(value);
  if (abs < 0.5) return "0";
  if (abs >= 100000000) return `${trimScaled(value / 100000000)}亿`;
  if (abs >= 10000) return `${trimScaled(value / 10000)}万`;
  return formatGrouped(value, 0);
}

function trimScaled(value: number): string {
  const digits = Math.abs(value) >= 100 ? 0 : 1;
  const text = value.toFixed(digits);
  return text.replace(/\.0$/, "");
}
