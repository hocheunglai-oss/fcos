import { createHash } from 'node:crypto';
import {
  cacheRefreshCallbackPaths, routineReporterScope, routineReporterReleaseId, workNotificationActionPaths,
} from './routine-reporter-scope.mjs';
import { isSha, requireCondition as check, targets } from './contract.mjs';
import { ordinaryAppReporterPaths } from './trade-fx-runtime-profile.mjs';

const app = 'api/_marketIntelligenceTrading.js';
const routineApp = {
  'nom-b-document-signature': 'api/_missingNomB.js',
  'dashboard-expected-profit': 'api/_decisionDashboard.js',
  'work-notification-actions': workNotificationActionPaths[0],
  'cache-refresh-callbacks': cacheRefreshCallbackPaths[0],
  'dashboard-gp-axis': 'src/components/dashboard/DashboardAnalytics.jsx',
};
// PR #436 changes the shared HTTP client. Admit only the two reviewed blob transitions.
const cacheRefreshBlobs = [
  [cacheRefreshCallbackPaths[0], '4943fc4d5bc659bb05f825dc5b251f4eaa59d57a', '1e48cdc8a1363ed661f68a66d83dd492256fe498'],
  [cacheRefreshCallbackPaths[1], '13e824e903046f63b1a0e0e9a58f337f4cb5d0a8', '273354103a930a6f0ecd25c05a85436183f33e44'],
];

const allowed = new Set(ordinaryAppReporterPaths);
const fail = 'ORDINARY_REPORTER_SOURCE_INVALID';

// The caller owns dispatcher and approval verification. This guard only reads GitHub.
export async function verifyOrdinaryReporterSource({ github, manifest }) {
  const candidate = manifest?.candidate?.sha, previous = manifest?.previous?.sha;
  check(typeof github?.read === 'function' && isSha(candidate) && isSha(previous) && candidate !== previous, fail);
  const v1 = manifest?.releaseId === routineReporterReleaseId(candidate);
  const scope = v1 ? routineReporterScope(manifest?.paths) : null;
  check(!v1 || scope !== null, fail);
  // A malformed v1 identifier must never fall through to the legacy path.
  check(v1 || !String(manifest?.releaseId || '').endsWith('-routine-app-v1'), fail);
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
  const validPr = pr => pr?.state === 'open' && pr.draft === false && pr.user?.login === account && pr.user?.id === 265701760
    && Number.isSafeInteger(pr.number) && pr.number > 0
    && pr.head?.sha === candidate && pr.base?.sha === previous
    && pr.head?.repo?.id === repo.id && pr.base?.repo?.id === repo.id
    && pr.head?.repo?.full_name === repository && pr.base?.repo?.full_name === repository;
  check(validPr(matches[0]), fail);
  if (v1) {
    check(typeof matches[0].base?.ref === 'string' && /^[A-Za-z0-9._/-]+$/u.test(matches[0].base.ref), fail);
    const baseRef = await github.read(`${route}/git/ref/heads/${matches[0].base.ref}`);
    check(baseRef?.ref === `refs/heads/${matches[0].base.ref}` && baseRef.object?.type === 'commit'
      && baseRef.object.sha === previous, fail);
  }
  const [commit, baseCommit, compare] = await Promise.all([
    github.read(`${route}/git/commits/${candidate}`),
    github.read(`${route}/git/commits/${previous}`),
    github.read(`${route}/compare/${previous}...${candidate}`),
  ]);
  check(commit?.sha === candidate && Array.isArray(commit.parents) && commit.parents.length === 1
    && isSha(commit.tree?.sha) && baseCommit?.sha === previous && isSha(baseCommit.tree?.sha), fail);
  const history = compare?.commits;
  check(compare?.base_commit?.sha === previous && compare?.merge_base_commit?.sha === previous
    && compare.status === 'ahead' && compare.behind_by === 0 && Array.isArray(history)
    && history.length > 0 && history.length <= 8
    && compare.ahead_by === history.length && compare.total_commits === history.length
    && new Set(history.map(row => row.sha)).size === history.length
    && history.every((row, i) => isSha(row.sha) && Array.isArray(row.parents) && row.parents.length === 1
      && row.parents[0]?.sha === (i === 0 ? previous : history[i - 1].sha))
    && history.at(-1).sha === candidate && commit.parents[0].sha === history.at(-1).parents[0].sha
    && Array.isArray(compare.files), fail);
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
  if (v1) {
    for (const path of ['package.json', 'package-lock.json']) {
      const a = before.get(path), b = after.get(path);
      check(a?.type === 'blob' && a.mode === '100644' && b?.type === 'blob'
        && b.mode === a.mode && b.sha === a.sha, fail);
    }
  }
  const permitted = v1 ? new Set(manifest.paths) : allowed;
  const requiredApp = routineApp[scope] ?? app;
  const changes = [];
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(path), b = after.get(path);
    if (a?.type === 'tree' && b?.type === 'tree' && a.mode === b.mode) continue;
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
  if (scope === 'cache-refresh-callbacks') {
    check(cacheRefreshBlobs.every(([path, oldSha, newSha]) =>
      before.get(path)?.sha === oldSha && after.get(path)?.sha === newSha), fail);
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
  if (v1) {
    const finalRef = await github.read(`${route}/git/ref/heads/${latest.base.ref}`);
    check(finalRef?.ref === `refs/heads/${latest.base.ref}` && finalRef.object?.type === 'commit'
      && finalRef.object.sha === previous, fail);
  }
  return { repository, repositoryId: repo.id, prNumber: latest.number, candidate, previous, paths };
}
