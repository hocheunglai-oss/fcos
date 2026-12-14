import { GitHubRequestRefused } from '../scripts/lib/rapid-release/github-request-diagnostic.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createManifest, digest, selectChecks, targets, publicBuildEnvironment } from '../scripts/lib/rapid-release/contract.mjs';
import { MemoryJournal, validateChain, assertPublicPayload, DeploymentJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { assertSmokeProof, assertPreBootstrapProof, stageRelease, promoteRelease } from '../scripts/lib/rapid-release/engine.mjs';
import { selectedProductTests } from '../scripts/lib/rapid-release/build.mjs';
import { editorDesktopCaseSetDigest } from '../scripts/lib/rapid-release/salesforce-devee-desktop-checkpoint.mjs';

const sha = 'a'.repeat(40), h = 'b'.repeat(64);
function fixture() {
  const manifest = createManifest({ candidate: { sha, sourceDigest: h, lockDigest: h }, controllerSha: 'c'.repeat(40),
    previous: { deploymentId: 'dpl_old', sha: 'd'.repeat(40), configurationDigest: h, schemaDigest: h },
    paths: ['src/components/dashboard/Table.jsx'], publicEnvironment: { VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`, VITE_SUPABASE_PUBLISHABLE_KEY: `sb_publishable_${'p'.repeat(25)}` }, releaseId: 'rapid-fixture-0001' });
  const build = { schemaVersion: 1, buildId: manifest.build.buildId, candidateSha: sha, sourceDigest: h, lockDigest: h,
    artifactDigest: h, controllerSha: manifest.controllerSha, qualityPassed: true, performancePassed: true, node: process.version };
  const staged = { id: 'dpl_new', state: 'READY', url: 'https://fcos-fixture.vercel.app', buildId: build.buildId, artifactDigest: h, sha, target: 'production' };
  const journal = new MemoryJournal(), calls = []; let current = { id: 'dpl_old' };
  const provider = { async assertOwnership() { calls.push('owner'); }, async stage() { calls.push('stage'); return staged; }, async ready() { return staged; },
    async discover() { calls.push('discover'); return { outcome: 'applied', result: staged }; }, async currentProduction() { return current; },
    async verifyApproval() { calls.push('approval'); }, async promote() { calls.push('promote'); current = staged; return staged; },
    async rollbackCompatibility() { return { compatible: true, deploymentId: 'dpl_old' }; },
    async rollback() { calls.push('rollback'); current = { id: 'dpl_old' }; return current; }, async verifyRollback() { calls.push('rollback-readback'); } };
  const smoke = async () => ({ passed: true, deploymentId: staged.id, buildId: build.buildId, login: true,
    restrictedAccess: true, businessWrites: 0, modules: ['dashboard'] });
  const approval = { manifestHash: digest(manifest), candidateSha: sha, buildId: build.buildId, deploymentId: staged.id,
    previousDeploymentId: 'dpl_old', environment: 'fcos-production-release', reviewer: targets().account,
    nativeReviewVerified: true, runId: 123, approvedAt: new Date().toISOString() };
  const observe = async () => ({ passed: true, deploymentId: staged.id, buildId: build.buildId, observationMs: 300000 });
  return { manifest, build, staged, journal, provider, calls, smoke, approval, observe, verifyStageBaseline: async () => {} };
}
test('qualified prerequisite adapter pins match the controller source bytes', () => {
  const root = new URL('../', import.meta.url);
  const registry = JSON.parse(readFileSync(new URL('config/rapid-release-adapters.json', root), 'utf8'));
  const qualified = registry.adapters.filter(adapter => adapter.status === 'qualified');
  assert.ok(qualified.length > 0);
  for (const adapter of qualified) {
    assert.equal(digest(readFileSync(new URL(adapter.path, root))), adapter.sourceDigest, adapter.id);
  }
});
test('frontend-only selection never enables Salesforce/mirror/schema work', () => {
  const result = selectChecks(['src/components/dashboard/Table.jsx']);
  assert.equal(result.salesforce, false); assert.equal(result.database, false); assert.deepEqual(result.modules, ['dashboard']);
});
test('unknown/shared/financial/dependency/test changes broaden coverage', () => {
  for (const path of ['api/_xeroPortal.js', 'package-lock.json', 'new-unknown.js', 'tests/security.test.js', 'shared/access.js']) assert.equal(selectChecks([path]).broad, true, path);
});
test('each affected module requires a test mapping; one missing mapping broadens all tests', () => {
  const files = ['dashboardSummary.test.js', 'buyerInvoiceDates.test.js', 'unrelated.test.js'];
  assert.deepEqual(selectedProductTests(files, { broad: false, modules: ['dashboard', 'buyer_invoices'] }), files.slice(0, 2).sort());
  assert.deepEqual(selectedProductTests(files, { broad: false, modules: ['dashboard', 'unknown_module'] }), files.sort());
});
test('public build environment rejects credential leakage and another target', () => {
  assert.throws(() => publicBuildEnvironment({ VERCEL_TOKEN: 'private' }), /PRIVATE_BUILD_ENVIRONMENT/);
  assert.throws(() => publicBuildEnvironment({ VITE_SUPABASE_URL: 'https://wrong.supabase.co', VITE_SUPABASE_ANON_KEY: 'public' }), /TARGET_MISMATCH/);
  const secretJwt = `${Buffer.from('{"alg":"HS256"}').toString('base64url')}.${Buffer.from(JSON.stringify({ role: 'service_role', ref: targets().supabaseProject, iss: 'supabase', exp: 9999999999 })).toString('base64url')}.signature`;
  for (const value of ['sb_secret_private_value', secretJwt]) assert.throws(() => publicBuildEnvironment({ VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`, VITE_SUPABASE_ANON_KEY: value }), /PUBLIC_SUPABASE_KEY_REQUIRED/);
});
test('successful stage resumes without rebuilding or duplicate provider writes', async () => {
  const f = fixture(); await stageRelease(f); await stageRelease(f);
  assert.equal(f.calls.filter(c => c === 'stage').length, 1);
  assert.ok(f.journal.records.findIndex(r => r.payload.event === 'stage.intent') < f.journal.records.findIndex(r => r.payload.event === 'stage.result'));
});
test('lost stage acknowledgement only discovers original operation, never resubmits', async () => {
  const f = fixture(); f.provider.stage = async () => { f.calls.push('stage'); throw Error('timeout'); };
  assert.equal((await stageRelease(f)).waiting, true);
  const result = await stageRelease(f); assert.equal(result.state, 'ready_for_decision');
  assert.equal(f.calls.filter(c => c === 'stage').length, 1); assert.equal(f.calls.filter(c => c === 'discover').length, 1);
});
test('empty or ambiguous discovery preserves checkpoint and refuses duplicate submit', async () => {
  const f = fixture(); f.provider.stage = async () => { f.calls.push('stage'); throw Error('unknown'); };
  await stageRelease(f); f.provider.discover = async () => ({ outcome: 'unknown' });
  assert.equal((await stageRelease(f)).waiting, true); assert.equal(f.calls.filter(c => c === 'stage').length, 1);
});
test('staged artifact digest mismatch blocks smoke and approval', async () => {
  const f = fixture(); f.provider.ready = async () => ({ ...f.staged, artifactDigest: '0'.repeat(64) });
  await assert.rejects(stageRelease(f), /STAGED_BUILD_NOT_READY/); assert.equal(f.journal.records.some(r => r.payload.event === 'smoke.passed'), false);
});
test('stage intent, submission and final acceptance take ownership without holding it over smoke', async () => {
  const f = fixture(), append = f.journal.append.bind(f.journal), deploy = f.provider.stage.bind(f.provider);
  let held = false, scopes = 0;
  f.withStageOwnership = async work => {
    assert.equal(held, false);
    held = true;
    scopes++;
    try { return await work(); } finally { held = false; }
  };
  f.journal.append = async (event, data) => { assert.equal(held, true, event); return append(event, data); };
  f.provider.stage = async input => { assert.equal(held, true); return deploy(input); };
  const smoke = f.smoke;
  f.smoke = async () => { assert.equal(held, false); return smoke(); };
  f.verifyStageBaseline = async () => { assert.equal(held, true); };
  await stageRelease(f);
  assert.equal(scopes, 2);
  assert.equal(held, false);
});

