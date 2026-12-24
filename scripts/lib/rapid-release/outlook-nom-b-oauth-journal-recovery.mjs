import { requireCondition as check, targets } from './contract.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

export const nomBOAuthOriginal = Object.freeze({
  manifestHash: '818b9eaae913addb511e942ed982db48da53b06174ad7eea30878282d233c289',
  candidateSha: '16d3c371ef882857dfa9190530c1ad11c5e36a66',
  controllerSha: 'fef94b38eb327e839d7863e2192caf4fa50aca43',
  releaseId: 'outlook-nom-b-oauth-registration-dec24-transport',
  runId: 51511067463,
  jobId: 159192743393,
  pendingId: 8811866790,
  validationJob: '0AfHF000007S3q90AC',
  deploymentJob: '0AfHF000007S3rl0AC',
  journalIds: [8811847265, 8811854955, 8811855475, 8811860116, 8811866273, 8811866790],
  tip: '56656738b8b12c49757887b1c64c425c60aae1b6a4680ae7f6f7e33dbb6b9cd7',
});

export function isOriginalNomBOAuthRelease(scope) {
  return ['manifestHash', 'candidateSha', 'controllerSha', 'releaseId']
    .every(key => scope[key] === nomBOAuthOriginal[key]);
}

export function assertNomBOAuthJournalPrefix({ scope, chain, requireClosure }) {
  const prefix = chain.slice(0, nomBOAuthOriginal.journalIds.length);
  const [prepared, , , validation, , pending] = prefix.map(row => row.payload);
  check(isOriginalNomBOAuthRelease(scope)
    && prefix.length === nomBOAuthOriginal.journalIds.length
    && prefix.every((row, index) => row.id === nomBOAuthOriginal.journalIds[index])
    && pending.recordHash === nomBOAuthOriginal.tip
    && prepared.event === 'release.prepared'
    && prepared.data.runId === nomBOAuthOriginal.runId
    && prepared.data.controllerSha === nomBOAuthOriginal.controllerSha
    && prepared.data.candidateSha === nomBOAuthOriginal.candidateSha
    && prepared.data.fingerprint === scope.reviewedFingerprint
    && validation.event === 'salesforce.checkpoint'
    && validation.data.stage === 'devee' && validation.data.operation === 'validation'
    && validation.data.outcome === 'resolved' && validation.data.job?.id === nomBOAuthOriginal.validationJob
    && validation.data.job.packageSha256 === scope.convertedPackageSha256
    && hasOriginalDeployment(pending, scope, 'pending'), 'SALESFORCE_NOM_B_OAUTH_ORIGINAL_JOURNAL_CHANGED');

  const [closure, ...later] = chain.slice(nomBOAuthOriginal.journalIds.length).map(row => row.payload);
  check((!requireClosure || closure) && (!closure || hasOriginalDeployment(closure, scope, 'resolved'))
    && later.every(({ event, data }) => event !== 'salesforce.checkpoint' || data.stage !== 'devee'),
  'SALESFORCE_NOM_B_OAUTH_ORIGINAL_JOURNAL_CHANGED');
}

function hasOriginalDeployment(payload, scope, outcome) {
  return payload.event === 'salesforce.checkpoint'
    && payload.data.fingerprint === scope.reviewedFingerprint
    && payload.data.stage === 'devee' && payload.data.operation === 'deployment'
    && payload.data.outcome === outcome && payload.data.job?.id === nomBOAuthOriginal.deploymentJob
    && payload.data.job.validationId === nomBOAuthOriginal.validationJob;
}

export async function verifyOriginalNomBOAuthRun({ github, scope, chain, workflow, requireClosure }) {
  assertNomBOAuthJournalPrefix({ scope, chain, requireClosure });
  const route = '/repos/' + targets().repository + '/actions/runs/' + nomBOAuthOriginal.runId;
  const [run, jobs, reviews, pending] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'),
    github.read(route + '/approvals'), github.read(route + '/pending_deployments'),
  ]);
  const owner = user => user?.id === 265701760 && user.login === targets().account;
  check(run?.id === nomBOAuthOriginal.runId && run.repository?.id === 1278654816 && run.head_branch === 'main'
    && run.run_attempt === 1 && run.event === 'workflow_dispatch' && run.status === 'completed'
    && run.conclusion === 'failure' && run.display_title === 'FCOS Salesforce metadata sandbox ' + scope.manifestHash
    && nativeWorkflowPath(run) === workflow && owner(run.actor) && owner(run.triggering_actor)
    && reviews.length === 0 && pending.length === 0 && chain[0].payload.data.dispatcherSha === run.head_sha
    && jobs.jobs.some(job => job.id === nomBOAuthOriginal.jobId && job.name === 'sandbox'
      && job.run_id === run.id && job.run_attempt === 1 && job.status === 'completed' && job.conclusion === 'failure'),
  'SALESFORCE_NOM_B_OAUTH_ORIGINAL_RUN_CHANGED');
  await assertFrozenWorkflow({ github, controllerSha: nomBOAuthOriginal.controllerSha, dispatcherSha: run.head_sha, path: workflow });
}
