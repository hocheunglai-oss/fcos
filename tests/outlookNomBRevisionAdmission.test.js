import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { advanceNomBRevisionDeveeRehearsal } from '../scripts/lib/rapid-release/outlook-nom-b-revision-devee-rehearsal.mjs';
import { nomBRevisionDeveeAdmission, verifyNomBRevisionRetryInstallReport } from '../scripts/lib/rapid-release/outlook-nom-b-revision-devee-admission.mjs';
import { createNomBRevisionDeveeNative } from '../scripts/lib/rapid-release/outlook-nom-b-revision-devee-native.mjs';
import { nomBRevisionRetry, verifyNomBRevisionPreviousRehearsal } from '../scripts/lib/rapid-release/outlook-nom-b-revision-retry.mjs';
import { withNomBRevisionDeveeOwner } from '../scripts/lib/rapid-release/outlook-nom-b-revision-devee-owner.mjs';
import { isOutlookNomBPreviewBaseline } from '../scripts/lib/rapid-release/outlook-nom-b-preview-plan.mjs';

test('fresh exact-source signed capture is required before opening any DEVEE write', async () => {
  const now = Date.now();
  for (const capture of [null, {
    applicationSha: nomBRevisionDeveeAdmission.applicationSha,
    signedMailboxVerified: true,
    synthetic: true,
    captureDigest: 'a'.repeat(64),
    expiresAt: now + 60_000,
  }]) {
    const result = await advanceNomBRevisionDeveeRehearsal({
      mode: 'rehearse',
      owner: {
        runId: 123,
        receiptId: nomBRevisionRetry.predecessorReceipt + 1,
        controllerSha: 'a'.repeat(40),
        assertFilingOff: async () => {},
        assertExclusive: async ({ planHash }) => ({
          planHash,
          receiptId: nomBRevisionRetry.predecessorReceipt + 1,
          orgId: fcosSalesforceEnvironment('devee').orgId,
        }),
      },
      journal: { read: async () => [], append: async () => assert.fail('Unexpected journal write') },
      pilot: { readPreparedCapture: async () => capture },
      readAdmission: async () => assert.fail('Unexpected install attempt'),
      now: () => now,
    });
    assert.deepEqual(result, { state: 'awaiting_signed_capture', phase: 'install' });
  }
});

test('the PR 599 build admission does not grant the legacy Preview upload path', () => {
  assert.equal(isOutlookNomBPreviewBaseline(nomBRevisionDeveeAdmission.applicationSha,
    '163e32fb499a451e1360d289ac406d6e76b37d41'), false);
});


test('DEVEE metadata readback rejects a temporary permission set that grants an additional Apex class', () => {
  const org = fcosSalesforceEnvironment('devee');
  const wrapperId = '01p000000000001AAA';
  const permissionId = '0PS000000000001AAA';
  const access = { SetupEntityId: wrapperId, SetupEntityType: 'ApexClass' };
  let accesses = [access];
  const adapter = createNomBRevisionDeveeNative({
    command: 'sf',
    cwd: '/unused',
    env: {},
    run(_command, args) {
      let result;
      if (args[0] === 'org') result = { id: org.orgId, username: org.username, instanceUrl: org.instanceUrl };
      else {
        assert.deepEqual(args.slice(0, 2), ['data', 'query']);
        const query = args[args.indexOf('--query') + 1];
        let records;
        if (query.includes('FROM Organization')) records = [{ Id: org.orgId, IsSandbox: true }];
        else if (query.includes('FROM ApexClass')) records = [{ Id: wrapperId, Name: 'FCOSDeveeNomBRollback', Body: 'body' }];
        else if (query.includes('FROM PermissionSet')) records = [{ Id: permissionId }];
        else if (query.includes('FROM SetupEntityAccess')) records = accesses;
        else assert.fail('Unexpected native query');
        result = { done: true, totalSize: records.length, records };
      }
      return JSON.stringify({ status: 0, result });
    },
  });
  assert.equal(adapter.readClassDigests()[nomBRevisionDeveeAdmission.permissionSet], true);
  accesses = [access, { SetupEntityId: '01p000000000002AAA', SetupEntityType: 'ApexClass' }];
  assert.throws(() => adapter.readClassDigests(), /PERMISSION_SCOPE_CHANGED/);
});


test('protected rehearsal owner refuses local invocation before reading credentials or creating a journal', async () => {
  await assert.rejects(withNomBRevisionDeveeOwner({
    env: {},
    cwd: '/unused',
    github: {
      candidateSha: nomBRevisionDeveeAdmission.applicationSha,
      read: async () => assert.fail('Unexpected provider read'),
    },
    execute: async () => assert.fail('Unexpected protected operation'),
  }), /NOM_B_REVISION_DEVEE_HOSTED_OWNER_REFUSED/);
});

test('the retry refuses to open DEVEE when the original closure is unavailable', async () => {
  await assert.rejects(verifyNomBRevisionPreviousRehearsal({ pages: async () => [] }),
    /NOM_B_REVISION_ORIGINAL_REHEARSAL_NOT_CLOSED/u);
});

test('retry requires a fresh installed report with all 35 tests and the exact package scope', () => {
  const id = '0AfHF00000700010AA';
  const startedAt = '2026-12-29T20:00:00.000Z';
  const now = Date.parse('2026-12-29T20:04:00.000Z');
  const report = {
    id, done:true, success:true, status:'Succeeded', checkOnly:false, rollbackOnError:true,
    createdDate:startedAt, completedDate:'2026-12-29T20:03:00.000Z',
    numberTestErrors:0, numberComponentErrors:0, numberTestsCompleted:35,
    details:{
      componentSuccesses:Object.keys(nomBRevisionDeveeAdmission.postimages).map(fullName=>({
        fullName, componentType:fullName===nomBRevisionDeveeAdmission.permissionSet?'PermissionSet':'ApexClass',
      })),
      runTestResult:{successes:Array.from({length:35},(_,index)=>({
        name:['FCOSDeveeNomBRollbackTest','FCOSNominationFilingRestTest','FileUploadBinderControllerTest'][index%3],
      }))},
    },
  };
  assert.equal(verifyNomBRevisionRetryInstallReport({report,id,startedAt,now}).testCount,35);
  for (const change of [{checkOnly:true},{numberTestsCompleted:34},{createdDate:'2026-12-29T19:00:00.000Z'},
    {details:{...report.details,componentSuccesses:report.details.componentSuccesses.slice(1)}}]) {
    assert.throws(()=>verifyNomBRevisionRetryInstallReport({report:{...report,...change},id,startedAt,now}),
      /NOM_B_REVISION_DEVEE_(?:VALIDATION_REFUSED|VALIDATION_STALE|COMPONENT_SCOPE_CHANGED)/u);
  }
});
