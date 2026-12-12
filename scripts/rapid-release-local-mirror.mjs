import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { githubConfigDirectory } from './fcos-connections.mjs';
import { cliSalesforceProvider, loadReviewedSalesforcePlan } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror } from './sync-salesforce-shared-repository.mjs';
import { REVIEWED_SALESFORCE_MODE, verifyReviewedOrgInventory } from './lib/salesforce-reviewed-release.mjs';
import { verifyPaymentSalesSupportRepairSource } from './lib/rapid-release/trading-fx-payment-profile-repair.mjs';
import { readTradingFxPaymentSuccessor } from './lib/rapid-release/trading-fx-payment-successor.mjs';
import { verifySalesSupportRepairSource } from './lib/rapid-release/trading-fx-sales-support-source.mjs';
import { verifyTradingFxSalesSupportSandboxJob } from './lib/rapid-release/trading-fx-sales-support-transport.mjs';
import { readTradingFxProductionBootstrapClosure } from './lib/rapid-release/trading-fx-production-bootstrap-checkpoint.mjs';
import { readTradingFxSalesSupportNoEffectClosure } from './lib/rapid-release/trading-fx-sales-support-no-effect-checkpoint.mjs';
import { readTradingFxFieldBoundNoEffectClosure } from './lib/rapid-release/trading-fx-field-bound-no-effect-checkpoint.mjs';
import { assertTradingFxFieldBoundCorrectionSuccessor, assertTradingFxProductionBootstrapSuccessor, assertTradingFxViewAllFieldsCorrectionSuccessor } from './lib/rapid-release/trading-fx-production-bootstrap-successor.mjs';
import { runReviewedMirror } from './sync-salesforce-reviewed-repository.mjs';
import { digest, git, requireCondition, sourceSnapshot, targets, validateManifest } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { assertEditorMirrorCheckpointOrder, createLocalMirrorReceipt, readLocalMirrorApproval, readLocalMirrorStage, recordLocalMirrorDeployment,
  usesLocalCollaboratorMirror, verifyLocalMirrorRequest } from './lib/rapid-release/local-mirror-handoff.mjs';
import { requiresDeveeDesktopCheckpoint } from './lib/rapid-release/salesforce-devee-desktop-checkpoint.mjs';
import { hasEditorPreflightLocator } from './lib/rapid-release/salesforce-editor-preflight-transport.mjs';
import { isStaffPaymentStageRecovery } from './lib/rapid-release/staff-payment-cutover-policy.mjs';
import { readStaffPaymentSalesforceAdoption } from './lib/rapid-release/staff-payment-salesforce-adoption.mjs';

const policy = FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce');
const { publication } = policy;
const base = `/repos/${targets().repository}`;

function operatorGitHub() {
  const env = { ...process.env, GH_CONFIG_DIR: githubConfigDirectory(), GH_HOST: 'github.com' };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const api = (args, body) => JSON.parse(execFileSync('gh', ['api', ...args], {
    env, input: body && JSON.stringify(body), encoding: 'utf8', timeout: 30_000,
    maxBuffer: 16 * 1024 * 1024, stdio: [body ? 'pipe' : 'ignore', 'pipe', 'ignore'],
  }));
  return {
    read: path => api([path]),
    pages: path => api(['--paginate', '--slurp', path]).flat(),
    write: (path, body) => api([path, '--method', 'POST', '--input', '-'], body),
  };
}

