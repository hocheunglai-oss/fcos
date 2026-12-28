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

import { createHash } from 'node:crypto';
import { dashboardExpectedProfitPaths, dashboardGpAxisPaths, matchesRoutineRelease, nomBDisabledFilingCandidate, nomBDisabledFilingRecoveryId, reviewedRoutineReporterBlobs, routineReporterScope, routineReporterReleaseId, workNotificationActionPaths, workNotificationSidebarPath } from '../scripts/lib/rapid-release/routine-reporter-scope.mjs';
import { assertDashboardSelectedYearDesktopReceipt, verifySelectedYearResponses } from '../scripts/lib/rapid-release/dashboard-selected-year-smoke.mjs';
import { requiresDashboardGpAxisSmoke, requiresDashboardSelectedYearSmoke, TRADE_FX_DEDICATED_REPORTER_PROFILE } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

function v1Fixture() {
  const f = fixture();
  const path = 'api/_missingNomB.js';
  const blob = text => {
    const bytes = Buffer.from(text);
    const id = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
    return { sha: id, size: bytes.length, encoding: 'base64', content: bytes.toString('base64') };
  };
  const a = blob("const x = Buffer.from('d0cf11e0a1b11e1','hex');\n");
  const b = blob("const x = Buffer.from('d0cf11e0a1b11ae1','hex');\n");
  const file = (name, id) => ({ path: name, sha: id, mode: '100644', type: 'blob' });
  f.data.pr.base.ref = 'main';
  f.data.baseTree.tree = [file(path, a.sha), file('package.json', '1'.repeat(40)), file('package-lock.json', '2'.repeat(40))];
  f.data.newTree.tree = [file(path, b.sha), file('package.json', '1'.repeat(40)), file('package-lock.json', '2'.repeat(40))];
  f.data.compare.files = [{ filename: path, status: 'modified' }];
  f.manifest.paths = [path]; f.manifest.releaseId = routineReporterReleaseId(sha);
  const original = f.github.read;
  const data = { a, b, ref: { ref: 'refs/heads/main', object: { type: 'commit', sha: old } } };
  f.github.read = async route => {
    if (route.endsWith('/git/ref/heads/main')) return data.ref;
    if (route.endsWith(`/git/blobs/${data.a.sha}`)) return data.a;
    if (route.endsWith(`/git/blobs/${data.b.sha}`)) return data.b;
    return original(route);
  };
  return { ...f, blobs: data };
}

test('v1 accepts the exact document signature correction', async () => {
  const f = v1Fixture();
  assert.equal(routineReporterScope(f.manifest.paths), 'nom-b-document-signature');
  assert.equal((await verifyOrdinaryReporterSource(f)).candidate, sha);
});
test('v1 scope rejects unrelated, duplicate and test-only paths', () => {
  assert.equal(routineReporterScope(['tests/missingNomBBackend.test.js']), null);
  assert.equal(routineReporterScope(['api/_missingNomB.js', 'api/functions/[name].js']), null);
  assert.equal(routineReporterScope(['api/_missingNomB.js', 'api/_missingNomB.js']), null);
  assert.equal(routineReporterScope(['api/_marketIntelligenceTrading.js', 'tests/marketYearBoundaryFallback.test.js']), 'markets');
});
for (const [name, mutate] of Object.entries({
  'changed base ref': f => { f.blobs.ref.object.sha = '9'.repeat(40); },
  'changed lock': f => { f.data.newTree.tree[2].sha = '9'.repeat(40); },
  'changed manifest': f => { f.data.newTree.tree[1].sha = '9'.repeat(40); },
  'corrupt blob': f => { f.blobs.b.content = Buffer.from('bad').toString('base64'); },
  'mode change': f => { f.data.newTree.tree[0].mode = '100755'; },
  'wrong release id': f => { f.manifest.releaseId = 'rapid-000000000000-routine-app-v1'; },
})) test(`v1 rejects ${name}`, async () => {
  const f = v1Fixture(); mutate(f); await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});
