import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { SCHEMA_FINGERPRINT_SQL, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { digest, git, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { appendStemFixedQatClosure, assertNativeStemFixedQatClosure, assertStemFixedQatReview, assertStemFixedQatTerminalReport,
  isStemFixedQatOwner, readStoppedStemFixedQat, stemFixedQatClosureEnvironment, stemFixedQatClosureTitle, stemFixedQatClosureWorkflow,
  stemFixedQatOriginal as original } from './lib/rapid-release/stem-fixed-qat-closure.mjs';

const api = '/repos/' + targets().repository;
const { name: environmentName, id: environmentId } = stemFixedQatClosureEnvironment;
const activeRequests = "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 1";
const settingsFields = ['Enabled__c', 'Cash_Enabled__c', 'Valuation_V2_Enabled__c', 'Valuation_V2_Entry_Enabled__c', 'Staff_Payment_FX_Enabled__c'];
const expectedSettings = [false, false, true, true, true];

async function verifyExecution(env) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REF_PROTECTED === 'true'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_RUN_ATTEMPT === '1'
    && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '') && isSha(env.GITHUB_SHA)
    && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA && git(process.cwd(), ['rev-parse', 'HEAD']) === env.GITHUB_SHA
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true'
    && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(original.handoverId), 'STEM_FIXED_QAT_CLOSURE_PROTECTED_DISPATCH_REQUIRED');
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: original.candidate, actions: true });
  const runPath = api + '/actions/runs/' + env.GITHUB_RUN_ID;
  const [{ user, repo }, run, branch, reviews, environment, handover] = await Promise.all([
    github.identity(), github.read(runPath), github.read(api + '/branches/main'), github.read(runPath + '/approvals'),
    github.read(api + '/environments/' + environmentName), github.read(api + '/deployments/' + original.handoverId),
  ]);
  check(user.id === original.botId && user.login === 'github-actions[bot]' && repo.id === original.repositoryId
    && isStemFixedQatOwner(repo.owner) && repo.default_branch === 'main' && branch.protected === true && branch.commit.sha === env.GITHUB_SHA
    && run.id === Number(env.GITHUB_RUN_ID) && run.repository?.id === original.repositoryId
    && run.repository.full_name === targets().repository && run.head_sha === env.GITHUB_SHA && run.head_branch === 'main'
    && run.status === 'in_progress' && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && nativeWorkflowPath(run) === stemFixedQatClosureWorkflow && run.display_title === stemFixedQatClosureTitle
    && isStemFixedQatOwner(run.actor) && isStemFixedQatOwner(run.triggering_actor) && handover.id === original.handoverId,
  'STEM_FIXED_QAT_CLOSURE_EXECUTION_MISMATCH');
  const requiredReview = environment.protection_rules?.find(rule => rule.type === 'required_reviewers');
  check(environment.id === environmentId && environment.name === environmentName && environment.can_admins_bypass === false
    && requiredReview?.reviewers?.some(entry => isStemFixedQatOwner(entry.reviewer)),
  'STEM_FIXED_QAT_CLOSURE_PROTECTION_MISMATCH');
  assertStemFixedQatReview(reviews);
  return { github, run, handover };
}

