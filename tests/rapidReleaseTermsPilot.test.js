import test from 'node:test';
import assert from 'node:assert/strict';
import { readTermsCatalog, transactMigration, applyReviewedPrerequisites } from '../scripts/lib/rapid-release/terms-pilot-adapter.mjs';

test('terms migration rejects partial schemas, unsafe permissions and changed bytes', async () => {
  const row = {tables:3,functions:2,buckets:1,permissions:1,modules:1,purposes:1,safe:true};
  const db = {query: async () => ({rows:[row]})};
  assert.equal((await readTermsCatalog(db)).state, 'migrated');
  for (const k of Object.keys(row)) {
    const old = row[k];
    row[k] = k === 'safe' ? false : 0;
    await assert.rejects(readTermsCatalog(db), /TERMS_CATALOG_DRIFT/);
    row[k] = old;
  }
  await assert.rejects(transactMigration({migrationBytes:[Buffer.from('changed')]}), /MIGRATION_BYTES_CHANGED/);
  await assert.rejects(applyReviewedPrerequisites({manifest:{},plan:{migrations:[]}}), /REVIEWED_PLAN_MISMATCH/);
});

test('pilot writer bindings are confined to the reviewed adapter digest in the go-live job', async () => {
  const {readFileSync} = await import('node:fs');
  const {digest} = await import('../scripts/lib/rapid-release/contract.mjs');
  const root = new URL('../',import.meta.url);
  const workflow = readFileSync(new URL('.github/workflows/fcos-rapid-release.yml',root),'utf8');
  const hash = digest(readFileSync(new URL('scripts/lib/rapid-release/terms-pilot-adapter.mjs',root)));
  const bindings = workflow.split('\n').filter(line => line.includes('FCOS_RAPID_TERMS_PILOT_'));
  assert.equal(bindings.length,2);
  for (const line of bindings) {
    assert.ok(workflow.lastIndexOf('name: fcos-production-release',workflow.indexOf(line)) >= 0);
    assert.ok(line.includes("selection.database && !fromJSON(inputs.manifest_json).selection.salesforce && fromJSON(inputs.manifest_json).prerequisites.adapter == 'terms-pilot-migration' && fromJSON(inputs.manifest_json).prerequisites.adapterDigest == '"+hash+"' &&"));
    assert.ok(line.includes("|| ''"));
  }
});

test('pilot smoke requires only the manager in the directory and both review collections', async () => {
  const { moduleReaderPayloadVerified } = await import('../scripts/lib/rapid-release/normal-role-readers.mjs');
  const manager = { id: 'manager' };
  const row = { manager: true, userId: manager.id, users: [manager], agreements: [], references: [] };
  const valid = data => moduleReaderPayloadVerified('terms_management', data);
  assert.ok(valid(row));
  for (const change of [{ manager: false }, { users: [] }, { users: [manager, {id:'other'}] },
    { userId: 'other' }, { agreements: null }, { references: null }]) assert.equal(valid({...row,...change}), false);
});

test('only the new terms module can wait for its exact schema and approval remains mandatory', async () => {
  const { pilotPlan, verifyPreBootstrapStage } = await import('../scripts/lib/rapid-release/terms-pilot-adapter.mjs');
  const plan = pilotPlan();
  const manifest = {selection:{database:true,salesforce:false,normalRole:true,modules:['dashboard','terms_management']},
    prerequisites:{adapter:'terms-pilot-migration',plan},candidate:{sha:'a'.repeat(40)},
    paths:['api/_termsManagement.js','src/pages/TermsManagement.jsx','api/_termsHandlers.js',plan.migrations[0].path]};
  for (const change of [{deferredModules:['dashboard']},{deferSchemaDependentSmoke:false},{bootstrapFingerprint:'a'.repeat(64)},{migrations:[]}]) {
    const wrong = {...plan,...change};
    const input = {manifest:{...manifest,prerequisites:{...manifest.prerequisites,plan:wrong}}, plan:wrong};
    await assert.rejects(verifyPreBootstrapStage(input),/TERMS_PILOT_REVIEWED_PLAN_MISMATCH/);
    await assert.rejects(applyReviewedPrerequisites(input),/TERMS_PILOT_REVIEWED_PLAN_MISMATCH/);
  }
  await assert.rejects(applyReviewedPrerequisites({manifest,plan}),/PROTECTED_WRITER_REQUIRED/);
});
