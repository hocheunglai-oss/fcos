import {
  COMPLETE_SALESFORCE_SCOPE, FULL_SALESFORCE_TEST_LEVEL, SALESFORCE_RELEASE_MODE,
  createSalesforceWorkflowState, updateSalesforceEnvironmentState,
} from '../../salesforce-workflow-state.mjs';
import { assertReviewedJobReport } from '../salesforce-reviewed-release.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { requireCondition } from './contract.mjs';
import { stemFixedValidation } from './stem-fixed-devee-preparation.mjs';

const jobPattern = /^0Af[A-Za-z0-9]{15}$/u;
const bundle = ['LightningComponentBundle:fcbStemExtraCosts'];
const testPlan = Object.freeze({ level: FULL_SALESFORCE_TEST_LEVEL, tests: [], minimumTests: 1 });

function submittedAt(job) {
  const time = Date.parse(job?.submittedAt);
  requireCondition(Number.isFinite(time) && new Date(time).toISOString() === job.submittedAt,
    'STEM_FIXED_PROMOTION_JOB_TIMESTAMP_INVALID');
  return job.submittedAt;
}

function jobState({ id, validationId, at, checkOnly, native, environment, validationReport, now, method }) {
  requireCondition(jobPattern.test(id || '') && (checkOnly ? validationId === null : jobPattern.test(validationId || '')),
    'STEM_FIXED_PROMOTION_JOB_LINK_REQUIRED');
  if (method === 'sandbox_run_local_tests') {
    requireCondition(environment.isSandbox === true && checkOnly === false
      && (!native || Number(native.numberTestsTotal) > 0), 'STEM_FIXED_SANDBOX_TESTED_DEPLOYMENT_REQUIRED');
  }
  const proof = native && assertReviewedJobReport(native, {
    environment, jobId: id, validation: checkOnly, testPlan, expectedComponents: bundle,
    quickValidation: checkOnly || method === 'sandbox_run_local_tests' ? undefined : { id: validationId, report: validationReport },
  });
  if (proof) requireCondition(Number.isFinite(Date.parse(proof.completedAt))
    && Date.parse(proof.completedAt) >= Date.parse(at) - 30_000
    && Date.parse(proof.completedAt) <= now.getTime() + 30_000, 'STEM_FIXED_PROMOTION_JOB_TIMESTAMP_INVALID');
  return {
    jobId: id, validationJobId: validationId, submittedAt: at, checkOnly,
    testLevel: FULL_SALESFORCE_TEST_LEVEL, releaseMode: SALESFORCE_RELEASE_MODE,
    deploymentScope: COMPLETE_SALESFORCE_SCOPE, sourceTreeHash: stemFixedValidation.sourceTreeHash,
    status: proof ? 'Succeeded' : 'Submitted', ...(method ? { method } : {}),
    ...(proof ? { completedAt: proof.completedAt, verifiedAt: now.toISOString() } : {}),
  };
}

// Hydrate a fresh runner only with the verified preparation and the durable
// journal. A pending operation with no job ID still needs provider readback.
export async function restoreStemFixedPromotionState({
  preparation, checkpoints, readNativeJob, now = new Date(),
}) {
  const { fingerprint, sourceTreeHash, jobId } = stemFixedValidation;
  requireCondition(preparation?.validationJobId === jobId && preparation.sourceTreeHash === sourceTreeHash
    && jobPattern.test(preparation.deploymentJobId || '') && preparation.deploymentJobId !== jobId
    && preparation.deploymentMethod === 'sandbox_run_local_tests'
    && preparation.mirrorPullRequest === 9 && /^[a-f0-9]{40}$/u.test(preparation.mirrorCommit || ''),
  'STEM_FIXED_PROMOTION_PREPARATION_REQUIRED');
  requireCondition(Array.isArray(checkpoints) && typeof readNativeJob === 'function', 'STEM_FIXED_PROMOTION_CHECKPOINTS_REQUIRED');
  async function readCompletedJob(environment, id) {
    const report = await readNativeJob(environment, id);
    requireCondition(report?.status === 'Succeeded', 'STEM_FIXED_PROMOTION_COMPLETED_JOB_REQUIRED');
    return report;
  }
  const devee = fcosSalesforceEnvironment('devee');
  const validationReport = await readCompletedJob(devee, jobId);
  const validation = jobState({ id: jobId, validationId: null,
    at: submittedAt({ submittedAt: preparation.validationSubmittedAt }), checkOnly: true, native: validationReport, environment: devee, now });
  const deploymentId = preparation.deploymentJobId;
  const deployment = jobState({ id: deploymentId, validationId: jobId,
    at: submittedAt({ submittedAt: preparation.deploymentSubmittedAt }), checkOnly: false,
    native: await readCompletedJob(devee, deploymentId), environment: devee, validationReport, now, method: preparation.deploymentMethod });
  let state = updateSalesforceEnvironmentState(createSalesforceWorkflowState({ sourceTreeHash, now }),
    'devee', { validation, deployment }, now);
  state.publication = { commit: preparation.mirrorCommit, pullRequest: { number: preparation.mirrorPullRequest } };
  for (const stage of ['qat', 'production']) {
    const environment = fcosSalesforceEnvironment(stage);
    let priorValidation;
    for (const operation of ['validation', 'deployment']) {
      const matches = checkpoints.filter(entry => entry.stage === stage && entry.operation === operation);
      requireCondition(matches.length <= 1, 'STEM_FIXED_PROMOTION_DUPLICATE_CHECKPOINT');
      if (!matches.length) continue;
      const [entry] = matches;
      const job = entry.job, checkOnly = operation === 'validation';
      requireCondition(entry.fingerprint === fingerprint && ['pending', 'resolved'].includes(entry.outcome)
        && jobPattern.test(job?.id || ''), 'STEM_FIXED_PROMOTION_ORIGINAL_JOB_READBACK_REQUIRED');
      requireCondition(checkOnly ? job.validationId === null
        : !!priorValidation && job.validationId === priorValidation.id && priorValidation.status === 'Succeeded',
      'STEM_FIXED_PROMOTION_JOB_LINK_REQUIRED');
      requireCondition(job.method === (!checkOnly && stage === 'qat' ? 'sandbox_run_local_tests' : undefined),
        'STEM_FIXED_PROMOTION_JOB_METHOD_MISMATCH');
      const native = entry.outcome === 'resolved' ? await readCompletedJob(environment, job.id) : undefined;
      const restored = jobState({ id: job.id, validationId: job.validationId, at: submittedAt(job),
        checkOnly, native, environment, validationReport: priorValidation, now, method: job.method });
      state = updateSalesforceEnvironmentState(state, stage, { [operation]: restored }, now);
      if (checkOnly) priorValidation = native;
    }
  }
  return state;
}
