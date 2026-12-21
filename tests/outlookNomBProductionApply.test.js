import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { applyNomBProduction } from '../scripts/lib/rapid-release/outlook-nom-b-production-apply.mjs';
import { DeploymentJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { NOM_B_BRIDGE_COMPONENTS, NOM_B_BRIDGE_SCHEMA_COMPONENTS, NOM_B_QAT_CONTINUATION, NOM_B_REPAIRED_SCHEMA } from
  '../scripts/lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs';

const native = fcosSalesforceEnvironment('production');
const runId = 50844342658;
const owner = 'a'.repeat(64);
const now = () => new Date('2026-12-21T17:00:00.000Z');
const [bootstrap, validation, deploy] = ['1', '2', '3'].map(number => `0Af${number.repeat(15)}`);
const scope = {
  phase: 'production', releaseId: 'nom-b-source-production-test', manifestHash: 'b'.repeat(64), controllerSha: 'a'.repeat(40),
  sandboxReceiptId: 8732773744, candidateSha: NOM_B_QAT_CONTINUATION.candidateSha, liveAppSha: NOM_B_QAT_CONTINUATION.liveAppSha,
  reviewedFingerprint: NOM_B_QAT_CONTINUATION.reviewedFingerprint, ownedSourceSha256: NOM_B_QAT_CONTINUATION.sourceTreeHash,
  convertedPackageSha256: NOM_B_QAT_CONTINUATION.convertedPackageSha256,
};
const bootstrapHash = NOM_B_REPAIRED_SCHEMA.convertedBootstrapSha256;
const inventories = {
  baseline: { inventoryHash: '30eeb16e87014a9fa59187de776226a7d655eff1bbd591b3e47c91b481497bb7' },
  bootstrap: { inventoryHash: 'a1efab8d3b65d86b161c12574c1b0f3b92ee6faff32a31c5da17553d43a25653', projectedNativeInventory: true },
  final: { inventoryHash: 'cb160fe504da781c4b970047ee1192abd1bf6bc697acff2a09b32045077f2d0b', projectedNativeInventory: true },
};
const fullMembers = [...NOM_B_BRIDGE_COMPONENTS, ...NOM_B_REPAIRED_SCHEMA.testComponents, 'ApexClass:InvoiceControllerTest'];

function success(id, members, numberTests, checkOnly) {
  const componentSuccesses = members.map(member => {
    const [componentType, fullName] = member.split(':');
    return { componentType, fullName, success: true, deleted: false };
  });
  return { id, done: true, success: true, status: 'Succeeded', rollbackOnError: true, checkOnly,
    createdDate: now().toISOString(), completedDate: now().toISOString(), numberComponentsTotal: members.length,
    numberComponentsDeployed: members.length, numberTestsTotal: numberTests, numberTestsCompleted: numberTests,
    details: { componentSuccesses } };
}

function fixture() {
  const calls = [], records = [];
  let installed = 'baseline';
  const reports = {
    [bootstrap]: success(bootstrap, NOM_B_BRIDGE_SCHEMA_COMPONENTS, 0, false),
    [validation]: success(validation, fullMembers, 14, true),
    [deploy]: success(deploy, fullMembers, 0, false),
  };
  const journal = new DeploymentJournal({ github: { candidateSha: scope.candidateSha,
    async pages() { return records; }, async write(_, request) {
      if (request.payload.event === 'salesforce.checkpoint') {
        const { operation, outcome, job } = request.payload.data;
        calls.push(`${operation}:${outcome}:${job.id || 'intent'}`);
      }
      records.push({ id: records.length + 1, creator: { id: 41898282 }, sha: scope.candidateSha, payload: request.payload });
    } }, releaseId: scope.releaseId, manifestHash: scope.manifestHash, actorIds: [41898282] });
  const args = { scope: { ...scope }, runId, now, journal,
    plan: { fingerprint: scope.reviewedFingerprint, manifest: [...fullMembers], nativeInventories: { production: inventories },
      binding: { sourceTreeHash: scope.ownedSourceSha256, bootstrapSha256: NOM_B_REPAIRED_SCHEMA.bootstrapSha256,
        orgIds: { production: native.orgId }, permissionSets: [], testPlan: { level: 'RunLocalTests', minimumTests: 14, tests: [] } },
      review: { bootstrap: { components: [...NOM_B_BRIDGE_SCHEMA_COMPONENTS], permissionSets: [] } } },
    assertOwner: async () => owner, async assertNoOtherDeployment() {}, async verifyMirror() { calls.push('mirror'); },
    async assertFilingDisabled() { calls.push('filing-off'); },
    async assertAccessUnchanged({ phase, environment }) {
      assert.deepEqual(environment, native);
      assert.equal(installed, { before: 'baseline', bootstrap: 'bootstrap', after: 'final' }[phase]);
      calls.push(`access:${phase}`);
    },
    provider: {
      async verifyIdentity(environment) { assert.deepEqual(environment, native); },
      async verifyInventory(environment, checks) {
        assert.deepEqual(environment, native);
        calls.push(`inventory:${installed}`);
        return { orgId: native.orgId, sourceTreeHash: null, inventoryHash: inventories[installed].inventoryHash,
          evidenceSha256: owner, verifiedAt: now().toISOString() };
      },
      async prepareBootstrap(environment) {
        assert.deepEqual(environment, native);
        return { packageSha256: bootstrapHash, async submit() {
          assert.equal(calls.at(-1), 'bootstrap:pending:intent');
          calls.push('submit:bootstrap');
          installed = 'bootstrap';
          return { id: bootstrap };
        } };
      },
      async prepareValidation(environment) {
        assert.deepEqual(environment, native);
        return { packageSha256: scope.convertedPackageSha256, async submit() {
          assert.equal(calls.at(-1), 'validation:pending:intent');
          calls.push('submit:validation');
          return { id: validation };
        } };
      },
      async deploy(environment, validationId) {
        assert.deepEqual(environment, native);
        assert.equal(validationId, validation);
        assert.equal(calls.at(-1), 'deployment:pending:intent');
        installed = 'final';
        calls.push('submit:deployment');
        return { id: deploy };
      },
      async report(environment, id) {
        assert.deepEqual(environment, native);
        calls.push(`report:${id}`);
        return reports[id];
      },
    },
  };
  const prepare = changes => journal.append('release.prepared', { runId, controllerSha: scope.controllerSha, candidateSha: scope.candidateSha,
    adoptedSandboxReceiptId: scope.sandboxReceiptId, fingerprint: scope.reviewedFingerprint, ownerDigest: owner, ...changes });
  return { args, prepare, calls, reports, installed(phase) { installed = phase; } };
}

test('Production applies exact schema, validates the full source once and quick-deploys its own successful validation', async () => {
  const { args, prepare, calls } = fixture();
  await prepare();
  const proof = await applyNomBProduction(args);
  assert.deepEqual([proof.bootstrapJob, proof.validationJob, proof.deploymentJob], [bootstrap, validation, deploy]);
  assert.equal(proof.bootstrapPackageSha256, bootstrapHash);
  assert.equal(proof.inventoryDigest, inventories.final.inventoryHash);
  assert.deepEqual(calls.filter(call => call.startsWith('submit:')), ['submit:bootstrap', 'submit:validation', 'submit:deployment']);
  assert.deepEqual(calls.filter(call => call.startsWith('access:')), ['access:before', 'access:bootstrap', 'access:bootstrap', 'access:after']);
  assert.ok(calls.indexOf('access:before') < calls.indexOf('submit:bootstrap'));
  assert.ok(calls.indexOf('inventory:final') < calls.indexOf('access:after'));
  assert.equal((await args.journal.read()).at(-1).payload.data.productionRunId, runId);
});

test('missing or mismatched exact approval checkpoint never reaches provider calls', async () => {
  for (const prepareChanges of [null, { runId: runId + 1 }, { adoptedSandboxReceiptId: 1 }, { ownerDigest: null }]) {
    const { args, prepare, calls } = fixture();
    if (prepareChanges) await prepare(prepareChanges);
    await assert.rejects(applyNomBProduction(args), /PREPARATION_REQUIRED/);
    assert.deepEqual(calls, []);
  }
});

test('rejects assignments and baseline drift at the existing Production state', async () => {
  const withAssignment = fixture();
  withAssignment.args.plan.binding.permissionSets.push('FCOS_Nomination_Filing');
  await withAssignment.prepare();
  await assert.rejects(applyNomBProduction(withAssignment.args), /REVIEWED_PLAN_CHANGED/);
  assert.deepEqual(withAssignment.calls, []);

  const drift = fixture();
  await drift.prepare();
  drift.installed('bootstrap');
  await assert.rejects(applyNomBProduction(drift.args), /inventory receipt is absent, stale, or differs/);
  assert.ok(drift.calls.every(call => !call.startsWith('submit:')));
});

test('a lost bootstrap acknowledgement leaves the original intent and refuses resubmission', async () => {
  const { args, prepare, calls } = fixture();
  await prepare();
  args.provider.prepareBootstrap = async () => ({ packageSha256: bootstrapHash, async submit() {
    calls.push('submit:bootstrap');
    throw new Error('lost acknowledgment');
  } });
  await assert.rejects(applyNomBProduction(args), /lost acknowledgment/);
  await assert.rejects(applyNomBProduction(args), /SUBMISSION_UNOBSERVED/);
  assert.equal(calls.filter(call => call === 'submit:bootstrap').length, 1);
});

test('a known bootstrap is read back and its complete exact installed inventory verified before resuming', async () => {
  const { args, prepare, calls } = fixture();
  await prepare();
  const report = args.provider.report;
  args.provider.report = async () => { throw new Error('readback interrupted'); };
  await assert.rejects(applyNomBProduction(args), /readback interrupted/);
  args.provider.report = report;
  await applyNomBProduction(args);
  assert.equal(calls.filter(call => call === 'submit:bootstrap').length, 1);
  assert.equal(calls.filter(call => call === `report:${bootstrap}`).length, 1);
});

test('a failed or changed bootstrap report never admits full validation', async () => {
  for (const change of [report => { report.rollbackOnError = false; }, report => { report.status = 'Failed'; },
    report => { report.details.componentSuccesses.push({ componentType: 'CustomObject', fullName: 'Unexpected__c', success: true, deleted: false }); }]) {
    const { args, prepare, calls, reports } = fixture();
    await prepare();
    change(reports[bootstrap]);
    await assert.rejects(applyNomBProduction(args), /successful all-or-none proof|BOOTSTRAP_REPORT_CHANGED/);
    assert.ok(!calls.includes('submit:validation'));
  }
});

test('terminal full validation keeps the verified schema and does not Quick Deploy', async () => {
  const { args, prepare, calls, reports } = fixture();
  await prepare();
  Object.assign(reports[validation], { status: 'Failed', success: false });
  await assert.rejects(applyNomBProduction(args), /VALIDATION_FAILED/);
  const checkpoints = await args.journal.readSalesforceCheckpoints(scope.reviewedFingerprint);
  assert.equal(checkpoints.find(row => row.operation === 'bootstrap').outcome, 'resolved');
  assert.equal(checkpoints.find(row => row.operation === 'validation').validationTerminal.status, 'Failed');
  assert.ok(!calls.includes('submit:deployment'));
  await assert.rejects(applyNomBProduction(args), /VALIDATION_FAILED/);
  assert.equal(calls.filter(call => call.startsWith('submit:')).length, 2);
});
