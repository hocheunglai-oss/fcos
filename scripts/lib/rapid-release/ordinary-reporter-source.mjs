import { createHash } from 'node:crypto';
import {
  reviewedRoutineReporterBlobs, routineReporterScope, matchesRoutineRelease, workNotificationActionPaths,
  outlookStartupRelease, outlookStartupScope, nomBDisabledFilingHongKong, nomBDisabledFilingAfterPortClearance, nomBDisabledAfterReview,
  findAlignedNomBPilotStage, nomBForwardStage, nomBRevisionStage, nomBPairedPilotStage, routineReporterReleaseId,
} from './routine-reporter-scope.mjs';
import { digest, isSha, requireCondition as check, targets } from './contract.mjs';
import { ordinaryAppReporterPaths } from './trade-fx-runtime-profile.mjs';

const app = 'api/_marketIntelligenceTrading.js';
const routineApp = {
  'nom-b-document-signature': 'api/_missingNomB.js',
  'dashboard-expected-profit': 'api/_decisionDashboard.js',
  'work-notification-actions': workNotificationActionPaths[0],
  'dashboard-gp-axis': 'src/components/dashboard/DashboardAnalytics.jsx',
};
const allowed = new Set(ordinaryAppReporterPaths);
const fail = 'ORDINARY_REPORTER_SOURCE_INVALID';

export async function verifyAlignedNomBPilotDeveeEvidence({ github, route }) {
  const pins = [
    [8893527016, 'outlook_devee_rollback_rehearsal.result', 'd39cfb721976e961f1edec97d2c0d9f6bf54dcb0a23d69525c9212a327e6eb36'],
    [8893634424, 'outlook_devee_rollback_metadata.result', '1427b079191314c7ef26689d3e0c6e19d2ed81aee6432477d54bacf4136fc5ca'],
  ];
  const records = await Promise.all(pins.map(async ([id, event, hash]) => {
    const record = await github.read(`${route}/deployments/${id}`);
    const { recordHash, ...payload } = record?.payload ?? {};
    check(record?.id === id && record.creator?.id === 265701760
      && record.sha === nomBPairedPilotStage.candidate.sha && record.environment === 'fcos-release-journal-v1'
      && payload.event === event && payload.kind === 'fcos_rapid_release_event'
      && payload.manifestHash === '16ce479176655c59ffbe2a32c97816d007838e3739f4fff9a7d3a7aa991b0ed4'
      && recordHash === hash && digest(payload) === hash, 'NOM_B_DEVEE_EVIDENCE_CHANGED');
    return payload.data;
  }));
  const [filing, cleanup] = records;
  check(filing.result?.passed === true && filing.result?.rolledBack === true
    && filing.result?.swappedRefused === true && filing.result?.unrelatedRefused === true
    && filing.result?.cases?.length === 2 && cleanup.kind === 'remove'
    && cleanup.outcome === 'verified' && cleanup.jobId === '0AfHF000007SsEL0A0',
  'NOM_B_DEVEE_EVIDENCE_CHANGED');
}

