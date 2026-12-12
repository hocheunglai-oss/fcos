import { syncReleaseList } from '../api/_releaseListSync.js';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createReleaseListHandlers } from '../api/_releaseList.js';
import { createReleaseEvidenceReader, projectReleaseEvidence } from '../api/_releaseListEvidence.js';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { SALESFORCE_RELEASE_LIST_ENVIRONMENT, SALESFORCE_RELEASE_LIST_TASK } from '../scripts/lib/salesforce-release-list-evidence.mjs';
import { fcosConnectionIdentifier, fcosSalesforceEnvironment } from '../config/fcosConnections.js';

const revision = 'a'.repeat(64);
const journalSha = 'b'.repeat(40);
const releaseId = 'c'.repeat(64);
const evidenceFingerprint = 'd'.repeat(64);
const id = '1fd2548c-8936-4e44-bbb8-c323b85ea5e8';
const target = { target: 'salesforce', revision, journalSha, releaseId };

function job(environment, letter) {
  return { orgId: fcosSalesforceEnvironment(environment).orgId, jobId: `0Af${letter.repeat(12)}`, status: 'Succeeded',
    checkOnly: false, rollbackOnError: true, inventoryEvidenceSha256: evidenceFingerprint };
}

function receipt(extra = {}) {
  const payload = { schemaVersion: 1, sourceTreeHash: revision, releaseId,
    devee: job('devee', 'g'), qat: job('qat', 'h'),
    mirror: { repository: fcosConnectionIdentifier('salesforce', 'Shared Salesforce repository'),
      commit: journalSha, sourceTreeHash: revision, deveeJobId: job('devee', 'g').jobId },
    ...extra };
  return { sha: journalSha, task: SALESFORCE_RELEASE_LIST_TASK, environment: SALESFORCE_RELEASE_LIST_ENVIRONMENT,
    creator: { id: 42 }, payload: { ...payload, evidenceHash: digest(payload) } };
}

test('Salesforce-only receipts require matching jobs, target, mirror and trusted publisher', () => {
  const actors = new Set([42]);
  const qat = projectReleaseEvidence([receipt()], target, actors);
  assert.equal(qat.evidence.length, 3);
  assert.equal(qat.released, false);
  assert.equal(projectReleaseEvidence([receipt({ qat: job('devee', 'x') })], target, actors), null);
  assert.equal(projectReleaseEvidence([receipt()], { ...target, revision: 'e'.repeat(64) }, actors), null);
  assert.equal(projectReleaseEvidence([receipt()], target, new Set([31])), null);
  const missingApproval = projectReleaseEvidence([receipt({ production: job('production', 'p') })], target, actors);
  assert.equal(missingApproval.released, false);
  const live = projectReleaseEvidence([receipt({ production: { ...job('production', 'p'), authorizationSha256: revision } })], target, actors);
  assert.equal(live.released, true);
  assert.equal(live.evidenceFingerprint, qat.evidenceFingerprint);
});

test('testers cannot edit, and QAT acceptance neither survives new evidence nor grants Production approval', async () => {
  const entry = { id, title: 'Invoice change', targets: [target], updated_at:'2026-12-12T00:00:00Z' };
  const acceptance = { entry_id: id, target: target.target, revision, evidence_fingerprint: evidenceFingerprint, decision: 'accepted' };
  let currentFingerprint = evidenceFingerprint;
  let saved;
  const handlers = createReleaseListHandlers({
    canManage: profile => profile.admin === true,
    canTest: context => context.profile.tester === true,
    error: (message, status) => Object.assign(new Error(message), { status }),
    makeStore: () => ({ listEntries: async () => [entry], findEntry: async () => entry, listAcceptances: async () => [acceptance],
      submitAcceptance: async row => { saved = row; } }),
    makeEvidenceReader: () => async () => ({ evidenceFingerprint: currentFingerprint, evidence: [] }),
  });
  const tester = { profile: { id: 'tester', tester: true } };
  await assert.rejects(handlers.list({ profile: {} }), { status: 403 });
  await assert.rejects(handlers.save({}, tester), { status: 403 });
  assert.equal((await handlers.list(tester)).entries[0].targets[0].status, 'qat_accepted_production_hold');
  const request = { id, target: 'salesforce', revision, evidenceFingerprint, outcome: 'accepted', expectedUpdatedAt:entry.updated_at };
  await assert.rejects(handlers.accept({ ...request, expectedUpdatedAt:'2026-12-11T00:00:00Z' }, tester), {status:409});
  await handlers.accept(request, tester);
  assert.equal(saved.testerId, 'tester');
  currentFingerprint = 'e'.repeat(64);
  assert.equal((await handlers.list(tester)).entries[0].targets[0].status, 'ready_for_testing');
  await assert.rejects(handlers.accept(request, tester), { status: 409 });
});

