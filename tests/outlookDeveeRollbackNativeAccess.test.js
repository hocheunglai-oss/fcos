import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MemoryJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { withNomBDeveePilotAccess } from '../scripts/lib/rapid-release/outlook-nom-b-devee-pilot-window.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { produceNomBDeveeHostedQualification } from '../scripts/lib/rapid-release/outlook-nom-b-live-rehearsal.mjs';
import { nomBForwardCandidateSha, nomBForwardLive } from '../scripts/lib/rapid-release/outlook-nom-b-forward-stage-pin.mjs';
import { nomBForwardStaging as staged } from '../scripts/lib/rapid-release/outlook-nom-b-forward-staging-proof.mjs';
import { readRollbackPilotAccess, runRollbackPilotAccess, rollbackPilotAccessCompileProbe,
  revokeExpiredRevisionPilotAccess } from '../scripts/lib/rapid-release/outlook-devee-rollback-native-access.mjs';

const actor='005HF000006agBlYAI', psl='0PL1m00000074cQGAQ';
const config={username:'pilot@example.test',profileId:'00e000000000001AAA',sets:[{name:'FCOS_Nomination_Filing',id:'0PS000000000001AAA'},{name:'FCOS_Devee_NomB_Rollback',id:'0PS000000000002AAA'}]};
const empty=()=>({active:false,assignments:[],licenses:[],sessions:[]});
function fixture(configForAccess = config) {
  const config = configForAccess;
  let state=empty(), writes=0, behavior='commit';
  const native={verifyIdentity:()=>{},query:sql=>{
    if(sql.includes('FROM User WHERE')) return [{Id:actor,Username:config.username,IsActive:state.active,ProfileId:config.profileId,Profile:{Name:'Minimum Access - API Only Integrations',PermissionsApiEnabled:true,PermissionsApiUserOnly:true,PermissionsViewAllData:false,PermissionsModifyAllData:false}}];
    if(sql.includes('FROM PermissionSet WHERE')) return config.sets.map(x=>({Id:x.id,Name:x.name,PermissionsViewAllData:false,PermissionsModifyAllData:false}));
    if(sql.includes('FROM PermissionSetAssignment')) return state.assignments.map(x=>({Id:x.id,PermissionSetId:x.permissionSetId,PermissionSetGroupId:null,IsActive:true,ExpirationDate:x.expiresAt}));
    if(sql.includes('FROM PermissionSetLicenseAssign')) return state.licenses.map(x=>({Id:x.id,AssigneeId:actor,PermissionSetLicenseId:x.permissionSetLicenseId}));
    if(sql.includes('FROM AuthSession')) return state.sessions.map(x=>({Id:x.id,UsersId:actor}));
    throw Error('unexpected query');
  },executeApex:source=>{ writes++; assert.match(source,/IsSandbox/); assert.match(source,/SELECT count\(\) FROM AuthSession/);
    if(behavior==='no-effect') throw Error('unavailable');
    if(behavior==='rolled-back') return {outcome:'rolled-back',diagnostic:'runtime'};
    if(source.includes('pilot.IsActive=true')) state={active:true,assignments:config.sets.map((s,i)=>({id:`0Pa00000000000${i+1}AAA`,permissionSetId:s.id,...(config.expiresAt ? {expiresAt:config.expiresAt} : {})})),licenses:[{id:'2LA000000000001AAA',permissionSetLicenseId:psl}],sessions:[]};
    else state=empty();
    if(behavior==='unknown') throw Error('lost acknowledgement');
    return 'committed';
  }};
  return {native,get state(){return state},set state(v){state=v},get writes(){return writes},set behavior(v){behavior=v}};
}
test('enroll and revoke bind exact assignments and verify zero access',async()=>{
  const f=fixture(); const before=await readRollbackPilotAccess(f.native,config);
  const activated=await runRollbackPilotAccess({phase:'enroll',native:f.native,config,expected:before});
  assert.equal(activated.after.assignments.length,2); assert.equal(activated.after.licenses.length,1);
  const revoked=await runRollbackPilotAccess({phase:'revoke',native:f.native,config,expected:activated.after});
  assert.deepEqual(revoked.after,empty()); assert.equal(f.writes,2);
});
test('rejects changed grants and active sessions without a write',async()=>{
  const f=fixture(); const saved=await readRollbackPilotAccess(f.native,config);
  f.state.sessions=[{id:'0Ak000000000001AAA'}];
  await assert.rejects(runRollbackPilotAccess({phase:'enroll',native:f.native,config,expected:saved}),/PREIMAGE_MISMATCH/);
  f.state.sessions=[]; f.state.assignments=[{id:'0Pa000000000001AAA',permissionSetId:'0PS000000000003AAA'}];
  await assert.rejects(readRollbackPilotAccess(f.native,config),/EXTRANEOUS_ASSIGNMENT/); assert.equal(f.writes,0);
});
test('uncertain response reconciles exact readback without retry',async()=>{
  const f=fixture(); f.behavior='unknown';
  await assert.rejects(runRollbackPilotAccess({phase:'enroll',native:f.native,config,expected:empty()}), e=>e.message==='ROLLBACK_ACCESS_COMMITTED_ACK_UNKNOWN' && e.readback.assignments.length===2);
  assert.equal(f.writes,1);
  await assert.rejects(runRollbackPilotAccess({phase:'enroll',native:f.native,config,expected:empty()}),/PREIMAGE_MISMATCH/); assert.equal(f.writes,1);
});
test('Apex preconditions bind scope and exact retained IDs',()=>{
  const src=rollbackPilotAccessCompileProbe(config,'revoke');
  assert.match(src,/005HF000006agBlYAI/); assert.match(src,/0Pa000000000001AAA/); assert.match(src,/2LA000000000001AAA/);
  assert.match(src,/PermissionsModifyAllData/); assert.match(src,/delete assignments; delete licenses/);
});

