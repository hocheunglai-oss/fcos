import { execFileSync } from 'node:child_process';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment, FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror, preflightSharedMirrorPublication, readSharedMirrorSuccessor, sourceInventory } from './sync-salesforce-shared-repository.mjs';
import { digest, requireCondition as check } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { prepareProformaDateSource, liveSha } from './lib/rapid-release/proforma-date-devee-source.mjs';
import { withProtectedProformaSandboxOwner, verifyProformaDateDeveeGithub } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { readProformaPdfDatePrerequisite } from './lib/rapid-release/proforma-pdf-adoption.mjs';
import { assertProformaPdfDeveeLineage, inventoryPinDigest, inventoryPins, readProformaPdfNativeInventory } from './lib/rapid-release/proforma-pdf-inventory.mjs';
import { candidateSha, mirrorHead, prepareProformaPdfPromotionSource, sourceFingerprint } from './lib/rapid-release/proforma-pdf-promotion-source.mjs';
import { prepareProformaPdfQat } from './lib/rapid-release/proforma-pdf-qat-operations.mjs';

const releaseId = 'salesforce-buyer-proforma-pdf-qat';
const { publication } = FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce');
const baselineSourceHash = 'f93d93441e615cf367fe90fdb35377cd67b06c7b0397812ccfa707f16a0c2269';
const testPlan = { level: 'RunSpecifiedTests', minimumTests: 56, tests: [
  'FcosNativeInvoiceControllerTest', 'FcosBuyerInvoiceValuationV2Test', 'FcosBuyerInvoiceEurV2Test',
  'FcosBuyerInvoiceHkdV2Test', 'FcosTradeProformaServiceTest', 'FcosSupplierInvoiceValuationV2Test',
  'FcosNativeInvoiceValuationV2Test', 'InvoiceControllerTest', 'FcosNativeEntryIntegrationTest', 'InvoiceReplacementTest',
] };
const desktop = Object.freeze({
  pdfDigest: '2022cdd697ef2399b70ef21360b2a37ac1e56cfdc37a8e956d8c40e486e2ed6b',
  dateReceiptId: 8433883992,
  verifiedPageCount: 1,
  temporarySettingsAndAccessRestored: true,
});
const fingerprint = digest({ liveSha, sourceFingerprint, inventoryPinDigest, baselineSourceHash, testPlan, desktop });
const scope = {
  workflow: '.github/workflows/fcos-proforma-pdf-qat.yml',
  title: 'FCOS buyer proforma PDF mirror and QAT ' + candidateSha,
  job: 'qat',
  approval: 'Approve FCOS buyer proforma PDF mirror and QAT for ' + candidateSha + ' from ' + liveSha,
  sandboxMirrorAndQat: true,
  fingerprint,
};
const oldMirror = { pullRequest: 9, commit: mirrorHead };
const journalFor = github => new DeploymentJournal({
  github, releaseId, manifestHash: fingerprint, actorIds: [41898282], otherReleaseActorIds: [41898282, 265701760],
});
const command = (program, args, cwd, env, timeout = 90_000) => execFileSync(program, args, {
  cwd, env, encoding: 'utf8', maxBuffer: 32 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'], timeout,
});
const parseSf = (args, cwd, auth, timeout) => {
  const reply = JSON.parse(command('sf', [...args, '--json'], cwd, auth, timeout));
  check(reply.status === 0, 'PROFORMA_PDF_NATIVE_READ_FAILED');
  return reply.result;
};
const query = (env, soql, cwd, auth) => {
  const result = parseSf(['data', 'query', '--use-tooling-api', '--target-org', env.alias, '--query', soql], cwd, auth);
  check(result.done === true && result.totalSize === result.records?.length, 'PROFORMA_PDF_NATIVE_QUERY_INCOMPLETE');
  return result.records;
};

async function readJournal(journal) {
  await journal.assertNoUnresolvedOtherRelease();
  const chain = await journal.read();
  check(chain.every(({ payload: { event, data } }) =>
    ['release.prepared', 'release.waiting'].includes(event)
    || event === 'salesforce.checkpoint' && data.fingerprint === fingerprint && (
      data.stage === 'shared_mirror' && data.operation === 'publication'
      || data.stage === 'qat' && ['validation', 'deployment'].includes(data.operation))),
  'PROFORMA_PDF_QAT_JOURNAL_SCOPE_CHANGED');
  check(!chain.some(row => row.payload.event === 'release.waiting'), 'PROFORMA_PDF_QAT_ALREADY_COMPLETE');
  return chain;
}

