import assert from 'node:assert/strict';
import test from 'node:test';
import { canReadBackReleaseListMigration } from '../scripts/rapid-release.mjs';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { readCiaReporterPredecessor, readStemFixedReporterPredecessor } from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import {
  ROUTINE_SPEED_QUALIFICATION_ID, ROUTINE_SPEED_LIVE, CIA_REPORTER_RELEASE, RELEASE_LIST_CONTROLLER_QUALIFICATION_ID, RELEASE_LIST_MIGRATION_PIN, RELEASE_LIST_REPORTER_RELEASE,
  STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE, appReporterReleaseForCandidate,
  dedicatedReporterSchemaDigest, isReleaseListReporterContinuation, requireTradeFxRuntimeAdmission,
  requiresMonthlyOfficeWorkbookSmoke, requiresStaffPaymentStageBinding, tradeFxRuntimeProfileBinding,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const { adapter, adapterDigest, migrationPath, migrationDigest } = RELEASE_LIST_MIGRATION_PIN;
const migration = { path: migrationPath, digest: migrationDigest };
const prerequisites = { adapter, adapterDigest, plan: { migrations: [migration] } };
const publicEnvironment = {
  VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
  VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only',
};
const controllerSha = 'a'.repeat(40);
const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
const reporter = { runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE, reportingActorHash, reporterConfigDigest };
const input = { ...RELEASE_LIST_REPORTER_RELEASE, controllerSha, publicEnvironment, prerequisites, ...reporter };
const scopeError = { code: 'RELEASE_LIST_REPORTER_CONTINUITY_SCOPE_INVALID' };

test('Release List retains the exact CIA reporter binding and inherited desktop coverage', () => {
  const manifest = createManifest(input);
  const cia = createManifest({ ...CIA_REPORTER_RELEASE, controllerSha, publicEnvironment, ...reporter });
  assert.equal(appReporterReleaseForCandidate(manifest.candidate.sha), RELEASE_LIST_REPORTER_RELEASE);
  assert.equal(isReleaseListReporterContinuation(manifest), true);
  assert.deepEqual(tradeFxRuntimeProfileBinding(manifest), tradeFxRuntimeProfileBinding(cia));
  assert.equal(requiresStaffPaymentStageBinding(manifest), true);
  assert.equal(requiresMonthlyOfficeWorkbookSmoke(manifest), true);
  assert.equal(manifest.selection.database, true);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.selection.modules.includes('settings'), true);
  assert.equal(manifest.selection.normalRole, true);
});

test('Release List refuses an alternate source, predecessor, runtime, or migration plan', () => {
  for (const change of [
    { candidate: { ...input.candidate, sourceDigest: 'e'.repeat(64) } },
    { previous: { ...input.previous, deploymentId: 'dpl_different' } },
    { previous: { ...input.previous, schemaDigest: 'e'.repeat(64) } },
    { previous: { ...input.previous, configurationDigest: 'e'.repeat(64) } },
    { reporterConfigDigest: 'e'.repeat(64) },
    { paths: input.paths.slice(1) },
    { prerequisites: null },
    { prerequisites: { ...prerequisites, adapterDigest: 'e'.repeat(64) } },
    { prerequisites: { ...prerequisites, plan: { migrations: [{ ...migration, digest: 'e'.repeat(64) }] } } },
    { prerequisites: { ...prerequisites, plan: { migrations: [migration, migration] } } },
    { prerequisites: { ...prerequisites, plan: { ...prerequisites.plan, deferSchemaDependentSmoke: true } } },
    { runtimeProfile: undefined, reportingActorHash: undefined, reporterConfigDigest: undefined },
  ]) assert.throws(() => createManifest({ ...input, ...change }), scopeError);
});

test('Release List carries the prior schema until a compatible applied migration has exact readback', () => {
  const manifest = createManifest(input);
  const manifestHash = digest(manifest);
  const schemaDigest = 'e'.repeat(64);
  const proof = { outcome: 'applied', operationId: `${manifest.releaseId}-prerequisites`, result: {
    manifestHash, passed: true, backwardCompatible: true,
    database: { schemaDigest, readbackVerified: true, destructiveRollback: false },
  } };
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'stage', manifestHash, proof), manifest.previous.schemaDigest);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'pre-prerequisites', manifestHash), manifest.previous.schemaDigest);
  assert.throws(() => dedicatedReporterSchemaDigest(manifest, 'promote', manifestHash),
    { code: 'RELEASE_LIST_REPORTER_SCHEMA_READBACK_REQUIRED' });
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote', manifestHash, proof), schemaDigest);
  for (const invalid of [
    { ...proof, outcome: 'pending' },
    { ...proof, operationId: 'a-different-operation' },
    { ...proof, result: { ...proof.result, manifestHash: 'd'.repeat(64) } },
    { ...proof, result: { ...proof.result, backwardCompatible: false } },
    { ...proof, result: { ...proof.result, database: { ...proof.result.database, readbackVerified: false } } },
    { ...proof, result: { ...proof.result, database: { ...proof.result.database, schemaDigest: manifest.previous.schemaDigest } } },
  ]) assert.throws(() => dedicatedReporterSchemaDigest(manifest, 'promote', manifestHash, invalid),
    { code: 'RELEASE_LIST_REPORTER_SCHEMA_READBACK_REQUIRED' });
});

