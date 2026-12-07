import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { canonical, digest, isDigest, requireCondition, targets } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { STAFF_PAYMENT_REPORTER_PREDECESSOR, STEM_FIXED_STAFF_PAYMENT_BASELINE, retainsStaffPaymentReporter, usesStaffPaymentReporterSuccessor, validateTradeFxRuntimeProfile, tradeFxRuntimeProfileBinding } from './trade-fx-runtime-profile.mjs';

const native = {
  repositoryId: 1278654816, ownerId: 265701760, botId: 41898282,
  workflowId: 442574755, runId: 47597245084, environmentId: 23178773471,
  environment: 'fcos-production-release',
  workflowPath: '.github/workflows/fcos-trade-fx-reporter-permission.yml',
  workflowBlob: '821ea3ab112b89a9774069d17100dfd9f7f95e56',
  dispatcher: '0eeca84f184a48f1e7e3ce780d0b7a629337a4e7',
  candidateSha: '8d4529ccefe9b15ddab2bcaa93c4f633555f860f',
  releaseId: 'metadata-8d4529cc-trade-fx-reporter-permission',
  manifestHash: 'fd3c5e83f864b2729c0c93c0ea39a10ad43dd209bd0e22f51115586d07771dbd',
  fingerprint: '45b8b43d6f9ef00544e25e14023a35c493e10c2115dfd001952a64e9af2928b4',
  tree: '4a4f89b20565389be4d36b7d54fa3c25c0752217df24202cf1a2a73817df79bc',
};
const recoveryRun = {
  runId: 47599243500, dispatcher: 'a7e609763aa540a1d26a1614795db4c14b84f060',
  workflowBlob: 'fe79e373f2a484d87cd8c4ef8df72cc6f496b4b6',
  scopeDigest: 'a4e77964046b1f66b1a736441896bed070c8c56053c46c60aede859dcab8c2d5',
  lastOriginalReceipt: 8319418328, originalMirrorIntentId: 8319407077,
  reusedDevee: { validation: [8319388834, 8319636883], deployment: [8319398916, 8319639781] },
  mirror: { commit: '8ce22beeb2648986e70c8dfc07fb9f7011e37e6c', pullRequest: 9 },
};
const production = fcosSalesforceEnvironment('production');
const cutoverSha = '36a13b88687d6308d607ba8d29ddb597b2489990';
const cutoverSource = 'b0debac19668c2513e013ce5b2e43c25fca06325adf93d65b93657f0a3a81201';
const cutoverLock = '9b3d6eb4824ea8688022b9ba249041e25c44b8cebc5443d59c55d8a2da5da378';
const previousSha = '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead';
const previousDeploymentId = 'dpl_CkxdTEzypv6R7L7HumJW6YvLrrAE';
const permissionSetName = 'Fcos_Trading_FX_Cash_Report_Reader';
const journalEnvironment = 'fcos-release-journal-v1';
const operationId = native.releaseId + '-salesforce';
const phases = [
  'devee:validation', 'devee:deployment', 'shared_mirror:publication',
  'qat:validation', 'qat:deployment', 'production:validation', 'production:deployment',
];
const mirrorPhase = 'shared_mirror:publication';
const stages = ['devee', 'qat', 'production'];
const expectedObjectNames = ['Trade_Cash_Event__c', 'Trade_Cash_Valuation__c'];
const expectedFieldNames = [
  'Cash_HKD_Amount__c', 'Cash_Native_Amount__c', 'Cash_USD_Amount__c', 'Currency__c', 'FX_Native_Currency__c',
  'FX_Rate__c', 'FX_Revision__c', 'FX_Valuation_Basis__c', 'Payment_Date__c',
].map(field => 'Trade_Cash_Event__c.' + field);
const lineageError = 'TRADE_FX_DEDICATED_PERMISSION_LINEAGE_UNVERIFIED';
const scopeError = 'TRADE_FX_DEDICATED_PERMISSION_SCOPE_UNVERIFIED';