test('an explicitly rolled-back enrollment verifies the zero-access preimage without replay', async () => {
  const f = fixture();
  f.behavior = 'rolled-back';
  const diagnostics = [];
  const outcome = await runRollbackPilotAccess({phase:'enroll', native:f.native, config, expected:empty(),
    diagnose: entry => diagnostics.push(entry)});
  assert.equal(outcome.outcome,'rolled-back');
  assert.deepEqual(outcome.after,empty());
  assert.equal(f.writes,1);
  assert.deepEqual(diagnostics, [
    { phase: 'access-enroll-execute', status: 'started' },
    { phase: 'access-enroll-execute', status: 'rolled_back', outcome: 'runtime' },
    { phase: 'access-enroll-postimage', status: 'started' },
    { phase: 'access-enroll-postimage', status: 'unchanged' },
  ]);
});

test('revision enrollment uses one expiring rollback-only grant and never grants the filing class', async () => {
  const fixed = Date.parse('2027-01-01T02:55:00Z');
  const revision = {
    mode: 'revision-rollback-only', username: 'fcos-nom-b-filing@cosulich.com.hk.devee',
    profileId: config.profileId, sets: [{ name: 'FCOS_NomB_Rollback_Only', id: config.sets[0].id }],
    expiresAt: new Date(fixed + 300_000).toISOString(),
  };
  const probe = rollbackPilotAccessCompileProbe(revision, 'enroll');
  assert.match(probe, /FCOS_NomB_Rollback_Only/u);
  assert.match(probe, /ExpirationDate=Datetime.newInstance/u);
  assert.doesNotMatch(probe, /FCOS_Nomination_Filing|FCOS_Devee_NomB_Rollback/u);
  assert.throws(() => rollbackPilotAccessCompileProbe({ ...revision, sets: config.sets }, 'enroll'), /BAD_CONFIG/u);
  await assert.rejects(runRollbackPilotAccess({
    phase: 'enroll', config: revision, now: () => fixed + 300_000,
    native: { verifyIdentity: () => assert.fail('expired scope reached provider') }, expected: empty(),
  }), /BAD_WINDOW/u);
});


function pilotWindow() {
  const fixed = Date.parse('2027-01-01T02:55:00Z');
  const revision = {
    mode: 'revision-rollback-only', username: 'fcos-nom-b-filing@cosulich.com.hk.devee',
    profileId: config.profileId, sets: [{ name: 'FCOS_NomB_Rollback_Only', id: config.sets[0].id }],
    expiresAt: new Date(fixed + 300_000).toISOString(),
  };
  const f = fixture(revision);
  const journal = new MemoryJournal();
  let rehearsals = 0;
  const input = {
    owner: { assertExclusive: async () => {}, verifyPilotWindowClosed: async () => true },
    journal, native: f.native, config: revision,
    scope: { runId: 12, reviewDigest: 'c'.repeat(64), controllerReceipt: 92 },
    now: () => fixed,
    beforeEnroll: async () => {},
    recover: async () => {},
    async rehearse({ accessDeadline }) {
      rehearsals++;
      assert.equal(accessDeadline, revision.expiresAt);
      assert.equal(f.state.active, true);
      assert.equal(f.state.assignments.length, 1);
      return 'both cases';
    },
  };
  return { f, input, rehearsals: () => rehearsals };
}

