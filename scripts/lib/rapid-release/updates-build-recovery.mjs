import { digest, git, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { routineReporterReleaseId, updatesRecoveryCandidate, updatesRecoveryId } from './routine-reporter-scope.mjs';

export const updatesQualityRun = 49587738995;
const originalHash = '9ad1a5b3116e54067230d8a6ee591c2b9a80dbdfc5f8bfbef8c851d1b1717bfa';
const qualityDispatcher = '0df75447471cb1cf6bdaba73bf2af1362223978f';
const originalController = '6ee6be082ca35add4dbf59fb902d86ec525131ff';
const failure = 'UPDATES_RECOVERY_PROOF_CHANGED';

export function sameUpdatesBuild(build, manifest) {
  return manifest.releaseId === updatesRecoveryId && manifest.candidate?.sha === updatesRecoveryCandidate
    && digest(build) === 'de381b1febb8a54bfc6559eb838b1b16ae05aa5a8593d7bc61a4c8686acc68a7';
}

// Reuse build bytes only. The original staging deployment retains its own runtime identity.
export async function verifyUpdatesRecovery({ github, sourceManifest, manifest, build, run, workflowProof, controller }) {
  const releaseId = routineReporterReleaseId(updatesRecoveryCandidate);
  const reconstructed = { ...manifest, releaseId, controllerSha: originalController, createdAt: sourceManifest.createdAt,
    previous: { ...manifest.previous, observedAt: sourceManifest.previous.observedAt } };
  check(validateManifest(sourceManifest) === originalHash && digest(reconstructed) === originalHash
    && validateManifest(manifest) && sameUpdatesBuild(build, manifest)
    && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha && manifest.controllerSha !== originalController
    && workflowProof.blobSha === 'e69372bb9c1d5f6ce677149ab883fe88e64fd37b'
    && run.id === updatesQualityRun && run.head_sha === qualityDispatcher && run.run_attempt === 1
    && run.status === 'completed' && run.conclusion === 'success', failure);
  const base = '/repos/' + targets().repository + '/actions';
  const journal = new DeploymentJournal({ github: { candidateSha: updatesRecoveryCandidate, pages: url => github.pages(url) },
    releaseId, manifestHash: originalHash, actorIds: [41898282] });
  const [archive, failed, chain] = await Promise.all([
    github.read(base + '/artifacts/16903377682'), github.read(base + '/runs/49601577845'), journal.read(),
  ]);
  check(archive.id === 16903377682 && archive.name === 'rapid-build-49587738995'
    && archive.digest === 'sha256:c62b37ba026ffacb0bf996590b9808ccff5e5aeaf7aafcc20ffcb1232975e07d'
    && archive.workflow_run?.id === updatesQualityRun && archive.workflow_run.head_sha === qualityDispatcher
    && archive.expired === false && Date.parse(archive.expires_at) > Date.now(), failure);
  const tail = chain.at(-1);
  check(failed.id === 49601577845 && failed.head_sha === 'c3ecbd801d2773b877848fa266c81045d27dd6d8'
    && failed.run_attempt === 1 && failed.status === 'completed' && failed.conclusion === 'failure'
    && chain.length === 5 && tail.id === 8575396841 && tail.payload.event === 'obstacle.detected'
    && tail.payload.recordHash === 'f17ef2a2183782dc3a921ee1d33527a4f71148c2a3e3bf4cc0e97c945bc02d23'
    && chain[3].id === 8575354023 && chain[3].payload.event === 'stage.result'
    && chain[3].payload.data.result?.id === 'dpl_HsjeSw6Y4Vu3wgyPqouTorsyeMGS'
    && pendingOperations(chain).length === 0, failure);
}
