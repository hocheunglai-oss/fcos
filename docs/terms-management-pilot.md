# T&C Management pilot

This desktop feature is off by default. It does not change quotation or STEM confirmation. The list handler is read-only. Mutations check current module access and the configured manager identity on the server.

## Before activation

1. Verify the exact FCOS application, release controller, database and approved environment. Review the migration against a disposable full schema before any live change. Keep the private bucket inaccessible to browser credentials. Establish retention, upload scanning and backup handling with IT before processing real customer files.
2. Bind FCOS_TERMS_MANAGER_ID to Vincent's verified FCOS user UUID, grant terms_management only to the pilot identity and set FCOS_TERMS_MODE to pilot in the approved test environment. Keeping the mode unset disables service access and the worker. Do not set enabled until every pilot criterion passes and Vincent separately approves wider access.
3. Configure FCOS_TERMS_AI as openai and FCOS_TERMS_MODEL only after organisational approval. The protected server transport uses OPENAI_API_KEY. Do not put secrets in the client. Review submitted excerpts, personal data, retention, usage and provider limits. Additional providers require an adapter and contract tests.
4. IT must scope Graph application access independently. FCOS_TERMS_MAILBOXES is a server-side JSON map keyed by FCOS user ID. Each entry contains own (verified profile email) and shared (assigned mailbox address array). Deny access when the identity mapping is missing. Use test mailboxes only. Configure a verified internal sender route for terms_review before allowing FCOS_TERMS_ALERTS=enabled. Customer correspondence is drafted only.
5. Verify the authenticated worker schedule and processing limits. Check queue age, approvals, retries, failed jobs and unconfirmed external operations. Inspect the original mailbox before any new draft action when the outcome is unknown. An email in Sent Items does not prove receipt.

## Validation

Run node --test tests/terms*.test.js, npm test, npm run lint, npm run typecheck, npm run build and npm run verify:performance. Run node scripts/check-terms-desktop.mjs with local Playwright WebKit after building. The desktop fixture denies network requests and writes review and help screenshots under outputs/terms.

For each pilot step record the exact build, reviewer, input version, expected outcome, actual outcome and supporting evidence. Never use a real customer as a test recipient.

- Reconcile every customer clause and annex to the source. Review Word list restarts, embedded tables and extracted PDF line breaks manually. An unreadable file needs a legible source. No automatic OCR is provided. Browser uploads are limited to roughly 3 MB before encoding.
- Verify all reference links, exclusions, entity-specific decisions, version carry-forward, impact alerts and exceptions. Check private markers are absent from external prompts, drafts and downloadable documents. The current redline reconstructs text in Word. Review the original and rendered result together before approval. Other exports are plain text.
- Exercise account linking, reassignment, discussion, alerts, role denials, acceptance and renewal dates with isolated users. Verify the mailbox allowlist, imports, actual attachments, manual sending to an internal test recipient, mismatch flags, stale approvals and reconciliation. Verify calendar calculations against the contract, including non-calendar notice periods and local cutoff times.
- Verify the existing operational screens and the read-only staging controls. Do not advance on missing evidence.

## Known limits and rollback

The pilot stores revision snapshots as JSON with separate private files and queue entries. The workspace loads all accessible records. Measure size and latency before expanding access. Review file isolation, duplicate upload recovery, concurrent approvals, processing costs and queue capacity before rollout. Optional suggestions use the selected message text and agreement clauses. Confirm the links before importing. AI coverage, related-clause changes and date findings remain advisory.

To suspend processing, disable the mode and alerts, remove module access and reconcile outstanding jobs and mailbox effects. Preserve history and documents. Use the verified FCOS rollback artifact and standard release controls. Do not drop tables as a rollback shortcut.
