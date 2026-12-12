-- Additive. Existing targets and append-only QAT decisions stay intact.
alter table public.fcos_release_list_entries
  add column test_steps text not null default '' check (length(test_steps) <= 2000),
  add column test_stem_id text check (test_stem_id ~ '^a0H[a-zA-Z0-9]{15}$'),
  add column tester_label text not null default '' check (length(tester_label) <= 120);

-- The first pass overlaps installation by 15 minutes. Never import all historical deployments.
create table public.fcos_release_list_sync (
  singleton boolean primary key default true check (singleton),
  checked_through timestamptz not null default clock_timestamp()
);
alter table public.fcos_release_list_sync enable row level security;
revoke all on public.fcos_release_list_sync from public, anon, authenticated, service_role;
grant select, update (checked_through) on public.fcos_release_list_sync to service_role;
insert into public.fcos_release_list_sync (singleton) values (true);
