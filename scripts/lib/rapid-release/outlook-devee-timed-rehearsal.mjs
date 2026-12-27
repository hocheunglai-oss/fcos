import { githubRequestDiagnostic } from './github-request-diagnostic.mjs';

import { readHostedDeveeDiagnostic } from './outlook-devee-hosted-diagnostic.mjs';

const diagnosticStages = new Set([
  'advance', 'owner-admission', 'resume-journal-read', 'preservation-check', 'metadata-install',
  'removal-validation', 'capture-handoff', 'fixture-enrollment', 'fixture-verify', 'filing-recovery-read',
  'filing-intent-read', 'filing-owner-check', 'filing-deadline-check', 'filing-intent-append',
  'filing-submit', 'filing-witness-append', 'filing-original-readback', 'cleanup',
]);
const diagnosticCodes = new Set([
  'GITHUB_REQUEST_REFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EAI_AGAIN', 'ABORT_ERR',
  'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'TimeoutError', 'AbortError',
  'DEVEE_ROLLBACK_OWNER_CHANGED', 'DEVEE_ROLLBACK_HANDOVER_SCOPE_MISMATCH',
  'DEVEE_ROLLBACK_REHEARSAL_WINDOW_CLOSED', 'DEVEE_ROLLBACK_EXACT_ENROLLMENT_REQUIRED',
  'DEVEE_ROLLBACK_DIRTY_FIXTURE_PREIMAGE', 'DEVEE_ROLLBACK_DIRTY_ACCESS_PREIMAGE',
  'DEVEE_ROLLBACK_CLI_REFUSED', 'DEVEE_ROLLBACK_BROAD_OBJECT_ACCESS', 'DEVEE_ROLLBACK_PROFILE_ACCESS_UNKNOWN',
  'DEVEE_ROLLBACK_PILOT_PROFILE_MISMATCH', 'DEVEE_ROLLBACK_EXACT_PERMISSION_SETS_REQUIRED',
  'DEVEE_ROLLBACK_FRESH_POSTIMAGE_MISMATCH', 'DEVEE_FIXTURE_PLAN_INVALID', 'DEVEE_FIXTURE_INVENTORY_INVALID',
  'DEVEE_FIXTURE_ROW_MISMATCH', 'DEVEE_FIXTURE_PERSISTED_ROW_MISSING', 'DEVEE_FIXTURE_GRANT_EXPIRED',
  'DEVEE_PAIR_CAPTURE_TIMEOUT', 'DEVEE_PAIR_CAPTURE_INPUT_REQUIRED', 'DEVEE_PAIR_STALE_CAPTURE_REQUEST',
  'DEVEE_PAIR_CAPTURE_PREPARATION_UNVERIFIED', 'DEVEE_PAIR_CAPTURE_BINDING_INVALID',
  'DEVEE_PAIR_ENROLLMENT_WINDOW_TOO_SHORT', 'DEVEE_PAIR_HOST_REFUSED', 'DEVEE_PAIR_CAPTURE_REFUSED',
  'DEVEE_PAIR_HOST_UNVERIFIED', 'DEVEE_PAIR_CURRENT_MAILBOX_REQUIRED', 'DEVEE_PAIR_IDENTITY_UNVERIFIED',
  'DEVEE_PAIR_LOCK_DRIFT', 'DEVEE_PAIR_HOST_DRIFT', 'DEVEE_PAIR_WINDOW_CLOSED',
  'DEVEE_HOSTED_OUTCOME_UNKNOWN', 'DEVEE_HOSTED_LEASE_UNVERIFIED', 'DEVEE_HOSTED_REQUEST_INVALID',
  'DEVEE_HOSTED_RESPONSE_UNVERIFIED', 'DEVEE_TIMED_REHEARSAL_INVALID_CHECKPOINT', 'JOURNAL_ADVANCED', 'JOURNAL_WRITE_UNCERTAIN',
  'JOURNAL_FORK_OR_GAP', 'JOURNAL_ACTOR_MISMATCH', 'GITHUB_PAGINATION_INCOMPLETE',
]);

// Timing controls apply between calls. The protected owner must independently
// enforce the preparation deadline before each new submission within a call.
const MAX_PREPARE_MS = 20 * 60_000;
const MAX_TOTAL_MS = 60 * 60_000;
const POLLABLE = new Set(['pending', 'reconcile_enrollment', 'reconcile_jwt', 'reconcile_fixture_cleanup']);

