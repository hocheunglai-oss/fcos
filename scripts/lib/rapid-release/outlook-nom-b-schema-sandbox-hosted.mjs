import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FCOS_CONNECTION_POLICY, fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertReviewedInputsUnchanged, cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { assertSharedMirrorHead, executeSharedMirror, preflightSharedMirrorPublication } from '../../sync-salesforce-shared-repository.mjs';
import { openSalesforcePromotionJournal } from '../salesforce-promotion-journal.mjs';
import { digest, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations } from './journal.mjs';
import { runNomBSchemaSandbox } from './outlook-nom-b-schema-sandbox.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { publishSalesforceMetadataMirror } from './salesforce-metadata-release-mirror.mjs';
import { nomBSchemaPackageEvidence } from './salesforce-metadata-release-plan.mjs';
import { assertNomBBootstrapJournal, nomBRecoveryPredecessor, reconcileNomBBootstrap } from './outlook-nom-b-schema-recovery.mjs';
import { NOM_B_REPAIRED_SCHEMA } from './outlook-nom-b-schema-sandbox-plan.mjs';

const policy = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');
const { publication } = policy;

async function assertFilingDisabled(scope, assertLive) {
  await assertLive(scope);
  const response = await fetch(new URL('/api/outlook/nomination-filing', targets().origin), {
    cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000),
  });
  check(response.status === 503 && (await response.json()).code === 'NOMINATION_FILING_NOT_ACTIVATED',
    'SALESFORCE_NOM_B_PRODUCTION_FILING_MUST_REMAIN_DISABLED');
}


