alter table public.fcos_release_labels
    add column notes jsonb
    constraint fcos_release_labels_notes_shape check (
        notes is null or (
            jsonb_typeof(notes) = 'object'
            and notes ?& array['title', 'changes']
            and jsonb_typeof(notes -> 'title') = 'string'
            and jsonb_typeof(notes -> 'changes') = 'array'
            and octet_length(notes::text) <= 8192
        )
    );

grant select (notes) on public.fcos_release_labels to service_role;

-- Restore the two published notes from exact Production release receipts.
-- Neither release identity nor either timestamp is changed.
do $$
begin
    update public.fcos_release_labels
    set notes = '{"title":"Hong Kong release labels","changes":["Show FCOS release dates and go-live times in Hong Kong time.","Copy the exact build and deployment details from Settings when reporting an issue."]}'::jsonb
    where deployment_id = 'dpl_8oZoEP9rWNU86kXaAWBhbk3h8Gu3'
      and build_id = '8c93d70ed8e81b8bfd2a5f57dc38400c5222067dcca75b7d9f4c32b946122119'
      and commit_sha = '47bf8ba48d2c5e8ef7f04c5567403a9088b42192'
      and released_at = '2026-11-29T02:05:35.271Z'
      and notes is null;
    if not found then
        raise exception 'First dated release receipt must match before backfill';
    end if;

    update public.fcos_release_labels
    set notes = '{"title":"Version Audit Trail","changes":["Show the verified Hong Kong go-live time in the audit trail.","Show dated release notes above the original version history."]}'::jsonb
    where deployment_id = 'dpl_2niA89uicrZgQ22NZoxtjmoXg1TC'
      and build_id = '741f5706233f105ccb7d206bdc3574144f7169a71c8b7af6b2e5887fd102e84f'
      and commit_sha = '5adef56090fd86390ef01acb71ef7880e22b4a42'
      and released_at = '2026-11-29T16:16:38.546Z'
      and notes is null;
    if not found then
        raise exception 'Version Audit Trail release receipt must match before backfill';
    end if;
end
$$;
