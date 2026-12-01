-- Disposable migration replay fixture. The exact dated release rows were
-- written by the release controller, so the schema history cannot replay them.
-- The artifact digests below are synthetic.
insert into public.fcos_release_labels
    (deployment_id, build_id, commit_sha, artifact_digest, activated_at, released_at)
values
    ('dpl_8oZoEP9rWNU86kXaAWBhbk3h8Gu3',
     '8c93d70ed8e81b8bfd2a5f57dc38400c5222067dcca75b7d9f4c32b946122119',
     '47bf8ba48d2c5e8ef7f04c5567403a9088b42192',
     repeat('0', 64), '2026-11-29T02:05:35.271Z', '2026-11-29T02:05:35.271Z'),
    ('dpl_2niA89uicrZgQ22NZoxtjmoXg1TC',
     '741f5706233f105ccb7d206bdc3574144f7169a71c8b7af6b2e5887fd102e84f',
     '5adef56090fd86390ef01acb71ef7880e22b4a42',
     repeat('0', 64), '2026-11-29T16:16:38.546Z', '2026-11-29T16:16:38.546Z');
