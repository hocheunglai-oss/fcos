import { isDigest, requireCondition as check } from './contract.mjs';
import { assertReviewedJobReport } from '../salesforce-reviewed-release.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { components } from './proforma-pdf-promotion-source.mjs';

const jobId = value => /^0Af[A-Za-z0-9]{15}$/u.test(value || '');
const expected = components.map(item => item.id);
const same = (a, b) => Array.isArray(a) && a.length === b.length && new Set(a).size === a.length
  && [...a].sort().every((value, index) => value === [...b].sort()[index]);

function exactBundleReport(report, environment, record, testPlan, quickValidation) {
  const proof = assertReviewedJobReport(report, {
    environment, jobId: record.id, validation: quickValidation === undefined,
    testPlan, expectedComponents: expected, quickValidation,
  });
  const successes = report.details?.componentSuccesses;
  check(Array.isArray(successes), 'PROFORMA_PDF_NATIVE_SCOPE_CHANGED');
  const entries = successes.filter(entry => !(entry?.componentType === '' && entry.fullName === 'package.xml'
    && ['package.xml', 'zip/package.xml'].includes(entry.fileName) && entry.success === true && entry.deleted === false));
  check(entries.every(entry => entry && entry.success === true && entry.deleted === false)
    && same(entries.map(entry => `${entry.componentType}:${entry.fullName}`), expected)
    && Number(report.numberComponentsTotal) === expected.length
    && Number(report.numberComponentsDeployed) === expected.length
    && Number.isFinite(Date.parse(record.submittedAt))
    && Number.isFinite(Date.parse(report.createdDate))
    && Date.parse(report.createdDate) >= Date.parse(record.submittedAt) - 30_000,
  'PROFORMA_PDF_NATIVE_SCOPE_CHANGED');
  return proof;
}

export async function prepareProformaPdfQat({
  journal, provider, environment, plan, fingerprint, assertOwner, readInventory, now = () => new Date(),
}) {
  check(environment.key === 'qat' && environment.isSandbox === true
    && environment.orgId === fcosSalesforceEnvironment('qat').orgId
    && environment.username === fcosSalesforceEnvironment('qat').username
    && same(plan?.manifest, expected)
    && isDigest(fingerprint), 'PROFORMA_PDF_NON_QAT_OPERATION_REFUSED');
  const { testPlan } = plan.binding;
  const checkpoints = () => journal.readSalesforceCheckpoints(fingerprint);
  const saved = await checkpoints();
  check(saved.every(row => row.stage === 'qat' && ['validation', 'deployment'].includes(row.operation)
    && jobId(row.job?.id)) && new Set(saved.map(row => row.operation)).size === saved.length,
  'PROFORMA_PDF_ORIGINAL_OPERATION_UNKNOWN');
  const deployed = saved.find(row => row.operation === 'deployment');
  await provider.verifyIdentity(environment);
  if (!deployed) check(isDigest(await readInventory('before')), 'PROFORMA_PDF_NATIVE_PREIMAGE_REQUIRED');

  const save = (operation, record) => journal.checkpoint({ fingerprint, stage: 'qat', operation, record });
  async function submit(operation, validationId, prepare) {
    const existing = (await checkpoints()).find(row => row.stage === 'qat' && row.operation === operation);
    if (existing) {
      check(jobId(existing.job?.id) && existing.job.validationId === validationId
        && (operation !== 'validation' || isDigest(existing.job.packageSha256)),
      'PROFORMA_PDF_ORIGINAL_OPERATION_UNKNOWN');
      return { ...existing.job, outcome: existing.outcome };
    }
    let packageReady;
    try {
      packageReady = prepare && await prepare();
      check(operation !== 'validation' || isDigest(packageReady?.packageSha256), 'PROFORMA_PDF_CONVERTED_PACKAGE_REQUIRED');
      const ownerDigest = await assertOwner();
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
  if (!deployed) check(isDigest(await readInventory('before')), 'PROFORMA_PDF_NATIVE_PREIMAGE_REQUIRED');
  const deployment = await submit('deployment', validation.id);
  const applied = await provider.report(environment, deployment.id);
  const deploymentProof = exactBundleReport(applied, environment, deployment, testPlan, {
    id: validation.id, report: checked,
  });
  const inventoryDigest = await readInventory('after');
  check(isDigest(inventoryDigest), 'PROFORMA_PDF_NATIVE_POSTIMAGE_REQUIRED');
  await resolve('deployment', deployment, deploymentProof);

  return {
    validationJob: validation.id, deploymentJob: deployment.id, inventoryDigest,
    validationReportDigest: validationProof.reportSha256, deploymentReportDigest: deploymentProof.reportSha256,
    packageSha256: validation.packageSha256,
  };
}
