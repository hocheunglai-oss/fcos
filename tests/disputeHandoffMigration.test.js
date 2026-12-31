import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {randomUUID} from 'node:crypto';
import pg from 'pg';
import { releaseAuditReplayFixture } from '../scripts/fixtures/release-audit-migration-replay.mjs';

const migration=await readFile(new URL('../supabase/migrations/20261231085500_dispute_settlement_handoffs.sql',import.meta.url),'utf8');
const connectionString=process.env.FCOS_DISPUTE_HANDOFF_TEST_DATABASE_URL;

test('dispute handoff migration captures prospective events and binds only the reviewed sender',()=>{
  assert.match(migration,/deferrable initially deferred/);
  assert.match(migration,/v_previous_hash = v_hash/);
  assert.match(migration,/for update/);
  assert.match(migration,/where key in/);
  assert.match(migration,/values\('dispute_updates',v_mailbox_id\)/);
  assert.match(migration,/m\.verification_state = 'verified'/);
  assert.match(migration,/purpose_sender_assigned/);
  assert.doesNotMatch(migration,/insert into public\.dispute_handoff_outbox[^;]*select[^;]*from public\.dispute_beta_events/);
});

test('the disposable sender fixture is bound to the exact reviewed migration',()=>{
  const fixture=releaseAuditReplayFixture({name:'20261231085500_dispute_settlement_handoffs.sql',sql:migration});
  assert.match(fixture,/Synthetic reviewed operational sender/);
  assert.match(fixture,/outstanding_invoice_reports/);
  assert.throws(()=>releaseAuditReplayFixture({name:'20261231085500_dispute_settlement_handoffs.sql',sql:migration+'\n'}),/changed migration/);
});

