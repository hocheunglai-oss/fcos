import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  applyReviewedPrerequisites, fxRangeMigrations, readFxRangeCatalog, runFxRangeTransaction,
} from '../scripts/lib/rapid-release/fx-rate-ranges-migration-adapter.mjs';

const ranges = 'company_fx_rate_ranges';
const thresholds = 'company_fx_warning_thresholds';
const actor = `${ranges}_check_actor`;
const immutable = `${ranges}_protect`;
const threshold = `${ranges}_check_threshold`;
const append = `${thresholds}_append`;

const baseline = { actorProfileAccess: true, tables: {}, functions: {} };
const dbFor = state => ({ query: async () => ({ rows: [state] }) });
const shared = { ordinary: true, rls: true, private: true, serviceRead: true, serviceWriteDenied: true, policies: 0 };
const rangeInputs = 'actor_user_id effective_from effective_to id pair rate reason reference_date reference_rate reference_status warning_threshold_percent warning_threshold_revision'.split(' ');
const thresholdInputs = ['actor_user_id', 'previous_revision', 'threshold_percent'];
const plainColumns = (names, ...others) => Object.fromEntries([...names, ...others].map(name => [name, '']));
const trigger = (op, func) => [op, 'O', 'public', func];
const excluded = pair => `EXCLUDE USING gist (daterange(effective_from, effective_to, '[]'::text) WITH &&) WHERE ((pair = '${pair}'::text))`;
const migrated = {
  actorProfileAccess: true,
  functions: { [actor]: true, [immutable]: true, [threshold]: true, [append]: true },
  tables: {
    [ranges]: {
      ...shared, lookupIndex: true, insertColumns: rangeInputs,
      columns: { ...plainColumns(rangeInputs, 'approved_at'), variance_percent: 's', warning_triggered: 's' },
      constraints: {
        [`${ranges}_eur_usd_no_overlap`]: excluded('EUR/USD'),
        [`${ranges}_usd_hkd_no_overlap`]: excluded('USD/HKD'),
        [`${ranges}_pkey`]: 'PRIMARY KEY (id)',
        [`${ranges}_warning_threshold_revision_fkey`]: 'FOREIGN KEY (warning_threshold_revision) REFERENCES company_fx_warning_thresholds(revision)',
      },
      triggers: {
        [`${ranges}_actor`]: trigger(7, actor),
        [`${ranges}_threshold`]: trigger(7, threshold),
        [`${ranges}_immutable`]: trigger(58, immutable),
      },
    },
    [thresholds]: {
      ...shared, insertColumns: thresholdInputs, columns: plainColumns(thresholdInputs, 'revision', 'changed_at'),
      constraints: {
        [`${thresholds}_pkey`]: 'PRIMARY KEY (revision)',
        [`${thresholds}_previous_revision_fkey`]: 'FOREIGN KEY (previous_revision) REFERENCES company_fx_warning_thresholds(revision)',
      },
      triggers: {
        [`${thresholds}_actor`]: trigger(7, actor),
        [`${thresholds}_append`]: trigger(7, append),
        [`${thresholds}_immutable`]: trigger(58, immutable),
      },
    },
  },
};

test('FX migration catalog independently distinguishes absent and wholly migrated state', async () => {
  assert.deepEqual(await readFxRangeCatalog(dbFor(baseline)), { state: 'baseline', evidenceDigest: digest(baseline) });
  assert.deepEqual(await readFxRangeCatalog(dbFor(migrated)), { state: 'migrated', evidenceDigest: digest(migrated) });
});

test('FX migration catalog refuses partial objects, overbroad grants, or weaker constraints and triggers', async () => {
  for (const mutate of [
    data => { delete data.tables[thresholds]; },
    data => { delete data.tables[ranges]; },
    data => { delete data.functions[actor]; },
    data => { data.actorProfileAccess = false; },
    data => { data.tables[ranges].lookupIndex = false; },
    data => { data.tables[ranges].insertColumns.push('approved_at'); },
    data => { data.tables[thresholds].serviceWriteDenied = false; },
    data => { data.tables[ranges].private = false; },
    data => { data.tables[ranges].columns.variance_percent = ''; },
    data => { data.tables[ranges].constraints[`${ranges}_eur_usd_no_overlap`] += ' OR TRUE'; },
    data => { data.tables[ranges].triggers[`${ranges}_immutable`][1] = 'D'; },
  ]) {
    const bad = structuredClone(migrated);
    mutate(bad);
    await assert.rejects(readFxRangeCatalog(dbFor(bad)), { code: 'FX_RANGES_CATALOG_MISMATCH' });
  }
  await assert.rejects(readFxRangeCatalog(dbFor({ ...baseline, functions: { [actor]: true } })),
    { code: 'FX_RANGES_CATALOG_MISMATCH' });
});

test('FX prerequisite binds the exact two input paths and adapter bytes, and rejects a combined plan or absent native approval', async () => {
  const registry = JSON.parse(readFileSync(new URL('../config/rapid-release-adapters.json', import.meta.url), 'utf8'));
  const adapter = registry.adapters.find(entry => entry.id === 'company-fx-rate-ranges');
  assert.equal(adapter.salesforce, false);
  assert.equal(adapter.database, true);
  assert.equal(adapter.databaseWrite, true);
  assert.equal(adapter.sourceDigest, digest(readFileSync(new URL(`../${adapter.path}`, import.meta.url))));
  const plan = { migrations: fxRangeMigrations };
  const manifest = {
    candidate: { sha: 'a'.repeat(40) },
    selection: { database: true, salesforce: false, normalRole: true, modules: ['settings'] },
    paths: fxRangeMigrations.map(migration => migration.path),
  };
  await assert.rejects(applyReviewedPrerequisites({ manifest, plan }), { code: 'FX_RANGES_MIGRATION_PROTECTED_WRITER_REQUIRED' });
  await assert.rejects(applyReviewedPrerequisites({ manifest: { ...manifest, selection: { ...manifest.selection, salesforce: true } }, plan }),
    { code: 'FX_RANGES_MIGRATION_REVIEWED_PLAN_MISMATCH' });
  await assert.rejects(applyReviewedPrerequisites({ manifest, plan: { migrations: [...fxRangeMigrations].reverse() } }),
    { code: 'FX_RANGES_MIGRATION_REVIEWED_PLAN_MISMATCH' });
  await assert.rejects(runFxRangeTransaction({ migrationBytes: fxRangeMigrations.map(() => Buffer.from('changed')) }),
    { code: 'FX_RANGES_MIGRATION_MIGRATION_BYTES_CHANGED' });
});
