import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { outlookDeveeFixtureJournalId, outlookDeveeFixturePlan, runOutlookDeveeFixturePhase } from '../scripts/lib/rapid-release/outlook-devee-pilot-lifecycle.mjs';

const org = fcosSalesforceEnvironment('devee');
const installedBridge = 'a'.repeat(64);
const previousBridge = 'b'.repeat(64);
const installedDigest = 'c'.repeat(64);
const cleanupDigest = 'd'.repeat(64);
const removal = ['ApexClass:FCOSOutlookDeveePilotTest', 'CustomObject:FCOS_Outlook_Pilot_Scope__c', 'PermissionSet:FCOS_Outlook_Pilot_Test_Data'];
const plan = outlookDeveeFixturePlan({ orgId: org.orgId, installedBridge, previousBridge, installedDigest, cleanupDigest, removal });

function fixture() {
  const rows = [], operations = new Map(), jobs = [];
  const state = { installed: false, cleaned: false, owner: true, unknown: false, wrongPackage: false, drift: false };
  const pin = environment => assert.equal(environment, org);
  const journal = {
    read: async () => rows,
    append: async (event, data) => {
      const row = { payload: { event, data } };
      rows.push(row);
      return row;
    },
    readSalesforceCheckpoints: async fingerprint => [...operations.values()].filter(row => row.fingerprint === fingerprint),
    checkpoint: async ({ fingerprint, stage, operation, record }) => {
      assert.equal(stage, 'devee');
      operations.set(fingerprint + operation, {
        fingerprint, stage, operation, outcome: record.status === 'Succeeded' ? 'resolved' : 'pending',
        job: { id: record.jobId, validationId: record.validationJobId, submittedAt: record.submittedAt, packageSha256: record.packageSha256 },
      });
    },
  };
  async function native(kind, phase) {
    const prefix = kind === 'validation' ? '0AfHF000007000' : '0AfHF000007001';
    const id = prefix + String(jobs.length).padStart(4, '0');
    jobs.push({ kind, phase, id });
    if (state.unknown) throw new Error('lost provider response');
    if (kind === 'deployment') state.installed = phase === 'install';
    return { id };
  }
  const provider = {
    verifyIdentity: async e => pin(e),
    prepare: async (e, phase) => {
      pin(e);
      return { cleanup: async () => {}, packageSha256: state.wrongPackage ? '0'.repeat(64)
        : phase === 'install' ? installedDigest : cleanupDigest, submit: ({checkOnly,validationId}) => {
          if (!checkOnly) assert.equal(jobs.find(x => x.id === validationId).kind, 'validation');
          return native(checkOnly ? 'validation' : 'deployment', phase);
        } };
    },
    verifiedReport: async (e, id, expected) => {
      pin(e);
      const previous = jobs.find(x => x.id === id);
      assert.equal(previous.phase, expected.phase);
      assert.equal(expected.checkOnly, previous.kind === 'validation');
      assert.equal(expected.manifestHash, plan.hash);
      return { reportDigest: 'e'.repeat(64) };
    },
  };
  const run = phase => runOutlookDeveeFixturePhase({
    phase, plan, fixtureReceiptId: 8640360925, provider, journal,
    assertOwner: async () => { assert.equal(state.owner, true); return 'f'.repeat(64); },
    readInventory: async e => {
      pin(e);
      return { orgId: org.orgId, isSandbox: true,
        bridgeDigest: state.drift ? '0'.repeat(64) : state.installed ? installedBridge : previousBridge,
        temporaryPresent: state.installed ? removal : [],
      };
    },
    readReady: async e => { pin(e); return { orgId: org.orgId, nonAdmin: true, active: true, cleanupPrepared: true, evidenceDigest: '7'.repeat(64) }; },
    readCleanup: async e => {
      pin(e);
      return { orgId: org.orgId, activeScopeCount: 0, fixtureRecords: state.cleaned ? 0 : 1,
        pilotAssignments: 0, seatRestored: state.cleaned, evidenceDigest: '1'.repeat(64) };
    },
  });
  return { state, jobs, run, rows };
}

test('one exact DEVEE install and restore with no discretionary deletion', async () => {
  const f = fixture();
  assert.equal((await f.run('install')).payload.data.state, 'devee_pilot_installed');
  assert.equal(pendingOperations(f.rows).length, 1);
  await assert.rejects(f.run('install'), /PHASE_NOT_ELIGIBLE/);
  await assert.rejects(f.run('restore'), /CLEANUP_REQUIRED/);
  assert.equal(f.jobs.length, 2);
  f.state.cleaned = true;
  assert.equal((await f.run('restore')).payload.data.state, 'devee_pilot_restored');
  assert.equal(f.state.installed, false);
  assert.equal(pendingOperations(f.rows).length, 0);
  await assert.rejects(f.run('restore'), /PHASE_NOT_ELIGIBLE/);
  assert.deepEqual(f.jobs.map(x => [x.kind, x.phase]), [
    ['validation', 'install'], ['deployment', 'install'], ['validation', 'restore'], ['deployment', 'restore'],
  ]);
});

