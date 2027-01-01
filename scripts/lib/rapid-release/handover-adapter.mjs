import { isNomBForwardDeveeClosureQualification, isOriginalNomBForwardDeveePendingChain,
  nomBForwardDeveeClosureQualificationId, originalNomBForwardDeveeClosure } from './outlook-nom-b-forward-devee-closure-scope.mjs';
import { nomBForwardLive } from './outlook-nom-b-forward-stage-pin.mjs';
import { isOriginalBuyerReceivableMirrorIntent } from './buyer-receivable-mirror-recovery-pin.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { handoverDigest, handoverPins, readFinalizedHandover, validateAdministratorApplicationInventory, withHandoverReadOnlyTransaction, OLD_RELEASE_VARIABLES, OLD_RELEASE_WORKFLOWS } from './handover.mjs';
import { digest, requireCondition, validateManifest, targets } from './contract.mjs';
import { verifyBootstrapAdmission, verifyBootstrapSuccessorAdmission } from './bootstrap-admission.mjs';
import { bootstrapSuccessorConfiguration } from './bootstrap-successor.mjs';
import { githubClient, vercelProvider, assertFrozenWorkflow, assertNativeQualityProducer } from './providers.mjs';
import { DeploymentJournal, validateChain, pendingOperations } from './journal.mjs';
import { stageRelease } from './engine.mjs';
import { runStagedSmoke } from './smoke.mjs';
import { qualifyDownloadedArtifact } from '../../rapid-release-artifact.mjs';
import { isCurrentPendingTraderBaselineQualification, NOM_B_DEVEE_INSTALL_READBACK_RECOVERY_ID,
  NOM_B_DEVEE_INSTALL_STAGE_RECOVERY_ID, NOM_B_DEVEE_HISTORICAL_CLEANUP_ID,
  BUYER_RECEIVABLE_MIRROR_RECOVERY_QUALIFICATION_ID, NOM_B_DEVEE_QUICK_REMOVAL_CLOSURE_ID, INVOICE_TRIGGER_RECOVERY_QUALIFICATION_ID, NOM_B_BRIDGE_RECOVERY_QUALIFICATION_ID, NOM_B_STORE_OIDC_RECOVERY_QUALIFICATION_ID, NOM_B_EXPIRED_IDENTITY_RECOVERY_QUALIFICATION_ID } from './trade-fx-runtime-profile.mjs';
import { isOriginalInvoiceTriggerPendingChain } from './invoice-trigger-devee-recovery.mjs';
import { isOriginalNomBStorePendingChain } from './outlook-nom-b-oidc-recovery.mjs';
import { isOriginalNomBIdentityPendingChain } from './outlook-nom-b-identity-intent-recovery.mjs';
import { isOriginalNomBBridgePendingChain } from './nom-b-bridge-devee-recovery.mjs';
import { isOriginalDeveeRollbackInstallChain, isOriginalDeveeQuickRemovalChain } from './outlook-devee-rollback-metadata.mjs';
import { isHistoricalDeveeFixtureCleanupChain } from './outlook-devee-rollback-historical-fixture.mjs';


export function assertHandoverLiveBaseline({ plan, manifest, current }) {
  requireCondition(current.id === plan.previousProductionId && current.sha === manifest.previous.sha,
    'HANDOVER_PRODUCTION_BASELINE_CHANGED');
  if (isCurrentPendingTraderBaselineQualification(manifest.releaseId)) {
    requireCondition(current.tradeFxRuntimeDigest === manifest.previous.tradeFxRuntimeDigest
      && current.tradeFxReporterDigest === manifest.previous.tradeFxReporterDigest,
    'HANDOVER_PRODUCTION_REPORTER_CHANGED');
  }
}

