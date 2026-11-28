import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const sql = readFileSync(new URL('../supabase/migrations/20261128180654_fcos_release_labels.sql', import.meta.url), 'utf8');
test('release metadata is inaccessible directly to browser roles and read-only for the API role', async () => {
  const db = new PGlite();
  try {
    await db.exec('create role anon; create role authenticated; create role service_role bypassrls;');
    await db.exec(sql);
    const activatedAt = '2026-11-28T16:00:01.000Z';
    await db.query('insert into public.fcos_release_labels values ($1,$2,$3,$4,$5,$5)',
      ['dpl_Exact', 'a'.repeat(64), 'b'.repeat(40), 'c'.repeat(64), activatedAt]);
    for (const role of ['anon', 'authenticated']) {
      await db.exec('set role ' + role);
      await assert.rejects(db.query('select released_at from public.fcos_release_labels'), {code:'42501'});
      await db.exec('reset role');
    }
    await db.exec('set role service_role');
    const { rows } = await db.query('select deployment_id,build_id,commit_sha,released_at from public.fcos_release_labels');
    assert.equal(rows[0].released_at.toISOString(), activatedAt);
    await assert.rejects(db.query('select artifact_digest from public.fcos_release_labels'), {code:'42501'});
    await assert.rejects(db.query('delete from public.fcos_release_labels'), {code:'42501'});
  } finally { await db.close(); }
});
