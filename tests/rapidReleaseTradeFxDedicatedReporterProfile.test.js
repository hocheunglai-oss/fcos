import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fixture as canonicalFixture } from './helpers/tradeFxCanonicalActivation.js';
import { targets } from '../scripts/lib/rapid-release/contract.mjs';
import {
  TRADE_FX_DEDICATED_REPORTER_PROFILE as profile, TRADE_FX_SIGNED_RUNTIME_PROFILE,
  validateTradeFxRuntimeProfile, tradeFxRuntimeProfileArgs, tradeFxRuntimeProfileBinding,
  assertTradeFxRuntimeDeployment, assertTradeFxRuntimeContinuity, verifyTradeFxCanonicalActivation,
  usesTradeFxSignedRuntime, usesTradeFxDedicatedReporter, collectTradeFxStagedDenials,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const fixture = () => ({
  runtimeProfile: profile,
  candidate: { sha: '36a13b88687d6308d607ba8d29ddb597b2489990' },
  previous: { sha:'61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead', deploymentId:'dpl_CkxdTEzypv6R7L7HumJW6YvLrrAE' },
  selection: { salesforce:false, database:false, normalRole:true, modules:['markets'] },
  prerequisites:null, paths:['api/_tradeFxReportingSalesforce.js'],
  releaseId:'rapid-36a13b88687d-fx-dedicated-reporter',
  reportingActorHash:'a'.repeat(64), reporterConfigDigest:'b'.repeat(64),
});

test('dedicated cutover retains exact three-flag digest and binds separate nonsecret reporter configuration', () => {
  const m=fixture();
  validateTradeFxRuntimeProfile(profile,m);
  const signedEnvironment={FCOS_ENABLE_TRADE_CASH_COMPLETION_READ:'true',FCOS_ENABLE_TRADE_FX_RANGES:'true',FCOS_ENABLE_TRADE_FX_RUNTIME_PROOF:'true'};
  const oldDigest=createHash('sha256').update(JSON.stringify({profile:TRADE_FX_SIGNED_RUNTIME_PROFILE,environment:signedEnvironment})).digest('hex');
  const binding=tradeFxRuntimeProfileBinding(m);
  assert.equal(binding.tradeFxRuntimeDigest,oldDigest);
  assert.match(binding.tradeFxReporterDigest,/^[a-f0-9]{64}$/u);
  const args=tradeFxRuntimeProfileArgs(m);
  assert.ok(args.includes('FCOS_TRADE_FX_DEDICATED_REPORTER=true'));
  assert.ok(args.includes('FCOS_TRADE_FX_REPORTER_ACTOR_HASH='+m.reportingActorHash));
  assert.ok(args.includes('fcosRapidTradeFxReporterDigest='+binding.tradeFxReporterDigest));
  assert.ok(!args.join(' ').includes('CLIENT_ID') && !args.join(' ').includes('PRIVATE_KEY'));
  assert.equal(usesTradeFxSignedRuntime(m),false);
  assert.equal(usesTradeFxDedicatedReporter(m),true);
  assert.doesNotThrow(() => assertTradeFxRuntimeDeployment(m,binding));
  assert.throws(() => assertTradeFxRuntimeDeployment(m,{...binding,tradeFxReporterDigest:'0'.repeat(64)}));
  assert.throws(() => assertTradeFxRuntimeContinuity({runtimeProfile:undefined},binding),/TRADE_FX_ACTIVE_RUNTIME_WOULD_BE_LOST/);
  assert.throws(() => assertTradeFxRuntimeContinuity({runtimeProfile:undefined},{tradeFxReporterDigest:binding.tradeFxReporterDigest}),/TRADE_FX_ACTIVE_REPORTER_WOULD_BE_LOST/);
  assert.throws(() => assertTradeFxRuntimeContinuity({...m,reporterConfigDigest:'c'.repeat(64)},binding),/TRADE_FX_ACTIVE_REPORTER_WOULD_BE_LOST/);
});

test('dedicated cutover rejects mismatched source, baseline, scope and bindings', () => {
  const m=fixture();
  const invalid=[{...m,candidate:{sha:'0'.repeat(40)}},{...m,previous:{...m.previous,deploymentId:'dpl_wrong'}},
    {...m,reportingActorHash:'bad'},{...m,reporterConfigDigest:undefined},
    {...m,selection:{...m.selection,salesforce:true}},{...m,prerequisites:{}},
    {...m,staffAccessDigest:'a'.repeat(64)}];
  for (const value of invalid) assert.throws(() => validateTradeFxRuntimeProfile(profile,value));
});

test('dedicated live proof must bind deployment, build, actor, manifest and no writes', () => {
  const m=fixture(), staged={id:'dpl_test',buildId:'build'}, hash='c'.repeat(64);
  const proof={manifestHash:hash,deploymentId:staged.id,buildId:staged.buildId,actorHash:m.reportingActorHash,signedReadVerified:true,businessWrites:0};
  assert.doesNotThrow(() => verifyTradeFxCanonicalActivation(m,{tradeFxDedicatedReporter:proof},staged,hash));
  for (const patch of [{actorHash:'0'.repeat(64)},{deploymentId:'dpl_wrong'},{buildId:'wrong'},{manifestHash:'wrong'},{businessWrites:1},{signedReadVerified:false}])
    assert.throws(() => verifyTradeFxCanonicalActivation(m,{tradeFxDedicatedReporter:{...proof,...patch}},staged,hash),/TRADE_FX_DEDICATED_REPORTER_LIVE_UNVERIFIED/);
});


test('dedicated stage probes version 3 reporting readiness', async () => {
  const m={...fixture(),build:{buildId:'build'},targets:{origin:'https://fcos.example.com'}};
  const staged={id:'dpl_stage',url:'https://fcos-abcdef123-'+targets().team+'.vercel.app',...tradeFxRuntimeProfileBinding(m)};
  const denials=canonicalFixture().stagedDenials;
  const actual=await collectTradeFxStagedDenials({manifest:m,staged,fetchImpl:async(url,options)=>{
    if (url.pathname==='/api/salesforce/company-fx') {
      assert.deepEqual(JSON.parse(options.body),{version:3,purpose:'reporting-readiness',deploymentId:staged.id,buildId:'build',actorHash:'0'.repeat(64)});
      return {status:denials.callback.status,json:async()=>({code:denials.callback.code})};
    }
    return {status:denials.cashReport.status,json:async()=>({code:denials.cashReport.code})};
  }});
  assert.deepEqual(actual,denials);
});
