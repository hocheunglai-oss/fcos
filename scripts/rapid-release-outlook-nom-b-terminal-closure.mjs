import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { original, originalBlobs, owner, terminalResult, verifyOriginal } from './lib/rapid-release/outlook-nom-b-terminal-closure.mjs';

const workflow = '.github/workflows/fcos-outlook-nom-b-terminal-closure.yml';
const environment = 'fcos-production-release';
const environmentId = 23178773471;
const repo = '/repos/' + targets().repository;

async function main(env) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REPOSITORY_ID === String(original.repositoryId)
    && env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID ?? '')
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + workflow + '@refs/heads/main'
    && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA && git(process.cwd(), ['rev-parse', 'HEAD']) === env.GITHUB_SHA,
  'OUTLOOK_NOM_B_CLOSURE_RUNNER_MISMATCH');
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: original.candidate, actions: true });
  const ownerAccess = githubClient({ token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN,
    candidateSha: original.candidate, actions: false });
  const [identity, administrator] = await Promise.all([github.identity(), ownerAccess.identity()]);
  check(identity.repo.id === original.repositoryId && identity.user.id === original.botId
    && administrator.repo.id === original.repositoryId && owner(administrator.user)
    && administrator.repo.permissions?.admin === true,
    'OUTLOOK_NOM_B_CLOSURE_REPOSITORY_MISMATCH');
  const runId = Number(env.GITHUB_RUN_ID);
  const runPath = repo + '/actions/runs/' + runId;
  const sourcePath = repo + '/actions/runs/' + original.runId;
  const journal = new DeploymentJournal({ github, releaseId: original.operationId,
    manifestHash: original.planHash, actorIds: [original.botId] });
  const [run, source, jobs, protection, approvals, handoverRecord] = await Promise.all([
    github.read(runPath), github.read(sourcePath), github.read(sourcePath + '/attempts/1/jobs?per_page=100'),
    ownerAccess.read(repo + '/environments/' + environment), ownerAccess.read(runPath + '/approvals'),
    github.read(repo + '/deployments/' + original.handoverId),
  ]);
  check(run.id === runId && run.run_attempt === 1 && run.status === 'in_progress' && run.event === 'workflow_dispatch'
    && nativeWorkflowPath(run) === workflow && run.head_sha === env.GITHUB_SHA && run.head_branch === 'main'
    && run.repository?.id === original.repositoryId && owner(run.actor) && owner(run.triggering_actor)
    && run.display_title === 'Close FCOS NOM B original Preview upload 50634343934',
  'OUTLOOK_NOM_B_CLOSURE_EXECUTION_MISMATCH');
  check(protection.id === environmentId && protection.name === environment && protection.can_admins_bypass === false
    && protection.protection_rules?.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers?.some(entry => owner(entry.reviewer)))
    && approvals.some(review => review.state === 'approved' && owner(review.user)
      && review.environments?.some(entry => entry.id === environmentId && entry.name === environment)),
  'OUTLOOK_NOM_B_CLOSURE_APPROVAL_REQUIRED');
  check(handoverRecord.id === original.handoverId, 'OUTLOOK_NOM_B_CLOSURE_HANDOVER_MISMATCH');
  const handover = assertPermanentHandover(handoverRecord, { controllerSha: original.controller }, original.actorId);
  const blobs = await Promise.all(Object.entries(originalBlobs).map(async ([path, sha]) => {
    const file = await github.read(repo + '/contents/' + path + '?ref=' + original.controller);
    return file.type === 'file' && file.sha === sha;
  }));
  check(blobs.every(Boolean), 'OUTLOOK_NOM_B_CLOSURE_ORIGINAL_SOURCE_CHANGED');
  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    const [main, pointer, enabled, database, records] = await Promise.all([
      github.read(repo + '/branches/main'),
      ownerAccess.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
      ownerAccess.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
      verifyNativeHandoverDatabase(db, handover),
      journal.read(),
    ]);
    check(main.protected === true && main.commit.sha === env.GITHUB_SHA
      && pointer.value === String(original.handoverId) && enabled.value === 'true'
      && database.databaseReceiptId === original.databaseReceiptId, 'OUTLOOK_NOM_B_CLOSURE_ACTIVE_OWNER_CHANGED');
    const existing = verifyOriginal({ run: source, jobs, records });
    if (existing) return { receiptId: existing.id, providerWrites: 0 };
    const vercel = vercelProvider({ env });
    const [found, live] = await Promise.all([
      vercel.discoverOutlookNomBPreview(original.operationId), vercel.currentProduction(),
    ]);
    check(found.length === 0 && live.state === 'READY' && live.id === original.liveId && live.sha === original.liveSha,
      'OUTLOOK_NOM_B_CLOSURE_PROVIDER_EVIDENCE_CHANGED');
    const result = await journal.append('outlook_nom_b_preview.result', terminalResult(),
      { expectedPreviousHash: original.intentHash, idempotent: true });
    const verified = verifyOriginal({ run: source, jobs, records: await journal.read() });
    check(verified?.id === result.id, 'OUTLOOK_NOM_B_CLOSURE_APPEND_UNCERTAIN');
    return { receiptId: verified.id, providerWrites: 0 };
  });
}

main(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^(?:OUTLOOK_NOM_B|GITHUB|JOURNAL|VERCEL)_[A-Z_]+$/u.test(code ?? '')
    ? code : 'OUTLOOK_NOM_B_CLOSURE_REFUSED');
  process.exitCode = 1;
});
