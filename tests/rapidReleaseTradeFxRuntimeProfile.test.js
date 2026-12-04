import { rapidReleaseMain } from '../scripts/rapid-release.mjs';
import { bindReviewedTradeFxRates } from '../scripts/lib/rapid-release/trade-fx-reviewed-rates.mjs';
import { collectCashWitness } from '../scripts/lib/rapid-release/trade-fx-cash-witness.mjs';
import { collectSignedRuntimeReadiness, readSignedRuntimeReadiness, buildSignedRuntimeReadinessApex, tradeFxRuntimeActorHash } from '../scripts/lib/rapid-release/trade-fx-signed-runtime-readiness.mjs';
import { tradeFxReportingReadinessVerifier } from '../scripts/lib/rapid-release/trade-fx-reporting-readiness.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { collectCanonicalValuation } from '../scripts/lib/rapid-release/trade-fx-canonical-valuation-probe.mjs';
import { fixture as canonicalFixture } from './helpers/tradeFxCanonicalActivation.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createManifest, digest, targets, validateManifest } from '../scripts/lib/rapid-release/contract.mjs';
import { stageRelease, promoteRelease, ensureTradeFxReportingGrant, ensureTradeFxStaffGrants, recordTradeFxLiveReadiness, recordTradeFxFinanceWait, reuseTradeFxFinanceObservation, ensureTradeFxEntryActivation, completeTradeFxCashWitness } from '../scripts/lib/rapid-release/engine.mjs';
import { MemoryJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { vercelProvider } from '../scripts/lib/rapid-release/providers.mjs';
import { assertTradeFxSignedPredecessorClosure, requireTradeFxSignedPredecessorClosure } from '../scripts/lib/rapid-release/trade-fx-successor-closure.mjs';
import {
  collectTradeFxStagedDenials, requireTradeFxStageDenials, verifyTradeFxCanonicalActivation, requireTradeFxRuntimeAdmission, TRADE_FX_RUNTIME_PROFILE, tradeFxRuntimeProfileArgs,
  tradeFxRuntimeProfileBinding, TRADE_FX_SIGNED_RUNTIME_PROFILE, requireSignedTradeFxLiveReadiness,
  TRADE_FX_STEM_SUCCESSOR_RUNTIME_PROFILE, tradeFxSignedPredecessor,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const sha='8fc6311930ecab74dd700fe11055a808901cdf7c';
const signedSha='4648286713f1b5fa1631dfe8c53ba73766737372';
const previousSha='bd667b5bedad905101f31a7e2152ee15d1dd26a8';
const sha256='a'.repeat(64);
const pins=targets();
function inputs() {
  return {
    candidate:{sha,sourceDigest:sha256,lockDigest:sha256}, controllerSha:'b'.repeat(40),
    previous:{sha:previousSha, deploymentId:'dpl_fixtureOld',configurationDigest:sha256,schemaDigest:sha256},
    paths:['force-app/main/default/classes/FcosCompanyFxRateService.cls'],
    prerequisites:{adapter:'salesforce-reviewed-manifest',adapterDigest:sha256,plan:{}},
    publicEnvironment:{ VITE_SUPABASE_URL:'https://'+pins.supabaseProject+'.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_'+'x'.repeat(30) },
    releaseId:'rapid-trade-fx-runtime-fixture',now:'2026-12-01T00:00:00.000Z',
  };
}

function manifest(profile = TRADE_FX_RUNTIME_PROFILE) {
  const input=inputs();
  if (profile===TRADE_FX_SIGNED_RUNTIME_PROFILE) {
    input.candidate.sha=signedSha;
    input.reportingActorHash=tradeFxRuntimeActorHash(canonicalFixture().expected.runtimeActorId);
    input.staffAccessDigest='e'.repeat(64);
    input.reviewedRateCases=bindReviewedTradeFxRates(canonicalFixture().expected.cases);
  }
  return createManifest({...input,runtimeProfile:profile});
}

function build(m) {
  return {schemaVersion:1,buildId:m.build.buildId,candidateSha:sha,sourceDigest:sha256,lockDigest:sha256,
    artifactDigest:sha256,controllerSha:m.controllerSha,qualityPassed:true,performancePassed:true,node:process.version};
}

function stemSuccessorInputs() {
  const input = inputs();
  const paths = [
    ...['fcbEditStemLineItemModal', 'fcosTradeCurrencyEditor'].flatMap(bundle =>
      ['css', 'html', 'js'].map(extension => `force-app/main/default/lwc/${bundle}/${bundle}.${extension}`)),
    'manifest/stem-line-inline-fx-layout.xml', 'manifest/stem-line-inline-fx-native.xml',
    'manifest/stem-line-inline-fx-reviewed-release.json', 'tests/salesforceTradeCurrencyFixtureEditor.test.js',
  ].sort();
  return {
    ...input, paths, runtimeProfile: TRADE_FX_STEM_SUCCESSOR_RUNTIME_PROFILE,
    candidate: { ...input.candidate, sha: 'cfc000d18e492c6cff095ea8afc177b56bdb098c' },
    previous: { ...input.previous, sha: tradeFxSignedPredecessor.sha, deploymentId: tradeFxSignedPredecessor.deploymentId },
    prerequisites: { ...input.prerequisites, plan: {
      backwardCompatible: true,
      salesforceManifestPath: 'manifest/stem-line-inline-fx-layout.xml',
      salesforceReviewPath: 'manifest/stem-line-inline-fx-reviewed-release.json',
      salesforceFingerprint: 'b9678e762c61ef61bed9fd3b61c34c5a529e2b42662cc4b1e190af2db8370127',
      salesforceSourceTreeHash: '48da55ee03628a6ef7bc44f357bf6cf964a525d4720c078c0ba3d4770c7dce45',
    } },
  };
}

test('STEM successor pins the exact candidate, reviewed plan and predecessor while carrying only the three live flags', () => {
  const input = stemSuccessorInputs();
  const m = createManifest(input);
  assert.equal(validateManifest(m), digest(m));
  assert.deepEqual(tradeFxRuntimeProfileArgs(m).slice(0, 6), tradeFxRuntimeProfileArgs(manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE)).slice(0, 6));
  assert.deepEqual(m.authorization.actions, ['prerequisites', 'promote', 'verify', 'compatible_rollback']);
  for (const changed of [
    { candidate: { ...input.candidate, sha: sha } },
    { previous: { ...input.previous, deploymentId: 'dpl_different' } },
    { paths: [...input.paths, 'api/_salesforceCompanyFx.js'] },
    { prerequisites: { ...input.prerequisites, plan: { ...input.prerequisites.plan, salesforceFingerprint: sha256 } } },
    { prerequisites: { ...input.prerequisites, plan: { ...input.prerequisites.plan, deferSchemaDependentSmoke: true } } },
    { prerequisites: { ...input.prerequisites, plan: { ...input.prerequisites.plan, paymentRepair: {} } } },
  ]) {
    assert.throws(() => createManifest({ ...input, ...changed }), /TRADE_FX_STEM_SUCCESSOR_SCOPE_INVALID/u);
  }
  assert.throws(() => createManifest({ ...input, runtimeProfile: undefined }), /TRADE_FX_STEM_SUCCESSOR_PROFILE_REQUIRED/u);
  assert.throws(() => createManifest({
    ...input, runtimeProfile: undefined, candidate: { ...input.candidate, sha },
    previous: { ...input.previous, sha: input.candidate.sha, deploymentId: 'dpl_stemSuccessor' },
  }), /TRADE_FX_STEM_SUCCESSOR_PROFILE_REQUIRED/u);
  assert.doesNotThrow(() => validateManifest(manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE)));
  assert.throws(() => createManifest({ ...input, staffAccessDigest: sha256 }), /TRADE_FX_STAFF_ACCESS_BINDING_INVALID/u);
});

