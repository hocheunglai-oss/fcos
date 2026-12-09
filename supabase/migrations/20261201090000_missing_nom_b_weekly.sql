-- One immutable recipient list and report per reporting week. Failed sends are
-- deliberately fenced; only an operator can resolve them outside this API.
create table public.missing_nom_b_weekly_snapshots (
  week date primary key,
  snapshot jsonb not null,
  created_at timestamptz not null default now()
);
create table public.missing_nom_b_weekly_deliveries (
  week date not null references public.missing_nom_b_weekly_snapshots(week),
  user_id uuid not null,
  recipient_email text not null check (recipient_email = lower(btrim(recipient_email)) and recipient_email <> ''),
  status text not null default 'Pending' check (status in ('Pending','Sending','Sent','Failed','Uncertain','Skipped')),
  claim_token uuid,
  claimed_at timestamptz,
  sent_at timestamptz,
  last_error_code text,
  primary key (week, user_id),
  unique (week, recipient_email)
);
alter table public.missing_nom_b_weekly_snapshots enable row level security;
alter table public.missing_nom_b_weekly_deliveries enable row level security;
revoke all on public.missing_nom_b_weekly_snapshots, public.missing_nom_b_weekly_deliveries from public, anon, authenticated, service_role;
grant select on public.missing_nom_b_weekly_snapshots, public.missing_nom_b_weekly_deliveries to service_role;
create policy missing_nom_b_weekly_snapshots_service_read on public.missing_nom_b_weekly_snapshots for select to service_role using (true);
create policy missing_nom_b_weekly_deliveries_service_read on public.missing_nom_b_weekly_deliveries for select to service_role using (true);

create function public.missing_nom_b_weekly_publish(p_week date, p_snapshot jsonb, p_recipients jsonb)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_week is null or p_snapshot is null or p_recipients is null or jsonb_typeof(p_recipients) <> 'array' then
    raise exception 'invalid weekly publication';
  end if;
  -- Validate before inserting, including retries, to avoid accepting malformed inputs.
  if exists (select 1 from jsonb_array_elements(p_recipients) r where jsonb_typeof(r) <> 'object' or nullif(btrim(r->>'email'),'') is null or nullif(btrim(r->>'user_id'),'') is null) then
    raise exception 'invalid weekly recipient';
  end if;
  if exists (select 1 from jsonb_array_elements(p_recipients) r group by lower(btrim(r->>'email')) having count(*) > 1)
     or exists (select 1 from jsonb_array_elements(p_recipients) r group by (r->>'user_id')::uuid having count(*) > 1) then
    raise exception 'duplicate weekly recipient';
  end if;
  insert into public.missing_nom_b_weekly_snapshots(week,snapshot) values (p_week,p_snapshot) on conflict do nothing;
  if not found then return false; end if;
  insert into public.missing_nom_b_weekly_deliveries(week,user_id,recipient_email)
    select p_week,(r->>'user_id')::uuid,lower(btrim(r->>'email')) from jsonb_array_elements(p_recipients) r;
  return true;
end $$;

create function public.missing_nom_b_weekly_claim(p_week date, p_token uuid, p_limit integer)
returns setof public.missing_nom_b_weekly_deliveries language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_week is null or p_token is null or p_limit is null or p_limit < 1 or p_limit > 100 then raise exception 'invalid weekly claim'; end if;
  -- Never reclaim a send whose outcome is unknown. Concurrent finish or claim
  -- is serialized by row locks; old claims become Uncertain, not Pending.
  update public.missing_nom_b_weekly_deliveries set status='Uncertain', last_error_code='claim_expired'
    where week=p_week and status='Sending' and claimed_at < now() - interval '15 minutes';
  return query with candidates as (
    select d.week,d.user_id from public.missing_nom_b_weekly_deliveries d
    where d.week=p_week and d.status='Pending' order by d.user_id
    for update skip locked limit p_limit
  ) update public.missing_nom_b_weekly_deliveries d set status='Sending',claim_token=p_token,claimed_at=now(),last_error_code=null
    from candidates c where d.week=c.week and d.user_id=c.user_id returning d.*;
end $$;

create function public.missing_nom_b_weekly_finish(p_week date, p_user_id uuid, p_token uuid, p_status text, p_code text)
returns boolean language plpgsql security definer set search_path = pg_catalog, public as $$
begin
  if p_status is null or p_status not in ('Sent','Failed','Uncertain','Skipped') then raise exception 'invalid weekly outcome'; end if;
  update public.missing_nom_b_weekly_deliveries set status=p_status, sent_at=case when p_status='Sent' then now() else null end, last_error_code=p_code
    where week=p_week and user_id=p_user_id and status='Sending' and claim_token=p_token;
  return found;
end $$;
revoke all on function public.missing_nom_b_weekly_publish(date,jsonb,jsonb), public.missing_nom_b_weekly_claim(date,uuid,integer), public.missing_nom_b_weekly_finish(date,uuid,uuid,text,text) from public, anon, authenticated, service_role;
grant execute on function public.missing_nom_b_weekly_publish(date,jsonb,jsonb), public.missing_nom_b_weekly_claim(date,uuid,integer), public.missing_nom_b_weekly_finish(date,uuid,uuid,text,text) to service_role;
insert into public.email_sender_purposes(purpose_key,label,description,module_id,sort_order) values('missing_nom_b_weekly','Missing Nom B weekly report','Weekly internal report of missing Buyer Nom B files.','dashboard',26) on conflict(purpose_key) do nothing;
insert into public.email_sender_routes(purpose_key,mailbox_id) select 'missing_nom_b_weekly',r.mailbox_id from public.email_sender_routes r join public.email_sender_mailboxes m on m.id=r.mailbox_id where r.purpose_key='missing_nom_b_reminders' and m.active and m.verification_state='verified' on conflict(purpose_key) do nothing;
insert into public.email_sender_routes(purpose_key) values('missing_nom_b_weekly') on conflict(purpose_key) do nothing;