export async function collectReviewedEventSubscribers({ pages, applicationInventoryReport, now = Date.now() }) {
  const pins = handoverPins(), base = `/repos/${pins.repository}`;
  const report = validateAdministratorApplicationInventory(applicationInventoryReport, { now });
  const [workflows, hooks] = await Promise.all([pages(`${base}/actions/workflows`), pages(`${base}/hooks`)]);
  const inventory = [
    ...workflows.map(item => ({ kind: 'workflow', path: item.path, id: item.id })),
    ...hooks.map(item => ({ kind: 'hook', id: item.id, active: item.active, events: item.events?.slice().sort(), host: new URL(item.config.url).hostname })),
    ...report.entries.map(item => ({ kind: 'installation', ...item })),
  ].sort((a,b) => String(a.kind + (a.id || a.installationId)).localeCompare(String(b.kind + (b.id || b.installationId))));
  return { inventory, evidenceDigest: handoverDigest(inventory), applicationInventory: {
    mode: report.mode, reportDigest: handoverDigest(report), collectedAt: report.collectedAt, evidenceDigest: report.evidenceDigest,
    provenance: 'administrator-observed-native-settings', apiVerified: false } };
}

// Audit every durable rapid chain without completing an older staged release.
// Only this exact setup's qualification chain may advance during the handover.
export async function collectRapidJournalState({ pages, manifest, actorIds, qualification }) {
  const ignoredQualification = manifest ? { releaseId: manifest.releaseId, manifestHash: digest(manifest) } : qualification;
  requireCondition(Boolean(manifest) !== Boolean(qualification) && typeof ignoredQualification?.releaseId === 'string'
    && ignoredQualification.releaseId.length > 0 && /^[a-f0-9]{64}$/u.test(ignoredQualification.manifestHash),
  'HANDOVER_RAPID_JOURNAL_QUALIFICATION_REQUIRED');
  const records = await pages(`/repos/${handoverPins().repository}/deployments?environment=fcos-release-journal-v1`);
  const groups = new Map(), evidence = [];
  for (const record of records) {
    const p = record.payload;
    requireCondition(p?.kind === 'fcos_rapid_release_event' && actorIds.includes(record.creator?.id), 'HANDOVER_RAPID_JOURNAL_ACTOR_OR_RECORD_INVALID');
    const group = groups.get(p.releaseId) || []; group.push(record); groups.set(p.releaseId, group);
  }
  const closureQualification = isNomBForwardDeveeClosureQualification(ignoredQualification.releaseId);
  if (closureQualification) {
    requireCondition(groups.has(originalNomBForwardDeveeClosure.releaseId)
      && (!manifest || manifest.candidate?.sha === nomBForwardLive.sha
        && manifest.releaseId === nomBForwardDeveeClosureQualificationId(manifest.controllerSha)),
    'NOM_B_DEVEE_CLOSURE_QUALIFICATION_MISMATCH');
  }
  let unresolvedProduction = 0;
  for (const [id, group] of groups) {
    const chain = validateChain(group, group[0].payload.manifestHash, id);
    if (id === ignoredQualification.releaseId) {
      const sameManifest = group[0].payload.manifestHash === ignoredQualification.manifestHash;
      // An explicit identity is used for readback of an unstaged attempt. A
      // live manifest must own its release ID before database preparation.
      requireCondition(!manifest || sameManifest, 'HANDOVER_QUALIFICATION_RELEASE_ID_ALREADY_BOUND');
      if (sameManifest) continue;
    }
    // This one DEVEE install already succeeded natively. Retain both records
    // in the audit digest and let the successor verify and close the intent.
    const recoveringDeveeInstall = [NOM_B_DEVEE_INSTALL_READBACK_RECOVERY_ID, NOM_B_DEVEE_INSTALL_STAGE_RECOVERY_ID]
      .includes(ignoredQualification.releaseId) && isOriginalDeveeRollbackInstallChain(chain);
    const recoveringDeveeFixture = ignoredQualification.releaseId === NOM_B_DEVEE_HISTORICAL_CLEANUP_ID
      && isHistoricalDeveeFixtureCleanupChain(chain);
    const closingDeveeQuickRemoval = ignoredQualification.releaseId === NOM_B_DEVEE_QUICK_REMOVAL_CLOSURE_ID
      && isOriginalDeveeQuickRemovalChain(chain);
    const recoveringInvoiceTrigger = ignoredQualification.releaseId === INVOICE_TRIGGER_RECOVERY_QUALIFICATION_ID
      && isOriginalInvoiceTriggerPendingChain(chain);
    // The original Quick Deploy succeeded. Keep its six hash-linked records in
    // the audit digest and admit only its scoped readback and continuation.
    const recoveringNomBBridge = ignoredQualification.releaseId === NOM_B_BRIDGE_RECOVERY_QUALIFICATION_ID
      && isOriginalNomBBridgePendingChain(chain);
    const recoveringNomBStore = ignoredQualification.releaseId === NOM_B_STORE_OIDC_RECOVERY_QUALIFICATION_ID
      && isOriginalNomBStorePendingChain(chain);
    const recoveringIdentity = ignoredQualification.releaseId === NOM_B_EXPIRED_IDENTITY_RECOVERY_QUALIFICATION_ID
      && isOriginalNomBIdentityPendingChain(chain);
    const recoveringReceivableMirror = ignoredQualification.releaseId === BUYER_RECEIVABLE_MIRROR_RECOVERY_QUALIFICATION_ID
      && isOriginalBuyerReceivableMirrorIntent(chain);
    const recoveringForwardDevee = closureQualification && id === originalNomBForwardDeveeClosure.releaseId;
    if (recoveringForwardDevee) {
      requireCondition(group.length === chain.length && isOriginalNomBForwardDeveePendingChain(chain),
        'NOM_B_DEVEE_CLOSURE_ORIGINAL_CHANGED');
    }
    if (!recoveringForwardDevee && !recoveringReceivableMirror && !recoveringIdentity && !recoveringNomBStore && !recoveringDeveeInstall && !recoveringDeveeFixture && !closingDeveeQuickRemoval && !recoveringInvoiceTrigger && !recoveringNomBBridge) {
      unresolvedProduction += pendingOperations(chain).length;
    }
    evidence.push(...chain.map(row => row.payload));
  }
  evidence.sort((a,b) => a.releaseId.localeCompare(b.releaseId) || a.sequence - b.sequence);
  return { digest: handoverDigest(evidence), unresolvedProduction, ignoredQualification };
}

