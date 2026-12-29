import { execFileSync } from 'node:child_process';
import { createPrivateKey, createPublicKey } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { digest, git, requireCondition as check } from './lib/rapid-release/contract.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { withPinnedReadOnlyDatabase, verifyNativeHandoverDatabase } from './lib/rapid-release/compatibility.mjs';
import { lockStagingTransition } from './lib/rapid-release/staging-ownership.mjs';
import { readHandoverArtifactArchive } from './lib/rapid-release/handover-adapter.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { qualifyOutlookFixturePrerequisites } from './lib/rapid-release/outlook-nom-b-fixture-qualification.mjs';
import { createOutlookPilotNativeFixtureProvider } from './lib/rapid-release/outlook-nom-b-pilot-salesforce-native.mjs';
import { createOutlookFixtureOperatorProvider } from './lib/rapid-release/outlook-nom-b-fixture-operator-native.mjs';
import { createOutlookNomBNativeActorReadback } from './lib/rapid-release/outlook-nom-b-fixture-native-readback.mjs';
import { runProtectedNomBFixtureController } from './lib/rapid-release/outlook-nom-b-protected-fixture-controller.mjs';
import { createIsolatedNomBVercelProvider } from './lib/rapid-release/outlook-nom-b-isolated-vercel-provider.mjs';
import { inspectOutlookFixtureRunnerInputs } from './lib/rapid-release/outlook-nom-b-fixture-runner-admission.mjs';
import { verifyFixtureWorkflowAdmission } from './lib/rapid-release/outlook-nom-b-fixture-workflow-admission.mjs';
import { originalNomBStore, isOriginalNomBStoreContinuation, isOriginalNomBStorePendingChain, recoverOriginalNomBStore } from
  './lib/rapid-release/outlook-nom-b-oidc-recovery.mjs';
import { isolatedNomBHostPlan } from './lib/rapid-release/outlook-nom-b-isolated-host-provision.mjs';
import { createFixtureWorkflowOwner, verifyRetainedNomBRollback } from './lib/rapid-release/outlook-nom-b-fixture-workflow-owner.mjs';

const checkout = fileURLToPath(new URL('../', import.meta.url));
const mode = process.argv[2];
const env = process.env;
const fixtureRunEvent = 'outlook_nom_b_protected_fixture.run';

function readPrivateInput(commitment, controller) {
  const raw = env.FCOS_NOM_B_FIXTURE_PRIVATE_INPUT;
  check(typeof raw === 'string' && Buffer.byteLength(raw) <= 48_000, 'NOM_B_FIXTURE_WORKFLOW_PRIVATE_INPUT_MISSING');
  const input = JSON.parse(raw);
  check(input.hostPlan?.controller === controller && input.reviewDigest === commitment
    && typeof input.signerPrivateKey === 'string' && input.signerPrivateKey.startsWith('-----BEGIN PRIVATE KEY-----')
    && typeof input.actor?.username === 'string' && input.actor.id === input.reviewedPlan?.baseline?.actor,
  'NOM_B_FIXTURE_WORKFLOW_PRIVATE_INPUT_CHANGED');
  const signer = createPrivateKey(input.signerPrivateKey);
  const publicKey = createPublicKey(signer);
  check(publicKey.asymmetricKeyType === 'ed25519'
    && digest(publicKey.export({ type: 'spki', format: 'der' })) === input.hostPlan.signerDigest,
  'NOM_B_FIXTURE_WORKFLOW_PRIVATE_SIGNER_CHANGED');
  const pdfs = Object.fromEntries(['email_body', 'pdf_attachment'].map(source => {
    const encoded = input.pdfs?.[source];
    check(typeof encoded === 'string' && /^[A-Za-z0-9+/]+={0,2}$/u.test(encoded), 'NOM_B_FIXTURE_WORKFLOW_PRIVATE_PDF_CHANGED');
    const bytes = Buffer.from(encoded, 'base64');
    check(bytes.toString('base64') === encoded && bytes.subarray(0, 5).toString('ascii') === '%PDF-',
      'NOM_B_FIXTURE_WORKFLOW_PRIVATE_PDF_CHANGED');
    return [source, bytes];
  }));
  return { ...input, pdfs, signer, publicKey: publicKey.export({ format: 'pem', type: 'spki' }) };
}

