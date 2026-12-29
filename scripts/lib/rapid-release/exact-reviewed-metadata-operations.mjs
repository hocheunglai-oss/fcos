import { digest, requireCondition as check } from './contract.mjs';
import { assertReviewedJobReport } from '../salesforce-reviewed-release.mjs';

const jobId = value => /^0Af[A-Za-z0-9]{15}$/u.test(value || '');
export const sameReviewedComponents = (a, b) => Array.isArray(a) && a.length === b.length && new Set(a).size === a.length
  && [...a].sort().every((value, index) => value === [...b].sort()[index]);

export function exactBundleReport(report, environment, record, testPlan, expected, quickValidation) {
  const proof = assertReviewedJobReport(report, {
    environment, jobId: record.id, validation: quickValidation === undefined,
    testPlan, expectedComponents: expected, quickValidation,
  });
  const successes = report.details?.componentSuccesses;
  check(Array.isArray(successes), 'PROFORMA_PDF_NATIVE_SCOPE_CHANGED');
  const entries = successes.filter(entry => !(entry?.componentType === '' && entry.fullName === 'package.xml'
    && ['package.xml', 'zip/package.xml'].includes(entry.fileName) && entry.success === true && entry.deleted === false));
  check(entries.every(entry => entry && entry.success === true && entry.deleted === false)
    && sameReviewedComponents(entries.map(entry => `${entry.componentType}:${entry.fullName}`), expected)
    && Number(report.numberComponentsTotal) === expected.length
    && Number(report.numberComponentsDeployed) === expected.length
    && Number.isFinite(Date.parse(record.submittedAt))
    && Number.isFinite(Date.parse(report.createdDate))
    && Date.parse(report.createdDate) >= Date.parse(record.submittedAt) - 30_000,
  'PROFORMA_PDF_NATIVE_SCOPE_CHANGED');
  return proof;
}

