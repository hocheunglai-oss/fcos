import assert from 'node:assert/strict';
import test from 'node:test';
import { fcosConnectionIdentifier, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { createManifest, validateManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import {
  BACKLOG_APP_REPORTER_RELEASE, WEEKLY_OUTCOME_QUALIFICATION_ID, WEEKLY_OUTCOME_RELEASE,
  dedicatedReporterSchemaDigest, isWeeklyOutcomeContinuation, isReleaseListReporterContinuation,
  requireTradeFxRuntimeAdmission, requiresMonthlyOfficeWorkbookSmoke, requiresReleaseListSmoke,
  requiresStaffPaymentStageBinding, STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

import { stagedBrowserRequestAllowed, verifyUnpublishedWeeklyDesktop } from '../scripts/lib/rapid-release/smoke.mjs';
import { verifyReleasedInvoiceEvidence, verifyReleaseListHeldSeed } from '../scripts/lib/rapid-release/release-list-smoke.mjs';
import { readVerifiedReporterPredecessor } from '../scripts/lib/rapid-release/monthly-office-reporter-lineage.mjs';
import { tradeFxRuntimeProfileBinding } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
const common = {
  controllerSha: 'a'.repeat(40),
  publicEnvironment: { VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' },
  moduleInventory: DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
};
const input = { ...common, ...WEEKLY_OUTCOME_RELEASE, reportingActorHash, reporterConfigDigest,
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE };

test('weekly outcome controller qualifies the unchanged live source only', async () => {
  const options = { ...common, previous: input.previous, candidate: BACKLOG_APP_REPORTER_RELEASE.candidate,
    paths: [], releaseId: WEEKLY_OUTCOME_QUALIFICATION_ID };
  const manifest = createManifest(options);
  await requireTradeFxRuntimeAdmission({ manifest, phase: 'handover-qualification' });
  for (const phase of ['stage', 'production']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /QUALIFICATION_ONLY/);
  }
  assert.throws(() => createManifest({ ...options, candidate: input.candidate }));
  assert.throws(() => createManifest({ ...options, paths: input.paths }));
});

test('weekly outcome retains all authenticated checks and Release List smoke without migration', () => {
  const manifest = createManifest(input);
  assert.equal(validateManifest(manifest).length, 64);
  assert.equal(isWeeklyOutcomeContinuation(manifest), true);
  assert.equal(isReleaseListReporterContinuation(manifest), false);
  assert.equal(requiresReleaseListSmoke(manifest, false), true);
  assert.equal(requiresMonthlyOfficeWorkbookSmoke(manifest), true);
  assert.equal(requiresStaffPaymentStageBinding(manifest), true);
  assert.equal(manifest.selection.modules.length, 17);
  assert.equal(manifest.selection.normalRole, true);
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.prerequisites, null);
  assert.equal(dedicatedReporterSchemaDigest(manifest, 'promote'), input.previous.schemaDigest);
});

test('weekly outcome refuses drift in release source, actor, active environment, module coverage and scope', () => {
  const { candidate, previous, paths } = input;
  for (const changes of [
    { releaseId: input.releaseId + '-other' }, { runtimeProfile: undefined },
    { reportingActorHash: 'c'.repeat(64) }, { reporterConfigDigest: 'b'.repeat(64) },
    ...Object.keys(candidate).map(key => ({ candidate: { ...candidate, [key]: 'b'.repeat(candidate[key].length) } })),
    ...Object.keys(previous).map(key => ({ previous: { ...previous, [key]: 'e'.repeat(previous[key].length) } })),
    { paths: paths.slice(1) }, { paths: [...paths, paths[0]] }, { paths: [...paths, 'api/other.js'] },
    { moduleInventory: common.moduleInventory.slice(1) }, { prerequisites: { adapter: 'release-list-migration' } },
  ]) assert.throws(() => createManifest({ ...input, ...changes }), JSON.stringify(changes));
});

const origin = 'https://candidate.example.com';
const weekly = '/missing-nom-b/weekly';
const endpoint = '/api/functions/missingNomBWeeklySnapshot';

test('weekly staged access permits only the exact read and the normal desktop route', () => {
  const manifest = createManifest(input);
  const allow = (path, { method='POST', type='fetch', body='{}', headers={}, normal=true, candidate=manifest } = {}) =>
    stagedBrowserRequestAllowed({ url:()=>origin + path, method:()=>method, resourceType:()=>type,
      postData:()=>body, headers:()=>headers }, { origin, normal, manifest:candidate });
  const document = { method:'GET', type:'document' };
  assert.equal(allow(weekly, document), true);
  assert.equal(allow(endpoint), true);
  for (const options of [{ normal:false }, { candidate:{} }, { body:'null' }, { body:'{"action":"send"}' },
    { body:'[]' }, { method:'GET' }, { headers:{ 'x-fcos-function-name':'missingNomBWeeklyCron' } }]) {
    assert.equal(allow(endpoint, options), false);
  }
  assert.equal(allow(weekly, { ...document, normal:false }), false);
  assert.equal(allow('/api/functions/missingNomBWeeklyCron'), false);
  assert.equal(allow(endpoint+'?action=send'), false);
});

test('a generic 404, authentication denial or unexpected published data cannot pass first-publication smoke', async () => {
  const body = { code:'NOM_B_WEEKLY_NOT_FOUND', message:'No weekly report has been published.' };
  const check = (status, data) => {
    const locator = { waitFor:async()=>{}, filter:()=>locator };
    const page = { goto:async()=>{}, url:()=>origin + weekly, getByRole:()=>locator, getByLabel:()=>locator,
      waitForResponse:async()=>({ status:()=>status, json:async()=>data, finished:async()=>null }) };
    return verifyUnpublishedWeeklyDesktop({ page, origin });
  };
  assert.equal((await check(404,body)).unpublishedVerified,true);
  for (const [status, data] of [[404,{}],[403,body],[200,body],[404,{...body,snapshot:{}}],[404,{...body,code:'WRONG'}]]) {
    await assert.rejects(check(status,data),/SMOKE_WEEKLY/);
  }
});

test('the exact six-link released entry cannot substitute a pending or invented tester decision', () => {
  const target = {
    target:'salesforce', status:'released', canAccept:false, acceptance:null,
    releaseId:'deprecated-invoice-status-recovery-dec11-after-trial',
    revision:'2bb231fe9f95678ab67d046e2a43b53f0778cd97a653098b4f14c4cf02a3e13d',
    journalSha:'8bd43d0b16564d3578cf0948d40bbca24bc6df65',
    evidenceFingerprint:'4abada5b889241fb2dd7aac42d7519dc9283e8fcac918569ebaefeb4ae4e24b2',
    evidence:[
      {label:'Devee deployment 0AfHF000007OjhV0AS',url:fcosSalesforceEnvironment('devee').instanceUrl + '/lightning/setup/DeployStatus/home'},
      {label:'Verified shared mirror',url:'https://github.com/' + fcosConnectionIdentifier('salesforce', 'Shared Salesforce repository') + '/commit/d241f1972b76c2373ecba7899c96d33fe0245746'},
      {label:'QAT deployment 0AfBh000006rBjRKAU',url:fcosSalesforceEnvironment('qat').instanceUrl + '/lightning/setup/DeployStatus/home'},
      {label:'Protected sandbox workflow',url:'https://github.com/' + targets().repository + '/actions/runs/48819141810'},
      {label:'Production deployment 0Affu000001ExSfCAK',url:fcosSalesforceEnvironment('production').instanceUrl + '/lightning/setup/DeployStatus/home'},
      {label:'Protected Production workflow',url:'https://github.com/' + targets().repository + '/actions/runs/49009977169'},
    ],
  };
  const report = changes => ({ canManage:true,entries:[{id:'1fd2548c-8936-4e44-bbb8-c323b85ea5e8',
    title:'Salesforce Invoices tab Deprecated change',targets:[{...target,...changes}]}] });
  assert.equal(verifyReleasedInvoiceEvidence(report({})).releasedEvidenceVerified,true);
  assert.throws(()=>verifyReleaseListHeldSeed(report({})));
  for (const change of [{status:'pending_verification'}, {canAccept:true}, {acceptance:{outcome:'accepted'}},
    {evidence:target.evidence.slice(1)}, {evidence:[...target.evidence].reverse()}, {revision:null}]) {
    assert.throws(()=>verifyReleasedInvoiceEvidence(report(change)));
  }
});

test('the predecessor proof refuses an unpinned completed release before reading any older history', async () => {
  const manifest=createManifest(input);
  const current={...manifest.previous,currentDeploymentId:manifest.previous.deploymentId,observedAt:new Date().toISOString(),
    ...tradeFxRuntimeProfileBinding(manifest)};
  let calls=0;
  const github={pages:async()=> {
    calls++;
    return ['release.prepared','promote.result','live.passed','release.complete'].map((event, sequence)=>({
      id:sequence+1,payload:{event,sequence,releaseId:BACKLOG_APP_REPORTER_RELEASE.releaseId,manifestHash:'a'.repeat(64),
        data:{deploymentId:current.deploymentId}},
    }));
  }};
  await assert.rejects(readVerifiedReporterPredecessor({github,manifest,current}), /ORDINARY_APP_REPORTER_PREDECESSOR_UNVERIFIED/);
  assert.equal(calls,1);
});
