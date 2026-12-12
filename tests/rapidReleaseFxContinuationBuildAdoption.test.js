import test from 'node:test';
import assert from 'node:assert/strict';
import { fxBuildAdoptionRunId, isFxRuntimeContinuationBuildAdoption, sameRecoveredFxBuild } from '../scripts/lib/rapid-release/fx-verified-build-adoption.mjs';
import { stemFixedPaymentLayoutReleaseId, stemFixedUnitSuccessorId } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const manifest = () => ({
  releaseId: 'rapid-61b883c04f0e-fx-runtime-continuation', runtimeProfile: 'eur-hkd-signed-continuation-v1',
  candidate: { sha: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead' },
  previous: { sha: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead', deploymentId: 'dpl_6rNAoPh7S6VpdUobRYgvpy2A8nxG' },
  paths: [], prerequisites: null, selection: { salesforce: false, database: false },
});

test('continuation build adoption is restricted to the exact live restore scope', () => {
  const valid = manifest();
  assert.equal(isFxRuntimeContinuationBuildAdoption(valid), true);
  assert.equal(fxBuildAdoptionRunId(valid), 47380340576);
  for (const changed of [
    { releaseId: 'rapid-another-release' }, { runtimeProfile: 'eur-hkd-signed-runtime-v1' },
    { previous: { ...valid.previous, deploymentId: 'dpl_wrong' } },
    { candidate: { sha: 'a'.repeat(40) } }, { paths: ['src/file.js'] },
    { prerequisites: {} }, { selection: { salesforce: true, database: false } },
    { selection: { salesforce: false, database: true } },
  ]) assert.equal(isFxRuntimeContinuationBuildAdoption({ ...valid, ...changed }), false);
  assert.equal(sameRecoveredFxBuild({}, valid), false);
});

test('the scoped STEM bundle release reuses the original exact application quality producer', () => {
  const successor = { releaseId: stemFixedPaymentLayoutReleaseId, candidate: { sha: '958a485315cc24d7f056462eac659ebb4825e06e' } };
  assert.equal(fxBuildAdoptionRunId(successor), 48220652453);
  assert.equal(fxBuildAdoptionRunId({ ...successor, releaseId: stemFixedUnitSuccessorId }), 48220652453);
  assert.equal(fxBuildAdoptionRunId({ ...successor, releaseId: successor.releaseId + '-other' }), null);
  assert.equal(sameRecoveredFxBuild({}, successor), false);
});