test('staging refuses a live deployment and retains an unaliased stage when baseline readback fails', async () => {
  const alreadyLive = fixture();
  alreadyLive.provider.currentProduction = async () => alreadyLive.staged;
  alreadyLive.smoke = async () => assert.fail('Smoke would reach the live alias');
  await assert.rejects(stageRelease(alreadyLive), /PRODUCTION_BASELINE_CHANGED/);
  const f = fixture();
  f.verifyStageBaseline = async () => { throw Error('STAGING_BASELINE_CHANGED'); };
  await assert.rejects(stageRelease(f), /STAGING_BASELINE_CHANGED/);
  const recorded = f.journal.records.map(r => r.payload.event);
  assert.ok(recorded.includes('stage.result'));
  assert.ok(!recorded.includes('smoke.passed'));
  await assert.rejects(stageRelease(f), /STAGING_BASELINE_CHANGED/);
  assert.equal(f.calls.filter(call => call === 'stage').length, 1);
});
test('missing module/normal-role coverage is a failure, not a passing smoke', async () => {
  const f = fixture(); f.smoke = async () => ({ passed: true, deploymentId: f.staged.id, buildId: f.build.buildId, login: true, restrictedAccess: true, businessWrites: 0, modules: [] });
  await assert.rejects(stageRelease(f), /SMOKE_INCOMPLETE/);
});
test('exact native approval promotes same tested deployment once', async () => {
  const f = fixture(); await stageRelease(f); assert.equal((await promoteRelease(f)).state, 'complete');
  assert.equal((await promoteRelease(f)).reused, true); assert.equal(f.calls.filter(c => c === 'promote').length, 1);
});
async function deveeDesktopResumeFixture() {
  const f = fixture();
  f.manifest = createManifest({ candidate: f.manifest.candidate, controllerSha: f.manifest.controllerSha,
    previous: f.manifest.previous, paths: ['force-app/main/default/classes/FcosTradeCurrencyService.cls'],
    publicEnvironment: f.manifest.build.publicEnvironment, releaseId: f.manifest.releaseId,
    prerequisites: { adapter: 'salesforce-reviewed-manifest', adapterDigest: h,
      plan: { mirrorPublication: 'local-collaborator', deveeDesktopCaseSetDigest: editorDesktopCaseSetDigest } } });
  f.approval.manifestHash = digest(f.manifest);
  const records = [], writes = [];
  const github = { candidateSha: sha, async pages() { return records; }, async write(_path, body) {
    writes.push(body.payload);
    records.push({ id: records.length + 1, sha: body.ref, creator: { id: 41898282, login: 'github-actions[bot]' }, payload: body.payload });
  } };
  f.journal = new DeploymentJournal({ github, manifestHash: digest(f.manifest), releaseId: f.manifest.releaseId, actorIds: [41898282] });
  const smoke = f.smoke;
  f.smoke = async () => ({ ...await smoke(), modules: f.manifest.selection.modules, normalRole: true });
  f.prerequisites = async () => { f.calls.push('desktop'); throw Error('desktop evidence pending'); };
  await stageRelease(f);
  await assert.rejects(promoteRelease(f), /desktop evidence pending/);
  const first = structuredClone(f.approval);
  f.approval = { ...f.approval, runId: 124, approvedAt: new Date(Date.now() - 60_000).toISOString() };
  return { f, records, writes, github, first };
}
test('a verified DEVEE desktop resume persists the exact approval once and retains the first receipt', async () => {
  const { f, writes, first } = await deveeDesktopResumeFixture();
  const native = structuredClone(f.approval);
  f.provider.verifyApproval = async receipt => { assert.deepEqual(receipt, native); };
  const append = f.journal.append.bind(f.journal);
  f.journal.append = async (event, data, options) => {
    if (event === 'approval.reconfirmed') assert.equal(options.expectedPreviousHash, writes.at(-1).recordHash);
    return append(event, data, options);
  };
  await assert.rejects(promoteRelease(f), /desktop evidence pending/);
  await assert.rejects(promoteRelease(f), /desktop evidence pending/);
  assert.deepEqual(writes.filter(row => row.event === 'approval.accepted').map(row => row.data), [first]);
  assert.deepEqual(writes.filter(row => row.event === 'approval.reconfirmed').map(row => row.data), [native]);
  assert.equal(writes.filter(row => row.event === 'prerequisites.intent').length, 1);
  assert.equal(f.calls.includes('promote'), false);
});
test('rejected native review and conflicting saved approval stop DEVEE desktop before prerequisites', async () => {
  const { f, writes } = await deveeDesktopResumeFixture();
  f.provider.verifyApproval = async () => { throw Error('native review refused'); };
  await assert.rejects(promoteRelease(f), /native review refused/);
  assert.equal(writes.some(row => row.event === 'approval.reconfirmed'), false);
  assert.equal(f.calls.filter(call => call === 'desktop').length, 1);
  f.provider.verifyApproval = async () => {};
  const changed = { ...f.approval, approvedAt: new Date(Date.now() - 120_000).toISOString() };
  await f.journal.append('approval.reconfirmed', changed);
  await assert.rejects(promoteRelease(f), /DEVEE_DESKTOP_APPROVAL_JOURNAL_CONFLICT/);
  assert.equal(writes.filter(row => row.event === 'approval.reconfirmed').length, 1);
  assert.equal(f.calls.filter(call => call === 'desktop').length, 1);
});
test('DEVEE desktop approval reads back the exact lost acknowledgement and never retries an unknown append', async () => {
  const acknowledged = await deveeDesktopResumeFixture();
  const nativeWrite = acknowledged.github.write;
  acknowledged.github.write = async (path, body) => {
    await nativeWrite(path, body);
    if (body.payload.event === 'approval.reconfirmed') throw Error('lost journal acknowledgement');
  };
  await assert.rejects(promoteRelease(acknowledged.f), /desktop evidence pending/);
  assert.equal(acknowledged.writes.filter(row => row.event === 'approval.reconfirmed').length, 1);
  const unknown = await deveeDesktopResumeFixture();
  let attempts = 0;
  unknown.github.write = async () => { attempts++; throw Error('approval append outcome unknown'); };
  await assert.rejects(promoteRelease(unknown.f), /approval append outcome unknown/);
  assert.equal(attempts, 1);
  assert.equal(unknown.f.calls.filter(call => call === 'desktop').length, 1);
  const moved = await deveeDesktopResumeFixture();
  const append = moved.f.journal.append.bind(moved.f.journal);
  moved.f.journal.append = async (event, data, options) => {
    if (event === 'approval.reconfirmed') await append('release.waiting', { phase: 'prerequisites' });
    return append(event, data, options);
  };
  await assert.rejects(promoteRelease(moved.f), /JOURNAL_ADVANCED/);
  assert.equal(moved.writes.filter(row => row.event === 'approval.reconfirmed').length, 0);
  assert.equal(moved.f.calls.filter(call => call === 'desktop').length, 1);
});
test('changed candidate/deployment cannot reuse authorization', async () => {
  const f = fixture(); await stageRelease(f); f.approval.deploymentId = 'dpl_other';
  await assert.rejects(promoteRelease(f), /EXACT_PRODUCTION_AUTHORIZATION/); assert.equal(f.calls.includes('promote'), false);
});
test('changed live baseline stops promotion', async () => {
  const f = fixture(); await stageRelease(f); f.provider.currentProduction = async () => ({ id: 'dpl_newer' });
  await assert.rejects(promoteRelease(f), /BASELINE_CHANGED/); assert.equal(f.calls.includes('promote'), false);
});
test('failed post-prerequisite smoke resumes that check without replaying successful prerequisite writes', async () => {
  const f = fixture();
  f.manifest = createManifest({ candidate: f.manifest.candidate, controllerSha: f.manifest.controllerSha,
    previous: f.manifest.previous, paths: ['supabase/migrations/20990101000000_fixture.sql'],
    publicEnvironment: f.manifest.build.publicEnvironment, releaseId: f.manifest.releaseId });
  f.approval.manifestHash = digest(f.manifest);
  const passedSmoke = f.smoke;
  f.smoke = async () => ({ ...await passedSmoke(), modules: f.manifest.selection.modules, normalRole: true });
  await stageRelease(f);
  let applied = 0;
  f.prerequisites = async () => { applied++; return { passed: true, manifestHash: digest(f.manifest), backwardCompatible: true }; };
  f.smoke = async () => { throw Error('SCHEMA_SMOKE_UNAVAILABLE'); };
  await assert.rejects(promoteRelease(f), /SCHEMA_SMOKE_UNAVAILABLE/);
  assert.equal(applied, 1); assert.equal(f.calls.includes('promote'), false);
  f.smoke = async () => ({ ...await passedSmoke(), modules: f.manifest.selection.modules, normalRole: true });
  assert.equal((await promoteRelease(f)).state, 'complete');
  assert.equal(applied, 1); assert.equal(f.calls.filter(call => call === 'promote').length, 1);
});
test('failed live verification rolls back compatible previous build and verifies it', async () => {
  const f = fixture(); await stageRelease(f);
  const diagnostic = { probe:'runtime_identity', kind:'body', sample:10, completedSamples:9, elapsedMs:290000, httpStatus:200 };
  f.observe = async () => { throw Object.assign(Error('untrusted provider details'), {
    liveObservationFailure: { ...diagnostic, extra: 'untrusted response body' },
  }); };
  const result = await promoteRelease(f);
  assert.equal(result.state, 'rolled_back');
  assert.deepEqual(result.observationFailure, diagnostic);
  assert.deepEqual(f.calls.slice(-2), ['rollback', 'rollback-readback']);
});
test('unproved rollback compatibility never mutates Production again', async () => {
  const f = fixture(); await stageRelease(f); f.observe = async () => { throw Error('regression'); };
  f.provider.rollbackCompatibility = async () => ({ compatible: false });
  assert.equal((await promoteRelease(f)).code, 'ROLLBACK_COMPATIBILITY_UNPROVEN'); assert.equal(f.calls.includes('rollback'), false);
});
test('journal rejects gaps/forks/tampered receipts and private data', () => {
  const base = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: 'r', manifestHash: h, sequence: 0, previousHash: null, event: 'release.prepared', data: {} };
  const record = { payload: { ...base, recordHash: digest(base) } };
  assert.equal(validateChain([record], h, 'r').length, 1);
  assert.throws(() => validateChain([{ payload: { ...record.payload, sequence: 2 } }], h, 'r'), /DIGEST_INVALID/);
  const fork = { ...base, data: { different: true } };
  assert.throws(() => validateChain([record, { payload: { ...fork, recordHash: digest(fork) } }], h, 'r'), /FORK_OR_GAP/);
  assert.throws(() => assertPublicPayload({ password: 'hidden' }), /PRIVATE_FIELD/);
  assert.throws(() => assertPublicPayload({ detail: 'Bearer private-value' }), /PRIVATE_VALUE/);
});
test('journal creates persistent object payloads with no auto-merge; statuses never used', async () => {
  const records = [], writes = []; const github = { candidateSha: sha, async pages() { return records; }, async write(path, body) {
    writes.push({ path, body }); records.push({ id: 1, creator: { id: 7 }, payload: body.payload });
  } };
  const journal = new DeploymentJournal({ github, releaseId: 'r', manifestHash: h, actorIds: [7] });
  await journal.append('release.prepared', {}); assert.equal(writes[0].body.auto_merge, false);
  assert.equal(writes[0].body.transient_environment, false); assert.equal(writes[0].body.payload.previousHash, null);
  assert.equal(writes[0].path.endsWith('/deployments'), true);
  await assert.rejects(journal.append('release.complete', {}, { expectedPreviousHash: null }), /JOURNAL_ADVANCED/);
  assert.equal(writes.length, 1);
});

