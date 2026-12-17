import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { verifyProformaDateDeveeGithub } from './lib/rapid-release/proforma-date-devee-owner.mjs';
import { withOutlookDeveePilotOwner } from './lib/rapid-release/outlook-devee-pilot-owner.mjs';
import { readOutlookPilotPlan } from './lib/rapid-release/outlook-devee-pilot-package.mjs';
import { createOutlookPilotNative } from './lib/rapid-release/outlook-devee-pilot-native.mjs';
import { runOutlookDeveeFixturePhase } from './lib/rapid-release/outlook-devee-pilot-lifecycle.mjs';
import { outlookDeveeTransactionPlan } from './lib/rapid-release/outlook-devee-pilot-transaction.mjs';
import { armOutlookDeveePilotScope, cleanupOutlookDeveePilotScope } from './lib/rapid-release/outlook-devee-pilot-enrollment.mjs';

const liveSha = '5add24401aa36a144452a3df217db0864ca150ce';
const ownerId = 265701760;
const botId = 41898282;
const env = process.env;
const cwd = process.cwd();
const root = join(cwd, 'scripts/lib/rapid-release/outlook-devee-pilot-payload');
const plan = readOutlookPilotPlan(root);
const target = fcosSalesforceEnvironment('devee');
const phase = env.FCOS_OUTLOOK_DEVEE_PHASE;
const fixtureReceiptId = Number(env.FCOS_OUTLOOK_DEVEE_FIXTURE_RECEIPT);
const transactionReceiptId = Number(env.FCOS_OUTLOOK_DEVEE_TRANSACTION_RECEIPT);
const scopePhase = ['arm', 'disarm'].includes(phase);
const cleanupReceiptId = Number(env.FCOS_OUTLOOK_DEVEE_CLEANUP_RECEIPT);
const api = '/repos/' + targets().repository;
const sfId = (value, prefix) => typeof value === 'string' && new RegExp('^' + prefix + '[A-Za-z0-9]{15}$').test(value);
const exactKeys = (value, keys) => value && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const cohort = ['FCOS OUTLOOK PILOT BODY', 'FCOS OUTLOOK PILOT PDF'];
const files = ['FCOS-DEVEE-synthetic-body-NOM-B.pdf', 'FCOS-DEVEE-synthetic-NOM-B.pdf'];

async function fixtureReceipt(github) {
  const receipt = await github.read(api + '/deployments/' + fixtureReceiptId);
  const p = receipt.payload;
  check(receipt.id === fixtureReceiptId && receipt.sha === liveSha && receipt.ref === liveSha
    && receipt.environment === 'fcos-outlook-devee-pilot-fixture-v1'
    && receipt.creator?.id === ownerId && receipt.creator.login === targets().account
    && exactKeys(p, ['planHash', 'orgId', 'pilotId', 'seatId', 'pilotWasActive', 'expiresAt', 'cleanupPrepared'])
    && p.planHash === plan.hash && p.orgId === target.orgId
    && sfId(p.pilotId, '005') && (p.seatId === null || sfId(p.seatId, '005') && p.seatId !== p.pilotId)
    && typeof p.pilotWasActive === 'boolean' && p.cleanupPrepared === true && Number.isSafeInteger(p.expiresAt),
  'OUTLOOK_DEVEE_FIXTURE_RECEIPT_REFUSED');
  if (phase === 'install') check(p.expiresAt > Date.now() && p.expiresAt <= Date.now() + 900000,
    'OUTLOOK_DEVEE_FIXTURE_WINDOW_INVALID');
  return p;
}

