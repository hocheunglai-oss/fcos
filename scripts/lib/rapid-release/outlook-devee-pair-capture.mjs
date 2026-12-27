import { constants, closeSync, fstatSync, lstatSync, openSync, readFileSync } from 'node:fs';
import { isAbsolute } from 'node:path';
import { setTimeout as pauseFor } from 'node:timers/promises';
import { isDigest, requireCondition as check } from './contract.mjs';

export const pairCleanupReserveMs = 5 * 60_000;
const minimumPreparationMs = 3 * 60_000 + 15_000;
const maxCaptureWaitMs = 12 * 60_000;
const captureFields = ['pdfs', 'jwt', 'capture', 'operatorKey', 'pilotUserId', 'descriptor', 'active', 'lease'];
const metadataResult = 'outlook_devee_rollback_metadata.result';
const rehearsal = 'outlook_devee_rollback_rehearsal';
const captureWitness = rehearsal + '.witness';
const captureOperation = planHash => planHash + ':scenario:capture';

export function assertDeveePairCaptureAbsent(path) {
  check(isAbsolute(path ?? ''), 'DEVEE_PAIR_CAPTURE_INPUT_REQUIRED');
  check(!lstatSync(path, { throwIfNoEntry: false }), 'DEVEE_PAIR_STALE_CAPTURE_REQUEST');
}

export function readDeveePairCaptureRequest(path, waitingSince = 0) {
  check(isAbsolute(path ?? ''), 'DEVEE_PAIR_CAPTURE_INPUT_REQUIRED');
  let descriptor;
  try {
    descriptor = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error('DEVEE_PAIR_CAPTURE_INPUT_REQUIRED');
  }
  try {
    const stat = fstatSync(descriptor);
    check(stat.isFile() && stat.nlink === 1 && stat.uid === process.getuid() && (stat.mode & 0o7777) === 0o600
      && stat.size <= 16_384, 'DEVEE_PAIR_CAPTURE_INPUT_REQUIRED');
    check(stat.birthtimeMs >= waitingSince && stat.mtimeMs >= waitingSince, 'DEVEE_PAIR_STALE_CAPTURE_REQUEST');
    let input;
    try { input = JSON.parse(readFileSync(descriptor, 'utf8')); }
    catch { throw new Error('DEVEE_PAIR_CAPTURE_INPUT_REQUIRED'); }
    check(input && Object.keys(input).length === captureFields.length && captureFields.every(field => Object.hasOwn(input, field)),
      'DEVEE_PAIR_CAPTURE_INPUT_REQUIRED');
    return input;
  } finally {
    closeSync(descriptor);
  }
}

export function assertDeveePairEnrollmentWindow(deadline, prepareDeadline, now = Date.now()) {
  check(Math.min(deadline - pairCleanupReserveMs, prepareDeadline) - now >= minimumPreparationMs,
    'DEVEE_PAIR_ENROLLMENT_WINDOW_TOO_SHORT');
}

function metadataReceipts(chain, planHash) {
  return ['install', 'remove-validation'].map(kind => chain.find(({ payload }) =>
    payload.event === metadataResult && payload.data.operationId === planHash + ':' + kind
      && payload.data.outcome === 'verified'));
}

const startIndex = (chain, startHash) => chain.findIndex(({ payload }) =>
  payload.event === rehearsal + '.started' && payload.recordHash === startHash);
const admissionIndex = (chain, planHash) => chain.findIndex(({ payload }) => payload.event === rehearsal + '.intent'
  && ['enroll', 'jwt'].some(name => payload.data.operationId === planHash + ':scenario:' + name));