test('FCOS journal requires verified staging, exact approval and live readback on the same deployment', async () => {
  const sha = '1'.repeat(40), hash = '2'.repeat(64);
  const manifest = createManifest({
    candidate: { sha, sourceDigest: hash, lockDigest: hash }, controllerSha: '3'.repeat(40),
    previous: { deploymentId: 'dpl_old', sha: '4'.repeat(40), configurationDigest: hash, schemaDigest: hash },
    paths: ['src/pages/SettingsWorkspace.jsx'], releaseId: 'release-list-fixture',
    publicEnvironment: { VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
      VITE_SUPABASE_PUBLISHABLE_KEY: `sb_publishable_${'p'.repeat(25)}` },
  });
  manifest.runtimeProfile = 'eur-hkd-dedicated-reporter-v1';
  const appTarget = { target: 'fcos', revision: sha, releaseId: manifest.releaseId };
  const records = [];
  function append(event, data) {
    const content = { kind: 'fcos_rapid_release_event', schemaVersion: 1, releaseId: manifest.releaseId,
      manifestHash: digest(manifest), sequence: records.length, previousHash: records.at(-1)?.payload.recordHash || null, event, data };
    records.push({ sha, task: 'fcos-release-journal', environment: 'fcos-release-journal-v1',
      creator: { id: 42 }, payload: { ...content, recordHash: digest(content) } });
  }
  const read = () => projectReleaseEvidence(records, appTarget, new Set([42]));
  const { buildId } = manifest.build;
  const url = `https://${fcosConnectionIdentifier('vercel','Project')}-abcdef123-${fcosConnectionIdentifier('vercel','Team')}.vercel.app`;
  const staged = { id: 'dpl_new', sha, buildId, url };
  append('release.prepared', { manifest });
  append('stage.result', { outcome: 'applied', result: staged });
  assert.equal(read(), null);
  append('smoke.passed', { passed: true, deploymentId: staged.id, buildId, login: true,
    restrictedAccess: true, businessWrites: 0, modules: manifest.selection.modules, normalRole: true });
  assert.equal(read()?.testingUrl, url);
  assert.deepEqual(await journalReader(records).discover(0), [appTarget]);
  assert.equal(read()?.approved, false);
  append('approval.accepted', { manifestHash: digest(manifest), candidateSha: sha, buildId, deploymentId: staged.id,
    previousDeploymentId: manifest.previous.deploymentId, environment: 'fcos-production-release', reviewer: targets().account,
    nativeReviewVerified: true, runId: 123, approvedAt: new Date().toISOString() });
  assert.equal(read()?.released, false);
  append('promote.result', { outcome: 'applied', result: staged });
  append('production.activated', { deploymentId: staged.id, buildId });
  append('live.passed', { passed: true, deploymentId: staged.id, buildId, observationMs: 300000 });
  append('release.complete', { deploymentId: staged.id });
  append('label.published', { deploymentId: staged.id, buildId });
  assert.equal(read()?.released, true);
  const unrelatedPublisher = records.map((record, index) => index ? record : { ...record, creator: { id: 43 } });
  assert.equal(projectReleaseEvidence(unrelatedPublisher, appTarget, new Set([42])), null);
  assert.equal(projectReleaseEvidence(records.slice(1), appTarget, new Set([42])), null);
  append('rollback.intent', { operationId: 'rollback-1' });
  assert.deepEqual(await journalReader(records).discover(0), []);
  assert.equal(read()?.released, false);
});

