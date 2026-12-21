import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { verifyCurrentNomBSandboxEvidence } from '../scripts/lib/rapid-release/outlook-nom-b-preview-sandbox-evidence.mjs';

const source = '3dc467884e8f06c9fdbdbe3fbe15d9a8b77566c4';
const manifestHash = 'a'.repeat(64);
function fixture() {
  const data = { state: 'salesforce_nom_b_schema_sandbox_verified', candidateSha: source,
    fingerprint: 'de502aff9b5fb53b8bcd248c70265882a852950950c9ec02bb3c0ac4271e3f16', runId: 555,
    controllerSha: '6e33789086de632ab2f0950ac61d2c7c4b09f801', environment: 'fcos-salesforce-sandbox-release', dispatcherSha: 'c'.repeat(40),
    devee: { validation: '0AfHF000007OjSz0AK', deployment: '0AfHF000007OjSz0AL' },
    qat: { validation: '0AfBh000006r908KAA', deployment: '0AfBh000006r908KAB' },
    mirror: { pullRequest: 9, commit: 'b'.repeat(40) } };
  const content = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: 'nom-b-qat-invoice-fixture-continuation-dec21',
    manifestHash, sequence: 0, previousHash: null, event: 'release.complete', data };
  const record = { id: 123, sha: source, creator: { id: 41898282 }, payload: { ...content, recordHash: digest(content) } };
  const run = { id: 555, repository: { id: 1278654816 }, run_attempt: 1, status: 'completed', conclusion: 'success',
    event: 'workflow_dispatch', head_branch: 'main', head_sha: 'c'.repeat(40), display_title: 'FCOS Salesforce metadata sandbox ' + manifestHash, path: '.github/workflows/fcos-salesforce-metadata-release.yml',
    actor: { id: 265701760 }, triggering_actor: { id: 265701760 } };
  return { record, run, receipt: { id: 123, manifestHash }, github: { pages: async () => [record], read: async () => run } };
}
test('requires the exact native complete sandbox chain and successful producing run', async () => {
  const f = fixture();
  await verifyCurrentNomBSandboxEvidence(f);
  for (const alter of [
    x => { x.receipt.id++; }, x => { x.record.creator.id = 1; }, x => { x.record.payload.data.state = 'other'; },
    x => { x.run.conclusion = 'failure'; }, x => { x.run.path = 'other'; }, x => { x.run.run_attempt = 2; },
    x => { x.run.head_branch = 'other'; },
  ]) {
    const changed = fixture(); alter(changed);
    await assert.rejects(verifyCurrentNomBSandboxEvidence(changed));
  }
});
