import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { closeQuickJournal, inspectQuickClosure, readOriginalLog, verifyQuickNativeEvidence, verifyQuickRejection, verifyStemFixedQuickClosure }
  from '../scripts/release-stem-fixed-devee-quick-closure.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';

const controller = '94486fd3e2063bb5d7319943a0f0c930c6d9631b';
const runId = 47891164852, jobId = 146881863873, validationId = '0AfHF000007NIeY0AW';
const actor = { id: 265701760, login: 'hocheunglai-oss' };
const binding = { runId: 47900000000, revision: 'd'.repeat(40) };
const observed = '2026-12-08T03:04:05.000Z';
const failure = "Job ID can't be used for quick deployment. Possible reasons include the deployment hasn't been validated, has already been deployed, or the validation expired because you ran it more than 10 days ago.";
const reviews = [{ state: 'approved', user: actor, environments: [{ id: 23178773471, name: 'fcos-production-release' }] }];

test('closure log download keeps the GitHub credential on the pinned API request', async () => {
  const credential = 'fixture-authorization';
  const signed = 'https://productionresultssa1.blob.core.windows.net/actions/example?sig=fixture';
  const calls = [];
  const fetchImpl = async (url, options) => {
    calls.push({ url: String(url), options });
    if (calls.length === 1) return new Response(null, { status: 302, headers: { location: signed } });
    return new Response('wrong bytes', { headers: { 'content-type': 'text/plain' } });
  };
  await assert.rejects(readOriginalLog(credential, fetchImpl), /LOG_DIGEST_CHANGED/);
  assert.equal(calls[0].url, 'https://api.github.com/repos/hocheunglai-oss/fcos/actions/jobs/' + jobId + '/logs');
  assert.equal(calls[0].options.headers.authorization, 'Bearer ' + credential);
  assert.equal(calls[0].options.redirect, 'manual');
  assert.equal(calls[1].url, signed);
  assert.equal(calls[1].options.headers, undefined);
  assert.equal(calls[1].options.redirect, 'error');
  let attempted = 0;
  await assert.rejects(readOriginalLog(credential, async () => {
    attempted++;
    return new Response(null, { status: 302, headers: { location: 'https://example.com/download?sig=invalid' } });
  }), /LOG_REDIRECT_INVALID/);
  assert.equal(attempted, 1);
});

function historical() {
  return { run: { id: runId, run_attempt: 1, repository: { id: 1278654816 }, head_branch: 'main', head_sha: controller,
    path: '.github/workflows/fcos-stem-fixed-devee-preparation.yml', event: 'workflow_dispatch', actor,
    triggering_actor: actor, status: 'completed', conclusion: 'failure' },
  jobs: { total_count: 2, jobs: [
    { id: 146881512207, name: 'qualify', run_id: runId, run_attempt: 1, status: 'completed', conclusion: 'success' },
    { id: jobId, name: 'prepare-devee-and-mirror', run_id: runId, run_attempt: 1, status: 'completed', conclusion: 'failure',
      completed_at: '2026-12-07T18:31:57Z', steps: [{ name: 'Prepare the exact DEVEE deployment and verify the shared mirror', conclusion: 'failure' }] },
  ] }, reviews, log: '2026-12-07T18:31:54.8250382Z ' + failure };
}

const result = records => ({ done: true, totalSize: records.length, records });
function native() {
  const control = (Id, CreatedDate, CheckOnly, CreatedById = '005HF000005Z2yYYAS') => ({
    Id, CreatedDate, CreatedById, CheckOnly, Status: 'Succeeded', RollbackOnError: true, TestLevel: CheckOnly ? 'RunLocalTests' : null,
  });
  return { organization: result([{ Id: fcosSalesforceEnvironment('devee').orgId, IsSandbox: true }]), recent: result([]), active: result([]),
    controls: result([control('0AfHF000007NDrl0AG', '2026-12-06T16:53:51Z', false), control(validationId, '2026-12-07T06:54:22Z', true),
      control('0AfHF000007NPmT0AW', '2026-12-07T10:50:25Z', false, '0052x000002xQA1AAM')]) };
}

function journalFixture() {
  const rows = [];
  function add(id, event, data) {
    const content = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: 'metadata-958a4853-devee-preparation-binding-recovery',
      manifestHash: '029ebac5dff5353ae260e3b3ae236582040f8edbd40eb2cddca3e79737b0ae77',
      sequence: rows.length, previousHash: rows.at(-1)?.payload.recordHash ?? null, event, data };
    const row = { id, payload: { ...content, recordHash: digest(content) }, ref: controller, sha: controller,
      environment: 'fcos-release-journal-v1', creator: { id: 41898282, login: 'github-actions[bot]' } };
    rows.push(row);
    return row;
  }
  const fingerprint = '726df06a794b212d1ea538091b8cfa4fc5b4e2bd4c5e3e08f755afe9167ef904';
  add(8357131142, 'release.prepared', { attempt: 1, dispatcher: controller, candidateSha: '958a485315cc24d7f056462eac659ebb4825e06e',
    handoverId: 8357039956, runId });
  add(8357149731, 'salesforce.checkpoint', { fingerprint, stage: 'devee', operation: 'validation', outcome: 'resolved',
    evidenceDigest: '48dd0211b1ecca46c059bde533345ccb8768b3981a92c3a25f90906d95008001',
    job: { id: validationId, validationId: null, submittedAt: '2026-12-07T06:54:22.000Z' } });
  add(8357157275, 'salesforce.checkpoint', { fingerprint, stage: 'devee', operation: 'deployment', outcome: 'pending',
    evidenceDigest: '6f8880278cd01c5255b54454d7caf99fdab21a49a727d02be4584fa8ecec6336',
    job: { id: null, validationId, submittedAt: '2026-12-07T18:31:51.106Z' } });
  return { rows, read: async () => rows, assertNoUnresolvedOtherRelease: async () => {},
    append: async (event, data, { expectedPreviousHash }) => {
      assert.equal(rows.at(-1).payload.recordHash, expectedPreviousHash); return add(9000000000, event, data);
    } };
}

