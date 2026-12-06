import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { digest, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { assertSmokeProof } from './engine.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { runCanonicalSalesforceProbe } from './trade-fx-canonical-valuation-probe.mjs';
import { TRADE_FX_REPORTING_PERMISSION } from './trade-fx-reporting-grant.mjs';
import { assertTradeFxRuntimeDeployment, tradeFxRuntimeProfileBinding, usesTradeFxRuntimeContinuation } from './trade-fx-runtime-profile.mjs';
import { tradeFxRuntimeActorHash } from './trade-fx-signed-runtime-readiness.mjs';
import { tradeFxStaffAccessQuery, verifyTradeFxStaffAccess } from './trade-fx-staff-access.mjs';

const signedRelease = Object.freeze({
  sha: '16c0857eef558febed8b5db9b8b6dfb121e30cb2',
  deploymentId: 'dpl_FgfV9VYHWeRgJTvmuZKaRc9dDZXH',
  buildId: '0882740cbb2750268db23c88be0dd495a0b69b48d6cedbb049a11c1e6726c1b3',
  releaseId: 'rapid-16c0857e-fx-uat-invoice-qat-fixture-recovery',
  manifestHash: '6f4ef6430f9e730b591bfebdfcd5ee327489fe4be5a0d3922eca3c7f5e4b6829',
  dispatcher: 'b63d44a4d7e097e1a804f6da40d841377475e4e0',
  runId: 47178379837,
  attempt: 5,
  conclusion: 'failure',
  approvalId: 8266009160,
  promotionId: 8268729179,
  reportingId: 8268720093,
  readinessId: 8269649199,
  activationIntentId: 8269660026,
  activationReceiptId: 8269662663,
  openedAt: '2026-12-03T21:34:29.973Z',
  reportingActorHash: '1a640c44128eede149e7307d5863d4fb58daae894c381e558374d35274c08f71',
  staffAccessDigest: '34152110d616a37ca66c8d0d120b42c591d3d7502587bc0af74016e990708383',
});
const stemRelease = Object.freeze({
  sha: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead',
  deploymentId: 'dpl_6rNAoPh7S6VpdUobRYgvpy2A8nxG',
  buildId: '3db49929de1c347dc3e8c649eef0c8e35ddb718e8922d140471d81a6064d4197',
  artifactDigest: '3e85d4daa4baf57d90154a5d18f2a00bd2fc3439c1da0dbd7508d01df1c147c2',
  releaseId: 'rapid-61b883c04f0e-stem-charge-protected-stage-production-recovery',
  manifestHash: '9db48ab48f56deca1943ad08dd80e1a78781e7f27dd909fc62d36f84e2de8a8c',
  dispatcher: 'e8ad9f2b14705f1bae8dcb6af0b3f01b8150abc9',
  runId: 47453519445,
  attempt: 2,
  conclusion: 'success',
  approvalId: 8300989441,
  promotionId: 8301547086,
  completionId: 8301729765,
});
const repoId = 1278654816;
const ownerId = 265701760;
const botId = 41898282;
const production = fcosSalesforceEnvironment('production');
const marker = 'FCOS_TRADE_FX_CONTINUATION_READ=';
const lineageError = 'TRADE_FX_RUNTIME_CONTINUATION_LINEAGE_UNVERIFIED';
const aliasError = 'TRADE_FX_RUNTIME_CONTINUATION_ALIAS_CHANGED';
const settingsError = 'TRADE_FX_RUNTIME_CONTINUATION_SETTINGS_UNVERIFIED';
const liveError = 'TRADE_FX_RUNTIME_CONTINUATION_LIVE_UNVERIFIED';

function journalFor(github, { sha, releaseId, manifestHash }) {
  return new DeploymentJournal({ github: { ...github, candidateSha: sha }, releaseId, manifestHash,
    actorIds: [botId, ownerId] });
}

function journalRecord(chain, id, pin, event) {
  const record = chain.find(row => row.id === id);
  check(record?.sha === pin.sha && record.ref === pin.sha && record.creator?.id === botId
    && record.creator?.login === 'github-actions[bot]' && record.repository_url === 'https://api.github.com/repos/' + targets().repository
    && record.environment === 'fcos-release-journal-v1' && record.task === 'fcos-release-journal'
    && record.payload.event === event, lineageError);
  return record.payload.data;
}

function exactDeployment(deployment, pin, acceptedStates = ['READY']) {
  return deployment?.id === pin.deploymentId && deployment.sha === pin.sha && deployment.buildId === pin.buildId
    && acceptedStates.includes(deployment.state) && deployment.target === 'production';
}

async function readHistoricRelease(github, pin) {
  const path = '/repos/' + targets().repository;
  const [run, chain] = await Promise.all([
    github.read(path + '/actions/runs/' + pin.runId),
    journalFor(github, pin).read(),
  ]);
  check(run?.id === pin.runId && run.repository?.id === repoId && run.actor?.id === ownerId
    && run.actor.login === targets().account && run.head_sha === pin.dispatcher && run.head_branch === 'main'
    && run.event === 'workflow_dispatch' && run.path === '.github/workflows/fcos-rapid-release.yml'
    && run.display_title === `FCOS rapid resume ${pin.manifestHash} ${pin.sha}`
    && run.run_attempt === pin.attempt && run.status === 'completed' && run.conclusion === pin.conclusion, lineageError);
  const approval = journalRecord(chain, pin.approvalId, pin, 'approval.accepted');
  const promotion = journalRecord(chain, pin.promotionId, pin, 'promote.result');
  check(approval.runId === pin.runId && approval.candidateSha === pin.sha && approval.deploymentId === pin.deploymentId
    && approval.buildId === pin.buildId && approval.manifestHash === pin.manifestHash && approval.reviewer === targets().account
    && approval.nativeReviewVerified === true && approval.environment === 'fcos-production-release'
    && promotion.outcome === 'applied' && promotion.operationId === pin.releaseId + '-promote'
    && exactDeployment(promotion.result, pin) && !pendingOperations(chain).length, lineageError);
  return { chain, approval, promotion: promotion.result };
}

function verifyOriginalCashEntryActivation(signed) {
  const readiness = journalRecord(signed.chain, signedRelease.readinessId, signedRelease, 'trade_fx.live_readiness');
  const reporting = journalRecord(signed.chain, signedRelease.reportingId, signedRelease, 'trade_fx.reporting_readiness');
  const intent = journalRecord(signed.chain, signedRelease.activationIntentId, signedRelease, 'trade_fx.entry_activation.intent');
  const result = journalRecord(signed.chain, signedRelease.activationReceiptId, signedRelease, 'trade_fx.entry_activation.result');
  const exactSigned = value => value.deploymentId === signedRelease.deploymentId && value.buildId === signedRelease.buildId
    && value.manifestHash === signedRelease.manifestHash && value.businessWrites === 0;
  check(exactSigned(reporting) && reporting.reportingActorHash === signedRelease.reportingActorHash
    && reporting.reportingGrantVerified === true && reporting.businessEntryClosed === true
    && exactSigned(readiness) && readiness.signedRuntimeVerified === true && readiness.entryClosedDuringProbe === true
    && readiness.cashWitnessAbsent === true && readiness.observationMs >= 300000
    && readiness.approvedRateCases === 2 && readiness.confirmedGapCases === 1, lineageError);
  check(intent.request?.readinessDigest === digest(readiness) && digest(intent.request) === intent.requestHash
    && intent.request.deploymentId === signedRelease.deploymentId && intent.request.buildId === signedRelease.buildId
    && intent.request.openedAt === signedRelease.openedAt && intent.request.staffAccessDigest === signedRelease.staffAccessDigest
    && intent.request.before?.legacyFx === false && intent.request.before?.legacyCash === false
    && intent.request.before?.valuation === false && intent.request.before?.entry === false
    && result.operationId === intent.operationId && result.outcome === 'applied' && result.result?.entryEnabled === true
    && result.result.legacySettingsPreserved === true && result.result.businessWrites === 0
    && signed.chain.at(-1)?.id === signedRelease.activationReceiptId
    && !signed.chain.some(({ payload }) => ['trade_fx.cash_witness_verified', 'live.passed', 'release.complete'].includes(payload.event)), lineageError);
  return {
    runId: signedRelease.runId, deploymentId: signedRelease.deploymentId, manifestHash: signedRelease.manifestHash,
    activationReceiptId: signedRelease.activationReceiptId, activationDigest: digest(result), openedAt: signedRelease.openedAt,
  };
}

export async function readOriginalTradeFxCashActivation(github) {
  return verifyOriginalCashEntryActivation(await readHistoricRelease(github, signedRelease));
}

function verifyHistoricalActivation(signed, stem, signedDeployment, runtimeDigest) {
  verifyOriginalCashEntryActivation(signed);
  const complete = journalRecord(stem.chain, stemRelease.completionId, stemRelease, 'release.complete');
  check(stem.approval.previousDeploymentId === signedRelease.deploymentId && complete.deploymentId === stemRelease.deploymentId
    && stem.promotion.artifactDigest === stemRelease.artifactDigest && stem.promotion.tradeFxRuntimeDigest === undefined
    && exactDeployment(signedDeployment, signedRelease) && signedDeployment.tradeFxRuntimeDigest === runtimeDigest
    && signed.promotion.tradeFxRuntimeDigest === runtimeDigest
    && signedDeployment.artifactDigest === signed.promotion.artifactDigest, lineageError);
}

function exactContinuationStage(deployment, manifest, staged, acceptedStates) {
  return /^dpl_[A-Za-z0-9]+$/u.test(staged?.id) && staged.id !== stemRelease.deploymentId
    && exactDeployment(deployment, { ...stemRelease, deploymentId: staged.id }, acceptedStates)
    && deployment.artifactDigest === stemRelease.artifactDigest && deployment.manifestHash === digest(manifest)
    && deployment.tradeFxRuntimeDigest === tradeFxRuntimeProfileBinding(manifest).tradeFxRuntimeDigest
    && deployment.operationId === manifest.releaseId + '-stage';
}

export function verifyResumedPromotion(chain, manifest, staged, phase) {
  const events = chain.map(row => row.payload);
  const exact = data => data?.deploymentId === staged.id && data.buildId === stemRelease.buildId;
  const approval = events.find(({ event }) => event === 'approval.accepted');
  const stage = events.find(({ event }) => event === 'stage.result');
  const smoke = events.find(({ event, data }) => event === 'smoke.passed' && exact(data));
  const intent = events.find(({ event }) => event === 'promote.intent');
  const result = events.find(({ event }) => event === 'promote.result');
  const request = intent?.data.request;
  check(approval && exact(approval.data) && approval.data.manifestHash === digest(manifest)
    && approval.data.nativeReviewVerified === true && approval.data.previousDeploymentId === stemRelease.deploymentId
    // A stage submission can be recorded before READY. Its subsequent smoke,
    // READY promotion receipt and exact READY live alias establish readiness.
    && stage?.data.outcome === 'applied' && exactContinuationStage(stage.data.result, manifest, staged, ['INITIALIZING', 'QUEUED', 'BUILDING', 'READY'])
    && smoke && request?.previousDeploymentId === stemRelease.deploymentId && exact(request)
    && intent.data.operationId === manifest.releaseId + '-promote' && intent.data.requestHash === digest(request)
    && events.indexOf(stage) < events.indexOf(smoke) && events.indexOf(smoke) < events.indexOf(approval)
    && events.indexOf(approval) < events.indexOf(intent)
    && (result ? result.data.outcome === 'applied' && exactContinuationStage(result.data.result, manifest, staged)
      && result.data.operationId === intent.data.operationId && events.indexOf(intent) < events.indexOf(result) : phase === 'promote'), aliasError);
  assertSmokeProof(smoke.data, manifest, staged);
}

const settingsQuery = 'SELECT Id, SetupOwnerId, Enabled__c, Cash_Enabled__c, Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c'
  + " FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId = '" + production.orgId + "' LIMIT 2";
const settingsActive = row => row?.SetupOwnerId === production.orgId && /^[A-Za-z0-9]{18}$/u.test(row.Id)
  && row.Enabled__c === false && row.Cash_Enabled__c === false
  && row.Valuation_V2_Enabled__c === true && row.Valuation_V2_Entry_Enabled__c === true;

async function verifyNativeSettings({ env, cwd, actorId }) {
  const directory = mkdtempSync(join(tmpdir(), 'fcos-fx-continuation-read-'));
  try {
    const cliEnv = authenticateHostedSalesforce({ directory, cwd, env,
      requireMirrorCredential: false, onlyProductionForSigningRead: true });
    const identity = await cliSalesforceProvider({ cwd, commandEnvironment: cliEnv }).verifyIdentity(production);
    check(identity.instanceUrl === production.instanceUrl, settingsError);
    function query(soql) {
      const response = JSON.parse(execFileSync('sf', ['data', 'query', '--target-org', production.alias, '--query', soql, '--json'],
        { cwd, env: cliEnv, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 25000, maxBuffer: 128000 }));
      const rows = response.result;
      check(response.status === 0 && rows?.done === true && !rows.nextRecordsUrl && Array.isArray(rows.records)
        && rows.totalSize === rows.records.length, settingsError);
      return rows;
    }
    const settings = query(settingsQuery).records;
    check(settings.length === 1 && settingsActive(settings[0]), settingsError);
    const reporting = query("SELECT AssigneeId, Assignee.IsActive, PermissionSet.Name, PermissionSet.IsOwnedByProfile,"
      + " PermissionSet.PermissionsModifyAllData, PermissionSet.PermissionsViewAllData FROM PermissionSetAssignment"
      + " WHERE IsActive = true AND PermissionSetGroupId = null AND AssigneeId = '" + actorId
      + "' AND PermissionSet.Name = '" + TRADE_FX_REPORTING_PERMISSION + "' LIMIT 2").records;
    const [grant] = reporting;
    check(reporting.length === 1 && grant.AssigneeId === actorId && grant.Assignee?.IsActive === true
      && grant.PermissionSet?.Name === TRADE_FX_REPORTING_PERMISSION && grant.PermissionSet.IsOwnedByProfile === false
      && grant.PermissionSet.PermissionsModifyAllData === false && grant.PermissionSet.PermissionsViewAllData === false, settingsError);
    const staff = verifyTradeFxStaffAccess(query(tradeFxStaffAccessQuery), signedRelease.staffAccessDigest);
    check(staff.activeDirectGrants >= 2 && staff.businessWrites === 0, settingsError);
  } catch (error) {
    check(false, error?.code === 'TRADE_FX_STAFF_ACCESS_UNVERIFIED' ? error.code : settingsError);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}

export function buildTradeFxContinuationApex({ deploymentId, buildId, actorHash }) {
  check(/^dpl_[A-Za-z0-9]+$/u.test(deploymentId) && /^[a-f0-9]{64}$/u.test(buildId)
    && /^[a-f0-9]{64}$/u.test(actorHash), liveError);
  return String.raw`
    Id orgId=UserInfo.getOrganizationId();
    System.assertEquals((Id)'${production.orgId}',orgId);
    System.assertEquals(false,[SELECT IsSandbox FROM Organization WHERE Id=:orgId].IsSandbox);
    String query='SELECT Id, Enabled__c, Cash_Enabled__c, Valuation_V2_Enabled__c, Valuation_V2_Entry_Enabled__c FROM Fcos_Trading_FX_Setting__c WHERE SetupOwnerId=:orgId LIMIT 2';
    Map<String,Object> binds=new Map<String,Object>{'orgId'=>orgId};
    List<SObject> settingsBefore=Database.queryWithBinds(query,binds,AccessLevel.USER_MODE);
    System.assertEquals(1,settingsBefore.size());
    System.assertEquals(false,settingsBefore[0].get('Enabled__c'));
    System.assertEquals(false,settingsBefore[0].get('Cash_Enabled__c'));
    System.assertEquals(true,settingsBefore[0].get('Valuation_V2_Enabled__c'));
    System.assertEquals(true,settingsBefore[0].get('Valuation_V2_Entry_Enabled__c'));
    String stamp=Datetime.now().formatGmt('yyyy-MM-dd\'T\'HH:mm:ss.SSS\'Z\'');
    String nonce=EncodingUtil.convertToHex(Crypto.generateAesKey(128));
    String payload=JSON.serialize(new Map<String,Object>{
        'version'=>3,'purpose'=>'reporting-readiness','deploymentId'=>'${deploymentId}',
        'buildId'=>'${buildId}','actorHash'=>'${actorHash}'});
    String signature=EncodingUtil.base64Encode(Crypto.signWithCertificate(
        'RSA-SHA256',Blob.valueOf(stamp+'.'+nonce+'.'+payload),'FCOS_Company_FX_Signing'));
    HttpRequest request=new HttpRequest();
    request.setEndpoint('${targets().origin}/api/salesforce/company-fx');
    request.setMethod('POST');
    request.setTimeout(20000);
    request.setHeader('Content-Type','application/json');
    request.setHeader('x-salesforce-org-id',String.valueOf(orgId));
    request.setHeader('x-salesforce-event-id',nonce);
    request.setHeader('x-salesforce-timestamp',stamp);
    request.setHeader('x-salesforce-signature','rsa-sha256='+signature);
    request.setBody(payload);
    HttpResponse response=new Http().send(request);
    List<SObject> settingsAfter=Database.queryWithBinds(query,binds,AccessLevel.USER_MODE);
    System.assertEquals(settingsBefore,settingsAfter);
    System.assertEquals(0,Limits.getDmlStatements());
    System.assertEquals(0,Limits.getEmailInvocations());
    System.assertEquals(0,Limits.getQueueableJobs());
    System.assertEquals(0,Limits.getFutureCalls());
    System.assertEquals(200,response.getStatusCode());
    System.debug(LoggingLevel.ERROR,'${marker}'+JSON.serialize(new Map<String,Object>{
        'nonce'=>nonce,'body'=>JSON.deserializeUntyped(response.getBody())}));
  `;
}

export function verifyTradeFxContinuationSignedRead(native, { deploymentId, buildId, commit, actorHash }) {
  try {
    const lines = String(native?.result?.logs).split(/\r?\n/u)
      .filter(line => /\|USER_DEBUG\|\[\d+\]\|ERROR\|FCOS_TRADE_FX_CONTINUATION_READ=/u.test(line));
    check(native?.status === 0 && native.result.compiled === true && native.result.success === true && lines.length === 1, liveError);
    const proof = JSON.parse(lines[0].split(marker)[1]);
    check(Object.keys(proof).sort().join(',') === 'body,nonce'
      && /^[a-f0-9]{32}$/u.test(proof.nonce) && digest(proof.body) === digest({
      ok: true, version: 3, purpose: 'reporting-readiness', requestId: proof.nonce,
      deploymentId, buildId, commit, orgId: production.orgId, actorHash, completeEmptyProjection: true, businessWrites: 0,
    }), liveError);
  } catch {
    throw Object.assign(new Error(liveError), { code: liveError });
  }
}

export async function verifyTradeFxRuntimeContinuation({ manifest, github, provider, env = process.env, cwd = process.cwd(), phase, staged },
  { readSettings = verifyNativeSettings, runProbe = runCanonicalSalesforceProbe } = {}) {
  check(usesTradeFxRuntimeContinuation(manifest) && ['stage', 'promote', 'live'].includes(phase), lineageError);
  const manifestHash = validateManifest(manifest);
  const binding = tradeFxRuntimeProfileBinding(manifest);
  const { repo, user } = await github.identity();
  check(repo?.id === repoId && repo.full_name === targets().repository && repo.owner?.id === ownerId
    && (user?.id === botId || user?.id === ownerId) && manifest.build.buildId === stemRelease.buildId, lineageError);
  const journal = journalFor(github, { ...manifest, sha: manifest.candidate.sha, manifestHash });
  const [signed, stem, signedDeployment, initialAlias] = await Promise.all([
    readHistoricRelease(github, signedRelease),
    readHistoricRelease(github, stemRelease),
    provider.ready(signedRelease.deploymentId),
    provider.currentProduction(),
    journal.assertNoUnresolvedOtherRelease(),
  ]);
  verifyHistoricalActivation(signed, stem, signedDeployment, binding.tradeFxRuntimeDigest);
  const onStem = exactDeployment(initialAlias, stemRelease) && initialAlias.artifactDigest === stemRelease.artifactDigest
    && initialAlias.manifestHash === stem.promotion.manifestHash && initialAlias.operationId === stem.promotion.operationId
    && initialAlias.tradeFxRuntimeDigest === undefined;
  if (phase === 'stage') check(onStem, aliasError);
  if (phase !== 'stage') {
    check(exactContinuationStage(staged, manifest, staged), aliasError);
    assertTradeFxRuntimeDeployment(manifest, staged);
    if (phase === 'live' || !onStem) {
      check(exactContinuationStage(initialAlias, manifest, staged), aliasError);
      assertTradeFxRuntimeDeployment(manifest, initialAlias);
      verifyResumedPromotion(await journal.read(), manifest, staged, phase);
    }
    const actorId = env.FCOS_TRADE_FX_REPORTING_ACTOR_ID;
    check(typeof actorId === 'string' && /^005[A-Za-z0-9]{15}$/u.test(actorId)
      && tradeFxRuntimeActorHash(actorId) === signedRelease.reportingActorHash, settingsError);
    await readSettings({ env, cwd, actorId });
    if (phase === 'live') {
      const expected = { deploymentId: staged.id, buildId: staged.buildId, commit: staged.sha,
        actorHash: signedRelease.reportingActorHash };
      try {
        const native = await runProbe({ apex: buildTradeFxContinuationApex(expected), env });
        verifyTradeFxContinuationSignedRead(native, expected);
      } catch {
        check(false, liveError);
      }
    }
  }
  const latestAlias = await provider.currentProduction();
  check(digest(latestAlias) === digest(initialAlias), aliasError);
  return {
    phase, profile: manifest.runtimeProfile, ...binding, manifestHash, candidateSha: manifest.candidate.sha,
    previousDeploymentId: manifest.previous.deploymentId, buildId: manifest.build.buildId,
    observedAt: new Date().toISOString(), businessWrites: 0,
    originalRunId: signedRelease.runId, originalDeploymentId: signedRelease.deploymentId,
    entryActivationReceiptId: signedRelease.activationReceiptId, entryOpenedAt: signedRelease.openedAt,
    stemPromotionReceiptId: stemRelease.promotionId, cashWitnessPending: true,
    ...(phase === 'live' ? { deploymentId: staged.id, signedReadVerified: true, completeEmptyProjection: true } : {}),
  };
}
