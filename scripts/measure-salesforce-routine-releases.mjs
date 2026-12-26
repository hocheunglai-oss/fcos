#!/usr/bin/env node
// Read-only native timing report. Inputs are explicit cohort identities, never dispatches.
import { stagePackage } from './lib/rapid-release/buyer-invoice-assignment.mjs';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { providerRuntime } from './fcos-connections.mjs';
import { digest, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { salesforceMetadataDecision, salesforceMetadataWorkflow } from './lib/rapid-release/salesforce-metadata-release-owner.mjs';
import { verifySalesforceMetadataReleasePlan } from './lib/rapid-release/salesforce-metadata-release-plan.mjs';

const fail = code => { throw Error(code); };
const check = (condition, code) => { if (!condition) fail(code); };
const repo = `/repos/${targets().repository}`;
const positive = x => Number.isSafeInteger(x) && x > 0;
const elapsed = (a, b) => {
  const start = Date.parse(a), end = Date.parse(b);
  return Number.isFinite(start) && Number.isFinite(end) && end >= start ? (end - start) / 1000 : null;
};
const median = values => {
  const n = [...values].sort((a, b) => a - b), i = Math.floor(n.length / 2);
  return n.length ? (n.length % 2 ? n[i] : (n[i - 1] + n[i]) / 2) : null;
};
export function timingClient() {
  const github = providerRuntime('github');
  const env = { ...github.env, GH_PROMPT_DISABLED: '1', GODEBUG: 'netdns=go' };
  for (const key of ['GH_TOKEN', 'GITHUB_TOKEN', 'GH_ENTERPRISE_TOKEN', 'GITHUB_ENTERPRISE_TOKEN']) delete env[key];
  const api = args => JSON.parse(execFileSync(github.command, ['api', ...args], { env, encoding: 'utf8', timeout: 30000, maxBuffer: 20 << 20, stdio: ['ignore', 'pipe', 'ignore'] }));
  const gh = { read: path => api([path]), pages: path => api(['--paginate', '--slurp', path]).flat() };
  const user = gh.read('/user'), repository = gh.read(repo);
  check(user.login === targets().account && user.id === 265701760 && repository.id === 1278654816
    && repository.full_name === targets().repository && repository.owner?.id === user.id && !repository.archived,
  'GITHUB_IDENTITY_MISMATCH');
  return gh;
}
function runCheck(run, id, title) {
  check(run.id === id && run.repository?.id === 1278654816 && run.repository?.full_name === targets().repository
    && run.run_attempt === 1 && run.event === 'workflow_dispatch' && run.head_branch === 'main'
    && nativeWorkflowPath(run) === salesforceMetadataWorkflow && run.display_title === title
    && run.actor?.id === 265701760 && run.triggering_actor?.id === 265701760, 'RUN_IDENTITY_MISMATCH');
}
function jobTime(jobs, name) {
  const matches = jobs.filter(job => job.name === name);
  check(matches.length <= 1, 'JOB_AMBIGUOUS');
  const job = matches[0];
  return job ? { status: job.status, conclusion: job.conclusion, startedAt: job.started_at, completedAt: job.completed_at,
    seconds: elapsed(job.started_at, job.completed_at), steps: job.steps?.map(step => ({ name: step.name, conclusion: step.conclusion,
      seconds: elapsed(step.started_at, step.completed_at) })) ?? [] } : null;
}
export function reportCohorts(cohorts, gh) {
  check(Array.isArray(cohorts) && cohorts.length <= 3 && cohorts.length > 0, 'ONE_TO_THREE_COHORTS_REQUIRED');
  const seen = new Set(), runsSeen = new Set(), results = [];
  for (const item of cohorts) {
    const { manifest, sandboxRunId, productionRunIds, sandboxReceiptId, manifestReadyAt } = item;
    check(manifest && positive(sandboxRunId) && positive(sandboxReceiptId) && Array.isArray(productionRunIds)
      && productionRunIds.length > 0 && productionRunIds.length <= 2 && productionRunIds.every(positive), 'COHORT_INPUT_INVALID');
    const hash = digest(manifest);
    check(!seen.has(hash) && !seen.has(manifest.releaseId), 'DUPLICATE_COHORT');
    seen.add(hash); seen.add(manifest.releaseId);
    for (const id of [sandboxRunId, ...productionRunIds]) { check(!runsSeen.has(id), 'DUPLICATE_RUN'); runsSeen.add(id); }
    const scope = verifySalesforceMetadataReleasePlan({ manifest, manifestHash: hash, activeController: manifest.controllerSha, candidateSha: manifest.candidateSha });
    check(!manifest.adoptedSandbox && !manifest.sandboxPreflightOnly && !manifest.nomBSchemaSandbox && !manifest.nomBQatContinuation && !manifest.nomBProduction,
      'NON_ROUTINE_COHORT');
    const chain = new DeploymentJournal({ github: { ...gh, candidateSha: manifest.candidateSha }, releaseId: manifest.releaseId,
      manifestHash: hash, actorIds: [41898282] });
    results.push({ scope, hash, chain, sandboxRunId, productionRunIds, sandboxReceiptId, manifestReadyAt });
  }
  return Promise.all(results.map(async c => {
    const chain = await c.chain.read();
    const sandbox = chain.find(row => row.id === c.sandboxReceiptId);
    check(sandbox?.sha === c.scope.candidateSha && sandbox.payload.event === 'release.waiting'
      && sandbox.payload.data?.state === 'salesforce_metadata_awaiting_production'
      && sandbox.payload.data.runId === c.sandboxRunId && sandbox.payload.data.fingerprint === c.scope.reviewedFingerprint
      && sandbox.payload.data.controllerSha === c.scope.controllerSha
      && sandbox.payload.data.devee?.packageSha256 === stagePackage(c.scope, 'devee')
      && sandbox.payload.data.qat?.packageSha256 === stagePackage(c.scope, 'qat'), 'SANDBOX_RECEIPT_MISMATCH');
    const complete = chain.filter(row => row.payload.event === 'release.complete' && row.payload.data?.state === 'salesforce_metadata_live');
    check(complete.length <= 1, 'COMPLETION_AMBIGUOUS');
    if (complete.length) check(complete[0].sha === c.scope.candidateSha && complete[0].payload.data.sandboxReceiptId === c.sandboxReceiptId
      && c.productionRunIds.includes(complete[0].payload.data.runId) && complete[0].payload.data.fingerprint === c.scope.reviewedFingerprint
      && !pendingOperations(chain).length, 'COMPLETION_RECEIPT_MISMATCH');
    const runs = [c.sandboxRunId, ...c.productionRunIds].map((id, index) => {
      const phase = index ? 'production' : 'sandbox';
      const decision = salesforceMetadataDecision({ phase, manifestHash: c.hash, sandboxReceiptId: index ? c.sandboxReceiptId : null });
      const run = gh.read(`${repo}/actions/runs/${id}`); runCheck(run, id, decision.title);
      const jobs = gh.pages(`${repo}/actions/runs/${id}/attempts/1/jobs?per_page=100`).flatMap(page => page.jobs ?? []);
      check(jobs.every(job => job.run_id === id && job.run_attempt === 1), 'JOB_RUN_MISMATCH');
      const reviews = gh.read(`${repo}/actions/runs/${id}/approvals`);
      return { id, phase, createdAt: run.created_at, status: run.status, conclusion: run.conclusion,
        initialRunnerQueueSeconds: elapsed(run.created_at, jobs.find(job => job.name === 'preflight')?.started_at),
        preflight: jobTime(jobs, 'preflight'), evidence: jobTime(jobs, 'sandbox-evidence'), apply: jobTime(jobs, index ? 'production' : 'sandbox'),
        reviewCount: reviews.length, reviews: reviews.map(review => ({ state: review.state, submittedAt: review.submitted_at ?? null })) };
    });
    check(runs[0].status === 'completed' && runs[0].conclusion === 'success' && runs[0].reviewCount === 0, 'SANDBOX_RUN_NOT_SUCCESSFUL');
    if (complete.length) check(runs.some(run => run.id === complete[0].payload.data.runId && run.status === 'completed' && run.conclusion === 'success'), 'COMPLETION_RUN_NOT_SUCCESSFUL');
    const start = c.manifestReadyAt ?? null, installedAt = complete[0]?.created_at ?? null;
    const successful = runs.find(run => run.id === complete[0]?.payload.data.runId);
    const gateToApplySeconds = elapsed(successful?.evidence?.completedAt, successful?.apply?.startedAt);
    const approval = successful?.reviews.filter(review => review.state === 'approved');
    const approvalWaitSeconds = approval?.length === 1 ? elapsed(successful.evidence?.completedAt, approval[0].submittedAt) : null;
    const observedNativeSeconds = id => {
      if (!id) return null;
      const rows = chain.filter(row => row.payload.event === 'salesforce.checkpoint'
        && row.payload.data.stage === 'production' && row.payload.data.job?.id === id
        && row.payload.data.outcome === 'resolved');
      return rows.length === 1 ? elapsed(rows[0].payload.data.job.submittedAt, rows[0].created_at) : null;
    };
    return { releaseId: c.scope.releaseId, manifestHash: c.hash, sandboxReceiptId: c.sandboxReceiptId,
      completionReceiptId: complete[0]?.id ?? null, installedJournalAt: installedAt,
      manifestReadyAt: start, manifestReadyAtSource: start ? 'caller supplied; not independently verified' : 'unknown',
      elapsedToInstalledSeconds: elapsed(start, installedAt), gateToApplySeconds, approvalWaitSeconds,
      productionValidationThroughJournalSeconds: observedNativeSeconds(complete[0]?.payload.data.production?.validationJob),
      productionQuickDeployThroughJournalSeconds: observedNativeSeconds(complete[0]?.payload.data.production?.deploymentJob), runs };
  }));
}
export async function timingReport(cohorts, gh) {
  const reports = await reportCohorts(cohorts, gh);
  const starts = reports.map(report => Date.parse(report.runs[0].createdAt));
  check(starts.every(Number.isFinite) && starts.every((time, i) => i === 0 || time > starts[i - 1]), 'COHORT_ORDER_INVALID');
  const applySeconds = reports.filter(report => report.completionReceiptId).map(report => {
    const run = report.runs.find(r => r.phase === 'production' && r.conclusion === 'success');
    return run?.apply?.steps.find(step => step.name === 'Apply the exact approved Production metadata' && step.conclusion === 'success')?.seconds;
  }).filter(Number.isFinite);
  return { schema: 'fcos-routine-salesforce-timing/v1', cohorts: reports,
    completedCount: reports.filter(report => report.completionReceiptId).length, measuredApplyCount: applySeconds.length,
    medianProductionApplyStepSeconds: median(applySeconds), historicalApplySeconds: [219, 254],
    limitations: 'Only explicitly supplied attempts are shown; completeness and successor linkage are not attested. Caller-supplied start is unverified. Null means unknown. No writes or approvals performed.' };
}
async function main() {
  check(process.argv.length === 3, 'USAGE: node scripts/measure-salesforce-routine-releases.mjs cohorts.json');
  const cohorts = JSON.parse(readFileSync(process.argv[2], 'utf8'));
  console.log(JSON.stringify(await timingReport(cohorts, timingClient()), null, 2));
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main().catch(error => { console.error(error.message); process.exitCode = 1; });
