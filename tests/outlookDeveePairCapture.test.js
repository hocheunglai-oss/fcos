import test from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { assertDeveePairCaptureAbsent, assertDeveePairEnrollmentWindow, bindDeveePairCapture,
  readDeveePairCaptureBinding, readDeveePairCaptureRequest } from '../scripts/lib/rapid-release/outlook-devee-pair-capture.mjs';
import { pairHash } from '../scripts/lib/rapid-release/outlook-devee-pair.mjs';
import { advanceProtectedDeveeRollback } from '../scripts/lib/rapid-release/outlook-devee-rollback-owner.mjs';
import { runTimedDeveeRehearsal } from '../scripts/lib/rapid-release/outlook-devee-timed-rehearsal.mjs';

const startHash = 'a'.repeat(64);
const leaseBinding = 'b'.repeat(64);
const root = 'outlook_devee_rollback_rehearsal';
const metadataRoot = 'outlook_devee_rollback_metadata';
const row = (event, data, recordHash) => ({ payload: { event, data, recordHash } });
const start = row(root + '.started', {}, startHash);
const installed = row(metadataRoot + '.result', { operationId: pairHash + ':install', outcome: 'verified' }, 'c'.repeat(64));
const validated = row(metadataRoot + '.result', { operationId: pairHash + ':remove-validation', outcome: 'verified' }, 'd'.repeat(64));
const request = Object.fromEntries(['pdfs', 'jwt', 'capture', 'operatorKey', 'pilotUserId', 'descriptor', 'active', 'lease']
  .map(field => [field, 'synthetic']));

function setup(t, chain = [start, installed, validated]) {
  const temporary = mkdtempSync(join(tmpdir(), 'fcos-devee-capture-test-'));
  t.after(() => rmSync(temporary, { recursive: true }));
  const path = join(temporary, 'request.json');
  const published = () => writeFileSync(path, JSON.stringify(request), { mode: 0o600, flag: 'wx' });
  let time = Date.now() - 20 * 60_000;
  const startedAt = time;
  const now = () => time;
  const pause = async ms => { time += ms; };
  const journal = {
    async read() { return [...chain]; },
    async append(event, data, { expectedPreviousHash }) {
      assert.equal(expectedPreviousHash, chain.at(-1).payload.recordHash);
      const appended = row(event, data, 'e'.repeat(64));
      chain.push(appended);
      return appended;
    },
  };
  const timing = { startedAt, prepareDeadline: startedAt + 20 * 60_000, deadline: startedAt + 60 * 60_000 };
  const options = { path, journal, planHash: pairHash, startHash, timing, now, pause };
  return { options, chain, path, published, now, pause };
}

test('fresh enrollment requires 8m15s on the effective lease and 3m15s of preparation time', () => {
  const now = 100;
  assert.throws(() => assertDeveePairEnrollmentWindow(now + 453_000, Infinity, now), /ENROLLMENT_WINDOW_TOO_SHORT/);
  assert.throws(() => assertDeveePairEnrollmentWindow(now + 494_999, Infinity, now), /ENROLLMENT_WINDOW_TOO_SHORT/);
  assert.doesNotThrow(() => assertDeveePairEnrollmentWindow(now + 495_000, now + 195_000, now));
  assert.throws(() => assertDeveePairEnrollmentWindow(now + 495_000, now + 194_999, now), /ENROLLMENT_WINDOW_TOO_SHORT/);
});

test('opens capture only after both metadata checkpoints, then records the exact binding', async t => {
  const calls = [];
  const { options, chain, path, published, now } = setup(t, [start, installed]);
  const actions = {
    assertOwner: async () => calls.push('owner'),
    progress(event) {
      assert.equal(event.checkpoint.state, 'waiting_for_capture');
      assert.equal(event.checkpoint.captureUntil, now() + 12 * 60_000);
      calls.push('waiting');
      published();
    },
    async openCapture(input) {
      assert.deepEqual(input, request);
      calls.push('connect');
      return { binding:leaseBinding, openedAt:now(), deadline:now() + 550_000,
        async inspect() { calls.push('inspect'); } };
    },
  };
  assert.doesNotThrow(() => assertDeveePairCaptureAbsent(path));
  await assert.rejects(bindDeveePairCapture({ ...options, ...actions }), /CAPTURE_PREPARATION_UNVERIFIED/);
  assert.deepEqual(calls, []);
  chain.push(validated);
  const bound = await bindDeveePairCapture({ ...options, ...actions });
  assert.deepEqual(calls, ['waiting', 'connect', 'inspect', 'owner']);
  assert.deepEqual(readDeveePairCaptureBinding({ chain, planHash:pairHash, startHash }), {
    startHash, installHash:installed.payload.recordHash, removalValidationHash:validated.payload.recordHash,
    binding:leaseBinding, leaseDeadline:bound.deadline, filingDeadline:bound.filingDeadline,
  });
  assert.throws(() => readDeveePairCaptureBinding({ chain, planHash:pairHash, startHash:'f'.repeat(64) }), /BINDING_INVALID/);
  assert.throws(() => readDeveePairCaptureBinding({ chain:[start, installed, chain.at(-1), validated],
    planHash:pairHash, startHash }), /BINDING_INVALID/);
});

