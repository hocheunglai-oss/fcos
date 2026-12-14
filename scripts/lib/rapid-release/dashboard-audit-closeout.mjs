import { assertAuthorization, digest, requireCondition as check, validateManifest } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';

export const dashboardAuditCloseout = Object.freeze({
  releaseId: 'rapid-cf27ab678e3c-routine-app-v1',
  originalRunId: 49312726928,
  originalDispatcher: '29108e10fd9a2c63397668cd90ece26e6234efbb',
  originalController: '412482149ff8351dd7cc4e70a5680f29178db5fc',
  manifestHash: '43aa88bfcfe62a21c8520655aa0ed0cc9aaf14f0e8246875cfc74497b85df486',
  candidate: 'cf27ab678e3cc79e3e440b71b3f644cd7eb01bcc',
  deploymentId: 'dpl_31DvfQui1ZKaRVp5A9TKa2nXrLq5',
  activatedAt: '2026-12-14T14:58:31.773Z',
  labelRequestId: 8539112769,
  labelRequestHash: '65ecdb1ea7f7a2d468962e6d9df8626ab8d75d42a3d8d09e6eef76d1d3a720a4',
  runtimeNotesDigest: 'bcd82121acf088dfc367231df72bbb30d30a5b2c4c0f769db7385c847c9647f1',
});
const refused = 'DASHBOARD_AUDIT_ORIGINAL_EVIDENCE_REFUSED';

export function readDashboardAuditOriginal(records, originalAttempt, pin = dashboardAuditCloseout) {
  check(originalAttempt?.id === pin.originalRunId && originalAttempt.run_attempt === 1
    && originalAttempt.status === 'completed' && originalAttempt.conclusion === 'success'
    && originalAttempt.head_sha === pin.originalDispatcher && originalAttempt.head_branch === 'main'
    && originalAttempt.path === '.github/workflows/fcos-rapid-release.yml'
    && originalAttempt.actor?.id === 265701760 && originalAttempt.repository?.id === 1278654816, refused);
  check(records.length >= 12 && records.length <= 13 && records.every(row =>
    row.sha === pin.candidate && row.ref === pin.candidate && row.creator?.id === 41898282
    && row.environment === 'fcos-release-journal-v1' && row.task === 'fcos-release-journal'), refused);
  const chain = validateChain(records, pin.manifestHash, pin.releaseId);
  check(chain.length === records.length && pendingOperations(chain).length === 0, refused);
  const originalEvents = ['release.prepared', 'build.passed', 'stage.intent', 'stage.result',
    'smoke.passed', 'approval.accepted', 'promote.intent', 'promote.result', 'production.activated',
    'live.passed', 'release.complete', 'label.publish_requested'];
  check(originalEvents.every((event, index) => chain[index].payload.event === event), refused);
  const [prepared, build, , stage, smoke, approved, , promoted, activation, live, complete, request, published] = chain;
  const manifest = prepared.payload.data.manifest;
  const staged = stage.payload.data.result;
  const approval = approved.payload.data;
  const stamp = activation.payload.data;
  check(validateManifest(manifest) === pin.manifestHash && manifest.controllerSha === pin.originalController
    && manifest.candidate.sha === pin.candidate && !manifest.selection.database && !manifest.selection.salesforce
    && manifest.prerequisites === null, refused);
  check(staged?.id === pin.deploymentId && staged.sha === pin.candidate && staged.manifestHash === pin.manifestHash
    && staged.artifactDigest === build.payload.data.artifactDigest && staged.buildId === manifest.build.buildId
    && stage.payload.data.outcome === 'applied' && promoted.payload.data.outcome === 'applied'
    && promoted.payload.data.result?.id === staged.id && promoted.payload.data.result?.artifactDigest === staged.artifactDigest, refused);
  // Publication is a new protected decision. Validate the original review
  // at the time native evidence recorded the original release.
  assertAuthorization(approval, manifest, staged, Date.parse(originalAttempt.created_at));
  check(approval.runId === pin.originalRunId && approval.nativeReviewVerified === true
    && approval.approvedAt === originalAttempt.created_at, refused);
  check(smoke.payload.data.deploymentId === staged.id && smoke.payload.data.businessWrites === 0
    && live.payload.data.passed === true && live.payload.data.deploymentId === staged.id
    && live.payload.data.buildId === staged.buildId && live.payload.data.observationMs >= 300000
    && live.payload.data.businessWrites === 0 && complete.payload.data.deploymentId === staged.id, refused);
  check(stamp.deploymentId === staged.id && stamp.manifestHash === pin.manifestHash && stamp.buildId === staged.buildId
    && stamp.activatedAt === pin.activatedAt && request.id === pin.labelRequestId
    && request.payload.recordHash === pin.labelRequestHash && digest(request.payload.data) === digest(stamp), refused);
  check(!published || published.payload.event === 'label.published' && digest(published.payload.data) === digest(stamp), refused);
  return { manifest, staged, stamp };
}
