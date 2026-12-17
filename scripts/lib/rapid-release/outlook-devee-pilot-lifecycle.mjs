import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';

const bridge = 'ApexClass:FCOSNominationFilingRest';
const temporary = [
  'ApexClass:FCOSOutlookDeveePilotTest',
  'CustomObject:FCOS_Outlook_Pilot_Scope__c',
  'PermissionSet:FCOS_Outlook_Pilot_Test_Data',
];
const jobId = id => typeof id === 'string' && /^0Af[A-Za-z0-9]{15}$/.test(id);
const checkpointKey = (plan, phase) => digest({ plan: plan.hash, phase });

export function outlookDeveeFixtureJournalId(plan, fixtureReceiptId) {
  check(isDigest(plan?.hash) && Number.isSafeInteger(fixtureReceiptId) && fixtureReceiptId > 0,
    'OUTLOOK_DEVEE_FIXTURE_JOURNAL_ID_INVALID');
  return 'outlook-devee-pilot-' + plan.hash.slice(0, 16) + '-' + fixtureReceiptId;
}

export function outlookDeveeFixturePlan({ orgId, installedBridge, previousBridge, installedDigest, cleanupDigest, removal }) {
  const env = fcosSalesforceEnvironment('devee');
  check(env.isSandbox === true && orgId === env.orgId
    && [installedBridge, previousBridge, installedDigest, cleanupDigest].every(isDigest)
    && installedBridge !== previousBridge
    && Array.isArray(removal) && removal.length === temporary.length
    && [...removal].sort().every((value, index) => value === temporary[index]), 'OUTLOOK_DEVEE_SCOPE_INVALID');
  const plan = { environment: 'devee', orgId, bridge, installedBridge, previousBridge, installedDigest, cleanupDigest, removal: [...temporary] };
  return Object.freeze({ ...plan, removal: Object.freeze(plan.removal), hash: digest(plan) });
}

function assertInventory(inventory, plan, bridgeDigest, temporaryPresent) {
  check(inventory?.orgId === plan.orgId && inventory.isSandbox === true
    && inventory.bridgeDigest === bridgeDigest
    && Array.isArray(inventory.temporaryPresent)
    && inventory.temporaryPresent.length === (temporaryPresent ? temporary.length : 0)
    && (!temporaryPresent || [...inventory.temporaryPresent].sort().every((value, index) => value === plan.removal[index])),
  'OUTLOOK_DEVEE_INVENTORY_MISMATCH');
}

