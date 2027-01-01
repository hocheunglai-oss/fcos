import assert from 'node:assert/strict';
import { createHash, generateKeyPairSync } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { MemoryJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { isolatedNomBJwtScope as scope } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs';
import { isolatedNomBHostPlan, provisionIsolatedNomBHost, rollbackHostKind } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-host-provision.mjs';
import { isolatedNomBDeploymentArgs, isolatedNomBStoreArgs } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-vercel-command.mjs';

import { originalNomBStore } from '../scripts/lib/rapid-release/outlook-nom-b-oidc-recovery.mjs';

const hash = input => createHash('sha256').update(input).digest('hex');
const pins = targets();
const fixedPlan = {
  kind: 'fcos-outlook-nom-b-isolated-host/v1', controller: '1'.repeat(40),
  project: pins.projectId, team: pins.teamId, filingOff: true, originalPreviewsProtected: 2,
  ...scope, artifactDigest: hash('output'), sourceDigest: hash('source'),
  signerDigest: hash('public key'), fixturePlanDigest: hash('the private fixture plan'), nominationPrefix: 'a0N',
};
const rollbackPlan = { ...fixedPlan, kind: rollbackHostKind, liveApp: 'a'.repeat(40), liveDeployment: 'dpl_ReviewedBaseline',
  claimStore: originalNomBStore.storeId, rollbackInstalledReceipt: 8975974812, rollbackReviewDigest: fixedPlan.fixturePlanDigest };
function harness({ captureDeployment = true, rollback = false, review = true, devee = false } = {}) {
  const journal = new MemoryJournal();
  const plan = { ...(rollback ? rollbackPlan : fixedPlan), ...(devee ? { salesforceEnvironment: 'devee' } : {}) };
  const { planHash, storeName } = isolatedNomBHostPlan(plan);
  const owner = { async assertExclusive(scope) { assert.deepEqual(scope, { planHash, phase: 'isolated-host-provision' }); } };
  if (rollback && review) owner.assertReviewedRollbackHost = async request => assert.deepEqual(request, { planHash,
    reviewDigest: plan.rollbackReviewDigest, installedReceipt: 8975974812, store: originalNomBStore.storeId });
  const baseline = { liveApp: plan.liveApp, project: plan.project, team: plan.team, liveDeployment: plan.liveDeployment,
    protection: 'all_except_custom_domains', autoAssignCustomDomains: false, filingOff: true,
    originalPreviewsProtected: 2, productionCredentialCount: 4, previewCredentialCount: 0, deveeRuntimeSecretCount: 0 };
  const calls = [];
  let store = rollback ? { id: plan.claimStore, name: storeName, project: plan.project,
    team: plan.team, private: true, oidc: true, staticToken: false, environments: ['production'] } : null;
  let deployment = null;
  const provider = {
    async readBaseline() { return baseline; },
    async readClaimStore() { return store; },
    async createClaimStore({ operationId, name, project, team, access, environment }) {
      calls.push('store');
      assert.equal(pendingOperations(await journal.read()).at(-1).data.operationId, operationId);
      assert.equal(access, 'private');
      store = { id: 'store_Dedicated', name, project, team, private: true, oidc: true, environments: [environment] };
      throw Error('provider lost the acknowledgement');
    },
    async readDeployment() { return deployment; },
    async createDeployment({ operationId, store }) {
      calls.push('host');
      assert.equal(pendingOperations(await journal.read()).at(-1).data.operationId, operationId);
      assert.equal(store, rollback ? plan.claimStore : 'store_Dedicated');
      if (captureDeployment) deployment = { id: 'dpl_Isolated', project: plan.project, team: plan.team,
        state: 'READY', target: 'production', productionAlias: false, hostname: 'isolated-probe.vercel.app',
        switchedOff: true, protectionVerified: true, claimStore: store, artifactDigest: plan.artifactDigest,
        sourceDigest: plan.sourceDigest, qualificationDigest: plan.qualificationDigest, signerDigest: plan.signerDigest,
        rollbackReviewDigest: plan.rollbackReviewDigest, rollbackEnvironment: plan.salesforceEnvironment };
    },
  };
  return { run: () => provisionIsolatedNomBHost({ owner, journal, provider, plan, wait: async () => {} }),
    journal, baseline, calls, store: () => store, deployment: () => deployment };
}

test('provisions the exact private store and protected host once and reconciles lost acknowledgement', async () => {
  const h = harness();
  const first = await h.run();
  assert.equal(first.storeId, 'store_Dedicated');
  assert.equal(first.deployment.id, 'dpl_Isolated');
  assert.deepEqual(await h.run(), first);
  assert.deepEqual(h.calls, ['store', 'host']);
  assert.deepEqual(pendingOperations(await h.journal.read()), []);
});

test('an uncertain deployment is read back only and never uploaded again', async () => {
  const h = harness({ captureDeployment: false });
  for (let count = 0; count < 2; count += 1) {
    await assert.rejects(h.run(), /NOM_B_HOST_PROVISION_ORIGINAL_EFFECT_UNRESOLVED/u);
  }
  assert.deepEqual(h.calls, ['store', 'host']);
  assert.equal(pendingOperations(await h.journal.read()).length, 1);
});

test('refuses to provision when production alias, preview protection or credential scope changes', async () => {
  for (const changed of [{ autoAssignCustomDomains: true }, { originalPreviewsProtected: 1 },
    { previewCredentialCount: 1 }, { filingOff: false }]) {
    const h = harness();
    Object.assign(h.baseline, changed);
    await assert.rejects(h.run(), /NOM_B_HOST_PROVISION_NATIVE_BASELINE_CHANGED/u);
    assert.deepEqual(h.calls, []);
  }
});

test('store rebinding and aliasing are refused during recovery', async () => {
  const h = harness();
  await h.run();
  h.store().environments.push('preview');
  await assert.rejects(h.run(), /NOM_B_HOST_PROVISION_STORE_SCOPE_CHANGED/u);
  h.store().environments.pop();
  h.deployment().productionAlias = true;
  await assert.rejects(h.run(), /NOM_B_HOST_PROVISION_DEPLOYMENT_SCOPE_CHANGED/u);
  assert.deepEqual(h.calls, ['store', 'host']);
});

test('rollback mode requires a separate review and reuses the exact private OIDC store', async () => {
  const h = harness({ rollback: true });
  const first = await h.run();
  assert.equal(first.storeId, originalNomBStore.storeId);
  assert.deepEqual(await h.run(), first);
  assert.deepEqual(h.calls, ['host']);
  h.deployment().rollbackReviewDigest = hash('altered');
  await assert.rejects(h.run(), /DEPLOYMENT_SCOPE_CHANGED/);
  const unreviewed = harness({ rollback: true, review: false });
  await assert.rejects(unreviewed.run(), /ROLLBACK_REVIEW_REQUIRED/);
  assert.deepEqual(unreviewed.calls, []);
  const alternateStore = harness({ rollback: true });
  alternateStore.store().staticToken = true;
  await assert.rejects(alternateStore.run(), /ROLLBACK_STORE_UNVERIFIED/);
  assert.deepEqual(alternateStore.calls, []);
  const changedBaseline = harness({ rollback: true });
  changedBaseline.baseline.liveApp = 'b'.repeat(40);
  await assert.rejects(changedBaseline.run(), /NATIVE_BASELINE_CHANGED/);
  assert.deepEqual(changedBaseline.calls, []);
});

test('only allows an exact unaliased artifact and one Production-only private store command', t => {
  const directory = mkdtempSync(join(tmpdir(), 'fcos-protected-outlook-artifact-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const fn = 'functions/api/outlook/nom-b-isolated-jwt.func/';
  const names = ['config.json', ...['.vc-config.json', 'index.cjs', 'worker.cjs'].map(name => fn + name)];
  for (const name of names) {
    const file = join(directory, '.vercel/output', name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, name);
  }
  const artifactFiles = names.map(name => [name, hash(readFileSync(join(directory, '.vercel/output', name)))]);
  const artifactDigest = hash(JSON.stringify(artifactFiles) + '\n');
  writeFileSync(join(directory, 'build-receipt.json'), JSON.stringify({
    purpose: 'isolated-nom-b-jwt-readback', path: '/api/outlook/nom-b-isolated-jwt',
    productionAlias: false, sourceDigest: fixedPlan.sourceDigest, artifactDigest, artifactFiles,
  }));
  const { publicKey } = generateKeyPairSync('ed25519');
  const signerPublicKey = publicKey.export({ format: 'pem', type: 'spki' });
  const signerDigest = hash(publicKey.export({ format: 'der', type: 'spki' }));
  const plan = { ...fixedPlan, artifactDigest, signerDigest };
  const { planHash, storeName } = isolatedNomBHostPlan(plan);
  assert.deepEqual(isolatedNomBStoreArgs({ plan, name: storeName }).slice(3, 7),
    ['--access', 'private', '--environment', 'production']);
  const parameters = { directory, plan, signerPublicKey, nominationPrefix: 'a0N', store: 'store_Exact',
    operationId: digest({ action: 'protected-host', planHash }) };
  const args = isolatedNomBDeploymentArgs(parameters);
  assert.deepEqual(args.slice(0, 6), ['deploy', '--prebuilt', '--prod', '--skip-domain', '--yes', '--no-wait']);
  assert.ok(args.includes('FCOS_ENABLE_NOMINATION_FILING=false'));
  assert.throws(() => isolatedNomBDeploymentArgs({ ...parameters, operationId: hash('another attempt') }),
    /NOM_B_HOST_DEPLOY_ARGUMENTS_INVALID/u);
  const rollback = { ...rollbackPlan, artifactDigest, signerDigest };
  const rollbackHash = isolatedNomBHostPlan(rollback).planHash;
  const rollbackParams = { ...parameters, plan: rollback, operationId: digest({ action: 'protected-host', planHash: rollbackHash }),
    store: originalNomBStore.storeId };
  assert.throws(() => isolatedNomBDeploymentArgs(rollbackParams), /ARTIFACT_BINDING_CHANGED/);
  const receiptPath = join(directory, 'build-receipt.json');
  const receipt = JSON.parse(readFileSync(receiptPath));
  writeFileSync(receiptPath, JSON.stringify({ ...receipt, purpose: 'isolated-nom-b-jwt-rollback' }));
  const rollbackArgs = isolatedNomBDeploymentArgs(rollbackParams);
  assert.ok(rollbackArgs.includes('FCOS_NOM_B_ROLLBACK_REVIEW_DIGEST=' + rollback.rollbackReviewDigest));
  assert.ok(rollbackArgs.includes('--skip-domain'));
  assert.throws(() => isolatedNomBDeploymentArgs({ ...rollbackParams, store: 'store_Other' }), /ARGUMENTS_INVALID/);
  assert.throws(() => isolatedNomBStoreArgs({ plan: rollback, name: isolatedNomBHostPlan(rollback).storeName }), /STORE_NAME_CHANGED/);
  const sandbox = { ...rollback, salesforceEnvironment: 'devee' };
  const sandboxHash = isolatedNomBHostPlan(sandbox).planHash;
  const sandboxParams = { ...rollbackParams, plan: sandbox, operationId: digest({ action: 'protected-host', planHash: sandboxHash }) };
  assert.throws(() => isolatedNomBDeploymentArgs(sandboxParams), /ARTIFACT_BINDING_CHANGED/u);
  writeFileSync(receiptPath, JSON.stringify({ ...receipt, purpose: 'isolated-nom-b-jwt-devee-rollback' }));
  const sandboxArgs = isolatedNomBDeploymentArgs(sandboxParams);
  assert.ok(sandboxArgs.includes('FCOS_NOM_B_ROLLBACK_ENVIRONMENT=devee'));
  assert.ok(sandboxArgs.includes('--skip-domain'));
  assert.ok(sandboxArgs.every(arg => !/(?:CLIENT_ID|PRIVATE_KEY|ASSERTION)=/u.test(arg)));
  assert.throws(() => isolatedNomBDeploymentArgs(rollbackParams), /ARTIFACT_BINDING_CHANGED/u);
  writeFileSync(receiptPath, JSON.stringify(receipt));
  writeFileSync(join(directory, '.vercel/output', fn, 'worker.cjs'), 'modified');
  assert.throws(() => isolatedNomBDeploymentArgs(parameters), /NOM_B_HOST_ARTIFACT_BYTES_CHANGED/u);
});


test('DEVEE host provisioning adopts the existing store and refuses persisted sandbox credentials', async () => {
  const valid = harness({ rollback: true, devee: true });
  assert.equal((await valid.run()).deployment.id, 'dpl_Isolated');
  assert.deepEqual(valid.calls, ['host']);
  const unsafe = harness({ rollback: true, devee: true });
  unsafe.baseline.deveeRuntimeSecretCount = 1;
  await assert.rejects(unsafe.run(), /NATIVE_BASELINE_CHANGED/u);
  assert.deepEqual(unsafe.calls, []);
});
