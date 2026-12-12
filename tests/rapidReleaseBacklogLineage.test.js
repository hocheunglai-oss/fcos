import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import {
  readStemFixedReporterPredecessor, readVerifiedReporterPredecessor,
} from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import {
  AUTOMATION_REPORTER_RELEASE, BACKLOG_APP_REPORTER_RELEASE, INVOICE_ACCEPTANCE_LIVE,
  STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE, tradeFxRuntimeProfileBinding,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const { repository, supabaseProject } = targets();
const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
const automationManifestHash = '98f28c5d375515cab66b466b1b43eabd4ad3d9e0241e21968000e197da73d269';
const predecessorError = { code: 'ORDINARY_APP_REPORTER_PREDECESSOR_UNVERIFIED' };
const shadowError = { code: 'LIVE_REPORTER_PREDECESSOR_UNVERIFIED' };
const automationRecordsPath = `/repos/${repository}/deployments?environment=fcos-release-journal-v1&sha=${INVOICE_ACCEPTANCE_LIVE.sha}&per_page=100`;

function backlogManifest() {
  return createManifest({
    ...BACKLOG_APP_REPORTER_RELEASE,
    controllerSha: 'a'.repeat(40),
    moduleInventory: DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
    publicEnvironment: {
      VITE_SUPABASE_URL: `https://${supabaseProject}.supabase.co`,
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only',
    },
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
    reportingActorHash,
    reporterConfigDigest,
  });
}

function shadow(github, manifest, overrides = {}) {
  return readVerifiedReporterPredecessor({ github, manifest, current: {
    ...manifest.previous,
    currentDeploymentId: manifest.previous.deploymentId,
    observedAt: new Date().toISOString(),
    ...tradeFxRuntimeProfileBinding(backlogManifest()),
    ...overrides,
  } });
}

function recordLocators(manifestHash = automationManifestHash) {
  return [
    [8498577951, 'release.prepared'],
    [8498845601, 'promote.result'],
    [8498921410, 'live.passed'],
    [8498921558, 'release.complete'],
  ].map(([id, event], sequence) => ({
    id,
    payload: {
      event,
      manifestHash,
      sequence,
      releaseId: AUTOMATION_REPORTER_RELEASE.releaseId,
      data: { deploymentId: INVOICE_ACCEPTANCE_LIVE.deploymentId },
    },
  }));
}

test('the exact lock change sends staging and shadow to the pinned live Automation journal', async () => {
  const manifest = backlogManifest();
  assert.deepEqual(manifest.previous, INVOICE_ACCEPTANCE_LIVE);
  assert.notEqual(manifest.candidate.lockDigest, AUTOMATION_REPORTER_RELEASE.candidate.lockDigest);
  const reached = new Error('Reached the Automation journal');
  const github = { pages: async path => {
    assert.equal(path, automationRecordsPath);
    throw reached;
  } };
  await assert.rejects(readStemFixedReporterPredecessor({ github, manifest }), error => error === reached);
  await assert.rejects(shadow(github, manifest), error => error === reached);
});

test('shadow refuses a changed backlog identity, lock, source or baseline before reading the journal', async () => {
  const manifest = backlogManifest();
  const github = { pages: async () => assert.fail('Unexpected journal read') };
  for (const change of [
    { releaseId: `${manifest.releaseId}-other` },
    { candidate: { ...manifest.candidate, sha: 'e'.repeat(40) } },
    { candidate: { ...manifest.candidate, lockDigest: AUTOMATION_REPORTER_RELEASE.candidate.lockDigest } },
    { candidate: { ...manifest.candidate, sourceDigest: 'e'.repeat(64) } },
    { previous: { ...manifest.previous, deploymentId: 'dpl_Different' } },
    { previous: { ...manifest.previous, schemaDigest: AUTOMATION_REPORTER_RELEASE.previous.schemaDigest } },
    { previous: { ...manifest.previous, configurationDigest: 'e'.repeat(64) } },
  ]) await assert.rejects(shadow(github, { ...manifest, ...change }), shadowError);
  await assert.rejects(shadow(github, manifest, { tradeFxRuntimeDigest: 'e'.repeat(64) }), shadowError);
});

test('the Automation completion and promotion locators cannot be substituted or used without native evidence', async () => {
  const manifest = backlogManifest();
  const differentPromotion = recordLocators();
  differentPromotion[1].id += 1;
  for (const records of [
    recordLocators().slice(0, -1),
    [...recordLocators(), recordLocators().at(-1)],
    recordLocators('e'.repeat(64)),
    differentPromotion,
    recordLocators(),
  ]) {
    const github = { pages: async path => {
      assert.equal(path, automationRecordsPath);
      return records;
    } };
    await assert.rejects(shadow(github, manifest), predecessorError);
  }
});
