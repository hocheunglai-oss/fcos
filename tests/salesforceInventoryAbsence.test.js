import assert from 'node:assert/strict';
import test from 'node:test';
import { proveSalesforceInventoryAbsence } from '../scripts/lib/salesforce-inventory-absence.mjs';
import { nomBOAuthCatalogControls, nomBOAuthRegistration } from '../scripts/lib/salesforce-nom-b-oauth-registration.mjs';

test('NOM B OAuth absence requires all native catalog controls and refuses an existing global alias', () => {
  const expectedAbsentComponents = Object.keys(nomBOAuthRegistration);
  const verify = changes => proveSalesforceInventoryAbsence({
    expectedAbsentComponents, presentComponents: [],
    query: () => assert.fail('Use native OAuth metadata catalogs'),
    listMetadata: type => changes[type] || [{ type, fullName: nomBOAuthCatalogControls[type] }],
  });
  assert.deepEqual(verify({}).absentComponents, expectedAbsentComponents);
  assert.throws(() => verify({ ExternalClientApplication: [] }), /catalog failed/);
  const type = 'ExtlClntAppGlobalOauthSettings';
  assert.throws(() => verify({ [type]: [
    { type, fullName: nomBOAuthCatalogControls[type] },
    { type, fullName: 'FCOS_NOM_B_Filing_Production_oauth' },
  ] }), /expected absent metadata is present/);
  assert.throws(() => proveSalesforceInventoryAbsence({
    expectedAbsentComponents: ['ExternalClientApplication:UnreviewedApp'], presentComponents: [],
  }), /Unsupported Salesforce OAuth inventory absence scope/);
});

const expectedAbsentComponents = ['ApexClass:Missing', 'CustomObject:Missing__c', 'CustomField:Missing__c.Amount__c',
  'CustomField:Known__c.Amount__c', 'ValidationRule:Known__c.MissingRule', 'PermissionSet:Missing'];
const presentComponents = ['ApexClass:Present', 'CustomObject:Known__c', 'CustomField:Known__c.Control__c',
  'ValidationRule:Known__c.ControlRule', 'PermissionSet:Present'];
const parent = '01I000000000001AAA';

function fixture({ catalog = {}, metadata = [], truncated = false } = {}) {
  const calls = [];
  const query = (soql, tooling) => {
    calls.push({ soql, tooling });
    const [, type] = / FROM (\w+) WHERE /u.exec(soql);
    const records = catalog[type] || {
      ApexClass: [{ Name: 'Present' }],
      CustomObject: [{ Id: parent, DeveloperName: 'Known' }],
      CustomField: [{ DeveloperName: 'Control', TableEnumOrId: parent }],
      ValidationRule: [{ ValidationName: 'ControlRule', EntityDefinitionId: parent.slice(0, 15) },
        { ValidationName: 'MissingRule', EntityDefinitionId: '01I000000000002' }],
      PermissionSet: [{ Name: 'Present' }],
    }[type];
    return { records, totalSize: records.length, done: !truncated };
  };
  return { calls, verify: () => proveSalesforceInventoryAbsence({
    expectedAbsentComponents, presentComponents, query, listMetadata(type) {
      assert.equal(type, 'CustomObject');
      return metadata;
    },
  }) };
}

test('native catalog proves absence by exact parent and name with positive controls', () => {
  const f = fixture();
  const proof = f.verify();
  assert.deepEqual(proof.absentComponents, expectedAbsentComponents);
  assert.equal(proof.absenceVerificationMethod, 'native-metadata-catalog');
  assert.match(proof.absenceEvidenceSha256, /^[a-f0-9]{64}$/u);
  assert.equal(f.calls.length, 5);
  assert.equal(f.calls.find(({ soql }) => soql.includes(' FROM PermissionSet ')).tooling, false);
  const field = f.calls.find(({ soql }) => soql.includes(' FROM CustomField ')).soql;
  assert.match(field, /TableEnumOrId IN \('01I000000000001AAA'\)/u);
  assert.match(field, /'Amount','Control'/u);
});

