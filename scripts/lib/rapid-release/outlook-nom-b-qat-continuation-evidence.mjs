import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { pendingOperations, validateChain } from './journal.mjs';
import { NOM_B_BRIDGE_COMPONENTS, NOM_B_REPAIRED_SCHEMA } from './outlook-nom-b-schema-sandbox-plan.mjs';

export const nomBQatContinuation = Object.freeze({
  releaseId: 'nom-b-pilot-schema-fixture-recovery-dec20',
  manifestHash: 'e56df7b1a33e10087fa999ebe288387b97577549257a67e077c87f44da32c703',
  originalRun: 50582107760,
  originalClosure: 8699342131,
  originalClosureHash: '8cf481aa6a540c6d0b7d389e732d66fc16ab4e36199b3deee7d7e6dab9261de5',
  originalFailedJob: '0AfBh000006t7v4KAA',
  mirrorHead: '21466e6ce8ee823026f93fc0f8d26c1caf8647a7',
  mirrorReceipt: 8699219942,
  deveeBootstrap: '0AfHF000007QZz00AG',
  deveeValidation: '0AfHF000007QpZ70AK',
  deveeDeployment: '0AfHF000007Qpaj0AC',
  qatBootstrap: '0AfBh000006t837KAA',
  qatBootstrapReceipt: 8699228745,
  qatDiagnostic: '0AfBh000006tKM3KAM',
  qatDiagnosticManifestSha256: '9f0e8c37ca23c486d4f04347727c555986b2620a1ae0c22b81c8dc1f0fd912b8',
  correctedSource: 'bed2a0a1f4a319dcc3f5f02fdd3be4ec06c6088f',
  correctedInvoiceBody: 'a8238b05ebf9d7f9634bd1a639ef4ab0955446e7c127d848f98427879535cf82',
  existingInvoiceBody: '82a8afb26a46c3c51d8e26843160005427b2f1fa68664992eac8e903611fabfb',
});

const invoice = 'InvoiceControllerTest';
const invoiceMethod = 'restrictedSalesSupportCanReadInvoiceBlockerAndCaptureOneReminder';
const qat = fcosSalesforceEnvironment('qat');
const expectedComponents = [...NOM_B_BRIDGE_COMPONENTS, ...NOM_B_REPAIRED_SCHEMA.testComponents, `ApexClass:${invoice}`].sort();
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
const list = v => Array.isArray(v) ? v : v ? [v] : [];
const requireEvidence = (condition, code) => { if (!condition) throw new Error(code); };

export function verifyNomBQatDiagnostic({ report, identity, authorId, manifestSha256, invoiceBodySha256 }) {
  const pin = nomBQatContinuation;
  requireEvidence(identity?.orgId === qat.orgId && identity?.username === qat.username && identity?.isSandbox === true
    && typeof authorId === 'string' && /^005[A-Za-z0-9]{15}$/u.test(authorId)
    && (report?.createdBy === authorId || report?.createdBy === authorId.slice(0, 15)), 'NOM_B_QAT_ACTOR_CHANGED');
  requireEvidence(manifestSha256 === pin.qatDiagnosticManifestSha256 && invoiceBodySha256 === pin.correctedInvoiceBody,
    'NOM_B_QAT_REVIEWED_BYTES_CHANGED');
  requireEvidence(report.id === pin.qatDiagnostic && report.status === 'Succeeded' && report.success === true
    && report.done === true && report.checkOnly === true && report.rollbackOnError === true
    && report.numberComponentErrors === 0 && report.numberTestErrors === 0 && report.numberTestsCompleted === 784
    && report.numberTestsTotal === 784 && report.numberComponentsTotal === expectedComponents.length, 'NOM_B_QAT_DIAGNOSTIC_INCOMPLETE');
  const components = list(report.details?.componentSuccesses).filter(row => !(row.componentType === '' && row.fullName === 'package.xml'));
  requireEvidence(components.every(row => row.success === true)
    && same(components.map(row => `${row.componentType}:${row.fullName}`).sort(), expectedComponents), 'NOM_B_QAT_VALIDATED_COMPONENTS_CHANGED');
  const tests = report.details?.runTestResult;
  requireEvidence(list(tests?.failures).length === 0
    && list(tests?.codeCoverageWarnings).length === 0
    && list(tests?.successes).some(row => row.name === invoice && row.methodName === invoiceMethod), 'NOM_B_QAT_INVOICE_TEST_UNVERIFIED');
  return { job: report.id, testsPassed: 784, checkOnly: true, completedAt: report.completedDate, admissibleForQuickDeploy: false };
}

export function verifyNomBQatContinuationJournal({ records, githubActionsActorId, run, mirror, reports }) {
  const pin = nomBQatContinuation;
  requireEvidence(run?.id === pin.originalRun && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'failure',
    'NOM_B_ORIGINAL_QAT_RUN_CHANGED');
  const own = records.filter(row => row.payload?.releaseId === pin.releaseId);
  requireEvidence(Number.isSafeInteger(githubActionsActorId) && own.every(row => row.creator?.id === githubActionsActorId),
    'NOM_B_ORIGINAL_JOURNAL_ACTOR_CHANGED');
  const chain = validateChain(own, pin.manifestHash, pin.releaseId);
  const last = chain.at(-1);
  requireEvidence(last?.id === pin.originalClosure && last.payload.recordHash === pin.originalClosureHash
    && last.payload.event === 'salesforce.checkpoint' && last.payload.data.stage === 'qat'
    && last.payload.data.operation === 'validation' && last.payload.data.outcome === 'resolved'
    && last.payload.data.job?.id === pin.originalFailedJob && pendingOperations(chain).length === 0
    && !chain.some(row => row.payload.data.stage === 'production'), 'NOM_B_ORIGINAL_QAT_NOT_CLOSED');
  const published = chain.find(row => row.id === pin.mirrorReceipt)?.payload.data;
  const qatBoot = chain.find(row => row.id === pin.qatBootstrapReceipt)?.payload.data;
  requireEvidence(mirror?.number === 9 && mirror.state === 'open' && mirror.draft === true && mirror.head?.sha === pin.mirrorHead
    && published?.stage === 'shared_mirror' && published.outcome === 'resolved' && published.mirror?.commit === pin.mirrorHead
    && qatBoot?.stage === 'qat' && qatBoot.outcome === 'resolved' && qatBoot.job?.id === pin.qatBootstrap,
    'NOM_B_SAVED_MIRROR_OR_BOOTSTRAP_CHANGED');
  const expected = { deveeBootstrap: [pin.deveeBootstrap, false], deveeValidation: [pin.deveeValidation, true],
    deveeDeployment: [pin.deveeDeployment, false], qatBootstrap: [pin.qatBootstrap, false] };
  for (const [key, [id, checkOnly]] of Object.entries(expected)) {
    const result = reports[key];
    requireEvidence(result?.id === id && result.status === 'Succeeded' && result.done === true
      && result.checkOnly === checkOnly && result.numberComponentErrors === 0 && result.numberTestErrors === 0,
      'NOM_B_SAVED_PROVIDER_JOB_CHANGED');
  }
  return { resolvedOriginalClosure: last.id, unchangedBridgeDeployment: pin.deveeDeployment, qatBootstrap: pin.qatBootstrap,
    priorMirror: { pullRequest: 9, commit: pin.mirrorHead }, supplementalDeveeDeploymentRequired: true, productionAuthority: false };
}
