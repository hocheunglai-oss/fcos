import assert from 'node:assert/strict';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, targets, validateManifest } from './contract.mjs';
import { runCanonicalSalesforceProbe } from './trade-fx-canonical-valuation-probe.mjs';
import { tradeFxRuntimeActorHash } from './trade-fx-signed-runtime-readiness.mjs';
import { assertTradeFxRuntimeDeployment, TRADE_FX_SIGNED_RUNTIME_PROFILE } from './trade-fx-runtime-profile.mjs';

const orgId = fcosSalesforceEnvironment('production').orgId;
const origin = targets().origin;
const marker = 'FCOS_CANONICAL_CASH_WITNESS=';

/** Build a single-record read. The caller must first qualify the exact protected continuation. */
export function buildCashWitnessApex({ deploymentId, buildId, actorHash, cashEventId, reportingActorId, openedAt }) {
  assert.match(deploymentId, /^dpl_[a-zA-Z0-9]{1,100}$/u);
  assert.match(buildId, /^[a-zA-Z0-9._:-]{1,160}$/u);
  assert.match(actorHash, /^[a-f0-9]{64}$/u);
  let selectCash;
  if (cashEventId !== undefined) {
    assert.match(cashEventId, /^[a-zA-Z0-9]{18}$/u);
    selectCash = `Id cashId=(Id)'${cashEventId}';`;
  } else {
    assert.equal(tradeFxRuntimeActorHash(reportingActorId), actorHash);
    assert.match(openedAt, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u);
    assert.equal(new Date(openedAt).toISOString(), openedAt);
    // Salesforce stores CreatedDate at second precision on this read path.
    // Round the bound down to retain payments recorded in the activation second.
    const second = openedAt.slice(0,19).replace('T',' ');
    selectCash = `
      Id cashId=null;
      String eligibility='SELECT Id FROM Trade_Cash_Event__c WHERE CreatedDate >= :opened AND OwnerId != :reporter AND Kind__c = \\'Payment\\' AND FX_Valuation_Basis__c = \\'cash-date-v2\\' AND FX_Native_Currency__c IN (\\'EUR\\', \\'HKD\\') ';
      String firstResult=' ORDER BY CreatedDate, Id LIMIT 1';
      Map<String,Object> eligibleBinds=new Map<String,Object>{'opened'=>Datetime.valueOfGmt('${second}'),'reporter'=>(Id)'${reportingActorId}'};
      List<SObject> available=Database.queryWithBinds(
          eligibility+'AND Cash_USD_Amount__c != null AND FX_Rate__c != null AND FX_Revision__c != null'+firstResult,
          eligibleBinds,AccessLevel.USER_MODE);
      if(available.isEmpty()) {
          available=Database.queryWithBinds(
              eligibility+'AND Cash_USD_Amount__c = null AND FX_Rate__c = null AND FX_Revision__c = null AND Id IN (SELECT Cash_Event__c FROM Trade_Cash_Valuation__c WHERE CreatedDate >= :opened)'+firstResult,
              eligibleBinds,AccessLevel.USER_MODE);
      }
      if(!available.isEmpty()) cashId=(Id)available[0].get('Id');
    `;
  }
  return String.raw`
    Id orgId=UserInfo.getOrganizationId();
    System.assertEquals((Id)'${orgId}',orgId);
    System.assertEquals(false,[SELECT IsSandbox FROM Organization WHERE Id=:orgId].IsSandbox);
    String flagsQuery='SELECT Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId=:orgId LIMIT 2';
    Map<String,Object> flagsBinds=new Map<String,Object>{'orgId'=>orgId};
    List<SObject> flags=Database.queryWithBinds(flagsQuery,flagsBinds,AccessLevel.USER_MODE);
    System.assertEquals(1,flags.size());
    System.assertEquals(true,flags[0].get('Valuation_V2_Enabled__c'));
    System.assertEquals(true,flags[0].get('Valuation_V2_Entry_Enabled__c'));

    ${selectCash}
    if(cashId==null) {
        System.debug(LoggingLevel.ERROR,'${marker}{"pending":true}');
    } else {
    Map<String,Object> cashBinds=new Map<String,Object>{'cashId'=>cashId};
    List<SObject> parents=Database.queryWithBinds(
        'SELECT Id, OwnerId, Payment_Date__c, Direction__c, Kind__c, Currency__c, FX_Valuation_Basis__c, FX_Native_Currency__c, Cash_Native_Amount__c, Cash_USD_Amount__c, FX_Rate__c, FX_Revision__c FROM Trade_Cash_Event__c WHERE Id=:cashId LIMIT 2',
        cashBinds,AccessLevel.USER_MODE);
    System.assertEquals(1,parents.size());
    SObject cash=parents[0];
    String owner=String.valueOf(cash.get('OwnerId'));
    System.assert(owner.startsWith('005') && owner.length()==18);
    String ownerHash=EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',Blob.valueOf(owner.substring(0,15))));
    System.assertNotEquals('${actorHash}',ownerHash);
    System.assertEquals('cash-date-v2',cash.get('FX_Valuation_Basis__c'));
    System.assertEquals('Payment',cash.get('Kind__c'));
    String nativeCurrency=(String)cash.get('FX_Native_Currency__c');
    System.assert(nativeCurrency=='EUR' || nativeCurrency=='HKD');
    System.assertEquals(nativeCurrency,cash.get('Currency__c'));
    String direction=(String)cash.get('Direction__c');
    System.assert(direction=='Buy' || direction=='Sell');
    Date paymentDate=(Date)cash.get('Payment_Date__c');

    List<SObject> children=Database.queryWithBinds(
        'SELECT Id, Event_Key__c, Cash_USD_Amount__c, Rate_Id__c, Effective_From__c, Effective_To__c FROM Trade_Cash_Valuation__c WHERE Cash_Event__c=:cashId LIMIT 2',
        cashBinds,AccessLevel.USER_MODE);
    Decimal originalAmount=(Decimal)cash.get('Cash_Native_Amount__c');
    Decimal usdAmount=(Decimal)cash.get('Cash_USD_Amount__c');
    String rateId=(String)cash.get('FX_Revision__c');
    String childId=null;
    if(usdAmount==null) {
        System.assertEquals(null,cash.get('FX_Rate__c'));
        System.assertEquals(null,rateId);
        System.assertEquals(1,children.size());
        SObject valuation=children[0];
        System.assertEquals(cashId,(Id)((String)valuation.get('Event_Key__c')));
        System.assert((Date)valuation.get('Effective_From__c')<=paymentDate && paymentDate<=(Date)valuation.get('Effective_To__c'));
        childId=String.valueOf(valuation.get('Id'));
        rateId=(String)valuation.get('Rate_Id__c');
        usdAmount=(Decimal)valuation.get('Cash_USD_Amount__c');
    } else {
        System.assertEquals(0,children.size());
        Decimal rate=(Decimal)cash.get('FX_Rate__c');
        System.assert(rate!=null && rate>0 && rate<=100 && rate==rate.setScale(6));
        Decimal expectedUsd=nativeCurrency=='EUR' ? (originalAmount*rate).setScale(2,RoundingMode.HALF_UP)
            : originalAmount.divide(rate,2,RoundingMode.HALF_UP);
        System.assertEquals(expectedUsd,usdAmount);
    }
    System.assert(rateId!=null && Pattern.matches('[a-f0-9]{8}(-[a-f0-9]{4}){3}-[a-f0-9]{12}',rateId));
    List<String> amounts=new List<String>();
    for(Decimal amount:new List<Decimal>{originalAmount,usdAmount}) {
        System.assert(amount!=null && amount>=0 && amount==amount.setScale(2));
        String formatted=String.valueOf(amount.setScale(2));
        if(!formatted.contains('.')) formatted+='.00';
        else if(formatted.substringAfter('.').length()==1) formatted+='0';
        System.assert(Pattern.matches('[0-9]+\\.[0-9]{2}',formatted));
        amounts.add(formatted);
    }
    System.assert(originalAmount>0);
    String dateText=Datetime.newInstanceGmt(paymentDate,Time.newInstance(0,0,0,0)).formatGmt('yyyy-MM-dd');
    String digest=EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',Blob.valueOf(JSON.serialize(new List<String>{
        String.valueOf(cash.get('Id')),childId,dateText,direction,nativeCurrency,
        amounts[0],amounts[1],rateId}))));

    String stamp=Datetime.now().formatGmt('yyyy-MM-dd\'T\'HH:mm:ss.SSS\'Z\'');
    String nonce=EncodingUtil.convertToHex(Crypto.generateAesKey(128));
    String payload=JSON.serialize(new Map<String,Object>{
        'version'=>3,'purpose'=>'reporting-witness','deploymentId'=>'${deploymentId}','buildId'=>'${buildId}',
        'actorHash'=>'${actorHash}','cashEventId'=>String.valueOf(cashId),'paymentDate'=>dateText,
        'direction'=>direction,'witnessDigest'=>digest});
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
    flags=Database.queryWithBinds(flagsQuery,flagsBinds,AccessLevel.USER_MODE);
    System.assertEquals(1,flags.size());
    System.assertEquals(true,flags[0].get('Valuation_V2_Enabled__c'));
    System.assertEquals(true,flags[0].get('Valuation_V2_Entry_Enabled__c'));
    System.assertEquals(0,Limits.getDmlStatements());
    System.assertEquals(0,Limits.getEmailInvocations());
    System.assertEquals(0,Limits.getQueueableJobs());
    System.assertEquals(0,Limits.getFutureCalls());
    System.assertEquals(200,response.getStatusCode());
    System.debug(LoggingLevel.ERROR,'${marker}'+JSON.serialize(new Map<String,Object>{
        'nonce'=>nonce,'digest'=>digest,'body'=>JSON.deserializeUntyped(response.getBody())}));
    }
  `;
}

