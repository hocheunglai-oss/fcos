import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import test from 'node:test';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { createSalesforceWorkflowState, updateSalesforceEnvironmentState, SALESFORCE_RELEASE_MODE } from '../scripts/salesforce-workflow-state.mjs';
import { openSalesforcePromotionJournal, salesforcePromotionHash as hash } from '../scripts/lib/salesforce-promotion-journal.mjs';
import { INVENTORY_BASELINE_MODE, REVIEWED_SALESFORCE_MODE, assertNativeSupplementalContext, createReviewedSalesforcePlan, inventoryFromFiles, matchesProjectedNativeInventory, matchesSalesforceCheckpoint, parseReviewedPackage, projectedNativeInventoryHash, reviewedCheckpointInventory, verifyReviewedOrgInventory, runReviewedSalesforceRelease, assertReviewedJobReport, assertProductionAuthorization } from '../scripts/lib/salesforce-reviewed-release.mjs';
import { assertSalesforceProductionSettingCompatibility, assertReviewedInputsUnchanged, baselineGitInventory, cliSalesforceProvider, equivalentInvoiceBootstrapField, equivalentNativeApexApiVersion, equivalentNativeSerialization, hasDisabledInvoiceTestProfileWitness, isKoreaDeskHistoryCheckpoint, loadReviewedSalesforcePlan, normalizeKoreaDeskHistoryReadback, normalizeStemChargeDeniedProfile, reconstructInvoiceTestProfile, removeVerifiedStemSupplementalContext, reviewedSalesforceOptions } from '../scripts/deploy-salesforce-reviewed-manifest.mjs';
import { reviewedDeveePublicationProof } from '../scripts/sync-salesforce-reviewed-repository.mjs';
import { applyReviewedPrerequisites, verifyPreBootstrapStage } from '../scripts/lib/rapid-release/salesforce-reviewed-adapter.mjs';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { editorDesktopCaseSetDigest } from '../scripts/lib/rapid-release/salesforce-devee-desktop-checkpoint.mjs';

const policy = FCOS_CONNECTION_POLICY.providers.find(({ id }) => id === 'salesforce');
const fixedNow = new Date('2026-11-06T10:00:00.000Z');
const now = () => fixedNow;
const jobId = n => `0Af${String(n).padStart(12, '0')}AAA`;
const packageXml = ids => Buffer.from(`<?xml version="1.0"?><Package xmlns="http://soap.sforce.com/2006/04/metadata">${ids.map(id => {
  const [type, member] = id.split(':'); return `<types><members>${member}</members><name>${type}</name></types>`;
}).join('')}<version>65.0</version></Package>`);
const files = { 'classes/Example.cls': Buffer.from('class Example {}\n'), 'classes/Example.cls-meta.xml': Buffer.from('<ApexClass/>\n') };
const validationRuleId = 'ValidationRule:Trade_Document_Line__c.Exactly_One_Document_Parent';
const validationRulePath = 'objects/Trade_Document_Line__c/validationRules/Exactly_One_Document_Parent.validationRule-meta.xml';

test('Native Apex metadata accepts a trailing decimal zero without changing API version or activation status', () => {
  const definition = (version, status = 'Active') => `<ApexClass xmlns="http://soap.sforce.com/2006/04/metadata"><apiVersion>${version}</apiVersion><status>${status}</status></ApexClass>`;
  assert.equal(equivalentNativeApexApiVersion(definition('55'), definition('55.0')), true);
  assert.equal(equivalentNativeApexApiVersion(definition('64'), definition('64.0')), true);
  assert.equal(equivalentNativeApexApiVersion(definition('55'), definition('56.0')), false);
  assert.equal(equivalentNativeApexApiVersion(definition('55'), definition('55.1')), false);
  assert.equal(equivalentNativeApexApiVersion(definition('55'), definition('55.0', 'Inactive')), false);
});

test('Korea Desk readback preserves byte pins for unrelated STEM fields and both record-type choices', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fcos-korea-history-'));
  const field = 'objects/STEM__c/fields/Factoring_Invoice__c.field-meta.xml';
  const recordType = 'objects/STEM__c/recordTypes/Historical.recordType-meta.xml';
  const baseline = {
    [field]: '<CustomField>\n    <label>Factoring Invoice</label>\n</CustomField>\n',
    [recordType]: '<RecordType>\n    <active>true</active>\n</RecordType>\n',
  };
  const observed = {
    [field]: baseline[field].replace('</CustomField>', '    <trackHistory>false</trackHistory>\n</CustomField>'),
    [recordType]: baseline[recordType].replace('</RecordType>', `    <picklistValues>
        <picklist>Korea_Desk__c</picklist>
        <values>
            <fullName>No</fullName>
            <default>false</default>
        </values>
        <values>
            <fullName>Yes</fullName>
            <default>false</default>
        </values>
    </picklistValues>
</RecordType>`),
  };
  const pins = Object.fromEntries(Object.entries(baseline).map(([name, value]) => [name, { sha256: hash(value), size: Buffer.byteLength(value) }]));
  const write = (name, value) => {
    const target = path.join(root, name);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, value);
  };
  try {
    for (const [name, value] of Object.entries(observed)) write(name, value);
    const effects = normalizeKoreaDeskHistoryReadback(root, pins);
    for (const [name, value] of Object.entries(observed)) {
      assert.deepEqual(effects[name], { sha256: hash(value), size: Buffer.byteLength(value) });
      assert.equal(readFileSync(path.join(root, name), 'utf8'), baseline[name]);
    }
    assert.throws(() => normalizeKoreaDeskHistoryReadback(root, { [recordType]: pins[recordType] }), /lacks the reviewed Korea Desk choices/u);
    const drift = {
      [field]: observed[field].replace('History>false', 'History>true'),
      [recordType]: observed[recordType].replace('<default>false', '<default>true'),
    };
    for (const [name, value] of Object.entries(drift)) write(name, value);
    assert.deepEqual(normalizeKoreaDeskHistoryReadback(root, pins), {});
    for (const [name, value] of Object.entries(drift)) assert.equal(readFileSync(path.join(root, name), 'utf8'), value);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('Korea Desk recovery verifies installed history only for both exact field pins', () => {
  const object = 'objects/STEM__c/STEM__c.object-meta.xml';
  const member = 'objects/STEM__c/fields/Korea_Desk_Member__c.field-meta.xml';
  const decision = 'objects/STEM__c/fields/Korea_Desk__c.field-meta.xml';
  const plan = {
    review: { nativeSupplementalContext: {}, bootstrap: {} },
    finalInventory: { files: {
      [object]: { sha256: '96448ae17f4ce7422ef8c81b7ee14469c5a071a58b793401a3ee93a3c89362d4' },
      [member]: { sha256: '9a0e9eacdc2a51643f3c664204e3ee49aecdb92094f830808a8f56ae391c1b9e' },
      [decision]: { sha256: 'b9e1189e36ba2ea8f74a2a8de9a37d6f69cea30ed9f218cab9fbeeb3d76b2f73' },
    } },
  };
  const installed = {
    [member]: { sha256: '26ff7ceba47e4a4a3b7fbeffe6e5d5189b24ebfcb569827548bac95fa604d1b3' },
    [decision]: { sha256: '1d83d7598172afcbf2918e767e1a9c3397df80148d662d5e6fd9891a34141ef9' },
  };
  assert.equal(isKoreaDeskHistoryCheckpoint(plan, [object, member, decision]), true);
  assert.equal(isKoreaDeskHistoryCheckpoint(plan, [], installed), true);
  assert.equal(isKoreaDeskHistoryCheckpoint(plan, [], { [member]: installed[member] }), false);
  assert.equal(isKoreaDeskHistoryCheckpoint(plan, [], { ...installed, [decision]: { sha256: '0'.repeat(64) } }), false);
  assert.equal(isKoreaDeskHistoryCheckpoint(plan, []), false);
  plan.finalInventory.files[object].sha256 = '0'.repeat(64);
  assert.equal(isKoreaDeskHistoryCheckpoint(plan, [], installed), false);
});

function fixture({ bootstrap = false, level = 'RunLocalTests', inventoryBaseline = false, validationRule = false, asymmetric = false, nativeRaw = false } = {}) {
  const baselineInventory = inventoryFromFiles(files);
  const finalFiles = { ...files, 'classes/Example.cls': Buffer.from('class Example { String value; }\n') };
  const componentIds = ['ApexClass:Example'];
  if (bootstrap) {
    finalFiles['objects/Demo__c/fields/Value__c.field-meta.xml'] = Buffer.from('<CustomField/>\n');
    finalFiles['permissionsets/Reviewed.permissionset-meta.xml'] = Buffer.from('<PermissionSet/>\n');
    componentIds.push('CustomField:Demo__c.Value__c', 'PermissionSet:Reviewed');
  }
  if (validationRule) {
    finalFiles[validationRulePath] = Buffer.from('<ValidationRule/>\n');
    componentIds.push(validationRuleId);
  }
  const finalInventory = inventoryFromFiles(finalFiles), manifestBytes = packageXml(componentIds);
  let baselineWorkflow = createSalesforceWorkflowState({ sourceTreeHash: baselineInventory.sourceTreeHash, now: fixedNow });
  const reports = new Map();
  const makeReport = (id, validation, { zero = false, date = fixedNow.toISOString() } = {}) => ({
    id, status: 'Succeeded', done: true, success: true, checkOnly: validation, rollbackOnError: true,
    numberComponentErrors: 0, numberTestErrors: 0, numberComponentsDeployed: 1, numberComponentsTotal: 1,
    numberTestsCompleted: zero ? 0 : 2, numberTestsTotal: zero ? 0 : 2, completedDate: date,
    details: { componentSuccesses: componentIds.map(id => { const [componentType, fullName] = id.split(':'); return { componentType, fullName, success: true }; }),
      runTestResult: { successes: [{ name: 'ExampleTest', methodName: 'works' }], codeCoverageWarnings: [] } },
  });
  for (const [index, environment] of policy.environments.entries()) {
    const validationId = jobId(index * 2 + 1), deploymentId = jobId(index * 2 + 2);
    const common = { status: 'Succeeded', sourceTreeHash: baselineInventory.sourceTreeHash, releaseMode: SALESFORCE_RELEASE_MODE,
      deploymentScope: 'force-app/main/default', testLevel: 'RunLocalTests', completedAt: '2026-11-01T00:00:00.000Z' };
    baselineWorkflow = updateSalesforceEnvironmentState(baselineWorkflow, environment.key, {
      validation: { ...common, jobId: validationId, checkOnly: true },
      deployment: { ...common, jobId: deploymentId, validationJobId: validationId, checkOnly: false },
    });
    reports.set(validationId, makeReport(validationId, true)); reports.set(deploymentId, makeReport(deploymentId, false, { zero: true }));
  }
  const bootstrapIds = componentIds.filter(id => !id.startsWith('Apex') && id !== validationRuleId);
  const bootstrapBytes = bootstrap ? packageXml(bootstrapIds) : null;
  const componentPaths = {
    'ApexClass:Example': Object.keys(files),
    'CustomField:Demo__c.Value__c': ['objects/Demo__c/fields/Value__c.field-meta.xml'],
    'PermissionSet:Reviewed': ['permissionsets/Reviewed.permissionset-meta.xml'],
    [validationRuleId]: [validationRulePath],
  };
  const review = { schemaVersion: 1, releaseMode: REVIEWED_SALESFORCE_MODE, sourceTreeHash: finalInventory.sourceTreeHash,
    manifestSha256: hash(manifestBytes), baselineCommit: 'a'.repeat(40), baselineSourceTreeHash: baselineInventory.sourceTreeHash,
    baselineInventoryHash: baselineInventory.inventoryHash, baselineWorkflowPath: 'proof/baseline.json',
    components: componentIds.map(id => ({ id, files: componentPaths[id], dependsOn: [] })),
    dependencyReview: { complete: true, reviewer: 'reviewer', evidence: 'reviewed source dependency inventory' },
    testPlan: { level, tests: level === 'RunSpecifiedTests' ? ['ExampleTest'] : [], minimumTests: 1 },
    permissionSets: bootstrap ? ['Reviewed'] : [],
    ...(bootstrap ? { bootstrap: { manifestPath: 'manifest/bootstrap.xml', sha256: hash(bootstrapBytes), components: bootstrapIds, permissionSets: ['Reviewed'] } } : {}),
  };
  if (inventoryBaseline) { review.baselineMode = INVENTORY_BASELINE_MODE; delete review.baselineWorkflowPath; baselineWorkflow = null; }
  if (nativeRaw) {
    const raw = source => inventoryFromFiles({ ...source, 'profiles/Example.profile-meta.xml': Buffer.from('<Profile/>\r\n') });
    const before = raw(files), after = raw(finalFiles);
    const descriptor = ({ files, inventoryHash }) => ({ files, inventoryHash });
    review.nativeInventories = Object.fromEntries(policy.environments.map(({ key, orgId }) =>
      [key, { orgId, baseline: descriptor(before), final: descriptor(after) }]));
    const retrieval = { path: 'stable.xml', sha256: hash(packageXml(['Profile:Example'])),
      apex: { path: 'apex.xml', sha256: hash(packageXml(componentIds)) } };
    review.inventoryManifests = { [before.inventoryHash]: retrieval, [after.inventoryHash]: retrieval };
  }
  let orgBaselineInventories;
  if (asymmetric) {
    const [field, permission] = bootstrapIds;
    orgBaselineInventories = {
      devee: inventoryFromFiles({ ...files, [componentPaths[field][0]]: finalFiles[componentPaths[field][0]] }),
      qat: inventoryFromFiles({ ...files, [componentPaths[permission][0]]: finalFiles[componentPaths[permission][0]] }),
      production: baselineInventory,
    };
    review.orgBaselines = Object.fromEntries(policy.environments.map(({ key, orgId }, index) => {
      const { sourceTreeHash, inventoryHash } = orgBaselineInventories[key];
      return [key, { orgId, commit: String(index + 1).repeat(40), sourceTreeHash, inventoryHash }];
    }));
  }
  const inputs = { review, manifestBytes, bootstrapBytes, baselineWorkflow, baselineInventory, orgBaselineInventories, finalInventory, policy };
  const plan = createReviewedSalesforcePlan(inputs);
  const directory = mkdtempSync(path.join(tmpdir(), 'fcos-reviewed-sf-'));
  let journal = openSalesforcePromotionJournal({ directory, binding: plan.binding, now });
  const calls = [], assignments = new Set(), checkpoints = [];
  const orgInventories = new Map(policy.environments.map(({ key }) => [key, structuredClone(reviewedCheckpointInventory(plan, {}, key))]));
  let sequence = 100;
  const provider = {
    async verifyInventory(environment, expected) { calls.push(['inventory', environment.key, expected.expectedInventoryHash]);
      const actual = orgInventories.get(environment.key);
      return { orgId: environment.orgId, sourceTreeHash: actual.sourceTreeHash || null, inventoryHash: actual.inventoryHash, verifiedAt: fixedNow.toISOString(), evidenceSha256: 'a'.repeat(64),
        verificationMethod: actual.nativeExport ? 'metadata-api-reviewed-native-byte-inventory' : 'metadata-api-owned-tree-inventory',
        scope: 'force-app/main/default', observedInventory: structuredClone(actual.files),
        ...(actual.nativeExport ? { nativeSourceTreeHash: 'd'.repeat(64), apexProjectionVerified: actual.verifyApexProjection === true } : {}),
        ...(actual.absentComponents ? { absentComponents: actual.absentComponents, absenceVerificationMethod: 'native-metadata-catalog',
          absenceEvidenceSha256: 'b'.repeat(64) } : {}),
        identity: { alias: environment.alias, orgId: environment.orgId, isSandbox: environment.isSandbox, username: environment.username || 'production@example.invalid', connectedStatus: 'Connected' } }; },
    async verifyIdentity(environment) { calls.push(['identity', environment.key]); },
    async report(environment, id) { calls.push(['report', environment.key, id]); return reports.get(id); },
    async validate(environment) { const id = jobId(++sequence); calls.push(['validate', environment.key, id]); reports.set(id, makeReport(id, true)); return { id }; },
    async deploy(environment, validationId) {
      const id = jobId(++sequence);
      calls.push(['deploy', environment.key, validationId, id]);
      reports.set(id, makeReport(id, false, { zero: true }));
      orgInventories.set(environment.key, structuredClone(reviewedCheckpointInventory(plan, { deployment: { status: 'Succeeded' } }, environment.key)));
      return { id };
    },
    async bootstrap(environment) { const id = jobId(++sequence); calls.push(['bootstrap', environment.key, id]);
      const report = makeReport(id, false, { zero: true });
      report.details.componentSuccesses = bootstrapIds.map(id => { const [componentType, fullName] = id.split(':'); return { componentType, fullName, success: true }; });
      reports.set(id, report); orgInventories.set(environment.key, reviewedCheckpointInventory(plan, { bootstrap: { status: 'Succeeded' } }, environment.key)); return { id }; },
    async permissionAssigned(environment, name) { calls.push(['permission-read', environment.key, name]); return assignments.has(`${environment.key}:${name}`); },
    async assignPermission(environment, name) { calls.push(['permission-write', environment.key, name]); assignments.add(`${environment.key}:${name}`); },
    async mirror(action, { deveeDeployment }) {
      calls.push(['mirror', action]);
      return { releaseMode: REVIEWED_SALESFORCE_MODE, sourceTreeHash: plan.binding.sourceTreeHash, sourceEnvironment: 'devee', sourceDeploymentJobId: deveeDeployment.jobId,
        repository: policy.publication.repository, account: policy.publication.requiredAccount, branch: 'codex/verified', commit: 'b'.repeat(40),
        pullRequest: { number: 123, state: 'OPEN', isDraft: true, baseRefName: policy.publication.defaultBranch, headRefName: 'codex/verified', headRefOid: 'b'.repeat(40) } };
    },
  };
  const ownership = { async assert(binding) { calls.push(['ownership', binding.stage, binding.operation]); return { ...binding, receiptId: 'external-lease-1', expiresAt: '2026-11-07T00:00:00.000Z' }; } };
  const externalJournal = { async checkpoint(event) { checkpoints.push(structuredClone(event)); } };
  const authorization = { productionMutation: true, fingerprint: plan.fingerprint, manifestSha256: plan.binding.manifestSha256,
    sourceTreeHash: plan.binding.sourceTreeHash, orgIds: plan.binding.orgIds, authorizedBy: 'user', evidence: 'exact release approval', expiresAt: '2026-11-07T00:00:00.000Z' };
  return { plan, inputs, provider, reports, calls, assignments, checkpoints, orgInventories, ownership, externalJournal, authorization, directory,
    get journal() { return journal; }, makeReport,
    reopen() { journal.close(); journal = openSalesforcePromotionJournal({ directory, binding: plan.binding, now }); },
    run(mode, extra = {}) { return runReviewedSalesforceRelease({ plan, mode, policy, journal, provider, ownership, externalJournal,
      now, assertUnchanged: async () => {}, ...extra }); },
    cleanup() { journal.close(); rmSync(directory, { recursive: true, force: true }); } };
}

test('reviewed manifest binds actual baseline inventory, delta component/dependency coverage and test plan', () => {
  const f = fixture();
  try {
    const corrupt = change => { const input = { ...f.inputs, review: structuredClone(f.inputs.review), baselineWorkflow: structuredClone(f.inputs.baselineWorkflow),
      baselineInventory: structuredClone(f.inputs.baselineInventory), finalInventory: structuredClone(f.inputs.finalInventory) }; change(input); return () => createReviewedSalesforcePlan(input); };
    assert.throws(corrupt(x => { x.review.components = []; }), /coverage/);
    assert.throws(corrupt(x => { x.review.components[0].dependsOn = ['ApexClass:Missing']; }), /Dependency/);
    assert.throws(corrupt(x => { x.review.dependencyReview.complete = false; }), /dependency review/);
    assert.throws(corrupt(x => { x.review.baselineInventoryHash = 'c'.repeat(64); }), /baseline/);
    assert.throws(corrupt(x => { x.baselineWorkflow.environments.qat.deployment.sourceTreeHash = 'c'.repeat(64); }), /Baseline qat/);
    assert.throws(corrupt(x => { x.review.permissionSets = ['Unrelated']; }), /Permissions/);
    assert.throws(corrupt(x => { x.review.testPlan.minimumTests = 0; }), /positive test/);
    assert.throws(corrupt(x => { x.finalInventory.files['classes/Uncovered.cls'] = { sha256: 'c'.repeat(64), size: 1 }; }), /missing manifest coverage/);
    assert.throws(corrupt(x => { x.baselineInventory.files['classes/Deleted.cls'] = { sha256: 'd'.repeat(64), size: 1 }; }), /Destructive/);
    assert.equal(f.plan.binding.releaseMode, REVIEWED_SALESFORCE_MODE);
    assert.notEqual(f.plan.binding.releaseMode, SALESFORCE_RELEASE_MODE);
  } finally { f.cleanup(); }
});

test('reviewed validation rules require exact source and positive test proof in the full package', () => {
  const f = fixture({ bootstrap: true, validationRule: true });
  try {
    assert.ok(f.plan.manifest.includes(validationRuleId));
    assert.ok(f.plan.changedFiles.includes(validationRulePath));
    assert.ok(!f.plan.review.bootstrap.components.includes(validationRuleId));
    const mismatched = { ...f.inputs, review: structuredClone(f.inputs.review) };
    mismatched.review.components.find(({ id }) => id === validationRuleId).files = ['classes/Example.cls'];
    assert.throws(() => createReviewedSalesforcePlan(mismatched), /Incorrect component file\/dependency coverage/);
    const bootstrapComponents = [...f.plan.review.bootstrap.components, validationRuleId];
    const bootstrapBytes = packageXml(bootstrapComponents);
    const review = { ...f.inputs.review, bootstrap: {
      ...f.inputs.review.bootstrap, components: bootstrapComponents, sha256: hash(bootstrapBytes),
    } };
    assert.throws(() => createReviewedSalesforcePlan({ ...f.inputs, review, bootstrapBytes }), /only reviewed schema\/permission/);
    const environment = policy.environments[0], id = jobId(99);
    const report = f.makeReport(id, true);
    const intent = { environment, jobId: id, validation: true, testPlan: f.plan.binding.testPlan, expectedComponents: f.plan.manifest };
    assert.equal(assertReviewedJobReport(report, intent).apexTestProof, true);
    report.details.componentSuccesses = report.details.componentSuccesses.filter(({ componentType }) => componentType !== 'ValidationRule');
    assert.throws(() => assertReviewedJobReport(report, intent), /missing reviewed manifest component coverage/);
    assert.equal(f.calls.length, 0);
  } finally { f.cleanup(); }
});

test('reviewed Trading FX UI metadata binds exact page, permission, action and layout files', () => {
  const f = fixture({ bootstrap: true, inventoryBaseline: true });
  try {
    const extra = {
      'ApexPage:NativeInvoice': ['pages/NativeInvoice.page', 'pages/NativeInvoice.page-meta.xml'],
      'CustomPermission:NativeInvoice': ['customPermissions/NativeInvoice.customPermission-meta.xml'],
      'QuickAction:Invoice__c.Finalize': ['quickActions/Invoice__c.Finalize.quickAction-meta.xml'],
      'Layout:Invoice__c-Invoice Layout': ['layouts/Invoice__c-Invoice Layout.layout-meta.xml'],
    };
    const finalInventory = inventoryFromFiles({ ...files, ...Object.fromEntries(
      [...f.plan.changedFiles, ...Object.values(extra).flat()].map(name => [name, Buffer.from('<changed/>\n')]),
    ) });
    const manifestBytes = packageXml([...f.plan.manifest, ...Object.keys(extra)]);
    const review = { ...f.inputs.review, manifestSha256: hash(manifestBytes), sourceTreeHash: finalInventory.sourceTreeHash,
      components: [...f.inputs.review.components, ...Object.entries(extra).map(([id, paths]) => ({ id, files: paths, dependsOn: [] }))],
      inventoryCatalogControls: { production: ['QuickAction:Account.Child_Account', 'CustomPermission:ExistingPermission'] } };
    const input = { ...f.inputs, review, manifestBytes, finalInventory };
    const plan = createReviewedSalesforcePlan(input);
    assert.ok(Object.keys(extra).every(id => plan.manifest.includes(id) && !plan.review.bootstrap.components.includes(id)));
    assert.throws(() => createReviewedSalesforcePlan({ ...input, review: { ...review,
      inventoryCatalogControls: { production: ['CustomPermission:NativeInvoice'] } } }), /exact independent metadata members/);
    const page = review.components.find(({ id }) => id === 'ApexPage:NativeInvoice');
    page.files = [page.files[0]];
    assert.throws(() => createReviewedSalesforcePlan(input), /Incorrect component file\/dependency coverage for ApexPage/);
  } finally { f.cleanup(); }
});

test('prepare then apply consumes exact saved Production validation without another submission', async () => {
  const f = fixture();
  try {
    await assert.rejects(f.run('apply', { authorization: f.authorization }), /successful prepare checkpoint/);
    assert.equal(f.calls.length, 0);
    const prepared = await f.run('prepare');
    assert.equal(prepared.productionValidation, 'Succeeded');
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 3);
    assert.deepEqual(f.calls.filter(call => call[0] === 'deploy').map(call => call[1]), ['devee', 'qat']);
    const productionValidation = f.journal.state.stages.production.validation.jobId;
    const completedAt = f.journal.state.stages.devee.deployment.completedAt;
    f.reopen();
    const applied = await f.run('apply', { authorization: f.authorization });
    assert.equal(applied.mode, 'applied');
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 3);
    assert.equal(f.calls.find(call => call[0] === 'deploy' && call[1] === 'production')[2], productionValidation);
    assert.equal(f.journal.state.stages.devee.deployment.completedAt, completedAt);
    assert.equal(f.journal.state.stages.devee.deployment.verifiedAt, fixedNow.toISOString());
    assert.ok(f.calls.findIndex(call => call[0] === 'mirror') < f.calls.findIndex(call => call[0] === 'validate' && call[1] === 'qat'));
    const publication = f.journal.state.stages.shared_mirror.publication;
    assert.equal(publication.status, 'Succeeded');
    assert.equal(publication.receiptId, 'external-lease-1');
    assert.ok(f.checkpoints.some(event => event.operation === 'deployment' && event.record.status === 'submitting' && event.stage === 'production'));
  } finally { f.cleanup(); }
});

