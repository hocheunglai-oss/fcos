import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { applyProductionInvoiceForm } from '../scripts/lib/rapid-release/hk2627965t-production-writer.mjs';
import { baseline } from '../scripts/lib/rapid-release/hk2627965t-source.mjs';
import { fixtureComponentFiles, fixtureQatScope, fixtureQatXml, fixtureReadbackFiles as files, fixtureSourceHash as sourceHash } from '../scripts/lib/rapid-release/hk2627965t-fixture-source.mjs';
import { fixturePromotion } from '../scripts/lib/rapid-release/hk2627965t-fixture-promotion.mjs';
const { fingerprint, testPlan } = fixturePromotion;
const scope = fixtureQatScope[0];
const components = fixtureQatScope.map(id => ({ id, files: fixtureComponentFiles[id] }));
import { DeploymentJournal } from '../scripts/lib/rapid-release/journal.mjs';

const environment = fcosSalesforceEnvironment('production');
const beforeDigest = '141b138a1ffa9af2cdd53400c58573bba3814507f4568ab7b97c401c0e1b81d3';
const afterDigest = '5a110d718a8d58ddb90ed7207165c9f1a83ab00e639bb6937979c57f2d7cf646';
const packageSha256 = digest('adopted QAT package');
const validationJob = '0Af' + 'a'.repeat(15);
const deploymentJob = '0Af' + 'b'.repeat(15);
const layout = { success: true, componentType: 'Layout', fullName: 'Payment__c-Payment Layout' };
const hashes = [
  'aebabf0918c1f796465b562e9d9d3f31d6d50a61494643721759d8866b7edd41',
  'e6af238b25a5b050447ceac9f28d20523211ecf1b701effb6cd1797548b3ee50',
  '5b0642735826002bc0c0309154622d3b16108678798c8d432ff61570bc04ee75',
  'eccc74679c82a8c841d73c867975d864cc6b6067652a29716997ea2cbb67491b',
  '579de5108fcb1d64c4b0b69889fbb6c6222ab3407b287ca8e733aa10cfa8d039',
  '0b685259a0d2e73fb811d25d4c28857e15be8fc0e99d1d5e258d1fd2989f327d',
  'a242f6e22b472afffbd726be71165de394e417355cdf1edd81b5601278ddea32',
];

function fixture() {
  const events = [], ledger = [];
  const state = {};
  const github = { candidateSha: baseline, pages: async () => ledger,
    write: async (path, { payload }) => { ledger.push({ creator: { id: 7 }, payload }); } };
  const journal = new DeploymentJournal({ github, releaseId: 'production-fixture', manifestHash: digest('plan'), actorIds: [7] });
  const originalCheckpoint = journal.checkpoint.bind(journal);
  journal.checkpoint = async args => {
    events.push([args.operation, args.record.status]);
    return originalCheckpoint(args);
  };
  const plan = { manifestPath: 'package.xml', manifest: [...fixtureQatScope], review: { components: structuredClone(components) },
    binding: { manifestSha256: digest(fixtureQatXml), testPlan: structuredClone(testPlan) },
    finalInventory: { sourceTreeHash: sourceHash, files: Object.fromEntries(files.map((name, index) => [name, { sha256: hashes[index] }])) } };
  const native = {
    verifyIdentity(target) { assert.equal(target, environment); events.push(['identity']); },
    prepareValidation(target, scoped) {
      assert.equal(target, environment);
      events.push(['convert']);
      if (state.conversionError) throw new Error('Unexpected normalized package file');
      assert.deepEqual(scoped.review.components, components);
      assert.deepEqual(scoped.binding.testPlan, testPlan);
      return { packageSha256,
        submit() {
          events.push(['validate']);
          if (state.submitError) throw new Error('Uncertain validation acknowledgement');
          return { id: validationJob };
        },
        cleanup() { events.push(['cleanup']); } };
    },
    deploy(target, validation) {
      assert.equal(target, environment);
      assert.equal(validation, validationJob);
      events.push(['deploy']);
      if (state.deployError) throw new Error('Uncertain deployment acknowledgement');
      return { id: deploymentJob };
    },
    report(target, id) {
      assert.equal(target, environment);
      events.push(['report', id]);
      const checkOnly = id === validationJob;
      if (!checkOnly && state.reportError) throw new Error('Deployment report unavailable');
      const componentSuccesses = [{ success: true, componentType: 'LightningComponentBundle', fullName: 'fcbInvoiceForm' }, { success: true, componentType: 'ApexClass', fullName: 'FcosBuyerInvoiceValuationV2Test' }];
      if (state.badQuickScope && !checkOnly) componentSuccesses.push(layout);
      if (checkOnly && state.extraComponent) componentSuccesses.push(layout);
      return { id, done: true, status: checkOnly && state.failedValidation ? 'Failed' : 'Succeeded',
        success: !checkOnly || !state.failedValidation, checkOnly, rollbackOnError: true,
        completedDate: checkOnly ? '2026-12-09T09:30:00Z' : '2026-12-09T09:31:00Z',
        numberComponentsTotal: 2, numberComponentsDeployed: 2, numberComponentErrors: 0,
        numberTestsTotal: checkOnly ? 6 : 0, numberTestsCompleted: checkOnly ? 6 : 0, numberTestErrors: 0,
        details: { componentSuccesses, runTestResult: { successes: checkOnly ? fixturePromotion.testMethods.map(methodName => ({ name: testPlan.tests[0], methodName: state.badTest ? 'unexpected' : methodName })) : [] } } };
    },
  };
  const args = { beforeDigest, afterDigest, environment, fingerprint, packageSha256, plan, journal, native,
    assertOwner: async ({ operation, validationJobId, deploymentJobId, packageSha256: observed }) => {
      assert.equal(observed, packageSha256);
      assert.equal(validationJobId, operation === 'validation' ? null : validationJob);
      assert.equal(deploymentJobId, null);
      events.push(['owner', operation]);
      return digest(state.ownerChanges && events.length > 4 ? 'new owner' : 'owner');
    },
    readBundle: async (target, which) => {
      assert.equal(target, environment);
      events.push(['read', which]);
      return which === 'before' ? beforeDigest : state.drift ? beforeDigest : afterDigest;
    } };
  return { args, events, ledger, state, run: overrides => applyProductionInvoiceForm({ ...args, ...overrides }),
    count: name => events.filter(([event]) => event === name).length };
}