test('unknown original provider submission fences the exact phase', async () => {
  const f = fixture();
  f.state.unknown = true;
  await assert.rejects(f.run('install'), /lost provider response/);
  await assert.rejects(f.run('install'), /ORIGINAL_OPERATION_UNKNOWN/);
  assert.equal(f.jobs.length, 1);
});

test('ownership, preimage drift and altered packages stop before provider writes', async () => {
  for (const problem of ['owner', 'drift', 'wrongPackage']) {
    const f = fixture();
    f.state[problem] = !f.state[problem];
    await assert.rejects(f.run('install'));
    assert.deepEqual(f.jobs, []);
  }
});

test('refuses other orgs, missing install and removal of the pre-existing bridge', async () => {
  assert.throws(() => outlookDeveeFixturePlan({ ...plan, orgId: fcosSalesforceEnvironment('qat').orgId }), /SCOPE_INVALID/);
  assert.throws(() => outlookDeveeFixturePlan({ ...plan, removal: [removal[0], removal[1], plan.bridge] }), /SCOPE_INVALID/);
  const f = fixture();
  await assert.rejects(f.run('restore'), /PHASE_NOT_ELIGIBLE/);
  await assert.rejects(f.run('production'), /PHASE_REFUSED/);
  assert.deepEqual(f.jobs, []);
});

