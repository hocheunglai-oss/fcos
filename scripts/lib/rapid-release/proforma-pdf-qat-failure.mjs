import { digest, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal, pendingOperations, validateChain } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';
import { liveSha } from './proforma-date-devee-source.mjs';
import { candidateSha, components } from './proforma-pdf-promotion-source.mjs';

export const originalPdfQatFailure = Object.freeze({
  releaseId: 'salesforce-buyer-proforma-pdf-qat',
  runId: 48515785566,
  revision: '3a4b0cb03c765be69cddd4b9b511104d35c14cd9',
  fingerprint: 'cb7edb83eb4828a334f14c9ac1c7873442971b65e0f906701e8a073749d7b7f6',
  mirror: '6a7fced9e08ef70a3f96660d25f29a853fe879a0',
  mirrorCheckpoint: 8436688298,
  validationIntent: 8436694641,
  validationCheckpoint: 8436696044,
  validationJob: '0AfBh000006qmYAKAY',
  packageSha256: 'af980aaeac55e895a71495c05106e7bddfc6b37b92cb115cc2a3c40030e429b7',
  completedAt: '2026-12-10T09:38:00.000Z',
});
const original = originalPdfQatFailure;
const ownerId = 265701760;
const botId = 41898282;
const approved = 'Approve FCOS buyer proforma PDF mirror and QAT for ' + candidateSha + ' from ' + liveSha;
const knownFailures = { FcosTradeProformaServiceTest: 5, InvoiceControllerTest: 15, InvoiceReplacementTest: 1 };
const integrationStack = /^Class\.MovementCompanyQueueable\.getUploadConfig: line 161, column 1\r?\nClass\.MovementCompanyQueueable\.execute: line 59, column 1$/u;
const owner = user => user?.id === ownerId && user.login === targets().account;

export function assertOriginalPdfQatFailure({ run, reviews, records, report }) {
  check(run?.id === original.runId && run.repository?.id === 1278654816 && run.head_sha === original.revision
    && run.head_branch === 'main' && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'completed' && run.conclusion === 'failure'
    && nativeWorkflowPath(run) === '.github/workflows/fcos-proforma-pdf-qat.yml'
    && owner(run.actor) && owner(run.triggering_actor), 'PROFORMA_PDF_ORIGINAL_QAT_RUN_CHANGED');
  const decisions = reviews.filter(item => item.environments?.some(gate => gate.id === 23178773471
    && gate.name === 'fcos-production-release'));
  check(decisions.length === 1 && decisions[0].state === 'approved' && owner(decisions[0].user)
    && decisions[0].comment === approved, 'PROFORMA_PDF_ORIGINAL_QAT_APPROVAL_CHANGED');

  check(records.every(row => row.creator?.id === botId && row.sha === liveSha
    && row.environment === 'fcos-release-journal-v1'), 'PROFORMA_PDF_ORIGINAL_QAT_JOURNAL_OWNER_CHANGED');
  const chain = validateChain(records, original.fingerprint, original.releaseId);
  const [prepared, mirrorIntent, mirror, intent, submitted] = chain;
  check(chain.length === 5 && chain.length === records.length && prepared.payload.event === 'release.prepared'
    && mirrorIntent.payload.event === 'salesforce.checkpoint' && mirrorIntent.payload.data.stage === 'shared_mirror'
    && mirrorIntent.payload.data.operation === 'publication' && mirrorIntent.payload.data.outcome === 'pending'
    && mirror.id === original.mirrorCheckpoint && mirror.payload.event === 'salesforce.checkpoint'
    && mirror.payload.data.stage === 'shared_mirror' && mirror.payload.data.operation === 'publication'
    && mirror.payload.data.outcome === 'resolved' && mirror.payload.data.mirror?.pullRequest === 9
    && mirror.payload.data.mirror?.commit === original.mirror
    && intent.id === original.validationIntent && submitted.id === original.validationCheckpoint
    && [intent, submitted].every(row => row.payload.event === 'salesforce.checkpoint'
      && row.payload.data.stage === 'qat' && row.payload.data.operation === 'validation'
      && row.payload.data.outcome === 'pending' && row.payload.data.fingerprint === original.fingerprint
      && row.payload.data.job?.validationId === null && row.payload.data.job?.packageSha256 === original.packageSha256)
    && intent.payload.data.job.id === null && submitted.payload.data.job.id === original.validationJob
    && intent.payload.data.job.submittedAt === submitted.payload.data.job.submittedAt
    && pendingOperations(chain).length === 1, 'PROFORMA_PDF_ORIGINAL_QAT_JOURNAL_CHANGED');

  const job = submitted.payload.data.job;
  check(report?.id === job.id && report.status === 'Failed' && report.done === true && report.success === false
    && report.checkOnly === true && report.rollbackOnError === true
    && report.completedDate === original.completedAt && Date.parse(report.createdDate) >= Date.parse(job.submittedAt) - 30000
    && Date.parse(report.createdDate) <= Date.parse(report.completedDate) && Number(report.numberComponentErrors) === 0
    && Number(report.numberComponentsTotal) === components.length && Number(report.numberComponentsDeployed) === components.length
    && Number(report.numberTestsTotal) === 56 && Number(report.numberTestsCompleted) === 35
    && Number(report.numberTestErrors) === 21, 'PROFORMA_PDF_ORIGINAL_QAT_NATIVE_RESULT_CHANGED');
  const members = report.details?.componentSuccesses?.filter(row =>
    !(row.componentType === '' && row.fullName === 'package.xml')).map(row => row.componentType + ':' + row.fullName);
  check(members?.length === components.length && new Set(members).size === components.length
    && components.every(component => members.includes(component.id)), 'PROFORMA_PDF_ORIGINAL_QAT_NATIVE_SCOPE_CHANGED');
  const failures = report.details?.runTestResult?.failures;
  check(Array.isArray(failures) && failures.length === 21 && failures.every(item => Object.hasOwn(knownFailures, item.name)
    && integrationStack.test(item.stackTrace || ''))
    && [...Object.entries(knownFailures)].every(([name, count]) => failures.filter(item => item.name === name).length === count)
    && new Set(failures.map(item => item.name + ':' + item.methodName)).size === 21,
  'PROFORMA_PDF_ORIGINAL_QAT_FAILURE_SIGNATURE_CHANGED');

  return {
    fingerprint: original.fingerprint, jobId: job.id, validationJobId: null, status: 'Failed',
    submittedAt: job.submittedAt, packageSha256: original.packageSha256, reportDigest: digest(report),
    originalIntentId: intent.id, originalSubmissionId: submitted.id, expectedPreviousHash: submitted.payload.recordHash,
  };
}

