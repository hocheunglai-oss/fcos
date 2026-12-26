# FCOS Salesforce development

This file sits above the Salesforce metadata tree. Use the repo's pinned Salesforce CLI and connection policy. Verify the org, actor and sandbox flag before retrieving or changing metadata. Run focused Apex tests in DEVEE from an explicitly verified target before promotion. For routine releases use the protected preflight and timing procedure in `docs/rapid-release.md` from the verified release checkout.

Before any Salesforce metadata mutation, verify the exact org ID, username where pinned, and sandbox flag. DEVEE is the only development/source environment. Make and verify every Salesforce code or configuration change in DEVEE first; do not develop independently in QAT or Production.

Reuse existing verified Salesforce CLI sessions for queries, metadata, and Apex tests. For role-specific backend tests, prefer test-scoped Apex `System.runAs` with the required profile and permissions before provisioning a browser user. Use Chrome Remote only for the authentication or visual verification step that requires it. Verify `Otto` for DEVEE or QAT and `Vincent` for Production, then return to CLI or API verification. Never store, inspect, export, or attest browser credentials or passkey material. For shared GitHub mirror authentication in Otto, verify `hocheunglai-oss` and the exact mirror repository.

For an authorized FCOS test, temporary Salesforce seat swaps in the pinned DEVEE and QAT sandboxes have standing approval. Read `temporarySalesforceSeatSwaps` in `.codex/control-policy.json` and proceed without asking for seat-swap approval again. Use the designated test account and verify both exact users, license availability, and the original seat holder's active work and job dependencies. Prepare the fixture, sign-in route, and restoration before making the swap. Use the existing guarded write and readback procedure, keep the swap limited to the test window, and restore and verify the original seat and prior access state on success, failure, or safe cancellation. This approval covers the temporary seat transfer and restoration. Other access changes, private sign-in, and exact Production approval retain their existing requirements.

The mandatory Salesforce promotion order is:

1. Deploy and verify the complete owned metadata tree in DEVEE.
2. Synchronize the byte-equivalent DEVEE source to the shared Salesforce GitHub repository.
3. Promote the same verified source from DEVEE to QAT and verify it there.
4. Promote the same verified source from QAT to Production and verify it there.

Never skip or reorder these stages. The shared Salesforce repository represents DEVEE only and must never be synchronized independently from QAT or Production. Production remains the FCOS runtime environment, but it is not a development source.

If a Salesforce change causes a deployment failure, test failure, or unexpected behavior, stop promotion and identify the problematic DEVEE change. Salesforce deployments must be all-or-none. Restore every affected environment to the last known working source in reverse promotion order where necessary. If the change originated in DEVEE, restore DEVEE and synchronize the reverted DEVEE source to the shared repository before promotion resumes. Never introduce an independent fix directly in QAT or Production.

Every DEVEE-deployed Salesforce metadata change must also be published byte-for-byte from `force-app/main/default/` into the established `src/` layout of `ivanyk20/fcbhk` before QAT promotion. Require the pinned `hocheunglai-oss` identity with write access to the mirror. Hosted publication requires a GitHub App user token scoped to that repository. Preserve unrelated shared-repository files, and update the current open draft PR or create a new draft PR when none is open. The publication command must require a fresh, successful DEVEE deployment proof for the exact source-tree hash. A Salesforce promotion is not complete until `npm run salesforce:mirror:verify` passes. Never merge the shared PR unless the user explicitly requests it.

## Salesforce promotion performance and resume policy

- Run focused DEVEE validation for changed Apex and metadata before the full promotion. Resolve schema, field-access, validation-rule, and baseline-test drift there before starting a complete run.
- Require LF line endings throughout `force-app/main/default/` before deployment. Byte-equivalent mirror verification must pass before QAT; do not discover line-ending normalization after a full test suite.
- A new-schema cutover uses a small reviewed bootstrap manifest before the complete package: `NoTestRun` in DEVEE/QAT and `RunRelevantTests` in Production. Assign the data/FLS permission after bootstrap, then run `RunLocalTests` once for the complete package. Never run the full suite merely for a schema-only bootstrap.
- Preserve every successful validation and deployment job ID with the exact source-tree hash. If the CLI wrapper stops after a successful validation, quick-deploy that same job. Do not repeat validation.
- When a downstream stage fails and `force-app/main/default/` has not changed, resume at that failed environment after rechecking upstream deployment reports, the DEVEE source hash, the shared mirror, org identity, and permissions. Do not rerun completed DEVEE or QAT stages.
- Restart from DEVEE only when the authoritative Salesforce source tree changes. Script, documentation, FCOS frontend, Supabase, or deployment-orchestration changes do not invalidate an already successful Salesforce source hash.
- Prefer a targeted configuration correction and focused tests for confirmed environment drift, then resume the pending environment. A targeted correction must still originate in DEVEE, update the shared draft PR byte-for-byte, and pass through QAT before Production.
