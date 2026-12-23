import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runTimedDeveeRehearsal } from '../scripts/lib/rapid-release/outlook-devee-timed-rehearsal.mjs';

function clock() {
  let time = 0;
  return { now: () => time, pause: async ms => { time += ms; } };
}

test('polls native job and reports separately verified cases and cleanup', async () => {
  const c = clock(); const calls = []; const events = [];
  const result = await runTimedDeveeRehearsal({ ...c, preflight: async () => {}, progress: e => events.push(e),
    advance: async (mode, limits) => {
      calls.push([mode, limits]);
      return calls.length === 1 ? { state: 'pending', jobId: 'job-1' }
        : { state: 'complete', liveJwtVerified: true, cleanupVerified: true };
    }, pollMs: 10 });
  assert.equal(result.status, 'passed');
  assert.equal(result.elapsedMs, 10);
  assert.equal(calls.length, 2);
  assert.deepEqual(calls[0][1], { startedAt: 0, prepareDeadline: 1200000, deadline: 3600000 });
  assert.ok(events.some(e => e.checkpoint?.jobId === 'job-1'));
});

test('preparation expiry only advances cleanup and does not infer JWT success', async () => {
  const c = clock(); const modes = [];
  const result = await runTimedDeveeRehearsal({ ...c, preflight: async () => {}, prepareMs: 10, deadlineMs: 50, pollMs: 10,
    advance: async mode => { modes.push(mode); return mode === 'rehearse' ? { state: 'pending', jobId: 'job' }
      : { state: 'complete', cleanupVerified: true, liveJwtVerified: false }; } });
  assert.deepEqual(modes, ['rehearse', 'cleanup']);
  assert.equal(result.status, 'cases_unverified');
  assert.equal(result.cause, 'preparation_deadline');
});

test('exception after submission enters cleanup and never claims cleanup without proof', async () => {
  const c = clock(); const modes = [];
  const result = await runTimedDeveeRehearsal({ ...c, preflight: async () => {}, advance: async mode => {
    modes.push(mode); if (mode === 'rehearse') throw Error('lost acknowledgement');
    return { state: 'reconcile_original', operationId: 'exact-operation' };
  } });
  assert.deepEqual(modes, ['rehearse', 'cleanup']);
  assert.equal(result.status, 'cleanup_unverified');
  assert.equal(result.checkpoint.operationId, 'exact-operation');
});

test('overall deadline returns last exact pending cleanup checkpoint', async () => {
  const c = clock();
  const result = await runTimedDeveeRehearsal({ ...c, preflight: async () => {}, prepareMs: 10, deadlineMs: 30, pollMs: 10,
    advance: async mode => mode === 'rehearse' ? { state: 'reconcile_jwt' }
      : { state: 'pending', jobId: 'cleanup-job' } });
  assert.equal(result.status, 'cleanup_unverified');
  assert.equal(result.reason, 'overall_deadline');
  assert.equal(result.checkpoint.jobId, 'cleanup-job');
});

test('failed preflight performs no owner operation', async () => {
  let called = false;
  const result = await runTimedDeveeRehearsal({ preflight: async () => { throw Error('bad artifact'); },
    advance: async () => { called = true; } });
  assert.equal(result.status, 'preflight_failed'); assert.equal(called, false);
});
