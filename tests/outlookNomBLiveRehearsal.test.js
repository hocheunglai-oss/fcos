import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { MemoryJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { produceNomBLivePilotAcceptance, runNomBDeveeHostedRehearsal, runNomBLiveRehearsal } from '../scripts/lib/rapid-release/outlook-nom-b-live-rehearsal.mjs';
import { createNomBLiveRehearsalAdapter } from '../scripts/lib/rapid-release/outlook-nom-b-live-rehearsal-adapter.mjs';
import { assertNomBWrapperReceiptCase, readNomBWrapperReceiptProof } from '../scripts/lib/rapid-release/outlook-nom-b-wrapper-receipt-proof.mjs';
import { nomBForwardCandidateSha, nomBForwardLive } from '../scripts/lib/rapid-release/outlook-nom-b-forward-stage-pin.mjs';
import { nomBForwardStaging } from '../scripts/lib/rapid-release/outlook-nom-b-forward-staging-proof.mjs';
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
    verifyFixtureReader:async()=>{},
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
      residualFixtureRecords:0,residualFiles:0,snapshotsRestored:true,snapshotProofDigest:digest('verified rollback snapshots'),observedAt:time(11_000)}),
    readCleanup:read,
  };
  const accessPlan = { actor: request.actor, committingPermission: '0PS000000000001AAA',
    rollbackPermission: '0PS000000000002AAA', originalAssignment: '0Pa000000000001AAA',
    originalExpiration: null, expiresAt: time(150_000), installedReceipt: 8975974812 };
  request.rollbackAccessPlanDigest = digest(accessPlan);
  let activeAssignments = [{ actor: request.actor, permission: accessPlan.committingPermission,
    id: accessPlan.originalAssignment, active: true, expiration: null }];
  const accessTrace = [];
  const provider = {
    async readAccess() {
      const [row] = activeAssignments;
      return { actor: request.actor, actorActive: true, installedReceipt: accessPlan.installedReceipt,
        rollbackOnlyClassVerified: true, noBroadAccountAccess: true, scopeClosed: true, sessionClosed: true,
        committingClassAccess: row?.permission === accessPlan.committingPermission,
        rollbackClassAccess: row?.permission === accessPlan.rollbackPermission, assignments: structuredClone(activeAssignments) };
    },
    async removeAssignment(row) {
      assert.equal(row.id, activeAssignments[0].id);
      accessTrace.push(row.permission === accessPlan.committingPermission ? 'remove committing' : 'revoke rollback');
      activeAssignments = [];
    },
    async addAssignment(row) {
      assert.equal(activeAssignments.length, 0);
      const rollback = row.permission === accessPlan.rollbackPermission;
      accessTrace.push(rollback ? 'grant rollback' : 'restore committing');
      activeAssignments = [{ actor: row.actor, permission: row.permission, expiration: row.expiration,
        id: rollback ? '0Pa000000000002AAA' : '0Pa000000000003AAA', active: true }];
    },
  };
  const owner = {
    assertExclusive: async scope => assert.equal(scope.reviewDigest,request.reviewDigest), verifyGuardrails:async()=>{},
    assertRollbackAccessTransition: async scope => assert.equal(scope.accessPlanDigest, request.rollbackAccessPlanDigest),
    assertRollbackWindowClosed: async () => {},
  };
  return { trace,mutations,adapter,journal,evidence,runtime,request,provider,accessTrace,
    produce: input => produceNomBLivePilotAcceptance(input, { createAccessProvider: () => provider }),
    args:{owner,adapter,journal,evidence,runtime,request,cases,now:()=>at,access:{plan:accessPlan}} };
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
  const { args,journal,trace,accessTrace,produce,adapter,provider }=fixture();
  const runRollback=adapter.runRollback;
  adapter.runRollback=async input=>{
    const state=await provider.readAccess();
    assert.equal(state.committingClassAccess,false);
    assert.equal(state.rollbackClassAccess,true);
    return runRollback(input);
  };
  const first=await produce(args);
  const second=await produce(args);
  assert.deepEqual(accessTrace,['remove committing','grant rollback','revoke rollback','restore committing']);
  assert.equal(first.payload.data.accessRestoration.verified,true);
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


test('a changed protected plan or signed mailbox stops before either access write', async () => {
  const f = fixture();
  await assert.rejects(f.produce({ ...f.args, access: undefined }), /ROLLBACK_ACCESS_REQUIRED/u);
  f.adapter.readSignedCapture = async () => ({ mailboxVerified: false });
  await assert.rejects(f.produce(f.args), /WINDOW_CHANGED/u);
  assert.deepEqual(f.accessTrace, []);
});