test('STEM successor requires exact staged FX denials and predecessor cash closure before any go-live effects', async () => {
  const input = stemSuccessorInputs();
  const m = createManifest(input);
  const manifestHash = digest(m);
  const previous = {
    ...tradeFxSignedPredecessor, id: m.previous.deploymentId,
    tradeFxRuntimeDigest: tradeFxRuntimeProfileBinding(manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE)).tradeFxRuntimeDigest,
  };
  const staged = {
    id: 'dpl_stemSuccessor', url: 'https://fcos-abcdefghi-hocheunglai-6535s-projects.vercel.app', state: 'READY', target: 'production',
    sha: m.candidate.sha, buildId: m.build.buildId, artifactDigest: sha256, manifestHash,
    ...tradeFxRuntimeProfileBinding(m),
  };
  const releaseBuild = { ...build(m), candidateSha: m.candidate.sha };
  const journal = new MemoryJournal();
  const calls = [];
  let live = { ...previous, manifestHash: sha256 };
  const provider = {
    currentProduction: async () => live,
    assertOwnership: async () => {},
    verifyApproval: async () => {},
    stage: async () => { calls.push('stage'); return staged; },
    ready: async () => staged,
    promote: async () => { calls.push('promote'); live = staged; return staged; },
  };
  const stageDenials = await collectTradeFxStagedDenials({ manifest: m, staged, fetchImpl: async (url, request) => {
    if (url.pathname === '/api/salesforce/company-fx') {
      assert.deepEqual(JSON.parse(request.body), { version: 3, purpose: 'reporting-readiness',
        deploymentId: staged.id, buildId: m.build.buildId, actorHash: '0'.repeat(64) });
      return Response.json({ code: 'SALESFORCE_COMPANY_FX_UNAVAILABLE' }, { status: 404 });
    }
    return Response.json({ code: 'FCOS_DEPLOYMENT_READ_ONLY' }, { status: 403 });
  } });
  const smoke = async () => ({ passed: true, deploymentId: staged.id, buildId: m.build.buildId,
    login: true, restrictedAccess: true, normalRole: true, businessWrites: 0, modules: m.selection.modules,
    tradeFxStagedDenials: stageDenials });
  const stage = () => stageRelease({ manifest: m, journal, provider, build: releaseBuild, smoke, verifyStageBaseline: async () => {} });
  await assert.rejects(stage(), /TRADE_FX_STEM_PREDECESSOR_CHANGED/u);
  assert.deepEqual(calls, []);
  live = previous;
  assert.equal((await stage()).state, 'ready_for_decision');
  assert.deepEqual(calls, ['stage']);

  const approval = {
    manifestHash, candidateSha: m.candidate.sha, buildId: m.build.buildId, deploymentId: staged.id,
    previousDeploymentId: m.previous.deploymentId, environment: 'fcos-production-release', reviewer: targets().account,
    nativeReviewVerified: true, runId: 1, approvedAt: new Date().toISOString(),
  };
  const args = { manifest: m, journal, provider, approval, smoke,
    prerequisites: async () => { calls.push('prerequisites'); return { passed: true, backwardCompatible: true, manifestHash }; },
    observe: async () => ({ passed: true, deploymentId: staged.id, buildId: m.build.buildId, observationMs: 300000, businessWrites: 0 }),
    withTradeFxEntrySettings: () => assert.fail('The successor cannot write FX entry settings or staff grants'),
    withTradeFxReportingGrant: () => assert.fail('The successor cannot assign reporting grants'),
    verifyTradeFxCashWitness: () => assert.fail('Only the original signed release may produce the cash witness'),
  };
  const uncontrolled = createManifest({ ...input, candidate: { ...input.candidate, sha }, runtimeProfile: undefined });
  await assert.rejects(promoteRelease({ ...args, manifest: uncontrolled }),
    /TRADE_FX_STEM_SUCCESSOR_PROFILE_REQUIRED/u);
  await assert.rejects(promoteRelease(args), /TRADE_FX_STEM_PREDECESSOR_CASH_CLOSURE_REQUIRED/u);
  const pending = () => requireTradeFxSignedPredecessorClosure({ pages: async path => {
    assert.match(path, new RegExp('sha=' + tradeFxSignedPredecessor.sha, 'u'));
    return [];
  } });
  await assert.rejects(promoteRelease({ ...args, verifyTradeFxPredecessorClosure: pending }),
    /TRADE_FX_STEM_PREDECESSOR_CASH_CLOSURE_REQUIRED/u);
  assert.deepEqual(calls, ['stage']);
  assert.equal((await journal.read()).some(row => row.payload.event === 'prerequisites.intent'), false);

  staged.manifestHash = sha256;
  await assert.rejects(promoteRelease({ ...args, verifyTradeFxPredecessorClosure: async () => {} }),
    /TRADE_FX_RUNTIME_DEPLOYMENT_BINDING_MISMATCH/u);
  staged.manifestHash = manifestHash;
  const result = await promoteRelease({ ...args, verifyTradeFxPredecessorClosure: async () => {} });
  assert.equal(result.state, 'complete');
  assert.deepEqual(calls, ['stage', 'prerequisites', 'promote']);
  assert.equal((await journal.read()).some(row => row.payload.event.startsWith('trade_fx.')), false);
});

test('cash closure requires the ordered signed witness and its identical live observation', () => {
  const signedManifest = manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE);
  const pin = { ...tradeFxSignedPredecessor, manifestHash: digest(signedManifest), buildId: signedManifest.build.buildId };
  const approval = { manifestHash: pin.manifestHash, buildId: pin.buildId, deploymentId: pin.deploymentId,
    nativeReviewVerified: true, runId: pin.runId };
  const entry = { outcome: 'applied', result: { entryEnabled: true, legacySettingsPreserved: true, businessWrites: 0 } };
  const witness = { manifestHash: pin.manifestHash, buildId: pin.buildId, deploymentId: pin.deploymentId,
    actorHash: signedManifest.reportingActorHash, entryReceiptHash: digest(entry), witnessDigest: sha256,
    cashReportVerified: true, businessWrites: 0 };
  const live = { passed: true, deploymentId: pin.deploymentId, buildId: pin.buildId, observationMs: 300000,
    businessWrites: 0, tradeFxCashWitness: witness };
  const chain = [
    ['release.prepared', { manifest: signedManifest }], ['approval.accepted', approval], ['trade_fx.entry_activation.result', entry],
    ['trade_fx.cash_witness_verified', witness], ['live.passed', live], ['release.complete', { deploymentId: pin.deploymentId }],
  ].map(([event, data]) => ({ payload: { event, data } }));
  assert.doesNotThrow(() => assertTradeFxSignedPredecessorClosure(chain, pin));
  for (const altered of [
    chain.slice(0, 3), [chain[0], chain[1], chain[2], chain[4], chain[3], chain[5]],
    [...chain, chain[5]], [...chain.slice(0, 5), { payload: { ...chain[5].payload, data: { deploymentId: 'dpl_wrong' } } }],
  ]) {
    assert.throws(() => assertTradeFxSignedPredecessorClosure(altered, pin), /TRADE_FX_STEM_PREDECESSOR_CASH_CLOSURE_REQUIRED/u);
  }
});

test('cash witness verifies the exact live alias before and after one native read', async () => {
  const m=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE);
  const live={id:'dpl_fixtureLive',buildId:m.build.buildId,sha:m.candidate.sha,...tradeFxRuntimeProfileBinding(m)};
  const nonce='1'.repeat(32);
  const witnessDigest='2'.repeat(64);
  const cashEventId='a00000000000001AAA';
  let calls=[];
  let changeAfterProbe=false;
  const provider={ async currentProduction() {
    calls.push('alias');
    return changeAfterProbe && calls.length>1 ? {...live,id:'dpl_Other'} : live;
  } };
  const runProbe=async ({apex})=>{
    calls.push('probe');
    assert.ok(apex.includes(cashEventId));
    const proof={nonce,digest:witnessDigest,body:{ok:true,version:3,purpose:'reporting-witness',requestId:nonce,
      deploymentId:live.id,buildId:live.buildId,commit:live.sha,actorHash:m.reportingActorHash,
      orgId:fcosSalesforceEnvironment('production').orgId,witnessDigest,cashReportVerified:true,businessWrites:0}};
    return {status:0,result:{compiled:true,success:true,
      logs:'|USER_DEBUG|[23]|ERROR|FCOS_CANONICAL_CASH_WITNESS='+JSON.stringify(proof)}};
  };
  const args={manifest:m,staged:live,provider,runProbe,cashEventId};
  const result=await collectCashWitness(args);
  assert.equal(result.manifestHash,digest(m));
  assert.equal(result.witnessDigest,witnessDigest);
  assert.equal(JSON.stringify(result).includes(cashEventId),false);
  assert.deepEqual(calls,['alias','probe','alias']);
  calls=[];
  changeAfterProbe=true;
  await assert.rejects(collectCashWitness(args), /TRADE_FX_CASH_WITNESS_UNVERIFIED/u);
  assert.deepEqual(calls,['alias','probe','alias']);
});

