import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { readRollbackPilotAccess } from './outlook-devee-rollback-native-access.mjs';
import { assertInstalledNomBRollbackEndpoints } from './outlook-nom-b-rollback-actor-native.mjs';
import { digest, requireCondition as check } from './contract.mjs';
import { createNomBRollbackEnrollmentApex, forwardDeveeFixtureNativeWindowMs, forwardDeveeFixtureSubmitReserveMs,
  forwardDeveeFixtureWindowMs, readOriginalNomBRollbackEnrollment } from './outlook-nom-b-live-fixture-enrollment.mjs';
import { buildNomBRollbackRemoval, submitNomBRollbackRemovalOnce } from './outlook-nom-b-live-fixture-removal.mjs';
import { readNomBRollbackTeardown } from './outlook-nom-b-live-fixture-teardown.mjs';
import { readNomBDeveeActorPreimage } from './outlook-nom-b-devee-actor-preimage.mjs';
import { nomBPilotFixtureFiles } from '../salesforce-nom-b-fixture-scope.mjs';

const refused = 'NOM_B_ROLLBACK_ENROLLMENT_CLI_REFUSED';
const uncertain = 'NOM_B_ROLLBACK_ENROLLMENT_ORIGINAL_REQUIRES_READBACK';
const factory = 'FcosOutlookPilotStemFactory';
const operatorSet = 'FCOS_Outlook_Pilot_Fixture_Operator';

