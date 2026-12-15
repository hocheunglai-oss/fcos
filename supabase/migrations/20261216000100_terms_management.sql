-- No grants to staff or pilot activation in this migration.
insert into public.app_modules(id,label,path,sort_order) values ('terms_management','T&C Management','/terms-management',85);
insert into public.permission_access_catalog(id,kind) values ('terms_management','module');
insert into storage.buckets(id,name,public,file_size_limit)
values ('terms-private','terms-private',false,10485760);

create table public.terms_records (
 id uuid primary key, revision integer not null check (revision > 0),
 payload jsonb not null, updated_at timestamptz not null default now(),
 check (payload->>'id'=id::text and (payload->>'revision')::integer=revision)
);
create table public.terms_history (
 record_id uuid references public.terms_records(id), revision integer not null,
 request_id uuid unique not null, actor_id uuid not null, action text not null,
 snapshot jsonb not null, created_at timestamptz not null default now(),
 primary key(record_id,revision)
);
create table public.terms_jobs (
 id uuid primary key, record_id uuid not null references public.terms_records(id),
 actor_id uuid not null, task jsonb not null, status text not null default 'pending',
 due_at timestamptz not null default now(), attempts int not null default 0,
 lease_until timestamptz, lease_id uuid, created_at timestamptz not null default now()
);
create index terms_jobs_due on public.terms_jobs(status,due_at);
alter table public.terms_records enable row level security;
alter table public.terms_history enable row level security;
alter table public.terms_jobs enable row level security;
revoke all on public.terms_records,public.terms_history,public.terms_jobs from public,anon,authenticated,service_role;
grant select on public.terms_records,public.terms_history,public.terms_jobs to service_role;
grant update(status,due_at,lease_until) on public.terms_jobs to service_role;

create function public.terms_commit(doc jsonb, actor uuid, request_key uuid, operation text, tasks jsonb)
returns integer language plpgsql security definer set search_path='' as $$
declare rid uuid := (doc->>'id')::uuid; rev integer := (doc->>'revision')::integer; job jsonb;
begin
 perform pg_advisory_xact_lock(hashtextextended(rid::text,0));
 if exists(select 1 from public.terms_history where request_id=request_key and record_id=rid and actor_id=actor) then return 0; end if;
 if rev=1 then
  insert into public.terms_records values(rid,rev,doc,now());
 else
  update public.terms_records set revision=rev,payload=doc,updated_at=now() where id=rid and revision=rev-1;
  if not found then raise exception 'stale revision' using errcode='40001'; end if;
 end if;
 insert into public.terms_history values(rid,rev,request_key,actor,operation,doc,now());
 for job in select value from jsonb_array_elements(tasks) loop
  insert into public.terms_jobs(id,record_id,actor_id,task,due_at)
  values((job->>'id')::uuid,rid,actor,job,coalesce((job->>'dueAt')::timestamptz,now()));
 end loop;
 return rev;
end $$;

create function public.terms_claim() returns setof public.terms_jobs
language sql security definer set search_path='' as $$
 update public.terms_jobs set status='unconfirmed' where status='running' and lease_until<now()
  and task->>'type' in ('draft','alert');
 update public.terms_jobs set status='running',attempts=attempts+1,lease_id=gen_random_uuid(),lease_until=now()+interval '10 minutes'
 where id=(select id from public.terms_jobs where
 (status='pending' and due_at<=now()) or
 (status='running' and lease_until<now() and task->>'type' not in ('draft','alert'))
 order by due_at limit 1 for update skip locked) returning *
$$;
revoke all on function public.terms_commit(jsonb,uuid,uuid,text,jsonb),public.terms_claim() from public,anon,authenticated;
grant execute on function public.terms_commit(jsonb,uuid,uuid,text,jsonb),public.terms_claim() to service_role;
insert into public.email_sender_purposes(purpose_key,label,description,module_id,sort_order)
values ('terms_review','T&C review','Internal mentions, approvals and critical risk alerts','terms_management',95);
