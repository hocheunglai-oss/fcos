import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertReviewedJobReport, reviewedJobExpectations, verifyReviewedOrgInventory } from '../salesforce-reviewed-release.mjs';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { applyExactReviewedMetadata, sameReviewedComponents } from './exact-reviewed-metadata-operations.mjs';
import { NOM_B_BRIDGE_COMPONENTS, NOM_B_BRIDGE_SCHEMA_COMPONENTS, NOM_B_QAT_CONTINUATION, NOM_B_REPAIRED_SCHEMA } from './outlook-nom-b-schema-sandbox-plan.mjs';
import { normalizeRoutineSalesforceReport } from './salesforce-native-report-proof.mjs';

const packagePlan = NOM_B_QAT_CONTINUATION;
const bootstrapPlan = NOM_B_REPAIRED_SCHEMA;
const fullComponents = [...NOM_B_BRIDGE_COMPONENTS, ...bootstrapPlan.testComponents, 'ApexClass:InvoiceControllerTest'];
const inventoryHashes = {
  baseline: '30eeb16e87014a9fa59187de776226a7d655eff1bbd591b3e47c91b481497bb7',
  bootstrap: 'a1efab8d3b65d86b161c12574c1b0f3b92ee6faff32a31c5da17553d43a25653',
  final: 'cb160fe504da781c4b970047ee1192abd1bf6bc697acff2a09b32045077f2d0b',
};
const jobId = value => /^0Af[A-Za-z0-9]{15}$/u.test(value || '');

function assertPlan(scope, plan, environment) {
  const inventories = plan.nativeInventories?.production;
  check(scope.phase === 'production' && scope.sandboxReceiptId === 8732773744
    && scope.candidateSha === packagePlan.candidateSha && scope.liveAppSha === packagePlan.liveAppSha
    && scope.reviewedFingerprint === packagePlan.reviewedFingerprint && plan.fingerprint === scope.reviewedFingerprint
    && scope.ownedSourceSha256 === packagePlan.sourceTreeHash && plan.binding?.sourceTreeHash === scope.ownedSourceSha256
    && scope.convertedPackageSha256 === packagePlan.convertedPackageSha256
    && plan.binding.bootstrapSha256 === bootstrapPlan.bootstrapSha256
    && sameReviewedComponents(plan.manifest, fullComponents)
    && sameReviewedComponents(plan.review?.bootstrap?.components, NOM_B_BRIDGE_SCHEMA_COMPONENTS)
    && Array.isArray(plan.binding.permissionSets) && plan.binding.permissionSets.length === 0
    && Array.isArray(plan.review.bootstrap.permissionSets) && plan.review.bootstrap.permissionSets.length === 0
    && !plan.paymentLayoutPlacement && !plan.invoiceAppPlacement
    && plan.binding.testPlan?.level === 'RunLocalTests' && plan.binding.testPlan.minimumTests === 14
    && Array.isArray(plan.binding.testPlan.tests) && plan.binding.testPlan.tests.length === 0
    && plan.binding.orgIds?.production === environment.orgId
    && Object.entries(inventoryHashes).every(([phase, hash]) => inventories?.[phase]?.inventoryHash === hash)
    && inventories.bootstrap.projectedNativeInventory === true && inventories.final.projectedNativeInventory === true,
  'SALESFORCE_NOM_B_PRODUCTION_REVIEWED_PLAN_CHANGED');
  return inventories;
}