export async function readActiveHandover({ get, pendingPlan }) {
  const pins = handoverPins(), base = `/repos/${pins.repository}`;
  const [enabled, pointer] = await Promise.all(['FCOS_RAPID_RELEASE_ENABLED','FCOS_RAPID_RELEASE_HANDOVER_ID'].map(name => get(`${base}/actions/variables/${name}`)));
  if (!pointer && enabled?.value !== 'true') return null;
  requireCondition((enabled?.value === 'true' || pendingPlan && (!enabled || enabled.value === 'false')) && /^[1-9][0-9]*$/.test(pointer?.value || ''), 'HANDOVER_ACTIVE_POINTER_UNCERTAIN');
  const record = await get(`${base}/deployments/${pointer.value}`), p = record?.payload;
  requireCondition(record?.id === Number(pointer.value) && record?.creator?.login === pins.account
    && p?.kind === 'fcos_rapid_release_handover' && p.repository === pins.repository && p.projectId === pins.projectId && p.teamId === pins.teamId
    && /^[a-z0-9-]{8,96}$/.test(p.handoverId || '') && /^[a-f0-9]{64}$/.test(p.planHash || '')
    && /^[a-f0-9]{40}$/.test(p.controllerSha || '') && Number.isSafeInteger(p.databaseReceiptId) && p.databaseReceiptId > 0
    && /^[a-f0-9]{64}$/.test(p.nativeCoordinatorReadbackDigest || ''), 'HANDOVER_ACTIVE_RECEIPT_INVALID');
  // Recovery alone may observe the exact finalized pointer before enablement.
  // The caller must still match its native receipt to the locked private final.
  const pending = enabled?.value !== 'true';
  requireCondition(!pending || p.planHash === handoverDigest(pendingPlan) && handoverDigest(p.plan) === handoverDigest(pendingPlan), 'HANDOVER_ACTIVE_POINTER_UNCERTAIN');
  return { ...(pending ? { pendingActivation: true } : {}), deploymentId: record.id, handoverId: p.handoverId, planHash: p.planHash, controllerSha: p.controllerSha,
    databaseReceiptId: p.databaseReceiptId, nativeCoordinatorReadbackDigest: p.nativeCoordinatorReadbackDigest };
}