async function main() {
  check(['preflight', 'rehearse'].includes(mode) && process.argv.length === 3, 'NOM_B_FIXTURE_WORKFLOW_MODE_INVALID');
  const rehearsal = mode === 'rehearse';
  const controllerSha = env.FCOS_NOM_B_FIXTURE_CONTROLLER_SHA;
  check(git(checkout, ['rev-parse', 'HEAD']) === controllerSha && !git(checkout, ['status', '--porcelain']),
    'NOM_B_FIXTURE_WORKFLOW_CHECKOUT_CHANGED');
  const token = rehearsal ? env.FCOS_NOM_B_FIXTURE_OWNER_TOKEN : env.GITHUB_TOKEN;
  const native = githubClient({ token, actions: !rehearsal, candidateSha: controllerSha });
  const github = { ...native, archive: path => readHandoverArtifactArchive({ path, token }) };
  const authorize = () => verifyFixtureWorkflowAdmission({ github, env, reviewRequired: rehearsal });
  const admission = await authorize();
  const installed = await qualifyOutlookFixturePrerequisites({ github });
  if (!rehearsal) return { state: 'protected_fixture_review_ready', receipt: installed.binding.installedReceipt,
    controllerSha, requestHash: admission.requestHash, filingOff: true, bothPreviewsProtected: true };

  const originalController = admission.recovery ? originalNomBStore.controller : controllerSha;
  const input = readPrivateInput(admission.requestHash, originalController);
  if (admission.recovery) {
    check(admission.requestHash === originalNomBStore.requestHash
      && isolatedNomBHostPlan(input.hostPlan).planHash === originalNomBStore.planHash
      && input.reviewedPlan.installedReceipt === originalNomBStore.installedReceipt,
    'NOM_B_OIDC_RECOVERY_INPUT_CHANGED');
  }
  const directory = mkdtempSync(join(tmpdir(), 'fcos-nom-b-protected-fixture-'));
  const artifactDirectory = join(directory, 'artifact');
  try {
    execFileSync(process.execPath, [join(checkout, 'scripts/build-outlook-nom-b-isolated-jwt.mjs'), artifactDirectory], {
      cwd: checkout, env: { PATH: env.PATH, HOME: env.HOME }, encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'], timeout: 60_000,
    });
    const runnerInputs = { directory: artifactDirectory, pdfs: input.pdfs, runId: input.runId,
      artifactId: input.artifactId, reviewDigest: input.reviewDigest };
    await inspectOutlookFixtureRunnerInputs({ ...runnerInputs, github, hostPlan: input.hostPlan,
      reviewedPlan: input.reviewedPlan, operator: input.operator });
    const rollback = await verifyRetainedNomBRollback({ github, reviewed: input.reviewedPlan.reviewed });
    return await withPinnedReadOnlyDatabase({ env }, async db => {
      await lockStagingTransition(db);
      const verifyFenced = async () => {
        const current = await authorize();
        await verifyNativeHandoverDatabase(db, current.handover);
        return current;
      };
      await verifyFenced();
      const bot = githubClient({ token: env.GITHUB_TOKEN, candidateSha: originalController, actions: true });
      const journal = new DeploymentJournal({ github: bot, releaseId: 'nom-b-protected-fixture-' + admission.requestHash,
        manifestHash: admission.requestHash, actorIds: [41898282], otherReleaseActorIds: [41898282, 265701760] });
      await journal.assertNoUnresolvedOtherRelease();
      const retained = await journal.read();
      const validRecoveryChain = admission.previousRunId === undefined ? isOriginalNomBStorePendingChain(retained)
        : isOriginalNomBStoreContinuation(retained, admission.previousRunId);
      check(admission.recovery ? validRecoveryChain : retained.length === 0,
        'NOM_B_FIXTURE_WORKFLOW_ORIGINAL_RUN_REQUIRES_RECONCILIATION');
      const commandEnvironment = { ...authenticateHostedSalesforce({ directory, cwd: checkout, env,
        requireMirrorCredential: false, onlyProductionForSigningRead: true }), SF_DISABLE_LOG_FILE: 'true' };
      const salesforceRuntime = { command: 'sf', cwd: checkout, env: commandEnvironment, actor: input.actor };
      const readActor = createOutlookNomBNativeActorReadback(salesforceRuntime);
      let hosting;
      let fixtures;
      const owner = createFixtureWorkflowOwner({
        authorize: verifyFenced, journal, admission, readNativeActor: readActor, hostPlan: input.hostPlan,
        reviewedPlan: input.reviewedPlan, deveeProof: input.deveeProof,
        hostBaseline: () => hosting.readBaseline(),
        readNominationPair: plan => fixtures.readOriginal(
          digest({ planHash: digest(plan), action: 'create-isolated-outlook-pilot-fixtures' }), plan),
      });
      hosting = createIsolatedNomBVercelProvider({ plan: input.hostPlan, owner, env, directory: artifactDirectory,
        signerPublicKey: input.publicKey, nominationPrefix: input.hostPlan.nominationPrefix });
      fixtures = createOutlookPilotNativeFixtureProvider({ command: 'sf', commandEnvironment, cwd: checkout,
        owner, expectedOperator: input.operator });
      const assignments = createOutlookFixtureOperatorProvider({ command: 'sf', env: commandEnvironment, cwd: checkout,
        operator: input.operator, assertOwner: verifyFenced });
      if (admission.recovery) {
        const { planHash, storeName } = isolatedNomBHostPlan(input.hostPlan);
        const original = { operationId: originalNomBStore.operation, planHash, id: originalNomBStore.storeId, name: storeName };
        const baseline = await hosting.readBaseline();
        const nativeActor = readActor({ verifyInstalled: true });
        check(baseline.liveDeployment === input.hostPlan.liveDeployment && baseline.filingOff === true
          && baseline.originalPreviewsProtected === 2 && baseline.productionCredentialCount === 4
          && baseline.previewCredentialCount === 0 && nativeActor.actorHasAccountAccess === false
          && nativeActor.actorSessions === 0 && nativeActor.pilotGrants === 0
          && (await assignments.readAssignments(input.operator.permissionSetId)).length === 0
          && await hosting.readDeployment({ operationId: digest({ action: 'protected-host', planHash }), planHash }) === null,
        'NOM_B_OIDC_RECOVERY_PREIMAGE_CHANGED');
        await recoverOriginalNomBStore({ journal, runId: admission.runId, previousRunId: admission.previousRunId, authorize: verifyFenced,
          readConnection: () => hosting.readOriginalStoreConnection(original),
          submitUpgrade: () => hosting.upgradeOriginalStoreConnection(original) });
      } else {
        await journal.append(fixtureRunEvent, { runId: admission.runId, controllerSha,
          reviewDigest: admission.reviewDigest, rollbackReceipt: rollback.rollbackReceipt, cleanupReceipt: rollback.cleanupReceipt },
        { expectedPreviousHash: null });
      }
      const result = await runProtectedNomBFixtureController({ github, owner, hosting, hostJournal: journal,
        hostPlan: input.hostPlan, reviewedPlan: input.reviewedPlan, fixtureJournal: journal, operatorJournal: journal,
        fixtureProvider: fixtures, operatorProvider: assignments, operator: input.operator, salesforceRuntime, runnerInputs,
        hostedAccess: { signer: input.signer, automationAccess: env.FCOS_E2E_VERCEL_BYPASS } });
      await verifyFenced();
      await qualifyOutlookFixturePrerequisites({ github });
      check(!pendingOperations(await journal.read()).length && (await assignments.readAssignments(input.operator.permissionSetId)).length === 0
        && result.filingOff && result.rollbackReadbackVerified && result.rollbackExercised === false
        && result.hostedProof?.length === 2, 'NOM_B_FIXTURE_WORKFLOW_CLOSEOUT_REFUSED');
      const saved = await journal.append('release.complete', { state: 'nom_b_protected_fixture_verified', runId: admission.runId,
        pairDigest: result.pairDigest, hostedProof: result.hostedProof, ...rollback, rollbackExercisedInProduction: false,
        filingOff: true, bothPreviewsProtected: true });
      return { state: 'nom_b_protected_fixture_verified', receipt: saved.id, runId: admission.runId,
        hostedCases: result.hostedProof.length, ...rollback, rollbackExercisedInProduction: false,
        filingOff: true, bothPreviewsProtected: true };
    });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

try {
  console.log(JSON.stringify(await main()));
} catch (error) {
  const code = [error?.code, error?.message].find(value => typeof value === 'string'
    && /^(?:NOM_B_|SALESFORCE_|OUTLOOK_|ARTIFACT_|JOURNAL_|RAPID_|CURRENT_PERMANENT_)[A-Z0-9_]+$/u.test(value));
  console.error(code || 'NOM_B_FIXTURE_PROTECTED_EXECUTION_REFUSED');
  process.exitCode = 1;
}
