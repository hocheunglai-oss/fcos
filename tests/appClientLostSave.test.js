import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { setClientSessionOwner } from '../src/lib/clientSessionState.js';

const source = await readFile(new URL('../src/api/appClient.js', import.meta.url), 'utf8');
const transformed = source
  .replace(/^import .*supabaseClient';$/m, 'const isSupabaseConfigured = true, isLocalAdminAllowed = false, authConfigurationError = "fixture"; const supabase = globalThis.__responseAuth;')
  .replace("'@/lib/navigationCachePolicy'", JSON.stringify(new URL('../src/lib/navigationCachePolicy.js', import.meta.url).href))
  .replace(/^import .*salesforceFreshness';$/m, 'const publishSalesforceFreshness = () => {};')
  .replace(/^import .*functionContracts';$/m, 'const FUNCTION_CONTRACT_VERSION = "fixture", validateFunctionRequest = () => ({ ok: true });')
  .replace("'../lib/clientSessionState.js'", JSON.stringify(new URL('../src/lib/clientSessionState.js', import.meta.url).href));
globalThis.__responseAuth = { auth: { getSession: async () => ({ data: { session: { user: { id: 'fixture-user' }, access_token: 'fixture-token' } } }) } };
const { appClient } = await import(`data:text/javascript;base64,${Buffer.from(transformed).toString('base64')}`);
const response = (json) => ({ ok: true, status: 200, headers: new Headers({ 'content-type': 'application/json', 'x-fcos-request-id': 'fixture-request', 'x-fcos-handler-mutation': '0' }), json });
test.beforeEach(() => { setClientSessionOwner('fixture-user'); appClient.functions.clearCache(); });
test.after(() => { setClientSessionOwner(null); delete globalThis.__responseAuth; });

test('malformed successful JSON retains request identity and never populates the read cache', async () => {
  let calls = 0;
  globalThis.fetch = async () => {
    calls += 1;
    return response(async () => { throw new SyntaxError('private malformed body'); });
  };
  const result = await appClient.functions.invoke('snapshot', {}, { cache: true });
  assert.equal(result.data.code, 'FCOS_RESPONSE_INVALID');
  assert.match(result.data.error, /saved result/i);
  assert.doesNotMatch(result.data.error, /private malformed body/);
  assert.equal(result.meta.requestId, 'fixture-request');
  assert.equal(result.meta.cacheStatus, 'UNAVAILABLE');
  await appClient.functions.invoke('snapshot', {}, { cache: true });
  assert.equal(calls, 2);
});

test('an aborted mutation response stays cancelled and invalidates the previous snapshot', async () => {
  let saved = 'old';
  globalThis.fetch = async (url) => {
    if (url.endsWith('/snapshot')) return response(async () => ({ saved }));
    saved = 'new';
    const result = response(async () => { throw new DOMException('body aborted', 'AbortError'); });
    result.headers.set('x-fcos-handler-mutation', '1');
    return result;
  };
  assert.equal((await appClient.functions.invoke('snapshot', {}, { cache: true })).data.saved, 'old');
  const result = await appClient.functions.invoke('save');
  assert.equal(result.data.cancelled, true);
  assert.equal(result.meta.cacheStatus, 'CANCELLED');
  assert.equal(result.meta.requestId, 'fixture-request');
  assert.equal((await appClient.functions.invoke('snapshot', {}, { cache: true })).data.saved, 'new');
});

test('lost save responses invalidate snapshots even when fetch itself fails or aborts', async () => {
  const previousWindow = globalThis.window, previousEvent = globalThis.CustomEvent;
  globalThis.window = { dispatchEvent: () => {} };
  globalThis.CustomEvent = class {};
  try {
  for (const error of [new TypeError('Failed to fetch'), Object.assign(new Error('aborted fetch'), { name: 'AbortError' }), null]) {
    for (const options of [{ invalidateCache: true }, {}, { invalidateCache: false, invalidateNames: ['snapshot'] }]) {
      appClient.functions.clearCache();
      let saved = 'old', reads = 0;
      globalThis.fetch = async (url) => {
        if (url.endsWith('/snapshot')) { reads += 1; return response(async () => ({ saved })); }
        saved = 'new';
        if (!error) { const result = response(async () => ({ error: 'Save response lost' })); result.ok = false; result.status = 500; result.headers.set('x-fcos-handler-mutation', '1'); return result; }
        throw error;
      };
      await appClient.functions.invoke('snapshot', {}, { cache: true });
      const result = await appClient.functions.invoke('save', {}, options);
      if (error) assert.equal(result.meta.cacheStatus, error.name === 'AbortError' ? 'CANCELLED' : 'UNAVAILABLE');
      else assert.equal(result.data.error, 'Save response lost');
      assert.equal((await appClient.functions.invoke('snapshot', {}, { cache: true })).data.saved, 'new');
      assert.equal(reads, 2);
    }
  }
  } finally { globalThis.window = previousWindow; globalThis.CustomEvent = previousEvent; }
});

test('FCUNO provider proof is sent only to authContext with a paired access token', async () => {
  const auth = globalThis.__responseAuth.auth;
  const previousGetSession = auth.getSession;
  const previousFetch = globalThis.fetch;
  let session = { user: { id: 'fixture-user' }, provider_token: 'fixture-provider' };
  let headers;
  auth.getSession = async () => ({ data: { session } });
  globalThis.fetch = async (_url, request) => {
    headers = new Headers(request.headers);
    return response(async () => ({}));
  };

  try {
    await appClient.functions.invoke('authContext', {});
    assert.equal(headers.get('x-fcos-fcuno-provider-token'), null);

    session = { ...session, access_token: 'fixture-access' };
    await appClient.functions.invoke('authContext', {});
    assert.equal(headers.get('authorization'), 'Bearer fixture-access');
    assert.equal(headers.get('x-fcos-fcuno-provider-token'), 'fixture-provider');

    await appClient.functions.invoke('snapshot', {});
    assert.equal(headers.get('authorization'), 'Bearer fixture-access');
    assert.equal(headers.get('x-fcos-fcuno-provider-token'), null);
  } finally {
    auth.getSession = previousGetSession;
    globalThis.fetch = previousFetch;
  }
});

for (const outcome of ['success', 'network error', 'body error']) {
  for (const save of [false, true]) {
    test(`delayed refresh (${outcome}) ${save ? 'cannot publish after a save' : 'still publishes without invalidation'}`, async () => {
      const pending = Promise.withResolvers();
      const updates = [];
      let reads = 0;
      globalThis.fetch = async url => {
        if (url.endsWith('/snapshot')) {
          reads += 1;
          if (reads === 2) return pending.promise;
          return response(async () => ({ saved: reads === 1 ? 'old' : 'new' }));
        }
        const saved = response(async () => ({ ok: true }));
        saved.headers.set('x-fcos-handler-mutation', '1');
        return saved;
      };
      await appClient.functions.invoke('snapshot', {}, { cache: true });
      const initial = Date.now;
      try {
        Date.now = () => initial() + 500;
        const refresh = await appClient.functions.invoke('snapshot', {}, {
          cache: true, cacheTtlMs: 1, maxStaleMs: 10000, navigationAware: true,
          onBackgroundUpdate: result => updates.push(result.data.saved),
        });
        assert.equal(refresh.meta.cacheStatus, 'STALE');
      } finally {
        Date.now = initial;
      }
      assert.equal(reads, 2);
      if (save) {
        assert.equal((await appClient.functions.invoke('save')).data.ok, true);
        assert.equal((await appClient.functions.invoke('snapshot', {}, { cache: true })).data.saved, 'new');
      }
      if (outcome === 'network error') pending.reject(new Error('synthetic transport failure'));
      else pending.resolve(response(async () => {
        if (outcome === 'body error') throw new Error('synthetic body failure');
        return { saved: 'refreshed' };
      }));
      await new Promise(resolve => setImmediate(resolve));
      const expected = outcome === 'success' ? 'refreshed' : 'old';
      assert.equal((await appClient.functions.invoke('snapshot', {}, { cache: true })).data.saved, save ? 'new' : expected);
      assert.deepEqual(updates, save ? [] : [expected]);
      assert.equal(reads, save ? 3 : 2);
    });
  }
}