test('new Salesforce checkpoint reads its chain once before writing and verifies the written hash', async () => {
  const records = [], calls = [];
  const github = { candidateSha: sha, async pages() { calls.push('read'); return records; }, async write(_path, body) {
    calls.push('write');
    records.push({ id: records.length + 1, creator: { id: 7 }, payload: body.payload });
  } };
  const journal = new DeploymentJournal({ github, releaseId: 'r', manifestHash: h, actorIds: [7] });
  await journal.append('release.prepared', {});
  calls.length = 0;
  const checkpoint = { fingerprint: h, stage: 'devee', operation: 'validation', record: { status: 'submitting' } };
  const saved = await journal.checkpoint(checkpoint);
  assert.deepEqual(calls, ['read', 'write', 'read']);
  assert.equal(saved.payload.sequence, 1);
  assert.equal(saved.payload.previousHash, records[0].payload.recordHash);
  assert.equal((await journal.checkpoint(checkpoint)).id, saved.id);
  assert.deepEqual(calls, ['read', 'write', 'read', 'read']);
  github.write = async () => { calls.push('write'); };
  calls.length = 0;
  await assert.rejects(journal.checkpoint({ ...checkpoint, record: { status: 'Succeeded' } }), /JOURNAL_WRITE_UNCERTAIN/);
  assert.deepEqual(calls, ['read', 'write', 'read', 'read']);
});

