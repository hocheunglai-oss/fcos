import { assertAuthorization, digest, isDigest, isSha, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { assertSmokeProof } from './engine.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { readLocalMirrorStage } from './local-mirror-handoff.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

export const stemFixedQatOriginal = Object.freeze({
  runId: 48245929808,
  attempt: 1,
  repositoryId: 1278654816,
  ownerId: 265701760,
  botId: 41898282,
  controller: '06c1808f961958a7af6512db36f251621c4e6b2f',
  handoverId: 8401860219,
  databaseReceiptId: 164,
  manifestHash: '436778f215a2624ebf52dafe1d13ffa2659c009941028ee87c64548409c778ab',
  candidate: '958a485315cc24d7f056462eac659ebb4825e06e',
  releaseId: 'rapid-958a485315cc-stem-fixed-unit-checkpoint-recovery',
  liveSha: 'e377f61efdbf83a911d43748cb7ccea0d6762fd4',
  liveDeploymentId: 'dpl_GxBm3Ab3eTwHGFnLkDPHVTKWdrwk',
  stagedDeploymentId: 'dpl_E19BnnRCZ4RERjYkuckFHhsJybuM',
  stagedArtifactDigest: '848fc01fd34d64157d38a93621f3cbcd048fa8de2958d67fcd4fb17c4ddd5577',
  head: '49d4177a74fe976b21630fcd822dd9305454d115c07d4bf4cec7985185aed059',
  qatJobId: '0AfBh000006qPjdKAE',
  qatSubmittedAt: '2026-12-09T07:00:46.920Z',
  fingerprint: '726df06a794b212d1ea538091b8cfa4fc5b4e2bd4c5e3e08f755afe9167ef904',
  sourceTreeHash: '689d922f7c21b9f60cf9551f897b2158b65172723a691b4ba27ad2f00c883e82',
});

export const stemFixedQatClosureWorkflow = '.github/workflows/fcos-stem-fixed-qat-closure.yml';
export const stemFixedQatClosureTitle = 'Close failed FCOS STEM Fixed Unit QAT validation';
export const stemFixedQatClosureJob = 'close-stem-fixed-qat-validation';
export const stemFixedQatClosureEnvironment = Object.freeze({ id: 23178773471, name: 'fcos-production-release' });

const original = stemFixedQatOriginal;
const repo = '/repos/' + targets().repository;
const operationId = original.releaseId + '-prerequisites';
const failedLayout = 'Payment__c-Payment Layout';
const failedField = 'Payment__c.CurrencyIsoCode';
const same = (left, right) => digest(left) === digest(right);
export const isStemFixedQatOwner = actor => actor?.id === original.ownerId && actor.login === targets().account;
const isBot = actor => actor?.id === original.botId && actor.login === 'github-actions[bot]';

const history = [
  [8401932441, 'release.prepared'], [8401932665, 'build.passed'], [8401937362, 'stage.intent'],
  [8401938362, 'stage.result'], [8402044755, 'smoke.passed'], [8402167531, 'approval.accepted'],
  [8402171991, 'prerequisites.intent'], ...[8402187716, 8402189901, 8402204775, 8402206947, 8402221889]
    .map(id => [id, 'salesforce.checkpoint']), [8402222205, 'obstacle.detected'],
];

export function assertStemFixedQatReview(approvals) {
  const reviews = Array.isArray(approvals) && approvals.filter(review => review.environments?.some(environment =>
    environment.id === stemFixedQatClosureEnvironment.id && environment.name === stemFixedQatClosureEnvironment.name));
  check(reviews?.length === 1 && reviews[0].state === 'approved' && isStemFixedQatOwner(reviews[0].user),
    'STEM_FIXED_QAT_CLOSURE_NATIVE_REVIEW_REQUIRED');
}

export function assertStemFixedQatTerminalReport(report, completedBy) {
  const failures = [report?.details?.componentFailures].flat().filter(Boolean);
  const [failure] = failures;
  const created = Date.parse(report?.createdDate);
  const completed = Date.parse(report?.completedDate);
  check(report?.id === original.qatJobId && report.status === 'Failed' && report.done === true
    && report.success === false && report.checkOnly === true && report.rollbackOnError === true
    && report.numberComponentErrors === 1 && report.numberTestErrors === 0 && report.numberTestsTotal === 0
    && failures.length === 1 && failure.componentType === 'Layout' && failure.fullName === failedLayout
    && failure.fileName === 'layouts/' + failedLayout + '.layout'
    && failure.problem === 'In field: field - no CustomField named ' + failedField + ' found'
    && failure.problemType === 'Error' && failure.success === false && failure.changed === false
    && failure.created === false && failure.deleted === false
    && Date.parse(original.qatSubmittedAt) <= created && created <= completed && completed <= Date.parse(completedBy),
  'STEM_FIXED_QAT_CLOSURE_TERMINAL_REPORT_MISMATCH');
  return {
    jobId: report.id, status: report.status, checkOnly: true,
    completedAt: new Date(completed).toISOString(), reportDigest: digest(report),
  };
}

export function stemFixedQatClosureResult({ closureRunId, closureController, evidenceDigest, reportDigest }) {
  check(Number.isSafeInteger(closureRunId) && closureRunId > original.runId && isSha(closureController)
    && closureController !== original.controller && isDigest(evidenceDigest) && isDigest(reportDigest),
  'STEM_FIXED_QAT_CLOSURE_EVIDENCE_INVALID');
  return {
    operationId, outcome: 'not_applied', reason: 'qat_validation_failed_payment_layout_currency_field',
    originalRunId: original.runId, originalRunAttempt: original.attempt, originalHead: original.head,
    stagedDeploymentId: original.stagedDeploymentId, liveDeploymentId: original.liveDeploymentId,
    salesforceFingerprint: original.fingerprint, salesforceSourceTreeHash: original.sourceTreeHash,
    qatValidationJobId: original.qatJobId, qatValidationStatus: 'Failed', qatValidationCheckOnly: true,
    qatDeploymentSubmitted: false, productionSalesforceSubmitted: false, promotionSubmitted: false,
    closureRunId, closureController, evidenceDigest, reportDigest,
  };
}

function historicalExecution(run, jobs, reviews) {
  check(run?.id === original.runId && run.repository?.id === original.repositoryId
    && run.repository.full_name === targets().repository && run.run_attempt === original.attempt
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.head_sha === original.controller
    && run.status === 'completed' && run.conclusion === 'failure' && isStemFixedQatOwner(run.actor)
    && isStemFixedQatOwner(run.triggering_actor) && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml'
    && run.display_title === `FCOS rapid resume ${original.manifestHash} ${original.candidate}`,
  'STEM_FIXED_QAT_CLOSURE_ORIGINAL_RUN_MISMATCH');
  const expected = [
    ['quality', 148104282779, 'success'], ['stage-and-smoke', 148104654085, 'success'], ['go-live', 148108123158, 'failure'],
  ];
  check(jobs?.total_count === expected.length && jobs.jobs?.length === expected.length
    && expected.every(([name, id, conclusion]) => jobs.jobs.some(job => job.name === name && job.id === id
      && job.run_id === run.id && job.run_attempt === original.attempt && job.status === 'completed' && job.conclusion === conclusion
      && Date.parse(run.created_at) <= Date.parse(job.started_at) && Date.parse(job.started_at) <= Date.parse(job.completed_at))),
  'STEM_FIXED_QAT_CLOSURE_ORIGINAL_JOBS_MISMATCH');
  assertStemFixedQatReview(reviews);
  return jobs.jobs.find(job => job.name === 'go-live');
}

export function verifyStemFixedQatJournal(chain, goLiveCompletedAt) {
  const prior = chain.slice(0, history.length);
  const receipt = chain[history.length];
  check(chain.length === history.length + Number(Boolean(receipt))
    && history.every(([id, event], index) => prior[index]?.id === id && prior[index]?.payload.event === event
      && isBot(prior[index].creator))
    && prior.at(-1)?.payload.recordHash === original.head
    && chain.every(row => row.sha === original.candidate && row.ref === original.candidate
      && row.environment === 'fcos-release-journal-v1' && row.task === 'fcos-release-journal'),
  'STEM_FIXED_QAT_CLOSURE_JOURNAL_BOUNDARY_CHANGED');
  const [intent, submitted, resolved] = prior.slice(9, 12).map(row => row.payload.data);
  const job = { id: original.qatJobId, validationId: null, submittedAt: original.qatSubmittedAt };
  check([intent, submitted, resolved].every(data => data.stage === 'qat' && data.operation === 'validation'
    && data.fingerprint === original.fingerprint && isDigest(data.evidenceDigest))
    && intent.outcome === 'pending' && same(intent.job, { ...job, id: null })
    && submitted.outcome === 'pending' && same(submitted.job, job)
    && resolved.outcome === 'resolved' && same(resolved.job, job)
    && Date.parse(prior.at(-1).created_at) <= Date.parse(goLiveCompletedAt),
  'STEM_FIXED_QAT_CLOSURE_CHECKPOINT_CHANGED');
  const pending = pendingOperations(chain);
  if (receipt) {
    const data = receipt.payload.data;
    check(pending.length === 0 && isBot(receipt.creator) && receipt.payload.event === 'prerequisites.result'
      && receipt.payload.previousHash === original.head && same(data, stemFixedQatClosureResult(data))
      && Date.parse(receipt.created_at) >= Date.parse(goLiveCompletedAt),
    'STEM_FIXED_QAT_CLOSURE_RECEIPT_INVALID');
  } else {
    check(pending.length === 1 && pending[0].event === 'prerequisites.intent'
      && pending[0].data.operationId === operationId, 'STEM_FIXED_QAT_CLOSURE_PENDING_SCOPE_CHANGED');
  }
  return { prior, receipt };
}

export function stemFixedQatJournal(github) {
  return new DeploymentJournal({
    github: { ...github, candidateSha: original.candidate, pages: async path => {
      const records = await github.pages(path);
      const own = records.filter(row => row.payload?.releaseId === original.releaseId);
      check(new Set(own.map(row => row.payload.recordHash)).size === own.length, 'STEM_FIXED_QAT_CLOSURE_DUPLICATE_RECORD');
      return records;
    } },
    releaseId: original.releaseId, manifestHash: original.manifestHash, actorIds: [original.botId],
  });
}

export async function readStoppedStemFixedQat(github) {
  const path = repo + '/actions/runs/' + original.runId;
  const journal = stemFixedQatJournal(github);
  const [run, jobs, reviews, chain] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/approvals'), journal.read(),
    assertFrozenWorkflow({ github, controllerSha: original.controller, dispatcherSha: original.controller }),
  ]);
  const goLive = historicalExecution(run, jobs, reviews);
  const { prior: rows, receipt } = verifyStemFixedQatJournal(chain, goLive.completed_at);
  const prior = rows[0].payload.data.manifest;
  const build = rows[1].payload.data;
  const plan = prior.prerequisites?.plan;
  check(validateManifest(prior) === original.manifestHash && prior.controllerSha === original.controller
    && prior.candidate.sha === original.candidate && prior.previous.sha === original.liveSha
    && prior.previous.deploymentId === original.liveDeploymentId && prior.prerequisites.adapter === 'stem-fixed-complete-source'
    && plan.salesforceFingerprint === original.fingerprint && plan.salesforceSourceTreeHash === original.sourceTreeHash,
  'STEM_FIXED_QAT_CLOSURE_MANIFEST_CHANGED');
  const staged = readLocalMirrorStage(rows[3], { manifest: prior, workflowActorId: original.botId });
  check(staged.id === original.stagedDeploymentId && staged.artifactDigest === original.stagedArtifactDigest,
    'STEM_FIXED_QAT_CLOSURE_STAGE_CHANGED');
  assertSmokeProof(rows[4].payload.data, prior, staged);
  const approval = assertAuthorization(rows[5].payload.data, prior, staged, Date.parse(rows[5].created_at));
  const request = { candidateSha: original.candidate, planDigest: digest(prior.prerequisites) };
  const intentAt = rows[6].created_at;
  check(approval.runId === run.id && approval.approvedAt === run.created_at
    && Date.parse(goLive.started_at) <= Date.parse(intentAt) && Date.parse(intentAt) < Date.parse(original.qatSubmittedAt)
    && same(rows[6].payload.data, { operationId, request, requestHash: digest(request) }),
  'STEM_FIXED_QAT_CLOSURE_INTENT_CHANGED');
  return { receipt, prior, build, staged, journal, intentAt, goLive };
}