test('first inventory-baseline release prepares without any historical full-suite jobs', async () => {
  const f = fixture({ inventoryBaseline: true });
  try {
    for (let id = 1; id <= 6; id++) f.reports.delete(jobId(id));
    assert.equal(f.plan.binding.baselineMode, INVENTORY_BASELINE_MODE);
    assert.equal(f.plan.binding.baselineJobs, null);
    assert.equal((await f.run('prepare')).productionValidation, 'Succeeded');
    const firstSubmission = f.calls.findIndex(call => call[0] === 'validate');
    assert.deepEqual(f.calls.slice(0, firstSubmission).filter(call => call[0] === 'inventory').slice(0, 3).map(call => call[1]), ['devee', 'qat', 'production']);
    assert.equal(f.calls.filter(call => call[0] === 'report' && Number(call[2].slice(3, 15)) <= 6).length, 0);
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 3);
    assert.deepEqual(f.calls.filter(call => call[0] === 'deploy').map(call => call[1]), ['devee', 'qat']);
    const proof = await reviewedDeveePublicationProof({ plan: f.plan, state: f.journal.state, policy, provider: f.provider, assertUnchanged: async () => {}, now });
    assert.equal(proof.proofKind, 'verified-native-inventory-plus-covered-manifest');
    assert.equal(proof.baselineMode, INVENTORY_BASELINE_MODE);
    assert.equal(f.calls.filter(call => call[0] === 'report' && Number(call[2].slice(3, 15)) <= 6).length, 0);
  } finally { f.cleanup(); }
});

test('all-org inventory preflight rejects stale, wrong-org, mismatched or hash-only evidence before any write', async () => {
  const f = fixture({ inventoryBaseline: true });
  try {
    const original = f.provider.verifyInventory;
    for (const corrupt of [
      receipt => { receipt.verifiedAt = '2026-11-01T00:00:00.000Z'; },
      receipt => { receipt.inventoryHash = 'e'.repeat(64); },
      receipt => { receipt.identity.orgId = 'wrong-org'; },
      receipt => { receipt.observedInventory = {}; },
      receipt => { delete receipt.observedInventory; receipt.nativeVerified = true; },
      receipt => { receipt.verificationMethod = 'caller-json-assertion'; },
    ]) {
      f.provider.verifyInventory = async (environment, expected) => {
        const receipt = await original(environment, expected);
        if (environment.key === 'production') corrupt(receipt);
        return receipt;
      };
      await assert.rejects(f.run('prepare'), /inventory|native/i);
      assert.equal(f.calls.filter(call => ['validate', 'deploy', 'bootstrap', 'permission-write'].includes(call[0])).length, 0);
    }
  } finally { f.cleanup(); }
});

test('the optional native desktop gate preserves DEVEE and stops before the first mirror intent', async () => {
  const f = fixture({ inventoryBaseline: true });
  let continuation;
  try {
    const plan = { ...f.plan, review: { ...f.plan.review, nativeDeveeDesktop: { caseSetDigest: 'a'.repeat(64) } } };
    const options = { plan, authorization: f.authorization };
    await assert.rejects(f.run('prepare', options), /requires the protected hosted runner/);
    assert.equal(f.calls.length, 0);
    await assert.rejects(f.run('approved-continuation', { ...options, async verifyDeveeDesktop({ inventory }) {
      assert.equal(inventory.inventoryHash, reviewedCheckpointInventory(plan, { deployment: { status: 'Succeeded' } }, 'devee').inventoryHash);
      throw Error('native desktop receipt is missing');
    } }), /native desktop receipt is missing/);
    const firstDevee = f.journal.state.stages.devee.deployment.jobId;
    assert.deepEqual(f.calls.filter(([operation]) => ['validate', 'deploy'].includes(operation)).map(call => call.slice(0, 2)),
      [['validate', 'devee'], ['deploy', 'devee']]);
    assert.ok(f.checkpoints.every(({ stage }) => stage !== 'shared_mirror'));
    assert.ok(f.calls.every(([operation]) => operation !== 'mirror'));
    const original = f.journal.state.stages.devee;
    const durable = ['validation', 'deployment'].map(operation => {
      const record = original[operation];
      return { fingerprint: plan.fingerprint, stage: 'devee', operation, outcome: 'resolved', evidenceDigest: digest(record),
        job: { id: record.jobId, validationId: record.validationJobId, submittedAt: record.submittedAt } };
    });
    f.externalJournal.readCheckpoints = async () => durable;
    f.provider.reconcile = async (environment, id, { operation }) => ({ fingerprint: plan.fingerprint, orgId: environment.orgId,
      jobId: id, operation, sourceTreeHash: plan.binding.sourceTreeHash, manifestSha256: plan.binding.manifestSha256,
      evidenceSha256: 'd'.repeat(64), verifiedAt: fixedNow.toISOString() });
    continuation = openSalesforcePromotionJournal({ directory: path.join(f.directory, 'new-runner'), binding: plan.binding, now });
    await f.run('approved-continuation', { ...options, journal: continuation, async verifyDeveeDesktop({ deployment, inventory, readInstalledInventory }) {
      assert.equal(deployment.jobId, firstDevee);
      assert.equal((await readInstalledInventory()).inventoryHash, inventory.inventoryHash);
      f.calls.push(['desktop', 'passed']);
      return { proofDigest: 'b'.repeat(64) };
    } });
    assert.equal(continuation.state.stages.devee.deployment.jobId, firstDevee);
    assert.equal(f.calls.filter(([operation, target]) => operation === 'deploy' && target === 'devee').length, 1);
    assert.ok(f.calls.findIndex(([operation]) => operation === 'desktop') < f.calls.findIndex(([operation]) => operation === 'mirror'));
    assert.ok(f.calls.findIndex(([operation]) => operation === 'mirror')
      < f.calls.findIndex(([operation, target]) => operation === 'deploy' && target === 'qat'));
  } finally {
    continuation?.close();
    f.cleanup();
  }
});

test('inventory-baseline resume verifies final upstream trees and untouched Production without resubmission', async () => {
  const f = fixture({ inventoryBaseline: true });
  try {
    await f.run('prepare');
    const originalTime = f.journal.state.stages.devee.deployment.completedAt;
    f.reopen(); f.calls.length = 0;
    assert.equal((await f.run('apply', { authorization: f.authorization })).mode, 'applied');
    const inventories = f.calls.filter(call => call[0] === 'inventory').slice(0, 3);
    assert.deepEqual(inventories.map(call => [call[1], call[2]]), [
      ['devee', f.plan.finalInventory.inventoryHash], ['qat', f.plan.finalInventory.inventoryHash], ['production', f.plan.baselineInventory.inventoryHash],
    ]);
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 0);
    assert.deepEqual(f.calls.filter(call => call[0] === 'deploy').map(call => call[1]), ['production']);
    assert.equal(f.calls.filter(call => call[0] === 'report' && Number(call[2].slice(3, 15)) <= 6).length, 0);
    assert.equal(f.journal.state.stages.devee.deployment.completedAt, originalTime);
  } finally { f.cleanup(); }
});

test('inventory baseline resumes the actual intermediate bootstrap tree without another bootstrap', async () => {
  const f = fixture({ inventoryBaseline: true, bootstrap: true });
  try {
    const original = f.provider.report;
    let interrupted = false;
    f.provider.report = async (environment, id) => {
      if (environment.key === 'devee' && f.reports.get(id)?.checkOnly && Number(id.slice(3, 15)) > 100 && !interrupted) { interrupted = true; throw new Error('validation poll interrupted'); }
      return original(environment, id);
    };
    await assert.rejects(f.run('prepare'), /validation poll interrupted/);
    const intermediate = reviewedCheckpointInventory(f.plan, f.journal.state.stages.devee);
    f.reopen(); f.calls.length = 0;
    await f.run('prepare');
    assert.equal(f.calls.find(call => call[0] === 'inventory' && call[1] === 'devee')[2], intermediate.inventoryHash);
    assert.equal(f.calls.filter(call => call[0] === 'bootstrap' && call[1] === 'devee').length, 0);
    assert.equal(f.calls.filter(call => call[0] === 'validate' && call[1] === 'devee').length, 0);
  } finally { f.cleanup(); }
});

test('authorization and external ownership fail closed before Production writes', async () => {
  const f = fixture();
  try {
    await f.run('prepare');
    await assert.rejects(f.run('apply'), /Production mutation/);
    assert.equal(f.calls.filter(call => call[0] === 'deploy' && call[1] === 'production').length, 0);
    await assert.rejects(f.run('apply', { authorization: { ...f.authorization, manifestSha256: 'd'.repeat(64) } }), /Production mutation/);
    await assert.rejects(f.run('apply', { ownership: null }), /external release ownership/);
    await assert.rejects(f.run('apply', { authorization: f.authorization, ownership: { assert: async () => ({ receiptId: 'unbound' }) } }), /ownership receipt/);
    assert.equal(f.calls.filter(call => call[0] === 'deploy' && call[1] === 'production').length, 0);
  } finally { f.cleanup(); }
});

test('schema prepare stops before Production bootstrap and exact apply authorizes bootstrap and permissions', async () => {
  const f = fixture({ bootstrap: true });
  try {
    const prepared = await f.run('prepare');
    assert.equal(prepared.productionValidation, 'deferred-until-authorized-bootstrap');
    assert.deepEqual(f.calls.filter(call => call[0] === 'bootstrap').map(call => call[1]), ['devee', 'qat']);
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 2);
    await assert.rejects(f.run('apply'), /Production mutation/);
    assert.equal(f.calls.filter(call => call[0] === 'bootstrap' && call[1] === 'production').length, 0);
    await f.run('apply', { authorization: f.authorization });
    assert.equal(f.calls.filter(call => call[0] === 'bootstrap').length, 3);
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 3);
    const permission = f.journal.state.stages.production['permission:Reviewed'];
    assert.equal(permission.prestate, false);
    assert.equal(permission.addedByRelease, true);
    assert.equal(f.journal.state.stages.production.bootstrap.tests, '0/0');
    assert.equal(f.journal.state.stages.production.bootstrap.apexTestProof, false);
    assert.equal(f.journal.state.stages.production.validation.apexTestProof, true);
    assert.equal(f.journal.state.stages.production.validation.testPlan.level, 'RunLocalTests');
  } finally { f.cleanup(); }
});

test('restores the exact deferred Production preparation without repeating a completed bootstrap', async () => {
  const f = fixture({ bootstrap: true });
  try {
    await f.run('prepare');
    const original = f.journal.state.stages.production.preparation;
    const preparation = { status: original.status, bootstrapSha256: original.bootstrapSha256, recordedAt: original.recordedAt };
    const evidence = { fingerprint: f.plan.fingerprint, stage: 'production', operation: 'preparation',
      outcome: 'evidence', evidenceDigest: digest(original), preparation };
    f.externalJournal.readCheckpoints = async () => [evidence];
    delete f.journal.state.stages.production.preparation;
    f.calls.length = 0;
    preparation.bootstrapSha256 = 'f'.repeat(64);
    await assert.rejects(f.run('apply', { authorization: f.authorization }), /successful prepare checkpoint/);
    assert.deepEqual(f.calls, []);
    preparation.bootstrapSha256 = original.bootstrapSha256;
    await assert.rejects(f.run('apply'), /Production mutation requires/);
    assert.deepEqual(f.calls, []);

    f.provider.prepareValidation = (environment) => {
      assert.equal(environment.key, 'production');
      throw Error('local validation preparation interrupted');
    };
    await assert.rejects(f.run('apply', { authorization: f.authorization }), /local validation preparation interrupted/);
    const bootstrapId = f.journal.state.stages.production.bootstrap.jobId;
    assert.ok(bootstrapId);
    assert.equal(f.journal.state.stages.production.validation, undefined);
    delete f.journal.state.stages.production.preparation;
    delete f.provider.prepareValidation;
    f.calls.length = 0;
    await f.run('apply', { authorization: f.authorization });
    assert.deepEqual(f.journal.state.stages.production.preparation, {
      ...original, originalRecordedAt: original.recordedAt, recoveredEvidenceDigest: evidence.evidenceDigest,
    });
    assert.equal(f.checkpoints.filter(row => row.operation === 'preparation').length, 1);
    assert.equal(f.journal.state.stages.production.bootstrap.jobId, bootstrapId);
    assert.ok(f.calls.some(call => call[0] === 'report' && call[2] === bootstrapId));
    assert.ok(!f.calls.some(call => call[0] === 'bootstrap'));
    assert.deepEqual(f.calls.filter(call => call[0] === 'validate').map(call => call[1]), ['production']);
    assert.deepEqual(f.calls.filter(call => call[0] === 'deploy').map(call => call[1]), ['production']);
  } finally { f.cleanup(); }
});

test('per-org baselines are checked before mutation and schema overlays preserve the exact remaining absences', async () => {
  const f = fixture({ bootstrap: true, inventoryBaseline: true, asymmetric: true, validationRule: true });
  try {
    const environmentKeys = policy.environments.map(({ key }) => key);
    const initial = environmentKeys.map(key => reviewedCheckpointInventory(f.plan, {}, key));
    assert.equal(new Set(initial.map(item => item.inventoryHash)).size, 3);
    assert.deepEqual(initial.map(item => item.absentComponents), [
      ['PermissionSet:Reviewed', validationRuleId],
      ['CustomField:Demo__c.Value__c', validationRuleId],
      ['CustomField:Demo__c.Value__c', 'PermissionSet:Reviewed', validationRuleId],
    ]);
    const afterBootstrap = reviewedCheckpointInventory(f.plan, { bootstrap: { status: 'Succeeded' } }, 'devee');
    assert.deepEqual(afterBootstrap.absentComponents, [validationRuleId]);
    const verifyInventory = f.provider.verifyInventory;
    f.provider.verifyInventory = async (environment, input) => {
      const receipt = await verifyInventory(environment, input);
      if (environment.key === 'production') delete receipt.absentComponents;
      return receipt;
    };
    await assert.rejects(f.run('prepare'), /lacks native evidence for the exact absent reviewed components/);
    assert.deepEqual(f.calls, [
      ...environmentKeys.map(key => ['identity', key]),
      ...environmentKeys.map((key, index) => ['inventory', key, initial[index].inventoryHash]),
    ]);
    f.provider.verifyInventory = verifyInventory;
    const prepared = await f.run('prepare');
    assert.equal(prepared.productionValidation, 'deferred-until-authorized-bootstrap');
    assert.deepEqual(f.calls.filter(([operation]) => operation === 'bootstrap').map(([, key]) => key), ['devee', 'qat']);
    await f.run('apply', { authorization: f.authorization });
    assert.deepEqual(f.calls.filter(([operation]) => operation === 'bootstrap').map(([, key]) => key), environmentKeys);
  } finally { f.cleanup(); }
});

test('per-org baselines reject a substituted org, removal, and a partially present reviewed component', () => {
  const f = fixture({ bootstrap: true, inventoryBaseline: true, asymmetric: true });
  try {
    const inputs = structuredClone(f.inputs);
    inputs.manifestBytes = f.inputs.manifestBytes;
    inputs.bootstrapBytes = f.inputs.bootstrapBytes;
    inputs.review.orgBaselines.qat.orgId = inputs.review.orgBaselines.devee.orgId;
    assert.throws(() => createReviewedSalesforcePlan(inputs), /qat baseline Git tree or pinned org/);
    inputs.review.orgBaselines.qat = { ...f.inputs.review.orgBaselines.qat };
    const inventory = inventoryFromFiles({ ...files, 'objects/Unrelated__c/Unrelated__c.object-meta.xml': Buffer.from('<CustomObject/>') });
    inputs.orgBaselineInventories.qat = inventory;
    Object.assign(inputs.review.orgBaselines.qat, { inventoryHash: inventory.inventoryHash, sourceTreeHash: inventory.sourceTreeHash });
    assert.throws(() => createReviewedSalesforcePlan(inputs), /qat baseline would require metadata removal/);
    const partial = inventoryFromFiles({ 'classes/Example.cls': files['classes/Example.cls'] });
    inputs.orgBaselineInventories.qat = partial;
    Object.assign(inputs.review.orgBaselines.qat, { inventoryHash: partial.inventoryHash, sourceTreeHash: partial.sourceTreeHash });
    assert.throws(() => createReviewedSalesforcePlan(inputs), /qat baseline has a partially present reviewed component/);
  } finally { f.cleanup(); }
});

test('permission assignment resumes by readback without repeating an uncertain write', async () => {
  const f = fixture({ bootstrap: true });
  try {
    const original = f.provider.assignPermission;
    let attempts = 0;
    f.provider.assignPermission = async (environment, name) => {
      if (environment.key === 'devee') {
        attempts += 1;
        throw new Error('Lost permission response');
      }
      return original(environment, name);
    };

    await assert.rejects(f.run('prepare'), /Lost permission response/);
    f.reopen();
    await assert.rejects(f.run('prepare'), /Permission assignment remains uncertain/);
    assert.equal(attempts, 1);

    f.assignments.add('devee:Reviewed');
    await f.run('prepare');
    assert.equal(attempts, 1);
    const saved = f.journal.state.stages.devee['permission:Reviewed'];
    assert.equal(saved.status, 'Succeeded');
    assert.equal(saved.addedByRelease, true);
    assert.equal(saved.receiptId, 'external-lease-1');
  } finally { f.cleanup(); }
});

test('a saved permission result must reach the durable journal before promotion resumes', async () => {
  const f = fixture({ bootstrap: true });
  try {
    const checkpoint = f.externalJournal.checkpoint;
    let unavailable = true;
    f.externalJournal.checkpoint = async event => {
      if (event.stage === 'devee' && event.operation === 'permission:Reviewed' && event.record.status === 'Succeeded' && unavailable) {
        throw new Error('Durable checkpoint unavailable');
      }
      return checkpoint(event);
    };

    await assert.rejects(f.run('prepare'), /Durable checkpoint unavailable/);
    const saved = structuredClone(f.journal.state.stages.devee['permission:Reviewed']);
    assert.equal(saved.status, 'Succeeded');
    f.reopen();
    await assert.rejects(f.run('prepare'), /Durable checkpoint unavailable/);
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 0);
    assert.equal(f.calls.filter(call => call[0] === 'permission-write' && call[1] === 'devee').length, 1);

    unavailable = false;
    await f.run('prepare');
    assert.ok(f.checkpoints.some(event => event.stage === 'devee' && event.operation === 'permission:Reviewed'
      && JSON.stringify(event.record) === JSON.stringify(saved)));
    assert.equal(f.calls.filter(call => call[0] === 'permission-write' && call[1] === 'devee').length, 1);
  } finally { f.cleanup(); }
});

test('crash after submission without job ID never blindly resubmits', async () => {
  const f = fixture();
  try {
    const original = f.provider.validate;
    f.provider.validate = async environment => { await original(environment); throw new Error('connection lost after submit'); };
    await assert.rejects(f.run('prepare'), /connection lost/);
    assert.equal(f.journal.state.stages.devee.validation.status, 'submitting');
    f.reopen(); f.provider.validate = original;
    await assert.rejects(f.run('prepare'), /owner readback\/reconciliation/);
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 1);
  } finally { f.cleanup(); }
});

test('crash after durable returned ID resumes that job and preserves successful upstream stages', async () => {
  const f = fixture();
  try {
    const original = f.provider.report;
    let crashed = false;
    f.provider.report = async (environment, id) => {
      if (environment.key === 'qat' && Number(id.slice(3, 15)) > 100 && !crashed) { crashed = true; throw new Error('poll interrupted'); }
      return original(environment, id);
    };
    await assert.rejects(f.run('prepare'), /poll interrupted/);
    const qatId = f.journal.state.stages.qat.validation.jobId;
    f.reopen();
    await f.run('prepare');
    assert.equal(f.journal.state.stages.qat.validation.jobId, qatId);
    assert.equal(f.calls.filter(call => call[0] === 'validate' && call[1] === 'devee').length, 1);
    assert.equal(f.calls.filter(call => call[0] === 'validate' && call[1] === 'qat').length, 1);
    assert.equal(f.calls.filter(call => call[0] === 'deploy' && call[1] === 'devee').length, 1);
  } finally { f.cleanup(); }
});

test('uncertain quick deployment resumes only after source-bound owner reconciliation', async () => {
  const f = fixture();
  try {
    const original = f.provider.deploy;
    f.provider.deploy = async (...args) => { await original(...args); throw new Error('quick submit disconnected'); };
    await assert.rejects(f.run('prepare'), /quick submit disconnected/);
    const submittedId = f.calls.find(call => call[0] === 'deploy')[3];
    f.reopen(); f.provider.deploy = original;
    await assert.rejects(f.run('prepare'), /uncertain submission/);
    assert.equal(f.calls.filter(call => call[0] === 'deploy').length, 1);
    f.provider.reconcile = async () => ({});
    await assert.rejects(f.run('prepare', { reconcile: { 'devee.deployment': submittedId } }), /does not bind/);
    f.provider.reconcile = async (environment, id, { operation, plan }) => ({ fingerprint: plan.fingerprint, orgId: environment.orgId,
      jobId: id, operation, sourceTreeHash: plan.binding.sourceTreeHash, manifestSha256: plan.binding.manifestSha256,
      evidenceSha256: 'e'.repeat(64), verifiedAt: fixedNow.toISOString() });
    await f.run('prepare', { reconcile: { 'devee.deployment': submittedId } });
    assert.equal(f.journal.state.stages.devee.deployment.jobId, submittedId);
    assert.equal(f.calls.filter(call => call[0] === 'deploy' && call[1] === 'devee').length, 1);
  } finally { f.cleanup(); }
});

test('unknown or drifted current org inventory prevents incremental writes', async () => {
  const f = fixture();
  try {
    const original = f.provider.verifyInventory;
    f.provider.verifyInventory = undefined;
    await assert.rejects(f.run('prepare'), /Current Salesforce org inventory verification/);
    f.provider.verifyInventory = async (...args) => ({ ...await original(...args), inventoryHash: 'd'.repeat(64) });
    await assert.rejects(f.run('prepare'), /inventory receipt/);
    assert.equal(f.calls.filter(call => ['validate', 'deploy', 'bootstrap'].includes(call[0])).length, 0);
    f.provider.verifyInventory = original;
    await f.run('prepare');
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 3);
  } finally { f.cleanup(); }
});

