import assert from 'node:assert/strict';
import {targets} from '../contract.mjs';
import {verifyWeeklyVariableValue,weeklyEnabledKey,weeklyRosterKey} from './configuration-evidence.mjs';
import {deriveWeeklyIntents} from './operation-journal.mjs';

const hashPattern=/^[a-f0-9]{64}$/u;
const idPattern=/^[A-Za-z0-9_-]{1,160}$/u;
export function environmentOperationComment(intent) {
  assert.ok([weeklyRosterKey,weeklyEnabledKey].includes(intent.key));
  assert.match(intent.operationId,hashPattern);
  return 'FCOS Nom B weekly activation '+intent.operationId;
}

function eventTime(value) {
  const ms=typeof value==='number'||/^\d{13}$/u.test(String(value)) ? Number(value) : Date.parse(value);
  assert.ok(Number.isSafeInteger(ms)&&ms>0);
  return ms;
}

// A response body, exact tagged row, and provider activity can be joined by
// row ID. This consumes verified readbacks only and never calls the API.
export function verifyAppliedWeeklyVariable({intent, row, matchingActivity, authority, privateValue, plan}) {
  assert.deepEqual(intent,deriveWeeklyIntents(plan).find(entry=>entry.key===intent.key));
  const pin=targets();
  assert.deepEqual([authority.projectId,authority.teamId,authority.completeActivityRead],
    [pin.projectId,pin.teamId,true]);
  assert.match(authority.principalId,idPattern);
  const openedAt=eventTime(authority.recordedIntentAt), expiresAt=eventTime(authority.intentExpiresAt);
  assert.ok(expiresAt>openedAt);
  assert.equal(row.key,intent.key);
  assert.match(row.id,idPattern);
  assert.equal(row.comment,environmentOperationComment(intent));
  assert.equal(row.type,'encrypted');
  assert.deepEqual(row.target,['production']);
  assert.ok(!row.gitBranch&&!row.customEnvironmentIds?.length);
  verifyWeeklyVariableValue(intent.key,privateValue,plan.rosterDigest);

  const createdAt=eventTime(row.createdAt), updatedAt=eventTime(row.updatedAt);
  assert.ok(createdAt>=openedAt && createdAt<=expiresAt && createdAt===updatedAt);
  assert.equal(matchingActivity.length,1);
  const [activity]=matchingActivity;
  assert.deepEqual([activity.type,activity.principalId,activity.payload?.projectId,activity.payload?.id],
    ['env-variable-add',authority.principalId,pin.projectId,row.id]);
  assert.match(activity.id,idPattern);
  assert.match(activity.requestId,idPattern);
  const occurredAt=eventTime(activity.createdAt);
  assert.ok(occurredAt>=createdAt&&occurredAt<=expiresAt);

  return {operationId:intent.operationId,key:intent.key,nativeOwnershipVerified:true,outcome:'applied',
    rowId:row.id,updatedAt,providerOperationId:activity.requestId};
}
