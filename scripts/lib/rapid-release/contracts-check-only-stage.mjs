import { FCOS_CONNECTION_POLICY, fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { assertPermanentHandover, nativeWorkflowPath } from './providers.mjs';

export const workflow = '.github/workflows/fcos-contracts-check-only-stage.yml';
const routineWorkflow = '.github/workflows/fcos-salesforce-metadata-release.yml';
const publication = FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce').publication;
export const repository = '/repos/' + targets().repository;
export const repositoryId = 1278654816;
export const owner = user => user?.id === publication.requiredAccountId && user.login === targets().account;
const botId = 41898282;
const maxEvidenceAgeMs = 15 * 60_000;

export const contracts = Object.freeze({
  kind: 'fcos-contracts-check-only-evidence/v1',
  candidateSha: 'cbee5771aadf8a6435a231ac68f2862f015cdf43',
  component: 'ApexClass:ContractsFillingProcessingControllerTest',
  methods: Object.freeze(['testGetContracts', 'testRunApp']),
  zipSha256: '72bdbed1e966b37920dcea2bdf828f959210effcf3e6a5fdeab9b99ca4e15b97',
  submissionEvidenceDigest: 'eedb8895f284649c87a8561505298d00b21a53875ecafe59faa0fab03772da0e',
  packageTreeSha256: 'f659c6244021390fcdc9edad09b17157f460f6303f10265281bf58db23bcc96d',
  controllerSha: '89eb50f40a97f536fcdd2331cd0a7d30c7a395fa',
  handoverId: 8476691278,
  databaseReceiptId: 214,
});

export const held = Object.freeze({
  candidateSha: '8bd43d0b16564d3578cf0948d40bbca24bc6df65',
  releaseId: 'deprecated-invoice-status-recovery-dec11-after-trial',
  manifestHash: '98284287799e3dbf381d41214fcf519e3729747f69789a42b27ffaba51199e18',
  successorManifestHash: 'b31cbe4f7ce74fb970e4b2810c433a8f4ad5dc674fc9f995d33fa0950d6f3a2a',
  receiptId: 8476272332,
  recordHash: '6209e219b7329f8a7590d08bcc3684ee245e0bc4e4372b69df6bde14bb0ae0e2',
  runId: 48819141810,
  mirror: Object.freeze({ pullRequest: 9, commit: 'd241f1972b76c2373ecba7899c96d33fe0245746' }),
});
export const stagePins = Object.freeze({
  devee: Object.freeze({ jobId: '0AfHF000007OjrB0AS', heldJobId: '0AfHF000007OjhV0AS',
    inventoryDigest: '8b93fedc358bae31748bd3950686f417cfb38e191bcfeaf32d54c72ecdf84211' }),
  qat: Object.freeze({ jobId: '0AfBh000006rBrVKAU', heldJobId: '0AfBh000006rBjRKAU',
    inventoryDigest: '0d62d2448220c04404997126afe1f67bf9eb9724dda9250c97f27bfb15a8d5ad' }),
});

const exact = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const positiveId = value => Number.isSafeInteger(value) && value > 0;
export const stageTitle = evidenceDigest => 'FCOS Contracts check-only ' + evidenceDigest;

export function verifyStageEvidence(evidence, expectedDigest, now = Date.now()) {
  check(exact(evidence, ['kind', 'candidateSha', 'packageTreeSha256', 'zipSha256', 'submissionEvidenceDigest',
    'observedAt', 'stages', 'mirror', 'holdReceiptId', 'holdRecordHash'])
    && evidence.kind === contracts.kind && evidence.candidateSha === contracts.candidateSha
    && evidence.packageTreeSha256 === contracts.packageTreeSha256 && evidence.zipSha256 === contracts.zipSha256
    && evidence.holdReceiptId === held.receiptId && evidence.holdRecordHash === held.recordHash
    && evidence.submissionEvidenceDigest === contracts.submissionEvidenceDigest
    && isDigest(expectedDigest) && digest(evidence) === expectedDigest,
  'CONTRACTS_CHECK_ONLY_EVIDENCE_CHANGED');
  const time = Date.parse(evidence.observedAt);
  check(Number.isFinite(time) && new Date(time).toISOString() === evidence.observedAt
    && time <= now && now - time <= maxEvidenceAgeMs, 'CONTRACTS_CHECK_ONLY_EVIDENCE_STALE');
  check(exact(evidence.mirror, ['pullRequest', 'commit']) && digest(evidence.mirror) === digest(held.mirror),
    'CONTRACTS_CHECK_ONLY_MIRROR_CHANGED');
  check(exact(evidence.stages, Object.keys(stagePins)), 'CONTRACTS_CHECK_ONLY_ORGS_CHANGED');
  for (const [stage, pin] of Object.entries(stagePins)) {
    const report = evidence.stages[stage];
    check(exact(report, ['orgId', 'jobId', 'reportSha256', 'inventoryDigest'])
      && report.orgId === fcosSalesforceEnvironment(stage).orgId && report.jobId === pin.jobId
      && isDigest(report.reportSha256) && report.inventoryDigest === pin.inventoryDigest, 'CONTRACTS_CHECK_ONLY_JOB_CHANGED');
  }
  return evidence;
}

export function verifyProtectedStageRun({ env, branch, run, evidenceDigest }) {
  const sha = env.GITHUB_SHA;
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_WORKFLOW_SHA === sha && isSha(sha)
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + workflow + '@refs/heads/main'
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(contracts.handoverId)
    && branch.protected === true && branch.commit?.sha === sha
    && positiveId(run?.id) && run.id === Number(env.GITHUB_RUN_ID) && run.repository?.id === repositoryId
    && run.head_sha === sha && run.head_branch === 'main' && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'in_progress' && nativeWorkflowPath(run) === workflow && run.display_title === stageTitle(evidenceDigest)
    && owner(run.actor) && owner(run.triggering_actor), 'CONTRACTS_CHECK_ONLY_PROTECTED_RUN_REQUIRED');
}

