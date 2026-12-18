import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest, isDigest, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { verifyProformaDateDeveeGithub } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { assertOutlookDeveePilotCaseCleanup, verifyOutlookDeveePilotLiveBaseline, withOutlookDeveePilotOwner } from './lib/rapid-release/outlook-devee-pilot-owner.mjs';
import { readOutlookPilotPlan } from './lib/rapid-release/outlook-devee-pilot-package.mjs';
import { createOutlookPilotNative } from './lib/rapid-release/outlook-devee-pilot-native.mjs';
import { outlookDeveeFixtureJournalId, runOutlookDeveeFixturePhase } from './lib/rapid-release/outlook-devee-pilot-lifecycle.mjs';
import { outlookDeveeTransactionPlan } from './lib/rapid-release/outlook-devee-pilot-transaction.mjs';
import { armOutlookDeveePilotScope, cleanupOutlookDeveePilotScope } from './lib/rapid-release/outlook-devee-pilot-enrollment.mjs';
import { runOutlookDeveePilotAccessPhase } from './lib/rapid-release/outlook-devee-pilot-access.mjs';

const ownerId = 265701760;
const botId = 41898282;
const env = process.env;
const cwd = process.cwd();
const root = join(cwd, 'scripts/lib/rapid-release/outlook-devee-pilot-payload');
const plan = readOutlookPilotPlan(root);
const target = fcosSalesforceEnvironment('devee');
const phase = env.FCOS_OUTLOOK_DEVEE_PHASE;
const fixtureReceiptId = Number(env.FCOS_OUTLOOK_DEVEE_FIXTURE_RECEIPT);
const mailboxReadinessReceiptId = Number(env.FCOS_OUTLOOK_DEVEE_MAILBOX_READINESS_RECEIPT);
const transactionReceiptId = Number(env.FCOS_OUTLOOK_DEVEE_TRANSACTION_RECEIPT);
const accessPhase = ['activate', 'grant-test-data', 'cleanup'].includes(phase);
const needsMailboxReadiness = ['activate', 'grant-test-data'].includes(phase);
const scopePhase = ['arm', 'disarm'].includes(phase);
const cleanupReceiptId = Number(env.FCOS_OUTLOOK_DEVEE_CLEANUP_RECEIPT);
const api = '/repos/' + targets().repository;
const pilotId = '005HF000006ZAaXYAW';
const pilotUsername = 'fcos-outlook-pilot@cosulich.com.hk.devee';
const exactKeys = (value, keys) => value && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const cohort = ['FCOS OUTLOOK PILOT BODY', 'FCOS OUTLOOK PILOT PDF'];
const files = ['FCOS-DEVEE-synthetic-body-NOM-B.pdf', 'FCOS-DEVEE-synthetic-NOM-B.pdf'];
const requiredReceipt = (value, raw) => Number.isSafeInteger(value) && value > 0 && String(value) === raw;

function verifyFixtureReceipt(receipt, candidateSha = receipt.sha) {
  const p = receipt.payload;
  check(receipt.id === fixtureReceiptId && isSha(candidateSha) && receipt.sha === candidateSha && receipt.ref === candidateSha
    && receipt.environment === 'fcos-outlook-devee-pilot-fixture-v1'
    && receipt.creator?.id === ownerId && receipt.creator.login === targets().account
    && exactKeys(p, ['planHash', 'orgId', 'pilotId', 'seatId', 'pilotWasActive', 'expiresAt', 'cleanupPrepared'])
    && p.planHash === plan.hash && p.orgId === target.orgId
    && p.pilotId === pilotId && p.seatId === null && p.pilotWasActive === false
    && p.cleanupPrepared === true && Number.isSafeInteger(p.expiresAt),
  'OUTLOOK_DEVEE_FIXTURE_RECEIPT_REFUSED');
  return p;
}

async function fixtureReceipt(github) {
  const receipt = await github.read(api + '/deployments/' + fixtureReceiptId);
  return verifyFixtureReceipt(receipt, github.candidateSha);
}

