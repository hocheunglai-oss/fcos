import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';
import { assertReviewedJobReport, assertReviewedMirror, reviewedJobExpectations,
  verifyReviewedOrgInventory } from '../salesforce-reviewed-release.mjs';
import { digest, isDigest, requireCondition, validateManifest } from './contract.mjs';
import { isStaffPaymentStageRecovery } from './staff-payment-cutover-policy.mjs';
import { readStaffPaymentTerminalHistory, staffPaymentTerminalOriginal } from './staff-payment-terminal-closure.mjs';

const policy = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');
const jobOperations = ['bootstrap', 'validation', 'deployment'];
const mirrorOperationId = 'salesforce:shared_mirror:publication';
const nativeJobs = {
  devee: [[8326680932, '0AfHF000007NAlp0AG'], [8326765332, '0AfHF000007NBoL0AW'], [8326766630, '0AfHF000007NBrZ0AW']],
  qat: [[8326691385, '0AfBh000006pZebKAE'], [8326818418, '0AfBh000006pZgDKAU'], [8326819645, '0AfBh000006pZptKAE']],
  production: [[8326858466, '0Affu000001DctJCAS'], [8326866887, '0Affu000001DcuvCAC'], [8326888214, '0Affu000001Dcy9CAC']],
};
const originalMirror = { commit: '62d731f1800fe927914e56801021bcc0bc3bba44', pullRequest: 9 };
const mirrorCheckpointId = 8326939516;
const workflowActor = row => row?.creator?.login === 'github-actions[bot]' && row.creator.id === staffPaymentTerminalOriginal.botId;

export async function readStaffPaymentSalesforceAdoption({ manifest, reviewed, github, dispatcherSha }) {
  validateManifest(manifest);
  const plan = manifest.prerequisites?.plan;
  requireCondition(isStaffPaymentStageRecovery(manifest) && manifest.selection.salesforce === true
    && manifest.selection.database === false && plan?.mirrorPublication === 'local-collaborator'
    && plan.deferSchemaDependentSmoke === false && plan.staffPaymentOption1?.activation?.dispatcherSha === dispatcherSha,
  'STAFF_PAYMENT_SALESFORCE_ADOPTION_SCOPE_CHANGED');
  const history = await readStaffPaymentTerminalHistory(github);
  return staffPaymentSalesforceCheckpoints({ manifest, reviewed, history });
}

export function staffPaymentSalesforceCheckpoints({ manifest, reviewed, history }) {
  const { chain, receipt } = history;
  const passed = chain.find(row => row.id === receipt?.payload?.data?.prerequisitesRecordId);
  const plan = history.manifest.prerequisites.plan;
  const data = passed?.payload.data;
  const expected = { order: 'devee-mirror-qat-production', mirrorVerified: true,
    sourceTreeHash: reviewed.binding.sourceTreeHash, fingerprint: reviewed.fingerprint };
  requireCondition(isStaffPaymentStageRecovery(manifest)
    && Number.isSafeInteger(receipt?.id) && receipt.id === manifest.prerequisites.plan.staffPaymentPrerequisitesAdoptionReceiptId
    && manifest.controllerSha !== history.manifest.controllerSha
    && digest(manifest.candidate) === digest(history.manifest.candidate)
    && digest(manifest.build) === digest(history.manifest.build)
    && plan.salesforceSourceTreeHash === expected.sourceTreeHash && plan.salesforceFingerprint === expected.fingerprint
    && workflowActor(passed) && passed.payload.event === 'prerequisites.passed'
    && passed.payload.recordHash === receipt.payload.data.prerequisitesRecordHash
    && data?.manifestHash === digest(history.manifest) && data.passed === true && data.backwardCompatible === true
    && digest(data.salesforce) === digest(expected)
    && reviewed.binding.permissionSets.length === 0 && reviewed.review.bootstrap.permissionSets.length === 0
    && Array.isArray(data.completedOperations) && data.completedOperations.length === 10,
  'STAFF_PAYMENT_SALESFORCE_ORIGINAL_RESULT_CHANGED');
  const result = chain[passed.payload.sequence - 1];
  requireCondition(workflowActor(result) && result.payload.event === 'prerequisites.result'
    && result.payload.data.operationId === history.manifest.releaseId + '-prerequisites'
    && result.payload.data.outcome === 'applied' && digest(result.payload.data.result) === digest(data),
  'STAFF_PAYMENT_SALESFORCE_ORIGINAL_RESULT_CHANGED');
  function checkpoint(id, stage, operation) {
    const row = chain.find(entry => entry.id === id);
    const saved = row?.payload.data;
    const operationId = `salesforce:${stage}:${operation}`;
    const matches = data.completedOperations.filter(item => item.operationId === operationId);
    requireCondition(workflowActor(row) && row.payload.event === 'salesforce.checkpoint'
      && row.payload.sequence < result.payload.sequence && saved.stage === stage && saved.operation === operation
      && saved.outcome === 'resolved' && saved.fingerprint === reviewed.fingerprint && isDigest(saved.evidenceDigest)
      && matches.length === 1 && matches[0].evidenceDigest === saved.evidenceDigest
      && matches[0].verified === true && matches[0].intentRecorded === true,
    'STAFF_PAYMENT_SALESFORCE_ORIGINAL_CHECKPOINT_CHANGED');
    return saved;
  }
  const mirror = checkpoint(mirrorCheckpointId, 'shared_mirror', 'publication');
  requireCondition(digest(mirror.mirror) === digest(originalMirror), 'STAFF_PAYMENT_SALESFORCE_MIRROR_CHANGED');
  const jobs = Object.fromEntries(policy.environments.map(environment => {
    const stage = environment.key;
    const entries = nativeJobs[stage].map(([id, jobId], index) => {
      const operation = jobOperations[index];
      const deployment = operation === 'deployment';
      const saved = checkpoint(id, stage, operation);
      requireCondition(reviewed.binding.orgIds[stage] === environment.orgId && reviewed.nativeInventories?.[stage]?.final
        && saved.job?.id === jobId && Number.isFinite(Date.parse(saved.job.submittedAt))
        && saved.job.validationId === (deployment ? nativeJobs[stage][1][1] : null)
        && (deployment ? saved.job.packageSha256 === undefined : isDigest(saved.job.packageSha256)),
      'STAFF_PAYMENT_SALESFORCE_ORIGINAL_JOB_CHANGED');
      return [operation, saved];
    });
    return [stage, Object.fromEntries(entries)];
  }));
  return { receipt, passed, mirror, jobs };
}