test('only confirmed failed or expired current validation gets a replacement and all attempts remain', async () => {
  const f = fixture();
  try {
    await f.run('prepare');
    const oldId = f.journal.state.stages.production.validation.jobId;
    f.reports.set(oldId, { ...f.reports.get(oldId), completedDate: '2026-10-20T00:00:00.000Z' });
    await f.run('apply', { authorization: f.authorization, replaceValidation: ['production'] });
    assert.notEqual(f.journal.state.stages.production.validation.jobId, oldId);
    assert.equal(f.journal.state.stages.production.validation.attempts[0].jobId, oldId);
    assert.equal(f.journal.state.stages.production.validation.attempts[0].status, 'Expired');
    assert.equal(f.calls.filter(call => call[0] === 'validate' && call[1] === 'devee').length, 1);
    assert.equal(f.calls.filter(call => call[0] === 'validate' && call[1] === 'qat').length, 1);
  } finally { f.cleanup(); }
  const g = fixture();
  try {
    await g.run('prepare');
    await assert.rejects(g.run('apply', { authorization: g.authorization, replaceValidation: ['production'] }), /confirmed failed/);
    assert.equal(g.calls.filter(call => call[0] === 'validate').length, 3);
  } finally { g.cleanup(); }
});

test('failed validation requires explicit replacement; unknown status does not allow replacement', async () => {
  const f = fixture();
  try {
    await f.run('prepare');
    const oldId = f.journal.state.stages.production.validation.jobId;
    f.reports.set(oldId, { ...f.reports.get(oldId), status: 'Failed', success: false });
    await assert.rejects(f.run('apply', { authorization: f.authorization }), /Failed/);
    await f.run('apply', { authorization: f.authorization, replaceValidation: ['production'] });
    assert.equal(f.journal.state.stages.production.validation.attempts[0].status, 'Failed');
  } finally { f.cleanup(); }
  const g = fixture();
  try {
    await g.run('prepare');
    const id = g.journal.state.stages.production.validation.jobId;
    g.reports.set(id, { ...g.reports.get(id), status: 'Unknown' });
    await assert.rejects(g.run('apply', { authorization: g.authorization, replaceValidation: ['production'] }), /confirmed failed/);
  } finally { g.cleanup(); }
});

test('source mismatch and failed durable checkpoint prevent any provider submission', async () => {
  const f = fixture();
  try {
    await assert.rejects(f.run('prepare', { assertUnchanged: async () => { throw new Error('source changed'); } }), /source changed/);
    assert.equal(f.calls.filter(call => ['validate', 'deploy', 'bootstrap'].includes(call[0])).length, 0);
    await assert.rejects(f.run('prepare', { externalJournal: { checkpoint: async () => { throw new Error('durable journal unavailable'); } } }), /durable journal/);
    assert.equal(f.calls.filter(call => call[0] === 'validate').length, 0);
    await assert.rejects(f.run('prepare'), /uncertain submission/);
  } finally { f.cleanup(); }
});

test('reports require actual positive requested tests, all-or-none success and valid coverage', () => {
  const f = fixture({ level: 'RunSpecifiedTests' });
  try {
    const id = jobId(10), environment = policy.environments[2];
    const check = report => assertReviewedJobReport(report, { environment, jobId: id, validation: true, testPlan: f.plan.binding.testPlan });
    assert.throws(() => check(f.makeReport(id, true, { zero: true })), /positive test execution/);
    assert.throws(() => check({ ...f.makeReport(id, true), rollbackOnError: false }), /all-or-none/);
    const missing = f.makeReport(id, true); missing.details.runTestResult.successes = [];
    assert.throws(() => check(missing), /Specified Salesforce tests/);
    const warnings = f.makeReport(id, true); warnings.details.runTestResult.codeCoverageWarnings = [{ message: 'coverage gap' }];
    assert.throws(() => check(warnings), /coverage warnings/);
    assert.equal(check(f.makeReport(id, true)).tests, '2/2');
    assert.throws(() => assertReviewedJobReport({ ...f.makeReport(id, true), details: { componentSuccesses: [] } },
      { environment, jobId: id, validation: true, testPlan: f.plan.binding.testPlan, expectedComponents: f.plan.manifest }), /manifest component coverage/);
    assert.throws(() => assertProductionAuthorization({ ...f.authorization, expiresAt: '2026-11-05T00:00:00.000Z' }, f.plan, fixedNow), /unexpired/);
    assert.throws(() => assertReviewedJobReport(f.makeReport(id, false), { environment, jobId: id, testPlan: { level: 'NoTestRun', tests: [], minimumTests: 1 } }), /confined/);
  } finally { f.cleanup(); }
});

test('mirror rejects changed/non-draft PR heads and records safe reverse restoration checkpoint', async () => {
  const f = fixture({ bootstrap: true });
  try {
    const original = f.provider.mirror;
    f.provider.mirror = async (...args) => { const proof = await original(...args); proof.pullRequest.headRefOid = 'c'.repeat(40); return proof; };
    await assert.rejects(f.run('prepare'), /exact open draft PR head/);
    assert.equal(f.calls.filter(call => call[0] === 'validate' && call[1] === 'qat').length, 0);
    const checkpoint = f.journal.state.stages.production['restoration-checkpoint'];
    assert.equal(checkpoint.status, 'review-required');
    assert.deepEqual(checkpoint.reverseOrder.map(entry => entry.environment), ['devee']);
    assert.deepEqual(checkpoint.reverseOrder[0].permissions, ['Reviewed']);
    f.provider.mirror = original;
    await f.run('prepare');
    assert.equal(f.calls.filter(call => call[0] === 'mirror' && call[1] === 'publish').length, 1);
    assert.ok(f.calls.some(call => call[0] === 'mirror' && call[1] === 'check'));
  } finally { f.cleanup(); }
});

test('incremental DEVEE publication rechecks actual baseline and delta jobs without forging complete-tree proof', async () => {
  const f = fixture();
  try {
    await f.run('prepare');
    const proof = await reviewedDeveePublicationProof({ plan: f.plan, state: f.journal.state, policy, provider: f.provider, assertUnchanged: async () => {}, now });
    assert.equal(proof.releaseMode, REVIEWED_SALESFORCE_MODE);
    assert.equal(proof.proofKind, 'verified-complete-baseline-plus-covered-manifest');
    const changed = structuredClone(f.journal.state); changed.stages.devee.deployment.validationJobId = jobId(999);
    await assert.rejects(reviewedDeveePublicationProof({ plan: f.plan, state: changed, policy, provider: f.provider, assertUnchanged: async () => {} }), /verified DEVEE/);
  } finally { f.cleanup(); }
});

test('native Apex checkpoints carry through DEVEE publication while the mirror remains bound to LF source', async () => {
  const f = fixture({ inventoryBaseline: true, nativeRaw: true });
  try {
    assert.equal((await f.run('prepare')).productionValidation, 'Succeeded');
    const input = { plan: f.plan, state: f.journal.state, policy, provider: f.provider, assertUnchanged: async () => {}, now };
    const proof = await reviewedDeveePublicationProof(input);
    assert.equal(proof.sourceTreeHash, f.plan.finalInventory.sourceTreeHash);
    assert.equal(proof.nativeInventoryHash, f.plan.nativeInventories.devee.final.inventoryHash);
    assert.notEqual(proof.nativeInventoryHash, f.plan.finalInventory.inventoryHash);
    assert.equal(proof.nativeSourceTreeHash, 'd'.repeat(64));
    assert.equal(proof.verifiedAt, fixedNow.toISOString());
    const verify = f.provider.verifyInventory;
    f.provider.verifyInventory = async (...args) => ({ ...await verify(...args), apexProjectionVerified: false });
    await assert.rejects(reviewedDeveePublicationProof(input), /requires current native owned-tree file evidence/);
  } finally { f.cleanup(); }
});

test('CLI has one explicit reviewed entrypoint and requires an ownership adapter', () => {
  assert.throws(() => reviewedSalesforceOptions([]), /Usage/);
  assert.throws(() => reviewedSalesforceOptions(['prepare', '--manifest', 'manifest/a.xml', '--review', 'review.json']), /--adapter is required/);
  assert.throws(() => reviewedSalesforceOptions(['prepare', '--manifest', 'manifest/a.xml', '--review', 'review.json', '--adapter', 'adapter.mjs', '--authorization', 'yes.json']), /Prepare does not accept/);
  assert.equal(reviewedSalesforceOptions(['apply', '--manifest', 'manifest/a.xml', '--review', 'review.json', '--adapter', 'adapter.mjs']).mode, 'apply');
});

test('baseline inventory uses two bulk Git reads and preserves binary bytes', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'fcos-sf-baseline-'));
  const run = args => { const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); };
  try {
    run(['init', '--quiet']);
    mkdirSync(path.join(directory, 'force-app/main/default/staticresources'), { recursive: true });
    const bytes = Buffer.from([0, 255, 254, 128, 13, 0, 10]);
    writeFileSync(path.join(directory, 'force-app/main/default/staticresources/Test.resource'), bytes);
    run(['add', '.']); run(['-c', 'user.name=Offline Test', '-c', 'user.email=offline@example.invalid', 'commit', '-qm', 'baseline']);
    const inventory = baselineGitInventory(directory, run(['rev-parse', 'HEAD']));
    assert.deepEqual(inventory, inventoryFromFiles({ 'staticresources/Test.resource': bytes }));
    assert.equal(readFileSync(path.join(directory, 'force-app/main/default/staticresources/Test.resource')).equals(bytes), true);
  } finally { rmSync(directory, { recursive: true, force: true }); }
});

test('inventory baseline loads from the exact Git tree without a deployment-proof file', () => {
  const f = fixture({ inventoryBaseline: true }), directory = mkdtempSync(path.join(tmpdir(), 'fcos-native-baseline-'));
  const run = args => { const result = spawnSync('git', args, { cwd: directory, encoding: 'utf8' }); assert.equal(result.status, 0, result.stderr); return result.stdout.trim(); };
  try {
    run(['init', '--quiet']);
    mkdirSync(path.join(directory, 'force-app/main/default/classes'), { recursive: true });
    for (const [name, bytes] of Object.entries(files)) writeFileSync(path.join(directory, 'force-app/main/default', name), bytes);
    run(['add', '.']); run(['-c', 'user.name=Offline Test', '-c', 'user.email=offline@example.invalid', 'commit', '-qm', 'baseline']);
    const review = { ...f.inputs.review, baselineCommit: run(['rev-parse', 'HEAD']) };
    writeFileSync(path.join(directory, 'force-app/main/default/classes/Example.cls'), 'class Example { String value; }\n');
    writeFileSync(path.join(directory, 'package.xml'), f.inputs.manifestBytes);
    writeFileSync(path.join(directory, 'review.json'), JSON.stringify(review));
    const loaded = loadReviewedSalesforcePlan({ cwd: directory, manifestPath: 'package.xml', reviewPath: 'review.json', policy });
    assert.equal(loaded.binding.baselineMode, INVENTORY_BASELINE_MODE);
    assert.equal(loaded.baselineWorkflowAbsolute, null);
    assertReviewedInputsUnchanged(loaded, { cwd: directory, policy });
  } finally { f.cleanup(); rmSync(directory, { recursive: true, force: true }); }
});