test('v1 rejects a valid blob containing an additional source change', async () => {
  const f = v1Fixture();
  const bytes = Buffer.from("const x = Buffer.from('d0cf11e0a1b11ae1','hex');\nextra();\n");
  const hash = createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
  f.blobs.b = { sha: hash, size: bytes.length, encoding: 'base64', content: bytes.toString('base64') };
  f.data.newTree.tree[0].sha = hash;
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('dashboard v1 source accepts exactly the reviewed nine-path delta', async () => {
  const f = v1Fixture();
  const unchanged = f.data.baseTree.tree.slice(1);
  const file = (path, sha) => ({ path, sha, mode: '100644', type: 'blob' });
  f.data.baseTree.tree = [...unchanged, ...dashboardExpectedProfitPaths.map(path => file(path, '7'.repeat(40)))];
  f.data.newTree.tree = [...unchanged, ...dashboardExpectedProfitPaths.map(path => file(path, '8'.repeat(40)))];
  f.data.compare.files = dashboardExpectedProfitPaths.map(filename => ({ filename, status: 'modified' }));
  f.manifest.paths = [...dashboardExpectedProfitPaths].reverse();

  assert.equal(routineReporterScope(f.manifest.paths), 'dashboard-expected-profit');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...dashboardExpectedProfitPaths].sort());
  assert.equal(routineReporterScope(f.manifest.paths.slice(1)), null);
  assert.equal(routineReporterScope([...f.manifest.paths, 'vercel.json']), null);
  f.data.newTree.tree.push(file('api/_missingNomBWeekly.js', '9'.repeat(40)));
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('notification v1 admits both reviewed paths and refuses a server or test-only delta', async () => {
  const f = v1Fixture();
  const unchanged = f.data.baseTree.tree.slice(1);
  const file = (path, sha) => ({ path, sha, mode: '100644', type: 'blob' });
  f.data.baseTree.tree = [...unchanged, ...workNotificationActionPaths.map(path => file(path, '7'.repeat(40)))];
  f.data.newTree.tree = [...unchanged, ...workNotificationActionPaths.map(path => file(path, '8'.repeat(40)))];
  f.data.compare.files = workNotificationActionPaths.map(filename => ({ filename, status: 'modified' }));
  f.manifest.paths = [...workNotificationActionPaths];

  assert.equal(routineReporterScope(f.manifest.paths), 'work-notification-actions');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...workNotificationActionPaths].sort());
  assert.equal(routineReporterScope([workNotificationActionPaths[1]]), null);
  assert.equal(routineReporterScope([workNotificationSidebarPath]), null);
  f.data.baseTree.tree.push(file(workNotificationSidebarPath, '7'.repeat(40)));
  f.data.newTree.tree.push(file(workNotificationSidebarPath, '8'.repeat(40)));
  f.data.compare.files.push({ filename: workNotificationSidebarPath, status: 'modified' });
  f.manifest.paths.push(workNotificationSidebarPath);
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  assert.equal(routineReporterScope([...f.manifest.paths, 'api/_workNotifications.js']), null);
  f.data.newTree.tree.push(file('api/_workNotifications.js', '9'.repeat(40)));
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('Dashboard GP axis admission binds the complete UI-only delta to the reviewed PR', async () => {
  const f = v1Fixture();
  const unchanged = f.data.baseTree.tree.slice(1);
  const file = (path, sha) => ({ path, sha, mode: '100644', type: 'blob' });
  const [component, helper, testPath] = dashboardGpAxisPaths;
  f.data.baseTree.tree = [...unchanged, file(component, '7'.repeat(40)), file(testPath, '7'.repeat(40))];
  f.data.newTree.tree = [...unchanged, ...dashboardGpAxisPaths.map(path => file(path, '8'.repeat(40)))];
  f.data.compare.files = dashboardGpAxisPaths.map(filename => ({ filename, status: filename === helper ? 'added' : 'modified' }));
  f.manifest.paths = [...dashboardGpAxisPaths].reverse();
  assert.equal(routineReporterScope(f.manifest.paths), 'dashboard-gp-axis');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...dashboardGpAxisPaths].sort());
  assert.equal(routineReporterScope(f.manifest.paths.slice(1)), null);
  for (const extra of ['api/_decisionDashboard.js', 'vercel.json', 'package-lock.json']) {
    assert.equal(routineReporterScope([...f.manifest.paths, extra]), null);
  }
  f.data.baseTree.tree = f.data.baseTree.tree.filter(entry => entry.path !== component);
  f.data.compare.files.find(entry => entry.filename === component).status = 'added';
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});


