import { proformaPackageSha256 } from './hk2627965t-production-adoption.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertSingleBundleJob } from '../../release-hk2627965t-sandbox.mjs';
import { canonical, digest, isDigest, requireCondition as check } from './contract.mjs';
import { files, fingerprint as reviewedFingerprint, scope, sourceHash, testPlan, xml } from './hk2627965t-source.mjs';

const beforeBundle = '178c60b9cd2f275a378d5e74d6392e3d8408a5e22944e2a63086896948c2d5fd';
const afterBundle = 'f49dab479233d49cfb4b6ec4c3ea80a259acbdcfe31d4126953d3b474b589bb1';
const stage = 'production';
const validJobId = id => typeof id === 'string' && /^0Af[A-Za-z0-9]{15}$/u.test(id);

function reviewedPlan(plan) {
  const components = [{ id: scope, files }];
  const binding = { manifestSha256: digest(xml), testPlan };
  check(plan?.manifestPath === 'package.xml' && canonical(plan.manifest) === canonical([scope])
    && canonical(plan.review?.components) === canonical(components) && !plan.review.bootstrap
    && plan.binding?.manifestSha256 === binding.manifestSha256 && canonical(plan.binding.testPlan) === canonical(testPlan)
    && !plan.invoiceAppPlacement && !plan.paymentLayoutPlacement
    && plan.finalInventory?.sourceTreeHash === sourceHash, 'PROFORMA_PRODUCTION_REVIEWED_PACKAGE_CHANGED');
  const bundleFiles = files.map(file => ({ file, hash: plan.finalInventory.files?.[file]?.sha256 }));
  check(digest(bundleFiles) === afterBundle, 'PROFORMA_PRODUCTION_REVIEWED_PACKAGE_CHANGED');
  return { manifestPath: 'package.xml', manifest: [scope], review: { components }, binding,
    finalInventory: { files: Object.fromEntries(bundleFiles.map(({ file, hash }) => [file, { sha256: hash }])) } };
}

function originalJob(checkpoint, validationJobId) {
  if (!checkpoint) return null;
  const { job, outcome } = checkpoint;
  const submitted = Date.parse(job?.submittedAt);
  check(validJobId(job?.id) && job.id !== validationJobId && job.validationId === validationJobId
    && Number.isFinite(submitted) && new Date(submitted).toISOString() === job.submittedAt
    && (outcome === 'pending' || outcome === 'resolved')
    && (validationJobId === null ? job.packageSha256 === proformaPackageSha256 : job.packageSha256 === undefined),
  'PROFORMA_PRODUCTION_ORIGINAL_JOB_READBACK_REQUIRED');
  return { jobId: job.id, validationJobId, submittedAt: job.submittedAt,
    ...(job.packageSha256 && { packageSha256: job.packageSha256 }) };
}

// The protected caller owns native approval, serialization, and provider-side lineage checks.
export async function applyProductionInvoiceForm({ native, environment, plan, journal, fingerprint, assertOwner, readBundle,
  beforeDigest, afterDigest }) {
  const production = fcosSalesforceEnvironment(stage);
  check(canonical(environment) === canonical(production) && fingerprint === reviewedFingerprint
    && beforeDigest === beforeBundle && afterDigest === afterBundle, 'PROFORMA_PRODUCTION_TARGET_CHANGED');
  const scoped = reviewedPlan(plan);
  const checkpoints = (await journal.readSalesforceCheckpoints(fingerprint)).filter(row => row.stage === stage);
  check(checkpoints.every(row => row.fingerprint === fingerprint && ['validation', 'deployment'].includes(row.operation))
    && new Set(checkpoints.map(row => row.operation)).size === checkpoints.length,
  'PROFORMA_PRODUCTION_JOURNAL_CHANGED');
  const validationCheckpoint = checkpoints.find(row => row.operation === 'validation');
  const deploymentCheckpoint = checkpoints.find(row => row.operation === 'deployment');
  let validation = originalJob(validationCheckpoint, null);
  check(!deploymentCheckpoint || validationCheckpoint?.outcome === 'resolved', 'PROFORMA_PRODUCTION_JOURNAL_CHANGED');
  let deployment = originalJob(deploymentCheckpoint, validation?.jobId);
  await native.verifyIdentity(production);

  const save = (operation, record) => journal.checkpoint({ fingerprint, stage, operation, record });
  async function submit(operation, packageSha256, send) {
    const validationJobId = validation?.jobId ?? null;
    const context = { operation, validationJobId, deploymentJobId: null, packageSha256 };
    const ownerDigest = await assertOwner(context);
    check(isDigest(ownerDigest), 'PROFORMA_PRODUCTION_OWNER_CHANGED');
    check(await readBundle(production, 'before') === beforeDigest, 'PROFORMA_PRODUCTION_BASELINE_CHANGED');
    const intent = { validationJobId, submittedAt: new Date().toISOString(),
      ...(operation === 'validation' && { packageSha256 }) };
    await save(operation, { ...intent, jobId: null, status: 'submitting', ownerDigest });
    check(await assertOwner(context) === ownerDigest, 'PROFORMA_PRODUCTION_OWNER_CHANGED');
    const job = await send();
    check(validJobId(job?.id) && job.id !== validationJobId, 'PROFORMA_PRODUCTION_ORIGINAL_JOB_READBACK_REQUIRED');
    const submitted = { ...intent, jobId: job.id };
    await save(operation, { ...submitted, status: 'Submitted' });
    return submitted;
  }

  if (!validation) {
    const prepared = await native.prepareValidation(production, scoped);
    try {
      check(prepared.packageSha256 === proformaPackageSha256, 'PROFORMA_PRODUCTION_REVIEWED_PACKAGE_CHANGED');
      validation = await submit('validation', prepared.packageSha256, () => prepared.submit());
    } finally {
      await prepared.cleanup();
    }
  }
  const validationReport = await native.report(production, validation.jobId);
  const validationProof = assertSingleBundleJob(validationReport, production, validation.jobId, true);
  if (validationCheckpoint?.outcome !== 'resolved') {
    await save('validation', { ...validation, status: 'Succeeded', reportDigest: validationProof.reportSha256 });
  }

  if (!deployment) {
    deployment = await submit('deployment', validation.packageSha256, () => native.deploy(production, validation.jobId));
  }
  const proof = assertSingleBundleJob(await native.report(production, deployment.jobId), production, deployment.jobId, false,
    { id: validation.jobId, report: validationReport });
  const bundleDigest = await readBundle(production, 'after');
  check(bundleDigest === afterDigest, 'PROFORMA_PRODUCTION_FINAL_BUNDLE_CHANGED');
  if (deploymentCheckpoint?.outcome !== 'resolved') {
    await save('deployment', { ...deployment, status: 'Succeeded', reportDigest: proof.reportSha256, bundleDigest });
  }
  return { validationJob: validation.jobId, deploymentJob: deployment.jobId, bundleDigest };
}
