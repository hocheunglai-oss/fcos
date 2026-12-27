import test from 'node:test';
import assert from 'node:assert/strict';
import { createNominationFilingService, pilotPdfProof, filingHash } from '../api/_nominationFiling.js';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';

const ctx = { profile: { active: true, id: 'pilot' } };
const files = ['body', 'attachment'].map(id => {
  const bytes = Buffer.from('%PDF-' + id);
  return { id, sourceId: 'message', name: id + '.pdf', mime: 'application/pdf', sha256: filingHash(bytes),
    size: bytes.length, base64: bytes.toString('base64') };
});
for (const environment of ['devee', 'production']) for (const [i, file] of files.entries()) test(`${environment} requires one reviewed PDF for ${file.id}`, async () => {
  const destination = { environment, recordId: 'a00' + '0'.repeat(14) + i, slot: 'NOM B' };
  const grant = { ...destination, userId: ctx.profile.id, orgId: fcosSalesforceEnvironment(environment).orgId,
    salesforceUserId: '005' + '0'.repeat(15), permissionsVerified: true, audienceVerified: true, expiresAt: 60000 };
  const proofHash = pilotPdfProof(grant, file.sha256);
  let op, snapshots = 0, claims = 0, now = 1;
  const service = createNominationFilingService({ now: () => now, authorize: async () => ({ ...grant, proofHash }),
    gateway: { verifyEnvironment: async () => {}, snapshot: async () => { snapshots++; return { fingerprint: 'snapshot' }; } },
    ledger: { completed: async () => [], create: async value => { op = value; }, read: async () => op,
      claim: async () => { claims++; return false; } } });
  const other = files[1-i];
  for (const selection of [[other], files, [{ ...file, name: 'image.png', mime: 'image/png' }]]) {
    await assert.rejects(service.proposal(ctx, { destination, files: selection }), { code: 'PILOT_PDF_NOT_GRANTED' });
  }
  assert.equal(snapshots, 0);
  const body = { destination, files: [file] };
  const proposalHash = filingHash(await service.proposal(ctx, body));
  const auth = await service.confirm(ctx, { ...body, proposalHash });
  const upload = { ...auth, destination, file };
  await assert.rejects(service.upload(ctx, { ...upload, file: { ...file, base64: other.base64 } }), { code: 'FILE_CHANGED' });
  op.proposal.files = [other];
  await assert.rejects(service.upload(ctx, { ...upload, file: other }), { code: 'PILOT_PDF_NOT_GRANTED' });
  op.proposal.files = [file];
  assert.equal(claims, 0);
  await assert.rejects(service.upload(ctx, upload), { code: 'OPERATION_BUSY_OR_RECONCILIATION_REQUIRED' });
  now = grant.expiresAt;
  await assert.rejects(service.upload(ctx, upload), { code: 'RECORD_SLOT_FORBIDDEN' });
  assert.equal(claims, 1);
});

test('confirmation and the claimed upload require the exact current paired grant', async () => {
  const destination = { environment: 'devee', recordId: 'a00' + '0'.repeat(15), slot: 'NOM B' };
  const grant = { ...destination, userId: ctx.profile.id, orgId: fcosSalesforceEnvironment('devee').orgId,
    companionRecordId: 'a00' + '1'.repeat(15), salesforceUserId: '005' + '0'.repeat(15),
    permissionsVerified: true, audienceVerified: true, expiresAt: 60000 };
  const file = files[0];
  const reviewed = { ...grant, proofHash: pilotPdfProof(grant, file.sha256) };
  const replacement = { ...grant, companionRecordId: 'a00' + '2'.repeat(15) };
  replacement.proofHash = pilotPdfProof(replacement, file.sha256);
  assert.notEqual(replacement.proofHash, reviewed.proofHash);
  let op, activeGrant = reviewed, replaceAfterSnapshot = false, revokeOnClaim = false;
  const steps = [];
  const service = createNominationFilingService({ now: () => 1, authorize: async () => activeGrant,
    gateway: { verifyEnvironment: async () => {}, snapshot: async () => {
      if (replaceAfterSnapshot) activeGrant = replacement;
      return { fingerprint: 'snapshot' };
    }, commit: async () => assert.fail('A revoked pair must never reach Salesforce commit') },
    ledger: { completed: async () => [], create: async value => { op = value; }, read: async () => op,
      claim: async () => { steps.push('claim'); if (revokeOnClaim) activeGrant = null; return 'claimed'; },
      cancel: async () => { steps.push('cancel'); }, failed: async () => { steps.push('release'); return { state: 'cancelled' }; },
      uncertain: async () => assert.fail('No provider write was attempted') } });
  const body = { destination, files: [file] };
  const proposalHash = filingHash(await service.proposal(ctx, body));
  replaceAfterSnapshot = true;
  await assert.rejects(service.confirm(ctx, { ...body, proposalHash }), { code: 'AUTHORIZATION_CHANGED' });
  assert.equal(op, undefined);
  replaceAfterSnapshot = false;
  activeGrant = reviewed;
  const auth = await service.confirm(ctx, { ...body, proposalHash });
  revokeOnClaim = true;
  await assert.rejects(service.upload(ctx, { ...auth, destination, file }), { code: 'FILING_NO_WRITE_NEW_CONFIRMATION_REQUIRED' });
  assert.deepEqual(steps, ['claim', 'cancel', 'release']);
});

test('only a verified commit rollback closes the original operation and releases its slot', async () => {
  const destination = { environment: 'production', recordId: 'a00' + '0'.repeat(15), slot: 'NOM B' };
  const grant = { ...destination, userId: ctx.profile.id, orgId: fcosSalesforceEnvironment('production').orgId,
    salesforceUserId: '005' + '0'.repeat(15), permissionsVerified: true, audienceVerified: true, expiresAt: 60000 };
  const file = files[0];
  grant.proofHash = pilotPdfProof(grant, file.sha256);
  for (const [status, code, expected] of [[409, 'FILING_NO_WRITE_NEW_CONFIRMATION_REQUIRED', ['commit', 'cancel', 'release']],
    [500, 'RECONCILIATION_REQUIRED', ['commit', 'uncertain']]]) {
    let op;
    const steps = [];
    const service = createNominationFilingService({ now: () => 1, authorize: async () => grant,
      gateway: { verifyEnvironment: async () => {}, snapshot: async () => ({ fingerprint: 'snapshot' }),
        commit: async () => { steps.push('commit'); throw Object.assign(new Error(), { code: 'FCOS_FILING_ROLLED_BACK', status }); } },
      ledger: { completed: async () => [], create: async value => { op = value; }, read: async () => op,
        claim: async () => 'claimed', cancel: async () => { steps.push('cancel'); },
        failed: async () => { steps.push('release'); return { state: 'cancelled' }; },
        uncertain: async () => { steps.push('uncertain'); } } });
    const body = { destination, files: [file] };
    const auth = await service.confirm(ctx, { ...body, proposalHash: filingHash(await service.proposal(ctx, body)) });
    await assert.rejects(service.upload(ctx, { ...auth, destination, file }), { code });
    assert.deepEqual(steps, expected);
  }
});
