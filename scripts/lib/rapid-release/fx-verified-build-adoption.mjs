import { digest, git, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { original, verifyOriginal } from './fx-vercel-terminal-closure.mjs';
import { DeploymentJournal } from './journal.mjs';

const archiveId = 15395613871;
const archiveDigest = 'sha256:fb541075162345b9b419e37a1f72e1e4b4ca60de81f1cd9bccc62085fbb948a5';
const receiptDigest = 'b126af9b47f16095d79a31a0b70410839963385197db9dd8ae3570685696d0c6';
const successorReleaseId = original.releaseId + '-replacement';

export const isFxBuildAdoption = manifest => manifest.releaseId === successorReleaseId;

export function sameRecoveredFxBuild(receipt, manifest) {
  if (!isFxBuildAdoption(manifest) || manifest.controllerSha === original.controller) return false;
  // This projection may change only the new release's identity, time and controller.
  // The archived production baseline, source, scope and authorization are included.
  const before = { ...manifest, releaseId: original.releaseId, controllerSha: original.controller,
    createdAt: '2026-11-30T15:51:38.543Z' };
  return digest(before) === original.manifestHash && digest(receipt) === receiptDigest;
}

export async function verifyFxBuildAdoption({ github, sourceManifest, manifest, build, run, jobs, workflowProof, controller }) {
  check(validateManifest(sourceManifest) === original.manifestHash && validateManifest(manifest)
    && sameRecoveredFxBuild(build, manifest) && git(controller, ['rev-parse', 'HEAD']) === manifest.controllerSha
    && workflowProof.blobSha === '6efe087314275cc1c4848f8d189007d98d10bdfb',
  'FX_BUILD_ADOPTION_SOURCE_CHANGED');

  const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
    actorIds: [original.actorId, original.botId] });
  const repo = '/repos/' + targets().repository;
  const [archive, chain] = await Promise.all([github.read(repo + '/actions/artifacts/' + archiveId), journal.read()]);
  const { receipt } = verifyOriginal({ run, jobs, chain });
  check(receipt && digest(chain.find(record => record.payload.event === 'build.passed')?.payload.data) === receiptDigest,
    'FX_BUILD_ADOPTION_TERMINAL_CLOSURE_REQUIRED');
  check(archive.id === archiveId && archive.digest === archiveDigest && archive.name === 'rapid-build-' + original.runId
    && archive.workflow_run?.id === original.runId && archive.workflow_run.head_sha === original.dispatcher
    && archive.expired === false && Date.parse(archive.expires_at) > Date.now(), 'FX_BUILD_ADOPTION_NATIVE_ARCHIVE_CHANGED');
}
