insert into public.permission_access_catalog (id, kind)
values ('release_list_qat_test', 'capability');

-- Release-list data is accessible only to the server's service role.
create table public.fcos_release_list_entries (
    id uuid primary key default gen_random_uuid(),
    title text not null check (length(trim(title)) between 1 and 300),
    description text not null default '' check (length(description) <= 10000),
    targets jsonb not null check (jsonb_typeof(targets) = 'array' and jsonb_array_length(targets) between 1 and 2),
    created_at timestamptz not null default clock_timestamp(),
    created_by text not null check (length(trim(created_by)) between 1 and 320),
    updated_at timestamptz not null default clock_timestamp(),
    updated_by text not null check (length(trim(updated_by)) between 1 and 320)
);

create function public.fcos_release_list_validate_targets() returns trigger
language plpgsql set search_path = pg_catalog as $$
declare item jsonb; seen text[] := '{}'; kind text; revision text;
begin
    for item in select * from jsonb_array_elements(new.targets) loop
        if jsonb_typeof(item) <> 'object' or (item - 'target' - 'revision' - 'releaseId' - 'journalSha') <> '{}'::jsonb then
            raise exception 'invalid release target';
        end if;
        kind := item ->> 'target'; revision := item ->> 'revision';
        if kind is null or kind not in ('salesforce', 'fcos') or kind = any(seen)
           or not (item ? 'revision')
           or (item -> 'revision' <> 'null'::jsonb and (jsonb_typeof(item -> 'revision') <> 'string' or revision !~ '^(?:[a-f0-9]{40}|[a-f0-9]{64})$'))
           or (item ? 'releaseId' and (jsonb_typeof(item -> 'releaseId') <> 'string' or length(item ->> 'releaseId') not between 1 and 300))
           or (item ? 'journalSha' and (kind <> 'salesforce' or jsonb_typeof(item -> 'journalSha') <> 'string' or (item ->> 'journalSha') !~ '^[a-f0-9]{40}$')) then
            raise exception 'invalid release target';
        end if;
        seen := array_append(seen, kind);
    end loop;
    if tg_op = 'UPDATE' then
        new.created_at := old.created_at;
        new.created_by := old.created_by;
        new.updated_at := greatest(clock_timestamp(), old.updated_at + interval '1 microsecond');
    end if;
    return new;
end $$;
create trigger fcos_release_list_entries_validate before insert or update on public.fcos_release_list_entries
for each row execute function public.fcos_release_list_validate_targets();

create table public.fcos_release_list_acceptances (
    id uuid primary key default gen_random_uuid(),
    entry_id uuid not null references public.fcos_release_list_entries(id) on delete restrict,
    target text not null check (target in ('salesforce', 'fcos')),
    revision text not null check (revision ~ '^(?:[a-f0-9]{40}|[a-f0-9]{64})$'),
    evidence_fingerprint text not null check (evidence_fingerprint ~ '^[a-f0-9]{64}$'),
    tester_id text not null check (length(trim(tester_id)) between 1 and 320),
    decision text not null check (decision in ('accepted', 'changes_requested')),
    notes text check (length(notes) <= 10000),
    created_at timestamptz not null default clock_timestamp(),
    unique (entry_id, target, revision, evidence_fingerprint, tester_id)
);

-- Lock the entry while comparing the exact reviewed revision and writing the record.
create function public.fcos_release_list_submit_acceptance(
    p_entry_id uuid, p_target text, p_revision text, p_evidence_fingerprint text,
    p_tester_id text, p_decision text, p_notes text, p_expected_updated_at timestamptz
) returns public.fcos_release_list_acceptances
language plpgsql security invoker set search_path = pg_catalog, public as $$
declare current_targets jsonb; current_updated_at timestamptz; result public.fcos_release_list_acceptances;
begin
    select targets, updated_at into current_targets, current_updated_at from public.fcos_release_list_entries where id = p_entry_id for update;
    if not found or current_updated_at is distinct from p_expected_updated_at or not exists (
        select 1 from jsonb_array_elements(current_targets) item
        where item ->> 'target' = p_target and item ->> 'revision' = p_revision
    ) then
        raise exception 'release entry or revision changed' using errcode = '40001';
    end if;
    insert into public.fcos_release_list_acceptances
        (entry_id, target, revision, evidence_fingerprint, tester_id, decision, notes)
    values (p_entry_id, p_target, p_revision, p_evidence_fingerprint, p_tester_id, p_decision, p_notes)
    returning * into result;
    return result;
end $$;

alter table public.fcos_release_list_entries enable row level security;
alter table public.fcos_release_list_acceptances enable row level security;
revoke all on public.fcos_release_list_entries, public.fcos_release_list_acceptances from public, anon, authenticated, service_role;
grant select, insert, update on public.fcos_release_list_entries to service_role;
grant select, insert on public.fcos_release_list_acceptances to service_role;
revoke all on function public.fcos_release_list_validate_targets() from public, anon, authenticated;
revoke all on function public.fcos_release_list_submit_acceptance(uuid,text,text,text,text,text,text,timestamptz) from public, anon, authenticated;
grant execute on function public.fcos_release_list_submit_acceptance(uuid,text,text,text,text,text,text,timestamptz) to service_role;

insert into public.fcos_release_list_entries (id, title, description, targets, created_by, updated_by)
values ('1fd2548c-8936-4e44-bbb8-c323b85ea5e8', 'Salesforce Invoices tab Deprecated change',
        'Production on hold.', '[{"target":"salesforce","revision":null}]'::jsonb, 'system', 'system');
