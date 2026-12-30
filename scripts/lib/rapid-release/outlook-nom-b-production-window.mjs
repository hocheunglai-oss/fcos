import { digest, isDigest, requireCondition as check, targets } from './contract.mjs';
import { privateNomBSandbox as revision } from './private-nom-b-sandbox-plan.mjs';
import { salesforceMetadataDecision, verifySalesforceMetadataNativeDecision } from './salesforce-metadata-release-owner.mjs';

const stagedOff = 'dpl_2cxvDnViGJ6fTKjWh6p7aJiRmXKU';
const live = 'dpl_9dKWa65yfGyvyqPZfAtGVUXQXhDm';
const reviewedBuild = '27824d4d0f6310943d7fe98880fbc4ee78e04ca04d7fcee665f208a012ed3a9e';
const maximumWindowMs = 120 * 60_000;
const openCutoffMs = 70 * 60_000;
const maximumGrantMs = 10 * 60_000;
const deploymentId = /^dpl_[A-Za-z0-9]+$/u;
const isReceipt = value => Number.isSafeInteger(value) && value > 0;
const sourceKinds = ['email_body','pdf_attachment'];

function reviewedPairDigest(cases) {
  check(Array.isArray(cases) && cases.length === sourceKinds.length
    && new Set(cases.map(item => item?.source)).size === sourceKinds.length
    && new Set(cases.map(item => item?.pdfHash)).size === sourceKinds.length
    && cases.every(item => sourceKinds.includes(item?.source) && isDigest(item.pdfHash)),
  'NOM_B_PRODUCTION_WINDOW_REVIEWED_PAIR_CHANGED');
  const ordered = sourceKinds.map(source => cases.find(item => item.source === source).pdfHash);
  return digest(ordered);
}

// Pure admission rules. A protected owner must read these facts from their
// original providers and verify the native decision before arming the window.
export function describeNomBProductionWindow({ evidence, runtime }) {
  check(evidence?.application === revision.application && evidence.sandboxReceipt === 8954653606
    && evidence.outlookReceipt === 8949962868 && evidence.originalStageReceipt === 8950792671
    && evidence.originalSmokeReceipt === 8950886206 && evidence.archive === revision.archive
    && evidence.mirror === '14fc46e07a6d40c9f78d58a73f3240754a2dd099'
    && evidence.filingOff === true && evidence.previewsProtected === 2
    && isReceipt(evidence.hostedJwtReceipt) && isReceipt(evidence.controllerReceipt)
    && isDigest(evidence.reviewedPairDigest),
  'NOM_B_PRODUCTION_WINDOW_EVIDENCE_CHANGED');
  check(runtime?.application === revision.application && runtime.buildId === reviewedBuild
    && deploymentId.test(runtime.deployment ?? '') && ![live, stagedOff].includes(runtime.deployment)
    && runtime.liveDeployment === live && runtime.protectionVerified === true
    && runtime.productionAlias === false && runtime.target === 'production'
    && runtime.zeroGrantsProven === true && runtime.rollbackCompatible === true
    && isDigest(runtime.environmentDigest) && isReceipt(runtime.smokeReceipt),
  'NOM_B_PRODUCTION_WINDOW_RUNTIME_NOT_STAGED');
  return {
    kind:'fcos-outlook-nom-b-production-window/v1', application:revision.application, buildId:reviewedBuild,
    controllerReceipt:evidence.controllerReceipt, sandboxReceipt:evidence.sandboxReceipt, outlookReceipt:evidence.outlookReceipt,
    hostedJwtReceipt:evidence.hostedJwtReceipt, archive:revision.archive, mirror:evidence.mirror,
    reviewedPairDigest:evidence.reviewedPairDigest,
    stage:{deployment:runtime.deployment, smokeReceipt:runtime.smokeReceipt, environmentDigest:runtime.environmentDigest},
    previousDeployment:live, mailbox:'fcos-outlook-pilot@cosulich.com.hk',
    maximumCaseCount:2, maxGrantSeconds:600, maxElapsedMinutes:120, noOpenAfterMinutes:70,
  };
}