async function readiness(github, native, published) {
  const current = await fixtureReceipt(github);
  check(digest(published) === digest(current), 'OUTLOOK_DEVEE_FIXTURE_RECEIPT_CHANGED');
  const [actor] = native.query("SELECT Id,Username,IsActive,Profile.PermissionsModifyAllData,Profile.PermissionsViewAllData FROM User WHERE Id='" + current.pilotId + "'");
  check(actor?.Id === current.pilotId && actor.Username.endsWith('.devee') && actor.Username !== target.username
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
  check(receipt.id === transactionReceiptId && receipt.sha === liveSha && receipt.ref === liveSha
    && receipt.environment === 'fcos-outlook-devee-rollback-case-v1'
    && receipt.creator?.id === ownerId && receipt.creator.login === targets().account
    && exactKeys(data, ['fixtureReceiptId', 'casePlan'])
    && data.fixtureReceiptId === fixtureReceiptId, 'OUTLOOK_DEVEE_CASE_RECEIPT_INVALID');
  const casePlan = data.casePlan;
  const parsed = outlookDeveeTransactionPlan(casePlan);
  check(digest(casePlan) === digest(parsed) && parsed.actorId === fixture.pilotId && parsed.orgId === fixture.orgId
    && parsed.fixturePlanHash === plan.hash && parsed.bridgeDigest === plan.installedBridge,
  'OUTLOOK_DEVEE_CASE_RECEIPT_INVALID');
  return parsed;
}

async function cleanupReceipt(github) {
  const receipt = await github.read(api + '/deployments/' + cleanupReceiptId);
  const data = receipt.payload;
  check(receipt.id === cleanupReceiptId && receipt.sha === liveSha && receipt.ref === liveSha
    && receipt.environment === 'fcos-outlook-devee-pilot-cleanup-v1'
    && receipt.creator?.id === ownerId && receipt.creator.login === targets().account
    && exactKeys(data, ['planHash', 'orgId', 'fixtureReceiptId', 'receiptKeys'])
    && data.planHash === plan.hash && data.orgId === target.orgId && data.fixtureReceiptId === fixtureReceiptId
    && Array.isArray(data.receiptKeys) && data.receiptKeys.length <= 2
    && new Set(data.receiptKeys).size === data.receiptKeys.length
    && data.receiptKeys.every(key => typeof key === 'string' && /^[a-f0-9]{64}$/.test(key)),
  'OUTLOOK_DEVEE_CLEANUP_RECEIPT_REFUSED');
  return data;
}

async function cleanupReadback(github, native, published) {
  const current = await fixtureReceipt(github);
  check(digest(published) === digest(current), 'OUTLOOK_DEVEE_FIXTURE_RECEIPT_CHANGED');
  const scopes = native.query('SELECT Id FROM FCOS_Outlook_Pilot_Scope__c LIMIT 1');
  const permissions = native.query("SELECT Id FROM PermissionSetAssignment WHERE AssigneeId='" + current.pilotId
    + "' AND PermissionSet.Name IN ('FCOS_Outlook_Pilot_Test_Data','FCOS_Nomination_Filing') LIMIT 1");
  const anyTempGrant = native.query("SELECT Id FROM PermissionSetAssignment WHERE PermissionSet.Name='FCOS_Outlook_Pilot_Test_Data' LIMIT 1");
  const stems = native.query("SELECT Id FROM STEM__c WHERE Name LIKE '% - " + cohort[0] + "' OR Name LIKE '% - " + cohort[1] + "' LIMIT 1");
  const linked = native.query("SELECT Id FROM Nomination__c WHERE Name IN ('" + cohort.join("','") + "') LIMIT 1");
  const docs = native.query("SELECT Id FROM ContentVersion WHERE PathOnClient IN ('" + files.join("','") + "') LIMIT 1");
  const cleanup = await cleanupReceipt(github);
  const receipts = native.query("SELECT Request_Key__c,Nomination__c,Slot__c FROM FCOS_Nomination_Filing__c WHERE Actor__c='" + current.pilotId + "' LIMIT 3");
  check(receipts.length === cleanup.receiptKeys.length
    && receipts.every(row => cleanup.receiptKeys.includes(row.Request_Key__c) && row.Nomination__c === null && row.Slot__c === 'NOM B'),
  'OUTLOOK_DEVEE_IMMUTABLE_RECEIPT_READBACK_REFUSED');
  const users = native.query("SELECT Id,IsActive FROM User WHERE Id IN ('" + [current.pilotId, current.seatId].filter(Boolean).join("','") + "')");
  const seatRestored = users.some(row => row.Id === current.pilotId && row.IsActive === current.pilotWasActive)
    && (current.seatId === null || users.some(row => row.Id === current.seatId && row.IsActive === true));
  const out = { orgId: target.orgId, activeScopeCount: scopes.length, pilotAssignments: permissions.length + anyTempGrant.length,
    fixtureRecords: stems.length + linked.length + docs.length, seatRestored };
  return { ...out, evidenceDigest: digest({ published, cleanup, out }) };
}

async function readJournalState(journal, fixture, preflight = false) {
  if (phase !== 'disarm') await journal.assertNoUnresolvedOtherRelease();
  const rows = await journal.read();
  const first = rows[0]?.payload;
  check(rows.length === 0 ? phase === 'install' : first.event === 'release.prepared'
    && first.data.planHash === plan.hash && first.data.fixtureReceiptId === fixtureReceiptId
    && first.data.fixtureDigest === digest(fixture), 'OUTLOOK_DEVEE_ORIGINAL_SCOPE_CHANGED');
  if (preflight) return rows.length;
  return rows;
}

const journalFor = github => new DeploymentJournal({ github, releaseId: 'outlook-devee-pilot-' + plan.hash.slice(0, 16),
  manifestHash: plan.hash, actorIds: [botId], otherReleaseActorIds: [botId, ownerId] });

async function main() {
  check(['install', 'arm', 'disarm', 'restore'].includes(phase) && plan.hash === env.FCOS_OUTLOOK_DEVEE_PLAN_HASH
    && Number.isSafeInteger(fixtureReceiptId) && fixtureReceiptId > 0 && String(fixtureReceiptId) === env.FCOS_OUTLOOK_DEVEE_FIXTURE_RECEIPT
    && (phase === 'restore' ? Number.isSafeInteger(cleanupReceiptId) && cleanupReceiptId > 0
      && String(cleanupReceiptId) === env.FCOS_OUTLOOK_DEVEE_CLEANUP_RECEIPT : !env.FCOS_OUTLOOK_DEVEE_CLEANUP_RECEIPT)
    && (scopePhase ? Number.isSafeInteger(transactionReceiptId) && transactionReceiptId > 0
      && String(transactionReceiptId) === env.FCOS_OUTLOOK_DEVEE_TRANSACTION_RECEIPT : !env.FCOS_OUTLOOK_DEVEE_TRANSACTION_RECEIPT),
  'OUTLOOK_DEVEE_EXACT_PLAN_REQUIRED');
  if (process.argv[2] === '--preflight') {
    const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: liveSha, actions: true });
    await verifyProformaDateDeveeGithub(github, { actions: true });
    const fixture = await fixtureReceipt(github);
    if (phase === 'restore') await cleanupReceipt(github);
    if (scopePhase) await transactionReceipt(github, fixture);
    const recordCount = await readJournalState(journalFor(github), fixture, true);
    console.log(JSON.stringify({ environment: 'devee', phase, planHash: plan.hash, fixtureReceiptId, recordCount }));
    return;
  }
  check(process.argv.length === 2, 'OUTLOOK_DEVEE_BAD_COMMAND');
  await withOutlookDeveePilotOwner({ env, cwd, phase, planHash: plan.hash, candidateSha: liveSha, execute: async owner => {
    const { github, runId, assertOwner } = owner;
    const fixture = await fixtureReceipt(github);
    const journal = journalFor(github);
    const rows = await readJournalState(journal, fixture);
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
      if (scopePhase) {
        check(rows.some(({ payload }) => payload.event === 'release.waiting' && payload.data.state === 'devee_pilot_installed'
          && payload.data.planHash === plan.hash) && !rows.some(({ payload }) => payload.event === 'release.complete'),
        'OUTLOOK_DEVEE_CASE_BRIDGE_NOT_INSTALLED');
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
      if (!rows.length) {
        const proof = await readiness(github, native, fixture);
        await verifyOwner();
        await journal.append('release.prepared', { environment: 'devee', planHash: plan.hash, runId,
          fixtureReceiptId, fixtureDigest: digest(fixture), evidenceDigest: proof.evidenceDigest }, { expectedPreviousHash: null });
      }
      const result = await runOutlookDeveeFixturePhase({
        phase, plan, provider: native, journal, assertOwner: verifyOwner,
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
