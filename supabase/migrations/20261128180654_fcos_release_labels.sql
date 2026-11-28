create table public.fcos_release_labels (
    deployment_id text primary key check (deployment_id ~ '^dpl_[A-Za-z0-9]+$'),
    build_id text not null check (build_id ~ '^[a-f0-9]{64}$'),
    commit_sha text not null check (commit_sha ~ '^[a-f0-9]{40}$'),
    artifact_digest text not null check (artifact_digest ~ '^[a-f0-9]{64}$'),
    activated_at timestamptz not null check (isfinite(activated_at)),
    released_at timestamptz not null check (isfinite(released_at) and released_at <= activated_at)
);

create index fcos_release_labels_build_idx on public.fcos_release_labels
    (build_id, commit_sha, released_at);

alter table public.fcos_release_labels enable row level security;
revoke all on public.fcos_release_labels from public, anon, authenticated, service_role;
grant select (deployment_id, build_id, commit_sha, released_at)
    on public.fcos_release_labels to service_role;