const positiveId = value => Number.isSafeInteger(value) && value > 0;
const salesforceJobId = value => typeof value === 'string' && /^0Af[A-Za-z0-9]{12}(?:[A-Za-z0-9]{3})?$/u.test(value);
const phaseOf = ({ payload: { data } }) => `${data.stage}:${data.operation}`;
const same = (left, right) => canonical(left) === canonical(right);

function verifyNativeRun({ run, jobs, reviews, workflow, account, pin, conclusion }) {
  const isOwner = value => value?.id === native.ownerId && value.login === account;
  requireCondition(run?.id === pin.runId && run.workflow_id === native.workflowId && run.head_sha === pin.dispatcher
    && run.repository?.id === native.repositoryId && run.head_repository?.id === native.repositoryId
    && run.head_branch === 'main' && run.path?.split('@')[0] === native.workflowPath
    && run.event === 'workflow_dispatch' && run.status === 'completed' && run.conclusion === conclusion
    && run.run_attempt === 1 && isOwner(run.actor) && isOwner(run.triggering_actor)
    && workflow?.type === 'file' && workflow.sha === pin.workflowBlob, lineageError);
  requireCondition(jobs?.total_count === 2 && jobs.jobs?.length === 2 && jobs.jobs[0].id !== jobs.jobs[1].id
    && jobs.jobs.every(job => positiveId(job.id) && job.run_id === pin.runId && job.run_attempt === 1
      && job.head_sha === pin.dispatcher && job.status === 'completed'
      && Date.parse(job.started_at) >= Date.parse(run.created_at) && Date.parse(job.completed_at) >= Date.parse(job.started_at)), lineageError);
  const qualification = jobs.jobs.find(job => job.name === 'qualify');
  const deployment = jobs.jobs.find(job => job.name === 'go-live-salesforce-only');
  requireCondition(qualification?.conclusion === 'success' && deployment?.conclusion === conclusion
    && Date.parse(qualification.completed_at) <= Date.parse(deployment.started_at)
    && Array.isArray(reviews) && reviews.filter(review => review.state === 'approved' && isOwner(review.user)
      && review.environments?.some(item => item.id === native.environmentId && item.name === native.environment)).length === 1, lineageError);
  return { qualification, deployment };
}

function verifySalesforceOperation(rows, operation) {
  const [before, confirmed, resolved, ...readbacks] = rows.map(row => row.payload.data);
  const devee = before.stage === 'devee';
  requireCondition((devee ? rows.length >= 4 && rows.length <= 6 : rows.length === 3) && before.outcome === 'pending' && before.job?.id === null
    && confirmed.outcome === 'pending' && salesforceJobId(confirmed.job?.id)
    && resolved.outcome === 'resolved' && same(confirmed.job, resolved.job)
    && before.job.validationId === resolved.job.validationId && before.job.submittedAt === resolved.job.submittedAt
    && Number.isFinite(Date.parse(resolved.job.submittedAt))
    && (operation === 'validation' ? resolved.job.validationId === null && isDigest(resolved.job.packageSha256)
      && before.job.packageSha256 === resolved.job.packageSha256
      : salesforceJobId(resolved.job.validationId) && resolved.job.packageSha256 === undefined), lineageError);
  if (devee) {
    requireCondition(same(rows.slice(2, 4).map(row => row.id), recoveryRun.reusedDevee[operation])
      && readbacks.every(readback => readback.outcome === 'resolved' && same(readback.job, resolved.job)), lineageError);
  }
  return rows.at(-1);
}

