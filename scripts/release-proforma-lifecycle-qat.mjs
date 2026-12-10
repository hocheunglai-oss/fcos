import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FCOS_CONNECTION_POLICY, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror, sourceInventory } from './sync-salesforce-shared-repository.mjs';
import { canonical, digest, isDigest, requireCondition as check } from './lib/rapid-release/contract.mjs';
import { applyExactReviewedMetadata } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { verifyProformaDateDeveeGithub, withProtectedProformaSandboxOwner } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { liveSha } from './lib/rapid-release/proforma-date-devee-source.mjs';
import { assertProformaLifecycleNativeInventory } from './lib/rapid-release/proforma-lifecycle-inventory.mjs';
import { prepareLifecyclePromotionSource, readLifecyclePromotionPrerequisite } from './lib/rapid-release/proforma-lifecycle-promotion-source.mjs';
import { fetchReviewedMirrorCommit, reviewedMirrorEnvironment } from './lib/rapid-release/proforma-pdf-mirror-source.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { publishSalesforceMetadataMirror } from './lib/rapid-release/salesforce-metadata-release-mirror.mjs';

const workflow = '.github/workflows/fcos-proforma-lifecycle-qat.yml';
const releaseId = 'salesforce-buyer-proforma-lifecycle-qat';
const { publication } = FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce');
const id = value => /^[1-9]\d*$/u.test(value || '') && Number.isSafeInteger(Number(value));

function command(program, args, cwd, env, timeout = 45_000) {
  return JSON.parse(execFileSync(program, args, { cwd, env, timeout, encoding: 'utf8',
    maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'pipe'] }) || 'null');
}

function sf(args, cwd, auth, timeout) {
  const response = command('sf', [...args, '--json'], cwd, auth, timeout);
  check(response?.status === 0, 'PROFORMA_LIFECYCLE_QAT_NATIVE_READ_FAILED');
  return response.result;
}

function retrieveInventory({ directory, source, environment, auth, phase }) {
  const project = mkdtempSync(join(directory, 'native-inventory-'));
  try {
    for (const file of ['sfdx-project.json', 'package.xml']) cpSync(join(source.cwd, file), join(project, file));
    mkdirSync(join(project, 'force-app'));
    const result = sf(['project', 'retrieve', 'start', '--target-org', environment.alias, '--manifest', 'package.xml',
      '--target-metadata-dir', 'native', '--unzip', '--wait', '5'], project, auth, 330_000);
    check(result.done === true && result.success === true && result.status === 'Succeeded'
      && /^09S[A-Za-z0-9]{15}$/u.test(result.id), 'PROFORMA_LIFECYCLE_QAT_NATIVE_RETRIEVAL_FAILED');
    const root = join(project, 'native');
    const manifests = readdirSync(root, { recursive: true }).filter(path => path.endsWith('package.xml'));
    check(manifests.length === 1 && /^(?:unpackaged\/){1,2}package\.xml$/u.test(manifests[0]),
      'PROFORMA_LIFECYCLE_QAT_NATIVE_MANIFEST_CHANGED');
    return assertProformaLifecycleNativeInventory({ directory: join(root, manifests[0].slice(0, -'package.xml'.length)),
      phase, messages: result.messages || [] }).inventoryDigest;
  } finally {
    rmSync(project, { recursive: true, force: true });
  }
}

function assertDeveeJobs(provider, environment, devee, plan) {
  for (const [id, checkOnly] of [[devee.validation, true], [devee.quickDeploy, false]]) {
    const report = provider.report(environment, id);
    const actual = report.details?.componentSuccesses?.filter(item => item.fullName !== 'package.xml');
    check(report.id === id && report.status === 'Succeeded' && report.done === true && report.success === true
      && report.checkOnly === checkOnly && Number(report.numberComponentErrors) === 0 && Number(report.numberTestErrors) === 0
      && actual?.every(item => item.success === true && item.deleted === false)
      && canonical(actual.map(item => item.componentType + ':' + item.fullName).sort()) === canonical([...plan.manifest].sort())
      && (!checkOnly || Number(report.numberTestsCompleted) >= plan.binding.testPlan.minimumTests),
    'PROFORMA_LIFECYCLE_QAT_DEVEE_JOB_CHANGED');
  }
}

async function readJournal(journal, fingerprint) {
  const chain = await journal.read();
  check(chain.every(({ payload: { event, data } }, index) => event === 'release.prepared' && index === 0
    || event === 'salesforce.checkpoint' && data.fingerprint === fingerprint
      && (data.stage === 'shared_mirror' && data.operation === 'publication'
        || data.stage === 'qat' && ['validation', 'deployment'].includes(data.operation))),
  'PROFORMA_LIFECYCLE_QAT_JOURNAL_CHANGED');
  check(pendingOperations(chain).every(({ data }) => data.stage === 'shared_mirror' ? data.mirrorIntent : data.job?.id),
    'PROFORMA_LIFECYCLE_QAT_ORIGINAL_OPERATION_REQUIRED');
  await journal.assertNoUnresolvedOtherRelease();
  return chain;
}

