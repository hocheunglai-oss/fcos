#!/usr/bin/env node
import assert from 'node:assert/strict';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const workflow = '.github/workflows/fcos-supplier-mixed-salesforce-only.yml';
const controllerSha = 'b63d44a4d7e097e1a804f6da40d841377475e4e0';
const handoverId = 8265411762;
const candidateSha = '507117a7e6171e6aabfb20909f54089c841e7924';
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
const releaseId = 'metadata-507117a7-supplier-mixed';
const planned = {
  salesforceManifestPath: 'manifest/supplier-invoice-mixed.xml',
  salesforceReviewPath: 'manifest/supplier-invoice-mixed-reviewed-release.json',
  salesforceFingerprint: '5ea15e530c632654d4fe9b7b68abf5d4de5e6f45133e01c802e042fe39215ab0',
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
  assert.equal(digest(nativeSource), 'f17119baafa6699de59e6747a03e4209235a60dbe3836911c4cd56222fe1c861', 'SUPPLIER_NATIVE_QUALIFICATION_BYTES_CHANGED');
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
    environmentId, workflow, dispatcher: git(resolve('.'), ['rev-parse', 'HEAD']),
    liveSha, liveBuildId, activated, nativeInvoiceProof: digest(nativeSource), priorSalesforceCompletion: prior.id,
    mirrorCredentialExpiresAt: new Date(mirrorExpiry).toISOString(),
  };
  const manifestHash = digest(manifest);

  if (mode === 'qualify') {
    assert.ok(Date.now() < mirrorExpiry, 'STEM_MIRROR_CREDENTIAL_WINDOW_EXPIRED');
    appendFileSync(env.GITHUB_OUTPUT, 'scope_digest=' + manifestHash + '\n');
    console.log('Verified exact two-class package, DEVEE tests, read-only failure evidence, handover receipt and unchanged live cash checkpoint.');
    return;
  }

  assert.ok(mode === 'apply' && env.GITHUB_JOB === 'go-live' && env.GITHUB_REF === 'refs/heads/main'
    && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_WORKFLOW_REF === repo.full_name + '/' + workflow + '@refs/heads/main'
    && env.GITHUB_SHA === manifest.dispatcher && env.GITHUB_WORKFLOW_SHA === manifest.dispatcher
    && env.GITHUB_RUN_ATTEMPT === '1' && env.FCOS_RAPID_RELEASE_ENABLED === 'true'
    && env.FCOS_RAPID_RELEASE_HANDOVER_ID === String(handoverId) && env.STEM_QUALIFIED_SCOPE === manifestHash,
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
      sha: manifest.dispatcher, runId, now: Date.now() });
  };
  const approvedAt = await nativeApproval();
  const approval = { manifestHash, nativeReviewVerified: true, reviewer: repo.owner.login,
    approvedAt, runId, runAttempt: 1, environment, effect: 'reviewed-salesforce-bundles-only' };
  const journal = new journals.DeploymentJournal({
    github, releaseId, manifestHash, actorIds: [user.id], otherReleaseActorIds: [user.id, repo.owner.id],
  });
  const [compatibility, metadata, mirror] = await Promise.all([
    rapid('compatibility'), rapid('salesforce-reviewed-adapter'), load('sync-salesforce-shared-repository.mjs'),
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
    assert.equal((await journal.read()).length, 0, 'STEM_EXISTING_OPERATION_REQUIRES_READBACK');
    mirror.preflightSharedMirrorPublication();
    const permittedStages = new Map(Object.entries(reviewed.binding.orgIds));
    const salesforce = {
      ownership: {
        async assert(binding) {
          assert.ok(binding.fingerprint === planned.salesforceFingerprint
            && permittedStages.get(binding.stage) === binding.orgId
            && (['validation', 'deployment'].includes(binding.operation)
              || (binding.stage === 'devee' && binding.operation === 'shared-publication')),
          'STEM_SALESFORCE_OPERATION_OUT_OF_SCOPE');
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
    await journal.append('approval.accepted', approval, { expectedPreviousHash: null });
    await journal.append('prerequisites.intent', { operationId, requestHash: manifestHash,
      request: { scope: manifest.kind, candidateSha, sourceTreeHash: planned.salesforceSourceTreeHash } });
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