// This core has no credential or unguarded provider entry point. The hosted
// owner supplies the append-only journal, authenticated DEVEE provider and
// the independently collected fixture cleanup proof.
export async function runOutlookDeveeFixturePhase({
  phase, plan, fixtureReceiptId, provider, journal, assertOwner, readInventory, readReady, readCleanup, now = () => new Date(),
}) {
  outlookDeveeFixtureJournalId(plan, fixtureReceiptId);
  check(['install', 'restore'].includes(phase) && plan?.hash === outlookDeveeFixturePlan(plan).hash,
    'OUTLOOK_DEVEE_PHASE_REFUSED');
  const env = fcosSalesforceEnvironment('devee');
  const install = phase === 'install';
  const key = checkpointKey(plan, phase);
  const operationId = digest({ plan: plan.hash, effect: 'temporary-devee-outlook-bridge' });
  const chain = await journal.read();
  const adoptedInstall = chain.find(row => row.payload.event === 'release.waiting'
    && row.payload.data.planHash === plan.hash && row.payload.data.state === 'devee_pilot_installed');
  const ended = chain.find(row => row.payload.event === 'release.complete' && row.payload.data.planHash === plan.hash);
  const fixtureFence = chain.find(row => row.payload.event === 'outlook_devee_fixture.intent'
    && row.payload.data.operationId === operationId);
  check(!ended && (install ? !adoptedInstall : adoptedInstall && fixtureFence), 'OUTLOOK_DEVEE_PHASE_NOT_ELIGIBLE');

  await assertOwner();
  await provider.verifyIdentity(env);
  const checkpoints = () => journal.readSalesforceCheckpoints(key);
  const saved = await checkpoints();
  check(saved.every(row => row.stage === 'devee' && ['validation', 'deployment'].includes(row.operation)
    && jobId(row.job?.id)), 'OUTLOOK_DEVEE_ORIGINAL_OPERATION_UNKNOWN');
  const deployment = saved.find(row => row.operation === 'deployment');
  if (!deployment) await checkPreimage();

  async function checkPreimage() {
    assertInventory(await readInventory(env), plan, install ? plan.previousBridge : plan.installedBridge, !install);
    if (install) {
      const ready = await readReady(env);
      check(ready?.orgId === plan.orgId && ready.nonAdmin === true && ready.active === true
        && ready.cleanupPrepared === true && isDigest(ready.evidenceDigest), 'OUTLOOK_DEVEE_PILOT_READINESS_REQUIRED');
      return;
    }
    const cleaned = await readCleanup(env);
    check(cleaned?.orgId === plan.orgId && cleaned.activeScopeCount === 0
      && cleaned.pilotAssignments === 0 && cleaned.fixtureRecords === 0
      && cleaned.seatRestored === true && isDigest(cleaned.evidenceDigest), 'OUTLOOK_DEVEE_FIXTURE_CLEANUP_REQUIRED');
  }

  function save(operation, record) {
    return journal.checkpoint({ fingerprint: key, stage: 'devee', operation, record });
  }

  async function submit(operation, validationId, prepared) {
    const existing = (await checkpoints()).find(row => row.operation === operation);
    if (existing) {
      check(jobId(existing.job?.id) && existing.job.validationId === validationId
        && (operation !== 'validation' || existing.job.packageSha256 === prepared.packageSha256),
      'OUTLOOK_DEVEE_ORIGINAL_OPERATION_UNKNOWN');
      return { ...existing.job, outcome: existing.outcome };
    }
    const ownerDigest = await assertOwner();
    check(isDigest(ownerDigest), 'OUTLOOK_DEVEE_OWNER_MISSING');
    const intent = { jobId: null, validationJobId: validationId, submittedAt: now().toISOString(), ownerDigest,
      ...(operation === 'validation' && { packageSha256: prepared.packageSha256 }) };
    await save(operation, { ...intent, status: 'submitting' });
    const response = await prepared.submit({ checkOnly: operation === 'validation', validationId });
    check(jobId(response?.id), 'OUTLOOK_DEVEE_ORIGINAL_OPERATION_UNKNOWN');
    await save(operation, { ...intent, jobId: response.id, status: 'Submitted' });
    return { id: response.id, validationId, submittedAt: intent.submittedAt, packageSha256: intent.packageSha256 };
  }

  async function verify(operation, job) {
    const evidence = await provider.verifiedReport(env, job.id, {
      phase, checkOnly: operation === 'validation', validationId: job.validationId,
      manifestHash: plan.hash, submittedAt: job.submittedAt,
    });
    check(isDigest(evidence?.reportDigest), 'OUTLOOK_DEVEE_NATIVE_REPORT_REQUIRED');
    if (operation === 'deployment') {
      assertInventory(await readInventory(env), plan, install ? plan.installedBridge : plan.previousBridge, install);
    }
    if (job.outcome !== 'resolved') {
      await assertOwner();
      await save(operation, { jobId: job.id, validationJobId: job.validationId, submittedAt: job.submittedAt,
        ...(job.packageSha256 && { packageSha256: job.packageSha256 }), reportDigest: evidence.reportDigest, status: 'Succeeded' });
    }
    return evidence.reportDigest;
  }

  const prepared = await provider.prepare(env, phase);
  try {
    const expected = install ? plan.installedDigest : plan.cleanupDigest;
    check(prepared.packageSha256 === expected, 'OUTLOOK_DEVEE_CONVERTED_PACKAGE_CHANGED');
    const validation = await submit('validation', null, prepared);
    const validationDigest = await verify('validation', validation);
    if (!deployment) await checkPreimage();
    if (install && !fixtureFence) {
      await assertOwner();
      await journal.append('outlook_devee_fixture.intent', { operationId, planHash: plan.hash, environment: 'devee' }, { idempotent: true });
    }
    const applied = await submit('deployment', validation.id, prepared);
    const deploymentDigest = await verify('deployment', applied);
    await assertOwner();
    if (!install) {
      await journal.append('outlook_devee_fixture.result', {
        operationId, planHash: plan.hash, fixtureReceiptId, environment: 'devee', deploymentId: applied.id, deploymentDigest,
      }, { idempotent: true });
    }
    return journal.append(install ? 'release.waiting' : 'release.complete', {
      state: install ? 'devee_pilot_installed' : 'devee_pilot_restored', environment: 'devee', planHash: plan.hash, fixtureReceiptId,
      validationId: validation.id, validationDigest, deploymentId: applied.id, deploymentDigest,
    }, { idempotent: true });
  } finally {
    await prepared.cleanup();
  }
}
