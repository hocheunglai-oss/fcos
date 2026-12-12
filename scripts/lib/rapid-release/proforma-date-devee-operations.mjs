import { isDigest, requireCondition as check } from './contract.mjs';
import { assertReviewedJobReport } from '../salesforce-reviewed-release.mjs';

const jobId = value => /^0Af[A-Za-z0-9]{15}$/u.test(value || '');
const component = 'LightningComponentBundle:fcbInvoiceForm';

function exactBundleReport(report, environment, record, testPlan, quickValidation) {
  const validation = quickValidation === undefined;
  const proof = assertReviewedJobReport(report, {
    environment, jobId: record.id, validation, testPlan, expectedComponents: [component], quickValidation,
  });
  const entries = [report.details?.componentSuccesses || []].flat().filter(entry =>
    entry.componentType !== '' || entry.fullName !== 'package.xml');
  check(Number(report.numberComponentsTotal) === 1 && entries.length === 1
    && entries[0].success === true && entries[0].deleted === false
    && entries[0].componentType + ':' + entries[0].fullName === component
    && Date.parse(report.createdDate) >= Date.parse(record.submittedAt) - 30_000,
  'PROFORMA_DATE_NATIVE_SCOPE_CHANGED');
  return proof;
}

export async function prepareProformaDateDevee({
  journal, provider, environment, plan, fingerprint, assertOwner, readBundle, now = () => new Date(),
}) {
  check(environment.key === 'devee' && environment.isSandbox === true
    && plan.manifest.length === 1 && plan.manifest[0] === component
    && isDigest(fingerprint), 'PROFORMA_DATE_NON_DEVEE_OPERATION_REFUSED');
  const { testPlan } = plan.binding;
  const checkpoints = () => journal.readSalesforceCheckpoints(fingerprint);
  const saved = await checkpoints();
  check(saved.every(row => row.stage === 'devee' && ['validation', 'deployment'].includes(row.operation)
    && jobId(row.job?.id)), 'PROFORMA_DATE_ORIGINAL_OPERATION_UNKNOWN');
  const deployed = saved.find(row => row.operation === 'deployment');
  await provider.verifyIdentity(environment);
  if (!deployed) await readBundle('before');

  const save = (operation, record) => journal.checkpoint({ fingerprint, stage: 'devee', operation, record });
  async function submit(operation, validationId, prepare) {
    const existing = (await checkpoints()).find(row => row.stage === 'devee' && row.operation === operation);
    if (existing) {
      check(jobId(existing.job?.id) && existing.job.validationId === validationId
        && (operation !== 'validation' || isDigest(existing.job.packageSha256)),
      'PROFORMA_DATE_ORIGINAL_OPERATION_UNKNOWN');
      return { ...existing.job, outcome: existing.outcome };
    }
    let packageReady;
    try {
      packageReady = prepare && await prepare();
      check(operation !== 'validation' || isDigest(packageReady?.packageSha256), 'PROFORMA_DATE_CONVERTED_PACKAGE_REQUIRED');
      const ownerDigest = await assertOwner();
      const submittedAt = now().toISOString();
      const intent = {
        jobId: null, validationJobId: validationId, submittedAt, ownerDigest,
        ...(packageReady && { packageSha256: packageReady.packageSha256 }),
      };
      await save(operation, { ...intent, status: 'submitting' });
      const result = await (packageReady ? packageReady.submit() : provider.deploy(environment, validationId));
      check(jobId(result?.id), 'PROFORMA_DATE_ORIGINAL_OPERATION_UNKNOWN');
      await save(operation, { ...intent, jobId: result.id, status: 'Submitted' });
      return { id: result.id, validationId, submittedAt, packageSha256: intent.packageSha256, outcome: 'pending' };
    } finally {
      await packageReady?.cleanup();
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
  const checked = await provider.report(environment, validation.id);
  const validationProof = exactBundleReport(checked, environment, validation, testPlan);
  await resolve('validation', validation, validationProof);

  // Recheck the original preimage after validation and before the only metadata write.
  if (!deployed) await readBundle('before');
  const deployment = await submit('deployment', validation.id);
  const applied = await provider.report(environment, deployment.id);
  const deploymentProof = exactBundleReport(applied, environment, deployment, testPlan, {
    id: validation.id, report: checked,
  });
  const bundleDigest = await readBundle('after');
  check(isDigest(bundleDigest), 'PROFORMA_DATE_NATIVE_POSTIMAGE_REQUIRED');
  await resolve('deployment', deployment, deploymentProof);

  return {
    validationJob: validation.id, deploymentJob: deployment.id, bundleDigest,
    validationReportDigest: validationProof.reportSha256, deploymentReportDigest: deploymentProof.reportSha256,
    packageSha256: validation.packageSha256,
  };
}