export async function verifyHeldContractsBoundary(github) {
  const journal = new DeploymentJournal({ github: { ...github, candidateSha: held.candidateSha },
    releaseId: held.releaseId, manifestHash: held.manifestHash, actorIds: [botId] });
  const runsPath = repository + '/actions/workflows/fcos-salesforce-metadata-release.yml/runs?branch=main&event=workflow_dispatch&per_page=100';
  const [handover, chain, sandboxRun, runPages] = await Promise.all([
    github.read(repository + '/deployments/' + contracts.handoverId),
    journal.read(),
    github.read(repository + '/actions/runs/' + held.runId),
    github.readPages(runsPath),
  ]);
  const permanent = assertPermanentHandover(handover, contracts, publication.requiredAccountId);
  check(handover.id === contracts.handoverId && permanent.databaseReceiptId === contracts.databaseReceiptId,
    'CONTRACTS_CHECK_ONLY_CONTROLLER_CHANGED');
  const head = chain.at(-1);
  check(head?.id === held.receiptId && head.sha === held.candidateSha && head.payload.recordHash === held.recordHash
    && head.payload.event === 'release.waiting' && !pendingOperations(chain).length, 'CONTRACTS_CHECK_ONLY_HOLD_CHANGED');
  const { data } = head.payload;
  check(data.runId === held.runId && data.state === 'salesforce_metadata_awaiting_production'
    && digest(data.mirror) === digest(held.mirror) && Object.entries(stagePins).every(([stage, pin]) =>
      data[stage]?.deploymentJob === pin.heldJobId && data[stage]?.inventoryDigest === pin.inventoryDigest),
  'CONTRACTS_CHECK_ONLY_HELD_RECEIPT_CHANGED');
  check(sandboxRun.id === held.runId && sandboxRun.repository?.id === repositoryId && sandboxRun.head_sha === data.dispatcherSha
    && sandboxRun.display_title === 'FCOS Salesforce metadata sandbox ' + held.manifestHash
    && sandboxRun.event === 'workflow_dispatch' && nativeWorkflowPath(sandboxRun) === routineWorkflow && sandboxRun.run_attempt === 1
    && sandboxRun.status === 'completed' && sandboxRun.conclusion === 'success'
    && owner(sandboxRun.actor) && owner(sandboxRun.triggering_actor), 'CONTRACTS_CHECK_ONLY_HELD_RUN_CHANGED');
  const runs = runPages.flatMap(page => page.workflow_runs);
  check(runPages.length && runPages.every(page => Array.isArray(page.workflow_runs) && page.total_count === runs.length)
    && new Set(runs.map(run => run.id)).size === runs.length, 'CONTRACTS_CHECK_ONLY_WORKFLOW_HISTORY_INCOMPLETE');
  const productionTitles = [held.manifestHash, held.successorManifestHash].map(hash => 'FCOS Salesforce metadata production ' + hash);
  check(!runs.some(run => productionTitles.includes(run.display_title)), 'CONTRACTS_CHECK_ONLY_PRODUCTION_DISPATCH_EXISTS');
  return held.recordHash;
}

export function stageReceipt({ evidence, evidenceDigest, run, now = new Date().toISOString() }) {
  return { kind: 'fcos-contracts-check-only-stage/v1', state: 'staged_waiting_on_deprecated_invoices_hold',
    candidateSha: contracts.candidateSha, component: contracts.component, methods: contracts.methods,
    checkOnly: true, packageTreeSha256: contracts.packageTreeSha256, zipSha256: contracts.zipSha256,
    evidenceDigest, submissionEvidenceDigest: evidence.submissionEvidenceDigest, salesforceObservedAt: evidence.observedAt,
    stages: evidence.stages, holdReceiptId: held.receiptId, holdRecordHash: held.recordHash, mirror: held.mirror,
    controllerSha: contracts.controllerSha, handoverId: contracts.handoverId,
    runId: run.id, attempt: 1, dispatcherSha: run.head_sha, recordedAt: now };
}
