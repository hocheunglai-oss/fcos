import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, targets, validateManifest } from './contract.mjs';
import { assertTradeFxRuntimeDeployment, TRADE_FX_SIGNED_RUNTIME_PROFILE } from './trade-fx-runtime-profile.mjs';
import { runCanonicalSalesforceProbe } from './trade-fx-canonical-valuation-probe.mjs';

const orgId = fcosSalesforceEnvironment('production').orgId;
const origin = targets().origin;
const marker = 'FCOS_CANONICAL_RUNTIME_READINESS=';
const expectedResponseFields = ['actorHash','buildId','businessWrites','commit','completeEmptyProjection','deploymentId',
  'ok','orgId','purpose','requestId','version'];

export function tradeFxRuntimeActorHash(actorId) {
  assert.match(actorId,/^005[a-zA-Z0-9]{15}$/u);
  return createHash('sha256').update(actorId.slice(0,15)).digest('hex');
}

export function buildSignedRuntimeReadinessApex({ deploymentId, buildId, actorHash }) {
  assert.match(deploymentId,/^dpl_[a-zA-Z0-9]{1,100}$/u);
  assert.match(buildId,/^[a-zA-Z0-9._:-]{1,160}$/u);
  assert.match(actorHash,/^[a-f0-9]{64}$/u);
  return String.raw`
    Id orgId=UserInfo.getOrganizationId();
    System.assertEquals((Id)'${orgId}',orgId);
    System.assertEquals(false,[SELECT IsSandbox FROM Organization WHERE Id=:orgId].IsSandbox);
    String settingsQuery='SELECT Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId=:orgId';
    Map<String,Object> bindings=new Map<String,Object>{'orgId'=>orgId};
    List<SObject> settings=Database.queryWithBinds(settingsQuery,bindings,AccessLevel.USER_MODE);
    System.assert(settings.size()<=1);
    if(!settings.isEmpty()) {
        System.assertEquals(false,(Boolean)settings[0].get('Valuation_V2_Enabled__c'));
        System.assertEquals(false,(Boolean)settings[0].get('Valuation_V2_Entry_Enabled__c'));
    }
    String stamp=Datetime.now().formatGmt('yyyy-MM-dd\'T\'HH:mm:ss.SSS\'Z\'');
    String nonce=EncodingUtil.convertToHex(Crypto.generateAesKey(128));
    String payload=JSON.serialize(new Map<String,Object>{
        'version'=>3,'purpose'=>'reporting-readiness','deploymentId'=>'${deploymentId}',
        'buildId'=>'${buildId}','actorHash'=>'${actorHash}'});
    String signature=EncodingUtil.base64Encode(Crypto.signWithCertificate(
        'RSA-SHA256',Blob.valueOf(stamp+'.'+nonce+'.'+payload),'FCOS_Company_FX_Signing'));
    HttpRequest request=new HttpRequest();
    request.setEndpoint('${origin}/api/salesforce/company-fx');
    request.setMethod('POST');
    request.setTimeout(20000);
    request.setHeader('Content-Type','application/json');
    request.setHeader('x-salesforce-org-id',String.valueOf(orgId));
    request.setHeader('x-salesforce-event-id',nonce);
    request.setHeader('x-salesforce-timestamp',stamp);
    request.setHeader('x-salesforce-signature','rsa-sha256='+signature);
    request.setBody(payload);
    HttpResponse response=new Http().send(request);
    settings=Database.queryWithBinds(settingsQuery,bindings,AccessLevel.USER_MODE);
    System.assert(settings.size()<=1);
    if(!settings.isEmpty()) {
        System.assertEquals(false,(Boolean)settings[0].get('Valuation_V2_Enabled__c'));
        System.assertEquals(false,(Boolean)settings[0].get('Valuation_V2_Entry_Enabled__c'));
    }
    System.assertEquals(0,Limits.getDmlStatements());
    System.assertEquals(0,Limits.getEmailInvocations());
    System.assertEquals(0,Limits.getFutureCalls());
    System.assertEquals(0,Limits.getQueueableJobs());
    List<SObject> valuationWitness=Database.query('SELECT Id FROM Trade_Cash_Valuation__c LIMIT 1',AccessLevel.USER_MODE);
    System.debug(LoggingLevel.ERROR,'${marker}'+JSON.serialize(new Map<String,Object>{
        'httpStatus'=>response.getStatusCode(),'nonce'=>nonce,'body'=>JSON.deserializeUntyped(response.getBody()),
        'cashWitnessAbsent'=>valuationWitness.isEmpty()}));
  `;
}

export function readSignedRuntimeReadiness(native, expected) {
  assert.equal(native.status,0);
  assert.equal(native.result.compiled,true);
  assert.equal(native.result.success,true);
  const matches = String(native.result.logs).split(/\r?\n/u)
    .filter(line=>/^.*\|USER_DEBUG\|\[\d+\]\|ERROR\|FCOS_CANONICAL_RUNTIME_READINESS=/u.test(line));
  assert.equal(matches.length,1);
  const proof = JSON.parse(matches[0].split(marker)[1]);
  assert.equal(proof.httpStatus,200);
  assert.equal(typeof proof.cashWitnessAbsent,'boolean');
  assert.match(proof.nonce,/^[a-f0-9]{32}$/u);
  assert.deepEqual(Object.keys(proof.body).sort(),expectedResponseFields);
  const body = proof.body;
  assert.deepEqual(body, { ok:true, version:3, purpose:'reporting-readiness', requestId:proof.nonce,
    deploymentId:expected.deploymentId, buildId:expected.buildId, commit:expected.commit,
    orgId, actorHash:expected.actorHash, completeEmptyProjection:true, businessWrites:0 });
  return { deploymentId:body.deploymentId, buildId:body.buildId, completeEmptyProjection:true,
    cashWitnessAbsent:proof.cashWitnessAbsent, businessWrites:0 };
}

/** Read only after the protected promotion, with V2 entry still closed. */
export async function collectSignedRuntimeReadiness({ manifest, staged, provider, reportingActorHash, env = process.env,
  runProbe = runCanonicalSalesforceProbe }) {
  validateManifest(manifest);
  assert.equal(manifest.runtimeProfile, TRADE_FX_SIGNED_RUNTIME_PROFILE);
  assert.equal(manifest.targets.origin,origin);
  const expected = { deploymentId:staged.id, buildId:manifest.build.buildId, commit:manifest.candidate.sha,
    actorHash:reportingActorHash };
  const verifyAlias = async () => {
    const live = await provider.currentProduction();
    assert.deepEqual([live.id,live.buildId,live.sha],[expected.deploymentId,expected.buildId,expected.commit]);
    assertTradeFxRuntimeDeployment(manifest,live);
  };
  try {
    await verifyAlias();
    const proof = readSignedRuntimeReadiness(await runProbe({ apex:buildSignedRuntimeReadinessApex(expected), env }),expected);
    await verifyAlias();
    return { ...proof, manifestHash:digest(manifest), entryClosedDuringProbe:true, actorHash:expected.actorHash };
  } catch {
    throw new Error('TRADE_FX_SIGNED_RUNTIME_READINESS_UNVERIFIED');
  }
}