/** Download the exact native artifact, dropping credentials at GitHub's signed storage redirect. */
export async function readHandoverArtifactArchive({ path, token, fetchImpl = fetch }) {
  const base = `/repos/${handoverPins().repository}/actions/artifacts/`;
  requireCondition(typeof token === 'string' && token.length > 0 && typeof path === 'string'
    && path.startsWith(base) && /^[1-9][0-9]*\/zip$/.test(path.slice(base.length)), 'HANDOVER_ARTIFACT_TARGET_MISMATCH');
  const options = { redirect: 'manual', signal: AbortSignal.timeout(20000) };
  try {
    let response = await fetchImpl(`https://api.github.com${path}`, { ...options, headers: {
      authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' } });
    if (response.status === 302) {
      const url = new URL(response.headers.get('location'));
      requireCondition(url.protocol === 'https:' && !url.username && !url.password && !url.port && !url.hash
        && (/^productionresultssa[a-z0-9]+\.blob\.core\.windows\.net$/.test(url.hostname)
          || /^[a-z0-9-]+\.actions\.githubusercontent\.com$/.test(url.hostname)), 'HANDOVER_ARTIFACT_REDIRECT_REFUSED');
      response = await fetchImpl(url.href, { ...options, redirect: 'error' });
    }
    requireCondition(response.status === 200 && !response.redirected && response.body
      && (!response.headers.has('content-length') || /^\d+$/.test(response.headers.get('content-length'))
        && Number(response.headers.get('content-length')) <= 2097152), 'HANDOVER_ARTIFACT_DOWNLOAD_REFUSED');
    const chunks = []; let size = 0;
    for await (const chunk of response.body) {
      size += chunk.length; requireCondition(size <= 2097152, 'HANDOVER_ARTIFACT_DOWNLOAD_REFUSED'); chunks.push(Buffer.from(chunk));
    }
    requireCondition(size > 0, 'HANDOVER_ARTIFACT_DOWNLOAD_REFUSED'); return Buffer.concat(chunks, size);
  } catch { throw Error('HANDOVER_ARTIFACT_DOWNLOAD_REFUSED'); }
}

// Retry only a timed-out or interrupted read. A transport failure on a write
// preserves its uncertain outcome for the operation's original readback.
export function createHandoverGitHubRequest({ token, fetchImpl = fetch }) {
  const base = `/repos/${handoverPins().repository}`;
  return async function request(path, method = 'GET', body) {
    requireCondition(path === '/user' || path === '/users/github-actions%5Bbot%5D' || path.startsWith(`${base}/`) || path === base, 'HANDOVER_GITHUB_TARGET_MISMATCH');
    const attempts = method === 'GET' ? 2 : 1;
    for (let attempt = 1; attempt <= attempts; attempt++) {
      let response;
      try {
        response = await fetchImpl(`https://api.github.com${path}`, { method, redirect: 'error',
          headers: { authorization: `Bearer ${token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'X-GitHub-Api-Version': '2022-11-28' },
          ...(body === undefined ? {} : { body: JSON.stringify(body) }), signal: AbortSignal.timeout(20000) });
      } catch (error) {
        if (attempt < attempts && ['TimeoutError', 'TypeError'].includes(error.name)) continue;
        throw Error(method === 'GET' ? 'HANDOVER_GITHUB_READ_TRANSPORT_FAILED' : 'HANDOVER_GITHUB_WRITE_OUTCOME_UNKNOWN');
      }
      if (method === 'GET' && response.status === 404 && /\/actions\/(variables|workflows)\//.test(path)) return null;
      requireCondition(response.ok, 'HANDOVER_GITHUB_REQUEST_REFUSED');
      if (response.status === 204) return null;
      try { return await response.json(); }
      catch (error) {
        if (attempt < attempts && ['TimeoutError', 'TypeError'].includes(error.name)) continue;
        throw Error(method === 'GET' ? 'HANDOVER_GITHUB_READ_RESPONSE_FAILED' : 'HANDOVER_GITHUB_WRITE_OUTCOME_UNKNOWN');
      }
    }
  };
}

/** bootstrapContext={bootstrapPlan,authenticationRunId} is input, never authority.
 * Every admission re-reads native providers/artifact and the real read-only pg transaction.
 * A persisted handover plan's bootstrap reference overrides only the input context.
 */
export async function createHandoverAdapter({ plan, db, connection, env = process.env, applicationInventoryReport, bootstrapContext,
  fetchImpl = fetch, providerFactory = vercelProvider } = {}) {
  const pins = handoverPins(), token = env.FCOS_RAPID_HANDOVER_GITHUB_TOKEN;
  const base = `/repos/${pins.repository}`;
  const appReport = validateAdministratorApplicationInventory(plan?.applicationInventoryReport || applicationInventoryReport
    || (env.FCOS_HANDOVER_APP_INVENTORY_REPORT ? JSON.parse(readFileSync(resolve(env.FCOS_HANDOVER_APP_INVENTORY_REPORT), 'utf8')) : null));
  requireCondition(token && env.GITHUB_REPOSITORY === pins.repository, 'HANDOVER_GITHUB_CREDENTIAL_REQUIRED');
  const request = createHandoverGitHubRequest({ token, fetchImpl });
  const pages = async path => {
    const all = [];
    for (let page = 1; page <= 100; page++) {
      const response = await request(`${path}${path.includes('?') ? '&' : '?'}per_page=100&page=${page}`);
      const rows = Array.isArray(response) ? response : response.workflow_runs || response.workflows;
      requireCondition(Array.isArray(rows), 'HANDOVER_NATIVE_PAGE_INVALID'); all.push(...rows);
      if (rows.length < 100) return all;
    }
    throw Error('HANDOVER_NATIVE_PAGINATION_INCOMPLETE');
  };
  const manifestPath = resolve(env.FCOS_HANDOVER_ARTIFACT_DIRECTORY || 'artifact', 'manifest.json');
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')); validateManifest(manifest);
  const client = githubClient({ token, candidateSha: manifest.candidate.sha, actions: false, fetchImpl });
  const operator = await request('/user');
  requireCondition(operator.login === pins.account, 'HANDOVER_GITHUB_IDENTITY_MISMATCH');
  const bot = await request('/users/github-actions%5Bbot%5D');
  requireCondition(bot.login === 'github-actions[bot]' && Number.isSafeInteger(bot.id), 'HANDOVER_JOURNAL_BOT_IDENTITY_REQUIRED');
  let stagedQualification;
  const github = {
    get: path => request(path), pages,
    archive: path => readHandoverArtifactArchive({ path, token, fetchImpl }),
    async bootstrapAdmission({ plan: p } = {}) {
      const context = p?.bootstrap || plan?.bootstrap;
      const bootstrapPlan = context?.plan || bootstrapContext?.bootstrapPlan
        || (env.FCOS_HANDOVER_BOOTSTRAP_PLAN ? JSON.parse(readFileSync(resolve(env.FCOS_HANDOVER_BOOTSTRAP_PLAN), 'utf8')) : null);
      const authenticationRunId = context?.reference?.authentication?.runId || bootstrapContext?.authenticationRunId
        || Number(env.FCOS_HANDOVER_BOOTSTRAP_AUTH_RUN_ID);
      const successorPlan = context?.reference?.successor?.plan || bootstrapContext?.successorPlan;
      requireCondition(bootstrapPlan && (successorPlan || Number.isSafeInteger(authenticationRunId) && authenticationRunId > 0)
        && typeof provider.previewDeployment === 'function', 'HANDOVER_BOOTSTRAP_NATIVE_CONTEXT_REQUIRED');
      const verify = successorPlan ? verifyBootstrapSuccessorAdmission : verifyBootstrapAdmission;
      return verify({ bootstrapPlan, ...(successorPlan ? { successorPlan } : {}), controllerSha: p?.controllerSha || plan?.controllerSha || bootstrapPlan.controllerSha,
        authenticationRunId, github, vercel: { ...nativeVercel, deployment: id => provider.previewDeployment(id) },
        readDatabase: work => withHandoverReadOnlyTransaction({ db, connection }, work) });
    },
    async identity() {
      const repository = await request(base);
      requireCondition(repository.full_name === pins.repository && repository.permissions?.admin === true, 'HANDOVER_ADMIN_TARGET_REQUIRED');
      return { login: operator.login, repository: repository.full_name };
    },
    async execution() {
      requireCondition(env.GITHUB_ACTIONS === 'true' && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID || ''), 'HANDOVER_NATIVE_EXECUTION_REQUIRED');
      const jobs = await request(`${base}/actions/runs/${env.GITHUB_RUN_ID}/jobs?per_page=100`);
      const matches = jobs.jobs?.filter(job => job.name === 'handover-apply' && job.status === 'in_progress') || [];
      requireCondition(matches.length === 1, 'HANDOVER_NATIVE_JOB_REQUIRED');
      return { runId: Number(env.GITHUB_RUN_ID), jobId: matches[0].id };
    },
    async verifyNativePlan({ plan: p, planHash, run, job }) {
      const repository = await request(base);
      requireCondition(p.applicationInventoryReport && handoverDigest(validateAdministratorApplicationInventory(p.applicationInventoryReport)) === handoverDigest(appReport), 'HANDOVER_ADMIN_APP_REPORT_BINDING_REQUIRED');
      requireCondition(run.head_branch === repository.default_branch && run.run_attempt === 1 && job.name === 'handover-apply'
        && run.display_title === `FCOS rapid handover ${planHash} ${p.candidateSha}` && env.GITHUB_SHA === run.head_sha
        && digest(manifest) === env.FCOS_HANDOVER_MANIFEST_HASH && manifest.controllerSha === p.controllerSha
        && manifest.candidate.sha === p.candidateSha && manifest.build.buildId === p.buildId, 'HANDOVER_EXACT_NATIVE_PLAN_REQUIRED');
    },
    rapidJournalAudit: () => collectRapidJournalState({ pages, manifest, actorIds: [operator.id, bot.id] }),
    activeHandover: ({ pendingPlan } = {}) => readActiveHandover({ get: path => request(path), pendingPlan }),
    eventSubscribers: () => collectReviewedEventSubscribers({ pages, applicationInventoryReport: appReport }),
    qualification: async () => { requireCondition(stagedQualification, 'HANDOVER_QUALIFICATION_NOT_RUN'); return stagedQualification; },
    async findDeployment({ planHash, kind }) {
      const records = await pages(`${base}/deployments?environment=fcos-rapid-handover`);
      const matches = records.filter(item => item.payload?.kind === kind && item.payload.planHash === planHash);
      requireCondition(matches.length <= 1, 'HANDOVER_RECEIPT_AMBIGUOUS'); return matches[0] || null;
    },
    createDeployment: body => request(`${base}/deployments`, 'POST', body),
  };
  const provider = providerFactory({ manifest, github: client, env, outputDirectory: resolve(env.FCOS_HANDOVER_ARTIFACT_DIRECTORY || 'artifact', 'candidate') });
  // Read-only native methods exposed to the handover audit. No setup callback can promote a domain.
  const readVercel = async (read, code) => {
    try { return await read(); }
    catch (error) {
      if (/^[A-Z][A-Z_]+$/.test(error.code || error.message)) throw error;
      throw Error(code);
    }
  };
  const nativeVercel = {
    project: () => readVercel(() => provider.project(), 'HANDOVER_VERCEL_PROJECT_READ_FAILED'),
    currentProduction: async () => ({
      id: (await readVercel(() => provider.currentProduction(), 'HANDOVER_VERCEL_PRODUCTION_READ_FAILED')).id,
      alias: new URL(targets().origin).hostname, projectId: pins.projectId, teamId: pins.teamId }),
    deployment: id => provider.rawDeployment(id),
    configuration: async branch => {
      requireCondition(typeof provider.previewConfiguration === 'function', 'HANDOVER_BOOTSTRAP_NATIVE_CONFIGURATION_REQUIRED');
      return bootstrapSuccessorConfiguration({ ...(await provider.previewConfiguration(branch)), branch });
    },
  };
  return { github, vercel: nativeVercel,
    async qualifyStage({ plan: p, planHash, nativeReview, ownershipVerifier }) {
      const directory = resolve(env.FCOS_HANDOVER_ARTIFACT_DIRECTORY || 'artifact'); qualifyDownloadedArtifact(directory);
      const build = JSON.parse(readFileSync(resolve(directory, 'build.json'), 'utf8'));
      requireCondition(build.artifactDigest === p.artifactDigest && build.buildId === p.buildId, 'HANDOVER_QUALIFIED_ARTIFACT_MISMATCH');
      const buildRun = await request(`${base}/actions/runs/${env.FCOS_HANDOVER_BUILD_RUN_ID}`);
      const buildJobs = await request(`${base}/actions/runs/${buildRun.id}/jobs?per_page=100`);
      const workflowProof = await assertFrozenWorkflow({ github: client, controllerSha: p.controllerSha, dispatcherSha: buildRun.head_sha });
      assertNativeQualityProducer(buildRun, buildJobs, manifest, workflowProof);
      const stagedProvider = providerFactory({ manifest, github: client, env, outputDirectory: resolve(directory, 'candidate'),
        ownershipVerifier, handoverPlanHash: planHash });
      const journal = new DeploymentJournal({ github: client, releaseId: manifest.releaseId, manifestHash: digest(manifest),
        actorIds: [operator.id], otherReleaseActorIds: [operator.id, bot.id], handoverQualification: true,
        handoverControllerSha: manifest.controllerSha });
      const verifyStageBaseline = async () => {
        await journal.assertNoUnresolvedOtherRelease();
        await stagedProvider.assertOwnership({ phase: 'stage' });
        const current = await stagedProvider.currentProduction();
        assertHandoverLiveBaseline({ plan: p, manifest, current });
      };
      await stageRelease({ manifest, journal, provider: stagedProvider, build, verifyStageBaseline, handoverQualification: true,
        smoke: values => runStagedSmoke({ ...values, env, requireNormalRole: true }) });
      if (isCurrentPendingTraderBaselineQualification(manifest.releaseId)) {
        assertHandoverLiveBaseline({ plan: p, manifest, current: await stagedProvider.currentProduction() });
      }
      const events = (await journal.read()).map(row => row.payload), browser = events.filter(row => row.event === 'smoke.passed').at(-1)?.data;
      requireCondition(browser?.normalRole === true, 'HANDOVER_NORMAL_ROLE_QUALIFICATION_REQUIRED');
      stagedQualification = { runId: nativeReview.runId, planHash, controllerSha: p.controllerSha, candidateSha: p.candidateSha,
        buildId: p.buildId, artifactDigest: p.artifactDigest, deploymentId: browser.deploymentId, browser };
      return stagedQualification;
    },
    async retireOldWriters() {
      for (const name of OLD_RELEASE_VARIABLES) {
        const existing = await request(`${base}/actions/variables/${name}`);
        if (existing) await request(`${base}/actions/variables/${name}`, 'PATCH', { name, value: 'false' });
      }
      for (const name of OLD_RELEASE_WORKFLOWS) {
        const workflow = await request(`${base}/actions/workflows/${name}`);
        if (workflow && !workflow.state.startsWith('disabled')) await request(`${base}/actions/workflows/${workflow.id}/disable`, 'PUT');
      }
    },
    async activate(result) {
      const recovered = await readFinalizedHandover({ plan, db, connection, github, vercel: nativeVercel });
      requireCondition(recovered && (!result || result.phase === 'finalize' && result.planHash === recovered.planHash
        && result.deploymentId === recovered.deploymentId), 'HANDOVER_FINAL_RECEIPT_REQUIRED');
      for (const [name, value] of [['FCOS_RAPID_RELEASE_HANDOVER_ID', String(recovered.deploymentId)], ['FCOS_RAPID_RELEASE_ENABLED', 'true']]) {
        const existing = await request(`${base}/actions/variables/${name}`);
        if (existing?.value !== value) await request(existing ? `${base}/actions/variables/${name}` : `${base}/actions/variables`, existing ? 'PATCH' : 'POST', { name, value });
        requireCondition((await request(`${base}/actions/variables/${name}`))?.value === value, 'HANDOVER_ACTIVATION_READBACK_REQUIRED');
      }
      writeFileSync(resolve('handover-result.json'), `${JSON.stringify(recovered)}\n`, { mode: 0o600 });
      return recovered;
    },
  };
}