test('binds only the reviewed runtime settings without altering build or ordinary manifest', () => {
  const legacy=createManifest(inputs());
  const configured=manifest();
  assert.equal(Object.hasOwn(legacy,'runtimeProfile'),false);
  assert.deepEqual(tradeFxRuntimeProfileArgs(legacy),[]);
  assert.deepEqual(configured.build,legacy.build);
  assert.notEqual(validateManifest(configured),validateManifest(legacy));
  const args=tradeFxRuntimeProfileArgs(configured);
  assert.deepEqual(args.slice(0,4),['--env','FCOS_ENABLE_TRADE_CASH_COMPLETION_READ=true','--env','FCOS_ENABLE_TRADE_FX_RANGES=true']);
  assert.equal(args[4],'--meta');
  assert.equal(args[5],'fcosRapidTradeFxRuntimeDigest='+tradeFxRuntimeProfileBinding(configured).tradeFxRuntimeDigest);
  assert.ok(!args.includes('--build-env'));
});

test('blocks arbitrary settings and the original or unreviewed candidate path', () => {
  assert.throws(()=>manifest({FCOS_ENABLE_TRADE_FX_RANGES:'true',VERCEL_TOKEN:'secret'}),/TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID/);
  assert.throws(()=>manifest(null),/TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID/);
  assert.throws(()=>createManifest({...inputs(),previous:{...inputs().previous,sha:'c'.repeat(40)},
    runtimeProfile:TRADE_FX_RUNTIME_PROFILE}),/TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID/);
  assert.throws(()=>createManifest({...inputs(),candidate:{...inputs().candidate,sha:'c'.repeat(40)},
    runtimeProfile:TRADE_FX_RUNTIME_PROFILE}),/TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID/);
  assert.throws(()=>createManifest({...inputs(),paths:['src/pages/Dashboard.jsx'],prerequisites:null,
    runtimeProfile:TRADE_FX_RUNTIME_PROFILE}),/TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID/);
  assert.throws(()=>validateManifest({...manifest(),runtimeEnvironment:{FCOS_ENABLE_TRADE_FX_RANGES:'false'}}),/MANIFEST_CHANGED/);
});

test('admits the corrected buyer PDF only with the exact successor Salesforce review', () => {
  const previousSigned = manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE);
  const corrected = {
    ...inputs(),
    candidate: {
      ...inputs().candidate,
      sha: '20e5035ca645e20eeffb08614baa32de7c004aaf',
    },
    runtimeProfile: TRADE_FX_SIGNED_RUNTIME_PROFILE,
    reportingActorHash: previousSigned.reportingActorHash,
    staffAccessDigest: previousSigned.staffAccessDigest,
    reviewedRateCases: previousSigned.reviewedRateCases,
  };
  const plan = {
    salesforceFingerprint: '48e3ca4e239df286ed2745775f698f44beb5e3d857fae5b1e1c0ce9353fac8fa',
    salesforceSourceTreeHash: '21a28e107a473a4ea6d0ef6e3deb01c12011127aeeea5a8d879ed2c7793ae11e',
  };
  corrected.prerequisites.plan = plan;
  const verified = createManifest(corrected);
  assert.equal(verified.candidate.sha, corrected.candidate.sha);
  assert.deepEqual(tradeFxRuntimeProfileBinding(verified), tradeFxRuntimeProfileBinding(previousSigned));
  assert.notEqual(verified.build.buildId, previousSigned.build.buildId);
  for (const key of Object.keys(plan)) {
    const changed = { ...corrected, prerequisites: { ...corrected.prerequisites, plan: { ...plan, [key]: 'c'.repeat(64) } } };
    assert.throws(() => createManifest(changed), /TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID/u);
  }
});

test('binds the QAT fixture successor to its exact source and a recovery locator', () => {
  const previousSigned = manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE);
  const source = inputs();
  const recoveryPlan = {
    salesforceFingerprint: '82c1f8002d39c35a9af353b0e79318bfbd17ea91d772e38c7d65a5574f1195d8',
    salesforceSourceTreeHash: '9f9bae5b0a61da268f2f5cd8b5d111873a5877c2b67ae4858823be1dca73028f',
    invoiceQatFixtureRecoveryReceiptId: 123,
  };
  const successor = {
    ...source,
    candidate: {...source.candidate,sha:'16c0857eef558febed8b5db9b8b6dfb121e30cb2'},
    runtimeProfile: TRADE_FX_SIGNED_RUNTIME_PROFILE,
    reportingActorHash: previousSigned.reportingActorHash,
    staffAccessDigest: previousSigned.staffAccessDigest,
    reviewedRateCases: previousSigned.reviewedRateCases,
    prerequisites: {...source.prerequisites,plan:recoveryPlan},
  };
  assert.deepEqual(tradeFxRuntimeProfileBinding(createManifest(successor)), tradeFxRuntimeProfileBinding(previousSigned));
  for (const plan of [
    {...recoveryPlan,invoiceQatFixtureRecoveryReceiptId:0},
    {...recoveryPlan,salesforceFingerprint:'c'.repeat(64)},
    {...recoveryPlan,salesforceSourceTreeHash:'c'.repeat(64)},
  ]) assert.throws(() => createManifest({...successor,prerequisites:{...successor.prerequisites,plan}}),
    /TRADE_FX_RUNTIME_PROFILE_SCOPE_INVALID/u);
});

test('does not start protected staging or promotion without an admitted runtime verifier', async () => {
  const m=manifest();
  const journal=new MemoryJournal();
  const provider={ async assertOwnership() { assert.fail('provider reached before admission'); } };
  await assert.rejects(stageRelease({manifest:m,journal,provider,build:build(m)}),/TRADE_FX_RUNTIME_ACTIVATION_NOT_ADMITTED/);
  await assert.rejects(promoteRelease({manifest:m,journal,provider}),/TRADE_FX_RUNTIME_ACTIVATION_NOT_ADMITTED/);
  assert.deepEqual(journal.records,[]);
});

test('requires a phase-specific admission with exact release identity and zero writes', async () => {
  const m=manifest();
  const manifestHash=digest(m);
  const proof={manifestHash,observedAt:new Date().toISOString(),phase:'stage',profile:m.runtimeProfile,...tradeFxRuntimeProfileBinding(m),candidateSha:sha,buildId:m.build.buildId,
    previousDeploymentId:m.previous.deploymentId,businessWrites:0};
  await requireTradeFxRuntimeAdmission({manifest:m,manifestHash,phase:'stage',verify:async()=>proof});
  for(const changed of [{phase:'promote'},{candidateSha:previousSha},{buildId:sha256},{previousDeploymentId:'dpl_other'},
      {businessWrites:1},{tradeFxRuntimeDigest:sha256},{manifestHash:sha256},
      {observedAt:'invalid'},{observedAt:new Date(Date.now()-61_000).toISOString()}]) {
    await assert.rejects(requireTradeFxRuntimeAdmission({manifest:m,manifestHash,phase:'stage',verify:async()=>({...proof,...changed})}),
      /TRADE_FX_RUNTIME_ACTIVATION_NOT_ADMITTED/);
  }
});