test('standalone Release List routes require an authenticated caller', async () => {
  const { default: endpoint } = await import('../api/release-list.js');
  for (const [name, isMutation] of [['releaseList', false], ['releaseListSave', true], ['releaseListAcceptance', true]]) {
    const headers = new Map();
    const response = { setHeader: (key, value) => headers.set(key, value), end() {} };
    await endpoint({ method: 'POST', headers: { 'x-fcos-function-name': name } }, response);
    assert.equal(response.statusCode, 401);
    assert.equal(headers.get('X-FCOS-Handler-Mutation'), isMutation ? '1' : '0');
    assert.equal(headers.get('cache-control'), 'no-store');
  }
});

function nativeSandboxFixture() {
  const records = [];
  const controllerSha = 'f'.repeat(40);
  const hash = 'a'.repeat(64);
  const scope = { candidateSha: journalSha, fingerprint: revision, controllerSha,
    ownerDigest: hash, runId: 123, environment: 'fcos-salesforce-sandbox-release' };
  const devee = { validationJob: job('devee', 'a').jobId, deploymentJob: job('devee', 'b').jobId };
  const qat = { validationJob: job('qat', 'c').jobId, deploymentJob: job('qat', 'd').jobId };
  for (const deployment of [devee, qat]) Object.assign(deployment, {
    inventoryDigest: hash, packageSha256: hash, deploymentReportDigest: hash, validationReportDigest: hash,
  });
  const mirror = { pullRequest: 9, commit: journalSha };
  function append(event, data) {
    const payload = { schemaVersion: 1, kind: 'fcos_rapid_release_event', manifestHash: hash, releaseId,
      sequence: records.length, previousHash: records.at(-1)?.payload.recordHash || null, event, data };
    records.push({ id: records.length + 1, sha: journalSha, creator: { id: 42 }, task: 'fcos-release-journal',
      environment: 'fcos-release-journal-v1', payload: { ...payload, recordHash: digest(payload) } });
  }
  function finishStage(stage, receipt) {
    append('salesforce.checkpoint', { stage, operation: 'validation', fingerprint: revision, outcome: 'resolved',
      job: { id: receipt.validationJob, packageSha256: hash } });
    append('salesforce.checkpoint', { stage, operation: 'deployment', fingerprint: revision, outcome: 'resolved',
      job: { id: receipt.deploymentJob, validationId: receipt.validationJob } });
  }
  const read = (input = target) => projectReleaseEvidence(records, input, new Set([42]));
  append('release.prepared', scope);
  finishStage('devee', devee);
  append('salesforce.checkpoint', { stage: 'shared_mirror', operation: 'publication', fingerprint: revision, outcome: 'resolved', mirror });
  finishStage('qat', qat);
  return { records, read, append, scope, mirror, devee, qat };
}

test('protected native Salesforce sandbox journal admits only the reviewed fingerprint and ordered QAT proof', async () => {
  const { records, read, append, scope, mirror, devee, qat } = nativeSandboxFixture();
  assert.equal(read(), null);
  append('release.waiting', { ...scope, state: 'salesforce_metadata_awaiting_production', mirror, devee, qat });
  assert.deepEqual(await journalReader(records).discover(0), [target]);
  assert.deepEqual(await journalReader(records.slice(1)).discover(0), []);
  assert.equal(read()?.evidence.length, 4);
  assert.equal(read()?.approved, false);
  assert.equal(read()?.released, false);
  assert.equal(read({ ...target, revision: 'c'.repeat(64) }), null);
});


test('public release journal reads use the pinned repository without a token', async () => {
  const observed = [];
  const reader = createReleaseEvidenceReader({ env:{}, fetcher:async (url, options) => {
    observed.push({ url, options });
    return new Response('[]',{status:200});
  } });
  const target = { target:'fcos',revision:'a'.repeat(40),releaseId:'public-release' };
  assert.equal(await reader(target),null);
  assert.equal(await reader(target),null);
  assert.equal(observed.length,1);
  const [{ url, options }] = observed;
  const pinned = new URL(url);
  assert.equal(pinned.origin,'https://api.github.com');
  assert.equal(pinned.pathname,'/repositories/1278654816/deployments');
  assert.equal(pinned.searchParams.get('sha'),target.revision);
  assert.equal(pinned.searchParams.get('environment'),'fcos-release-journal-v1');
  assert.equal(options.redirect,'error');
  assert.equal(Object.hasOwn(options.headers,'Authorization'),false);
});

