import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { verifyStaffPaymentReporterPredecessor } from '../scripts/lib/rapid-release/trade-fx-dedicated-permission-lineage.mjs';
import { fixture as canonicalFixture } from './helpers/tradeFxCanonicalActivation.js';
import { promoteRelease } from '../scripts/lib/rapid-release/engine.mjs';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import {
  TRADE_FX_DEDICATED_REPORTER_PROFILE as profile, TRADE_FX_SIGNED_RUNTIME_PROFILE, STAFF_PAYMENT_REPORTER_PREDECESSOR,
  STEM_FIXED_STAFF_PAYMENT_BASELINE, STEM_FIXED_PAYMENT_LAYOUT_SOURCE, stemFixedPaymentLayoutReleaseId,
  retainsStaffPaymentReporter, activatesStaffPaymentReporter, requiresStaffPaymentStageBinding,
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

const staffPaymentSuccessorFixture = () => {
  const predecessor = STAFF_PAYMENT_REPORTER_PREDECESSOR;
  const candidate = { sha: '9'.repeat(40), sourceDigest: 'b'.repeat(64) };
  return {
    ...fixture(), candidate, previous: { sha: predecessor.sha, deploymentId: predecessor.deploymentId },
    reportingActorHash: predecessor.reportingActorHash, reporterConfigDigest: predecessor.reporterConfigDigest,
    releaseId: 'rapid-999999999999-fx-staff-payment',
    paths: ['api/_tradeCashValuationReportService.js', 'api/_tradeFxReportingSalesforce.js',
      'force-app/main/default/classes/FcosStaffPaymentReportRest.cls',
      'force-app/main/default/layouts/Payment__c-Payment Layout.layout-meta.xml', 'force-app/main/default/triggers/PaymentTrigger.trigger'],
    selection: { ...fixture().selection, salesforce: true },
    prerequisites: { adapter: 'salesforce-reviewed-manifest', plan: {
      staffPaymentOption1: { candidateSha: candidate.sha, sourceDigest: candidate.sourceDigest },
      backwardCompatible: true, deferSchemaDependentSmoke: false, salesforceFingerprint: 'c'.repeat(64),
      salesforceSourceTreeHash: 'd'.repeat(64), bootstrapFingerprint: 'e'.repeat(64),
    } },
  };
};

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

test('staff Payment successor retains the exact reporter lineage and keeps the additive report entry closed', () => {
  const m = staffPaymentSuccessorFixture();
  const binding = tradeFxRuntimeProfileBinding(m);
  assert.doesNotThrow(() => validateTradeFxRuntimeProfile(profile, m));
  assert.equal(binding.tradeFxReporterDigest, '1684bb98a1dbe7b4fd34895f575409da8b1b8a52bc1e21108863a0abe314e000');
  assert.ok(tradeFxRuntimeProfileArgs(m).includes('FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=false'));
  for (const change of [
    { previous: { ...m.previous, deploymentId: 'dpl_wrong' } },
    { reportingActorHash: 'f'.repeat(64) },
    { reporterConfigDigest: 'f'.repeat(64) },
    { releaseId: 'rapid-incorrect' },
    { paths: m.paths.slice(1) },
    { selection: { ...m.selection, database: true } },
    { prerequisites: { ...m.prerequisites, plan: { ...m.prerequisites.plan, deferSchemaDependentSmoke: true } } },
    { prerequisites: { ...m.prerequisites, plan: { ...m.prerequisites.plan, staffPaymentOption1: { candidateSha: m.candidate.sha } } } },
  ]) assert.throws(() => validateTradeFxRuntimeProfile(profile, { ...m, ...change }), /STAFF_PAYMENT_SUCCESSOR_SCOPE_INVALID/u);
});

test('staff Payment continuation requires the original completed native reporter cutover and signed read', async () => {
  const m = staffPaymentSuccessorFixture();
  const original = STAFF_PAYMENT_REPORTER_PREDECESSOR;
  const run = { id: 47611847764, repository: { id: 1278654816 }, actor: { id: 265701760, login: targets().account },
    head_branch: 'main', head_sha: 'd60dd605d13f7d1b36263c4ba6f7cfeea239ba4a', event: 'workflow_dispatch',
    path: '.github/workflows/fcos-rapid-release.yml', run_attempt: 1, status: 'completed', conclusion: 'success',
    display_title: `FCOS rapid resume ${original.manifestHash} ${original.sha}` };
  const identity = { deploymentId: original.deploymentId, buildId: original.buildId };
  const events = [
    [8321258436, 'approval.accepted', { ...identity, candidateSha: original.sha, manifestHash: original.manifestHash,
      reviewer: targets().account, runId: run.id, nativeReviewVerified: true, environment: 'fcos-production-release' }],
    [8321262264, 'promote.result', { outcome: 'applied', operationId: original.releaseId + '-promote',
      result: { id: original.deploymentId, sha: original.sha, buildId: original.buildId, manifestHash: original.manifestHash,
        target: 'production', state: 'READY', ...tradeFxRuntimeProfileBinding(m) } }],
    [8321318771, 'live.passed', { ...identity, observationMs: 300000, businessWrites: 0, tradeFxDedicatedReporter: {
      ...identity, phase: 'live', orgId: fcosSalesforceEnvironment('production').orgId, manifestHash: original.manifestHash,
      candidateSha: original.sha, actorHash: original.reportingActorHash, permissionScopeDigest: original.permissionScopeDigest,
      signedReadVerified: true, permissionsReadOnlyVerified: true, reportReadComplete: true, businessWrites: 0,
    } }],
    [8321318861, 'release.complete', { deploymentId: original.deploymentId }],
  ];
  function records(values) {
    let previousHash = null;
    return values.map(([id, event, data], sequence) => {
      const content = { schemaVersion: 1, kind: 'fcos_rapid_release_event', manifestHash: original.manifestHash,
        releaseId: original.releaseId, sequence, previousHash, event, data };
      previousHash = digest(content);
      return { id, payload: { ...content, recordHash: previousHash }, sha: original.sha, ref: original.sha,
        creator: { id: 41898282, login: 'github-actions[bot]' }, environment: 'fcos-release-journal-v1',
        task: 'fcos-release-journal', repository_url: 'https://api.github.com/repos/' + targets().repository };
    });
  }
  const read = (values, nativeRun = run) => verifyStaffPaymentReporterPredecessor({
    manifest: m, github: { read: async () => nativeRun, pages: async () => records(values) },
  });
  assert.equal((await read(events)).predecessorCompletionReceipt, 8321318861);
  await assert.rejects(read(events.slice(0, -1)), /DEDICATED_PERMISSION_LINEAGE_UNVERIFIED/u);
  await assert.rejects(read(events, { ...run, conclusion: 'failure' }), /DEDICATED_PERMISSION_LINEAGE_UNVERIFIED/u);
  const altered = structuredClone(events);
  altered[2][2].tradeFxDedicatedReporter.reportReadComplete = false;
  await assert.rejects(read(altered), /DEDICATED_PERMISSION_LINEAGE_UNVERIFIED/u);
});


test('compatibility staging cannot enter the promotion engine', async () => {
  const manifest = staffPaymentSuccessorFixture();
  let reads = 0;
  await assert.rejects(promoteRelease({ manifest, journal: { read() { reads++; } } }),
    /STAFF_PAYMENT_COMPATIBILITY_STAGE_ONLY/u);
  assert.equal(reads, 0);
});

function stemFixedCarryForwardManifest() {
  const pin = STEM_FIXED_STAFF_PAYMENT_BASELINE;
  return {
    ...fixture(), controllerSha: 'd'.repeat(40),
    candidate: { sha: pin.candidateSha },
    previous: { sha: pin.sha, deploymentId: pin.deploymentId },
    releaseId: pin.releaseId,
    reportingActorHash: STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
    reporterConfigDigest: STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
    selection: { salesforce: true, database: false, normalRole: true, modules: ['markets', 'cashflow_forecast'] },
    prerequisites: { adapter: 'stem-fixed-complete-source', plan: { staffPaymentCarryForward: true, backwardCompatible: true } },
    paths: ['force-app/main/default/lwc/fcbStemExtraCosts/fcbStemExtraCosts.html',
      'force-app/main/default/lwc/fcbStemExtraCosts/fcbStemExtraCosts.js', 'tests/stemExtraChargeFixedUnit.test.js'],
  };
}

test('the exact STEM Unit fix carries forward staff payment reads and cannot replay cutover', () => {
  const pin = STEM_FIXED_STAFF_PAYMENT_BASELINE;
  const m = stemFixedCarryForwardManifest();
  const hash = 'c'.repeat(64);
  const args = tradeFxRuntimeProfileArgs(m, hash);
  assert.ok(retainsStaffPaymentReporter(m));
  assert.ok(requiresStaffPaymentStageBinding(m));
  assert.equal(activatesStaffPaymentReporter(m), false);
  assert.ok(args.includes('FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true'));
  assert.ok(args.includes('FCOS_STAFF_PAYMENT_MANIFEST_HASH=' + hash));
  assert.ok(args.includes('FCOS_STAFF_PAYMENT_WORKFLOW_SHA=' + m.controllerSha));
  assert.throws(() => tradeFxRuntimeProfileArgs(m), /MANIFEST_HASH_REQUIRED/);
  for (const altered of [
    { candidate: { sha: pin.sha } }, { previous: { ...m.previous, deploymentId: 'dpl_other' } },
    { paths: [...m.paths, 'api/_tradeCashValuationReportService.js'] },
    { selection: { ...m.selection, modules: ['markets'] } },
    { prerequisites: { ...m.prerequisites, plan: { ...m.prerequisites.plan, staffPaymentOption1: {} } } },
  ]) assert.throws(() => validateTradeFxRuntimeProfile(profile, { ...m, ...altered }), /STEM_FIXED_STAFF_PAYMENT_CONTINUITY_SCOPE_INVALID/);
});

test('the scoped STEM bundle replacement preserves the staff-payment runtime and binds the exact mirror and closure', () => {
  const manifest = stemFixedCarryForwardManifest();
  const source = STEM_FIXED_PAYMENT_LAYOUT_SOURCE;
  const plan = { ...manifest.prerequisites.plan,
    salesforceSourceTreeHash: source.sourceTreeHash, salesforceFingerprint: source.fingerprint,
    stemFixedMirrorReceiptId: source.mirrorReceiptId, stemFixedPaymentLayoutClosureId: 21,
  };
  const replacement = { ...manifest, releaseId: stemFixedPaymentLayoutReleaseId,
    prerequisites: { adapter: 'stem-fixed-scoped-bundle', plan },
  };
  const replacementHash = 'e'.repeat(64);
  const args = tradeFxRuntimeProfileArgs(replacement, replacementHash);
  assert.deepEqual(tradeFxRuntimeProfileBinding(replacement), tradeFxRuntimeProfileBinding(manifest));
  assert.ok(args.includes('FCOS_STAFF_PAYMENT_MANIFEST_HASH=' + replacementHash));
  assert.ok(args.includes('FCOS_STAFF_PAYMENT_WORKFLOW_SHA=' + replacement.controllerSha));
  assert.equal(activatesStaffPaymentReporter(replacement), false);
  assert.throws(() => validateTradeFxRuntimeProfile(profile, { ...replacement,
    prerequisites: { ...manifest.prerequisites, plan },
  }), /STEM_FIXED_STAFF_PAYMENT_CONTINUITY_SCOPE_INVALID/);
  for (const change of [
    { salesforceSourceCommit: manifest.candidate.sha }, { salesforceSourceTreeHash: '0'.repeat(64) },
    { salesforceFingerprint: '0'.repeat(64) }, { stemFixedMirrorReceiptId: 40 },
    { stemFixedPaymentLayoutClosureId: undefined }, { stemFixedPaymentLayoutPreparationId: 22 },
    { stemFixedPreQatClosureId: 21 },
  ]) {
    assert.throws(() => validateTradeFxRuntimeProfile(profile, { ...replacement,
      prerequisites: { ...replacement.prerequisites, plan: { ...plan, ...change } },
    }), /STEM_FIXED_STAFF_PAYMENT_CONTINUITY_SCOPE_INVALID/);
  }
});
