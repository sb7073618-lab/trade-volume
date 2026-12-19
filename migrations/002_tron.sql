drop table if exists value_anchors;
drop table if exists minute_factors;
drop table if exists growth_segments;
drop table if exists metric_config;

alter table app_settings add column if not exists exclude_internal boolean not null default true;
alter table app_settings add column if not exists trongrid_api_key text not null default '';

create table if not exists tron_addresses (
  id bigserial primary key,
  address text not null unique,
  note text not null default '',
  enabled boolean not null default true,
  mode text not null default 'both',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint tron_addresses_mode check (mode in ('both', 'inflow', 'outflow')),
  constraint tron_addresses_note check (char_length(note) <= 40)
);

create table if not exists tron_transfers (
  transfer_key text primary key,
  transaction_id text not null,
  from_address text not null,
  to_address text not null,
  amount_raw text not null,
  block_timestamp bigint not null,
  day_key text not null
);

create index if not exists tron_transfers_day
  on tron_transfers (day_key, block_timestamp);

create table if not exists sync_state (
  id integer primary key,
  day_key text not null default '',
  last_sync_ms bigint,
  last_attempt_ms bigint,
  last_manual_ms bigint,
  status text not null default 'idle',
  message text not null default '',
  constraint sync_state_singleton check (id = 1),
  constraint sync_state_status check (status in ('idle', 'ok', 'error'))
);

insert into sync_state (id, status, message)
values (1, 'idle', '')
on conflict (id) do nothing;
