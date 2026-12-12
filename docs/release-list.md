# FCOS Release List

Open **Settings → Release List**. The live scheduler checks for verified deployments every ten minutes. Administrators can edit the title, summary, test steps, tester name or team, and a QAT STEM link. Assignment is a label only. Grant the **Release List QAT tester** capability through People & Access separately.

Open the test environment and follow the instructions. Choose **Pass testing** or **Request changes**, enter notes, then choose **Save outcome**. Cancel leaves the decision unrecorded. Updating the testing details while a tester is reviewing them requires a reload. Production approval and deployment remain separate.

## Automatic discovery

The authenticated live-only schedule reads the pinned public GitHub deployment journals. Every scan overlaps the previous successful checkpoint by 15 minutes. The initial checkpoint starts at migration time. Older unbound entries remain untouched. The scheduler neither guesses matches by name nor imports all release history. A failed request or incomplete page scan leaves the checkpoint in place. Investigate before advancing a backlog over 500 events per feed.

A matching event triggers a second read of the exact source revision. FCOS verifies the full journal before inserting a row. Existing entries with the same system, release reference, revision and journal commit retain their descriptions and outcomes. The initial title uses the commit subject when available. The administrator supplies business instructions and any synthetic test STEM. The list derives status on read and rechecks evidence on submission. Technical details are read-only.

## Evidence setup

The public FCOS deployment journal can be read without a credential. Public reads are pinned to the repository ID and the GitHub Actions publisher. The list briefly caches public reads, and recording acceptance always checks GitHub again. Missing or mismatched evidence leaves a target awaiting verification. A repository-scoped read credential with the reviewed explicit publisher allowlist is optional if more read capacity or a separate protected publisher is required.

- FCOS target. Discovery reads the full application commit SHA and rapid release ID. FCOS reads the immutable release journal, verifies the chain, and ties staging smoke, Production approval and live observation to the same deployment. The Production hold stays visible through QAT acceptance.
- Protected Salesforce metadata workflow. Discovery uses its reviewed fingerprint as the revision, its journal release ID as the release reference, and the exact candidate SHA as the journal commit. FCOS verifies the sandbox workflow's journal from DEVEE through the shared mirror and QAT. The reviewed fingerprint binds the owned metadata tree and the reviewed package. A Salesforce-only entry needs no FCOS build or deployment.
- Salesforce runner with a separate evidence publisher. Discovery uses the owned metadata tree hash, the reviewed Salesforce release fingerprint as the release reference, and the commit used to store its evidence. The reviewed Salesforce runner can publish after native DEVEE and QAT verification and the byte-equivalent shared mirror check. The Production receipt requires the same source and a successful authorized Production deployment with current inventory readback. A Salesforce-only entry needs no FCOS build or deployment.
- For the reviewed Salesforce runner, use the release owner's existing publisher adapter or configure `FCOS_SALESFORCE_RELEASE_LIST_JOURNAL_SHA` and `FCOS_SALESFORCE_RELEASE_LIST_PUBLISH_TOKEN` in the protected runner. The publisher writes evidence to the dedicated GitHub deployment journal without creating an application deployment or changing release authority. Verify the publisher ID matches the reviewed reader allowlist.

## Qualification

Apply the migration first in an isolated test database. Verify access as an administrator, a designated tester and an ordinary user. Exercise the verified Salesforce and FCOS test receipts, accept a QAT deployment, then change the revision and confirm that prior acceptance no longer advances the entry. Verify held, exactly approved and live-verified statuses. The seeded Invoices tab item starts with Production held and no claimed sandbox deployment.

### Isolated Preview database replay

A newly linked Preview with no copied data can stop at the historical release-audit notes migration (`20261129172301`). The backfill checks for two specific published release rows. Those rows do not exist in an empty Preview.

Use the existing disposable replay fixture only after control-plane readback confirms the exact non-default branch, its FCOS parent, its Git branch, and `with_data=false`. Confirm the last applied migration is `20261128180654`, the labels table is empty, and its `notes` column is absent. Load the fixture through `releaseAuditReplayFixture` so the migration digest is checked. Seed only those two fixture rows in one transaction with a lock on the labels table and verify the exact result before asking Supabase to resync the same Git-linked branch. Confirm the Supabase Preview check passes and the Release List schema exists. The fixture is for reproducible testing and must stay out of Production and Release List evidence.
