-- Preserve old jobs for reconciliation. Never lease analysis, drafting or tracking here.
create function public.terms_claim_renewal() returns setof public.terms_jobs
language sql security definer set search_path='' as $$
 update public.terms_jobs set status='unconfirmed'
 where status='running' and lease_until<now() and task->>'type'='alert'
 and not (task ? 'target') and exists (
 select 1 from public.terms_records r cross join lateral jsonb_array_elements(r.payload->'notifications') n
 where r.id=terms_jobs.record_id and n->>'id'=terms_jobs.task->>'notificationId'
 and n->>'userId'=terms_jobs.task->>'userId' and n->>'message' like 'Renewal review due before %');
 update public.terms_jobs set status='running',attempts=attempts+1,
 lease_id=gen_random_uuid(),lease_until=now()+interval '10 minutes'
 where id=(select j.id from public.terms_jobs j
 where ((j.status='pending' and j.due_at<=now()) or
        (j.status='running' and j.lease_until<now() and j.task->>'type'='deadline'))
 and not (j.task ? 'target')
 and (j.task->>'type'='deadline' or (j.task->>'type'='alert' and exists (
 select 1 from public.terms_records r cross join lateral jsonb_array_elements(r.payload->'notifications') n
 where r.id=j.record_id and n->>'id'=j.task->>'notificationId'
 and n->>'userId'=j.task->>'userId' and n->>'message' like 'Renewal review due before %')))
 order by j.due_at,j.id limit 1 for update skip locked) returning *
$$;
revoke all on function public.terms_claim_renewal() from public,anon,authenticated;
grant execute on function public.terms_claim_renewal() to service_role;