function assertFixtureWindow(fixture) {
  const now = Date.now();
  check(fixture.expiresAt > now && fixture.expiresAt <= now + 900000, 'OUTLOOK_DEVEE_FIXTURE_WINDOW_INVALID');
}

async function mailboxReadinessReceipt(github, fixture) {
  const receipt = await github.read(api + '/deployments/' + mailboxReadinessReceiptId);
  const data = receipt.payload;
  check(receipt.id === mailboxReadinessReceiptId && receipt.sha === github.candidateSha && receipt.ref === github.candidateSha
    && receipt.environment === 'fcos-outlook-devee-pilot-mailbox-v1'
    && receipt.creator?.id === ownerId && receipt.creator.login === targets().account
    && exactKeys(data, ['planHash', 'orgId', 'fixtureReceiptId', 'pilotId', 'expiresAt', 'evidenceDigest'])
    && data.planHash === plan.hash && data.orgId === fixture.orgId && data.fixtureReceiptId === fixtureReceiptId
    && data.pilotId === fixture.pilotId && data.expiresAt === fixture.expiresAt && isDigest(data.evidenceDigest),
  'OUTLOOK_DEVEE_MAILBOX_READINESS_RECEIPT_REFUSED');
  return { receiptId: receipt.id, digest: digest(data) };
}

async function readiness(github, native, published) {
  const current = await fixtureReceipt(github);
  check(digest(published) === digest(current), 'OUTLOOK_DEVEE_FIXTURE_RECEIPT_CHANGED');
  assertFixtureWindow(current);
  const [actor] = native.query("SELECT Id,Username,IsActive,Profile.PermissionsModifyAllData,Profile.PermissionsViewAllData FROM User WHERE Id='" + current.pilotId + "'");
  check(actor?.Id === current.pilotId && actor.Username === pilotUsername
    && actor.IsActive === true && actor.Profile.PermissionsModifyAllData === false
    && actor.Profile.PermissionsViewAllData === false, 'OUTLOOK_DEVEE_NONADMIN_PILOT_NOT_READY');
  const elevated = native.query("SELECT Id FROM PermissionSetAssignment WHERE AssigneeId='" + current.pilotId
    + "' AND (PermissionSet.PermissionsModifyAllData=true OR PermissionSet.PermissionsViewAllData=true)"
    + " AND IsActive=true LIMIT 1");
  check(elevated.length === 0, 'OUTLOOK_DEVEE_NONADMIN_PILOT_NOT_READY');
  return { orgId: target.orgId, nonAdmin: true, active: true, cleanupPrepared: true, evidenceDigest: digest(current) };
}

async function transactionReceipt(github, fixture) {
  const receipt = await github.read(api + '/deployments/' + transactionReceiptId);
  const data = receipt.payload;
  check(receipt.id === transactionReceiptId && receipt.sha === github.candidateSha && receipt.ref === github.candidateSha
    && receipt.environment === 'fcos-outlook-devee-rollback-case-v1'
    && receipt.creator?.id === ownerId && receipt.creator.login === targets().account
    && exactKeys(data, ['fixtureReceiptId', 'casePlan'])
    && data.fixtureReceiptId === fixtureReceiptId, 'OUTLOOK_DEVEE_CASE_RECEIPT_INVALID');
  const casePlan = data.casePlan;
  const parsed = outlookDeveeTransactionPlan(casePlan);
  check(digest(casePlan) === digest(parsed) && parsed.actorId === fixture.pilotId && parsed.orgId === fixture.orgId
    && parsed.fixturePlanHash === plan.hash && parsed.bridgeDigest === plan.installedBridge
    && parsed.expiresAt <= fixture.expiresAt,
  'OUTLOOK_DEVEE_CASE_RECEIPT_INVALID');
  return parsed;
}

