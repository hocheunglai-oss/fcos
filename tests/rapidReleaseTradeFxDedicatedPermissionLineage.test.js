import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  verifyDedicatedReporterPermissionHistory, verifyDedicatedReporterPermissionLineage,
} from '../scripts/lib/rapid-release/trade-fx-dedicated-permission-lineage.mjs';

const candidateSha = '8d4529ccefe9b15ddab2bcaa93c4f633555f860f';
const dispatcher = '0eeca84f184a48f1e7e3ce780d0b7a629337a4e7';
const metadataManifestHash = 'fd3c5e83f864b2729c0c93c0ea39a10ad43dd209bd0e22f51115586d07771dbd';
const tree = '4a4f89b20565389be4d36b7d54fa3c25c0752217df24202cf1a2a73817df79bc';
const fingerprint = '45b8b43d6f9ef00544e25e14023a35c493e10c2115dfd001952a64e9af2928b4';
const releaseId = 'metadata-8d4529cc-trade-fx-reporter-permission';
const operationId = releaseId + '-salesforce';
const workflowPath = '.github/workflows/fcos-trade-fx-reporter-permission.yml';
const permissionSetName = 'Fcos_Trading_FX_Cash_Report_Reader';
const production = fcosSalesforceEnvironment('production');
const owner = { id: 265701760, login: 'hocheunglai-oss' };
const bot = { id: 41898282, login: 'github-actions[bot]' };
const repository = { id: 1278654816, full_name: `${owner.login}/fcos`, default_branch: 'main', owner, archived: false };
const endpoint = `/repos/${repository.full_name}`;
const runPath = `${endpoint}/actions/runs/47597245084`;
const resumedDispatcher = 'a7e609763aa540a1d26a1614795db4c14b84f060';
const resumedPath = `${endpoint}/actions/runs/47599243500`;
const resumedCreated = '2026-12-06T02:47:00.000Z';
const resumedStarted = '2026-12-06T02:49:00.000Z';
const resumedObserved = '2026-12-06T02:50:00.000Z';
const resumedCompleted = '2026-12-06T03:15:00.000Z';
const createdAt = '2026-12-06T02:15:00.000Z';
const qualificationCompleted = '2026-12-06T02:16:00.000Z';
const goLiveStarted = '2026-12-06T02:17:00.000Z';
const goLiveCompleted = '2026-12-06T02:45:00.000Z';
const submittedAt = '2026-12-06T02:20:00.000Z';
const environment = { id: 23178773471, name: 'fcos-production-release' };

function salesforceCheckpoints(stage, validationId, deploymentId) {
  const job = (id, validationId) => ({ id, validationId, submittedAt,
    ...(validationId === null ? { packageSha256: '4'.repeat(64) } : {}) });
  return [
    checkpoint(stage, 'validation', 'pending', { job: job(null, null) }),
    checkpoint(stage, 'validation', 'pending', { job: job(validationId, null) }),
    checkpoint(stage, 'validation', 'resolved', { job: job(validationId, null) }),
    ...(stage === 'production' ? [checkpoint(stage, 'preparation', 'evidence', { preparation: { validationJobId: validationId } })] : []),
    checkpoint(stage, 'deployment', 'pending', { job: job(null, validationId) }),
    checkpoint(stage, 'deployment', 'pending', { job: job(deploymentId, validationId) }),
    checkpoint(stage, 'deployment', 'resolved', { job: job(deploymentId, validationId) }),
  ];
}

function checkpoint(stage, operation, outcome, detail = {}) {
  const record = { fingerprint, stage, operation, outcome, ...detail };
  return { event: 'salesforce.checkpoint', data: { ...record, evidenceDigest: digest(record) } };
}

