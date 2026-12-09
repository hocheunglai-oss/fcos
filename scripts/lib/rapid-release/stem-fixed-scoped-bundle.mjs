import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { deveeSourceProof } from '../../salesforce-workflow-state.mjs';
import { executeSharedMirror, sourceInventory } from '../../sync-salesforce-shared-repository.mjs';
import { assertReviewedJobReport, readReviewedInventory } from '../salesforce-reviewed-release.mjs';
import { digest, requireCondition, targets } from './contract.mjs';
import { githubClient } from './providers.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { verifyStemFixedBundle } from './stem-fixed-bundle-readback.mjs';
import { verifyStemFixedPreparation } from './stem-fixed-preparation-receipt.mjs';
import { restoreStemFixedPromotionState } from './stem-fixed-promotion-state.mjs';
import { readStemFixedQatClosure } from './stem-fixed-qat-closure.mjs';
import { retainsStaffPaymentReporter, STEM_FIXED_PAYMENT_LAYOUT_SOURCE, stemFixedPaymentLayoutReleaseId } from './trade-fx-runtime-profile.mjs';

const bundle = 'fcbStemExtraCosts';
const member = 'LightningComponentBundle:' + bundle;
const paths = ['.css', '.html', '.js', '.js-meta.xml'].map(ext => 'lwc/' + bundle + '/' + bundle + ext);
const metadataDirectory = 'force-app/main/default';
const qatValidation = '0AfBh000006qPzmKAE';
const qatSubmittedAt = '2026-12-09T07:03:53.000Z';
const qatTestMethod = 'exposesOnlyParentCanonicalSideAndOwnNativeAmounts';
const paymentLayoutDigests = Object.freeze({
  qat: '9d597eb8f34e685aa19e37b037a04f3ad04616091791361735a89716b3355096',
  production: '22b1956e3fe924c39f3c238dd4d83ba68e0c5a4b073ad264f9fcd5516fd9ff11',
});
const testClass = 'FcosTradeCurrencyExtraCostControllerTest';
const testPlan = { level: 'RunSpecifiedTests', minimumTests: 1, tests: [testClass] };
const reviewedXml = `<?xml version="1.0" encoding="UTF-8"?>
<Package xmlns="http://soap.sforce.com/2006/04/metadata">
  <types>
    <members>fcbStemExtraCosts</members>
    <name>LightningComponentBundle</name>
  </types>
  <version>67.0</version>
</Package>
`;

export function prepareScopedStemPackage({ sourceRoot, directory }) {
  requireCondition(digest(Buffer.from(reviewedXml)) === '05faa640bf168b4329a9e7a41d7a5c093dce81e10b62b19f78b2c4f190e4126f',
    'STEM_FIXED_SCOPED_MANIFEST_CHANGED');
  const scopedRoot = join(directory, metadataDirectory);
  mkdirSync(join(scopedRoot, 'lwc', bundle), { recursive: true });
  for (const path of paths) writeFileSync(join(scopedRoot, path), readFileSync(join(sourceRoot, path)), { flag: 'wx' });
  writeFileSync(join(directory, 'package.xml'), reviewedXml, { flag: 'wx' });
  const finalInventory = readReviewedInventory(scopedRoot);
  requireCondition(Object.keys(finalInventory.files).length === paths.length, 'STEM_FIXED_SCOPED_PACKAGE_INVALID');
  return { manifestPath: 'package.xml', manifest: [member], review: { components: [{ id: member, files: paths }] },
    binding: { manifestSha256: digest(Buffer.from(reviewedXml)), testPlan }, finalInventory };
}

export function verifyScopedStemJob(report, { environment, jobId, validation, quickValidation }) {
  const proof = assertReviewedJobReport(report, { environment, jobId, validation, testPlan, expectedComponents: [member], quickValidation });
  requireCondition(report.rollbackOnError === true && report.numberComponentsTotal === 1, 'STEM_FIXED_SCOPED_JOB_COMPONENTS_CHANGED');
  if (jobId === qatValidation) {
    const tests = [report.details?.runTestResult?.successes || []].flat();
    requireCondition(environment.key === 'qat' && validation === true && report.createdDate === qatSubmittedAt
      && tests.length === 1 && tests[0].name === testClass && tests[0].methodName === qatTestMethod, 'STEM_FIXED_SCOPED_QAT_ADOPTION_CHANGED');
  }
  const rows = [report.details?.componentSuccesses || []].flat();
  const components = rows.filter(row => row.success === true && row.fullName !== 'package.xml');
  requireCondition(components.length === 1 && components[0].componentType === 'LightningComponentBundle'
    && components[0].fullName === bundle && components[0].deleted !== true, 'STEM_FIXED_SCOPED_JOB_COMPONENTS_CHANGED');
  return proof;
}

