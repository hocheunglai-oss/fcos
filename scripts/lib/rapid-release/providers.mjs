import { assertDisputeRecipientDeployment, disputeRecipientDeploymentArgs } from './dispute-recipient-binding.mjs';
import { execFileSync } from 'node:child_process';
import { assertOutlookTermsPilotDeployment, assertTradeFxRuntimeDeployment, tradeFxRuntimeProfileArgs } from './trade-fx-runtime-profile.mjs';
import { requiresOutlookStartupProof } from './outlook-startup-release.mjs';
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { handoverDigest } from './handover.mjs';
import { nativeCompatibilityReader, assertNativeHandoverState } from './compatibility.mjs';
import { DeploymentJournal } from './journal.mjs';
import { assertAuthorization, digest, isSha, requireCondition, targets } from './contract.mjs';
import { hasTradingFxSigningLocator, verifyTradingFxReleaseSigningConfig } from './trading-fx-signing-config.mjs';
import { requiresDeveeDesktopCheckpoint } from './salesforce-devee-desktop-checkpoint.mjs';
import { isOutlookNomBPreviewOperationId, previewUploadArgs } from './outlook-nom-b-preview-plan.mjs';
import { GitHubRequestRefused } from './github-request-diagnostic.mjs';

export const RAPID_VERCEL_CLI_VERSION = '68.2.0';

export const nativeWorkflowPath = run => String(run?.path || '').split('@')[0];
export async function assertFrozenWorkflow({ github, controllerSha, dispatcherSha, path = '.github/workflows/fcos-rapid-release.yml' }) {
  requireCondition(isSha(controllerSha) && isSha(dispatcherSha) && ['.github/workflows/fcos-rapid-release.yml','.github/workflows/fcos-rapid-handover.yml','.github/workflows/fcos-rapid-trading-fx-signing-setup.yml', '.github/workflows/fcos-rapid-nom-b-weekly-activation.yml', '.github/workflows/fcos-rapid-dashboard-audit-closeout.yml', '.github/workflows/fcos-salesforce-metadata-release.yml', '.github/workflows/fcos-outlook-devee-pilot.yml', '.github/workflows/fcos-outlook-nom-b-preview.yml', '.github/workflows/fcos-outlook-nom-b-protected-fixture.yml', '.github/workflows/fcos-outlook-nom-b-fixture-qualification.yml', '.github/workflows/fcos-outlook-nom-b-revision-devee.yml', '.github/workflows/fcos-outlook-nom-b-revision-readiness.yml'].includes(path), 'FROZEN_WORKFLOW_IDENTITY_REQUIRED');
  const lookup = async ref => github.read(`/repos/${targets().repository}/contents/${path}?ref=${ref}`);
  const [frozen,current] = controllerSha === dispatcherSha ? await lookup(controllerSha).then(value => [value,value]) : await Promise.all([lookup(controllerSha),lookup(dispatcherSha)]);
  requireCondition(frozen.type === 'file' && current.type === 'file' && isSha(frozen.sha) && frozen.sha === current.sha, 'DISPATCHER_WORKFLOW_CHANGED');
  return { kind: 'native_workflow_blob_match', controllerSha, dispatcherSha, path, blobSha: frozen.sha };
}
export function assertNativeQualityProducer(run, jobs, manifest, workflowProof) {
  requireCondition(workflowProof?.kind === 'native_workflow_blob_match' && workflowProof.controllerSha === manifest.controllerSha
    && workflowProof.dispatcherSha === run.head_sha && workflowProof.path === '.github/workflows/fcos-rapid-release.yml' && isSha(workflowProof.blobSha)
    && isSha(run.head_sha) && run.event === 'workflow_dispatch' && run.status === 'completed'
    && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml' && run.actor?.login === targets().account
    && new RegExp(`^FCOS rapid (qualify|release|resume) ${digest(manifest)} ${manifest.candidate.sha}$`).test(run.display_title || '')
    && jobs.jobs?.some(job => job.name === 'quality' && job.conclusion === 'success'), 'PRIOR_NATIVE_QUALITY_REQUIRED');
}