function salesforceCli(environment, commandEnvironment, run = spawnSync) {
  return (args, allowFailed = false) => {
    const result = run('sf', [...args, '--target-org', environment.alias, '--json'], {
      env: commandEnvironment, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, timeout: 60_000,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    check(!result.error && (result.status === 0 || allowFailed && result.status === 1), 'STEM_FIXED_QAT_CLOSURE_SALESFORCE_READ_REFUSED');
    let response;
    try { response = JSON.parse(result.stdout); } catch { check(false, 'STEM_FIXED_QAT_CLOSURE_SALESFORCE_READ_REFUSED'); }
    check(response?.status === result.status && response.result, 'STEM_FIXED_QAT_CLOSURE_SALESFORCE_READ_REFUSED');
    return response.result;
  };
}

export function verifyStemFixedQatRequests({ rows, active, originalJob, intentAt, completedBy }) {
  const start = Date.parse(intentAt);
  const end = Date.parse(completedBy);
  const requests = rows?.records;
  check(rows?.done === true && Array.isArray(requests) && rows.totalSize === requests.length
    && active?.done === true && active.totalSize === 0 && Array.isArray(active.records) && active.records.length === 0
    && start < end && requests.every(item => Date.parse(item.CreatedDate) >= start && Date.parse(item.CreatedDate) <= end),
  'STEM_FIXED_QAT_CLOSURE_EFFECT_WINDOW_UNAVAILABLE');
  if (originalJob === undefined) {
    check(requests.length === 0, 'STEM_FIXED_QAT_CLOSURE_UNEXPECTED_PRODUCTION_REQUEST');
  } else {
    check(requests.length === 1 && requests[0].Id === originalJob && requests[0].Status === 'Failed',
      'STEM_FIXED_QAT_CLOSURE_UNEXPECTED_QAT_REQUEST');
  }
  return requests.map(({ Id, Status, CreatedDate }) => ({ id: Id, status: Status, createdAt: CreatedDate }));
}

function verifySalesforce({ env, intentAt, completedBy }) {
  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'stem-fixed-qat-closure-'));
  try {
    const commandEnvironment = authenticateHostedSalesforce({
      directory, cwd: process.cwd(), env: { ...env, HOME: directory }, requireMirrorCredential: false,
    });
    const provider = cliSalesforceProvider({ commandEnvironment });
    const facts = {};
    const since = new Date(intentAt).toISOString().replace('.000Z', 'Z');
    const until = new Date(completedBy).toISOString().replace('.000Z', 'Z');
    const window = 'SELECT Id, Status, CreatedDate FROM DeployRequest WHERE CreatedDate >= ' + since
      + ' AND CreatedDate <= ' + until + ' LIMIT 10';
    for (const stage of ['qat', 'production']) {
      const environment = fcosSalesforceEnvironment(stage);
      const identity = provider.verifyIdentity(environment);
      check(identity.instanceUrl === environment.instanceUrl, 'STEM_FIXED_QAT_CLOSURE_SALESFORCE_IDENTITY_CHANGED');
      const sf = salesforceCli(environment, commandEnvironment);
      const tooling = query => sf(['data', 'query', '--use-tooling-api', '--query', query]);
      const requests = verifyStemFixedQatRequests({
        rows: tooling(window), active: tooling(activeRequests), intentAt, completedBy,
        originalJob: stage === 'qat' ? original.qatJobId : undefined,
      });
      const payment = sf(['sobject', 'describe', '--sobject', 'Payment__c']);
      check(payment.name === 'Payment__c' && Array.isArray(payment.fields) && payment.fields
        .some(field => field.name === 'Name') && !payment.fields.some(field => field.name === 'CurrencyIsoCode'),
      'STEM_FIXED_QAT_CLOSURE_PAYMENT_CURRENCY_FIELD_CHANGED');
      facts[stage] = { orgId: environment.orgId, requests, active: 0, paymentCurrencyFieldPresent: false };

      if (stage === 'qat') {
        const report = sf(['project', 'deploy', 'report', '--job-id', original.qatJobId], true);
        facts[stage].validation = assertStemFixedQatTerminalReport(report, completedBy);
      } else {
        const settings = sf(['data', 'query', '--query', 'SELECT SetupOwnerId, ' + settingsFields.join(', ')
          + " FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId = '" + environment.orgId + "' LIMIT 2"]);
        const row = settings.records?.[0];
        check(settings.done === true && settings.totalSize === 1 && settings.records.length === 1 && row.SetupOwnerId === environment.orgId
          && settingsFields.every((field, index) => row[field] === expectedSettings[index]),
        'STEM_FIXED_QAT_CLOSURE_PRODUCTION_FX_FLAGS_CHANGED');
        facts[stage].orgFx = Object.fromEntries(settingsFields.map(field => [field, row[field]]));
      }
    }
    return facts;
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function verifyVercel(manifest, staged, env) {
  const provider = vercelProvider({ manifest, env });
  const configuration = await provider.nativeConfiguration();
  const [live, retained] = await Promise.all([provider.currentProduction(), provider.rawDeployment(staged.id)]);
  check(live.id === original.liveDeploymentId && live.sha === original.liveSha
    && digest(configuration) === manifest.previous.configurationDigest
    && retained.id === staged.id && retained.projectId === targets().projectId && retained.ownerId === targets().teamId
    && retained.target === 'production' && retained.readyState === 'READY' && retained.aliasAssigned === false
    && 'https://' + retained.url === staged.url && retained.meta?.githubCommitSha === original.candidate
    && retained.meta?.fcosRapidManifestHash === original.manifestHash
    && retained.meta?.fcosRapidBuildId === staged.buildId
    && retained.meta?.fcosRapidArtifactDigest === original.stagedArtifactDigest
    && retained.meta?.fcosRapidOperationId === staged.operationId, 'STEM_FIXED_QAT_CLOSURE_VERCEL_STATE_CHANGED');
  return { live: live.id, sha: live.sha, staged: retained.id, configurationDigest: digest(configuration) };
}

async function main(env) {
  const { github, run, handover: record } = await verifyExecution(env);
  const { prior, staged, intentAt, goLive, journal, receipt } = await readStoppedStemFixedQat(github);
  if (receipt) {
    await assertNativeStemFixedQatClosure(github, receipt);
    return { receiptId: receipt.id, journalWrites: 0, providerWrites: 0 };
  }
  const handover = assertPermanentHandover(record, prior, original.ownerId);
  const saved = await withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    const permanentHandover = await verifyNativeHandoverDatabase(db, handover);
    check(permanentHandover.databaseReceiptId === original.databaseReceiptId, 'STEM_FIXED_QAT_CLOSURE_HANDOVER_CHANGED');
    const schemaDigest = (await db.query(SCHEMA_FINGERPRINT_SQL)).rows[0]?.digest;
    check(schemaDigest === prior.previous.schemaDigest, 'STEM_FIXED_QAT_CLOSURE_SCHEMA_CHANGED');
    const salesforce = verifySalesforce({ env, intentAt, completedBy: goLive.completed_at });
    const vercel = await verifyVercel(prior, staged, env);

    // Reject an intervening protected-main or approval change before the sole write.
    const current = await verifyExecution(env);
    check(current.run.id === run.id && digest(current.handover) === digest(record), 'STEM_FIXED_QAT_CLOSURE_EXECUTION_CHANGED');
    return appendStemFixedQatClosure({ journal, goLiveCompletedAt: goLive.completed_at,
      evidence: {
        closureRunId: run.id, closureController: run.head_sha, reportDigest: salesforce.qat.validation.reportDigest,
        evidenceDigest: digest({ salesforce, vercel, schemaDigest, permanentHandover,
          runId: run.id, originalRunId: original.runId, originalHead: original.head, originalManifest: original.manifestHash }),
      } });
  });
  return { receiptId: saved.id, journalWrites: 1, providerWrites: 0 };
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  main(process.env).then(result => console.log(JSON.stringify(result))).catch(error => {
    console.error(/^[A-Z0-9_]+$/u.test(error.message) ? error.message : 'STEM_FIXED_QAT_CLOSURE_VERIFICATION_FAILED');
    process.exitCode = 1;
  });
}