function journalPayloads() {
  const approval = { event: 'approval.accepted', data: { manifestHash: metadataManifestHash,
    nativeReviewVerified: true, reviewer: owner.login, approvedAt: createdAt, runId: 47597245084, runAttempt: 1,
    environment: environment.name, effect: 'deploy-reporter-permission-metadata-only', dispatcherSha: dispatcher,
    candidateSha, fingerprint } };
  const intent = { event: 'prerequisites.intent', data: { operationId, runId: 47597245084, runAttempt: 1,
    fingerprint, sourceTreeHash: tree } };
  const mirror = { commit: '8ce22beeb2648986e70c8dfc07fb9f7011e37e6c', pullRequest: 9 };
  const reread = checkpoint('shared_mirror', 'publication', 'resolved', { mirror });
  reread.data.evidenceDigest = '8'.repeat(64);
  const devee = salesforceCheckpoints('devee', '0Af000000000000001', '0Af000000000000002');
  const verifyDevee = operation => structuredClone(devee.find(row => row.data.operation === operation && row.data.outcome === 'resolved'));
  const records = [approval, intent,
    ...['devee', 'qat', 'production'].map(stage => checkpoint(stage, 'inventory-checkpoint', 'evidence')),
    ...devee,
    checkpoint('shared_mirror', 'publication', 'pending'),
    checkpoint('production', 'restoration-checkpoint', 'evidence'),
    checkpoint('shared_mirror', 'publication', 'resolved', { mirror }),
    verifyDevee('validation'), verifyDevee('deployment'),
    ...['devee', 'qat', 'production'].map(stage => checkpoint(stage, 'inventory-checkpoint', 'evidence')),
    ...salesforceCheckpoints('qat', '0Af000000000000003', '0Af000000000000004'),
    ...salesforceCheckpoints('production', '0Af000000000000005', '0Af000000000000006'), reread,
  ];
  const resolved = new Map();
  for (const row of records.filter(row => row.event === 'salesforce.checkpoint' && row.data.outcome === 'resolved')) {
    const phase = `${row.data.stage}:${row.data.operation}`;
    resolved.set(phase, { operationId: `salesforce:${phase}`, evidenceDigest: row.data.evidenceDigest,
      verified: true, intentRecorded: true });
  }
  return [...records, { event: 'prerequisites.result', data: { operationId, outcome: 'applied', recovery: {
    originalRunId: 47597245084, originalMirrorIntentId: 8319407077, runId: 47599243500, runAttempt: 1,
    authorizedAt: resumedCreated, scopeDigest: 'a4e77964046b1f66b1a736441896bed070c8c56053c46c60aede859dcab8c2d5',
  }, result: {
    passed: true, manifestHash: metadataManifestHash, backwardCompatible: true, completedOperations: [...resolved.values()],
    salesforce: { order: 'devee-mirror-qat-production', mirrorVerified: true, sourceTreeHash: tree, fingerprint },
  } } }];
}

function githubRecords(payloads) {
  let previousHash = null;
  let isResumed = false;
  return payloads.map(({ event, data }, sequence) => {
    const body = { schemaVersion: 1, kind: 'fcos_rapid_release_event', manifestHash: metadataManifestHash, releaseId,
      sequence, previousHash, event, data };
    const recordHash = digest(body);
    previousHash = recordHash;
    let id = 400 + sequence;
    const timestamp = isResumed ? resumedObserved : submittedAt;
    if (data.stage === 'shared_mirror' && data.outcome === 'pending') id = 8319407077;
    if (data.stage === 'devee' && data.outcome === 'resolved') {
      if (data.operation === 'validation') id = isResumed ? 8319636883 : 8319388834;
      if (data.operation === 'deployment') id = isResumed ? 8319639781 : 8319398916;
    }
    if (data.operation === 'restoration-checkpoint') {
      id = 8319418328;
      isResumed = true;
    }
    return { id, created_at: timestamp, creator: bot, sha: candidateSha, ref: candidateSha,
      environment: 'fcos-release-journal-v1', task: 'fcos-release-journal', repository_url: 'https://api.github.com' + endpoint,
      payload: { ...body, recordHash } };
  });
}

