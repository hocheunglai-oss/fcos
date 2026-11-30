begin;

create table public.company_fx_warning_thresholds (
  revision integer primary key,
  previous_revision integer references public.company_fx_warning_thresholds(revision),
  threshold_percent numeric not null
    check (threshold_percent between 0 and 100 and threshold_percent = trunc(threshold_percent, 12)),
  actor_user_id uuid not null,
  changed_at timestamptz not null,
  check ((revision = 1 and previous_revision is null)
    or (revision > 1 and previous_revision is not null and previous_revision = revision - 1))
);

alter table public.company_fx_warning_thresholds enable row level security;
revoke all on table public.company_fx_warning_thresholds from public, anon, authenticated, service_role;
grant select on table public.company_fx_warning_thresholds to service_role;
grant insert (previous_revision, threshold_percent, actor_user_id)
  on table public.company_fx_warning_thresholds to service_role;

alter table public.company_fx_rate_ranges
  add column warning_threshold_revision integer references public.company_fx_warning_thresholds(revision);
grant insert (warning_threshold_revision) on table public.company_fx_rate_ranges to service_role;

create function public.company_fx_warning_thresholds_append()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  current_revision integer;
begin
  perform pg_advisory_xact_lock(hashtextextended('company-fx-warning-threshold', 0));
  select revision into current_revision
    from public.company_fx_warning_thresholds order by revision desc limit 1;
  if new.previous_revision is distinct from current_revision then
    raise exception 'The company FX warning threshold changed.' using errcode = 'PT409';
  end if;
  new.revision := coalesce(current_revision, 0) + 1;
  new.changed_at := clock_timestamp();
  return new;
end;
$$;

create function public.company_fx_rate_ranges_check_threshold()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
declare
  current_revision integer;
  current_threshold numeric;
begin
  perform pg_advisory_xact_lock(hashtextextended('company-fx-warning-threshold', 0));
  select revision, threshold_percent into current_revision, current_threshold
    from public.company_fx_warning_thresholds order by revision desc limit 1;
  if new.warning_threshold_revision is distinct from current_revision
      or new.warning_threshold_percent is distinct from coalesce(current_threshold, 0.5) then
    raise exception 'The company FX warning threshold changed after review.' using errcode = 'PT409';
  end if;
  return new;
end;
$$;

create trigger company_fx_warning_thresholds_actor
before insert on public.company_fx_warning_thresholds
for each row execute function public.company_fx_rate_ranges_check_actor();

create trigger company_fx_warning_thresholds_append
before insert on public.company_fx_warning_thresholds
for each row execute function public.company_fx_warning_thresholds_append();

create trigger company_fx_warning_thresholds_immutable
before update or delete or truncate on public.company_fx_warning_thresholds
for each statement execute function public.company_fx_rate_ranges_protect();

create trigger company_fx_rate_ranges_threshold
before insert on public.company_fx_rate_ranges
for each row execute function public.company_fx_rate_ranges_check_threshold();

revoke all on function public.company_fx_warning_thresholds_append() from public, anon, authenticated, service_role;
revoke all on function public.company_fx_rate_ranges_check_threshold() from public, anon, authenticated, service_role;

commit;