test('cleanup deactivates the exact expired DEVEE pilot after Salesforce removes the assignment', async () => {
  const { f, input } = pilotWindow();
  const enrolled = await runRollbackPilotAccess({ ...input, phase: 'enroll', expected: empty() });
  const expired = Date.parse(input.config.expiresAt);
  f.state = { ...enrolled.after, assignments: [] };
  const residual = await readRollbackPilotAccess(f.native, input.config, expired);
  const recovery = { ...input, original: enrolled.after };
  await assert.rejects(revokeExpiredRevisionPilotAccess({ ...recovery, expected: residual, now: () => expired - 1 }),
    /EXPIRED_PREIMAGE_MISMATCH/u);
  assert.equal(f.writes, 1);
  f.state.sessions = [{ id: '0Ak000000000001AAA' }];
  await assert.rejects(revokeExpiredRevisionPilotAccess({ ...recovery, expected: f.state, now: () => expired }),
    /EXPIRED_PREIMAGE_MISMATCH/u);
  assert.equal(f.writes, 1);
  f.state.sessions = [];
  f.state.licenses = [{ id: '2LA000000000002AAA', permissionSetLicenseId: psl }];
  await assert.rejects(revokeExpiredRevisionPilotAccess({ ...recovery, expected: f.state, now: () => expired }),
    /EXPIRED_PREIMAGE_MISMATCH/u);
  assert.equal(f.writes, 1);
  f.state.licenses = residual.licenses;
  const restored = await revokeExpiredRevisionPilotAccess({ ...recovery, expected: residual, now: () => expired });
  assert.deepEqual(restored, empty());
  assert.equal(f.writes, 2);
});

test('the protected DEVEE window restores the original closed pilot and cannot replay either access write', async () => {
  const { f, input, rehearsals } = pilotWindow();
  const result = await withNomBDeveePilotAccess(input);
  assert.equal(result.result, 'both cases');
  assert.equal(result.state, 'devee_pilot_access_restored');
  assert.deepEqual(f.state, empty());
  assert.deepEqual(pendingOperations(await input.journal.read()), []);
  input.beforeEnroll = async () => assert.fail('recovery must not require a fresh capture');
  const readback = await withNomBDeveePilotAccess(input);
  assert.equal(readback.resumed, true);
  assert.equal(rehearsals(), 1);
  assert.equal(f.writes, 2);
});

test('an uncertain native response is read back, and a failed rehearsal still restores the pilot', async () => {
  const { f, input } = pilotWindow();
  f.behavior = 'unknown';
  input.rehearse = async () => { throw Error('hosted case failed'); };
  await assert.rejects(withNomBDeveePilotAccess(input), /hosted case failed/u);
  assert.deepEqual(f.state, empty());
  assert.equal(f.writes, 2);
  assert.deepEqual(pendingOperations(await input.journal.read()), []);
});

test('an unavailable capture stops before the access journal or Salesforce grant', async () => {
  const { f, input, rehearsals } = pilotWindow();
  input.beforeEnroll = async () => { throw Error('signed capture expired'); };
  await assert.rejects(withNomBDeveePilotAccess(input), /signed capture expired/u);
  assert.equal(rehearsals(), 0);
  assert.equal(f.writes, 0);
  assert.deepEqual(f.state, empty());
  assert.deepEqual(await input.journal.read(), []);
});

test('a local Apex staging failure cannot create an enrollment intent or a grant', async () => {
  const { f, input, rehearsals } = pilotWindow();
  const diagnostics = [];
  input.diagnose = record => diagnostics.push(record);
  input.native.prepareApex = async () => {
    assert.deepEqual(await input.journal.read(), []);
    throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
  };
  await assert.rejects(withNomBDeveePilotAccess(input), { code: 'ENOSPC' });
  assert.equal(rehearsals(), 0);
  assert.equal(f.writes, 0);
  assert.deepEqual(await input.journal.read(), []);
  assert.deepEqual(diagnostics.at(-1),
    { phase: 'access-enroll-prepare', status: 'refused', outcome: 'local_storage_exhausted' });
});