test('submits only one unaliased runtime-scoped build and checks adoption metadata on original readback', async () => {
  const m=manifest();
  const desired=tradeFxRuntimeProfileBinding(m).tradeFxRuntimeDigest;
  const directory=mkdtempSync(join(tmpdir(),'fcos-test-trade-runtime-'));
  try {
    mkdirSync(join(directory,'.vercel'),{recursive:true});
    writeFileSync(join(directory,'.vercel/project.json'),JSON.stringify({projectId:pins.projectId,orgId:pins.teamId}));
    const operationId=m.releaseId+'-stage', manifestHash=digest(m);
    const id='dpl_exactWire';
    const meta={githubCommitSha:sha,fcosRapidBuildId:m.build.buildId,fcosRapidArtifactDigest:sha256,
      fcosRapidOperationId:operationId,fcosRapidManifestHash:manifestHash,fcosRapidTradeFxRuntimeDigest:desired};
    const writes=[];
    const execute=(cmd,args)=>{
      assert.equal(cmd,'vercel');
      assert.ok(args.includes('--scope')&&args.includes(pins.team));
      if(args[0]==='--version') return 'Vercel CLI 68.2.0';
      if(args[0]==='whoami') return pins.vercelAccount;
      if(args[0]==='deploy') {writes.push(args);return 'https://exact-wire-fixture.vercel.app';}
      assert.equal(args[0],'api');
      if(args[1].startsWith('/v9/projects/')) return JSON.stringify({id:pins.projectId,accountId:pins.teamId,autoAssignCustomDomains:false});
      if(args[1].startsWith('/v6/deployments?')) return JSON.stringify({deployments:[{uid:id,meta}]});
      assert.ok(args[1].startsWith('/v13/deployments/'+id+'?'));
      return JSON.stringify({id,projectId:pins.projectId,ownerId:pins.teamId,target:'production',
        url:'exact-wire-fixture.vercel.app',readyState:'READY',meta});
    };
    const provider=vercelProvider({manifest:m,env:{VERCEL_TOKEN:'fixture'},outputDirectory:directory,execute,ownershipVerifier:async()=>{}});
    await provider.assertOwnership({phase:'stage'});
    const result=await provider.stage({build:build(m),operationId,manifestHash});
    assert.equal(result.tradeFxRuntimeDigest,desired);
    assert.equal(writes.length,1);
    for(const option of ['--prebuilt','--prod','--skip-domain','FCOS_ENABLE_TRADE_FX_RANGES=true',
      'FCOS_ENABLE_TRADE_CASH_COMPLETION_READ=true','fcosRapidTradeFxRuntimeDigest='+desired]) assert.ok(writes[0].includes(option));
    const query={phase:'stage',operationId,manifestHash,request:{candidateSha:sha,buildId:m.build.buildId}};
    assert.equal((await provider.discover(query)).result.id,id);
    delete meta.fcosRapidTradeFxRuntimeDigest;
    await assert.rejects(provider.discover(query),/TRADE_FX_RUNTIME_DEPLOYMENT_BINDING_MISMATCH/);
    assert.equal(writes.length,1);
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
});

test('verifies canonical readback and excludes private evidence from the journal',()=>{
  const m=manifest(), staged={id:'dpl_ready'};
  const evidence=canonicalFixture();
  Object.assign(evidence.expected,{candidateSha:sha,deploymentId:staged.id,buildId:m.build.buildId});
  Object.assign(evidence.liveBefore,{sha,id:staged.id,buildId:m.build.buildId});
  Object.assign(evidence.liveAfter,evidence.liveBefore);
  Object.assign(evidence.canonicalCashReport,{deploymentId:staged.id,buildId:m.build.buildId});
  const binding={manifestHash:digest(m),...tradeFxRuntimeProfileBinding(m)};
  const check=readback=>verifyTradeFxCanonicalActivation(m,{passed:true,tradeFxCanonicalReadback:readback},staged,digest(m),evidence.stagedDenials);
  assert.deepEqual(check({binding,evidence}),{passed:true,tradeFxCanonical:{
    tradeFxRuntimeDigest:binding.tradeFxRuntimeDigest,canonicalValuationCases:3,crossOwnerReportCases:1,
    observedBeforeBusinessEntry:true,writesAuthorized:false,
  }});
  assert.throws(()=>check({binding:{...binding,manifestHash:sha256},evidence}),/TRADE_FX_CANONICAL_ACTIVATION_UNVERIFIED/);
  evidence.report.rows=[];
  assert.throws(()=>check({binding,evidence}),/TRADE_FX_CANONICAL_ACTIVATION_UNVERIFIED/);
});

test('signed valuation collector guards the alias and verifies one redacted native receipt',async()=>{
  const m=manifest(), staged={id:'dpl_ready'};
  const evidence=canonicalFixture();
  const alias={id:staged.id,sha,buildId:m.build.buildId};
  const calls=[];
  const readback={
    manifest:m,staged,cases:evidence.expected.cases,
    provider:{ async currentProduction() { calls.push('alias'); return alias; } },
    authenticate({onlyProductionForSigningRead,requireMirrorCredential}) {
      assert.equal(onlyProductionForSigningRead,true);
      assert.equal(requireMirrorCredential,false);
      calls.push('authenticate');
      return { example:'fixture' };
    },
    makeSalesforce:()=>({async verifyIdentity(org) {
      assert.equal(org.orgId,evidence.expected.orgId);
      calls.push('verify');
    }}),
    execute(command,args,options){
      assert.equal(command,'sf');
      assert.ok(args.includes('source-salesforce'));
      assert.equal(options.stdio[2],'pipe');
      calls.push('native');
      return JSON.stringify({status:0,result:{compiled:true,success:true,
        logs:'10:12:00.0 (1)|USER_DEBUG|[1]|ERROR|FCOS_CANONICAL_V2_ACTIVATION_PROBE='+JSON.stringify(evidence.valuation)}});
    },
  };
  const collected=await collectCanonicalValuation(readback);
  assert.deepEqual(collected.valuation,evidence.valuation);
  assert.deepEqual(calls,['alias','authenticate','verify','native','alias']);
  await assert.rejects(collectCanonicalValuation({...readback,provider:{async currentProduction(){
    return {...alias,id:'dpl_wrong'};
  }},authenticate(){ assert.fail('authentication before alias verification'); }}));
  await assert.rejects(collectCanonicalValuation({...readback,execute(){ throw new Error('protected example'); }}),
    error => error.message === 'TRADE_FX_SIGNED_VALUATION_UNVERIFIED');
});

test('staging proves canonical-only routes before any application authentication',async()=>{
  const m=manifest();
  const staged={url:'https://fcos-abcdef123-'+pins.team+'.vercel.app',...tradeFxRuntimeProfileBinding(m)};
  const denials=canonicalFixture().stagedDenials;
  const bypass='A'.repeat(32);
  const requests=[];
  function mockRead(cash) {
    return async (url,options)=>{
      requests.push(url.pathname);
      assert.equal(url.origin,staged.url);
      assert.equal(options.method,'POST');
      assert.equal(options.redirect,'error');
      assert.equal(options.credentials,'omit');
      assert.equal(options.headers['x-vercel-protection-bypass'],bypass);
      assert.equal(options.headers.authorization,undefined);
      const result=url.pathname === '/api/salesforce/company-fx' ? denials.callback : cash;
      return {status:result.status,json:async()=>({code:result.code,internal:'diagnostic only'})};
    };
  }
  const collect=fetchImpl=>collectTradeFxStagedDenials({manifest:m,staged,fetchImpl,bypass});
  assert.deepEqual(await collect(mockRead(denials.cashReport)),denials);
  assert.deepEqual(requests,['/api/salesforce/company-fx','/api/functions/tradeCashValuationReport']);
  assert.doesNotThrow(()=>requireTradeFxStageDenials(m,{tradeFxStagedDenials:denials}));
  assert.throws(()=>requireTradeFxStageDenials(m,{}),/TRADE_FX_STAGE_DENIALS_UNVERIFIED/);
  for (const denied of [
    {status:404,code:'TRADE_CASH_REPORT_UNAVAILABLE'},
    {status:401,code:'AUTHENTICATION_REQUIRED'},
    {status:200,code:denials.cashReport.code},
  ]) await assert.rejects(collect(mockRead(denied)),/TRADE_FX_STAGE_DENIALS_UNVERIFIED/);
  await assert.rejects(collectTradeFxStagedDenials({manifest:m,staged:{...staged,url:pins.origin},
    fetchImpl:async()=>assert.fail('cannot probe the live alias as staging')}));
});

test('pre-promotion cash readiness binds the exact deployment and closed business entry',async()=>{
  const m=manifest(), staged={id:'dpl_ready'}, phase='reporting-readiness';
  const {expected:e}=canonicalFixture();
  const proof={phase,manifestHash:digest(m),observedAt:new Date().toISOString(),profile:m.runtimeProfile,
    ...tradeFxRuntimeProfileBinding(m),candidateSha:sha,buildId:m.build.buildId,
    previousDeploymentId:m.previous.deploymentId,businessWrites:0,deploymentId:staged.id,runtimeActorId:e.runtimeActorId,
    query:{orgId:e.orgId,actorId:e.runtimeActorId,completeEmptyProjection:true,businessWrites:0},
    settings:{orgId:e.orgId,valuationEnabled:false,valuationEntryEnabled:false,businessWrites:0,
      reportingGrantVerified:true,reportingActorId:e.runtimeActorId}};
  const check=verify=>requireTradeFxRuntimeAdmission({manifest:m,manifestHash:digest(m),phase,verify,staged});
  const admitted=await check(async()=>proof);
  assert.deepEqual(admitted,{deploymentId:staged.id,buildId:m.build.buildId,manifestHash:digest(m),
    observedAt:proof.observedAt,queryable:true,businessEntryClosed:true,reportingGrantVerified:true,businessWrites:0});
  for (const changed of [{deploymentId:'dpl_wrong'},{query:{...proof.query,completeEmptyProjection:false}},
    {query:{...proof.query,actorId:'005000000000003AAA'}},{settings:{...proof.settings,valuationEntryEnabled:true}},
    {settings:{...proof.settings,reportingGrantVerified:false}},
    {settings:{...proof.settings,reportingActorId:'005000000000003AAA'}}]) {
    await assert.rejects(check(async()=>({...proof,...changed})),/TRADE_FX_REPORTING_READINESS_UNVERIFIED/);
  }
});

test('reporting readiness binds live predecessor, private app session, org settings and exact candidate', async()=>{
  const m=manifest(), staged={id:'dpl_exactStage',sha,buildId:m.build.buildId,...tradeFxRuntimeProfileBinding(m)};
  const {expected}=canonicalFixture();
  const org=fcosSalesforceEnvironment('production');
  const calls=[];
  const options={
    provider:{async currentProduction(){calls.push('alias'); return {id:m.previous.deploymentId,sha:m.previous.sha};}},
    verifyReleaseAdmission(values){calls.push(values.phase);return {existing:true};},
    withApplicationSession(binding,work){
      assert.equal(binding.staged.id,staged.id);
      calls.push('session');
      return work({runtimeActorId:expected.runtimeActorId,session:{instanceUrl:org.instanceUrl,accessToken:'fixture',apiVersion:'v64.0'}});
    },
    fetchImpl:async url=>{
      calls.push(url.pathname);
      if(url.pathname.startsWith('/services/Soap/')) return {status:200,text:async()=>
        `<Envelope><Body><getUserInfoResponse><result><organizationId>${org.orgId}</organizationId><userId>${expected.runtimeActorId}</userId></result></getUserInfoResponse></Body></Envelope>`};
      return {status:200,json:async()=>({done:true,totalSize:0,records:[]})};
    },
    readSettings:async({runtimeActorId})=>{
      assert.equal(runtimeActorId,expected.runtimeActorId);
      calls.push('settings');
      return {orgId:org.orgId,valuationEnabled:false,valuationEntryEnabled:false,businessWrites:0,
        reportingGrantVerified:true,reportingActorId:runtimeActorId};
    },
  };
  const verify=tradeFxReportingReadinessVerifier(options);
  const selection={manifest:m,manifestHash:digest(m),phase:'reporting-readiness',staged};
  const admitted=await requireTradeFxRuntimeAdmission({...selection,verify});
  assert.equal(admitted.queryable,true);
  assert.equal(admitted.businessEntryClosed,true);
  assert.deepEqual(calls,['alias','session','/services/Soap/u/64.0','/services/data/v64.0/query/','settings','alias']);
  assert.deepEqual(await verify({...selection,phase:'stage'}),{existing:true});
  const previousCount=calls.length;
  await assert.rejects(verify({...selection,staged:{...staged,sha:previousSha}}));
  assert.equal(calls.length,previousCount);
  options.provider.currentProduction=async()=>({id:'dpl_other',sha:m.previous.sha});
  await assert.rejects(verify(selection));
  assert.equal(calls.length,previousCount);
  let aliases=0;
  options.provider.currentProduction=async()=>({id:++aliases===1?m.previous.deploymentId:'dpl_other',sha:m.previous.sha});
  await assert.rejects(verify(selection));
  assert.equal(aliases,2);
});

test('signed runtime readiness proves the exact live alias and strips actor and nonce evidence',async()=>{
  const m=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE);
  const staged={id:'dpl_stage1',sha:signedSha,buildId:m.build.buildId,...tradeFxRuntimeProfileBinding(m)};
  const {expected:e}=canonicalFixture();
  const nonce='c'.repeat(32);
  const body={ok:true,version:3,purpose:'reporting-readiness',requestId:nonce,
    deploymentId:staged.id,buildId:m.build.buildId,commit:signedSha,orgId:e.orgId,
    actorHash:tradeFxRuntimeActorHash(e.runtimeActorId),completeEmptyProjection:true,businessWrites:0};
  const output=proof=>({status:0,result:{compiled:true,success:true,logs:
    '10:12:00.0 (1)|USER_DEBUG|[1]|ERROR|FCOS_CANONICAL_RUNTIME_READINESS='+JSON.stringify(proof)}});
  let reads=0, calls=0;
  const result=await collectSignedRuntimeReadiness({manifest:m,staged,reportingActorHash:body.actorHash,
    provider:{async currentProduction(){reads++;return staged;}},
    runProbe({apex}){
      calls++;
      assert.match(apex,/FCOS_Company_FX_Signing/u);
      assert.match(apex,/Limits\.getDmlStatements\(\)/u);
      assert.equal((apex.match(/Database\.queryWithBinds/g)||[]).length,2);
      return output({httpStatus:200,nonce,body,cashWitnessAbsent:true});
    }});
  assert.deepEqual(result,{deploymentId:staged.id,buildId:m.build.buildId,completeEmptyProjection:true,
    businessWrites:0,cashWitnessAbsent:true,entryClosedDuringProbe:true,manifestHash:digest(m),actorHash:body.actorHash});
  assert.deepEqual([reads,calls],[2,1]);
  for(const changed of [{actorHash:'d'.repeat(64)},{requestId:'e'.repeat(32)},{deploymentId:'dpl_other'},{businessWrites:1},
    {paymentRows:[]},{completeEmptyProjection:false}]) {
    assert.throws(()=>readSignedRuntimeReadiness(output({httpStatus:200,nonce,body:{...body,...changed},cashWitnessAbsent:true}),body));
  }
  await assert.rejects(collectSignedRuntimeReadiness({manifest:m,staged,reportingActorHash:body.actorHash,
    provider:{async currentProduction(){return {...staged,id:'dpl_unaliased'};}},
    runProbe(){assert.fail('never probe an unaliased app');}}),/TRADE_FX_SIGNED_RUNTIME_READINESS_UNVERIFIED/);
  assert.throws(()=>buildSignedRuntimeReadinessApex({...body,buildId:"anything'new Invocation()"}));
});