export function createNomBRollbackEnrollmentCli({ plan, owner, journal, command, env, cwd,
  readPilotAccess, now = Date.now, run = execFileSync, diagnose = () => {} }) {
  const pinnedPlan = structuredClone(plan);
  const apex = createNomBRollbackEnrollmentApex(pinnedPlan);
  const target = fcosSalesforceEnvironment(pinnedPlan.environment);
  check(typeof command === 'string' && command !== '' && typeof readPilotAccess === 'function', refused);
  const binding = { operationId: pinnedPlan.operation, planHash: digest(pinnedPlan), apexDigest: digest(Buffer.from(apex)),
    org: pinnedPlan.org, actor: pinnedPlan.actor, operator: pinnedPlan.operator };
  const owns = phase => owner.assertExclusive({ ...binding, phase });
  let submitted = false;

  function sf(args) {
    try {
      const response = JSON.parse(run(command, [...args, '--target-org', target.alias, '--json'], {
        cwd, env: { ...env, SF_DISABLE_LOG_FILE: 'true' }, encoding: 'utf8', timeout: 35_000, maxBuffer: 2 << 20,
        stdio: ['ignore', 'pipe', 'pipe'],
      }));
      check(response.status === 0 && response.result, refused);
      return response.result;
    } catch (error) {
      if (pinnedPlan.environment === 'devee' && error.code === 'ETIMEDOUT') {
        throw Error('NOM_B_DEVEE_FIXTURE_CLI_TIMEOUT');
      }
      throw Error(refused);
    }
  }
  const query = (sql, tooling = false) => sf(['data', 'query', ...(tooling ? ['--use-tooling-api'] : []), '--query', sql]);
  const all = (sql, tooling) => {
    const response = query(sql, tooling);
    check(response.done === true && Array.isArray(response.records) && response.totalSize === response.records.length, refused);
    return response.records;
  };
  const native = { query, describe: type => sf(['sobject', 'describe', '--sobject', type, '--api-version', '67.0']), verifyIdentity() {
    const logged = sf(['org', 'display']);
    check(logged.id === target.orgId && logged.username === target.username && logged.instanceUrl === target.instanceUrl, refused);
    const org = all('SELECT Id,IsSandbox FROM Organization LIMIT 2');
    const operator = all("SELECT Id,Username,IsActive FROM User WHERE Id='" + pinnedPlan.operator + "' LIMIT 2");
    check(org.length === 1 && org[0].Id === target.orgId && org[0].IsSandbox === (pinnedPlan.environment === 'devee')
      && operator.length === 1 && operator[0].Id === pinnedPlan.operator && operator[0].Username === logged.username
      && operator[0].IsActive === true, refused);
    return { org: logged.id, username: logged.username, userId: operator[0].Id, isSandbox: org[0].IsSandbox };
  } };
  const validateRequest = request => check(Object.entries(binding).every(([key, value]) => request?.[key] === value), refused);

  async function verifyIntent() {
    const rows = (await journal.read()).filter(row => row.payload.data.operationId === binding.operationId);
    check(rows.length === 1 && rows[0].payload.event === 'outlook_nom_b_production_fixture.intent'
      && rows[0].payload.data.planHash === binding.planHash && rows[0].payload.data.apexDigest === binding.apexDigest,
    uncertain);
  }

  function executeApex(source) {
    const directory = mkdtempSync(join(tmpdir(), 'fcos-nom-b-rollback-enroll-'));
    try {
      const file = join(directory, 'enroll.apex');
      writeFileSync(file, source, { mode: 0o600, flag: 'wx' });
      const response = sf(['apex', 'run', '--file', file]);
      check(response.compiled === true && response.success === true, uncertain);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  }

  async function prepareTeardown(request) {
    validateRequest(request);
    const preimage = await readNomBRollbackTeardown({ plan: pinnedPlan, native, journal,
      closure: request.closure, wrapperWitness: request.wrapperWitness, assertExclusive: ({ phase }) => owns(phase) });
    return { preimage, ...buildNomBRollbackRemoval({ plan: pinnedPlan, preimage }) };
  }

  return {
    async readDeveePilotAccess(config) {
      check(pinnedPlan.environment === 'devee' && config?.mode === 'revision-rollback-only', refused);
      await owns('native-read-effective-pilot-access');
      const state = await readRollbackPilotAccess({ verifyIdentity: native.verifyIdentity, query: all }, config, now());
      const [rollback] = config.sets;
      const profileSets = all("SELECT Id FROM PermissionSet WHERE IsOwnedByProfile=true AND ProfileId='"
        + config.profileId + "' LIMIT 2");
      check(profileSets.length === 1 && /^0PS[A-Za-z0-9]{15}$/u.test(profileSets[0].Id), refused);
      const parents = "('" + profileSets[0].Id + "','" + rollback.id + "')";
      const classes = all("SELECT Id,Name,Body,ApiVersion,Status FROM ApexClass WHERE NamespacePrefix=null "
        + "AND Name IN ('FCOSNomBLiveRollback','FCOSNominationFilingRest') LIMIT 3", true);
      assertInstalledNomBRollbackEndpoints(classes);
      const grants = all("SELECT ParentId,SetupEntityId FROM SetupEntityAccess WHERE SetupEntityType='ApexClass' AND ParentId IN " + parents);
      const accounts = all("SELECT Id FROM ObjectPermissions WHERE ParentId IN " + parents
        + " AND SObjectType='Account' AND (PermissionsRead=true OR PermissionsCreate=true OR PermissionsEdit=true "
        + "OR PermissionsDelete=true OR PermissionsViewAllRecords=true OR PermissionsModifyAllRecords=true) LIMIT 1");
      const scopes = all("SELECT Id FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c='" + pinnedPlan.actor + "' LIMIT 3");
      check(grants.length === 1 && grants[0].ParentId === rollback.id
        && grants[0].SetupEntityId === classes.find(row => row.Name === 'FCOSNomBLiveRollback').Id
        && accounts.length === 0 && scopes.length <= 2, refused);
      await owns('native-read-effective-pilot-access');
      return { actor: pinnedPlan.actor, actorActive: state.active,
        rollbackClassAccess: state.assignments.length === 1, committingClassAccess: false, noBroadAccountAccess: true,
        rollbackWrapperVerified: true, sessionClosed: state.sessions.length === 0, scopeClosed: scopes.length === 0 };
    },
    async verifyClosedDeveeActor() {
      check(pinnedPlan.environment === 'devee', refused);
      await owns('native-closed-pilot-preflight');
      const closed = await readNomBDeveeActorPreimage({ native });
      check(closed.operator === pinnedPlan.operator && closed.actor === pinnedPlan.actor, refused);
      await owns('native-closed-pilot-preflight');
      return closed;
    },
    async readOriginal(request) {
      validateRequest(request);
      return readOriginalNomBRollbackEnrollment({ plan: pinnedPlan, native,
        assertExclusive: ({ phase }) => owns(phase) });
    },
    async cleanupExact(input, { closure, wrapperWitness }) {
      // First qualify native execution in DEVEE through the protected owner.
      check(pinnedPlan.environment === 'devee' && input.reviewDigest === pinnedPlan.reviewDigest, refused);
      return submitNomBRollbackRemovalOnce({ journal, owner, identity: input, cleanupOperationId: input.operationId, closure,
        prepare: () => prepareTeardown({ ...binding, closure, wrapperWitness }),
        submit: source => {
          native.verifyIdentity();
          executeApex(source);
        },
      });
    },
    async submitOnce(request) {
      let phase = 'native-admission';
      const mark = next => {
        phase = next;
        if (pinnedPlan.environment === 'devee') diagnose({ phase, status: 'started',
          remainingMs: Math.max(0, Date.parse(pinnedPlan.expiresAt) - now()) });
      };
      try {
        validateRequest(request);
        check(!submitted && request.apex === apex && Date.parse(pinnedPlan.issuedAt) <= now()
          && now() < Date.parse(pinnedPlan.expiresAt), uncertain);
        await owns('native-enrollment-preflight');
        await verifyIntent();
        mark('native-identity');
        native.verifyIdentity();
        mark('native-factory');
        const classes = all("SELECT Name,Body,Status FROM ApexClass WHERE NamespacePrefix=null AND Name='" + factory + "' LIMIT 2", true);
        const body = classes[0]?.Body?.replace(/\r\n/g, '\n').replace(/\n$/u, '');
        const factoryDigest = nomBPilotFixtureFiles['classes/' + factory + '.cls'];
        check(classes.length === 1 && classes[0].Name === factory && classes[0].Status === 'Active' && typeof body === 'string'
          && [body, body + '\n'].some(value => digest(Buffer.from(value)) === factoryDigest), refused);
        mark('native-operator-grant');
        const operatorGrants = all("SELECT AssigneeId,IsActive,ExpirationDate FROM PermissionSetAssignment WHERE PermissionSet.Name='"
          + operatorSet + "' LIMIT 2");
        const expiry = Date.parse(operatorGrants[0]?.ExpirationDate);
        check(operatorGrants.length === 1 && operatorGrants[0].AssigneeId === pinnedPlan.operator && operatorGrants[0].IsActive === true
          && expiry >= Date.parse(pinnedPlan.expiresAt) && expiry <= now() + 600_000, refused);
        mark('native-pilot-access');
        const access = await readPilotAccess(binding);
        check(access?.actor === pinnedPlan.actor && access.actorActive === true && access.rollbackClassAccess === true
          && access.committingClassAccess === false && access.noBroadAccountAccess === true
          && access.scopeClosed === true && access.sessionClosed === true, refused);
        mark('native-final-intent');
        await owns('native-enrollment-submit');
        // Recheck the original intent after the reads and just before the only write.
        await verifyIntent();
        if (pinnedPlan.environment === 'devee'
          && Date.parse(pinnedPlan.expiresAt) - Date.parse(pinnedPlan.issuedAt) === forwardDeveeFixtureWindowMs) {
          const remaining = Date.parse(pinnedPlan.expiresAt) - now();
          check(remaining >= forwardDeveeFixtureSubmitReserveMs && remaining <= forwardDeveeFixtureNativeWindowMs,
            'NOM_B_DEVEE_FIXTURE_TIME_BUDGET');
        }
        check(now() < Date.parse(pinnedPlan.expiresAt) && !submitted, uncertain);
        mark('native-apex');
        submitted = true;
        executeApex(apex);
        if (pinnedPlan.environment === 'devee') diagnose({ phase, status: 'acknowledged' });
      } catch (error) {
        if (pinnedPlan.environment === 'devee') {
          const outcomes = { NOM_B_DEVEE_FIXTURE_TIME_BUDGET: 'insufficient_time',
            NOM_B_DEVEE_FIXTURE_CLI_TIMEOUT: 'cli_timeout' };
          diagnose({ phase, status: 'stopped',
            outcome: outcomes[error.message] ?? (phase === 'native-apex' ? 'acknowledgement_unverified' : 'preflight_refused'),
            remainingMs: Math.max(0, Date.parse(pinnedPlan.expiresAt) - now()) });
        }
        throw error;
      }
    },
  };
}
