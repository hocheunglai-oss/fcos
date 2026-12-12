import { digest, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';

export const original = Object.freeze({
  runId: 46455373077,
  actorId: 265701760,
  botId: 41898282,
  repositoryId: 1278654816,
  handoverId: 8170406810,
  dispatcher: '91c62937e58f371826720f61f4cca8cfb57dcf23',
  controller: 'db0b2db15f0ee51a68534a4dc38a4ed25c68c787',
  candidate: 'bd667b5bedad905101f31a7e2152ee15d1dd26a8',
  releaseId: 'rapid-bd667b5b-fx-ranges-compatible-foundation',
  operationId: 'rapid-bd667b5b-fx-ranges-compatible-foundation-stage',
  manifestHash: '42ef354214f058daad164bb20b6b779cbbadd1bbafe5c956eb003e070a93bef5',
  requestHash: '1038fc5cb8c4f9a36a929a71032f23fbac7fa90a689b2894f18ee4976b19c7bf',
  oldHead: '06512a067069f3671d66f11e681670a5c2260027418b984e32c1b0c94af486d9',
  caseId: 'CSE_01rX3YZbUkQ0EhEF',
  supportReplyAt: '2026-12-02T09:39:00Z',
  supportReceiptDigest: '96f7d8bd6a0701d29c65949049fa47aafc7ef36575d5d128938db7a76b943e86',
});

const originalEvents = [
  [8170992817, 'release.prepared'],
  [8170993131, 'build.passed'],
  [8171001146, 'stage.intent'],
  [8171055484, 'release.waiting'],
  [8171057706, 'obstacle.detected'],
];

export const owner = actor => actor?.id === original.actorId && actor.login === targets().account;

export function terminalResult() {
  return {
    operationId: original.operationId,
    outcome: 'terminal_noncreation',
    originalRunId: original.runId,
    originalIntentId: originalEvents[2][0],
    requestHash: original.requestHash,
    supportCaseId: original.caseId,
    supportReplyAt: original.supportReplyAt,
    supportReceiptDigest: original.supportReceiptDigest,
  };
}

export function verifyOriginal({run, jobs, chain}) {
  check(run?.id === original.runId && run.run_attempt === 1 && run.status === 'completed'
    && run.conclusion === 'failure' && run.event === 'workflow_dispatch' && run.head_branch === 'main'
    && run.repository?.id === original.repositoryId && run.head_sha === original.dispatcher
    && owner(run.actor) && owner(run.triggering_actor)
    && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml',
  'FX_STAGE_CLOSURE_ORIGINAL_RUN_CHANGED');
  const expectedJobs = { quality: 'success', 'stage-and-smoke': 'failure', 'go-live': 'skipped' };
  check(jobs?.total_count === 3 && jobs.jobs?.length === 3
    && Object.entries(expectedJobs).every(([name, conclusion]) => jobs.jobs.filter(job => job.name === name
      && job.run_id === original.runId && job.run_attempt === 1 && job.status === 'completed'
      && job.conclusion === conclusion).length === 1), 'FX_STAGE_CLOSURE_ORIGINAL_JOBS_CHANGED');

  const validated = validateChain(chain, original.manifestHash, original.releaseId);
  check(validated.length === chain.length && [5, 6].includes(chain.length)
    && originalEvents.every(([id, event], index) => {
      const record = validated[index];
      return record.id === id && record.sha === original.candidate && record.creator?.id === original.botId
        && record.creator.login === 'github-actions[bot]' && record.payload.event === event;
    }) && validated[4].payload.recordHash === original.oldHead, 'FX_STAGE_CLOSURE_ORIGINAL_JOURNAL_CHANGED');
  const manifest = validated[0].payload.data.manifest;
  check(validateManifest(manifest) === original.manifestHash && manifest.candidate.sha === original.candidate
    && manifest.controllerSha === original.controller, 'FX_STAGE_CLOSURE_ORIGINAL_MANIFEST_CHANGED');
  const intent = validated[2].payload.data;
  check(intent.operationId === original.operationId && intent.requestHash === original.requestHash
    && digest(intent.request) === original.requestHash, 'FX_STAGE_CLOSURE_ORIGINAL_REQUEST_CHANGED');
  const pending = pendingOperations(validated);
  const receipt = validated[5];
  if (receipt) {
    check(receipt.sha === original.candidate && owner(receipt.creator) && receipt.payload.event === 'stage.result'
      && digest(receipt.payload.data) === digest(terminalResult()) && pending.length === 0, 'FX_STAGE_CLOSURE_RESULT_CHANGED');
  } else {
    check(pending.length === 1 && pending[0].event === 'stage.intent'
      && pending[0].data.operationId === original.operationId, 'FX_STAGE_CLOSURE_PENDING_CHANGED');
  }
  return { manifest, receipt };
}

export function verifyVercelAbsence(list) {
  check(Array.isArray(list?.deployments) && list.deployments.length === 0 && list.pagination?.next === null,
    'FX_STAGE_CLOSURE_VERCEL_ABSENCE_NOT_VERIFIED');
}
