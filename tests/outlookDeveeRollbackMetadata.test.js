import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { assertDeveeDependencyQueries, verifyDeveeRollbackMetadataReport, advanceDeveeRollbackMetadata,
  isTerminalRemovalValidationFailure, matchesDeveeRollbackClassBody, originalInstallOwnerReceipt,
  originalDeveeRollbackInstall } from '../scripts/lib/rapid-release/outlook-devee-rollback-metadata.mjs';

test('temporary class readback accepts Tooling API omitting exactly one final newline', () => {
  const source = 'class Fixture {\n}\n';
  const expected = createHash('sha256').update(source).digest('hex');
  assert.equal(matchesDeveeRollbackClassBody(source, expected), true);
  assert.equal(matchesDeveeRollbackClassBody(source.slice(0, -1), expected), true);
  assert.equal(matchesDeveeRollbackClassBody(source.replaceAll('\n', '\r\n'), expected), true);
  assert.equal(matchesDeveeRollbackClassBody(source + '\n', expected), false);
  assert.equal(matchesDeveeRollbackClassBody(source.replace('Fixture', 'Different'), expected), false);
});

test('install recovery accepts only the original journal intent and native submission', () => {
  const { handoverReceiptId, intentId, submissionId, jobId } = originalDeveeRollbackInstall;
  const intent = { id: intentId, payload: { data: { ownerReceiptId: handoverReceiptId, validationId: null } } };
  const submission = { id: submissionId, payload: { data: { jobId } } };
  assert.equal(originalInstallOwnerReceipt(intent, submission), handoverReceiptId);
  assert.throws(() => originalInstallOwnerReceipt(undefined, submission), /ADOPTION_REFUSED/u);
  assert.throws(() => originalInstallOwnerReceipt(intent, undefined), /ADOPTION_REFUSED/u);
  assert.throws(() => originalInstallOwnerReceipt({ ...intent, id: intentId + 1 }, submission), /ADOPTION_REFUSED/u);
  assert.throws(() => originalInstallOwnerReceipt(intent, { ...submission, payload: { data: { jobId: '0AfHF000007RVF40AO' } } }),
    /ADOPTION_REFUSED/u);
});

const id = '0AfHF000007RVF40AO';
const members = [
  { componentType: 'ApexClass', fullName: 'FCOSDeveeNomBRollback' },
  { componentType: 'ApexClass', fullName: 'FCOSDeveeNomBRollbackTest' },
  { componentType: 'PermissionSet', fullName: 'FCOS_Devee_NomB_Rollback' },
];
const createdDate = '2026-12-22T15:00:00.000Z';
function report(install, checkOnly) {
  return {
    id, createdDate, checkOnly, status: 'Succeeded', done: true, success: true, rollbackOnError: true,
    numberComponentErrors: 0, numberTestErrors: 0,
    details: {
      componentSuccesses: members.map(row => ({ ...row, success: true, deleted: !install })),
      runTestResult: { successes: install ? [{
        name: 'FCOSDeveeNomBRollbackTest', methodName: 'exactPairRejectsUnrelatedAndRollsBack',
      }] : [{ name: 'FCOSNominationFilingRestTest', methodName: 'existingTest' }] },
    },
  };
}
test('only the exact three DEVEE components and reviewed test pass metadata readback', () => {
  const options = { id, kind: 'install-validation', submittedAt: createdDate };
  assert.match(verifyDeveeRollbackMetadataReport(report(true, true), options), /^[a-f0-9]{64}$/u);
  const bad = report(true, true);
  bad.details.componentSuccesses[2].fullName = 'DifferentPermissionSet';
  assert.throws(() => verifyDeveeRollbackMetadataReport(bad, options), /SCOPE_MISMATCH/u);
  assert.throws(() => verifyDeveeRollbackMetadataReport(report(true, false), options), /REPORT_INVALID/u);
});
test('removal requires native deletion of all three pinned members and existing test coverage', () => {
  const options = { id, kind: 'remove', submittedAt: createdDate };
  assert.match(verifyDeveeRollbackMetadataReport(report(false, false), options), /^[a-f0-9]{64}$/u);
  const extra = report(false, false);
  extra.details.componentSuccesses.push({ componentType: 'ApexClass', fullName: 'FCOSNominationFilingRest', success: true, deleted: true });
  assert.throws(() => verifyDeveeRollbackMetadataReport(extra, options), /SCOPE_MISMATCH/u);
  assert.throws(() => verifyDeveeRollbackMetadataReport(report(true, false), options), /SCOPE_MISMATCH/u);
});
test('archive tampering stops before asserting ownership or making any provider call', async () => {
  let called = false;
  await assert.rejects(advanceDeveeRollbackMetadata({
    kind: 'install', planHash: 'a'.repeat(64), archives: { install: Buffer.from('not an approved zip') },
    assertOwner() { called = true; },
  }), /ARCHIVE_MISMATCH/u);
  assert.equal(called, false);
});

test('only the original terminal all-or-none check-only failure is recoverable evidence', () => {
  const failed = { id, createdDate, checkOnly: true, status: 'Failed', done: true,
    success: false, rollbackOnError: true };
  const options = { id, submittedAt: createdDate };
  assert.equal(isTerminalRemovalValidationFailure(failed, options), true);
  for (const change of [
    { id: '0AfHF000007RVF41AO' }, { done: false }, { status: 'InProgress' },
    { status: 'Canceled' }, { success: true }, { checkOnly: false },
    { rollbackOnError: false }, { createdDate: '2026-12-22T14:59:00Z' },
  ]) assert.equal(isTerminalRemovalValidationFailure({ ...failed, ...change }, options), false);
  assert.equal(isTerminalRemovalValidationFailure(failed, { ...options, submittedAt: 'invalid' }), false);
});

test('DEVEE dependency scan submits only exact GET queries and refuses partial or foreign results', async () => {
  const query = "SELECT Id FROM EmailMessage WHERE RelatedToId IN ('001000000000001AAA') LIMIT 1";
  const request = status => async batch => {
    assert.deepEqual(batch, {
      haltOnError: false, batchRequests: [{ method: 'GET', url: 'v67.0/query?q=' + encodeURIComponent(query) }],
    });
    return status;
  };
  const check = submitBatch => assertDeveeDependencyQueries({ queries: [query], submitBatch });
  const response = result => ({ hasErrors: false, results: [{ statusCode: 200, result }] });
  await check(request(response({ done: true, totalSize: 0, records: [] })));
  await assert.rejects(check(request(response({ done: false, totalSize: 0, records: [] }))), /DEPENDENCY_REFUSED/u);
  await assert.rejects(check(request(response({ done: true, totalSize: 1, records: [{ Id: 'example' }] }))),
    /FOREIGN_FIXTURE_DEPENDENCY/u);
  await assert.rejects(check(request({ hasErrors: true, results: [] })), /DEPENDENCY_INCOMPLETE/u);
});
