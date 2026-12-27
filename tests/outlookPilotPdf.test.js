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
for (const [i, file] of files.entries()) test('one reviewed PDF per pilot nomination ' + file.id, async () => {
  const destination = { environment: 'production', recordId: 'a00' + '0'.repeat(14) + i, slot: 'NOM B' };
  const grant = { ...destination, userId: ctx.profile.id, orgId: fcosSalesforceEnvironment('production').orgId,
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