// Call only from an exact, target-bound release owner.
export async function applyExactReviewedMetadata({
  journal, provider, environment, plan, fingerprint, assertOwner, readInventory,
  beforeDigest, afterDigest, packageSha256, expected, now, reportTerminalValidation = false, beforeQuickDeploy,
  adoptValidation,
}) {
  const { testPlan } = plan.binding;
  const checkpoints = () => journal.readSalesforceCheckpoints(fingerprint);
  const saved = await checkpoints();
  check(saved.every(row => row.stage === environment.key && ['validation', 'deployment'].includes(row.operation)
    && jobId(row.job?.id)) && new Set(saved.map(row => row.operation)).size === saved.length,
  'PROFORMA_PDF_ORIGINAL_OPERATION_UNKNOWN');
  const deployed = saved.find(row => row.operation === 'deployment');
  await provider.verifyIdentity(environment);
  if (!deployed) check(await readInventory('before') === beforeDigest, 'PROFORMA_PDF_NATIVE_PREIMAGE_REQUIRED');

  const save = (operation, record) => journal.checkpoint({ fingerprint, stage: environment.key, operation, record });
  if (adoptValidation) {
    const adopted = await adoptValidation();
    const existing = saved.find(row => row.operation === 'validation');
    const { id, submittedAt, originalArchiveSha256, nativeReportDigest } = adopted;
    const validationAdoption = { originalArchiveSha256, nativeReportDigest };
    check(environment.key === 'devee' && jobId(id) && adopted.packageSha256 === packageSha256
      && [originalArchiveSha256,nativeReportDigest].every(value => /^[a-f0-9]{64}$/u.test(value || '')),
    'SALESFORCE_VALIDATION_ADOPTION_INVALID');
    if (existing) {
      check(existing.outcome === 'resolved' && existing.job.id === id && existing.job.validationId === null
        && existing.job.submittedAt === submittedAt && existing.job.packageSha256 === packageSha256
        && digest(existing.validationAdoption ?? null) === digest(validationAdoption),
      'SALESFORCE_VALIDATION_ADOPTION_CONFLICT');
    } else {
      check(!deployed, 'SALESFORCE_VALIDATION_ADOPTION_CONFLICT');
      const ownerDigest = await assertOwner();
      await save('validation', { status: 'Succeeded', jobId: id, validationJobId: null, submittedAt,
        ownerDigest, packageSha256, validationAdoption });
    }
    const adoptedRecord = (await checkpoints()).find(row => row.operation === 'validation');
    check(adoptedRecord?.job.id === id && adoptedRecord.outcome === 'resolved'
      && digest(adoptedRecord.validationAdoption ?? null) === digest(validationAdoption),
    'SALESFORCE_VALIDATION_ADOPTION_READBACK_REQUIRED');
  }
  async function submit(operation, validationId, prepare) {
    const existing = (await checkpoints()).find(row => row.stage === environment.key && row.operation === operation);
    if (existing) {
      check(jobId(existing.job?.id) && existing.job.validationId === validationId
        && (operation !== 'validation' || existing.job.packageSha256 === packageSha256),
      'PROFORMA_PDF_ORIGINAL_OPERATION_UNKNOWN');
      return { ...existing.job, outcome: existing.outcome };
    }
    let packageReady;
    try {
      packageReady = prepare && await prepare();
      check(operation !== 'validation' || packageReady?.packageSha256 === packageSha256, 'PROFORMA_PDF_CONVERTED_PACKAGE_MISMATCH');
      const ownerDigest = await assertOwner();
      if (operation === 'deployment') {
        await beforeQuickDeploy?.();
        const completed = Date.parse(checked.completedDate);
        const current = now().getTime();
        check(Number.isFinite(completed) && completed >= Date.parse(checked.createdDate)
          && completed <= current + 30_000 && current < completed + 10 * 86400000,
        'SALESFORCE_METADATA_RELEASE_FRESH_VALIDATION_REQUIRED');
      }
      const submittedAt = now().toISOString();
      const intent = {
        jobId: null, validationJobId: validationId, submittedAt, ownerDigest,
        ...(packageReady && { packageSha256: packageReady.packageSha256 }),
      };
      await save(operation, { ...intent, status: 'submitting' });
      const result = await (packageReady ? packageReady.submit() : provider.deploy(environment, validationId));
      check(jobId(result?.id), 'PROFORMA_PDF_ORIGINAL_OPERATION_UNKNOWN');
      await save(operation, { ...intent, jobId: result.id, status: 'Submitted' });
      return { id: result.id, validationId, submittedAt, packageSha256: intent.packageSha256, outcome: 'pending' };
    } finally {
      await packageReady?.cleanup?.();
    }
  }

  async function resolve(operation, job, proof) {
    if (job.outcome === 'resolved') return;
    await assertOwner();
    await save(operation, {
      status: 'Succeeded', jobId: job.id, validationJobId: job.validationId, submittedAt: job.submittedAt,
      ...(job.packageSha256 && { packageSha256: job.packageSha256 }), reportDigest: proof.reportSha256,
    });
  }

  const validation = await submit('validation', null, () => provider.prepareValidation(environment, plan));
  const checked = await provider.report(environment, validation.id,
    reportTerminalValidation ? { allowTerminalValidation: true } : undefined);
  if (reportTerminalValidation && ['Failed', 'Canceled', 'Expired'].includes(checked?.status)) {
    check(checked.id === validation.id && checked.done === true && checked.success === false
      && checked.checkOnly === true && checked.rollbackOnError === true
      && Date.parse(checked.createdDate) >= Date.parse(validation.submittedAt) - 30_000
      && Date.parse(checked.completedDate) >= Date.parse(checked.createdDate)
      && Date.parse(checked.completedDate) <= now().getTime() + 30_000,
    'SALESFORCE_METADATA_RELEASE_TERMINAL_VALIDATION_UNVERIFIED');
    const reportDigest = digest(checked);
    if (validation.outcome === 'resolved') {
      const savedValidation = (await checkpoints()).find(row => row.operation === 'validation');
      check(savedValidation?.validationTerminal?.status === checked.status
        && savedValidation.validationTerminal.reportDigest === reportDigest,
      'SALESFORCE_METADATA_RELEASE_TERMINAL_VALIDATION_CHANGED');
    } else {
      await assertOwner();
      await save('validation', { status: checked.status, terminalValidation: true, jobId: validation.id,
        validationJobId: null, submittedAt: validation.submittedAt, packageSha256: validation.packageSha256, reportDigest });
    }
    check(false, 'SALESFORCE_METADATA_RELEASE_VALIDATION_FAILED');
  }
  const validationProof = exactBundleReport(checked, environment, validation, testPlan, expected);
  await resolve('validation', validation, validationProof);

  // Recheck the original preimage after validation and before the only metadata write.
  if (!deployed) check(await readInventory('before') === beforeDigest, 'PROFORMA_PDF_NATIVE_PREIMAGE_REQUIRED');
  const deployment = await submit('deployment', validation.id);
  const applied = await provider.report(environment, deployment.id);
  const deploymentProof = exactBundleReport(applied, environment, deployment, testPlan, expected, {
    id: validation.id, report: checked,
  });
  const inventoryDigest = await readInventory('after');
  check(inventoryDigest === afterDigest, 'PROFORMA_PDF_NATIVE_POSTIMAGE_REQUIRED');
  await resolve('deployment', deployment, deploymentProof);

  return {
    validationJob: validation.id, deploymentJob: deployment.id, inventoryDigest,
    validationReportDigest: validationProof.reportSha256, deploymentReportDigest: deploymentProof.reportSha256,
    packageSha256: validation.packageSha256,
  };
}