const repo = '/repos/' + targets().repository;

export async function readOriginalPdfQatJournal(github) {
  const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.fingerprint, actorIds: [botId] });
  const [records, run, reviews] = await Promise.all([
    journal.read(), github.read(repo + '/actions/runs/' + original.runId),
    github.read(repo + '/actions/runs/' + original.runId + '/approvals'),
  ]);
  const terminal = records[5];
  check(records.length === 5 || records.length === 6 && terminal.payload.event === 'salesforce.checkpoint'
    && terminal.payload.data.stage === 'qat' && terminal.payload.data.operation === 'validation'
    && terminal.payload.data.outcome === 'resolved' && terminal.payload.data.job?.id === original.validationJob,
  'PROFORMA_PDF_FIXTURE_ORIGINAL_JOURNAL_CHANGED');
  check(run.status === 'completed' && run.conclusion === 'failure' && run.run_attempt === 1
    && run.head_sha === original.revision, 'PROFORMA_PDF_FIXTURE_ORIGINAL_RUN_CHANGED');
  return { records, run, reviews, terminal, journal };
}

export async function closeOriginalPdfQatFailure(github, report, assertOwner, { allowAppend = false } = {}) {
  const chain = await readOriginalPdfQatJournal(github);
  const { expectedPreviousHash, fingerprint: originalFingerprint, ...record } = assertOriginalPdfQatFailure({
    ...chain, records: chain.records.slice(0, 5), report,
  });
  const checkTerminal = entry => {
    check(entry?.payload.previousHash === expectedPreviousHash && entry.payload.data.evidenceDigest === digest(record)
      && entry.payload.data.outcome === 'resolved' && entry.payload.data.job?.id === original.validationJob,
    'PROFORMA_PDF_FIXTURE_ORIGINAL_CLOSEOUT_CHANGED');
    return { id: entry.id, hash: entry.payload.recordHash };
  };
  if (chain.terminal) return checkTerminal(chain.terminal);
  check(allowAppend, 'PROFORMA_PDF_FIXTURE_ORIGINAL_CLOSEOUT_REQUIRED');
  await assertOwner();
  check((await chain.journal.read()).at(-1)?.payload.recordHash === expectedPreviousHash,
    'PROFORMA_PDF_FIXTURE_ORIGINAL_JOURNAL_ADVANCED');
  return checkTerminal(await chain.journal.checkpoint({ fingerprint: originalFingerprint, stage: 'qat', operation: 'validation', record }));
}
