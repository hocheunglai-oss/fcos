import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { outlookFixtureRelease as installed } from '../scripts/lib/rapid-release/outlook-nom-b-fixture-qualification.mjs';
import { isolatedNomBJwtScope as scope } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs';
import { inspectOutlookFixtureRunnerInputs, inspectOutlookRollbackRunnerArtifact, outlookFixtureReviewDigest, outlookRollbackArtifactReviewDigest }
  from '../scripts/lib/rapid-release/outlook-nom-b-fixture-runner-admission.mjs';
import { rollbackHostKind } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-host-provision.mjs';
import { originalNomBStore } from '../scripts/lib/rapid-release/outlook-nom-b-oidc-recovery.mjs';

const time = Date.parse('2026-12-29T12:00:00Z');
const qualification = {
  ...installed,
  installedRecordHash: 'feb3d30261944949d2dab940d8ca0b6e1bf8bafa3c6afa0a0f8fc8ba395b634b',
  sandboxRecordHash: '14d29e1a8a54f87fc250aa3e80ab02d551f01dbbb592929dddc07d83fdca53e6',
  workflowBlob: '6048497b6c2ded46e945d19e397614e8b26c2cbf',
  filingOff: true, bothPreviewsProtected: true,
};

function fixture(t, rollback = false, devee = false) {
  const root = mkdtempSync(join(tmpdir(), 'outlook-runner-review-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const directory = join(root, '_temp/fcos-nom-b-isolated-jwt');
  const put = (name, value) => {
    mkdirSync(dirname(name), { recursive: true });
    writeFileSync(name, value);
  };
  const path = '/api/outlook/nom-b-isolated-jwt';
  const artifactFiles = ['config.json',
    ...['.vc-config.json', 'index.cjs', 'worker.cjs'].map(file => 'functions' + path + '.func/' + file),
  ].map(file => {
    put(join(directory, '.vercel/output', file), file);
    return [file, digest(file)];
  });
  const artifactDigest = digest(JSON.stringify(artifactFiles) + '\n');
  const sourceDigest = digest('test source');
  put(join(directory, 'build-receipt.json'), JSON.stringify({ purpose: devee ? 'isolated-nom-b-jwt-devee-rollback' : rollback ? 'isolated-nom-b-jwt-rollback' : 'isolated-nom-b-jwt-readback',
    path, productionAlias: false, sourceDigest, artifactDigest, artifactFiles }));
  const proof = join(root, 'fcos/fcos/nomination-fixture-qualification.json');
  const rollbackBinding = { kind: 'nomination-rollback-qualification/v1', liveApp: 'a'.repeat(40), installedReceipt: 8975974812,
    connectionQualificationDigest: scope.qualificationDigest, filingOff: true, bothPreviewsProtected: true,
    ...(devee ? { salesforceEnvironment: 'devee' } : {}) };
  const binding = rollback ? rollbackBinding : qualification;
  put(proof, JSON.stringify({ binding, evidenceDigest: digest(binding) }));
  const target = fcosSalesforceEnvironment('production');
  const pdfs = { email_body: Buffer.from('synthetic body'), pdf_attachment: Buffer.from('synthetic attachment') };
  const operator = { id: '005000000000001AAA', permissionSetId: '0PS000000000001AAA', username: target.username };
  const controller = '1'.repeat(40);
  const reviewedPlan = { installedReceipt: scope.installedReceipt, deveePackageSha256: installed.packageSha256,
    org: target.orgId, nativeDeveeFixtureEvidence: digest('devee'), fixtureIntent: digest('fixture'), nominationPrefix: 'a0N',
    fixtureWindowSeconds: 600, transactionMode: 'all_or_none',
    parentMode: 'protected_fixture_factory', baseline: { controller, liveDeployment: scope.liveDeployment,
      actor: '005000000000002AAA', org: target.orgId, mailbox: 'fcos-outlook-pilot@cosulich.com.hk' },
    reviewed: Object.entries(pdfs).map(([sourceKind, bytes]) => ({ sourceKind, recordType: 'Buyer', slot: 'NOM B',
      name: 'FCOS NOM B Pilot | ' + sourceKind, reviewedPdfSha256: digest(bytes), bytes: bytes.length })) };
  const { account, repository, teamId, projectId } = targets();
  const hostPlan = { ...scope, controller, kind: 'fcos-outlook-nom-b-isolated-host/v1', artifactDigest, sourceDigest,
    project: projectId, team: teamId, filingOff: true, originalPreviewsProtected: 2, nominationPrefix: 'a0N',
    signerDigest: digest('test signer'), fixturePlanDigest: digest(reviewedPlan) };
  if (rollback) Object.assign(hostPlan, { kind: rollbackHostKind, liveApp: rollbackBinding.liveApp,
    rollbackInstalledReceipt: rollbackBinding.installedReceipt, claimStore: originalNomBStore.storeId,
    rollbackReviewDigest: hostPlan.fixturePlanDigest, ...(devee ? { salesforceEnvironment: 'devee' } : {}) });
  const runId = 201, artifactId = 303;
  const head = '2'.repeat(40);
  const repo = { id: 1278654816, full_name: repository };
  const actor = { id: 265701760, login: account };
  const success = { run_attempt: 1, status: 'completed', conclusion: 'success', head_sha: head };
  const run = { ...success, id: runId, repository: repo, head_repository: repo, actor, triggering_actor: actor,
    head_branch: 'main', event: 'workflow_dispatch', path: '.github/workflows/fcos-outlook-nom-b-fixture-qualification.yml' };
  const job = { ...success, id: 224, name: 'qualify', run_id: runId, started_at: new Date(time - 90_000).toISOString(),
    completed_at: new Date(time - 10_000).toISOString() };
  const artifact = { id: artifactId, name: 'nomination-' + (devee ? 'devee-rollback' : rollback ? 'rollback' : 'fixture') + '-qualification-' + runId, expired: false,
    workflow_run: { id: runId, head_sha: head }, created_at: new Date(time - 30_000).toISOString() };
  const producer = { sha: head, tree: { sha: '3'.repeat(40) } };
  let archive;
  const zip = () => {
    archive = execFileSync('zip', ['-qDr', '-', 'fcos', '_temp'], { cwd: root });
    artifact.digest = 'sha256:' + digest(archive);
  };
  zip();
  const base = '/repos/' + repository;
  const route = base + '/actions/runs/' + runId;
  const responses = new Map([
    [route, run],
    [route + '/attempts/1/jobs?per_page=100', { total_count: 1, jobs: [job] }],
    [route + '/artifacts?per_page=100', { total_count: 1, artifacts: [artifact] }],
    [base + '/git/commits/' + head, producer],
    [base + '/git/commits/' + controller, { sha: controller, tree: { sha: producer.tree.sha } }],
    [base + '/branches/main', { name: 'main', protected: true }],
  ]);
  const github = {
    read: path => { assert.ok(responses.has(path)); return responses.get(path); },
    archive: path => { assert.equal(path, base + '/actions/artifacts/' + artifactId + '/zip'); return archive; },
  };
  const input = { github, hostPlan, runId, artifactId, operator, directory, pdfs, reviewedPlan };
  input.reviewDigest = (rollback ? outlookRollbackArtifactReviewDigest : outlookFixtureReviewDigest)(input);
  const check = () => (rollback ? inspectOutlookRollbackRunnerArtifact : inspectOutlookFixtureRunnerInputs)(input);
  return { input, producer, run, job, artifact, proof, binding, zip, check };
}

test('binds a matching qualification tree and native ZIP without emitting private proof or authorizing writes', async t => {
  const f = fixture(t);
  const receipt = await f.check();
  assert.equal(receipt.status, 'inputs_verified_only');
  assert.equal(receipt.writeAuthorized, false);
  assert.equal(receipt.installedReceipt, installed.installedReceipt);
  for (const row of f.input.reviewedPlan.reviewed) assert.equal(JSON.stringify(receipt).includes(row.reviewedPdfSha256), false);
});

test('rejects a changed private pair, operator, enrollment, expiry or review before any provider read', async t => {
  for (const change of [
    input => { input.pdfs.email_body = input.pdfs.pdf_attachment; },
    input => { input.operator.id = input.reviewedPlan.baseline.actor; },
    input => { input.reviewedPlan.nominationPrefix = 'xyz'; },
    input => { input.reviewDigest = digest('other'); },
    input => { input.reviewedPlan.fixtureWindowSeconds = 601; },
  ]) {
    const f = fixture(t);
    change(f.input);
    f.input.github.read = () => assert.fail('provider called');
    await assert.rejects(f.check(), /NOM_B_FIXTURE_PRIVATE_/u);
  }
});

test('refuses an execution expiry embedded in the stable review', async t => {
  const f = fixture(t);
  f.input.reviewedPlan.prepareExpiresAt = new Date(time + 600_000).toISOString();
  f.input.github.read = () => assert.fail('provider called');
  await assert.rejects(f.check(), /NOM_B_FIXTURE_PRIVATE_REVIEW_CHANGED/u);
});

test('rejects substituted workflow, rerun, tree, job, artifact, archive, local bytes and evidence', async t => {
  for (const change of [
    f => { f.run.path = '.github/workflows/fcos-rapid-release.yml'; },
    f => { f.run.run_attempt = 2; },
    f => { f.producer.tree.sha = '7'.repeat(40); },
    f => { f.job.conclusion = 'skipped'; },
    f => { f.artifact.workflow_run.head_sha = '4'.repeat(40); },
    f => { f.artifact.expired = true; },
    f => { f.artifact.digest = 'sha256:' + digest('other archive'); },
    f => { writeFileSync(join(f.input.directory, '.vercel/output/config.json'), 'different'); },
    f => { writeFileSync(f.proof, '{}'); f.zip(); },
    f => { writeFileSync(join(f.input.directory, 'unreviewed'), 'different'); f.zip(); },
  ]) {
    const f = fixture(t);
    change(f);
    await assert.rejects(f.check(), /NOM_B_(?:FIXTURE|HOST)_/u);
  }
});

test('accepts only the rollback artifact qualified against the exact live application and installed adapter', async t => {
  const f = fixture(t, true);
  const receipt = await f.check();
  assert.deepEqual([receipt.installedReceipt, receipt.status, receipt.writeAuthorized], [8975974812, 'inputs_verified_only', false]);
  for (const replacement of [{ liveApp: 'b'.repeat(40) }, { installedReceipt: 8929494744 }, { filingOff: false }]) {
    const changed = { ...f.binding, ...replacement };
    writeFileSync(f.proof, JSON.stringify({ binding: changed, evidenceDigest: digest(changed) }));
    f.zip();
    await assert.rejects(f.check(), /NOM_B_FIXTURE_ARCHIVE_CONTENT_CHANGED/u);
  }
  const substituted = fixture(t, true);
  substituted.artifact.name = 'nomination-fixture-qualification-' + substituted.input.runId;
  await assert.rejects(substituted.check(), /QUALIFICATION_ARTIFACT_CHANGED/u);
});


test('DEVEE qualification accepts the native DEVEE artifact and refuses evidence labeled for Production', async t => {
  const f = fixture(t, true, true);
  const result = await f.check();
  assert.equal(result.writeAuthorized, false);
  f.artifact.name = 'nomination-rollback-qualification-' + f.input.runId;
  await assert.rejects(f.check(), /QUALIFICATION_ARTIFACT_CHANGED/u);
  f.artifact.name = 'nomination-devee-rollback-qualification-' + f.input.runId;
  delete f.binding.salesforceEnvironment;
  writeFileSync(f.proof, JSON.stringify({ binding: f.binding, evidenceDigest: digest(f.binding) }));
  f.zip();
  await assert.rejects(f.check(), /ARCHIVE_CONTENT_CHANGED/u);
});
