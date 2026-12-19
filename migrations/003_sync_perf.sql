alter table sync_state add column if not exists needs_full_sync boolean not null default true;
alter table sync_state add column if not exists sync_generation integer not null default 0;