export function githubClient({ token, candidateSha, requiredContexts = [], fetchImpl = fetch, actions = process.env.GITHUB_ACTIONS === 'true' } = {}) {
  requireCondition(typeof token === 'string' && token.length > 10 && !/\s/.test(token), 'GITHUB_CREDENTIAL_REQUIRED');
  async function request(path, body, method) {
    requireCondition(path.startsWith(`/repos/${targets().repository}/`) || path === `/repos/${targets().repository}` || path === '/user'
      || path === '/users/github-actions%5Bbot%5D', 'GITHUB_TARGET_MISMATCH');
    const requestMethod = method || (body ? 'POST' : 'GET');
    const response = await fetchImpl(`https://api.github.com${path}`, { method: requestMethod, redirect: 'error',
      headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' },
      ...(body ? { body: JSON.stringify(body) } : {}), signal: AbortSignal.timeout(20000) });
    if (!response.ok || response.redirected) {
      throw new GitHubRequestRefused({ path, repository: targets().repository, method: requestMethod, response });
    }
    return response.json();
  }
  return { candidateSha, requiredContexts, read: path => request(path), write: (path, body) => request(path, body),
    patch: (path, body) => request(path, body, 'PATCH'),
    async identity() {
      const [user, repo] = await Promise.all([request(actions ? '/users/github-actions%5Bbot%5D' : '/user'), request(`/repos/${targets().repository}`)]);
      requireCondition(repo.full_name === targets().repository && !repo.archived && (actions || repo.permissions?.push === true)
        && [targets().account, 'github-actions[bot]'].includes(user.login), 'GITHUB_IDENTITY_MISMATCH'); return { user, repo };
    },
    async pages(path) {
      const result = []; let page = 1;
      while (page <= 100) {
        const rows = await request(`${path}${path.includes('?') ? '&' : '?'}page=${page}`);
        requireCondition(Array.isArray(rows), 'GITHUB_PAGE_INVALID'); result.push(...rows);
        if (rows.length < 100) return result; page += 1;
      }
      throw Error('GITHUB_PAGINATION_INCOMPLETE');
    },
  };
}
// Native owner-created Deployment objects are immutable qualification receipts.
// The original live review is observed during setup and retained here; Actions
// histories are diagnostics and may expire. Publisher and reviewer stay distinct.
export function assertPermanentHandover(record, manifest, actorId) {
  const p = record?.payload, r = p?.nativeReview;
  requireCondition(record?.creator?.login === targets().account && p?.kind === 'fcos_rapid_release_handover'
    && p.attestationContract === 'fcos-owner-recorded-handover/v1' && p.qualificationPublisher?.account === targets().account
    && p.qualificationPublisher.method === 'protected_controller_api' && p.controllerSha === manifest.controllerSha
    && p.plan?.controllerSha === manifest.controllerSha && handoverDigest(p.plan) === p.planHash
    && p.plan.handoverId === p.handoverId && Number.isSafeInteger(p.databaseReceiptId) && p.databaseReceiptId > 0
    && p.repository === targets().repository && p.projectId === targets().projectId && p.teamId === targets().teamId
    && p.unresolvedProductionOperations === 0 && p.oldWritersRetired === true && p.hostedQualificationPassed === true
    && p.eventSubscribersReviewed === true && /^[a-f0-9]{64}$/.test(p.inventoryDigest || '')
    && /^[a-f0-9]{64}$/.test(p.nativeCoordinatorReadbackDigest || '') && /^[a-f0-9]{64}$/.test(p.qualificationDigest || '')
    && r?.planHash === p.planHash && r.reviewer === targets().account && Number.isSafeInteger(r.reviewerId)
    && (actorId === undefined || r.reviewerId === actorId) && r.state === 'approved' && r.environment === 'fcos-production-release'
    && Number.isSafeInteger(r.environmentId) && Number.isSafeInteger(r.runId) && Number.isSafeInteger(r.jobId)
    && /^[a-f0-9]{64}$/.test(r.reviewDigest || '') && /^[a-f0-9]{64}$/.test(r.protectionDigest || '')
    && isSha(r.dispatcherSha) && isSha(r.workflowBlobSha) && r.workflowPath === '.github/workflows/fcos-rapid-handover.yml'
    && Number.isFinite(Date.parse(r.observedAt)) && Date.parse(r.observedAt) <= Date.now(), 'PERMANENT_HANDOVER_ATTESTATION_REQUIRED');
  return p;
}
export async function verifyExecution({ github, manifest, env = process.env, phase }) {
  requireCondition(env.GITHUB_ACTIONS === 'true' && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID || '')
    && env.GITHUB_REPOSITORY === targets().repository && isSha(env.GITHUB_SHA), 'TRUSTED_ACTIONS_EXECUTION_REQUIRED');
  const { user, repo } = await github.identity();
  const run = await github.read(`/repos/${targets().repository}/actions/runs/${env.GITHUB_RUN_ID}`);
  requireCondition(run.head_sha === env.GITHUB_SHA && run.repository?.full_name === targets().repository
    && run.event === 'workflow_dispatch' && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml'
    && run.status === 'in_progress' && run.head_branch === repo.default_branch && run.actor?.login === targets().account
    && Number.isSafeInteger(run.run_attempt) && run.run_attempt >= 1
    && new RegExp(`^FCOS rapid (release|resume) ${digest(manifest)} ${manifest.candidate.sha}$`).test(run.display_title || ''), 'WORKFLOW_IDENTITY_MISMATCH');
  const workflowProof = await assertFrozenWorkflow({ github, controllerSha: manifest.controllerSha, dispatcherSha: run.head_sha });
  requireCondition(env.FCOS_RAPID_RELEASE_ENABLED === 'true', 'RAPID_RELEASE_NOT_ACTIVATED');
  const handoverId = env.FCOS_RAPID_RELEASE_HANDOVER_ID;
  requireCondition(/^[1-9][0-9]*$/.test(handoverId || '') && Number.isSafeInteger(Number(handoverId)), 'RAPID_RELEASE_HANDOVER_POINTER_REQUIRED');
  const handover = await github.read(`/repos/${targets().repository}/deployments/${handoverId}`);
  requireCondition(handover.id === Number(handoverId), 'RAPID_RELEASE_HANDOVER_POINTER_CHANGED');
  const p = assertPermanentHandover(handover, manifest, run.actor.id);
  const frozenSetup = await github.read(`/repos/${targets().repository}/contents/${p.nativeReview.workflowPath}?ref=${manifest.controllerSha}`);
  requireCondition(frozenSetup.type === 'file' && frozenSetup.sha === p.nativeReview.workflowBlobSha, 'NATIVE_HANDOVER_SOURCE_MISMATCH');
  return { user, repo, run, phase, handover: p, handoverDeploymentId: handover.id, workflowProof };
}
export function freshApprovalDisposition({ run, manifest, saved }) {
  if (run.run_attempt === 1) return saved?.runId === run.id ? 'reuse_original_approval' : 'fresh';
  if (!requiresDeveeDesktopCheckpoint(manifest) && saved?.runId === run.id) return 'reuse_original_approval';
  return 'fresh_attempt_one_required';
}
export async function nativeApproval({ github, manifest, staged, env = process.env }) {
  const { run } = await verifyExecution({ github, manifest, env, phase: 'promote' });
  const deveeDesktop = requiresDeveeDesktopCheckpoint(manifest);
  if (deveeDesktop) requireCondition(env.GITHUB_RUN_ATTEMPT === '1' && run.run_attempt === 1, 'FRESH_NATIVE_APPROVAL_REQUIRED');
  const environment = await github.read(`/repos/${targets().repository}/environments/fcos-production-release`);
  const rule = environment.protection_rules?.find(item => item.type === 'required_reviewers');
  requireCondition(rule?.reviewers?.some(item => item.reviewer?.login === targets().account) && environment.can_admins_bypass === false, 'PRODUCTION_REVIEW_PROTECTION_REQUIRED');
  const reviews = await github.read(`/repos/${targets().repository}/actions/runs/${env.GITHUB_RUN_ID}/approvals`);
  const matches = reviews.filter(review => review.state === 'approved' && review.user?.login === targets().account
    && review.environments?.some(item => item.id === environment.id && item.name === environment.name));
  requireCondition(matches.length >= 1, 'NATIVE_PRODUCTION_REVIEW_REQUIRED');
  const jobs = await github.read(`/repos/${targets().repository}/actions/runs/${env.GITHUB_RUN_ID}/jobs?per_page=100`);
  const job = jobs.jobs?.find(item => item.name === 'go-live' && item.status === 'in_progress');
  requireCondition(job?.started_at && (!deveeDesktop || job.run_id === run.id && job.run_attempt === 1), 'APPROVED_EXECUTION_JOB_REQUIRED');
  const identity = await github.identity();
  const journal = new DeploymentJournal({ github, actorIds: [identity.user.id, run.actor.id], releaseId: manifest.releaseId, manifestHash: digest(manifest) });
  const saved = (await journal.read()).find(record => record.payload.event === 'approval.accepted')?.payload.data;
  const disposition = freshApprovalDisposition({ run, manifest, saved });
  if (disposition === 'reuse_original_approval') return assertAuthorization(saved, manifest, staged);
  requireCondition(disposition === 'fresh', 'FRESH_NATIVE_APPROVAL_REQUIRED');
  const receipt = { manifestHash: digest(manifest), candidateSha: manifest.candidate.sha, buildId: manifest.build.buildId,
    deploymentId: staged.id, previousDeploymentId: manifest.previous.deploymentId, environment: environment.name,
    reviewer: targets().account, nativeReviewVerified: true, runId: Number(env.GITHUB_RUN_ID), approvedAt: run.created_at };
  return assertAuthorization(receipt, manifest, staged);
}
export function vercelProvider({ manifest, github, env = process.env, execute = execFileSync, fetchImpl = fetch, outputDirectory, ownershipVerifier, handoverPlanHash, compatibilityReader } = {}) {
  const pins = targets();
  let admitted = null;
  const assertAdmitted = phase => requireCondition(admitted?.phase === phase && admitted.manifestHash === digest(manifest)
    && Date.now() - admitted.observedAt < 30000, 'FRESH_PROVIDER_WRITE_ADMISSION_REQUIRED');
  requireCondition(env.VERCEL_TOKEN && [undefined, '', pins.teamId].includes(env.VERCEL_ORG_ID)
    && [undefined, '', pins.projectId].includes(env.VERCEL_PROJECT_ID), 'VERCEL_TARGET_CREDENTIAL_REQUIRED');
  const run = args => execute('vercel', [...args, '--scope', pins.team, '--no-color'], {
    env: { PATH: env.PATH, HOME: env.HOME, CI: '1', VERCEL_TOKEN: env.VERCEL_TOKEN, VERCEL_ORG_ID: pins.teamId, VERCEL_PROJECT_ID: pins.projectId },
    encoding: 'utf8', timeout: 120000, maxBuffer: 4 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
  const get = path => {
    requireCondition(path.startsWith('/v') && !path.includes('://'), 'VERCEL_ROUTE_INVALID');
    return JSON.parse(run(['api', `${path}${path.includes('?') ? '&' : '?'}teamId=${pins.teamId}`, '--method', 'GET', '--raw']));
  };
  const inspect = (id, { verifyTermsPilot = false } = {}) => {
    requireCondition(/^dpl_[A-Za-z0-9]+$/.test(id), 'DEPLOYMENT_ID_INVALID');
    const d = get(`/v13/deployments/${id}`);
    requireCondition(d.projectId === pins.projectId && d.ownerId === pins.teamId && d.target === 'production', 'DEPLOYMENT_TARGET_MISMATCH');
    assertDisputeRecipientDeployment(manifest, d);
    if (verifyTermsPilot && d.readyState === 'READY') assertOutlookTermsPilotDeployment(manifest, d);
    return { id: d.id, url: `https://${d.url}`, state: d.readyState, target: d.target,
      sha: d.meta?.githubCommitSha, buildId: d.meta?.fcosRapidBuildId, artifactDigest: d.meta?.fcosRapidArtifactDigest,
      operationId: d.meta?.fcosRapidOperationId, manifestHash: d.meta?.fcosRapidManifestHash,
      ...(d.meta?.fcosRapidTradeFxRuntimeDigest === undefined ? {} : { tradeFxRuntimeDigest: d.meta.fcosRapidTradeFxRuntimeDigest }),
      ...(d.meta?.fcosRapidTradeFxReporterDigest === undefined ? {} : { tradeFxReporterDigest: d.meta.fcosRapidTradeFxReporterDigest }) };
  };
  async function identity() {
    requireCondition(run(['--version']).replace(/^Vercel CLI /, '') === RAPID_VERCEL_CLI_VERSION && run(['whoami']) === pins.vercelAccount, 'VERCEL_ACCOUNT_OR_VERSION_MISMATCH');
    const p = get(`/v9/projects/${pins.projectId}`);
    requireCondition(p.id === pins.projectId && p.accountId === pins.teamId && p.autoAssignCustomDomains === false, 'VERCEL_PROJECT_OR_AUTO_ASSIGNMENT_MISMATCH');
    return p;
  }
  const provider = {
    async project() { return identity(); },
    async previewDeployment(id) {
      requireCondition(/^dpl_[A-Za-z0-9]+$/.test(id || ''), 'DEPLOYMENT_ID_INVALID');
      const deployment = get(`/v13/deployments/${id}`);
      requireCondition(deployment.id === id && deployment.projectId === pins.projectId && deployment.ownerId === pins.teamId
        && deployment.target === null, 'BOOTSTRAP_PREVIEW_TARGET_MISMATCH');
      return deployment;
    },
    async discoverOutlookNomBPreview(operationId) {
      requireCondition(isOutlookNomBPreviewOperationId(operationId), 'NOM_B_PREVIEW_OPERATION_ID_INVALID');
      await identity();
      const query = new URLSearchParams({ projectId: pins.projectId, includeIncomplete: 'true', limit: '100',
        'meta-fcosNomBPreviewOperationId': operationId });
      const result = get('/v6/deployments?' + query);
      requireCondition(Array.isArray(result.deployments) && result.pagination?.next === null
        && result.deployments.length <= 1, 'NOM_B_PREVIEW_NATIVE_DISCOVERY_INCOMPLETE');
      if (!result.deployments.length) return [];
      const [item] = result.deployments;
      requireCondition(item.meta?.fcosNomBPreviewOperationId === operationId, 'NOM_B_PREVIEW_NATIVE_OPERATION_CHANGED');
      const deployment = await provider.previewDeployment(item.uid || item.id);
      const { id, target, projectId, ownerId, readyState, url, meta } = deployment;
      requireCondition(meta?.fcosNomBPreviewOperationId === operationId, 'NOM_B_PREVIEW_NATIVE_OPERATION_CHANGED');
      return [{ id, target, projectId, ownerId, readyState, url, meta: {
        fcosNomBPreviewOperationId: meta.fcosNomBPreviewOperationId,
        fcosNomBPreviewPlanHash: meta.fcosNomBPreviewPlanHash,
        fcosNomBPreviewBuildId: meta.fcosNomBPreviewBuildId,
        fcosNomBPreviewArtifactDigest: meta.fcosNomBPreviewArtifactDigest,
        githubCommitSha: meta.githubCommitSha,
      } }];
    },
    // The protected caller validates the plan, artifact and source-bound owner.
    // This adapter admits only the exact prebuilt Preview invocation for that plan.
    outlookNomBPreview({ plan: input, reviewedPlanHash, outputDirectory: directory }) {
      const plan = structuredClone(input);
      const refused = 'NOM_B_PREVIEW_NATIVE_SUBMIT_REFUSED';
      requireCondition(plan?.kind === 'fcos-outlook-nom-b-protected-preview/v1' && plan.target === 'preview'
        && plan.project?.id === pins.projectId && plan.project.accountId === pins.teamId
        && plan.protection === 'all_except_custom_domains' && isOutlookNomBPreviewOperationId(plan.operationId)
        && isSha(plan.candidate?.sha) && /^dpl_[A-Za-z0-9]+$/.test(plan.live?.id || '') && isSha(plan.live?.sha)
        && /^[a-f0-9]{64}$/.test(plan.build?.id || '') && /^[a-f0-9]{64}$/.test(plan.build?.artifactDigest || '')
        && digest(plan) === reviewedPlanHash && typeof directory === 'string' && isAbsolute(directory)
        && plan.environment?.FCOS_ENABLE_NOMINATION_FILING === 'false', refused);
      const allowed = previewUploadArgs(plan, reviewedPlanHash, directory);
      let submitted = false;
      const discover = async operationId => {
        requireCondition(operationId === plan.operationId, refused);
        return provider.discoverOutlookNomBPreview(operationId);
      };
      return {
        discover,
        async verifyAbsent(operationId) { return (await discover(operationId)).length === 0; },
        async submit(args) {
          try {
            requireCondition(!submitted && Array.isArray(args) && JSON.stringify(args) === JSON.stringify(allowed)
              && Date.now() < Date.parse(plan.expiresAt), refused);
            const project = await identity();
            requireCondition(project.ssoProtection?.deploymentType === plan.protection, refused);
            const live = await provider.currentProduction();
            requireCondition(live.id === plan.live.id && live.sha === plan.live.sha, refused);
            requireCondition((await discover(plan.operationId)).length === 0, refused);
          } catch {
            throw new Error('NOM_B_PREVIEW_NATIVE_PRECHECK_REFUSED');
          }
          // Consume before submission: an uncertain result must only be read back.
          submitted = true;
          try {
            run(allowed);
          } catch (error) {
            if (error?.code === 'ETIMEDOUT') throw new Error('NOM_B_PREVIEW_NATIVE_CLI_TIMEOUT');
            if (Number.isInteger(error?.status)) throw new Error('NOM_B_PREVIEW_NATIVE_CLI_EXITED');
            throw new Error('NOM_B_PREVIEW_NATIVE_SUBMIT_OUTCOME_UNKNOWN');
          }
        },
      };
    },
    async nativeConfiguration() {
      const project = await identity();
      const rows = get(`/v10/projects/${pins.projectId}/env?decrypt=false`).envs;
      requireCondition(Array.isArray(rows), 'NATIVE_CONFIGURATION_READBACK_REQUIRED');
      return { projectId: project.id, accountId: project.accountId, nodeVersion: project.nodeVersion,
        framework: project.framework, rootDirectory: project.rootDirectory, buildCommand: project.buildCommand,
        installCommand: project.installCommand, outputDirectory: project.outputDirectory,
        environment: rows.filter(row => row.target?.includes('production')).map(row => ({ id: row.id, key: row.key,
          updatedAt: row.updatedAt, type: row.type, target: row.target.slice().sort() })).sort((a,b) => a.id.localeCompare(b.id)) };
    },
    async dedicatedTradeFxReporterConfiguration() {
      await identity();
      const keys = ['FCOS_TRADE_FX_REPORTER_CLIENT_ID', 'FCOS_TRADE_FX_REPORTER_PRIVATE_KEY', 'FCOS_TRADE_FX_REPORTER_USERNAME'];
      const catalog = get(`/v10/projects/${pins.projectId}/env?decrypt=false`);
      const shared = get(`/v1/env?projectId=${pins.projectId}`);
      requireCondition(Array.isArray(catalog.envs) && catalog.pagination?.next == null
        && Array.isArray(shared.data) && shared.data.length === 0 && shared.pagination?.next == null,
      'TRADE_FX_DEDICATED_REPORTER_CONFIG_UNVERIFIED');
      const selected = catalog.envs.filter(row => keys.includes(row.key));
      requireCondition(selected.length === keys.length
        && selected.every(row => !row.gitBranch && !row.customEnvironmentIds?.length),
      'TRADE_FX_DEDICATED_REPORTER_CONFIG_UNVERIFIED');
      return { environment: selected.map(({ id, key, updatedAt, type, target }) => ({ id, key, updatedAt, type, target })) };
    },
    async tradingFxSigningEnvironment({ rows, keys }) {
      await identity();
      const catalog = get(`/v10/projects/${pins.projectId}/env?decrypt=false`);
      const shared = get(`/v1/env?projectId=${pins.projectId}`);
      // FCOS has no linked shared variables. Do not treat incomplete inventories as absence.
      requireCondition(Array.isArray(catalog.envs) && catalog.pagination?.next == null
        && Array.isArray(shared.data) && shared.data.length === 0 && shared.pagination?.next == null,
      'TRADING_FX_SIGNING_EFFECTIVE_INVENTORY_CHANGED');
      const matches = catalog.envs.filter(variable => keys.includes(variable.key));
      requireCondition(matches.length === rows.length && rows.every(row => matches.some(variable => variable.id === row.id
        && variable.key === row.key && variable.type === row.type && variable.updatedAt === row.updatedAt
        && variable.target?.length === 1 && variable.target[0] === 'production'
        && !variable.gitBranch && !variable.customEnvironmentIds?.length)),
      'TRADING_FX_SIGNING_EFFECTIVE_INVENTORY_CHANGED');
      return Object.fromEntries(rows.map(row => {
        const value = get(`/v1/projects/${pins.projectId}/env/${row.id}`);
        requireCondition(value.id === row.id && value.key === row.key
          && value.updatedAt === row.updatedAt && value.type === row.type && typeof value.value === 'string'
          && value.target?.length === 1 && value.target[0] === 'production',
        'TRADING_FX_SIGNING_EFFECTIVE_VALUE_CHANGED');
        return [row.key, value.value];
      }));
    },
    async previewConfiguration(branch) {
      requireCondition(typeof branch === 'string' && /^codex\/[A-Za-z0-9][A-Za-z0-9._/-]{0,190}$/.test(branch)
        && !branch.includes('..') && branch.split('/').every(part => part && !part.startsWith('.')
          && !part.endsWith('.') && !part.endsWith('.lock')), 'PREVIEW_CONFIGURATION_BRANCH_REQUIRED');
      const project = await identity();
      const rows = get(`/v10/projects/${pins.projectId}/env?decrypt=false`).envs;
      requireCondition(Array.isArray(rows), 'NATIVE_CONFIGURATION_READBACK_REQUIRED');
      const publicKeys = new Set(['VITE_FCOS_ENABLE_FCUNO_OIDC', 'FCOS_ENABLE_FCUNO_FEDERATION', 'FCUNO_IDENTITY_ISSUER', 'FCOS_ENABLE_READ_ONLY_CI']);
      return { project: { id: project.id, accountId: project.accountId, autoAssignCustomDomains: project.autoAssignCustomDomains,
        nodeVersion: project.nodeVersion, framework: project.framework, rootDirectory: project.rootDirectory,
        buildCommand: project.buildCommand, installCommand: project.installCommand, outputDirectory: project.outputDirectory },
      rows: rows.filter(row => row.target?.includes('preview') && (!row.gitBranch || row.gitBranch === branch))
        .map(row => ({ id: row.id, key: row.key, updatedAt: row.updatedAt, type: row.type, target: row.target.slice().sort(),
          ...(row.gitBranch ? { gitBranch: row.gitBranch } : {}),
          ...(row.type === 'plain' && publicKeys.has(row.key) ? { value: row.value } : {}) })) };
    },
    async rawDeployment(id) {
      inspect(id);
      const deployment = get(`/v13/deployments/${id}`);
      const alias = await provider.currentProduction();
      return { ...deployment, aliasAssigned: alias.id === id };
    },
    async assertOwnership({ phase }) {
      if (phase === 'stage') disputeRecipientDeploymentArgs(manifest, env);
      if (ownershipVerifier) await ownershipVerifier({ phase, manifest, manifestHash: digest(manifest) });
      else {
        const execution = await verifyExecution({ github, manifest, env, phase });
        await assertNativeHandoverState({ handover: execution.handover, env });
        if (['stage', 'promote'].includes(phase) && hasTradingFxSigningLocator(manifest.prerequisites?.plan)) {
          await verifyTradingFxReleaseSigningConfig({ manifest, github, ownerId: execution.run.actor.id, provider });
        }
      }
      await identity(); admitted = { phase, manifestHash: digest(manifest), observedAt: Date.now() };
    },
    async stage({ build, operationId, manifestHash }) {
      assertAdmitted('stage');
      requireCondition(outputDirectory, 'PREBUILT_DIRECTORY_REQUIRED');
      const link = JSON.parse(readFileSync(join(outputDirectory, '.vercel/project.json'), 'utf8'));
      requireCondition(link.projectId === pins.projectId && link.orgId === pins.teamId, 'PREBUILT_PROJECT_LINK_MISMATCH');
      const url = run(['deploy', '--prebuilt', '--prod', '--skip-domain', '--yes', '--no-wait', '--cwd', outputDirectory,
        '--meta', `githubCommitSha=${manifest.candidate.sha}`, '--meta', `fcosRapidBuildId=${build.buildId}`,
        '--meta', `fcosRapidArtifactDigest=${build.artifactDigest}`, '--meta', `fcosRapidOperationId=${operationId}`, '--meta', `fcosRapidManifestHash=${manifestHash}`,
        ...(handoverPlanHash ? ['--meta', `fcosHandoverPlanHash=${handoverPlanHash}`] : []), ...tradeFxRuntimeProfileArgs(manifest, manifestHash),
        ...disputeRecipientDeploymentArgs(manifest, env),
        ...(requiresOutlookStartupProof(manifest) ? [
          '--env', 'FCOS_ENABLE_NOMINATION_FILING=false', '--env', 'FCOS_ENABLE_NOM_B_PREVIEW_IDENTITY=false',
        ] : [])]);
      requireCondition(/^https:\/\/[a-z0-9.-]+\.vercel\.app$/.test(url), 'DEPLOYMENT_ACK_UNCERTAIN');
      const list = get(`/v6/deployments?projectId=${pins.projectId}&limit=100`);
      const matches = list.deployments?.filter(d => d.meta?.fcosRapidOperationId === operationId && d.meta?.fcosRapidManifestHash === manifestHash) || [];
      requireCondition(matches.length === 1, 'DEPLOYMENT_ACK_UNCERTAIN');
      const result = inspect(matches[0].uid || matches[0].id);
      assertTradeFxRuntimeDeployment(manifest, result);
      return result;
    },
    async assertStageOperationAbsent(operationId) {
      assertAdmitted('stage');
      const query = new URLSearchParams({ projectId: pins.projectId, includeIncomplete: 'true', limit: '100',
        'meta-fcosRapidOperationId': operationId });
      const list = get('/v6/deployments?' + query);
      requireCondition(Array.isArray(list.deployments) && list.deployments.length === 0 && list.pagination?.next === null,
        'REPLACEMENT_STAGE_OPERATION_ABSENCE_NOT_VERIFIED');
    },
    async discover({ phase, operationId, manifestHash, request, requireAbsentHandoverPlanHash }) {
      if (phase !== 'stage') {
        const d = await provider.currentProduction();
        return d.id === request.deploymentId ? { outcome: 'applied', result: d } : { outcome: 'unknown' };
      }
      const matches = []; let until;
      for (let page = 0; page < 20; page += 1) {
        const includeIncomplete = requireAbsentHandoverPlanHash ? '&includeIncomplete=true' : '';
        const list = get(`/v6/deployments?projectId=${pins.projectId}&limit=100${includeIncomplete}${until ? `&until=${until}` : ''}`);
        requireCondition(Array.isArray(list.deployments), 'DEPLOYMENT_LIST_INVALID');
        matches.push(...list.deployments.filter(d => d.meta?.fcosRapidOperationId === operationId && d.meta?.fcosRapidManifestHash === manifestHash
          || requireAbsentHandoverPlanHash && d.meta?.fcosHandoverPlanHash === requireAbsentHandoverPlanHash));
        if (requireAbsentHandoverPlanHash) {
          const next = list.pagination?.next;
          requireCondition(next === null || Number.isSafeInteger(next) && next > 0 && (!until || next < until),
            'HANDOVER_RECOVERY_STAGE_PAGINATION_INCOMPLETE');
        }
        if (!list.pagination?.next) break; until = list.pagination.next;
        requireCondition(page < 19, 'DEPLOYMENT_DISCOVERY_INCOMPLETE');
      }
      if (requireAbsentHandoverPlanHash) {
        requireCondition(matches.length === 0, 'HANDOVER_RECOVERY_STAGE_SUBMISSION_EXISTS');
        return { outcome: 'absent' };
      }
      if (matches.length !== 1) return { outcome: 'unknown' };
      const d = inspect(matches[0].uid || matches[0].id);
      requireCondition(d.buildId === request.buildId && d.sha === request.candidateSha, 'DISCOVERED_BUILD_MISMATCH');
      assertTradeFxRuntimeDeployment(manifest, d);
      return { outcome: 'applied', result: d };
    },
    async ready(id) {
      for (let attempt = 0; attempt < 120; attempt += 1) {
        const d = inspect(id, { verifyTermsPilot: true }); if (['READY', 'ERROR', 'CANCELED'].includes(d.state)) return d;
        await new Promise(resolve => setTimeout(resolve, 5000));
      }
      throw Error('DEPLOYMENT_READY_DEADLINE');
    },
    async productionAliasFacts() {
      const a = get(`/v4/aliases/${new URL(pins.origin).hostname}?projectId=${pins.projectId}`);
      requireCondition(a.projectId === pins.projectId && a.alias === new URL(pins.origin).hostname && !a.redirect, 'PRODUCTION_ALIAS_MISMATCH');
      return {deploymentId:a.deploymentId,updatedAt:a.updatedAt};
    },
    async currentProduction() {
      const alias=await provider.productionAliasFacts();
      return inspect(alias.deploymentId, { verifyTermsPilot: true });
    },
    async verifyApproval(receipt, context) {
      const actual = await nativeApproval({ github, manifest, staged: context.staged, env });
      requireCondition(actual.runId === receipt.runId && actual.manifestHash === receipt.manifestHash
        && (!requiresDeveeDesktopCheckpoint(manifest) || digest(actual) === digest(receipt)), 'APPROVAL_CHANGED');
    },
    async promote({ staged }) {
      assertAdmitted('promote'); requireCondition(staged.sha === manifest.candidate.sha && staged.buildId === manifest.build.buildId, 'PROMOTION_SOURCE_MISMATCH');
      if (manifest.runtimeProfile !== undefined) assertTradeFxRuntimeDeployment(manifest, inspect(staged.id));
      run(['promote', staged.id, '--yes']);
      const result = await provider.currentProduction(); requireCondition(result.id === staged.id, 'PROMOTION_ACK_UNCERTAIN'); return result;
    },
    async rollback({ previous }) {
      assertAdmitted('rollback'); requireCondition(previous.deploymentId === manifest.previous.deploymentId, 'ROLLBACK_TARGET_MISMATCH');
      run(['rollback', previous.deploymentId, '--yes']);
      const result = await provider.currentProduction(); requireCondition(result.id === previous.deploymentId, 'ROLLBACK_ACK_UNCERTAIN'); return result;
    },
    async rollbackCompatibility({ previous }) {
      // A fresh verifier must supply independently collected current schema/configuration digests, never a caller's manifest assertion.
      const readCompatibility = compatibilityReader || nativeCompatibilityReader({ provider, env });
      let proof;
      try { proof = await readCompatibility({ manifest, previous }); }
      catch { return { compatible: false, deploymentId: previous.deploymentId }; }
      const old = inspect(previous.deploymentId);
      return { compatible: proof.deploymentId === old.id && old.state === 'READY'
        && proof.schemaDigest === previous.schemaDigest && proof.configurationDigest === previous.configurationDigest
        && proof.currentDeploymentId === (await provider.currentProduction()).id
        && Date.parse(proof.observedAt) <= Date.now() && Date.now() - Date.parse(proof.observedAt) < 60000, deploymentId: old.id, proofDigest: digest(proof) };
    },
    async verifyRollback({ previous }) {
      requireCondition((await provider.currentProduction()).id === previous.deploymentId, 'ROLLBACK_ALIAS_READBACK_FAILED');
      const response = await fetchImpl(`${pins.origin}/app-version.json`, { redirect: 'error', signal: AbortSignal.timeout(15000) });
      requireCondition(response.ok && (await response.json()).commit === previous.sha, 'ROLLBACK_SOURCE_READBACK_FAILED');
    },
  };
  return provider;
}
