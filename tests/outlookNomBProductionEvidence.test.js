import test from 'node:test';
import assert from 'node:assert/strict';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { nomBProductionEvidence as p, assertNomBProductionReceiptContents, readNomBProductionSandbox } from '../scripts/lib/rapid-release/outlook-nom-b-production-evidence.mjs';

function fixture() {
  const data = { state: 'salesforce_nom_b_schema_sandbox_verified', candidateSha: p.candidateSha,
    fingerprint: 'de502aff9b5fb53b8bcd248c70265882a852950950c9ec02bb3c0ac4271e3f16', controllerSha: p.controllerSha,
    runId: p.sandboxRunId, environment: 'fcos-salesforce-sandbox-release', dispatcherSha: p.dispatcherSha,
    adopted: { originalClosure: 8699342131, deveeBridge: '0AfHF000007Qpaj0AC', qatBootstrap: '0AfBh000006t837KAA', qatDiagnostic: '0AfBh000006tKM3KAM' },
    devee: { bootstrap: '0AfHF000007QZz00AG', validation: '0AfHF000007RFLW0A4', deployment: '0AfHF000007REME0A4' },
    qat: { bootstrap: '0AfBh000006t837KAA', validation: '0AfBh000006tT2jKAE', deployment: '0AfBh000006tTIrKAM' },
    mirror: { pullRequest: 9, commit: p.mirrorCommit } };
  const run = { id: p.sandboxRunId, repository: { id: 1278654816 }, run_attempt: 1, status: 'completed', conclusion: 'success',
    event: 'workflow_dispatch', head_branch: 'main', head_sha: data.dispatcherSha,
    display_title: 'FCOS Salesforce metadata sandbox ' + p.sandboxManifestHash,
    path: '.github/workflows/fcos-salesforce-metadata-release.yml', actor: { id: 265701760 }, triggering_actor: { id: 265701760 } };
  return { data, run };
}
test('receipt and workflow provenance bind exact sandbox jobs and run', () => {
  const f = fixture(); assertNomBProductionReceiptContents(f.data, f.run);
  for (const alter of [
    x => { x.data.adopted.deveeBridge = 'wrong'; }, x => { x.data.adopted.qatDiagnostic = 'wrong'; },
    x => { x.data.devee.validation = 'wrong'; }, x => { x.data.devee.deployment = 'wrong'; },
    x => { x.data.qat.validation = 'wrong'; }, x => { x.data.qat.deployment = 'wrong'; },
    x => { x.data.mirror.commit = 'a'.repeat(40); }, x => { x.data.controllerSha = 'a'.repeat(40); },
    x => { x.run.conclusion = 'failure'; }, x => { x.run.run_attempt = 2; },
    x => { x.run.repository.id++; }, x => { x.run.actor.id++; }, x => { x.run.triggering_actor.id++; },
    x => { x.run.path = 'other'; }, x => { x.run.head_sha = 'b'.repeat(40); },
  ]) { const changed = fixture(); alter(changed); assert.throws(() => assertNomBProductionReceiptContents(changed.data, changed.run)); }
});
test('production reader refuses forged journal even when contents and native run match', async () => {
  const { data, run } = fixture();
  const content = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: p.sourceSandboxReleaseId,
    manifestHash: p.sandboxManifestHash, sequence: 0, previousHash: null, event: 'release.complete', data };
  const record = { id: p.sandboxReceiptId, sha: p.candidateSha, creator: { id: 41898282 }, payload: { ...content, recordHash: digest(content) } };
  const github = { pages: async () => [record], read: async () => run };
  await assert.rejects(readNomBProductionSandbox({ github }));
  record.creator.id = 1;
  await assert.rejects(readNomBProductionSandbox({ github }));
  record.creator.id = 41898282; record.payload.recordHash = p.sandboxRecordHash;
  await assert.rejects(readNomBProductionSandbox({ github }));
});
