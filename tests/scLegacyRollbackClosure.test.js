import assert from 'node:assert/strict';
import test from 'node:test';

import { verifyDisputeRollbackEvidence } from '../scripts/rapid-release-sc-legacy-rollback-closure.mjs';

const previous = {
  sha: 'a'.repeat(40),
  deploymentId: 'dpl_ScLegacyPrior',
  configurationDigest: 'b'.repeat(64),
  schemaDigest: 'c'.repeat(64),
  tradeFxRuntimeDigest: 'd'.repeat(64),
  tradeFxReporterDigest: 'e'.repeat(64),
};
const baseline = {
  sha: previous.sha,
  currentDeploymentId: previous.deploymentId,
  configurationDigest: previous.configurationDigest,
  schemaDigest: previous.schemaDigest,
  tradeFxRuntimeDigest: previous.tradeFxRuntimeDigest,
  tradeFxReporterDigest: previous.tradeFxReporterDigest,
};
const absent = { ledger_absent: true, objects_absent: true, route_absent: true };

test('SC LEGACY closure requires the exact original baseline and an absent migration', () => {
  assert.deepEqual(verifyDisputeRollbackEvidence([absent], baseline, previous), { ...absent, ...previous });
});

test('SC LEGACY closure refuses any remaining migration effect', () => {
  for (const key of Object.keys(absent)) {
    assert.throws(() => verifyDisputeRollbackEvidence([{ ...absent, [key]: false }], baseline, previous),
      /SC_LEGACY_CLOSURE_ROLLBACK_UNVERIFIED/);
  }
});

test('SC LEGACY closure rejects incomplete or ambiguous database evidence', () => {
  for (const rows of [[], [absent, absent], [{ ...absent, route_absent: 'true' }], [{ ledger_absent: true }]]) {
    assert.throws(() => verifyDisputeRollbackEvidence(rows, baseline, previous),
      /SC_LEGACY_CLOSURE_ROLLBACK_UNVERIFIED/);
  }
});

test('SC LEGACY closure refuses replacement application, schema or configuration', () => {
  for (const key of Object.keys(baseline)) {
    assert.throws(() => verifyDisputeRollbackEvidence([absent], { ...baseline, [key]: 'changed' }, previous),
      /SC_LEGACY_CLOSURE_BASELINE_CHANGED/);
  }
});