test('signed successor alone receives the signed probe runtime flag',()=>{
  const m=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE);
  assert.ok(tradeFxRuntimeProfileArgs(m).includes('FCOS_ENABLE_TRADE_FX_RUNTIME_PROOF=true'));
  assert.ok(!tradeFxRuntimeProfileArgs(manifest()).includes('FCOS_ENABLE_TRADE_FX_RUNTIME_PROOF=true'));
  assert.throws(()=>createManifest({...inputs(),runtimeProfile:TRADE_FX_SIGNED_RUNTIME_PROFILE,reportingActorHash:m.reportingActorHash,reviewedRateCases:m.reviewedRateCases,staffAccessDigest:m.staffAccessDigest}),/RUNTIME_PROFILE_SCOPE_INVALID/);
  assert.notEqual(tradeFxRuntimeProfileBinding(m).tradeFxRuntimeDigest,tradeFxRuntimeProfileBinding(manifest()).tradeFxRuntimeDigest);
});

test('signed successor requires the same reporting actor before and after alias promotion',async()=>{
  const m=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE), staged={id:'dpl_stageSigned'};
  const {expected:e}=canonicalFixture();
  const manifestHash=digest(m);
  const proof={phase:'reporting-readiness',profile:m.runtimeProfile,manifestHash,observedAt:new Date().toISOString(),
    candidateSha:signedSha,buildId:m.build.buildId,previousDeploymentId:m.previous.deploymentId,
    ...tradeFxRuntimeProfileBinding(m),deploymentId:staged.id,runtimeActorId:e.runtimeActorId,businessWrites:0,
    settings:{orgId:e.orgId,valuationEnabled:false,valuationEntryEnabled:false,businessWrites:0,
      reportingGrantVerified:true,reportingActorId:e.runtimeActorId}};
  const ready=await requireTradeFxRuntimeAdmission({manifest:m,staged,manifestHash,phase:proof.phase,verify:async()=>proof});
  assert.equal(ready.queryable,undefined);
  assert.equal(ready.reportingActorHash,tradeFxRuntimeActorHash(e.runtimeActorId));
  const live={manifestHash,deploymentId:staged.id,buildId:m.build.buildId,actorHash:ready.reportingActorHash,
    completeEmptyProjection:true,entryClosedDuringProbe:true,cashWitnessAbsent:true,businessWrites:0};
  const check=collect=>requireSignedTradeFxLiveReadiness({manifest:m,staged,manifestHash,reportingActorHash:ready.reportingActorHash,collect});
  assert.deepEqual(await check(async()=>live),{completeEmptyProjection:true,entryClosedDuringProbe:true,cashWitnessAbsent:true,businessWrites:0});
  await assert.rejects(check(undefined),/SIGNED_RUNTIME_READINESS_UNVERIFIED/);
  for(const update of [{actorHash:'d'.repeat(64)},{entryClosedDuringProbe:false},{manifestHash:'e'.repeat(64)}]) {
    await assert.rejects(check(async()=>({...live,...update})),/SIGNED_RUNTIME_READINESS_UNVERIFIED/);
  }
});