async function cleanupReceipt(github) {
  const receipt = await github.read(api + '/deployments/' + cleanupReceiptId);
  const data = receipt.payload;
  check(receipt.id === cleanupReceiptId && receipt.sha === github.candidateSha && receipt.ref === github.candidateSha
    && receipt.environment === 'fcos-outlook-devee-pilot-cleanup-v1'
    && receipt.creator?.id === ownerId && receipt.creator.login === targets().account
    && exactKeys(data, ['planHash', 'orgId', 'fixtureReceiptId', 'receiptKeys'])
    && data.planHash === plan.hash && data.orgId === target.orgId && data.fixtureReceiptId === fixtureReceiptId
    && Array.isArray(data.receiptKeys) && data.receiptKeys.length === 0,
  'OUTLOOK_DEVEE_CLEANUP_RECEIPT_REFUSED');
  return data;
}

async function cleanupReadback(github, native, published) {
  const current = await fixtureReceipt(github);
  check(digest(published) === digest(current), 'OUTLOOK_DEVEE_FIXTURE_RECEIPT_CHANGED');
  const scopes = native.query('SELECT Id FROM FCOS_Outlook_Pilot_Scope__c LIMIT 1');
  const permissions = native.query("SELECT Id FROM PermissionSetAssignment WHERE AssigneeId='" + current.pilotId
    + "' AND (PermissionSet.IsOwnedByProfile = false OR PermissionSetGroupId != null) LIMIT 1");
  const anyTempGrant = native.query("SELECT Id FROM PermissionSetAssignment WHERE PermissionSet.Name='FCOS_Outlook_Pilot_Test_Data' LIMIT 1");
  const stems = native.query("SELECT Id FROM STEM__c WHERE Name LIKE '% - " + cohort[0] + "' OR Name LIKE '% - " + cohort[1] + "' LIMIT 1");
  const linked = native.query("SELECT Id FROM Nomination__c WHERE Name IN ('" + cohort.join("','") + "') LIMIT 1");
  const docs = native.query("SELECT Id FROM ContentVersion WHERE PathOnClient IN ('" + files.join("','") + "') LIMIT 1");
  const cleanup = await cleanupReceipt(github);
  // Rollback-only cases must leave no receipt. The REST admin can read the
  // standard CreatedById field without receiving private receipt field access.
  const receipts = native.query("SELECT Id FROM FCOS_Nomination_Filing__c WHERE CreatedById='" + current.pilotId + "' LIMIT 1");
  check(receipts.length === 0, 'OUTLOOK_DEVEE_IMMUTABLE_RECEIPT_READBACK_REFUSED');
  const users = native.query("SELECT Id,IsActive FROM User WHERE Id='" + current.pilotId + "'");
  const seatRestored = users.length === 1 && users[0].Id === current.pilotId && users[0].IsActive === current.pilotWasActive;
  const out = { orgId: target.orgId, activeScopeCount: scopes.length, pilotAssignments: permissions.length + anyTempGrant.length,
    fixtureRecords: stems.length + linked.length + docs.length, seatRestored };
  return { ...out, evidenceDigest: digest({ published, cleanup, out }) };
}

