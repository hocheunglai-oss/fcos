import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { withPinnedReadOnlyDatabase, verifyNativeHandoverDatabase } from './lib/rapid-release/compatibility.mjs';
import { git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { fixtureAdoption as original, recordOriginalFixtureAdoption } from './lib/rapid-release/outlook-nom-b-fixture-adoption.mjs';
import { readOriginalFixtureNativeEvidence } from './lib/rapid-release/outlook-nom-b-fixture-adoption-native.mjs';
import { originalNomBStore } from './lib/rapid-release/outlook-nom-b-oidc-recovery.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

const workflow = '.github/workflows/fcos-outlook-nom-b-fixture-adoption.yml';
const environment = 'fcos-production-release';
const environmentId = 23178773471;
const repositoryId = 1278654816;
const handoverId = 8934351006;
const databaseReceiptId = 432;
const liveAppSha = '163e32fb499a451e1360d289ac406d6e76b37d41';
const repo = '/repos/' + targets().repository;
const owner = user => user?.id === 265701760 && user.login === targets().account;

async function main(env) {
  const checkout = process.cwd();
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_RUN_ATTEMPT === '1' && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true'
    && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID ?? '') && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + workflow + '@refs/heads/main'
    && git(checkout, ['rev-parse', 'HEAD']) === env.GITHUB_SHA && !git(checkout, ['status', '--porcelain']),
  'NOM_B_FIXTURE_ADOPTION_RUNNER_CHANGED');
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: originalNomBStore.controller, actions: true });
  const ownerAccess = githubClient({ token: env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN,
    candidateSha: originalNomBStore.controller, actions: false });
  const runId = Number(env.GITHUB_RUN_ID);
  const runPath = repo + '/actions/runs/' + runId;
  const originalPath = repo + '/actions/runs/' + original.runId;
  const [bot, admin, run, protection, approvals, record] = await Promise.all([
    github.identity(), ownerAccess.identity(), github.read(runPath), ownerAccess.read(repo + '/environments/' + environment),
    ownerAccess.read(runPath + '/approvals'), github.read(repo + '/deployments/' + handoverId),
  ]);
  check(bot.repo.id === repositoryId && bot.user.id === 41898282 && admin.repo.id === repositoryId
    && owner(admin.user) && admin.repo.permissions?.admin === true
    && run.id === runId && run.run_attempt === 1 && run.status === 'in_progress' && run.event === 'workflow_dispatch'
    && run.repository?.id === repositoryId && nativeWorkflowPath(run) === workflow && run.head_branch === 'main'
    && run.head_sha === env.GITHUB_SHA && owner(run.actor) && owner(run.triggering_actor)
    && run.display_title === 'Adopt FCOS NOM B fixtures from 52550948730 without filing',
  'NOM_B_FIXTURE_ADOPTION_EXECUTION_CHANGED');
  check(protection.id === environmentId && protection.name === environment && protection.can_admins_bypass === false
    && protection.protection_rules?.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers?.some(entry => owner(entry.reviewer)))
    && approvals.length === 1 && approvals[0].state === 'approved' && owner(approvals[0].user)
    && approvals[0].environments?.length === 1 && approvals[0].environments[0].id === environmentId,
  'NOM_B_FIXTURE_ADOPTION_REVIEW_REQUIRED');
  check(record.id === handoverId, 'NOM_B_FIXTURE_ADOPTION_HANDOVER_CHANGED');
  const handover = assertPermanentHandover(record, { controllerSha: original.controller }, 265701760);
  const journal = new DeploymentJournal({ github, releaseId: originalNomBStore.releaseId,
    manifestHash: originalNomBStore.requestHash, actorIds: [41898282] });
  const directory = mkdtempSync(join(tmpdir(), 'fcos-nom-b-fixture-adoption-'));
  try {
    return await withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
      const assertExclusive = async () => {
        const [main, pointer, enabled, database] = await Promise.all([
          github.read(repo + '/branches/main'), ownerAccess.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
          ownerAccess.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'), verifyNativeHandoverDatabase(db, handover),
          verifyNomBProductionFilingOff(liveAppSha),
        ]);
        check(main.protected === true && main.commit.sha === env.GITHUB_SHA && pointer.value === String(handoverId)
          && enabled.value === 'true' && database.databaseReceiptId === databaseReceiptId, 'NOM_B_FIXTURE_ADOPTION_ACTIVE_OWNER_CHANGED');
      };
      const readOriginalRun = async () => {
        const [sourceRun, jobs, pending, sourceApprovals] = await Promise.all([
          github.read(originalPath), github.read(originalPath + '/attempts/1/jobs?per_page=100'),
          ownerAccess.read(originalPath + '/pending_deployments'), ownerAccess.read(originalPath + '/approvals'),
        ]);
        return { run: sourceRun, jobs, pending, approvals: sourceApprovals };
      };
      const receipt = await recordOriginalFixtureAdoption({ journal, assertExclusive, readOriginalRun,
        readNativeEvidence: () => readOriginalFixtureNativeEvidence({ command: 'sf', cwd: checkout,
          env: { ...authenticateHostedSalesforce({ directory, cwd: checkout, env,
            requireMirrorCredential: false, onlyProductionForSigningRead: true }), SF_DISABLE_LOG_FILE: 'true' } }),
      });
      return { receiptId: receipt.id, originalRunId: original.runId, providerWrites: 0, filingOff: true };
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

main(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error?.code || error?.message;
  console.error(/^(?:NOM_B_|JOURNAL_|SALESFORCE_|GITHUB_|CURRENT_PERMANENT_)[A-Z_]+$/u.test(code ?? '')
    ? code : 'NOM_B_FIXTURE_ADOPTION_REFUSED');
  process.exitCode = 1;
});
