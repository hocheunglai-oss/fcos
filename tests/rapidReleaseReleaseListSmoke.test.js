import assert from 'node:assert/strict';
import test from 'node:test';
import { stagedBrowserRequestAllowed } from '../scripts/lib/rapid-release/smoke.mjs';
import { verifyReleaseListHeldSeed, releaseListReadPath, releaseListDesktopRoute } from '../scripts/lib/rapid-release/release-list-smoke.mjs';

const origin = 'https://candidate.example.com';
const request = (path, { method = 'POST', type = 'fetch', name = 'releaseList', body = { action:'list' } } = {}) => ({
  url:() => origin + path, method:() => method, resourceType:() => type,
  headers:() => ({ 'x-fcos-function-name':name }), postData:() => JSON.stringify(body),
});

test('Release List smoke allows only the post-migration normal-role desktop and safe list read', () => {
  const qualified = { origin, normal:true, releaseListRequired:true };
  assert.equal(stagedBrowserRequestAllowed(request(releaseListReadPath),qualified),true);
  assert.equal(stagedBrowserRequestAllowed(request(releaseListDesktopRoute,{method:'GET',type:'document'}),qualified),true);
  assert.equal(stagedBrowserRequestAllowed(request(releaseListReadPath),{...qualified,normal:false}),false);
  assert.equal(stagedBrowserRequestAllowed(request(releaseListReadPath),{...qualified,releaseListRequired:false}),false);
  for (const denied of [
    request(releaseListReadPath,{name:'releaseListSave',body:{action:'create'}}),
    request(releaseListReadPath,{name:'releaseListAcceptance',body:{action:'recordAcceptance'}}),
    request(releaseListReadPath,{body:{action:'list',unknown:true}}),
  ]) assert.equal(stagedBrowserRequestAllowed(denied,qualified),false);
});

test('Release List smoke refuses early approval or an acceptance affordance for the unverified seed', () => {
  const entry = { id:'1fd2548c-8936-4e44-bbb8-c323b85ea5e8',title:'Salesforce Invoices tab Deprecated change',
    description:'Production on hold.',targets:[{target:'salesforce',revision:null,status:'pending_verification',
      canAccept:false,acceptance:null,evidenceFingerprint:null,evidence:[]}] };
  assert.deepEqual(verifyReleaseListHeldSeed({data:{canManage:true,entries:[entry]}}),{administratorReadVerified:true,seedHoldVerified:true});
  for (const patch of [{status:'production_approved'},{canAccept:true},{revision:'a'.repeat(64)}]) {
    const drift = { ...entry, targets:[{...entry.targets[0],...patch}] };
    assert.throws(() => verifyReleaseListHeldSeed({canManage:true,entries:[drift]}),{code:'SMOKE_RELEASE_LIST_HOLD_UNVERIFIED'});
  }
});
