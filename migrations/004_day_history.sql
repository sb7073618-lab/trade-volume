create table if not exists day_sync_state (
  day_key text primary key,
  finalized boolean not null default false,
  last_sync_ms bigint,
  last_attempt_ms bigint,
  last_manual_ms bigint,
  status text not null default 'idle',
  message text not null default '',
  constraint day_sync_state_status check (status in ('idle', 'ok', 'error'))
);

create index if not exists day_sync_state_finalized
  on day_sync_state (finalized, day_key);
