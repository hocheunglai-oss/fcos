import assert from 'node:assert/strict';
import test from 'node:test';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { digest, isDigest } from '../scripts/lib/rapid-release/contract.mjs';
import { staffPaymentSalesforceCheckpoints,
  verifyRetainedStaffPaymentSalesforce } from '../scripts/lib/rapid-release/staff-payment-salesforce-adoption.mjs';

const approvedCandidate = 'e377f61efdbf83a911d43748cb7ccea0d6762fd4';
const checkedAt = '2026-12-06T14:05:00.000Z';
const completedAt = '2026-12-06T13:50:00.000Z';
const submittedAt = '2026-12-06T13:47:48.569Z';
const permission = 'PermissionSet:Fixture';
const apex = 'ApexClass:FixtureTest';
const { environments, publication } = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');
const bot = { id: 41898282, login: 'github-actions[bot]' };
const deployments = [
  ['devee', 'bootstrap', 8326680932, '0AfHF000007NAlp0AG'],
  ['devee', 'validation', 8326765332, '0AfHF000007NBoL0AW'],
  ['devee', 'deployment', 8326766630, '0AfHF000007NBrZ0AW', '0AfHF000007NBoL0AW'],
  ['qat', 'bootstrap', 8326691385, '0AfBh000006pZebKAE'],
  ['qat', 'validation', 8326818418, '0AfBh000006pZgDKAU'],
  ['qat', 'deployment', 8326819645, '0AfBh000006pZptKAE', '0AfBh000006pZgDKAU'],
  ['production', 'bootstrap', 8326858466, '0Affu000001DctJCAS'],
  ['production', 'validation', 8326866887, '0Affu000001DcuvCAC'],
  ['production', 'deployment', 8326888214, '0Affu000001Dcy9CAC', '0Affu000001DcuvCAC'],
];
const mirror = { commit: '62d731f1800fe927914e56801021bcc0bc3bba44', pullRequest: 9 };

function fixture() {
  const fingerprint = digest('reviewed change'), sourceTreeHash = digest('authoritative tree');
  const sourcePlan = { salesforceFingerprint: fingerprint, salesforceSourceTreeHash: sourceTreeHash };
  const prior = { controllerSha: '1'.repeat(40), candidate: { sha: approvedCandidate }, build: { buildId: 'original-build' },
    releaseId: 'rapid-e377f61efdbf-fx-staff-payment-bootstrap-recovery', prerequisites: { plan: sourcePlan } };
  const manifest = { ...prior, controllerSha: '2'.repeat(40), releaseId: 'rapid-e377f61efdbf-fx-staff-payment-stage-recovery',
    prerequisites: { plan: { ...sourcePlan, staffPaymentPrerequisitesAdoptionReceiptId: 8300000001 } } };
  const reviewed = { fingerprint, binding: { sourceTreeHash, permissionSets: [],
    orgIds: Object.fromEntries(environments.map(item => [item.key, item.orgId])),
    testPlan: { level: 'RunLocalTests', minimumTests: 1, tests: [] } }, manifest: [permission, apex],
  review: { bootstrap: { components: [permission], permissionSets: [] } },
  nativeInventories: Object.fromEntries(environments.map(item => [item.key, {
    final: { inventoryHash: digest(item.key), files: {} },
  }])) };
  function checkpoint(id, stage, operation, locator) {
    return { id, creator: bot, created_at: completedAt, payload: { event: 'salesforce.checkpoint',
      data: { stage, operation, outcome: 'resolved', fingerprint, evidenceDigest: digest(id), ...locator } } };
  }
  const chain = deployments.map(([stage, operation, id, jobId, validationId = null]) =>
    checkpoint(id, stage, operation, { job: { id: jobId, validationId, submittedAt,
      ...(operation === 'deployment' ? {} : { packageSha256: digest(stage + operation) }) } }));
  chain.push(checkpoint(8326939516, 'shared_mirror', 'publication', { mirror }));
  const completedOperations = chain.map(({ payload: { data } }) => ({
    operationId: `salesforce:${data.stage}:${data.operation}`, evidenceDigest: data.evidenceDigest, intentRecorded: true, verified: true,
  }));
  const data = { manifestHash: digest(prior), passed: true, backwardCompatible: true, completedOperations,
    salesforce: { order: 'devee-mirror-qat-production', mirrorVerified: true, sourceTreeHash, fingerprint } };
  chain.forEach(({ payload }, sequence) => { payload.sequence = sequence; });
  chain.push({ creator: bot, payload: { event: 'prerequisites.result', sequence: chain.length,
    data: { outcome: 'applied', operationId: prior.releaseId + '-prerequisites', result: data } } });
  const passed = { id: 8326939885, created_at: completedAt, creator: bot,
    payload: { event: 'prerequisites.passed', sequence: chain.length, recordHash: digest(data), data } };
  chain.push(passed);
  const receipt = { id: 8300000001, payload: { recordHash: digest('original close'), data: {
    prerequisitesRecordId: passed.id, prerequisitesRecordHash: passed.payload.recordHash,
  } } };
  return { manifest, reviewed, history: { manifest: prior, chain, receipt }, passed };
}

