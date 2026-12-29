import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { readNomBRevisionHostedResult, verifyNomBRevisionCapture } from '../scripts/lib/rapid-release/outlook-nom-b-revision-capture.mjs';
import { createNomBRevisionPilot } from '../scripts/lib/rapid-release/outlook-nom-b-revision-pilot.mjs';
import { nomBRevisionDeveePlanHash as planHash } from '../scripts/lib/rapid-release/outlook-nom-b-revision-devee-metadata.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { nomBRevisionDeveeAdmission } from '../scripts/lib/rapid-release/outlook-nom-b-revision-devee-admission.mjs';

function fixture() {
  const now = Date.parse('2026-12-29T18:05:00Z');
  const active = {
    applicationSha: nomBRevisionDeveeAdmission.applicationSha,
    deploymentId: 'dpl_123abc',
    operationId: 'nom-b-revision-123',
    artifactDigest: digest('artifact'),
    nativeScopeVerified: true,
    rollbackOnly: true,
    openedAt: now - 60_000,
    expiresAt: now + 15 * 60_000,
  };
  const pins = {};
  const relay = {
    ok: true, closed: false,
    captures: ['body','attachment'].map((kind, index) => {
      const bytes = Buffer.from('%PDF-1.4 ' + kind);
      const name = kind + '.pdf';
      const sha256 = digest(bytes);
      pins[kind] = { name, sha256, size: bytes.length };
      return { kind, name, sha256, base64:bytes.toString('base64'), capturedAt:new Date(now).toISOString(),
        id:'11111111-aaaa-4bbb-8ccc-22222222222' + index };
    }),
  };
  return { active, pins, relay, now };
}

test('only exact private signed relay captures from an active DEVEE window qualify', () => {
  const args = fixture();
  const accepted = verifyNomBRevisionCapture(args);
  assert.equal(accepted.signedMailboxVerified,true);
  assert.equal(accepted.received.length,2);
  const tampered = fixture();
  tampered.relay.captures[0].base64 = tampered.relay.captures[1].base64;
  assert.throws(() => verifyNomBRevisionCapture(tampered), /SIGNED_CAPTURE_UNVERIFIED/);
  assert.throws(() => verifyNomBRevisionCapture({ ...args, active:{ ...args.active, nativeScopeVerified:false }}), /SIGNED_CAPTURE_UNVERIFIED/);
  assert.throws(() => verifyNomBRevisionCapture({ ...args, now:args.active.expiresAt }), /SIGNED_CAPTURE_UNVERIFIED/);
  assert.equal(Object.hasOwn(accepted.received[0], 'base64'),false);
});

test('hosted result requires the exact original lease, both sources and rollback', () => {
  const capture = verifyNomBRevisionCapture(fixture());
  const expectedLeaseDigest = digest('original lease');
  const execution = { state:'succeeded', leaseDigest:expectedLeaseDigest, proof:{
    unrelatedRefused:true, swappedRefused:true,
    cases:capture.received.map(({ source,pdfDigest }) => ({
      revisionCase:{ source,pdfDigest,signedMailboxVerified:true,synthetic:true,rolledBack:true,
        nominationDigest:digest(source+'nomination'),documentDigest:digest(source+'doc'),revisionDocumentDigest:digest(source+'doc'),
        initialVersion:1,newVersion:2,duplicateVersion:2,historicalReceiptVerified:true },
    })),
  }};
  const args = { capture, execution, expectedLeaseDigest, validHostedProof:() => true };
  assert.equal(readNomBRevisionHostedResult(args).cases.length,2);
  assert.throws(() => readNomBRevisionHostedResult({ ...args, expectedLeaseDigest:digest('replacement') }), /SIGNED_CAPTURE_UNVERIFIED/);
  execution.proof.cases[0].revisionCase.pdfDigest = digest('different reviewed PDF');
  assert.throws(() => readNomBRevisionHostedResult(args), /SIGNED_CAPTURE_UNVERIFIED/);
});


test('lost hosted response retains one original claim and resumes native cleanup after host retirement', async () => {
  const args = fixture();
  const records = [];
  const leaseDigest = digest('lease');
  const closeoutDigest = digest('retirement intent');
  const orgId = fcosSalesforceEnvironment('devee').orgId;
  const actorId = '005HF000006agBlYAI';
  let issued = 0;
  let hostRetired = false;
  let grantSettled = false;
  let cleaned = false;
  let execution = {state:'ready'};
  const enrollment = {
    status:'complete',orgId,actorId,noAccountAccess:true,expiresAt:new Date(args.now+240_000).toISOString(),
    nominationIds:['a0A000000000111ABC','a0A000000000222ABC'],
  };
  const pilot = createNomBRevisionPilot({
    journal:{read:async() => records,append:async(event,data) => records.push({payload:{event,data}})},
    fixture:{
      enroll:async() => {}, readEnrollment:async() => ({terminal:true,result:enrollment}),
      readJwtOutcome:async(_enrollment,options) => ({terminal:options.cleanupOnly ? grantSettled : true,result:{passed:true}}),
      cleanup:async() => { cleaned = true; },
      readCleanup:async() => ({terminal:cleaned,result:{noResidualGrants:true}}),
    },
    host:{
      readActive:async() => args.active, readCaptures:async() => args.relay,
      readStatus:async() => ({closed:false,execution}),
      prepareExecution:async() => ({leaseDigest}),
      submitExecution:async() => { issued++; throw new Error('lost acknowledgment'); },
      validHostedProof:() => true,
      readCloseout:async() => ({closeoutDigest,pilotHostRetired:hostRetired,cleanupEligible:true}),
      retireAndVerify:async() => { assert.equal(hostRetired,false); hostRetired = true; },
    },
    pins:args.pins,now:() => args.now,
  });

  const capture = await pilot.readPreparedCapture({planHash});
  const intent = {planHash,ownerRunId:17,captureDigest:capture.captureDigest};
  const request = {intent,planHash,capture};
  await assert.rejects(pilot.submitOnce(request), /lost acknowledgment/);
  await assert.rejects(pilot.submitOnce(request), /PILOT_OPERATION_UNVERIFIED/);
  assert.equal(issued,1);
  assert.equal((await pilot.readOriginal(request)).state,'pending_original');
  execution = { state:'succeeded',leaseDigest,proof:{
    unrelatedRefused:true,swappedRefused:true,
    cases:capture.received.map(({source,pdfDigest}) => ({
      revisionCase:{source,pdfDigest,signedMailboxVerified:true,synthetic:true,rolledBack:true,
        nominationDigest:digest(source+'nomination'),documentDigest:digest(source+'doc'),revisionDocumentDigest:digest(source+'doc'),
        initialVersion:1,newVersion:2,duplicateVersion:2,historicalReceiptVerified:true},
    })),
  }};
  assert.equal((await pilot.readOriginal(request)).state,'verified');
  const cleanupIntent = {planHash,closeoutDigest};
  const cleanup = {planHash,intent,cleanupIntent};
  await pilot.retireOnce(cleanup);
  assert.equal((await pilot.readCleanup(cleanup)).state,'host_retired_fixture_pending');
  grantSettled = true;
  await pilot.continueFixtureCleanup(cleanup);
  assert.equal((await pilot.readCleanup(cleanup)).state,'verified');
  assert.equal(issued,1);
});
