import test from 'node:test';
import assert from 'node:assert/strict';
import { historicalDeveeFixture, isHistoricalDeveeFixtureCleanupChain,
  verifyHistoricalDeveeCascade } from '../scripts/lib/rapid-release/outlook-devee-rollback-historical-fixture.mjs';

const plan = { hash: historicalDeveeFixture.planHash, actorId: '005HF000006agBlYAI', expiresAt: 1797996492303 };
const { account, grantBody, grantPdf } = historicalDeveeFixture.ids;

test('historical cleanup binds the exact journal through access revocation', () => {
  const chain = Array.from({ length: 13 }, () => ({}));
  chain[7] = { id: historicalDeveeFixture.planReceipt };
  chain[10] = { id: historicalDeveeFixture.dataIntent };
  chain[12] = { id: historicalDeveeFixture.accessRevocationReceipt,
    payload: { recordHash: historicalDeveeFixture.chainHead } };
  assert.equal(isHistoricalDeveeFixtureCleanupChain(chain), true);
  assert.equal(isHistoricalDeveeFixtureCleanupChain(chain.slice(0, -1)), false);
  assert.equal(isHistoricalDeveeFixtureCleanupChain([...chain, {}]), false);
  chain[10] = { id: 8779571336 };
  assert.equal(isHistoricalDeveeFixtureCleanupChain(chain), false);
});

test('historical cleanup accepts only the verified fixture creation history', () => {
  const relationship = { childSObject: 'AccountHistory', field: 'AccountId', relationshipName: 'Histories',
    cascadeDelete: true, restrictedDelete: false };
  const creation = { AccountId: account, CreatedById: '005HF000005Z2yYYAS', CreatedDate: '2026-12-23T03:25:54Z' };
  const verify = (rows, relation = relationship) => verifyHistoricalDeveeCascade({query: () => rows}, plan, 'Account', relation, [account]);
  assert.equal(verify([creation]), true);
  assert.equal(verify([], { ...relationship, childSObject: 'Contact' }), false);
  assert.throws(() => verify([creation, creation]), /HISTORICAL_CASCADE_MISMATCH/);
  assert.throws(() => verify([{ ...creation, CreatedDate: '2026-12-23T04:25:54Z' }]), /HISTORICAL_CASCADE_MISMATCH/);
  assert.throws(() => verify([creation], { ...relationship, cascadeDelete: false }), /HISTORICAL_CASCADE_MISMATCH/);
});

test('historical cleanup refuses an added manual share on an expiring scope', () => {
  const share = { childSObject: 'FCOS_NomB_Pilot_Scope__Share', field: 'ParentId', relationshipName: 'Shares',
    cascadeDelete: true, restrictedDelete: false };
  const parentIds = [grantBody, grantPdf];
  const owners = parentIds.map(ParentId => ({ ParentId, RowCause: 'Owner', UserOrGroupId: plan.actorId, AccessLevel: 'All' }));
  const verify = rows => verifyHistoricalDeveeCascade({query: () => rows}, plan, 'FCOS_NomB_Pilot_Scope__c', share, parentIds);
  assert.equal(verify(owners), true);
  assert.throws(() => verify([...owners, { ...owners[0], RowCause: 'Manual' }]), /HISTORICAL_CASCADE_MISMATCH/);
});
