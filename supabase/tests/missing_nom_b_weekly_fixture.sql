\set ON_ERROR_STOP on
-- Run only in a disposable database.
create role anon; create role authenticated; create role service_role;
create table public.email_sender_purposes(purpose_key text primary key,label text,description text,module_id text,sort_order integer);
create table public.email_sender_mailboxes(id uuid primary key,active boolean,verification_state text);
create table public.email_sender_routes(purpose_key text primary key,mailbox_id uuid);
insert into public.email_sender_mailboxes values ('11111111-1111-1111-1111-111111111111',true,'verified');
insert into public.email_sender_routes values ('missing_nom_b_reminders','11111111-1111-1111-1111-111111111111');
\ir ../migrations/20261201090000_missing_nom_b_weekly.sql
DO $$
declare u uuid := 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'; t uuid := 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb'; n int;
begin
 if (select mailbox_id from public.email_sender_routes where purpose_key='missing_nom_b_weekly') <> '11111111-1111-1111-1111-111111111111' then raise exception 'route'; end if;
 if has_table_privilege('authenticated','public.missing_nom_b_weekly_deliveries','select') or has_function_privilege('anon','public.missing_nom_b_weekly_claim(date,uuid,integer)','execute') then raise exception 'permissions'; end if;
 begin
  perform public.missing_nom_b_weekly_publish('2026-11-30','{}','[{"user_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","email":"A@example.com"},{"user_id":"cccccccc-cccc-cccc-cccc-cccccccccccc","email":"a@example.com"}]');
  raise exception 'duplicate accepted';
 exception when others then if sqlerrm='duplicate accepted' then raise; end if; end;
 if exists(select 1 from public.missing_nom_b_weekly_snapshots) then raise exception 'failed publication persisted'; end if;
 if not public.missing_nom_b_weekly_publish('2026-11-30','{"v":1}','[{"user_id":"aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa","email":"A@example.com"}]') then raise exception 'publish'; end if;
 if public.missing_nom_b_weekly_publish('2026-11-30','{"v":2}','[]') then raise exception 'retry'; end if;
 if (select snapshot from public.missing_nom_b_weekly_snapshots) <> '{"v":1}'::jsonb or (select recipient_email from public.missing_nom_b_weekly_deliveries) <> 'a@example.com' then raise exception 'immutable'; end if;
 select count(*) into n from public.missing_nom_b_weekly_claim('2026-11-30',t,10); if n<>1 then raise exception 'claim'; end if;
 select count(*) into n from public.missing_nom_b_weekly_claim('2026-11-30',t,10); if n<>0 then raise exception 'active resend'; end if;
 if public.missing_nom_b_weekly_finish('2026-11-30',u,'cccccccc-cccc-cccc-cccc-cccccccccccc','Sent',null) then raise exception 'wrong token'; end if;
 update public.missing_nom_b_weekly_deliveries set claimed_at=now()-interval '16 minutes';
 select count(*) into n from public.missing_nom_b_weekly_claim('2026-11-30',t,10); if n<>0 or (select status from public.missing_nom_b_weekly_deliveries)<>'Uncertain' then raise exception 'stale resend'; end if;
 if public.missing_nom_b_weekly_finish('2026-11-30',u,t,'Sent',null) then raise exception 'stale finish'; end if;
end $$;