function readApplyHistory(chain, scope, runId) {
  const [prepared, ...history] = chain;
  const state = prepared?.payload?.data;
  check(Number.isSafeInteger(runId) && runId > 0 && prepared?.payload?.event === 'release.prepared'
    && prepared.payload.manifestHash === scope.manifestHash && prepared.payload.releaseId === scope.releaseId
    && state?.runId === runId && state.candidateSha === scope.candidateSha && state.controllerSha === scope.controllerSha
    && state.fingerprint === scope.reviewedFingerprint && state.adoptedSandboxReceiptId === scope.sandboxReceiptId
    && isDigest(state.ownerDigest), 'SALESFORCE_NOM_B_PRODUCTION_PREPARATION_REQUIRED');
  const saved = new Map();
  for (const { payload: { event, data } } of history) {
    const { stage, fingerprint, operation, job, outcome, productionRunId } = data;
    const previous = saved.get(operation);
    check(event === 'salesforce.checkpoint' && stage === 'production' && fingerprint === scope.reviewedFingerprint
      && ['bootstrap', 'validation', 'deployment'].includes(operation)
      && (operation === 'bootstrap' ? productionRunId === undefined : productionRunId === runId)
      && (outcome === 'pending' || (outcome === 'resolved' && jobId(job?.id)))
      && typeof job?.submittedAt === 'string' && Number.isFinite(Date.parse(job.submittedAt))
      && (job.id === null || jobId(job.id)) && previous?.outcome !== 'resolved'
      && (!previous ? job.id === null : jobId(job.id) && job.submittedAt === previous.job.submittedAt
        && (previous.job.id === null || previous.job.id === job.id))
      && (operation === 'deployment'
        ? saved.get('validation')?.outcome === 'resolved' && !saved.get('validation').validationTerminal
          && job.validationId === saved.get('validation').job.id && job.packageSha256 === undefined
        : job.validationId === null && job.packageSha256 === (operation === 'bootstrap'
          ? bootstrapPlan.convertedBootstrapSha256 : scope.convertedPackageSha256))
      && (operation === 'bootstrap' || saved.get('bootstrap')?.outcome === 'resolved'),
    'SALESFORCE_NOM_B_PRODUCTION_JOURNAL_CHANGED');
    saved.set(operation, data);
  }
  check([...saved.values()].every(row => jobId(row.job.id)), 'SALESFORCE_NOM_B_PRODUCTION_SUBMISSION_UNOBSERVED');
  return saved;
}