test('hosted stage derives its bootstrap binding from the reviewed tracked candidate files before opening a browser', async () => {
  const f = fixture({ bootstrap: true, inventoryBaseline: true });
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-stage-bootstrap-'));
  const run = args => {
    const result = spawnSync('git', args, { cwd, encoding: 'utf8' });
    assert.equal(result.status, 0, result.stderr);
    return result.stdout.trim();
  };
  const write = (name, bytes) => {
    const file = path.join(cwd, name);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, bytes);
  };
  const commit = message => {
    run(['add', '.']);
    run(['-c', 'user.name=Offline Test', '-c', 'user.email=offline@example.invalid', 'commit', '-qm', message]);
  };
  try {
    run(['init', '--quiet']);
    for (const [name, bytes] of Object.entries(files)) write(`force-app/main/default/${name}`, bytes);
    commit('baseline');
    const baselineCommit = run(['rev-parse', 'HEAD']);
    const review = { ...f.inputs.review, baselineCommit };
    write('sfdx-project.json', JSON.stringify({ namespace: '', packageDirectories: [{ path: 'force-app', default: true }] }));
    write('force-app/main/default/objects/Demo__c/fields/Value__c.field-meta.xml', '<CustomField/>\n');
    commit('sandbox baseline');
    const sandboxCommit = run(['rev-parse', 'HEAD']);
    review.orgBaselines = Object.fromEntries(policy.environments.map(({ key, orgId }) => {
      const sha = key === 'production' ? baselineCommit : sandboxCommit;
      const { sourceTreeHash, inventoryHash } = baselineGitInventory(cwd, sha);
      return [key, { orgId, commit: sha, sourceTreeHash, inventoryHash }];
    }));
    write('force-app/main/default/classes/Example.cls', 'class Example { String value; }\n');
    write('force-app/main/default/permissionsets/Reviewed.permissionset-meta.xml', '<PermissionSet/>\n');
    write('manifest/release.xml', f.inputs.manifestBytes);
    write('manifest/bootstrap.xml', f.inputs.bootstrapBytes);
    write('manifest/review.json', JSON.stringify(review));
    commit('candidate');
    const reviewed = loadReviewedSalesforcePlan({ cwd, manifestPath: 'manifest/release.xml', reviewPath: 'manifest/review.json', policy });
    assert.notEqual(reviewed.orgBaselineInventories.devee.inventoryHash, reviewed.orgBaselineInventories.production.inventoryHash);
    assert.equal(reviewed.orgBaselineInventories.devee, reviewed.orgBaselineInventories.qat);
    const plan = { backwardCompatible: true, deferSchemaDependentSmoke: true, deferredModules: ['hedge_desk'],
      salesforceManifestPath: 'manifest/release.xml', salesforceReviewPath: 'manifest/review.json',
      salesforceFingerprint: reviewed.fingerprint, salesforceSourceTreeHash: reviewed.binding.sourceTreeHash,
      bootstrapFingerprint: digest({ salesforceFingerprint: reviewed.fingerprint, bootstrapSha256: reviewed.binding.bootstrapSha256 }) };
    const input = { plan, salesforceCandidateDirectory: cwd, staged: {},
      manifest: { targets: targets(), selection: { salesforce: true, modules: ['hedge_desk'] }, prerequisites: { plan } } };
    await assert.rejects(verifyPreBootstrapStage({ ...input, plan: { ...plan, bootstrapFingerprint: 'f'.repeat(64) } }), /SALESFORCE_HOSTED_BOOTSTRAP_PLAN_MISMATCH/);
    await assert.rejects(verifyPreBootstrapStage(input), /SMOKE_DEPLOYMENT_BINDING_MISMATCH/);
    const approval = { manifestHash: digest(input.manifest), nativeReviewVerified: true, reviewer: targets().account };
    const apply = { ...input, approval, env: {}, salesforce: {
      journal: { readCheckpoints: async () => { throw Error('Unexpected checkpoint read'); } },
      ownership: { assert: async () => { throw Error('Unexpected ownership claim'); } },
    } };
    await assert.rejects(applyReviewedPrerequisites({ ...apply, approval: { ...approval, nativeReviewVerified: false } }), /SALESFORCE_HOSTED_REVIEW_REQUIRED/);
    await assert.rejects(applyReviewedPrerequisites({ ...apply, plan: { ...plan, deferSchemaDependentSmoke: false } }), /SALESFORCE_HOSTED_BOOTSTRAP_PLAN_REQUIRED/);
    await assert.rejects(applyReviewedPrerequisites({ ...apply, plan: { ...plan, bootstrapFingerprint: 'f'.repeat(64) } }), /SALESFORCE_HOSTED_BOOTSTRAP_PLAN_MISMATCH/);
    await assert.rejects(applyReviewedPrerequisites(apply), /SALESFORCE_HOSTED_RUNNER_REQUIRED/);
    const { deferredModules, ...fullPlanFields } = plan;
    assert.deepEqual(deferredModules, ['hedge_desk']);
    const fullPlan = { ...fullPlanFields, deferSchemaDependentSmoke: false };
    const fullManifest = { ...apply.manifest, prerequisites: { plan: fullPlan } };
    const fullApply = { ...apply, plan: fullPlan, manifest: fullManifest, approval: { ...approval, manifestHash: digest(fullManifest) } };
    await assert.rejects(applyReviewedPrerequisites({ ...fullApply, approval }), /SALESFORCE_HOSTED_REVIEW_REQUIRED/);
    await assert.rejects(applyReviewedPrerequisites({ ...fullApply, plan: { ...fullPlan, bootstrapFingerprint: undefined } }), /SALESFORCE_HOSTED_BOOTSTRAP_PLAN_MISMATCH/);
    await assert.rejects(verifyPreBootstrapStage({ ...input, plan: fullPlan }), /SALESFORCE_HOSTED_BOOTSTRAP_PLAN_REQUIRED/);
    await assert.rejects(applyReviewedPrerequisites(fullApply), /SALESFORCE_HOSTED_RUNNER_REQUIRED/);
    run(['rm', '--cached', 'manifest/bootstrap.xml']);
    await assert.rejects(verifyPreBootstrapStage(input), /ls-files/);
  } finally {
    f.cleanup();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('native inventory retrieval binds manifest, org, and observed bytes and removes temporary source', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-inventory-fixture-'));
  try {
    const environment = policy.environments[0];
    const expected = inventoryFromFiles(files);
    const manifest = packageXml(['ApexClass:Example']);
    writeFileSync(path.join(cwd, 'inventory.xml'), manifest);
    writeFileSync(path.join(cwd, 'sfdx-project.json'), '{}');
    const descriptor = { path: 'inventory.xml', sha256: hash(manifest) };
    const input = { plan: { review: { inventoryManifests: { [expected.inventoryHash]: descriptor } } },
      expectedInventoryHash: expected.inventoryHash, expectedSourceTreeHash: expected.sourceTreeHash,
      expectedAbsentComponents: ['ApexClass:Missing'] };
    let retrievedProject, changed = false, retrieves = 0, displayCalls = 0, catalogCalls = 0;
    const provider = cliSalesforceProvider({ cwd, run(program, args, project) {
      assert.equal(program, 'sf');
      assert.equal(args[args.indexOf('--target-org') + 1], environment.alias);
      if (args[0] === 'org') {
        displayCalls++;
        return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      }
      if (args[0] === 'data') {
        const query = args[args.indexOf('--query') + 1];
        if (query.includes('FROM Organization')) return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
        assert.ok(args.includes('--use-tooling-api'));
        assert.match(query, /FROM ApexClass.*'Example','Missing'/u);
        catalogCalls++;
        return { totalSize: 1, done: true, records: [{ Name: 'Example' }] };
      }
      assert.deepEqual(args.slice(0, 3), ['project', 'retrieve', 'start']);
      assert.notEqual(project, cwd);
      assert.deepEqual(readFileSync(args[args.indexOf('--manifest') + 1]), manifest);
      retrievedProject = project;
      retrieves++;
      mkdirSync(path.join(project, 'retrieved/classes'));
      for (const [name, bytes] of Object.entries(files)) {
        writeFileSync(path.join(project, 'retrieved', name), changed ? 'different' : bytes);
      }
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });

    const receipt = provider.verifyInventory(environment, input);
    assert.equal(receipt.sourceTreeHash, expected.sourceTreeHash);
    assert.deepEqual(receipt.observedInventory, expected.files);
    assert.equal(receipt.identity.orgId, environment.orgId);
    assert.deepEqual(receipt.absentComponents, input.expectedAbsentComponents);
    assert.match(receipt.absenceEvidenceSha256, /^[a-f0-9]{64}$/u);
    assert.equal(catalogCalls, 1);
    assert.equal(displayCalls, 2);
    assert.throws(() => readFileSync(path.join(retrievedProject, 'inventory.xml')), { code: 'ENOENT' });

    changed = true;
    assert.throws(() => provider.verifyInventory(environment, input), /differs from the exact reviewed inventory/);
    assert.throws(() => readFileSync(path.join(retrievedProject, 'inventory.xml')), { code: 'ENOENT' });
    descriptor.sha256 = '0'.repeat(64);
    assert.throws(() => provider.verifyInventory(environment, input), /manifest digest mismatch/);
    assert.equal(retrieves, 2);
    assert.equal(catalogCalls, 1);
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('Production preflight denies a Protected unmanaged hierarchy setting before provider I/O', t => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-custom-setting-fixture-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const descriptor = 'objects/Fx__c/Fx__c.object-meta.xml';
  const file = path.join(cwd, policy.publication.sourceRoot, descriptor);
  mkdirSync(path.dirname(file), { recursive: true });
  const plan = { review: { components: [{ id: 'CustomObject:Fx__c', files: [descriptor] }] } };
  const setting = '<customSettingsType>Hierarchy</customSettingsType>';
  const write = contents => writeFileSync(file, `<CustomObject>${contents}</CustomObject>\n`);
  for (const field of ['visibility', 'customSettingsVisibility']) {
    write(setting + `<${field}>Protected</${field}>`);
    assert.throws(() => assertSalesforceProductionSettingCompatibility(cwd, plan), {
      code: 'SALESFORCE_PRODUCTION_PROTECTED_CUSTOM_SETTING',
    });
  }
  write(setting + '<visibility>Public</visibility>');
  assert.doesNotThrow(() => assertSalesforceProductionSettingCompatibility(cwd, plan));
  write('<visibility>Protected</visibility>');
  assert.doesNotThrow(() => assertSalesforceProductionSettingCompatibility(cwd, plan));
});

test('native bootstrap stages only exact reviewed files in a temporary project', () => {
  const f = fixture({ bootstrap: true, validationRule: true });
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-bootstrap-fixture-'));
  const field = 'objects/Demo__c/fields/Value__c.field-meta.xml';
  const permission = 'permissionsets/Reviewed.permissionset-meta.xml';
  const source = path.join(cwd, policy.publication.sourceRoot);
  const fieldSource = "<CustomField><defaultValue>false</defaultValue><description> </description><label>Party's field</label></CustomField>\n";
  f.plan.finalInventory.files[field] = { sha256: hash(Buffer.from(fieldSource)), size: Buffer.byteLength(fieldSource) };
  try {
    for (const [name, bytes] of Object.entries({
      [field]: fieldSource,
      [permission]: '<PermissionSet/>\n',
      'objects/Demo__c/Demo__c.object-meta.xml': '<CustomObject><actionOverrides/></CustomObject>\n',
      [validationRulePath]: '<ValidationRule/>\n',
    })) {
      const file = path.join(source, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
    mkdirSync(path.join(cwd, 'manifest'));
    const manifest = path.join(cwd, 'manifest/bootstrap.xml');
    writeFileSync(manifest, f.inputs.bootstrapBytes);
    let submittedProject, unexpectedChild = false, expandedParent = false;
    let roundTripField = fieldSource.replaceAll('><', '>\n  <').replace("Party's", 'Party&apos;s');
    const provider = cliSalesforceProvider({ cwd, run(program, args, project) {
      assert.equal(program, 'sf');
      if (args[1] === 'convert') {
        const output = args[args.indexOf('--output-dir') + 1];
        if (args[2] === 'source') {
          mkdirSync(path.join(output, 'objects'), { recursive: true });
          mkdirSync(path.join(output, 'permissionsets'));
          writeFileSync(path.join(output, 'package.xml'), f.inputs.bootstrapBytes);
          writeFileSync(path.join(output, 'objects/Demo__c.object'),
            `<CustomObject><fields><fullName>Value__c</fullName></fields>${expandedParent ? '<actionOverrides/>' : ''}</CustomObject>\n`);
          writeFileSync(path.join(output, 'permissionsets/Reviewed.permissionset'), '<PermissionSet/>\n');
        } else {
          assert.equal(args[2], 'mdapi');
          const root = path.join(output, 'main/default');
          for (const name of [field, permission]) {
            const dest = path.join(root, name);
            mkdirSync(path.dirname(dest), { recursive: true });
            const bytes = readFileSync(path.join(project, policy.publication.sourceRoot, name));
            writeFileSync(dest, name === field && roundTripField !== undefined ? roundTripField : bytes);
          }
          writeFileSync(path.join(root, 'objects/Demo__c/Demo__c.object-meta.xml'),
            '<CustomObject xmlns="http://soap.sforce.com/2006/04/metadata"></CustomObject>\n');
          if (unexpectedChild) {
            const dest = path.join(root, 'objects/Demo__c/validationRules/Unreviewed.validationRule-meta.xml');
            mkdirSync(path.dirname(dest), { recursive: true });
            writeFileSync(dest, '<ValidationRule/>\n');
          }
        }
        return {};
      }
      assert.deepEqual(args.slice(0, 3), ['project', 'deploy', 'start']);
      assert.equal(args[args.indexOf('--test-level') + 1], 'NoTestRun');
      assert.equal(args[args.indexOf('--target-org') + 1], policy.environments[0].alias);
      assert.notEqual(project, cwd);
      assert.ok(!args.includes('--single-package'));
      const converted = args[args.indexOf('--metadata-dir') + 1];
      assert.deepEqual(readFileSync(path.join(converted, 'package.xml')), f.inputs.bootstrapBytes);
      const staged = path.join(project, policy.publication.sourceRoot);
      assert.equal(readFileSync(path.join(staged, field), 'utf8'), fieldSource);
      assert.equal(readFileSync(path.join(staged, permission), 'utf8'), '<PermissionSet/>\n');
      assert.throws(() => readFileSync(path.join(staged, 'objects/Demo__c/Demo__c.object-meta.xml')), { code: 'ENOENT' });
      assert.throws(() => readFileSync(path.join(staged, validationRulePath)), { code: 'ENOENT' });
      submittedProject = project;
      return { id: jobId(99) };
    } });
    const prepared = provider.prepareBootstrap(policy.environments[0], f.plan);
    try {
      assert.equal(submittedProject, undefined);
      assert.deepEqual(prepared.submit(), { id: jobId(99) });
    } finally { prepared.cleanup(); }
    assert.throws(() => readFileSync(path.join(submittedProject, 'bootstrap.xml')), { code: 'ENOENT' });
    unexpectedChild = true;
    assert.throws(() => provider.prepareBootstrap(policy.environments[0], f.plan), /expanded outside reviewed source/);
    unexpectedChild = false;
    expandedParent = true;
    assert.throws(() => provider.prepareBootstrap(policy.environments[0], f.plan), /expanded outside reviewed source/);
    expandedParent = false;
    roundTripField = fieldSource.replace('false', 'true');
    assert.throws(() => provider.prepareBootstrap(policy.environments[0], f.plan), /definition differs from reviewed source/);
    roundTripField = fieldSource.replace('> </description>', '></description>');
    assert.throws(() => provider.prepareBootstrap(policy.environments[0], f.plan), /definition differs from reviewed source/);
    writeFileSync(path.join(source, field), 'changed');
    assert.throws(() => provider.prepareBootstrap(policy.environments[0], f.plan), /bootstrap source changed/);
    writeFileSync(manifest, 'changed');
    assert.throws(() => provider.prepareBootstrap(policy.environments[0], f.plan), /bootstrap manifest changed/);
  } finally {
    f.cleanup();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('failed local bootstrap preparation leaves no uncertain provider intent', async () => {
  const f = fixture({ bootstrap: true });
  try {
    f.provider.prepareBootstrap = () => { throw new Error('Invalid local bootstrap package'); };
    await assert.rejects(f.run('prepare'), /Invalid local bootstrap package/);
    assert.equal(f.journal.state.stages.devee?.bootstrap, undefined);
    assert.ok(!f.checkpoints.some(({ operation }) => operation === 'bootstrap'));
    assert.ok(!f.calls.some(([operation]) => operation === 'bootstrap'));
  } finally { f.cleanup(); }
});

test('native validation submits only the verified metadata package with the reviewed test arguments', () => {
  const f = fixture({ level: 'RunSpecifiedTests' });
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-validation-fixture-'));
  const selected = { ...files, 'classes/Example.cls': Buffer.from('class Example { String value; }\n') };
  const put = (root, name, bytes) => {
    const destination = path.join(root, name);
    mkdirSync(path.dirname(destination), { recursive: true });
    writeFileSync(destination, bytes);
  };
  let payload, submits = 0;
  const targets = [];
  try {
    for (const [name, bytes] of Object.entries(selected)) put(cwd, `${policy.publication.sourceRoot}/${name}`, bytes);
    put(cwd, 'manifest.xml', f.inputs.manifestBytes);
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[1] === 'convert') {
        const output = args[args.indexOf('--output-dir') + 1];
        if (args[2] === 'source') {
          payload = output;
          put(output, 'package.xml', f.inputs.manifestBytes);
        }
        const root = args[2] === 'source' ? output : path.join(output, 'main/default');
        for (const [name, bytes] of Object.entries(selected)) put(root, name, bytes);
        return {};
      }
      submits++;
      assert.deepEqual(args.slice(0, 3), ['project', 'deploy', 'validate']);
      targets.push(args[args.indexOf('--target-org') + 1]);
      assert.equal(args[args.indexOf('--metadata-dir') + 1], payload);
      assert.equal(args[args.indexOf('--test-level') + 1], 'RunSpecifiedTests');
      assert.equal(args[args.indexOf('--tests') + 1], 'ExampleTest');
      assert.ok(!args.includes('--single-package') && !args.includes('--manifest'));
      assert.notEqual(project, cwd);
      return { id: jobId(98) };
    } });
    const plan = { ...f.plan, manifestPath: 'manifest.xml' };
    const prepared = provider.prepareValidation(policy.environments[0], plan);
    try {
      assert.match(prepared.packageSha256, /^[a-f0-9]{64}$/u);
      assert.deepEqual(prepared.submit(), { id: jobId(98) });
      put(payload, 'classes/Example.cls', 'unexpected source');
      assert.throws(() => prepared.submit(), /package changed before submission/);
      assert.equal(submits, 1);
    } finally { prepared.cleanup(); }
    const shared = provider.routineValidationPackage(plan, prepared.packageSha256);
    try {
      const original = payload;
      const stages = policy.environments.filter(env => env.isSandbox);
      for (const stage of stages) shared.forTarget(stage, plan).submit();
      assert.equal(payload, original);
      assert.deepEqual(targets.slice(1), stages.map(stage => stage.alias));
      assert.throws(() => shared.forTarget(stages[0], { ...plan }), /plan changed/);
      put(payload, 'classes/Example.cls', 'changed');
      assert.throws(() => shared.forTarget(stages[1], plan).submit(), /package changed/);
      assert.equal(submits, 3);
    } finally { shared.cleanup(); }
  } finally {
    f.cleanup();
    rmSync(cwd, { recursive: true, force: true });
  }
});

test('schema bootstrap accepts the native blank-typed package.xml descriptor only at the package root', () => {
  const f = fixture({ bootstrap: true });
  const environment = policy.environments[0], id = jobId(110);
  const expectedComponents = f.plan.review.bootstrap.components;
  const successes = expectedComponents.map(component => {
    const [componentType, fullName] = component.split(':');
    return { componentType, fullName, success: true };
  });
  const descriptor = { componentType: '', fullName: 'package.xml', fileName: 'zip/package.xml', success: true };
  const proof = f.makeReport(id, false);
  const intent = { environment, jobId: id, bootstrap: true, expectedComponents, testPlan: { level: 'NoTestRun' } };
  const report = { ...proof, numberTestsTotal: 0, numberTestsCompleted: 0,
    details: { componentSuccesses: [...successes, descriptor] } };
  try {
    assert.equal(assertReviewedJobReport(report, intent).testExecution, 'schema-only-bootstrap');
    for (const invalid of [
      { ...descriptor, fileName: 'zip/classes/Unreviewed.cls' },
      { ...descriptor, fullName: 'Unreviewed' },
      { ...descriptor, success: false },
    ]) {
      assert.throws(() => assertReviewedJobReport({ ...report, details: { componentSuccesses: [...successes, invalid] } }, intent),
        /unexpected non-schema component/);
    }
  } finally { f.cleanup(); }
});

test('validation conversion failure leaves no submission intent and resume keeps the original verified package receipt', async () => {
  const f = fixture();
  let conversions = 0;
  const validate = f.provider.validate;
  try {
    f.provider.prepareValidation = () => { throw new Error('Offline package verification failed'); };
    await assert.rejects(f.run('prepare'), /Offline package verification failed/);
    assert.ok(!f.checkpoints.some(({ operation }) => operation === 'validation'));
    f.provider.prepareValidation = environment => {
      conversions++;
      return { packageSha256: 'a'.repeat(64), submit: () => {
        assert.equal(f.journal.state.stages[environment.key].validation.packageSha256, 'a'.repeat(64));
        return validate(environment);
      }, cleanup() {} };
    };
    await f.run('prepare');
    assert.equal(conversions, 3);
    await f.run('apply', { authorization: f.authorization });
    assert.equal(conversions, 3);
  } finally { f.cleanup(); }
});

test('reviewed layouts and inventory profiles allow exact names with spaces', () => {
  const members = ['Layout:Invoice__c-Invoice Layout', 'Profile:Sales Support'];
  const manifest = packageXml(members).toString('utf8');
  assert.deepEqual(parseReviewedPackage(manifest, { inventory: true }), members);
  assert.deepEqual(parseReviewedPackage(packageXml([members[0]]).toString('utf8')), [members[0]]);
  assert.throws(() => parseReviewedPackage(manifest), /unsupported Salesforce members/);
  assert.throws(() => parseReviewedPackage(packageXml(['Profile:Sales *']).toString('utf8'), { inventory: true }), /Wildcards/);
  assert.throws(() => parseReviewedPackage(packageXml(['ApexClass:Example Class']).toString('utf8'), { inventory: true }), /unsupported Salesforce members/);
});

test('hosted recovery refuses a fresh runner with unresolved durable provider history', async () => {
  const f = fixture();
  try {
    f.externalJournal.readCheckpoints = async () => [{ fingerprint: f.plan.fingerprint, stage: 'devee',
      operation: 'validation', outcome: 'pending', job: { id: jobId(1) } }];
    await assert.rejects(f.run('prepare'), /reconcile the original checkpoint/);
    assert.deepEqual(f.calls, []);
  } finally {
    f.cleanup();
  }
});

test('fresh hosted recovery reads completed permission assignments and preserves their original prestate', async () => {
  const f = fixture({ bootstrap: true });
  try {
    f.assignments.add('qat:Reviewed');
    await f.run('prepare');
    const entries = ['devee', 'qat'].map(stage => {
      const operation = 'permission:Reviewed';
      const { name, orgId, prestate } = f.journal.state.stages[stage][operation];
      delete f.journal.state.stages[stage][operation];
      return { fingerprint: f.plan.fingerprint, stage, operation, outcome: 'resolved',
        evidenceDigest: 'a'.repeat(64), permission: { name, orgId, prestate } };
    });
    f.externalJournal.readCheckpoints = async () => entries;
    f.calls.length = 0;
    f.checkpoints.length = 0;
    await f.run('prepare');
    assert.deepEqual(entries.map(({ stage, operation }) => {
      const record = f.journal.state.stages[stage][operation];
      return [record.prestate, record.addedByRelease];
    }), [[false, true], [true, false]]);
    for (const entry of entries) {
      const record = f.journal.state.stages[entry.stage][entry.operation];
      assert.equal(matchesSalesforceCheckpoint(record, entry), true);
      assert.equal(matchesSalesforceCheckpoint(record, { ...entry, evidenceDigest: 'b'.repeat(64) }), false);
      assert.equal(matchesSalesforceCheckpoint(record, { ...entry, permission: { ...entry.permission, prestate: !record.prestate } }), false);
    }
    f.reopen();
    await f.run('prepare');
    assert.ok(!f.calls.some(([action]) => ['bootstrap', 'permission-write', 'validate', 'deploy'].includes(action)));
    assert.ok(!f.checkpoints.some(({ operation }) => operation === 'permission:Reviewed'));
  } finally { f.cleanup(); }
});

test('hosted permission recovery fences ambiguous locators and provider drift', async () => {
  const f = fixture({ bootstrap: true });
  try {
    const operation = 'permission:Reviewed';
    const entry = { fingerprint: f.plan.fingerprint, stage: 'devee', operation,
      outcome: 'resolved', evidenceDigest: 'a'.repeat(64),
      permission: { name: 'Reviewed', orgId: f.plan.binding.orgIds.devee, prestate: false } };
    for (const invalid of [{ ...entry, permission: undefined }, { ...entry, outcome: 'pending' },
      { ...entry, permission: { ...entry.permission, orgId: f.plan.binding.orgIds.qat } }]) {
      f.externalJournal.readCheckpoints = async () => [invalid];
      await assert.rejects(f.run('prepare'), /reconcile the original checkpoint/);
      assert.deepEqual(f.calls, []);
    }
    f.externalJournal.readCheckpoints = async () => [entry];
    await assert.rejects(f.run('prepare'), /previously verified permission assignment drifted/);
    assert.deepEqual(f.calls, [['identity', 'devee'], ['permission-read', 'devee', 'Reviewed']]);
    assert.equal(f.journal.state.stages.devee?.[operation], undefined);
  } finally { f.cleanup(); }
});

test('fresh hosted runner verifies and reuses a known durable validation job', async () => {
  const f = fixture();
  try {
    const id = jobId(19);
    f.reports.set(id, f.makeReport(id, true));
    f.externalJournal.readCheckpoints = async () => [{ fingerprint: f.plan.fingerprint, stage: 'devee',
      operation: 'validation', outcome: 'pending', job: { id, validationId: null, submittedAt: fixedNow.toISOString() } }];
    f.provider.reconcile = async (org, jobId, { operation }) => ({
      fingerprint: f.plan.fingerprint, orgId: org.orgId, jobId, operation,
      sourceTreeHash: f.plan.binding.sourceTreeHash, manifestSha256: f.plan.binding.manifestSha256,
      evidenceSha256: 'b'.repeat(64), verifiedAt: fixedNow.toISOString(),
    });
    await f.run('prepare');
    assert.equal(f.journal.state.stages.devee.validation.jobId, id);
    assert.ok(f.calls.some(call => call[0] === 'report' && call[2] === id));
    assert.ok(!f.calls.some(call => call[0] === 'validate' && call[1] === 'devee'));
  } finally {
    f.cleanup();
  }
});

test('missing local mirror receipt can only be recovered at the original verified draft head', async () => {
  const f = fixture();
  try {
    await f.run('prepare');
    delete f.journal.state.stages.shared_mirror.publication;
    const mirror = { commit: 'c'.repeat(40), pullRequest: 123 };
    f.externalJournal.readCheckpoints = async () => [{ fingerprint: f.plan.fingerprint, stage: 'shared_mirror',
      operation: 'publication', outcome: 'resolved', mirror }];
    f.calls.length = 0;
    await assert.rejects(f.run('prepare'), /differs from the original durable publication/);
    assert.deepEqual(f.calls.filter(call => call[0] === 'mirror'), [['mirror', 'check']]);
    mirror.commit = 'b'.repeat(40);
    f.calls.length = 0;
    await f.run('prepare');
    assert.equal(f.journal.state.stages.shared_mirror.publication.result.commit, mirror.commit);
    assert.ok(!f.calls.some(call => call[0] === 'mirror' && call[1] === 'publish'));
  } finally {
    f.cleanup();
  }
});

test('recovers missing completed preparation only for its exact saved Production validation', async () => {
  const f = fixture();
  try {
    await f.run('prepare');
    const original = f.journal.state.stages.production.validation.jobId;
    delete f.journal.state.stages.production.preparation;
    const preparation = { validationJobId: jobId(99) };
    f.externalJournal.readCheckpoints = async () => [{ fingerprint: f.plan.fingerprint, stage: 'production',
      operation: 'preparation', outcome: 'evidence', preparation }];
    f.calls.length = 0;
    await assert.rejects(f.run('apply', { authorization: f.authorization }), /successful prepare checkpoint/);
    assert.deepEqual(f.calls, []);
    preparation.validationJobId = original;
    await assert.rejects(f.run('apply'), /Production mutation requires/);
    assert.deepEqual(f.calls, []);
    await f.run('apply', { authorization: f.authorization });
    assert.equal(f.journal.state.stages.production.preparation.validationJobId, original);
    assert.ok(f.calls.some(call => call[0] === 'deploy' && call[1] === 'production' && call[2] === original));
    assert.ok(!f.calls.some(call => call[0] === 'validate'));
  } finally {
    f.cleanup();
  }
});

test('native byte checkpoints pin each org and permit only reviewed Apex changes', () => {
  const f = fixture({ inventoryBaseline: true });
  try {
    const extra = 'lwc/Unrelated/Unrelated.js';
    const reviewed = (apex, outside = 'retained\r\n') => inventoryFromFiles({
      ...files, 'classes/Example.cls': Buffer.from(apex), [extra]: Buffer.from(outside),
    });
    const baseline = reviewed('class Example {}\r\n');
    const final = reviewed('class Example { String value; }\r\n');
    const descriptor = inv => ({ files: inv.files, inventoryHash: inv.inventoryHash });
    const review = { ...f.inputs.review,
      inventoryManifests: Object.fromEntries([baseline, final].map(inv =>
        [inv.inventoryHash, { path: 'inventory.xml', sha256: hash(packageXml(['Profile:Example'])),
          apex: { path: 'apex.xml', sha256: hash(packageXml(['ApexClass:Example'])) } }])),
      nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) =>
        [key, { orgId, baseline: descriptor(baseline), final: descriptor(final) }])) };
    const inputs = { ...f.inputs, review };
    const plan = createReviewedSalesforcePlan(inputs);
    assert.equal(plan.binding.sourceTreeHash, f.plan.binding.sourceTreeHash);
    assert.notEqual(plan.fingerprint, f.plan.fingerprint);
    assert.equal(reviewedCheckpointInventory(plan, {}, 'devee').inventoryHash, baseline.inventoryHash);
    const end = reviewedCheckpointInventory(plan, { deployment: { status: 'Succeeded' } }, 'qat');
    assert.equal(end.inventoryHash, final.inventoryHash);
    assert.equal(end.nativeExport, true);
    assert.equal(end.verifyApexProjection, true);
    assert.equal(end.sourceTreeHash, undefined);

    const altered = structuredClone(review);
    const drift = reviewed('class Example { String value; }\r\n', 'different\r\n');
    altered.nativeInventories.qat.final = descriptor(drift);
    altered.inventoryManifests[drift.inventoryHash] = review.inventoryManifests[final.inventoryHash];
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: altered }), /outside the reviewed Apex package/);
    altered.nativeInventories.qat.final = descriptor(final);
    altered.inventoryManifests[final.inventoryHash].path = 'different.xml';
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: altered }), /stable native retrieval manifest changes/);
    altered.inventoryManifests[final.inventoryHash].path = 'inventory.xml';
    altered.nativeInventories.qat.orgId = policy.environments[0].orgId;
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: altered }), /wrong pinned org/);
  } finally { f.cleanup(); }
});

test('mixed native checkpoints pin exact org paths and preserve untouched bytes across bootstrap and final', async () => {
  const f = fixture({ bootstrap: true, inventoryBaseline: true, validationRule: true });
  try {
    const [apex, field, permission, rule] = f.inputs.review.components;
    const fieldXml = '<CustomField><required>false</required></CustomField>\n';
    const initial = { ...files, 'classes/Example.cls': Buffer.from('class Example {}\r\n') };
    const intermediate = { ...initial, [field.files[0]]: Buffer.from(fieldXml),
      [permission.files[0]]: Buffer.from('<PermissionSet/>\r\n') };
    const final = { ...intermediate, 'classes/Example.cls': Buffer.from('class Example { String value; }\r\n'),
      [rule.files[0]]: Buffer.from('<ValidationRule/>\r\n') };
    const descriptor = entries => {
      const { files, inventoryHash } = inventoryFromFiles(entries);
      return { files, inventoryHash };
    };
    const baseline = descriptor(initial), bootstrap = descriptor(intermediate), complete = descriptor(final);
    const pin = (entry, ids) => [entry.inventoryHash, { path: 'inventory.xml', sha256: hash(packageXml(['Profile:Example'])),
      metadata: { path: 'components.xml', sha256: hash(packageXml(ids)) } }];
    const review = { ...f.inputs.review,
      nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) => [key, { orgId, baseline, bootstrap, final: complete }])),
      inventoryManifests: Object.fromEntries([pin(baseline, [apex.id]), pin(bootstrap, [apex.id, field.id, permission.id]),
        pin(complete, [apex.id, field.id, permission.id, rule.id])]) };
    const inputs = { ...f.inputs, review };
    const plan = createReviewedSalesforcePlan(inputs);
    assert.doesNotThrow(() => createReviewedSalesforcePlan({ ...inputs,
      review: { ...review, nativeCustomFieldFalseFlags: { [field.files[0]]: ['required'] } } }));
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs,
      review: { ...review, nativeCustomObjectDefaults: { [field.files[0]]: ['enableFeeds'] } } }), /exact reviewed bootstrap object paths/);
    for (const allowances of [{ [permission.files[0]]: ['required'] }, { [field.files[0]]: ['defaultValue'] },
      { [field.files[0]]: ['required', 'required'] }]) {
      assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: { ...review, nativeCustomFieldFalseFlags: allowances } }),
        /exact reviewed bootstrap field paths/);
    }
    const environment = policy.environments[0];
    const checkpoint = reviewedCheckpointInventory(plan, { bootstrap: { status: 'Succeeded' } }, environment.key);
    assert.equal(checkpoint.inventoryHash, bootstrap.inventoryHash);
    assert.deepEqual(checkpoint.projectionPaths, [...field.files, ...permission.files].sort());
    assert.deepEqual(checkpoint.absentComponents, [rule.id]);
    assert.equal(reviewedCheckpointInventory(plan, { deployment: { status: 'Succeeded' } }, environment.key).inventoryHash, complete.inventoryHash);
    const drift = descriptor({ ...intermediate, 'classes/Example.cls': Buffer.from('class Example { Integer unintended; }') });
    const changed = { ...review, nativeInventories: { ...review.nativeInventories,
      qat: { ...review.nativeInventories.qat, bootstrap: drift } },
      inventoryManifests: { ...review.inventoryManifests, [drift.inventoryHash]: review.inventoryManifests[bootstrap.inventoryHash] } };
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: changed }), /outside the reviewed transition/);
    const missing = descriptor({ ...initial, [field.files[0]]: Buffer.from(fieldXml) });
    changed.nativeInventories.qat.bootstrap = missing;
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: changed }), /exact owned paths/);
    let projection, permissionGrantEvidenceSha256;
    const provider = { verifyInventory(_environment, request) {
      assert.deepEqual(request.projectionPaths, checkpoint.projectionPaths);
      return { orgId: environment.orgId, identity: { alias: environment.alias, orgId: environment.orgId,
        isSandbox: environment.isSandbox, username: environment.username, connectedStatus: 'Connected' },
        sourceTreeHash: null, inventoryHash: checkpoint.inventoryHash, verifiedAt: now().toISOString(), evidenceSha256: 'a'.repeat(64),
        nativeSourceTreeHash: 'b'.repeat(64), observedInventory: checkpoint.files,
        verificationMethod: 'metadata-api-reviewed-native-byte-inventory', scope: 'force-app/main/default',
        verifiedProjectionPaths: projection, permissionSets: ['Reviewed'], permissionGrantEvidenceSha256, absentComponents: [rule.id], absenceVerificationMethod: 'native-metadata-catalog',
        absenceEvidenceSha256: 'c'.repeat(64) };
    } };
    await assert.rejects(verifyReviewedOrgInventory({ provider, environment, plan, expected: checkpoint, now }), /requires current native/);
    projection = checkpoint.projectionPaths;
    await assert.rejects(verifyReviewedOrgInventory({ provider, environment, plan, expected: checkpoint, now }), /lacks exact native PermissionSet grant evidence/);
    permissionGrantEvidenceSha256 = 'd'.repeat(64);
    await verifyReviewedOrgInventory({ provider, environment, plan, expected: checkpoint, now });

    const afterBootstrap = [...field.files, ...permission.files].sort();
    const afterFinal = f.inputs.review.components.flatMap(component => component.files).sort();
    const projected = (entries, paths) => {
      const pinned = inventoryFromFiles(Object.fromEntries(Object.entries(entries).filter(([name]) => !paths.includes(name)))).files;
      return { projected: true, files: pinned, inventoryHash: projectedNativeInventoryHash(pinned, paths) };
    };
    const projectedBootstrap = projected(intermediate, afterBootstrap), projectedFinal = projected(final, afterFinal);
    const projectedReview = { ...review,
      nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) =>
        [key, { orgId, baseline, bootstrap: projectedBootstrap, final: projectedFinal }])),
      inventoryManifests: { ...review.inventoryManifests,
        [projectedBootstrap.inventoryHash]: review.inventoryManifests[bootstrap.inventoryHash],
        [projectedFinal.inventoryHash]: review.inventoryManifests[complete.inventoryHash] } };
    const projectedPlan = createReviewedSalesforcePlan({ ...inputs, review: projectedReview });
    const projectedCheckpoint = reviewedCheckpointInventory(projectedPlan, { bootstrap: { status: 'Succeeded' } }, environment.key);
    assert.equal(projectedCheckpoint.projectedNativeInventory, true);
    assert.deepEqual(projectedCheckpoint.files, baseline.files);
    assert.notEqual(projectedCheckpoint.inventoryHash, bootstrap.inventoryHash);
    const unprojectedFinal = structuredClone(projectedReview);
    unprojectedFinal.nativeInventories.qat.final = complete;
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: unprojectedFinal }), /matching post-write checkpoint modes/);
    let observedFiles = bootstrap.files;
    const projectedProvider = { async verifyInventory(org, request) {
      assert.equal(request.projectedNativeInventory, true);
      const receipt = await provider.verifyInventory(org, request);
      return { ...receipt, inventoryHash: projectedCheckpoint.inventoryHash, observedInventory: observedFiles,
        observedNativeInventoryHash: hash(observedFiles) };
    } };
    const checkProjected = () => verifyReviewedOrgInventory({ provider: projectedProvider, environment,
      plan: projectedPlan, expected: projectedCheckpoint, now });
    await checkProjected();
    observedFiles = drift.files;
    await assert.rejects(checkProjected(), /requires current native/);
    observedFiles = missing.files;
    await assert.rejects(checkProjected(), /requires current native/);

    const contextFile = 'objects/Demo__c/fields/Unowned__c.field-meta.xml';
    const contextBytes = Buffer.from('<CustomField/>');
    const contextBaseline = descriptor({ ...initial, [contextFile]: contextBytes });
    const contextBootstrap = projected({ ...intermediate, [contextFile]: contextBytes }, afterBootstrap);
    const contextFinal = projected({ ...final, [contextFile]: contextBytes }, afterFinal);
    const contextReview = { ...projectedReview,
      nativeInventoryContext: Object.fromEntries(policy.environments.map(({ key }) => [key, [contextFile]])),
      nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) =>
        [key, { orgId, baseline: contextBaseline, bootstrap: contextBootstrap, final: contextFinal }])),
      inventoryManifests: { ...projectedReview.inventoryManifests,
        [contextBaseline.inventoryHash]: review.inventoryManifests[baseline.inventoryHash],
        [contextBootstrap.inventoryHash]: review.inventoryManifests[bootstrap.inventoryHash],
        [contextFinal.inventoryHash]: review.inventoryManifests[complete.inventoryHash] } };
    const contextPlan = createReviewedSalesforcePlan({ ...inputs, review: contextReview });
    const contextEnd = reviewedCheckpointInventory(contextPlan, { deployment: { status: 'Succeeded' } }, environment.key);
    assert.deepEqual(contextEnd.files[contextFile], contextBaseline.files[contextFile]);
    assert.ok(!contextEnd.projectionPaths.includes(contextFile));
    const changedContext = projected({ ...final, [contextFile]: Buffer.from('<CustomField><required>true</required></CustomField>') }, afterFinal);
    const contextDrift = structuredClone(contextReview);
    contextDrift.nativeInventories.qat.final = changedContext;
    contextDrift.inventoryManifests[changedContext.inventoryHash] = review.inventoryManifests[complete.inventoryHash];
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: contextDrift }), /outside the reviewed transition/);
    contextDrift.nativeInventoryContext.qat = [field.files[0]];
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: contextDrift }), /exact unowned object XML paths/);

    const installed = descriptor({ ...initial, [field.files[0]]: Buffer.from(fieldXml) });
    const preinstalledReview = { ...projectedReview,
      nativeInventories: { ...projectedReview.nativeInventories, devee: {
        ...projectedReview.nativeInventories.devee, baseline: installed, presentComponents: [apex.id, field.id],
      } },
      inventoryManifests: { ...projectedReview.inventoryManifests, [installed.inventoryHash]: {
        ...review.inventoryManifests[baseline.inventoryHash], metadata: { path: 'baseline-metadata.xml', sha256: hash(packageXml([apex.id, field.id])) },
      } } };
    const installedPlan = createReviewedSalesforcePlan({ ...inputs, review: preinstalledReview });
    const initialCheckpoint = reviewedCheckpointInventory(installedPlan, {}, 'devee');
    assert.deepEqual(initialCheckpoint.absentComponents, [permission.id, rule.id].sort());
    assert.equal(initialCheckpoint.inventoryHash, installed.inventoryHash);
    assert.ok(!Object.hasOwn(installedPlan.baselineInventory.files, field.files[0]));
    preinstalledReview.nativeInventories.devee.presentComponents = [field.id];
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: preinstalledReview }), /omits an already-owned reviewed component/);
    preinstalledReview.nativeInventories.devee.presentComponents = [apex.id, 'CustomField:Demo__c.Unreviewed__c'];
    assert.throws(() => createReviewedSalesforcePlan({ ...inputs, review: preinstalledReview }), /exact already-present reviewed components/);
  } finally { f.cleanup(); }
});

