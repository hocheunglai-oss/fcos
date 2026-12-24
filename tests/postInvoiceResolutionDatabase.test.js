import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { PGlite } from '@electric-sql/pglite';

const migration = name => readFile(new URL(`../supabase/migrations/${name}.sql`, import.meta.url), 'utf8');

test('post-invoice resolution requires an assigned trader or the active GM, without requiring a reason', async t => {
  const db = new PGlite();
  t.after(() => db.close());
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.user_profiles(id uuid primary key, email text, active boolean, user_type text);
    create table public.collaboration_roles(user_id uuid, role text, active boolean);
  `);
  const initial = await migration('20260807163729_ship_agent_final_charges');
  // These exercised paths use PostgreSQL's built-in UUID generator and do not call pgcrypto.
  await db.exec(initial.replace('create extension if not exists pgcrypto;', ''));
  await db.exec(await migration('20260818145155_variable_charges_two_stage_cutover'));
  await db.exec(await migration('20260904160812_variable_charge_resolution_optional_reference'));

  const gm = '10000000-0000-4000-8000-000000000001';
  const owner = '10000000-0000-4000-8000-000000000002';
  const other = '10000000-0000-4000-8000-000000000003';
  const inactiveGm = '10000000-0000-4000-8000-000000000004';
  await db.query(`insert into public.user_profiles values
    ($1,'gm@example.test',true,'general_manager'),
    ($2,'owner@example.test',true,'trader'),
    ($3,'other@example.test',true,'trader'),
    ($4,'inactive@example.test',false,'general_manager')`, [gm, owner, other, inactiveGm]);
  await db.query(`insert into public.collaboration_roles values ($1,'general_manager',true), ($2,'general_manager',true)`, [gm, inactiveGm]);
  await db.query(`insert into public.variable_charge_cases(stem_id,workflow_status,invoice_state,assigned_buyer_user_id)
    values ('gm-stem','post_invoice_change','invoiced',$1), ('owner-stem','post_invoice_change','invoiced',$1)`, [owner]);
  const resolve = (stem, actor, email, note = null) => db.query(`select public.resolve_variable_charge_post_invoice_change(
    $1,'no_adjustment',null,$2,1,gen_random_uuid(),'fixture-fingerprint',$3,$4
  ) as outcome`, [stem, note, actor, email]);

  await assert.rejects(resolve('gm-stem', gm, 'gm@example.test'), { code: '22023' });
  await db.exec(await migration('20261224031850_post_invoice_gm_reason_optional'));
  await assert.rejects(resolve('gm-stem', other, 'other@example.test'), { code: '42501' });
  await assert.rejects(resolve('gm-stem', inactiveGm, 'inactive@example.test'), { code: '42501' });

  const { rows: [{ outcome: gmOutcome }] } = await resolve('gm-stem', gm, 'gm@example.test');
  assert.equal(gmOutcome.case.workflow_status, 'completed');
  assert.equal(gmOutcome.case.post_invoice_note, null);
  assert.equal(gmOutcome.event.actor_user_id, gm);
  assert.equal(gmOutcome.event.metadata.reasonProvided, false);

  const { rows: [{ outcome: traderOutcome }] } = await resolve('owner-stem', owner, 'owner@example.test', 'Optional note');
  assert.equal(traderOutcome.case.post_invoice_note, 'Optional note');
  assert.equal(traderOutcome.event.metadata.reasonProvided, false);
});
