import { fixturePromotion } from './hk2627965t-fixture-promotion.mjs';
import { fixtureComponentFiles, fixtureQatScope, fixtureQatXml, fixtureReadbackFiles, fixtureSourceHash } from './hk2627965t-fixture-source.mjs';
import { assertReviewedJobReport } from '../salesforce-reviewed-release.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { canonical, digest, isDigest, requireCondition as check } from './contract.mjs';

const beforeBundle = '141b138a1ffa9af2cdd53400c58573bba3814507f4568ab7b97c401c0e1b81d3';
const afterBundle = '5a110d718a8d58ddb90ed7207165c9f1a83ab00e639bb6937979c57f2d7cf646';
const stage = 'production';
const validJobId = id => typeof id === 'string' && /^0Af[A-Za-z0-9]{15}$/u.test(id);

function reviewedPlan(plan) {
  const components = fixtureQatScope.map(id => ({ id, files: fixtureComponentFiles[id] }));
  const binding = { manifestSha256: digest(fixtureQatXml), testPlan: fixturePromotion.testPlan };
  check(plan?.manifestPath === 'package.xml' && canonical(plan.manifest) === canonical(fixtureQatScope)
    && canonical(plan.review?.components) === canonical(components) && !plan.review.bootstrap
    && plan.binding?.manifestSha256 === binding.manifestSha256 && canonical(plan.binding.testPlan) === canonical(fixturePromotion.testPlan)
    && !plan.invoiceAppPlacement && !plan.paymentLayoutPlacement
    && plan.finalInventory?.sourceTreeHash === fixtureSourceHash, 'PROFORMA_PRODUCTION_REVIEWED_PACKAGE_CHANGED');
  const bundleFiles = fixtureReadbackFiles.map(file => ({ file, hash: plan.finalInventory.files?.[file]?.sha256 }));
  check(digest(bundleFiles) === 'ab744561cb543a9e424cc4b4169a38e7e33b4c9c8d9ed8ada114b4cc390b1b8d', 'PROFORMA_PRODUCTION_REVIEWED_PACKAGE_CHANGED');
  return { manifestPath: 'package.xml', manifest: [...fixtureQatScope], review: { components }, binding,
    finalInventory: { files: Object.fromEntries(bundleFiles.map(({ file, hash }) => [file, { sha256: hash }])) } };
}

function originalJob(checkpoint, validationJobId, packageSha256) {
  if (!checkpoint) return null;
  const { job, outcome } = checkpoint;
  const submitted = Date.parse(job?.submittedAt);
  check(validJobId(job?.id) && job.id !== validationJobId && job.validationId === validationJobId
    && Number.isFinite(submitted) && new Date(submitted).toISOString() === job.submittedAt
    && (outcome === 'pending' || outcome === 'resolved')
    && (validationJobId === null ? job.packageSha256 === packageSha256 : job.packageSha256 === undefined),
  'PROFORMA_PRODUCTION_ORIGINAL_JOB_READBACK_REQUIRED');
  return { jobId: job.id, validationJobId, submittedAt: job.submittedAt,
    ...(job.packageSha256 && { packageSha256: job.packageSha256 }) };
}

function assertFixtureJob(report, environment, jobId, validation, quickValidation) {
  const proof = assertReviewedJobReport(report, { environment, jobId, validation,
    testPlan: fixturePromotion.testPlan, expectedComponents: fixtureQatScope, quickValidation });
  const list = value => [value ?? []].flat();
  const components = list(report.details?.componentSuccesses).filter(row =>
    !(row.componentType === '' && row.fullName === 'package.xml'));
  const ids = components.map(row => `${row.componentType}:${row.fullName}`);
  check(Number(report.numberComponentsTotal) === fixtureQatScope.length
    && Number(report.numberComponentsDeployed) === fixtureQatScope.length
    && ids.length === fixtureQatScope.length && new Set(ids).size === ids.length
    && ids.every(id => fixtureQatScope.includes(id)) && components.every(row => row.success === true && row.deleted !== true),
  'PROFORMA_PRODUCTION_NATIVE_SCOPE_CHANGED');
  if (validation || Number(report.numberTestsTotal) > 0) {
    const tests = list(report.details?.runTestResult?.successes);
    const methods = tests.map(row => row.methodName);
    check(Number(report.numberTestsTotal) === fixturePromotion.testMethods.length
      && tests.length === fixturePromotion.testMethods.length && new Set(methods).size === methods.length
      && tests.every(row => row.name === fixturePromotion.testPlan.tests[0] && fixturePromotion.testMethods.includes(row.methodName)),
    'PROFORMA_PRODUCTION_NATIVE_TESTS_CHANGED');
  }
  return proof;
}

// The protected caller owns native approval, serialization, and provider-side lineage checks.
export async function applyProductionInvoiceForm({ native, environment, plan, journal, fingerprint, assertOwner, readBundle,
  beforeDigest, afterDigest, packageSha256 }) {
  const production = fcosSalesforceEnvironment(stage);
  check(canonical(environment) === canonical(production) && fingerprint === fixturePromotion.fingerprint
    && isDigest(packageSha256) && beforeDigest === beforeBundle && afterDigest === afterBundle, 'PROFORMA_PRODUCTION_TARGET_CHANGED');
  const scoped = reviewedPlan(plan);
  const checkpoints = (await journal.readSalesforceCheckpoints(fingerprint)).filter(row => row.stage === stage);
  check(checkpoints.every(row => row.fingerprint === fingerprint && ['validation', 'deployment'].includes(row.operation))
    && new Set(checkpoints.map(row => row.operation)).size === checkpoints.length,
  'PROFORMA_PRODUCTION_JOURNAL_CHANGED');
  const validationCheckpoint = checkpoints.find(row => row.operation === 'validation');
  const deploymentCheckpoint = checkpoints.find(row => row.operation === 'deployment');
  let validation = originalJob(validationCheckpoint, null, packageSha256);
  check(!deploymentCheckpoint || validationCheckpoint?.outcome === 'resolved', 'PROFORMA_PRODUCTION_JOURNAL_CHANGED');
  let deployment = originalJob(deploymentCheckpoint, validation?.jobId, packageSha256);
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
      check(prepared.packageSha256 === packageSha256, 'PROFORMA_PRODUCTION_REVIEWED_PACKAGE_CHANGED');
      validation = await submit('validation', prepared.packageSha256, () => prepared.submit());
    } finally {
      await prepared.cleanup();
    }
  }
  const validationReport = await native.report(production, validation.jobId);
  const validationProof = assertFixtureJob(validationReport, production, validation.jobId, true);
  if (validationCheckpoint?.outcome !== 'resolved') {
    await save('validation', { ...validation, status: 'Succeeded', reportDigest: validationProof.reportSha256 });
  }

  if (!deployment) {
    deployment = await submit('deployment', validation.packageSha256, () => native.deploy(production, validation.jobId));
  }
  const proof = assertFixtureJob(await native.report(production, deployment.jobId), production, deployment.jobId, false,
    { id: validation.jobId, report: validationReport });
  const bundleDigest = await readBundle(production, 'after');
  check(bundleDigest === afterDigest, 'PROFORMA_PRODUCTION_FINAL_BUNDLE_CHANGED');
  if (deploymentCheckpoint?.outcome !== 'resolved') {
    await save('deployment', { ...deployment, status: 'Succeeded', reportDigest: proof.reportSha256, bundleDigest });
  }
  return { validationJob: validation.jobId, deploymentJob: deployment.jobId, bundleDigest };
}