function verifyPermissionHistory(records, { run, deployment, recovery, resumeDeployment, account }) {
  const belongsToJob = (row, job) => Date.parse(row.created_at) >= Date.parse(job.started_at)
    && Date.parse(row.created_at) <= Date.parse(job.completed_at);
  const owned = records.filter(row => row.payload?.releaseId === native.releaseId);
  requireCondition(owned.length > 3 && new Set(owned.map(row => row.id)).size === owned.length
    && owned.every(row => positiveId(row.id) && row.creator?.id === native.botId && row.creator.login === 'github-actions[bot]'
      && row.sha === native.candidateSha && row.ref === native.candidateSha && row.environment === journalEnvironment
      && row.task === 'fcos-release-journal' && row.repository_url === 'https://api.github.com/repos/' + targets().repository),
    lineageError);
  const chain = validateChain(owned, native.manifestHash, native.releaseId);
  requireCondition(chain.length === owned.length && pendingOperations(chain).length === 0, lineageError);
  const boundary = chain.findIndex(row => row.id === recoveryRun.lastOriginalReceipt);
  requireCondition(boundary >= 5 && boundary < chain.length - 2
    && chain.slice(0, boundary + 1).every(row => belongsToJob(row, deployment))
    && chain.slice(boundary + 1).every(row => belongsToJob(row, resumeDeployment))
    && chain[boundary].payload.data?.stage === 'production'
    && chain[boundary].payload.data.operation === 'restoration-checkpoint'
    && chain[boundary + 1].payload.data?.stage === 'shared_mirror'
    && chain[boundary + 1].payload.data.operation === 'publication'
    && chain[boundary + 1].payload.data.outcome === 'resolved', lineageError);
  const [approval, intent] = chain;
  const completion = chain.at(-1);
  requireCondition(approval.payload.event === 'approval.accepted' && same(approval.payload.data, {
    manifestHash: native.manifestHash, nativeReviewVerified: true, reviewer: account, approvedAt: run.created_at,
    runId: native.runId, runAttempt: 1, environment: native.environment, effect: 'deploy-reporter-permission-metadata-only',
    dispatcherSha: native.dispatcher, candidateSha: native.candidateSha, fingerprint: native.fingerprint,
  }) && intent.payload.event === 'prerequisites.intent' && same(intent.payload.data, {
    operationId, runId: native.runId, runAttempt: 1, fingerprint: native.fingerprint, sourceTreeHash: native.tree,
  }) && completion.payload.event === 'prerequisites.result', lineageError);

  const checkpoints = chain.slice(2, -1);
  requireCondition(checkpoints.every(row => row.payload.event === 'salesforce.checkpoint'
    && row.payload.data?.fingerprint === native.fingerprint && isDigest(row.payload.data.evidenceDigest)
    && (phases.includes(phaseOf(row)) || row.payload.data.outcome === 'evidence'
      && (stages.includes(row.payload.data.stage) && row.payload.data.operation === 'inventory-checkpoint'
        || phaseOf(row) === 'production:preparation'
        || row.id === recoveryRun.lastOriginalReceipt && phaseOf(row) === 'production:restoration-checkpoint'))), lineageError);
  const providerCheckpoints = checkpoints.filter(row => phases.includes(phaseOf(row)));
  const inventories = checkpoints.filter(row => row.payload.data.operation === 'inventory-checkpoint');
  requireCondition(same(inventories.map(row => row.payload.data.stage), [...stages, ...stages])
    && inventories[2].payload.sequence < providerCheckpoints[0]?.payload.sequence
    && inventories[3].payload.sequence > chain[boundary + 1].payload.sequence, lineageError);

  let previousFirstResult = intent.payload.sequence;
  const completed = new Map();
  for (const phase of phases) {
    const rows = providerCheckpoints.filter(row => phaseOf(row) === phase);
    requireCondition(rows[0]?.payload.sequence > previousFirstResult, lineageError);
    if (phase === mirrorPhase) {
      const [pending, first, ...rechecks] = rows;
      const mirror = first?.payload.data.mirror;
      requireCondition(pending.id === recoveryRun.originalMirrorIntentId && pending.payload.data.outcome === 'pending'
        && !pending.payload.data.mirror && same(mirror, recoveryRun.mirror)
        && [first, ...rechecks].every(row => row.payload.data.outcome === 'resolved' && same(row.payload.data.mirror, mirror)), lineageError);
      previousFirstResult = first.payload.sequence;
      completed.set(phase, rows.at(-1));
    } else {
      const resolved = verifySalesforceOperation(rows, rows[0].payload.data.operation);
      previousFirstResult = rows[2].payload.sequence;
      completed.set(phase, resolved);
    }
  }
  const claimedJobs = new Set();
  for (const stage of stages) {
    const validation = completed.get(`${stage}:validation`).payload.data.job;
    const deployed = completed.get(`${stage}:deployment`).payload.data.job;
    requireCondition(deployed.validationId === validation.id && Date.parse(deployed.submittedAt) >= Date.parse(validation.submittedAt), lineageError);
    claimedJobs.add(validation.id);
    claimedJobs.add(deployed.id);
  }
  requireCondition(claimedJobs.size === stages.length * 2, lineageError);
  const preparations = checkpoints.filter(row => phaseOf(row) === 'production:preparation');
  const productionValidation = completed.get('production:validation');
  const productionDeployment = completed.get('production:deployment');
  requireCondition(preparations.length === 1
    && preparations[0].payload.data.preparation?.validationJobId === productionValidation.payload.data.job.id
    && preparations[0].payload.sequence > productionValidation.payload.sequence
    && preparations[0].payload.sequence < productionDeployment.payload.sequence, lineageError);

  const operations = [...completed].map(([phase, row]) => ({ operationId: 'salesforce:' + phase,
    evidenceDigest: row.payload.data.evidenceDigest, verified: true, intentRecorded: true }));
  requireCondition(same(completion.payload.data, { operationId, outcome: 'applied', recovery: {
    originalRunId: native.runId, originalMirrorIntentId: recoveryRun.originalMirrorIntentId,
    runId: recoveryRun.runId, runAttempt: 1, authorizedAt: recovery.created_at, scopeDigest: recoveryRun.scopeDigest,
  }, result: {
    passed: true, manifestHash: native.manifestHash, backwardCompatible: true, completedOperations: operations,
    salesforce: { order: 'devee-mirror-qat-production', mirrorVerified: true, sourceTreeHash: native.tree, fingerprint: native.fingerprint },
  } }), lineageError);
  return {
    approvalId: approval.id, intentId: intent.id, completionId: completion.id, completionHash: completion.payload.recordHash,
    operations: [...completed].map(([phase, row]) => ({ phase, receiptId: row.id, evidenceDigest: row.payload.data.evidenceDigest,
      ...(phase === mirrorPhase ? { mirror: row.payload.data.mirror } : { jobId: row.payload.data.job.id }) })),
  };
}

