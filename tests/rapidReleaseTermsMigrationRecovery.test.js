import assert from 'node:assert/strict';
import test from 'node:test';
import { SCHEMA_FINGERPRINT_SQL } from '../scripts/lib/rapid-release/compatibility.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { reviewedMigrationAdapter } from '../scripts/lib/rapid-release/reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from '../scripts/lib/rapid-release/reviewed-migration-transaction.mjs';
import { readTermsMigrationRecovery, termsMigrationRecoveryReleaseId } from '../scripts/lib/rapid-release/terms-migration-recovery.mjs';

const migrationSql = 'create table public.terms_fixture(id integer);';
const path = 'supabase/migrations/20261216000100_terms_fixture.sql';
const migrations = [{ path, digest: digest(migrationSql) }];
const catalogDigest = digest({ safe: true });
const schemaDigest = digest('migrated');
const operationId = 'fixture-original-release-prerequisites';
const operationDigest = digest(operationId);
const baselineSchemaDigest = digest('baseline');
const evidenceDigest = digest({ operationDigest, migrations, schemaDigest, catalogDigest });

function fixture() {
  const plan = { migrations };
  const manifest = {
    releaseId: termsMigrationRecoveryReleaseId,
    candidate: { sha: 'a'.repeat(40) },
    controllerSha: 'b'.repeat(40),
    previous: { schemaDigest },
    prerequisites: { adapter: 'terms-pilot-migration', plan },
    selection: { database: true, salesforce: false, normalRole: true, modules: ['terms_management'] },
    paths: ['api/terms.js', path],
  };
  const manifestHash = digest(manifest);
  const approval = { manifestHash, nativeReviewVerified: true };
  const request = { planDigest: digest(manifest.prerequisites), candidateSha: manifest.candidate.sha };
  const intent = { operationId: `${manifest.releaseId}-prerequisites`, requestHash: digest(request), request };
  const records = [
    { payload: { event: 'approval.accepted', data: approval } },
    { payload: { event: 'prerequisites.intent', data: intent } },
  ];
  const original = { operationId, operationDigest, baselineSchemaDigest, schemaDigest, evidenceDigest };
  const migration = { path, encoding: 'base64', content: Buffer.from(migrationSql).toString('base64') };
  const ledger = { version: '20261216000100', name: 'terms_fixture',
    idempotency_key: `${operationDigest}:${schemaDigest}`, statements: [migrationSql] };
  const calls = { modes: [], sql: [], authorized: 0, connections: 0, closed: 0 };
  const db = {
    async query(query) {
      calls.sql.push(query);
      if (query === SCHEMA_FINGERPRINT_SQL) return { rows: [{ digest: schemaDigest }] };
      if (query.startsWith('select version,name')) return { rows: [ledger] };
      if (query === 'show search_path') return { rows: [{ search_path: 'public' }] };
      return { rows: [] };
    },
    async end() { calls.closed += 1; },
  };
  const apply = reviewedMigrationAdapter({ migrations, workflowPaths: ['api/terms.js'], errorPrefix: 'TERMS_PILOT',
    credentialsPrefix: 'TERMS_PILOT', requiredModule: 'terms_management',
    async transactMigration(args) {
      calls.modes.push(args.mode);
      assert.equal(args.assertWriteAuthorized, undefined);
      return runReviewedMigrationTransaction(args, { reviewedMigrations: migrations, errorPrefix: 'TERMS_PILOT',
        readCatalog: async () => ({ state: 'migrated', evidenceDigest: catalogDigest }) });
    },
  });
  const input = { manifest, approval, plan, env: {}, authorization: { manifestHash, nativeReview: approval },
    journal: { read: async () => records, append: async () => assert.fail('Unexpected journal write') },
    databaseWriter: { async assertAuthorized() { calls.authorized += 1; } },
  };
  const github = { async read() { return migration; } };
  const dependencies = { github: () => github, verifyIdentity: () => {},
    async recoverTerms(args) {
      assert.deepEqual(args, { github, manifest });
      return original;
    },
    async connect() { calls.connections += 1; return { db }; },
  };
  return { apply, input, dependencies, calls, records, intent, original, migration, ledger };
}

test('corrected release reads the original ledger and catalog under the protected approval', async () => {
  const { apply, input, dependencies, calls } = fixture();
  const result = await apply(input, dependencies);
  assert.deepEqual(calls.modes, ['readback']);
  assert.equal(calls.authorized, 1);
  assert.equal(calls.connections, 1);
  assert.equal(calls.closed, 1);
  assert.equal(calls.sql.at(-1), 'rollback');
  assert.ok(calls.sql.some(query => query.endsWith('in share mode')));
  assert.ok(calls.sql.every(query => !/^(create|insert|commit)\b/i.test(query)));
  assert.deepEqual(result.completedOperations, [{ operationId, evidenceDigest, verified: true, intentRecorded: true }]);
  assert.equal(result.database.schemaDigest, schemaDigest);
});

test('corrected release never accepts a new submission marker, caller-provided operation, or absent native proof', async () => {
  const followup = fixture();
  const { apply, input, dependencies, calls, records, intent, original } = followup;
  await assert.rejects(apply({ ...input, originalDatabaseOperation: original }, dependencies),
    { code: 'TERMS_PILOT_TERMS_RECOVERY_READBACK_REQUIRED' });
  await assert.rejects(apply(input, { ...dependencies, recoverTerms: async () => undefined }),
    { code: 'TERMS_PILOT_ORIGINAL_SUBMISSION_BINDING_CHANGED' });
  records.push({ payload: { event: 'prerequisites.database_submitting', data: { operationId: intent.operationId,
    operationDigest: digest({ manifestHash: input.approval.manifestHash, operationId: intent.operationId, request: intent.request }) } } });
  await assert.rejects(apply(input, dependencies), { code: 'TERMS_PILOT_TERMS_RECOVERY_READBACK_REQUIRED' });
  assert.equal(calls.connections, 0);
  assert.deepEqual(calls.modes, []);
});

test('corrected release fails closed on changed candidate bytes, ledger bytes, or catalog evidence', async () => {
  const { apply, input, dependencies, calls, migration, ledger, original } = fixture();
  migration.content = Buffer.from('changed').toString('base64');
  await assert.rejects(apply(input, dependencies), { code: 'TERMS_PILOT_MIGRATION_BYTES_CHANGED' });
  assert.equal(calls.connections, 0);
  migration.content = Buffer.from(migrationSql).toString('base64');
  ledger.statements = ['different SQL'];
  await assert.rejects(apply(input, dependencies), { code: 'TERMS_PILOT_ORIGINAL_OPERATION_MISMATCH' });
  ledger.statements = [migrationSql];
  original.evidenceDigest = digest('different evidence');
  await assert.rejects(apply(input, dependencies), { code: 'TERMS_PILOT_ORIGINAL_SUBMISSION_REVIEW_REQUIRED' });
  assert.deepEqual(calls.modes, ['readback', 'readback']);
  assert.equal(calls.closed, 2);
  assert.ok(calls.sql.every(query => !/^(create|insert|commit)\b/i.test(query)));
});

test('history readback refuses unrelated manifests before any native lookup', async () => {
  const github = { read: () => assert.fail('Unexpected provider read'), pages: () => assert.fail('Unexpected provider read') };
  await assert.rejects(readTermsMigrationRecovery({ github, manifest: fixture().input.manifest }),
    { code: 'TERMS_MIGRATION_RECOVERY_SCOPE_CHANGED' });
});