async function main() {
  const [manifestFile, candidateDirectory, requestNumber, recovery] = process.argv.slice(2);
  const requestId = Number(requestNumber);
  requireCondition(process.argv.length <= 6 && manifestFile && candidateDirectory
    && /^[1-9][0-9]*$/u.test(requestNumber || '') && Number.isSafeInteger(requestId)
    && (recovery === undefined || recovery === '--readback'), 'USAGE_MANIFEST_CANDIDATE_REQUEST_ID_OPTIONAL_READBACK');
  requireCondition(process.env.GITHUB_ACTIONS !== 'true', 'LOCAL_MIRROR_REQUIRES_OPERATOR_HOST');
  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  const manifestHash = validateManifest(manifest);
  const plan = manifest.prerequisites?.plan;
  requireCondition(usesLocalCollaboratorMirror(manifest)
    && git(process.cwd(), ['rev-parse', 'HEAD']) === manifest.controllerSha
    && !git(process.cwd(), ['status', '--porcelain', '--untracked-files=normal']), 'LOCAL_MIRROR_CONTROLLER_MISMATCH');
  const cwd = resolve(candidateDirectory);
  const source = sourceSnapshot(cwd);
  requireCondition(source.sha === manifest.candidate.sha && source.sourceDigest === manifest.candidate.sourceDigest
    && source.lockDigest === manifest.candidate.lockDigest, 'LOCAL_MIRROR_CANDIDATE_MISMATCH');
  const reviewed = loadReviewedSalesforcePlan({ cwd, policy, manifestPath: plan.salesforceManifestPath, reviewPath: plan.salesforceReviewPath });
  requireCondition(reviewed.fingerprint === plan.salesforceFingerprint && reviewed.binding.sourceTreeHash === plan.salesforceSourceTreeHash,
    'LOCAL_MIRROR_REVIEWED_SOURCE_MISMATCH');

  const github = { ...operatorGitHub(), candidateSha: manifest.candidate.sha };
  const [operator, bot, repo, nativeRequest] = await Promise.all([
    github.read('/user'), github.read('/users/github-actions%5Bbot%5D'), github.read(base), github.read(`${base}/deployments/${requestId}`),
  ]);
  requireCondition(operator.id === publication.requiredAccountId && operator.login === publication.requiredAccount
    && bot.login === 'github-actions[bot]' && repo.id === 1278654816 && repo.owner?.id === operator.id
    && repo.full_name === targets().repository && repo.permissions?.admin === true && repo.default_branch === 'main' && !repo.archived,
  'LOCAL_MIRROR_GITHUB_IDENTITY_MISMATCH');
  const request = nativeRequest.payload;
  const legacyRepair = plan.salesSupportRepair;
  const paymentRepair = plan.paymentRepair;
  const repair = paymentRepair ?? legacyRepair;
  const fieldBoundCorrection = Boolean(repair?.fieldBoundPackageSha256);
  const viewAllFieldsCorrection = repair?.viewAllFieldsCorrection === true;
  const correction = request?.correctionSourceSha !== undefined;
  let mirrorReview = reviewed;
  let correctionPath;
  const verifyCorrectionSource = () => paymentRepair ? verifyPaymentSalesSupportRepairSource({ cwd: correctionPath, repair })
    : verifySalesSupportRepairSource({ cwd: correctionPath, repair });
  if (correction) {
    requireCondition(repair?.sourceCommit === request.correctionSourceSha && request.validationJobId === null
      && process.env.FCOS_RAPID_SALESFORCE_CORRECTION_CANDIDATE, 'LOCAL_MIRROR_CORRECTION_SOURCE_REQUIRED');
    correctionPath = resolve(process.env.FCOS_RAPID_SALESFORCE_CORRECTION_CANDIDATE);
    verifyCorrectionSource();
    mirrorReview = { fingerprint: repair.correctionFingerprint, binding: { sourceTreeHash: repair.sourceTreeHash, orgIds: reviewed.binding.orgIds } };
  }
  requireCondition((!fieldBoundCorrection && !viewAllFieldsCorrection && !paymentRepair) || correction, 'LOCAL_MIRROR_CORRECTION_SOURCE_REQUIRED');
  requireCondition(nativeRequest.id === requestId && request?.manifestHash === manifestHash && request.controllerSha === manifest.controllerSha
    && request.candidateSha === manifest.candidate.sha && request.fingerprint === mirrorReview.fingerprint
    && request.sourceTreeHash === mirrorReview.binding.sourceTreeHash && request.deveeOrgId === reviewed.binding.orgIds.devee
    && ['publish', 'check', 'recover'].includes(request.mode), 'LOCAL_MIRROR_REQUEST_SCOPE_MISMATCH');
  verifyLocalMirrorRequest({ request, requestDeployment: nativeRequest, workflowActorId: bot.id });

  const runPath = `${base}/actions/runs/${request.runId}`;
  const journal = new DeploymentJournal({ github, actorIds: [bot.id, operator.id], releaseId: manifest.releaseId, manifestHash });
  const [run, environment, reviews, enabled, pointer] = await Promise.all([
    github.read(runPath), github.read(`${base}/environments/fcos-production-release`), github.read(`${runPath}/approvals`),
    github.read(`${base}/actions/variables/FCOS_RAPID_RELEASE_ENABLED`),
    github.read(`${base}/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID`),
  ]);
  requireCondition(run.id === request.runId && run.run_attempt === request.runAttempt && run.repository?.id === repo.id
    && run.actor?.id === operator.id && run.event === 'workflow_dispatch' && run.head_branch === repo.default_branch
    && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml'
    && new RegExp(`^FCOS rapid (release|resume) ${manifestHash} ${manifest.candidate.sha}$`, 'u').test(run.display_title)
    && enabled.value === 'true' && /^[1-9][0-9]*$/u.test(pointer.value)
    && environment.name === 'fcos-production-release' && environment.can_admins_bypass === false
    && environment.protection_rules?.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers?.some(({ reviewer }) => reviewer?.id === operator.id))
    && reviews.some(review => review.state === 'approved' && review.user?.id === operator.id
      && review.environments?.some(item => item.id === environment.id && item.name === environment.name)),
  'LOCAL_MIRROR_PROTECTED_REVIEW_REQUIRED');
  await assertFrozenWorkflow({ github, controllerSha: manifest.controllerSha, dispatcherSha: run.head_sha });
  const handover = assertPermanentHandover(await github.read(`${base}/deployments/${pointer.value}`), manifest, operator.id);

  const chain = await journal.read();
  const event = name => chain.find(record => record.creator?.id === bot.id && record.payload.event === name)?.payload.data;
  const stageRecord = chain.find(record => record.payload.event === 'stage.result');
  const staged = readLocalMirrorStage(stageRecord, { manifest, handover, workflowActorId: bot.id });
  const jobs = requiresDeveeDesktopCheckpoint(manifest) ? await github.read(`${runPath}/attempts/${request.runAttempt}/jobs?per_page=100`) : undefined;
  readLocalMirrorApproval({ chain, manifest, staged, request, requestDeployment: nativeRequest, jobs, workflowActorId: bot.id });
  requireCondition(event('prerequisites.intent'), 'LOCAL_MIRROR_RELEASE_JOURNAL_REQUIRED');
  await journal.assertNoUnresolvedOtherRelease();

  const checkpoints = chain.filter(record => record.creator?.id === bot.id && record.payload.event === 'salesforce.checkpoint'
    && record.payload.data.fingerprint === mirrorReview.fingerprint).map(record => record.payload.data);
  const latest = (stage, operation) => checkpoints.findLast(item => item.stage === stage && item.operation === operation);
  let retained;
  if (isStaffPaymentStageRecovery(manifest)) {
    requireCondition(request.mode === 'check' && !correction && checkpoints.length === 0, 'STAFF_PAYMENT_SALESFORCE_MIRROR_CHECK_ONLY');
    retained = await readStaffPaymentSalesforceAdoption({ manifest, reviewed, github, dispatcherSha: run.head_sha });
  }
  const validation = retained?.jobs.devee.validation ?? latest('devee', 'validation');
  const deployment = retained?.jobs.devee.deployment ?? latest('devee', correction ? 'sales-support-correction' : 'deployment');
  const mirror = retained?.mirror ?? latest('shared_mirror', 'publication');
  if (hasEditorPreflightLocator(plan)) {
    assertEditorMirrorCheckpointOrder({ checkpoints, deployment, mirror, request, plan });
  }
  requireCondition((correction || (validation?.outcome === 'resolved' && validation.job?.id === request.validationJobId))
    && deployment?.outcome === 'resolved' && deployment.job?.id === request.deploymentJobId
    && deployment.job.validationId === request.validationJobId && mirror?.evidenceDigest === request.intentHash
    && mirror.outcome === (request.mode === 'check' ? 'resolved' : 'pending'), 'LOCAL_MIRROR_ORIGINAL_CHECKPOINT_REQUIRED');
  let originalMirror;
  if (correction) {
    if (paymentRepair) {
      await readTradingFxPaymentSuccessor({ manifest, github });
      originalMirror = { commit: '389f39aecc6e80da7b57f0b78a1748b456b683a8', pullRequest: { number: 9 } };
    } else if (viewAllFieldsCorrection) {
      const { checkpoint } = await readTradingFxFieldBoundNoEffectClosure({ github,
        receiptId: plan.tradingFxViewAllFieldsClosureReceiptId });
      assertTradingFxViewAllFieldsCorrectionSuccessor(manifest, checkpoint.prior);
      originalMirror = checkpoint.mirror;
    } else if (fieldBoundCorrection) {
      const { checkpoint } = await readTradingFxSalesSupportNoEffectClosure({ github,
        receiptId: plan.tradingFxFieldBoundCorrectionClosureReceiptId });
      assertTradingFxFieldBoundCorrectionSuccessor(manifest, checkpoint.prior);
      originalMirror = checkpoint.mirror;
    } else {
      const { checkpoint } = await readTradingFxProductionBootstrapClosure({ github,
        receiptId: plan.tradingFxProductionBootstrapRecoveryReceiptId });
      assertTradingFxProductionBootstrapSuccessor(manifest, checkpoint.prior);
      originalMirror = checkpoint.mirror.publication.proof;
    }
    await verifyTradingFxSalesSupportSandboxJob({ stage: 'devee', cwd: correctionPath,
      commandEnvironment: process.env, job: deployment.job, repair: legacyRepair, paymentRepair });
  }
  const live = await fetch(`${targets().origin}/app-version.json`, { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000) });
  requireCondition(live.ok && (await live.json()).commit === manifest.previous.sha, 'LOCAL_MIRROR_PRODUCTION_BASELINE_CHANGED');

  const receipt = { fingerprint: mirrorReview.fingerprint, stage: 'devee', orgId: request.deveeOrgId,
    operation: 'shared-publication', expiresAt: request.expiresAt,
    receiptId: digest({ manifestHash, runId: request.runId, fingerprint: mirrorReview.fingerprint, stage: 'devee',
      orgId: request.deveeOrgId, operation: 'shared-publication' }) };
  const assertCurrent = () => {
    verifyLocalMirrorRequest({ request, requestDeployment: nativeRequest, workflowActorId: bot.id });
    const currentRun = github.read(runPath);
    const jobs = github.read(`${runPath}/attempts/${request.runAttempt}/jobs?per_page=100`);
    const currentPointer = github.read(`${base}/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID`);
    requireCondition(currentRun.status === 'in_progress' && currentRun.run_attempt === request.runAttempt
      && currentPointer.value === pointer.value && jobs.jobs?.some(job => job.name === 'go-live' && job.status === 'in_progress'),
    'LOCAL_MIRROR_HOSTED_LEASE_ENDED');
    return receipt;
  };
  const provider = cliSalesforceProvider({ cwd, policy });
  if (correction) {
    const devee = policy.environments.find(item => item.key === 'devee');
    await verifyReviewedOrgInventory({ provider, environment: devee, plan: reviewed, expected: reviewed.nativeInventories.devee.final });
  }
  const tagRoot = 'refs/tags/fcos-local-mirror/' + manifestHash
    + (paymentRepair ? '/sales-support-payment-correction' : viewAllFieldsCorrection ? '/sales-support-view-all-fields-correction'
      : fieldBoundCorrection ? '/sales-support-field-bound-correction' : correction ? '/sales-support-correction' : '');
  const claimRef = suffix => {
    const ref = tagRoot + '/' + suffix;
    const claim = github.write(`${base}/git/refs`, { ref, sha: manifest.candidate.sha });
    requireCondition(claim.ref === ref && claim.object?.sha === manifest.candidate.sha, 'LOCAL_MIRROR_CLAIM_ACK_UNCERTAIN');
  };
  let mode = !fieldBoundCorrection && !recovery && request.mode === 'publish' ? 'publish' : 'check';
  if (!fieldBoundCorrection && mode === 'check' && request.mode !== 'check') {
    const publicationRef = tagRoot.slice('refs/'.length) + '/publication';
    if (correction && !recovery && request.mode === 'recover') {
      // Confirm there has never been a write claim. Another operator racing
      // this read still has to win the same atomic GitHub ref creation.
      const claims = github.read(base + '/git/matching-refs/' + publicationRef);
      requireCondition(Array.isArray(claims) && (claims.length === 0 || (claims.length === 1
        && claims[0].ref === 'refs/' + publicationRef && claims[0].object?.sha === manifest.candidate.sha)),
      'LOCAL_MIRROR_ORIGINAL_CLAIM_REQUIRED');
      if (!claims.length) mode = 'publish';
    } else {
      const claim = github.read(base + '/git/ref/' + publicationRef);
      requireCondition(claim.object?.sha === manifest.candidate.sha, 'LOCAL_MIRROR_ORIGINAL_CLAIM_REQUIRED');
    }
  }
  if (mode === 'publish') {
    await assertCurrent();
    // GitHub creates a new ref atomically. An existing ref or unknown reply
    // leaves this operation readback-only on every operator host.
    claimRef('publication');
  }

  const jobState = id => ({ jobId: id, status: 'Succeeded', fingerprint: reviewed.fingerprint, orgId: request.deveeOrgId });
  const state = {
    fingerprint: reviewed.fingerprint, binding: reviewed.binding,
    stages: {
      devee: {
        validation: jobState(request.validationJobId),
        deployment: { ...jobState(request.deploymentJobId), validationJobId: request.validationJobId },
      },
      shared_mirror: {
        publication: { status: 'submitting', receiptId: receipt.receiptId, receiptExpiresAt: receipt.expiresAt },
      },
    },
  };
  let report;
  if (retained) {
    await assertCurrent();
    // The hosted job has just reread the retained DEVEE deployment and current native inventory.
    // This host verifies the pinned shared mirror head and bytes with its isolated GitHub CLI.
    report = executeSharedMirror({
      mode: 'check', metadataRoot: resolve(cwd, publication.sourceRoot), expectedHead: mirror.mirror,
      proofResolver(inventory) {
        requireCondition(inventory.sourceTreeHash === reviewed.binding.sourceTreeHash, 'LOCAL_MIRROR_REVIEWED_SOURCE_MISMATCH');
        return { releaseMode: REVIEWED_SALESFORCE_MODE, deploymentJobId: deployment.job.id };
      },
    });
  } else if (correction) {
    await assertCurrent();
    const assertPublicationCurrent = () => {
      if (mode === 'publish') assertCurrent();
      requireCondition(Date.parse(receipt.expiresAt) > Date.now(), 'LOCAL_MIRROR_HOSTED_LEASE_ENDED');
      verifyCorrectionSource();
    };
    report = executeSharedMirror({
      mode, metadataRoot: resolve(correctionPath, publication.sourceRoot), assertPublicationCurrent,
      ...(mode === 'publish' || fieldBoundCorrection ? { expectedHead: { commit: originalMirror.commit, pullRequest: originalMirror.pullRequest.number } } : {}),
      proofResolver(inventory) {
        assertPublicationCurrent();
        requireCondition(inventory.sourceTreeHash === repair.sourceTreeHash, 'LOCAL_MIRROR_CORRECTION_SCOPE_CHANGED');
        return { releaseMode: REVIEWED_SALESFORCE_MODE, deploymentJobId: deployment.job.id };
      },
    });
  } else {
    await assertCurrent();
    report = await runReviewedMirror({ mode, cwd, plan: reviewed, state, policy, provider, ownership: { assert: assertCurrent } });
  }
  requireCondition(!fieldBoundCorrection || (report.commit === originalMirror.commit
    && report.pullRequest?.number === originalMirror.pullRequest?.number), 'LOCAL_MIRROR_HEAD_CHANGED');
  requireCondition((!viewAllFieldsCorrection && !paymentRepair) || (report.commit !== originalMirror.commit
    && report.pullRequest?.number === originalMirror.pullRequest?.number), 'LOCAL_MIRROR_HEAD_CHANGED');
  requireCondition(request.mode !== 'check' || (mirror.mirror?.commit === report.commit && mirror.mirror?.pullRequest === report.pullRequest.number),
    'LOCAL_MIRROR_HEAD_CHANGED');
  await assertCurrent();
  const payload = createLocalMirrorReceipt({ request, requestId, reviewed: mirrorReview, report });
  let readbackOnly = false;
  try { claimRef(`receipt-${requestId}`); }
  catch { readbackOnly = true; }
  const result = await recordLocalMirrorDeployment({ github, candidateSha: request.candidateSha, actorId: operator.id, payload, readbackOnly });
  console.log(JSON.stringify({ requestId, receiptId: result.id, commit: report.commit, pullRequest: report.pullRequest.number }));
}

main().catch(error => {
  console.error(/^[A-Z0-9_]+$/u.test(error.message) ? error.message : 'LOCAL_MIRROR_STOPPED_CHECK_NATIVE_STATE');
  process.exitCode = 1;
});