function verifyPermissionScope(scope, now = Date.now()) {
  const observed = Date.parse(scope?.observedAt);
  requireCondition(scope?.orgId === production.orgId && scope.isSandbox === false && scope.permissionSetName === permissionSetName
    && typeof scope.permissionSetId === 'string' && /^0PS[A-Za-z0-9]{15}$/u.test(scope.permissionSetId)
    && scope.readOnly === true && scope.complete === true
    && scope.broadPermissionsDenied === true && scope.businessWrites === 0
    && Number.isFinite(observed) && new Date(observed).toISOString() === scope.observedAt
    && observed <= now && now - observed <= 5 * 60_000, scopeError);
  requireCondition(Array.isArray(scope.objects) && scope.objects.length === expectedObjectNames.length
    && expectedObjectNames.every((name, index) => scope.objects.filter(row => row?.name === name && row.read === true
      && row.create === false && row.edit === false && row.delete === false && row.modifyAllRecords === false
      && row.viewAllFields === false && row.viewAllRecords === (index === 0)).length === 1)
    && Array.isArray(scope.fields) && scope.fields.length === expectedFieldNames.length
    && expectedFieldNames.every(name => scope.fields.filter(row => row?.name === name && row.readable === true && row.editable === false).length === 1),
  scopeError);
  return { permissionSetId: scope.permissionSetId, observedAt: scope.observedAt,
    scopeDigest: digest({ kind: 'fcos-trade-fx-reporter-permission-catalog/v1', orgId: scope.orgId, permissionSetName,
      permissionSetId: scope.permissionSetId, readOnly: true, broadPermissionsDenied: true,
      objects: expectedObjectNames.map((name, index) => ({ name, read: true, create: false, edit: false, delete: false,
        modifyAllRecords: false, viewAllFields: false, viewAllRecords: index === 0 })),
      fields: expectedFieldNames.map(name => ({ name, readable: true, editable: false })) }) };
}