test('the immutable package pins one DEVEE bridge and three temporary cleanup components', async () => {
  const { cpSync, mkdtempSync, rmSync, writeFileSync } = await import('node:fs');
  const { join } = await import('node:path');
  const { tmpdir } = await import('node:os');
  const { fileURLToPath } = await import('node:url');
  const { readOutlookPilotPlan } = await import('../scripts/lib/rapid-release/outlook-devee-pilot-package.mjs');
  const root = fileURLToPath(new URL('../scripts/lib/rapid-release/outlook-devee-pilot-payload', import.meta.url));
  assert.equal(readOutlookPilotPlan(root).orgId, org.orgId);
  const copy = mkdtempSync(join(tmpdir(), 'outlook-pilot-package-'));
  try {
    cpSync(root, copy, { recursive: true });
    writeFileSync(join(copy, 'restore/destructiveChangesPost.xml'), '<Package/>');
    assert.throws(() => readOutlookPilotPlan(copy), /CONVERTED_PACKAGE_CHANGED/);
    cpSync(root, copy, { recursive: true });
    writeFileSync(join(copy, 'install/extra.xml'), '<Package/>');
    assert.throws(() => readOutlookPilotPlan(copy), /PACKAGE_PATH_MISMATCH/);
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
});

test('only the hash-pinned DEVEE restore purges pilot metadata during validation and apply', async () => {
  const { outlookDeveePilotDeployArgs } = await import('../scripts/lib/rapid-release/outlook-devee-pilot-native.mjs');
  for (const checkOnly of [true, false]) {
    const restore = outlookDeveePilotDeployArgs('restore', '/exact-restore.zip', checkOnly);
    assert.equal(restore.filter(arg => arg === '--purge-on-delete').length, 1);
    assert.equal(restore.includes('--dry-run'), checkOnly);
    assert.ok(!outlookDeveePilotDeployArgs('install', '/exact-install.zip', checkOnly).includes('--purge-on-delete'));
  }
  assert.throws(() => outlookDeveePilotDeployArgs('production', '/other.zip', false), /SUBMIT_REFUSED/);
});

test('native install proof requires both filing methods and exact component scope', async () => {
  const { verifyOutlookPilotNativeReport } = await import('../scripts/lib/rapid-release/outlook-devee-pilot-native.mjs');
  const { installOnly } = await import('../scripts/lib/rapid-release/outlook-devee-pilot-package.mjs');
  const id = '0AfHF000007Q6qX0AS';
  const createdDate = '2026-12-17T09:07:00.000Z';
  const options = { phase: 'install', checkOnly: true, submittedAt: createdDate };
  const good = {
    id, checkOnly: true, done: true, success: true, rollbackOnError: true, status: 'Succeeded',
    numberComponentErrors: 0, numberTestErrors: 0, createdDate,
    details: {
      componentSuccesses: installOnly.map(value => {
        const [componentType, fullName] = value.split(':');
        return { componentType, fullName, success: true, deleted: false };
      }),
      runTestResult: { successes: [
        { name: 'FCOSNominationFilingRestTest', methodName: 'attachment' },
        { name: 'FCOSOutlookDeveePilotTest', methodName: 'filesSyntheticEmailBodyPdfThroughPublicWrapper' },
        { name: 'FCOSOutlookDeveePilotTest', methodName: 'filesSyntheticNominationThroughPublicWrapper' },
        { name: 'FCOSOutlookDeveePilotTest', methodName: 'rollsBackNativeBodyFixture' },
        { name: 'FCOSOutlookDeveePilotTest', methodName: 'rollsBackNativeAttachmentFixture' },
      ] },
    },
  };
  assert.match(verifyOutlookPilotNativeReport(good, id, options).reportDigest, /^[a-f0-9]{64}$/);
  for (const alter of [
    r => { r.checkOnly = false; },
    r => { r.details.componentSuccesses[0].deleted = true; },
    r => { r.details.componentSuccesses.push({ componentType: 'ApexClass', fullName: 'unreviewed', success: true }); },
    r => { r.details.runTestResult.successes.pop(); },
  ]) {
    const changed = structuredClone(good);
    alter(changed);
    assert.throws(() => verifyOutlookPilotNativeReport(changed, id, options), /OUTLOOK_DEVEE_NATIVE/);
  }
});

test('hosted qualification installs locked dependencies before testing without provider credentials', async () => {
  const { readFileSync } = await import('node:fs');
  const qualification = readFileSync(new URL('../.github/workflows/fcos-outlook-devee-pilot-qualification.yml', import.meta.url), 'utf8');
  assert.match(qualification, /- run: npm ci --ignore-scripts --no-audit --no-fund[\s\S]+run: node --test tests\/outlookDeveePilot/);
  assert.doesNotMatch(qualification, /secrets\.|environment:|deployments: write/);
  const protectedWorkflow = readFileSync(new URL('../.github/workflows/fcos-outlook-devee-pilot.yml', import.meta.url), 'utf8');
  assert.match(protectedWorkflow, /environment: fcos-salesforce-sandbox-release/);
  assert.match(protectedWorkflow, /options: \[activate, install, grant-test-data, arm, disarm, cleanup, restore\]/);
  assert.match(protectedWorkflow, /FCOS_OUTLOOK_DEVEE_MAILBOX_READINESS_RECEIPT: \$\{\{ inputs\.mailbox_readiness_receipt \}\}/);
  assert.doesNotMatch(protectedWorkflow, /FCOS_RAPID_SALESFORCE_(?:QAT|PRODUCTION|MIRROR)|environment: fcos-production-release/);
});

test('the controller can qualify only against the unchanged live application', async () => {
  const { OUTLOOK_DEVEE_PILOT_QUALIFICATION_ID, OUTLOOK_DEVEE_PILOT_LIVE,
    validateTradeFxRuntimeProfile, requireTradeFxRuntimeAdmission } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const manifest = {
    releaseId: OUTLOOK_DEVEE_PILOT_QUALIFICATION_ID,
    candidate: { sha: OUTLOOK_DEVEE_PILOT_LIVE.sha,
      sourceDigest: 'be5211c8f60aa40766eb8e7137e4a72657e8df24152b6cded14b4130774a9396',
      lockDigest: 'f74798f4d7b49a29d92341fe41346c5caaedbe4cf116e6218ab8d97f93e7ce23' },
    previous: OUTLOOK_DEVEE_PILOT_LIVE,
    selection: { salesforce: false, database: false, broad: false },
    prerequisites: null,
    paths: [],
  };
  assert.doesNotThrow(() => validateTradeFxRuntimeProfile(undefined, manifest));
  assert.throws(() => validateTradeFxRuntimeProfile(undefined, { ...manifest, paths: ['api/outlook/nomination-filing.js'] }),
    /OUTLOOK_DEVEE_PILOT_CONTROLLER_QUALIFICATION_SCOPE_INVALID/);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'production' }), /CONTROLLER_QUALIFICATION_ONLY/);
});

test('the restored source package can be used in a new fixture without reusing its journal', () => {
  assert.notEqual(outlookDeveeFixtureJournalId(plan, 8640360925), outlookDeveeFixtureJournalId(plan, 8640360926));
  assert.throws(() => outlookDeveeFixtureJournalId(plan, undefined), /JOURNAL_ID_INVALID/);
});