test('Salesforce checkpoint recovers a lost journal acknowledgement without exposing the private record', async () => {
  const records = [];
  let writes = 0;
  const github = { candidateSha: sha, async pages() { return records; }, async write(_path, body) {
    writes += 1;
    records.push({ id: 1, creator: { id: 7 }, payload: body.payload });
    throw new Error('Lost acknowledgement');
  } };
  const journal = new DeploymentJournal({ github, releaseId: 'r', manifestHash: h, actorIds: [7] });
  const record = { status: 'Succeeded', receiptId: 'private-receipt', name: 'Reviewed',
    orgId: '00D000000000001AAA', prestate: false, addedByRelease: true };
  const checkpoint = { fingerprint: h, stage: 'devee', operation: 'permission:Reviewed', record };
  assert.equal((await journal.checkpoint(checkpoint)).id, 1);
  assert.equal((await journal.checkpoint(checkpoint)).id, 1);
  assert.equal(writes, 1);
  assert.deepEqual(records[0].payload.data, {
    fingerprint: h, stage: 'devee', operation: 'permission:Reviewed', outcome: 'resolved', evidenceDigest: digest(record),
    permission: { name: 'Reviewed', orgId: record.orgId, prestate: false },
  });
  await assert.rejects(journal.checkpoint({ ...checkpoint, record: { ...record, addedByRelease: false } }), /SALESFORCE_CHECKPOINT_PERMISSION_INVALID/);
  await assert.rejects(journal.checkpoint({ ...checkpoint, operation: 'unrecognized' }), /SALESFORCE_CHECKPOINT_INVALID/);
  assert.equal(writes, 1);
});

