import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const ACTOR = 'd32e2c2b-ec3e-4b67-97f5-70dfe45e72bb';
const INACTIVE = '4f22fd84-b522-4c80-9d45-33a948c60bde';
const migrationNames = [
  '20261130093753_company_fx_rate_ranges.sql',
  '20261130094340_company_fx_warning_thresholds.sql',
];

test('database appends warning threshold revisions and serializes policy changes against range approvals', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role bypassrls;
    create table public.user_profiles (id uuid primary key, active boolean not null);
    grant all on public.user_profiles to service_role;
    insert into public.user_profiles values ('${ACTOR}', true), ('${INACTIVE}', false);
  `);
  for (const name of migrationNames) {
    await db.exec(await readFile(new URL(`../supabase/migrations/${name}`, import.meta.url), 'utf8'));
  }
  await db.exec('set role service_role');

  const change = (previous, percent, actor = ACTOR) => db.query(`
    insert into public.company_fx_warning_thresholds (previous_revision, threshold_percent, actor_user_id)
    values ($1, $2, $3)
    returning revision, previous_revision, threshold_percent::text, actor_user_id, changed_at
  `, [previous, percent, actor]);
  const approve = (day, revision, percent) => db.query(`
    insert into public.company_fx_rate_ranges (pair, rate, effective_from, effective_to, actor_user_id,
      reason, reference_status, reference_date, reference_rate, warning_threshold_percent, warning_threshold_revision)
    values ('EUR/USD', 1.01, $1, $1, $2, 'Treasury review', 'available', '2026-11-27', 1, $3, $4)
    returning warning_triggered, warning_threshold_revision
  `, [day, ACTOR, percent, revision]);

  assert.deepEqual((await approve('2026-11-30', null, '.5')).rows, [
    { warning_triggered: true, warning_threshold_revision: null },
  ]);
  await assert.rejects(change(null, '.5', INACTIVE), { code: '23503' });
  const first = (await change(null, '1')).rows[0];
  assert.equal(first.revision, 1);
  assert.equal(first.previous_revision, null);
  assert.equal(first.actor_user_id, ACTOR);
  assert.ok(first.changed_at instanceof Date);
  await assert.rejects(change(null, '2'), { code: 'PT409' });
  await assert.rejects(approve('2026-12-01', null, '.5'), { code: 'PT409' });
  await assert.rejects(approve('2026-12-01', 1, '.5'), { code: 'PT409' });
  assert.deepEqual((await approve('2026-12-01', 1, '1')).rows, [
    { warning_triggered: false, warning_threshold_revision: 1 },
  ]);
  const second = (await change(1, '.5')).rows[0];
  assert.equal(second.revision, 2);
  assert.equal(second.previous_revision, 1);
  await assert.rejects(approve('2026-12-02', null, '.5'), { code: 'PT409' });
  assert.deepEqual((await approve('2026-12-02', 2, '.5')).rows, [
    { warning_triggered: true, warning_threshold_revision: 2 },
  ]);
  assert.deepEqual((await db.query(`
    select revision, previous_revision, threshold_percent::text, actor_user_id
    from public.company_fx_warning_thresholds order by revision
  `)).rows, [
    { revision: 1, previous_revision: null, threshold_percent: '1', actor_user_id: ACTOR },
    { revision: 2, previous_revision: 1, threshold_percent: '0.5', actor_user_id: ACTOR },
  ]);

  await assert.rejects(db.exec('delete from public.company_fx_warning_thresholds'), { code: '42501' });
  await db.exec('reset role');
  await assert.rejects(db.exec('update public.company_fx_warning_thresholds set threshold_percent = 0'), { code: '55000' });
  await assert.rejects(db.exec('delete from public.company_fx_warning_thresholds'), { code: '55000' });
  await assert.rejects(db.exec('truncate public.company_fx_warning_thresholds cascade'), { code: '55000' });
  await db.exec('set role authenticated');
  await assert.rejects(db.exec('select * from public.company_fx_warning_thresholds'), { code: '42501' });
});