test('disposable PostgreSQL verifies atomic snapshots, semantic dedup, server grants and preserved credits',{skip:!connectionString},async t=>{
  const url=new URL(connectionString);
  assert.ok(['127.0.0.1','localhost'].includes(url.hostname));
  assert.equal(url.pathname,'/dispute_handoff_test');
  const db=new pg.Client({connectionString});
  await db.connect();
  try{
    const baseline = `drop schema public cascade;create schema public;
      do $$begin
        if not exists(select 1 from pg_roles where rolname='anon') then create role anon;end if;
        if not exists(select 1 from pg_roles where rolname='authenticated') then create role authenticated;end if;
        if not exists(select 1 from pg_roles where rolname='service_role') then create role service_role bypassrls;end if;
      end$$;
      grant usage on schema public to anon,authenticated,service_role;
      create table dispute_beta_cases(id uuid primary key default gen_random_uuid(),stem_id text unique not null,stem_name text,buyer_name text,
        supplier_names text,workflow_status text,approval_status text,latest_note text,current_salesforce_status text,salesforce_writeback_status text,
        updated_at timestamptz default now(),approved_by uuid,approved_by_email text,approved_at timestamptz,rejection_reason text,salesforce_writeback_error text);
      create table dispute_workflow_parties(id uuid primary key default gen_random_uuid(),case_id uuid,account_id text,account_key text,account_name text);
      create table dispute_beta_actions(id uuid primary key default gen_random_uuid(),case_id uuid,stem_id text,party_id uuid,party_side text,action_type text,
        amount numeric,special_sell_price numeric,special_buy_price numeric,description text,execution_status text,
        instruction_reference text,instruction_date date,instruction_amount numeric,settlement_reference text,settlement_date date,settlement_amount numeric,
        accounting_note text,accounting_by uuid,accounting_by_email text,accounting_at timestamptz,executed_by uuid,executed_by_email text,executed_at timestamptz,
        execution_note text,updated_by uuid,updated_by_email text,updated_at timestamptz);
      create table dispute_workflow_supplier_instructions(case_id uuid,instruction_type text,status text,recovery_method text,target_supplier_invoice_id text,
        target_supplier_invoice_name text,target_stem_id text,target_invoice_amount_snapshot numeric,target_payable_amount_snapshot numeric,
        target_invoice_snapshot jsonb,target_stem_snapshot jsonb,matched_salesforce_payment_id text,matching_payment_snapshot jsonb,
        instruction_reference text,instruction_date date,instruction_amount numeric,settlement_reference text,settlement_date date,settlement_amount numeric,
        accounting_note text,revision integer,updated_by uuid,updated_by_email text,updated_at timestamptz);
      create table dispute_beta_events(id uuid primary key default gen_random_uuid(),case_id uuid,action_id uuid,stem_id text,event_type text,
        note text,metadata jsonb not null default '{}',actor_user_id uuid,actor_email text,created_at timestamptz default now(),
        constraint dispute_beta_events_event_type_check check(event_type<>'not_valid'));
      create table email_sender_purposes(purpose_key text primary key,label text,description text,module_id text,enabled boolean,sort_order integer);
      create table email_sender_mailboxes(id uuid primary key,email_address text not null unique,active boolean,verification_state text);
      create table email_sender_routes(purpose_key text primary key,mailbox_id uuid,revision bigint not null default 1);
      create table email_sender_events(id uuid primary key default gen_random_uuid(),event_type text,mailbox_id uuid,purpose_key text,reason text,metadata jsonb);
      insert into email_sender_mailboxes values('9e4d1521-dfb4-4231-bb51-41f0b97e291b','info@cosulich.com.hk',true,'verified');
      insert into email_sender_purposes values('outstanding_invoice_reports','Existing invoice reports','','buyer_invoices',true,20);
      insert into email_sender_routes(purpose_key,mailbox_id) values('outstanding_invoice_reports','9e4d1521-dfb4-4231-bb51-41f0b97e291b');
      create function save_dispute_workflow_draft(p_case jsonb,p_parties jsonb,p_actions jsonb,p_actor jsonb,p_event_note text default null)
      returns uuid language plpgsql as $$declare cid uuid; p jsonb; a jsonb; pid uuid;begin
        insert into public.dispute_beta_cases(stem_id,stem_name,buyer_name,workflow_status,approval_status,latest_note,current_salesforce_status,salesforce_writeback_status)
        values(p_case->>'stem_id','Synthetic STEM','Synthetic Buyer',p_case->>'workflow_status',p_case->>'approval_status',p_case->>'latest_note','Open - Trader Review','not_started')
        on conflict(stem_id) do update set workflow_status=excluded.workflow_status,approval_status=excluded.approval_status,latest_note=excluded.latest_note returning id into cid;
        for p in select value from jsonb_array_elements(p_parties) loop
          select id into pid from public.dispute_workflow_parties where case_id=cid and account_key=p->>'account_key';
          if pid is null then insert into public.dispute_workflow_parties(case_id,account_id,account_key,account_name)
            values(cid,p->>'account_id',p->>'account_key',p->>'account_name') returning id into pid;end if;
          for a in select value from jsonb_array_elements(p_actions) loop
            if not exists(select 1 from public.dispute_beta_actions where id=nullif(a->>'id','')::uuid) then
              insert into public.dispute_beta_actions(id,case_id,stem_id,party_id,party_side,action_type,amount,description,execution_status)
              values((a->>'id')::uuid,cid,p_case->>'stem_id',pid,a->>'party_side',a->>'action_type',(a->>'amount')::numeric,a->>'description','Pending Accounting');
            end if;
          end loop;
        end loop;
        insert into public.dispute_beta_events(case_id,stem_id,event_type,note,actor_email) values(cid,p_case->>'stem_id','draft_saved',p_event_note,p_actor->>'email');return cid;
      end$$;
      grant all on all tables in schema public to service_role;
      grant execute on all functions in schema public to service_role;`;
    for (const [name,change] of [
      ['the reviewed mailbox is missing',"delete from email_sender_routes;delete from email_sender_mailboxes"],
      ['the mailbox is inactive',"update email_sender_mailboxes set active=false"],
      ['the mailbox is unverified',"update email_sender_mailboxes set verification_state='unverified'"],
      ['the mailbox address differs',"update email_sender_mailboxes set email_address='other@example.invalid'"],
      ['the source purpose is disabled',"update email_sender_purposes set enabled=false"],
      ['the source route differs',"update email_sender_routes set mailbox_id=null"],
      ['a dispute route already exists',"insert into email_sender_routes(purpose_key) values('dispute_updates')"],
    ]) {
      await t.test('sender binding aborts atomically when '+name,async()=>{
        await db.query(baseline);
        await db.query(change);
        await assert.rejects(db.query(migration),/requires? (?:verification|review)/);
        await db.query('rollback');
        const after=await db.query("select to_regclass('public.dispute_handoff_outbox') as outbox,(select count(*)::int from email_sender_events) as events");
        assert.equal(after.rows[0].outbox,null);
        assert.equal(after.rows[0].events,0);
      });
    }
    await db.query(baseline);
    // Match hosted Dxtm defaults exactly for all three non-owner roles. New
    // functions and sequences are owner-only on the hosted database.
    await db.query(`alter default privileges in schema public grant truncate,references,trigger,maintain on tables to anon,authenticated,service_role;
      alter default privileges revoke execute on functions from public;`);
    await db.query(migration);
    const scalar=async(sql,args=[]) => (await db.query(sql,args)).rows[0]?.v;
    await t.test('hosted table defaults are reduced to the exact owned postimage',async()=>{
      assert.ok(Number((await db.query('show server_version_num')).rows[0].server_version_num)>=170000);
      const tables=['dispute_handoff_buyer_credits','dispute_handoff_outbox'];
      const privileges=await db.query(`select c.relname,a.privilege_type,a.is_grantable
        from pg_class c cross join lateral aclexplode(c.relacl) a
        where c.oid=any($1::regclass[]) and a.grantee='service_role'::regrole::oid
        order by c.relname collate "C",a.privilege_type collate "C"`,[tables]);
      assert.deepEqual(privileges.rows,tables.flatMap(relname=>['INSERT','SELECT','UPDATE'].map(privilege_type=>({relname,privilege_type,is_grantable:false}))));
      for(const table of tables){
        assert.equal(await scalar("select has_table_privilege('service_role',$1,'DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') v",[table]),false);
        for(const role of ['anon','authenticated']){
          assert.equal(await scalar("select has_table_privilege($1,$2,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER,MAINTAIN') v",[role,table]),false);
        }
      }
      assert.deepEqual((await db.query(`select
        has_sequence_privilege('service_role','dispute_handoff_outbox_event_sequence_seq','USAGE') as usage,
        has_sequence_privilege('service_role','dispute_handoff_outbox_event_sequence_seq','SELECT') as read,
        has_sequence_privilege('service_role','dispute_handoff_outbox_event_sequence_seq','UPDATE') as write`)).rows,
        [{usage:true,read:true,write:false}]);
      for(const routine of ['capture_dispute_handoff()','protect_dispute_handoff_evidence()',
        'save_dispute_workflow_draft_before_handoff(jsonb,jsonb,jsonb,jsonb,text)']){
        assert.equal(await scalar("select has_function_privilege('service_role',$1,'EXECUTE') v",[routine]),false);
      }
      for(const routine of ['approve_dispute_workflow_case(uuid,jsonb,text,text)',
        'save_dispute_workflow_draft(jsonb,jsonb,jsonb,jsonb,text)',
        'request_dispute_buyer_amendment(uuid,numeric,text,text,text,text,jsonb)']){
        assert.equal(await scalar("select has_function_privilege('service_role',$1,'EXECUTE') v",[routine]),true);
        for(const role of ['anon','authenticated']) assert.equal(await scalar("select has_function_privilege($1,$2,'EXECUTE') v",[role,routine]),false);
      }
    });

    const actor={id:randomUUID(),email:'staff@example.invalid'};
    const actionId=randomUUID();
    const parties=[{account_id:'001000000000001AAA',account_key:'001000000000001',account_name:'Synthetic Buyer'}];
    const actions=[{id:actionId,party_account_key:parties[0].account_key,party_side:'buyer',action_type:'issue_buyer_credit_note',amount:125,currency_iso_code:'HKD',description:'Agreed synthetic credit'}];
    const state={stem_id:'synthetic-stem',workflow_status:'Draft',approval_status:'Draft',latest_note:'Saved agreement'};
    const save=()=>scalar('select save_dispute_workflow_draft($1,$2,$3,$4,$5) v',[state,JSON.stringify(parties),JSON.stringify(actions),actor,'Draft saved.']);
    const caseId=await save();
    await t.test('draft currency is present in the snapshot committed by the same transaction',async()=>{
      assert.equal(await scalar("select currency_iso_code v from dispute_beta_actions where id=$1",[actionId]),'HKD');
      assert.equal(await scalar("select snapshot#>>'{actions,0,currencyIsoCode}' v from dispute_handoff_outbox"),'HKD');
      assert.equal(await scalar('select count(*)::int v from dispute_handoff_outbox'),1);
      assert.equal(await scalar("select mailbox_id v from email_sender_routes where purpose_key='dispute_updates'"),'9e4d1521-dfb4-4231-bb51-41f0b97e291b');
      assert.equal(await scalar("select count(*)::int v from email_sender_events where purpose_key='dispute_updates' and event_type='purpose_sender_assigned' and metadata->>'source'='reviewed_migration'"),1);
      assert.equal(await scalar("select revision::int v from email_sender_routes where purpose_key='outstanding_invoice_reports'"),1);
      assert.equal(await scalar("select count(*)::int v from email_sender_events where event_type like '%delivery%'"),0);
    });
    await t.test('consecutive unchanged draft and boilerplate audit create no notice',async()=>{
      await save();
      await db.query('set role service_role');
      await save();
      await db.query('select * from dispute_handoff_outbox');
      await assert.rejects(db.query('select save_dispute_workflow_draft_before_handoff($1,$2,$3,$4,$5)',[state,JSON.stringify(parties),JSON.stringify(actions),actor,'bypass']),/permission denied/);
      await db.query('reset role');
      await db.query("insert into dispute_beta_events(case_id,stem_id,event_type,note) values($1,'synthetic-stem','salesforce_writeback','sync')",[caseId]);
      assert.equal(await scalar('select count(*)::int v from dispute_handoff_outbox'),1);
    });
    await t.test('rollback also removes the pending handoff',async()=>{
      await db.query('begin');
      await db.query("update dispute_beta_cases set latest_note='rolled back' where id=$1",[caseId]);
      await db.query("insert into dispute_beta_events(case_id,stem_id,event_type,note) values($1,'synthetic-stem','submitted','Submitted')",[caseId]);
      await db.query('rollback');
      assert.equal(await scalar('select count(*)::int v from dispute_handoff_outbox'),1);
    });
    await t.test('approval records pending Salesforce sync and an immutable notice',async()=>{
      await db.query("update dispute_beta_cases set workflow_status='Pending Approval',approval_status='Pending Approval' where id=$1",[caseId]);
      await db.query("select approve_dispute_workflow_case($1,$2,'Approved','Open - Trader Review')",[caseId,actor]);
      assert.equal(await scalar('select salesforce_writeback_status v from dispute_beta_cases where id=$1',[caseId]),'not_started');
      assert.equal(await scalar("select snapshot->>'approvalStatus' v from dispute_handoff_outbox where event_type='approved'"),'Approved');
      await assert.rejects(save(),/Trader instructions changed/);
    });
    await t.test('browser roles cannot access handoff tables or RPCs',async()=>{
      for(const role of ['anon','authenticated']){
        assert.equal(await scalar("select has_table_privilege($1,'dispute_handoff_outbox','SELECT,INSERT,UPDATE,DELETE') v",[role]),false);
        assert.equal(await scalar("select has_function_privilege($1,'save_dispute_workflow_draft(jsonb,jsonb,jsonb,jsonb,text)','EXECUTE') v",[role]),false);
        await db.query('set role '+role);await assert.rejects(db.query('select * from dispute_handoff_outbox'),/permission denied/);await db.query('reset role');
      }
    });
    await t.test('issued-credit amendments retain the charge and deduplicate the request',async()=>{
      await db.query("insert into dispute_handoff_buyer_credits(credit_key,case_id,stem_id,action_id,approved_amount,currency_iso_code,state,charge_id,issued_invoice_id,snapshot) values('synthetic-credit',$1,'synthetic-stem',$2,125,'HKD','complete','charge-synthetic','credit-note-synthetic','{}')",[caseId,actionId]);
      const args=[actionId,130,'HKD','Revised terms','charge-synthetic','credit-note-synthetic',actor];
      const sql='select request_dispute_buyer_amendment($1,$2,$3,$4,$5,$6,$7) v';
      const event=await scalar(sql,args);assert.equal(await scalar(sql,args),event);
      assert.equal(Number(await scalar("select snapshot#>>'{event,metadata,difference}' v from dispute_handoff_outbox where event_id=$1",[event])),5);
      assert.equal(await scalar("select approved_amount::text v from dispute_handoff_buyer_credits where credit_key='synthetic-credit'"),'125.00');
      await assert.rejects(db.query("update dispute_handoff_buyer_credits set approved_amount=130 where credit_key='synthetic-credit'"),/immutable/);
    });
    await t.test('uncertain sends cannot be reclaimed and snapshots cannot be rewritten',async()=>{
      const id=await scalar('select event_id v from dispute_handoff_outbox order by event_sequence limit 1');
      await db.query("update dispute_handoff_outbox set notice_state='uncertain' where event_id=$1",[id]);
      await assert.rejects(db.query("update dispute_handoff_outbox set notice_state='processing' where event_id=$1",[id]),/Reconcile/);
      await assert.rejects(db.query("update dispute_handoff_outbox set snapshot='{}' where event_id=$1",[id]),/immutable/);
    });
  }finally{
    await db.query('rollback');
    await db.query(`alter default privileges in schema public revoke all on tables from anon,authenticated,service_role;
      alter default privileges grant execute on functions to public;`);
    await db.end();
  }
});
