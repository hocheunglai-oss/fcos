# FCOS Codex operations

## Provider targets and boundaries

Use `config/fcosConnections.js` for provider targets and `.codex/control-policy.json` for browser profile pins. A successful metadata read confirms only the checked identity and capability. It does not prove write access. The default tool order is verified exact-target CLI, then an independently verified API or connector, then pinned Chrome for browser-only or otherwise unavailable steps.

| Provider | Routine inspection | Controlled change path |
|---|---|---|
| GitHub | Project-isolated CLI against the pinned repository and account | Feature branches and PRs for scoped changes. Use the protected workflow and exact release decision for Production. |
| Salesforce | Pinned CLI targeting DEVEE for development. Target QAT or Production only for the authorized verification. | DEVEE → verified byte-equivalent shared mirror → QAT → protected Production. QAT proceeds within an authorized release, subject to any platform gate. |
| Supabase | Verify the project ref and use disposable infrastructure for development. Dedicated read-only credentials for release-state reads. | Review forward migrations, qualify against disposable data and apply through the protected release with exact authorization. The saved SQL and migration connector prompts remain in force. |
| Vercel | Verify the team, project, deployment identity and environment before reading status or logs. | Use protected staging for exact Preview builds and separate authorization for Production alias or promotion, domain changes and sensitive environment changes. |

MCP is optional. If a future task needs a Salesforce DX MCP tool unavailable via the verified CLI, qualify a pinned version for the exact DEVEE alias and an explicit tool allowlist. Keep Production and QAT outside that registration. For a separately approved Supabase MCP, use the exact non-Production project or branch, server-side read-only mode and only the needed tools. Keep existing protected workflows as the write path. A saved connection or prompt is not a provider authorization boundary. Do not replace a denied action with a different tool or credential.

- GitHub repository: `hocheunglai-oss/fcos`
- Required GitHub account for mutations: `hocheunglai-oss`
- Vercel project: `hocheunglai-6535s-projects/fcos`
- Supabase project: `pjforfvchygdyqfcgpmw` (`FCOS`)
- Salesforce Production: `00D2x000000Ei4oEAC` (alias `source-salesforce`)
- Salesforce Devee sandbox: `00D1m0000008kioEAA` (alias `fcos-devee`, username `vincent@cosulich.com.hk.devee`)
- Salesforce QAT sandbox: `00D1s0000008lFEEAY` (alias `fcos-qat`, username `vincent@cosulich.com.hk.qat`)
- Shared Salesforce GitHub repository: `ivanyk20/fcbhk` (`src/` mirror)
- Required shared-repository GitHub account: `hocheunglai-oss` (project-isolated config `.fcos-cli/github`)
- Primary GitHub/FCOS browser profile: `Otto`
- Salesforce DEVEE/QAT browser authentication profile: `Otto`
- Salesforce Production browser authentication profile: `Vincent`
- Shared Salesforce GitHub/browser profile: `Otto`
- Google Drive market-report account: `vince.less@gmail.com`
- Google Drive market-report browser authentication profile: `Vincent`
- Google Drive market-report root: `1wzRycxzPAb42EvfhjPV22mkFwliXZv8d` (`Bunkerwire`: `19ACtDV2U9_JrV_AmRJuHL7A29-Yxini7`; `European Marketscan`: `14uXNTTleIO2K78gTEVDEAl8IfJZH4Aj1`)

Use a capable, target-locked GitHub CLI for this repository first, after verifying its exact account and repository. If the GitHub CLI identity is not exactly `hocheunglai-oss`, do not attempt a command-line push and do not change machine-wide credentials. Use an independently verified authorized GitHub connector/API instead, or stop with a clear account-mismatch message when neither route matches.

Before any Supabase, Vercel, or browser mutation, verify the target project or profile against the identifiers above. Use the verified CLI, then the approved API or connector, then pinned Chrome Remote if required.

`config/fcosConnections.js` is the canonical machine-readable source for external provider identifiers and Salesforce environment identity. API modules and operational scripts must import its helpers instead of repeating org IDs, project refs, aliases, usernames, or instance URLs. A provider-specific connection check must merge into the existing safe local status; only a complete four-provider check may replace the full snapshot.