export async function assertNativeStemFixedQatClosure(github, receipt) {
  const { closureRunId, closureController } = receipt.payload.data;
  const path = repo + '/actions/runs/' + closureRunId;
  const [run, jobs, reviews] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/approvals'),
  ]);
  const job = jobs.jobs?.[0];
  check(run?.id === closureRunId && run.repository?.id === original.repositoryId
    && run.repository.full_name === targets().repository && run.head_sha === closureController
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.run_attempt === 1
    && run.status === 'completed' && run.conclusion === 'success' && isStemFixedQatOwner(run.actor)
    && isStemFixedQatOwner(run.triggering_actor) && nativeWorkflowPath(run) === stemFixedQatClosureWorkflow
    && run.display_title === stemFixedQatClosureTitle && jobs.total_count === 1 && jobs.jobs?.length === 1
    && job.name === stemFixedQatClosureJob && job.run_id === closureRunId && job.run_attempt === 1
    && job.status === 'completed' && job.conclusion === 'success' && Date.parse(job.started_at) <= Date.parse(receipt.created_at)
    && Date.parse(receipt.created_at) <= Date.parse(job.completed_at),
  'STEM_FIXED_QAT_CLOSURE_NATIVE_RECEIPT_MISMATCH');
  assertStemFixedQatReview(reviews);
}