function live(input, { changedPackage, changedInventory, changedMirror, failedJob } = {}) {
  const calls = [];
  const retained = staffPaymentSalesforceCheckpoints(input);
  const { manifest, reviewed } = input;
  const prepare = (stage, operation) => ({
    packageSha256: digest(changedPackage === stage + operation ? 'different' : stage + operation),
    cleanup: () => calls.push(`${stage}:${operation}:cleanup`),
    submit: () => assert.fail('Readback submitted a Salesforce package'),
  });
  const provider = {
    verifyIdentity: environment => calls.push(environment.key + ':identity'),
    prepareBootstrap: environment => prepare(environment.key, 'bootstrap'),
    prepareValidation: environment => prepare(environment.key, 'validation'),
    report(environment, jobId) {
      const [stage, operation] = deployments.find(row => row[3] === jobId);
      assert.equal(environment.key, stage);
      calls.push(stage + ':' + operation);
      const components = operation === 'bootstrap' ? [permission] : [permission, apex];
      const tests = operation === 'validation' ? 1 : 0;
      return { id: jobId, status: failedJob === operation ? 'Failed' : 'Succeeded', success: true, done: true,
        checkOnly: operation === 'validation', rollbackOnError: true, completedDate: completedAt,
        numberTestsTotal: tests, numberTestsCompleted: tests, numberComponentsDeployed: components.length,
        numberComponentsTotal: components.length,
        details: { componentSuccesses: components.map(component => {
          const [componentType, fullName] = component.split(':');
          return { componentType, fullName, success: true };
        }) } };
    },
    verifyInventory(environment) {
      calls.push(environment.key + ':inventory');
      return { orgId: environment.orgId, sourceTreeHash: null, verifiedAt: checkedAt, evidenceSha256: digest('native inventory'),
        inventoryHash: digest(changedInventory === environment.key ? 'different' : environment.key) };
    },
  };
  const execute = () => verifyRetainedStaffPaymentSalesforce({ manifest, reviewed, retained, provider,
    now: () => new Date(checkedAt), assertUnchanged() {},
    verifyMirror(deployment) {
      calls.push('mirror');
      assert.equal(deployment.jobId, deployments[2][3]);
      assert.equal(deployment.validationJobId, deployments[1][3]);
      const branch = 'fixture';
      const commit = changedMirror ? '3'.repeat(40) : mirror.commit;
      return { requestId: 8300000002, receiptId: 8300000003, proof: {
        releaseMode: 'reviewed-manifest-incremental-v1', sourceEnvironment: 'devee', sourceDeploymentJobId: deployment.jobId,
        sourceTreeHash: reviewed.binding.sourceTreeHash, repository: publication.repository, account: publication.requiredAccount,
        commit, branch, pullRequest: { number: mirror.pullRequest, state: 'OPEN', isDraft: true,
          baseRefName: publication.defaultBranch, headRefName: branch, headRefOid: commit },
      } };
    },
  });
  return { execute, calls };
}

test('Salesforce adoption requires the protected closure, exact original completed operations and linked validation', () => {
  assert.doesNotThrow(() => staffPaymentSalesforceCheckpoints(fixture()));
  for (const change of [
    input => { delete input.history.receipt; },
    input => { input.manifest.candidate = { sha: 'a'.repeat(40) }; },
    input => { input.manifest.build = { buildId: 'different-build' }; },
    input => { input.passed.payload.data.completedOperations[0].intentRecorded = false; },
    input => { input.history.chain[8].payload.data.job.validationId = deployments[4][3]; },
    input => { input.history.chain[8].payload.data.job.id = deployments[5][3]; },
    input => { input.history.chain[8].creator = { id: 1, login: 'other-user' }; },
    input => { input.history.chain[9].payload.data.mirror = { ...mirror, pullRequest: 10 }; },
  ]) {
    const input = fixture();
    change(input);
    assert.throws(() => staffPaymentSalesforceCheckpoints(input), /STAFF_PAYMENT_SALESFORCE_/);
  }
});

test('Salesforce readback checks jobs and current inventories with the original mirror proof in promotion order', async () => {
  const input = fixture();
  const { execute, calls } = live(input);
  const proof = await execute();
  assert.equal(proof.manifestHash, digest(input.manifest));
  assert.equal(proof.salesforce.fingerprint, input.reviewed.fingerprint);
  assert.equal(proof.completedOperations.length, 10);
  assert.ok(proof.completedOperations.every(row => row.verified && row.intentRecorded && isDigest(row.evidenceDigest)));
  assert.deepEqual(calls, environments.flatMap(({ key }) => [
    key + ':identity', key + ':bootstrap:cleanup', key + ':bootstrap', key + ':validation:cleanup',
    key + ':validation', key + ':deployment', key + ':inventory', ...(key === 'devee' ? ['mirror'] : []),
  ]));
});

test('Salesforce readback stops on package, job, current inventory or mirror drift', async () => {
  for (const [options, failure] of [
    [{ changedPackage: 'deveebootstrap' }, /STAFF_PAYMENT_SALESFORCE_ORIGINAL_PACKAGE_CHANGED/],
    [{ failedJob: 'deployment' }, /not a successful all-or-none proof/],
    [{ changedMirror: true }, /STAFF_PAYMENT_SALESFORCE_MIRROR_CHANGED/],
    [{ changedInventory: 'qat' }, /Current Salesforce org inventory receipt/],
  ]) {
    const { execute, calls } = live(fixture(), options);
    await assert.rejects(execute(), failure);
    assert.ok(calls.includes('devee:bootstrap:cleanup'));
    assert.ok(!calls.includes('production:identity'));
  }
});
