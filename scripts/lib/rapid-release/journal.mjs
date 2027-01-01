import { isNomBForwardDeveeClosureQualification, isOriginalNomBForwardDeveePendingChain,
  nomBForwardDeveeClosureQualificationId, originalNomBForwardDeveeClosure } from './outlook-nom-b-forward-devee-closure-scope.mjs';
import { nomBForwardLive } from './outlook-nom-b-forward-stage-pin.mjs';
import { isOriginalBuyerReceivableMirrorIntent } from './buyer-receivable-mirror-recovery-pin.mjs';
import { canonical, digest, isSha, requireCondition, targets } from './contract.mjs';
import { isOriginalDeveeRollbackInstallChain, isOriginalDeveeQuickRemovalChain } from './outlook-devee-rollback-metadata.mjs';
import { isHistoricalDeveeFixtureCleanupChain } from './outlook-devee-rollback-historical-fixture.mjs';
import { NOM_B_DEVEE_INSTALL_STAGE_RECOVERY_ID, NOM_B_DEVEE_HISTORICAL_CLEANUP_ID,
  BUYER_RECEIVABLE_MIRROR_RECOVERY_QUALIFICATION_ID, NOM_B_DEVEE_QUICK_REMOVAL_CLOSURE_ID, INVOICE_TRIGGER_RECOVERY_QUALIFICATION_ID, NOM_B_BRIDGE_RECOVERY_QUALIFICATION_ID, NOM_B_STORE_OIDC_RECOVERY_QUALIFICATION_ID, NOM_B_EXPIRED_IDENTITY_RECOVERY_QUALIFICATION_ID } from './trade-fx-runtime-profile.mjs';
import { isOriginalInvoiceTriggerPendingChain } from './invoice-trigger-devee-recovery.mjs';
import { isOriginalNomBStorePendingChain } from './outlook-nom-b-oidc-recovery.mjs';
import { isOriginalNomBIdentityPendingChain } from './outlook-nom-b-identity-intent-recovery.mjs';
import { isOriginalNomBBridgePendingChain } from './nom-b-bridge-devee-recovery.mjs';

