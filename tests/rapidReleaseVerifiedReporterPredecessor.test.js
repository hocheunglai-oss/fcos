import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { readDashboardReporterPredecessor, readVerifiedReporterPredecessor } from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import { DASHBOARD_REPORTER_RELEASE, DOLPHIN_REPORTER_RELEASE, STAFF_PAYMENT_REPORTER_PREDECESSOR,
  TRADE_FX_DEDICATED_REPORTER_PROFILE, tradeFxRuntimeProfileBinding } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const deploymentId = 'dpl_SyntheticReporterPredecessor';
const environment = 'fcos-release-journal-v1';
const repository = targets().repository;
const common = {
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
  reportingActorHash: STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest: STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
};

function fixture(options = {}) {
  const original = createManifest({ ...(options.release ?? DOLPHIN_REPORTER_RELEASE), ...common,
    controllerSha: 'a'.repeat(40), publicEnvironment: { VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' } });
  const originalHash = digest(original);
  const sha = original.candidate.sha;
  const manifest = { ...common, previous: { ...original.previous, sha, deploymentId } };
  const binding = tradeFxRuntimeProfileBinding(original);
  const current = { ...binding, sha, currentDeploymentId: deploymentId, schemaDigest: manifest.previous.schemaDigest,
    configurationDigest: manifest.previous.configurationDigest, observedAt: new Date().toISOString(), ...options.current };
  const events = [
    ['release.prepared', { manifest: original }],
    ['promote.intent', { operationId: 'synthetic-promotion' }],
    ['promote.result', { operationId: 'synthetic-promotion', outcome: 'applied', result: { ...binding,
      id: deploymentId, sha, buildId: original.build.buildId, manifestHash: originalHash } }],
    ['live.passed', { deploymentId, buildId: original.build.buildId, observationMs: 300_000, passed: true, businessWrites: 0,
      tradeFxDedicatedReporter: { actorHash: manifest.reportingActorHash, candidateSha: sha, deploymentId,
        manifestHash: originalHash, signedReadVerified: true, reportReadComplete: true, permissionsReadOnlyVerified: true,
        businessWrites: 0, ...options.report } }],
    ['release.complete', { deploymentId }],
  ];
  options.changeEvents?.(events);
  let previousHash = null;
  const records = events.map(([event, data], sequence) => {
    const value = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: original.releaseId,
      manifestHash: originalHash, sequence, previousHash, event, data };
    previousHash = digest(value);
    return { id: sequence + 1, sha, ref: sha, environment, task: 'fcos-release-journal',
      repository_url: `https://api.github.com/repos/${repository}`,
      creator: { id: 41898282, login: 'github-actions[bot]' }, payload: { ...value, recordHash: previousHash } };
  });
  options.changeRecords?.(records);
  const github = { pages: async url => {
    assert.equal(url, `/repos/${repository}/deployments?environment=${environment}&sha=${sha}&per_page=100`);
    return records.toReversed();
  } };
  return { github, manifest, original, current };
}

test('finds one completed native release bound to the observed live reporter', async () => {
  const input = fixture();
  assert.deepEqual(await readVerifiedReporterPredecessor(input), input.original);
});

test('rejects stale live state, permission drift, duplicate completion and uncertain provider work', async () => {
  for (const input of [
    fixture({ current: { currentDeploymentId: 'dpl_Different' } }),
    fixture({ current: { observedAt: '2020-01-01T00:00:00.000Z' } }),
    fixture({ current: { schemaDigest: '0'.repeat(64) } }),
    fixture({ current: { tradeFxReporterDigest: '0'.repeat(64) } }),
    fixture({ report: { permissionsReadOnlyVerified: false } }),
    fixture({ changeEvents: events => events.push(['release.complete', { deploymentId }]) }),
    fixture({ changeEvents: events => events.push(['stage.intent', { operationId: 'unresolved' }]) }),
    fixture({ changeEvents: events => events.splice(2, 0, events.pop()) }),
    fixture({ changeRecords: rows => { rows[0].creator.id = 1; } }),
  ]) await assert.rejects(() => readVerifiedReporterPredecessor(input), { code: 'LIVE_REPORTER_PREDECESSOR_UNVERIFIED' });
});

test('a fresh observation with drift cannot establish continuity by updating the candidate declaration', async () => {
  const input = fixture({ current: { configurationDigest: 'c'.repeat(64) } });
  input.manifest.previous.configurationDigest = input.current.configurationDigest;
  await assert.rejects(() => readVerifiedReporterPredecessor(input), { code: 'LIVE_REPORTER_PREDECESSOR_UNVERIFIED' });
});

test('the Nom B lineage link requires the completed exact Dashboard release', async () => {
  const input = fixture({ release: DASHBOARD_REPORTER_RELEASE });
  assert.deepEqual(await readDashboardReporterPredecessor(input), input.original);
  for (const invalid of [
    fixture(),
    fixture({ release: DASHBOARD_REPORTER_RELEASE, report: { signedReadVerified: false } }),
    fixture({ release: DASHBOARD_REPORTER_RELEASE, changeEvents: events => events.pop() }),
    fixture({ release: DASHBOARD_REPORTER_RELEASE, changeEvents: events => events.push(['release.complete', { deploymentId }]) }),
  ]) await assert.rejects(() => readDashboardReporterPredecessor(invalid), { code: 'DASHBOARD_REPORTER_PREDECESSOR_UNVERIFIED' });

  input.manifest.previous.schemaDigest = '0'.repeat(64);
  await assert.rejects(() => readDashboardReporterPredecessor(input), { code: 'DASHBOARD_REPORTER_PREDECESSOR_UNVERIFIED' });
});