test('catalog blocks metadata drift, an inaccessible control, and incomplete provider responses', () => {
  assert.throws(() => fixture({ catalog: { ValidationRule: [
    { ValidationName: 'ControlRule', EntityDefinitionId: parent.slice(0, 15) },
    { ValidationName: 'MissingRule', EntityDefinitionId: parent },
  ] } }).verify(), /expected absent metadata is present: ValidationRule:Known__c.MissingRule/);
  assert.throws(() => fixture({ catalog: { CustomField: [] } }).verify(), /failed its CustomField control/);
  assert.throws(() => fixture({ truncated: true }).verify(), /catalog response is incomplete/);
});

test('reconciles recycled objects only when both catalogs confirm active parents and absence', () => {
  const formerId = '01I000000000002AAA';
  const recycled = { Id: formerId, DeveloperName: 'Missing' };
  const customObjects = [{ Id: parent, DeveloperName: 'Known' }, recycled, { Id: '01I000000000003AAA', DeveloperName: 'Missing' }];
  const entity = { DurableId: parent.slice(0, 15), QualifiedApiName: 'Known__c', NamespacePrefix: null };
  const metadataParent = { type: 'CustomObject', id: parent, fullName: 'Known__c' };
  const catalog = { CustomObject: customObjects, EntityDefinition: [entity] };
  const metadata = [metadataParent];
  const f = fixture({ catalog, metadata });
  assert.deepEqual(f.verify().absentComponents, expectedAbsentComponents);
  assert.equal(f.calls.filter(({ soql }) => soql.includes(' FROM EntityDefinition ')).length, 1);

  const activeEntity = { DurableId: formerId.slice(0, 15), QualifiedApiName: 'Missing__c', NamespacePrefix: null };
  const activeMetadata = { type: 'CustomObject', id: formerId, fullName: 'Missing__c' };
  assert.throws(() => fixture({ catalog, metadata: [...metadata, activeMetadata] }).verify(), /active catalog parent could not be verified/);
  assert.throws(() => fixture({ catalog: { ...catalog, EntityDefinition: [] }, metadata }).verify(), /active catalog parent could not be verified/);
  assert.throws(() => fixture({ catalog: { ...catalog, EntityDefinition: [entity, activeEntity] },
    metadata: [...metadata, activeMetadata] }).verify(), /expected absent metadata is present: CustomObject:Missing__c/);
});

test('UI metadata uses exact action names and independently checks a completely empty permission catalog', () => {
  const expectedAbsentComponents = ['ApexPage:NativeInvoice', 'CustomPermission:NativeInvoice', 'QuickAction:Invoice__c.Finalize'];
  const presentComponents = ['ApexPage:ConfirmationToBuyer', 'QuickAction:Account.Child_Account'];
  let permissions = [], actions = [{ type: 'QuickAction', fullName: 'Account.Child_Account' },
    { type: 'QuickAction', fullName: 'Other__c.Finalize' }];
  const input = { expectedAbsentComponents, presentComponents,
    query(soql, tooling) {
      const page = soql.includes(' FROM ApexPage ');
      assert.equal(tooling, page);
      if (!page) assert.equal(soql, 'SELECT DeveloperName FROM CustomPermission WHERE NamespacePrefix = null');
      const records = page ? [{ Name: 'ConfirmationToBuyer' }] : [];
      return { done: true, totalSize: records.length, records };
    },
    listMetadata(type) { return type === 'CustomPermission' ? permissions : actions; } };
  assert.deepEqual(proveSalesforceInventoryAbsence(input).absentComponents, expectedAbsentComponents);
  permissions = [{ type: 'CustomPermission', fullName: 'Unexpected' }];
  assert.throws(() => proveSalesforceInventoryAbsence(input), /nonempty CustomPermission catalog/);
  permissions = [];
  actions = [...actions, { type: 'QuickAction', fullName: 'Invoice__c.Finalize' }];
  assert.throws(() => proveSalesforceInventoryAbsence(input), /expected absent metadata is present: QuickAction:Invoice__c.Finalize/);
});
