import { digest, isDigest, requireCondition as check } from './contract.mjs';

const prefix = 'outlook_nom_b_rollback_actor_access';
const actorId = /^005[A-Za-z0-9]{15}$/u;
const permissionId = /^0PS[A-Za-z0-9]{15}$/u;
const assignmentId = /^0Pa[A-Za-z0-9]{15}$/u;
const installedReceipt = 8975974812;
const steps = ['remove-committing', 'grant-rollback', 'revoke-rollback', 'restore-committing'];
const validTime = value => typeof value === 'string' && Number.isFinite(Date.parse(value))
  && new Date(value).toISOString() === value;

// The protected owner locks one exact rehearsal and checks the native review.
// The provider reads the bound actor's actual assignments and effective Apex access.
export async function withNomBRollbackActorAccess({
  owner, journal, provider, plan, identity, rehearse, reconcileExpired, replayClosed, now = Date.now,
}) {
  check(actorId.test(plan?.actor ?? '') && permissionId.test(plan.committingPermission)
    && permissionId.test(plan.rollbackPermission) && plan.committingPermission !== plan.rollbackPermission
    && assignmentId.test(plan.originalAssignment ?? '') && plan.originalExpiration === null
    && validTime(plan.expiresAt) && plan.installedReceipt === installedReceipt
    && identity?.actor === plan.actor && Number.isSafeInteger(identity.runId) && identity.runId > 0
    && isDigest(identity.reviewDigest) && typeof rehearse === 'function' && typeof reconcileExpired === 'function'
    && typeof replayClosed === 'function',
  'NOM_B_ROLLBACK_ACCESS_PLAN_INVALID');
  const { actor, committingPermission, rollbackPermission, expiresAt } = plan;
  const binding = { runId: identity.runId, reviewDigest: identity.reviewDigest, accessPlanDigest: digest(plan) };
  const op = step => digest({ ...binding, step });
  const scoped = phase => ({ ...identity, phase, accessPlanDigest: binding.accessPlanDigest });
  const own = phase => owner.assertRollbackAccessTransition(scoped(phase));
  await own('access-preflight');
  const rows = async () => {
    const chain = await journal.read();
    const access = chain.filter(row => row.payload.event.startsWith(prefix + '.'));
    const expected = steps.flatMap(step => ['intent', 'result'].map(kind => ({ step, kind })));
    check(access.length <= expected.length && access.every(({ payload }, index) => {
      const { step, kind } = expected[index];
      return payload.event === prefix + '.' + kind && payload.data.operationId === op(step)
        && payload.data.step === step && payload.data.runId === binding.runId
        && payload.data.reviewDigest === binding.reviewDigest && payload.data.accessPlanDigest === binding.accessPlanDigest
        && (kind === 'intent' || ['changed', 'unused'].includes(payload.data.outcome));
    }), 'NOM_B_ROLLBACK_ACCESS_JOURNAL_CHANGED');
    return { chain, access };
  };
  async function read(requireClosed = true) {
    await own('read-access');
    const snapshot = await provider.readAccess({ actor, committingPermission, rollbackPermission });
    check(snapshot?.actor === actor && snapshot.actorActive === true && snapshot.installedReceipt === installedReceipt
      && snapshot.rollbackOnlyClassVerified === true && snapshot.noBroadAccountAccess === true
      && (!requireClosed || (snapshot.scopeClosed === true && snapshot.sessionClosed === true))
      && Array.isArray(snapshot.assignments) && snapshot.assignments.length <= 1,
    'NOM_B_ROLLBACK_ACCESS_PREIMAGE_CHANGED');
    const [assignment] = snapshot.assignments;
    if (assignment) {
      check(assignment.actor === actor && assignmentId.test(assignment.id)
        && [committingPermission, rollbackPermission].includes(assignment.permission)
        && typeof assignment.active === 'boolean', 'NOM_B_ROLLBACK_ACCESS_PREIMAGE_CHANGED');
    }
    const role = !assignment ? 'none' : assignment.permission === committingPermission ? 'committing' : 'rollback';
    check(snapshot.committingClassAccess === (role === 'committing' && assignment.active)
      && snapshot.rollbackClassAccess === (role === 'rollback' && assignment.active)
      && (role !== 'committing' || (assignment.active && assignment.expiration === plan.originalExpiration))
      && (role !== 'rollback' || assignment.expiration === expiresAt),
    'NOM_B_ROLLBACK_ACCESS_EFFECTIVE_GRANTS_CHANGED');
    return { role, assignment };
  }
  const journalData = (step, extra = {}) => ({ ...binding, step, operationId: op(step), ...extra });
  const append = (chain, kind, data) => journal.append(prefix + '.' + kind, data,
    { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null });

  async function transition(step, from, to, submit, { unused = false, original = false } = {}) {
    const index = steps.indexOf(step) * 2;
    const { chain, access } = await rows();
    if (access[index + 1]) return access[index + 1].payload.data;
    check(access.length >= index, 'NOM_B_ROLLBACK_ACCESS_JOURNAL_CHANGED');
    let observed = await read();
    if (!access[index]) {
      check(observed.role === from && (!original || observed.assignment.id === plan.originalAssignment),
        'NOM_B_ROLLBACK_ACCESS_PREIMAGE_CHANGED');
      await append(chain, 'intent', journalData(step, { unused }));
      if (!unused) {
        await own(step);
        try { await submit(observed.assignment); } catch { /* Resolve only the original effect below. */ }
      }
      observed = await read();
    }
    // If a POST or DELETE acknowledgement was lost, a matching native state is
    // enough to resolve that original intent. Never repeat a missing effect.
    const latest = await rows();
    const skipped = latest.access[index].payload.data.unused === true;
    check(observed.role === (skipped ? from : to), 'NOM_B_ROLLBACK_ACCESS_ORIGINAL_REQUIRES_READBACK');
    return (await append(latest.chain, 'result', journalData(step, { outcome: skipped ? 'unused' : 'changed',
      stateDigest: digest(observed) }))).payload.data;
  }
  const args = permission => ({ actor, permission, operationId: op(permission === rollbackPermission ? 'grant-rollback' : 'restore-committing') });
  let access = (await rows()).access;
  if (!access.length) {
    check(Date.parse(expiresAt) > now() && Date.parse(expiresAt) - now() <= 600_000, 'NOM_B_ROLLBACK_ACCESS_LEASE_INVALID');
    await owner.assertRollbackWindowClosed(scoped('before-access'));
  }
  if (access.length < 5) {
    await transition('remove-committing', 'committing', 'none',
      assignment => provider.removeAssignment({ ...assignment, operationId: op('remove-committing') }), { original: true });
    await transition('grant-rollback', 'none', 'rollback',
      () => provider.addAssignment({ ...args(rollbackPermission), expiration: expiresAt }),
      { unused: Date.parse(expiresAt) <= now() });
  }
  access = (await rows()).access;
  let result;
  let failure;
  if (access.length === 4 && access[3].payload.data.outcome === 'changed') {
    try {
      const state = await read(false);
      check(state.role === 'rollback', 'NOM_B_ROLLBACK_ACCESS_LEASE_INVALID');
      result = state.assignment.active && now() < Date.parse(expiresAt)
        ? await rehearse() : await reconcileExpired();
    } catch (error) { failure = error; }
  }
  await own('before-restore');
  await owner.assertRollbackWindowClosed(scoped('before-restore'));
  const skippedGrant = access[3].payload.data.outcome === 'unused';
  await transition('revoke-rollback', skippedGrant ? 'none' : 'rollback', 'none',
    assignment => provider.removeAssignment({ ...assignment, operationId: op('revoke-rollback') }), { unused: skippedGrant });
  const restored = await transition('restore-committing', 'none', 'committing',
    () => provider.addAssignment({ ...args(committingPermission), expiration: plan.originalExpiration }));
  const observed = await read();
  check(observed.role === 'committing' && digest(observed) === restored.stateDigest,
    'NOM_B_ROLLBACK_ACCESS_RESTORATION_UNVERIFIED');
  if (failure) throw failure;
  if (!result) {
    check(!skippedGrant, 'NOM_B_ROLLBACK_ACCESS_LEASE_INVALID');
    result = await replayClosed();
  }
  return { result, accessRestoration: { verified: true, installedReceipt, accessPlanDigest: binding.accessPlanDigest,
    restoredStateDigest: restored.stateDigest } };
}


