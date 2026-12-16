import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { TERMS_PILOT_RELEASE as pin, TRADE_FX_DEDICATED_REPORTER_PROFILE as runtimeProfile,
  STAFF_PAYMENT_REPORTER_PREDECESSOR as actor, tradeFxRuntimeProfileArgs,
  dedicatedReporterSchemaDigest, validateTradeFxRuntimeProfile } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';
import { pilotPlan } from '../scripts/lib/rapid-release/terms-pilot-adapter.mjs';

function pilot() {
  const adapterDigest = digest(readFileSync(new URL('../scripts/lib/rapid-release/terms-pilot-adapter.mjs',import.meta.url)));
  const selection = {normalRole:true,broad:true,database:true,salesforce:false,
    modules: ["admin","brokers","buyer_invoices","buyers_administrator","cashflow_forecast","dashboard","disputes","email_router","hedge_desk","incoming_payments","markets","master_contracts","pnl","review","settings","special_terms","terms_management","unofficial_compensation"]};
  return structuredClone({...pin,runtimeProfile,selection,reportingActorHash:actor.reportingActorHash,
    reporterConfigDigest:actor.reporterConfigDigest,prerequisites:{adapter:'terms-pilot-migration',adapterDigest,plan:pilotPlan()}});
}
test('pilot binds exact source, lock, predecessor, reporting configuration and migration',()=>{
  const m=pilot();
  const args=tradeFxRuntimeProfileArgs(m,digest(m));
  assert.equal(args.filter(x=>x==='FCOS_TERMS_MODE=pilot').length,1);
  assert.equal(args.filter(x=>/^FCOS_TERMS_MANAGER_SHA256=[a-f0-9]{64}$/.test(x)).length,1);
  assert.ok(args.includes('FCOS_TRADE_FX_DEDICATED_REPORTER=true'));
  assert.ok(args.includes('FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true'));
  for(const mutate of [x=>x.candidate.lockDigest='0'.repeat(64),x=>x.candidate.sourceDigest='0'.repeat(64),
    x=>x.previous.schemaDigest='0'.repeat(64),x=>x.previous.configurationDigest='0'.repeat(64),
    x=>x.previous.deploymentId='dpl_wrong',x=>x.selection.modules.pop(),x=>x.paths.push('other'),
    x=>x.prerequisites.plan.deferredModules.push('dashboard'),x=>x.prerequisites.adapterDigest='0'.repeat(64),
    x=>x.reporterConfigDigest='0'.repeat(64),x=>x.reportingActorHash='0'.repeat(64)]){
    const changed=pilot(); mutate(changed);
    assert.throws(()=>validateTradeFxRuntimeProfile(runtimeProfile,changed),/TERMS_PILOT_REPORTER_SCOPE_INVALID/);
  }
  assert.equal(dedicatedReporterSchemaDigest(m,'pre-prerequisites',digest(m)),pin.previous.schemaDigest);
  assert.throws(()=>dedicatedReporterSchemaDigest(m,'promote',digest(m)),/READBACK_REQUIRED/);
});

import { assertRecordedStageProof, assertSmokeProof } from '../scripts/lib/rapid-release/engine.mjs';

test('Terms stage reuse and promotion require the bound pre-migration receipt, then full smoke', () => {
  const manifest = { ...pilot(), build: { buildId: 'b'.repeat(64) } };
  const staged = { id: 'dpl_pilot' };
  const proof = {
    passed: true, mode: 'pre_bootstrap', manifestHash: digest(manifest), deploymentId: staged.id,
    buildId: manifest.build.buildId, isolationVerified: true, normalRole: true, businessWrites: 0,
    bootstrapFingerprint: manifest.prerequisites.plan.bootstrapFingerprint,
    deferredChecks: ['terms_management'],
    completedModules: manifest.selection.modules.filter(name => name !== 'terms_management'),
    completedChecks: ['runtime_identity', 'authenticated_login', 'authentication_denials', 'request_isolation'],
    tradeFxStagedDenials: {
      callback: { status: 404, code: 'SALESFORCE_COMPANY_FX_UNAVAILABLE' },
      cashReport: { status: 403, code: 'FCOS_DEPLOYMENT_READ_ONLY' },
    },
  };
  const check = receipt => assertRecordedStageProof(receipt, manifest, staged, true, false);
  assert.doesNotThrow(() => check(proof));
  for (const change of [{ manifestHash: '0'.repeat(64) }, { deploymentId: 'another' },
    { deferredChecks: ['dashboard'] }, { completedModules: [] }, { normalRole: false },
    { tradeFxStagedDenials: undefined }, { businessWrites: 1 }, { isolationVerified: false }]) {
    assert.throws(() => check({ ...proof, ...change }), /PREBOOTSTRAP_STAGE_PROOF_REQUIRED|TRADE_FX_STAGE_DENIALS_UNVERIFIED/);
  }
  assert.throws(() => assertRecordedStageProof(proof, manifest, staged, false, false));
  assert.throws(() => assertSmokeProof(proof, manifest, staged, { afterPrerequisites: true }));
  assert.notEqual(manifest.releaseId, 'rapid-1fc5a12704c3-terms-pilot');
});