test('routine Production checkpoints retain only a valid protected run identifier', async () => {
  const journal = new DeploymentJournal({});
  journal.append = async (event, data) => ({ event, data });
  const checkpoint = { fingerprint: h, stage: 'production', operation: 'validation', productionRunId: 23,
    record: { status: 'submitting', jobId: null, validationJobId: null, submittedAt: '2026-11-08T12:00:00.000Z' } };
  assert.equal((await journal.checkpoint(checkpoint)).data.productionRunId, 23);
  for (const change of [{ productionRunId: 0 }, { productionRunId: '23' }, { stage: 'qat' }]) {
    await assert.rejects(journal.checkpoint({ ...checkpoint, ...change }), /SALESFORCE_CHECKPOINT_RUN_INVALID/);
  }
});
test('Salesforce checkpoints retain the original job locator without copying provider data', async () => {
  const records = [];
  const github = { candidateSha: sha, async pages() { return records; }, async write(_path, body) {
    records.push({ id: records.length + 1, creator: { id: 7 }, payload: body.payload });
  } };
  const journal = new DeploymentJournal({ github, releaseId: 'salesforce', manifestHash: h, actorIds: [7] });
  const submittedAt = '2026-11-08T12:00:00.000Z';
  const validationJobId = '0AfHF00000700KB0AY';
  const jobId = '0AfHF00000702c50AA';
  const checkpoint = { fingerprint: h, stage: 'devee', operation: 'deployment' };
  const record = { status: 'submitting', jobId: null, validationJobId, submittedAt, privateReceipt: 'internal' };
  await journal.checkpoint({ ...checkpoint, record });
  await journal.checkpoint({ ...checkpoint, record: { ...record, status: 'Submitted', jobId } });
  const resumed = new DeploymentJournal({ github, releaseId: 'salesforce', manifestHash: h, actorIds: [7] });
  const chain = await resumed.read();
  assert.deepEqual(chain.map(entry => entry.payload.data.job), [
    { id: null, validationId: validationJobId, submittedAt },
    { id: jobId, validationId: validationJobId, submittedAt },
  ]);
  assert.ok(!JSON.stringify(chain).includes('internal'));
  const otherFingerprint = 'c'.repeat(64);
  await journal.checkpoint({ ...checkpoint, fingerprint: otherFingerprint, record });
  const [latest] = await resumed.readSalesforceCheckpoints(h);
  assert.equal(latest.job.id, jobId);
  assert.equal(latest.outcome, 'pending');
  assert.equal((await resumed.readSalesforceCheckpoints(h)).length, 1);
  assert.equal((await resumed.readSalesforceCheckpoints(otherFingerprint))[0].job.id, null);
  await assert.rejects(journal.checkpoint({ ...checkpoint, record: { ...record, jobId: 'invalid' } }), /SALESFORCE_CHECKPOINT_JOB_INVALID/);
  assert.equal(records.length, 3);
  const validation = { fingerprint: h, stage: 'devee', operation: 'validation' };
  const packageRecord = { ...record, validationJobId: null, packageSha256: 'a'.repeat(64) };
  await journal.checkpoint({ ...validation, record: packageRecord });
  const packageCheckpoint = (await resumed.readSalesforceCheckpoints(h)).find(entry => entry.operation === 'validation');
  assert.equal(packageCheckpoint.job.packageSha256, packageRecord.packageSha256);
  await assert.rejects(journal.checkpoint({ ...validation, record: { ...packageRecord, packageSha256: 'invalid' } }), /SALESFORCE_CHECKPOINT_JOB_INVALID/);
  const preparation = { fingerprint: h, stage: 'production', operation: 'preparation' };
  const deferred = { status: 'awaiting-authorized-bootstrap', fingerprint: h, bootstrapSha256: 'd'.repeat(64), recordedAt: submittedAt };
  await journal.checkpoint({ ...preparation, record: deferred });
  const savedPreparation = (await resumed.readSalesforceCheckpoints(h)).find(entry => entry.operation === 'preparation');
  assert.equal(savedPreparation.evidenceDigest, digest(deferred));
  assert.deepEqual(savedPreparation.preparation, { status: deferred.status, bootstrapSha256: deferred.bootstrapSha256, recordedAt: submittedAt });
  await assert.rejects(journal.checkpoint({ ...preparation, record: { ...deferred, validationJobId } }),
    /SALESFORCE_CHECKPOINT_PREPARATION_INVALID/);
});

test('the Sales Support correction retains a verified terminal non-success separately from success', async () => {
  const records = [];
  const github = { candidateSha: sha, async pages() { return records; }, async write(_path, body) {
    records.push({ id: records.length + 1, creator: { id: 7 }, payload: body.payload });
  } };
  const journal = new DeploymentJournal({ github, releaseId: 'salesforce', manifestHash: h, actorIds: [7] });
  const context = { fingerprint: h, stage: 'qat', operation: 'sales-support-correction' };
  const record = { status: 'Failed', jobId: '0AfHF00000702c50AA', validationJobId: null,
    submittedAt: '2026-11-08T12:00:00.000Z', reportDigest: digest('original native report') };
  await assert.rejects(journal.checkpoint({ ...context, record }), /SALESFORCE_CORRECTION_TERMINAL_INVALID/u);
  await journal.checkpoint({ ...context, record: { ...record, terminalOutcome: 'failed_rolled_back' } });
  const [saved] = await journal.readSalesforceCheckpoints(h);
  assert.equal(saved.outcome, 'resolved');
  assert.equal(saved.terminalOutcome, 'failed_rolled_back');
  assert.equal(saved.reportDigest, record.reportDigest);
  assert.equal(saved.job.id, record.jobId);
});

