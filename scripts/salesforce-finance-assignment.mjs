import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { requireCondition } from './lib/rapid-release/contract.mjs';
import { executeTradeFxAssignmentOnly } from './lib/rapid-release/trade-fx-assignment-only.mjs';
import {
  dedicatedTradeFxStaffQueries,
  previewDedicatedTradeFxStaffGrants,
} from './lib/rapid-release/trade-fx-dedicated-staff-plan.mjs';

const org = fcosSalesforceEnvironment('production');
const identityError = 'FINANCE_ASSIGNMENT_SALESFORCE_IDENTITY_UNVERIFIED';
const readError = 'FINANCE_ASSIGNMENT_READ_FAILED';
const writeError = 'FINANCE_ASSIGNMENT_NATIVE_BATCH_UNVERIFIED';

export function createFinanceSalesforceTransport(execute = execFileSync) {
  function run(args, code, input) {
    try {
      return JSON.parse(execute('sf', args, {
        encoding: 'utf8', input, stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'],
        timeout: 25000, maxBuffer: 192000,
      }));
    } catch {
      throw Object.assign(new Error(code), { code });
    }
  }

  function verifyIdentity() {
    const auth = run(['org', 'list', 'auth', '--json'], identityError);
    const matches = auth.result?.filter(row => row.alias === org.alias);
    requireCondition(auth.status === 0 && matches?.length === 1 && matches[0].orgId === org.orgId
      && matches[0].username === org.username && matches[0].instanceUrl === org.instanceUrl, identityError);
  }

  function query(soql) {
    const reply = run(['data', 'query', '--target-org', org.alias, '--api-version', '67.0', '--query', soql, '--json'], readError);
    requireCondition(reply.status === 0 && reply.result?.done === true && !reply.result.nextRecordsUrl
      && Array.isArray(reply.result.records) && reply.result.totalSize === reply.result.records.length, readError);
    return reply.result;
  }

  return {
    readSnapshot() {
      verifyIdentity();
      const organization = query(dedicatedTradeFxStaffQueries.organization);
      requireCondition(organization.records.length === 1 && organization.records[0].Id === org.orgId
        && organization.records[0].IsSandbox === false, identityError);
      const actors = query(dedicatedTradeFxStaffQueries.actors);
      const sets = query(dedicatedTradeFxStaffQueries.sets);
      const assignments = query(dedicatedTradeFxStaffQueries.assignments);
      return { organization, actors, sets, assignments, complete: true, observedAt: new Date().toISOString() };
    },
    insertAssignments(missing, { allOrNone, expectedOrgId }) {
      verifyIdentity();
      requireCondition(expectedOrgId === org.orgId && allOrNone === true && missing.length === 4, writeError);
      const records = missing.map(({ AssigneeId, PermissionSetId }) => {
        requireCondition(/^005[A-Za-z0-9]{15}$/u.test(AssigneeId) && /^0PS[A-Za-z0-9]{15}$/u.test(PermissionSetId), writeError);
        return { attributes: { type: 'PermissionSetAssignment' }, AssigneeId, PermissionSetId };
      });
      const result = run(['api', 'request', 'rest', '/services/data/v67.0/composite/sobjects',
        '--target-org', org.alias, '--method', 'POST', '--body', '-'], writeError, JSON.stringify({ allOrNone, records }));
      requireCondition(Array.isArray(result) && result.length === records.length && result.every(row => row.success === true
        && /^0Pa[A-Za-z0-9]{15}$/u.test(row.id) && Array.isArray(row.errors) && row.errors.length === 0), writeError);
    },
  };
}

// The protected host must supply the authenticated approval, live proof and journal.
// The interactive CLI exposes only the read-only preview.
export function applyFinanceAssignment({ expected, priorIntent, verifyReporter, authorize, persistIntent, persistResult }) {
  return executeTradeFxAssignmentOnly({ expected, priorIntent, verifyReporter, authorize, persistIntent, persistResult,
    ...createFinanceSalesforceTransport() });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    requireCondition(process.argv.length === 3 && process.argv[2] === 'preview', 'USAGE_NODE_SALESFORCE_FINANCE_ASSIGNMENT_PREVIEW');
    const start = Date.now();
    const { preimageDigest, changes } = previewDedicatedTradeFxStaffGrants({
      snapshot: createFinanceSalesforceTransport().readSnapshot(), allowSatisfied: true,
    });
    console.log(JSON.stringify({ environment: org.key, preimageDigest, changes, elapsedMs: Date.now() - start, paymentWrites: 0 }, null, 2));
  } catch (error) {
    console.error(error.code || 'FINANCE_ASSIGNMENT_PREVIEW_FAILED');
    process.exitCode = 1;
  }
}
