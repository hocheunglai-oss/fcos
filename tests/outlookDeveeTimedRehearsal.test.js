import { test } from 'node:test';
import assert from 'node:assert/strict';
import { GitHubRequestRefused } from '../scripts/lib/rapid-release/github-request-diagnostic.mjs';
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


test('retains the exact safe filing failure through verified cleanup without another advance', async () => {
  const modes = [];
  const progress = [];
  const result = await runTimedDeveeRehearsal({
    ...clock(), preflight: async () => {}, progress: event => progress.push(event),
    advance: async (mode, timing, diagnostics) => {
      modes.push(mode);
      if (mode === 'cleanup') return { state: 'complete', cleanupVerified: true, liveJwtVerified: false };
      diagnostics.setStage('filing-intent-append');
      const error = new GitHubRequestRefused({
        path: '/repos/owner/repo/deployments?private=omitted', repository: 'owner/repo', method: 'POST',
        response: { status: 503, headers: new Headers({ 'x-github-request-id': 'F123:ABCD:0000:0000:CDEF' }) },
      });
      error.cause = new Error('EXAMPLE_PRIVATE_VALUE');
      throw error;
    },
  });
  assert.deepEqual(modes, ['rehearse', 'cleanup']);
  assert.equal(result.status, 'cases_unverified');
  assert.equal(result.cleanupVerified, true);
  assert.deepEqual(result.failures.rehearse, {
    stage: 'filing-intent-append', code: 'GITHUB_REQUEST_REFUSED',
    github: { route: 'deployment-journal', method: 'POST', status: 503, requestId: 'F123:ABCD:0000:0000:CDEF' },
  });
  assert.deepEqual(progress.find(event => event.failure).failure, result.failures.rehearse);
  assert.doesNotMatch(JSON.stringify({ result, progress }), /EXAMPLE_PRIVATE_VALUE|private=omitted/);
});

test('unknown errors and stage labels are reduced to fixed diagnostic values', async () => {
  const result = await runTimedDeveeRehearsal({
    ...clock(), preflight: async () => {},
    advance: async (mode, timing, diagnostics) => {
      diagnostics.setStage('PRIVATE_PATH_OR_PAYLOAD');
      throw new Error('PRIVATE_MESSAGE_WITHOUT_SPACES');
    },
  });
  const sanitized = { stage: 'advance', code: 'DEVEE_OPERATION_FAILED' };
  assert.deepEqual(result.failures, { rehearse: sanitized, cleanup: sanitized });
  assert.equal(result.cleanupVerified, false);
});
