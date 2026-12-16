import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import {
  EMAIL_ROUTER_DESTINATION_RELEASE as pin, EMAIL_ROUTER_DESTINATION_PREREQUISITES as prerequisites,
  TRADE_FX_DEDICATED_REPORTER_PROFILE as runtimeProfile, STAFF_PAYMENT_REPORTER_PREDECESSOR as reporter,
  isEmailRouterDestinationContinuation, validateTradeFxRuntimeProfile, tradeFxRuntimeProfileArgs,
  dedicatedReporterSchemaDigest,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const modules = ['admin','brokers','buyer_invoices','buyers_administrator','cashflow_forecast','dashboard','disputes','email_router','hedge_desk','incoming_payments','markets','master_contracts','pnl','review','settings','special_terms','terms_management','unofficial_compensation'];
function manifest() {
  return structuredClone({ ...pin, runtimeProfile, prerequisites,
    selection: { normalRole: true, broad: true, database: true, salesforce: false, modules },
    reportingActorHash: reporter.reportingActorHash, reporterConfigDigest: reporter.reporterConfigDigest,
    controllerSha: 'a'.repeat(40) });
}

test('admission binds the exact destination source, live predecessor, migration and roles', () => {
  const m = manifest();
  assert.equal(m.releaseId, 'rapid-484bf019ff47-email-router-destination');
  assert.equal(m.candidate.sha, '484bf019ff475d0b580965c84e8af38de7f6cbdb');
  assert.equal(m.previous.sha, '1fc5a12704c32cecacb28d74787c5bb66263a00d');
  assert.equal(m.previous.deploymentId, 'dpl_9xC96gUbjxkAu6qA1jj5T1qinNie');
  assert.equal(m.prerequisites.adapterDigest, '292421b7d7461c739467aedc4c1c01894c5fee85c9a0cf1ce0b38978a60af849');
  assert.deepEqual(m.prerequisites.plan.migrations, [{ path: 'supabase/migrations/20261216103000_emailrouter_destination_checks.sql', digest: '698457261beadf04262baf05b99170ebc0e18c8808e3af8a014b830fa62ca161', transactionEnvelope: true }]);
  assert.equal(isEmailRouterDestinationContinuation(m), true);
  assert.doesNotThrow(() => validateTradeFxRuntimeProfile(runtimeProfile, m));
  for (const mutate of [
    x => x.candidate.sha = '0'.repeat(40), x => x.candidate.sourceDigest = '0'.repeat(64),
    x => x.candidate.lockDigest = '0'.repeat(64), x => x.previous.sha = '0'.repeat(40),
    x => x.previous.deploymentId = 'dpl_wrong', x => x.previous.schemaDigest = '0'.repeat(64),
    x => x.previous.configurationDigest = '0'.repeat(64), x => x.paths.push('api/unreviewed.js'),
    x => x.prerequisites.plan.migrations[0].digest = '0'.repeat(64),
    x => x.prerequisites.plan.migrations[0].transactionEnvelope = false,
    x => x.selection.modules.splice(x.selection.modules.indexOf('terms_management'), 1),
    x => x.selection.normalRole = false, x => x.selection.salesforce = true,
    x => x.reportingActorHash = '0'.repeat(64), x => x.reporterConfigDigest = '0'.repeat(64),
  ]) {
    const altered = manifest(); mutate(altered);
    assert.throws(() => validateTradeFxRuntimeProfile(runtimeProfile, altered));
  }
});

test('deployment retains Terms pilot and read-only reporting without enabling FX writes', () => {
  const m = manifest();
  const args = tradeFxRuntimeProfileArgs(m, digest(m));
  assert.ok(args.includes('FCOS_TERMS_MODE=pilot'));
  assert.ok(args.includes('FCOS_TERMS_MANAGER_SHA256=f908ea75b4885600c32b912706ec6e24c3dcb30cf95b29b185e81877c25b74ce'));
  assert.ok(args.includes('FCOS_TRADE_FX_DEDICATED_REPORTER=true'));
  assert.ok(args.includes('FCOS_TRADE_FX_REPORTER_ACTOR_HASH=' + reporter.reportingActorHash));
  assert.ok(args.includes('FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true'));
  assert.ok(!args.some(arg => /(?:FX.*WRITE|WRITE.*FX)=true/i.test(arg)));
});

test('schema stays at the live baseline and promotion requires the exact migration receipt', () => {
  const m = manifest(), hash = digest(m), schemaDigest = m.previous.schemaDigest;
  const receipt = { outcome: 'applied', operationId: m.releaseId + '-prerequisites',
    result: { manifestHash: hash, passed: true, backwardCompatible: true,
      database: { readbackVerified: true, destructiveRollback: false, schemaDigest } } };
  assert.equal(dedicatedReporterSchemaDigest(m, 'stage', hash), schemaDigest);
  assert.equal(dedicatedReporterSchemaDigest(m, 'pre-prerequisites', hash), schemaDigest);
  assert.throws(() => dedicatedReporterSchemaDigest(m, 'promote', hash));
  assert.equal(dedicatedReporterSchemaDigest(m, 'promote', hash, receipt), schemaDigest);
  for (const mutate of [x => x.result.manifestHash = '0'.repeat(64), x => x.operationId = 'other',
    x => x.result.database.schemaDigest = 'f'.repeat(64), x => x.result.database.readbackVerified = false,
    x => x.result.database.destructiveRollback = true]) {
    const invalid = structuredClone(receipt); mutate(invalid);
    assert.throws(() => dedicatedReporterSchemaDigest(m, 'promote', hash, invalid));
  }
});
