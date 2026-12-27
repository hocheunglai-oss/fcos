import assert from 'node:assert/strict';
import test from 'node:test';
import { originalNomBBridgeChain } from './fixtures/nom-b-bridge-original-journal.mjs';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { collectRapidJournalState } from '../scripts/lib/rapid-release/handover-adapter.mjs';
import { handoverDigest } from '../scripts/lib/rapid-release/handover.mjs';
import { DeploymentJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import { DISABLED_REVIEW_QUALIFICATION_ID, EXCEPTION_REVIEW_LIVE, NOM_B_BRIDGE_RECOVERY_QUALIFICATION_ID,
  REVIEW_RELEASE, requireTradeFxRuntimeAdmission } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const options = {
  controllerSha: 'a'.repeat(40), candidate: REVIEW_RELEASE.candidate, previous: EXCEPTION_REVIEW_LIVE,
  releaseId: NOM_B_BRIDGE_RECOVERY_QUALIFICATION_ID, paths: [],
  moduleInventory: [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' }],
  publicEnvironment: { VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' },
};
const manifest = createManifest(options);
const actorIds = [41898282];
const records = () => originalNomBBridgeChain().map(row => ({ ...row, creator: { id: actorIds[0] } }));
const audit = (rows, plan = manifest) => collectRapidJournalState({ pages: async () => rows, manifest: plan, actorIds });
const admit = (rows, plan = manifest, qualification = true) => new DeploymentJournal({
  github: { pages: async () => rows }, actorIds, releaseId: plan.releaseId, manifestHash: digest(plan),
  handoverQualification: qualification,
}).assertNoUnresolvedOtherRelease();

test('the NOM B recovery controller must qualify against the unchanged live application', async () => {
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /QUALIFICATION_ONLY/);
  assert.throws(() => createManifest({ ...options, previous: { ...options.previous, sha: 'b'.repeat(40) } }),
    /SCOPE_INVALID/);
});

test('only the recovery qualification admits the pending DEVEE job, retaining all six records in the audit', async () => {
  const rows = records();
  const state = await audit([...rows].reverse());
  assert.equal(state.digest, handoverDigest(rows.map(r => r.payload)));
  assert.equal(state.unresolvedProduction, 0);
  await admit(rows);
  await assert.rejects(admit(rows, manifest, false), /EARLIER_RELEASE_OUTCOME_UNRESOLVED/);
  const other = createManifest({ ...options, releaseId: DISABLED_REVIEW_QUALIFICATION_ID });
  assert.equal((await audit(rows, other)).unresolvedProduction, 1);
  await assert.rejects(admit(rows, other), /EARLIER_RELEASE_OUTCOME_UNRESOLVED/);
});

test('a changed checkpoint ID or rehashed job never qualifies for this exception', async () => {
  for (const change of [row => { row.id++; }, row => {
    row.payload.data.job.id = '0AfHF000007SmVV0A1';
    const { recordHash, ...body } = row.payload;
    row.payload.recordHash = digest(body);
    assert.notEqual(row.payload.recordHash, recordHash);
  }]) {
    const rows = records();
    change(rows.at(-1));
    assert.equal((await audit(rows)).unresolvedProduction, 1);
    await assert.rejects(admit(rows), /EARLIER_RELEASE_OUTCOME_UNRESOLVED/);
  }
});
