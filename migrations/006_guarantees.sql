create table if not exists guarantee_platforms (
  id bigserial primary key,
  merchant_name text not null,
  logo_url text not null default '',
  domains jsonb not null default '[]'::jsonb,
  guarantee_level text not null default '',
  deposit_amount text not null default '',
  deposit_note text not null default '',
  verified_notice text not null default '',
  effective_time text not null default '',
  status_label text not null default '担保中',
  intro text not null default '',
  guarantee_content text not null default '',
  guarantee_rules text not null default '',
  enabled boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guarantee_platforms_merchant_name check (char_length(merchant_name) > 0),
  constraint guarantee_platforms_domains_array check (jsonb_typeof(domains) = 'array')
);

create index if not exists guarantee_platforms_enabled
  on guarantee_platforms (enabled, id);

create table if not exists guarantee_settings (
  id integer primary key,
  subtitle text not null default '首创担保与理赔一体化服务！',
  notice text not null default '使用前请先验证网址是否加入担保，确认无误后再进行操作。',
  constraint guarantee_settings_singleton check (id = 1)
);

insert into guarantee_settings (id, subtitle, notice)
values (
  1,
  '首创担保与理赔一体化服务！',
  '使用前请先验证网址是否加入担保，确认无误后再进行操作。'
)
on conflict (id) do nothing;
