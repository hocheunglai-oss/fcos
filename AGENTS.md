# FCOS project rules

## Choose the relevant guidance

- Salesforce metadata, Apex, LWC, DEVEE, QAT or mirror operations → `force-app/AGENTS.md`.
- Supabase SQL, RLS or migrations → `supabase/AGENTS.md`.
- FCOS desktop, Dashboard or frontend → `src/AGENTS.md`.
- Provider access, browser handoffs, finance, long-running work or release execution → the relevant section of `docs/codex-operations.md`.
- Protected release → `docs/rapid-release.md` from the verified release checkout, and the active workflow it names. If the local checkout predates that runbook, read it from verified protected main.

Read the relevant guide even if the session starts at repo root. For work spanning domains, apply each relevant guide. Local guides never override provider controls or approval scope.

## Identity, access and secrets

- Verify the exact account, repository, project, org, environment and operation. Use a target-locked CLI first, an independently verified provider API or connector second, and pinned Chrome last. Stop on a mismatch or denied action. Never switch tools or credentials to bypass denial.
- `config/fcosConnections.js` is canonical for provider identifiers. Scripts and APIs import its helpers. Refresh one provider's safe status without replacing the full four-provider snapshot.
- Before Chrome, read the connection pin in `.codex/control-policy.json` and call `agent.browsers.list()`. Require one extension whose top-level `profileName` matches and whose metadata agrees when present. Honor stricter active instructions. Stop before listing tabs on missing, conflicting, or ambiguous identity. Verify the provider account and target separately.
- Use Control Otto Chrome (thread `01a1d27b-aa2b-7803-9288-5250fdb0eac2`) for authorized browser-only preparation when this chat cannot control the pinned browser. Leave private sign-in and input to the user. Close only task-owned tabs and release control.
- Keep credentials and auth URLs out of chat, logs, commits, and handoffs. Use existing pinned Keychain or protected provider stores through their approved helpers. Do not inspect unrelated credential files, change machine-wide credentials, or add broad provider access to make a task runnable.
- Use the workspace sandbox and automatic review for eligible work. Routine in-scope PR and staging actions reuse standing approval. Exact Production promotion, live database writes, financial actions, customer sending and credential replacement require the existing explicit authority. Preserve enforced platform decisions and private entry.

## Ownership and worktrees

- FCOS Release Desk owns shared release writes and Production decisions. Confirm the current owner and exact checkpoint in `progress.md` or the release journal. Independent preparation can run in parallel. Do not duplicate workflow dispatches or mutate a shared environment while another owner is active.
- Prefer the runnable published FCOS Cloud environment. Use local access for signed-in browser work, device-bound authentication or local files. Keep one owner and an isolated worktree per independently edited task. Preserve unrelated work and do not reset, stash, clean, or publish it.
- Use the canonical `.codex/setup.mjs` for a new worktree. Review conflicts rather than replacing local controls. It copies approved guidance and installs locked dependencies. Setup grants no provider authority. Reload a session started before setup when needed.
- Store stable project rules in the repo, current queue and ownership in `progress.md`, and exact evidence with the task or release receipt. Hand off with the base, candidate, checks, run and attempt, blocker and next action. Recheck live facts and keep private data out of the handoff.
- Follow global model and remaining-usage rules. Keep at most two active delegated agents per FCOS chat, with independent scoped ownership.

## Development and release

- Run focused checks for changed behavior. Use the exact-source proof and the active release path for protected staging. Reuse valid tests, builds and jobs. Record their source, dependencies, runtime, target, command, time and outcome.
- Salesforce promotion always follows DEVEE → verified byte-equivalent shared mirror → QAT → Production. Verify org identity before writes. Never develop directly in QAT or Production. Temporary scoped DEVEE/QAT seat swaps retain their existing guarded standing approval and restoration requirement.
- Start release work from verified live source and pin the active controller independently. Build once without deploy credentials. Verify exact protected staging and scope before asking for the final Production decision. Green CI or an available connector does not authorize promotion.
- Serialize release writes, record intent, and reconcile original provider effects before retrying. Keep successful upstream receipts. On workflow failures use the existing Astra review and focused regression procedure in `docs/codex-operations.md`. Never hot-patch an executing controller.
- Record preflight-to-gate, approval wait and approval-to-installed timing. Advance independent authorized work while a task waits. Preserve all current holds and existing financial, schema and compatibility safeguards.
- Keep mobile work suspended. Preserve the Dashboard STEM XLS format. Keep Xero work within current authority and holds. Detailed rules are in the relevant guides above.