test('cache refresh admission binds both reviewed changes to the live and candidate blobs', async () => {
  const f = v1Fixture();
  const pins = [
    ['src/api/appClient.js', '4943fc4d5bc659bb05f825dc5b251f4eaa59d57a', '1e48cdc8a1363ed661f68a66d83dd492256fe498'],
    ['tests/appClientLostSave.test.js', '13e824e903046f63b1a0e0e9a58f337f4cb5d0a8', '273354103a930a6f0ecd25c05a85436183f33e44'],
  ];
  const blob = (path, sha) => ({ path, sha, mode: '100644', type: 'blob' });
  f.data.baseTree.tree.splice(0, 1, ...pins.map(([path, before]) => blob(path, before)));
  f.data.newTree.tree.splice(0, 1, ...pins.map(([path, , after]) => blob(path, after)));
  f.manifest.paths = pins.map(([path]) => path);
  f.data.compare.files = f.manifest.paths.map(filename => ({ filename, status: 'modified' }));

  assert.equal(routineReporterScope(f.manifest.paths), 'cache-refresh-callbacks');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, f.manifest.paths);
  assert.equal(routineReporterScope(f.manifest.paths.slice(0, 1)), null);
  assert.equal(routineReporterScope([...f.manifest.paths, 'src/api/otherClient.js']), null);
  for (const row of [...f.data.baseTree.tree.slice(0, 2), ...f.data.newTree.tree.slice(0, 2)]) {
    const original = row.sha;
    row.sha = '9'.repeat(40);
    await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
    row.sha = original;
  }
  f.data.newTree.tree[0].mode = '100755';
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});


function reviewedBlobFixture(pins) {
  const f = v1Fixture();
  const blob = (path, sha) => ({ path, sha, mode: '100644', type: 'blob' });
  const old = pins.filter(([, before]) => before !== null).map(([path, before]) => blob(path, before));
  f.data.baseTree.tree.splice(0, 1, ...old);
  f.data.newTree.tree.splice(0, 1, ...pins.map(([path, , after]) => blob(path, after)));
  f.manifest.paths = pins.map(([path]) => path);
  f.data.compare.files = pins.map(([filename, before]) => ({ filename, status: before ? 'modified' : 'added' }));
  return f;
}

test('GM paired review pins the seven desktop, help and test files on both sides', async () => {
  const scope = 'gm-direct-charges';
  const pins = reviewedRoutineReporterBlobs[scope];
  assert.equal(pins.length, 7);
  const f = reviewedBlobFixture(pins);
  assert.equal(routineReporterScope(f.manifest.paths), scope);
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  assert.equal(routineReporterScope(f.manifest.paths.slice(1)), null);
  assert.equal(routineReporterScope([...f.manifest.paths, 'api/unrelated.js']), null);
  for (const tree of [f.data.baseTree, f.data.newTree]) {
    for (const [path] of pins) {
      const row = tree.tree.find(entry => entry.path === path);
      const original = row.sha;
      row.sha = '9'.repeat(40);
      await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
      row.sha = original;
    }
  }
});

