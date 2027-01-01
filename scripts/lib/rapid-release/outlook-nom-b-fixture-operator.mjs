import { digest, isDigest, requireCondition as check } from './contract.mjs';

const eventPrefix = 'outlook_nom_b_fixture_operator';
const userId = /^005[A-Za-z0-9]{15}$/u;
const permissionId = /^0PS[A-Za-z0-9]{15}$/u;
const assignmentId = /^0Pa[A-Za-z0-9]{15}$/u;
const tenMinutes = 600_000;

// This wraps one exact fixture transaction under its native owner and release locks.
export async function withOutlookFixtureOperator({ owner, journal, provider, planHash, operator, expiresAt,
  bind, deveePhase, now = Date.now }) {
  const expiry = Date.parse(expiresAt);
  check(isDigest(planHash) && userId.test(operator?.id) && permissionId.test(operator.permissionSetId)
    && typeof expiresAt === 'string' && Number.isFinite(expiry) && new Date(expiry).toISOString() === expiresAt,
  'NOM_B_FIXTURE_OPERATOR_PLAN_INVALID');
  check(typeof bind === 'function', 'NOM_B_FIXTURE_BINDER_REQUIRED');
  check(deveePhase === undefined || ['enroll', 'cleanup'].includes(deveePhase), 'NOM_B_FIXTURE_OPERATOR_PLAN_INVALID');
  const scope = { planHash, operatorDigest: digest(operator), expiresAt, ...(deveePhase ? { deveePhase } : {}) };
  const operationId = digest(scope);
  const assertOwner = () => owner.assertExclusive({ planHash, phase: 'fixture-bind' });
  await assertOwner();
  await owner.assertInstalledFixturePackage();
  const chain = await journal.read();
  const events = name => chain.filter(row => row.payload.event === eventPrefix + '.' + name
    && (deveePhase === undefined || row.payload.data.deveePhase === deveePhase));
  const [grantIntent, grantResult, revokeIntent, revokeResult] = [
    events('grant.intent'), events('grant.applied'), events('revoke.requested'), events('revoke.result'),
  ];
  check([grantIntent, grantResult, revokeIntent, revokeResult].every(entries => entries.length <= 1
    && entries.every(({ payload }) => payload.data.operationId === operationId && payload.data.planHash === planHash))
    && grantResult.length <= grantIntent.length && revokeIntent.length <= grantResult.length
    && revokeResult.length <= revokeIntent.length, 'NOM_B_FIXTURE_OPERATOR_JOURNAL_CONFLICT');

  const append = (name, data = {}, options = {}) => journal.append(eventPrefix + '.' + name,
    { operationId, planHash, ...(deveePhase ? { deveePhase } : {}), ...data }, { idempotent: true, ...options });

  const read = async () => {
    await assertOwner();
    const rows = await provider.readAssignments(operator.permissionSetId);
    check(Array.isArray(rows) && rows.length <= 1, 'NOM_B_FIXTURE_OPERATOR_ASSIGNMENT_AMBIGUOUS');
    const row = rows[0];
    if (row) check(assignmentId.test(row.id) && row.userId === operator.id && row.permissionSetId === operator.permissionSetId
      && typeof row.active === 'boolean', 'NOM_B_FIXTURE_OPERATOR_ASSIGNMENT_CHANGED');
    return row;
  };

  let returnedId;
  let row = await read();
  if (revokeResult.length) {
    check(!row, 'NOM_B_FIXTURE_OPERATOR_REVOKED_ASSIGNMENT_RETURNED');
    return { status: 'closed' };
  }
  if (!grantIntent.length) {
    check(!row && expiry > now() && expiry - now() <= tenMinutes, 'NOM_B_FIXTURE_OPERATOR_NOT_AVAILABLE');
    await append('grant.intent', { operatorDigest: scope.operatorDigest, expiresAt },
      { expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null });
    await assertOwner();
    try {
      returnedId = await provider.grant({ ...operator, expiresAt });
    } catch {
      // Read the original attempt. Never submit a second grant.
    }
    row = await read();
  }
  // Recovery after an uncertain delete can close the original revoke. If a
  // grant was never observed, an empty read cannot authorize a new grant.
  if (!row) {
    check(revokeIntent.length === 1, 'NOM_B_FIXTURE_OPERATOR_GRANT_OUTCOME_UNKNOWN');
    await append('revoke.result', { assignmentDigest: revokeIntent[0].payload.data.assignmentDigest });
    return { status: 'closed' };
  }

  const assignmentDigest = digest({ id: row.id, ...scope });
  for (const [saved] of [grantResult, revokeIntent]) {
    check(!saved || saved.payload.data.assignmentDigest === assignmentDigest, 'NOM_B_FIXTURE_OPERATOR_ASSIGNMENT_CHANGED');
  }
  const exactDeadline = row.expiresAt === expiresAt;
  check(exactDeadline || returnedId === row.id || grantResult.length === 1,
    'NOM_B_FIXTURE_OPERATOR_UNVERIFIED_GRANT');
  if (!grantResult.length) await append('grant.applied', { assignmentDigest });
  let result;
  let bindError = exactDeadline ? undefined : new Error('NOM_B_FIXTURE_OPERATOR_DEADLINE_CHANGED');
  // If the grant was already being revoked, only reconcile its cleanup.
  // The caller supplies a binder that reconciles any existing fixture intent.
  if (!revokeIntent.length && exactDeadline && row.active && expiry > now()) {
    try {
      result = await bind();
    } catch (error) {
      bindError = error;
    }
  }
  try {
    if (!revokeIntent.length) {
      // Every delete gets one durable intent. A lost response can only be read.
      await append('revoke.requested', { assignmentDigest });
      await assertOwner();
      try {
        await provider.revoke(row.id);
      } catch {
        // The provider may have completed the original delete.
      }
    }
    check(!await read(), 'NOM_B_FIXTURE_OPERATOR_REVOKE_OUTCOME_UNKNOWN');
    await append('revoke.result', { assignmentDigest });
  } catch (cleanupError) {
    if (bindError) throw new AggregateError([bindError, cleanupError], 'NOM_B_FIXTURE_OPERATOR_CLEANUP_UNRESOLVED');
    throw cleanupError;
  }
  if (bindError) throw bindError;
  return { status: 'closed', ...(result === undefined ? {} : { result }) };
}