test('requires a fresh private request and the exact newly active lease', async t => {
  const { options, path, published, now, chain } = setup(t);
  published();
  assert.throws(() => assertDeveePairCaptureAbsent(path), /STALE_CAPTURE_REQUEST/);
  chmodSync(path, 0o640);
  assert.throws(() => readDeveePairCaptureRequest(path), /CAPTURE_INPUT_REQUIRED/);
  chmodSync(path, 0o600);
  assert.throws(() => readDeveePairCaptureRequest(path, Date.now() + 1000), /STALE_CAPTURE_REQUEST/);
  await assert.rejects(bindDeveePairCapture({ ...options, progress() {}, async assertOwner() {},
    async openCapture() { return { openedAt:now()-1, deadline:now()+540_000 }; } }), /STALE_CAPTURE_REQUEST/);
  assert.equal(chain.length, 3);
});

test('capture timeout, rejected observation and a shortened clock enter the same cleanup without enrolling', async t => {
  const scenarios = [
    { code:'DEVEE_PAIR_CAPTURE_TIMEOUT', metadataMs:153_127, waitMs:720_000, request:false },
    { code:'DEVEE_PAIR_CAPTURE_TIMEOUT', metadataMs:600_000, waitMs:600_000, request:false },
    { code:'DEVEE_PAIR_CURRENT_MAILBOX_REQUIRED', metadataMs:153_127, request:true, hostMs:550_000, inspectRefused:true },
    { code:'DEVEE_PAIR_ENROLLMENT_WINDOW_TOO_SHORT', metadataMs:153_127, request:true, hostMs:453_000 },
    { code:'DEVEE_PAIR_ENROLLMENT_WINDOW_TOO_SHORT', metadataMs:153_127, request:true, hostMs:495_000, inspectMs:1 },
    { code:'DEVEE_PAIR_ENROLLMENT_WINDOW_TOO_SHORT', metadataMs:153_127, request:true, hostMs:550_000, totalMs:600_000 },
    { code:'DEVEE_PAIR_ENROLLMENT_WINDOW_TOO_SHORT', metadataMs:1_005_001, request:true, hostMs:550_000 },
  ];
  for (const scenario of scenarios) {
    const { options, chain, path, now, pause, published } = setup(t);
    const modes = [], events = [];
    let heartbeats = 0;
    const result = await runTimedDeveeRehearsal({ now, pause, preflight:async () => {}, progress:e => events.push(e),
      ...(scenario.totalMs && { deadlineMs:scenario.totalMs, prepareMs:500_000 }),
      advance: async (mode, timing, diagnostics) => {
        modes.push(mode);
        if (mode === 'cleanup') return { state:'complete', cleanupVerified:true, liveJwtVerified:false };
        diagnostics.setStage('capture-handoff');
        await pause(scenario.metadataMs);
        await bindDeveePairCapture({ ...options, timing,
          progress: event => {
            events.push(event);
            if (scenario.request) published();
          },
          assertOwner: async () => { heartbeats++; },
          openCapture: async () => ({
            binding:leaseBinding, openedAt:now(), deadline:now()+scenario.hostMs,
            async inspect() {
              if (scenario.inspectRefused) throw new Error(scenario.code);
              await pause(scenario.inspectMs ?? 0);
            },
          }),
        });
        assert.fail('enrollment must not be reached');
      },
    });
    assert.deepEqual(modes, ['rehearse', 'cleanup']);
    assert.deepEqual(result.failures.rehearse, { stage:'capture-handoff', code:scenario.code });
    assert.equal(result.status, 'cases_unverified');
    assert.equal(result.cleanupVerified, true);
    assert.equal(chain.length, 3);
    assert.equal(JSON.stringify(events).includes(path), false);
    if (!scenario.request) {
      assert.equal(result.elapsedMs, scenario.metadataMs + scenario.waitMs);
      assert.ok(heartbeats > 0);
    }
  }
});

test('cleanup with a saved assertion intent reads its original operation and never resends', async () => {
  const operation = pairHash + ':scenario:';
  const intent = name => row(root + '.intent', { operationId:operation + name }, 'f'.repeat(64));
  const enrollment = { status:'complete' };
  const jwtIntent = intent('jwt');
  const chain = [installed, intent('enroll'), row(root + '.result', {
    operationId:operation + 'enroll', result:enrollment,
  }), jwtIntent];
  const calls = [];
  const result = await advanceProtectedDeveeRollback({
    mode:'cleanup',
    owner:{ pr578:true, scopeHash:pairHash, journal:{ async read() { return chain; } },
      async assertOwner() {}, async assertFilingOff() {} },
    hosted() { assert.fail('JWT assertion replay'); },
    hostedRead({ enrollment: recovered, operationDigest }) {
      assert.equal(recovered, enrollment);
      assert.equal(operationDigest, jwtIntent.payload.recordHash);
      calls.push('status');
      throw new Error('original host still processing');
    },
    fixtures:{
      readJwtOutcome(recovered, options) {
        assert.equal(recovered, enrollment);
        assert.deepEqual(options, { submitted:undefined, inRecovery:true, cleanupOnly:true });
        calls.push('native-readback');
        return { terminal:false };
      },
    },
  });
  assert.deepEqual(result, { state:'reconcile_jwt' });
  assert.deepEqual(calls, ['status', 'native-readback']);
});