test('native CustomObject retrieval retains only matching fields pinned in stable context', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-native-retained-field-'));
  try {
    const environment = policy.environments[0];
    const object = 'objects/Settings__c/Settings__c.object-meta.xml';
    const field = 'objects/Settings__c/fields/Legacy__c.field-meta.xml';
    const setting = Buffer.from('<CustomObject><customSettingsType>Hierarchy</customSettingsType></CustomObject>');
    const legacy = Buffer.from('<CustomField><type>Text</type></CustomField>');
    const component = 'CustomObject:Settings__c';
    const manifest = packageXml(['CustomField:Settings__c.Legacy__c']);
    const metadata = packageXml([component]);
    const { files: expectedInventory, inventoryHash: expectedInventoryHash } = inventoryFromFiles({ [field]: legacy, [object]: setting });
    for (const [name, contents] of [['inventory.xml', manifest], ['metadata.xml', metadata], ['sfdx-project.json', '{}']]) {
      writeFileSync(path.join(cwd, name), contents);
    }
    let stable = { [field]: legacy };
    let supplemental = { [object]: setting, [field]: legacy };
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[0] === 'org') return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      if (args[0] === 'data') return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
      const directory = args[args.indexOf('--output-dir') + 1];
      for (const [name, bytes] of Object.entries(directory === 'metadata' ? supplemental : stable)) {
        const file = path.join(project, directory, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, bytes);
      }
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });
    const review = {
      components: [{ id: component, files: [object] }],
      nativeInventoryContext: { [environment.key]: [field] },
      inventoryManifests: { [expectedInventoryHash]: { path: 'inventory.xml', sha256: hash(manifest),
        metadata: { path: 'metadata.xml', sha256: hash(metadata) } } },
    };
    const verify = () => provider.verifyInventory(environment, {
      plan: { review }, expectedInventory, expectedInventoryHash, nativeExport: true, nativeBootstrap: true,
    });
    assert.deepEqual(verify().supplementalDuplicates, [field]);
    const shell = Buffer.from('<CustomObject xmlns="http://soap.sforce.com/2006/04/metadata"/>');
    stable[object] = shell;
    assert.deepEqual(verify().stableObjectShells, { [object]: { sha256: hash(shell), size: shell.length } });
    stable[object] = setting;
    assert.throws(verify, /nonempty reviewed object descriptor/);
    stable = {};
    assert.throws(verify, /unexpected path set/);
    stable = { [field]: legacy };
    supplemental[field] = Buffer.from('<CustomField><type>Number</type></CustomField>');
    assert.throws(verify, /conflicting bytes/);
    supplemental[field] = legacy;
    review.nativeInventoryContext[environment.key] = [];
    assert.throws(verify, /unexpected path set/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('STEM supplemental children are pinned byte-for-byte and cannot expand the reviewed package', () => {
  const root = mkdtempSync(path.join(tmpdir(), 'fcos-native-stem-context-'));
  const object = 'objects/STEM__c/STEM__c.object-meta.xml';
  const reviewedField = 'objects/STEM__c/fields/Korea_Desk__c.field-meta.xml';
  const ownedField = 'objects/STEM__c/fields/Port_Country__c.field-meta.xml';
  const unownedLayout = 'objects/STEM__c/listViews/All.listView-meta.xml';
  const contextBytes = {
    [ownedField]: Buffer.from('<CustomField>exact owned bytes</CustomField>'),
    [unownedLayout]: Buffer.from('<ListView>exact unowned bytes</ListView>'),
  };
  const context = Object.fromEntries(Object.entries(contextBytes).map(([name, bytes]) =>
    [name, { sha256: hash(bytes), size: bytes.length }]));
  const reviewed = [
    { id: 'CustomObject:STEM__c', files: [object] },
    { id: 'CustomField:STEM__c.Korea_Desk__c', files: [reviewedField] },
  ];
  function populate(children = contextBytes) {
    rmSync(root, { recursive: true, force: true });
    for (const [name, bytes] of Object.entries({ [object]: Buffer.from('<CustomObject/>'),
      [reviewedField]: Buffer.from('<CustomField/>'), ...children })) {
      const file = path.join(root, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
  }
  try {
    populate();
    removeVerifiedStemSupplementalContext(root, reviewed, context);
    assert.deepEqual(Object.keys(inventoryFromFiles({
      [object]: readFileSync(path.join(root, object)),
      [reviewedField]: readFileSync(path.join(root, reviewedField)),
    }).files), [reviewedField, object].sort());
    assert.throws(() => readFileSync(path.join(root, ownedField)), /ENOENT/);
    assert.throws(() => readFileSync(path.join(root, unownedLayout)), /ENOENT/);

    populate({ ...contextBytes, [ownedField]: Buffer.from('<CustomField>changed</CustomField>') });
    assert.throws(() => removeVerifiedStemSupplementalContext(root, reviewed, context), /differs from its pinned bytes/);
    populate({ [ownedField]: contextBytes[ownedField] });
    assert.throws(() => removeVerifiedStemSupplementalContext(root, reviewed, context), /unexpected or missing/);
    populate({ ...contextBytes, 'objects/STEM__c/fields/Surprise__c.field-meta.xml': Buffer.from('<CustomField/>') });
    assert.throws(() => removeVerifiedStemSupplementalContext(root, reviewed, context), /unexpected or missing/);

    populate();
    removeVerifiedStemSupplementalContext(root, [], context);
    assert.deepEqual(readFileSync(path.join(root, ownedField)), contextBytes[ownedField]);
    removeVerifiedStemSupplementalContext(root, reviewed, undefined);
    assert.deepEqual(readFileSync(path.join(root, ownedField)), contextBytes[ownedField]);
  } finally { rmSync(root, { recursive: true, force: true }); }
});

test('STEM supplemental pin declarations are confined to reviewed schema bootstraps', () => {
  const object = 'objects/STEM__c/STEM__c.object-meta.xml';
  const released = 'objects/STEM__c/fields/Korea_Desk__c.field-meta.xml';
  const context = 'objects/STEM__c/recordTypes/Historical.recordType-meta.xml';
  const pin = { sha256: 'a'.repeat(64), size: 12 };
  const manifest = ['CustomObject:STEM__c', 'CustomField:STEM__c.Korea_Desk__c'];
  const bootstrap = { components: [...manifest] };
  const components = [
    { id: manifest[0], files: [object] },
    { id: manifest[1], files: [released] },
  ];
  const valid = {
    nativeInventories: {},
    nativeSupplementalContext: Object.fromEntries(policy.environments.map(({ key }) => [key, { [context]: pin }])),
  };
  assert.doesNotThrow(() => assertNativeSupplementalContext(valid, manifest, components, bootstrap));
  assert.throws(() => assertNativeSupplementalContext(valid, manifest, components, null), /reviewed schema bootstrap/);
  assert.throws(() => assertNativeSupplementalContext(valid, [manifest[1]], components, bootstrap), /reviewed schema bootstrap/);
  for (const change of [
    review => { delete review.nativeSupplementalContext.qat; },
    review => { review.nativeSupplementalContext.qat = {}; },
    review => { review.nativeSupplementalContext.qat = { [released]: pin }; },
    review => { review.nativeSupplementalContext.qat = { 'objects/Other__c/fields/Value__c.field-meta.xml': pin }; },
    review => { review.nativeSupplementalContext.qat[context] = { sha256: 'a'.repeat(64), size: -1 }; },
    review => { review.nativeSupplementalContext.qat[context] = { sha256: 'bad', size: 12 }; },
  ]) {
    const mutated = structuredClone(valid);
    change(mutated);
    assert.throws(() => assertNativeSupplementalContext(mutated, manifest, components, bootstrap), /reviewed schema bootstrap/);
  }
});

test('STEM primary object shell and supplemental children preserve the reviewed stable inventory', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-stem-inventory-context-'));
  try {
    const environment = policy.environments[0];
    const object = 'objects/STEM__c/STEM__c.object-meta.xml';
    const field = 'objects/STEM__c/fields/Port_Country__c.field-meta.xml';
    const link = 'objects/STEM__c/webLinks/Upload_BDN.webLink-meta.xml';
    const view = 'objects/STEM__c/listViews/All.listView-meta.xml';
    const header = Buffer.from('<CustomObject><label>STEM</label></CustomObject>');
    const shell = Buffer.from('<CustomObject xmlns="http://soap.sforce.com/2006/04/metadata"/>');
    const fieldBytes = Buffer.from('<CustomField/>');
    const linkBytes = Buffer.from('<WebLink/>');
    const viewBytes = Buffer.from('<ListView/>');
    const component = { id: 'CustomObject:STEM__c', files: [object] };
    const manifest = packageXml(['CustomField:STEM__c.Port_Country__c', 'WebLink:STEM__c.Upload_BDN']);
    const metadata = packageXml([component.id]);
    const { files: expectedInventory, inventoryHash: expectedInventoryHash } = inventoryFromFiles({
      [object]: header, [field]: fieldBytes, [link]: linkBytes,
    });
    for (const [name, contents] of [['inventory.xml', manifest], ['metadata.xml', metadata], ['sfdx-project.json', '{}']]) {
      writeFileSync(path.join(cwd, name), contents);
    }
    let stable = { [object]: shell, [field]: fieldBytes, [link]: linkBytes };
    let supplemental = { [object]: header, [field]: fieldBytes, [link]: linkBytes, [view]: viewBytes };
    const context = Object.fromEntries([[field, fieldBytes], [link, linkBytes], [view, viewBytes]]
      .map(([name, bytes]) => [name, { sha256: hash(bytes), size: bytes.length }]));
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[0] === 'org') return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      if (args[0] === 'data') return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
      const directory = args[args.indexOf('--output-dir') + 1];
      for (const [name, bytes] of Object.entries(directory === 'metadata' ? supplemental : stable)) {
        const file = path.join(project, directory, name);
        mkdirSync(path.dirname(file), { recursive: true });
        writeFileSync(file, bytes);
      }
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });
    const review = {
      components: [component],
      nativeSupplementalContext: { [environment.key]: context },
      inventoryManifests: { [expectedInventoryHash]: { path: 'inventory.xml', sha256: hash(manifest),
        metadata: { path: 'metadata.xml', sha256: hash(metadata) } } },
    };
    const verify = () => provider.verifyInventory(environment, {
      plan: { review }, expectedInventory, expectedInventoryHash, nativeExport: true, nativeBootstrap: true,
    });
    assert.deepEqual(verify().stableObjectShells, { [object]: { sha256: hash(shell), size: shell.length } });
    stable = { ...stable, [object]: header };
    assert.throws(verify, /nonempty reviewed object descriptor/);
    stable = { ...stable, [object]: shell };
    supplemental = { ...supplemental, [link]: Buffer.from('<WebLink>changed</WebLink>') };
    assert.throws(verify, /differs from its pinned bytes/);
    supplemental = { ...supplemental, [link]: linkBytes };
    delete supplemental[view];
    assert.throws(verify, /unexpected or missing/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('mixed native readback verifies reviewed definition content even when raw hashes match', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-native-metadata-fixture-'));
  try {
    const environment = policy.environments[0];
    const field = 'objects/Demo__c/fields/Value__c.field-meta.xml';
    const xml = content => `<CustomField xmlns="http://soap.sforce.com/2006/04/metadata">${content}</CustomField>\n`;
    const source = { [field]: Buffer.from(xml('<required>false</required>')) };
    const stable = { 'profiles/Example.profile-meta.xml': Buffer.from('<Profile/>\r\n') };
    const shellPath = 'objects/Demo__c/Demo__c.object-meta.xml';
    const shell = Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<CustomObject xmlns="http://soap.sforce.com/2006/04/metadata"></CustomObject>\n');
    const stableObject = Buffer.from('<CustomObject xmlns="http://soap.sforce.com/2006/04/metadata"><label>Demo</label></CustomObject>');
    stable[shellPath] = stableObject;
    let extraMetadata = { [shellPath]: shell };
    let nativeField = Buffer.from(xml('\r\n  <required>false</required>\r\n').replace(/(?<!\r)\n/gu, '\r\n'));
    const metadata = packageXml(['CustomField:Demo__c.Value__c']);
    const manifest = packageXml(['Profile:Example', 'CustomObject:Demo__c']);
    const target = path.join(cwd, policy.publication.sourceRoot, field);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, source[field]);
    writeFileSync(path.join(cwd, 'inventory.xml'), manifest);
    writeFileSync(path.join(cwd, 'metadata.xml'), metadata);
    writeFileSync(path.join(cwd, 'sfdx-project.json'), '{}');
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[0] === 'org') return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      if (args[0] === 'data') return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
      const directory = args[args.indexOf('--output-dir') + 1];
      const returned = directory === 'metadata' ? { [field]: nativeField, ...extraMetadata } : stable;
      for (const [name, bytes] of Object.entries(returned)) {
        const destination = path.join(project, directory, name);
        mkdirSync(path.dirname(destination), { recursive: true });
        writeFileSync(destination, bytes);
      }
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });
    const input = () => {
      const { inventoryHash } = inventoryFromFiles({ ...stable, [field]: nativeField });
      return { plan: { finalInventory: inventoryFromFiles(source), review: {
        components: [{ id: 'CustomField:Demo__c.Value__c', files: [field] }],
        inventoryManifests: { [inventoryHash]: { path: 'inventory.xml', sha256: hash(manifest),
          metadata: { path: 'metadata.xml', sha256: hash(metadata) } } },
      } }, expectedInventoryHash: inventoryHash, nativeExport: true, nativeBootstrap: true, projectionPaths: [field] };
    };
    const receipt = provider.verifyInventory(environment, input());
    assert.deepEqual(receipt.verifiedProjectionPaths, [field]);
    assert.deepEqual(receipt.supplementalObjectShells, { [shellPath]: { sha256: hash(shell), size: shell.length } });
    assert.equal(receipt.observedInventory[shellPath].sha256, hash(stableObject));
    stable[field] = nativeField;
    assert.deepEqual(provider.verifyInventory(environment, input()).supplementalDuplicates, [field]);
    stable[field] = Buffer.from(xml('<required>true</required>'));
    assert.throws(() => provider.verifyInventory(environment, input()), /conflicting bytes for reviewed field/);
    delete stable[field];
    extraMetadata = { [shellPath]: stableObject };
    assert.throws(() => provider.verifyInventory(environment, input()), /unexpected nonempty object descriptor/);
    extraMetadata = { 'objects/Unreviewed__c/Unreviewed__c.object-meta.xml': shell };
    assert.throws(() => provider.verifyInventory(environment, input()), /unexpected path set/);
    extraMetadata = { [shellPath]: shell, [validationRulePath]: Buffer.from('<ValidationRule/>') };
    assert.throws(() => provider.verifyInventory(environment, input()), /unexpected path set/);
    extraMetadata = { [shellPath]: shell };
    const exact = input();
    const pinned = inventoryFromFiles(stable).files;
    const projectedHash = projectedNativeInventoryHash(pinned, [field]);
    const projected = { ...exact, projectedNativeInventory: true, expectedInventory: pinned, expectedInventoryHash: projectedHash };
    projected.plan.review.inventoryManifests[projectedHash] = exact.plan.review.inventoryManifests[exact.expectedInventoryHash];
    const projectedReceipt = provider.verifyInventory(environment, projected);
    assert.equal(projectedReceipt.inventoryHash, projectedHash);
    assert.equal(projectedReceipt.observedNativeInventoryHash, exact.expectedInventoryHash);
    nativeField = Buffer.from(xml('<required>false</required>'));
    const equivalentReceipt = provider.verifyInventory(environment, projected);
    assert.notEqual(equivalentReceipt.observedNativeInventoryHash, projectedReceipt.observedNativeInventoryHash);
    assert.equal(equivalentReceipt.inventoryHash, projectedHash);
    const profile = Object.keys(stable)[0];
    stable[profile] = Buffer.from('<Profile><custom>true</custom></Profile>');
    assert.throws(() => provider.verifyInventory(environment, projected), /differs from the exact reviewed inventory/);
    stable[profile] = Buffer.from('<Profile/>\r\n');
    nativeField = Buffer.from(xml('<required>true</required>'));
    assert.throws(() => provider.verifyInventory(environment, input()), /Native metadata projection differs/);
    assert.throws(() => provider.verifyInventory(environment, projected), /Native metadata projection differs/);
    const checkWithFlags = flags => {
      const checkpoint = input();
      checkpoint.plan.review.nativeCustomFieldFalseFlags = { [field]: flags };
      return provider.verifyInventory(environment, checkpoint);
    };
    nativeField = Buffer.from(xml('<required>false</required><trackHistory>false</trackHistory>'));
    assert.deepEqual(checkWithFlags(['trackHistory']).verifiedProjectionPaths, [field]);
    assert.throws(() => checkWithFlags(['required', 'trackHistory']), /Native CustomField serialization differs/);
    for (const variation of ['<trackHistory>true</trackHistory>', '<trackHistory>false</trackHistory><trackHistory>false</trackHistory>',
      '<trackHistory>false</trackHistory><defaultValue>false</defaultValue>']) {
      nativeField = Buffer.from(xml('<required>false</required>' + variation));
      assert.throws(() => checkWithFlags(['trackHistory']), /Native CustomField serialization differs/);
    }
    source[field] = Buffer.from(xml('<required>false</required><trackHistory>false</trackHistory>'));
    writeFileSync(target, source[field]);
    nativeField = source[field];
    assert.deepEqual(checkWithFlags(['trackHistory']).verifiedProjectionPaths, [field]);
    nativeField = Buffer.from(xml('<required>false</required><trackHistory>true</trackHistory>'));
    assert.throws(() => checkWithFlags(['trackHistory']), /Native CustomField serialization differs/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('native CustomObject serialization compares only reviewed default values and preserves the name field', () => {
  const xml = content => `<CustomObject xmlns="http://soap.sforce.com/2006/04/metadata">${content}</CustomObject>`;
  const name = '<displayFormat>FX-{000000}</displayFormat><label>FX Number</label><type>AutoNumber</type>';
  const source = xml(`<nameField>${name}</nameField><sharingModel>Private</sharingModel>`);
  const observed = xml(`<compactLayoutAssignment>SYSTEM</compactLayoutAssignment><nameField>${name}<trackHistory>false</trackHistory></nameField><sharingModel>Private</sharingModel>`);
  const defaults = [['compactLayoutAssignment', 'SYSTEM'], ['nameField.trackHistory', 'false']];
  const check = (native, expected = source) => equivalentNativeSerialization(expected, native, 'CustomObject', defaults);
  assert.equal(check(observed), true);
  assert.equal(check(source), true);
  assert.equal(check(observed.replace('SYSTEM', 'CustomLayout')), false);
  assert.equal(check(observed.replace('<trackHistory>false', '<trackHistory>true')), false);
  assert.equal(check(observed.replace('<nameField>', '<nameField><trackHistory>false</trackHistory>')), false);
  assert.equal(check(observed.replace('FX-{000000}', 'OTHER-{000000}')), false);
  assert.equal(check(observed.replace('Private', 'ReadWrite')), false);
  assert.equal(check(observed.replace('FX Number', 'Renamed')), false);
  assert.equal(check(observed, source.replace('<nameField>', '<nameField><trackHistory>false</trackHistory>')), false);
  const actions = ['Accept', 'CancelEdit', 'Clone', 'Delete', 'Edit', 'List', 'New', 'SaveEdit', 'Tab', 'View'];
  const defaultActions = actions.flatMap(action => ['', 'Large', 'Small'].map(factor =>
    `<actionOverrides><actionName>${action}</actionName>${factor ? `<formFactor>${factor}</formFactor>` : ''}<type>Default</type></actionOverrides>`));
  const withActions = (entries, layouts = '<searchLayouts/>') =>
    observed.replace('<nameField>', entries.join('') + layouts + '<nameField>');
  const checkDefaults = native => equivalentNativeSerialization(source, native, 'CustomObject',
    [...defaults, ['actionOverrides', 'standard-actions'], ['searchLayouts', 'empty']]);
  assert.equal(checkDefaults(withActions(defaultActions)), true);
  assert.equal(checkDefaults(withActions(defaultActions.slice(1))), false);
  assert.equal(checkDefaults(withActions([...defaultActions.slice(1), defaultActions[1]])), false);
  assert.equal(checkDefaults(withActions(defaultActions).replace('<type>Default', '<type>LightningComponent')), false);
  assert.equal(checkDefaults(withActions(defaultActions, '<searchLayouts><searchResultsAdditionalFields>Name</searchResultsAdditionalFields></searchLayouts>')), false);
});

test('native PermissionSet projection requires the full grants even when its XML export is scoped', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-native-permission-fixture-'));
  try {
    const environment = policy.environments[0];
    const name = 'Reviewed';
    const file = `permissionsets/${name}.permissionset-meta.xml`;
    const root = content => `<PermissionSet xmlns="http://soap.sforce.com/2006/04/metadata"><label>Reviewed</label>${content}</PermissionSet>`;

    const apex = name => '<classAccesses><apexClass>' + name + '</apexClass><enabled>true</enabled></classAccesses>';
    const page = (name, enabled = true) => `<pageAccesses><apexPage>${name}</apexPage><enabled>${enabled}</enabled></pageAccesses>`;
    const source = root(apex('Second') + '<!-- Source-only rationale. -->' + apex('First')
      + '<fieldPermissions><editable>false</editable><field>Account.Example__c</field><readable>true</readable></fieldPermissions>'
      + page('NativeCredit') + page('BuyerProforma') + page('NativeInvoice'));
    const nativePages = page('BuyerProforma') + page('NativeCredit') + page('NativeInvoice');
    let native = root(apex('First') + apex('Second') + '<hasActivationRequired>false</hasActivationRequired>' + nativePages);
    const target = path.join(cwd, policy.publication.sourceRoot, file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, source);
    const metadata = packageXml(['PermissionSet:Reviewed']);
    const manifest = packageXml(['Profile:Example']);
    writeFileSync(path.join(cwd, 'inventory.xml'), manifest);
    writeFileSync(path.join(cwd, 'metadata.xml'), metadata);
    writeFileSync(path.join(cwd, 'sfdx-project.json'), '{}');
    const parentId = '0PS000000000001AAA';
    const expectedGrant = { ParentId: parentId, SobjectType: 'Account', Field: 'Account.Example__c', PermissionsEdit: false, PermissionsRead: true };
    let fieldRows = [expectedGrant];
    let incomplete = false;
    let catalogReads = 0;
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[0] === 'org') return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      if (args[0] === 'data') {
        const query = args[args.indexOf('--query') + 1];
        if (query.includes(' FROM Organization ')) return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
        assert.equal(args[args.indexOf('--api-version') + 1], '67.0');
        catalogReads++;
        let records = [];
        if (query.includes(' FROM PermissionSet ')) records = [{ Id: parentId, Name: name, IsOwnedByProfile: false, NamespacePrefix: null }];
        if (query.includes(' FROM FieldPermissions ')) records = fieldRows;
        return { records, totalSize: records.length, done: !incomplete };
      }
      const directory = args[args.indexOf('--output-dir') + 1];
      const destination = path.join(project, directory, directory === 'metadata' ? file : 'profiles/Example.profile-meta.xml');
      mkdirSync(path.dirname(destination), { recursive: true });
      writeFileSync(destination, directory === 'metadata' ? native : '<Profile/>');
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });
    const input = () => {
      const { inventoryHash } = inventoryFromFiles({ [file]: Buffer.from(native), 'profiles/Example.profile-meta.xml': Buffer.from('<Profile/>') });
      return { plan: { finalInventory: inventoryFromFiles({ [file]: Buffer.from(source) }), review: {
        components: [{ id: 'PermissionSet:Reviewed', files: [file] }],
        inventoryManifests: { [inventoryHash]: { path: 'inventory.xml', sha256: hash(manifest),
          metadata: { path: 'metadata.xml', sha256: hash(metadata) } } },
      } }, expectedInventoryHash: inventoryHash, nativeExport: true, nativeBootstrap: true, projectionPaths: [file] };
    };
    const verify = () => provider.verifyInventory(environment, input());
    const receipt = verify();
    assert.deepEqual(receipt.permissionSets, [name]);
    assert.match(receipt.permissionGrantEvidenceSha256, /^[a-f0-9]{64}$/u);
    assert.equal(catalogReads, 3);
    const equivalent = native;
    native = equivalent.replace('<hasActivationRequired>false', '<hasActivationRequired>true');
    assert.throws(verify, /differs from the reviewed non-grant definition/u);
    native = equivalent.replace('Second', 'First');
    assert.throws(verify, /duplicate classAccesses/u);
    native = equivalent.replace(page('NativeCredit'), page('NativeCredit', false));
    assert.throws(verify, /differs from the reviewed non-grant definition/u);
    native = equivalent.replace(page('BuyerProforma'), page('NativeCredit'));
    assert.throws(verify, /duplicate pageAccesses/u);
    native = equivalent.replace(page('BuyerProforma'), '');
    assert.throws(verify, /differs from the reviewed non-grant definition/u);
    native = equivalent;
    fieldRows = [];
    assert.throws(verify, /catalog differs.*Account.Example__c/);
    fieldRows = [expectedGrant, { ...expectedGrant, Field: 'Account.Unreviewed__c' }];
    assert.throws(verify, /catalog differs.*Account.Unreviewed__c/);
    fieldRows = [{ ...expectedGrant, PermissionsEdit: true }];
    assert.throws(verify, /catalog differs.*Account.Example__c/);
    fieldRows = [expectedGrant];
    incomplete = true;
    assert.throws(verify, /catalog response is incomplete/);
    incomplete = false;
    native = root('<userPermissions><enabled>true</enabled><name>ModifyAllData</name></userPermissions>');
    assert.throws(verify, /differs from the reviewed non-grant definition/);
    native = root(apex('First') + apex('Second') + '<fieldPermissions><editable>true</editable><field>Account.Example__c</field><readable>true</readable></fieldPermissions>' + nativePages);
    assert.throws(verify, /unexpected exported fieldPermissions/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('native Apex readback checks exact raw bytes and equivalence to the reviewed LF source', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-native-apex-fixture-'));
  try {
    const environment = policy.environments[0];
    const manifest = packageXml(['Profile:Example']);
    const apex = packageXml(['ApexClass:Example']);
    const sourceRoot = path.join(cwd, policy.publication.sourceRoot);
    mkdirSync(path.join(sourceRoot, 'classes'), { recursive: true });
    for (const [name, bytes] of Object.entries(files)) writeFileSync(path.join(sourceRoot, name), bytes);
    writeFileSync(path.join(cwd, 'inventory.xml'), manifest);
    writeFileSync(path.join(cwd, 'apex.xml'), apex);
    writeFileSync(path.join(cwd, 'sfdx-project.json'), '{}');
    let raw = { ...files, 'classes/Example.cls': Buffer.from('class Example {}\r\n'),
      'profiles/Example.profile-meta.xml': Buffer.from('<Profile/>\r\n') };
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[0] === 'org') return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      if (args[0] === 'data') return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
      const directory = args[args.indexOf('--output-dir') + 1];
      for (const [name, bytes] of Object.entries(raw)) {
        if (name.startsWith('classes/') !== (directory === 'apex')) continue;
        const destination = path.join(project, directory, name);
        mkdirSync(path.dirname(destination), { recursive: true });
        writeFileSync(destination, bytes);
      }
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });
    const input = () => {
      const inv = inventoryFromFiles(raw);
      return { plan: { finalInventory: inventoryFromFiles(files), review: {
        components: [{ id: 'ApexClass:Example', files: Object.keys(files) }],
        inventoryManifests: { [inv.inventoryHash]: { path: 'inventory.xml', sha256: hash(manifest), apex: { path: 'apex.xml', sha256: hash(apex) } } },
      } }, expectedInventoryHash: inv.inventoryHash, expectedSourceTreeHash: null, nativeExport: true, verifyApexProjection: true };
    };
    const exact = input();
    const receipt = provider.verifyInventory(environment, exact);
    assert.equal(receipt.verificationMethod, 'metadata-api-reviewed-native-byte-inventory');
    assert.equal(receipt.apexProjectionVerified, true);
    assert.equal(receipt.sourceTreeHash, null);
    assert.equal(receipt.nativeSourceTreeHash, inventoryFromFiles(raw).sourceTreeHash);
    assert.throws(() => provider.verifyInventory(environment, { ...exact, nativeExport: false }), /must use LF/);
    raw = { ...raw, 'classes/Example.cls': Buffer.from('class Example { Integer unreviewed; }\r\n') };
    assert.throws(() => provider.verifyInventory(environment, exact), /differs from the exact reviewed inventory/);
    assert.throws(() => provider.verifyInventory(environment, input()), /Native Apex projection differs/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});


