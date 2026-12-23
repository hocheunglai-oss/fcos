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
  const emit = event => progress({ ...event, elapsedMs: Math.max(0, now() - start), prepareUntil, deadline });
  const result = (status, extra = {}) => ({ status, checkpoint, cause, elapsedMs: Math.max(0, now() - start),
    liveJwtVerified: checkpoint?.liveJwtVerified === true, cleanupVerified: checkpoint?.cleanupVerified === true,
    withinDeadline: now() <= originalDeadline, ...extra });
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
      checkpoint = await advance(mode, { startedAt: start, prepareDeadline: prepareUntil, deadline });
      if (!checkpoint || typeof checkpoint.state !== 'string') throw new Error('DEVEE_TIMED_REHEARSAL_INVALID_CHECKPOINT');
      emit({ phase: mode, checkpoint });
    } catch (error) {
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