test('journals package digest and exact intent before each Production call, then reads back the finished bundle', async () => {
  const { run, events, ledger } = fixture();
  assert.deepEqual(await run(), { validationJob, deploymentJob, bundleDigest: afterDigest });
  assert.deepEqual(events, [
    ['identity'], ['convert'], ['owner', 'validation'], ['read', 'before'], ['validation', 'submitting'],
    ['owner', 'validation'], ['validate'], ['validation', 'Submitted'], ['cleanup'], ['report', validationJob], ['validation', 'Succeeded'],
    ['owner', 'deployment'], ['read', 'before'], ['deployment', 'submitting'], ['owner', 'deployment'],
    ['deploy'], ['deployment', 'Submitted'], ['report', deploymentJob], ['read', 'after'], ['deployment', 'Succeeded'],
  ]);
  assert.deepEqual(ledger.map(({ payload: { data: { job, outcome } } }) => [job.id, job.validationId, job.packageSha256, outcome]), [
    [null, null, packageSha256, 'pending'], [validationJob, null, packageSha256, 'pending'], [validationJob, null, packageSha256, 'resolved'],
    [null, validationJob, undefined, 'pending'], [deploymentJob, validationJob, undefined, 'pending'], [deploymentJob, validationJob, undefined, 'resolved'],
  ]);
});

test('rejects alternate environments, expanded scope, different Apex tests and changed source bytes before touching Salesforce', async () => {
  for (const target of [fcosSalesforceEnvironment('qat'), { ...environment, username: 'different@example.com' }]) {
    const { run, events } = fixture();
    await assert.rejects(run({ environment: target }), /PRODUCTION_TARGET_CHANGED/u);
    assert.deepEqual(events, []);
  }
  for (const alter of [
    plan => plan.manifest.push('Layout:Payment__c-Payment Layout'),
    plan => plan.review.components[0].files.push('layouts/Payment__c-Payment Layout.layout-meta.xml'),
    plan => plan.binding.testPlan.tests.push('OtherTest'),
    plan => { plan.finalInventory.files[files[1]].sha256 = '0'.repeat(64); },
    plan => { plan.invoiceAppPlacement = { production: { app: 'Unexpected' } }; },
    plan => { plan.paymentLayoutPlacement = { production: { resource: 'Unexpected' } }; },
  ]) {
    const { run, args, events } = fixture();
    alter(args.plan);
    await assert.rejects(run(), /PRODUCTION_REVIEWED_PACKAGE_CHANGED/u);
    assert.deepEqual(events, []);
  }
});

