import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror, readSharedMirrorSuccessor, sourceInventory } from './sync-salesforce-shared-repository.mjs';
import { digest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { applyExactReviewedMetadata } from './lib/rapid-release/exact-reviewed-metadata-operations.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { withProtectedProformaSandboxOwner, verifyProformaDateDeveeGithub } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { liveSha, prepareProformaDateSource } from './lib/rapid-release/proforma-date-devee-source.mjs';
import { readDeveeDrift } from './lib/rapid-release/proforma-pdf-devee-drift.mjs';
import { readMirrorInputs } from './lib/rapid-release/proforma-pdf-mirror-source.mjs';
import { prepareProformaPdfPromotionSource } from './lib/rapid-release/proforma-pdf-promotion-source.mjs';
import { closeOriginalPdfQatFailure, readOriginalPdfQatJournal, originalPdfQatFailure as original } from './lib/rapid-release/proforma-pdf-qat-failure.mjs';
import { fixtureCandidate, fixtureComponents, fixtureSourceDigest, prepareProformaPdfFixtureSource } from './lib/rapid-release/proforma-pdf-qat-fixture-source.mjs';
import { fixtureInventoryTargetDigest, readProformaPdfFixtureInventory } from './lib/rapid-release/proforma-pdf-qat-fixture-inventory.mjs';
import { proformaPdfTestPlan } from './lib/rapid-release/proforma-pdf-qat-receipt.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

const repo = '/repos/' + targets().repository;
const releaseId = 'salesforce-buyer-proforma-pdf-qat-fixture-recovery';
const exactPackage = {
  devee: '72fd7b2230ed1287cf1a3f257af9d0014168dbe5651c27200ab1ad90dd36539c',
  qat: '0304f46b8e37891194534b9a9c338e8a67596524c1973d659bf81cb28db876c2',
};
const fixtureValidation = '0AfHF000007OF6l0AG';
const fingerprint = digest({ original, liveSha, fixtureCandidate, fixtureSourceDigest, exactPackage, fixtureValidation, testPlan: proformaPdfTestPlan });
const scope = {
  workflow: '.github/workflows/fcos-proforma-pdf-qat-fixture-recovery.yml',
  title: 'FCOS buyer proforma PDF fixture recovery ' + fixtureCandidate,
  approval: 'Approve FCOS buyer proforma PDF fixture recovery in DEVEE, mirror and QAT for ' + fixtureCandidate,
  job: 'qat',
  sandboxMirrorAndQat: true,
  fingerprint,
};
const journalFor = (github, id, hash) => new DeploymentJournal({
  github, releaseId: id, manifestHash: hash, actorIds: [41898282], otherReleaseActorIds: [41898282, 265701760],
});
const oldMirror = { pullRequest: 9, commit: original.mirror };
const originalDeveeDateJob = '0AfHF000007OCoq0AG';
const oldMirrorSourceHash = '981b6539017d7b62354d66f65462995abefb53ba0d981ca1109027b65fac7251';
const mirrorPaths = [...fixtureComponents.map(item => 'src/' + item.files[0]), '.fcos-salesforce-mirror.json'].sort();
const sf = (args, cwd, env, timeout = 90_000, allowFailedReport = false) => {
  const result = spawnSync('sf', [...args, '--json'], { cwd, env, timeout, encoding: 'utf8',
    maxBuffer: 32 << 20, stdio: ['ignore', 'pipe', 'pipe'] });
  let reply;
  try { reply = JSON.parse(result.stdout); }
  catch { check(false, 'PROFORMA_PDF_FIXTURE_NATIVE_READ_FAILED'); }
  check(result.status === 0 && reply.status === 0
    || allowFailedReport && result.status === 1 && reply.result?.status === 'Failed',
  'PROFORMA_PDF_FIXTURE_NATIVE_READ_FAILED');
  return reply.result;
};

function requireQuietSandbox({ alias }, cwd, auth) {
  const result = sf(['data', 'query', '--use-tooling-api', '--target-org', alias, '--query',
    "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2"], cwd, auth);
  check(result.done === true && result.totalSize === 0 && result.records.length === 0, 'PROFORMA_PDF_FIXTURE_OTHER_DEPLOYMENT_ACTIVE');
}

async function execute(env, cwd) {
  return withProtectedProformaSandboxOwner({ env, cwd, scope, execute: async owner => {
    const { github, runId, revision, handoverId, ownerDigest, assertOwner } = owner;
    const journal = journalFor(github, releaseId, fingerprint);
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-proforma-pdf-fixture-'));
    try {
      const inputs = readMirrorInputs(directory, cwd, env);
      prepareProformaDateSource({ cwd, directory: join(directory, 'date') });
      const base = prepareProformaPdfPromotionSource({ cwd, directory: join(directory, 'base'), ...inputs });
      const auth = authenticateHostedSalesforce({ directory, cwd: base.plan.cwd, sandboxOnly: true, env: { ...env, HOME: directory } });
      const devee = fcosSalesforceEnvironment('devee'), qat = fcosSalesforceEnvironment('qat');
      const provider = cliSalesforceProvider({ cwd: base.plan.cwd, commandEnvironment: auth });
      provider.verifyIdentity(devee);
      provider.verifyIdentity(qat);
      readDeveeDrift({ source: base, directory, environment: devee, auth, retrieve: sf });
      check(sourceInventory(base.postRoot).sourceTreeHash === oldMirrorSourceHash,
        'PROFORMA_PDF_FIXTURE_ORIGINAL_MIRROR_SOURCE_CHANGED');
      const prepared = prepareProformaPdfFixtureSource({ cwd, directory: join(directory, 'recovery'), originalSource: base });
      const inventory = (stage, phase) => readProformaPdfFixtureInventory({ directory, source: prepared,
        environment: stage === 'devee' ? devee : qat, auth, stage, phase, cwd }).inventoryDigest;
      // The historical closeout hashed the report from the protected checkout.
      // Salesforce CLI adds local file paths based on the working directory.
      const oldReport = sf(['project', 'deploy', 'report', '--target-org', qat.alias, '--job-id', original.validationJob],
        cwd, auth, 90000, true);
      const closeout = await closeOriginalPdfQatFailure(github, oldReport, assertOwner);
      await journal.assertNoUnresolvedOtherRelease();

      const before = await journal.read();
      const intent = before[0];
      const binding = { revision, handoverId, fingerprint, candidate: fixtureCandidate, baseline: liveSha, oldMirror, closeout,
        originalValidation: original.validationJob, fixtureValidation, sourceHash: sourceInventory(prepared.mirrorRoot).sourceTreeHash };
      check(!before.some(row => row.payload.event === 'release.waiting') && before.every(({ payload: { event, data } }) =>
        event === 'release.prepared'
        || event === 'salesforce.checkpoint' && data.fingerprint === fingerprint
        && (['devee', 'qat'].includes(data.stage) && ['validation', 'deployment'].includes(data.operation)
          || data.stage === 'shared_mirror' && data.operation === 'publication')), 'PROFORMA_PDF_FIXTURE_JOURNAL_SCOPE_CHANGED');
      if (intent) {
        check(intent.payload.event === 'release.prepared'
          && digest(Object.fromEntries(Object.keys(binding).map(key => [key, intent.payload.data[key]]))) === digest(binding),
        'PROFORMA_PDF_FIXTURE_INTENT_CHANGED');
      } else {
        await inventory('devee', 'before');
        await inventory('qat', 'before');
        await assertOwner();
        await journal.append('release.prepared', { ...binding, runId, ownerDigest }, { expectedPreviousHash: null });
      }

      const checkpoints = stage => async value => (await journal.readSalesforceCheckpoints(value)).filter(row => row.stage === stage);
      const executeSandbox = async environment => {
        const stage = environment.key;
        const plan = prepared.plans[stage];
        plan.binding.testPlan = proformaPdfTestPlan;
        const stageProvider = cliSalesforceProvider({ cwd: plan.cwd, commandEnvironment: auth });
        return applyExactReviewedMetadata({ journal: { checkpoint: input => journal.checkpoint(input),
          readSalesforceCheckpoints: checkpoints(stage) }, provider: stageProvider, environment, plan, fingerprint,
        readInventory: phase => inventory(stage, phase), expected: plan.manifest,
        beforeDigest: fixtureInventoryTargetDigest(stage, 'before'), afterDigest: fixtureInventoryTargetDigest(stage, 'after'),
        packageSha256: exactPackage[stage], now: () => new Date(), assertOwner: async () => {
          const proof = await assertOwner();
          requireQuietSandbox(environment, plan.cwd, auth);
          return proof;
        } });
      };
      const deveeResult = await executeSandbox(devee);
      const verifySource = () => check(sourceInventory(prepared.mirrorRoot).sourceTreeHash === binding.sourceHash,
        'PROFORMA_PDF_FIXTURE_MIRROR_SOURCE_CHANGED');
      const mirror = (mode, expectedHead, prior = false) => executeSharedMirror({
        mode, expectedHead, metadataRoot: prior ? base.postRoot : prepared.mirrorRoot,
        assertPublicationCurrent: verifySource, proofResolver: checked => {
          check(checked.sourceTreeHash === (prior ? oldMirrorSourceHash : binding.sourceHash),
            'PROFORMA_PDF_FIXTURE_MIRROR_INVENTORY_CHANGED');
          return { sourceTreeHash: checked.sourceTreeHash, releaseMode: 'reviewed-composite-devee-inventory-v1',
            deploymentJobId: prior ? originalDeveeDateJob : deveeResult.deploymentJob };
        },
      });
      const saveMirror = record => journal.checkpoint({ fingerprint, stage: 'shared_mirror', operation: 'publication', record });
      const [saved] = await checkpoints('shared_mirror')(fingerprint);
      const readSuccessor = () => readSharedMirrorSuccessor({ pullRequest: oldMirror.pullRequest, parent: oldMirror.commit, files: mirrorPaths });
      let mirrorTarget;
      if (saved?.outcome === 'resolved') mirrorTarget = saved.mirror;
      else if (saved) mirrorTarget = readSuccessor();
      else {
        mirror('check', oldMirror, true);
        await saveMirror({ status: 'submitting', ownerDigest: await assertOwner(), expectedHead: oldMirror.commit, changedScope: digest(mirrorPaths) });
        try {
          const result = mirror('publish', oldMirror);
          check(result.changed, 'PROFORMA_PDF_FIXTURE_MIRROR_NO_CHANGE');
          mirrorTarget = { pullRequest: oldMirror.pullRequest, commit: result.commit };
        } catch { mirrorTarget = readSuccessor(); }
      }
      const verifiedMirror = mirror('check', mirrorTarget);
      if (saved?.outcome !== 'resolved') {
        await assertOwner();
        await saveMirror({ status: 'Succeeded', result: verifiedMirror });
      }
      const qatResult = await executeSandbox(qat);
      mirror('check', mirrorTarget);
      await inventory('devee', 'after');
      await assertOwner();
      check(!pendingOperations(await journal.read()).length, 'PROFORMA_PDF_FIXTURE_UNRESOLVED_OPERATION');
      const receipt = await journal.append('release.waiting', { ...binding, runId, ownerDigest,
        state: 'awaiting_exact_production_approval', devee: deveeResult, qat: qatResult, mirror: mirrorTarget });
      return { receiptId: receipt.id, mirror: mirrorTarget, devee: deveeResult, qat: qatResult };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } });
}

async function main(args, env, cwd) {
  check(args.length === 0 || args.length === 1 && args[0] === '--journal-preflight', 'PROFORMA_PDF_FIXTURE_COMMAND_REFUSED');
  if (!args.length) return execute(env, cwd);
  const github = githubClient({ token: env.GITHUB_TOKEN, actions: true, candidateSha: liveSha });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const originalChain = await readOriginalPdfQatJournal(github);
  check(originalChain.terminal, 'PROFORMA_PDF_FIXTURE_ORIGINAL_CLOSEOUT_REQUIRED');
  const records = await journalFor(github, releaseId, fingerprint).read();
  check(!records.some(row => row.payload.event === 'release.waiting')
    && pendingOperations(records).every(({ data }) => data.stage === 'shared_mirror' || data.job?.id),
  'PROFORMA_PDF_FIXTURE_ORIGINAL_OPERATION_REQUIRED');
  return { fingerprint, candidate: fixtureCandidate, originalRun: original.runId, originalHead: originalChain.records.at(-1).payload.recordHash };
}

main(process.argv.slice(2), process.env, process.cwd()).then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(/^PROFORMA_[A-Z0-9_]+$/u.test(error.code || error.message) ? error.code || error.message : 'PROFORMA_PDF_FIXTURE_RECOVERY_REFUSED');
  process.exitCode = 1;
});
