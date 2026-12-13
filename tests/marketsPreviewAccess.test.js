import test from 'node:test';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runWithDeploymentRequestSafety, isDeploymentReadOnly } from '../api/_deploymentReadOnly.js';
import { handleHedgeMarkets } from '../api/_hedgeDeskService.js';
import { FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';

const profile = { id: 'fixture', email: 'fixture@example.invalid' };
const capabilities = Object.freeze({ hedge_book_manage: true, hedge_admin: true });
const host = new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).hostname;
const scoped = (hostname, callback, env = {}) => runWithDeploymentRequestSafety(
  { headers: { host: hostname } }, callback, { VERCEL_ENV: 'production', ...env },
);

function fixture() {
  const reads = [];
  const client = {
    from(table) {
      reads.push(table);
      const query = Promise.resolve({ data: [], error: null });
      for (const name of ['select', 'eq', 'in', 'order', 'limit', 'gte', 'lte', 'range', 'maybeSingle']) {
        query[name] = () => query;
      }
      return query;
    },
  };
  return { client, reads };
}

test('Markets snapshots suppress management and expiry only on read-only requests', async () => {
  for (const [hostname, env, allowed] of [
    [host, {}, true],
    ['stage.invalid', {}, false],
    [host, { VERCEL_ENV: 'preview' }, false],
    [host, { FCOS_ENABLE_READ_ONLY_CI: 'true' }, false],
  ]) {
    const { client, reads } = fixture();
    const result = await scoped(hostname, () => handleHedgeMarkets({ action: 'snapshot' }, profile, { client, capabilities }), env);
    assert.deepEqual(result.capabilities, { hedge_book_manage: allowed, hedge_admin: allowed });
    assert.equal(reads.includes('hedge_swap_hedges'), allowed);
    assert.ok(reads.includes('hedge_market_prices'));
  }
});

test('read-only Markets service refuses changes before storage even when called directly', async () => {
  const { client, reads } = fixture();
  for (const action of ['verify_month', 'save_spreads', 'market_report_import', 'update', 'future_action']) {
    await assert.rejects(scoped('stage.invalid', () => handleHedgeMarkets({ action }, profile, { client, capabilities })),
      { status: 403, code: 'FCOS_DEPLOYMENT_READ_ONLY' });
  }
  assert.deepEqual(reads, []);
});

test('Markets pulse keeps the shared cache free of viewer permissions across request scopes', async () => {
  const source = readFileSync(new URL('../api/functions/[name].js', import.meta.url), 'utf8');
  const extract = name => source.match(new RegExp('async function ' + name + '\\([\\s\\S]*?\\n\\}'))[0];
  const snapshot = Object.freeze({ prices: [] });
  const pulse = runInNewContext(
    [extract('hedgeCapabilities'), extract('marketPulseSnapshot'), 'marketPulseSnapshot'].join('\n'),
    {
      isDeploymentReadOnly,
      userHasCapability: async (_client, user) => user === profile,
      loadMarketPulseSnapshot: async () => snapshot,
      requestForcesRefresh: () => false,
    },
  );
  const load = (hostname, user) => scoped(hostname, () => pulse({}, null, { profile: user }));
  const results = await Promise.all([load(host, profile), load('stage.invalid', profile), load(host, {})]);
  assert.deepEqual(results.map(row => ({ ...row.capabilities })), [capabilities, ...Array(2).fill({ hedge_admin: false, hedge_book_manage: false })]);
  assert.equal(Object.hasOwn(snapshot, 'capabilities'), false);
});