export function readDeveePairCaptureBinding({ chain, planHash, startHash }) {
  const matches = chain.filter(({ payload }) =>
    payload.event === captureWitness && payload.data.operationId === captureOperation(planHash));
  if (!matches.length) return null;
  const [row] = matches;
  const [install, removal] = metadataReceipts(chain, planHash);
  const proof = row.payload.data.proof;
  const startedIndex = startIndex(chain, startHash);
  const admittedIndex = admissionIndex(chain, planHash);
  check(matches.length === 1 && startedIndex >= 0 && chain.indexOf(install) > startedIndex
    && chain.indexOf(removal) > chain.indexOf(install) && chain.indexOf(row) > chain.indexOf(removal)
    && (admittedIndex < 0 || chain.indexOf(row) < admittedIndex)
    && proof?.startHash === startHash && proof.installHash === install.payload.recordHash
    && proof.removalValidationHash === removal.payload.recordHash && isDigest(proof.binding)
    && Number.isSafeInteger(proof.leaseDeadline) && Number.isSafeInteger(proof.filingDeadline)
    && proof.filingDeadline <= proof.leaseDeadline, 'DEVEE_PAIR_CAPTURE_BINDING_INVALID');
  return proof;
}

export async function bindDeveePairCapture({
  path, journal, planHash, startHash, timing, assertOwner, openCapture, progress,
  now = Date.now, pause = pauseFor,
}) {
  const ready = await journal.read();
  const [install, removal] = metadataReceipts(ready, planHash);
  const started = startIndex(ready, startHash);
  check(started >= 0 && isDigest(install?.payload.recordHash) && isDigest(removal?.payload.recordHash)
    && ready.indexOf(install) > started && ready.indexOf(removal) > ready.indexOf(install)
    && admissionIndex(ready, planHash) < 0 && !readDeveePairCaptureBinding({ chain: ready, planHash, startHash }),
  'DEVEE_PAIR_CAPTURE_PREPARATION_UNVERIFIED');

  const waitingSince = now();
  const captureUntil = Math.min(waitingSince + maxCaptureWaitMs, timing.prepareDeadline, timing.deadline);
  check(waitingSince < captureUntil, 'DEVEE_PAIR_CAPTURE_TIMEOUT');
  progress({ phase: 'rehearse', checkpoint: { state: 'waiting_for_capture', captureUntil, waitingSince },
    elapsedMs: waitingSince - timing.startedAt, prepareUntil: timing.prepareDeadline, deadline: timing.deadline });

  let nextOwnerCheck = waitingSince + 30_000;
  while (now() < captureUntil) {
    const input = readDeveePairCaptureRequest(path, waitingSince);
    if (input) {
      const capture = await openCapture(input);
      check(capture.openedAt >= waitingSince && capture.openedAt <= now(), 'DEVEE_PAIR_STALE_CAPTURE_REQUEST');
      check(isDigest(capture.binding) && Number.isSafeInteger(capture.deadline), 'DEVEE_PAIR_CAPTURE_BINDING_INVALID');
      const filingDeadline = Math.min(capture.deadline, timing.deadline);
      assertDeveePairEnrollmentWindow(filingDeadline, timing.prepareDeadline, now());
      await capture.inspect();
      await assertOwner();
      assertDeveePairEnrollmentWindow(filingDeadline, timing.prepareDeadline, now());
      const proof = { startHash, installHash: install.payload.recordHash, removalValidationHash: removal.payload.recordHash,
        binding: capture.binding, leaseDeadline: capture.deadline, filingDeadline };
      await journal.append(captureWitness, { operationId: captureOperation(planHash), proof },
        { expectedPreviousHash: ready.at(-1)?.payload.recordHash ?? null, idempotent: true });
      return { ...capture, filingDeadline };
    }
    if (now() >= nextOwnerCheck) {
      await assertOwner();
      nextOwnerCheck = now() + 30_000;
    }
    const remaining = Math.min(captureUntil, nextOwnerCheck) - now();
    if (remaining > 0) await pause(Math.min(1_000, remaining));
  }
  throw new Error('DEVEE_PAIR_CAPTURE_TIMEOUT');
}