export async function readStemFixedQatClosure({ github, manifest }) {
  const { receipt, prior, build } = await readStoppedStemFixedQat(github);
  const closureId = manifest.prerequisites?.plan?.stemFixedPaymentLayoutClosureId;
  check(receipt && receipt.id === closureId && Number.isSafeInteger(closureId)
    && manifest.candidate?.sha === original.candidate && manifest.previous?.sha === original.liveSha
    && manifest.previous.deploymentId === original.liveDeploymentId, 'STEM_FIXED_QAT_CLOSURE_REQUIRED');
  await assertNativeStemFixedQatClosure(github, receipt);
  return { receipt, prior, build };
}

export async function appendStemFixedQatClosure({ journal, goLiveCompletedAt, evidence }) {
  const data = stemFixedQatClosureResult(evidence);
  const read = async () => verifyStemFixedQatJournal(await journal.read(), goLiveCompletedAt).receipt;
  const saved = await read();
  if (saved) {
    check(same(saved.payload.data, data), 'STEM_FIXED_QAT_CLOSURE_RECEIPT_CHANGED');
    return saved;
  }
  try {
    await journal.append('prerequisites.result', data, { expectedPreviousHash: original.head });
  } catch {
    // The append may have succeeded before acknowledgement. Resolve it by readback.
  }
  const observed = await read();
  check(observed && same(observed.payload.data, data), 'STEM_FIXED_QAT_CLOSURE_APPEND_OUTCOME_UNCERTAIN');
  return observed;
}
