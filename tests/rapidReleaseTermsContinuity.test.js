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