test('missing receipt visibility stops before opening the rehearsal or changing actor permissions', async () => {
  const f = fixture();
  f.adapter.verifyFixtureReader = async () => { throw Error('NOM_B_ROLLBACK_NATIVE_RECEIPT_FIELD_UNAVAILABLE'); };
  await assert.rejects(f.produce(f.args), /NATIVE_RECEIPT_FIELD_UNAVAILABLE/u);
  assert.deepEqual(f.accessTrace, []);
  assert.deepEqual(f.trace, []);
  assert.deepEqual(await f.journal.read(), []);
});

test('a lost grant response uses the original native outcome and never regrants', async () => {
  const f = fixture();
  const add = f.provider.addAssignment;
  f.provider.addAssignment = async row => {
    await add(row);
    if (row.expiration) throw Error('lost provider response');
  };
  await f.produce(f.args);
  assert.equal(f.accessTrace.filter(step => step === 'grant rollback').length, 1);
});

test('an uncertain original grant fences the protected pilot and refuses a second write', async () => {
  const f = fixture();
  let calls = 0;
  f.provider.addAssignment = async () => { calls++; throw Error('provider response unavailable'); };
  await assert.rejects(f.produce(f.args), /ACCESS_ORIGINAL_REQUIRES_READBACK/u);
  await assert.rejects(f.produce(f.args), /ACCESS_ORIGINAL_REQUIRES_READBACK/u);
  assert.equal(calls, 1);
  assert.deepEqual(f.trace, []);
  assert.equal(pendingOperations(await f.journal.read()).length,1);
});

test('cleanup failure leaves the committing class denied until the original window is closed', async () => {
  const f = fixture();
  const closed = f.args.owner.assertRollbackWindowClosed;
  f.args.owner.assertRollbackWindowClosed = async scope => {
    if (scope.phase === 'before-restore') throw Error('original closure unverified');
    await closed(scope);
  };
  await assert.rejects(f.produce(f.args), /original closure unverified/u);
  assert.equal((await f.provider.readAccess()).committingClassAccess, false);
  assert.equal((await f.journal.read()).filter(row => row.payload.event === 'release.complete').length, 0);
});

test('losing the original role removal response does not remove a second assignment', async () => {
  const f = fixture();
  const remove = f.provider.removeAssignment;
  f.provider.removeAssignment = async row => {
    await remove(row);
    if (row.expiration === null) throw Error('lost provider response');
  };
  await f.produce(f.args);
  assert.equal(f.accessTrace.filter(step => step === 'remove committing').length, 1);
});

test('wrapper proof binds rollback to the exact original claim and checks closure time', async () => {
  const f = fixture();
  const entry = f.args.cases[0];
  const operationId = digest('exact operation');
  const scope = { deployment: f.runtime.deployment, reviewDigest: f.request.reviewDigest,
    controllerReceipt: f.evidence.controllerReceipt, installedReceipt: 8975974812 };
  await f.adapter.runRollback({ entry, operationId });
  const { proof } = await f.adapter.readRollback({ operationId });
  const row = { ...proof, ...scope, operationId, terminal: true, sourceKind: entry.review.source };
  const input = { row, entry, scope, operationId, opened: at - 1000, closed: at + 10000 };
  const verified = assertNomBWrapperReceiptCase(input);
  assert.equal(verified.nominationId, entry.nominationId);
  assert.equal(verified.outcome, 'rolled-back');
  assert.equal(verified.proof.historicalReceiptVerified, true);
  for (const drift of [{ terminal: false }, { reviewDigest: digest('different review') }, { sessionRevoked: false },
    { controllerReceipt: scope.controllerReceipt + 1 }, { receiptObservedAt: time(10001) }]) {
    assert.throws(() => assertNomBWrapperReceiptCase({ ...input, row: { ...row, ...drift } }), /WRAPPER_RECEIPT_PROOF_UNVERIFIED/u);
  }
  assert.throws(() => assertNomBWrapperReceiptCase({ ...input,
    row: { ...row, result: { ...row.result, noResidue: false } } }), /NOM_B_REVISION_CASE_PROOF_UNVERIFIED/u);
});

test('a missing case cannot supply an installed-wrapper receipt witness', async () => {
  const f = fixture();
  let reads = 0;
  await assert.rejects(readNomBWrapperReceiptProof({ github: { read: async () => { reads++; } },
    scope: { deployment: f.runtime.deployment, reviewDigest: f.request.reviewDigest, controllerReceipt: f.evidence.controllerReceipt,
      fixtureDigest: f.request.fixtureDigest, installedReceipt: 8975974812 },
    cases: f.args.cases.slice(0, 1), readOriginal: async () => { reads++; }, assertExclusive: async () => {} }),
  /WRAPPER_RECEIPT_PROOF_UNVERIFIED/u);
  assert.equal(reads, 0);
});