async function readJournalState(github, journal, fixture, mailboxReadiness) {
  if (!['disarm', 'cleanup'].includes(phase)) await journal.assertNoUnresolvedOtherRelease();
  const rows = await journal.read();
  const first = rows[0]?.payload;
  check(rows.length === 0 ? phase === 'activate' : first.event === 'release.prepared'
    && first.data.planHash === plan.hash && first.data.fixtureReceiptId === fixtureReceiptId
    && first.data.fixtureDigest === digest(fixture)
    && (!mailboxReadiness || first.data.mailboxReadinessDigest === mailboxReadiness.digest), 'OUTLOOK_DEVEE_ORIGINAL_SCOPE_CHANGED');
  const accessEvent = (event, step) => rows.some(({ payload }) => payload.event === 'outlook_devee_pilot_access.' + event
    && payload.data.phase === step && payload.data.fixtureReceiptId === fixtureReceiptId
    && (event !== 'result' || payload.data.outcome === 'verified'));
  const installed = rows.some(({ payload }) => payload.event === 'release.waiting' && payload.data.state === 'devee_pilot_installed'
    && payload.data.planHash === plan.hash);
  check(!rows.some(({ payload }) => payload.event === 'release.complete'), 'OUTLOOK_DEVEE_FIXTURE_ALREADY_RESTORED');
  if (['activate', 'install', 'grant-test-data', 'arm'].includes(phase)) {
    check(!accessEvent('intent', 'cleanup'), 'OUTLOOK_DEVEE_PILOT_CLEANUP_STARTED');
    assertFixtureWindow(fixture);
  }
  if (['install', 'grant-test-data', 'arm'].includes(phase)) {
    check(accessEvent('result', 'activate'), 'OUTLOOK_DEVEE_PILOT_ACTIVATION_REQUIRED');
  }
  if (['grant-test-data', 'arm', 'disarm', 'restore'].includes(phase)) {
    check(installed, 'OUTLOOK_DEVEE_CASE_BRIDGE_NOT_INSTALLED');
  }
  if (phase === 'arm') check(accessEvent('result', 'grant-test-data'), 'OUTLOOK_DEVEE_PILOT_TEST_DATA_GRANT_REQUIRED');
  if (phase === 'restore') {
    check(accessEvent('result', 'cleanup') && rows.some(({ payload }) => payload.event === 'outlook_devee_pilot_access_window.result'
      && payload.data.fixtureReceiptId === fixtureReceiptId && payload.data.outcome === 'verified'), 'OUTLOOK_DEVEE_PILOT_CLEANUP_REQUIRED');
  }
  if (['cleanup', 'restore'].includes(phase)) await assertOutlookDeveePilotCaseCleanup(github, rows);
  return rows;
}

const journalFor = github => new DeploymentJournal({ github, releaseId: outlookDeveeFixtureJournalId(plan, fixtureReceiptId),
  manifestHash: plan.hash, actorIds: [botId], otherReleaseActorIds: [botId, ownerId] });