export const EVENT_TYPES = Object.freeze(['release.prepared', 'quality.passed', 'build.passed', 'stage.intent', 'stage.result',
  'smoke.passed', 'stage.pre_bootstrap_passed', 'approval.accepted', 'approval.reconfirmed', 'prerequisites.intent', 'prerequisites.database_submitting',
  'prerequisites.result', 'prerequisites.passed', 'prerequisites.smoke_passed', 'trade_fx.reporting_readiness', 'trade_fx.live_readiness', 'trade_fx.entry_activation.intent', 'trade_fx.entry_activation.result', 'trade_fx.reporting_grant.intent', 'trade_fx.reporting_grant.result', 'promote.intent', 'promote.result', 'production.activated', 'label.publish_requested', 'label.published', 'live.passed',
  'trade_fx.staff_grants.intent', 'trade_fx.staff_grants.result', 'trade_fx.finance_wait', 'trade_fx.cash_witness_verified', 'rollback.intent', 'rollback.result',
  'staff_payment.schedule.intent', 'staff_payment.schedule.result', 'staff_payment.enable.intent', 'staff_payment.enable.result',
  'staff_payment.cutover_verified', 'release.complete', 'release.terminated', 'obstacle.detected', 'repair.attempted', 'repair.verified',
  'repair.disabled', 'release.waiting', 'salesforce.checkpoint', 'salesforce.nom_b_bootstrap_adopted', 'handover.completed',
  'outlook_devee_fixture.intent', 'outlook_devee_fixture.result',
  'outlook_devee_rollback_rehearsal.started', 'outlook_devee_rollback_rehearsal.intent', 'outlook_devee_rollback_rehearsal.witness', 'outlook_devee_rollback_rehearsal.result',
  'outlook_devee_rollback_native.plan', 'outlook_devee_rollback_native.intent', 'outlook_devee_rollback_native.result',
  'outlook_devee_rollback_metadata.intent', 'outlook_devee_rollback_metadata.submitted', 'outlook_devee_rollback_metadata.result',
  'outlook_devee_pilot_access.intent', 'outlook_devee_pilot_access.result',
  'outlook_nom_b_devee_pilot_access.intent', 'outlook_nom_b_devee_pilot_access.result',
  'outlook_devee_pilot_access_window.intent', 'outlook_devee_pilot_access_window.result',
  'outlook_devee_scope_create.intent', 'outlook_devee_scope_create.result', 'outlook_devee_scope_delete.intent', 'outlook_devee_scope_delete.result',
  'outlook_nom_b_preview.intent', 'outlook_nom_b_preview.result',
  'outlook_nom_b_live_rehearsal.intent', 'outlook_nom_b_live_rehearsal.result', 'outlook_nom_b_live_rehearsal.denials', 'outlook_nom_b_rollback_actor_access.intent', 'outlook_nom_b_rollback_actor_access.result',
  'outlook_nom_b_isolated_host_oidc.intent', 'outlook_nom_b_isolated_host_oidc.result',
  'outlook_nom_b_protected_fixture.run', 'outlook_nom_b_protected_fixture.window', 'outlook_nom_b_isolated_host.intent', 'outlook_nom_b_isolated_host.result',
  'outlook_nom_b_production_fixture.intent', 'outlook_nom_b_production_fixture.result', 'outlook_nom_b_fixture_removal.prepared',
  'outlook_nom_b_fixture_operator.grant.intent', 'outlook_nom_b_fixture_operator.grant.applied',
  'outlook_nom_b_fixture_operator.revoke.requested', 'outlook_nom_b_fixture_operator.revoke.result',
  'outlook_devee_transaction.intent', 'outlook_devee_transaction.rollback', 'outlook_devee_transaction.result',
  'signing_setup.intent', 'signing_setup.result', 'signing_provider.intent', 'signing_provider.result',
  'nom_b_weekly_activation.intent', 'nom_b_weekly_activation.result', 'nom_b_weekly_setting.intent', 'nom_b_weekly_setting.result',
  'nom_b_weekly_stage.verified', 'nom_b_weekly_observation.verified', 'nom_b_weekly_live.verified', 'nom_b_weekly_configuration.verified', 'nom_b_weekly_recovery.admitted']);