export async function verifyRetainedStaffPaymentSalesforce({ manifest, reviewed, retained, provider, verifyMirror,
  assertUnchanged, now = () => new Date() }) {
  const evidence = new Map();
  for (const environment of policy.environments) {
    const stage = environment.key;
    await assertUnchanged();
    await provider.verifyIdentity(environment);
    const saved = retained.jobs[stage];
    let validationReport;
    for (const operation of jobOperations) {
      const { job, evidenceDigest } = saved[operation];
      if (operation !== 'deployment') {
        const prepared = operation === 'bootstrap'
          ? await provider.prepareBootstrap(environment, reviewed) : await provider.prepareValidation(environment, reviewed);
        try {
          requireCondition(prepared.packageSha256 === job.packageSha256, 'STAFF_PAYMENT_SALESFORCE_ORIGINAL_PACKAGE_CHANGED');
        } finally { await prepared.cleanup(); }
      }
      const report = await provider.report(environment, job.id);
      const proof = assertReviewedJobReport(report, { environment, jobId: job.id,
        ...reviewedJobExpectations(reviewed, environment, operation),
        ...(operation === 'deployment' ? { quickValidation: { id: job.validationId, report: validationReport } } : {}) });
      const completed = Date.parse(proof.completedAt);
      requireCondition(completed >= Date.parse(job.submittedAt) - 30_000
        && completed <= Date.parse(retained.passed.created_at) + 30_000 && completed <= now().getTime() + 30_000,
      'STAFF_PAYMENT_SALESFORCE_ORIGINAL_JOB_TIMING_CHANGED');
      if (operation === 'validation') validationReport = report;
      evidence.set(`salesforce:${stage}:${operation}`, { original: evidenceDigest, native: proof.reportSha256 });
    }
    const inventory = await verifyReviewedOrgInventory({ provider, environment, plan: reviewed,
      expected: reviewed.nativeInventories[stage].final, now });
    evidence.get(`salesforce:${stage}:deployment`).inventory = inventory.evidenceSha256;
    if (stage === 'devee') {
      const deployment = { status: 'Succeeded', orgId: environment.orgId, fingerprint: reviewed.fingerprint,
        jobId: saved.deployment.job.id, validationJobId: saved.validation.job.id };
      const readback = await verifyMirror(deployment);
      const proof = assertReviewedMirror(readback?.proof, reviewed, policy, deployment.jobId);
      requireCondition(proof.commit === originalMirror.commit && proof.pullRequest.number === originalMirror.pullRequest
        && Number.isSafeInteger(readback.requestId) && readback.requestId > 0
        && Number.isSafeInteger(readback.receiptId) && readback.receiptId > readback.requestId,
        'STAFF_PAYMENT_SALESFORCE_MIRROR_CHANGED');
      evidence.set(mirrorOperationId, { original: retained.mirror.evidenceDigest, native: digest(readback) });
    }
  }
  await assertUnchanged();
  const manifestHash = digest(manifest);
  return { passed: true, manifestHash, backwardCompatible: true,
    completedOperations: [...evidence].map(([operationId, proof]) => ({ operationId, verified: true, intentRecorded: true,
      evidenceDigest: digest({ manifestHash, closure: retained.receipt.payload.recordHash, proof }) })),
    salesforce: { order: 'devee-mirror-qat-production', mirrorVerified: true,
      sourceTreeHash: reviewed.binding.sourceTreeHash, fingerprint: reviewed.fingerprint } };
}
