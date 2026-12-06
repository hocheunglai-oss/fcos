import assert from 'node:assert/strict';
import { test } from 'node:test';
import { bindDedicatedReporterConfig, verifyDedicatedReporterLive } from '../scripts/lib/rapid-release/trade-fx-dedicated-reporter-read.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { tradeFxRuntimeProfileBinding } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const manifest = {
  runtimeProfile: 'eur-hkd-dedicated-reporter-v1',
  candidate: { sha: '36a13b88687d6308d607ba8d29ddb597b2489990' },
  previous: { sha: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead', deploymentId: 'dpl_CkxdTEzypv6R7L7HumJW6YvLrrAE' },
  releaseId: 'rapid-36a13b88687d-fx-dedicated-reporter',
  reportingActorHash: 'a'.repeat(64),
  reporterConfigDigest: 'b'.repeat(64),
  prerequisites: null,
  paths: ['api/_tradeFxReportingSalesforce.js'],
  selection: { normalRole: true, modules: ['markets'], salesforce: false, database: false },
  build: { buildId: 'c'.repeat(64) },
};

const configuration = () => ({ environment: ['CLIENT_ID', 'PRIVATE_KEY', 'USERNAME'].map((suffix, index) => ({
  key: 'FCOS_TRADE_FX_REPORTER_' + suffix, id: 'env_test' + index, type: 'sensitive', updatedAt: 1111, target: ['production'],
})) });

test('binds only the three protected config revisions without their values', () => {
  const base = configuration();
  const expected = bindDedicatedReporterConfig(base);
  assert.equal(bindDedicatedReporterConfig({ environment: base.environment.map(row => ({ ...row, value: 'omitted' })).reverse() }), expected);
  const drift = configuration();
  drift.environment[0].updatedAt++;
  assert.notEqual(bindDedicatedReporterConfig(drift), expected);
  drift.environment[0].target.push('preview');
  assert.throws(() => bindDedicatedReporterConfig(drift), /CONFIG_UNVERIFIED/);
  assert.throws(() => bindDedicatedReporterConfig({ environment: [base.environment[0], ...base.environment] }), /CONFIG_UNVERIFIED/);
});

test('requires signed reads from the exact live reporter and detects alias drift', async () => {
  const staged = { id: 'dpl_test', sha: manifest.candidate.sha, buildId: manifest.build.buildId };
  const live = { ...staged, manifestHash: digest(manifest), ...tradeFxRuntimeProfileBinding(manifest) };
  const nonce = 'f'.repeat(32);
  const response = { ok: true, version: 3, purpose: 'reporting-readiness', requestId: nonce, deploymentId: staged.id,
    buildId: staged.buildId, commit: staged.sha, orgId: '00D2x000000Ei4oEAC', actorHash: manifest.reportingActorHash,
    completeEmptyProjection: true, businessWrites: 0 };
  const native = body => ({ status: 0, result: { compiled: true, success: true,
    logs: '17|USER_DEBUG|[44]|ERROR|FCOS_TRADE_FX_CONTINUATION_READ=' + JSON.stringify({ nonce, body }) } });
  const base = { manifest, staged, provider: { currentProduction: async () => live }, env: {}, permissionScopeDigest: 'd'.repeat(64) };
  const proof = await verifyDedicatedReporterLive(base, { runProbe: async () => native(response) });
  assert.equal(proof.actorHash, manifest.reportingActorHash);
  assert.equal(proof.permissionsReadOnlyVerified, true);
  assert.equal(proof.businessWrites, 0);
  await assert.rejects(verifyDedicatedReporterLive(base, { runProbe: async () => native({ ...response, actorHash: 'e'.repeat(64) }) }),
    /CONTINUATION_READ_UNVERIFIED|CONTINUATION_LIVE_UNVERIFIED/);
  let reads = 0;
  const provider = { currentProduction: async () => reads++ === 0 ? live : { ...live, id: 'dpl_new' } };
  await assert.rejects(verifyDedicatedReporterLive({ ...base, provider }, { runProbe: async () => native(response) }),
    /DEDICATED_REPORTER_LIVE_UNVERIFIED/);
});
