import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { createPrivateReceivableNative, preparePrivateReceivableArchive, receivablePackage as pin,
  receivableInventoryDigest } from '../scripts/lib/rapid-release/buyer-receivable-private-native.mjs';
import { privateReceivableManifest, readPrivateReceivableRequest, receivableLiveApp } from
  '../scripts/lib/rapid-release/buyer-receivable-private-release.mjs';

const controller='a'.repeat(40);
const plan=privateReceivableManifest(controller);
const sandbox={
  FCOS_METADATA_PHASE:'sandbox',FCOS_METADATA_CANDIDATE_SHA:receivableLiveApp,
  FCOS_METADATA_MANIFEST_HASH:digest(plan),FCOS_METADATA_MANIFEST:JSON.stringify(plan),
};

test('review binds the exact private package and controller, with a sandbox receipt required for Production',()=>{
  assert.deepEqual(readPrivateReceivableRequest(sandbox,controller).manifest,plan);
  assert.deepEqual(plan.components,['ApexClass:StemProcessingController','ApexClass:StemProcessingControllerTest',
    'LightningComponentBundle:fcbStemPayment']);
  assert.throws(()=>readPrivateReceivableRequest(sandbox,'b'.repeat(40)),/RELEASE_REQUEST_CHANGED/u);
  assert.throws(()=>readPrivateReceivableRequest({...sandbox,FCOS_METADATA_PHASE:'production'},controller),/RELEASE_REQUEST_CHANGED/u);
  assert.throws(()=>readPrivateReceivableRequest({...sandbox,FCOS_METADATA_SANDBOX_RECEIPT:'123'},controller),/RELEASE_REQUEST_CHANGED/u);
  assert.equal(readPrivateReceivableRequest({...sandbox,FCOS_METADATA_PHASE:'production',
    FCOS_METADATA_SANDBOX_RECEIPT:'123'},controller).sandboxReceiptId,123);
  const altered={...plan,archive:'0'.repeat(64)};
  assert.throws(()=>readPrivateReceivableRequest({...sandbox,FCOS_METADATA_MANIFEST:JSON.stringify(altered),
    FCOS_METADATA_MANIFEST_HASH:digest(altered)},controller),/RELEASE_REQUEST_CHANGED/u);
});

test('an untrusted local invocation cannot submit the protected release',async()=>{
  const {runPrivateBuyerReceivable}=await import('../scripts/lib/rapid-release/buyer-receivable-private-release.mjs');
  const {execFileSync}=await import('node:child_process');
  const current=execFileSync('git',['rev-parse','HEAD'],{encoding:'utf8'}).trim();
  const local=privateReceivableManifest(current);
  await assert.rejects(runPrivateBuyerReceivable({args:['wrong-mode'],cwd:process.cwd(),
    env:{...sandbox,FCOS_METADATA_MANIFEST:JSON.stringify(local),FCOS_METADATA_MANIFEST_HASH:digest(local)}}),
  /RELEASE_COMMAND_REFUSED/u);
});

test('native helper rejects another org and prevents deploying without archive admission',()=>{
  const native=createPrivateReceivableNative({directory:'/unused',cwd:'/unused',auth:{},stages:['devee'],
    run:()=>assert.fail('unexpected provider call')});
  assert.throws(()=>native.verifyIdentity(fcosSalesforceEnvironment('production')),/NATIVE_TARGET_CHANGED/u);
  assert.throws(()=>native.prepareValidation(fcosSalesforceEnvironment('devee')),/PACKAGE_NOT_ADMITTED/u);
  assert.throws(()=>preparePrivateReceivableArchive('Zm9v','/unused',()=>assert.fail('unexpected subprocess')),
    /ARCHIVE_CHANGED/u);
});

const archiveFixture=process.env.FCOS_RECEIVABLE_ARCHIVE_FIXTURE;
test('unpacks and verifies only the seven reviewed files from the real private archive', {skip:!archiveFixture},t=>{
  const directory=mkdtempSync(join(tmpdir(),'buyer-receivable-archive-test-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const result=preparePrivateReceivableArchive(readFileSync(archiveFixture).toString('base64'),directory);
  assert.equal(digest(readFileSync(result.archive)),pin.archive);
  assert.equal(receivableInventoryDigest(name=>readFileSync(join(result.candidateRoot,name))),pin.after);
});

test('recovery binds the new dispatch to the existing journal and cannot substitute the mirror successor',async()=>{
  const {buyerReceivableRecoveryPin:original}=await import('../scripts/lib/rapid-release/buyer-receivable-mirror-recovery-pin.mjs');
  const firstManifest=privateReceivableManifest(original.controller);
  assert.equal(digest(firstManifest),original.manifest);
  const request=readPrivateReceivableRequest(sandbox,controller);
  assert.equal(request.journalHash,original.manifest);
  assert.notEqual(request.manifestHash,request.journalHash);
  assert.equal(request.manifest.recovery.run,original.run);
  const altered={...plan,recovery:{...plan.recovery,mirror:'c'.repeat(40)}};
  assert.throws(()=>readPrivateReceivableRequest({...sandbox,FCOS_METADATA_MANIFEST:JSON.stringify(altered),
    FCOS_METADATA_MANIFEST_HASH:digest(altered)},controller),/RELEASE_REQUEST_CHANGED/u);
});