async function main() {
  check((accessPhase || scopePhase || ['install', 'restore'].includes(phase)) && plan.hash === env.FCOS_OUTLOOK_DEVEE_PLAN_HASH
    && requiredReceipt(fixtureReceiptId, env.FCOS_OUTLOOK_DEVEE_FIXTURE_RECEIPT)
    && (needsMailboxReadiness ? requiredReceipt(mailboxReadinessReceiptId, env.FCOS_OUTLOOK_DEVEE_MAILBOX_READINESS_RECEIPT)
      : !env.FCOS_OUTLOOK_DEVEE_MAILBOX_READINESS_RECEIPT)
    && (phase === 'restore' ? requiredReceipt(cleanupReceiptId, env.FCOS_OUTLOOK_DEVEE_CLEANUP_RECEIPT) : !env.FCOS_OUTLOOK_DEVEE_CLEANUP_RECEIPT)
    && (scopePhase ? requiredReceipt(transactionReceiptId, env.FCOS_OUTLOOK_DEVEE_TRANSACTION_RECEIPT)
      : !env.FCOS_OUTLOOK_DEVEE_TRANSACTION_RECEIPT),
  'OUTLOOK_DEVEE_EXACT_PLAN_REQUIRED');
  const githubOptions = { token: env.GITHUB_TOKEN, actions: true };
  const reader = githubClient(githubOptions);
  await verifyProformaDateDeveeGithub(reader, { actions: true });
  const receipt = await reader.read(api + '/deployments/' + fixtureReceiptId);
  const fixture = verifyFixtureReceipt(receipt);
  const candidateSha = receipt.sha;
  await verifyOutlookDeveePilotLiveBaseline({ phase, candidateSha });
  if (process.argv[2] === '--preflight') {
    const github = githubClient({ ...githubOptions, candidateSha });
    const mailboxReadiness = needsMailboxReadiness ? await mailboxReadinessReceipt(github, fixture) : null;
    if (phase === 'restore') await cleanupReceipt(github);
    if (scopePhase) await transactionReceipt(github, fixture);
    const recordCount = (await readJournalState(github, journalFor(github), fixture, mailboxReadiness)).length;
    console.log(JSON.stringify({ environment: 'devee', phase, planHash: plan.hash, fixtureReceiptId, recordCount }));
    return;
  }
  check(process.argv.length === 2, 'OUTLOOK_DEVEE_BAD_COMMAND');
  await withOutlookDeveePilotOwner({ env, cwd, phase, planHash: plan.hash, candidateSha, execute: async owner => {
    const { github, runId, controllerSha, handoverId, assertOwner } = owner;
    const current = await fixtureReceipt(github);
    check(digest(current) === digest(fixture), 'OUTLOOK_DEVEE_FIXTURE_RECEIPT_CHANGED');
    const mailboxReadiness = needsMailboxReadiness ? await mailboxReadinessReceipt(github, fixture) : null;
    const journal = journalFor(github);
    const rows = await readJournalState(github, journal, fixture, mailboxReadiness);
    const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-outlook-devee-'));
    try {
      const auth = authenticateHostedSalesforce({
        cwd, directory, env: { ...env, HOME: directory }, onlyDeveeForPreparation: true, requireMirrorCredential: false,
      });
      const native = createOutlookPilotNative({ root, cwd, commandEnvironment: auth });
      native.verifyIdentity(target);
      const verifyOwner = async () => {
        const result = await assertOwner();
        const active = native.activeJobs();
        check(active.length === 0, 'OUTLOOK_DEVEE_CONCURRENT_DEPLOYMENT');
        return result;
      };
      if (accessPhase) {
        if (!rows.length) {
          const ownerDigest = await verifyOwner();
          await journal.append('release.prepared', { environment: 'devee', planHash: plan.hash, runId,
            fixtureReceiptId, fixtureDigest: digest(fixture), mailboxReadinessDigest: mailboxReadiness.digest, ownerDigest },
          { expectedPreviousHash: null });
        }
        const result = await runOutlookDeveePilotAccessPhase({ phase, fixture, fixtureReceiptId, fixturePlan: plan,
          mailboxReadiness, native, journal, assertOwner: verifyOwner, controllerSha, handoverId });
        console.log(JSON.stringify({ environment: 'devee', phase, accessReceiptId: result.id }));
        return;
      }
      if (scopePhase) {
        const casePlan = await transactionReceipt(github, fixture);
        const operation = phase === 'arm' ? armOutlookDeveePilotScope : cleanupOutlookDeveePilotScope;
        const options = { plan: casePlan, journal, assertOwner: verifyOwner,
          provider: native.enrollmentProvider(target, fixture.pilotId) };
        if (phase === 'disarm') {
          const priorCreate = rows.filter(({ payload }) => payload.data.operationId === casePlan.requestKey + ':scope-create');
          if (priorCreate.some(({ payload }) => payload.event === 'outlook_devee_scope_create.intent')
            && !priorCreate.some(({ payload }) => payload.event === 'outlook_devee_scope_create.result')) {
            await armOutlookDeveePilotScope({ ...options, reconcile: true });
          }
        }
        await operation(options);
        console.log(JSON.stringify({ environment: 'devee', phase, casePlanHash: casePlan.hash }));
        return;
      }
      const result = await runOutlookDeveeFixturePhase({
        phase, plan, fixtureReceiptId, provider: native, journal, assertOwner: verifyOwner,
        readInventory: native.readInventory, readReady: () => readiness(github, native, fixture),
        readCleanup: () => cleanupReadback(github, native, fixture),
      });
      console.log(JSON.stringify({ environment: 'devee', phase, deploymentReceiptId: result.id }));
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  } });
}

main().catch(error => { console.error(error.code || 'OUTLOOK_DEVEE_PILOT_REFUSED'); process.exitCode = 1; });
