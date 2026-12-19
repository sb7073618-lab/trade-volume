import { sql } from "../src/lib/db";

async function main() {
  if ((process.env.DATABASE_URL ?? "").trim() || (process.env.CURSOR_APP_ID ?? "").trim()) {
    throw new Error("refusing to reset a published database");
  }
  await sql("delete from tron_transfers");
  await sql("delete from tron_addresses");
  await sql(
    "update app_settings set title = '', subtitle = '', logo_url = '', currency = 'USDT', decimals = 2, exclude_internal = true, trongrid_api_key = '' where id = 1",
  );
  await sql(
    "update sync_state set day_key = '', last_sync_ms = null, last_attempt_ms = null, last_manual_ms = null, status = 'idle', message = '' where id = 1",
  );
  console.log("restored default display state");
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