function journalReader(rows) {
  return createReleaseEvidenceReader({
    env:{ FCOS_RELEASE_LIST_GITHUB_READ_TOKEN:'fixture', FCOS_RELEASE_LIST_JOURNAL_ACTOR_IDS:'42' },
    fetcher:async url => {
      const query = new URL(url).searchParams;
      return Response.json(rows.filter(row => row.environment === query.get('environment')
        && (!query.has('sha') || row.sha === query.get('sha')))
        .map(row => ({ ...row, created_at:'2026-12-12T00:00:00Z' })));
    },
  });
}

test('verified QAT discovery is repeat-safe and preserves admin details and combined entries', async () => {
  const now = Date.parse('2026-12-12T00:04:00Z');
  const reader = journalReader([receipt(),receipt()]);
  const entries = [];
  const store = {
    cursor: async () => new Date(now - 10000).toISOString(),
    advanceCursor:async (_, next) => assert.equal(Date.parse(next), now),
    listEntries:async () => entries,
    insertDiscovered:async rows => { entries.push(...rows); return rows; },
  };
  const sync = () => syncReleaseList(null, { store, reader, now });
  assert.deepEqual(await sync(), {verified:1,created:1});
  const [entry] = entries;
  assert.deepEqual(entry.targets,[target]);
  assert.equal(entry.created_by,'release-journal');
  entry.title = 'Edited by Finance';
  entry.targets.push({target:'fcos',revision:null});
  assert.equal((await sync()).created,0);
  assert.equal(entries[0].title,'Edited by Finance');
  assert.equal(entries.length,1);
  assert.deepEqual(await journalReader([{...receipt(), creator:{id:99}}]).discover(0),[]);
  assert.deepEqual(await journalReader([receipt({mirror:null})]).discover(0),[]);
  assert.deepEqual(await journalReader([receipt()]).discover(now),[]);
});

test('incomplete GitHub reads never advance the checkpoint', async () => {
  const reader = createReleaseEvidenceReader({env:{},fetcher:async () => new Response('',{status:503})});
  const store = { cursor: async () => '2026-01-01T00:00:00Z', advanceCursor:assert.fail, insertDiscovered:assert.fail };
  await assert.rejects(syncReleaseList(null,{reader,store,now:Date.parse('2026-12-12T00:00:00Z')}), /incomplete/);
});

test('only business details can change and test links stay inside QAT', async () => {
  const entry = {id,targets:[target],title:'QAT'};
  const context = {profile:{id:'admin'}};
  const handlers = createReleaseListHandlers({
    canManage:()=>true, canTest:async()=>false, error:(message,status)=>Object.assign(new Error(message),{status}),
    makeStore:()=>({ listEntries:async()=>[entry], listAcceptances:async()=>[], findEntry:async()=>entry,
      updateEntry:async (key,expected,patch)=>{ assert.equal(key,id); assert.ok(expected);
        assert.ok(!Object.hasOwn(patch,'targets')); return Object.assign(entry,patch); } }),
    makeEvidenceReader:()=>async()=>({evidenceFingerprint}),
  });
  const edit = {action:'update',id,title:'Status',expectedUpdatedAt:'2026-12-12T00:00:00Z',testerLabel:'Finance',testSteps:'Check status'};
  await assert.rejects(handlers.save({...edit,targets:[target]},context),{status:400});
  const path = '/lightning/r/STEM__c/a0H000000000000AAA/view';
  await assert.rejects(handlers.save({...edit,testStem:fcosSalesforceEnvironment('production').instanceUrl+path},context),{status:400});
  const url = fcosSalesforceEnvironment('qat').instanceUrl + path;
  await handlers.save({...edit,testStem:url},context);
  const [item] = (await handlers.list(context)).entries;
  assert.equal(item.testSteps,edit.testSteps);
  assert.equal(item.targets[0].testingUrl,url);
  assert.equal(item.targets[0].canAccept,false);
});

