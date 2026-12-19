create table if not exists admin_security (
  id integer primary key,
  ip_whitelist_enabled boolean not null default false,
  ip_whitelist jsonb not null default '[]'::jsonb,
  totp_enabled boolean not null default false,
  totp_secret text not null default '',
  totp_pending_secret text not null default '',
  operation_password_hash text not null default '',
  updated_at timestamptz not null default now(),
  constraint admin_security_singleton check (id = 1)
);

alter table admin_security add column if not exists ip_whitelist_enabled boolean not null default false;
alter table admin_security add column if not exists ip_whitelist jsonb not null default '[]'::jsonb;
alter table admin_security add column if not exists totp_enabled boolean not null default false;
alter table admin_security add column if not exists totp_secret text not null default '';
alter table admin_security add column if not exists totp_pending_secret text not null default '';
alter table admin_security add column if not exists operation_password_hash text not null default '';
alter table admin_security add column if not exists updated_at timestamptz not null default now();

insert into admin_security (
  id,
  ip_whitelist_enabled,
  ip_whitelist,
  totp_enabled,
  totp_secret,
  totp_pending_secret,
  operation_password_hash
)
values (1, false, '[]'::jsonb, false, '', '', '')
on conflict (id) do nothing;