test('zero-test quick deploy requires native positive validation for the exact linked package', () => {
  const f = fixture({ level: 'RunSpecifiedTests' });
  try {
    const id = jobId(10), validationId = jobId(9), environment = policy.environments[0];
    const testPlan = f.plan.binding.testPlan, expectedComponents = f.plan.manifest;
    const deployment = f.makeReport(id, false, { zero: true });
    const check = quickValidation => assertReviewedJobReport(deployment, { environment, jobId: id, testPlan, expectedComponents, quickValidation });
    assert.throws(() => check(), /exact successful validation/);
    assert.throws(() => check({ id: validationId, report: f.makeReport(jobId(8), true) }), /all-or-none/);
    assert.throws(() => check({ id: validationId, report: f.makeReport(validationId, true, { zero: true }) }), /positive test execution/);
    assert.throws(() => check({ id: validationId, report: f.makeReport(validationId, true, { date: '2026-11-07T10:00:00Z' }) }), /predates/);
    const nativeValidation = f.makeReport(validationId, true);
    const proof = check({ id: validationId, report: nativeValidation });
    assert.equal(proof.tests, '0/0');
    assert.equal(proof.apexTestProof, true);
    assert.equal(proof.validationJobId, validationId);
    assert.equal(proof.validationReportSha256, hash(nativeValidation));
  } finally { f.cleanup(); }
});

test('mixed native readback allows only observed Salesforce source and invoice page serialization', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-native-lwc-fixture-'));
  const environment = policy.environments[0];
  const component = 'LightningComponentBundle:examplePanel';
  const pageComponent = 'FlexiPage:FCOS_DEVEE_Invoice_Launcher_Buyer';
  const page = 'flexipages/FCOS_DEVEE_Invoice_Launcher_Buyer.flexipage-meta.xml';
  const pageBody = '<FlexiPage><componentName>c:fcosTradeInvoiceActions</componentName><sobjectType>Invoice__c</sobjectType></FlexiPage>';
  const sourcePage = "<?xml version='1.0' encoding='UTF-8'?>\n" + pageBody;
  const nativePage = '<?xml version="1.0" encoding="UTF-8"?>\n' + pageBody.replace('c:fcosTradeInvoiceActions', 'fcosTradeInvoiceActions') + '\n';
  const triggerComponent = 'ApexTrigger:FcosTradeCurrencySideTrigger';
  const trigger = 'triggers/FcosTradeCurrencySideTrigger.trigger';
  const triggerDescriptor = trigger + '-meta.xml';
  const js = 'lwc/examplePanel/examplePanel.js';
  const html = 'lwc/examplePanel/examplePanel.html';
  const css = 'lwc/examplePanel/examplePanel.css';
  const source = {
    [page]: Buffer.from(sourcePage),
    [trigger]: Buffer.from('trigger FcosTradeCurrencySideTrigger on Trade_Currency_Side__c (before delete) {}\n'),
    [triggerDescriptor]: Buffer.from('<ApexTrigger><status>Active</status></ApexTrigger>\n'),
    [js]: Buffer.from('export default class ExamplePanel {}\n'),
    [html]: Buffer.from('<template><div>Example</div></template>\n'),
    [css]: Buffer.from('div { color: black; }\n'),
  };
  const stable = { 'profiles/Example.profile-meta.xml': Buffer.from('<Profile/>') };
  const native = { ...source, [page]: Buffer.from(nativePage), [trigger]: source[trigger].subarray(0, -1), [js]: source[js].subarray(0, -1),
    [html]: source[html].subarray(0, -1), [css]: source[css].subarray(0, -1) };
  const manifest = packageXml(['Profile:Example']);
  const supplemental = packageXml([component, triggerComponent, pageComponent]);
  const projectionPaths = Object.keys(source).sort();
  const expectedInventory = inventoryFromFiles(stable).files;
  const expectedInventoryHash = projectedNativeInventoryHash(expectedInventory, projectionPaths);
  const write = (root, files) => {
    for (const [name, bytes] of Object.entries(files)) {
      const file = path.join(root, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
  };
  try {
    write(path.join(cwd, policy.publication.sourceRoot), source);
    write(cwd, { 'inventory.xml': manifest, 'metadata.xml': supplemental, 'sfdx-project.json': '{}' });
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[0] === 'org') return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      if (args[0] === 'data') return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
      const directory = args[args.indexOf('--output-dir') + 1];
      write(path.join(project, directory), directory === 'metadata' ? native : stable);
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });
    const request = { plan: { invoiceAppPlacement: { devee: { app: 'FCB' } }, finalInventory: inventoryFromFiles(source), review: {
      components: [{ id: component, files: [js, html, css] }, { id: triggerComponent, files: [trigger, triggerDescriptor] }, { id: pageComponent, files: [page] }],
      inventoryManifests: { [expectedInventoryHash]: { path: 'inventory.xml', sha256: hash(manifest),
        metadata: { path: 'metadata.xml', sha256: hash(supplemental) } } },
    } }, expectedInventory, expectedInventoryHash, nativeExport: true, nativeBootstrap: true, projectedNativeInventory: true,
    projectionPaths };
    assert.deepEqual(provider.verifyInventory(environment, request).verifiedProjectionPaths, projectionPaths);
    for (const [name, invalid] of [[page, nativePage.replace('Invoice__c', 'Supplier_Invoice__c')],
      [page, nativePage.replace('UTF-8', 'UTF-16')], [page, nativePage.replace('fcosTradeInvoiceActions', 'unrelatedComponent')], [js, 'export default class OtherPanel {}'], [html, '<template><div>Other</div></template>'],
      [html, source[html].toString() + '\n'], [css, 'div { color: red; }'], [css, source[css].toString() + '\n'],
      [trigger, source[trigger].toString().replace('before delete', 'before insert')],
      [trigger, source[trigger].toString() + '\n'],
      [triggerDescriptor, '<ApexTrigger><status>Inactive</status></ApexTrigger>']]) {
      const before = native[name];
      native[name] = Buffer.from(invalid);
      assert.throws(() => provider.verifyInventory(environment, request), /Native metadata projection differs/);
      native[name] = before;
    }
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('native layouts may supply an empty Record action list while retaining reviewed layout behavior', () => {
  const layout = body => `<Layout xmlns="http://soap.sforce.com/2006/04/metadata">${body}</Layout>`;
  const section = '<layoutSections><label>Financial details</label></layoutSections>';
  const emptyRecord = '<platformActionList><actionListContext>Record</actionListContext></platformActionList>';
  const check = (native, source = layout(section)) => equivalentNativeSerialization(source, native, 'Layout',
    [['platformActionList', 'empty-record-action-list']]);
  assert.equal(check(layout(section + emptyRecord)), true);
  assert.equal(check(layout(section + emptyRecord.replace('Record', 'Global'))), false);
  assert.equal(check(layout(section + emptyRecord + emptyRecord)), false);
  assert.equal(check(layout(section + emptyRecord.replace('</platformActionList>', '<platformActionListItems><actionName>Delete</actionName></platformActionListItems></platformActionList>'))), false);
  assert.equal(check(layout(section.replace('Financial details', 'Changed') + emptyRecord)), false);
  assert.equal(check(layout(section), layout(section + emptyRecord)), false);
});

test('approved hosted continuation keeps the same durable checkpoints and submissions with fewer provider reads', async () => {
  for (const bootstrap of [false, true]) {
    const legacy = fixture({ bootstrap, inventoryBaseline: true });
    const hosted = fixture({ bootstrap, inventoryBaseline: true });
    try {
      await assert.rejects(hosted.run('approved-continuation'), /unexpired exact/);
      assert.equal(hosted.calls.length, 0);
      const checkpoint = hosted.externalJournal.checkpoint;
      const submitted = [];
      hosted.externalJournal.checkpoint = async event => {
        await checkpoint(event);
        if (event.stage === 'production' && event.operation !== 'validation' && event.record.status === 'submitting') {
          assert.ok(hosted.checkpoints.some(saved => saved.stage === 'production' && saved.operation === 'preparation'));
          submitted.push(event.operation);
        }
      };
      assert.equal((await legacy.run('prepare')).mode, 'prepared');
      assert.equal((await legacy.run('apply', { authorization: legacy.authorization })).mode, 'applied');
      assert.equal((await hosted.run('approved-continuation', { authorization: hosted.authorization })).mode, 'applied');
      assert.ok(submitted.includes('deployment'));
      assert.equal(submitted.includes('bootstrap'), bootstrap);
      const effects = calls => calls.filter(([op, action]) =>
        ['validate', 'deploy', 'bootstrap', 'permission-write'].includes(op) || op === 'mirror' && action === 'publish');
      const count = (calls, kind) => calls.filter(([op, action]) => kind === 'mirror-check' ? op === 'mirror' && action === 'check' : op === kind).length;
      assert.deepEqual(effects(hosted.calls), effects(legacy.calls));
      assert.equal(count(legacy.calls, 'mirror-check') - count(hosted.calls, 'mirror-check'), bootstrap ? 2 : 1);
      assert.ok(count(hosted.calls, 'inventory') < count(legacy.calls, 'inventory'));
      assert.ok(count(hosted.calls, 'report') < count(legacy.calls, 'report'));
      assert.deepEqual(hosted.checkpoints.find(e => e.operation === 'preparation'), legacy.checkpoints.find(e => e.operation === 'preparation'));
      console.log(JSON.stringify({ bootstrap, legacy: legacy.calls.length, hosted: hosted.calls.length,
        inventory: [count(legacy.calls, 'inventory'), count(hosted.calls, 'inventory')],
        reports: [count(legacy.calls, 'report'), count(hosted.calls, 'report')] }));
    } finally { hosted.cleanup(); legacy.cleanup(); }
  }
});

test('approved continuation cannot bootstrap Production if durable preparation fails', async () => {
  const f = fixture({ bootstrap: true, inventoryBaseline: true });
  try {
    const checkpoint = f.externalJournal.checkpoint;
    f.externalJournal.checkpoint = event => {
      if (event.stage === 'production' && event.operation === 'preparation') throw Error('test preparation write refused');
      return checkpoint(event);
    };
    await assert.rejects(f.run('approved-continuation', { authorization: f.authorization }), /preparation write refused/);
    assert.ok(f.calls.some(([op, stage]) => op === 'deploy' && stage === 'qat'));
    assert.ok(!f.calls.some(([op, stage]) => stage === 'production' && ['bootstrap', 'validate', 'deploy', 'permission-write'].includes(op)));
  } finally { f.cleanup(); }
});

test('schema-free Lightning and Apex can verify a projected final inventory without a bootstrap', () => {
  const stylesheet = 'lwc/tradingEditor/tradingEditor.css';
  const bundle = 'lwc/tradingEditor/tradingEditor.js';
  const descriptor = 'lwc/tradingEditor/tradingEditor.js-meta.xml';
  const unrelated = 'objects/Invoice__c/fields/Amount__c.field-meta.xml';
  const before = { ...files, [bundle]: Buffer.from('export const amount = 1;\n'),
    [descriptor]: Buffer.from('<LightningComponentBundle/>\n'), [unrelated]: Buffer.from('<CustomField/>\n') };
  const after = { ...before, [bundle]: Buffer.from('export const amount = 2;\n'), [stylesheet]: Buffer.from(':host { display: block; }\n') };
  const baselineInventory = inventoryFromFiles(before);
  const finalInventory = inventoryFromFiles(after);
  const components = [
    { id: 'LightningComponentBundle:tradingEditor', files: [bundle, descriptor, stylesheet], dependsOn: ['ApexClass:Example'] },
    { id: 'ApexClass:Example', files: Object.keys(files), dependsOn: [] },
  ];
  const manifestBytes = packageXml(components.map(row => row.id));
  const rawBaseline = { files: baselineInventory.files, inventoryHash: baselineInventory.inventoryHash };
  const pinned = { [unrelated]: { ...rawBaseline.files[unrelated] } };
  const paths = components.flatMap(row => row.files).sort();
  const final = { projected: true, files: pinned, inventoryHash: projectedNativeInventoryHash(pinned, paths) };
  const retrieval = { path: 'manifest/stable.xml', sha256: hash('stable'), metadata: { path: 'manifest/changed.xml', sha256: hash(manifestBytes) } };
  const review = { schemaVersion: 1, releaseMode: REVIEWED_SALESFORCE_MODE, baselineMode: INVENTORY_BASELINE_MODE,
    sourceTreeHash: finalInventory.sourceTreeHash, manifestSha256: hash(manifestBytes), baselineCommit: 'a'.repeat(40),
    baselineSourceTreeHash: baselineInventory.sourceTreeHash, baselineInventoryHash: baselineInventory.inventoryHash,
    components, dependencyReview: { complete: true, reviewer: 'reviewer', evidence: 'reviewed dependency fixture' },
    testPlan: { level: 'RunSpecifiedTests', tests: ['ExampleTest'], minimumTests: 1 },
    nativeProjection: 'schema-free-apex-lightning',
    nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) => [key, { orgId, baseline: rawBaseline, final, presentComponents: components.map(row => row.id),
      bundleFileAdditions: [stylesheet] }])),
    inventoryManifests: { [rawBaseline.inventoryHash]: retrieval, [final.inventoryHash]: retrieval },
  };
  const create = descriptor => createReviewedSalesforcePlan({ review: descriptor, baselineInventory, finalInventory, manifestBytes, policy });
  const plan = create(review);
  assert.deepEqual(plan.changedFiles, [stylesheet, bundle]);
  assert.deepEqual(plan.nativeInventories.devee.baseline.missingBundleFiles, [stylesheet]);
  assert.deepEqual(plan.nativeInventories.devee.baseline.absentComponents, []);
  assert.equal(plan.nativeInventories.devee.final.missingBundleFiles, undefined);
  const undeclared = structuredClone(review);
  delete undeclared.nativeInventories.devee.bundleFileAdditions;
  assert.throws(() => create(undeclared), /exact owned paths/u);
  for (const invalid of [[bundle], [stylesheet, stylesheet], [unrelated], null]) {
    const incorrect = structuredClone(review);
    incorrect.nativeInventories.qat.bundleFileAdditions = invalid;
    assert.throws(() => create(incorrect), /exact new files/u);
  }
  const unexpectedlyPresent = structuredClone(review);
  unexpectedlyPresent.nativeInventories.devee.baseline.files[stylesheet] = finalInventory.files[stylesheet];
  assert.throws(() => create(unexpectedlyPresent), /exact owned paths/u);
  assert.equal(plan.binding.bootstrapSha256, null);
  assert.equal(plan.nativeInventories.devee.bootstrap, undefined);
  assert.deepEqual(plan.nativeInventories.devee.final.projectionPaths, paths);
  assert.deepEqual(plan.nativeInventories.devee.baseline.projectionPaths, []);
  const altered = structuredClone(review);
  altered.nativeInventories.devee.final = structuredClone(final);
  altered.nativeInventories.devee.final.files[unrelated].sha256 = hash('changed outside the reviewed package');
  const newHash = projectedNativeInventoryHash(altered.nativeInventories.devee.final.files, paths);
  altered.nativeInventories.devee.final.inventoryHash = newHash;
  altered.inventoryManifests[newHash] = retrieval;
  assert.throws(() => create(altered), /outside the reviewed transition/u);
  assert.throws(() => create({ ...review, nativeProjection: 'any-metadata' }), /explicit Lightning package/u);
  assert.throws(() => create({ ...review, nativeProjection: 'schema-free-permission-set' }), /permission-set-only package/u);
  const fakeBootstrap = structuredClone(review);
  fakeBootstrap.nativeInventories.devee.bootstrap = rawBaseline;
  assert.throws(() => create(fakeBootstrap), /matching post-write checkpoint modes/u);
});

