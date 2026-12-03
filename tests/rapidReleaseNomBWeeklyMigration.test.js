import assert from 'node:assert/strict';
import test from 'node:test';
import { readNomBWeeklyCatalog, runNomBWeeklyMigration } from '../scripts/lib/rapid-release/nom-b-weekly-migration-adapter.mjs';

const names = ['missing_nom_b_weekly_snapshots', 'missing_nom_b_weekly_deliveries'];
const baseline = () => ({ dependencies: true, purpose_count: 0, purpose_valid: 0, route_count: 0, route_valid: 0, tables: {}, functions: [] });
const migrated = () => ({ dependencies: true, purpose_count: 1, purpose_valid: 1, route_count: 1, route_valid: 1,
  tables: Object.fromEntries(names.map(name => [name, { ordinary: true, rls: true, effectiveSafe: true, columnAclEmpty: true,
    acl: [['service_role', 'SELECT', false]], policies: [[`${name}_service_read`, 'r', true, ['service_role'], 'true', null]] }])),
  functions: [
    ['missing_nom_b_weekly_claim', 'date, uuid, integer', 'missing_nom_b_weekly_deliveries', true],
    ['missing_nom_b_weekly_finish', 'date, uuid, uuid, text, text', 'boolean', false],
    ['missing_nom_b_weekly_publish', 'date, jsonb, jsonb', 'boolean', false],
  ].map(([name, args, result, setReturning]) => ({ name, args, return: result, setReturning, effectiveSafe: true,
    definer: true, config: ['search_path=pg_catalog, public'], acl: [['service_role', 'EXECUTE', false]] })) });
const read = state => readNomBWeeklyCatalog({ query: async () => ({ rows: [state] }) });

test('accepts only complete baseline or complete secured migration', async () => {
  assert.equal((await read(baseline())).state, 'baseline');
  assert.equal((await read(migrated())).state, 'migrated');
  for (const mutate of [
    s => { delete s.tables[names[0]]; },
    s => { s.functions.pop(); },
    s => { s.tables[names[0]].effectiveSafe = false; },
    s => { s.tables[names[0]].acl.push(['PUBLIC', 'SELECT', false]); },
    s => { s.functions[0].definer = false; },
    s => { s.functions[0].config = null; },
    s => { s.functions[1].effectiveSafe = false; },
    s => { s.route_valid = 0; },
    s => { s.purpose_valid = 0; },
    s => { s.tables[names[1]].policies = []; },
  ]) {
    const s = migrated(); mutate(s);
    await assert.rejects(read(s), { code: 'NOM_B_WEEKLY_CATALOG_MISMATCH' });
  }
  const partial = baseline(); partial.purpose_count = 1;
  await assert.rejects(read(partial), { code: 'NOM_B_WEEKLY_CATALOG_MISMATCH' });
  await assert.rejects(read({}), { code: 'NOM_B_WEEKLY_CATALOG_MISMATCH' });
});

test('rejects different migration bytes before any database or authorization call', async () => {
  let calls = 0;
  await assert.rejects(runNomBWeeklyMigration({ db: { query: async () => { calls++; } },
    migrationBytes: [Buffer.from('different')], mode: 'apply', operationDigest: 'a'.repeat(64),
    baselineSchemaDigest: 'b'.repeat(64), assertConnection: async () => { calls++; },
    assertWriteAuthorized: async () => { calls++; } }), { code: 'NOM_B_WEEKLY_MIGRATION_MIGRATION_BYTES_CHANGED' });
  assert.equal(calls, 0);
});
