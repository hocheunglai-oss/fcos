import test from 'node:test';
import assert from 'node:assert/strict';
import { mirrorCredentialStatus } from '../scripts/salesforce-release-preflight.mjs';

const phase = 'fcos-salesforce-sandbox-release';
const timestamp = '2026-12-25T00:00:00Z';
const expiry = '2026-12-25T08:00:00Z';
const secret = 'FCOS_RAPID_SALESFORCE_MIRROR_TOKEN';
const context = {
  receipt: { verified: true, actor: 'hocheunglai-oss', repository: 'hocheunglai-oss/fcos',
    sharedRepository: 'ivanyk20/fcbhk', environmentId: 1, environment: phase,
    name: secret, updatedAt: timestamp, expiresAt: expiry },
  slot: { name: secret, updated_at: timestamp }, environment: phase, environmentId: 1,
  minimumRunwayMs: 30 * 60_000,
};
test('mirror preflight distinguishes valid, short, and exhausted runway', () => {
  assert.equal(mirrorCredentialStatus({ ...context, now: Date.parse('2026-12-25T06:30:00Z') }).status, 'verified');
  assert.equal(mirrorCredentialStatus({ ...context, now: Date.parse('2026-12-25T07:45:00Z') }).status, 'short_runway');
  assert.equal(mirrorCredentialStatus({ ...context, now: Date.parse(expiry) }).status, 'expired');
});
test('mirror preflight requires matching environment and latest native secret update', () => {
  const now = Date.parse('2026-12-25T06:30:00Z');
  assert.deepEqual(mirrorCredentialStatus({ ...context, now, receipt: null }), { status: 'receipt_missing' });
  assert.deepEqual(mirrorCredentialStatus({ ...context, now, environmentId: 2 }), { status: 'receipt_mismatch' });
  assert.deepEqual(mirrorCredentialStatus({ ...context, now, slot: { ...context.slot, updated_at: expiry } }),
    { status: 'receipt_mismatch' });
});
