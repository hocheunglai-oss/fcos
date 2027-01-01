import { requireCondition as check, targets, validateManifest } from './contract.mjs';
import { assertBuildReceipt, assertSmokeProof } from './engine.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nomBForwardCandidateSha, nomBForwardLive, nomBForwardReleaseId } from './outlook-nom-b-forward-stage-pin.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

const refused = 'NOM_B_FORWARD_STAGING_PROOF_CHANGED';
const repo = '/repos/' + targets().repository;
export const nomBForwardStaging = Object.freeze({
  runId: 53073851951,
  controller: 'c7c751aa2497719cf2f68d57bfa09cca382d679e',
  dispatcher: 'd287fd5219608b5b1acab343efc8cb06745a4113',
  manifestHash: 'acf77bdda9e1b6dfb62c77dc39fba2860a319f542a04e297ed0fbfff22085a24',
  deploymentId: 'dpl_it2Ty3d641rhnmhiQZjmQSqSPNfH',
  preparedReceipt: 8997623968,
  stageReceipt: 8997629906,
  smokeReceipt: 8997704560,
});

export function validateNomBForwardStagingJournal(rows) {
  const pin = nomBForwardStaging;
  const read = (event, id) => {
    const matches = rows.filter(row => row.payload.event === event);
    check(matches.length === 1 && (id === undefined || matches[0].id === id), refused);
    return matches[0].payload.data;
  };
  const prepared = read('release.prepared', pin.preparedReceipt);
  const { manifest } = prepared;
  check(validateManifest(manifest) === pin.manifestHash && manifest.controllerSha === pin.controller
    && manifest.candidate.sha === nomBForwardCandidateSha && manifest.releaseId === nomBForwardReleaseId
    && Object.entries(nomBForwardLive).every(([key, value]) => manifest.previous[key] === value)
    && manifest.selection.database === false && manifest.selection.salesforce === false
    && manifest.authorization.financialAuthority === false && manifest.prerequisites === null, refused);
  const build = read('build.passed');
  const stage = read('stage.result', pin.stageReceipt);
  const smoke = read('smoke.passed', pin.smokeReceipt);
  check(stage.outcome === 'applied' && stage.result.id === pin.deploymentId
    && stage.result.sha === nomBForwardCandidateSha && smoke.modules.length === 18
    && smoke.normalRole === true && smoke.restrictedAccess === true && smoke.businessWrites === 0
    && pendingOperations(rows).length === 0
    && rows.every(({ payload }) => !/^(?:production\.|approval\.|promote\.|release\.(?:complete|terminated)$)/u.test(payload.event)),
  refused);
  assertBuildReceipt(build, manifest);
  assertSmokeProof(smoke, manifest, stage.result);
  return { manifest, staged: stage.result, smoke };
}

// Adopt only the already-completed read-only stage. The application may be
// considered for a different, separately approved release using this evidence.
export async function readNomBForwardStagingJournal({ github }) {
  const pin = nomBForwardStaging;
  const path = repo + '/actions/runs/' + pin.runId;
  const journal = new DeploymentJournal({ github: { ...github, candidateSha: nomBForwardCandidateSha },
    releaseId: nomBForwardReleaseId, manifestHash: pin.manifestHash, actorIds: [41898282] });
  const [run, jobList, approvals, rows] = await Promise.all([
    github.read(path), github.read(path + '/attempts/1/jobs?per_page=100'), github.read(path + '/approvals'), journal.read(),
    assertFrozenWorkflow({ github, controllerSha: pin.controller, dispatcherSha: pin.dispatcher }),
  ]);
  check(run?.id === pin.runId && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'success'
    && run.repository?.id === 1278654816 && run.head_repository?.id === 1278654816
    && run.actor?.id === 265701760 && run.triggering_actor?.id === 265701760
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.head_sha === pin.dispatcher
    && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml'
    && run.display_title === 'FCOS rapid resume ' + pin.manifestHash + ' ' + nomBForwardCandidateSha
    && Array.isArray(approvals) && approvals.length === 0, refused);
  const results = new Map(jobList.jobs?.map(job => [job.name, job]) ?? []);
  check(results.size === 3 && jobList.jobs.length === 3 && jobList.total_count === 3
    && ['quality', 'stage-and-smoke', 'go-live'].every(name => {
      const job = results.get(name);
      return job?.run_id === pin.runId && job.run_attempt === 1 && job.head_sha === pin.dispatcher && job.status === 'completed'
        && job.conclusion === (name === 'go-live' ? 'skipped' : 'success');
    }), refused);
  return validateNomBForwardStagingJournal(rows);
}

export async function readNomBForwardStagingProof(input) {
  const { proof } = await readNomBForwardStagingNative(input);
  return proof;
}

export async function readNomBForwardStagingNative({ github, vercel, verifyFilingOff }) {
  const pin = nomBForwardStaging;
  const [{ manifest, staged, smoke }] = await Promise.all([
    readNomBForwardStagingJournal({ github }),
    verifyFilingOff(nomBForwardLive.sha),
  ]);
  await vercel.project();
  const [live, deployment] = await Promise.all([vercel.currentProduction(), vercel.rawDeployment(pin.deploymentId)]);
  check(live.sha === nomBForwardLive.sha && live.id === nomBForwardLive.deploymentId
    && deployment.id === pin.deploymentId && deployment.readyState === 'READY' && deployment.aliasAssigned === false
    && deployment.target === 'production' && deployment.meta?.githubCommitSha === manifest.candidate.sha
    && deployment.meta.fcosRapidBuildId === staged.buildId && deployment.meta.fcosRapidManifestHash === pin.manifestHash
    && deployment.meta.fcosRapidArtifactDigest === staged.artifactDigest, refused);
  const proof = {
    state: 'verified_stage_only', runId: pin.runId, candidate: manifest.candidate.sha, buildId: staged.buildId,
    manifestHash: pin.manifestHash, deploymentId: pin.deploymentId, originalStageReceipt: pin.stageReceipt,
    originalSmokeReceipt: pin.smokeReceipt, moduleCount: smoke.modules.length, businessWrites: 0,
    applicationPromotionAuthorized: false, productionFilingOff: true, previewsProtected: 2,
  };
  return { manifest, proof };
}
