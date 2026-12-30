import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  assertPrivateNomBFreshValidation, privateNomBManifest, privateNomBMirrorOwnership, privateNomBSandbox, readPrivateNomBArchive, readPrivateNomBManifest,
} from '../scripts/lib/rapid-release/private-nom-b-sandbox-plan.mjs';

const controller = 'a'.repeat(40);
const input = manifest => ({
  FCOS_METADATA_PHASE:'sandbox', FCOS_METADATA_CANDIDATE_SHA:privateNomBSandbox.application,
  FCOS_METADATA_MANIFEST:JSON.stringify(manifest), FCOS_METADATA_MANIFEST_HASH:digest(manifest),
});

test('private Salesforce study or installation binds one sandbox plan and one public journal anchor', () => {
  const preflight = privateNomBManifest(controller,'check');
  const apply = privateNomBManifest(controller,'apply',123);
  for (const manifest of [preflight,apply]) assert.deepEqual(readPrivateNomBManifest(input(manifest),controller),manifest);
  assert.throws(() => privateNomBManifest(controller,'apply'), /PRIVATE_NOM_B_QUALIFICATION_REQUIRED/);
  assert.throws(() => readPrivateNomBManifest({...input(apply),FCOS_METADATA_PHASE:'production'},controller),
    /PRIVATE_NOM_B_SANDBOX_ONLY/);
  assert.throws(() => readPrivateNomBManifest({...input(apply),FCOS_RAPID_SALESFORCE_PRODUCTION_CLIENT_ID:''},controller),
    /PRIVATE_NOM_B_SANDBOX_ONLY/);
  assert.throws(() => readPrivateNomBManifest({...input(apply),FCOS_METADATA_CANDIDATE_SHA:apply.source},controller),
    /PRIVATE_NOM_B_SANDBOX_ONLY/);
  assert.throws(() => readPrivateNomBManifest(input({...apply,archive:'0'.repeat(64)}),controller),
    /PRIVATE_NOM_B_PLAN_CHANGED/);
});

test('private intake rejects a same-length wrong digest and malformed or oversized inputs', () => {
  assert.throws(() => readPrivateNomBArchive('A'.repeat(34868)), /PRIVATE_NOM_B_ARCHIVE_CHANGED/);
  for (const archive of ['', '$'.repeat(34868), 'A'.repeat(49000)]) {
    assert.throws(() => readPrivateNomBArchive(archive), /PRIVATE_NOM_B_ARCHIVE_REQUIRED/);
  }
});

test('private package secret is available only in sandbox execution', () => {
  const workflow = readFileSync(new URL('../.github/workflows/fcos-salesforce-metadata-release.yml',import.meta.url),'utf8');
  assert.equal(workflow.match(/secrets\.FCOS_PRIVATE_NOM_B_ARCHIVE/gu).length,1);
  const [, privateJob] = workflow.split('name: Qualify or apply the reviewed private sandbox package');
  assert.match(privateJob.split('name: Apply the exact approved Production metadata')[0],
    /if: inputs\.phase == 'sandbox' && inputs\.private_nom_b_revision/u);
});

test('DEVEE rehearsal validation remains historical after restore and cannot be Quick Deployed', () => {
  for (const id of ['0AfHF000007TNEv0AO','0AfHF000007TS050AG','0AfHF000007TNYH0A4']) {
    assert.throws(() => assertPrivateNomBFreshValidation(id), /PRIVATE_NOM_B_HISTORICAL_VALIDATION_NOT_DEPLOYABLE/);
  }
  assert.doesNotThrow(() => assertPrivateNomBFreshValidation('0AfHF000007ZZZZ0AA'));
});


test('private mirror ownership preserves vendor metadata outside the reviewed package', () => {
  const baseline = Array.from({length:1280}, (_,index) => `objects/Owned_${index}.object`);
  const classes = ['classes/FCOSNominationFilingRest.cls','classes/FileUploadBinderController.cls'];
  const unrelated = 'classes/Unrelated.cls';
  const manifest = {sourceTreeHash:privateNomBSandbox.mirrorBaseline, files:baseline};
  const scope = privateNomBMirrorOwnership(manifest,[...baseline,...classes,unrelated]);
  assert.deepEqual(scope.baseline,baseline);
  assert.equal(scope.revised.length,1288);
  assert.ok(classes.every(path=>scope.revised.includes(path)));
  assert.ok(!scope.revised.includes(unrelated));
  assert.throws(()=>privateNomBMirrorOwnership(manifest,baseline.slice(1)),/PRIVATE_NOM_B_MIRROR_OWNED_FILE_MISSING/);
  assert.throws(()=>privateNomBMirrorOwnership({...manifest,files:['../escape',...baseline.slice(1)]},baseline),
    /PRIVATE_NOM_B_MIRROR_OWNERSHIP_CHANGED/);
});