export async function executeNomBSchemaSandboxHosted({ env, scope, cwd, source, ownership, journal, assertLive, originalBootstrap, predecessor }) {
  const { plan, candidate } = source;
  const chainAtEntry = await journal.read();
  const repaired = scope.nomBSchemaSandbox?.bridgeSourceSha === NOM_B_REPAIRED_SCHEMA.candidateSha;
  check(scope.phase === 'sandbox' && scope.nomBSchemaSandbox && !scope.sandboxReceiptId
    && ownership.controllerSha === (scope.executorControllerSha ?? scope.controllerSha)
    && (repaired ? predecessor?.failedValidation?.id === nomBRecoveryPredecessor.resolved && !originalBootstrap : !predecessor)
    && (originalBootstrap ? scope.nomBRecovery && scope.executorControllerSha
      && originalBootstrap.id === assertNomBBootstrapJournal(scope, chainAtEntry).id : chainAtEntry.length === 0),
  'SALESFORCE_NOM_B_SCHEMA_ORIGINAL_RUN_REQUIRED');
  const reuseDeveeBootstrap = Boolean(originalBootstrap || predecessor);

  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-nom-b-schema-'));
  let local;
  try {
    const auth = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory }, sandboxOnly: true });
    const provider = cliSalesforceProvider({ cwd: candidate, policy, commandEnvironment: auth });
    const unchanged = () => assertReviewedInputsUnchanged(plan, { cwd: candidate, policy });
    const own = async () => { unchanged(); await assertLive(scope); return ownership.assertOwner(); };
    const mirrorEnv = { PATH: env.PATH, HOME: directory, GH_HOST: 'github.com', GH_TOKEN: env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN };
    const readTarget = async () => {
      const pr = JSON.parse(execFileSync('gh', ['pr', 'view', String(scope.priorMirror.pullRequest), '--repo',
        publication.repository, '--json', 'number,headRefName,headRefOid,state,isDraft,headRepository,headRepositoryOwner'],
      { cwd, env: mirrorEnv, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }));
      check(pr.headRepository?.nameWithOwner === publication.repository
        && pr.headRepositoryOwner?.login === publication.repository.split('/')[0], 'SALESFORCE_NOM_B_SCHEMA_MIRROR_TARGET_REFUSED');
      return { pullRequest: pr.number, branch: pr.headRefName, head: pr.headRefOid, state: pr.state, isDraft: pr.isDraft };
    };

    await own();
    await assertFilingDisabled(scope, assertLive);
    preflightSharedMirrorPublication();
    const target = await readTarget();
    check(target.pullRequest === scope.priorMirror.pullRequest && target.head === scope.priorMirror.commit
      && target.isDraft === true && target.state === 'OPEN', 'SALESFORCE_NOM_B_SCHEMA_MIRROR_BASELINE_CHANGED');
    const locator = { pullRequest: target.pullRequest, branch: target.branch, parent: target.head };
    const baseline = join(directory, 'mirror-baseline');
    mkdirSync(baseline);
    const archive = execFileSync('git', ['archive', plan.binding.baselineCommit, publication.sourceRoot],
      { cwd: candidate, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
    execFileSync('tar', ['-xf', '-', '-C', baseline], { input: archive, timeout: 30000, stdio: ['pipe', 'ignore', 'pipe'] });
    const baselineMetadataRoot = join(baseline, publication.sourceRoot);
    const baselineProofResolver = actual => {
      check(actual.sourceTreeHash === scope.priorMirror.ownedSourceSha256, 'SALESFORCE_NOM_B_SCHEMA_MIRROR_BASELINE_CHANGED');
      return { sourceTreeHash: actual.sourceTreeHash, releaseMode: 'reviewed-prior-inventory-readback', deploymentJobId: null };
    };
    const metadataRoot = join(candidate, publication.sourceRoot);
    executeSharedMirror({ mode: 'check', metadataRoot: baselineMetadataRoot, proofResolver: baselineProofResolver,
      assertPublicationCurrent: unchanged, expectedHead: { pullRequest: locator.pullRequest, commit: locator.parent } });

    const state = { candidateSha: scope.candidateSha, controllerSha: scope.controllerSha, fingerprint: scope.reviewedFingerprint,
      runId: ownership.runId, dispatcherSha: ownership.dispatcherSha, environment: scope.decision.environment,
      ...(originalBootstrap && { executorControllerSha: scope.executorControllerSha, originalBootstrapReceiptId: originalBootstrap.id }) };
    const prepared = originalBootstrap ? chainAtEntry[0] : await journal.append('release.prepared',
      { ...state, mirrorBranch: locator.branch, ownerDigest: await own() }, { expectedPreviousHash: null });
    if (originalBootstrap) {
      check(prepared.payload.data.mirrorBranch === locator.branch, 'SALESFORCE_NOM_B_SCHEMA_MIRROR_BASELINE_CHANGED');
      await journal.append('salesforce.nom_b_bootstrap_adopted', { ...state, ownerDigest: await own() },
        { expectedPreviousHash: originalBootstrap.payload.recordHash });
    }
    if (predecessor) {
      const devee = fcosSalesforceEnvironment('devee');
      const original = nomBRecoveryPredecessor.originalScope;
      await own();
      await provider.verifyIdentity(devee);
      const failed = await provider.report(devee, nomBRecoveryPredecessor.failedValidation);
      check(failed?.id === nomBRecoveryPredecessor.failedValidation && failed.done === true
        && failed.status === 'Failed' && failed.checkOnly === true && failed.rollbackOnError === true,
      'SALESFORCE_NOM_B_SCHEMA_ORIGINAL_VALIDATION_UNRESOLVED');
      const context = { plan, operation: 'bootstrap', packageSha256: original.packageSha256,
        submittedAt: original.submittedAt, validationJobId: null };
      const proof = await reconcileNomBBootstrap({ provider, scope, environment: devee, jobId: original.jobId,
        context, predecessor });
      await journal.append('salesforce.nom_b_bootstrap_adopted', { ...state, ownerDigest: await own(),
        originalBootstrapReceiptId: predecessor.bootstrap.id, priorAdoptionReceiptId: predecessor.adoption.id,
        predecessorValidationReceiptId: predecessor.failedValidation.id, bootstrapEvidenceSha256: proof.evidenceSha256 },
      { expectedPreviousHash: prepared.payload.recordHash });
      await own();
      await journal.checkpoint({ fingerprint: plan.fingerprint, stage: 'devee', operation: 'bootstrap',
        record: { ...proof, status: 'Succeeded', completedAt: original.completedAt,
          submittedAt: original.submittedAt, validationJobId: null, packageSha256: original.packageSha256 } });
    }
    local = openSalesforcePromotionJournal({ directory: join(directory, 'reviewed-journal'), binding: plan.binding });
    let published;

    const mirror = async (mode, { deveeDeployment }) => {
      const proofResolver = actual => {
        check(actual.sourceTreeHash === scope.ownedSourceSha256, 'SALESFORCE_NOM_B_SCHEMA_MIRROR_SOURCE_CHANGED');
        return { sourceTreeHash: scope.ownedSourceSha256, releaseMode: plan.binding.releaseMode, deploymentJobId: deveeDeployment.jobId };
      };
      if (mode === 'publish') {
        published = await publishSalesforceMetadataMirror({
          journal, fingerprint: scope.reviewedFingerprint, locator,
          changedPaths: [...plan.changedFiles.map(file => publication.targetRoot + '/' + file), publication.manifestPath],
          metadataRoot, proofResolver, baselineMetadataRoot, baselineProofResolver,
          assertOwner: own, assertPublicationCurrent: unchanged, transport: { readTarget },
        });
      }
      check(published?.pullRequest === locator.pullRequest, 'SALESFORCE_NOM_B_SCHEMA_MIRROR_RECEIPT_REQUIRED');
      return executeSharedMirror({ mode: 'check', metadataRoot, proofResolver, assertPublicationCurrent: unchanged,
        expectedHead: { pullRequest: locator.pullRequest, commit: published.commit } });
    };
    const {
      prepareBootstrap, prepareValidation, deploy,
    } = provider;
    await runNomBSchemaSandbox({
      ...nomBSchemaPackageEvidence(scope), reviewed: plan, journal: local,
      provider: {
        ...provider, mirror,
        ...(reuseDeveeBootstrap && { reconcile: (environment, jobId, context) =>
          reconcileNomBBootstrap({ provider, scope, environment, jobId, context, predecessor }) }),
        async prepareBootstrap(environment, reviewed) {
          if (environment.key === 'qat') assertSharedMirrorHead({ pullRequest: locator.pullRequest, commit: published?.commit });
          const prepared = await prepareBootstrap.call(provider, environment, reviewed);
          if (!reuseDeveeBootstrap || environment.key !== 'devee') return prepared;
          // The reviewed engine may reconvert for its digest check. The
          // successor must never submit this completed DEVEE bootstrap again.
          return { ...prepared, submit() {
            check(false, 'SALESFORCE_NOM_B_DEVEE_BOOTSTRAP_ALREADY_SUBMITTED');
          } };
        },
        prepareValidation: (environment, reviewed) => {
          if (environment.key === 'qat') assertSharedMirrorHead({ pullRequest: locator.pullRequest, commit: published?.commit });
          return prepareValidation.call(provider, environment, reviewed);
        },
        deploy: (environment, ...args) => {
          if (environment.key === 'qat') assertSharedMirrorHead({ pullRequest: locator.pullRequest, commit: published?.commit });
          return deploy.call(provider, environment, ...args);
        },
      },
      ownership: {
        async assert({ stage, orgId, operation, fingerprint }) {
          const environment = fcosSalesforceEnvironment(stage);
          check(environment.isSandbox && environment.orgId === orgId, 'SALESFORCE_NOM_B_SCHEMA_ORG_REFUSED');
          const ownerDigest = await own();
          if (stage === 'qat') assertSharedMirrorHead({ pullRequest: locator.pullRequest, commit: published?.commit });
          const output = execFileSync('sf', ['data', 'query', '--target-org', environment.alias, '--use-tooling-api', '--query',
            "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2", '--json'],
          { cwd, env: auth, encoding: 'utf8', maxBuffer: 1 << 20, timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] });
          const native = JSON.parse(output);
          check(native.status === 0 && native.result?.done === true && native.result.totalSize === 0
            && Array.isArray(native.result.records) && native.result.records.length === 0,
          'SALESFORCE_NOM_B_SCHEMA_OTHER_DEPLOYMENT_ACTIVE');
          return { receiptId: digest({ ownerDigest, stage, orgId, operation, fingerprint }), stage, orgId, operation,
            fingerprint, expiresAt: new Date(Date.now() + 90_000).toISOString() };
        },
      },
      externalJournal: {
        async checkpoint(entry) {
          if (entry.stage !== 'shared_mirror') return journal.checkpoint(entry);
          // The shared publisher records its exact parent, changed path digest and
          // independently verified successor before returning to the reviewed engine.
          if (entry.record.status === 'Succeeded') {
            const checkpoints = await journal.readSalesforceCheckpoints(scope.reviewedFingerprint);
            check(checkpoints.some(row => row.stage === 'shared_mirror' && row.operation === 'publication'
              && row.outcome === 'resolved' && row.mirror?.commit === published?.commit),
            'SALESFORCE_NOM_B_SCHEMA_MIRROR_RECEIPT_REQUIRED');
          }
        },
        readCheckpoints: () => journal.readSalesforceCheckpoints(scope.reviewedFingerprint),
      },
      assertUnchanged: unchanged,
    });
    const chain = await journal.read();
    check(chain[0]?.id === prepared.id && !pendingOperations(chain).length
      && !chain.some(row => row.payload.data.stage === 'production'), 'SALESFORCE_NOM_B_SCHEMA_SANDBOX_JOURNAL_REFUSED');
    const jobs = stage => Object.fromEntries(['bootstrap', 'validation', 'deployment'].map(operation => {
      const job = local.state.stages[stage]?.[operation];
      check(job?.status === 'Succeeded' && /^0Af[A-Za-z0-9]{15}$/u.test(job.jobId), 'SALESFORCE_NOM_B_SCHEMA_JOB_RECEIPT_REQUIRED');
      return [operation, job.jobId];
    }));
    await assertFilingDisabled(scope, assertLive);
    return journal.append('release.complete', { ...state, state: 'salesforce_nom_b_schema_sandbox_verified',
      devee: jobs('devee'), qat: jobs('qat'), mirror: { pullRequest: locator.pullRequest, commit: published.commit },
      ownerDigest: await own() }, { expectedPreviousHash: chain.at(-1)?.payload.recordHash });
  } finally {
    try { local?.close(); }
    finally { rmSync(directory, { recursive: true, force: true }); }
  }
}