const forbiddenKeys = /(?:password|token|secret|cookie|authorizationheader|databaseurl|financialrecords|customeremail)/i;
export function assertPublicPayload(value, depth = 0) {
  requireCondition(depth <= 20, 'JOURNAL_PAYLOAD_DEPTH');
  if (typeof value === 'string') requireCondition(value.length <= 16000 && !/(?:Bearer\s+|sk-proj-|sb_secret_|postgres(?:ql)?:\/\/|-----BEGIN .*PRIVATE KEY)/i.test(value), 'JOURNAL_PRIVATE_VALUE');
  if (value && typeof value === 'object') for (const [key, child] of Object.entries(value)) {
    requireCondition(!forbiddenKeys.test(key), 'JOURNAL_PRIVATE_FIELD'); assertPublicPayload(child, depth + 1);
  }
}
export function validateChain(records, manifestHash, releaseId) {
  const unique = new Map();
  for (const record of records) {
    const payload = record.payload;
    requireCondition(payload?.schemaVersion === 1 && payload.kind === 'fcos_rapid_release_event'
      && payload.manifestHash === manifestHash && payload.releaseId === releaseId && EVENT_TYPES.includes(payload.event), 'JOURNAL_RECORD_INVALID');
    const { recordHash, ...content } = payload;
    requireCondition(digest(content) === recordHash, 'JOURNAL_DIGEST_INVALID'); assertPublicPayload(payload);
    if (unique.has(recordHash)) requireCondition(canonical(unique.get(recordHash).payload) === canonical(payload), 'JOURNAL_DUPLICATE_CONFLICT');
    else unique.set(recordHash, record);
  }
  const chain = [...unique.values()].sort((a, b) => a.payload.sequence - b.payload.sequence);
  let previousHash = null;
  chain.forEach((record, index) => {
    requireCondition(record.payload.sequence === index && record.payload.previousHash === previousHash, 'JOURNAL_FORK_OR_GAP');
    previousHash = record.payload.recordHash;
  });
  return chain;
}
export class DeploymentJournal {
  constructor({ github, releaseId, manifestHash, actorIds, otherReleaseActorIds = actorIds, handoverQualification = false, handoverControllerSha }) {
    Object.assign(this, { github, releaseId, manifestHash, actorIds, otherReleaseActorIds, handoverQualification, handoverControllerSha });
  }
  async read() {
    const records = await this.github.pages(`/repos/${targets().repository}/deployments?environment=fcos-release-journal-v1&sha=${this.github.candidateSha}&per_page=100`);
    const own = records.filter(record => record.payload?.releaseId === this.releaseId);
    for (const record of own) requireCondition(this.actorIds.includes(record.creator?.id), 'JOURNAL_ACTOR_MISMATCH');
    return validateChain(own, this.manifestHash, this.releaseId);
  }
  async append(event, data, { expectedPreviousHash, idempotent = false } = {}) {
    requireCondition(EVENT_TYPES.includes(event), 'JOURNAL_EVENT_INVALID'); assertPublicPayload(data);
    const chain = await this.read(), last = chain.at(-1)?.payload.recordHash || null;
    if (expectedPreviousHash !== undefined) requireCondition(last === expectedPreviousHash, 'JOURNAL_ADVANCED');
    const find = entries => entries.find(entry => entry.payload.event === event
      && canonical(entry.payload.data) === canonical(data));
    const saved = idempotent ? find(chain) : undefined;
    if (saved) return saved;
    const content = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: this.releaseId,
      manifestHash: this.manifestHash, sequence: chain.length, previousHash: last, event, data };
    const payload = { ...content, recordHash: digest(content) };
    // Deployment OBJECT payloads retain recovery data; expiring statuses/artifacts are projections only.
    try {
      await this.github.write(`/repos/${targets().repository}/deployments`, {
        ref: this.github.candidateSha, task: 'fcos-release-journal', auto_merge: false,
        // This is an internal append-only record, not a deployment approval/check gate.
        // The executor independently verifies the exact native quality producer and final review.
        required_contexts: [], environment: 'fcos-release-journal-v1',
        production_environment: false, transient_environment: false, payload,
      });
      const written = (await this.read()).find(record => record.payload.recordHash === payload.recordHash);
      requireCondition(written, 'JOURNAL_WRITE_UNCERTAIN'); return written;
    } catch (error) {
      // A lost acknowledgement is read back; this method never retries the write.
      if (idempotent) {
        const recovered = find(await this.read());
        if (recovered) return recovered;
      }
      throw error;
    }
  }
  async checkpoint({ fingerprint, stage, operation, record, productionRunId }) {
    requireCondition(/^[a-f0-9]{64}$/.test(fingerprint || '')
      && ['devee', 'shared_mirror', 'qat', 'production'].includes(stage)
      && /^(?:validation|deployment|bootstrap|sales-support-correction|buyer-history-correction|publication|inventory-checkpoint|native-desktop-smoke|native-desktop-preflight|preparation|restoration-checkpoint|permission:[A-Za-z][A-Za-z0-9_]*)$/.test(operation || '')
      && (!['sales-support-correction', 'buyer-history-correction'].includes(operation) || stage !== 'shared_mirror')
      && record && typeof record === 'object' && !Array.isArray(record), 'SALESFORCE_CHECKPOINT_INVALID');
    const providerOperation = /^(?:validation|deployment|bootstrap|sales-support-correction|buyer-history-correction|publication|permission:)/.test(operation);
    const status = record.status;
    const correctionTerminal = ['sales-support-correction', 'buyer-history-correction'].includes(operation) && ['Failed', 'Canceled'].includes(status);
    if (correctionTerminal) {
      requireCondition(record.terminalOutcome === (status === 'Failed' ? 'failed_rolled_back' : 'canceled_rolled_back')
        && /^[a-f0-9]{64}$/u.test(record.reportDigest || '') && record.validationJobId === null
        && /^0Af[A-Za-z0-9]{15}$/u.test(record.jobId || ''), 'SALESFORCE_CORRECTION_TERMINAL_INVALID');
    }
    const outcome = !providerOperation || !status || ['observed', 'ready', 'awaiting-authorized-bootstrap', 'review-required'].includes(status)
      ? 'evidence'
      : status === 'Succeeded' || correctionTerminal || (operation === 'validation' && ['Failed', 'Canceled', 'Expired'].includes(status))
        ? 'resolved'
        : 'pending';
    const data = { fingerprint, stage, operation, outcome, evidenceDigest: digest(record),
      ...(correctionTerminal ? { terminalOutcome: record.terminalOutcome, reportDigest: record.reportDigest } : {}) };
    if (productionRunId !== undefined) {
      requireCondition(stage === 'production' && ['validation', 'deployment'].includes(operation)
        && Number.isSafeInteger(productionRunId) && productionRunId > 0, 'SALESFORCE_CHECKPOINT_RUN_INVALID');
      data.productionRunId = productionRunId;
    }
    if (record.terminalValidation === true) {
      requireCondition(operation === 'validation' && ['Failed', 'Canceled', 'Expired'].includes(status)
        && /^[a-f0-9]{64}$/u.test(record.reportDigest || '') && record.validationJobId === null,
      'SALESFORCE_TERMINAL_VALIDATION_INVALID');
      data.validationTerminal = { status, reportDigest: record.reportDigest };
    }
    if (record.mirrorIntent !== undefined) {
      const locator = record.mirrorIntent;
      requireCondition(stage === 'shared_mirror' && operation === 'publication' && status === 'submitting'
        && locator && Object.keys(locator).length === 4 && Number.isSafeInteger(locator.pullRequest) && locator.pullRequest > 0
        && /^[A-Za-z0-9][A-Za-z0-9._/-]{1,159}$/u.test(locator.branch || '')
        && locator.branch.split('/').every(part => part && part !== '.' && part !== '..')
        && /^[a-f0-9]{40}$/u.test(locator.parent || '') && /^[a-f0-9]{64}$/u.test(locator.changedPathsDigest || ''),
      'SALESFORCE_MIRROR_INTENT_LOCATOR_INVALID');
      data.mirrorIntent = locator;
    }
    if (operation === 'native-desktop-smoke') {
      const { runId, runAttempt, requestId, requestDigest, proofId, proofDigest, sourceTreeHash, inventoryHash,
        installedInventoryHash, finalInventoryReceiptDigest, caseSetDigest } = record;
      requireCondition(stage === 'devee' && status === 'observed'
        && [runId, runAttempt, requestId, proofId].every(id => Number.isSafeInteger(id) && id > 0)
        && requestId !== proofId
        && [requestDigest, proofDigest, sourceTreeHash, inventoryHash, installedInventoryHash, finalInventoryReceiptDigest, caseSetDigest]
          .every(hash => /^[a-f0-9]{64}$/u.test(hash || '')), 'DEVEE_DESKTOP_CHECKPOINT_INVALID');
      data.desktop = { runId, runAttempt, requestId, requestDigest, proofId, proofDigest, sourceTreeHash, inventoryHash,
        installedInventoryHash, finalInventoryReceiptDigest, caseSetDigest };
    }
    if (operation === 'native-desktop-preflight') {
      const { runId, proofId, proofDigest, finalInventoryReceiptDigest } = record;
      requireCondition(stage === 'devee' && status === 'observed' && Number.isSafeInteger(proofId) && proofId > 0
        && Number.isSafeInteger(runId) && runId > 0
        && [proofDigest, finalInventoryReceiptDigest].every(hash => /^[a-f0-9]{64}$/u.test(hash || '')),
      'EDITOR_PREFLIGHT_CHECKPOINT_INVALID');
      data.desktop = { runId, proofId, proofDigest, finalInventoryReceiptDigest };
    }
    if (['validation', 'deployment', 'bootstrap', 'sales-support-correction', 'buyer-history-correction'].includes(operation) && Object.hasOwn(record, 'jobId')) {
      const validJob = value => typeof value === 'string' && /^0Af[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/u.test(value);
      const { jobId, validationJobId, submittedAt } = record;
      const submitted = Date.parse(submittedAt);
      requireCondition((validJob(jobId) || (jobId === null && status === 'submitting'))
        && (validJob(validationJobId) || validationJobId === null)
        && Number.isFinite(submitted) && new Date(submitted).toISOString() === submittedAt,
      'SALESFORCE_CHECKPOINT_JOB_INVALID');
      data.job = { id: jobId, validationId: validationJobId, submittedAt };
      if (Object.hasOwn(record, 'method')) {
        requireCondition(operation === 'deployment' && ['devee', 'qat'].includes(stage)
          && record.method === 'sandbox_run_local_tests' && validJob(validationJobId),
        'SALESFORCE_CHECKPOINT_JOB_INVALID');
        data.job.method = record.method;
      }
      if (Object.hasOwn(record, 'packageSha256')) {
        requireCondition(/^[a-f0-9]{64}$/u.test(record.packageSha256 || '') && operation !== 'deployment',
          'SALESFORCE_CHECKPOINT_JOB_INVALID');
        data.job.packageSha256 = record.packageSha256;
      }
      if (Object.hasOwn(record, 'validationAdoption')) {
        const { originalArchiveSha256, nativeReportDigest } = record.validationAdoption;
        requireCondition(operation === 'validation' && stage === 'devee' && status === 'Succeeded'
          && validationJobId === null && validJob(jobId) && data.job.packageSha256
          && [originalArchiveSha256,nativeReportDigest].every(value => /^[a-f0-9]{64}$/u.test(value || '')),
        'SALESFORCE_VALIDATION_ADOPTION_INVALID');
        data.validationAdoption = { originalArchiveSha256, nativeReportDigest };
      }
    }
    if (operation.startsWith('permission:') && status === 'Succeeded') {
      const { name, orgId, prestate, addedByRelease } = record;
      requireCondition(stage !== 'shared_mirror' && operation === `permission:${name}`
        && /^00D[A-Za-z0-9]{15}$/u.test(orgId || '') && typeof prestate === 'boolean'
        && addedByRelease === !prestate, 'SALESFORCE_CHECKPOINT_PERMISSION_INVALID');
      data.permission = { name, orgId, prestate };
    }
    if (stage === 'shared_mirror' && operation === 'publication' && status === 'Succeeded' && record.result) {
      const { commit, pullRequest } = record.result;
      requireCondition(/^[a-f0-9]{40}$/u.test(commit || '') && Number.isSafeInteger(pullRequest?.number)
        && pullRequest.number > 0 && pullRequest.headRefOid === commit, 'SALESFORCE_CHECKPOINT_MIRROR_INVALID');
      data.mirror = { commit, pullRequest: pullRequest.number };
    }
    if (stage === 'production' && operation === 'preparation' && status === 'ready') {
      requireCondition(/^0Af[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/u.test(record.validationJobId || ''),
        'SALESFORCE_CHECKPOINT_PREPARATION_INVALID');
      data.preparation = { validationJobId: record.validationJobId };
    }
    if (stage === 'production' && operation === 'preparation' && status === 'awaiting-authorized-bootstrap') {
      const time = Date.parse(record.recordedAt);
      requireCondition(record.fingerprint === fingerprint && /^[a-f0-9]{64}$/u.test(record.bootstrapSha256 || '')
        && Number.isFinite(time) && new Date(time).toISOString() === record.recordedAt
        && !Object.hasOwn(record, 'validationJobId'), 'SALESFORCE_CHECKPOINT_PREPARATION_INVALID');
      data.preparation = { status, bootstrapSha256: record.bootstrapSha256, recordedAt: record.recordedAt };
    }
    return this.append('salesforce.checkpoint', data, { idempotent: true });
  }
  async readSalesforceCheckpoints(fingerprint) {
    requireCondition(/^[a-f0-9]{64}$/u.test(fingerprint || ''), 'SALESFORCE_CHECKPOINT_INVALID');
    const latest = new Map();
    for (const { payload: { event, data } } of await this.read()) {
      if (event !== 'salesforce.checkpoint' || data.fingerprint !== fingerprint) continue;
      latest.set(`${data.stage}:${data.operation}`, data);
    }
    return [...latest.values()];
  }
  async assertNoUnresolvedOtherRelease() {
    const records = await this.github.pages(`/repos/${targets().repository}/deployments?environment=fcos-release-journal-v1&per_page=100`);
    const releases = new Map();
    for (const record of records) {
      const p = record.payload;
      if (p?.kind !== 'fcos_rapid_release_event') continue;
      if (p.releaseId === this.releaseId) {
        requireCondition(isSha(record.sha) && record.sha === this.github.candidateSha
          && p.manifestHash === this.manifestHash, 'JOURNAL_RELEASE_ID_COLLISION');
        continue;
      }
      requireCondition(this.otherReleaseActorIds.includes(record.creator?.id), 'JOURNAL_ACTOR_MISMATCH');
      const group = releases.get(p.releaseId) || []; group.push(record); releases.set(p.releaseId, group);
    }
    const closureQualification = this.handoverQualification && isNomBForwardDeveeClosureQualification(this.releaseId);
    if (closureQualification) {
      requireCondition(this.releaseId === nomBForwardDeveeClosureQualificationId(this.handoverControllerSha)
        && this.github.candidateSha === nomBForwardLive.sha && releases.has(originalNomBForwardDeveeClosure.releaseId),
      'NOM_B_DEVEE_CLOSURE_QUALIFICATION_MISMATCH');
    }
    for (const [id, group] of releases) {
      const chain = validateChain(group, group[0].payload.manifestHash, id);
      if (closureQualification && id === originalNomBForwardDeveeClosure.releaseId) {
        requireCondition(group.length === chain.length && isOriginalNomBForwardDeveePendingChain(chain),
          'NOM_B_DEVEE_CLOSURE_ORIGINAL_CHANGED');
        continue;
      }
      if (this.handoverQualification
        && (this.releaseId === NOM_B_DEVEE_INSTALL_STAGE_RECOVERY_ID && isOriginalDeveeRollbackInstallChain(chain)
          || this.releaseId === NOM_B_DEVEE_HISTORICAL_CLEANUP_ID && isHistoricalDeveeFixtureCleanupChain(chain)
          || this.releaseId === NOM_B_DEVEE_QUICK_REMOVAL_CLOSURE_ID && isOriginalDeveeQuickRemovalChain(chain)
          || this.releaseId === BUYER_RECEIVABLE_MIRROR_RECOVERY_QUALIFICATION_ID && isOriginalBuyerReceivableMirrorIntent(chain)
          || this.releaseId === INVOICE_TRIGGER_RECOVERY_QUALIFICATION_ID && isOriginalInvoiceTriggerPendingChain(chain)
          || this.releaseId === NOM_B_BRIDGE_RECOVERY_QUALIFICATION_ID && isOriginalNomBBridgePendingChain(chain)
          || this.releaseId === NOM_B_STORE_OIDC_RECOVERY_QUALIFICATION_ID && isOriginalNomBStorePendingChain(chain)
          || this.releaseId === NOM_B_EXPIRED_IDENTITY_RECOVERY_QUALIFICATION_ID && isOriginalNomBIdentityPendingChain(chain))) continue;
      requireCondition(!pendingOperations(chain).length, 'EARLIER_RELEASE_OUTCOME_UNRESOLVED');
    }
  }
}
export function pendingOperations(chain) {
  const pending = new Map();
  for (const { payload: { event, data } } of chain) {
    if (event.endsWith('.intent')) pending.set(data.operationId, { event, data });
    if (event.endsWith('.result')) pending.delete(data.operationId);
    if (event === 'salesforce.checkpoint') {
      const key = `salesforce:${data.fingerprint}:${data.stage}:${data.operation}`;
      if (data.outcome === 'pending') pending.set(key, { event, data });
      if (data.outcome === 'resolved') pending.delete(key);
    }
  }
  return [...pending.values()];
}
export class MemoryJournal {
  constructor() { this.records = []; }
  async read() { return this.records; }
  async append(event, data) { assertPublicPayload(data); const record = { payload: { event, data } }; this.records.push(record); return record; }
  async assertNoUnresolvedOtherRelease() {}
}