async function run(args, env, cwd) {
  check(!args.length || args.length === 1 && args[0] === '--journal-preflight', 'PROFORMA_LIFECYCLE_QAT_COMMAND_REFUSED');
  check(id(env.FCOS_PROFORMA_LIFECYCLE_DESKTOP_RECEIPT) && isDigest(env.FCOS_PROFORMA_LIFECYCLE_QAT_SCOPE),
    'PROFORMA_LIFECYCLE_QAT_DESKTOP_RECEIPT_REQUIRED');
  const desktopReceipt = Number(env.FCOS_PROFORMA_LIFECYCLE_DESKTOP_RECEIPT);
  const github = githubClient({ token: env.GITHUB_TOKEN, actions: true, candidateSha: liveSha });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const reviewed = await readLifecyclePromotionPrerequisite(github, desktopReceipt);
  const review = { kind: releaseId + '/v1', revision: env.GITHUB_SHA, ...reviewed };
  const fingerprint = digest(review);
  check(fingerprint === env.FCOS_PROFORMA_LIFECYCLE_QAT_SCOPE, 'PROFORMA_LIFECYCLE_QAT_SCOPE_CHANGED');
  const journal = new DeploymentJournal({ github, releaseId, manifestHash: fingerprint,
    actorIds: [41898282], otherReleaseActorIds: [41898282, 265701760] });
  await readJournal(journal, fingerprint);
  if (args.length) {
    check(!Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_')
      || key.startsWith('FCOS_RAPID_DATABASE_') || key === 'FCOS_RAPID_SUPABASE_ACCESS_TOKEN'),
    'PROFORMA_LIFECYCLE_QAT_PREFLIGHT_CREDENTIAL_SCOPE');
    return { fingerprint, review };
  }
  const scope = { workflow, job: 'qat', fingerprint, sandboxMirrorAndQat: true,
    title: 'FCOS buyer proforma lifecycle mirror and QAT ' + fingerprint,
    approval: 'Approve FCOS buyer proforma lifecycle mirror and QAT scope ' + fingerprint };
  return withProtectedProformaSandboxOwner({ env, cwd, scope, execute: async ({ runId, handoverId, assertOwner, ownerDigest }) => {
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-proforma-lifecycle-qat-'));
    try {
      const mirrorEnv = reviewedMirrorEnvironment(env);
      const gh = path => command('gh', ['api', path], cwd, mirrorEnv);
      const account = gh('/user');
      const repo = gh('/repos/' + publication.repository);
      check(account.id === publication.requiredAccountId && account.login === publication.requiredAccount
        && repo.full_name === publication.repository && repo.id === 1318388488 && repo.permissions?.push === true,
      'PROFORMA_LIFECYCLE_QAT_MIRROR_IDENTITY_CHANGED');
      const readTarget = () => {
        const native = gh('/repos/' + publication.repository + '/pulls/' + review.mirror.pullRequest);
        check(native.base.repo.id === 1318388488 && native.head.repo.id === 1318388488,
          'PROFORMA_LIFECYCLE_QAT_MIRROR_IDENTITY_CHANGED');
        return { pullRequest: native.number, branch: native.head.ref, head: native.head.sha,
          state: native.state.toUpperCase(), isDraft: native.draft };
      };
      const chain = await readJournal(journal, fingerprint);
      const bound = { review, fingerprint, handoverId };
      if (chain.length) {
        check(Object.entries(bound).every(([key, value]) => canonical(chain[0].payload.data[key]) === canonical(value)),
          'PROFORMA_LIFECYCLE_QAT_ORIGINAL_SCOPE_CHANGED');
      }
      const mirrorCheckout = fetchReviewedMirrorCommit(directory, review.mirror.commit, mirrorEnv);
      const prepared = prepareLifecyclePromotionSource({ cwd, mirrorCheckout, directory: join(directory, 'reviewed') });
      const { source } = prepared;
      const auth = authenticateHostedSalesforce({ cwd: source.cwd, directory, sandboxOnly: true, env: { ...env, HOME: directory } });
      const devee = fcosSalesforceEnvironment('devee'), qat = fcosSalesforceEnvironment('qat');
      const provider = cliSalesforceProvider({ cwd: source.cwd, commandEnvironment: auth });
      provider.verifyIdentity(devee);
      provider.verifyIdentity(qat);
      const inventory = (environment, phase) => retrieveInventory({ directory, source, environment, auth, phase });
      assertDeveeJobs(provider, devee, review.devee, source.plan);
      check(inventory(devee, 'after') === review.afterDigest, 'PROFORMA_LIFECYCLE_QAT_DEVEE_INSTALL_CHANGED');
      if (!chain.length) {
        check(inventory(qat, 'before') === review.beforeDigest, 'PROFORMA_LIFECYCLE_QAT_PREIMAGE_CHANGED');
        check(await assertOwner() === ownerDigest, 'PROFORMA_LIFECYCLE_QAT_OWNER_CHANGED');
        await journal.append('release.prepared', { ...bound, runId, ownerDigest }, { expectedPreviousHash: null });
      }
      const assertCurrentOwner = async () => {
        const current = await assertOwner();
        check(current === ownerDigest, 'PROFORMA_LIFECYCLE_QAT_OWNER_CHANGED');
        return current;
      };
      const checkSource = () => check(sourceInventory(prepared.metadataRoot).sourceTreeHash === review.mirror.after,
        'PROFORMA_LIFECYCLE_QAT_SOURCE_CHANGED');
      const proof = (sourceTreeHash, deploymentJobId) => inventory => {
        check(inventory.sourceTreeHash === sourceTreeHash, 'PROFORMA_LIFECYCLE_QAT_MIRROR_SOURCE_CHANGED');
        return { sourceTreeHash, deploymentJobId, releaseMode: 'reviewed-composite-devee-inventory-v1' };
      };
      const mirror = await publishSalesforceMetadataMirror({ journal, fingerprint, metadataRoot: prepared.metadataRoot,
        baselineMetadataRoot: prepared.baselineRoot, changedPaths: prepared.changedPaths, assertOwner: assertCurrentOwner,
        assertPublicationCurrent: checkSource, locator: { pullRequest: review.mirror.pullRequest, branch: readTarget().branch, parent: review.mirror.commit },
        proofResolver: proof(review.mirror.after, review.devee.quickDeploy),
        baselineProofResolver: proof(review.mirror.before, review.mirror.baselineDeveeJob), transport: { readTarget } });
      const verifyMirror = () => executeSharedMirror({ mode: 'check', metadataRoot: prepared.metadataRoot,
        expectedHead: { pullRequest: mirror.pullRequest, commit: mirror.commit },
        proofResolver: proof(review.mirror.after, review.devee.quickDeploy), assertPublicationCurrent: checkSource });
      verifyMirror();
      const qatResult = await applyExactReviewedMetadata({
        journal: { checkpoint: input => journal.checkpoint(input),
          readSalesforceCheckpoints: async hash => (await journal.readSalesforceCheckpoints(hash)).filter(row => row.stage === 'qat') },
        provider, environment: qat, plan: source.plan, fingerprint, beforeDigest: review.beforeDigest, afterDigest: review.afterDigest,
        expected: source.plan.manifest, packageSha256: review.packageSha256, now: () => new Date(), reportTerminalValidation: true,
        readInventory: phase => inventory(qat, phase), assertOwner: async () => {
          const current = await assertCurrentOwner();
          const head = readTarget();
          check(head.pullRequest === mirror.pullRequest && head.branch === mirror.branch && head.head === mirror.commit
            && head.state === 'OPEN' && head.isDraft, 'PROFORMA_LIFECYCLE_QAT_MIRROR_HEAD_CHANGED');
          const quiet = sf(['data', 'query', '--target-org', qat.alias, '--use-tooling-api', '--query',
            "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2"], source.cwd, auth);
          check(quiet.done && quiet.totalSize === 0 && quiet.records.length === 0, 'PROFORMA_LIFECYCLE_QAT_OTHER_DEPLOYMENT_ACTIVE');
          return current;
        },
      });
      verifyMirror();
      await assertCurrentOwner();
      check(!pendingOperations(await readJournal(journal, fingerprint)).length, 'PROFORMA_LIFECYCLE_QAT_UNRESOLVED_OPERATION');
      const receipt = await journal.append('release.waiting', { ...bound, runId, ownerDigest, mirror, qat: qatResult,
        state: 'awaiting_exact_production_approval' });
      return { receiptId: receipt.id, mirror, qat: qatResult };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } });
}

run(process.argv.slice(2), process.env, process.cwd()).then(result => console.log(JSON.stringify(result))).catch(error => {
  const reason = error.code || error.message;
  console.error(/^PROFORMA_[A-Z0-9_]+$/u.test(reason) ? reason : 'PROFORMA_LIFECYCLE_QAT_REFUSED');
  process.exitCode = 1;
});