export async function applyNomBProduction({ scope, plan, provider, journal, runId,
  assertOwner, verifyMirror, assertFilingDisabled, assertAccessUnchanged, assertNoOtherDeployment, now = () => new Date() }) {
  const environment = fcosSalesforceEnvironment('production');
  const inventories = assertPlan(scope, plan, environment);
  check([assertOwner, verifyMirror, assertFilingDisabled, assertAccessUnchanged, assertNoOtherDeployment].every(guard => typeof guard === 'function'),
    'SALESFORCE_NOM_B_PRODUCTION_GUARDS_REQUIRED');
  const saved = readApplyHistory(await journal.read(), scope, runId);
  const readInventory = phase => verifyReviewedOrgInventory({ provider, environment, plan, expected: inventories[phase], now });
  const access = phase => assertAccessUnchanged({ phase, environment });
  const save = async (operation, record) => {
    if (record.status === 'submitting') await assertNoOtherDeployment();
    return journal.checkpoint({ fingerprint: scope.reviewedFingerprint, stage: environment.key,
      operation, record, ...(operation === 'bootstrap' ? {} : { productionRunId: runId }) });
  };
  const own = async () => {
    await assertFilingDisabled();
    const proof = await assertOwner();
    check(isDigest(proof), 'SALESFORCE_NOM_B_PRODUCTION_OWNER_REQUIRED');
    return proof;
  };
  const native = { ...provider, async report(...args) {
    return normalizeRoutineSalesforceReport(await provider.report(...args));
  } };

  await own();
  await verifyMirror();
  await provider.verifyIdentity(environment);
  const savedBootstrap = saved.get('bootstrap');
  let bootstrap = savedBootstrap?.job;
  if (!bootstrap) {
    await readInventory('baseline');
    await access('before');
    const prepared = await provider.prepareBootstrap(environment, plan);
    try {
      check(prepared?.packageSha256 === bootstrapPlan.convertedBootstrapSha256,
        'SALESFORCE_NOM_B_PRODUCTION_BOOTSTRAP_PACKAGE_CHANGED');
      await verifyMirror();
      const ownerDigest = await own();
      const intent = { jobId: null, validationJobId: null, submittedAt: now().toISOString(),
        packageSha256: prepared.packageSha256, ownerDigest };
      await save('bootstrap', { ...intent, status: 'submitting' });
      const submitted = await prepared.submit();
      check(jobId(submitted?.id), 'SALESFORCE_NOM_B_PRODUCTION_SUBMISSION_UNOBSERVED');
      await save('bootstrap', { ...intent, jobId: submitted.id, status: 'Submitted' });
      bootstrap = { id: submitted.id, submittedAt: intent.submittedAt, packageSha256: intent.packageSha256 };
    } finally {
      await prepared?.cleanup?.();
    }
  }

  const report = await native.report(environment, bootstrap.id);
  const expected = reviewedJobExpectations(plan, environment, 'bootstrap');
  const proof = assertReviewedJobReport(report, { ...expected, environment, jobId: bootstrap.id });
  const components = report.details?.componentSuccesses?.filter(entry => !(entry?.componentType === ''
    && entry.fullName === 'package.xml' && ['package.xml', 'zip/package.xml'].includes(entry.fileName)
    && entry.success === true && entry.deleted === false));
  const created = Date.parse(report.createdDate), completed = Date.parse(report.completedDate);
  check(sameReviewedComponents(components?.map(entry => entry.success && entry.deleted === false
    ? `${entry.componentType}:${entry.fullName}` : ''), expected.expectedComponents)
    && Number(report.numberComponentsTotal) === expected.expectedComponents.length
    && created >= Date.parse(bootstrap.submittedAt) - 30_000 && completed >= created && completed <= now().getTime() + 30_000,
  'SALESFORCE_NOM_B_PRODUCTION_BOOTSTRAP_REPORT_CHANGED');
  const bootstrapResult = { status: 'Succeeded', jobId: bootstrap.id, validationJobId: null, submittedAt: bootstrap.submittedAt,
    packageSha256: bootstrap.packageSha256, reportDigest: proof.reportSha256, inventoryDigest: inventoryHashes.bootstrap };
  if (savedBootstrap?.outcome === 'resolved') {
    check(savedBootstrap.evidenceDigest === digest(bootstrapResult), 'SALESFORCE_NOM_B_PRODUCTION_BOOTSTRAP_PROOF_CHANGED');
  }
  if (!saved.has('deployment')) {
    await readInventory('bootstrap');
    await access('bootstrap');
  }
  if (savedBootstrap?.outcome !== 'resolved') {
    await own();
    await save('bootstrap', bootstrapResult);
  }

  const full = await applyExactReviewedMetadata({
    journal: { checkpoint: ({ operation, record }) => save(operation, record),
      readSalesforceCheckpoints: async () => [...readApplyHistory(await journal.read(), scope, runId).values()]
        .filter(row => row.operation !== 'bootstrap') },
    provider: native, environment, plan, fingerprint: scope.reviewedFingerprint, assertOwner: own,
    readInventory: async phase => (await readInventory(phase === 'before' ? 'bootstrap' : 'final')).inventoryHash,
    beforeDigest: inventoryHashes.bootstrap, afterDigest: inventoryHashes.final,
    packageSha256: scope.convertedPackageSha256, expected: plan.manifest, now, reportTerminalValidation: true,
    async beforeQuickDeploy() { await verifyMirror(); await access('bootstrap'); },
  });
  await access('after');
  await verifyMirror();
  await own();
  return { ...full, bootstrapJob: bootstrapResult.jobId, bootstrapReportDigest: bootstrapResult.reportDigest,
    bootstrapPackageSha256: bootstrapResult.packageSha256, bootstrapInventoryDigest: inventoryHashes.bootstrap };
}