test('signed successor staging denies the actual reporting-readiness request',async()=>{
  const m=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE);
  const staged={id:'dpl_stageSigned',url:'https://fcos-abcdef123-'+pins.team+'.vercel.app',...tradeFxRuntimeProfileBinding(m)};
  const denials=canonicalFixture().stagedDenials;
  const receipt=await collectTradeFxStagedDenials({manifest:m,staged,fetchImpl:async(url,options)=>{
    if (url.pathname==='/api/salesforce/company-fx') {
      assert.deepEqual(JSON.parse(options.body),{version:3,purpose:'reporting-readiness',deploymentId:staged.id,
        buildId:m.build.buildId,actorHash:'0'.repeat(64)});
      return {status:denials.callback.status,json:async()=>({code:denials.callback.code})};
    }
    return {status:denials.cashReport.status,json:async()=>({code:denials.cashReport.code})};
  }});
  assert.deepEqual(receipt,denials);
});

test('reporting actor hash is approval-bound and the signed profile cannot fall back to a different account',async()=>{
  const m=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE), {expected:e}=canonicalFixture();
  const badActor='005000000000003AAA';
  const staged={id:'dpl_ready',sha:signedSha,buildId:m.build.buildId,...tradeFxRuntimeProfileBinding(m)};
  const make=reviewedActorId=>tradeFxReportingReadinessVerifier({
    reviewedActorId,
    provider:{async currentProduction(){return {id:m.previous.deploymentId,sha:m.previous.sha};}},
    verifyReleaseAdmission(){return 'existing release admission';},
    withApplicationSession(){assert.fail('signed stage may not acquire an application session');},
    readSettings({runtimeActorId}) {
      assert.equal(runtimeActorId,e.runtimeActorId);
      return {orgId:e.orgId,valuationEnabled:false,valuationEntryEnabled:false,reportingGrantVerified:true,
        reportingActorId:runtimeActorId,businessWrites:0};
    },
  });
  const manifestHash=digest(m);
  const args={manifest:m,manifestHash,staged,phase:'stage'};
  assert.equal(await make(e.runtimeActorId)(args),'existing release admission');
  await assert.rejects(make(badActor)(args));
  const proof=await requireTradeFxRuntimeAdmission({...args,phase:'reporting-readiness',verify:make(e.runtimeActorId)});
  assert.equal(proof.reportingActorHash,m.reportingActorHash);
  const edited={...m,reportingActorHash:tradeFxRuntimeActorHash(badActor)};
  assert.notEqual(validateManifest(edited),manifestHash);
  assert.throws(()=>validateManifest({...m,reportingActorHash:undefined}),/REPORTING_ACTOR_BINDING_INVALID/);
  assert.throws(()=>createManifest({...inputs(),reportingActorHash:m.reportingActorHash}),/REPORTING_ACTOR_BINDING_INVALID/);
});

async function grantFixture() {
  const m=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE), staged={id:'dpl_approvedGrant'};
  const approval={manifestHash:digest(m),candidateSha:m.candidate.sha,buildId:m.build.buildId,deploymentId:staged.id,
    previousDeploymentId:m.previous.deploymentId,environment:'fcos-production-release',reviewer:pins.account,
    nativeReviewVerified:true,runId:34,approvedAt:new Date().toISOString()};
  const journal=new MemoryJournal(), calls=[];
  await journal.append('prerequisites.passed',{passed:true,manifestHash:digest(m),
    salesforce:{order:'devee-mirror-qat-production',mirrorVerified:true}});
  const state={assigned:false,permissionSetId:'0PS000000000001AAA'};
  const args={manifest:m,approval,staged,journal,
    provider:{
      async verifyApproval(){calls.push('approve');},
      async assertOwnership(request){assert.equal(request.phase,'prerequisites');calls.push('owner');},
      async currentProduction(){return {id:m.previous.deploymentId,sha:m.previous.sha};},
    },
    async readGrant(){calls.push('read'); return {...state};},
    async assign(id){assert.equal(id,state.permissionSetId); calls.push('assign'); state.assigned=true;},
  };
  return {args,journal,calls,state};
}

test('reviewed staff assignments submit once after durable intent and recover a lost acknowledgement',async()=>{
  const x=await grantFixture(), scope={setDigest:'e'.repeat(64),missingDigest:'f'.repeat(64),missingCount:2};
  let granted=false, writes=0;
  const args={...x.args,
    async readStaffGrantPlan(){return granted ? {...scope,missingCount:0} : scope;},
    async readEntry(){return {valuation:false,entry:false,legacyFx:false,legacyCash:false};},
    async submitStaffGrants(input){
      assert.deepEqual(input,scope);
      assert.equal(x.journal.records.at(-1).payload.event,'trade_fx.staff_grants.intent');
      writes++;
      throw new Error('lost acknowledgement');
    },
  };
  assert.equal((await ensureTradeFxStaffGrants(args)).waiting,true);
  assert.equal((await ensureTradeFxStaffGrants(args)).waiting,true);
  granted=true;
  assert.deepEqual(await ensureTradeFxStaffGrants(args),{assigned:true,grantsSubmitted:2,businessWrites:0});
  assert.equal(writes,1);
  assert.equal(x.journal.records.filter(r=>r.payload.event==='trade_fx.staff_grants.result').length,1);
  granted=false;
  await assert.rejects(ensureTradeFxStaffGrants(args),/TRADE_FX_STAFF_GRANT_NO_LONGER_PRESENT/u);
});

test('staff assignment checks exact approval and refuses disabled-boundary drift before intent',async()=>{
  const x=await grantFixture(), scope={setDigest:'e'.repeat(64),missingDigest:'f'.repeat(64),missingCount:2};
  const args={...x.args,async readStaffGrantPlan(){return scope;}, async readEntry(){return {valuation:false,entry:false,legacyFx:true,legacyCash:false};},
    async submitStaffGrants(){assert.fail('grant reached without safe entry boundary');}};
  await assert.rejects(ensureTradeFxStaffGrants({...args,approval:{}}),/EXACT_PRODUCTION_AUTHORIZATION_REQUIRED/u);
  await assert.rejects(ensureTradeFxStaffGrants(args),/TRADE_FX_STAFF_GRANT_ENTRY_MUST_BE_CLOSED/u);
  assert.ok(!x.journal.records.some(r=>r.payload.event==='trade_fx.staff_grants.intent'));
});

test('signed reporting grant persists a narrow intent before the one native assignment',async()=>{
  const x=await grantFixture();
  const assign=x.args.assign;
  x.args.assign=async id=>{
    assert.equal(x.journal.records.at(-1).payload.event,'trade_fx.reporting_grant.intent');
    await assign(id);
  };
  assert.deepEqual(await ensureTradeFxReportingGrant(x.args),{assigned:true});
  assert.deepEqual(x.calls,['read','approve','owner','read','assign','read']);
  const saved=x.journal.records.find(x=>x.payload.event==='trade_fx.reporting_grant.intent').payload.data.request;
  assert.equal(saved.actorHash,x.args.manifest.reportingActorHash);
  assert.equal(saved.permissionSet,'Fcos_Trading_FX_Reporting_Read');
  assert.deepEqual(await ensureTradeFxReportingGrant(x.args),{assigned:true});
  assert.equal(x.calls.filter(x=>x==='assign').length,1);
});

