import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { verifyCanonicalValuation } from './trade-fx-canonical-activation.mjs';

import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, targets, validateManifest } from './contract.mjs';
import { assertTradeFxRuntimeDeployment, usesTradeFxSignedRuntime, TRADE_FX_RUNTIME_PROFILE } from './trade-fx-runtime-profile.mjs';

import { checkReviewedTradeFxObservedRates } from './trade-fx-reviewed-rates.mjs';

const orgId = fcosSalesforceEnvironment('production').orgId;
const origin = targets().origin;
const pairCode = new Set(['EUR/USD', 'USD/HKD']);
const probeHeader = 'FCOS_CANONICAL_V2_ACTIVATION_PROBE=';

export function buildCanonicalValuationApex(cases) {
  assert.equal(cases.length, 3);
  assert.equal(new Set(cases.map(({ pair, date }) => pair + ':' + date)).size, cases.length);
  const requests = cases.map(({ pair, date }) => {
    assert.ok(pairCode.has(pair));
    assert.match(date, /^(?!0000)\d{4}-\d{2}-\d{2}$/u);
    const parsed = new Date(date + 'T00:00:00.000Z');
    assert.ok(Number.isFinite(+parsed));
    assert.equal(parsed.toISOString().slice(0,10), date);
    return "new List<String>{'" + pair + "','" + date + "'}";
  });
  return String.raw`
    Id orgId=UserInfo.getOrganizationId();
    System.assertEquals((Id)'${orgId}',orgId);
    System.assertEquals(false,[SELECT IsSandbox FROM Organization WHERE Id=:orgId].IsSandbox);
    Map<String,Object> bindings=new Map<String,Object>{'orgId'=>orgId};
    List<SObject> settings=Database.queryWithBinds(
        'SELECT Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId=:orgId',
        bindings,AccessLevel.USER_MODE);
    System.assert(settings.size()<=1);
    if(!settings.isEmpty()) {
        System.assertEquals(false,(Boolean)settings[0].get('Valuation_V2_Enabled__c'));
        System.assertEquals(false,(Boolean)settings[0].get('Valuation_V2_Entry_Enabled__c'));
    }
    System.assertEquals(0,Limits.getDmlStatements());
    List<Object> receipts=new List<Object>();
    for(List<String> scenario : new List<List<String>>{${requests.join(',')}}) {
        String stamp=Datetime.now().formatGmt('yyyy-MM-dd\'T\'HH:mm:ss.SSS\'Z\'');
        String nonce=EncodingUtil.convertToHex(Crypto.generateAesKey(128));
        String payload=JSON.serialize(new Map<String,Object>{
            'version'=>2,'purpose'=>'valuation','pair'=>scenario[0],'valuationDate'=>scenario[1]});
        String signature=EncodingUtil.base64Encode(Crypto.signWithCertificate(
            'RSA-SHA256',Blob.valueOf(stamp+'.'+nonce+'.'+payload),'FCOS_Company_FX_Signing'));
        HttpRequest request=new HttpRequest();
        request.setEndpoint('${origin}/api/salesforce/company-fx');
        request.setMethod('POST');
        request.setTimeout(12000);
        request.setHeader('Content-Type','application/json');
        request.setHeader('x-salesforce-org-id',String.valueOf(orgId));
        request.setHeader('x-salesforce-event-id',nonce);
        request.setHeader('x-salesforce-timestamp',stamp);
        request.setHeader('x-salesforce-signature','rsa-sha256='+signature);
        request.setBody(payload);
        HttpResponse response=new Http().send(request);
        receipts.add(new Map<String,Object>{'httpStatus'=>response.getStatusCode(),
            'sentRequestId'=>nonce,'body'=>JSON.deserializeUntyped(response.getBody())});
    }
    System.assertEquals(0,Limits.getDmlStatements());
    System.assertEquals(0,Limits.getEmailInvocations());
    System.assertEquals(0,Limits.getFutureCalls());
    System.assertEquals(0,Limits.getQueueableJobs());
    System.debug(LoggingLevel.ERROR,'${probeHeader}'+JSON.serialize(receipts));
  `;
}

