import { readFileSync, writeFileSync } from 'node:fs';
import { assertNativeHandoverState } from './lib/rapid-release/compatibility.mjs';
import { requireCondition as check, targets, validateManifest } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { isSafeSmokeBrowserDiagnostic } from './lib/rapid-release/smoke-policy.mjs';
import { runStagedSmoke } from './lib/rapid-release/smoke.mjs';

const original = {
  run: 52372042108,
  controller: '9d42a8c9736fbb9e8c3cbe07ad57bba0c233a3a9',
  candidate: 'e10db7f33c24fe5130d128b847b77f5108604896',
  manifest: 'fae03757e968db559f0c0b9618be8ff5b4ec4bfc2dfe07b6b6f58518653bb1c4',
  buildRun: 52367714424,
  archive: 18082205025,
  archiveDigest: 'sha256:8433b2664aa23d27c5bff39325ccbd1285b8fbd390977e4bf27e466875f8d012',
  deployment: 'dpl_FbwvsM5bpKm15YwCTd93LnoCRfWu',
  receipt: 8912676994,
  attempts: [161990905385, 161995622397],
};
const env = process.env;
const mode = process.argv[2];
check(['preflight', 'diagnose'].includes(mode) && process.argv.length === 3, 'RETAINED_OUTLOOK_DIAGNOSTIC_MODE_INVALID');
const repo = '/repos/' + targets().repository;
const workflow = '.github/workflows/fcos-retained-outlook-stage-diagnostics.yml';
const scope = 'RETAINED_OUTLOOK_DIAGNOSTIC_SCOPE_CHANGED';
const manifest = JSON.parse(readFileSync('artifact/manifest.json', 'utf8'));
check(validateManifest(manifest) === original.manifest && manifest.candidate.sha === original.candidate
  && manifest.controllerSha === original.controller, scope);
check(env.GITHUB_ACTIONS === 'true' && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_RUN_ATTEMPT === '1'
  && env.GITHUB_ACTOR === targets().account && env.GITHUB_REPOSITORY === targets().repository
  && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + workflow + '@refs/heads/main'
  && /^[1-9][0-9]*$/.test(env.GITHUB_RUN_ID || '') && env.FCOS_RAPID_RELEASE_ENABLED === 'true'
  && /^[1-9][0-9]*$/.test(env.FCOS_RAPID_RELEASE_HANDOVER_ID || ''), scope);

const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: original.candidate });
const { user, repo: repository } = await github.identity();
check(repository.id === 1278654816 && repository.owner.id === 265701760 && user.id === 41898282, scope);
const path = repo + '/actions/runs/' + original.run;
const [current, run, approvals, pending, archive, ...attempts] = await Promise.all([
  github.read(repo + '/actions/runs/' + env.GITHUB_RUN_ID),
  github.read(path),
  github.read(path + '/approvals'),
  github.read(path + '/pending_deployments'),
  github.read(repo + '/actions/artifacts/' + original.archive),
  ...original.attempts.map((_, i) => github.read(path + '/attempts/' + (i + 1) + '/jobs?per_page=100')),
]);
check(current.head_sha === env.GITHUB_SHA && current.event === 'workflow_dispatch' && current.head_branch === 'main'
  && current.actor.id === repository.owner.id && current.triggering_actor.id === repository.owner.id
  && current.run_attempt === 1 && nativeWorkflowPath(current) === workflow, scope);
check(run.id === original.run && run.repository.id === repository.id && run.event === 'workflow_dispatch'
  && run.actor.id === repository.owner.id && run.triggering_actor.id === repository.owner.id
  && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml'
  && run.display_title === 'FCOS rapid resume ' + original.manifest + ' ' + original.candidate
  && run.run_attempt === 2 && run.status === 'completed' && run.conclusion === 'failure'
  && approvals.length === 0 && pending.length === 0, scope);
check(attempts.every(({ jobs }, i) => jobs.some(job => job.id === original.attempts[i]
  && job.name === 'stage-and-smoke' && job.conclusion === 'failure')
  && jobs.some(job => job.name === 'go-live' && job.conclusion === 'skipped')), scope);
check(archive.id === original.archive && archive.workflow_run.id === original.buildRun && !archive.expired
  && archive.name === 'rapid-build-' + original.buildRun && archive.digest === original.archiveDigest, scope);

const journal = new DeploymentJournal({ github, releaseId: manifest.releaseId, manifestHash: original.manifest,
  actorIds: [user.id, repository.owner.id] });
const chain = await journal.read();
const expected = [
  [8912667935, 'release.prepared'], [8912668232, 'build.passed'], [8912674645, 'stage.intent'],
  [original.receipt, 'stage.result'], [8912750100, 'obstacle.detected'],
];
check(JSON.stringify(chain.map(row => [row.id, row.payload.event])) === JSON.stringify(expected)
  && pendingOperations(chain).length === 0, scope);
const { outcome, result: staged } = chain[3].payload.data;
check(outcome === 'applied' && staged.id === original.deployment && staged.sha === original.candidate
  && staged.manifestHash === original.manifest && staged.state === 'BUILDING'
  && staged.buildId === manifest.build.buildId && staged.artifactDigest === chain[1].payload.data.artifactDigest, scope);

async function verifyBoundary() {
  const branch = await github.read(repo + '/branches/main');
  check(branch.protected && branch.commit.sha === env.GITHUB_SHA, scope);
  const owner = await github.read(repo + '/deployments/' + env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  const handover = assertPermanentHandover(owner, { controllerSha: owner.payload?.controllerSha }, repository.owner.id);
  const [dispatcherTree, controllerTree] = await Promise.all([env.GITHUB_SHA, handover.controllerSha]
    .map(sha => github.read(repo + '/git/commits/' + sha)));
  check(dispatcherTree.tree.sha === controllerTree.tree.sha, scope);
  if (mode === 'diagnose') await assertNativeHandoverState({ handover, env, github });
  await verifyNomBProductionFilingOff(manifest.previous.sha);
  const url = new URL(staged.url.startsWith('https://') ? staged.url : 'https://' + staged.url);
  check(/^fcos-[a-z0-9]+-hocheunglai-6535s-projects\.vercel\.app$/.test(url.hostname)
    && url.pathname === '/' && !url.username && !url.password && !url.port && !url.search && !url.hash, scope);
  const protection = await fetch(new URL('/outlook/nom-b.html', url), {
    redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(12000),
  });
  check(protection.status === 302
    && protection.headers.get('location')?.startsWith('https://vercel.com/sso-api'), scope);
}

await verifyBoundary();
if (mode === 'preflight') process.exit(0);
const report = { deploymentId: original.deployment, stageReceipt: original.receipt, mode: 'diagnostics-only' };
try {
  await runStagedSmoke({ manifest, staged, env });
  report.smokeObserved = true;
} catch (error) {
  report.smokeObserved = false;
  report.code = /^SMOKE_[A-Z0-9_]+$/.test(error.code || '') ? error.code : 'SMOKE_DIAGNOSTIC_FAILED';
  if (isSafeSmokeBrowserDiagnostic(error.smokeBrowserDiagnostic)) report.browser = error.smokeBrowserDiagnostic;
}
await verifyBoundary();
writeFileSync('retained-outlook-diagnostics.json', JSON.stringify(report, null, 2) + '\n', { flag: 'wx' });