test('uncertain reporting grant resumes through exact readback without another mutation',async()=>{
  const x=await grantFixture();
  x.args.assign=async()=>{x.calls.push('assign');throw new Error('provider transport stopped');};
  assert.equal((await ensureTradeFxReportingGrant(x.args)).waiting,true);
  assert.equal((await ensureTradeFxReportingGrant(x.args)).waiting,true);
  x.state.assigned=true;
  assert.deepEqual(await ensureTradeFxReportingGrant(x.args),{assigned:true});
  assert.equal(x.calls.filter(x=>x==='assign').length,1);
  x.state.permissionSetId='0PS000000000003AAA';
  await assert.rejects(ensureTradeFxReportingGrant(x.args),/NATIVE_SET_CHANGED/u);
});

test('reporting assignment never starts before verified prerequisites and exact approval',async()=>{
  const x=await grantFixture();
  x.journal.records.length=0;
  await assert.rejects(ensureTradeFxReportingGrant(x.args),/GRANT_PREREQUISITES_UNVERIFIED/u);
  await assert.rejects(ensureTradeFxReportingGrant({...x.args,approval:{}}),/EXACT_PRODUCTION_AUTHORIZATION/u);
  assert.deepEqual(x.calls,[]);
});

test('reporting grant stops when the live alias changes after the durable intent',async()=>{
  const x=await grantFixture();
  const original=x.args.provider.currentProduction;
  let reads=0;
  x.args.provider.currentProduction=async()=>++reads===1?original():{id:'dpl_newer',sha:signedSha};
  const result=await ensureTradeFxReportingGrant(x.args);
  assert.equal(result.waiting,true);
  assert.ok(!x.calls.includes('assign'));
  assert.equal(x.journal.records.filter(x=>x.payload.event==='trade_fx.reporting_grant.intent').length,1);
});

test('signed rate challenge validates Finance-reviewed hashes without retaining approved rates',async()=>{
  const m=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE);
  const staged={id:'dpl_rates',sha:signedSha,buildId:m.build.buildId,...tradeFxRuntimeProfileBinding(m)};
  const {valuation}=canonicalFixture();
  let sends=0, reads=0;
  const probe={manifest:m,staged,provider:{async currentProduction(){reads++;return staged;}},
    authenticate:()=>({}),makeSalesforce:()=>({async verifyIdentity(){}}),
    execute(){sends++;return JSON.stringify({status:0,result:{compiled:true,success:true,
      logs:'1 (1)|USER_DEBUG|[1]|ERROR|FCOS_CANONICAL_V2_ACTIVATION_PROBE='+JSON.stringify(valuation)}});}
  };
  assert.deepEqual(await collectCanonicalValuation(probe),{manifestHash:digest(m),deploymentId:staged.id,
    buildId:m.build.buildId,approvedRangeCases:2,verifiedGapCases:1,businessWrites:0});
  assert.deepEqual([sends,reads],[1,2]);
  valuation[0].body.rate.rate='1.28';
  await assert.rejects(collectCanonicalValuation(probe),/SIGNED_VALUATION_UNVERIFIED/);
  assert.throws(()=>validateManifest({...m,reviewedRateCases:undefined}));
  const altered={...m,reviewedRateCases:m.reviewedRateCases.map((x,i)=>i===0?{...x,approvedRateDigest:'f'.repeat(64)}:x)};
  assert.notEqual(validateManifest(altered),digest(m));
});

test('records verified empty cash readiness once without declaring the release complete',async()=>{
  const m=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE), manifestHash=digest(m);
  const staged={id:'dpl_wait',sha:signedSha,buildId:m.build.buildId,...tradeFxRuntimeProfileBinding(m)};
  const live={passed:true,deploymentId:staged.id,buildId:staged.buildId,observationMs:301111,businessWrites:0};
  const journal=new MemoryJournal();
  const runtimeReadiness={completeEmptyProjection:true,cashWitnessAbsent:true,entryClosedDuringProbe:true,businessWrites:0};
  const rates={manifestHash,deploymentId:staged.id,buildId:staged.buildId,approvedRangeCases:2,verifiedGapCases:1,businessWrites:0};
  const args={manifest:m,staged,live,runtimeReadiness,rates,journal,provider:{async currentProduction(){return staged;}}};
  const first=await recordTradeFxLiveReadiness(args);
  assert.equal(first.cashWitnessAbsent,true);
  assert.equal(first.observationMs,301111);
  assert.deepEqual(await recordTradeFxLiveReadiness(args),first);
  assert.deepEqual(journal.records.map(x=>x.payload.event),['trade_fx.live_readiness']);
  await assert.rejects(recordTradeFxLiveReadiness({...args,runtimeReadiness:{...runtimeReadiness,cashWitnessAbsent:false}}),/LIVE_READINESS_UNVERIFIED/);
  await assert.rejects(recordTradeFxLiveReadiness({...args,rates:{...rates,approvedRangeCases:1}}),/LIVE_READINESS_UNVERIFIED/);
  await assert.rejects(recordTradeFxLiveReadiness({...args,live:{...live,tradeFxCanonicalReadback:{}}}),/LIVE_READINESS_UNVERIFIED/);
  await assert.rejects(recordTradeFxLiveReadiness({...args,provider:{async currentProduction(){return {...staged,id:'dpl_other'};}}}),
    /LIVE_READINESS_ALIAS_CHANGED/);
});

test('Finance bootstrap preserves one closed-entry live observation and resumes only with both approved rates',async()=>{
  const savedManifest=manifest(TRADE_FX_SIGNED_RUNTIME_PROFILE);
  const m={...savedManifest,reviewedRateCases:bindReviewedTradeFxRates(canonicalFixture().expected.cases.map(item=>
    item.approvedRate ? {...item,approvedRate:{...item.approvedRate,rateId:null}} : item))};
  const manifestHash=validateManifest(m);
  const staged={id:'dpl_finance_wait',sha:m.candidate.sha,buildId:m.build.buildId,...tradeFxRuntimeProfileBinding(m)};
  const live={passed:true,deploymentId:staged.id,buildId:staged.buildId,observationMs:300001,businessWrites:0};
  const runtimeReadiness={completeEmptyProjection:true,cashWitnessAbsent:true,entryClosedDuringProbe:true,businessWrites:0};
  const rates={manifestHash,deploymentId:staged.id,buildId:staged.buildId,approvedRangeCases:0,pendingRangeCases:2,verifiedGapCases:1,businessWrites:0};
  const journal=new MemoryJournal();
  const provider={async currentProduction(){return staged;}};
  const args={manifest:m,staged,live,runtimeReadiness,rates,journal,provider};
  const first=await recordTradeFxFinanceWait(args);
  assert.equal(first.code,'TRADE_FX_FINANCE_APPROVAL_PENDING');
  assert.equal(first.entryEnabled,false);
  const checkpoint=journal.records[0].payload.data;
  assert.deepEqual(reuseTradeFxFinanceObservation({manifest:m,staged,checkpoint}),live);
  assert.throws(()=>reuseTradeFxFinanceObservation({manifest:m,staged,checkpoint:{...checkpoint,deploymentId:'dpl_moved'}}),/FINANCE_WAIT_UNVERIFIED/u);
  await recordTradeFxFinanceWait({...args,saved:checkpoint,rates:{...rates,approvedRangeCases:1,pendingRangeCases:1}});
  assert.equal(journal.records.length,1);
  await assert.rejects(recordTradeFxLiveReadiness(args),/LIVE_READINESS_UNVERIFIED/u);
  await assert.rejects(recordTradeFxFinanceWait({...args,runtimeReadiness:{...runtimeReadiness,entryClosedDuringProbe:false}}),/LIVE_READINESS_UNVERIFIED/u);
  await recordTradeFxLiveReadiness({...args,rates:{...rates,approvedRangeCases:2,pendingRangeCases:0}});
  assert.deepEqual(journal.records.map(r=>r.payload.event),['trade_fx.finance_wait','trade_fx.live_readiness']);
});

