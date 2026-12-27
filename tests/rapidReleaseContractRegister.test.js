import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { moduleReaderPayloadVerified } from '../scripts/lib/rapid-release/normal-role-readers.mjs';

import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import {
  applyReviewedPrerequisites, migration,
} from '../scripts/lib/rapid-release/contract-renewal-adapter.mjs';
import {
  carriesTermsPilot, dedicatedReporterSchemaDigest, CONTRACT_REGISTER_PREREQUISITES,
  CONTRACT_REGISTER_RELEASE, STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const manifestInputs = {
  ...CONTRACT_REGISTER_RELEASE,
  moduleInventory: [
    ...DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' },
  ],
  controllerSha: 'a'.repeat(40),
  prerequisites: CONTRACT_REGISTER_PREREQUISITES,
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
  reportingActorHash: STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest: STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
  publicEnvironment: {
    VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_pr569_test_key',
  },
};

test('contract register admission binds the exact candidate and requires original migration readback before alias promotion', () => {
  const manifest = createManifest(manifestInputs);
  assert.ok(carriesTermsPilot(manifest));
  assert.deepEqual(manifest.prerequisites.plan.migrations, [migration]);
  const hash = digest(manifest);
  const baseline = manifest.previous.schemaDigest;
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'stage', hash), baseline);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'pre-prerequisites', hash), baseline);
  assert.throws(() => dedicatedReporterSchemaDigest(manifest, 'promote', hash), /SCHEMA_READBACK_REQUIRED/);
  const prerequisite = {
    outcome: 'applied',
    operationId: `${manifest.releaseId}-prerequisites`,
    result: {
      manifestHash: hash,
      passed: true,
      backwardCompatible: true,
      database: { readbackVerified: true, destructiveRollback: false, schemaDigest: 'f'.repeat(64) },
    },
  };
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote', hash, prerequisite), 'f'.repeat(64));

  assert.throws(() => createManifest({
    ...manifestInputs, paths: [...manifestInputs.paths, 'src/pages/Settings.jsx'].sort(),
  }), /CONTRACT_REGISTER_REPORTER_SCOPE_INVALID/);
  const prerequisites = structuredClone(manifest.prerequisites);
  prerequisites.plan.migrations[0].digest = '0'.repeat(64);
  assert.throws(() => createManifest({ ...manifestInputs, prerequisites }), /CONTRACT_REGISTER_REPORTER_SCOPE_INVALID/);
});

test('contract register migration cannot open a database writer during stage', async () => {
  const manifest = createManifest(manifestInputs);
  await assert.rejects(applyReviewedPrerequisites({
    manifest, plan: manifest.prerequisites.plan,
  }, { connect: () => assert.fail('stage attempted to open a writer') }),
  /CONTRACT_RENEWAL_PROTECTED_WRITER_REQUIRED/);
});

test('register proof rejects legacy payloads and impersonated manager responses', async () => {
  const legacy = {manager:true, userId:'u', users:[{id:'u'}], agreements:[], references:[]};
  assert.ok(moduleReaderPayloadVerified('terms_management',legacy));
  assert.equal(moduleReaderPayloadVerified('terms_management',legacy,true),false);
  assert.equal(moduleReaderPayloadVerified('terms_management',{manager:true,userId:'u',register:[],reminders:[]},true),false);
  const path = new URL('../scripts/lib/rapid-release/contract-renewal-adapter.mjs', import.meta.url);
  assert.equal(digest(await readFile(path)), CONTRACT_REGISTER_PREREQUISITES.adapterDigest);
});

test('scheduler retains the manager register and verified schema without a migration', async () => {
  const { RENEWAL_RELEASE, usesContractRegister, assertOutlookTermsPilotDeployment } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const input = { ...manifestInputs, ...RENEWAL_RELEASE, prerequisites: null };
  const manifest = createManifest(input);
  assert.ok(usesContractRegister(manifest) && carriesTermsPilot(manifest));
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote'), manifest.previous.schemaDigest);
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { id: manifest.previous.deploymentId, env: [] }));
  assert.throws(() => createManifest({ ...input, prerequisites: CONTRACT_REGISTER_PREREQUISITES }));
  assert.throws(() => createManifest({ ...input, paths: [...input.paths, 'api/_termsManagement.js'] }));
  assert.throws(() => createManifest({ ...input, previous: CONTRACT_REGISTER_RELEASE.previous }));
});

test('exception review retains the manager register and verified schema without a migration', async () => {
  const { REVIEW_RELEASE, usesContractRegister, assertOutlookTermsPilotDeployment } =
    await import('../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs');
  const input = { ...manifestInputs, ...REVIEW_RELEASE, prerequisites: null };
  const manifest = createManifest(input);
  assert.ok(usesContractRegister(manifest) && carriesTermsPilot(manifest));
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote'), manifest.previous.schemaDigest);
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { id: manifest.previous.deploymentId, env: [] }));
  assert.throws(() => createManifest({ ...input, prerequisites: CONTRACT_REGISTER_PREREQUISITES }));
  assert.throws(() => createManifest({ ...input, paths: [...input.paths, 'api/_termsManagement.js'] }));
  assert.throws(() => createManifest({ ...input, previous: CONTRACT_REGISTER_RELEASE.previous }));
});
