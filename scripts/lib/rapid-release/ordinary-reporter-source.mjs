import { isSha, requireCondition as check, targets } from './contract.mjs';
import { ordinaryAppReporterPaths } from './trade-fx-runtime-profile.mjs';

const app = 'api/_marketIntelligenceTrading.js';
const allowed = new Set(ordinaryAppReporterPaths);
const fail = 'ORDINARY_REPORTER_SOURCE_INVALID';

// The caller owns dispatcher and approval verification. This guard only reads GitHub.
export async function verifyOrdinaryReporterSource({ github, manifest }) {
  const candidate = manifest?.candidate?.sha, previous = manifest?.previous?.sha;
  check(typeof github?.read === 'function' && isSha(candidate) && isSha(previous) && candidate !== previous, fail);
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
  const changes = [];
  for (const path of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(path), b = after.get(path);
    if (a?.type === 'tree' && b?.type === 'tree' && a.mode === b.mode) continue;
    if (a?.sha === b?.sha && a?.mode === b?.mode && a?.type === b?.type) continue;
    check(allowed.has(path) && b?.type === 'blob' && b.mode === '100644'
      && (!a || (a.type === 'blob' && a.mode === '100644')) && (path !== app || !!a), fail);
    changes.push({ path, status: a ? 'modified' : 'added' });
  }
  check(changes.some(item => item.path === app) && changes.length <= allowed.size, fail);
  check(compare.files.length === changes.length && compare.files.every(file => changes.some(change =>
    file.filename === change.path && file.status === change.status))
    && new Set(compare.files.map(file => file.filename)).size === changes.length, fail);
  const paths = changes.map(row => row.path).sort();
  check(Array.isArray(manifest.paths) && manifest.paths.length === paths.length
    && [...manifest.paths].sort().every((path, index) => path === paths[index]), fail);
  const latest = await github.read(`${route}/pulls/${matches[0].number}`);
  check(validPr(latest) && latest.number === matches[0].number, fail);
  return { repository, repositoryId: repo.id, prNumber: latest.number, candidate, previous, paths };
}