test('Salesforce journal keeps ambiguous provider operations pending across release chains', async () => {
  const records = [];
  const github = { candidateSha: sha, async pages() { return records; }, async write(_path, body) {
    records.push({ id: records.length + 1, creator: { id: 7 }, payload: body.payload });
  } };
  const salesforce = new DeploymentJournal({ github, releaseId: 'salesforce', manifestHash: h, actorIds: [7] });
  const other = new DeploymentJournal({ github, releaseId: 'other', manifestHash: h, actorIds: [7] });
  const save = (operation, status) => salesforce.checkpoint({ fingerprint: h, stage: 'devee', operation, record: { status } });
  await save('deployment', 'submitting');
  await save('validation', 'submitting');
  await save('validation', 'Failed');
  await save('deployment', 'Failed');
  await assert.rejects(other.assertNoUnresolvedOtherRelease(), /EARLIER_RELEASE_OUTCOME_UNRESOLVED/);
  await save('deployment', 'Succeeded');
  await other.assertNoUnresolvedOtherRelease();
});

test('handover accepts verified historical bot chains without accepting bot writes to its own chain', async () => {
  const records = [];
  const github = { async pages() { return records; } };
  const journal = new DeploymentJournal({ github, releaseId: 'setup', manifestHash: h, actorIds: [7], otherReleaseActorIds: [7, 8] });
  const receipt = (releaseId, actor, event = 'release.prepared', data = {}, previous) => {
    const content = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId, manifestHash: h,
      sequence: previous ? 1 : 0, previousHash: previous?.payload.recordHash || null, event, data };
    return { creator: { id: actor }, payload: { ...content, recordHash: digest(content) } };
  };
  records.push(receipt('historical', 8));
  await journal.assertNoUnresolvedOtherRelease();
  records.push(receipt('foreign', 9));
  await assert.rejects(journal.assertNoUnresolvedOtherRelease(), /JOURNAL_ACTOR_MISMATCH/);
  records.pop();
  records.push(receipt('historical', 8, 'stage.intent', { operationId: 'original-stage' }, records[0]));
  await assert.rejects(journal.assertNoUnresolvedOtherRelease(), /EARLIER_RELEASE_OUTCOME_UNRESOLVED/);
  records.pop();
  records.push(receipt('setup', 8));
  await assert.rejects(journal.read(), /JOURNAL_ACTOR_MISMATCH/);
});

test('repository-wide unresolved gate checks release identity before skipping the current chain', async () => {
  const records = [], otherSha = 'b'.repeat(40), otherHash = 'c'.repeat(64);
  const journalFor = (candidateSha, manifestHash) => new DeploymentJournal({
    releaseId: 'shared-release-id', manifestHash, actorIds: [7], github: { candidateSha,
      async pages(path) {
        const requestedSha = new URL(path, 'https://api.github.test').searchParams.get('sha');
        return requestedSha ? records.filter(record => record.sha === requestedSha) : records;
      },
      async write(_path, body) {
        records.push({ id: records.length + 1, sha: body.ref, creator: { id: 7 }, payload: body.payload });
      },
    },
  });
  const current = journalFor(sha, h);
  const prior = journalFor(otherSha, h);
  await prior.append('stage.intent', { operationId: 'unresolved-stage' });
  assert.deepEqual(await current.read(), []);
  await assert.rejects(current.assertNoUnresolvedOtherRelease(), /JOURNAL_RELEASE_ID_COLLISION/);

  records.length = 0;
  await journalFor(sha, otherHash).append('stage.intent', { operationId: 'different-manifest' });
  await assert.rejects(current.assertNoUnresolvedOtherRelease(), /JOURNAL_RELEASE_ID_COLLISION/);

  records.length = 0;
  await current.append('stage.intent', { operationId: 'current-stage' });
  await current.assertNoUnresolvedOtherRelease();
});

test('reviewed schema bootstrap can precede dependent smoke, with one decision and no promotion until full checks pass', async () => {
  const f = fixture();
  f.manifest = createManifest({ candidate: f.manifest.candidate, controllerSha: f.manifest.controllerSha, previous: f.manifest.previous,
    paths: ['supabase/migrations/20990101000000_fixture.sql'], publicEnvironment: f.manifest.build.publicEnvironment, releaseId: f.manifest.releaseId,
    prerequisites: { adapter: 'schema-fixture', adapterDigest: h,
      plan: { deferSchemaDependentSmoke: true, bootstrapFingerprint: h, deferredModules: ['hedge_desk'] } } });
  f.approval.manifestHash = digest(f.manifest); let applied = 0, fullChecks = 0;
  f.beforeBootstrap = async () => ({ passed: true, mode: 'pre_bootstrap', manifestHash: digest(f.manifest), deploymentId: f.staged.id,
    buildId: f.build.buildId, isolationVerified: true, businessWrites: 0, normalRole: true, bootstrapFingerprint: h, deferredChecks: ['hedge_desk'],
    completedChecks: ['runtime_identity', 'authenticated_login', 'authentication_denials', 'request_isolation'],
    completedModules: f.manifest.selection.modules.filter(module => module !== 'hedge_desk') });
  f.smoke = async () => { fullChecks++; throw Error('SCHEMA_DEPENDENT_CHECK_FAILED'); };
  const stage = await stageRelease(f);
  assert.equal(stage.state, 'awaiting_authorized_bootstrap'); assert.deepEqual(stage.deferredChecks, ['hedge_desk']);
  assert.equal(fullChecks, 0);
  assert.equal(f.journal.records.some(row => row.payload.event === 'smoke.passed'), false);
  f.prerequisites = async () => { applied++; return { passed: true, manifestHash: digest(f.manifest), backwardCompatible: true }; };
  const ready = f.provider.ready;
  f.provider.ready = async () => ({ ...f.staged, artifactDigest: '0'.repeat(64) });
  await assert.rejects(promoteRelease(f), /STAGED_ACCEPTANCE_CHANGED/);
  assert.equal(applied, 0);
  f.provider.ready = ready;
  await assert.rejects(promoteRelease(f), /SCHEMA_DEPENDENT_CHECK_FAILED/);
  assert.equal(applied, 1); assert.equal(f.calls.includes('promote'), false);
  f.smoke = async () => ({ passed: true, deploymentId: f.staged.id, buildId: f.build.buildId, login: true, restrictedAccess: true,
    businessWrites: 0, normalRole: true, modules: f.manifest.selection.modules });
  assert.equal((await promoteRelease(f)).state, 'complete'); assert.equal(applied, 1);
});

