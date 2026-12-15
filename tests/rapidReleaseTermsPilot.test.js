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
