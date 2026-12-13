import test from 'node:test';
import assert from 'node:assert/strict';
import { runWithDeploymentRequestSafety } from '../api/_deploymentReadOnly.js';
import { createMemoryRuntimeCacheAdapter, getOrLoadRuntimeCache, resetRuntimeCacheForTests, LOCAL_RUNTIME_CACHE_MAX_BYTES, LOCAL_RUNTIME_CACHE_MAX_ENTRIES, runtimeCacheJsonSize } from '../api/_runtimeCache.js';

test('local fallback bounds distinct query growth without changing retained values', async () => {
  const entries = new Map();
  const cache = createMemoryRuntimeCacheAdapter(entries);
  for (let i = 0; i < 1000; i += 1) await cache.set(String(i), { value: { payload: 'x'.repeat(128 * 1024), index: i }, tags: ['snapshot'] });
  assert.ok(entries.size <= LOCAL_RUNTIME_CACHE_MAX_ENTRIES);
  assert.ok([...entries.values()].reduce((bytes, entry) => bytes + runtimeCacheJsonSize(entry), 0) <= LOCAL_RUNTIME_CACHE_MAX_BYTES);
  assert.equal((await cache.get('999')).value.index, 999);
  assert.equal(await cache.get('0'), null);
});

test('LRU touches, replacing entries and tag expiry release their byte budget', async () => {
  const entries = new Map();
  const cache = createMemoryRuntimeCacheAdapter(entries, { maxEntries: 2, maxBytes: 100 });
  await cache.set('a', { value: 'A', tags: ['first'] });
  await cache.set('b', { value: 'B', tags: ['second'] });
  await cache.get('a');
  await cache.set('c', { value: 'C', tags: ['third'] });
  assert.equal(await cache.get('b'), null);
  await cache.expireTags(['first']);
  await cache.set('d', { value: 'D', tags: [] });
  assert.deepEqual([...entries.keys()], ['c', 'd']);
  await cache.set('d', { value: 'small' });
  await cache.delete('c');
  await cache.set('large', { value: 'x'.repeat(100) });
  assert.equal(await cache.get('large'), null);
  assert.equal((await cache.get('d')).value, 'small');
  cache.clear();
  await cache.set('after-clear', { value: 'reset' });
  assert.deepEqual([...entries.keys()], ['after-clear']);
});

test('byte limit evicts entries before the key count limit', async () => {
  const entries = new Map();
  const cache = createMemoryRuntimeCacheAdapter(entries, { maxEntries: 10, maxBytes: 100 });
  for (let i = 0; i < 5; i += 1) await cache.set(String(i), { value: 'x'.repeat(50) });
  assert.equal(entries.size, 1);
  assert.equal((await cache.get('4')).value.length, 50);
});

test('initial values, UTF-8 sizes and oversized replacements respect the same bounds', async () => {
  const value = { value: '香港' };
  const entries = new Map([['old', value], ['new', value]]);
  const cache = createMemoryRuntimeCacheAdapter(entries, { maxBytes: runtimeCacheJsonSize(value) });
  assert.deepEqual([...entries.keys()], ['new']);
  await cache.set('new', { value: '香港港' }, { sizeBytes: 0 });
  assert.equal(await cache.get('new'), null);
  await cache.set('next', value);
  assert.deepEqual([...entries.keys()], ['next']);
});

test('invalid cache bounds fail before changing existing entries', () => {
  for (const limit of [0, -1, Infinity, 1.5, NaN]) {
    const entries = new Map([['original', {}]]);
    assert.throws(() => createMemoryRuntimeCacheAdapter(entries, { maxEntries: limit }), TypeError);
    assert.throws(() => createMemoryRuntimeCacheAdapter(entries, { maxBytes: limit }), TypeError);
    assert.equal(entries.size, 1);
  }
});

test('a read-only hit leaves the existing eviction order untouched', async () => {
  const entries = new Map([['a', { value: 1 }], ['b', { value: 2 }]]);
  const cache = createMemoryRuntimeCacheAdapter(entries, { maxEntries: 2 });
  const hit = await runWithDeploymentRequestSafety({}, () => cache.get('a'), { VERCEL_ENV: 'preview' });
  assert.equal(hit.value, 1);
  assert.deepEqual([...entries.keys()], ['a', 'b']);
});

test('the default local loader evicts the oldest key and reuses the measured byte count', async t => {
  resetRuntimeCacheForTests();
  t.after(resetRuntimeCacheForTests);
  let loads = 0;
  let serializations = 0;
  const load = id => getOrLoadRuntimeCache({
    namespace: 'bounded-test', payload: { id }, ttlSeconds: 60, now: () => 1000,
    loader: async () => {
      loads++;
      return { toJSON() { serializations++; return { id }; } };
    },
  });
  for (let i = 0; i <= LOCAL_RUNTIME_CACHE_MAX_ENTRIES; i++) await load(i);
  assert.equal((await load(LOCAL_RUNTIME_CACHE_MAX_ENTRIES)).cache.status, 'hit');
  assert.equal((await load(0)).cache.status, 'miss');
  assert.equal(loads, LOCAL_RUNTIME_CACHE_MAX_ENTRIES + 2);
  assert.equal(serializations, loads);
});