test('Company FX promotion requires history readback and can resume without reapplying the migration', async () => {
  const f = fixture();
  f.manifest = createManifest({ candidate: f.manifest.candidate, controllerSha: f.manifest.controllerSha,
    previous: f.manifest.previous, paths: ['supabase/migrations/20990101000000_fixture.sql'],
    publicEnvironment: f.manifest.build.publicEnvironment, releaseId: f.manifest.releaseId,
    prerequisites: { adapter: 'company-fx-history', adapterDigest: h, plan: { historySmoke: true } } });
  f.approval.manifestHash = digest(f.manifest);
  const originalSmoke = f.smoke;
  let historyVerified = false, applications = 0;
  f.smoke = async ({ afterPrerequisites }) => ({ ...await originalSmoke(),
    modules: f.manifest.selection.modules, normalRole: true,
    ...(afterPrerequisites && historyVerified ? { companyFxHistory: { readVerified: true, writeDenied: true } } : {}) });
  f.prerequisites = async () => { applications++; return { passed: true, manifestHash: digest(f.manifest), backwardCompatible: true }; };
  await stageRelease(f);
  await assert.rejects(promoteRelease(f), /SMOKE_COMPANY_FX_HISTORY_REQUIRED/);
  assert.equal(f.calls.includes('promote'), false);
  historyVerified = true;
  assert.equal((await promoteRelease(f)).state, 'complete');
  assert.equal(applications, 1);
  assert.equal(f.calls.filter(call => call === 'promote').length, 1);
});

for (const [adapter, field, errorCode] of [
  ['supplier-bucket-migrations', 'supplierBucket', 'SMOKE_SUPPLIER_BUCKET_ROUTE_BOUNDARY_FAILED'],
  ['grouped-petroleum-migration', 'groupedPetroleum', 'SMOKE_GROUPED_PETROLEUM_BOUNDARY_REQUIRED'],
  ['trading-fx-prerequisites', 'tradingFx', 'SMOKE_TRADING_FX_BOUNDARY_REQUIRED'],
]) test(`${adapter} requires both staging proofs and reuses a successful database operation`, async () => {
  const f = fixture();
  const tradingFx = adapter === 'trading-fx-prerequisites';
  f.manifest = createManifest({ candidate: f.manifest.candidate, controllerSha: f.manifest.controllerSha,
    previous: f.manifest.previous, paths: [...(tradingFx ? ['force-app/main/default/classes/Fixture.cls'] : []), 'supabase/migrations/20990101000000_fixture.sql'],
    publicEnvironment: f.manifest.build.publicEnvironment, releaseId: f.manifest.releaseId,
    prerequisites: { adapter, adapterDigest: h, plan: tradingFx ? { xeroQualificationDeploymentId: 17, xeroQualificationDigest: h } : {} } });
  f.approval.manifestHash = digest(f.manifest);
  const originalSmoke = f.smoke;
  let stageVerified = false, postVerified = false, applications = 0;
  f.smoke = async ({ afterPrerequisites }) => ({ ...await originalSmoke(),
    modules: f.manifest.selection.modules, normalRole: true,
    [field]: { restrictedVerified: true, normalVerified: afterPrerequisites ? postVerified : stageVerified, desktopVerified: true } });
  f.prerequisites = async () => { applications++; return { passed: true, manifestHash: digest(f.manifest), backwardCompatible: true }; };
  await assert.rejects(stageRelease(f), { code: errorCode });
  await assert.rejects(promoteRelease(f), /STAGED_ACCEPTANCE_REQUIRED/);
  assert.equal(applications, 0);
  stageVerified = true;
  await stageRelease(f);
  await assert.rejects(promoteRelease(f), { code: errorCode });
  assert.equal(f.calls.includes('promote'), false);
  postVerified = true;
  assert.equal((await promoteRelease(f)).state, 'complete');
  assert.equal(applications, 1);
  assert.equal(f.calls.filter(call => call === 'promote').length, 1);
});

test('Trading FX preserves required role and desktop evidence on the pre-bootstrap receipt', () => {
  const f = fixture();
  const manifest = { ...f.manifest, selection: { ...f.manifest.selection, database: true, salesforce: true,
    normalRole: true, modules: ['dashboard', 'markets', 'xero_portal', 'buyer_invoices'] },
  prerequisites: { adapter: 'trading-fx-prerequisites', plan: {
    deferSchemaDependentSmoke: true, bootstrapFingerprint: h, deferredModules: ['buyer_invoices'],
  } } };
  const proof = { passed: true, mode: 'pre_bootstrap', manifestHash: digest(manifest), deploymentId: f.staged.id,
    buildId: f.build.buildId, isolationVerified: true, businessWrites: 0, normalRole: true, bootstrapFingerprint: h,
    deferredChecks: ['buyer_invoices'], completedChecks: ['runtime_identity', 'authenticated_login', 'authentication_denials', 'request_isolation'],
    completedModules: ['dashboard', 'markets', 'xero_portal'] };
  assert.throws(() => assertPreBootstrapProof(proof, manifest, f.staged), { code: 'SMOKE_TRADING_FX_BOUNDARY_REQUIRED' });
  assert.doesNotThrow(() => assertPreBootstrapProof({ ...proof, tradingFx: {
    restrictedVerified: true, normalVerified: true, desktopVerified: true,
  } }, manifest, f.staged));
});

