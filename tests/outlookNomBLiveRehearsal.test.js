import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { MemoryJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { produceNomBLivePilotAcceptance, runNomBLiveRehearsal } from '../scripts/lib/rapid-release/outlook-nom-b-live-rehearsal.mjs';
import { describeNomBProductionWindow } from '../scripts/lib/rapid-release/outlook-nom-b-production-window.mjs';
import { privateNomBSandbox as revision } from '../scripts/lib/rapid-release/private-nom-b-sandbox-plan.mjs';

const at = Date.parse('2026-12-30T17:01:00Z');
const time = offset => new Date(at+offset).toISOString();

function fixture() {
  const cases = ['email_body','pdf_attachment'].map((source,index)=>{
    const pdfDigest = digest(source);
    return { review:{source,pdfDigest}, signedCapture:{source,pdfDigest,mailboxVerified:true,synthetic:true},
      nominationId:'a0N00000000000'+(index+1)+'AAA' };
  });
  const evidence = {
    application:revision.application,sandboxReceipt:8954653606,outlookReceipt:8949962868,originalStageReceipt:8950792671,
    originalSmokeReceipt:8950886206,archive:revision.archive,mirror:'14fc46e07a6d40c9f78d58a73f3240754a2dd099',
    filingOff:true,previewsProtected:2,hostedJwtReceipt:8963691716,controllerReceipt:8963468000,
    reviewedPairDigest:digest(cases.map(item=>item.review.pdfDigest)),
  };
  const runtime = {
    application:revision.application,buildId:'27824d4d0f6310943d7fe98880fbc4ee78e04ca04d7fcee665f208a012ed3a9e',
    deployment:'dpl_TestIsolated',liveDeployment:'dpl_9dKWa65yfGyvyqPZfAtGVUXQXhDm',
    protectionVerified:true,productionAlias:false,target:'production',zeroGrantsProven:true,rollbackCompatible:true,
    environmentDigest:digest('environment'),smokeReceipt:209,
  };
  const request = {
    mailbox:'fcos-outlook-pilot@cosulich.com.hk',actor:'005000000000001AAA',runId:110,controllerSha:'a'.repeat(40),
    reviewDigest:digest('exact review'),rollbackAdapterDigest:digest('native verified adapter'),captureDigest:digest('signed captures'),
    fixtureDigest:digest(cases.map(item=>[item.nominationId,item.review.pdfDigest])),
  };
  const journal = new MemoryJournal();
  const trace = [], mutations = new Map();
  const install = (input, event, proof)=>{
    trace.push(event);
    mutations.set(input.operationId,{operationId:input.operationId,terminal:true,proof});
  };
  const read = async input=>mutations.get(input.operationId);
  const adapter = {
    readRollbackCapability:async()=>({
      org:'00D2x000000Ei4oEAC',productionBridgeReceipt:8964015990,deployment:runtime.deployment,environmentDigest:runtime.environmentDigest,
      controllerReceipt:evidence.controllerReceipt,reviewDigest:request.reviewDigest,rollbackOnly:true,serverSavepointVerified:true,
      resource:'/services/apexrest/fcos/nom-b-live-rollback/v1',
      directBridgePostDenied:true,actorHasAccountAccess:false,actor:request.actor,nativeProofDigest:request.rollbackAdapterDigest,
    }),
    readSignedCapture:async()=>({deployment:runtime.deployment,mailbox:request.mailbox,mailboxVerified:true,synthetic:true,
      captureDigest:request.captureDigest,expiresAt:time(180_000),cases:cases.map(item=>item.review)}),
    verifyClosedPreimage:async()=>trace.push('verify preimage'),
    open:async input=>install(input,'opened',{openedAt:time(-1_000),expiresAt:time(120_000),
      captureDigest:request.captureDigest,fixtureDigest:request.fixtureDigest,mailbox:request.mailbox}),
    readWindow:read,
    runRollback:async input=>{
      const index = cases.indexOf(input.entry), entry = input.entry;
      const doc = '06900000000000'+(index+1)+'AAA', version = '06800000000000'+(index+1)+'AAA';
      const result = {
        receipt:{receipt:{recordId:entry.nominationId,sha256:entry.review.pdfDigest,slot:'NOM B',mock:false,slotVerified:true,
          receivedVerified:true,receivedStatus:'🟢',versionNumber:2,contentDocumentId:doc,contentVersionId:version},
        snapshot:{versionNumber:2,documentId:doc,versionId:version}},
        transition:{initialVersion:1,newVersion:2,duplicateVersion:2,historicalReceiptVerified:true,
          documentDigest:digest(Buffer.from('document:'+doc)),revisionDocumentDigest:digest(Buffer.from('document:'+doc))},
        rolledBack:true,noResidue:true,
      };
      result.readback = structuredClone(result.receipt);
      install(input,'case:'+entry.review.source,{outcome:'received',receiptObservedAt:time(1_000+index),result,
        unrelatedRecordDenied:true,swappedSourceDenied:true,sessionRevoked:true,serverSavepointVerified:true});
    },
    readRollback:read,
    switchOff:async input=>install(input,'switched off',{deployment:runtime.deployment,closedAt:time(10_000),
      newRequestsRejected:true,mailboxRetryDenied:true,lateEnrollmentDenied:true}),
    readSwitchOff:read,
    cleanup:async input=>install(input,'cleaned',{fixtureDigest:request.fixtureDigest,activeGrants:0,activeSessions:0,
      residualFixtureRecords:0,residualFiles:0,snapshotsRestored:true,observedAt:time(11_000)}),
    readCleanup:read,
  };
  const owner = { assertExclusive:async scope=>assert.equal(scope.reviewDigest,request.reviewDigest), verifyGuardrails:async()=>{} };
  return { trace,mutations,adapter,journal,evidence,runtime,request,args:{owner,adapter,journal,evidence,runtime,request,cases,now:()=>at} };
}

test('two signed rollback transactions, exact switch-off and cleanup produce the protected workflow acceptance',async()=>{
  const { args,trace,journal }=fixture();
  const output=await runNomBLiveRehearsal(args);
  assert.equal(output.state,'nom_b_live_pilot_rehearsal_verified');
  assert.deepEqual(output.acceptance.cases.map(row=>row.source),['email_body','pdf_attachment']);
  assert.deepEqual(trace,['verify preimage','opened','case:email_body','case:pdf_attachment','switched off','cleaned']);
  assert.equal(pendingOperations(await journal.read()).length,0);
  assert.doesNotThrow(()=>describeNomBProductionWindow({
    evidence:args.evidence,runtime:args.runtime,acceptance:{...output.acceptance,receipt:210},
  }));
  assert.deepEqual(await runNomBLiveRehearsal(args),output);
  assert.equal(trace.length,6);
});

test('readback-only workers and a direct committing Apex route cannot open the window',async()=>{
  for(const change of [{serverSavepointVerified:false},{directBridgePostDenied:false},{nativeProofDigest:'0'.repeat(64)}]){
    const { args,adapter,trace,journal }=fixture();
    const valid=await adapter.readRollbackCapability();
    adapter.readRollbackCapability=async()=>({...valid,...change});
    await assert.rejects(runNomBLiveRehearsal(args),/NOM_B_LIVE_ROLLBACK_ADAPTER_NOT_VERIFIED/u);
    assert.deepEqual(trace,[]);
    assert.deepEqual(await journal.read(),[]);
  }
});

test('an uncertain response closes entry immediately, reconciles the original request and never resubmits it',async()=>{
  const { args,adapter,trace,journal }=fixture();
  const execute=adapter.runRollback, read=adapter.readRollback;
  adapter.runRollback=async input=>{await execute(input);throw Error('lost acknowledgement');};
  adapter.readRollback=async()=>undefined;
  await assert.rejects(runNomBLiveRehearsal(args),/ORIGINAL_REQUIRES_READBACK/u);
  assert.deepEqual(trace,['verify preimage','opened','case:email_body','switched off']);
  assert.equal(pendingOperations(await journal.read()).length,1);
  adapter.readRollback=read;
  await assert.rejects(runNomBLiveRehearsal(args),/WINDOW_CHANGED/u);
  assert.deepEqual(trace,['verify preimage','opened','case:email_body','switched off','cleaned']);
  assert.equal(pendingOperations(await journal.read()).length,0);
});

test('a provider cannot substitute a normalized receipt for raw Salesforce rollback proof',async()=>{
  const { args,adapter,trace }=fixture();
  const read=adapter.readRollback;
  adapter.readRollback=async input=>{
    const result=await read(input);
    return {...result,proof:{...result.proof,outcome:'verified',case:{source:input.entry.review.source,rolledBack:true}}};
  };
  await assert.rejects(runNomBLiveRehearsal(args),/ORIGINAL_REQUIRES_READBACK/u);
  assert.ok(trace.includes('switched off'));
  assert.ok(!trace.includes('cleaned'));
});

test('cleanup after a lost acknowledgement only reads the original cleanup',async()=>{
  const { args,adapter,trace }=fixture();
  const read=adapter.readCleanup;
  adapter.readCleanup=async()=>undefined;
  await assert.rejects(runNomBLiveRehearsal(args),/ORIGINAL_REQUIRES_READBACK/u);
  adapter.readCleanup=read;
  assert.equal((await runNomBLiveRehearsal(args)).state,'nom_b_live_pilot_rehearsal_verified');
  assert.equal(trace.filter(item=>item==='cleaned').length,1);
});

test('the runner refuses unverified mailbox captures and hashes before opening the window',async()=>{
  const { args,adapter,journal }=fixture();
  const capture=await adapter.readSignedCapture();
  adapter.readSignedCapture=async()=>({...capture,mailbox:'different@example.com'});
  await assert.rejects(runNomBLiveRehearsal(args),/WINDOW_CHANGED/u);
  assert.deepEqual(await journal.read(),[]);
});

test('both cases and shutdown publish exactly one terminal acceptance record',async()=>{
  const { args,journal,trace }=fixture();
  const first=await produceNomBLivePilotAcceptance(args);
  const second=await produceNomBLivePilotAcceptance(args);
  assert.equal(first,second);
  assert.equal((await journal.read()).filter(row=>row.payload.event==='release.complete').length,1);
  assert.equal(trace.filter(action=>action==='opened').length,1);
});

test('switch-off cannot complete while an in-flight enrollment could still take effect',async()=>{
  const { args,adapter,trace }=fixture();
  const read=adapter.readSwitchOff;
  adapter.readSwitchOff=async input=>{
    const original=await read(input);
    return {...original,proof:{...original.proof,lateEnrollmentDenied:false}};
  };
  await assert.rejects(runNomBLiveRehearsal(args),/SWITCH_OFF_UNVERIFIED/u);
  assert.ok(trace.includes('switched off'));
  assert.ok(!trace.includes('cleaned'));
});