function fixture() {
  const workflow = { type: 'file', sha: '821ea3ab112b89a9774069d17100dfd9f7f95e56' };
  const run = { id: 47597245084, workflow_id: 442574755, run_attempt: 1, repository, head_repository: repository,
    event: 'workflow_dispatch', status: 'completed', conclusion: 'failure', head_branch: 'main', head_sha: dispatcher,
    path: workflowPath, actor: { ...owner }, triggering_actor: { ...owner }, created_at: createdAt };
  const job = { run_id: run.id, run_attempt: 1, head_sha: dispatcher, status: 'completed', conclusion: 'success' };
  const jobs = { total_count: 2, jobs: [
    { ...job, id: 301, name: 'qualify', started_at: createdAt, completed_at: qualificationCompleted },
    { ...job, id: 302, name: 'go-live-salesforce-only', conclusion: 'failure', started_at: goLiveStarted, completed_at: goLiveCompleted },
  ] };
  const resumedRun = { ...run, id: 47599243500, conclusion: 'success', head_sha: resumedDispatcher,
    created_at: resumedCreated };
  const resumedJob = { ...job, run_id: resumedRun.id, head_sha: resumedDispatcher };
  const resumedJobs = { total_count: 2, jobs: [
    { ...resumedJob, id: 303, name: 'qualify', started_at: resumedCreated, completed_at: resumedStarted },
    { ...resumedJob, id: 304, name: 'go-live-salesforce-only', started_at: resumedStarted, completed_at: resumedCompleted },
  ] };
  const responses = new Map([
    [resumedPath, resumedRun], [`${resumedPath}/attempts/1/jobs?per_page=100`, resumedJobs],
    [`${resumedPath}/approvals`, [{ state: 'approved', user: { ...owner }, environments: [environment] }]],
    [`${endpoint}/contents/${workflowPath}?ref=${resumedDispatcher}`,
      { type: 'file', sha: 'fe79e373f2a484d87cd8c4ef8df72cc6f496b4b6' }],
    [runPath, run], [`${runPath}/attempts/1/jobs?per_page=100`, jobs],
    [`${runPath}/approvals`, [{ state: 'approved', user: { ...owner }, environments: [environment] }]],
    [`${endpoint}/contents/${workflowPath}?ref=${dispatcher}`, workflow],
  ]);
  const records = journalPayloads();
  const github = {
    identity: async () => ({ repo: repository, user: bot }),
    read: async path => { assert.ok(responses.has(path)); return responses.get(path); },
    pages: async path => {
      assert.equal(path, `${endpoint}/deployments?environment=fcos-release-journal-v1&sha=${candidateSha}&per_page=100`);
      return githubRecords(records).reverse();
    },
  };
  const productionManifest = {
    candidate: { sha: '36a13b88687d6308d607ba8d29ddb597b2489990',
      sourceDigest: 'b0debac19668c2513e013ce5b2e43c25fca06325adf93d65b93657f0a3a81201',
      lockDigest: '9b3d6eb4824ea8688022b9ba249041e25c44b8cebc5443d59c55d8a2da5da378' },
    previous: { sha: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead', deploymentId: 'dpl_CkxdTEzypv6R7L7HumJW6YvLrrAE' },
    selection: { salesforce: false, database: false }, authorization: { financialAuthority: false },
    build: { buildId: 'b'.repeat(64) }, prerequisites: null,
  };
  const scope = { orgId: production.orgId, isSandbox: false, permissionSetName, permissionSetId: '0PS000000000000001',
    complete: true, readOnly: true, broadPermissionsDenied: true, businessWrites: 0, observedAt: new Date().toISOString(),
    objects: ['Trade_Cash_Event__c', 'Trade_Cash_Valuation__c'].map((name, index) => ({ name, read: true, create: false,
      edit: false, delete: false, modifyAllRecords: false, viewAllFields: false, viewAllRecords: index === 0 })),
    fields: ['Cash_HKD_Amount__c', 'Cash_Native_Amount__c', 'Cash_USD_Amount__c', 'Currency__c', 'FX_Native_Currency__c',
      'FX_Rate__c', 'FX_Revision__c', 'FX_Valuation_Basis__c', 'Payment_Date__c'].map(field => ({
      name: 'Trade_Cash_Event__c.' + field, readable: true, editable: false,
    })),
  };
  let scopeReads = 0;
  const check = () => verifyDedicatedReporterPermissionLineage({ github, productionManifest,
    readCurrentPermissionScope: async request => {
      assert.deepEqual(request, { orgId: production.orgId, permissionSetName });
      scopeReads++;
      return scope;
    },
  });
  return { run, jobs, responses, records, github, productionManifest, scope, check, scopeReads: () => scopeReads };
}

test('binds the unique completed metadata-only lineage and a fresh exact permission catalog to the app-only cutover', async () => {
  const input = fixture();
  input.scope.fields.reverse();
  input.scope.discardedPrivateTransportProperty = 'requires-no-proof-output';
  const { proofDigest, ...proof } = await input.check();
  assert.equal(input.scopeReads(), 1);
  assert.equal(proofDigest, digest(proof));
  assert.equal(proof.manifestHash, digest(input.productionManifest));
  assert.equal(proof.qualificationJobId, 303);
  assert.equal(proof.promotionJobId, 304);
  assert.equal(proof.originalRunId, 47597245084);
  assert.equal(proof.approvalId, 400);
  assert.equal(proof.completionId, 400 + input.records.length - 1);
  assert.equal(proof.businessWrites, 0);
  assert.equal(proof.operations[2].receiptId, proof.completionId - 1);
  assert.equal(proof.operations.at(-1).jobId, '0Af000000000000006');
  assert.equal(JSON.stringify(proof).includes('requires-no-proof-output'), false);
  input.scope.observedAt = new Date(Date.parse(input.scope.observedAt) - 1_000).toISOString();
  const repeated = await input.check();
  assert.equal(repeated.scopeDigest, proof.scopeDigest);
  assert.notEqual(repeated.proofDigest, proofDigest);
});

test('allows the protected stage to verify only historical metadata receipts', async () => {
  const input = fixture();
  const { historyDigest, ...history } = await verifyDedicatedReporterPermissionHistory(input);
  assert.equal(historyDigest, digest(history));
  assert.equal(history.kind, 'fcos-trade-fx-dedicated-permission-history/v1');
  assert.equal(history.businessWrites, 0);
  assert.equal(history.scopeDigest, undefined);
  assert.equal(input.scopeReads(), 0);
  assert.equal((await input.check()).historyDigest, historyDigest);
});

test('rejects wrong targets, native runs, jobs, workflows, and owner approval before querying Salesforce', async () => {
  const alterations = [
    input => { input.productionManifest.selection.database = true; },
    input => { input.productionManifest.candidate.sourceDigest = '0'.repeat(64); },
    input => { input.run.run_attempt = 2; },
    input => { input.run.conclusion = 'success'; },
    input => { input.responses.get(resumedPath).conclusion = 'failure'; },
    input => { input.run.triggering_actor.id = 1; },
    input => { input.jobs.jobs[1].head_sha = 'f'.repeat(40); },
    input => { input.jobs.jobs[1].completed_at = '2026-12-06T02:18:00.000Z'; },
    input => { input.responses.get(`${runPath}/approvals`)[0].state = 'rejected'; },
    input => { input.responses.get(`${endpoint}/contents/${workflowPath}?ref=${dispatcher}`).sha = '1'.repeat(40); },
  ];
  for (const alter of alterations) {
    const input = fixture();
    alter(input);
    await assert.rejects(input.check(), { code: 'TRADE_FX_DEDICATED_PERMISSION_LINEAGE_UNVERIFIED' });
    assert.equal(input.scopeReads(), 0);
  }
});

test('rejects durable gaps, changed receipts, unsolicited effects, and unresolved submissions', async () => {
  const alterations = [
    rows => { rows.pop(); },
    rows => { rows[0].data.effect = 'allow-payment-writes'; },
    rows => { rows[1].data.sourceTreeHash = '0'.repeat(64); },
    rows => { rows.splice(4, 0, checkpoint('production', 'permission:Payment', 'resolved')); },
    rows => { rows.splice(6, 1); },
    rows => { [rows[5], rows[8]] = [rows[8], rows[5]]; },
    rows => { rows.at(-2).data.mirror = { commit: 'b'.repeat(40), pullRequest: 9 }; },
    rows => { rows.at(-2).data.outcome = 'pending'; },
    rows => { rows.at(-1).data.recovery.originalMirrorIntentId++; },
    rows => { rows.at(-1).data.recovery.scopeDigest = '0'.repeat(64); },
    rows => { rows.at(-1).data.result.completedOperations[3].evidenceDigest = '0'.repeat(64); },
  ];
  for (const alter of alterations) {
    const input = fixture();
    alter(input.records);
    await assert.rejects(input.check(), { code: 'TRADE_FX_DEDICATED_PERMISSION_LINEAGE_UNVERIFIED' });
    assert.equal(input.scopeReads(), 0);
  }
});

test('rejects stale, incomplete or excessive current permissions even after valid metadata promotion', async () => {
  const alterations = [
    scope => { scope.observedAt = new Date(Date.now() - 360_000).toISOString(); },
    scope => { scope.orgId = fcosSalesforceEnvironment('devee').orgId; },
    scope => { scope.complete = false; },
    scope => { scope.broadPermissionsDenied = false; },
    scope => { scope.objects[0].edit = true; },
    scope => { scope.objects[1].viewAllRecords = true; },
    scope => { scope.objects[1].viewAllFields = true; },
    scope => { scope.fields[0].editable = true; },
    scope => { scope.fields.push({ name: 'Payment__c.Amount__c', readable: true, editable: false }); },
    scope => { scope.fields[0] = scope.fields[1]; },
  ];
  for (const alter of alterations) {
    const input = fixture();
    alter(input.scope);
    await assert.rejects(input.check(), { code: 'TRADE_FX_DEDICATED_PERMISSION_SCOPE_UNVERIFIED' });
    assert.equal(input.scopeReads(), 1);
  }
});