test('requires the specific original Salesforce rejection and successful native DEVEE controls', () => {
  verifyQuickRejection(historical());
  verifyQuickNativeEvidence(native());
  for (const change of [
    s => s.run.run_attempt++, s => { s.jobs.jobs[1].id++; }, s => { s.reviews = []; },
    s => { s.log = s.log.replace(failure, 'Request timed out'); }, s => { s.log += '\n' + s.log; },
    s => { s.log = s.log.replace('54.825', '55.825'); },
  ]) { const h = historical(); change(h); assert.throws(() => verifyQuickRejection(h)); }
  for (const change of [
    s => { s.organization.records[0].IsSandbox = false; }, s => { s.controls.records[0].CreatedById = 'wrong'; },
    s => { s.controls.records[1].CheckOnly = false; }, s => { s.controls.records[2].CreatedDate = observed; },
    s => { s.recent.done = false; }, s => { s.recent = result([{ Id: 'another' }]); }, s => { s.active = result([{ Id: 'active' }]); },
  ]) { const n = native(); change(n); assert.throws(() => verifyQuickNativeEvidence(n)); }
});

test('lost acknowledgement is recovered and a repeat performs no additional write or native effect', async () => {
  const journal = journalFixture();
  const append = journal.append;
  journal.append = async (...args) => { await append(...args); throw Error('lost acknowledgement'); };
  let reads = 0;
  const params = { journal, binding, readNative: () => { reads++; verifyQuickNativeEvidence(native()); }, now: () => new Date(observed) };
  const receipt = await closeQuickJournal(params);
  assert.equal(receipt.payload.data.terminalOutcome, 'quick_deploy_rejected_no_job');
  assert.equal(receipt.payload.data.job.id, null);
  assert.deepEqual(pendingOperations(journal.rows), []);
  assert.equal((await closeQuickJournal(params)).id, receipt.id);
  assert.equal(journal.rows.length, 4);
  assert.equal(reads, 1);
  const bogus = structuredClone(journal.rows);
  bogus[3].payload.data.evidence.matchingRequests = 1;
  assert.throws(() => inspectQuickClosure(bogus));
  const run = { ...historical().run, id: binding.runId, head_sha: binding.revision, path: '.github/workflows/fcos-stem-fixed-devee-quick-closure.yml',
    conclusion: 'success', run_started_at: '2026-12-08T03:00:00Z', updated_at: '2026-12-08T03:05:00Z' };
  const job = { run_id: run.id, run_attempt: 1, name: 'close-original-devee-quick', status: 'completed', conclusion: 'success' };
  const github = { pages: async () => journal.rows, read: async path => {
    if (path.endsWith('/approvals')) return reviews;
    if (path.includes('/jobs?')) return { total_count: 1, jobs: [job] };
    if (path.includes('/environments/')) return { ...reviews[0].environments[0], can_admins_bypass: false,
      protection_rules: [{ type: 'required_reviewers', reviewers: [{ reviewer: actor }] }] };
    return run;
  } };
  assert.equal((await verifyStemFixedQuickClosure({ github })).receiptId, receipt.id);
  run.conclusion = 'failure';
  await assert.rejects(verifyStemFixedQuickClosure({ github }));
});

test('altered source receipt or ambiguous Salesforce state prevents a closure', async () => {
  const journal = journalFixture();
  await assert.rejects(closeQuickJournal({ journal, binding, readNative: () => { throw Error('native evidence unavailable'); } }));
  assert.equal(journal.rows.length, 3);
  journal.rows[0].id++;
  assert.throws(() => inspectQuickClosure(journal.rows));
});

test('closure workflow grants DEVEE authentication and scoped journal writing', () => {
  const workflow = readFileSync(new URL('../.github/workflows/fcos-stem-fixed-devee-quick-closure.yml', import.meta.url), 'utf8');
  assert.match(workflow, /deployments: write/u);
  assert.match(workflow, /secrets.FCOS_RAPID_SALESFORCE_DEVEE_PRIVATE_KEY/u);
  assert.doesNotMatch(workflow, /SALESFORCE_(?:PRODUCTION|QAT|MIRROR)|contents: write|actions: write|pull_request_target/u);
});