test('Hong Kong agent review requires all ten before and after blobs, including the two desktop files', async () => {
  const scope = 'hk-agent-charge-readiness';
  const pins = reviewedRoutineReporterBlobs[scope];
  assert.equal(pins.length, 10);
  const f = reviewedBlobFixture(pins);
  assert.equal(routineReporterScope(f.manifest.paths), scope);
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  assert.equal(routineReporterScope(f.manifest.paths.slice(1)), null);
  assert.equal(routineReporterScope([...f.manifest.paths, 'api/unrelated.js']), null);
  for (const tree of [f.data.baseTree, f.data.newTree]) {
    for (const [path] of pins) {
      const row = tree.tree.find(entry => entry.path === path);
      const original = row.sha;
      row.sha = '9'.repeat(40);
      await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
      row.sha = original;
    }
  }
});

test('NOM B source admission accepts an added helper alongside the reviewed existing filing endpoint', async () => {
  const scope = 'nom-b-disabled-filing-client';
  const f = reviewedBlobFixture(reviewedRoutineReporterBlobs[scope]);
  const endpoint = 'api/outlook/nomination-filing.js';
  assert.equal(routineReporterScope(f.manifest.paths), scope);
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  f.data.pr.draft = true;
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
  f.data.pr.draft = false;
  f.data.baseTree.tree = f.data.baseTree.tree.filter(row => row.path !== endpoint);
  f.data.compare.files.find(row => row.filename === endpoint).status = 'added';
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
  assert.notEqual(nomBDisabledFilingRecoveryId, routineReporterReleaseId(nomBDisabledFilingCandidate));
  assert.ok(matchesRoutineRelease(nomBDisabledFilingCandidate, nomBDisabledFilingRecoveryId));
  assert.equal(matchesRoutineRelease(sha, nomBDisabledFilingRecoveryId), false);
});

