import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { digest, requireCondition as check } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { inspectProformaPdfDeveeJobs, original } from './lib/rapid-release/proforma-pdf-devee-jobs.mjs';
import { prepareProformaDateDevee } from './lib/rapid-release/proforma-date-devee-operations.mjs';
import { withProformaDateDeveeOwner, verifyProformaDateDeveeGithub } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { candidateSha, liveSha, planFingerprint, prepareProformaDateSource, verifyProformaDateBundle } from './lib/rapid-release/proforma-date-devee-source.mjs';

const releaseId = 'salesforce-buyer-proforma-date-devee';
const ownerId = 265701760;
const botId = 41898282;
const createJournal = github => new DeploymentJournal({
  github, releaseId, manifestHash: planFingerprint, actorIds: [botId], otherReleaseActorIds: [botId, ownerId],
});

async function readJournal(journal) {
  await journal.assertNoUnresolvedOtherRelease();
  const chain = await journal.read();
  check(chain.every(({ payload: { event, data } }) => event === 'release.prepared'
    || event === 'release.waiting'
    || event === 'salesforce.checkpoint' && data.fingerprint === planFingerprint && data.stage === 'devee'
      && ['validation', 'deployment'].includes(data.operation)), 'PROFORMA_DATE_JOURNAL_SCOPE_CHANGED');
  return chain;
}

function query(cwd, auth, alias, soql) {
  const reply = JSON.parse(execFileSync('sf', ['data', 'query', '--use-tooling-api', '--target-org', alias, '--query', soql, '--json'], {
    cwd, env: auth, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000, maxBuffer: 6 * 1024 * 1024,
  }));
  const result = reply.result;
  check(reply.status === 0 && result?.done === true && result.totalSize === result.records?.length,
    'PROFORMA_DATE_NATIVE_READ_REQUIRED');
  return result.records;
}

async function run(env, cwd) {
  return withProformaDateDeveeOwner({ env, cwd, execute: async ({ github, runId, revision, handoverId, assertOwner }) => {
    const journal = createJournal(github);
    const chain = await readJournal(journal);
    check(!chain.some(row => row.payload.event === 'release.waiting'), 'PROFORMA_DATE_DEVEE_ALREADY_VERIFIED');
    const ownerDigest = await assertOwner();
    const binding = { candidate: candidateSha, baseline: liveSha, fingerprint: planFingerprint, revision, handoverId };
    const prepared = chain.filter(row => row.payload.event === 'release.prepared');
    check(prepared.length <= 1 && (prepared.length === 1
      ? Object.entries(binding).every(([key, value]) => prepared[0].payload.data[key] === value)
      : chain.length === 0), 'PROFORMA_DATE_OWNERSHIP_CHANGED');
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-proforma-date-devee-'));
    try {
      const source = prepareProformaDateSource({ cwd, directory });
      const auth = authenticateHostedSalesforce({
        directory, cwd: source.cwd, env: { ...env, HOME: directory }, onlyDeveeForPreparation: true, requireMirrorCredential: false,
      });
      const environment = fcosSalesforceEnvironment('devee');
      const provider = cliSalesforceProvider({ cwd: source.cwd, commandEnvironment: auth });
      provider.verifyIdentity(environment);
      const jobs = inspectProformaPdfDeveeJobs({
        validationReport: provider.report(environment, original.validationId),
        deploymentReport: provider.report(environment, original.deploymentId),
      });
      const active = () => query(source.cwd, auth, environment.alias,
        "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 10");
      const readBundle = phase => verifyProformaDateBundle(query(source.cwd, auth, environment.alias,
        "SELECT FilePath,Source FROM LightningComponentResource WHERE LightningComponentBundle.DeveloperName='fcbInvoiceForm'"), phase === 'before' ? 'pre' : 'post');
      const saved = await journal.readSalesforceCheckpoints(planFingerprint);
      // An owned running job may be read back. An unrelated job fences this preparation.
      check(active().every(row => saved.some(record => record.job?.id === row.Id)), 'PROFORMA_DATE_OTHER_DEVEE_DEPLOYMENT_ACTIVE');
      if (!prepared.length) {
        const preimageDigest = readBundle('before');
        await journal.append('release.prepared', { ...binding, runId, ownerDigest, preimageDigest,
          historicPdfValidation: jobs.validation.jobId, historicPdfDeployment: jobs.deployment.jobId,
          historicalJobEvidenceDigest: digest(jobs) }, { expectedPreviousHash: null });
      }
      const completed = await prepareProformaDateDevee({
        journal, environment, plan: source.plan, fingerprint: planFingerprint, provider, readBundle,
        assertOwner: async () => {
          const result = await assertOwner();
          check(active().length === 0, 'PROFORMA_DATE_DEVEE_DEPLOYMENT_ACTIVE');
          return result;
        },
      });
      check(!pendingOperations(await readJournal(journal)).length, 'PROFORMA_DATE_UNRESOLVED_PROVIDER_OPERATION');
      await assertOwner();
      const receipt = await journal.append('release.waiting', {
        ...binding, runId, ...completed, state: 'awaiting_desktop_acceptance',
      });
      return { scope: 'devee', receiptId: receipt.id, ...completed };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } });
}

async function main() {
  const [option, ...extra] = process.argv.slice(2);
  check(!extra.length && (option === undefined || option === '--journal-preflight'), 'PROFORMA_DATE_INVALID_COMMAND');
  if (!option) return run(process.env, process.cwd());
  const actions = process.env.GITHUB_ACTIONS === 'true';
  const token = actions ? process.env.GITHUB_TOKEN : execFileSync('gh', ['auth', 'token'], {
    encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 15_000,
  }).trim();
  const github = githubClient({ token, actions, candidateSha: liveSha });
  await verifyProformaDateDeveeGithub(github, { actions });
  const records = await readJournal(createJournal(github));
  check(!records.some(row => row.payload.event === 'release.waiting'), 'PROFORMA_DATE_DEVEE_ALREADY_VERIFIED');
  check(pendingOperations(records).every(record => record.data.job?.id), 'PROFORMA_DATE_ORIGINAL_OPERATION_UNKNOWN');
  return { scope: 'devee-preflight', recordCount: records.length, journalDigest: digest(records.map(row => row.payload.recordHash)) };
}

main().then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(error.code || 'PROFORMA_DATE_DEVEE_PREPARATION_REFUSED');
  process.exitCode = 1;
});
