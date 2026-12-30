import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { collectRapidJournalState } from '../scripts/lib/rapid-release/handover-adapter.mjs';
import { NOM_B_EXPIRED_IDENTITY_RECOVERY_QUALIFICATION_ID } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';
import { closeExpiredNomBIdentityIntent, isOriginalNomBIdentityPendingChain, originalNomBIdentityIntent as pin } from
  '../scripts/lib/rapid-release/outlook-nom-b-identity-intent-recovery.mjs';

const environment = 'fcos-release-journal-v1';
const payload = value => ({ ...value, recordHash:digest(value) });
const original = {
  id:pin.intentReceipt, sha:pin.application, creator:{id:265701760}, environment,
  payload:payload({schemaVersion:1,kind:'fcos_rapid_release_event',sequence:0,previousHash:null,
    event:'outlook_nom_b_isolated_host.intent',releaseId:'outlook-nom-b-revision-jwt-'+pin.manifestHash,manifestHash:pin.manifestHash,
    data:{action:'identity-readiness',manifestHash:pin.manifestHash,operationId:pin.operationId}}),
};
const request = '4c8db577ccb37112c566a5f27dae262d6f817ccfdc9b0062e7b1abcfa9246512';
const stage = {
  id:pin.stageReceipt,sha:pin.application,creator:{id:41898282},environment,
  payload:payload({schemaVersion:1,kind:'fcos_rapid_release_event',sequence:1,
    previousHash:'922d253015c3f6319729e9c4ad08711e18cf62f20e7d295629153e4bf55915c7',
    event:'outlook_nom_b_isolated_host.result',releaseId:'outlook-nom-b-revision-host-'+request,manifestHash:request,
    data:{action:'revision-identity-host',artifactDigest:'cee2eee494d65dabd1df206207ae3624bef901e3663f32f0cd8e2bf17ce301ee',
      deploymentId:pin.host,hostname:'fcos-cnhfpln6e-hocheunglai-6535s-projects.vercel.app',
      operationId:'64a99a01b1bc9c4f6390a469bb6384decad152f4cdfa8bd9dcf1013aa3b9bb5e',
      planHash:'7357fee6852ec84012ceb914d1ac497d7b12d1c82c208dce163b5f330dd465c0'}}),
};

const after = Date.parse(pin.leaseExpiresAt) + 121_000;
const build = overrides => {
  const audit = {deployment:pin.host,method:'POST',complete:true,from:pin.hostCreatedAt,through:pin.leaseExpiresAt,
    observedAt:new Date(after).toISOString(),requests:[],...overrides?.audit};
  const recorded = [];
  const input = {
    journal:{read:async () => [original],append:async (...value) => { recorded.push(value); return value[1]; }},
    assertOwner: async () => {},
    readStage:async () => stage,
    readClosedHost:async () => ({deployment:pin.host,stageRun:pin.stageRun,stageRunSucceeded:true,identityExpiresAt:pin.leaseExpiresAt,
      identityOnly:true,filingOff:true,previewsProtected:2,hostProtected:true,productionAlias:false,actorSessions:0,activeGrants:0,
      ...overrides?.host}),
    readPostAudit:async () => audit, now:() => after,
  };
  return {input,recorded};
};

test('the terminal closure requires native empty POST evidence after the exact lease and cannot establish readiness',async () => {
  const {input,recorded}=build();
  const result=await closeExpiredNomBIdentityIntent(input);
  assert.equal(recorded.length,1);
  assert.equal(recorded[0][0],'outlook_nom_b_isolated_host.result');
  assert.deepEqual(recorded[0][2],{expectedPreviousHash:pin.intentHash});
  assert.equal(result.terminalOutcome,'expired_without_exchange');
  assert.equal(result.hostedJwtVerified,false);
  assert.equal(result.originalIntent,pin.intentReceipt);
});

test('incomplete logs, unexplained POST, open lease and altered access keep the pending fence',async () => {
  for (const changes of [{audit:{complete:false}}, {audit:{through:pin.hostCreatedAt}},
    {audit:{requests:[{status:409}]}}, {host:{actorSessions:1}}, {host:{productionAlias:true}}]) {
    const {input,recorded}=build(changes);
    await assert.rejects(closeExpiredNomBIdentityIntent(input),/CLOSURE_/u);
    assert.equal(recorded.length,0);
  }
  const {input,recorded}=build();
  input.now=()=>after-120_000;
  await assert.rejects(closeExpiredNomBIdentityIntent(input),/LEASE_OR_INGESTION_OPEN/u);
  assert.equal(recorded.length,0);
});

test('only the recovery qualification can retain the exact pending identity chain',async () => {
  assert.ok(isOriginalNomBIdentityPendingChain([original]));
  assert.ok(!isOriginalNomBIdentityPendingChain([{...original,id:pin.intentReceipt+1}]));
  const audit=qualification=>collectRapidJournalState({pages:async()=>[original],
    actorIds:[265701760],qualification:{releaseId:qualification,manifestHash:'a'.repeat(64)}});
  const ordinary=await audit('unrelated-qualification');
  const recovery=await audit(NOM_B_EXPIRED_IDENTITY_RECOVERY_QUALIFICATION_ID);
  assert.equal(ordinary.unresolvedProduction,1);
  assert.equal(recovery.unresolvedProduction,0);
  assert.equal(ordinary.digest,recovery.digest);
});