export async function verifyStaffPaymentReporterPredecessor({ github, manifest }) {
  validateTradeFxRuntimeProfile(manifest.runtimeProfile, manifest);
  requireCondition(usesStaffPaymentReporterSuccessor(manifest) || retainsStaffPaymentReporter(manifest), lineageError);
  const original = STAFF_PAYMENT_REPORTER_PREDECESSOR;
  const { repository, account } = targets();
  const endpoint = '/repos/' + repository;
  const [run, records] = await Promise.all([
    github.read(endpoint + '/actions/runs/47611847764'),
    github.pages(`${endpoint}/deployments?environment=${journalEnvironment}&sha=${original.sha}&per_page=100`),
  ]);
  requireCondition(run?.id === 47611847764 && run.repository?.id === native.repositoryId
    && run.actor?.login === account && run.actor.id === native.ownerId && run.head_branch === 'main'
    && run.head_sha === 'd60dd605d13f7d1b36263c4ba6f7cfeea239ba4a' && run.event === 'workflow_dispatch'
    && run.path === '.github/workflows/fcos-rapid-release.yml' && run.run_attempt === 1
    && run.display_title === `FCOS rapid resume ${original.manifestHash} ${original.sha}`
    && run.status === 'completed' && run.conclusion === 'success', lineageError);
  const owned = records.filter(row => row.payload?.releaseId === original.releaseId);
  const chain = validateChain(owned, original.manifestHash, original.releaseId);
  requireCondition(owned.length === chain.length && !pendingOperations(chain).length, lineageError);
  function event(id, name) {
    const row = chain.find(item => item.id === id);
    requireCondition(row?.payload.event === name && row.sha === original.sha && row.ref === original.sha
      && row.creator?.id === native.botId && row.creator.login === 'github-actions[bot]'
      && row.environment === journalEnvironment && row.task === 'fcos-release-journal'
      && row.repository_url === 'https://api.github.com/repos/' + repository, lineageError);
    return row.payload.data;
  }
  const approval = event(8321258436, 'approval.accepted');
  const promotion = event(8321262264, 'promote.result');
  const live = event(8321318771, 'live.passed');
  const complete = event(8321318861, 'release.complete');
  const config = tradeFxRuntimeProfileBinding(manifest);
  const exact = proof => proof?.deploymentId === original.deploymentId && proof.buildId === original.buildId;
  requireCondition(exact(approval) && approval.candidateSha === original.sha && approval.nativeReviewVerified === true
    && approval.manifestHash === original.manifestHash && approval.reviewer === account && approval.runId === run.id
    && approval.environment === 'fcos-production-release' && promotion.outcome === 'applied'
    && promotion.operationId === original.releaseId + '-promote' && promotion.result?.state === 'READY'
    && promotion.result.target === 'production' && promotion.result.id === original.deploymentId
    && promotion.result.sha === original.sha && promotion.result.buildId === original.buildId
    && promotion.result.manifestHash === original.manifestHash
    && promotion.result.tradeFxRuntimeDigest === config.tradeFxRuntimeDigest
    && promotion.result.tradeFxReporterDigest === config.tradeFxReporterDigest
    && exact(live) && live.observationMs >= 300000 && live.businessWrites === 0
    && complete.deploymentId === original.deploymentId, lineageError);
  const reporter = live.tradeFxDedicatedReporter;
  requireCondition(exact(reporter) && reporter.phase === 'live' && reporter.orgId === production.orgId
    && reporter.manifestHash === original.manifestHash && reporter.candidateSha === original.sha
    && reporter.actorHash === original.reportingActorHash && reporter.permissionScopeDigest === original.permissionScopeDigest
    && reporter.signedReadVerified === true && reporter.permissionsReadOnlyVerified === true
    && reporter.reportReadComplete === true && reporter.businessWrites === 0, lineageError);
  return { predecessorReleaseId: original.releaseId, predecessorManifestHash: original.manifestHash,
    predecessorLiveReceipt: 8321318771, predecessorCompletionReceipt: 8321318861 };
}