function runSf(environment, args, { env, cwd }) {
  const response = spawnSync('sf', [...args, '--target-org', environment.alias, '--json'], {
    cwd, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000, maxBuffer: 12 * 1024 * 1024,
  });
  requireCondition(response.status === 0, 'STEM_FIXED_SCOPED_NATIVE_READ_FAILED');
  const result = JSON.parse(response.stdout);
  requireCondition(result.status === 0 && result.result, 'STEM_FIXED_SCOPED_NATIVE_READ_FAILED');
  return result.result;
}

function readBoundary(environment, commandEnvironment) {
  const directory = mkdtempSync(join(tmpdir(), 'fcos-stem-layout-read-'));
  try {
    const options = { cwd: directory, env: commandEnvironment };
    writeFileSync(join(directory, 'sfdx-project.json'), JSON.stringify({
      packageDirectories: [{ path: 'force-app', default: true }], namespace: '', sourceApiVersion: '67.0',
    }));
    mkdirSync(join(directory, 'force-app'));
    for (const object of ['Payment__c', 'Opportunity']) {
      const result = runSf(environment, ['sobject', 'describe', '--sobject', object], options);
      requireCondition(Array.isArray(result.fields) && result.fields.length > 0 && !result.fields.some(field => field.name === 'CurrencyIsoCode'),
        'STEM_FIXED_NATIVE_MULTICURRENCY_CHANGED');
    }
    const layout = runSf(environment, ['project', 'retrieve', 'start', '--metadata', 'Layout:Payment__c-Payment Layout', '--wait', '1'], options);
    requireCondition(layout.success === true && layout.done === true && layout.status === 'Succeeded', 'STEM_FIXED_PAYMENT_LAYOUT_READ_FAILED');
    const layoutHash = digest(readFileSync(join(directory, metadataDirectory, 'layouts', 'Payment__c-Payment Layout.layout-meta.xml')));
    requireCondition(layoutHash === paymentLayoutDigests[environment.key], 'STEM_FIXED_PAYMENT_LAYOUT_CHANGED');
    if (environment.key === 'production') {
      const settings = runSf(environment, ['data', 'query', '--query',
        "SELECT Enabled__c, Cash_Enabled__c FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId = '" + environment.orgId + "' LIMIT 2"], options);
      requireCondition(settings.done === true && settings.records?.length === 1 && settings.records[0].Enabled__c === false
        && settings.records[0].Cash_Enabled__c === false, 'STEM_FIXED_ORG_FX_CHANGED');
    }
    return layoutHash;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export async function applyReviewedPrerequisites({ manifest, approval, env, salesforce, salesforceCandidateDirectory, plan }) {
  const { fingerprint, sourceTreeHash } = STEM_FIXED_PAYMENT_LAYOUT_SOURCE;
  requireCondition(manifest.releaseId === stemFixedPaymentLayoutReleaseId && retainsStaffPaymentReporter(manifest)
    && plan.salesforceFingerprint === fingerprint && plan.salesforceSourceTreeHash === sourceTreeHash
    && approval.nativeReviewVerified === true && approval.manifestHash === digest(manifest) && approval.reviewer === targets().account,
  'STEM_FIXED_SCOPED_APPROVAL_REQUIRED');
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: manifest.candidate.sha, actions: true });
  const [closure, preparation] = await Promise.all([
    readStemFixedQatClosure({ github, manifest }),
    verifyStemFixedPreparation({ github, manifest, handoverId: Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID) }),
  ]);
  requireCondition(closure.receipt.id === plan.stemFixedPaymentLayoutClosureId && preparation.mirrorReceiptId === plan.stemFixedMirrorReceiptId
    && preparation.sourceTreeHash === sourceTreeHash, 'STEM_FIXED_SCOPED_CHECKPOINT_CHANGED');
  const sourceRoot = join(salesforceCandidateDirectory, metadataDirectory);
  const verifySource = () => requireCondition(sourceInventory(sourceRoot).sourceTreeHash === sourceTreeHash, 'STEM_FIXED_SCOPED_OWNED_TREE_CHANGED');
  verifySource();
  const directory = mkdtempSync(join(tmpdir(), 'fcos-stem-fixed-scoped-'));
  try {
    const commandEnvironment = authenticateHostedSalesforce({ directory, cwd: salesforceCandidateDirectory, env });
    const packageDirectory = join(directory, 'package');
    const scoped = prepareScopedStemPackage({ sourceRoot, directory: packageDirectory });
    const native = cliSalesforceProvider({ cwd: packageDirectory, commandEnvironment });
    const state = await restoreStemFixedPromotionState({
      preparation, checkpoints: [],
      readNativeJob(environment, id) { native.verifyIdentity(environment); return native.report(environment, id); },
    });
    verifyStemFixedBundle({ environment: fcosSalesforceEnvironment('devee'), sourceRoot, commandEnvironment });
    const mirror = () => executeSharedMirror({
      mode: 'check', metadataRoot: sourceRoot, assertPublicationCurrent: verifySource,
      proofResolver(inventory) {
        requireCondition(inventory.sourceTreeHash === sourceTreeHash, 'STEM_FIXED_SCOPED_MIRROR_TREE_CHANGED');
        return deveeSourceProof(state);
      },
      expectedHead: { pullRequest: preparation.mirrorPullRequest, commit: preparation.mirrorCommit },
    });
    mirror();

    const completedOperations = [];
    for (const stage of ['qat', 'production']) {
      const environment = fcosSalesforceEnvironment(stage);
      native.verifyIdentity(environment);
      const before = readBoundary(environment, commandEnvironment);
      const checkpoints = await salesforce.journal.readCheckpoints();
      const gate = operation => salesforce.ownership.assert({ fingerprint, stage, orgId: environment.orgId, operation });
      const checkpoint = (operation, record) => salesforce.journal.checkpoint({ fingerprint, stage, operation, record });
      async function job(operation, validationJobId, submit, { adoptedId, prepare } = {}) {
        const existing = checkpoints.find(row => row.stage === stage && row.operation === operation);
        if (existing) {
          requireCondition(existing.fingerprint === fingerprint && existing.job?.id && existing.job.validationId === validationJobId
            && (!adoptedId || existing.job.id === adoptedId && existing.job.submittedAt === qatSubmittedAt)
            && (!prepare || /^[a-f0-9]{64}$/u.test(existing.job.packageSha256 || '')),
          'STEM_FIXED_SCOPED_ORIGINAL_JOB_READBACK_REQUIRED');
          return { jobId: existing.job.id, validationJobId, submittedAt: existing.job.submittedAt,
            ...(existing.job.packageSha256 && { packageSha256: existing.job.packageSha256 }) };
        }
        const prepared = prepare?.();
        try {
          const ownership = await gate(operation);
          const intent = { validationJobId, submittedAt: adoptedId ? qatSubmittedAt : new Date().toISOString(),
            ...(prepared && { packageSha256: prepared.packageSha256 }) };
          if (!adoptedId) {
            await checkpoint(operation, { ...intent, jobId: null, status: 'submitting' });
            verifySource();
            requireCondition(Date.parse(ownership.expiresAt) > Date.now(), 'STEM_FIXED_SCOPED_OWNERSHIP_EXPIRED');
          }
          const jobId = adoptedId ?? (prepared ? prepared.submit() : submit())?.id;
          requireCondition(/^0Af[A-Za-z0-9]{15}$/u.test(jobId || ''), 'STEM_FIXED_SCOPED_ORIGINAL_JOB_READBACK_REQUIRED');
          const saved = { ...intent, jobId };
          if (!adoptedId) await checkpoint(operation, { ...saved, status: 'Submitted' });
          return saved;
        } finally {
          prepared?.cleanup();
        }
      }
      const validation = await job('validation', null, undefined, stage === 'qat'
        ? { adoptedId: qatValidation } : { prepare: () => native.prepareValidation(environment, scoped) });
      const validationReport = native.report(environment, validation.jobId);
      const validationProof = verifyScopedStemJob(validationReport, { environment, jobId: validation.jobId, validation: true });
      if (!checkpoints.some(row => row.stage === stage && row.operation === 'validation' && row.outcome === 'resolved')) {
        await checkpoint('validation', { ...validation, status: 'Succeeded', reportDigest: validationProof.reportSha256 });
      }
      const deployment = await job('deployment', validation.jobId, () => native.deploy(environment, validation.jobId));
      const deploymentProof = verifyScopedStemJob(native.report(environment, deployment.jobId), {
        environment, jobId: deployment.jobId, validation: false, quickValidation: { id: validation.jobId, report: validationReport },
      });
      const bundleReadback = verifyStemFixedBundle({ environment, sourceRoot, commandEnvironment });
      requireCondition(readBoundary(environment, commandEnvironment) === before, 'STEM_FIXED_PAYMENT_LAYOUT_CHANGED');
      if (!checkpoints.some(row => row.stage === stage && row.operation === 'deployment' && row.outcome === 'resolved')) {
        await checkpoint('deployment', { ...deployment, status: 'Succeeded', reportDigest: deploymentProof.reportSha256,
          bundleReadback, paymentLayoutDigest: before });
      }
      for (const [operation, proof] of [['validation', validationProof], ['deployment', deploymentProof]]) {
        completedOperations.push({ operationId: 'salesforce:' + stage + ':' + operation,
          evidenceDigest: digest({ proof, bundleReadback, paymentLayoutDigest: before }), verified: true, intentRecorded: true });
      }
      mirror();
    }
    return { passed: true, manifestHash: digest(manifest), backwardCompatible: true, completedOperations,
      salesforce: { order: 'devee-mirror-qat-production', mirrorVerified: true, sourceTreeHash, fingerprint } };
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
