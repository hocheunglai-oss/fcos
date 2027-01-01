import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { readRollbackPilotAccess, runRollbackPilotAccess } from './outlook-devee-rollback-native-access.mjs';

const refused = 'NOM_B_DEVEE_PILOT_WINDOW_UNRESOLVED';
const event = 'outlook_nom_b_devee_pilot_access';
const closed = state => !state.active && state.assignments.length === 0
  && state.licenses.length === 0 && state.sessions.length === 0;

export async function withNomBDeveePilotAccess({ owner, journal, native, config, scope, beforeEnroll, rehearse, recover,
  now = Date.now, diagnose = () => {} }) {
  const { runId, reviewDigest, controllerReceipt } = scope;
  check(config.mode === 'revision-rollback-only' && typeof owner?.verifyPilotWindowClosed === 'function'
    && typeof owner.assertExclusive === 'function' && typeof beforeEnroll === 'function' && typeof recover === 'function' && Number.isSafeInteger(runId) && runId > 0
    && Number.isSafeInteger(controllerReceipt) && controllerReceipt > 0 && isDigest(reviewDigest), refused);
  const expiresAt = Date.parse(config.expiresAt);
  check(Number.isFinite(expiresAt), refused);
  const binding = { runId, reviewDigest, controllerReceipt, configDigest: digest(config) };
  const operation = phase => digest({ ...binding, phase });
  const owns = (phase, operationId) => owner.assertExclusive({ ...binding, phase, operationId });
  const current = () => readRollbackPilotAccess(native, config, now());
  const open = state => state.active && state.assignments.length === 1 && state.licenses.length === 1
    && state.sessions.length === 0 && state.assignments[0].permissionSetId === config.sets[0].id
    && state.assignments[0].expiresAt === config.expiresAt;
  const phaseRows = (chain, phase) => {
    const operationId = operation(phase);
    const rows = chain.filter(({ payload }) => payload.data.operationId === operationId);
    check(rows.length <= 2 && rows.every(({ payload }, index) =>
      payload.event === event + (index ? '.result' : '.intent')
      && payload.data.configDigest === binding.configDigest && payload.data.runId === runId
      && payload.data.reviewDigest === reviewDigest && payload.data.controllerReceipt === controllerReceipt
      && payload.data.phase === phase && isDigest(payload.data.stateDigest)), refused);
    return rows;
  };

  async function transition(phase, expected, accepts) {
    const operationId = operation(phase);
    await owns(phase + '-readback', operationId);
    let chain = await journal.read();
    const rows = phaseRows(chain, phase);
    if (rows.length === 2) return rows[1].payload.data;
    if (rows.length === 0) {
      check(expected && digest(await current()) === expected, refused);
      if (phase === 'enroll') check(now() < expiresAt && expiresAt - now() <= 600_000, refused);
      await owns(phase + '-submit', operationId);
      await journal.append(event + '.intent', { ...binding, phase, operationId, stateDigest: expected },
        { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null });
      await owns(phase + '-submit', operationId);
      const before = await current();
      check(digest(before) === expected, refused);
      try { await runRollbackPilotAccess({ phase, native, config, expected: before, now, diagnose }); }
      catch { /* Only the original exact native transition is eligible for readback. */ }
    } else if (expected) check(rows[0].payload.data.stateDigest === expected, refused);

    await owns(phase + '-readback', operationId);
    const observed = await current();
    diagnose({ phase: 'access-' + phase + '-protected-readback', status: accepts(observed) ? 'matched' : 'unresolved' });
    check(accepts(observed), refused);
    const result = { ...binding, phase, operationId, stateDigest: digest(observed) };
    chain = await journal.read();
    const checked = phaseRows(chain, phase);
    check(checked.length >= 1, refused);
    if (checked.length === 2) check(digest(checked[1].payload.data) === digest(result), refused);
    else await journal.append(event + '.result', result, { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null });
    return result;
  }

  const original = await journal.read();
  const originalEnrollment = phaseRows(original, 'enroll');
  const originalRevocation = phaseRows(original, 'revoke');
  if (originalRevocation.length) {
    check(originalEnrollment.length === 2, refused);
    const originalOpen = originalEnrollment[1].payload.data.stateDigest;
    check(await owner.verifyPilotWindowClosed(binding) === true, refused);
    const restoration = await transition('revoke', originalOpen, closed);
    const after = await current();
    check(closed(after) && digest(after) === restoration.stateDigest, refused);
    const result = await recover({ accessDeadline: config.expiresAt });
    return { state: 'devee_pilot_access_restored', resumed: true, restoration, result };
  }

  let preimage;
  if (!originalEnrollment.length) {
    await owns('enroll-preimage', operation('enroll'));
    const before = await current();
    check(closed(before), refused);
    await beforeEnroll();
    preimage = digest(before);
  }
  const enrollment = await transition('enroll', preimage, open);

  let result;
  let failure;
  try {
    // A resumed enrollment is readback and cleanup only. It never reruns a
    // potentially claimed Outlook or Salesforce effect.
    const operation = originalEnrollment.length === 0 ? rehearse : recover;
    result = await operation({ accessDeadline: config.expiresAt, enrollment });
  } catch (error) { failure = error; }
  check(await owner.verifyPilotWindowClosed(binding) === true, refused);
  const restoration = await transition('revoke', enrollment.stateDigest, closed);
  const after = await current();
  check(closed(after) && digest(after) === restoration.stateDigest, refused);
  if (failure) throw failure;
  return { state: 'devee_pilot_access_restored', resumed: originalEnrollment.length !== 0, result, restoration };
}