test('a conversion scope error or changed owner prevents submission', async () => {
  const conversion = fixture();
  conversion.state.conversionError = true;
  await assert.rejects(conversion.run(), /Unexpected normalized package file/u);
  assert.deepEqual(conversion.ledger, []);
  const owner = fixture();
  owner.state.ownerChanges = true;
  await assert.rejects(owner.run(), /PRODUCTION_OWNER_CHANGED/u);
  assert.equal(owner.count('validate'), 0);
  assert.equal(owner.ledger[0].payload.data.job.id, null);
});

test('an unresolved original validation intent never triggers another submission', async () => {
  const { run, count, ledger, state } = fixture();
  state.submitError = true;
  await assert.rejects(run(), /Uncertain validation acknowledgement/u);
  assert.equal(ledger[0].payload.data.job.id, null);
  state.submitError = false;
  await assert.rejects(run(), /ORIGINAL_JOB_READBACK_REQUIRED/u);
  assert.equal(count('convert'), 1);
  assert.equal(count('validate'), 1);
  assert.equal(count('cleanup'), 1);
  assert.equal(count('deploy'), 0);
});

test('an unresolved quick deployment intent preserves its original validation and never submits twice', async () => {
  const { run, count, ledger, state } = fixture();
  state.deployError = true;
  await assert.rejects(run(), /Uncertain deployment acknowledgement/u);
  assert.deepEqual(ledger.at(-1).payload.data.job, {
    id: null, validationId: validationJob, submittedAt: ledger.at(-1).payload.data.job.submittedAt,
  });
  state.deployError = false;
  await assert.rejects(run(), /ORIGINAL_JOB_READBACK_REQUIRED/u);
  assert.equal(count('validate'), 1);
  assert.equal(count('deploy'), 1);
});

test('a failed original or expanded native validation never proceeds to quick deployment', async () => {
  for (const [failure, message] of [['failedValidation', /successful all-or-none proof/u], ['extraComponent', /NATIVE_SCOPE_CHANGED/u]]) {
    const { run, count, state } = fixture();
    state[failure] = true;
    await assert.rejects(run(), message);
    await assert.rejects(run(), message);
    assert.equal(count('validate'), 1);
    assert.equal(count('report'), 2);
    assert.equal(count('deploy'), 0);
  }
});

test('reuses recorded original jobs after an unavailable deployment report and requires successful source readback', async () => {
  const { run, count, ledger, state } = fixture();
  state.reportError = true;
  await assert.rejects(run(), /Deployment report unavailable/u);
  assert.equal(ledger.at(-1).payload.data.job.id, deploymentJob);
  state.reportError = false;
  state.drift = true;
  await assert.rejects(run(), /FINAL_BUNDLE_CHANGED/u);
  assert.equal(ledger.at(-1).payload.data.outcome, 'pending');
  state.drift = false;
  assert.deepEqual(await run(), { validationJob, deploymentJob, bundleDigest: afterDigest });
  assert.deepEqual(await run(), { validationJob, deploymentJob, bundleDigest: afterDigest });
  assert.equal(count('validate'), 1);
  assert.equal(count('deploy'), 1);
  assert.equal(ledger.at(-1).payload.data.outcome, 'resolved');
});

 test('rejects changed validation test methods and expanded quick deployment scope', async () => {
  const invalidTests = fixture(); invalidTests.state.badTest = true;
  await assert.rejects(invalidTests.run(), /NATIVE_TESTS_CHANGED/u);
  assert.equal(invalidTests.count('deploy'), 0);
  const invalidQuick = fixture(); invalidQuick.state.badQuickScope = true;
  await assert.rejects(invalidQuick.run(), /NATIVE_SCOPE_CHANGED/u);
  assert.equal(invalidQuick.ledger.at(-1).payload.data.outcome, 'pending');
});

test('requires the adopted package and fixture fingerprint, including on resumed validation', async () => {
  for (const overrides of [{ fingerprint: digest('old') }, { packageSha256: 'invalid' }]) {
    const f = fixture();
    await assert.rejects(f.run(overrides), /PRODUCTION_TARGET_CHANGED/u);
    assert.deepEqual(f.events, []);
  }
  const f = fixture();
  f.state.reportError = true;
  await assert.rejects(f.run(), /Deployment report unavailable/u);
  await assert.rejects(f.run({ packageSha256: digest('different package') }), /ORIGINAL_JOB_READBACK_REQUIRED/u);
  assert.equal(f.count('deploy'), 1);
});
