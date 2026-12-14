import assert from 'node:assert/strict';
import test from 'node:test';
import {deriveWeeklyIntents,nextWeeklyOperation} from '../scripts/lib/rapid-release/nom-b-weekly-activation/operation-journal.mjs';
import {weeklyEnabledKey,weeklyRosterKey} from '../scripts/lib/rapid-release/nom-b-weekly-activation/configuration-evidence.mjs';

const plan={sourceCommit:'a'.repeat(40),baselineDeployment:'dpl_Old',configurationDigest:'b'.repeat(64),
  rosterDigest:'c'.repeat(64),manifestDigest:'d'.repeat(64),runId:123,attempt:1};
const [roster,enable]=deriveWeeklyIntents(plan);
const row=(key,id)=>({key,id,updatedAt:1,scopeVerified:true,expectedValueVerified:true});
const rosterRow=row(weeklyRosterKey,'weekly-recipient-entry');
const flagRow=row(weeklyEnabledKey,'weekly-enabled-entry');
const proof=(intent,row)=>({operationId:intent.operationId,key:intent.key,nativeOwnershipVerified:true,
  outcome:'applied',rowId:row.id,updatedAt:row.updatedAt,providerOperationId:'request-'+row.id});
const options=(records=[],observedRows=[],operationProof)=>({plan,records,observedRows,operationProof});
const rosterResult=nextWeeklyOperation(options([roster],[rosterRow],proof(roster,rosterRow))).result;
const flagResult=nextWeeklyOperation(options([roster,rosterResult,enable],[rosterRow,flagRow],proof(enable,flagRow))).result;

test('recipients are committed before enabling and both operations must reconcile',()=>{
  assert.deepEqual(nextWeeklyOperation(options()),{action:'record-intent',intent:roster});
  assert.deepEqual(nextWeeklyOperation(options([roster,rosterResult],[rosterRow])),{action:'record-intent',intent:enable});
  assert.deepEqual(nextWeeklyOperation(options([roster,rosterResult,enable,flagResult],[rosterRow,flagRow])),
    {action:'verify-complete-configuration'});
});
test('a missing acknowledgement keeps the original operation pending even if a matching row is present',()=>{
  for(const rows of [[],[rosterRow]]) assert.deepEqual(nextWeeklyOperation(options([roster],rows)),
    {action:'read-original-operation',operationId:roster.operationId,key:roster.key});
});
test('only an authenticated original operation can supply a missing result',()=>{
  assert.equal(nextWeeklyOperation(options([roster],[rosterRow],proof(roster,rosterRow))).action,'record-result');
  assert.equal(nextWeeklyOperation(options([roster],[rosterRow],{...proof(roster,rosterRow),nativeOwnershipVerified:false})).action,'read-original-operation');
  assert.equal(nextWeeklyOperation(options([roster],[rosterRow],{...proof(roster,rosterRow),operationId:'different'})).action,'read-original-operation');
});
test('terminal native noncreation is distinct from an absent row and does not resubmit',()=>{
  const p={...proof(roster,rosterRow),outcome:'terminal-no-effect'};
  assert.equal(nextWeeklyOperation(options([roster],[],p)).action,'review-terminal-no-effect');
  assert.throws(()=>nextWeeklyOperation(options([roster],[rosterRow],p)));
});
for(const [title, sample] of [
  ['unowned recipient row',options([],[rosterRow])],
  ['enable flag appearing before the roster is verified',options([roster],[rosterRow,flagRow])],
  ['configuration drift on a resolved row',options([roster,rosterResult],[{...rosterRow,updatedAt:2}])],
  ['missing resolved row',options([roster,rosterResult],[])],
  ['missing observed row after an applied proof',options([roster],[],proof(roster,rosterRow))],
  ['scope changed in observed row',options([roster],[{...rosterRow,scopeVerified:false}],proof(roster,rosterRow))],
  ['value changed in observed row',options([roster],[{...rosterRow,expectedValueVerified:false}],proof(roster,rosterRow))],
  ['wrong row in applied proof',options([roster],[rosterRow],{...proof(roster,rosterRow),rowId:'other'})],
  ['wrong order',options([enable])],
  ['intent replay from another manifest',{...options([roster]),plan:{...plan,manifestDigest:'f'.repeat(64)}}],
  ['intent replay from another native run',{...options([roster]),plan:{...plan,runId:456}}],
  ['cross-attempt resubmission',{...options([roster]),plan:{...plan,attempt:2}}],
  ['a journal carrying an extra private field',options([{...roster,customerEmail:'blocked@example.invalid'}])],
]){
  test('rejects '+title,()=>assert.throws(()=>nextWeeklyOperation(sample)));
}