export function assertNomBRollbackActorRestoration(journal, result) {
  const proof = result.accessRestoration;
  const access = journal.filter(row => row.payload.event.startsWith(prefix + '.'));
  const reviewDigest = access[0]?.payload.data.reviewDigest;
  const binding = { runId: result.runId, reviewDigest, accessPlanDigest: proof?.accessPlanDigest };
  const closed = journal.findLastIndex(row => row.payload.event === 'outlook_nom_b_live_rehearsal.result'
    && row.payload.data.proof?.snapshotsRestored === true);
  const revoked = journal.indexOf(access[4]);
  const restored = journal.indexOf(access[7]);
  const expected = steps.flatMap(step => ['intent', 'result'].map(kind => ({ step, kind })));
  check(proof?.verified === true && proof.installedReceipt === installedReceipt && isDigest(proof.accessPlanDigest)
    && isDigest(proof.restoredStateDigest) && isDigest(reviewDigest) && access.length === expected.length
    && access.every(({ payload }, index) => {
      const { step, kind } = expected[index];
      return payload.event === prefix + '.' + kind && payload.data.step === step
        && payload.data.operationId === digest({ ...binding, step }) && payload.data.runId === binding.runId
        && payload.data.reviewDigest === reviewDigest && payload.data.accessPlanDigest === proof.accessPlanDigest
        && (kind === 'result' ? payload.data.outcome === 'changed' && isDigest(payload.data.stateDigest) : payload.data.unused === false);
    })
    && closed >= 0 && journal.indexOf(access[3]) < closed && closed < revoked && revoked < restored
    && access[7].payload.data.stateDigest === proof.restoredStateDigest,
  'NOM_B_ROLLBACK_ACCESS_RESTORATION_UNVERIFIED');
}
