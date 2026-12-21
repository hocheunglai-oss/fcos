#!/usr/bin/env node
import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { promisify } from 'node:util';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { targets } from './lib/rapid-release/contract.mjs';
import { NOM_B_REPAIRED_SCHEMA } from './lib/rapid-release/outlook-nom-b-schema-sandbox-plan.mjs';
import { nomBQatContinuation as pin, verifyNomBQatContinuationJournal, verifyNomBQatDiagnostic } from
  './lib/rapid-release/outlook-nom-b-qat-continuation-evidence.mjs';

const [manifestPath, ...extra] = process.argv.slice(2);
if (!manifestPath || extra.length) throw new Error('Pass the exact saved QAT diagnostic package.xml.');
const exec = promisify(execFile);
const opts = { encoding: 'utf8', timeout: 30000, maxBuffer: 16 * 1024 * 1024 };
const instructions = {
  bridgeSource: NOM_B_REPAIRED_SCHEMA.reviewRefCandidateSha,
  candidateSource: pin.correctedSource,
  invoiceBodyPath: 'force-app/main/default/classes/InvoiceControllerTest.cls',
};
const gh = async (path, paginate = false) => {
  const env = { ...process.env };
  delete env.GH_TOKEN;
  delete env.GITHUB_TOKEN;
  const { stdout } = await exec('gh', ['api', ...(paginate ? ['--paginate', '--slurp'] : []), path], { ...opts, env });
  const value = JSON.parse(stdout);
  return paginate ? value.flat() : value;
};
const sf = async args => JSON.parse((await exec('sf', [...args, '--json'], opts)).stdout).result;
const check = (condition, code) => { if (!condition) throw new Error(code); };
const repo = '/repos/' + targets().repository;
const mirrorRepo = '/repos/ivanyk20/fcbhk';
const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

async function identity(key) {
  const pin = fcosSalesforceEnvironment(key);
  const user = await sf(['org', 'display', '--target-org', pin.alias]);
  check(user.id === pin.orgId && user.username === pin.username && user.instanceUrl === pin.instanceUrl, 'NOM_B_SALESFORCE_ORG_MISMATCH');
  const result = await sf(['data', 'query', '--target-org', pin.alias, '--query', 'SELECT Id, IsSandbox FROM Organization LIMIT 1']);
  check(result.records.length === 1 && result.records[0].Id === pin.orgId && result.records[0].IsSandbox === true,
    'NOM_B_SALESFORCE_NOT_SANDBOX');
  return pin;
}
const report = (environment, job) => sf(['project', 'deploy', 'report', '--target-org', environment.alias, '--job-id', job]);

try {
  const actor = await gh('/user');
  check(actor.login === targets().account, 'NOM_B_GITHUB_IDENTITY_MISMATCH');
  const [primary, shared, live, filing] = await Promise.all([gh(repo), gh(mirrorRepo),
    fetch('https://fcos.fcuno.com/api/release-identity', { redirect: 'error', signal: AbortSignal.timeout(12000) }),
    fetch('https://fcos.fcuno.com/api/outlook/nomination-filing', { redirect: 'error', signal: AbortSignal.timeout(12000) })]);
  check(primary.id === 1278654816 && shared.id === 1318388488, 'NOM_B_REPOSITORY_ID_MISMATCH');
  check(live.ok && (await live.json()).commit === '927fc90ac98de7df25735d221336a4a113715c61'
    && filing.status === 503 && (await filing.json()).code === 'NOMINATION_FILING_NOT_ACTIVATED', 'NOM_B_PRODUCTION_BASELINE_CHANGED');
  const [devee, qat, bot, run, mirror, records, manifestBytes, invoiceResult, changes] = await Promise.all([
    identity('devee'), identity('qat'), gh('/users/github-actions%5Bbot%5D'), gh(repo + '/actions/runs/' + pin.originalRun),
    gh(mirrorRepo + '/pulls/9'), gh(repo + '/deployments?environment=fcos-release-journal-v1&sha=' + instructions.bridgeSource + '&per_page=100', true),
    readFile(manifestPath), exec('git', ['show', instructions.candidateSource + ':' + instructions.invoiceBodyPath], { ...opts, encoding: 'buffer' }),
    exec('git', ['diff', '--name-only', instructions.bridgeSource, instructions.candidateSource, '--', 'force-app/main/default'], opts),
  ]);
  check(changes.stdout.trim() === instructions.invoiceBodyPath, 'NOM_B_INVOICE_SUPPLEMENT_SCOPE_CHANGED');
  const [deveeBootstrap, deveeValidation, deveeDeployment, qatBootstrap, diagnostic, users] = await Promise.all([
    report(devee, pin.deveeBootstrap), report(devee, pin.deveeValidation), report(devee, pin.deveeDeployment), report(qat, pin.qatBootstrap),
    report(qat, pin.qatDiagnostic), sf(['data', 'query', '--target-org', qat.alias, '--query', `SELECT Id FROM User WHERE Username = '${qat.username}' LIMIT 2`]),
  ]);
  check(users.records.length === 1 && bot.login === 'github-actions[bot]', 'NOM_B_QAT_ACTOR_CHANGED');
  const previous = verifyNomBQatContinuationJournal({ records, githubActionsActorId: bot.id, run, mirror,
    reports: { deveeBootstrap, deveeValidation, deveeDeployment, qatBootstrap } });
  const fullQat = verifyNomBQatDiagnostic({ report: diagnostic, manifestSha256: sha256(manifestBytes), invoiceBodySha256: sha256(invoiceResult.stdout),
    identity: qat, authorId: users.records[0].Id });
  console.log(JSON.stringify({ state: 'verified_prerequisite_evidence', ...previous, fullQat,
    pilotStagingAdmitted: false, productionFilingDisabled: true, observedAt: new Date().toISOString() }, null, 2));
} catch (error) {
  const safe = /^[A-Z][A-Z0-9_]+$/u.test(error.message) ? error.message : 'NOM_B_EVIDENCE_READ_FAILED';
  console.error(safe);
  process.exitCode = 1;
}
