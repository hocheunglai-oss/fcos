#!/usr/bin/env node
import assert from 'node:assert/strict';
import { appendFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const workflow = '.github/workflows/fcos-supplier-mixed-salesforce-only.yml';
const controllerSha = 'b63d44a4d7e097e1a804f6da40d841377475e4e0';
const handoverId = 8265411762;
const candidateSha = '863d27470b6965f3a97dc0cae7d75d7564aec5b0';
const liveSha = '16c0857eef558febed8b5db9b8b6dfb121e30cb2';
const liveBuildId = '0882740cbb2750268db23c88be0dd495a0b69b48d6cedbb049a11c1e6726c1b3';
const activated = 8269662663;
const prior = {
  id: 8281311193,
  sha: '073cc918d1a5e30849779fbd71e7c274cb425689',
  releaseId: 'metadata-073cc918-stem-transport',
  manifestHash: 'd7d2c7d11f6e54db772bb31a627801ff6726e03eabc32fbf63ab2d35fbd78029',
};
const environment = 'fcos-production-release';
const environmentId = 23178773471;
const requiredJobs = ['qualify', 'go-live-salesforce-only'];
const mirrorExpiry = Date.parse('2026-12-04T13:50:25.641Z');
const releaseId = 'metadata-863d2747-supplier-mixed';
const original = {
  run: 47306674122, job: 144951643370, dispatcher: 'a5b2a0d6966fd275a679d81827f83e434ce20038',
  manifestHash: '5283b1f15884a9915fb83235bde6cabd667c182155a09f4ea4ea8b160ffc7708',
  initialApproval: 8281861800, initialIntent: 8281862095, terminalRecord: 8281986442,
  deveeValidation: '0AfHF000007MqVN0A0', deveeDeployment: '0AfHF000007MqDe0AK',
  mirrorIntent: 8281965593, mirrorDraft: 9, mirrorHead: '23adec857bfc15eeb18e45f7c7e666b61836e837',
};
const planned = {
  salesforceManifestPath: 'manifest/supplier-invoice-mixed.xml',
  salesforceReviewPath: 'manifest/supplier-invoice-mixed-reviewed-release.json',
  salesforceFingerprint: 'e066ff84d6a48d2d6148d427d7400855247898c211dec4cd263c5a6522cc3bb9',
  salesforceSourceTreeHash: '9d3d95d0b42e9ad2b91b4fc0db6e480256e1de87faec6cafbdaaa23c02e9fc21',
  backwardCompatible: true,
};
const bundles = ['ApexClass:FcosTradeDocumentValuationV2', 'ApexClass:FcosTradeDocumentValuationV2Test'];

export function checkApproval({ run, jobs, gate, reviews, owner, sha, runId, now }) {
  assert.ok(run.id === runId && run.head_sha === sha && run.run_attempt === 1
    && run.path?.split('@')[0] === workflow && run.head_branch === 'main'
    && run.event === 'workflow_dispatch' && run.status === 'in_progress'
    && run.actor?.id === owner.id && run.triggering_actor?.id === owner.id,
  'STEM_NATIVE_RUN_MISMATCH');
  assert.equal(jobs.total_count, jobs.jobs.length, 'STEM_JOB_LIST_INCOMPLETE');
  assert.equal(jobs.jobs.length, requiredJobs.length, 'STEM_JOB_LIST_SCOPE');
  for (const [index, name] of requiredJobs.entries()) {
    const matches = jobs.jobs.filter(job => job.name === name);
    assert.ok(matches.length === 1 && matches[0].run_id === runId && matches[0].run_attempt === 1
      && (index === 0 ? matches[0].conclusion === 'success' : matches[0].status === 'in_progress'),
    'STEM_NATIVE_JOB_MISMATCH');
  }
  assert.ok(gate.id === environmentId && gate.name === environment && gate.can_admins_bypass === false
    && gate.protection_rules.some(rule => rule.type === 'required_reviewers'
      && rule.reviewers.some(entry => entry.reviewer?.id === owner.id)), 'STEM_NATIVE_GATE_MISMATCH');
  assert.ok(reviews.some(review => review.state === 'approved' && review.user?.id === owner.id
    && review.environments.some(entry => entry.id === environmentId && entry.name === environment)),
  'STEM_NATIVE_APPROVAL_REQUIRED');
  assert.ok(Date.parse(run.created_at) <= now && now - Date.parse(run.created_at) < 86_400_000
    && now < mirrorExpiry, 'STEM_APPROVAL_OR_CREDENTIAL_EXPIRED');
  return run.created_at;
}

export function checkPackage(reviewed) {
  assert.deepEqual(reviewed.review.components.map(({ id }) => id).sort(), bundles);
  assert.deepEqual(reviewed.binding.permissionSets, []);
  assert.ok(reviewed.fingerprint === planned.salesforceFingerprint
    && reviewed.binding.sourceTreeHash === planned.salesforceSourceTreeHash
    && !reviewed.review.bootstrap && !reviewed.review.nativeDeveeDesktop);
}

export function validateRecoveryBoundary(chain, pendingOperations) {
  const payload = chain.map(row => row.payload);
  const checkpoints = payload.filter(row => row.event === 'salesforce.checkpoint').map(row => row.data);
  const completedDevee = operation => checkpoints.findLast(item => item.stage === 'devee' && item.operation === operation);
  const validation = completedDevee('validation');
  const deployment = completedDevee('deployment');
  const mirror = chain.find(entry => entry.id === original.mirrorIntent)?.payload;
  assert.ok(chain[0]?.id === original.initialApproval && payload[0]?.event === 'approval.accepted'
    && payload[0].data.runId === original.run && payload[0].data.runAttempt === 1
    && chain[1]?.id === original.initialIntent && payload[1]?.event === 'prerequisites.intent'
    && payload[1].data.operationId === releaseId + '-salesforce'
    && chain.at(-1)?.id === original.terminalRecord
    && mirror?.event === 'salesforce.checkpoint' && mirror.data.stage === 'shared_mirror'
    && mirror.data.operation === 'publication' && mirror.data.outcome === 'pending'
    && validation?.outcome === 'resolved' && validation.job?.id === original.deveeValidation
    && deployment?.outcome === 'resolved' && deployment.job?.id === original.deveeDeployment
    && deployment.job.validationId === validation.job.id
    && checkpoints.every(item => item.fingerprint === planned.salesforceFingerprint
      && (['devee', 'shared_mirror'].includes(item.stage)
        || ['inventory-checkpoint', 'restoration-checkpoint'].includes(item.operation))),
  'STEM_STOPPED_RUN_BOUNDARY_CHANGED');
  const pending = pendingOperations(chain);
  assert.ok(pending.length === 2 && pending.some(item => item.event === 'prerequisites.intent'
    && item.data.operationId === releaseId + '-salesforce')
    && pending.some(item => item.event === 'salesforce.checkpoint' && item.data === mirror.data),
  'STEM_ORIGINAL_OPERATION_OUTCOME_CHANGED');
  return { validation, deployment };
}

export function isContinuationWrite(binding, orgIds) {
  return binding.fingerprint === planned.salesforceFingerprint
    && ['qat', 'production'].includes(binding.stage) && !!orgIds[binding.stage] && binding.orgId === orgIds[binding.stage]
    && ['validation', 'deployment'].includes(binding.operation);
}

function withPrivateCredentials(work) {
  const directory = mkdtempSync(join(tmpdir(), 'fcos-stem-mirror-readback-'));
  try {
    return work(directory);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

async function main(mode, env) {
  const cwd = resolve('controller');
  const candidateDirectory = resolve('salesforce-candidate');
  const load = relative => import(pathToFileURL(resolve(cwd, 'scripts', relative)).href);
  const rapid = name => load('lib/rapid-release/' + name + '.mjs');
  const [contract, providers, journals, salesforceSource] = await Promise.all([
    rapid('contract'), rapid('providers'), rapid('journal'), load('deploy-salesforce-reviewed-manifest.mjs'),
  ]);
  const { digest, git, sourceSnapshot, targets } = contract;
  assert.equal(git(cwd, ['rev-parse', 'HEAD']), controllerSha);
  assert.equal(git(cwd, ['status', '--porcelain', '--untracked-files=no']), '');
  const candidate = sourceSnapshot(candidateDirectory);
  assert.equal(candidate.sha, candidateSha);
  const reviewed = salesforceSource.loadReviewedSalesforcePlan({ cwd: candidateDirectory,
    manifestPath: planned.salesforceManifestPath, reviewPath: planned.salesforceReviewPath });
  checkPackage(reviewed);
  await salesforceSource.assertReviewedInputsUnchanged(reviewed, { cwd: candidateDirectory });
  salesforceSource.assertSalesforceProductionSettingCompatibility(candidateDirectory, reviewed);

  const github = providers.githubClient({ token: env.GITHUB_TOKEN, candidateSha, actions: true });
  const { user, repo } = await github.identity();
  assert.ok(env.GITHUB_ACTIONS === 'true' && repo.id === 1278654816
    && repo.default_branch === 'main' && repo.owner.login === targets().account
    && user.login === 'github-actions[bot]', 'STEM_REPOSITORY_MISMATCH');
  const api = '/repos/' + repo.full_name;
  const [handover, priorCompletion, baseline] = await Promise.all([
    github.read(api + '/deployments/' + handoverId),
    github.read(api + '/deployments/' + prior.id),
    github.read(api + '/deployments/' + activated),
  ]);
  assert.equal(handover.id, handoverId);
  const receipt = providers.assertPermanentHandover(handover, { controllerSha }, repo.owner.id);
  const handoverWorkflow = await github.read(api + '/contents/' + receipt.nativeReview.workflowPath + '?ref=' + controllerSha);
  assert.equal(handoverWorkflow.sha, receipt.nativeReview.workflowBlobSha);
  assert.ok(priorCompletion.id === prior.id && priorCompletion.sha === prior.sha
    && priorCompletion.creator?.id === user.id && priorCompletion.payload.event === 'prerequisites.result'
    && priorCompletion.payload.releaseId === prior.releaseId && priorCompletion.payload.manifestHash === prior.manifestHash
    && priorCompletion.payload.data.outcome === 'applied'
    && priorCompletion.payload.data.result.salesforce.mirrorVerified === true, 'STEM_PRIOR_RELEASE_UNVERIFIED');
  const previous = await new journals.DeploymentJournal({ github: { ...github, candidateSha: prior.sha },
    releaseId: prior.releaseId, manifestHash: prior.manifestHash, actorIds: [user.id] }).read();
  assert.ok(previous.at(-1)?.id === prior.id && !journals.pendingOperations(previous).length,
    'STEM_PRIOR_SALESFORCE_RELEASE_UNRESOLVED');
  const nativePath = fileURLToPath(new URL('../config/supplier-mixed-native-qualification.json', import.meta.url));
  const nativeSource = readFileSync(nativePath);
  assert.equal(digest(nativeSource), '5222c5b455d4e7c37c628a98f3f92c2ad254391349dd14844608c4f202164f2e', 'SUPPLIER_NATIVE_QUALIFICATION_BYTES_CHANGED');
  const native = JSON.parse(nativeSource);
  assert.ok(native.candidateSha === candidateSha && native.checkOnly === true && native.passedTests === 11
    && native.productionReproduction.readOnly === true
    && native.productionReproduction.originalSupplierInvoices === 0, 'SUPPLIER_NATIVE_QUALIFICATION_MISMATCH');

  const checkLive = async () => {
    const publicVersion = await fetch(targets().origin + '/app-version.json', {
      redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(15_000),
    });
    assert.equal(publicVersion.status, 200);
    const live = await publicVersion.json();
    assert.ok(live.commit === liveSha && live.buildId === liveBuildId, 'STEM_LIVE_BUILD_CHANGED');
    assert.ok(baseline.sha === liveSha && baseline.payload.event === 'trade_fx.entry_activation.result', 'STEM_BASELINE_UNVERIFIED');
    const original = new journals.DeploymentJournal({
      github: { ...github, candidateSha: liveSha },
      releaseId: baseline.payload.releaseId, manifestHash: baseline.payload.manifestHash, actorIds: [user.id, repo.owner.id],
    });
    const chain = await original.read();
    assert.ok(chain.at(-1)?.id === activated && !journals.pendingOperations(chain).length,
      'STEM_ORIGINAL_CASH_CHECKPOINT_CHANGED');
  };
  await checkLive();
  const manifest = {
    kind: 'fcos-stem-reviewed-metadata-only/v1', releaseId, candidate: { sha: candidateSha,
      sourceDigest: candidate.sourceDigest, lockDigest: candidate.lockDigest },
    controllerSha, handoverId, selection: { salesforce: true, database: false },
    prerequisites: { plan: planned },
    environmentId, workflow, dispatcher: original.dispatcher,
    liveSha, liveBuildId, activated, nativeInvoiceProof: digest(nativeSource), priorSalesforceCompletion: prior.id,
    mirrorCredentialExpiresAt: new Date(mirrorExpiry).toISOString(),
  };
  const manifestHash = digest(manifest);
  assert.equal(manifestHash, original.manifestHash, 'STEM_ORIGINAL_MANIFEST_CHANGED');
  const dispatcher = git(resolve('.'), ['rev-parse', 'HEAD']);
  const scopeDigest = digest({ manifestHash, dispatcher, original });
  const journal = new journals.DeploymentJournal({
    github, releaseId, manifestHash, actorIds: [user.id], otherReleaseActorIds: [user.id, repo.owner.id],
  });
  const originalRun = api + '/actions/runs/' + original.run;
  const [firstRun, firstJob, firstReview] = await Promise.all([
    github.read(originalRun), github.read(api + '/actions/jobs/' + original.job), github.read(originalRun + '/approvals'),
  ]);
  assert.ok(firstRun.id === original.run && firstRun.head_sha === original.dispatcher
    && firstRun.path === workflow && firstRun.run_attempt === 1
    && firstRun.actor.id === repo.owner.id && firstRun.event === 'workflow_dispatch'
    && firstRun.conclusion === 'failure' && firstJob.id === original.job && firstJob.run_id === original.run
    && firstJob.name === 'go-live-salesforce-only' && firstJob.conclusion === 'failure'
    && firstReview.some(review => review.state === 'approved' && review.user.id === repo.owner.id
      && review.environments.some(item => item.id === environmentId)), 'STEM_ORIGINAL_NATIVE_RUN_CHANGED');
  const recovery = validateRecoveryBoundary(await journal.read(), journals.pendingOperations);

  if (mode === 'qualify') {
    assert.ok(Date.now() < mirrorExpiry, 'STEM_MIRROR_CREDENTIAL_WINDOW_EXPIRED');
    appendFileSync(env.GITHUB_OUTPUT, 'scope_digest=' + scopeDigest + '\n');
    console.log('Verified the stopped Supplier Invoice run, completed DEVEE jobs, original mirror intent and unchanged FCOS build.');
    return;
  }

  assert.ok(mode === 'apply' && env.GITHUB_JOB === 'go-live' && env.GITHUB_REF === 'refs/heads/main'
    && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_WORKFLOW_REF === repo.full_name + '/' + workflow + '@refs/heads/main'
    && env.GITHUB_SHA === dispatcher && env.GITHUB_WORKFLOW_SHA === dispatcher
    && env.GITHUB_RUN_ATTEMPT === '1' && env.FCOS_RAPID_RELEASE_ENABLED === 'true'
    && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(handoverId) && env.STEM_QUALIFIED_SCOPE === scopeDigest,
  'STEM_PROTECTED_DISPATCH_REQUIRED');

  const runId = Number(env.GITHUB_RUN_ID);
  assert.ok(Number.isSafeInteger(runId) && runId > 0);
  const runPath = api + '/actions/runs/' + runId;
  const nativeApproval = async () => {
    const [run, jobs, gate, reviews] = await Promise.all([
      github.read(runPath), github.read(runPath + '/attempts/1/jobs?per_page=100'),
      github.read(api + '/environments/' + environment), github.read(runPath + '/approvals'),
    ]);
    return checkApproval({ run, jobs, gate, reviews, owner: repo.owner,
      sha: dispatcher, runId, now: Date.now() });
  };
  const approvedAt = await nativeApproval();
  const approval = { manifestHash, nativeReviewVerified: true, reviewer: repo.owner.login,
    approvedAt, runId, runAttempt: 1, environment, effect: 'reconcile-mirror-and-promote-qat-production-only',
    originalRunId: original.run, dispatcherSha: dispatcher, scopeDigest };
  const [compatibility, metadata, mirror, readback, salesforceAuth] = await Promise.all([
    rapid('compatibility'), rapid('salesforce-reviewed-adapter'), load('sync-salesforce-shared-repository.mjs'),
    load('sync-salesforce-reviewed-repository.mjs'), rapid('salesforce-hosted-auth'),
  ]);
  const registry = JSON.parse(readFileSync(resolve(cwd, 'config/rapid-release-adapters.json'), 'utf8'));
  const adapter = registry.adapters.find(entry => entry.id === 'salesforce-reviewed-manifest');
  assert.ok(adapter.status === 'qualified' && adapter.salesforce === true && adapter.database === false
    && digest(readFileSync(resolve(cwd, adapter.path))) === adapter.sourceDigest, 'STEM_ADAPTER_NOT_QUALIFIED');
  await compatibility.withPinnedReadOnlyDatabase({ env, lockStage: true }, async database => {
    const assertCurrent = async () => {
      assert.equal(await nativeApproval(), approvedAt);
      await compatibility.verifyNativeHandoverDatabase(database, receipt);
      await journal.assertNoUnresolvedOtherRelease();
      await checkLive();
    };
    await assertCurrent();
    validateRecoveryBoundary(await journal.read(), journals.pendingOperations);
    mirror.preflightSharedMirrorPublication();
    const commandEnvironment = withPrivateCredentials(directory =>
      salesforceAuth.authenticateHostedSalesforce({ directory, cwd: candidateDirectory, env }));
    const known = record => ({ status: 'Succeeded', fingerprint: planned.salesforceFingerprint,
      orgId: reviewed.binding.orgIds.devee, jobId: record.job.id, validationJobId: record.job.validationId });
    const state = { binding: reviewed.binding, fingerprint: reviewed.fingerprint, stages: { devee: {
      validation: known(recovery.validation), deployment: known(recovery.deployment),
    } } };
    const proof = await readback.runReviewedMirror({ mode: 'check', cwd: candidateDirectory, plan: reviewed, state,
      provider: salesforceSource.cliSalesforceProvider({ cwd: candidateDirectory, commandEnvironment }) });
    assert.ok(proof.commit === original.mirrorHead && proof.pullRequest.number === original.mirrorDraft
      && proof.sourceTreeHash === planned.salesforceSourceTreeHash
      && proof.sourceDeploymentJobId === original.deveeDeployment, 'STEM_RECOVERED_MIRROR_CHANGED');
    await assertCurrent();
    validateRecoveryBoundary(await journal.read(), journals.pendingOperations);
    await journal.append('approval.reconfirmed', approval, {
      expectedPreviousHash: (await journal.read()).at(-1).payload.recordHash,
    });
    await journal.checkpoint({ fingerprint: reviewed.fingerprint, stage: 'shared_mirror', operation: 'publication',
      record: { status: 'Succeeded', result: proof, verifiedAt: new Date().toISOString(),
        recoveredFromIntent: original.mirrorIntent } });
    const salesforce = {
      ownership: {
        async assert(binding) {
          assert.ok(isContinuationWrite(binding, reviewed.binding.orgIds), 'STEM_SALESFORCE_OPERATION_OUT_OF_SCOPE');
          await assertCurrent();
          return { ...binding, receiptId: digest({ ...binding, runId, manifestHash }),
            expiresAt: new Date(Math.min(mirrorExpiry, Date.now() + 300_000)).toISOString() };
        },
      },
      journal: {
        readCheckpoints: () => journal.readSalesforceCheckpoints(planned.salesforceFingerprint),
        checkpoint: event => {
          assert.equal(event.fingerprint, planned.salesforceFingerprint);
          assert.ok(['validation', 'deployment', 'publication', 'inventory-checkpoint', 'preparation', 'restoration-checkpoint']
            .includes(event.operation), 'STEM_SALESFORCE_CHECKPOINT_OUT_OF_SCOPE');
          return journal.checkpoint(event);
        },
      },
    };
    const apply = metadata.prepareReviewedSalesforcePrerequisites({
      manifest, approval, plan: planned, salesforce, salesforceCandidateDirectory: candidateDirectory, env,
    });
    const operationId = releaseId + '-salesforce';
    const result = await apply();
    assert.ok(result.passed && result.manifestHash === manifestHash && result.salesforce.mirrorVerified
      && result.salesforce.sourceTreeHash === planned.salesforceSourceTreeHash, 'STEM_SALESFORCE_RESULT_MISMATCH');
    await checkLive();
    await journal.append('prerequisites.result', { operationId, outcome: 'applied', result });
    writeFileSync('stem-salesforce-result.json', JSON.stringify({ runId, manifestHash, result,
      preservedLiveSha: liveSha, cashVerification: 'pending' }, null, 2) + '\n');
  });
}

if (process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])) {
  await main(process.argv[2], process.env).catch(error => {
    const diagnostics = new Map([
      ['Shared Salesforce mirror commit attribution does not match the approved GitHub identity.', 'MIRROR_COMMIT_ATTRIBUTION_MISMATCH'],
      ['The shared Salesforce branch changed after pull request verification.', 'MIRROR_FETCHED_HEAD_MISMATCH'],
      ['The shared Salesforce draft pull request head changed before publication verification.', 'MIRROR_PULL_REQUEST_HEAD_CHANGED'],
      ['The shared Salesforce branch changed during publication. Fetch and reconcile before retrying.', 'MIRROR_HEAD_CHANGED_BEFORE_PUSH'],
    ]);
    console.error(error.code === 'ERR_ASSERTION' ? error.message.split('\n')[0] :
      diagnostics.get(error.message) || error.code || 'SUPPLIER_SALESFORCE_RELEASE_FAILED');
    process.exitCode = 1;
  });
}
