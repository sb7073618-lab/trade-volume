create table if not exists app_settings (
  id integer primary key,
  title text not null default '',
  subtitle text not null default '',
  logo_url text not null default '',
  currency text not null default 'USDT',
  decimals integer not null default 2,
  constraint app_settings_singleton check (id = 1),
  constraint app_settings_decimals check (decimals in (0, 2))
);

insert into app_settings (id, title, subtitle, logo_url, currency, decimals)
values (1, '', '', '', 'USDT', 2)
on conflict (id) do nothing;

create table if not exists metric_config (
  metric text primary key,
  base_per_min double precision not null,
  ratio_percent double precision not null,
  volatility_percent double precision not null,
  updated_at timestamptz not null default now(),
  constraint metric_config_name check (metric in ('inflow', 'outflow')),
  constraint metric_config_bounds check (
    base_per_min >= 0
    and base_per_min <= 1000000000
    and ratio_percent >= 0
    and ratio_percent <= 10000
    and volatility_percent >= 0
    and volatility_percent <= 100
  )
);

insert into metric_config (metric, base_per_min, ratio_percent, volatility_percent)
values
  ('inflow', 3500, 100, 15),
  ('outflow', 2800, 100, 15)
on conflict (metric) do nothing;

create table if not exists growth_segments (
  id bigserial primary key,
  metric text not null,
  day_key text not null,
  start_ms bigint not null,
  end_ms bigint,
  base_per_min double precision not null,
  ratio_percent double precision not null,
  volatility_percent double precision not null,
  constraint growth_segments_metric check (metric in ('inflow', 'outflow'))
);

create unique index if not exists growth_segments_one_open
  on growth_segments (metric, day_key)
  where end_ms is null;

create index if not exists growth_segments_lookup
  on growth_segments (metric, day_key, start_ms);

create table if not exists minute_factors (
  day_key text not null,
  metric text not null,
  minute_index integer not null,
  factor double precision not null,
  primary key (day_key, metric, minute_index),
  constraint minute_factors_metric check (metric in ('inflow', 'outflow')),
  constraint minute_factors_index check (minute_index >= 0 and minute_index <= 1439)
);

create table if not exists value_anchors (
  id bigserial primary key,
  metric text not null,
  day_key text not null,
  at_ms bigint not null,
  value double precision not null,
  constraint value_anchors_metric check (metric in ('inflow', 'outflow')),
  constraint value_anchors_value check (value >= 0)
);

create index if not exists value_anchors_lookup
  on value_anchors (metric, day_key, at_ms, id);

create table if not exists admin_sessions (
  token_hash text primary key,
  expires_at timestamptz not null,
  created_at timestamptz not null default now()
);

create table if not exists login_attempts (
  id bigserial primary key,
  ip_hash text not null,
  created_at timestamptz not null default now()
);

create index if not exists login_attempts_lookup
  on login_attempts (ip_hash, created_at);
