import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { canonical, isDigest, requireCondition as check } from './contract.mjs';
import { outlookDeveeTransactionPlan } from './outlook-devee-pilot-transaction.mjs';

const target = fcosSalesforceEnvironment('devee');
const fixtureReceiptId = 8642393765;
const originalRunId = 50134462385;
const originalIntentId = 8642745440;
const scopeId = 'a18HF000002VEf3YAG';
const planHash = 'faab0322b0802be2462baa053e0854489d8ed5a1b3e6cbc171016bd4d3b11540';
const fixtureHash = '5ff78f53d25078af6d835b444e813166158f8fa339c7c5746f55cdded86cac09';
const intentHash = 'd1aab398b016d56c0d8472674d1657194b7becf56a60f69d6b6e961e7dfba85b';
const observedExpiry = '2026-12-17T19:11:52.000Z';
const events = ['outlook_devee_scope_create.result', 'outlook_devee_scope_delete.intent', 'outlook_devee_scope_delete.result'];

function recoveryData(plan, index, ownerDigest) {
  return { operationId: plan.requestKey + (index === 0 ? ':scope-create' : ':scope-delete'),
    planHash, scopeId, ...(index === 0 ? { reconciled: true } : {}), originalRunId, originalIntentId, ownerDigest };
}

function recoveredSteps(chain, plan) {
  // DeploymentJournal.read validates the complete predecessor chain; pin its original terminal record.
  const anchor = chain[14];
  check(anchor?.id === originalIntentId && anchor.payload.sequence === 14 && anchor.payload.recordHash === intentHash
    && anchor.payload.event === 'outlook_devee_scope_create.intent'
    && anchor.payload.data.operationId === plan.requestKey + ':scope-create' && anchor.payload.data.planHash === planHash,
  'OUTLOOK_EXPIRED_SCOPE_INTENT_CHANGED');
  const steps = chain.slice(15);
  check(steps.length <= events.length, 'OUTLOOK_EXPIRED_SCOPE_JOURNAL_ADVANCED');
  for (const [index, step] of steps.entries()) {
    const { event, data, sequence, previousHash } = step.payload;
    check(sequence === 15 + index && previousHash === chain[14 + index].payload.recordHash
      && event === events[index] && isDigest(data?.ownerDigest)
      && canonical(data) === canonical(recoveryData(plan, index, data.ownerDigest)),
    'OUTLOOK_EXPIRED_SCOPE_JOURNAL_ADVANCED');
  }
  return steps.length;
}

async function scopeRows(provider) {
  const result = await provider.readScopes();
  check(result?.done === true && Array.isArray(result.records) && result.totalSize === result.records.length,
    'OUTLOOK_EXPIRED_SCOPE_INVENTORY_INVALID');
  return result.records;
}

function checkExactRow(rows, plan) {
  const expected = { Id: scopeId, Name: 'RollbackPilot', Organization_Id__c: target.orgId, Actor_Id__c: plan.actorId,
    File_SHA256__c: plan.fileSha256, Stem_Digest__c: planHash, Expires_At__c: observedExpiry, Nomination_Id__c: null };
  check(rows.length === 1 && Object.entries(expected).every(([key, value]) => rows[0]?.[key] === value),
    'OUTLOOK_EXPIRED_SCOPE_ROW_CHANGED');
}

// The caller holds the DEVEE pilot coordinator lock across this entire operation.
export async function recoverOutlookDeveeExpiredScope({ plan, journal, transactionJournal, provider, assertOwner, now = Date.now }) {
  const original = outlookDeveeTransactionPlan(plan);
  check(original.hash === planHash && original.fixturePlanHash === fixtureHash && canonical(original) === canonical(plan)
    && original.expiresAt === Date.parse('2026-12-17T19:11:52.962Z') && now() >= original.expiresAt,
  'OUTLOOK_EXPIRED_SCOPE_PLAN_CHANGED');
  check(journal.releaseId === 'outlook-devee-pilot-' + fixtureHash.slice(0, 16) + '-' + fixtureReceiptId
    && journal.manifestHash === fixtureHash
    && transactionJournal.releaseId === 'outlook-devee-transaction-' + planHash.slice(0, 24)
    && transactionJournal.manifestHash === planHash, 'OUTLOOK_EXPIRED_SCOPE_JOURNAL_CHANGED');
  const identity = await provider.readIdentity();
  check(identity?.orgId === target.orgId && identity.instanceUrl === target.instanceUrl && identity.username === target.username
    && identity.isSandbox === true && identity.active === true && identity.isAdmin === true, 'OUTLOOK_EXPIRED_SCOPE_ADMIN_CHANGED');

  async function ownership() {
    const transactions = await transactionJournal.read();
    check(Array.isArray(transactions) && transactions.length === 0, 'OUTLOOK_EXPIRED_SCOPE_TRANSACTION_PRESENT');
    const owner = await assertOwner();
    check(isDigest(owner), 'OUTLOOK_EXPIRED_SCOPE_OWNER_INVALID');
    return owner;
  }
  await ownership();
  const chain = await journal.read();
  const steps = recoveredSteps(chain, plan);
  let last = chain.at(-1);
  async function append(index) {
    const data = recoveryData(plan, index, await ownership());
    last = await journal.append(events[index], data, { expectedPreviousHash: last.payload.recordHash });
  }

  if (steps < 2) {
    checkExactRow(await scopeRows(provider), plan);
    if (steps === 0) await append(0);
    await append(1);
    checkExactRow(await scopeRows(provider), plan);
    await ownership();
    const removed = await provider.deleteScope(scopeId);
    check(removed?.id === scopeId && removed.success === true, 'OUTLOOK_EXPIRED_SCOPE_DELETE_OUTCOME_UNKNOWN');
  }
  // A previously journaled delete is never resubmitted, even if the row still exists.
  check((await scopeRows(provider)).length === 0, 'OUTLOOK_EXPIRED_SCOPE_DELETE_OUTCOME_UNKNOWN');
  if (steps < 3) await append(2);
  return last;
}