export async function verifyRetainedStaffPaymentCutover(github, manifest) {
  requireCondition(retainsStaffPaymentReporter(manifest), lineageError);
  const baseline = STEM_FIXED_STAFF_PAYMENT_BASELINE;
  const { repository, account } = targets();
  const releaseId = 'rapid-e377f61efdbf-fx-staff-payment-stage-recovery';
  const endpoint = '/repos/' + repository;
  const [run, records] = await Promise.all([
    github.read(endpoint + '/actions/runs/47669714136'),
    github.pages(endpoint + '/deployments?environment=' + journalEnvironment + '&sha=' + baseline.sha + '&per_page=100'),
  ]);
  requireCondition(run?.id === 47669714136 && run.repository?.id === native.repositoryId
    && run.actor?.id === native.ownerId && run.actor.login === account && run.head_branch === 'main'
    && run.event === 'workflow_dispatch' && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'success'
    && run.path === '.github/workflows/fcos-rapid-release.yml'
    && run.display_title === `FCOS rapid resume ${baseline.manifestHash} ${baseline.sha}`, lineageError);
  const owned = records.filter(row => row.payload?.releaseId === releaseId);
  requireCondition(owned.every(row => row?.sha === baseline.sha && row.ref === baseline.sha
    && row.creator?.id === native.botId && row.creator.login === 'github-actions[bot]'
    && row.environment === journalEnvironment && row.task === 'fcos-release-journal'
    && row.repository_url === 'https://api.github.com/repos/' + repository), lineageError);
  const chain = validateChain(owned, baseline.manifestHash, releaseId);
  const find = (id, name) => {
    const row = chain.find(item => item.id === id);
    requireCondition(row?.payload.event === name, lineageError);
    return row.payload.data;
  };
  requireCondition(chain.at(-1)?.id === 8328997677 && !pendingOperations(chain).length, lineageError);
  const cutover = find(8328902963, 'staff_payment.cutover_verified');
  const promotion = find(8328908224, 'promote.result');
  const live = find(8328983381, 'live.passed');
  const complete = find(8328983576, 'release.complete');
  const binding = tradeFxRuntimeProfileBinding(manifest);
  requireCondition(cutover.manifestHash === baseline.manifestHash && cutover.deploymentId === baseline.deploymentId
    && cutover.orgId === production.orgId && cutover.hourlyJobVerified === true && cutover.flagVerified === true
    && cutover.reporterGetVerified === true && cutover.reporterUnauthenticatedGetDenied === true && cutover.businessWrites === 0
    && promotion.outcome === 'applied' && promotion.result?.id === baseline.deploymentId
    && promotion.result.sha === baseline.sha && promotion.result.manifestHash === baseline.manifestHash
    && promotion.result.buildId === cutover.buildId
    && promotion.result.tradeFxRuntimeDigest === binding.tradeFxRuntimeDigest
    && promotion.result.tradeFxReporterDigest === binding.tradeFxReporterDigest
    && live.deploymentId === baseline.deploymentId && live.buildId === cutover.buildId && live.observationMs >= 300_000
    && live.passed === true && live.businessWrites === 0 && complete.deploymentId === baseline.deploymentId, lineageError);
  return { staffPaymentCutoverReceipt: 8328902963, staffPaymentCompletionReceipt: 8328983576 };
}

