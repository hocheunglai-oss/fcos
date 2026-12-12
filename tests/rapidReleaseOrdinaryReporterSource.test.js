import { test } from 'node:test';
import assert from 'node:assert/strict';
import { verifyOrdinaryReporterSource } from '../scripts/lib/rapid-release/ordinary-reporter-source.mjs';

const old = 'a'.repeat(40), sha = 'b'.repeat(40), oldTree = 'c'.repeat(40), newTree = 'd'.repeat(40);
const app = 'api/_marketIntelligenceTrading.js';
function fixture() {
  const repo = { full_name: 'hocheunglai-oss/fcos', id: 1278654816, owner: { login: 'hocheunglai-oss' } };
  const pr = { state: 'open', draft: false, number: 3, user: { login: 'hocheunglai-oss', id: 265701760 }, head: { sha, repo }, base: { sha: old, repo } };
  const file = (path, hash, mode = '100644') => ({ path, sha: hash, mode, type: 'blob' });
  const data = { repo, pr, commit: { sha, parents: [{ sha: old }], tree: { sha: newTree } }, baseCommit: { sha: old, tree: { sha: oldTree } },
    compare: { base_commit: { sha: old }, merge_base_commit: { sha: old }, status: 'ahead', ahead_by: 1, behind_by: 0, total_commits: 1, commits: [{ sha, parents: [{ sha: old }] }], files: [{ filename: app, status: 'modified' }] },
    baseTree: { sha: oldTree, truncated: false, tree: [file(app, 'e'.repeat(40))] },
    newTree: { sha: newTree, truncated: false, tree: [file(app, 'f'.repeat(40))] } };
  const github = { read: async path => {
    if (path.endsWith('/pulls?state=open&per_page=100&page=1')) return [data.pr];
    if (path.endsWith('/pulls/3')) return data.pr;
    if (path.endsWith(`/git/commits/${sha}`)) return data.commit;
    if (path.endsWith(`/git/commits/${old}`)) return data.baseCommit;
    if (path.includes('/compare/')) return data.compare;
    if (path.endsWith(`/git/trees/${oldTree}?recursive=1`)) return data.baseTree;
    if (path.endsWith(`/git/trees/${newTree}?recursive=1`)) return data.newTree;
    if (path === '/repos/hocheunglai-oss/fcos') return data.repo;
    throw Error(path);
  } };
  return { data, github, manifest: { candidate: { sha }, previous: { sha: old }, paths: [app] } };
}
test('accepts exact immutable source and owner PR', async () => {
  const f = fixture(); const result = await verifyOrdinaryReporterSource(f);
  assert.deepEqual(result.paths, [app]); assert.equal(result.prNumber, 3);
});
for (const [name, mutate] of Object.entries({
  actor: d => { d.pr.user.login = 'other'; },
  head: d => { d.pr.head.sha = '1'.repeat(40); },
  base: d => { d.pr.base.sha = '1'.repeat(40); },
  fork: d => { d.pr.head.repo = { ...d.repo, id: 123 }; },
  draft: d => { d.pr.draft = true; },
  ancestry: d => { d.commit.parents.push({ sha: old }); },
  mode: d => { d.newTree.tree[0].mode = '100755'; },
  symlink: d => { d.newTree.tree[0].mode = '120000'; },
  unrelated: d => { d.newTree.tree.push({ path: 'package-lock.json', type: 'blob', mode: '100644', sha: '1'.repeat(40) }); },
  truncated: d => { d.newTree.truncated = true; },
  compare: d => { d.compare.files = []; },
})) test(`rejects ${name}`, async () => {
  const f = fixture(); mutate(f.data); await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('accepts a bounded linear source and test history', async () => {
  const f = fixture();
  const first = '1'.repeat(40);
  f.data.commit.parents = [{ sha: first }];
  Object.assign(f.data.compare, { ahead_by: 2, total_commits: 2, commits: [
    { sha: first, parents: [{ sha: old }] }, { sha, parents: [{ sha: first }] },
  ] });
  assert.equal((await verifyOrdinaryReporterSource(f)).candidate, sha);
  f.data.compare.commits[1].parents.push({ sha: old });
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('requires the independently compared paths in the manifest', async () => {
  const f = fixture();
  f.manifest.paths.push('tests/marketFallbackCalendarParity.test.js');
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});
