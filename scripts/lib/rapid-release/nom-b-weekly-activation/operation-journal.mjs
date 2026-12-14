import assert from 'node:assert/strict';
import {digest} from '../contract.mjs';
import {assertPublicPayload} from '../journal.mjs';
import {weeklyEnabledKey,weeklyRosterKey} from './configuration-evidence.mjs';

const orderedKeys = [weeklyRosterKey, weeklyEnabledKey];
const digestPattern = /^[a-f0-9]{64}$/u;

function keyIntent(planDigest, key) {
  return { kind:'intent',planDigest,key,operationId:digest({planDigest,key}) };
}

export function deriveWeeklyIntents(plan) {
  assert.match(plan.sourceCommit,/^[a-f0-9]{40}$/u);
  assert.match(plan.baselineDeployment,/^dpl_[A-Za-z0-9]+$/u);
  for (const field of ['configurationDigest','rosterDigest','manifestDigest']) {
    assert.match(plan[field],digestPattern);
  }
  assert.ok(Number.isSafeInteger(plan.runId) && plan.runId>0 && plan.attempt===1);
  const planDigest = digest(plan);
  return orderedKeys.map(key => keyIntent(planDigest,key));
}

// The enclosing protected executor must supply the native journal, lock,
// exact go-live decision and separately authenticated provider observations.
// A matching row alone does not identify the operation that created it.
export function nextWeeklyOperation({plan, records, observedRows, operationProof}) {
  const intents = deriveWeeklyIntents(plan);
  assert.ok(Array.isArray(records) && records.length <= 4 && Array.isArray(observedRows));
  const byKey = new Map();
  for (const row of observedRows) {
    assert.ok(orderedKeys.includes(row.key) && !byKey.has(row.key));
    assert.match(row.id,/^[A-Za-z0-9_-]+$/u);
    assert.ok(Number.isSafeInteger(row.updatedAt) && row.updatedAt>0);
    assert.equal(row.scopeVerified,true);
    assert.equal(row.expectedValueVerified,true);
    byKey.set(row.key,row);
  }
  assert.equal(new Set(observedRows.map(row=>row.id)).size,observedRows.length);
  records.forEach(assertSafeRecord);
  let cursor = 0;
  for (const [index,intent] of intents.entries()) {
    const entry = records[cursor++];
    const observed = byKey.get(intent.key);
    const unexpectedLaterRow = intents.slice(index+1).some(later=>byKey.has(later.key));
    if (!entry) {
      assert.ok(!observed && !unexpectedLaterRow,'Unowned weekly environment row');
      return {action:'record-intent',intent};
    }
    assert.deepEqual(entry,intent);
    const result = records[cursor++];
    if (result) {
      assert.ok(observed,'Resolved environment row missing');
      assert.deepEqual(result,resolvedReceipt(intent,observed,result.providerOperationId));
      continue;
    }
    assert.ok(!unexpectedLaterRow,'Enable flag present before recipient operation was resolved');
    if (operationProof?.operationId!==intent.operationId || operationProof?.key!==intent.key ||
        operationProof?.nativeOwnershipVerified!==true) {
      return {action:'read-original-operation',key:intent.key,operationId:intent.operationId};
    }
    if (operationProof.outcome==='terminal-no-effect') {
      assert.ok(!observed,'Provider noncreation conflicts with the environment readback');
      return {action:'review-terminal-no-effect',key:intent.key,operationId:intent.operationId};
    }
    assert.equal(operationProof.outcome,'applied');
    assert.ok(observed,'Original operation reports a write but the environment row is absent');
    assert.deepEqual([operationProof.rowId,operationProof.updatedAt],[observed.id,observed.updatedAt]);
    return {action:'record-result',result:resolvedReceipt(intent,observed,operationProof.providerOperationId)};
  }
  assert.equal(cursor,records.length);
  return {action:'verify-complete-configuration'};
}

function assertSafeRecord(record) {
  assertPublicPayload(record);
}

function resolvedReceipt(intent, row, providerOperationId) {
  assert.match(providerOperationId,/^[A-Za-z0-9_-]{1,160}$/u);
  return {kind:'applied',planDigest:intent.planDigest,operationId:intent.operationId,key:intent.key,
    rowId:row.id,updatedAt:row.updatedAt,providerOperationId};
}
