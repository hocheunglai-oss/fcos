import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { FCOS_CONNECTION_POLICY, fcosConnectionIdentifier, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { assertReviewedInputsUnchanged, cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { reviewedCheckpointInventory, verifyReviewedOrgInventory } from './lib/salesforce-reviewed-release.mjs';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { exactBundleReport } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { assertMayshenOriginalRun, mayshenOriginal as original } from './lib/rapid-release/mayshen-original-journal.mjs';
import { verifyProformaDateDeveeGithub } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { salesforceMetadataWorkflow } from './lib/rapid-release/salesforce-metadata-release-owner.mjs';
import { loadRoutineSalesforceMetadataCandidate, verifySalesforceMetadataReleasePlan } from './lib/rapid-release/salesforce-metadata-release-plan.mjs';
import { normalizeRoutineSalesforceReport } from './lib/rapid-release/salesforce-native-report-proof.mjs';

const repo = '/repos/' + targets().repository;
const repositoryId = 1278654816;
const ownerId = 265701760;
const botId = 41898282;
const handoverId = 8471466324;
const databaseReceiptId = 210;
const mainRef = 'refs/heads/main';
const workflow = '.github/workflows/fcos-mayshen-devee-readback-closure.yml';
const title = 'Close FCOS Mayshen DEVEE deployment ' + original.deploymentJob;
const gateName = 'fcos-salesforce-sandbox-release';
const proofInventoryHash = '391698776c8bf3fa65f47ec440800982c9f8ae939d1d14fb1178d968caf8b968';
const journalEnvironment = 'fcos-release-journal-v1';
const fingerprint = '7a7ce5ac93c4db33f9adc51f732053acd67b7bb7cf652b269e08c6864dc7cb49';
const component = 'PermissionSet:Fcos_Trading_FX_Access';
const policy = FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce');
const devee = fcosSalesforceEnvironment('devee');
const owner = actor => actor?.id === ownerId && actor.login === targets().account;
const positiveId = id => Number.isSafeInteger(id) && id > 0;

const manifest = Object.freeze({
  kind: 'fcos-salesforce-metadata-release/v1',
  releaseId: original.releaseId,
  candidateSha: original.candidateSha,
  controllerSha: original.controllerSha,
  liveAppSha: 'aa715cdab5fedd6d9db501d2b0f00b8ca9dca393',
  priorMirror: { pullRequest: 9, commit: 'c886217e4a0a293121c40ed62c2ccdd035720d60',
    ownedSourceSha256: '15ac2cfa81e4e4a60dd001125bab4488ab9b4d3005beb2a3843d41fd58893dca' },
  manifestPath: 'manifest/mayshen-supplier-bid-save.xml',
  reviewPath: 'manifest/mayshen-supplier-bid-save-review.json',
  reviewedFingerprint: fingerprint,
  ownedSourceSha256: 'd4a92ec68ac7bbe5d6568bec244848594938640a036478dcac8288cd21e322bf',
  convertedPackageSha256: 'dd0abd06e33e5ffd7b06a21b65c5794bff622cf9a9b0fc1a39eaa45b32e41e48',
});

export function verifyMayshenClosureNativeRun({ run, jobs, branch, gate, reviews, contents, revision, commitBlob, runId }) {
  check(run?.id === runId && run.repository?.id === repositoryId && run.repository.full_name === targets().repository
    && run.head_sha === revision && run.head_branch === 'main' && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'in_progress' && run.conclusion == null && run.display_title === title
    && nativeWorkflowPath(run) === workflow && owner(run.actor) && owner(run.triggering_actor),
  'MAYSHEN_DEVEE_CLOSURE_NATIVE_RUN_CHANGED');
  const job = jobs?.jobs?.[0];
  check(jobs?.total_count === 1 && jobs.jobs?.length === 1 && job?.name === 'close-devee' && job.run_id === runId
    && job.run_attempt === 1 && job.status === 'in_progress' && job.conclusion == null,
  'MAYSHEN_DEVEE_CLOSURE_NATIVE_JOB_CHANGED');
  check(branch?.protected === true && branch.commit?.sha === revision && isSha(commitBlob)
    && contents?.type === 'file' && contents.path === workflow && contents.sha === commitBlob,
  'MAYSHEN_DEVEE_CLOSURE_PROTECTED_SOURCE_CHANGED');
  check(gate?.name === gateName && positiveId(gate.id) && gate.id !== 23178773471 && gate.can_admins_bypass === false
    && gate.deployment_branch_policy?.protected_branches === true
    && !gate.protection_rules?.some(rule => rule.type === 'required_reviewers') && reviews?.length === 0,
  'MAYSHEN_DEVEE_CLOSURE_SANDBOX_GATE_CHANGED');
}

async function verifyCandidateAndLive(github) {
  const ref = 'refs/heads/codex/fcos-salesforce-review/' + original.candidateSha;
  const [candidate, live] = await Promise.all([
    github.read(repo + '/git/ref/' + ref.slice('refs/'.length)),
    fetch(targets().origin + '/app-version.json', { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12_000) }),
  ]);
  check(candidate.ref === ref && candidate.object?.type === 'commit' && candidate.object.sha === original.candidateSha,
    'MAYSHEN_DEVEE_CLOSURE_REVIEW_REF_CHANGED');
  check(live.ok && (await live.json()).commit === manifest.liveAppSha, 'MAYSHEN_DEVEE_CLOSURE_LIVE_BASELINE_CHANGED');
}

export function verifyMayshenClosureTail(chain) {
  const pending = chain[5];
  const receipt = chain[6];
  check((chain.length === 6 || chain.length === 7) && pending?.id === original.pendingId
    && chain.every(row => row.creator?.id === botId && row.creator.login === 'github-actions[bot]'
      && row.ref === original.candidateSha && row.sha === original.candidateSha
      && row.environment === journalEnvironment && row.task === 'fcos-release-journal'),
  'MAYSHEN_DEVEE_CLOSURE_JOURNAL_CHANGED');
  const outstanding = pendingOperations(chain);
  if (receipt) {
    const { outcome, evidenceDigest, ...data } = receipt.payload.data;
    const { outcome: _outcome, evidenceDigest: _evidenceDigest, ...intent } = pending.payload.data;
    check(receipt.payload.event === 'salesforce.checkpoint' && receipt.payload.previousHash === pending.payload.recordHash
      && outstanding.length === 0 && outcome === 'resolved' && isDigest(evidenceDigest)
      && digest(data) === digest(intent), 'MAYSHEN_DEVEE_CLOSURE_RECEIPT_CHANGED');
  } else {
    check(outstanding.length === 1 && digest(outstanding[0].data) === digest(pending.payload.data),
      'MAYSHEN_DEVEE_CLOSURE_PENDING_OPERATION_CHANGED');
  }
  return { pending, receipt, validation: chain[3] };
}

async function readOriginal({ github, journal, scope }) {
  const chain = await journal.read();
  await assertMayshenOriginalRun({ github, scope, chain, workflow: salesforceMetadataWorkflow });
  return verifyMayshenClosureTail(chain);
}

function assertCandidateUnchanged({ candidate, plan }) {
  check(git(candidate, ['rev-parse', 'HEAD']) === original.candidateSha, 'MAYSHEN_DEVEE_CLOSURE_CANDIDATE_CHANGED');
  assertReviewedInputsUnchanged(plan, { cwd: candidate, policy });
}

function assertDeveeQuiet(cwd, commandEnvironment) {
  const raw = execFileSync('sf', ['data', 'query', '--target-org', devee.alias, '--use-tooling-api', '--query',
    "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2", '--json'],
  { cwd, env: commandEnvironment, encoding: 'utf8', maxBuffer: 1 << 20, timeout: 20_000, stdio: ['ignore', 'pipe', 'pipe'] });
  const result = JSON.parse(raw);
  check(result.status === 0 && result.result?.done === true && result.result.totalSize === 0
    && Array.isArray(result.result.records) && result.result.records.length === 0,
  'MAYSHEN_DEVEE_CLOSURE_OTHER_DEPLOYMENT_ACTIVE');
}

export async function readMayshenClosureNativeProof({ provider, plan, validation, pending }) {
  await provider.verifyIdentity(devee);
  const validationCheckpoint = validation.payload.data;
  const checked = normalizeRoutineSalesforceReport(await provider.report(devee, original.validationJob));
  const applied = normalizeRoutineSalesforceReport(await provider.report(devee, original.deploymentJob));
  const validationProof = exactBundleReport(checked, devee, validationCheckpoint.job, plan.binding.testPlan, [component]);
  const validationRecord = { status: 'Succeeded', jobId: original.validationJob, validationJobId: null,
    submittedAt: validationCheckpoint.job.submittedAt, packageSha256: manifest.convertedPackageSha256,
    reportDigest: validationProof.reportSha256 };
  check(digest(validationRecord) === validationCheckpoint.evidenceDigest, 'MAYSHEN_DEVEE_CLOSURE_VALIDATION_REPORT_CHANGED');
  const deploymentProof = exactBundleReport(applied, devee, pending.payload.data.job, plan.binding.testPlan, [component], {
    id: original.validationJob, report: checked,
  });
  const expected = reviewedCheckpointInventory(plan, { deployment: { status: 'Succeeded' } }, 'devee');
  check(expected.inventoryHash === proofInventoryHash && expected.nativeExport === true,
    'MAYSHEN_DEVEE_CLOSURE_REVIEWED_INVENTORY_CHANGED');
  const inventory = await verifyReviewedOrgInventory({ provider, environment: devee, plan, expected });
  return { reportDigest: deploymentProof.reportSha256, inventoryDigest: inventory.inventoryHash,
    inventoryEvidenceDigest: inventory.evidenceSha256 };
}

export async function appendMayshenClosure({ journal, readOriginalState, proof, assertWriteOwner }) {
  const { pending, receipt } = await readOriginalState();
  const { job } = pending.payload.data;
  const record = { status: 'Succeeded', jobId: job.id, validationJobId: job.validationId, submittedAt: job.submittedAt,
    reportDigest: proof.reportDigest };
  const data = { ...pending.payload.data, outcome: 'resolved', evidenceDigest: digest(record) };
  if (receipt) {
    check(digest(receipt.payload.data) === digest(data), 'MAYSHEN_DEVEE_CLOSURE_RECEIPT_CHANGED');
    return receipt;
  }
  await assertWriteOwner();
  try { await journal.append('salesforce.checkpoint', data, { expectedPreviousHash: pending.payload.recordHash }); }
  catch { /* Read back the original append after a lost acknowledgement. */ }
  const readback = (await readOriginalState()).receipt;
  check(readback && digest(readback.payload.data) === digest(data), 'MAYSHEN_DEVEE_CLOSURE_APPEND_UNCERTAIN');
  return readback;
}

async function main(env, cwd) {
  const revision = env.GITHUB_SHA;
  const runId = Number(env.GITHUB_RUN_ID);
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_REPOSITORY_ID === String(repositoryId)
    && env.GITHUB_REF === mainRef && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_WORKFLOW_REF === targets().repository + '/' + workflow + '@' + mainRef
    && isSha(revision) && env.GITHUB_WORKFLOW_SHA === revision && positiveId(runId) && env.GITHUB_RUN_ID === String(runId)
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(handoverId)
    && git(cwd, ['rev-parse', 'HEAD']) === revision && !git(cwd, ['status', '--porcelain', '--untracked-files=no']),
  'MAYSHEN_DEVEE_CLOSURE_PROTECTED_RUN_REQUIRED');
  check(URL.parse(env.FCOS_RAPID_DATABASE_URL || '')?.username === fcosConnectionIdentifier('supabase', 'Database release read-only user')
    && env.FCOS_RAPID_DATABASE_CA && !env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN
    && !Object.keys(env).some(key => /^FCOS_RAPID_SALESFORCE_(?:PRODUCTION_|QAT_|MIRROR_)/u.test(key)),
  'MAYSHEN_DEVEE_CLOSURE_CREDENTIAL_SCOPE_CHANGED');

  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: original.candidateSha, actions: true,
    fetchImpl: (url, options) => fetch(url, { ...options, cache: 'no-store' }) });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const scope = verifySalesforceMetadataReleasePlan({ manifest, manifestHash: original.manifestHash,
    activeController: original.controllerSha, candidateSha: original.candidateSha });
  const candidate = join(cwd, 'candidate');
  const plan = loadRoutineSalesforceMetadataCandidate({ cwd: candidate, binding: scope });
  check(plan.manifest.length === 1 && plan.manifest[0] === component, 'MAYSHEN_DEVEE_CLOSURE_COMPONENT_CHANGED');
  const journal = new DeploymentJournal({ github, releaseId: original.releaseId, manifestHash: original.manifestHash,
    actorIds: [botId], otherReleaseActorIds: [ownerId, botId] });
  const commitBlob = git(cwd, ['rev-parse', revision + ':' + workflow]);

  return withPinnedReadOnlyDatabase({ env, lockStage: true }, async db => {
    const assertWriteOwner = async () => {
      const route = repo + '/actions/runs/' + runId;
      const [run, jobs, branch, gate, reviews, contents, record] = await Promise.all([
        github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'), github.read(repo + '/branches/main'),
        github.read(repo + '/environments/' + gateName), github.read(route + '/approvals'),
        github.read(repo + '/contents/' + workflow + '?ref=' + revision), github.read(repo + '/deployments/' + handoverId),
      ]);
      verifyMayshenClosureNativeRun({ run, jobs, branch, gate, reviews, contents, revision, commitBlob, runId });
      check(record.id === handoverId && record.ref === original.controllerSha && record.sha === original.controllerSha
        && record.environment === 'fcos-rapid-handover' && owner(record.creator), 'MAYSHEN_DEVEE_CLOSURE_HANDOVER_CHANGED');
      const active = assertPermanentHandover(record, { controllerSha: original.controllerSha }, ownerId);
      const coordinator = await verifyNativeHandoverDatabase(db, active);
      check(coordinator.databaseReceiptId === databaseReceiptId, 'MAYSHEN_DEVEE_CLOSURE_HANDOVER_CHANGED');
      assertCandidateUnchanged({ candidate, plan });
      await verifyCandidateAndLive(github);
    };
    await assertWriteOwner();
    await journal.assertNoUnresolvedOtherRelease();
    const readOriginalState = () => readOriginal({ github, journal, scope });
    const { validation, pending } = await readOriginalState();
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'mayshen-devee-readback-'));
    try {
      const commandEnvironment = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory },
        onlyDeveeForPreparation: true, requireMirrorCredential: false });
      const provider = cliSalesforceProvider({ cwd: candidate, policy, commandEnvironment });
      const proof = await readMayshenClosureNativeProof({ provider, plan, validation, pending });
      const assertQuietOwner = async () => {
        await assertWriteOwner();
        assertDeveeQuiet(candidate, commandEnvironment);
      };
      const receipt = await appendMayshenClosure({ journal, readOriginalState, proof, assertWriteOwner: assertQuietOwner });
      return { runId, originalRunId: original.runId, receiptId: receipt.id, previousHash: pending.payload.recordHash,
        validationJob: original.validationJob, deploymentJob: original.deploymentJob, ...proof };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  main(process.env, process.cwd()).then(value => console.log(JSON.stringify(value))).catch(error => {
    const code = error?.code || error?.message;
    console.error(/^(?:MAYSHEN_DEVEE_CLOSURE|SALESFORCE|PROFORMA|JOURNAL|GITHUB|CURRENT_PERMANENT_HANDOVER)_[A-Z_]+$/u.test(code)
      ? code : 'MAYSHEN_DEVEE_CLOSURE_READBACK_FAILED');
    process.exitCode = 1;
  });
}
