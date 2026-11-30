begin;

create table public.company_fx_rate_ranges (
  id uuid primary key default gen_random_uuid(),
  pair text not null check (pair in ('EUR/USD', 'USD/HKD')),
  rate numeric not null check (rate > 0 and rate <= 100 and rate = trunc(rate, 6)),
  -- The bounds are inclusive Hong Kong calendar dates, independent of the database time zone.
  effective_from date not null,
  effective_to date not null,
  approved_at timestamptz not null default clock_timestamp(),
  actor_user_id uuid not null,
  reason text not null check (char_length(btrim(reason)) between 5 and 1000),
  reference_status text not null check (reference_status in ('available', 'stale', 'unavailable')),
  reference_date date,
  reference_rate numeric check (reference_rate > 0 and reference_rate <= 100),
  warning_threshold_percent numeric not null default 0.5
    check (warning_threshold_percent between 0 and 100),
  variance_percent numeric generated always as (
    round((rate - reference_rate) * 100 / nullif(reference_rate, 0), 12)
  ) stored,
  -- A stale reference retains its comparison for audit. Only a usable reference can trigger the variance warning.
  warning_triggered boolean generated always as (
    reference_status = 'available'
      and abs(rate - reference_rate) * 100 > warning_threshold_percent * reference_rate
  ) stored,
  constraint company_fx_rate_ranges_dates check (
    effective_from >= date '0001-01-01'
    and effective_to <= date '9999-12-31'
    and effective_from <= effective_to
  ),
  constraint company_fx_rate_ranges_reference check (
    (reference_status = 'unavailable' and reference_date is null and reference_rate is null)
    or (reference_status in ('available', 'stale')
      and reference_date is not null
      and reference_date between date '0001-01-01' and date '9999-12-31'
      and reference_rate is not null)
  ),
  constraint company_fx_rate_ranges_eur_usd_no_overlap
    exclude using gist (daterange(effective_from, effective_to, '[]') with &&)
    where (pair = 'EUR/USD'),
  constraint company_fx_rate_ranges_usd_hkd_no_overlap
    exclude using gist (daterange(effective_from, effective_to, '[]') with &&)
    where (pair = 'USD/HKD')
);

create index company_fx_rate_ranges_pair_effective_from_idx
  on public.company_fx_rate_ranges (pair, effective_from desc);

alter table public.company_fx_rate_ranges enable row level security;
revoke all on table public.company_fx_rate_ranges from public, anon, authenticated, service_role;
grant select on table public.company_fx_rate_ranges to service_role;
grant insert (
  id, pair, rate, effective_from, effective_to, actor_user_id, reason,
  reference_status, reference_date, reference_rate, warning_threshold_percent
) on table public.company_fx_rate_ranges to service_role;

create function public.company_fx_rate_ranges_check_actor()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  -- Validate the server-supplied actor at approval and preserve the UUID if the profile is later deleted.
  perform 1 from public.user_profiles
  where id = new.actor_user_id and active
  for share;
  if not found then
    raise exception 'Company FX rate approval requires an active user profile.' using errcode = '23503';
  end if;
  return new;
end;
$$;

create function public.company_fx_rate_ranges_protect()
returns trigger
language plpgsql
security invoker
set search_path = pg_catalog
as $$
begin
  raise exception 'Approved company FX rate ranges are immutable.' using errcode = '55000';
end;
$$;

create trigger company_fx_rate_ranges_actor
before insert on public.company_fx_rate_ranges
for each row execute function public.company_fx_rate_ranges_check_actor();

create trigger company_fx_rate_ranges_immutable
before update or delete or truncate on public.company_fx_rate_ranges
for each statement execute function public.company_fx_rate_ranges_protect();

revoke all on function public.company_fx_rate_ranges_check_actor() from public, anon, authenticated, service_role;
revoke all on function public.company_fx_rate_ranges_protect() from public, anon, authenticated, service_role;

commit;