function readMirrorInputs(directory, cwd, env) {
  const mirrorEnv = { PATH: env.PATH, HOME: env.HOME, GH_HOST: 'github.com', GH_TOKEN: env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN,
    GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', GIT_TERMINAL_PROMPT: '0' };
  const repo = publication.repository;
  const tree = command('gh', ['api', 'repos/' + repo + '/git/trees/' + mirrorHead + '?recursive=1'], cwd, mirrorEnv);
  const mirrorTreeFile = join(directory, 'mirror-tree.json');
  writeFileSync(mirrorTreeFile, tree, { flag: 'wx' });
  const mirrorCwd = join(directory, 'mirror');
  mkdirSync(mirrorCwd);
  command('git', ['init', '--quiet'], mirrorCwd, mirrorEnv);
  command('git', ['-c', 'credential.helper=', '-c', 'credential.https://github.com.helper=!gh auth git-credential',
    'fetch', '--quiet', '--depth=1', 'https://github.com/' + repo + '.git', mirrorHead], mirrorCwd, mirrorEnv);
  check(command('git', ['rev-parse', 'FETCH_HEAD'], mirrorCwd, mirrorEnv).trim() === mirrorHead,
    'PROFORMA_PDF_IMMUTABLE_MIRROR_FETCH_CHANGED');
  return { mirrorTreeFile, mirrorCwd };
}

function readDeveeDrift(source, directory, devee, auth) {
  const root = join(directory, 'devee-drift');
  const result = parseSf(['project', 'retrieve', 'start', '--target-org', devee.alias,
    '--metadata', 'ApexClass:StemTriggerHandler', '--metadata', 'ApexTrigger:StemTrigger',
    '--output-dir', root, '--wait', '5'], source.plan.cwd, auth, 330_000);
  check(result.success === true && result.done === true && !result.messages?.length, 'PROFORMA_PDF_DEVEE_DRIFT_READ_FAILED');
  for (const [file, expected] of Object.entries(source.nativeDrift)) {
    const bytes = readFileSync(join(root, file));
    // Compare the LF source representation used by the protected mirror.
    check(Buffer.from(bytes.toString('utf8')).equals(bytes), 'PROFORMA_PDF_DEVEE_DRIFT_ENCODING_CHANGED');
    const output = Buffer.from(bytes.toString('utf8').replace(/\r\n/gu, '\n'));
    check(digest(output) === expected, 'PROFORMA_PDF_DEVEE_DRIFT_CHANGED');
    writeFileSync(join(source.postRoot, file), output);
  }
}

async function execute(env, cwd) {
  return withProtectedProformaSandboxOwner({ env, cwd, scope, execute: async owner => {
    const { github, runId, revision, handoverId, assertOwner } = owner;
    const journal = journalFor(github);
    const chain = await readJournal(journal);
    const date = await readProformaPdfDatePrerequisite(github);
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-proforma-pdf-qat-'));
    try {
      preflightSharedMirrorPublication();
      const inputs = readMirrorInputs(directory, cwd, env);
      prepareProformaDateSource({ cwd, directory: join(directory, 'date-source') });
      const source = prepareProformaPdfPromotionSource({ cwd, directory: join(directory, 'pdf-source'), ...inputs });
      source.plan.binding.testPlan = testPlan;
      const auth = authenticateHostedSalesforce({ directory, cwd: source.plan.cwd, sandboxOnly: true,
        env: { ...env, HOME: directory } });
      const devee = fcosSalesforceEnvironment('devee');
      const qat = fcosSalesforceEnvironment('qat');
      const provider = cliSalesforceProvider({ cwd: source.plan.cwd, commandEnvironment: auth });
      provider.verifyIdentity(devee);
      provider.verifyIdentity(qat);
      const records = query(devee, "SELECT Id, Status, CheckOnly FROM DeployRequest WHERE CheckOnly = false AND CreatedDate >= 2026-12-09T02:42:50Z LIMIT 20",
        source.plan.cwd, auth);
      const baselineJob = inventoryPins.deveeBaselineJob;
      const reports = new Map([baselineJob, ...Object.keys(inventoryPins.deveeScopedJobs)]
        .map(id => [id, provider.report(devee, id)]));
      const deveeLineageDigest = assertProformaPdfDeveeLineage(records, reports);
      const installed = readProformaPdfNativeInventory({ directory, source, environment: devee, auth, phase: 'after' });
      readDeveeDrift(source, directory, devee, auth);
      const finalHash = sourceInventory(source.postRoot).sourceTreeHash;
      const verifySource = () => check(sourceInventory(source.preRoot).sourceTreeHash === baselineSourceHash
        && sourceInventory(source.postRoot).sourceTreeHash === finalHash, 'PROFORMA_PDF_MIRROR_SOURCE_CHANGED');
      const mirror = (mode, before, expectedHead) => {
        verifySource();
        const sourceTreeHash = before ? baselineSourceHash : finalHash;
        return executeSharedMirror({ mode, metadataRoot: before ? source.preRoot : source.postRoot,
          expectedHead, assertPublicationCurrent: verifySource, proofResolver: inventory => {
            check(inventory.sourceTreeHash === sourceTreeHash, 'PROFORMA_PDF_MIRROR_INVENTORY_CHANGED');
            return { sourceTreeHash, releaseMode: before ? 'complete-owned-tree-v1' : 'reviewed-composite-devee-inventory-v1',
              deploymentJobId: before ? baselineJob : date.deploymentJob };
          } });
      };
      const binding = { revision, handoverId, fingerprint, candidate: candidateSha, baseline: liveSha,
        oldMirror, finalHash, date, desktop, installedDigest: installed.inventoryDigest, deveeLineageDigest };
      const prepared = chain.find(row => row.payload.event === 'release.prepared');
      if (prepared) {
        check(Object.entries(binding).every(([key, value]) => digest(prepared.payload.data[key]) === digest(value)),
          'PROFORMA_PDF_QAT_INTENT_CHANGED');
      } else {
        check(chain.length === 0, 'PROFORMA_PDF_QAT_INTENT_MISSING');
        const ownerDigest = await assertOwner();
        await journal.append('release.prepared', { ...binding, ownerDigest, runId }, { expectedPreviousHash: null });
      }
      const saveMirror = record => journal.checkpoint({ fingerprint, stage: 'shared_mirror', operation: 'publication', record });
      const checkpoints = await journal.readSalesforceCheckpoints(fingerprint);
      const savedMirror = checkpoints.find(row => row.stage === 'shared_mirror');
      const allPaths = new Set([...sourceInventory(source.preRoot).files, ...sourceInventory(source.postRoot).files]);
      const changedFiles = [...allPaths].filter(file =>
        source.preInventory.files[file]?.sha256 !== source.postInventory.files[file]?.sha256 || Object.hasOwn(source.nativeDrift, file))
        .map(file => publication.targetRoot + '/' + file);
      changedFiles.push(publication.manifestPath);
      let mirrorTarget;
      if (savedMirror?.outcome === 'resolved') {
        mirrorTarget = savedMirror.mirror;
      } else if (savedMirror) {
        mirrorTarget = readSharedMirrorSuccessor({ pullRequest: oldMirror.pullRequest, parent: oldMirror.commit, files: changedFiles });
      } else {
        mirror('check', true, oldMirror);
        const ownerDigest = await assertOwner();
        await saveMirror({ status: 'submitting', ownerDigest, expectedHead: oldMirror.commit, changedScope: digest(changedFiles.sort()) });
        const submitted = mirror('publish', false, oldMirror);
        check(submitted.changed === true, 'PROFORMA_PDF_MIRROR_NO_CHANGE');
        mirrorTarget = { pullRequest: oldMirror.pullRequest, commit: submitted.commit };
      }
      const mirrored = mirror('check', false, mirrorTarget);
      await assertOwner();
      if (savedMirror?.outcome !== 'resolved') await saveMirror({ status: 'Succeeded', result: mirrored });
      const qatJournal = {
        readSalesforceCheckpoints: async value => (await journal.readSalesforceCheckpoints(value)).filter(row => row.stage === 'qat'),
        checkpoint: input => journal.checkpoint(input),
      };
      const jobs = await prepareProformaPdfQat({ journal: qatJournal, environment: qat, plan: source.plan, fingerprint, provider,
        assertOwner: async () => {
          const current = await assertOwner();
          check(query(qat, "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 10",
            source.plan.cwd, auth).length === 0, 'PROFORMA_PDF_QAT_OTHER_DEPLOYMENT_ACTIVE');
          return current;
        },
        readInventory: phase => readProformaPdfNativeInventory({ directory, source, environment: qat, auth, phase }).inventoryDigest,
      });
      mirror('check', false, mirrorTarget);
      const finalOwner = await assertOwner();
      check(!pendingOperations(await readJournal(journal)).length, 'PROFORMA_PDF_QAT_UNRESOLVED_OPERATION');
      const receipt = await journal.append('release.waiting', {
        ...binding, ownerDigest: finalOwner, runId, mirror: mirrorTarget, ...jobs, state: 'awaiting_exact_production_approval',
      });
      return { receiptId: receipt.id, mirror: mirrorTarget, ...jobs };
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } });
}

async function main(args, env, cwd) {
  check(args.length === 0 || args.length === 1 && args[0] === '--journal-preflight', 'PROFORMA_PDF_COMMAND_REFUSED');
  if (!args.length) return execute(env, cwd);
  const github = githubClient({ token: env.GITHUB_TOKEN, actions: true, candidateSha: liveSha });
  await verifyProformaDateDeveeGithub(github, { actions: true });
  const journal = journalFor(github);
  const chain = await readJournal(journal);
  check(pendingOperations(chain).every(row => row.data.stage === 'shared_mirror' || row.data.job?.id),
    'PROFORMA_PDF_QAT_ORIGINAL_JOB_READ_REQUIRED');
  const date = await readProformaPdfDatePrerequisite(github);
  return { dateReceiptId: date.receiptId, journalDigest: digest(chain.map(row => row.payload.recordHash)), fingerprint };
}

main(process.argv.slice(2), process.env, process.cwd()).then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(error.code || 'PROFORMA_PDF_QAT_REFUSED');
  process.exitCode = 1;
});