export async function verifyDedicatedReporterPermissionHistory({ github, productionManifest }) {
  const retained = productionManifest?.runtimeProfile && retainsStaffPaymentReporter(productionManifest);
  const successor = retained || productionManifest?.runtimeProfile && usesStaffPaymentReporterSuccessor(productionManifest);
  requireCondition(successor || (productionManifest?.candidate?.sha === cutoverSha && productionManifest.candidate.sourceDigest === cutoverSource
    && productionManifest.candidate.lockDigest === cutoverLock && productionManifest.previous?.sha === previousSha
    && productionManifest.previous.deploymentId === previousDeploymentId && isDigest(productionManifest.build?.buildId)
    && productionManifest.authorization?.financialAuthority === false && productionManifest.selection?.salesforce === false
    && productionManifest.selection.database === false && productionManifest.prerequisites === null), lineageError);
  const { repository, account } = targets();
  const { repo, user } = await github.identity();
  requireCondition(repo?.id === native.repositoryId && repo.full_name === repository && repo.owner?.id === native.ownerId
    && repo.owner.login === account && repo.default_branch === 'main' && !repo.archived
    && (user?.id === native.botId && user.login === 'github-actions[bot]' || user?.id === native.ownerId && user.login === account), lineageError);
  const endpoint = '/repos/' + repository;
  async function readRun(pin, conclusion) {
    const runPath = `${endpoint}/actions/runs/${pin.runId}`;
    const [run, jobs, reviews, workflow] = await Promise.all([
      github.read(runPath), github.read(`${runPath}/attempts/1/jobs?per_page=100`), github.read(`${runPath}/approvals`),
      github.read(`${endpoint}/contents/${native.workflowPath}?ref=${pin.dispatcher}`),
    ]);
    return { run, ...verifyNativeRun({ run, jobs, reviews, workflow, account, pin, conclusion }) };
  }
  const [original, resumed, records, predecessor, retainedCutover] = await Promise.all([
    readRun(native, 'failure'), readRun(recoveryRun, 'success'),
    github.pages(`${endpoint}/deployments?environment=${journalEnvironment}&sha=${native.candidateSha}&per_page=100`),
    successor ? verifyStaffPaymentReporterPredecessor({ github, manifest: productionManifest }) : undefined,
    retained ? verifyRetainedStaffPaymentCutover(github, productionManifest) : undefined,
  ]);
  const history = verifyPermissionHistory(records, { run: original.run, deployment: original.deployment,
    recovery: resumed.run, resumeDeployment: resumed.deployment, account });
  const proof = {
    kind: 'fcos-trade-fx-dedicated-permission-history/v1', manifestHash: digest(productionManifest),
    candidateSha: productionManifest.candidate.sha, buildId: productionManifest.build.buildId, orgId: production.orgId, permissionSetName,
    ...predecessor, ...retainedCutover,
    metadataCandidateSha: native.candidateSha, metadataManifestHash: native.manifestHash, fingerprint: native.fingerprint,
    sourceTreeHash: native.tree, runId: recoveryRun.runId, runAttempt: 1, qualificationJobId: resumed.qualification.id,
    promotionJobId: resumed.deployment.id, originalRunId: native.runId, ...history, businessWrites: 0,
  };
  return { ...proof, historyDigest: digest(proof) };
}

/** The injected reader must return a fresh complete permission catalog from the exact Production org. */
export async function verifyDedicatedReporterPermissionLineage({ github, productionManifest, readCurrentPermissionScope }) {
  requireCondition(typeof readCurrentPermissionScope === 'function', scopeError);
  const history = await verifyDedicatedReporterPermissionHistory({ github, productionManifest });
  const scope = verifyPermissionScope(await readCurrentPermissionScope({ orgId: production.orgId, permissionSetName }));
  if (productionManifest?.runtimeProfile && (usesStaffPaymentReporterSuccessor(productionManifest) || retainsStaffPaymentReporter(productionManifest))) {
    requireCondition(scope.scopeDigest === STAFF_PAYMENT_REPORTER_PREDECESSOR.permissionScopeDigest, scopeError);
  }
  const proof = { ...history, kind: 'fcos-trade-fx-dedicated-permission-lineage/v1', ...scope, permissionsReadOnlyVerified: true };
  return { ...proof, proofDigest: digest(proof) };
}