async function entryFixture(before={recordId:null,legacyFx:false,legacyCash:false,valuation:false,entry:false}) {
  const x=await grantFixture(), {manifest:m,staged}=x.args;
  staged.sha=signedSha; staged.buildId=m.build.buildId;
  Object.assign(staged,tradeFxRuntimeProfileBinding(m));
  x.args.provider.currentProduction=async()=>staged;
  const state={...before};
  x.args.readStaffAccess=async digest=>{
    assert.equal(digest,m.staffAccessDigest);
    return {staffAccessDigest:digest,activeDirectGrants:2,businessWrites:0};
  };
  x.args.readEntry=async()=>({...state});
  x.args.activateEntry=async preimage=>{
    assert.deepEqual(preimage,before);
    assert.equal(x.journal.records.at(-1).payload.event,'trade_fx.entry_activation.intent');
    x.calls.push('activate');
    Object.assign(state,{recordId:state.recordId??'a00000000000001AAA',valuation:true,entry:true});
  };
  await x.journal.append('trade_fx.live_readiness',{manifestHash:digest(m),deploymentId:staged.id,buildId:m.build.buildId,
    observationMs:300123,signedRuntimeVerified:true,approvedRateCases:2,confirmedGapCases:1,
    cashWitnessAbsent:true,entryClosedDuringProbe:true,businessWrites:0});
  return {...x,state};
}

test('one exact protected activation preserves legacy switches and awaits an authentic cash witness',async()=>{
  const before={recordId:'a00000000000001AAA',legacyFx:true,legacyCash:false,valuation:false,entry:false};
  const x=await entryFixture(before);
  assert.ok(x.args.manifest.authorization.actions.includes('enable_trade_fx_v2_entry'));
  assert.deepEqual(await ensureTradeFxEntryActivation(x.args),{entryEnabled:true,legacySettingsPreserved:true,businessWrites:0});
  assert.deepEqual(x.state,{...before,valuation:true,entry:true});
  await ensureTradeFxEntryActivation(x.args);
  assert.equal(x.calls.filter(x=>x==='activate').length,1);
  assert.ok(!x.journal.records.some(x=>x.payload.event==='release.complete'));
});

test('uncertain entry acknowledgement recovers via the original preimage and never repeats activation',async()=>{
  const x=await entryFixture();
  x.args.activateEntry=async()=>{x.calls.push('activate');throw new Error('native response interrupted');};
  assert.equal((await ensureTradeFxEntryActivation(x.args)).waiting,true);
  assert.equal((await ensureTradeFxEntryActivation(x.args)).waiting,true);
  Object.assign(x.state,{recordId:'a00000000000001AAA',valuation:true,entry:true});
  assert.equal((await ensureTradeFxEntryActivation(x.args)).entryEnabled,true);
  assert.equal(x.calls.filter(x=>x==='activate').length,1);
  x.state.legacyCash=true;
  await assert.rejects(ensureTradeFxEntryActivation(x.args),/ENTRY_ACTIVATION_READBACK_REQUIRED/u);
});

test('entry remains closed on incomplete readiness, invalid approval, or alias movement',async()=>{
  const x=await entryFixture();
  await assert.rejects(ensureTradeFxEntryActivation({...x.args,approval:{}}),/EXACT_PRODUCTION_AUTHORIZATION_REQUIRED/);
  x.args.provider.currentProduction=async()=>({id:'dpl_newer'});
  await assert.rejects(ensureTradeFxEntryActivation(x.args),/ENTRY_ACTIVATION_ALIAS_CHANGED/u);
  x.journal.records.pop();
  await assert.rejects(ensureTradeFxEntryActivation(x.args),/LIVE_READINESS_UNVERIFIED/u);
  assert.ok(!x.calls.includes('activate'));
});

test('entry activation does not persist an intent when the exact reviewed roster is absent',async()=>{
  const x=await entryFixture();
  x.args.readStaffAccess=async()=>({staffAccessDigest:'f'.repeat(64),activeDirectGrants:2,businessWrites:0});
  await assert.rejects(ensureTradeFxEntryActivation(x.args),/TRADE_FX_STAFF_ACCESS_UNVERIFIED/u);
  assert.ok(!x.journal.records.some(x=>x.payload.event==='trade_fx.entry_activation.intent'));
  assert.ok(!x.calls.includes('activate'));
  const m=x.args.manifest;
  assert.throws(()=>validateManifest({...m,staffAccessDigest:undefined}),/STAFF_ACCESS_BINDING_INVALID/u);
  assert.throws(()=>validateManifest({...manifest(),staffAccessDigest:m.staffAccessDigest}),/STAFF_ACCESS_BINDING_INVALID/u);
});

test('after entry activation, pending cash does not close the release and a matching proof closes it once',async()=>{
  const x=await entryFixture();
  const { manifest:m,approval,staged }=x.args;
  await x.journal.append('approval.accepted',approval);
  await ensureTradeFxEntryActivation(x.args);
  const intent=x.journal.records.find(record=>record.payload.event==='trade_fx.entry_activation.intent').payload.data;
  const proof={manifestHash:digest(m),deploymentId:staged.id,buildId:staged.buildId,actorHash:m.reportingActorHash,
    witnessDigest:'2'.repeat(64),cashReportVerified:true,businessWrites:0,cashEventId:'a00000000000001AAA'};
  await x.journal.append('production.activated',{manifestHash:digest(m),deploymentId:staged.id,buildId:staged.buildId,activatedAt:intent.request.openedAt});
  let observations=0, labels=0;
  const args={...x.args,async verifyTradeFxCashWitness({openedAt}) {
    assert.equal(openedAt,intent.request.openedAt);
    observations++;
    return observations===1 ? {pending:true} : proof;
  }, async publishReleaseLabel(){ labels++; }};
  assert.equal((await completeTradeFxCashWitness(args)).code,'TRADE_FX_FIRST_CASH_WITNESS_PENDING');
  assert.ok(!x.journal.records.some(record=>record.payload.event==='release.complete'));
  assert.equal((await completeTradeFxCashWitness(args)).label.status,'published');
  assert.equal((await completeTradeFxCashWitness(args)).label.status,'published');
  assert.equal(observations,2);
  assert.equal(labels,1);
  assert.equal(x.calls.filter(call=>call==='activate').length,1);
  for (const event of ['trade_fx.cash_witness_verified','live.passed','release.complete'])
    assert.equal(x.journal.records.filter(record=>record.payload.event===event).length,1);
  assert.ok(!JSON.stringify(x.journal.records).includes(proof.cashEventId));
});

test('cash completion refuses a missing activation, changed actor and moved production alias',async()=>{
  const x=await entryFixture();
  const { manifest:m,approval,staged }=x.args;
  await x.journal.append('approval.accepted',approval);
  const proof={manifestHash:digest(m),deploymentId:staged.id,buildId:staged.buildId,actorHash:'3'.repeat(64),
    witnessDigest:'2'.repeat(64),cashReportVerified:true,businessWrites:0};
  const args={...x.args,async verifyTradeFxCashWitness(){return proof;}};
  await assert.rejects(completeTradeFxCashWitness(args),/CASH_ENTRY_RECEIPT_UNVERIFIED/u);
  await ensureTradeFxEntryActivation(x.args);
  await assert.rejects(completeTradeFxCashWitness(args),/CASH_WITNESS_UNVERIFIED/u);
  x.args.provider.currentProduction=async()=>({...staged,id:'dpl_different'});
  await assert.rejects(completeTradeFxCashWitness(args),/CASH_WITNESS_ALIAS_CHANGED/u);
  assert.ok(!x.journal.records.some(record=>record.payload.event==='release.complete'));
});

test('release preparation rejects the retired runtime profile while historical manifests remain valid', async () => {
  const historical = manifest(TRADE_FX_RUNTIME_PROFILE);
  assert.equal(validateManifest(historical), digest(historical));
  await assert.rejects(rapidReleaseMain(['prepare', '--candidate', 'unopened-candidate', '--baseline', 'unopened-baseline',
    '--public-environment', 'unopened-public-environment', '--output', 'unwritten-output',
    '--runtime-profile', TRADE_FX_RUNTIME_PROFILE]), { code: 'TRADE_FX_NEW_RELEASE_PROFILE_UNSUPPORTED' });
});
