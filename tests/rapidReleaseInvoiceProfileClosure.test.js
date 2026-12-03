import assert from 'node:assert/strict';
import test from 'node:test';
import { verifyInvoiceClosureBaseline } from '../scripts/rapid-release-invoice-profile-preflight-closure.mjs';

test('invoice closure binds live identity, configuration and schema without comparing observation times', () => {
  const previous = {
    sha: 'a'.repeat(40),
    deploymentId: 'dpl_reviewed',
    configurationDigest: 'b'.repeat(64),
    schemaDigest: 'c'.repeat(64),
    observedAt: '2026-12-02T13:02:04.135Z',
  };
  const { observedAt, ...expected } = previous;
  const live = { sha: expected.sha, currentDeploymentId: expected.deploymentId,
    configurationDigest: expected.configurationDigest, schemaDigest: expected.schemaDigest,
    observedAt: new Date(Date.parse(observedAt) + 3600000).toISOString() };
  assert.deepEqual(verifyInvoiceClosureBaseline(live, previous), expected);
  for (const key of ['sha', 'currentDeploymentId', 'configurationDigest', 'schemaDigest']) {
    assert.throws(() => verifyInvoiceClosureBaseline({ ...live, [key]: 'changed' }, previous),
      /INVOICE_PROFILE_CLOSURE_LIVE_BASELINE_CHANGED/u);
  }
});