test('a confirmed enrollment rollback closes the intent and cannot replay access or filing', async () => {
  const { f, input, rehearsals } = pilotWindow();
  f.behavior = 'rolled-back';
  const outcome = await withNomBDeveePilotAccess(input);
  assert.equal(outcome.state, 'devee_enrollment_not_applied');
  assert.equal(outcome.enrollment.outcome, 'not_applied');
  assert.equal(rehearsals(), 0);
  assert.equal(f.writes, 1);
  assert.deepEqual(f.state, empty());
  assert.deepEqual(pendingOperations(await input.journal.read()), []);
  assert.deepEqual(await withNomBDeveePilotAccess(input), outcome);
  assert.equal(f.writes, 1);
});

test('resuming a granted window closes the original hosted work before revoking access', async () => {
  const { f, input, rehearsals } = pilotWindow();
  input.owner.verifyPilotWindowClosed = async () => false;
  await assert.rejects(withNomBDeveePilotAccess(input), /PILOT_WINDOW_UNRESOLVED/u);
  assert.equal(f.writes, 1);
  assert.equal(f.state.active, true);

  let hostedClosed = false;
  input.owner.verifyPilotWindowClosed = async () => hostedClosed;
  input.recover = async () => {
    assert.equal(f.state.active, true);
    hostedClosed = true;
  };
  const resumed = await withNomBDeveePilotAccess(input);
  assert.equal(resumed.resumed, true);
  assert.equal(rehearsals(), 1);
  assert.equal(f.writes, 2);
  assert.deepEqual(f.state, empty());
  assert.deepEqual(pendingOperations(await input.journal.read()), []);
});

test('a verified capture precedes temporary access and native nomination binding', async () => {
  const { f, input } = pilotWindow();
  const reviews = ['email_body', 'pdf_attachment'].map(source => ({ source, pdfDigest: digest(source) }));
  const reviewDigest = input.scope.reviewDigest;
  const captureDigest = digest('bound Outlook capture');
  const buildId = digest('verified build');
  const runtime = {
    org: '00D1m0000008kioEAA', salesforceEnvironment: 'devee', application: nomBForwardCandidateSha,
    liveDeployment: nomBForwardLive.deploymentId, deployment: 'dpl_TestWorker', buildId, smokeReceipt: staged.smokeReceipt,
    protectionVerified: true, productionAlias: false, zeroGrantsProven: true, rollbackCompatible: true,
    environmentDigest: digest('runtime'), workerArtifactDigest: digest('worker'),
  };
  const request = { actor, runId: input.scope.runId, reviewDigest, captureDigest, deveeAccessPlanDigest: digest(input.config) };
  const evidence = {
    controllerReceipt: input.scope.controllerReceipt, reviewedPairDigest: digest(reviews.map(review => review.pdfDigest)),
    forwardStage: {
      state: 'verified_stage_only', runId: staged.runId, candidate: runtime.application, buildId,
      deploymentId: staged.deploymentId, originalStageReceipt: staged.stageReceipt, originalSmokeReceipt: staged.smokeReceipt,
      manifestHash: staged.manifestHash, moduleCount: 18, businessWrites: 0, applicationPromotionAuthorized: false,
      productionFilingOff: true, previewsProtected: 2,
    },
  };
  const trace = [];
  let verified = false;
  const args = {
    runtime, request, evidence, reviews, now: input.now, journal: input.journal,
    access: { config: input.config, native: input.native },
    owner: { ...input.owner, assertDeveeRollbackAdmission: async () => {} },
    async readCapture(identity) {
      assert.equal(f.state.active, false);
      trace.push('signed capture');
      return { deployment: identity.deployment, mailbox: 'fcos-outlook-pilot@cosulich.com.hk', mailboxVerified: verified,
        synthetic: true, captureDigest, expiresAt: input.config.expiresAt, cases: reviews };
    },
    async bindFixtures({ recoveryOnly }) {
      assert.equal(recoveryOnly, false);
      assert.equal(f.state.active, true);
      assert.equal(f.writes, 1);
      trace.push('enrollment');
      throw Error('fixture response unavailable');
    },
  };
  await assert.rejects(produceNomBDeveeHostedQualification(args), /WINDOW_CHANGED/u);
  assert.equal(f.writes, 0);
  verified = true;
  await assert.rejects(produceNomBDeveeHostedQualification(args), /fixture response unavailable/u);
  assert.deepEqual(trace, ['signed capture', 'signed capture', 'enrollment']);
  assert.deepEqual(f.state, empty());
  assert.equal(f.writes, 2);
});
