import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FCOS_CONNECTION_POLICY, fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertReviewedInputsUnchanged, cliSalesforceProvider, loadReviewedSalesforcePlan } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { assertSharedMirrorHead, executeSharedMirror, preflightSharedMirrorPublication, readSharedMirrorSuccessor } from '../../sync-salesforce-shared-repository.mjs';
import { verifyReviewedOrgInventory } from '../salesforce-reviewed-release.mjs';
import { git, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { applyExactReviewedMetadata } from './exact-reviewed-metadata-operations.mjs';
import { nativeWorkflowPath } from './providers.mjs';
import { salesforceMetadataWorkflow } from './salesforce-metadata-release-owner.mjs';
import { pendingOperations } from './journal.mjs';
import { nomBQatContinuation as pin, verifyNomBQatContinuationJournal, verifyNomBQatDiagnostic } from './outlook-nom-b-qat-continuation-evidence.mjs';
import { NOM_B_REPAIRED_SCHEMA } from './outlook-nom-b-schema-sandbox-plan.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { publishSalesforceMetadataMirror } from './salesforce-metadata-release-mirror.mjs';
import { normalizeRoutineSalesforceReport } from './salesforce-native-report-proof.mjs';

const policy = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');
const { publication } = policy;
const manif = name => new URL('./nom-b-qat-manifests/' + name + '.xml', import.meta.url);
const invoice = 'InvoiceControllerTest';
const body = 'classes/' + invoice + '.cls';
const metadata = body + '-meta.xml';
const component = 'ApexClass:' + invoice;
const repo = '/repos/' + targets().repository;
const originalCandidate = NOM_B_REPAIRED_SCHEMA.reviewRefCandidateSha;
const sha = bytes => createHash('sha256').update(bytes).digest('hex');

export function prepareNomBInvoiceSupplement({ directory, candidate, plan }) {
  const scopeRoot = join(directory, 'invoice-supplement');
  const files = [body, metadata];
  mkdirSync(join(scopeRoot, publication.sourceRoot, 'classes'), { recursive: true });
  for (const file of files) cpSync(join(candidate, publication.sourceRoot, file), join(scopeRoot, publication.sourceRoot, file));
  const manifestPath = 'package.xml';
  cpSync(manif('devee-invoice-test'), join(scopeRoot, manifestPath));
  const manifestSha256 = sha(readFileSync(join(scopeRoot, manifestPath)));
  check(manifestSha256 === 'e3d42b1a8899b7f4860bed798a5ab64e74f9e263490d3af2c2de3919864fe832'
    && plan.finalInventory.files[body]?.sha256 === pin.correctedInvoiceBody
    && plan.finalInventory.files[metadata]?.sha256 === '93c98277e0edc72d11074aef3a175769c93fa2ea22e2753be76ac5746c951512',
  'SALESFORCE_NOM_B_INVOICE_SUPPLEMENT_BYTES_CHANGED');
  return {
    cwd: scopeRoot,
    plan: { manifestPath, manifest: [component], review: { components: [{ id: component, files }] },
      finalInventory: { files: Object.fromEntries(files.map(file => [file, plan.finalInventory.files[file]])) },
      binding: { manifestSha256, testPlan: { level: 'RunSpecifiedTests', tests: [invoice], minimumTests: 15 } } },
  };
}

export async function readNomBQatOriginal(github) {
  const route = repo + '/actions/runs/' + pin.originalRun;
  const [run, reviews, records] = await Promise.all([
    github.read(route), github.read(route + '/approvals'),
    github.pages(repo + '/deployments?environment=fcos-release-journal-v1&sha=' + originalCandidate + '&per_page=100'),
  ]);
  check(run.id === pin.originalRun && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'failure'
    && run.repository?.id === 1278654816 && Array.isArray(reviews) && reviews.length === 0,
  'SALESFORCE_NOM_B_ORIGINAL_RUN_CHANGED');
  return { run, records };
}

// The journal reader verifies the bot, candidate, manifest hash and hash chain.
export function inspectNomBQatContinuationCheckpoints(chain, scope) {
  if (!chain.length) return { prepared: null, previous: null, checkpoints: new Map() };
  const [prepared, ...history] = chain;
  const ownerRecord = record => {
    const data = record.payload.data;
    check(data.controllerSha === scope.controllerSha && data.candidateSha === scope.candidateSha
      && data.fingerprint === scope.reviewedFingerprint && data.environment === scope.decision.environment
      && Number.isSafeInteger(data.runId) && data.runId > 0 && isSha(data.dispatcherSha) && isDigest(data.ownerDigest),
    'SALESFORCE_NOM_B_CONTINUATION_OWNER_CHANGED');
    return data;
  };
  const base = ownerRecord(prepared);
  check(prepared.payload.event === 'release.prepared' && base.originalClosure === pin.originalClosure
    && base.qatDiagnostic === pin.qatDiagnostic && typeof base.mirrorBranch === 'string' && base.mirrorBranch.length > 0,
  'SALESFORCE_NOM_B_CONTINUATION_JOURNAL_CHANGED');
  const checkpoints = new Map();
  let previous = base;
  let previousHash = prepared.payload.recordHash;
  const ownerRuns = new Set([base.runId]);
  for (const record of history) {
    const { event, data } = record.payload;
    if (event === 'repair.attempted') {
      const resumed = ownerRecord(record);
      check(resumed.repair === 'nom-b-qat-sandbox-continuation' && resumed.previousRunId === previous.runId
        && resumed.resumedFrom === previousHash && !ownerRuns.has(resumed.runId), 'SALESFORCE_NOM_B_CONTINUATION_OWNER_CHANGED');
      previous = resumed;
      ownerRuns.add(resumed.runId);
    } else {
      const stageKey = data.stage + ':' + data.operation;
      check(event === 'salesforce.checkpoint' && data.fingerprint === scope.reviewedFingerprint
        && ['devee:validation', 'devee:deployment', 'shared_mirror:publication', 'qat:validation', 'qat:deployment'].includes(stageKey)
        && ['pending', 'resolved'].includes(data.outcome), 'SALESFORCE_NOM_B_CONTINUATION_JOURNAL_CHANGED');
      checkpoints.set(stageKey, data);
    }
    previousHash = record.payload.recordHash;
  }
  const mirror = checkpoints.get('shared_mirror:publication');
  check((!mirror || checkpoints.get('devee:deployment')?.outcome === 'resolved')
    && (!checkpoints.has('qat:validation') || mirror?.outcome === 'resolved')
    && (!checkpoints.has('qat:deployment') || checkpoints.get('qat:validation')?.outcome === 'resolved'),
  'SALESFORCE_NOM_B_CONTINUATION_STAGE_ORDER_CHANGED');
  for (const [key, value] of checkpoints) {
    // An intent with no acknowledgement cannot grant a second submission.
    if (key !== 'shared_mirror:publication') check(/^0Af[A-Za-z0-9]{15}$/u.test(value.job?.id || ''),
      'SALESFORCE_NOM_B_CONTINUATION_PROVIDER_OUTCOME_UNKNOWN');
  }
  return { prepared, previous, checkpoints };
}

export async function admitNomBQatContinuationCheckpoint({ chain, scope, github, runId }) {
  const state = inspectNomBQatContinuationCheckpoints(chain, scope);
  if (!state.previous) return state;
  const route = repo + '/actions/runs/' + state.previous.runId;
  const [run, reviews, pending] = await Promise.all([
    github.read(route), github.read(route + '/approvals'), github.read(route + '/pending_deployments'),
  ]);
  check(run.id === state.previous.runId && run.id !== runId && run.run_attempt === 1 && run.status === 'completed'
    && ['failure', 'cancelled', 'timed_out'].includes(run.conclusion) && run.head_sha === state.previous.dispatcherSha
    && run.head_branch === 'main' && run.event === 'workflow_dispatch' && nativeWorkflowPath(run) === salesforceMetadataWorkflow
    && run.repository?.id === 1278654816 && run.actor?.id === 265701760 && run.triggering_actor?.id === 265701760
    && run.display_title === scope.decision.title && Array.isArray(reviews) && reviews.length === 0
    && Array.isArray(pending) && pending.length === 0, 'SALESFORCE_NOM_B_CONTINUATION_PREDECESSOR_NOT_TERMINAL');
  return state;
}

export async function executeNomBQatContinuation({ env, scope, cwd, source, ownership, journal, assertLive }) {
  check(scope.phase === 'sandbox' && scope.nomBQatContinuation && scope.sandboxReceiptId === null
    && ownership.controllerSha === scope.controllerSha,
  'SALESFORCE_NOM_B_CONTINUATION_FRESH_SANDBOX_REQUIRED');
  const chainAtEntry = await journal.read();
  const continuation = await admitNomBQatContinuationCheckpoint({ chain: chainAtEntry, scope,
    github: ownership.github, runId: ownership.runId });
  const original = await readNomBQatOriginal(ownership.github);
  const { candidate, plan } = source;
  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-nom-b-qat-continuation-'));
  const old = join(directory, 'original');
  let originalCheckout = false;
  try {
    git(candidate, ['worktree', 'add', '--quiet', '--detach', old, originalCandidate]);
    originalCheckout = true;
    const oldPlan = loadReviewedSalesforcePlan({ cwd: old, policy,
      manifestPath: scope.manifestPath, reviewPath: scope.reviewPath });
    const root = publication.sourceRoot;
    check(git(candidate, ['diff', '--name-only', originalCandidate, scope.candidateSha, '--', root]) === root + '/' + body
      && oldPlan.finalInventory.sourceTreeHash === scope.priorMirror.ownedSourceSha256
      && oldPlan.finalInventory.files[body]?.sha256 === pin.existingInvoiceBody
      && oldPlan.nativeInventories.devee.final.inventoryHash === '7f924ac741fcf9c3ba92ea43d1536a84af4f1e263ddcc6a0174b57582f8d7b26'
      && oldPlan.nativeInventories.qat.bootstrap.inventoryHash === '957cfd27c90bd6484d5007de2670ff08606af5d51b2cdae95b7302d80d2e9239',
    'SALESFORCE_NOM_B_OWNED_BASELINE_CHANGED');
    const auth = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory }, sandboxOnly: true });
    const oldProvider = cliSalesforceProvider({ cwd: old, policy, commandEnvironment: auth });
    const provider = cliSalesforceProvider({ cwd: candidate, policy, commandEnvironment: auth });
    const supplement = prepareNomBInvoiceSupplement({ directory, candidate, plan });
    const small = cliSalesforceProvider({ cwd: supplement.cwd, policy, commandEnvironment: auth });
    const devee = fcosSalesforceEnvironment('devee');
    const qat = fcosSalesforceEnvironment('qat');
    const unchanged = () => assertReviewedInputsUnchanged(plan, { cwd: candidate, policy });
    const filingDisabled = async () => {
      await assertLive(scope);
      const response = await fetch(new URL('/api/outlook/nomination-filing', targets().origin),
        { cache: 'no-store', redirect: 'error', signal: AbortSignal.timeout(12000) });
      check(response.status === 503 && (await response.json()).code === 'NOMINATION_FILING_NOT_ACTIVATED',
        'SALESFORCE_NOM_B_PRODUCTION_FILING_MUST_REMAIN_DISABLED');
    };
    const own = async () => {
      unchanged();
      await filingDisabled();
      return ownership.assertOwner();
    };
    const runJson = (command, args, environment) => JSON.parse(execFileSync(command, args,
      { cwd, env: environment, encoding: 'utf8', timeout: 20000, stdio: ['ignore', 'pipe', 'ignore'] }));
    const sfQuery = (target, query, tooling = false) => runJson('sf', ['data', 'query', '--target-org', target.alias,
      ...(tooling ? ['--use-tooling-api'] : []), '--query', query, '--json'], auth);
    const mirrorEnv = { PATH: env.PATH, HOME: directory, GH_HOST: 'github.com', GH_TOKEN: env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN };
    const readTarget = async () => {
      const pr = runJson('gh', ['pr', 'view', String(scope.priorMirror.pullRequest), '--repo',
        publication.repository, '--json', 'number,headRefName,headRefOid,state,isDraft,headRepository,headRepositoryOwner'], mirrorEnv);
      check(pr.headRepository?.nameWithOwner === publication.repository
        && pr.headRepositoryOwner?.login === publication.repository.split('/')[0], 'SALESFORCE_NOM_B_MIRROR_TARGET_CHANGED');
      return { pullRequest: pr.number, branch: pr.headRefName, head: pr.headRefOid, state: pr.state, isDraft: pr.isDraft };
    };
    await own();
    preflightSharedMirrorPublication();
    const target = await readTarget();
    const mirrorCheckpoint = continuation.checkpoints.get('shared_mirror:publication');
    const changedPaths = [publication.targetRoot + '/' + body, publication.manifestPath];
    check(target.pullRequest === scope.priorMirror.pullRequest && target.isDraft === true && target.state === 'OPEN'
      && (!continuation.prepared || continuation.prepared.payload.data.mirrorBranch === target.branch),
    'SALESFORCE_NOM_B_MIRROR_BASELINE_CHANGED');
    if (mirrorCheckpoint) {
      const successor = readSharedMirrorSuccessor({ pullRequest: target.pullRequest, parent: pin.mirrorHead, files: changedPaths });
      check(successor.commit === target.head && (mirrorCheckpoint.outcome !== 'resolved' || mirrorCheckpoint.mirror?.commit === target.head),
        'SALESFORCE_NOM_B_MIRROR_SUCCESSOR_CHANGED');
    } else {
      check(target.head === pin.mirrorHead, 'SALESFORCE_NOM_B_MIRROR_BASELINE_CHANGED');
    }
    provider.verifyIdentity(devee);
    provider.verifyIdentity(qat);
    const evidence = verifyNomBQatContinuationJournal({ ...original, githubActionsActorId: 41898282,
      mirror: { number: target.pullRequest, state: 'open', draft: true, head: { sha: pin.mirrorHead } },
      reports: { deveeBootstrap: provider.report(devee, pin.deveeBootstrap), deveeValidation: provider.report(devee, pin.deveeValidation),
        deveeDeployment: provider.report(devee, pin.deveeDeployment), qatBootstrap: provider.report(qat, pin.qatBootstrap) } });
    const author = sfQuery(qat, `SELECT Id FROM User WHERE Username = '${qat.username}' LIMIT 2`);
    check(author.status === 0 && author.result?.done === true && author.result.records?.length === 1,
      'SALESFORCE_NOM_B_QAT_USER_CHANGED');
    const diagnostic = verifyNomBQatDiagnostic({ report: provider.report(qat, pin.qatDiagnostic), identity: qat,
      authorId: author.result.records[0].Id, manifestSha256: sha(readFileSync(manif('qat-diagnostic'))),
      invoiceBodySha256: sha(readFileSync(join(candidate, root, body))) });
    const locator = { pullRequest: target.pullRequest, branch: target.branch, parent: pin.mirrorHead };
    const baselineMetadataRoot = join(old, root);
    const metadataRoot = join(candidate, root);
    const baselineProofResolver = inventory => {
      check(inventory.sourceTreeHash === scope.priorMirror.ownedSourceSha256, 'SALESFORCE_NOM_B_MIRROR_BASELINE_CHANGED');
      return { sourceTreeHash: inventory.sourceTreeHash, releaseMode: 'reviewed-prior-inventory-readback', deploymentJobId: null };
    };
    if (!mirrorCheckpoint) {
      executeSharedMirror({ mode: 'check', metadataRoot: baselineMetadataRoot, proofResolver: baselineProofResolver,
        assertPublicationCurrent: unchanged, expectedHead: { pullRequest: locator.pullRequest, commit: locator.parent } });
    }
    const beforeQat = oldPlan.nativeInventories.qat.bootstrap;
    const read = (environment, archive, review, expected) =>
      verifyReviewedOrgInventory({ provider: archive, environment, plan: review, expected });
    if (!continuation.checkpoints.has('qat:deployment')) await read(qat, oldProvider, oldPlan, beforeQat);
    if (!continuation.checkpoints.has('qat:validation')) {
      const wantQat = provider.prepareValidation(qat, plan);
      try {
        check(wantQat.packageSha256 === scope.convertedPackageSha256, 'SALESFORCE_NOM_B_QAT_PACKAGE_CHANGED');
      } finally {
        wantQat.cleanup();
      }
    }
    const state = { runId: ownership.runId, dispatcherSha: ownership.dispatcherSha, controllerSha: scope.controllerSha,
      candidateSha: scope.candidateSha, fingerprint: scope.reviewedFingerprint, environment: scope.decision.environment };
    const prepared = continuation.prepared ?? await journal.append('release.prepared', { ...state, mirrorBranch: locator.branch,
      originalClosure: evidence.resolvedOriginalClosure, qatDiagnostic: diagnostic.job, ownerDigest: await own() }, { expectedPreviousHash: null });
    if (continuation.prepared) {
      const resumedFrom = chainAtEntry.at(-1).payload.recordHash;
      await journal.append('repair.attempted', { ...state, ownerDigest: await own(), repair: 'nom-b-qat-sandbox-continuation',
        previousRunId: continuation.previous.runId, resumedFrom }, { expectedPreviousHash: resumedFrom });
    }


    const apply = ({ target, deploymentProvider, deploymentPlan, before, after, packageSha256, verifyMirror }) =>
      applyExactReviewedMetadata({
        journal: { checkpoint: entry => journal.checkpoint(entry),
          readSalesforceCheckpoints: async fingerprint => (await journal.readSalesforceCheckpoints(fingerprint))
            .filter(row => row.stage === target.key) },
        provider: { ...deploymentProvider, report: (...args) => normalizeRoutineSalesforceReport(deploymentProvider.report(...args)) },
        environment: target, plan: deploymentPlan, fingerprint: scope.reviewedFingerprint,
        assertOwner: async () => {
          const ownerDigest = await own();
          verifyMirror?.();
          const native = sfQuery(target, "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2", true);
          check(native.status === 0 && native.result?.done === true && native.result.totalSize === 0
            && native.result.records?.length === 0, 'SALESFORCE_NOM_B_OTHER_DEPLOYMENT_ACTIVE');
          return ownerDigest;
        },
        readInventory: async phase => (phase === 'before'
          ? await read(target, oldProvider, oldPlan, before)
          : await read(target, provider, plan, after)).inventoryHash,
        beforeDigest: before.inventoryHash, afterDigest: after.inventoryHash, packageSha256,
        expected: deploymentPlan.manifest, now: () => new Date(), reportTerminalValidation: true, beforeQuickDeploy: verifyMirror,
      });
    const deveeResult = await apply({ target: devee, deploymentProvider: small, deploymentPlan: supplement.plan,
      before: oldPlan.nativeInventories.devee.final, after: plan.nativeInventories.devee.final,
      packageSha256: '5aaa3ef0775d2e47dfb41c69c40d6a8c20ca795594acceae32a4fd7d5f07eb0c' });
    const proofResolver = inventory => {
      check(inventory.sourceTreeHash === scope.ownedSourceSha256 && deveeResult.inventoryDigest === plan.nativeInventories.devee.final.inventoryHash,
        'SALESFORCE_NOM_B_MIRROR_SOURCE_CHANGED');
      return { sourceTreeHash: inventory.sourceTreeHash, deploymentJobId: deveeResult.deploymentJob, releaseMode: 'reviewed-composite-devee-inventory-v1' };
    };
    const mirror = await publishSalesforceMetadataMirror({ journal, fingerprint: scope.reviewedFingerprint, locator,
      changedPaths, metadataRoot, proofResolver,
      baselineMetadataRoot, baselineProofResolver, assertOwner: own, assertPublicationCurrent: unchanged, transport: { readTarget } });
    const verifyMirror = () => assertSharedMirrorHead({ pullRequest: locator.pullRequest, commit: mirror.commit });
    const qatResult = await apply({ target: qat, deploymentProvider: provider, deploymentPlan: plan,
      before: beforeQat, after: plan.nativeInventories.qat.final, packageSha256: scope.convertedPackageSha256, verifyMirror });
    verifyMirror();
    const chain = await journal.read();
    check(chain[0]?.id === prepared.id && pendingOperations(chain).length === 0
      && !chain.some(row => row.payload.data.stage === 'production'), 'SALESFORCE_NOM_B_SANDBOX_JOURNAL_REFUSED');
    return journal.append('release.complete', {
      ...state, state: 'salesforce_nom_b_schema_sandbox_verified', ownerDigest: await own(),
      adopted: { originalClosure: pin.originalClosure, deveeBridge: pin.deveeDeployment, qatBootstrap: pin.qatBootstrap, qatDiagnostic: diagnostic.job },
      devee: { bootstrap: pin.deveeBootstrap, validation: deveeResult.validationJob, deployment: deveeResult.deploymentJob },
      qat: { bootstrap: pin.qatBootstrap, validation: qatResult.validationJob, deployment: qatResult.deploymentJob },
      mirror: { pullRequest: locator.pullRequest, commit: mirror.commit },
    }, { expectedPreviousHash: chain.at(-1).payload.recordHash });
  } finally {
    try {
      if (originalCheckout) git(candidate, ['worktree', 'remove', '--force', old]);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }
}
