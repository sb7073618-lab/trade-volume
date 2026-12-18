import { sql } from "../src/lib/db";

async function main() {
  if ((process.env.DATABASE_URL ?? "").trim() || (process.env.CURSOR_APP_ID ?? "").trim()) {
    throw new Error("refusing to reset a published database");
  }
  await sql("delete from value_anchors");
  await sql("delete from growth_segments");
  await sql("delete from minute_factors");
  await sql(
    "update app_settings set title = '', subtitle = '', logo_url = '', currency = 'USDT', decimals = 2 where id = 1",
  );
  await sql(
    "update metric_config set base_per_min = 3500, ratio_percent = 100, volatility_percent = 15, updated_at = now() where metric = 'inflow'",
  );
  await sql(
    "update metric_config set base_per_min = 2800, ratio_percent = 100, volatility_percent = 15, updated_at = now() where metric = 'outflow'",
  );
  console.log("restored default display state");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
