import { digest, isSha, isDigest, requireCondition as check } from './contract.mjs';
import { executeSharedMirror, readSharedMirrorSuccessor } from '../../sync-salesforce-shared-repository.mjs';

// The caller must bind fingerprint, source and deployment proof to its release owner.
// readTarget must independently return the current draft's number, branch and head.
export async function publishSalesforceMetadataMirror({ journal, fingerprint, locator, changedPaths, metadataRoot,
  proofResolver, baselineMetadataRoot, baselineProofResolver, assertOwner, assertPublicationCurrent, transport = {} }) {
  check(isDigest(fingerprint) && locator && Number.isSafeInteger(locator.pullRequest) && locator.pullRequest > 0
    && typeof locator.branch === 'string' && /^[A-Za-z0-9][A-Za-z0-9._/-]{1,159}$/u.test(locator.branch)
    && locator.branch.split('/').every(part => part && part !== '.' && part !== '..') && isSha(locator.parent)
    && Array.isArray(changedPaths) && changedPaths.length > 0
    && changedPaths.every(path => typeof path === 'string' && /^(?:src\/|[^/]+\.json$)/u.test(path)
      && !path.split('/').some(part => !part || part === '.' || part === '..'))
    && new Set(changedPaths).size === changedPaths.length
    && typeof assertOwner === 'function' && typeof assertPublicationCurrent === 'function'
    && typeof proofResolver === 'function' && typeof baselineProofResolver === 'function'
    && typeof metadataRoot === 'string' && metadataRoot.length > 0
    && typeof baselineMetadataRoot === 'string' && baselineMetadataRoot.length > 0
    && typeof transport.readTarget === 'function', 'MIRROR_INPUT_INVALID');
  const files = [...changedPaths].sort();
  const intent = { ...locator, changedPathsDigest: digest(files) };
  check(Object.keys(locator).length === 3, 'MIRROR_LOCATOR_INVALID');
  const execute = transport.execute || executeSharedMirror;
  const readSuccessor = transport.readSuccessor || readSharedMirrorSuccessor;
  const save = record => journal.checkpoint({ fingerprint, stage: 'shared_mirror', operation: 'publication', record });
  const target = async head => {
    const actual = await transport.readTarget();
    check(actual?.pullRequest === locator.pullRequest && actual.branch === locator.branch && actual.head === head
      && actual.state === 'OPEN' && actual.isDraft === true, 'MIRROR_TARGET_CHANGED');
  };
  const run = async (mode, commit, baseline = false) => execute({ mode,
    metadataRoot: baseline ? baselineMetadataRoot : metadataRoot,
    proofResolver: baseline ? baselineProofResolver : proofResolver, assertPublicationCurrent,
    expectedHead: { pullRequest: locator.pullRequest, commit } });
  const rows = await journal.readSalesforceCheckpoints(fingerprint);
  const saved = rows.filter(row => row.stage === 'shared_mirror' && row.operation === 'publication');
  check(saved.length <= 1, 'MIRROR_CHECKPOINT_INVALID');
  let entry = saved[0];
  if (entry?.outcome === 'pending') check(digest(entry.mirrorIntent) === digest(intent), 'MIRROR_INTENT_CHANGED');
  else if (entry) check(entry.outcome === 'resolved' && entry.mirror?.pullRequest === locator.pullRequest
    && isSha(entry.mirror.commit), 'MIRROR_CHECKPOINT_INVALID');
  if (!entry) {
    await assertOwner();
    await assertPublicationCurrent();
    await target(locator.parent);
    await run('check', locator.parent, true);
    await save({ status: 'submitting', ownerDigest: await assertOwner(), mirrorIntent: intent });
    try {
      await run('publish', locator.parent);
    } catch (error) {
      // The provider may have accepted the write. Only inspect the original successor.
    }
  }
  await assertOwner();
  await assertPublicationCurrent();
  const successor = await readSuccessor({ pullRequest: locator.pullRequest, parent: locator.parent, files });
  check(successor?.pullRequest === locator.pullRequest && isSha(successor.commit) && successor.commit !== locator.parent
    && (!entry || entry.outcome !== 'resolved' || entry.mirror.commit === successor.commit), 'MIRROR_SUCCESSOR_CHANGED');
  await target(successor.commit);
  const report = await run('check', successor.commit);
  check(report?.commit === successor.commit && report.pullRequest?.number === locator.pullRequest
    && report.pullRequest?.headRefOid === successor.commit && report.pullRequest?.headRefName === locator.branch
    && report.pullRequest?.state === 'OPEN' && report.pullRequest?.isDraft === true, 'MIRROR_VERIFICATION_FAILED');
  await target(successor.commit);
  await assertPublicationCurrent();
  if (entry?.outcome !== 'resolved') await save({ status: 'Succeeded', result: report, ownerDigest: await assertOwner() });
  return { ...intent, commit: successor.commit };
}
