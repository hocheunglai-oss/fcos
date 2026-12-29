import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';

const marker = 'FCOS NOM B Pilot ';
const operatorPermission = 'FCOS_Outlook_Pilot_Fixture_Operator';
const idPattern = /^[A-Za-z0-9]{18}$/u;
const asId = id => {
  check(idPattern.test(id), 'OUTLOOK_PILOT_NATIVE_ID_INVALID');
  return "'" + id + "'";
};

export function createOutlookPilotNativeFixtureProvider({ command, commandEnvironment, cwd, owner, expectedOperator,
  now = Date.now, run = execFileSync }) {
  const org = fcosSalesforceEnvironment('production');
  check(/^005[A-Za-z0-9]{15}$/u.test(expectedOperator.id), 'OUTLOOK_PILOT_NATIVE_OPERATOR_INVALID');
  const sf = args => {
    try {
      const output = run(command, [...args, '--target-org', org.alias, '--json'], {
        cwd, env: commandEnvironment, encoding: 'utf8', timeout: 40000, stdio: ['ignore','pipe','pipe'],
      });
      const parsed = JSON.parse(output);
      check(parsed.status === 0, 'OUTLOOK_PILOT_NATIVE_COMMAND_REFUSED');
      return parsed.result;
    } catch {
      throw Error('OUTLOOK_PILOT_NATIVE_COMMAND_OUTCOME_REQUIRES_READBACK');
    }
  };
  const query = soql => {
    const result = sf(['data', 'query', '--query', soql]);
    check(result.done && Array.isArray(result.records) && result.totalSize === result.records.length,
      'OUTLOOK_PILOT_NATIVE_QUERY_INCOMPLETE');
    return result.records;
  };
  const selection = ids => ids.map(asId).join(',');
  const name = operationId => {
    check(isDigest(operationId), 'OUTLOOK_PILOT_NATIVE_INTENT_INVALID');
    return marker + operationId;
  };
  function verifyOperator() {
    const display = sf(['org', 'display']);
    check(display.id === org.orgId && display.instanceUrl === org.instanceUrl && display.username === expectedOperator.username,
      'OUTLOOK_PILOT_NATIVE_ORG_MISMATCH');
    const orgState = query('SELECT Id, IsSandbox FROM Organization');
    check(orgState.length === 1 && orgState[0].Id === org.orgId && orgState[0].IsSandbox === false,
      'OUTLOOK_PILOT_NATIVE_TARGET_MISMATCH');
    const matches = query("SELECT Id, Username, IsActive FROM User WHERE Id = " + asId(expectedOperator.id));
    check(matches.length === 1 && matches[0].IsActive && matches[0].Username === display.username,
      'OUTLOOK_PILOT_NATIVE_OPERATOR_MISMATCH');
  }

  return {
    async verifyCreatePreimage({ operationId, plan }) {
      verifyOperator();
      name(operationId);
      check(plan.org === org.orgId && plan.baseline.actor !== expectedOperator.id, 'OUTLOOK_PILOT_NATIVE_TARGET_MISMATCH');
      await owner.assertInstalledFixturePackage({ planHash: digest(plan), org: org.orgId, packageSha256: plan.deveePackageSha256 });
      const grants = query("SELECT AssigneeId FROM PermissionSetAssignment WHERE PermissionSet.Name = '" + operatorPermission + "'");
      check(grants.length === 1 && grants[0].AssigneeId === expectedOperator.id, 'OUTLOOK_PILOT_NATIVE_GRANT_MISMATCH');
    },
    async createOnce({ operationId, plan }) {
      await this.verifyCreatePreimage({ operationId, plan });
      const expires = Date.parse(plan.prepareExpiresAt);
      const clock = now();
      check(expires > clock && expires <= clock + 10 * 60000
        && new Date(expires).toISOString() === plan.prepareExpiresAt, 'OUTLOOK_PILOT_NATIVE_DEADLINE_INVALID');
      const seconds = Math.floor(expires / 1000);
      const literal = new Date(seconds * 1000).toISOString().replace('T', ' ').slice(0,19);
      const claim = { planHash: digest(plan), phase: 'fixture-bind', org: org.orgId };
      await owner.assertExclusive(claim);
      await owner.assertFixtureIntent({ ...claim, operationId });
      const directory = mkdtempSync(join(tmpdir(), 'fcos-outlook-pilot-fixture-'));
      const input = join(directory, 'fixture.apex');
      try {
        writeFileSync(input, "FcosOutlookPilotStemFactory.createReviewedPair('" + operationId +
          "', Datetime.valueOfGmt('" + literal + "'));\n", { mode: 0o600, flag: 'wx' });
        const response = sf(['apex', 'run', '--file', input]);
        check(response?.compiled === true && response?.success === true, 'OUTLOOK_PILOT_NATIVE_WRITE_REQUIRES_READBACK');
      } finally {
        rmSync(directory, { recursive: true, force: true });
      }
    },
    async readOriginal(operationId, plan) {
      verifyOperator();
      const fullName = name(operationId);
      const shortName = fullName.slice(0, marker.length + 32);
      const accounts = query("SELECT Id, Name FROM Account WHERE Name = '" + fullName + "' LIMIT 3");
      const stems = query("SELECT Id, Name, Account__c FROM STEM__c WHERE Name IN ('" + shortName + " Body','" +
        shortName + " PDF') LIMIT 3");
      const ports = query("SELECT Id FROM Port__c WHERE Name = '" + shortName + " Port' LIMIT 3");
      if (!accounts.length && !stems.length && !ports.length) return null;
      check(accounts.length === 1 && accounts[0].Name === fullName && ports.length === 1 && stems.length === 2
        && stems.every(stem => stem.Account__c === accounts[0].Id), 'OUTLOOK_PILOT_NATIVE_ORIGINAL_AMBIGUOUS');
      const native = query('SELECT Id, Name, Account__c, STEM__c, Port__c, RecordType.DeveloperName, Received__c, Deprecated__c ' +
        'FROM Nomination__c WHERE STEM__c IN (' + selection(stems.map(row => row.Id)) + ') LIMIT 3');
      check(native.length === 2 && native.every(row => row.Port__c === ports[0].Id
        && row.Account__c === accounts[0].Id && row.Received__c === '🔴'), 'OUTLOOK_PILOT_NATIVE_ORIGINAL_AMBIGUOUS');
      const nominations = selection(native.map(row => row.Id));
      const statusRows = query('SELECT Id, Nomination__c FROM STEM_Status__c WHERE Nomination__c IN (' + nominations + ') LIMIT 3');
      const links = query('SELECT Id, LinkedEntityId FROM ContentDocumentLink WHERE LinkedEntityId IN (' + nominations + ') LIMIT 3');
      const receipts = query('SELECT Id, Nomination__c FROM FCOS_Nomination_Filing__c WHERE Nomination__c IN (' + nominations + ') LIMIT 3');
      const grants = query('SELECT Id FROM FCOS_NomB_Pilot_Scope__c WHERE Actor_Id__c = ' + asId(plan.baseline.actor) + ' LIMIT 1');
      check(links.length === 0 && receipts.length === 0 && grants.length === 0, 'OUTLOOK_PILOT_NATIVE_FIXTURE_ALREADY_USED');
      const rows = [['email_body',' Body'],['pdf_attachment',' PDF']].map(([sourceKind, suffix]) => {
        const stem = stems.find(row => row.Name === shortName + suffix);
        const row = native.find(entry => entry.STEM__c === stem?.Id);
        check(row && row.Name === marker + '| ' + sourceKind, 'OUTLOOK_PILOT_NATIVE_PAIR_SOURCE_MISMATCH');
        return { sourceKind, org: org.orgId, id: row.Id, name: row.Name, account: row.Account__c, stem: row.STEM__c,
          recordType: row.RecordType?.DeveloperName, received: false, deprecated: row.Deprecated__c,
          contentLinks: 0, filingReceipts: 0, activeActorGrant: false,
          stemStatusRows: statusRows.filter(status => status.Nomination__c === row.Id).length };
      });
      const parents = rows.map(row => ({ sourceKind: row.sourceKind, org: org.orgId, stem: row.stem, account: row.account,
        fixtureIntent: plan.fixtureIntent }));
      return { outcome: 'applied', operationId, fixtureIntent: plan.fixtureIntent, transactionMode: 'all_or_none', rows, parents };
    },
  };
}
