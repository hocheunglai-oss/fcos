import { execFileSync } from 'node:child_process';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { requireCondition as check } from './contract.mjs';
import { createNativeNomBRollbackCaseGuard, readNomBLiveFixtureCleanup, readNomBLiveFixtureInventory } from './outlook-nom-b-live-fixture-native.mjs';
import { readNomBWrapperReceiptProof } from './outlook-nom-b-wrapper-receipt-proof.mjs';
import { assertInstalledNomBRollbackEndpoints, verifyNomBRollbackInstallationReceipt } from './outlook-nom-b-rollback-actor-native.mjs';

const refused = 'NOM_B_LIVE_FIXTURE_CLI_READ_REFUSED';
const userId = /^005[A-Za-z0-9]{15}$/u;

// No Salesforce write or generic query entry point is exposed to callers.
// Readback uses the already verified operator in the protected runner.
export function createNomBLiveFixtureCli(input) {
  return createFixtureCli(input, 'production');
}

export function createNomBDeveeFixtureCli(input) {
  return createFixtureCli(input, 'devee');
}

function createFixtureCli({ command, env, cwd, plan, ids, assertExclusive, github,
  run = execFileSync, now = Date.now }, environment) {
  const sandbox = environment === 'devee';
  const target = fcosSalesforceEnvironment(environment);
  check(sandbox ? plan?.environment === 'devee' && plan.receiptEvidence === 'installed-wrapper'
    : plan?.environment === undefined || plan.environment === 'production', refused);
  check(typeof command === 'string' && command.length > 0 && plan?.org === target.orgId
    && userId.test(plan.operator ?? '') && typeof assertExclusive === 'function', refused);
  const frozenPlan = structuredClone(plan);
  const frozenIds = structuredClone(ids);
  function read(args) {
    try {
      const response = JSON.parse(run(command, [...args, '--target-org', target.alias, '--json'], {
        env: { ...env, SF_DISABLE_LOG_FILE: 'true' }, cwd, encoding: 'utf8', timeout: 35_000, maxBuffer: 1 << 20,
        stdio: ['ignore', 'pipe', 'pipe'],
      }));
      check(response.status === 0 && response.result, refused);
      return response.result;
    } catch {
      throw Error(refused);
    }
  }
  const query = sql => read(['data', 'query', '--query', sql]);
  const native = {
    async verifyIdentity() {
      const displayed = read(['org', 'display']);
      check(displayed.id === target.orgId && displayed.instanceUrl === target.instanceUrl
        && displayed.username === target.username, refused);
      const org = query('SELECT Id, IsSandbox FROM Organization LIMIT 2');
      const user = query("SELECT Id, Username, IsActive FROM User WHERE Id='" + frozenPlan.operator + "' LIMIT 2");
      check(org.done === true && org.totalSize === 1 && org.records?.length === 1
        && org.records[0].Id === target.orgId && org.records[0].IsSandbox === sandbox
        && user.done === true && user.totalSize === 1 && user.records?.length === 1
        && user.records[0].Id === frozenPlan.operator && user.records[0].Username === displayed.username
        && user.records[0].IsActive === true, refused);
      return { org: displayed.id, isSandbox: sandbox, userId: user.records[0].Id, username: displayed.username };
    },
    query,
  };
  async function verifyWrapper() {
    check(typeof github?.read === 'function', refused);
    await verifyNomBRollbackInstallationReceipt(github);
    const classes = read(['data', 'query', '--use-tooling-api', '--query',
      "SELECT Name,Body,ApiVersion,Status FROM ApexClass WHERE NamespacePrefix=null AND Name IN ('FCOSNomBLiveRollback','FCOSNominationFilingRest') LIMIT 3"]);
    check(classes.done === true && classes.totalSize === 2 && classes.records?.length === 2, refused);
    assertInstalledNomBRollbackEndpoints(classes.records);
  }
  const input = { native, plan: frozenPlan, ids: frozenIds, assertExclusive, verifyWrapper, now };
  async function prepareWrapperCleanup({ scope, window, closure, cases, readOriginal }) {
    check(frozenPlan.receiptEvidence === 'installed-wrapper' && scope.reviewDigest === frozenPlan.reviewDigest, refused);
    return readNomBWrapperReceiptProof({ github, scope, window, closure, cases, readOriginal,
      now: now(), assertExclusive: context => assertExclusive({ ...context, plan: frozenPlan }) });
  }
  return {
    async verifyFixtureReader({ reviewDigest }) {
      check(reviewDigest === frozenPlan.reviewDigest, refused);
      const scope = { plan: frozenPlan, phase: 'native-fixture-reader-preflight' };
      await assertExclusive(scope);
      await native.verifyIdentity();
      if (frozenPlan.receiptEvidence === 'installed-wrapper') await verifyWrapper();
      else {
        check(frozenPlan.receiptEvidence === undefined, refused);
        const receipt = read(['sobject', 'describe', '--sobject', 'FCOS_Nomination_Filing__c']);
        check(receipt.name === 'FCOS_Nomination_Filing__c' && receipt.queryable === true
          && ['Id', 'Nomination__c'].every(name => receipt.fields?.some(field => field.name === name)),
        'NOM_B_ROLLBACK_NATIVE_RECEIPT_FIELD_UNAVAILABLE');
      }
      await assertExclusive(scope);
    },
    readInventory: () => readNomBLiveFixtureInventory(input),
    readCleanup: closure => readNomBLiveFixtureCleanup({ ...input, closure }),
    prepareWrapperCleanup,
    async readWrapperCleanup(context) {
      const wrapperWitness = await prepareWrapperCleanup(context);
      const cleanup = await readNomBLiveFixtureCleanup({
        ...input, closure: { ...context.closure, cases: wrapperWitness.cases }, wrapperWitness,
      });
      return { ...cleanup, snapshotsRestored: true, snapshotProofDigest: wrapperWitness.snapshotProofDigest };
    },
    caseGuard: ({ expected, readActorAccess }) => createNativeNomBRollbackCaseGuard({ ...input, expected, readActorAccess }),
  };
}