test('native Lightning retrieval requires the new file to be absent before promotion and exact after', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-native-bundle-fixture-'));
  try {
    const environment = policy.environments[0];
    const id = 'LightningComponentBundle:example';
    const script = 'lwc/example/example.js';
    const style = 'lwc/example/example.css';
    const profile = 'profiles/Example.profile-meta.xml';
    const before = { [script]: Buffer.from('export default class Example {}'), [profile]: Buffer.from('<Profile/>') };
    const after = { ...before, [style]: Buffer.from(':host { display: block; }') };
    const baseline = inventoryFromFiles(before);
    const finalInventory = inventoryFromFiles(after);
    const paths = [style, script];
    const pinned = { [profile]: baseline.files[profile] };
    const projectedHash = projectedNativeInventoryHash(pinned, paths);
    const stableBytes = packageXml(['Profile:Example']);
    const supplementalBytes = packageXml([id]);
    writeFileSync(path.join(cwd, 'inventory.xml'), stableBytes);
    writeFileSync(path.join(cwd, 'metadata.xml'), supplementalBytes);
    writeFileSync(path.join(cwd, 'sfdx-project.json'), '{}');
    for (const [name, bytes] of Object.entries(after)) {
      const target = path.join(cwd, policy.publication.sourceRoot, name);
      mkdirSync(path.dirname(target), { recursive: true });
      writeFileSync(target, bytes);
    }
    const manifest = { path: 'inventory.xml', sha256: hash(stableBytes),
      metadata: { path: 'metadata.xml', sha256: hash(supplementalBytes) } };
    let observed = before;
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[0] === 'org') return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      if (args[0] === 'data') return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
      const directory = args[args.indexOf('--output-dir') + 1];
      for (const [name, bytes] of Object.entries(observed)) {
        if (name.startsWith('lwc/') !== (directory === 'metadata')) continue;
        const destination = path.join(project, directory, name);
        mkdirSync(path.dirname(destination), { recursive: true });
        writeFileSync(destination, bytes);
      }
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });
    const request = { plan: { finalInventory, review: { components: [{ id, files: paths }],
      inventoryManifests: { [baseline.inventoryHash]: manifest, [projectedHash]: manifest } } },
    nativeExport: true, nativeBootstrap: true };
    const verifyBaseline = () => provider.verifyInventory(environment, { ...request, expectedInventory: baseline.files,
      expectedInventoryHash: baseline.inventoryHash, expectedMissingBundleFiles: [style] });
    const verifyFinal = () => provider.verifyInventory(environment, { ...request, expectedInventory: pinned,
      expectedInventoryHash: projectedHash, projectedNativeInventory: true, projectionPaths: paths });
    assert.equal(verifyBaseline().inventoryHash, baseline.inventoryHash);
    assert.throws(verifyFinal, /unexpected path set/);
    observed = after;
    assert.throws(verifyBaseline, /unexpected path set/);
    assert.equal(verifyFinal().inventoryHash, projectedHash);
    observed = { ...after, [style]: Buffer.from(':host { display: none; }') };
    assert.throws(verifyFinal, /differs from the exact reviewed source/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('permission-only native projection preserves the raw baseline and unrelated file pins', () => {
  const id = 'PermissionSet:Reviewed';
  const permission = 'permissionsets/Reviewed.permissionset-meta.xml';
  const unrelated = 'classes/Example.cls';
  const baselineInventory = inventoryFromFiles({ ...files, [permission]: Buffer.from('<PermissionSet/>\n') });
  const finalInventory = inventoryFromFiles({ ...files, [permission]: Buffer.from('<PermissionSet><label>Reviewed</label></PermissionSet>\n') });
  const manifestBytes = packageXml([id]);
  const raw = { files: baselineInventory.files, inventoryHash: baselineInventory.inventoryHash };
  const stableFiles = Object.fromEntries(Object.keys(files).map(name => [name, baselineInventory.files[name]]));
  const final = { projected: true, files: stableFiles, inventoryHash: projectedNativeInventoryHash(stableFiles, [permission]) };
  const retrieval = { path: 'manifest/stable.xml', sha256: hash('stable'), metadata: { path: 'manifest/permission.xml', sha256: hash(manifestBytes) } };
  const review = {
    schemaVersion: 1, releaseMode: REVIEWED_SALESFORCE_MODE, baselineMode: INVENTORY_BASELINE_MODE,
    sourceTreeHash: finalInventory.sourceTreeHash, manifestSha256: hash(manifestBytes), baselineCommit: 'a'.repeat(40),
    baselineSourceTreeHash: baselineInventory.sourceTreeHash, baselineInventoryHash: baselineInventory.inventoryHash,
    components: [{ id, files: [permission], dependsOn: [] }],
    dependencyReview: { complete: true, reviewer: 'reviewer', evidence: 'reviewed permission fixture' },
    testPlan: { level: 'RunSpecifiedTests', tests: ['ExampleTest'], minimumTests: 1 },
    nativeProjection: 'schema-free-permission-set',
    nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) => [key, { orgId, baseline: raw, final }])),
    inventoryManifests: { [raw.inventoryHash]: retrieval, [final.inventoryHash]: retrieval },
  };
  const create = descriptor => createReviewedSalesforcePlan({ review: descriptor, baselineInventory, finalInventory, manifestBytes, policy });
  const plan = create(review);
  assert.deepEqual(plan.changedFiles, [permission]);
  assert.deepEqual(plan.binding.permissionSets, []);
  assert.equal(plan.binding.bootstrapSha256, null);
  assert.deepEqual(plan.nativeInventories.devee.baseline.files, baselineInventory.files);
  assert.deepEqual(plan.nativeInventories.devee.final.projectionPaths, [permission]);
  assert.throws(() => create({ ...review, permissionSets: ['Reviewed'] }), /permission assignments/u);
  assert.throws(() => create({ ...review, nativeInventories: undefined }), /permission-set native projection/u);
  const altered = structuredClone(review);
  altered.nativeInventories.devee.final = structuredClone(final);
  altered.nativeInventories.devee.final.files[unrelated].sha256 = hash('changed outside the permission set');
  const alteredHash = projectedNativeInventoryHash(altered.nativeInventories.devee.final.files, [permission]);
  altered.nativeInventories.devee.final.inventoryHash = alteredHash;
  altered.inventoryManifests[alteredHash] = retrieval;
  assert.throws(() => create(altered), /outside the reviewed transition/u);
});

test('existing-layout-only native projection preserves the raw baseline and unrelated file pins', () => {
  const id = 'Layout:STEM__c-STEM Layout';
  const layout = 'layouts/STEM__c-STEM Layout.layout-meta.xml';
  const unrelated = 'classes/Example.cls';
  const baselineInventory = inventoryFromFiles({ ...files, [layout]: Buffer.from('<Layout/>\n') });
  const finalInventory = inventoryFromFiles({ ...files, [layout]: Buffer.from('<Layout><layoutSections/></Layout>\n') });
  const manifestBytes = packageXml([id]);
  const raw = { files: baselineInventory.files, inventoryHash: baselineInventory.inventoryHash };
  const stableFiles = Object.fromEntries(Object.keys(files).map(name => [name, baselineInventory.files[name]]));
  const final = { projected: true, files: stableFiles, inventoryHash: projectedNativeInventoryHash(stableFiles, [layout]) };
  const retrieval = { path: 'manifest/stable.xml', sha256: hash('stable') };
  const review = {
    schemaVersion: 1, releaseMode: REVIEWED_SALESFORCE_MODE, baselineMode: INVENTORY_BASELINE_MODE,
    sourceTreeHash: finalInventory.sourceTreeHash, manifestSha256: hash(manifestBytes), baselineCommit: 'a'.repeat(40),
    baselineSourceTreeHash: baselineInventory.sourceTreeHash, baselineInventoryHash: baselineInventory.inventoryHash,
    components: [{ id, files: [layout], dependsOn: [] }],
    dependencyReview: { complete: true, reviewer: 'reviewer', evidence: 'reviewed layout fixture' },
    testPlan: { level: 'RunSpecifiedTests', tests: ['ExampleTest'], minimumTests: 1 },
    nativeProjection: 'schema-free-layout',
    nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) => [key, { orgId, baseline: raw, final }])),
    inventoryManifests: { [raw.inventoryHash]: retrieval, [final.inventoryHash]: retrieval },
  };
  const create = descriptor => createReviewedSalesforcePlan({ review: descriptor, baselineInventory, finalInventory, manifestBytes, policy });
  const plan = create(review);
  assert.deepEqual(plan.changedFiles, [layout]);
  assert.deepEqual(plan.binding.permissionSets, []);
  assert.equal(plan.binding.bootstrapSha256, null);
  assert.deepEqual(plan.nativeInventories.devee.baseline.files, baselineInventory.files);
  assert.deepEqual(plan.nativeInventories.devee.final.projectionPaths, [layout]);
  const splitRetrieval = structuredClone(review);
  splitRetrieval.inventoryManifests[raw.inventoryHash].metadata = { path: 'manifest/layout.xml', sha256: hash(manifestBytes) };
  assert.throws(() => create(splitRetrieval), /exact retrieval manifest/u);
  assert.throws(() => create({ ...review, nativeProjection: 'schema-free-permission-set' }), /permission-set-only package/u);
  assert.throws(() => create({ ...review, nativeInventories: undefined }), /only existing owned layouts/u);
  const withoutLayout = inventoryFromFiles(files);
  assert.throws(() => createReviewedSalesforcePlan({
    review: { ...review, baselineSourceTreeHash: withoutLayout.sourceTreeHash, baselineInventoryHash: withoutLayout.inventoryHash },
    baselineInventory: withoutLayout, finalInventory, manifestBytes, policy,
  }), /only existing owned layouts/u);
  const altered = structuredClone(review);
  altered.nativeInventories.devee.final = structuredClone(final);
  altered.nativeInventories.devee.final.files[unrelated].sha256 = hash('changed outside the layout');
  const alteredHash = projectedNativeInventoryHash(altered.nativeInventories.devee.final.files, [layout]);
  altered.nativeInventories.devee.final.inventoryHash = alteredHash;
  altered.inventoryManifests[alteredHash] = retrieval;
  assert.throws(() => create(altered), /outside the reviewed transition/u);
});

test('Historical STEM FlexiPage projection requires the exact existing component in each org', () => {
  const id = 'FlexiPage:STEM_Historical_RecordType';
  const page = 'flexipages/STEM_Historical_RecordType.flexipage-meta.xml';
  const bundle = 'LightningComponentBundle:fcosHistoricalStemDisputes';
  const bundleFiles = ['lwc/fcosHistoricalStemDisputes/fcosHistoricalStemDisputes.html',
    'lwc/fcosHistoricalStemDisputes/fcosHistoricalStemDisputes.js',
    'lwc/fcosHistoricalStemDisputes/fcosHistoricalStemDisputes.js-meta.xml'];
  const projectionPaths = [page, ...bundleFiles].sort();
  const baselineInventory = inventoryFromFiles(files);
  const finalInventory = inventoryFromFiles({ ...files, [page]: Buffer.from('<FlexiPage><label>Historical</label></FlexiPage>\n'),
    ...Object.fromEntries(bundleFiles.map(name => [name, Buffer.from(name)])) });
  const manifestBytes = packageXml([id, bundle]);
  const nativeBaseline = inventoryFromFiles({ ...files, [page]: Buffer.from('<FlexiPage/>\n') });
  const raw = { files: nativeBaseline.files, inventoryHash: nativeBaseline.inventoryHash };
  const final = { projected: true, files: baselineInventory.files,
    inventoryHash: projectedNativeInventoryHash(baselineInventory.files, projectionPaths) };
  const retrieval = { path: 'manifest/stable.xml', sha256: hash('stable'),
    metadata: { path: 'manifest/page.xml', sha256: hash(manifestBytes) } };
  const review = {
    schemaVersion: 1, releaseMode: REVIEWED_SALESFORCE_MODE, baselineMode: INVENTORY_BASELINE_MODE,
    sourceTreeHash: finalInventory.sourceTreeHash, manifestSha256: hash(manifestBytes), baselineCommit: 'a'.repeat(40),
    baselineSourceTreeHash: baselineInventory.sourceTreeHash, baselineInventoryHash: baselineInventory.inventoryHash,
    components: [{ id, files: [page], dependsOn: [bundle] },
      { id: bundle, files: bundleFiles, dependsOn: [] }],
    dependencyReview: { complete: true, reviewer: 'reviewer', evidence: 'reviewed historical page fixture' },
    testPlan: { level: 'RunSpecifiedTests', tests: ['ExampleTest'], minimumTests: 1 },
    nativeProjection: 'schema-free-historical-stem-flexipage',
    nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) => [key,
      { orgId, presentComponents: [id], baseline: raw, final }])),
    inventoryManifests: { [raw.inventoryHash]: retrieval, [final.inventoryHash]: retrieval },
  };
  const create = descriptor => createReviewedSalesforcePlan({ review: descriptor, baselineInventory, finalInventory, manifestBytes, policy });
  const plan = create(review);
  assert.deepEqual(plan.nativeInventories.devee.baseline.absentComponents, [bundle]);
  assert.deepEqual(plan.nativeInventories.production.final.projectionPaths, projectionPaths);
  for (const key of ['devee', 'qat', 'production']) {
    const missing = structuredClone(review);
    delete missing.nativeInventories[key].presentComponents;
    assert.throws(() => create(missing), /exact page and display-only bundle pair/u);
    const wrongOrg = structuredClone(review);
    wrongOrg.nativeInventories[key].orgId = 'wrong';
    assert.throws(() => create(wrongOrg), /wrong pinned org/u);
  }
  const wrongPage = structuredClone(review);
  wrongPage.components[0].id = 'FlexiPage:Other';
  assert.throws(() => create(wrongPage), /coverage is incomplete/u);
  const wrongDependency = structuredClone(review);
  wrongDependency.components[0].dependsOn = [];
  assert.throws(() => create(wrongDependency), /exact page and display-only bundle pair/u);
  const bundleDependency = structuredClone(review);
  bundleDependency.components[1].dependsOn = [id];
  assert.throws(() => create(bundleDependency), /exact page and display-only bundle pair/u);
  const alreadyPresent = structuredClone(review);
  alreadyPresent.nativeInventories.devee.presentComponents.push(bundle);
  assert.throws(() => create(alreadyPresent), /exact page and display-only bundle pair/u);
  const permission = structuredClone(review);
  permission.permissionSets = ['Unreviewed'];
  assert.throws(() => create(permission), /explicitly scoped/u);
  const drift = structuredClone(review);
  drift.nativeInventories.devee.final.files[Object.keys(files)[0]].sha256 = hash('unrelated drift');
  const driftHash = projectedNativeInventoryHash(drift.nativeInventories.devee.final.files, projectionPaths);
  drift.nativeInventories.devee.final.inventoryHash = driftHash;
  drift.inventoryManifests[driftHash] = retrieval;
  assert.throws(() => create(drift), /outside the reviewed transition/u);
});

test('Historical STEM Buyer Brokers projection preserves Disputes and admits only the new pair', () => {
  const id = 'FlexiPage:STEM_Historical_RecordType';
  const page = 'flexipages/STEM_Historical_RecordType.flexipage-meta.xml';
  const bundle = 'LightningComponentBundle:fcosHistoricalStemBuyerBrokers';
  const bundleFiles = ['lwc/fcosHistoricalStemBuyerBrokers/fcosHistoricalStemBuyerBrokers.html',
    'lwc/fcosHistoricalStemBuyerBrokers/fcosHistoricalStemBuyerBrokers.js',
    'lwc/fcosHistoricalStemBuyerBrokers/fcosHistoricalStemBuyerBrokers.js-meta.xml'];
  const projectionPaths = [page, ...bundleFiles].sort();
  const disputesFiles = ['html', 'js', 'js-meta.xml'].map(extension => `lwc/fcosHistoricalStemDisputes/fcosHistoricalStemDisputes.${extension}`);
  const stableFiles = { ...files, ...Object.fromEntries(disputesFiles.map(name => [name, Buffer.from(name)])) };
  const priorPage = Buffer.from('<FlexiPage><label>Historical before Buyer Brokers</label></FlexiPage>\n');
  const baselineInventory = inventoryFromFiles({ ...stableFiles, [page]: priorPage });
  const finalInventory = inventoryFromFiles({ ...stableFiles, [page]: Buffer.from('<FlexiPage><label>Historical</label></FlexiPage>\n'),
    ...Object.fromEntries(bundleFiles.map(name => [name, Buffer.from(name)])) });
  const manifestBytes = packageXml([id, bundle]);
  const nativeBaseline = inventoryFromFiles({ ...stableFiles, [page]: Buffer.from('<FlexiPage/>\n') });
  const raw = { files: nativeBaseline.files, inventoryHash: nativeBaseline.inventoryHash };
  const stablePins = inventoryFromFiles(stableFiles).files;
  const final = { projected: true, files: stablePins,
    inventoryHash: projectedNativeInventoryHash(stablePins, projectionPaths) };
  const retrieval = { path: 'manifest/stable.xml', sha256: hash('stable'),
    metadata: { path: 'manifest/page.xml', sha256: hash(manifestBytes) } };
  const review = {
    schemaVersion: 1, releaseMode: REVIEWED_SALESFORCE_MODE, baselineMode: INVENTORY_BASELINE_MODE,
    sourceTreeHash: finalInventory.sourceTreeHash, manifestSha256: hash(manifestBytes), baselineCommit: 'a'.repeat(40),
    baselineSourceTreeHash: baselineInventory.sourceTreeHash, baselineInventoryHash: baselineInventory.inventoryHash,
    components: [{ id, files: [page], dependsOn: [bundle] },
      { id: bundle, files: bundleFiles, dependsOn: [] }],
    dependencyReview: { complete: true, reviewer: 'reviewer', evidence: 'reviewed historical page fixture' },
    testPlan: { level: 'RunSpecifiedTests', tests: ['ExampleTest'], minimumTests: 1 },
    nativeProjection: 'schema-free-historical-stem-buyer-brokers',
    nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) => [key,
      { orgId, presentComponents: [id], baseline: raw, final }])),
    inventoryManifests: { [raw.inventoryHash]: retrieval, [final.inventoryHash]: retrieval },
  };
  const create = descriptor => createReviewedSalesforcePlan({ review: descriptor, baselineInventory, finalInventory, manifestBytes, policy });
  const plan = create(review);
  assert.deepEqual(plan.nativeInventories.devee.baseline.absentComponents, [bundle]);
  assert.deepEqual(plan.nativeInventories.production.final.projectionPaths, projectionPaths);
  for (const key of ['devee', 'qat', 'production']) {
    const missing = structuredClone(review);
    delete missing.nativeInventories[key].presentComponents;
    assert.throws(() => create(missing), /exact page and new bundle pair/u);
    const wrongOrg = structuredClone(review);
    wrongOrg.nativeInventories[key].orgId = 'wrong';
    assert.throws(() => create(wrongOrg), /wrong pinned org/u);
  }
  const wrongPage = structuredClone(review);
  wrongPage.components[0].id = 'FlexiPage:Other';
  assert.throws(() => create(wrongPage), /coverage is incomplete/u);
  const wrongDependency = structuredClone(review);
  wrongDependency.components[0].dependsOn = [];
  assert.throws(() => create(wrongDependency), /exact page and new bundle pair/u);
  const bundleDependency = structuredClone(review);
  bundleDependency.components[1].dependsOn = [id];
  assert.throws(() => create(bundleDependency), /exact page and new bundle pair/u);
  const alreadyPresent = structuredClone(review);
  alreadyPresent.nativeInventories.devee.presentComponents.push(bundle);
  assert.throws(() => create(alreadyPresent), /exact page and new bundle pair/u);
  const permission = structuredClone(review);
  permission.permissionSets = ['Unreviewed'];
  assert.throws(() => create(permission), /explicitly scoped/u);
  const missingDisputes = inventoryFromFiles(files);
  assert.throws(() => createReviewedSalesforcePlan({
    review: { ...review, baselineSourceTreeHash: missingDisputes.sourceTreeHash, baselineInventoryHash: missingDisputes.inventoryHash },
    baselineInventory: missingDisputes, finalInventory, manifestBytes, policy,
  }), /missing manifest coverage/u);
  assert.throws(() => create({ ...review, destructiveChanges: ['anything'] }), /Destructive metadata/u);
  const pageNotOwned = inventoryFromFiles(stableFiles);
  assert.throws(() => createReviewedSalesforcePlan({
    review: { ...review, baselineSourceTreeHash: pageNotOwned.sourceTreeHash, baselineInventoryHash: pageNotOwned.inventoryHash },
    baselineInventory: pageNotOwned, finalInventory, manifestBytes, policy,
  }), /exact page and new bundle pair/u);
  const wrongBaseline = structuredClone(review);
  wrongBaseline.baselineSourceTreeHash = '0'.repeat(64);
  assert.throws(() => create(wrongBaseline), /baseline Git tree/u);
  const alteredDisputes = inventoryFromFiles({ ...stableFiles, [disputesFiles[0]]: Buffer.from('modified'), [page]: Buffer.from('<FlexiPage><label>Historical</label></FlexiPage>\n'),
    ...Object.fromEntries(bundleFiles.map(name => [name, Buffer.from(name)])) });
  assert.throws(() => createReviewedSalesforcePlan({ review: { ...review, sourceTreeHash: alteredDisputes.sourceTreeHash }, baselineInventory, finalInventory: alteredDisputes, manifestBytes, policy }), /missing manifest coverage/u);
  const drift = structuredClone(review);
  drift.nativeInventories.devee.final.files[Object.keys(files)[0]].sha256 = hash('unrelated drift');
  const driftHash = projectedNativeInventoryHash(drift.nativeInventories.devee.final.files, projectionPaths);
  drift.nativeInventories.devee.final.inventoryHash = driftHash;
  drift.inventoryManifests[driftHash] = retrieval;
  assert.throws(() => create(drift), /outside the reviewed transition/u);
});