function connectHostedRehearsal(f, { failWitness = false, pending = 0, missingSnapshotProof = false } = {}) {
  const { cases } = f.args;
  const { adapter: original, runtime, request, evidence } = f;
  const identity = { deployment: runtime.deployment, reviewDigest: request.reviewDigest, controllerReceipt: evidence.controllerReceipt };
  const calls = [];
  const closeAt = time(10_000);
  const mockHosted = {
    async runRollback(_expected, { sourceKind, operationId, bytes }) {
      assert.equal(digest(bytes), digest(sourceKind));
      const entry = cases.find(item => item.review.source === sourceKind);
      await original.runRollback({ operationId, entry });
    },
    async readRollback(_expected, { sourceKind, operationId }) {
      const { proof } = await original.readRollback({ operationId });
      return { ...proof, ...identity, sourceKind, operationId, installedReceipt: 8975974812, terminal: true };
    },
    async switchOff() { calls.push('switch'); },
    async readSwitchOff() {
      return { switchedOff: true, closedAt: closeAt, pendingClaims: pending, newRequestsRejected: true,
        lateEnrollmentDenied: pending === 0, ...identity };
    },
  };
  const lifecycle = {
    ...original,
    verifyMailboxRetryDenied: async () => true,
    readDenialProof: async ({ operationId }) =>
      ({ operationId, unrelatedRecordDenied: true, swappedSourceDenied: true }),
    async cleanupExact(input, { closure, wrapperWitness }) {
      assert.equal(closure.unresolvedRequests, 0);
      assert.equal(wrapperWitness.fixtureDigest, request.fixtureDigest);
      calls.push('teardown');
      await original.cleanup(input);
    },
  };
  const fixtureCli = {
    async verifyFixtureReader() {},
    async prepareWrapperCleanup({ closure, cases: reviewed, readOriginal }) {
      calls.push('receipt witness');
      if (failWitness) throw Error('original receipt missing');
      assert.equal(closure.unresolvedRequests, 0);
      for (const entry of reviewed) {
        const sourceKind = entry.review.source;
        const proof = await readOriginal({ sourceKind, operationId: digest({ ...identity, operation: sourceKind }) });
        assert.equal(proof.result.noResidue, true);
      }
      return { fixtureDigest: request.fixtureDigest };
    },
    async readWrapperCleanup(context) {
      await fixtureCli.prepareWrapperCleanup(context);
      assert.ok(f.trace.includes('cleaned'));
      return { fixtureDigest: request.fixtureDigest, activeGrants: 0, activeSessions: 0, residualFixtureRecords: 0,
        residualFiles: 0, snapshotsRestored: true, observedAt: time(11_000),
        ...(missingSnapshotProof ? {} : { snapshotProofDigest: digest('verified rollback snapshots') }) };
    },
  };
  const adapter = createNomBLiveRehearsalAdapter({ owner: f.args.owner, lifecycle, fixtureCli, hosted: mockHosted, identity,
    fixtureDigest: request.fixtureDigest, reviewedCases: cases, readApprovedPdf: async source => Buffer.from(source),
    expected: { stagedDeployment: runtime.deployment, manifestHash: request.reviewDigest, controllerReceipt: evidence.controllerReceipt },
    rollbackScope: { deployment: runtime.deployment, controllerReceipt: evidence.controllerReceipt, installedReceipt: 8975974812,
      cases: cases.map(row => ({ ...row.review, nominationId: row.nominationId })) } });
  return { args: { ...f.args, adapter }, calls };
}

test('the protected runner consumes both hosted receipts before exact fixture teardown', async () => {
  const f = fixture();
  const { args, calls } = connectHostedRehearsal(f);
  const result = await runNomBLiveRehearsal(args);
  assert.equal(result.state, 'nom_b_live_pilot_rehearsal_verified');
  assert.deepEqual(result.acceptance.cases.map(row => row.source), ['email_body', 'pdf_attachment']);
  assert.deepEqual(calls, ['switch', 'receipt witness', 'teardown', 'receipt witness']);
  assert.deepEqual(await runNomBLiveRehearsal(args), result);
  assert.equal(calls.filter(call => call === 'teardown').length, 1);
});

test('a pending hosted claim or a missing wrapper receipt leaves the original teardown untouched', async () => {
  for (const change of [{ pending: 1 }, { failWitness: true }]) {
    const f = fixture();
    const { args, calls } = connectHostedRehearsal(f, change);
    await assert.rejects(runNomBLiveRehearsal(args), /ADAPTER_SCOPE_CHANGED|original receipt missing/u);
    assert.ok(!calls.includes('teardown'));
  }
});


