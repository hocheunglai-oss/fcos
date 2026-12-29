import { execFileSync } from 'node:child_process';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, requireCondition as check } from './contract.mjs';
import { createOutlookNomBNativeActorReadback } from './outlook-nom-b-fixture-native-readback.mjs';
import { fixtureAdoption as original } from './outlook-nom-b-fixture-adoption.mjs';

const marker = 'FCOS NOM B Pilot ';
const expiry = Date.parse('2026-12-29T15:34:08.000Z');
const actorDigest = '168d0fa6f95ab42a8fe933471fd38031cbc45a47389d3b11c064ac6fbd61f3fb';
const operatorDigest = '427f9868daf36d9b8f6bd6173be695fc97dcc20192e5adbf520c598efb32df78';

const asId = id => {
  check(typeof id === 'string' && /^[A-Za-z0-9]{18}$/u.test(id), 'NOM_B_FIXTURE_ADOPTION_NATIVE_ID_INVALID');
  return "'" + id + "'";
};
const ids = rows => rows.map(row => asId(row.Id)).join(',');

export function readOriginalFixtureNativeEvidence({ command, cwd, env, run = execFileSync }) {
  const org = fcosSalesforceEnvironment('production');
  const sf = args => {
    let output;
    try {
      output = JSON.parse(run(command, [...args, '--target-org', org.alias, '--json'], {
        cwd, env, encoding: 'utf8', timeout: 30_000, stdio: ['ignore', 'pipe', 'pipe'],
      }));
    } catch {
      throw new Error('NOM_B_FIXTURE_ADOPTION_NATIVE_READ_FAILED');
    }
    check(output.status === 0, 'NOM_B_FIXTURE_ADOPTION_NATIVE_READ_FAILED');
    return output.result;
  };
  const query = soql => {
    const response = sf(['data', 'query', '--query', soql]);
    check(response?.done === true && Array.isArray(response.records)
      && response.totalSize === response.records.length, 'NOM_B_FIXTURE_ADOPTION_NATIVE_READ_INCOMPLETE');
    return response.records;
  };
  const identity = sf(['org', 'display']);
  check(identity?.id === org.orgId && identity?.username === org.username && identity?.instanceUrl === org.instanceUrl,
    'NOM_B_FIXTURE_ADOPTION_NATIVE_ORG_CHANGED');
  const organizations = query('SELECT Id, IsSandbox FROM Organization');
  check(organizations.length === 1 && organizations[0].Id === org.orgId && organizations[0].IsSandbox === false,
    'NOM_B_FIXTURE_ADOPTION_NATIVE_ORG_CHANGED');

  const users = query("SELECT Assignee.Id, Assignee.Username FROM PermissionSetAssignment WHERE PermissionSet.Name = 'FCOS_Nomination_Filing'");
  const actorMatches = users.map(row => ({ id: row.Assignee?.Id, username: row.Assignee?.Username }))
    .filter(row => row.id && row.username && digest(row) === actorDigest);
  check(actorMatches.length === 1, 'NOM_B_FIXTURE_ADOPTION_ACTOR_CHANGED');
  const [actor] = actorMatches;
  const actorState = createOutlookNomBNativeActorReadback({ command, cwd, env, actor, run })({ verifyInstalled: true });

  const accountName = marker + original.operationId;
  const shortName = marker + original.operationId.slice(0, 32);
  const accounts = query("SELECT Id, Name FROM Account WHERE Name = '" + accountName + "' LIMIT 3");
  const exactStems = query("SELECT Id, Name, Account__c FROM STEM__c WHERE Name IN ('" + shortName + " Body','" + shortName + " PDF') LIMIT 3");
  check(accounts.length === 1 && accounts[0].Name === accountName && exactStems.length === 2
    && exactStems.every(row => row.Account__c === accounts[0].Id), 'NOM_B_FIXTURE_ADOPTION_NATIVE_PARENTS_CHANGED');
  const relatedStems = query('SELECT Id, Name, Account__c FROM STEM__c WHERE Account__c IN (' + ids(accounts) + ') LIMIT 5');
  check(relatedStems.length === 2 && exactStems.every(stem => relatedStems.some(row => row.Id === stem.Id)),
    'NOM_B_FIXTURE_ADOPTION_NATIVE_PARENTS_CHANGED');
  const nominations = query('SELECT Id, Name, STEM__c, Account__c, Port__c, RecordType.DeveloperName, Received__c, Deprecated__c'
    + ' FROM Nomination__c WHERE STEM__c IN (' + ids(exactStems) + ') LIMIT 5');
  const portReferences = [...new Set(nominations.map(row => row.Port__c))];
  check(nominations.length === 2 && portReferences.length === 1 && typeof portReferences[0] === 'string',
    'NOM_B_FIXTURE_ADOPTION_NATIVE_PAIR_CHANGED');
  const referencedPorts = query('SELECT Id, Name, Port_Area__c, Country__c, CreatedDate, CreatedById FROM Port__c WHERE Id = '
    + asId(portReferences[0]) + ' LIMIT 3');
  const [port] = referencedPorts;
  const namedPorts = query("SELECT Id, Name FROM Port__c WHERE Name = '" + shortName + " Port' LIMIT 3");
  check(referencedPorts.length === 1 && port.Id === portReferences[0] && port.Name === 'SINGAPORE'
    && port.Port_Area__c === 'SINGAPORE' && port.Country__c === 'SINGAPORE'
    && digest(port.CreatedById) === operatorDigest && Date.parse(port.CreatedDate) < expiry
    && Date.parse(port.CreatedDate) > expiry - 600_000 && namedPorts.length === 0, 'NOM_B_FIXTURE_ADOPTION_NATIVE_PORT_CHANGED');

  const pair = [['email_body', ' Body'], ['pdf_attachment', ' PDF']].map(([source, suffix]) => {
    const stem = exactStems.find(row => row.Name === shortName + suffix);
    const matches = nominations.filter(row => row.Name === marker + '| ' + source);
    const [row] = matches;
    check(stem && matches.length === 1 && row.STEM__c === stem.Id && row.Account__c === accounts[0].Id
      && row.Port__c === port.Id && row.RecordType?.DeveloperName === 'Buyer'
      && row.Received__c === '🔴' && row.Deprecated__c === false, 'NOM_B_FIXTURE_ADOPTION_NATIVE_PAIR_CHANGED');
    return { source, stemId: stem.Id, nominationId: row.Id };
  });
  const fileLinks = query('SELECT Id FROM ContentDocumentLink WHERE LinkedEntityId IN (' + ids(nominations) + ') LIMIT 5').length;
  const filingReceipts = query('SELECT Id FROM FCOS_Nomination_Filing__c WHERE CreatedById = ' + asId(actor.id) + ' LIMIT 5').length;
  const activeGrants = query("SELECT Id FROM PermissionSetAssignment WHERE PermissionSet.Name = 'FCOS_Outlook_Pilot_Fixture_Operator' LIMIT 3").length;
  check(fileLinks === 0 && filingReceipts === 0 && activeGrants === 0 && actorState.pilotGrants === 0
    && actorState.actorSessions === 0 && actorState.actorHasAccountAccess === false, 'NOM_B_FIXTURE_ADOPTION_NATIVE_ACCESS_CHANGED');
  const verifiedState = {
    runId: original.runId, operatorGrantCount: 0, actorScopes: 0, actorSessions: 0, broadAccountAccess: false,
    accounts: 1, ports: 0, exactStems: 2, relatedStems: 2, nominations: 2, sharedPortReference: true, referencedPorts: 1,
    referencedPortChecks: [{ nameMatches: false, nameCaseMatches: false, nameIsNumeric: false, nameLength: port.Name.length,
      nameIsSingapore: true, areaSingapore: true, countrySingapore: true, createdByFixtureOperator: true, createdInFixtureWindow: true }],
    nominationChecks: pair.map(() => ({ expectedSourceName: true, expectedPort: false, expectedAccount: true,
      recordType: 'Buyer', unreceivedRed: true, deprecated: false })),
    fileLinks, filingReceipts,
  };
  const adoptionEvidenceDigest = digest({
    orgId: org.orgId, runId: original.runId, operationId: original.operationId, planHash: original.planHash,
    intentHash: original.intentHash, expectedPreviousHash: original.tailHash, accountId: accounts[0].Id,
    portId: port.Id, nominationBySource: pair, verifiedState,
  });
  return {
    status: 'original_effect_verified_journal_pending', checkedAt: new Date().toISOString(), runId: original.runId,
    attempt: 1, originalIntent: original.intentId, tailReceipt: original.tailId, operationId: original.operationId,
    planHash: original.planHash, adoptionEvidenceDigest, sourcesVerified: pair.map(row => row.source),
    activeGrants, filingReceipts, fileLinks, providerWrites: 0,
  };
}