test('the exact unchanged CIA revision is admitted solely as a handover qualification', async () => {
  const qualification = {
    candidate: CIA_REPORTER_RELEASE.candidate, previous: input.previous, paths: [], controllerSha, publicEnvironment,
    releaseId: RELEASE_LIST_CONTROLLER_QUALIFICATION_ID,
  };
  const manifest = createManifest(qualification);
  assert.equal(manifest.selection.broad, false);
  await requireTradeFxRuntimeAdmission({ manifest, manifestHash: digest(manifest), phase: 'handover-qualification',
    verify: () => assert.fail('The unchanged handover does not activate runtime') });
  await assert.rejects(() => requireTradeFxRuntimeAdmission({ manifest: { ...manifest, ...reporter },
    phase: 'handover-qualification' }), { code: 'RELEASE_LIST_CONTROLLER_QUALIFICATION_ONLY' });
  assert.throws(() => createManifest({ ...qualification, previous: { ...qualification.previous, configurationDigest: 'e'.repeat(64) } }),
    { code: 'RELEASE_LIST_CONTROLLER_QUALIFICATION_SCOPE_INVALID' });
  for (const phase of ['stage', 'promote']) {
    await assert.rejects(() => requireTradeFxRuntimeAdmission({ manifest, manifestHash: digest(manifest), phase,
      verify: () => assert.fail('Standalone admission must refuse before consulting the verifier') }),
    { code: 'RELEASE_LIST_CONTROLLER_QUALIFICATION_ONLY' });
  }
});

test('the Release List permission chain requires the exact completed CIA deployment first', async () => {
  const manifest = createManifest(input);
  let reads = 0;
  const github = { pages: async path => {
    reads += 1;
    assert.equal(path, `/repos/${targets().repository}/deployments?environment=fcos-release-journal-v1&sha=${manifest.previous.sha}&per_page=100`);
    const alternate = { releaseId: CIA_REPORTER_RELEASE.releaseId, manifestHash: 'e'.repeat(64) };
    return [
      [1, 'release.prepared', {}], [2, 'promote.result', {}], [3, 'live.passed', {}],
      [4, 'release.complete', { deploymentId: manifest.previous.deploymentId }],
    ].map(([sequence, event, data]) => ({ id: sequence, payload: { ...alternate, sequence, event, data } }));
  } };
  const error = { code: 'CIA_REPORTER_PREDECESSOR_UNVERIFIED' };
  await assert.rejects(() => readCiaReporterPredecessor({ github, manifest }), error);
  await assert.rejects(() => readStemFixedReporterPredecessor({ github, manifest }), error);
  await assert.rejects(() => readCiaReporterPredecessor({ github, manifest: { ...manifest, previous: CIA_REPORTER_RELEASE.previous } }), error);
  assert.equal(reads, 2);
});


test('a lost Release List migration acknowledgement permits only exact pre-prerequisite readback', () => {
  const manifest = createManifest(input);
  const manifestHash = digest(manifest);
  const current = { ...manifest.previous, currentDeploymentId: manifest.previous.deploymentId, schemaDigest: 'e'.repeat(64) };
  const staged = { id: 'dpl_StagedReleaseList', sha: manifest.candidate.sha, buildId: manifest.build.buildId };
  const operationId = `${manifest.releaseId}-prerequisites`;
  const request = { planDigest: digest(manifest.prerequisites), candidateSha: manifest.candidate.sha };
  const journal = [
    ['approval.accepted', { nativeReviewVerified: true, reviewer: targets().account, environment: 'fcos-production-release',
      manifestHash, candidateSha: staged.sha, deploymentId: staged.id, buildId: staged.buildId,
      previousDeploymentId: current.currentDeploymentId }],
    ['prerequisites.intent', { operationId, requestHash: digest(request), request }],
    ['prerequisites.database_submitting', { operationId, operationDigest: digest({ manifestHash, operationId, request }) }],
  ];
  const records = journal.map(([event, data], sequence) => ({ payload: { event, data, sequence, manifestHash, releaseId: manifest.releaseId } }));
  const recovery = { phase: 'pre-prerequisites', manifest, manifestHash, records, current, staged };
  assert.equal(canReadBackReleaseListMigration(recovery), true);
  for (const invalid of [
    { phase: 'stage' }, { phase: 'promote' }, { phase: 'live' },
    { manifestHash: 'd'.repeat(64) },
    { manifest: createManifest({ ...CIA_REPORTER_RELEASE, controllerSha, publicEnvironment, ...reporter }) },
    { staged: { ...staged, id: 'dpl_Different' } },
    { current: { ...current, currentDeploymentId: staged.id } },
    { current: { ...current, configurationDigest: 'f'.repeat(64) } },
    { records: records.slice(1) },
    { records: records.slice(0, -1) },
    { records: [...records, records[2]] },
    { records: [...records.slice(0, -1), { payload: { ...records[2].payload,
      data: { ...records[2].payload.data, operationDigest: 'd'.repeat(64) } } }] },
    { records: [...records, { payload: { event: 'prerequisites.result' } }] },
    { records: [...records, { payload: { event: 'promote.intent' } }] },
  ]) assert.equal(canReadBackReleaseListMigration({ ...recovery, ...invalid }), false);
});

test('routine speed qualification can only exercise the installed Release List during handover', async () => {
  const qualification = { releaseId: ROUTINE_SPEED_QUALIFICATION_ID, previous: ROUTINE_SPEED_LIVE,
    paths: [], controllerSha, publicEnvironment, candidate: RELEASE_LIST_REPORTER_RELEASE.candidate };
  const manifest = createManifest(qualification);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  for (const phase of ['stage', 'promote']) {
    await assert.rejects(() => requireTradeFxRuntimeAdmission({ manifest, phase }), /QUALIFICATION_ONLY/);
  }
  for (const drift of [{ schemaDigest: 'a'.repeat(64) }, { deploymentId: input.previous.deploymentId }]) {
    assert.throws(() => createManifest({ ...qualification, previous: { ...qualification.previous, ...drift } }),
      /ROUTINE_SPEED_CONTROLLER_QUALIFICATION_SCOPE_INVALID/);
  }
});