test('unused fixture IDs alone cannot close the rehearsal without the signed rollback snapshot proof', async () => {
  const f = fixture();
  const { args } = connectHostedRehearsal(f, { missingSnapshotProof: true });
  await assert.rejects(runNomBLiveRehearsal(args), /ADAPTER_SCOPE_CHANGED/u);
  const rows = await f.args.journal.read();
  assert.equal(pendingOperations(rows).length, 1);
  assert.ok(!rows.some(row => row.payload.event === 'release.complete'));
});


function configureDeveeRehearsal(args) {
  const stage = nomBForwardStaging;
  args.request.actor = '005HF000006agBlYAI';
  const buildId = digest('exact forward application build');
  Object.assign(args.runtime, {
    application: nomBForwardCandidateSha, buildId, liveDeployment: nomBForwardLive.deploymentId, org: '00D1m0000008kioEAA',
    salesforceEnvironment: 'devee', workerArtifactDigest: digest('approved DEVEE artifact'), smokeReceipt: stage.smokeReceipt,
  });
  args.evidence.forwardStage = { state: 'verified_stage_only', runId: stage.runId, candidate: nomBForwardCandidateSha,
    buildId, deploymentId: stage.deploymentId, originalStageReceipt: stage.stageReceipt, originalSmokeReceipt: stage.smokeReceipt,
    manifestHash: stage.manifestHash, moduleCount: 18, businessWrites: 0, applicationPromotionAuthorized: false,
    productionFilingOff: true, previewsProtected: 2 };
  args.accessDeadline = time(120_000);
  const readCapability = args.adapter.readRollbackCapability;
  args.adapter.readRollbackCapability = async input => ({
    ...await readCapability(input), org: args.runtime.org, salesforceEnvironment: 'devee',
    workerArtifactDigest: args.runtime.workerArtifactDigest,
  });
  args.owner.assertDeveeRollbackAdmission = async ({ runtime, stage: verified, accessDeadline }) => {
    assert.equal(runtime.salesforceEnvironment, 'devee');
    assert.equal(verified.originalStageReceipt, stage.stageReceipt);
    assert.equal(accessDeadline, args.accessDeadline);
  };
  return args;
}

test('the hosted DEVEE rehearsal shares rollback and cleanup without producing Production acceptance', async () => {
  const f = fixture();
  const { args, calls } = connectHostedRehearsal(f);
  configureDeveeRehearsal(args);
  await assert.rejects(runNomBDeveeHostedRehearsal({ ...args,
    owner: { ...args.owner, assertDeveeRollbackAdmission: undefined },
  }), /ADAPTER_NOT_VERIFIED/u);
  const invalid = { ...args, runtime: { ...args.runtime, deployment: nomBForwardStaging.deploymentId } };
  await assert.rejects(runNomBDeveeHostedRehearsal(invalid), /WINDOW_CHANGED/u);
  assert.deepEqual(calls, []);
  const result = await runNomBDeveeHostedRehearsal(args);
  assert.equal(result.state, 'nom_b_devee_hosted_rehearsal_verified');
  assert.equal(result.productionBridgeReceipt, undefined);
  assert.equal(result.acceptance.cases.length, 2);
  assert.equal(result.acceptance.switchOff.activeSessions, 0);
  assert.throws(() => describeNomBProductionWindow({ evidence: args.evidence, runtime: result.runtime, acceptance: result.acceptance }),
    /RUNTIME_NOT_STAGED/u);
  assert.deepEqual(calls, ['switch', 'receipt witness', 'teardown', 'receipt witness']);

  const chain = await args.journal.read();
  const firstCase = chain.findIndex(row => row.payload.data.proof?.case?.source === 'email_body');
  assert.ok(firstCase >= 0);
  chain.splice(firstCase + 1);
  args.adapter.open = async () => assert.fail('recovery cannot open another window');
  args.adapter.runRollback = async () => assert.fail('recovery cannot submit the missing PDF case');
  args.adapter.readSignedCapture = async () => assert.fail('recovery cannot need a fresh mailbox capture');
  const recovered = await runNomBDeveeHostedRehearsal({ ...args, recoveryOnly: true });
  assert.equal(recovered, undefined);
  assert.deepEqual(pendingOperations(chain), []);
});

test('DEVEE enrollments still close and clean up when capture expires before either filing', async () => {
  const f = fixture();
  const args = configureDeveeRehearsal(f.args);
  const readCapture = args.adapter.readSignedCapture;
  args.adapter.readSignedCapture = async () => ({ ...await readCapture(), expiresAt: time(-1) });
  args.adapter.runRollback = async () => assert.fail('expired capture cannot file');
  await assert.rejects(runNomBDeveeHostedRehearsal(args), /WINDOW_CHANGED/u);
  assert.deepEqual(f.trace, ['opened', 'switched off', 'cleaned']);
  const history = await args.journal.read();
  assert.deepEqual(pendingOperations(history), []);
  assert.equal(history.some(row => row.payload.event === 'release.complete'), false);
});
