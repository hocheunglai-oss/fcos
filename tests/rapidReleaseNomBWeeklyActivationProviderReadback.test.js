import assert from 'node:assert/strict';
import test from 'node:test';
import {digest,targets} from '../scripts/lib/rapid-release/contract.mjs';
import {weeklyRosterKey} from '../scripts/lib/rapid-release/nom-b-weekly-activation/configuration-evidence.mjs';
import {deriveWeeklyIntents,nextWeeklyOperation} from '../scripts/lib/rapid-release/nom-b-weekly-activation/operation-journal.mjs';
import {environmentOperationComment,verifyAppliedWeeklyVariable as verify} from '../scripts/lib/rapid-release/nom-b-weekly-activation/provider-operation-proof.mjs';

const pin=targets();
const privateValue=['a','b','c'].map(ch=>ch.repeat(64)).join(',');
const approvedRosterDigest=digest(privateValue.split(','));
const plan={sourceCommit:'a'.repeat(40),baselineDeployment:'dpl_Word',configurationDigest:'b'.repeat(64),
  rosterDigest:approvedRosterDigest,manifestDigest:'d'.repeat(64),runId:456,attempt:1};
const [intent]=deriveWeeklyIntents(plan);
const fixture=()=>{
  const now=Date.parse('2026-12-14T10:00:00Z');
  const authority={projectId:pin.projectId,teamId:pin.teamId,principalId:'reviewed-vercel-actor',
    recordedIntentAt:now,intentExpiresAt:now+60000,completeActivityRead:true};
  const row={key:weeklyRosterKey,id:'env_Exact',type:'encrypted',target:['production'],
    createdAt:now+510,updatedAt:now+510,comment:environmentOperationComment(intent)};
  const matchingActivity=[{type:'env-variable-add',id:'uev_Exact',requestId:'request_Exact',
    createdAt:String(now+590),principalId:authority.principalId,payload:{id:row.id,projectId:pin.projectId}}];
  return {intent,row,matchingActivity,authority,privateValue,plan};
};
test('a native row comment and one matching creation event resolve the original journal operation',()=>{
  const evidence=fixture();
  const proof=verify(evidence);
  const next=nextWeeklyOperation({plan,records:[intent],operationProof:proof,
    observedRows:[{key:evidence.row.key,id:evidence.row.id,updatedAt:evidence.row.updatedAt,scopeVerified:true,expectedValueVerified:true}]});
  assert.equal(next.action,'record-result');
  assert.deepEqual(next.result,{kind:'applied',planDigest:intent.planDigest,operationId:intent.operationId,
    key:intent.key,rowId:'env_Exact',updatedAt:evidence.row.updatedAt,providerOperationId:'request_Exact'});
});
for(const [name, mutate] of [
  ['mismatched operation marker',s=>{s.row.comment='a different operation';}],
  ['missing marker',s=>{delete s.row.comment;}],
  ['changed variable',s=>{s.row.updatedAt++;}],
  ['row created before intent',s=>{s.row.createdAt=s.row.updatedAt=s.authority.recordedIntentAt-1;}],
  ['unverified value',s=>{s.privateValue=s.privateValue.slice(0,-1)+'f';}],
  ['wrong approved roster digest',s=>{s.plan={...s.plan,rosterDigest:'f'.repeat(64)};}],
  ['substituted roster and matching digest',s=>{s.privateValue=s.privateValue.slice(0,-1)+'f';s.plan={...s.plan,rosterDigest:digest(s.privateValue.split(','))};}],
  ['unverified actor',s=>{s.matchingActivity[0].principalId='other-actor';}],
  ['unverified project',s=>{s.matchingActivity[0].payload.projectId='another-project';}],
  ['event for a different row',s=>{s.matchingActivity[0].payload.id='other-row';}],
  ['event happened after the intent expired',s=>{s.matchingActivity[0].createdAt=s.authority.intentExpiresAt+1;}],
  ['event precedes the row timestamp',s=>{s.matchingActivity[0].createdAt=s.row.createdAt-1;}],
  ['multiple creation events',s=>{s.matchingActivity.push({...s.matchingActivity[0],id:'another-event'});}],
  ['no creation event',s=>{s.matchingActivity=[];}],
  ['missing provider request ID',s=>{delete s.matchingActivity[0].requestId;}],
  ['incomplete activity page',s=>{s.authority.completeActivityRead=false;}],
]){
  test('cannot recover a write with '+name,()=>{
    const sample=fixture();
    mutate(sample);
    assert.throws(()=>verify(sample));
  });
}
