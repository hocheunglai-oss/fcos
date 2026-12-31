import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { DISPUTE_HANDOFF_RELEASE, disputeHandoffMigrations } from '../scripts/lib/rapid-release/dispute-handoff-release-scope.mjs';
import {
  STAFF_PAYMENT_REPORTER_PREDECESSOR, dedicatedReporterSchemaDigest,
  tradeFxRuntimeProfileArgs, validateTradeFxRuntimeProfile,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const profile = 'eur-hkd-dedicated-reporter-v1';
const modules = [
  'admin','brokers','buyer_invoices','buyers_administrator','cashflow_forecast','dashboard','disputes',
  'email_router','hedge_desk','incoming_payments','markets','master_contracts','pnl','review',
  'settings','special_terms','terms_management','unofficial_compensation',
];
const { sourceDigest: adapterDigest } = JSON.parse(readFileSync(new URL('../config/rapid-release-adapters.json', import.meta.url)))
  .adapters.find(item => item.id === 'dispute-handoff-migration');

const exact = {
  ...DISPUTE_HANDOFF_RELEASE,
  runtimeProfile: profile,
  reportingActorHash: STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest: STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
  prerequisites: { adapter: 'dispute-handoff-migration', adapterDigest, plan: { migrations: disputeHandoffMigrations } },
  selection: { database: true, salesforce: false, normalRole: true, broad: true, modules },
};

test('the dispute-only migration retains the reporter, Contract Register and disabled Outlook filing', () => {
  assert.doesNotThrow(() => validateTradeFxRuntimeProfile(profile, exact));
  const args = tradeFxRuntimeProfileArgs(exact, 'a'.repeat(64));
  assert.ok(args.includes('FCOS_CONTRACT_REGISTER=enabled'));
  assert.ok(args.includes('FCOS_ENABLE_NOMINATION_FILING=false'));
  assert.ok(args.includes('FCOS_TRADE_FX_DEDICATED_REPORTER=true'));
  assert.equal(dedicatedReporterSchemaDigest(exact, 'stage', 'a'.repeat(64)), exact.previous.schemaDigest);
  assert.throws(() => dedicatedReporterSchemaDigest(exact, 'promote', 'a'.repeat(64)), /SCHEMA_READBACK_REQUIRED/);
});

test('the protected dispute release refuses a different source, installed baseline, scope or migration', () => {
  for (const modified of [
    { ...exact, candidate: { ...exact.candidate, sourceDigest: 'b'.repeat(64) } },
    { ...exact, previous: { ...exact.previous, deploymentId: 'dpl_Unrelated' } },
    { ...exact, selection: { ...exact.selection, salesforce: true } },
    { ...exact, prerequisites: { ...exact.prerequisites, plan: { migrations: [] } } },
  ]) assert.throws(() => validateTradeFxRuntimeProfile(profile, modified), /DISPUTE_HANDOFF_REPORTER_SCOPE_INVALID/);
});