Google Drive market reports use the dedicated `GOOGLE_DRIVE_MARKET_REFRESH_TOKEN` with the approved server OAuth client. The separate legacy XLS Report Archive is retired; local XLS downloads remain available and must not be uploaded by FCOS. For Codex operational access, use a capable, correctly authenticated target-locked CLI first, the Drive API or connector when the CLI cannot safely complete the operation or has the wrong target, and Chrome profile `Vincent` only when both non-browser routes are blocked. The FCOS server continues using its dedicated Drive API integration. Verify `vince.less@gmail.com` before authorizing and return immediately to server/API verification. Never store or expose Drive credential material.
Treat Google OAuth `invalid_grant` as revoked authorization, not as a report-parser or market-data failure. Hourly retries may continue recording the deduplicated incident, but recovery requires an explicitly authorized reauthentication and replacement of only the pinned Drive OAuth credentials.

## Browser preparation through the Otto chat

For FCOS, follow the pinned CLI/API order and Chrome profile rules. When Chrome is required and the current chat cannot control it, use the existing local Codex chat “Control Otto Chrome” (thread 01a1d27b-aa2b-7803-9288-5250fdb0eac2) to prepare the exact page, form, or prompt. The user expressly authorizes sending in-scope browser preparation requests to that chat as needed. Give the chat the target and stop point, and verify its result. Leave private authentication, secret entry, and any required approval to the user. Once prepared, tell the user only the action left for them. Provide manual navigation only if neither chat can prepare it. Never send credentials or codes between chats.

## Browser-control cleanup

- Keep browser use as the final fallback described above. When browser verification is required, track every tab and browser-control session opened by the task.
- Before the final response, close every tab opened by the task and release the browser-control session/runtime using the available browser API. Do not leave a browser session alive merely to preserve inspection state.
- After cleanup, verify that no process matching `trusted-worker.js /Users/vincex/Documents/FCOS` is consuming sustained CPU. If the current task's worker remains after its browser session is closed, terminate only that exact worker after verifying both its full command and FCOS working directory. Never terminate another project's or another active task's worker.
- If cleanup cannot be completed safely, report the remaining worker and exact next step instead of presenting the task as fully finished.

## Performance reviews during long-running work

- Treat the user's elapsed-time priority as an implementation requirement. Before scaling a repetitive workflow, measure one representative batch: elapsed time, provider calls, database requests, rows loaded, and verified outcomes.
- Review the implementation proactively after the first batch, at phase boundaries, and roughly every 15 minutes of sustained repetitive work. Review sooner when throughput is materially below the estimate, the same failure repeats, or repeated scans, reads, manual steps, or retries dominate the work.
- Normally spend 2–5 minutes on a focused review, then make the smallest safe improvement within the authorised scope without waiting for the user to request it. Use more time when a material financial or security risk requires it; avoid repeated planning and duplicate reviews.
- Prefer complete saved evidence, fresh reads of changed records and required dependencies, bulk provider reads, bounded concurrency, efficient audited transactions, and automatic progression through already-approved unchanged batches. Do not re-read a whole backlog for each small batch unless a documented correctness dependency requires it.
- Preserve exact identities, approval fingerprints, ownership, financial and settlement checks, quota reserves, cancellation, durable intent and uncertain-outcome readback. Performance improvements must not expand financial authority or silently mark unresolved records complete.
- After an improvement, run one focused correctness and throughput check, record the before/after result, and resume the saved continuation point. Repeat completed checks only after relevant changes or failures; retain required migration and exact-commit release checks.
- Pipeline independent batch preparation with execution: while an approved batch is applying, use complete saved evidence to classify the next disjoint batch, resolve its dependencies, build a business-readable review, and estimate its call budget. Do not wait for the current batch to finish before starting this preparation.
- Keep at most one prepared batch per independent action category ahead of execution. Reuse its saved work, then recheck changed records, exact evidence fingerprints, required dependencies and shared quota before approval or application. Keep Contact creation, draft creation and link-only approvals separate.
- Preparation may run concurrently through bounded read-only work and local analysis; financial application remains serialized by the existing durable locks. Avoid duplicate provider reads and do not consume another batch's reserved verification capacity. A preparation agent must never grant an approval or start the next batch on its own.


