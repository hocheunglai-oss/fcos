import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { buildNomBWeeklySnapshot, weeklyNomBReportAssignment } from '../api/_missingNomBWeekly.js';

test('pending trader grant is verified, consumed once, and preserves existing profiles', async () => {
  const db = new PGlite();
  try {

    await db.exec(`
      create role anon; create role authenticated; create role service_role;
      create table user_profiles(id uuid primary key,email text not null,full_name text,user_type text,active boolean,use_type_defaults boolean);
      create table fcos_external_identity_links(id uuid primary key,provider text,issuer text,subject text,auth_user_id uuid,source_active boolean,use_fcos boolean,email_verified boolean,email text,full_name text,revision bigint,credential_revision bigint,revoked_before timestamptz);
      create table fcos_external_identity_sessions(session_id uuid primary key,auth_user_id uuid,identity_link_id uuid,identity_revision bigint,credential_revision bigint,issuer text,subject text,authenticated_at timestamptz,provider_issued_at timestamptz);
      create table permission_groups(id text primary key,is_system boolean,is_legacy boolean,revision bigint,permissions jsonb,capabilities jsonb,updated_at timestamptz default now());
      create table user_permission_groups(user_id uuid,group_id text,primary key(user_id,group_id));
      create table permission_access_events(actor_user_id uuid,actor_email text,action text,target_id text,new_value jsonb);
      create function fcos_assert_access_administrator(uuid) returns void language plpgsql as $$ begin
        if not exists(select 1 from public.user_profiles where id=$1 and active and user_type='administrator') then raise exception 'not admin'; end if;
      end $$;
      insert into user_profiles values('00000000-0000-0000-0000-000000000001','admin@example.com','Admin','administrator',true,false);
      insert into permission_groups(id,is_system,is_legacy,revision,permissions,capabilities) values('operations',true,false,1,'{"dashboard":true}','{}');
      insert into fcos_external_identity_links values('00000000-0000-0000-0000-000000000002','fcuno','https://fcuno.com','ken',null,true,true,true,'ken@cosulich.com.hk','Ken',1,1,null);
    `);
    await db.exec(await readFile(new URL('../supabase/migrations/20261221170000_pending_fcuno_trader.sql', import.meta.url), 'utf8'));
    const assign = "select fcos_set_pending_trader('00000000-0000-0000-0000-000000000001','00000000-0000-0000-0000-000000000002',true)";
    await db.query(assign);
    const pendingTraders = (await db.query('select * from fcos_pending_trader_reporting_identities()')).rows;
    const nomination = { Buyer_Supplier_Trader__c:'Ken Ito', BT_ST_Email_Address__c:'shared@example.invalid',
      RecordType:{ DeveloperName:'Buyer' }, Deprecated__c:false };
    const assignment = weeklyNomBReportAssignment({ nomination, assignment:{status:'UNRESOLVED_TRADER'} }, [], pendingTraders);
    const report = buildNomBWeeklySnapshot({
      week:'2026-12-28', asOf:'2026-12-28T03:00:00.000Z', roster:[], prior:[], reminders:[],
      facts:[{ stem:{Id:'pending-ken', CreatedDate:'2026-12-21T03:00:00.000Z'}, nomination, assignment, documents:[] }],
    });
    assert.deepEqual(report.cases[0].trader, {traderId:'pending-fcuno:' + pendingTraders[0].id,name:'Ken Ito'});
    assert.equal(report.cases[0].reason, 'Nom B not filed (Trader activation pending)');
    assert.equal((await db.query("select count(*)::int as count from user_profiles where email='ken@cosulich.com.hk'")).rows[0].count, 0);
    for (const role of ['anon', 'authenticated']) {
      const result = await db.query(
        "select has_function_privilege($1,'fcos_set_pending_trader(uuid,uuid,boolean)','execute') as write, " +
        "has_function_privilege($1,'fcos_pending_trader_reporting_identities()','execute') as read, " +
        "has_table_privilege($1,'fcos_pending_trader_grants','select') as direct_read",
        [role],
      );
      assert.deepEqual(result.rows[0], {write:false,read:false,direct_read:false});
    }
    await db.query(assign);
    assert.equal((await db.query("select count(*)::int as count from permission_access_events where action='pending_trader_assigned'")).rows[0].count, 1);
    assert.equal((await db.query('select * from fcos_pending_trader_reporting_identities()')).rows.length, 1);
    await db.exec("update permission_groups set revision=revision+1 where id='operations'");
    assert.equal((await db.query('select * from fcos_pending_trader_reporting_identities()')).rows.length, 1);
    await db.exec("update permission_groups set permissions='{}' where id='operations'");
    assert.equal((await db.query('select * from fcos_pending_trader_reporting_identities()')).rows.length, 0);
    await db.exec("update permission_groups set permissions='{\"dashboard\":true}' where id='operations'; update fcos_external_identity_links set auth_user_id='00000000-0000-0000-0000-000000000003' where subject='ken'");
    const consume = "select fcos_consume_pending_trader('00000000-0000-0000-0000-000000000002','00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000004') as consumed";
    assert.equal((await db.query(consume)).rows[0].consumed, false);
    await db.exec("insert into fcos_external_identity_sessions values('00000000-0000-0000-0000-000000000004','00000000-0000-0000-0000-000000000003','00000000-0000-0000-0000-000000000002',1,1,'https://fcuno.com','ken',now(),now())");
    await db.exec("update fcos_external_identity_links set revoked_before=now() where subject='ken'");
    assert.equal((await db.query(consume)).rows[0].consumed, false);
    await db.exec("update fcos_external_identity_links set revoked_before=null where subject='ken'");
    await db.exec("insert into user_profiles values('00000000-0000-0000-0000-000000000003','ken@cosulich.com.hk','Ken','viewer',false,false)");
    assert.equal((await db.query(consume)).rows[0].consumed, false);
    await db.exec("delete from user_profiles where email='ken@cosulich.com.hk'");
    assert.equal((await db.query(consume)).rows[0].consumed, true);
    assert.equal((await db.query(consume)).rows[0].consumed, false);
    assert.deepEqual((await db.query("select user_type,active from user_profiles where email='ken@cosulich.com.hk'")).rows[0], {user_type:'operations',active:true});
    assert.equal((await db.query("select * from user_permission_groups where group_id='operations'")).rows.length, 1);
  } finally { await db.close(); }
});