test('Historical STEM native readback rejects a Disputes list action bar change', () => {
  const cwd = mkdtempSync(path.join(tmpdir(), 'fcos-native-stem-flexipage-'));
  const environment = policy.environments[0];
  const id = 'FlexiPage:STEM_Historical_RecordType';
  const page = 'flexipages/STEM_Historical_RecordType.flexipage-meta.xml';
  const definition = '<FlexiPage><flexiPageRegions><itemInstances><componentInstance>'
    + '<componentInstanceProperties><name>showActionBar</name><value>false</value></componentInstanceProperties>'
    + '<componentName>lst:dynamicRelatedList</componentName></componentInstance></itemInstances></flexiPageRegions></FlexiPage>';
  const source = { [page]: Buffer.from(definition + '\n') };
  const stable = { 'profiles/Example.profile-meta.xml': Buffer.from('<Profile/>') };
  const stableManifest = packageXml(['Profile:Example']);
  const metadataManifest = packageXml([id]);
  const expectedInventory = inventoryFromFiles(stable).files;
  const expectedInventoryHash = projectedNativeInventoryHash(expectedInventory, [page]);
  let nativePage = Buffer.from(definition);
  const write = (directory, files) => {
    for (const [name, bytes] of Object.entries(files)) {
      const file = path.join(directory, name);
      mkdirSync(path.dirname(file), { recursive: true });
      writeFileSync(file, bytes);
    }
  };
  try {
    write(path.join(cwd, policy.publication.sourceRoot), source);
    write(cwd, { 'inventory.xml': stableManifest, 'metadata.xml': metadataManifest, 'sfdx-project.json': '{}' });
    const provider = cliSalesforceProvider({ cwd, run(_program, args, project) {
      if (args[0] === 'org') return { id: environment.orgId, username: environment.username, connectedStatus: 'Connected' };
      if (args[0] === 'data') return { records: [{ Id: environment.orgId, IsSandbox: environment.isSandbox }] };
      const output = args[args.indexOf('--output-dir') + 1];
      write(path.join(project, output), output === 'metadata' ? { [page]: nativePage } : stable);
      return { id: '09SHF000002gTFl2AM', status: 'Succeeded', done: true, success: true };
    } });
    const request = {
      plan: { finalInventory: inventoryFromFiles(source), review: {
        nativeProjection: 'schema-free-historical-stem-flexipage',
        components: [{ id, files: [page] }],
        inventoryManifests: { [expectedInventoryHash]: {
          path: 'inventory.xml', sha256: hash(stableManifest),
          metadata: { path: 'metadata.xml', sha256: hash(metadataManifest) },
        } },
      } },
      expectedInventory, expectedInventoryHash, nativeExport: true, nativeBootstrap: true,
      projectedNativeInventory: true, projectionPaths: [page],
    };
    assert.deepEqual(provider.verifyInventory(environment, request).verifiedProjectionPaths, [page]);
    nativePage = Buffer.from(definition.replace('<value>false</value>', '<value>true</value>'));
    assert.throws(() => provider.verifyInventory(environment, request), /Native metadata projection differs/);
  } finally { rmSync(cwd, { recursive: true, force: true }); }
});

test('only the exact extended Editors desktop review may project the currency side trigger', () => {
  const triggerName = 'FcosTradeCurrencySideTrigger';
  const rehearsalName = 'FcosDeveeEditorFixtureRehearsalTest';
  const create = ({ desktop = true, trigger = triggerName, omitClass = false } = {}) => {
    const classes = ['FcosCompanyFxRateService', 'FcosCompanyFxRateServiceTest', rehearsalName, 'FcosTradeCurrencyController',
      'FcosTradeCurrencyGuard', 'FcosTradeCurrencyParentGuard', 'FcosTradeCurrencyService'];
    const bundles = ['fcbEditOfferLineItemModal', 'fcbEditSupplierBidModal', 'fcbPromotedOfferLineItemExtraCosts',
      'fcbSupplierBidExtraCosts', 'fcosTradeCurrencyEditor'];
    const component = (type, name, files) => ({ id: type + ':' + name, files, dependsOn: [] });
    const components = [
      ...classes.filter(name => !omitClass || name !== rehearsalName)
        .map(name => component('ApexClass', name, [`classes/${name}.cls`, `classes/${name}.cls-meta.xml`])),
      component('ApexTrigger', trigger, [`triggers/${trigger}.trigger`, `triggers/${trigger}.trigger-meta.xml`]),
      ...bundles.map(name => component('LightningComponentBundle', name, [`lwc/${name}/${name}.js`, `lwc/${name}/${name}.js-meta.xml`])),
    ];
    const projectionPaths = components.flatMap(row => row.files).sort();
    const stable = 'objects/Invoice__c/fields/Amount__c.field-meta.xml';
    const before = Object.fromEntries([[stable, Buffer.from('<CustomField/>\n')],
      ...projectionPaths.filter(name => !name.includes(rehearsalName)).map(name => [name, Buffer.from('reviewed baseline ' + name)])]);
    const after = { ...before, [`triggers/${trigger}.trigger`]: Buffer.from('reviewed trigger source') };
    for (const name of projectionPaths.filter(path => path.includes(rehearsalName))) after[name] = Buffer.from('new reviewed ' + name);
    const baselineInventory = inventoryFromFiles(before);
    const finalInventory = inventoryFromFiles(after);
    const manifestBytes = packageXml(components.map(row => row.id));
    const baseline = { files: baselineInventory.files, inventoryHash: baselineInventory.inventoryHash };
    const pins = { [stable]: baseline.files[stable] };
    const final = { projected: true, files: pins, inventoryHash: projectedNativeInventoryHash(pins, projectionPaths) };
    const retrieval = { path: 'manifest/stable.xml', sha256: hash('stable'),
      metadata: { path: 'manifest/extended.xml', sha256: hash(manifestBytes) } };
    const review = { schemaVersion: 1, releaseMode: REVIEWED_SALESFORCE_MODE, baselineMode: INVENTORY_BASELINE_MODE,
      sourceTreeHash: finalInventory.sourceTreeHash, manifestSha256: hash(manifestBytes), baselineCommit: 'a'.repeat(40),
      baselineSourceTreeHash: baselineInventory.sourceTreeHash, baselineInventoryHash: baselineInventory.inventoryHash,
      components, dependencyReview: { complete: true, reviewer: 'reviewer', evidence: 'isolated Editors fixture review' },
      testPlan: { level: 'RunLocalTests', tests: [], minimumTests: 1 },
      ...(desktop ? { nativeDeveeDesktop: { caseSetDigest: editorDesktopCaseSetDigest } } : {}),
      nativeProjection: 'schema-free-apex-lightning',
      nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) => [key, { orgId, baseline, final }])),
      inventoryManifests: { [baseline.inventoryHash]: { ...retrieval, metadata: { path: 'manifest/present.xml',
        sha256: hash(packageXml(components.map(row => row.id).filter(id => id !== 'ApexClass:' + rehearsalName))) } },
      [final.inventoryHash]: retrieval },
    };
    return createReviewedSalesforcePlan({ review, baselineInventory, finalInventory, manifestBytes, policy });
  };
  const plan = create();
  assert.ok(plan.nativeInventories.devee.final.projectionPaths.includes(`triggers/${triggerName}.trigger`));
  assert.ok(plan.nativeInventories.devee.final.projectionPaths.includes(`triggers/${triggerName}.trigger-meta.xml`));
  assert.deepEqual(plan.nativeInventories.devee.baseline.absentComponents, ['ApexClass:' + rehearsalName]);
  assert.throws(() => create({ desktop: false }), /explicit Lightning package/u);
  assert.throws(() => create({ trigger: 'UnrelatedTrigger' }), /explicit Lightning package/u);
  assert.throws(() => create({ omitClass: true }), /DEVEE_DESKTOP_REVIEW_SCOPE_INVALID/u);
});

test('approved continuation rechecks the mirror after schema-free Production validation and preserves the job on drift', async () => {
  const f = fixture({ inventoryBaseline: true });
  try {
    const verifyMirror = f.provider.mirror;
    let drift = true;
    f.provider.mirror = async (...args) => {
      if (drift && f.calls.some(([op, stage]) => op === 'validate' && stage === 'production')) {
        throw Error('fixture mirror changed after validation');
      }
      return verifyMirror(...args);
    };
    await assert.rejects(f.run('approved-continuation', { authorization: f.authorization }), /mirror changed after validation/);
    const preparation = f.journal.state.stages.production.preparation;
    assert.equal(preparation.status, 'ready');
    assert.ok(!f.calls.some(([op, stage]) => op === 'deploy' && stage === 'production'));
    f.reopen();
    f.calls.length = 0;
    drift = false;
    assert.equal((await f.run('apply', { authorization: f.authorization })).mode, 'applied');
    assert.ok(f.calls.some(([op, stage, id]) => op === 'deploy' && stage === 'production' && id === preparation.validationJobId));
    assert.ok(!f.calls.some(([op]) => ['bootstrap', 'validate', 'permission-write'].includes(op)));
    assert.equal(f.checkpoints.filter(row => row.operation === 'preparation').length, 1);
  } finally { f.cleanup(); }
});


test('Trading FX accepts only the exact deny-only QAT profile export at the final checkpoint', () => {
  const profile = 'profiles/Sales Support.profile-meta.xml';
  const fields = ['Payable', 'Receivable'].map(side => `objects/STEM__c/fields/${side}_FX_Adjustment_USD__c.field-meta.xml`);
  const pinned = {
    [profile]: { sha256: 'ccb5e5df9eeabec2b76ea7627b92339199187aaf59ce5ed0c427fa10a7872ef3', size: 107617 },
    'classes/Unchanged.cls': { sha256: 'a'.repeat(64), size: 30 },
  };
  const observed = {
    ...pinned,
    ...Object.fromEntries(fields.map(path => [path, { sha256: 'b'.repeat(64), size: 110 }])),
    [profile]: { sha256: '0e48b7b8dcfe4b62755644f281da79809f4e29228d2612c9a99c65444245c1a0', size: 107974 },
  };
  const context = { environmentKey: 'qat', fingerprint: 'b44d06ef8630a194dbbf68005486fd2bf9263edec8d4d209843a65f4ca8b68b5' };
  const matches = (actual = observed, baseline = pinned, projection = fields, scope = context) =>
    matchesProjectedNativeInventory(actual, baseline, projection, scope);
  assert.equal(matches(), true);
  assert.equal(matches({ ...observed, [profile]: pinned[profile] }), true);
  assert.equal(matches(observed, pinned, fields, { ...context, environmentKey: 'production' }), false);
  assert.equal(matches(observed, pinned, fields, { ...context, fingerprint: 'c'.repeat(64) }), false);
  const { [fields[1]]: _absent, ...bootstrap } = observed;
  assert.equal(matches(bootstrap, pinned, fields.slice(0, 1)), false);
  assert.equal(matches({ ...observed, [profile]: { ...observed[profile], sha256: 'd'.repeat(64) } }), false);
  assert.equal(matches({ ...observed, [profile]: { ...observed[profile], size: 107975 } }), false);
  assert.equal(matches({ ...observed, 'classes/Unchanged.cls': observed[fields[0]] }), false);
  assert.equal(matches(observed, { ...pinned, [profile]: { ...pinned[profile], size: 107618 } }), false);
});

test('Trading FX Production recovery accepts only the pinned currency projections and stops accepting readable profile exports after correction', () => {
  const profile = 'profiles/Sales Support.profile-meta.xml';
  const recordType = 'objects/STEM__c/recordTypes/Originated.recordType-meta.xml';
  const pinned = {
    [profile]: { sha256: '6721634e64a272df62c18f19f6adc8ee268c728213fcbfb150ed81ab46c82825', size: 104168 },
    [recordType]: { sha256: '72f63a3504a9f22f2ce2071259f3c05f77a270fb73bdffebedcce81baf8f1efb', size: 7346 },
    'classes/Unchanged.cls': { sha256: 'a'.repeat(64), size: 30 },
  };
  const observed = {
    ...pinned,
    [profile]: { sha256: '52635af25b7503a8d46820008650f6ed305ed4504f64be3c3e41012c76442dd7', size: 108267 },
    [recordType]: { sha256: '00da4924a578719e8f59326c11357f33d7e63aae6c33700b686dfd120ac929ab', size: 7652 },
  };
  const context = { environmentKey: 'production', fingerprint: 'c13101bbdc7796ec98e22b0b0848c25c03bbace805c33d4c139e7871645314c3' };
  const before = { ...context, profileRecovery: 'before-correction' };
  const after = { ...context, profileRecovery: 'after-correction' };
  assert.equal(matchesProjectedNativeInventory(observed, pinned, [], context), false);
  assert.equal(matchesProjectedNativeInventory(observed, pinned, [], before), true);
  assert.equal(matchesProjectedNativeInventory(observed, pinned, [], after), false);
  assert.equal(matchesProjectedNativeInventory({ ...observed, [profile]: pinned[profile] }, pinned, [], after), true);
  assert.equal(matchesProjectedNativeInventory({ ...observed, 'classes/Unchanged.cls': observed[profile] }, pinned, [], before), false);
  assert.equal(matchesProjectedNativeInventory(observed, pinned, [], { ...before, fingerprint: 'b'.repeat(64) }), false);
  assert.equal(matchesProjectedNativeInventory(observed, pinned, [], { ...before, environmentKey: 'qat' }), false);
});

test('Trading FX resumes exact Production preparation after correction supersedes the historical mirror', async () => {
  const f = fixture({ bootstrap: true, inventoryBaseline: true });
  try {
    const originalOwnership = f.ownership.assert;
    f.ownership.assert = async binding => {
      if (binding.stage === 'production' && binding.operation === 'deployment') throw Error('interrupted before deploy');
      return originalOwnership(binding);
    };
    await assert.rejects(f.run('approved-continuation', { authorization: f.authorization }), /interrupted before deploy/u);
    const historical = f.journal.state.stages.shared_mirror.publication.result;
    const validationJobId = f.journal.state.stages.production.validation.jobId;
    delete f.journal.state.stages.shared_mirror.publication;
    delete f.journal.state.stages.production.preparation;
    f.externalJournal.readCheckpoints = async () => [
      { fingerprint: f.plan.fingerprint, stage: 'shared_mirror', operation: 'publication', outcome: 'resolved',
        mirror: { commit: historical.commit, pullRequest: historical.pullRequest.number } },
      { fingerprint: f.plan.fingerprint, stage: 'production', operation: 'preparation', outcome: 'evidence',
        preparation: { validationJobId } },
    ];
    f.ownership.assert = originalOwnership;
    f.calls.length = 0;
    const result = await f.run('apply', { authorization: f.authorization, retainedTradingFxMirror: historical,
      repairProductionSalesSupport: () => f.calls.push(['correction', 'verified']) });
    assert.equal(result.mode, 'applied');
    assert.equal(f.journal.state.stages.production.preparation.validationJobId, validationJobId);
    assert.ok(f.calls.findIndex(([op]) => op === 'correction') < f.calls.findIndex(([op, stage]) => op === 'deploy' && stage === 'production'));
    assert.ok(!f.calls.some(([op]) => ['mirror', 'validate', 'bootstrap'].includes(op)));
  } finally { f.cleanup(); }
});

test('Korea Desk maintenance admits the exact atomic install or restoration package', () => {
  const paths = {
    'ApexClass:StemTriggerHandler': ['classes/StemTriggerHandler.cls', 'classes/StemTriggerHandler.cls-meta.xml'],
    'ApexTrigger:StemTrigger': ['triggers/StemTrigger.trigger', 'triggers/StemTrigger.trigger-meta.xml'],
    'CustomField:STEM__c.Account__c': ['objects/STEM__c/fields/Account__c.field-meta.xml'],
  };
  const ids = Object.keys(paths);
  const dependencies = [[], [ids[0]], [ids[1]]];
  const projectedPaths = Object.values(paths).flat().sort();
  const original = Object.fromEntries(projectedPaths.map(name => [name, Buffer.from('original ' + name)]));
  const maintenance = Object.fromEntries(projectedPaths.map(name => [name, Buffer.from('maintenance ' + name)]));
  const manifestBytes = packageXml(ids);
  for (const [before, after] of [[original, maintenance], [maintenance, original]]) {
    const baselineInventory = inventoryFromFiles({ ...files, ...before });
    const finalInventory = inventoryFromFiles({ ...files, ...after });
    const stable = inventoryFromFiles(files).files;
    const raw = { files: baselineInventory.files, inventoryHash: baselineInventory.inventoryHash };
    const final = { projected: true, files: stable, inventoryHash: projectedNativeInventoryHash(stable, projectedPaths) };
    const retrieval = { path: 'manifest/stable.xml', sha256: hash('stable'),
      metadata: { path: 'manifest/maintenance.xml', sha256: hash(manifestBytes) } };
    const review = {
      schemaVersion: 1, releaseMode: REVIEWED_SALESFORCE_MODE, baselineMode: INVENTORY_BASELINE_MODE,
      sourceTreeHash: finalInventory.sourceTreeHash, manifestSha256: hash(manifestBytes), baselineCommit: 'a'.repeat(40),
      baselineSourceTreeHash: baselineInventory.sourceTreeHash, baselineInventoryHash: baselineInventory.inventoryHash,
      components: ids.map((id, index) => ({ id, files: paths[id], dependsOn: dependencies[index] })),
      dependencyReview: { complete: true, reviewer: 'reviewer', evidence: 'reviewed maintenance fixture' },
      testPlan: { level: 'RunLocalTests', tests: [], minimumTests: 1 },
      nativeProjection: 'schema-free-korea-desk-maintenance',
      nativeInventories: Object.fromEntries(policy.environments.map(({ key, orgId }) => [key,
        { orgId, presentComponents: ids, baseline: raw, final }])),
      inventoryManifests: { [raw.inventoryHash]: retrieval, [final.inventoryHash]: retrieval },
    };
    const create = (descriptor, bootstrapBytes) =>
      createReviewedSalesforcePlan({ review: descriptor, baselineInventory, finalInventory, manifestBytes, bootstrapBytes, policy });
    const plan = create(review);
    assert.equal(plan.binding.bootstrapSha256, null);
    assert.deepEqual(plan.manifest, ids);
    for (const { key } of policy.environments) {
      assert.deepEqual(plan.nativeInventories[key].baseline.absentComponents, []);
      assert.deepEqual(plan.nativeInventories[key].final.projectionPaths, [...projectedPaths].sort());
    }
    const split = structuredClone(review);
    const bootstrapBytes = packageXml([ids[2]]);
    split.bootstrap = { sha256: hash(bootstrapBytes), components: [ids[2]], permissionSets: [] };
    assert.throws(() => create(split, bootstrapBytes), /one atomic package/u);
    const missingGuard = structuredClone(review);
    missingGuard.nativeInventories.qat.presentComponents = [ids[0], ids[2]];
    assert.throws(() => create(missingGuard), /both guard components/u);
    const missingDependency = structuredClone(review);
    missingDependency.components[2].dependsOn = [];
    assert.throws(() => create(missingDependency), /both guard components/u);
  }
});
test('invoice test profile reconciliation requires exact bytes and an explicit native denial', () => {
  const access = (apexClass, enabled) => `    <classAccesses>\n        <apexClass>${apexClass}</apexClass>\n        <enabled>${enabled}</enabled>\n    </classAccesses>\n`;
  const anchor = access('FcosNativeEntryIntegrationTest', false);
  const denied = access('FcosNativeInvoiceControllerTest', false);
  const granted = access('FcosNativeInvoiceControllerTest', true);
  const profile = text => Buffer.from(`<Profile>\n${text}</Profile>\n`);
  const reviewed = profile(anchor + denied);
  const expected = { sha256: hash(reviewed), size: reviewed.length };
  assert.deepEqual(reconstructInvoiceTestProfile(profile(anchor), expected), reviewed);
  assert.equal(reconstructInvoiceTestProfile(profile(anchor + granted), expected), null);
  assert.equal(reconstructInvoiceTestProfile(profile(anchor + access('UnrelatedClass', true)), expected), null);
  assert.equal(reconstructInvoiceTestProfile(profile(anchor), { ...expected, size: expected.size + 1 }), null);
  const fieldPermission = (field, readable, editable = false) => `    <fieldPermissions>\n        <editable>${editable}</editable>\n        <field>${field}</field>\n        <readable>${readable}</readable>\n    </fieldPermissions>\n`;
  const projectedField = 'Trade_Cash_Event__c.FX_Native_Currency__c';
  const paths = ['objects/Trade_Cash_Event__c/fields/FX_Native_Currency__c.field-meta.xml'];
  const projectedDenial = fieldPermission(projectedField, false);
  assert.deepEqual(reconstructInvoiceTestProfile(profile(anchor + projectedDenial), expected, paths), reviewed);
  for (const unexpected of [projectedDenial + projectedDenial, fieldPermission(projectedField, true),
    fieldPermission(projectedField, false, true), fieldPermission('Trade_Cash_Event__c.Unrelated__c', false)]) {
    assert.equal(reconstructInvoiceTestProfile(profile(anchor + unexpected), expected, paths), null);
  }
  const retainedDenial = fieldPermission('Trade_Cash_Event__c.Currency__c', false);
  const retainedReview = profile(anchor + denied + retainedDenial);
  const retainedPaths = [...paths, 'objects/Trade_Cash_Event__c/fields/Currency__c.field-meta.xml'];
  const retainedExpected = { sha256: hash(retainedReview), size: retainedReview.length };
  assert.deepEqual(reconstructInvoiceTestProfile(profile(anchor + projectedDenial + retainedDenial), retainedExpected, retainedPaths), retainedReview);
  assert.equal(reconstructInvoiceTestProfile(profile(anchor + projectedDenial), retainedExpected, retainedPaths), null);
  assert.equal(reconstructInvoiceTestProfile(profile(anchor + projectedDenial), expected), null);
  assert.equal(hasDisabledInvoiceTestProfileWitness(profile(denied)), true);
  assert.equal(hasDisabledInvoiceTestProfileWitness(profile(granted)), false);
  assert.equal(hasDisabledInvoiceTestProfileWitness(profile(denied + granted)), false);
  assert.equal(hasDisabledInvoiceTestProfileWitness(profile(anchor)), false);
});

test('invoice bootstrap admits only the exact scoped Payload field serialization', () => {
  const candidate = '<?xml version="1.0" encoding="UTF-8"?>\n'
    + '<CustomField xmlns="http://soap.sforce.com/2006/04/metadata">\n'
    + '    <fullName>Payload__c</fullName>\n    <label>Payload</label>\n    <length>131072</length>\n'
    + '    <type>LongTextArea</type>\n    <visibleLines>4</visibleLines>\n</CustomField>\n';
  const native = candidate.replace('    <type>', '    <trackHistory>false</trackHistory>\n    <trackTrending>false</trackTrending>\n    <type>');
  const fingerprint = '48e3ca4e239df286ed2745775f698f44beb5e3d857fae5b1e1c0ce9353fac8fa';
  const path = 'objects/Fcos_Trade_Invoice_Draft__c/fields/Payload__c.field-meta.xml';
  assert.equal(equivalentInvoiceBootstrapField(fingerprint, path, candidate, native), true);
  assert.equal(equivalentInvoiceBootstrapField('0'.repeat(64), path, candidate, native), false);
  assert.equal(equivalentInvoiceBootstrapField(fingerprint, 'objects/Unreviewed__c/fields/Payload__c.field-meta.xml', candidate, native), false);
  assert.equal(equivalentInvoiceBootstrapField(fingerprint, path, candidate, native.replace('false', 'true')), false);
});

test('STEM charge bootstrap accepts only the witnessed Sales Support field denials', () => {
  const fingerprint = '09eeca8710e38d3faac199f919412853e99f1be6bbc0010727cae353cd89be5c';
  const fields = [
    'STEM_Extra_Cost__c.Buy_Charge_Pricing__c',
    'STEM_Extra_Cost__c.Sell_Charge_Pricing__c',
    'Trade_Document_Line__c.Charge_Conversion__c',
  ];
  const paths = fields.map(field => {
    const [object, name] = field.split('.');
    return `objects/${object}/fields/${name}.field-meta.xml`;
  });
  const entry = (field, readable = false) => [
    '    <fieldPermissions>',
    '        <editable>false</editable>',
    `        <field>${field}</field>`,
    `        <readable>${readable}</readable>`,
    '    </fieldPermissions>',
    '',
  ].join('\n');
  const profile = (entries) => Buffer.from('<Profile>\n' + entries.join('') + '</Profile>\n');
  const existing = entry('STEM_Extra_Cost__c.Existing_Field__c', true);
  const baseline = profile([existing]);
  const pin = { sha256: hash(baseline), size: baseline.length };
  const denials = fields.map(field => entry(field));
  const native = profile([existing, ...denials]);
  assert.deepEqual(normalizeStemChargeDeniedProfile(native, pin, paths, fingerprint), baseline);
  assert.equal(normalizeStemChargeDeniedProfile(native, pin, paths.slice(1), fingerprint), null);
  assert.equal(normalizeStemChargeDeniedProfile(native, pin, paths, '0'.repeat(64)), null);
  assert.equal(normalizeStemChargeDeniedProfile(profile([existing, ...denials, denials[0]]), pin, paths, fingerprint), null);
  assert.equal(normalizeStemChargeDeniedProfile(profile([existing, ...denials, entry('Other__c.New__c')]), pin, paths, fingerprint), null);
  assert.equal(normalizeStemChargeDeniedProfile(profile([existing, entry(fields[0], true), ...denials.slice(1)]), pin, paths, fingerprint), null);
  assert.equal(normalizeStemChargeDeniedProfile(profile(denials), pin, paths, fingerprint), null);
});
