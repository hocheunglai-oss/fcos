# FCOS development controls

Saved project defaults use workspace-write, on-request approval and automatic review. Sensitive SQL/migration actions retain human review. Existing chats keep their selected model and permission mode; saved files do not prove active composer settings.

Start each independently edited task in a separate worktree from an explicitly verified base. Preserve the unfinished canonical checkout and unrelated work. Run the canonical setup command from the worktree:

```sh
node /Users/vincex/Documents/FCOS/.codex/setup.mjs
```

Setup verifies the repository and versioned control hashes, refuses conflicting local edits or symlinked control files, and installs locked dependencies for Node 24 when needed. It copies only approved controls and saved environment definitions. It never copies credentials or application changes and never authenticates, tests, migrates or deploys. `--check-only` makes no changes; `--controls-only` skips dependency installation. Reload a chat started before setup to load its project defaults.

```sh
npm run verify:controls
node .codex/setup.mjs --check-only --controls-only
npm run release:readiness
```

These are local checks. `npm run connections:doctor -- --no-publish` is a separate provider probe. It contacts configured providers and can refresh saved local status. The doctor has no `--read-only` mode.

Run the local release preflight from the canonical FCOS checkout before dispatching a release or controller handover. It uses the project-isolated GitHub CLI and reports active release runs. Supply any unresolved original run recorded by the owning release and pass only the receipt flags relevant to the selected path.

```sh
node .codex/release-preflight.mjs --original-run <run-id>
node .codex/release-preflight.mjs --handover --inventory <reviewed-inventory.json> --setup-receipt <setup-receipt.json>
node .codex/release-preflight.mjs --salesforce-mirror --mirror-receipt <mirror-receipt.json>
```

The preflight reads GitHub run state and secret metadata, along with local receipt timestamps. Exit code 2 means a blocker and 3 means manual reconciliation or missing expiry evidence. A terminal original run still needs its provider effects and journal reconciled. The preflight does not qualify a controller, attest credential usability, or replace exact Production go-live approval.

Read-only diagnostics describe cached/local tooling evidence, explicitly labelled as unverified live state. Normal verification probes current tooling access without publishing a live attestation. Application runtime connectivity is a separate authenticated, non-refreshing probe. Secret values stay in protected provider storage.

Use the verified CLI first, then a verified provider API or connector. Use Chrome only for steps they cannot complete. Require one extension matching the pinned top-level profile name and reject conflicting metadata. Respect any stricter active session requirement. Verify the provider identity separately. Close owned tabs and release the runtime.

The saved connection profiles are in `chromeRemoteProfiles` in [control-policy.json](control-policy.json). The setup command copies these defaults to new worktrees, and `npm run verify:controls` reports the saved mapping. For the Outlook pilot use `profileForConnection(profiles, connection)` with the exact original connection identifier. The saved key is a SHA-256 fingerprint of that identifier. Unknown accounts have no match.

`temporarySalesforceSeatSwaps` records standing approval for scoped FCOS testing in DEVEE and QAT. Follow the identity, dependency, and restoration checks in [AGENTS.md](../AGENTS.md) before using it. Private sign-in and Production approval retain their existing requirements.

Development proceeds through focused tests, draft PR/quality CI, immutable exact-commit Preview READY, provider/runtime parity and protected authenticated workflow evidence. `npm run release:readiness` provides a local exact-source report and identifies missing release evidence; it does not contact providers or authorize a release. A successful Preview or green CI does not authorize Production.

Follow [the rapid release procedure](../docs/rapid-release.md). Verify the active controller and application independently. Qualify the exact source, stage the verified build without assigning the live domain, and complete authenticated checks. Obtain exact Production authorization before promotion. Observe the promoted deployment for five minutes. Preserve separate migration, financial and credential approvals. Salesforce promotion follows DEVEE, verified shared mirror, QAT and Production in that order.

The control-policy revision binds the complete configuration, setup and validation files. When an authorized control edit changes one of them, update the revision and hashes together and run `verify:controls`. Do not update hashes merely to conceal unexpected drift. Mobile development remains suspended.

### Revision 11 setup

Run the canonical setup with `--check-only --controls-only` before installing dependencies. The two reviewed revision 5 templates at main 11995fde and app bef66450 may upgrade when the differing files match the tracked bytes and Git reports no edits. Other existing divergent templates require review. Keep local synchronization changes separate from application commits. Use the original immutable Git tree for release proofs.

Dependency setup rejects linked node_modules and .fcos-cli paths including broken links. Preserve shared targets and use a clean checkout for new installs. Both environment entries remain synchronized for compatibility. Connection profiles must match the exact approved mapping.

### Revision 12 dependency storage

Fresh installs still run npm ci. On macOS the canonical setup can share storage blocks with matching regular dependency files in another registered FCOS worktree. It requires matching project and installed lockfiles, identical contents and compatible metadata. Each clone has a separate inode. No source install is modified. Without a match, leave the ordinary installation in place. Check-only, controls-only and already current setups never run compaction. The reviewed revision 11 template is also eligible for setup synchronization.

### Revision 13 scoped instructions

The root routes Salesforce, Supabase, and desktop tasks to their own guides. Provider and release procedures are in [Codex operations](../docs/codex-operations.md). Setup verifies and copies the root, scoped guides and runbook as one control revision. Clean revision 12 worktrees can upgrade through the reviewed template. A conflicting local edit or linked guide directory stops setup before any files are written. Existing chats may need a reload to pick up the new guidance.