export function readNomBProductionWindowNativeApproval({ plan, native }, now = Date.now()) {
  const manifestHash = digest(plan);
  const decision = salesforceMetadataDecision({phase:'production',manifestHash,sandboxReceiptId:plan.sandboxReceipt});
  const prefix = decision.comment + ' | approved-at ';
  const approvals = native.reviews.filter(review =>
    review.comment?.startsWith(prefix) && review.state === 'approved'
    && review.environments?.some(environment => environment.id === native.gate.id && environment.name === decision.environment));
  check(approvals.length === 1,'NOM_B_PRODUCTION_WINDOW_APPROVAL_TIMESTAMP_REQUIRED');
  // The native reviews endpoint does not supply an approval timestamp.
  // The owner submits the original decision time in the exact review comment.
  // Run creation and job start are bounds, never replacements for that time.
  const approvedAt = approvals[0].comment.slice(prefix.length);
  const anchor = Date.parse(approvedAt);
  const startedAt = Date.parse(native.jobs?.jobs?.find(job => job.name === decision.job && job.status === 'in_progress')?.started_at);
  check(Number.isFinite(anchor) && new Date(anchor).toISOString() === approvedAt
    && anchor >= Date.parse(native.run.created_at) && anchor <= startedAt && startedAt <= now,
  'NOM_B_PRODUCTION_WINDOW_APPROVAL_TIMESTAMP_INVALID');
  verifySalesforceMetadataNativeDecision({...native,decision:{...decision,comment:prefix + approvedAt}});
  const approval = {manifestHash,application:plan.application,buildId:plan.buildId,deploymentId:plan.stage.deployment,
    previousDeploymentId:plan.previousDeployment,environment:decision.environment,reviewer:targets().account,
    nativeReviewVerified:true,runId:native.runId,attempt:native.run.run_attempt,approvedAt};
  nomBApprovedWindow(plan,approval,now);
  return approval;
}

export function nomBApprovedWindow(plan, approval, now = Date.now()) {
  const approvedAt = Date.parse(approval?.approvedAt);
  check(plan?.kind === 'fcos-outlook-nom-b-production-window/v1' && plan.application === revision.application
    && plan.buildId === reviewedBuild && plan.previousDeployment === live
    && deploymentId.test(plan.stage?.deployment ?? '') && ![live, stagedOff].includes(plan.stage.deployment)
    && plan.mailbox === 'fcos-outlook-pilot@cosulich.com.hk' && isDigest(plan.reviewedPairDigest)
    && approval?.manifestHash === digest(plan) && approval.application === plan.application
    && approval.buildId === plan.buildId && approval.deploymentId === plan.stage?.deployment
    && approval.previousDeploymentId === plan.previousDeployment
    && approval.environment === 'fcos-production-release' && approval.nativeReviewVerified === true
    && approval.reviewer === targets().account && isReceipt(approval.runId) && approval.attempt === 1
    && Number.isFinite(approvedAt) && approvedAt <= now,
  'NOM_B_PRODUCTION_WINDOW_EXACT_APPROVAL_REQUIRED');
  return { manifestHash:approval.manifestHash, run:approval.runId, attempt:1, approvedAt,
    noOpenAfter:approvedAt + openCutoffMs, deadline:approvedAt + maximumWindowMs };
}

export function assertNomBProductionWriteWindow(plan, approval, now = Date.now()) {
  const window = nomBApprovedWindow(plan,approval,now);
  check(now < window.deadline,'NOM_B_PRODUCTION_WINDOW_DEADLINE_EXCEEDED');
  return window;
}

export function assertNomBGrantWindow({ plan, approval, grantExpiresAt, cases }, now = Date.now()) {
  const window = assertNomBProductionWriteWindow(plan,approval,now);
  const expires = Date.parse(grantExpiresAt);
  check(now <= window.noOpenAfter && expires > now && expires <= now + maximumGrantMs
    && expires <= window.deadline && Array.isArray(cases) && cases.length === sourceKinds.length
    && cases.every(item => /^[A-Za-z0-9]{18}$/u.test(item?.nominationId ?? ''))
    && new Set(cases.map(item=>item.nominationId.slice(0,15))).size === sourceKinds.length,
  'NOM_B_PRODUCTION_WINDOW_GRANTS_REFUSED');
  check(reviewedPairDigest(cases) === plan.reviewedPairDigest,'NOM_B_PRODUCTION_WINDOW_REVIEWED_PAIR_CHANGED');
  return window;
}
