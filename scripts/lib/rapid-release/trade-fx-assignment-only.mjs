import { canonical, digest, requireCondition } from './contract.mjs';
import {
  planDedicatedTradeFxStaffGrants,
  readDedicatedTradeFxStaffPreimage,
} from './trade-fx-dedicated-staff-plan.mjs';

const match = (left, right) => canonical(left) === canonical(right);
const key = ({ AssigneeId, PermissionSetId }) => AssigneeId + ':' + PermissionSetId;
const code = 'TRADE_FX_ASSIGNMENT_ONLY_SCOPE_UNVERIFIED';

// The host supplies authenticated approval, live reporter verification and durable
// storage. An existing intent permits readback only, even after a process restart.
export async function executeTradeFxAssignmentOnly({ expected, priorIntent, readSnapshot, verifyReporter,
  authorize, persistIntent, insertAssignments, persistResult, now = Date.now }) {
  const startedAt = now();
  const verify = async () => {
    const proof = await verifyReporter();
    requireCondition(typeof proof === 'object' && proof !== null
      && proof.actorHash === expected.actorHash && proof.deploymentId === expected.deploymentId
      && proof.candidateSha === expected.candidateSha && proof.buildId === expected.buildId
      && proof.phase === 'live' && proof.signedReadVerified === true && proof.permissionsReadOnlyVerified === true
      && proof.reportReadComplete === true && proof.businessWrites === 0, code);
    return proof;
  };
  const liveReporterProof = await verify();
  const binding = { ...expected, reporterProofDigest: digest(liveReporterProof) };
  const scopeKey = digest({ org: liveReporterProof.orgId, deployment: expected.deploymentId,
    actor: expected.actorHash, preimage: expected.staffPreimageDigest });

  if (priorIntent) {
    requireCondition(priorIntent.scopeKey === scopeKey && priorIntent.scope.deploymentId === expected.deploymentId
      && priorIntent.scope.candidateSha === expected.candidateSha && priorIntent.scope.buildId === expected.buildId
      && priorIntent.scope.preimageDigest === expected.staffPreimageDigest && priorIntent.preimage.orgId === liveReporterProof.orgId
      && priorIntent.scope.preimageDigest === digest({ kind: 'trade-fx-dedicated-staff-preimage/v1', ...priorIntent.preimage })
      && priorIntent.scope.missingCount === 4 && priorIntent.missing.length === 4
      && priorIntent.scope.missingDigest === digest({ kind: 'trade-fx-dedicated-staff-inserts/v1',
        orgId: liveReporterProof.orgId, assignments: priorIntent.missing }), code);
    await authorize(priorIntent.scope, { readbackOnly: true });
    return finish(priorIntent, true);
  }

  const snapshot = await readSnapshot();
  const plan = planDedicatedTradeFxStaffGrants({ snapshot, liveReporterProof, expected: binding, now: now() });
  await authorize(plan.scope, { readbackOnly: false });
  const refreshed = await verify();
  const recheck = planDedicatedTradeFxStaffGrants({
    snapshot: await readSnapshot(),
    liveReporterProof: refreshed,
    expected: { ...binding, reporterProofDigest: digest(refreshed) },
    now: now(),
  });
  requireCondition(match(recheck.missing, plan.missing) && recheck.scope.preimageDigest === plan.scope.preimageDigest, code);
  const intent = { scopeKey, scope: plan.scope, preimage: plan.preimage, missing: plan.missing };
  await persistIntent(intent);
  try {
    await insertAssignments(plan.missing, { allOrNone: true, expectedOrgId: plan.preimage.orgId });
  } catch {
    // Native readback decides whether a submission with no acknowledgment took effect.
    return finish(intent, true);
  }
  return finish(intent, false);

  async function finish(intent, recovered) {
    const postimage = readDedicatedTradeFxStaffPreimage(
      await readSnapshot(), now(), intent.preimage.assignments.length + intent.missing.length,
    );
    requireCondition(match(postimage.actors, intent.preimage.actors) && match(postimage.sets, intent.preimage.sets), code);
    const previous = new Map(intent.preimage.assignments.map(row => [key(row), row]));
    const inserts = new Set(intent.missing.map(key));
    const additions = postimage.assignments.filter(row => inserts.has(key(row)));
    requireCondition(additions.length === inserts.size && postimage.assignments.every(row =>
      inserts.has(key(row)) || match(row, previous.get(key(row)))), code);
    const result = {
      added: additions.length, recovered, paymentWrites: 0,
      elapsedMs: now() - startedAt, postimageDigest: digest(postimage),
    };
    await persistResult(result);
    return result;
  }
}