export function readCanonicalValuationReceipt(native) {
  assert.equal(native.status,0);
  assert.equal(native.result.compiled,true);
  assert.equal(native.result.success,true);
  const rows=String(native.result.logs).split(/\r?\n/u)
    .filter(row=>/^.*\|USER_DEBUG\|\[\d+\]\|ERROR\|FCOS_CANONICAL_V2_ACTIVATION_PROBE=/u.test(row));
  assert.equal(rows.length,1);
  const observations=JSON.parse(rows[0].split(probeHeader)[1]);
  assert.ok(Array.isArray(observations));
  return observations;
}

/** Collect the signed valuation leg within the protected live observation on the current alias. */
export async function collectCanonicalValuation({ manifest, staged, provider, cases, env = process.env,
  execute = execFileSync, makeSalesforce = cliSalesforceProvider, authenticate = authenticateHostedSalesforce }) {
  const assertLiveAlias = async () => {
    const live = await provider.currentProduction();
    assert.deepEqual([live.sha, live.buildId, live.id], [manifest.candidate.sha, manifest.build.buildId, staged.id]);
    if (usesTradeFxSignedRuntime(manifest)) assertTradeFxRuntimeDeployment(manifest,live);
    return live;
  };
  validateManifest(manifest);
  assert.ok(manifest.runtimeProfile === TRADE_FX_RUNTIME_PROFILE || usesTradeFxSignedRuntime(manifest));
  assert.equal(manifest.targets.origin, origin);
  const signed=usesTradeFxSignedRuntime(manifest);
  const reviewed=signed ? manifest.reviewedRateCases : cases;
  const apex = buildCanonicalValuationApex(reviewed);
  const liveBefore = await assertLiveAlias();
  let valuation, pending=0;
  try {
    valuation = readCanonicalValuationReceipt(await runCanonicalSalesforceProbe({ apex, env, execute, makeSalesforce, authenticate }));
    if (signed) {
      ({pending}=checkReviewedTradeFxObservedRates(reviewed,valuation,{allowPending:true}));
      verifyCanonicalValuation({ orgId, observations:valuation,
        allowMissingApprovals:pending>0,
        cases:reviewed.map(({pair,date},index)=>({pair,date,approvedRate:valuation[index].body.rate})) });
    } else verifyCanonicalValuation({ orgId, cases, observations:valuation });
  } catch {
    throw new Error('TRADE_FX_SIGNED_VALUATION_UNVERIFIED');
  }
  const liveAfter = await assertLiveAlias();
  return signed
    ? { manifestHash:digest(manifest), deploymentId:staged.id, buildId:manifest.build.buildId,
      approvedRangeCases:2-pending, verifiedGapCases:1, businessWrites:0,
      ...(pending ? {pendingRangeCases:pending} : {}) }
    : { liveBefore, liveAfter, valuation };
}

export async function runCanonicalSalesforceProbe({ apex, env = process.env, execute = execFileSync,
  makeSalesforce = cliSalesforceProvider, authenticate = authenticateHostedSalesforce }) {
  const org = fcosSalesforceEnvironment('production');
  const directory = mkdtempSync(join(tmpdir(), 'fcos-canonical-fx-read-'));
  try {
    const cliEnv = authenticate({ directory, cwd:process.cwd(), env, requireMirrorCredential:false, onlyProductionForSigningRead:true });
    await makeSalesforce({ commandEnvironment:cliEnv }).verifyIdentity(org);
    const file = join(directory, 'probe.apex');
    writeFileSync(file, apex, { flag:'wx', mode:0o600 });
    const output = execute('sf', ['apex', 'run', '--target-org', org.alias, '--file', file, '--json'], {
      env:cliEnv, encoding:'utf8', stdio:['ignore','pipe','pipe'], timeout:60000, maxBuffer:4*1024*1024,
    });
    return JSON.parse(output);
  } finally {
    rmSync(directory, { recursive:true, force:true });
  }
}
