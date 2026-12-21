import { digest, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';

export const original = Object.freeze({
  runId: 50634343934,
  actorId: 265701760,
  botId: 41898282,
  repositoryId: 1278654816,
  controller: '6e3758e04114955c4475b658f821baae4a71bfee',
  dispatcher: 'cd54516d02b89dbdd83206c0876832a62ad15ed6',
  handoverId: 8705551382,
  databaseReceiptId: 334,
  candidate: 'e0535c3e65b4b6782183257640affa06160edced',
  liveSha: '47f50b5dcf25c3678558314e8ae63c22012d593e',
  liveId: 'dpl_4xXdrg9CyFUenqDYGzrJPdDHbmuS',
  operationId: 'nom-b-outlook-preview-e0535c3e65b4-390eb020-7fc1-412c-9803-30fce4f796b5',
  planHash: '043b27813e5c53cdacb74b53c1fc3fa3063995d667f8bb8f81c741c1a541eed4',
  requestHash: 'e1f5e94a01468c1b93638f80846ea8a865f1c0f51abda61222989376527d9b9a',
  intentId: 8705625898,
  intentHash: '43bd685c45629cc8df9d5469f8f351cf2fded107038cec79c7cb5c8d875b9bd4',
  workflow: '.github/workflows/fcos-outlook-nom-b-preview.yml',
});

export const originalBlobs = Object.freeze({
  [original.workflow]: '357b58dde6d61be9bafbf6c5f127fbd9b5f16a14',
  'scripts/lib/rapid-release/outlook-nom-b-preview-plan.mjs': '881fbc64aaa6c7922d898e5018bdc46ae3eac62d',
  'scripts/lib/rapid-release/providers.mjs': '3ebfb066e99a6bfb4fcddbb83a371cd2e80609ea',
});

export const owner = actor => actor?.id === original.actorId && actor.login === targets().account;

export function terminalResult() {
  return {
    operationId: original.operationId,
    planHash: original.planHash,
    outcome: 'terminal_noncreation',
    originalRunId: original.runId,
    originalIntentId: original.intentId,
    requestHash: original.requestHash,
    basis: 'pinned_cli_rejects_preview_skip_domain_before_create',
    cliVersion: '68.2.0',
    linuxPackageIntegrity: 'sha512-CbANfBy1LPapMfpbQCu5g8Y9Ke6g+bNWy7kP2yq06GVZ9DFPCQtnQVv1oHTSv3Gk8IJzNRNFIPF5WrP2nuMt+A==',
    fallbackPackageIntegrity: 'sha512-ThuOdah/Ijk5nfJZjooUe4zlQo9fPuznpkCTH26Lsawb3/zfo1+XdUIbykbvpIANJdMR2iEH2/NEdzMq8JkiBA==',
  };
}

export function verifyOriginal({ run, jobs, records }) {
  check(run?.id === original.runId && run.run_attempt === 1 && run.status === 'completed'
    && run.conclusion === 'failure' && run.head_sha === original.dispatcher && run.head_branch === 'main'
    && run.event === 'workflow_dispatch' && run.path?.split('@')[0] === original.workflow
    && run.repository?.id === original.repositoryId && owner(run.actor) && owner(run.triggering_actor)
    && run.display_title === 'FCOS NOM B protected Preview preview ' + original.requestHash,
  'OUTLOOK_NOM_B_CLOSURE_ORIGINAL_RUN_CHANGED');
  check(jobs?.total_count === 2 && jobs.jobs?.length === 2
    && [[156240106456, 'preflight', 'success'], [156240258683, 'preview', 'failure']].every(([id, name, conclusion]) =>
      jobs.jobs.some(job => job.id === id && job.name === name && job.conclusion === conclusion
        && job.status === 'completed' && job.run_attempt === 1 && job.run_id === original.runId)),
  'OUTLOOK_NOM_B_CLOSURE_ORIGINAL_JOBS_CHANGED');
  const chain = validateChain(records, original.planHash, original.operationId);
  const [intent, result] = chain;
  check([1, 2].includes(chain.length) && intent?.id === original.intentId && intent.sha === original.candidate
    && intent.creator?.id === original.botId && intent.payload.event === 'outlook_nom_b_preview.intent'
    && intent.payload.recordHash === original.intentHash && intent.payload.data.operationId === original.operationId
    && intent.payload.data.planHash === original.planHash, 'OUTLOOK_NOM_B_CLOSURE_ORIGINAL_INTENT_CHANGED');
  if (result) {
    check(result.sha === original.candidate && result.creator?.id === original.botId
      && result.payload.event === 'outlook_nom_b_preview.result' && digest(result.payload.data) === digest(terminalResult())
      && pendingOperations(chain).length === 0, 'OUTLOOK_NOM_B_CLOSURE_RESULT_CHANGED');
  } else {
    check(pendingOperations(chain).length === 1, 'OUTLOOK_NOM_B_CLOSURE_INTENT_NOT_PENDING');
  }
  return result;
}