## Xero sales invoice presentation

- Effective 30 September 2026, keep new eligible sales invoices in one summary line: quantity 1, the full invoice total including all verified products and charges, and INVOICE d/M/yyyy using Buyer Invoice Date.
- Retain the approved common account and NONE tax; approved petroleum sales use 41100 Trading Sales / NONE. Mixed accounts or incompatible tax require a specific Finance exception, never silent reclassification.
- Preserve source product, quantity and charge evidence, existing Xero invoice and bill details, accepted link fingerprints and financial controls. Supplier bill presentation is unchanged.
- A presentation instruction is not approval to create drafts, send invoices, post payments or alter allocations. Refresh changed draft proposals and bind creation approval to their exact new evidence.


## Codex development, isolation and verification

- Effective 4 October 2026, the user grants standing approval for actions within explicitly authorised FCOS tasks and the pinned project connections, including in-scope releases, provider setup and credential cleanup. Apply this approval automatically instead of repeating conversational permission requests. Verify the concrete target, final source and required evidence before each action, and retain business/financial scope fingerprints, durable locks and release checks. Do not impose a separate personal GitHub click as an FCOS policy requirement. Reuse valid direct human authorization from this chat for the exact action and target, and perform eligible agent actions through the verified CLI or API. Honour actual platform-enforced approval boundaries and private credential-entry requirements; do not represent an agent action as a personal human review. This project approval does not change machine-wide settings or add unrelated work to the task.
- For authorised FCOS work in `hocheunglai-oss/fcos`, the user grants standing approval for routine GitHub decisions. Complete eligible PR and workflow approvals through the verified CLI or API as soon as the exact revision and required checks pass. When an action already has exact authorisation, apply its eligible GitHub approval without asking the user to repeat it. Protected Production go-live and any other action that independently requires exact authorisation retain that requirement. Respect GitHub-enforced reviewer and authentication rules and identify agent actions as delegated.
- Inherit the global quality-first model-routing and remaining-usage-reserve policy. It governs model selection, reasoning effort, and usage thresholds for FCOS work.
- For an authorized development task, complete in-scope code, tests, draft PRs and verified Preview work without unnecessary stops. Production release or promotion, live database changes, financial actions, customer sending and credential replacement require explicit human authorization for the exact action and target. Reuse existing valid authorization; do not request it again merely because a task moves to another phase. Existing financial fingerprints, locks, approvals and release gates remain mandatory.
- Use the FCOS workspace sandbox with on-request approval and automatic review. Effective 4 October 2026, the user grants standing approval for Supabase operations within the authorised FCOS task and the pinned project `pjforfvchygdyqfcgpmw`; do not repeatedly request conversational approval for those operations. Use automatic approval where the runtime or connector supports it, and honour any platform-enforced approval boundary. This standing approval does not expand the task scope, approve Xero financial actions, or replace identity checks, application permissions, audited migrations, verification, and release gates. Do not change machine-wide approval settings or bypass connector protections.
- Start each independently edited concurrent task in a separate FCOS worktree. Give each chat and delegated worker clear file ownership, inputs and acceptance criteria; do not concurrently edit overlapping files. Keep at most two active delegated agents per FCOS chat, and delegate only when it improves elapsed time or verification quality.
- Preserve the unfinished main checkout and unrelated work. Choose the intended task base explicitly, and transfer only needed uncommitted changes with reviewable evidence. Never reset, stash, clean, commit or publish another task's changes to make a worktree convenient. A settings rollout may update these shared control files in place when explicitly authorized.
- Before editing a new FCOS worktree, carry over the current FCOS AGENTS.md and .codex controls using the canonical project's .codex/setup.mjs. It verifies the shared Git repository, refuses conflicting local control edits, and does not copy credentials, .env files or other application changes. Reload the chat after copying config if it was started before those controls existed. Existing selected model and permission modes can override saved defaults; verify the composer controls.
- During editing, run meaningful focused checks for the affected behavior. Preserve results with the exact source or commit hash, dependency lock hash, runtime/tool version, target environment, command, time and outcome. A failed, missing or mismatched proof cannot be reused. Keep evidence in the task's outputs directory, without credential values.
- Reuse successful checks only while their relevant source, dependencies, runtime, configuration and environment assumptions remain unchanged. New relevant edits, failures, changed provider identity, expired authentication or required fresh live readback invalidate the affected proof. Do not repeat completed checks solely because the chat resumes, a helper stops, or unrelated files change.
- Run all project-required release checks against the final candidate, retaining exact-commit Preview, migration, compatibility, performance and authenticated browser requirements. Local fixtures or focused tests do not replace required live evidence. Preserve successful Salesforce source-tree validation job IDs and resume rules above.
- Measure a representative batch or check before scaling repeated work. Record elapsed time and provider calls, then reduce duplicate reads and unnecessary full-suite runs without dropping required checks. Continue from the saved verification and promotion stage when evidence remains valid.
- Use the configured setup command to install locked dependencies for a new worktree. Do not automatically run the full build, test suite, release gate, provider authentication, live migrations or deployments during setup. The local environment actions are conveniences, not authorization to release or alter live records.

