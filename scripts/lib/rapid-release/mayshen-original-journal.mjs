import { requireCondition as check, targets } from './contract.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

export const mayshenOriginal = Object.freeze({
  manifestHash: '76fa2ea3b9ee7cb0559dbe51d9b5054bed6acca604d8e7e89a98febb614e659e',
  candidateSha: 'b50aa65232b63dd24980ddf9a177709a31733efe',
  controllerSha: '5721d7f44a9f3428b59fd64924106f576bc12c3c',
  releaseId: 'mayshen-supplier-bid-save-dec11', runId: 48789432482,
  pendingId: 8472113269, validationJob: '0AfHF000007OgYN0A0', deploymentJob: '0AfHF000007OfXV0A0',
});
const repo = '/repos/' + targets().repository;
const owner = user => user?.id === 265701760 && user.login === targets().account;
export function isMayshenOriginal({ manifestHash, candidateSha, controllerSha, releaseId }) {
  return manifestHash === mayshenOriginal.manifestHash && candidateSha === mayshenOriginal.candidateSha
    && controllerSha === mayshenOriginal.controllerSha && releaseId === mayshenOriginal.releaseId;
}
export function assertMayshenJournalPrefix(chain, scope, { requireClosure = false } = {}) {
  check(isMayshenOriginal(scope), 'SALESFORCE_METADATA_RELEASE_MAYSHEN_ANCHOR_CHANGED');
  const first=chain[0], index=chain.findIndex(row=>row.id===mayshenOriginal.pendingId);
  const prefix=chain.slice(0,index+1), pending=chain[index]?.payload;
  const validation=prefix.findLast(row=>row.payload.event==='salesforce.checkpoint'
    && row.payload.data.stage==='devee' && row.payload.data.operation==='validation')?.payload.data;
  check(index===5 && prefix.map(row=>row.id).join(',')==='8472085284,8472096927,8472097748,8472102180,8472112366,8472113269'
    && chain[index].payload.recordHash==='a270f8c7d97bc5cedbb7c49bc8de01fdd655799689d5436263455d499909db17'
    && first?.payload.event==='release.prepared' && first.payload.data.runId===mayshenOriginal.runId
    && first.payload.data.controllerSha===mayshenOriginal.controllerSha && first.payload.data.candidateSha===scope.candidateSha
    && first.payload.data.fingerprint===scope.reviewedFingerprint
    && pending?.event==='salesforce.checkpoint' && pending.data.fingerprint===scope.reviewedFingerprint
    && pending.data.stage==='devee' && pending.data.operation==='deployment' && pending.data.outcome==='pending'
    && pending.data.job?.id===mayshenOriginal.deploymentJob && pending.data.job.validationId===mayshenOriginal.validationJob
    && validation?.outcome==='resolved' && validation.job?.id===mayshenOriginal.validationJob
    && validation.job.packageSha256===scope.convertedPackageSha256
    && prefix.slice(1).every(row=>row.payload.event==='salesforce.checkpoint'
      && row.payload.data.fingerprint===scope.reviewedFingerprint && row.payload.data.stage==='devee'
      && ['validation','deployment'].includes(row.payload.data.operation)),
  'SALESFORCE_METADATA_RELEASE_MAYSHEN_JOURNAL_CHANGED');
  const suffix = chain.slice(index + 1);
  check(!requireClosure || suffix.length > 0, 'SALESFORCE_METADATA_RELEASE_MAYSHEN_CLOSURE_REQUIRED');
  if (suffix.length) {
    const closure = suffix[0].payload;
    check(closure.event === 'salesforce.checkpoint' && closure.data.fingerprint === scope.reviewedFingerprint
      && closure.data.stage === 'devee' && closure.data.operation === 'deployment' && closure.data.outcome === 'resolved'
      && closure.data.job?.id === mayshenOriginal.deploymentJob
      && closure.data.job.validationId === mayshenOriginal.validationJob,
    'SALESFORCE_METADATA_RELEASE_MAYSHEN_JOURNAL_CHANGED');
  }
  check(suffix.slice(1).every(({ payload }) => payload.event !== 'salesforce.checkpoint' || payload.data.stage !== 'devee'),
  'SALESFORCE_METADATA_RELEASE_MAYSHEN_JOURNAL_CHANGED');
}
export async function assertMayshenOriginalRun({ github, scope, chain, workflow, requireClosure = false }) {
  assertMayshenJournalPrefix(chain,scope,{ requireClosure });
  const route=repo+'/actions/runs/'+mayshenOriginal.runId;
  const [run,jobs,reviews]=await Promise.all([github.read(route),github.read(route+'/attempts/1/jobs?per_page=100'),github.read(route+'/approvals')]);
  check(run?.id===mayshenOriginal.runId && run.repository?.id===1278654816 && run.head_branch==='main'
    && run.run_attempt===1 && run.event==='workflow_dispatch' && run.status==='completed' && run.conclusion==='failure'
    && run.display_title==='FCOS Salesforce metadata sandbox '+scope.manifestHash && nativeWorkflowPath(run)===workflow
    && owner(run.actor) && owner(run.triggering_actor) && reviews.length===0
    && jobs.jobs.some(job=>job.name==='sandbox' && job.run_id===run.id && job.run_attempt===1 && job.status==='completed' && job.conclusion==='failure')
    && chain[0].payload.data.dispatcherSha===run.head_sha,
  'SALESFORCE_METADATA_RELEASE_MAYSHEN_RUN_CHANGED');
  await assertFrozenWorkflow({github,controllerSha:mayshenOriginal.controllerSha,dispatcherSha:run.head_sha,path:workflow});
}