test('sync resists concurrent inserts and retries storage failure from the original checkpoint', async () => {
  const reader = { discover:async()=>[target], subject:async()=> 'Show invoice status' };
  const inserted = new Map();
  const advances = [];
  const now = Date.parse('2026-12-12T00:04:00Z');
  const store = {
    cursor:async()=>new Date(now - 1000).toISOString(), listEntries:async()=>[],
    advanceCursor:async (_, next)=>advances.push(next),
    insertDiscovered:async()=>{throw new Error('storage unavailable');},
  };
  await assert.rejects(syncReleaseList(null,{store,reader,now}), /storage unavailable/);
  assert.equal(advances.length,0);
  store.insertDiscovered = async ([row]) => {
    if (inserted.has(row.id)) return [];
    inserted.set(row.id,row);
    return [row];
  };
  const results = await Promise.all([0,1].map(offset=>syncReleaseList(null,{reader,store,now:now+offset})));
  assert.equal(results[0].created+results[1].created,1);
  assert.equal(inserted.size,1);
  assert.equal([...inserted.values()][0].title,'Salesforce · Show invoice status');
});

test('a recovered Production release must adopt one verified QAT receipt without changing tester identity', () => {
  const { records, read, append, scope, mirror, devee, qat } = nativeSandboxFixture();
  append('release.waiting', { ...scope, state: 'salesforce_metadata_awaiting_production', mirror, devee, qat });
  const sandbox = records.at(-1);
  const original = read();
  const production = { ...qat, validationJob: job('production','g').jobId, deploymentJob: job('production','h').jobId };
  const successor = { ...scope, controllerSha: '1'.repeat(40), environment: 'fcos-production-release', runId: 456 };
  function recovery(change = () => {}) {
    const rows = [];
    function add(event, data) {
      const payload = { schemaVersion: 1, kind: 'fcos_rapid_release_event', manifestHash: '2'.repeat(64),
        releaseId: 'linked-recovery', sequence: rows.length, previousHash: rows.at(-1)?.payload.recordHash || null, event, data };
      change(payload);
      rows.push({ ...sandbox, id: 100 + rows.length, payload: { ...payload, recordHash: digest(payload) } });
    }
    add('release.prepared', { ...successor, adoptedSandboxReceiptId: sandbox.id, adoptedSandboxManifestHash: sandbox.payload.manifestHash });
    const checkpoint = { stage: 'production', fingerprint: revision, productionRunId: 789, outcome: 'resolved' };
    add('salesforce.checkpoint', { ...checkpoint, operation: 'validation',
      job: { id: production.validationJob, packageSha256: production.packageSha256 } });
    add('salesforce.checkpoint', { ...checkpoint, operation: 'deployment',
      job: { id: production.deploymentJob, validationId: production.validationJob } });
    add('release.complete', { ...successor, runId: 789, state: 'salesforce_metadata_live',
      sandboxReceiptId: sandbox.id, mirror: { ...mirror }, production: { ...production } });
    return rows;
  }
  const project = changes => projectReleaseEvidence([...records,...changes], target, new Set([42]));
  const verified = project(recovery());
  assert.equal(verified.released, true);
  assert.equal(verified.evidence.length, 6);
  assert.equal(verified.evidenceFingerprint, original.evidenceFingerprint);
  for (const [index, mutate] of [
    [0, data => { data.adoptedSandboxManifestHash = '0'.repeat(64); }],
    [0, data => { data.adoptedSandboxReceiptId++; }],
    [1, data => { data.productionRunId = 987; }],
    [2, data => { data.job.validationId = qat.validationJob; }],
    [3, data => { data.controllerSha = scope.controllerSha; }],
    [3, data => { data.candidateSha = '7'.repeat(40); }],
    [3, data => { data.mirror.pullRequest++; }],
    [3, data => { data.production.packageSha256 = '9'.repeat(64); }],
  ]) assert.equal(project(recovery(row => { if (row.sequence === index) mutate(row.data); })).released, false);
  const tampered = recovery();
  tampered[2].payload.data.outcome = 'pending';
  const untrusted = recovery();
  untrusted[1].creator = { id: 7 };
  for (const rows of [tampered, untrusted, recovery().slice(1), recovery().slice(0,-1), [...recovery(), ...recovery()]]) {
    assert.equal(project(rows).released, false);
  }
});