## Rapid release and autonomous improvement

- On every goal continuation, resume the highest-priority authorized action that can advance. If an item is waiting for approval, private input, or a provider operation, record its exact prerequisite, last verified checkpoint, and the event that makes it eligible to resume. Start the next independent action in the same turn, including qualification or protected staging when eligible, and check in-flight operations at meaningful milestones. On return, refresh only evidence affected by the wait. Preserve exact approval requirements and serialize shared writes. Treat the goal as blocked only when no independent item can advance and the goal's blocked audit passes.
- Follow `docs/rapid-release.md` for the qualified ordinary release path: quality, stage-and-smoke, then one exact protected go-live decision. Controller installation is not activation; preserve old fences and unknown outcomes until the reviewed handover completes.
- Start from freshly verified Production source in a clean worktree; pin application and trusted controller independently. Preserve unrelated pending features, dirty Apex and untracked migrations. Qualify controller changes separately.
- Select checks from the actual Production-to-candidate difference. Frontend-only work must not invoke Salesforce/mirror, Xero verification or migrations. Broaden relevant checks for authentication, financial, shared dependency, schema and unknown changes.
- Build once without deployment credentials. Verify the exact prebuilt artifact and stage it with Production runtime settings without the live alias. Apply request-scoped staging restrictions before authentication or dispatch. Retain affected desktop, restricted-access and relevant normal-role coverage.
- Capture obstacles once and autonomously diagnose/repair in-scope issues in isolation. Consult only matching verified recipes; two failed attempts change strategy. Disable failed recipes, preserve successful upstream work and original provider operations, invalidate only affected evidence, and never hot-patch an executing controller. Source changes receive refreshed checks and exact authorization.
- Persist non-secret intent before provider submissions in append-only Deployment objects. Serialize Production without cancelling active writes. Unknown outcomes require original-operation readback, never blind retries. Keep private financial evidence/locks unchanged. Roll back automatically only with fresh compatibility proof and while this release is current; never destructively roll back schema.
- Report actual verified improvement, repair time and measured savings at phase completion. Do not invent savings, rewrite timestamps, weaken checks, expand permissions or treat provider logs as authority. Preserve progress and report a new-authority/credential/external-recovery dependency once.

## Release failure review

- For every FCOS release or deployment workflow failure, preserve the original operation and first use GPT-6.2 Astra at High to review the exact source revision, failed stage, provider diagnostics, and fresh readbacks proving whether writes occurred. Record the confirmed cause and add a focused regression check or fail-fast guard to the affected deployment workflow before retrying. Reconcile uncertain outcomes by reading the original operation; never blindly rerun it. If Astra High is unavailable, state that limitation and use the highest supported effort without claiming an Astra review.