export function readCashWitness(native, { deploymentId, buildId, commit, actorHash }) {
  assert.equal(native.status, 0);
  assert.equal(native.result.compiled, true);
  assert.equal(native.result.success, true);
  const lines = String(native.result.logs).split(/\r?\n/u)
    .filter(line => /\|USER_DEBUG\|\[\d+\]\|ERROR\|FCOS_CANONICAL_CASH_WITNESS=/u.test(line));
  assert.equal(lines.length, 1);
  const proof = JSON.parse(lines[0].split(marker)[1]);
  if (Object.keys(proof).length === 1 && proof.pending === true) return { pending:true };
  assert.deepEqual(Object.keys(proof).sort(), ['body', 'digest', 'nonce']);
  assert.match(proof.nonce, /^[a-f0-9]{32}$/u);
  assert.match(proof.digest, /^[a-f0-9]{64}$/u);
  assert.deepEqual(proof.body, {
    ok:true, version:3, purpose:'reporting-witness', requestId:proof.nonce, deploymentId, buildId,
    commit, orgId, actorHash, witnessDigest:proof.digest, cashReportVerified:true, businessWrites:0,
  });
  return { deploymentId, buildId, witnessDigest:proof.digest, cashReportVerified:true, businessWrites:0 };
}

/** Invoke only after the protected release journal verifies entry activation for this deployment. */
export async function collectCashWitness({ manifest, staged, provider, cashEventId, openedAt, env = process.env,
  runProbe = runCanonicalSalesforceProbe }) {
  try {
    validateManifest(manifest);
    assert.equal(manifest.runtimeProfile, TRADE_FX_SIGNED_RUNTIME_PROFILE);
    assert.equal(manifest.targets.origin, origin);
    const expected = { deploymentId:staged.id, buildId:manifest.build.buildId, commit:manifest.candidate.sha,
      actorHash:manifest.reportingActorHash };
    const verifyAlias = async () => {
      const live = await provider.currentProduction();
      assert.deepEqual([live.id,live.buildId,live.sha], [expected.deploymentId,expected.buildId,expected.commit]);
      assertTradeFxRuntimeDeployment(manifest,live);
    };
    await verifyAlias();
    const apex = buildCashWitnessApex({ ...expected, cashEventId, openedAt,
      reportingActorId:env.FCOS_TRADE_FX_REPORTING_ACTOR_ID });
    const proof = readCashWitness(await runProbe({ apex, env }), expected);
    await verifyAlias();
    return { ...proof, manifestHash:digest(manifest), actorHash:expected.actorHash };
  } catch {
    throw new Error('TRADE_FX_CASH_WITNESS_UNVERIFIED');
  }
}
