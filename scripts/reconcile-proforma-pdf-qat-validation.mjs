import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { git, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { liveSha } from './lib/rapid-release/proforma-date-devee-source.mjs';
import { verifyProformaDateDeveeGithub } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { closeOriginalPdfQatFailure, originalPdfQatFailure as original } from './lib/rapid-release/proforma-pdf-qat-failure.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

const api = '/repos/' + targets().repository;
const ownerId = 265701760;
const repoId = 1278654816;
const originalController = '5ce71fb57d83726beb5d59626888ee1e277c9d0d';
const handoverId = 8436430422;
const gate = 'fcos-production-release';
const gateId = 23178773471;
const workflow = '.github/workflows/fcos-proforma-pdf-qat-validation-closure.yml';
const owner = user => user?.id === ownerId && user.login === targets().account;
const title = 'Close FCOS proforma PDF failed QAT validation ' + original.validationJob;

async function readOwner({ env, cwd, github }) {
  const revision = env.GITHUB_SHA, reviewed = env.FCOS_PROFORMA_REVIEWED_SOURCE;
  const runId = Number(env.GITHUB_RUN_ID);
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REPOSITORY_ID === String(repoId)
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + workflow + '@refs/heads/main'
    && isSha(revision) && isSha(reviewed) && env.GITHUB_WORKFLOW_SHA === revision && git(cwd, ['rev-parse', 'HEAD']) === revision
    && Number.isSafeInteger(runId) && runId > 0 && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(handoverId)
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && !env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN
    && !env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN && !Object.keys(env).some(name => name.startsWith('FCOS_RAPID_SALESFORCE_PRODUCTION_')),
  'PROFORMA_PDF_QAT_CLOSURE_PROTECTED_RUN_REQUIRED');
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const runRoute = api + '/actions/runs/' + runId;
  const [run, branch, reviews, environment, handover, source, approved, jobs, activePointer, enabled] = await Promise.all([
    github.read(runRoute), github.read(api + '/branches/main'), github.read(runRoute + '/approvals'),
    github.read(api + '/environments/' + gate), github.read(api + '/deployments/' + handoverId),
    github.read(api + '/git/commits/' + revision), github.read(api + '/git/commits/' + reviewed),
    github.read(runRoute + '/attempts/1/jobs?per_page=100'),
    github.read(api + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(api + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
  ]);
  check(run?.id === runId && run.repository?.id === repoId && run.head_sha === revision && run.head_branch === 'main'
    && run.event === 'workflow_dispatch' && run.run_attempt === 1 && run.status === 'in_progress'
    && owner(run.actor) && owner(run.triggering_actor) && run.display_title === title && nativeWorkflowPath(run) === workflow
    && branch.protected === true && branch.commit.sha === revision && source.sha === revision && approved.sha === reviewed
    && isSha(source.tree?.sha) && source.tree.sha === approved.tree?.sha
    && source.tree.sha === git(cwd, ['rev-parse', 'HEAD^{tree}'])
    && jobs.total_count === 1 && jobs.jobs?.length === 1 && jobs.jobs[0].run_id === runId
    && jobs.jobs[0].run_attempt === 1 && jobs.jobs[0].name === 'close-validation' && jobs.jobs[0].status === 'in_progress',
  'PROFORMA_PDF_QAT_CLOSURE_SOURCE_OR_RUN_CHANGED');
  check(environment.id === gateId && environment.name === gate && environment.can_admins_bypass === false
    && environment.deployment_branch_policy?.protected_branches === true
    && environment.protection_rules?.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers?.some(entry => owner(entry.reviewer))), 'PROFORMA_PDF_QAT_CLOSURE_GATE_CHANGED');
  const decisions = reviews.filter(entry => entry.environments?.some(item => item.id === gateId && item.name === gate));
  check(decisions.length === 1 && owner(decisions[0].user) && decisions[0].state === 'approved'
    && decisions[0].comment === 'Approve check-only proforma QAT closeout ' + original.validationJob + ' at ' + reviewed,
  'PROFORMA_PDF_QAT_CLOSURE_REVIEW_REQUIRED');
  check(handover.id === handoverId && handover.sha === originalController
    && activePointer.value === String(handoverId) && enabled.value === 'true', 'PROFORMA_PDF_QAT_CLOSURE_HANDOVER_CHANGED');
  return assertPermanentHandover(handover, { controllerSha: originalController }, ownerId);
}

async function close(env, cwd) {
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: liveSha, actions: true });
  const active = await readOwner({ env, cwd, github });
  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    const assertOwner = async () => {
      const seen = await readOwner({ env, cwd, github });
      check(seen.planHash === active.planHash, 'PROFORMA_PDF_QAT_CLOSURE_POINTER_CHANGED');
      await verifyNativeHandoverDatabase(db, seen);
      const live = await fetch(targets().origin + '/app-version.json', {
        cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
      });
      check(live.ok && (await live.json()).commit === liveSha, 'PROFORMA_PDF_QAT_CLOSURE_PRODUCTION_CHANGED');
    };
    await assertOwner();
    const dir = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-proforma-pdf-qat-closure-'));
    try {
      const auth = authenticateHostedSalesforce({ cwd, directory: dir, env: { ...env, HOME: dir },
        sandboxOnly: true, requireMirrorCredential: false });
      const qat = fcosSalesforceEnvironment('qat');
      cliSalesforceProvider({ cwd, commandEnvironment: auth }).verifyIdentity(qat);
      const cmd = spawnSync('sf', ['project', 'deploy', 'report', '--target-org', qat.alias, '--job-id', original.validationJob, '--json'],
        { cwd, env: auth, encoding: 'utf8', timeout: 60000, maxBuffer: 24 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
      let report;
      try { report = JSON.parse(cmd.stdout); }
      catch { check(false, 'PROFORMA_PDF_QAT_CLOSURE_NATIVE_READ_FAILED'); }
      check([0, 1].includes(cmd.status) && [0, 1].includes(report.status) && report.result?.status === 'Failed', 'PROFORMA_PDF_QAT_CLOSURE_NATIVE_READ_FAILED');
      return closeOriginalPdfQatFailure(github, report.result, assertOwner, { allowAppend: true });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
}

if (process.argv.length !== 2) {
  console.error('PROFORMA_PDF_QAT_CLOSURE_COMMAND_REFUSED');
  process.exitCode = 1;
} else close(process.env, process.cwd()).then(result => console.log(JSON.stringify(result))).catch(error => {
  const code = error.code || error.message || '';
  console.error(/^PROFORMA_[A-Z0-9_]+$/u.test(code) ? code : 'PROFORMA_PDF_QAT_CLOSURE_REFUSED');
  process.exitCode = 1;
});