export async function runTimedDeveeRehearsal({
  advance, preflight, now = Date.now, pause = ms => new Promise(resolve => setTimeout(resolve, ms)),
  progress = () => {}, initialMode = 'rehearse', originalStartedAt, prepareMs = MAX_PREPARE_MS, deadlineMs = MAX_TOTAL_MS, pollMs = 5_000,
}) {
  if (typeof advance !== 'function' || typeof preflight !== 'function' || typeof now !== 'function'
    || typeof pause !== 'function' || typeof progress !== 'function' || !['rehearse', 'cleanup'].includes(initialMode)
    || !Number.isFinite(prepareMs) || prepareMs <= 0 || prepareMs > MAX_PREPARE_MS
    || !Number.isFinite(deadlineMs) || deadlineMs <= 0 || deadlineMs > MAX_TOTAL_MS
    || prepareMs > deadlineMs || !Number.isFinite(pollMs) || pollMs <= 0) {
    throw new Error('DEVEE_TIMED_REHEARSAL_INVALID_OPTIONS');
  }
  const observedStart = now();
  const start = originalStartedAt ?? observedStart;
  if (!Number.isFinite(start) || !Number.isFinite(observedStart) || start > observedStart) throw new Error('DEVEE_TIMED_REHEARSAL_INVALID_CLOCK');
  const prepareUntil = start + prepareMs;
  const originalDeadline = start + deadlineMs;
  const deadline = initialMode === 'cleanup' ? Math.max(originalDeadline, observedStart + deadlineMs) : originalDeadline;
  let checkpoint = null;
  let mode = 'preflight';
  let cause = null;
  const failures = {};
  let stage = 'advance';
  const setStage = next => { stage = diagnosticStages.has(next) ? next : 'advance'; };
  const recordFailure = error => {
    const code = [error?.code, error?.cause?.code, error?.name, error?.message].find(value => diagnosticCodes.has(value));
    const github = githubRequestDiagnostic(error);
    const hosted = readHostedDeveeDiagnostic(error?.diagnostic);
    failures[mode] ??= { stage, code: code ?? 'DEVEE_OPERATION_FAILED', ...(github && { github }), ...(hosted && { hosted }) };
    emit({ phase: mode, failure: failures[mode] });
  };
  const emit = event => progress({ ...event, elapsedMs: Math.max(0, now() - start), prepareUntil, deadline });
  const result = (status, extra = {}) => ({ status, checkpoint, cause, elapsedMs: Math.max(0, now() - start),
    liveJwtVerified: checkpoint?.liveJwtVerified === true, cleanupVerified: checkpoint?.cleanupVerified === true,
    withinDeadline: now() <= originalDeadline, ...(Object.keys(failures).length && { failures }), ...extra });
  try {
    emit({ phase: mode });
    await preflight({ startedAt: start, prepareDeadline: prepareUntil, deadline });
  } catch (error) {
    return result('preflight_failed', { reason: 'preflight_error' });
  }
  mode = initialMode === 'rehearse' && now() < prepareUntil && now() < deadline ? 'rehearse' : 'cleanup';
  while (true) {
    if (mode === 'rehearse' && now() >= prepareUntil) {
      cause = 'preparation_deadline';
      mode = 'cleanup';
    }
    if (now() >= deadline) return result('cleanup_unverified', { reason: 'overall_deadline', mode });
    try {
      emit({ phase: mode, checkpoint });
      setStage(mode === 'cleanup' ? 'cleanup' : 'advance');
      checkpoint = await advance(mode, { startedAt: start, prepareDeadline: prepareUntil, deadline },
        { setStage, recordFailure });
      if (!checkpoint || typeof checkpoint.state !== 'string') throw new Error('DEVEE_TIMED_REHEARSAL_INVALID_CHECKPOINT');
      emit({ phase: mode, checkpoint });
    } catch (error) {
      recordFailure(error);
      cause = cause ?? 'advance_error';
      if (mode === 'cleanup') return result('cleanup_unverified', { reason: 'cleanup_error', mode });
      mode = 'cleanup';
      // The last successful checkpoint is retained; the owner must reconcile the original intent.
      continue;
    }
    if (checkpoint.state === 'complete') {
      if (checkpoint.cleanupVerified !== true) return result('cleanup_unverified', { reason: 'missing_cleanup_proof', mode });
      return result(checkpoint.liveJwtVerified === true
        ? (now() <= originalDeadline ? 'passed' : 'passed_after_deadline') : 'cases_unverified', { mode });
    }
    if (checkpoint.state === 'cleanup_recovery_required' || checkpoint.state === 'reconcile_original'
      || checkpoint.state === 'reconcile_install_before_cleanup') {
      return result('cleanup_unverified', { reason: 'manual_reconciliation_required', mode });
    }
    if (!POLLABLE.has(checkpoint.state) || (checkpoint.state === 'pending' && !checkpoint.jobId)) {
      if (mode === 'cleanup') return result('cleanup_unverified', { reason: 'unknown_checkpoint', mode });
      cause = 'unknown_checkpoint';
      mode = 'cleanup';
      continue;
    }
    const remaining = (mode === 'rehearse' ? Math.min(prepareUntil, deadline) : deadline) - now();
    if (remaining > 0) {
      try { await pause(Math.min(pollMs, remaining)); }
      catch (error) {
        cause = cause ?? 'pause_error';
        if (mode === 'cleanup') return result('cleanup_unverified', { reason: 'pause_error', mode });
        mode = 'cleanup';
      }
    }
  }
}
