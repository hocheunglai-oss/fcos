import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';
import { saveMarketForwardFallback } from '../api/_marketIntelligenceTrading.js';

const schema = readFileSync(new URL('../supabase/migrations/20260820175956_platts_market_intelligence.sql', import.meta.url), 'utf8');
const calendarSql = schema.match(/^create or replace function public\.market_next_reviewed_publication_date\([\s\S]*?^end; \$\$;/m)?.[0];
const actor = { id: 'test-actor', email: 'test@example.invalid' };
const mark = (productKey, unit, asOfDate) => ({
  productKey, unit, asOfDate, contractMonth: '2027-01', outrightValue: 80,
  idempotencyKey: 'calendar-parity-test', reason: 'Synthetic fixture', sourceNote: 'Synthetic fixture',
});

test('fallback expiry matches the database publication calendar around the December month end', async t => {
  assert.ok(calendarSql);
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(calendarSql);

  const products = [
    ['lsmgo', 'USD/BBL', 'london_moc', '2026-12-29'],
    ['hsfo380', 'USD/MT', 'london_moc', '2026-12-29'],
    ['vlsfo', 'USD/MT', 'asia_moc', '2026-12-28'],
  ];
  for (const [product, unit, session, afterChristmas] of products) {
    const cases = [['2026-12-27', afterChristmas], ['2026-12-30', '2026-12-31'], ['2026-12-31', null], ['2027-01-04', null]];
    for (const [date, expected] of cases) {
      const { rows: [native] } = await db.query(
        'select public.market_next_reviewed_publication_date($1::date, $2)::text as expires_on', [date, session],
      );
      assert.equal(native.expires_on, expected, `${product} SQL calendar on ${date}`);
      const payload = mark(product, unit, date);
      if (expected === null) {
        const assertNoAccess = () => assert.fail('unknown publication date reached data access');
        await assert.rejects(saveMarketForwardFallback({ from: assertNoAccess, rpc: assertNoAccess }, actor, payload),
          { code: 'MARKET_PUBLICATION_CALENDAR_UNAVAILABLE' });
        continue;
      }

      const query = {
        then(resolve) { return Promise.resolve({ data: [], error: null }).then(resolve); },
        maybeSingle: async () => ({ data: null, error: null }),
      };
      for (const method of ['select', 'eq', 'gt', 'gte', 'lte', 'in', 'order', 'range', 'limit']) query[method] = () => query;
      let submissions = 0;
      const client = {
        from: () => query,
        async rpc(name, args) {
          submissions += 1;
          assert.equal(name, 'save_market_forward_fallback');
          assert.equal(args.p_expires_on, native.expires_on);
          assert.equal(args.p_unit, unit);
          return { data: { expiresOn: args.p_expires_on }, error: null };
        },
      };
      const { fallback } = await saveMarketForwardFallback(client, actor, payload);
      assert.equal(fallback.expiresOn, expected);
      assert.equal(submissions, 1);
    }
  }
});
