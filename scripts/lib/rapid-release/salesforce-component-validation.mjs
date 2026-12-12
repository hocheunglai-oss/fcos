import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertReviewedJobReport } from '../salesforce-reviewed-release.mjs';
import { digest, isDigest, isSha, requireCondition } from './contract.mjs';

const jobIdPattern = /^0Af[A-Za-z0-9]{15}$/u;
const componentPattern = /^[A-Za-z][A-Za-z0-9_]{0,79}$/u;
const maximumValidationAgeMs = 10 * 24 * 60 * 60 * 1000;

// Validation evidence only. Writer admission separately proves trusted intent,
// provider identity, package preparation, approval and lock ownership.
export function bindComponentValidation({ intent, observedEnvironment, report, now = Date.now() }) {
  const { environment, candidate, sourceTreeHash, scopeDigest, bundle, packageSha256, jobId, submittedAt, testPlan } = intent;
  const error = 'SALESFORCE_COMPONENT_VALIDATION_UNVERIFIED';
  requireCondition(['qat', 'production'].includes(environment) && isSha(candidate)
    && [sourceTreeHash, scopeDigest, packageSha256].every(isDigest)
    && typeof bundle === 'string' && componentPattern.test(bundle) && jobIdPattern.test(jobId), error);
  const target = fcosSalesforceEnvironment(environment);
  requireCondition(observedEnvironment?.orgId === target.orgId && observedEnvironment.isSandbox === target.isSandbox, error);
  requireCondition(testPlan?.level === 'RunSpecifiedTests' && Array.isArray(testPlan.tests) && testPlan.tests.length > 0
    && testPlan.tests.every(name => typeof name === 'string' && componentPattern.test(name))
    && new Set(testPlan.tests).size === testPlan.tests.length
    && Number.isSafeInteger(testPlan.minimumTests) && testPlan.minimumTests >= testPlan.tests.length, error);

  const startedAt = Date.parse(report.createdDate);
  const completedAt = Date.parse(report.completedDate);
  const requestAt = Date.parse(submittedAt);
  requireCondition(requestAt <= startedAt && startedAt <= completedAt && completedAt <= now
    && now - startedAt < maximumValidationAgeMs, error);
  const member = `LightningComponentBundle:${bundle}`;
  const proof = assertReviewedJobReport(report, { environment: target, jobId, validation: true, testPlan, expectedComponents: [member] });
  const rows = [report.details?.componentSuccesses || []].flat();
  const components = rows.filter(row => !(row.componentType === '' && row.fullName === 'package.xml'));
  requireCondition(report.rollbackOnError === true && Number(report.numberComponentsTotal) === 1
    && components.length === 1 && components[0].componentType === 'LightningComponentBundle'
    && components[0].fullName === bundle && components[0].success === true && components[0].deleted !== true, error);
  return Object.freeze({ schemaVersion: 1, stage: environment, targetOrgId: target.orgId, candidate, sourceTreeHash, scopeDigest,
    packageSha256, member, jobId, intentDigest: digest(intent), reportSha256: proof.reportSha256,
    completedAt: new Date(completedAt).toISOString(), expiresAt: new Date(startedAt + maximumValidationAgeMs).toISOString() });
}