test('the eight-file disabled filing scope requires its reviewed source PR and exact blobs', async () => {
  const { nomBDisabledFilingHongKong } = await import('../scripts/lib/rapid-release/routine-reporter-scope.mjs');
  const f = reviewedBlobFixture(reviewedRoutineReporterBlobs[nomBDisabledFilingHongKong.scope]);
  f.data.pr.number = nomBDisabledFilingHongKong.prNumber;
  const read = f.github.read;
  f.github.read = path => path.endsWith('/pulls/' + f.data.pr.number) ? f.data.pr : read(path);
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  f.data.pr.number++;
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
  f.data.pr.number = nomBDisabledFilingHongKong.prNumber;
  f.data.newTree.tree.find(row => row.path === 'src/outlook/hostedSources.js').sha = '0'.repeat(40);
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('December Dashboard admits the exact six files and requires Dashboard desktop smoke', async () => {
  const scope = 'dashboard-december-reconciliation';
  const f = reviewedBlobFixture(reviewedRoutineReporterBlobs[scope]);
  f.manifest.runtimeProfile = TRADE_FX_DEDICATED_REPORTER_PROFILE;
  assert.equal(f.manifest.paths.length, 6);
  assert.equal(routineReporterScope(f.manifest.paths), scope);
  assert.ok(requiresDashboardGpAxisSmoke(f.manifest));
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  assert.equal(routineReporterScope(f.manifest.paths.slice(1)), null);
  assert.equal(routineReporterScope([...f.manifest.paths, 'vercel.json']), null);
  f.data.newTree.tree.find(row => row.path === 'api/functions/[name].js').sha = '9'.repeat(40);
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('selected-year Dashboard requires the exact reviewed app changes and staged desktop evidence', async () => {
  const scope = 'dashboard-selected-year';
  const f = reviewedBlobFixture(reviewedRoutineReporterBlobs[scope]);
  f.manifest.runtimeProfile = TRADE_FX_DEDICATED_REPORTER_PROFILE;
  assert.equal(f.manifest.paths.length, 7);
  assert.equal(routineReporterScope(f.manifest.paths), scope);
  assert.equal(requiresDashboardSelectedYearSmoke(f.manifest), true);
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  assert.equal(routineReporterScope([...f.manifest.paths, 'vercel.json']), null);
  f.data.newTree.tree.find(row => row.path === 'api/functions/[name].js').sha = '9'.repeat(40);
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('selected-year Dashboard witness accepts empty 2027 and rejects stale KPI or chart scope', () => {
  const request = { dateWindows: [{ startDate: '2027-01-01', endDate: '2027-12-31' }] };
  const summary = { data: { complete: true, matchingCount: 0 } };
  const chart = (calendarYear, rows) => ({ data: { trend: { monthlyComparison: { calendarYear, rows } } } });
  assert.equal(verifySelectedYearResponses(summary, chart('2027', []), request, request).chartHasRows, false);
  assert.equal(verifySelectedYearResponses(summary, chart('2027', [{ month: '2027-01' }]), request, request).chartHasRows, true);
  assert.throws(() => verifySelectedYearResponses(summary, chart('2027', []), {}, request), /SCOPE_MISMATCH/);
  assert.throws(() => verifySelectedYearResponses(summary, chart('2026', []), request, request), /CHART_INVALID/);
  assert.throws(() => verifySelectedYearResponses(summary, chart('2027', [{ month: '2026-01' }]), request, request), /CHART_INVALID/);
  assert.throws(() => assertDashboardSelectedYearDesktopReceipt({ year: '2027' }), /RECEIPT_INVALID/);
});

test('GM editor admits only the reviewed desktop editor and regression test', async () => {
  const scope = 'variable-charge-gm-editor';
  const f = reviewedBlobFixture(reviewedRoutineReporterBlobs[scope]);
  assert.equal(routineReporterScope(f.manifest.paths), scope);
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  assert.equal(routineReporterScope([...f.manifest.paths, 'api/_variableCharges.js']), null);
  f.data.newTree.tree.find(row => row.path === 'src/components/payments/VariableCharges.jsx').sha = '9'.repeat(40);
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('Email Router requires the exact workspace and a genuinely new regression test', async () => {
  const pins = [
    ['src/components/email-router/EmailRouterWorkspace.jsx', 'e41d0bd1c03a3cd57ce75622ddd5ba016b8b6b4e', '79d7b37c61b6e9650e71ce76a5f9b73a559b2ef7'],
    ['tests/emailRouterMailboxStatus.test.js', null, 'fe30159222c8ce418a784b9aaea7914d452891ed'],
    ['tests/emailRouterSchema.test.js', 'c77db38c4245a9149764fc2200a83b697d38e70c', '6f293a468e985239ab09e70655eb9fa0dc8c40f2'],
  ];
  const f = reviewedBlobFixture(pins);
  assert.equal(routineReporterScope(f.manifest.paths), 'email-router-mailbox-status');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  assert.equal(routineReporterScope(f.manifest.paths.slice(0, 2)), null);
  assert.equal(routineReporterScope([...f.manifest.paths, 'api/_emailRouter.js']), null);
  f.data.baseTree.tree.push({ ...f.data.newTree.tree[1], sha: 'a'.repeat(40) });
  f.data.compare.files[1].status = 'modified';
  await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
});

test('Markets incident guard binds the exact dispatcher, recovery, UI and tests', async () => {
  const pins = [
    ['api/_systemIncidentRecovery.js', '311e391a734672169eaa4d120d8f55a2a7ddfadd', 'afebcee6ae3180dbe9377460054fdaf7976ec605'],
    ['api/functions/[name].js', '49fa11e4406795d5c98173230cbb808619bc1e01', '30098e7e281927a2bed7e2d42c9119e6f80ca134'],
    ['shared/systemIncidentPresentation.js', '8648d8a573442edb10e227e66273368da277b5e4', '6450dcf7ec687e5b70910c93a8acde03b0d16598'],
    ['tests/appWorkflowRecovery.test.js', '0d60aec5e535fe4a73cf5979654fa395897b94bb', '98aecc7f5c8fde2334e9e0ccfa7ec4c023a1c658'],
    ['tests/systemErrorNotifications.test.js', '55efb3c26edacfba4e77698629ff66ac89ae9e39', 'e22a8ee7ed6028edf4fb600a535531cde3d0c7d9'],
  ];
  const f = reviewedBlobFixture(pins);
  assert.equal(routineReporterScope(f.manifest.paths), 'markets-incident-review');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  assert.equal(routineReporterScope([...f.manifest.paths, 'src/api/appClient.js']), null);
  for (const index of [0, 1, 2, 3, 4]) {
    const original = f.data.newTree.tree[index].sha;
    f.data.newTree.tree[index].sha = '9'.repeat(40);
    await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
    f.data.newTree.tree[index].sha = original;
  }
});

test('Hedge Desk Preview admission requires both reviewed blobs before and after the change', async () => {
  const pins = [
    ['api/_hedgeDeskService.js', '328525b346bf3c83ec6d485251cc4ca6bc020456', 'f86373a4852d4ed677277daabdfb678decdceaa1'],
    ['tests/stagedModuleReads.test.js', '4d5aba413d040fe081b4a3da38800f9aded4a0bc', 'd8017a21d2ed98fcb4ca6acc785d61d0dd0139a5'],
  ];
  const f = reviewedBlobFixture(pins);
  assert.equal(routineReporterScope(f.manifest.paths), 'hedge-preview-capabilities');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, f.manifest.paths);
  assert.equal(routineReporterScope(f.manifest.paths.slice(0, 1)), null);
  assert.equal(routineReporterScope([...f.manifest.paths, 'api/functions/[name].js']), null);

  for (const tree of [f.data.baseTree, f.data.newTree]) {
    for (const row of tree.tree.filter(entry => f.manifest.paths.includes(entry.path))) {
      const original = row.sha;
      row.sha = '9'.repeat(40);
      await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
      row.sha = original;
    }
  }
});


test('Settings attestation admission binds the exact endpoint, status cards and regression tests', async () => {
  const pins = [
    ['api/connection-attestation.js', '245f49a10bf5de0ad12de3b847b21d5ff9295b19', 'd4ff98fed7459d05b370b72ecfa355e2e1ab0699'],
    ['src/components/settings/ConnectionChecklist.jsx', '1b650c6fb3c201850d77917dff9dd924969ca089', '45957296c1d099d1c2f8cf68275180bf29356727'],
    ['src/lib/connectionChecklist.js', '5fbe1fa76641b6e20a064d501a8faaf121513040', 'a8e300fe03cdecb5652355081cf2c94631f0a25a'],
    ['tests/connectionAttestationEndpoint.test.js', 'd94dcbd8c38b242d26855253871dd2caa69c29fb', 'c74d0586fb4ed5ddfa4d5a75a7ea92e02b775348'],
    ['tests/connectionChecklist.test.js', 'b1a1f8fafcff0e8149a89d577f4ccf6b8f8750f7', 'd8d95a6da8dc4566991ec54387199950819ce40e'],
  ];
  const f = reviewedBlobFixture(pins);
  assert.equal(routineReporterScope(f.manifest.paths), 'settings-connection-attestation');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  assert.equal(routineReporterScope(f.manifest.paths.slice(1)), null);
  assert.equal(routineReporterScope([...f.manifest.paths, 'api/functions/[name].js']), null);

  for (const tree of [f.data.baseTree, f.data.newTree]) {
    for (const row of tree.tree.filter(entry => f.manifest.paths.includes(entry.path))) {
      const original = row.sha;
      row.sha = '9'.repeat(40);
      await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
      row.sha = original;
    }
  }
});

test('FCOS Updates admission binds the reviewed live and candidate release-note blobs', async () => {
  const pins = [
    ['api/_fcosUpdates.js', '4ecdb73dabee7ca55ce5866aebdf1bd76080619a', '45aa446a4179fca32315b290908d105bd1a642c1'],
    ['api/_releaseHistory.js', null, 'ea7b5e9ed187b728fe5a6a29b0a0b27d84255233'],
    ['api/release-label.js', '72cf278433fd778bc64ae315a0cf5222d85e14b4', '969d1b1d631f50718a1af5c581b4e4f746970977'],
    ['src/components/admin/FcosUpdatesPanel.jsx', '8f64f9843342c0c756176aa27a9be7ed97a92972', 'f309b7c56cf2765580c0b578f65d5ef004ef8339'],
    ['src/content/page-methodologies.json', '0014df93ce5732b41d21ca4c623bb9a41ef0275c', 'e58977d32e2bd5f91a6d41dcfd900982af91c7be'],
    ['src/lib/pageMethodologies.js', '047fc8c204b5e4b98e02393f593ed2cf79a94723', 'fac33bd81b257dc7f02d10b7aed751d60a4f3bf7'],
    ['src/lib/releaseLabel.js', 'f670b5c0e43ea3911f30de85410290b81cbd2d5a', '44504cd83c5481e4d15583feecac120abe49a741'],
    ['tests/fcosUpdates.test.js', '5c5a9666665067d500a1ddbc50e0ccd0a42ceb06', '8bbbfd7a045447a63a4e0a4df2351d6d23724177'],
  ];
  const f = reviewedBlobFixture(pins);
  assert.equal(routineReporterScope(f.manifest.paths), 'fcos-updates-verified-notes');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, f.manifest.paths);
  assert.equal(routineReporterScope(f.manifest.paths.slice(1)), null);
  assert.equal(routineReporterScope([...f.manifest.paths, 'api/functions/[name].js']), null);

  for (const tree of [f.data.baseTree, f.data.newTree]) {
    for (const row of tree.tree.filter(entry => f.manifest.paths.includes(entry.path))) {
      const original = row.sha;
      row.sha = '9'.repeat(40);
      await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
      row.sha = original;
    }
  }
});

test('Variable Charges BDN scope verifies each reviewed application blob', async () => {
  const pins = [
    ['api/_variableCharges.js', '5c877cbb3c2092423edfb639521c05d4fcd5f021', 'dcf74104da9adcf2f74f7c5cbb289e8ea8a924cd'],
    ['src/components/payments/VariableCharges.jsx', '1408d67b662b0e4fb8bad3e5e0ba2e81a330feba', '10b9a5e484fff3d3e5abbf2fad0cd994c37fd6c0'],
    ['src/content/page-methodologies.json', 'e58977d32e2bd5f91a6d41dcfd900982af91c7be', 'b74426b256d9fc90c2b848445d939ad4f7ff47b8'],
    ['src/lib/pageMethodologies.js', 'fac33bd81b257dc7f02d10b7aed751d60a4f3bf7', '57c5b7171064d3ea386c89b34826554f298ef9e4'],
    ['tests/shipAgentCharges.test.js', '55f876864692fcd0b251bd9a12324e5f5874957f', '333408ea76fb554a0b54a2d58cd808cd66231c2c'],
  ];
  const f = reviewedBlobFixture(pins);
  assert.equal(routineReporterScope(f.manifest.paths), 'variable-charge-bdn-delivery');
  assert.deepEqual((await verifyOrdinaryReporterSource(f)).paths, [...f.manifest.paths].sort());
  for (const tree of [f.data.baseTree, f.data.newTree]) {
    for (const blob of tree.tree.filter(({ path }) => f.manifest.paths.includes(path))) {
      const original = blob.sha;
      blob.sha = '9'.repeat(40);
      await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/);
      blob.sha = original;
    }
  }
});
