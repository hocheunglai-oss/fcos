import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { releaseClock } from '../scripts/routine-salesforce-release.mjs';

test('routine release preparation keeps the first manifest-bound timestamp across retries', t => {
  const directory = mkdtempSync(join(tmpdir(), 'fcos-routine-clock-'));
  t.after(() => rmSync(directory, { recursive: true, force: true }));
  const path = join(directory, 'clock.json');
  const start = new Date('2026-12-25T19:00:00Z');
  const retry = new Date('2026-12-25T19:10:00Z');

  assert.equal(releaseClock(path, 'manifest-a', false, start), null);
  assert.equal(releaseClock(path, 'manifest-a', true, start), start.toISOString());
  assert.equal(releaseClock(path, 'manifest-a', true, retry), start.toISOString());
  assert.equal(releaseClock(path, 'manifest-a', false, retry), start.toISOString());
  assert.throws(() => releaseClock(path, 'manifest-b', true, retry), /ROUTINE_RELEASE_CLOCK_INVALID/);
});