test('existing-draft release proof must include the held desktop state', () => {
  const { manifest, staged } = fixture();
  manifest.prerequisites = { adapter: 'existing-draft-migrations' };
  const proof = { passed: true, deploymentId: staged.id, buildId: manifest.build.buildId,
    login: true, restrictedAccess: true, businessWrites: 0, modules: manifest.selection.modules };
  assert.throws(() => assertSmokeProof(proof, manifest, staged), { code: 'SMOKE_EXISTING_DRAFT_BOUNDARY_REQUIRED' });
  assertSmokeProof({ ...proof, existingDraft: { desktopHeldVerified: true, restrictedVerified: true, normalVerified: true } }, manifest, staged);
});

test('existing-draft resume refreshes deficient post-migration evidence without replaying the migration', async () => {
  const f = fixture();
  f.manifest = createManifest({ candidate: f.manifest.candidate, controllerSha: f.manifest.controllerSha,
    previous: f.manifest.previous, paths: ['supabase/migrations/20990101000000_fixture.sql'],
    publicEnvironment: f.manifest.build.publicEnvironment, releaseId: f.manifest.releaseId,
    prerequisites: { adapter: 'existing-draft-migrations', adapterDigest: h, plan: {} } });
  f.approval.manifestHash = digest(f.manifest);
  const originalSmoke = f.smoke;
  const proof = { ...await originalSmoke(), modules: f.manifest.selection.modules, normalRole: true,
    existingDraft: { desktopHeldVerified: true, restrictedVerified: true, normalVerified: true } };
  f.smoke = async () => proof;
  await stageRelease(f);
  const prerequisite = { passed: true, manifestHash: digest(f.manifest), backwardCompatible: true };
  await f.journal.append('prerequisites.passed', prerequisite);
  await f.journal.append('prerequisites.smoke_passed', { ...proof,
    existingDraft: { ...proof.existingDraft, normalVerified: false }, prerequisiteDigest: digest(prerequisite) });
  f.prerequisites = async () => assert.fail('Completed prerequisite must be reused');
  let refreshes = 0;
  f.smoke = async ({ afterPrerequisites }) => { assert.equal(afterPrerequisites, true); refreshes++; return proof; };
  assert.equal((await promoteRelease(f)).state, 'complete');
  assert.equal(refreshes, 1);
});

test('label uses a durable production timestamp and resumes completed publication without promotion or observation', async () => {
  const f = fixture(); let observations = 0, publications = 0, first;
  const observe = f.observe; f.observe = async x => { observations++; return observe(x); };
  f.publishReleaseLabel = async input => { publications++; first ??= input; assert.deepEqual(input, first); if (publications === 1) throw Error('private provider failure'); };
  await stageRelease(f);
  const result = await promoteRelease(f);
  assert.deepEqual(result.label, { status: 'pending', code: 'RELEASE_LABEL_PUBLICATION_PENDING' });
  assert.equal(f.calls.includes('rollback'), false);
  const resumed = await promoteRelease(f);
  assert.equal(resumed.label.status, 'published');
  assert.equal((await promoteRelease(f)).label.status, 'published');
  assert.equal(publications, 2); assert.equal(observations, 1);
  assert.equal(f.calls.filter(x => x === 'promote').length, 1);
  const events = (await f.journal.read()).map(x => x.payload.event);
  assert.equal(events.filter(x => x === 'production.activated').length, 1);
  assert.ok(events.indexOf('production.activated') < events.indexOf('live.passed'));
  assert.ok(events.indexOf('release.complete') < events.indexOf('label.published'));
});

test('a GitHub refusal in label publication reports safe diagnostics after the release completes', async () => {
  const f = fixture();
  f.publishReleaseLabel = async () => {
    const repository = f.manifest.targets.repository;
    throw new GitHubRequestRefused({
      path: '/repos/' + repository + '/actions/runs/49312726928/approvals?private=not-for-logs',
      repository, method:'GET', response:{status:403},
    });
  };
  await stageRelease(f);
  const result = await promoteRelease(f);
  assert.equal(result.state, 'complete');
  assert.deepEqual(result.label, {
    status:'pending', code:'RELEASE_LABEL_PUBLICATION_PENDING', github:{route:'workflow-approvals',method:'GET',status:403},
  });
  assert.equal(f.calls.filter(call => call === 'promote').length, 1);
  const events = (await f.journal.read()).map(row => row.payload.event);
  assert.equal(events.filter(name => name === 'label.publish_requested').length, 1);
  assert.equal(events.includes('label.published'), false);
});

test('label never publishes on failed observation and timestamp readback must match exact build', async () => {
  const f = fixture(); let publications = 0;
  f.publishReleaseLabel = async () => { publications++; };
  f.observe = async () => ({ passed: false });
  await stageRelease(f); assert.equal((await promoteRelease(f)).state, 'rolled_back');
  assert.equal(publications, 0);
  const g = fixture(); g.publishReleaseLabel = async () => { publications++; };
  await stageRelease(g); const original = g.provider.currentProduction;
  g.provider.currentProduction = async () => { const value = await original(); return value.id === g.staged.id ? { ...value, buildId: 'wrong' } : value; };
  await assert.rejects(promoteRelease(g), /LABEL_PRODUCTION_READBACK_INVALID/);
  assert.equal(publications, 0); assert.equal(g.calls.includes('rollback'), false);
});
