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