// The caller owns dispatcher and approval verification. This guard only reads GitHub.
export async function verifyOrdinaryReporterSource({ github, manifest, execution }) {
  const candidate = manifest?.candidate?.sha, previous = manifest?.previous?.sha;
  check(typeof github?.read === 'function' && isSha(candidate) && isSha(previous) && candidate !== previous, fail);
  const v1 = matchesRoutineRelease(candidate, manifest?.releaseId);
  const scope = v1 ? routineReporterScope(manifest?.paths) : null;
  check(!v1 || scope !== null, fail);
  const outlookStartup = scope === outlookStartupScope;
  const aligned = findAlignedNomBPilotStage(scope, candidate, manifest?.releaseId);
  const alignedPilot = Boolean(aligned);
  if (alignedPilot) {
    check(scope === aligned.scope && previous === aligned.previousSha
      && Object.entries(aligned.candidate).every(([key, value]) => manifest.candidate[key] === value), fail);
  }
  const pilot = nomBPairedPilotStage;
  const pairedPilot = scope === pilot.scope;
  if (pairedPilot || candidate === pilot.candidate.sha || manifest?.releaseId === routineReporterReleaseId(pilot.candidate.sha)) {
    check(pairedPilot && previous === pilot.previousSha
      && Object.entries(pilot.candidate).every(([key, value]) => manifest.candidate[key] === value), fail);
  }
  if (outlookStartup || candidate === outlookStartupRelease.candidate.sha) {
    check(outlookStartup && previous === outlookStartupRelease.previousSha
      && Object.entries(outlookStartupRelease.candidate).every(([key, value]) => manifest.candidate[key] === value), fail);
  }
  // A malformed v1 identifier must never fall through to the legacy path.
  check(v1 || !String(manifest?.releaseId || '').includes('-routine-app-v1'), fail);
  const { repository, account } = targets(), route = `/repos/${repository}`;
  const repo = await github.read(route);
  check(repo?.full_name === repository && repo.id === 1278654816 && repo.owner?.login === account, fail);
  const prs = [];
  // Explicit pages avoid treating the first page as a complete result.
  for (let page = 1; page <= 100; page++) {
    const rows = await github.read(`${route}/pulls?state=open&per_page=100&page=${page}`);
    check(Array.isArray(rows) && rows.length <= 100, fail);
    prs.push(...rows);
    if (rows.length < 100) break;
    check(page < 100, fail);
  }
  const matches = prs.filter(pr => pr?.head?.sha === candidate);
  check(matches.length === 1, fail);
  const nomBPr = candidate === nomBDisabledAfterReview.candidate.sha ? nomBDisabledAfterReview.prNumber
    : candidate === nomBDisabledFilingAfterPortClearance.candidate.sha
    ? nomBDisabledFilingAfterPortClearance.prNumber : nomBDisabledFilingHongKong.prNumber;
  const ownedOpenPr = pr => pr?.state === 'open' && pr.draft === false && pr.user?.login === account && pr.user?.id === 265701760
    && Number.isSafeInteger(pr.number) && pr.number > 0
    && pr.head?.repo?.id === repo.id && pr.base?.repo?.id === repo.id
    && pr.head?.repo?.full_name === repository && pr.base?.repo?.full_name === repository;
  const intermediate = pilot.commits[0];
  const validIntermediatePr = pr => ownedOpenPr(pr) && pr.number === nomBDisabledAfterReview.prNumber
    && pr.head?.sha === intermediate && pr.head?.ref === pilot.intermediateRef
    && pr.base?.sha === previous && pr.base?.ref === pilot.previousRef;
  const validPr = pr => ownedOpenPr(pr) && pr.head?.sha === candidate
    && (!outlookStartup || pr.number === outlookStartupRelease.prNumber)
    && (!alignedPilot || (pr.number === aligned.prNumber && pr.head?.ref === aligned.headRef
      && pr.base?.ref === (aligned.reviewBase?.ref ?? aligned.previousRef)))
    && (scope !== nomBDisabledFilingHongKong.scope || pr.number === nomBPr)
    && (pairedPilot ? pr.number === pilot.prNumber && pr.head?.ref === pilot.headRef
      && pr.base?.sha === intermediate && pr.base?.ref === pilot.intermediateRef : pr.base?.sha === (aligned?.reviewBase?.sha ?? previous));
  check(validPr(matches[0]), fail);
  const verifyPilotRefs = async () => {
    const refs = [[pilot.previousRef, previous], [pilot.intermediateRef, intermediate], [pilot.headRef, candidate]];
    await Promise.all(refs.map(async ([branch, sha]) => {
      const ref = await github.read(`${route}/git/ref/heads/${branch}`);
      check(ref?.ref === `refs/heads/${branch}` && ref.object?.type === 'commit' && ref.object.sha === sha, fail);
    }));
  };
  if (pairedPilot) {
    const stack = prs.filter(pr => pr?.head?.sha === intermediate);
    check(stack.length === 1 && validIntermediatePr(stack[0]), fail);
    await verifyPilotRefs();
  } else if (v1) {
    check(typeof matches[0].base?.ref === 'string' && /^[A-Za-z0-9._/-]+$/u.test(matches[0].base.ref), fail);
    const baseRef = await github.read(`${route}/git/ref/heads/${matches[0].base.ref}`);
    check(baseRef?.ref === `refs/heads/${matches[0].base.ref}` && baseRef.object?.type === 'commit'
      && baseRef.object.sha === (aligned?.reviewBase?.sha ?? previous), fail);
  }
  const [commit, baseCommit, compare] = await Promise.all([
    github.read(`${route}/git/commits/${candidate}`),
    github.read(`${route}/git/commits/${previous}`),
    github.read(`${route}/compare/${previous}...${candidate}`),
  ]);
  const forward = aligned === nomBForwardStage;
  const history = compare?.commits;
  check(commit?.sha === candidate && Array.isArray(commit.parents)
    && isSha(commit.tree?.sha) && baseCommit?.sha === previous && isSha(baseCommit.tree?.sha)
    && compare?.base_commit?.sha === previous && compare?.merge_base_commit?.sha === previous
    && compare.status === 'ahead' && compare.behind_by === 0 && Array.isArray(history)
    && history.length > 0 && history.length <= 8 && compare.ahead_by === history.length
    && compare.total_commits === history.length && new Set(history.map(row => row.sha)).size === history.length
    && history.at(-1).sha === candidate && Array.isArray(compare.files), fail);
  const parentIds = row => Array.isArray(row?.parents) ? row.parents.map(parent => parent.sha) : [];
  if (forward) {
    const reviewed = [...nomBRevisionStage.lineage, nomBRevisionStage.candidate.sha];
    check(history.length === reviewed.length + 1 && reviewed.every((sha, index) =>
      history[index].sha === sha && digest(parentIds(history[index])) === digest([
        index === 0 ? nomBRevisionStage.previousSha : reviewed[index - 1],
      ])) && digest(parentIds(commit)) === digest([previous, aligned.reviewedParent])
      && digest(parentIds(history.at(-1))) === digest(parentIds(commit)), fail);
  } else {
    check(commit.parents.length === 1 && history.every((row, index) => isSha(row.sha)
      && digest(parentIds(row)) === digest([index === 0 ? previous : history[index - 1].sha]))
      && digest(parentIds(commit)) === digest(parentIds(history.at(-1))), fail);
    if (alignedPilot) {
      const predecessors = aligned.lineage ?? (aligned.parent ? [aligned.parent] : []);
      check(history.length === predecessors.length + 1
        && predecessors.every((sha, index) => history[index].sha === sha), fail);
    }
  }
  if (pairedPilot) check(history.length === pilot.commits.length
    && history.every((row, index) => row.sha === pilot.commits[index]), fail);
  const [baseTree, candidateTree] = await Promise.all([
    github.read(`${route}/git/trees/${baseCommit.tree.sha}?recursive=1`),
    github.read(`${route}/git/trees/${commit.tree.sha}?recursive=1`),
  ]);
  const entries = tree => {
    check(tree?.truncated === false && Array.isArray(tree.tree) && isSha(tree.sha), fail);
    const result = new Map();
    for (const entry of tree.tree) {
      check(typeof entry.path === 'string' && entry.path.length > 0 && !result.has(entry.path)
        && isSha(entry.sha) && ['blob', 'tree', 'commit'].includes(entry.type), fail);
      result.set(entry.path, entry);
    }
    return result;
  };
  const before = entries(baseTree), after = entries(candidateTree);
  check(candidateTree.sha === commit.tree.sha && baseCommit?.sha === previous
    && isSha(baseCommit.tree?.sha) && baseTree.sha === baseCommit.tree.sha, fail);
  if (v1 && !outlookStartup) {
    for (const path of ['package.json', 'package-lock.json']) {
      const a = before.get(path), b = after.get(path);
      check(a?.type === 'blob' && a.mode === '100644' && b?.type === 'blob'
        && b.mode === a.mode && b.sha === a.sha, fail);
    }
  }
  const permitted = v1 ? new Set(manifest.paths) : allowed;
  const reviewedBlobs = reviewedRoutineReporterBlobs[scope];
  const requiredApp = reviewedBlobs?.find(([, previousSha]) => previousSha !== null)?.[0] ?? routineApp[scope] ?? app;
  const changes = [];
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(path), b = after.get(path);
    if (a?.type === 'tree' && b?.type === 'tree' && a.mode === b.mode) continue;
    // The recursive API includes directory nodes. The reviewed Outlook
    // package creates new directories, but only the exact leaf blobs may change.
    if (scope === 'outlook-hosted-nom-b' && !a && b?.type === 'tree' && b.mode === '040000'
      && reviewedBlobs.some(([leaf, previous]) => previous === null && leaf.startsWith(path + '/'))) continue;
    if (a?.sha === b?.sha && a?.mode === b?.mode && a?.type === b?.type) continue;
    check(permitted.has(path) && b?.type === 'blob' && b.mode === '100644'
      && (!a || (a.type === 'blob' && a.mode === '100644')) && (path !== requiredApp || !!a), fail);
    changes.push({ path, status: a ? 'modified' : 'added' });
  }
  check(changes.some(item => item.path === requiredApp) && changes.length <= permitted.size, fail);
  check(compare.files.length === changes.length && compare.files.every(file => changes.some(change =>
    file.filename === change.path && file.status === change.status))
    && new Set(compare.files.map(file => file.filename)).size === changes.length, fail);
  const paths = changes.map(row => row.path).sort();
  check(Array.isArray(manifest.paths) && manifest.paths.length === paths.length
    && [...manifest.paths].sort().every((path, index) => path === paths[index]), fail);
  if (reviewedBlobs) {
    check(reviewedBlobs.every(([path, oldSha, newSha]) =>
      (before.get(path)?.sha ?? null) === oldSha && after.get(path)?.sha === newSha), fail);
  }
  if (v1 && scope === 'nom-b-document-signature') {
    const readBlob = async entry => {
      const blob = await github.read(`${route}/git/blobs/${entry.sha}`);
      check(blob?.sha === entry.sha && blob.encoding === 'base64' && typeof blob.content === 'string', fail);
      const compact = blob.content.replace(/\n/g, '');
      check(/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/u.test(compact), fail);
      const bytes = Buffer.from(compact, 'base64');
      check(bytes.toString('base64') === compact && blob.size === bytes.length
        && createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex') === entry.sha, fail);
      return bytes;
    };
    const [oldBytes, newBytes] = await Promise.all([readBlob(before.get(requiredApp)), readBlob(after.get(requiredApp))]);
    const oldLiteral = Buffer.from("Buffer.from('d0cf11e0a1b11e1','hex')");
    const newLiteral = Buffer.from("Buffer.from('d0cf11e0a1b11ae1','hex')");
    const at = oldBytes.indexOf(oldLiteral);
    check(at >= 0 && oldBytes.indexOf(oldLiteral, at + oldLiteral.length) === -1
      && Buffer.concat([oldBytes.subarray(0, at), newLiteral, oldBytes.subarray(at + oldLiteral.length)]).equals(newBytes), fail);
  }
  const latest = await github.read(`${route}/pulls/${matches[0].number}`);
  check(validPr(latest) && latest.number === matches[0].number
    && (!v1 || latest.base.ref === matches[0].base.ref), fail);
  if (pairedPilot) {
    const latestIntermediate = await github.read(`${route}/pulls/${nomBDisabledAfterReview.prNumber}`);
    check(validIntermediatePr(latestIntermediate), fail);
    await verifyPilotRefs();
  } else if (v1) {
    const finalRef = await github.read(`${route}/git/ref/heads/${latest.base.ref}`);
    check(finalRef?.ref === `refs/heads/${latest.base.ref}` && finalRef.object?.type === 'commit'
      && finalRef.object.sha === (aligned?.reviewBase?.sha ?? previous), fail);
  }
  if (alignedPilot) {
    const ref = await github.read(`${route}/git/ref/heads/${aligned.headRef}`);
    check(ref?.ref === `refs/heads/${aligned.headRef}` && ref.object?.type === 'commit' && ref.object.sha === candidate, fail);
    if (aligned === nomBRevisionStage || forward) {
      const { verifyNomBRevisionStageEvidence } = await import('./outlook-nom-b-revision-stage-evidence.mjs');
      await verifyNomBRevisionStageEvidence({ github, controllerSha: manifest.controllerSha, execution, ...(forward && { forwardManifest: manifest }) });
    } else {
      await verifyAlignedNomBPilotDeveeEvidence({ github, route });
    }
  }
  return { repository, repositoryId: repo.id, prNumber: latest.number, candidate, previous, paths };
}
