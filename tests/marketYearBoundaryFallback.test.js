import assert from 'node:assert/strict';
import test from 'node:test';
import { saveMarketForwardFallback } from '../api/_marketIntelligenceTrading.js';
import { marketPublicationEligible } from '../api/_marketIntelligence.js';

const profile = { id: 'synthetic-user', email: 'synthetic@example.invalid' };
function fixture(productKey, unit, asOfDate, contractMonth) {
  return { productKey, unit, asOfDate, contractMonth, outrightValue: 500,
    sourceNote: 'Synthetic price only', reason: 'Synthetic regression only',
    idempotencyKey: 'synthetic-market-fallback-001' };
}

function fakeClient() {
  const calls = [];
  const query = {
    then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
    maybeSingle: async () => ({ data: null, error: null }),
  };
  for (const method of ['select', 'eq', 'gt', 'gte', 'lte', 'in', 'order', 'range', 'limit']) query[method] = () => query;
  return {
    calls,
    from: () => query,
    async rpc(name, args) {
      calls.push({ name, args });
      assert.equal(name, 'save_market_forward_fallback');
      return { data: { expiresOn: args.p_expires_on }, error: null };
    },
  };
}

for (const [product, unit, next] of [['vlsfo','USD/MT','2026-12-28'],['hsfo380','USD/MT','2026-12-29']]) {
  test(product + ' permits only a known same-month expiry and retains exchange-session differences', async () => {
    for (const [date, expiry] of [['2026-12-01','2026-12-02'], ['2026-12-27',next]]) {
      for (const month of ['2026-12','2027-01']) {
        const client = fakeClient();
        const result = await saveMarketForwardFallback(client, profile, fixture(product,unit,date,month));
        assert.equal(result.fallback.expiresOn, expiry);
        assert.equal(client.calls.length, 1);
        assert.equal(client.calls[0].args.p_expires_on, expiry);
      }
    }
  });
  test(product + ' rejects unknown cross-year next publication before any database access', async () => {
    for (const date of ['2026-12-31', '2027-01-04']) {
      const client = { from() { assert.fail('unexpected database read'); }, rpc() { assert.fail('unexpected database write'); } };
      await assert.rejects(saveMarketForwardFallback(client,profile,fixture(product,unit,date,'2027-01')),
        { code: 'MARKET_PUBLICATION_CALENDAR_UNAVAILABLE' });
    }
  });
}

test('canonical January eligibility remains guarded', () => {
  assert.equal(marketPublicationEligible('2027-01-04','asia_moc'), null);
  assert.equal(marketPublicationEligible('2027-01-04','london_moc'), null);
});
