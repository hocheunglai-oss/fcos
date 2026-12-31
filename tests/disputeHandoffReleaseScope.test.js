import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';

import { DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID, DISPUTE_HANDOFF_RUNTIME_QUALIFICATION_ID, DISPUTE_HANDOFF_ORIGINAL_QUALIFICATION_ID, DISPUTE_HANDOFF_RELEASE, disputeHandoffMigrations } from '../scripts/lib/rapid-release/dispute-handoff-release-scope.mjs';
import {
  STAFF_PAYMENT_REPORTER_PREDECESSOR, assertOutlookTermsPilotDeployment, dedicatedReporterSchemaDigest, requireTradeFxRuntimeAdmission,
  tradeFxRuntimeProfileArgs, validateTradeFxRuntimeProfile,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

import { createManifest, selectChecks, targets, validateManifest } from '../scripts/lib/rapid-release/contract.mjs';
import { assertSmokeProof, stageRelease } from '../scripts/lib/rapid-release/engine.mjs';
import { MemoryJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { issuedReceivableRelease } from '../scripts/lib/rapid-release/routine-reporter-scope.mjs';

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

test('the exact unchanged-app handover qualification carries the required runtime settings without a trading profile', async () => {
  const manifest = createManifest({
    releaseId: DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ID,
    candidate: issuedReceivableRelease.candidate,
    controllerSha: 'a'.repeat(40),
    previous: DISPUTE_HANDOFF_RELEASE.previous,
    publicEnvironment: {
      VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
      VITE_SUPABASE_PUBLISHABLE_KEY: `sb_publishable_${'p'.repeat(25)}`,
    },
    paths: [],
    moduleInventory: [
      { id: 'dashboard', path: '/' },
      { id: 'markets', path: '/markets' },
      { id: 'terms_management', path: '/terms-management' },
    ],
  });
  assert.notEqual(manifest.releaseId, DISPUTE_HANDOFF_ORIGINAL_QUALIFICATION_ID);
  assert.equal(manifest.runtimeProfile, undefined);
  assert.deepEqual(manifest.selection.modules, ['terms_management']);
  assert.equal(manifest.selection.normalRole, true);
  assert.deepEqual(selectChecks([], manifest.moduleInventory, {
    releaseId: DISPUTE_HANDOFF_RUNTIME_QUALIFICATION_ID,
  }).modules, []);
  assert.throws(() => selectChecks([], [], { releaseId: manifest.releaseId }), /DISPUTE_HANDOFF_QUALIFICATION_TERMS_ROUTE_REQUIRED/);
  const args = tradeFxRuntimeProfileArgs(manifest, validateManifest(manifest));
  const environment = Object.fromEntries(args.filter((_, index) => index % 2 === 1).map(entry => entry.split('=')));
  assert.equal(environment.FCOS_CONTRACT_REGISTER, 'enabled');
  assert.equal(environment.FCOS_ENABLE_NOMINATION_FILING, 'false');
  assert.equal(environment.FCOS_TERMS_MODE, 'pilot');
  assert.match(environment.FCOS_TERMS_MANAGER_SHA256, /^[a-f0-9]{64}$/);
  assert.equal(environment.FCOS_TRADE_FX_DEDICATED_REPORTER, undefined);
  const deployment = { id: 'dpl_Qualification', meta: { githubCommitSha: manifest.candidate.sha } };
  assert.doesNotThrow(() => assertOutlookTermsPilotDeployment(manifest, { ...deployment, env: Object.keys(environment) }));
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { ...deployment, env: [] }), /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'stage' }), /DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ONLY/);
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /DISPUTE_HANDOFF_CONTROLLER_QUALIFICATION_ONLY/);
  const build = {
    schemaVersion: 1, buildId: manifest.build.buildId, candidateSha: manifest.candidate.sha,
    sourceDigest: manifest.candidate.sourceDigest, lockDigest: manifest.candidate.lockDigest,
    artifactDigest: 'b'.repeat(64), controllerSha: manifest.controllerSha, node: manifest.build.node,
    qualityPassed: true, performancePassed: true,
  };
  const ready = { ...deployment, sha: manifest.candidate.sha, target: 'production', state: 'READY',
    buildId: build.buildId, artifactDigest: build.artifactDigest };
  const readPath = '/api/functions/termsReviewList';
  const smoke = async ({ manifest: qualified, staged }) => {
    const planned = qualified.selection.modules.includes('terms_management') && qualified.selection.normalRole;
    const reads = planned ? [{ module: 'terms_management', path: readPath, authenticated: true,
      status: 200, dataVerified: true }] : [];
    const desktopChecks = planned ? [{ module: 'terms_management', route: '/terms-management',
      rendered: true, businessSurface: true, contractRegister: true, dataSource: readPath }] : [];
    return { passed: true, deploymentId: staged.id, buildId: staged.buildId, login: true,
      restrictedAccess: true, normalRole: true, businessWrites: 0, modules: qualified.selection.modules,
      normalRoleEvidence: { reads, desktopChecks },
      monthlyOffice: { downloadVerified: true, tabsVerified: true, monthlyRowsVerified: true,
        hongKongCutoffVerified: true, outlinesVerified: true } };
  };
  const journal = new MemoryJournal();
  const provider = {
    async assertOwnership() {},
    async stage() {
      assertOutlookTermsPilotDeployment(manifest, { ...deployment, env: Object.keys(environment) });
      return ready;
    },
    async ready() { return ready; },
    async currentProduction() { return { id: manifest.previous.deploymentId }; },
  };
  const proof = await smoke({ manifest, staged: ready });
  assert.throws(() => assertSmokeProof({ ...proof, normalRoleEvidence: { ...proof.normalRoleEvidence, desktopChecks: [] } },
    manifest, ready), /TERMS_PILOT_DESKTOP_EVIDENCE_REQUIRED/);
  assert.throws(() => assertSmokeProof({ ...proof, normalRoleEvidence: { ...proof.normalRoleEvidence, reads: [] } },
    manifest, ready), /TERMS_PILOT_DESKTOP_EVIDENCE_REQUIRED/);
  const outcome = await stageRelease({ manifest, journal, provider, build, smoke, async verifyStageBaseline() {}, handoverQualification: true });
  assert.equal(outcome.state, 'ready_for_decision');
  assert.equal((await journal.read()).at(-1).payload.event, 'smoke.passed');
});
