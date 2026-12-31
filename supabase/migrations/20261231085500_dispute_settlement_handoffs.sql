begin;

-- Old rows keep unknown currency until verified against their buyer invoice.
alter table public.dispute_beta_actions
  add column currency_iso_code text null
  check (currency_iso_code is null or currency_iso_code ~ '^[A-Z]{3}$');

create table public.dispute_handoff_outbox (
  event_id uuid primary key references public.dispute_beta_events(id) on delete restrict,
  event_sequence bigint generated always as identity unique,
  case_id uuid not null references public.dispute_beta_cases(id) on delete restrict,
  stem_id text not null,
  event_type text not null,
  semantic_hash text not null check (semantic_hash ~ '^[a-f0-9]{64}$'),
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  status_state text not null default 'pending'
    check (status_state in ('pending','processing','complete','failed','uncertain','not_required')),
  notice_state text not null default 'pending'
    check (notice_state in ('pending','processing','complete','failed','uncertain','not_required')),
  status_receipt jsonb,
  status_error text,
  notice_error text,
  notice_receipt jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index dispute_handoff_outbox_case_idx
  on public.dispute_handoff_outbox(case_id,event_sequence desc);
create index dispute_handoff_outbox_pending_idx
  on public.dispute_handoff_outbox(event_sequence)
  where status_state = 'pending' or notice_state = 'pending';

create table public.dispute_handoff_buyer_credits (
  credit_key text primary key check (length(credit_key) between 1 and 200),
  case_id uuid not null references public.dispute_beta_cases(id) on delete restrict,
  stem_id text not null,
  action_id uuid not null,
  approved_amount numeric(18,2) not null check (approved_amount > 0),
  currency_iso_code text not null check (currency_iso_code ~ '^[A-Z]{3}$'),
  state text not null default 'pending'
    check (state in ('pending','processing','complete','failed','uncertain','review_required')),
  charge_id text,
  issued_invoice_id text,
  snapshot jsonb not null check (jsonb_typeof(snapshot) = 'object'),
  error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index dispute_handoff_buyer_credits_case_idx
  on public.dispute_handoff_buyer_credits(case_id,action_id);

alter table public.dispute_handoff_outbox enable row level security;
alter table public.dispute_handoff_buyer_credits enable row level security;
revoke all on public.dispute_handoff_outbox, public.dispute_handoff_buyer_credits
  from public, anon, authenticated, service_role;
grant select, insert, update on public.dispute_handoff_outbox,
  public.dispute_handoff_buyer_credits to service_role;
revoke all on sequence public.dispute_handoff_outbox_event_sequence_seq
  from public, anon, authenticated, service_role;
grant usage, select on sequence public.dispute_handoff_outbox_event_sequence_seq
  to service_role;

create function public.protect_dispute_handoff_evidence()
returns trigger language plpgsql security invoker set search_path = '' as $$
begin
  if tg_table_name = 'dispute_handoff_outbox' then
    if new.event_id <> old.event_id or new.event_sequence <> old.event_sequence
       or new.case_id <> old.case_id or new.stem_id <> old.stem_id
       or new.event_type <> old.event_type or new.semantic_hash <> old.semantic_hash
       or new.snapshot is distinct from old.snapshot or new.created_at <> old.created_at then
      raise exception 'Saved dispute handoff evidence is immutable.' using errcode = '23514';
    end if;
    if (old.status_state in ('complete','not_required') and new.status_state <> old.status_state)
       or (old.notice_state in ('complete','not_required') and new.notice_state <> old.notice_state)
       or (old.status_state = 'uncertain' and new.status_state not in ('uncertain','complete'))
       or (old.notice_state = 'uncertain' and new.notice_state not in ('uncertain','complete'))
       or (old.status_state = 'uncertain' and new.status_state = 'complete' and new.status_receipt is null)
       or (old.notice_state = 'uncertain' and new.notice_state = 'complete' and new.notice_receipt is null) then
      raise exception 'Reconcile the original dispute handoff outcome before further action.' using errcode = '23514';
    end if;
  else
    if new.credit_key <> old.credit_key or new.case_id <> old.case_id
       or new.stem_id <> old.stem_id or new.action_id <> old.action_id
       or new.approved_amount <> old.approved_amount
       or new.currency_iso_code <> old.currency_iso_code
       or new.snapshot is distinct from old.snapshot or new.created_at <> old.created_at
       or (old.charge_id is not null and new.charge_id is distinct from old.charge_id)
       or (old.issued_invoice_id is not null and new.issued_invoice_id is distinct from old.issued_invoice_id) then
      raise exception 'Approved buyer credit evidence is immutable.' using errcode = '23514';
    end if;
    if old.state = 'uncertain' and new.state not in ('uncertain','complete','review_required') then
      raise exception 'Reconcile the original buyer credit before further action.' using errcode = '23514';
    end if;
    if old.state in ('complete','review_required') and new.state not in ('complete','review_required') then
      raise exception 'An existing buyer credit requires Finance review.' using errcode = '23514';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function public.protect_dispute_handoff_evidence() from public, anon, authenticated, service_role;
create trigger protect_dispute_handoff_outbox before update on public.dispute_handoff_outbox
  for each row execute function public.protect_dispute_handoff_evidence();
create trigger protect_dispute_handoff_buyer_credits before update on public.dispute_handoff_buyer_credits
  for each row execute function public.protect_dispute_handoff_evidence();

-- Capture the final state at commit, including currency stored by the draft wrapper.
create function public.capture_dispute_handoff()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_case public.dispute_beta_cases%rowtype;
  v_actions jsonb;
  v_semantic_actions jsonb;
  v_snapshot jsonb;
  v_semantic jsonb;
  v_hash text;
  v_previous_hash text;
  v_metadata jsonb;
begin
  if new.event_type not in (
    'draft_saved','submitted','approved','rejected','revision_requested',
    'action_executed','accounting_updated','document_uploaded','closed',
    'supplier_hold_acknowledged','supplier_recovery_method_selected',
    'supplier_recovery_settled','compensation_claim_linked',
    'external_closure_accepted','buyer_amendment_requested'
  ) then return new; end if;

  select * into v_case from public.dispute_beta_cases where id = new.case_id for update;
  if v_case.id is null then
    raise exception 'Dispute handoff case is unavailable.' using errcode = '23503';
  end if;
  select coalesce(jsonb_agg(jsonb_build_object(
    'id', a.id, 'partyId', a.party_id, 'partyAccountId', p.account_id,
    'partyName', p.account_name, 'partySide', a.party_side,
    'actionType', a.action_type, 'amount', a.amount,
    'currencyIsoCode', a.currency_iso_code, 'description', a.description,
    'executionStatus', a.execution_status,
    'instructionReference', a.instruction_reference,
    'settlementReference', a.settlement_reference
  ) order by p.account_id, a.party_side, a.action_type, a.id), '[]'::jsonb)
  into v_actions
  from public.dispute_beta_actions a
  join public.dispute_workflow_parties p on p.id = a.party_id and p.case_id = a.case_id
  where a.case_id = new.case_id;

  select coalesce(jsonb_agg(value - 'id' - 'partyId'
    order by value->>'partyAccountId',value->>'partySide',value->>'actionType'), '[]'::jsonb)
  into v_semantic_actions from jsonb_array_elements(v_actions);
  select coalesce(jsonb_object_agg(key,value), '{}'::jsonb) into v_metadata
  from jsonb_each(new.metadata)
  where key in ('supplierInstructionId','disputeAmount','currencyIsoCode',
    'accountingStatus','instructionReference','instructionDate','settlementReference',
    'settlementDate','documentId','documentType','documentDirection','partySide',
    'partyName','partyAccountId','originalAmount','revisedAmount','difference',
    'originalChargeId','issuedInvoiceId','reason');
  v_semantic := jsonb_build_object(
    'eventType',new.event_type,'workflowStatus',v_case.workflow_status,
    'approvalStatus',v_case.approval_status,'latestNote',v_case.latest_note,
    'actions',v_semantic_actions,'note',new.note,'metadata',v_metadata
  );
  v_hash := pg_catalog.encode(pg_catalog.sha256(pg_catalog.convert_to(v_semantic::text,'UTF8')),'hex');
  select semantic_hash into v_previous_hash from public.dispute_handoff_outbox
  where case_id = new.case_id order by event_sequence desc limit 1;
  if v_previous_hash = v_hash then return new; end if;

  v_snapshot := jsonb_build_object(
    'caseId',v_case.id,'stemId',v_case.stem_id,'stemName',v_case.stem_name,
    'buyerName',v_case.buyer_name,'workflowStatus',v_case.workflow_status,
    'approvalStatus',v_case.approval_status,'latestNote',v_case.latest_note,
    'currentSalesforceStatus',v_case.current_salesforce_status,
    'salesforceWritebackStatus',v_case.salesforce_writeback_status,
    'actions',v_actions,
    'actor',jsonb_build_object('userId',new.actor_user_id,'email',new.actor_email),
    'event',jsonb_build_object('id',new.id,'type',new.event_type,'note',new.note,
      'metadata',v_metadata,'createdAt',new.created_at)
  );
  insert into public.dispute_handoff_outbox(event_id,case_id,stem_id,event_type,semantic_hash,snapshot)
  values(new.id,new.case_id,new.stem_id,new.event_type,v_hash,v_snapshot)
  on conflict(event_id) do nothing;
  return new;
end;
$$;
revoke all on function public.capture_dispute_handoff() from public, anon, authenticated, service_role;
create constraint trigger capture_dispute_handoff_event
  after insert on public.dispute_beta_events deferrable initially deferred
  for each row execute function public.capture_dispute_handoff();

-- Keep the deployed supplier allocation implementation and add the missing
-- transaction-wide buyer currency and stage checks around its existing contract.
alter function public.save_dispute_workflow_draft(jsonb,jsonb,jsonb,jsonb,text)
  rename to save_dispute_workflow_draft_before_handoff;
revoke all on function public.save_dispute_workflow_draft_before_handoff(jsonb,jsonb,jsonb,jsonb,text)
  from public, anon, authenticated, service_role;
create function public.save_dispute_workflow_draft(
  p_case jsonb,p_parties jsonb,p_actions jsonb,p_actor jsonb,p_event_note text default null
) returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_case public.dispute_beta_cases%rowtype;
  v_id uuid;
  v_action jsonb;
  v_currency text;
begin
  if coalesce(p_case->>'stem_id','') = '' then
    raise exception 'A dispute STEM is required.' using errcode = '23514';
  end if;
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('dispute-draft:' || (p_case->>'stem_id'),0));
  select * into v_case from public.dispute_beta_cases where stem_id = p_case->>'stem_id' for update;
  if v_case.id is not null and nullif(p_case->>'expected_updated_at','') is not null
     and v_case.updated_at <> (p_case->>'expected_updated_at')::timestamptz then
    raise exception 'The dispute changed while it was being edited. Refresh it.' using errcode = '40001';
  end if;
  if v_case.id is not null and v_case.workflow_status not in ('Draft','Rejected','Revision Requested') then
    -- Existing supplier-only amendments retain their permission gate in the API.
    -- The explicit marker cannot authorize mutation of a buyer action.
    if coalesce(p_case->>'handoff_amendment_authorized','') <> 'true'
       or exists (
         select 1 from jsonb_array_elements(p_actions) incoming
         where incoming->>'party_side' = 'buyer' and not exists (
           select 1 from public.dispute_beta_actions a
           where a.case_id = v_case.id and a.id = nullif(incoming->>'id','')::uuid
             and a.party_side = 'buyer'
         )
       )
       or exists (
         select 1 from public.dispute_beta_actions a
         where a.case_id = v_case.id and a.party_side = 'buyer'
           and not exists (
             select 1 from jsonb_array_elements(p_actions) incoming
             where nullif(incoming->>'id','')::uuid = a.id
               and incoming->>'action_type' = a.action_type
               and (incoming->>'amount')::numeric is not distinct from a.amount
               and coalesce(incoming->>'description','') = coalesce(a.description,'')
           )
       ) then
      raise exception 'Trader instructions changed after submission. Refresh the dispute.' using errcode = '40001';
    end if;
    if p_case->>'workflow_status' <> 'Revision Requested' and exists (
      select 1 from public.dispute_beta_actions a
      where a.case_id = v_case.id and not exists (
        select 1 from jsonb_array_elements(p_actions) incoming
        where nullif(incoming->>'id','')::uuid = a.id
          and (incoming->>'amount')::numeric is not distinct from a.amount
      )
    ) then
      raise exception 'Changing an approved amount requires approval again.' using errcode = '40001';
    end if;
  end if;
  if jsonb_typeof(p_actions) <> 'array' then
    raise exception 'Dispute actions must be an array.' using errcode = '23514';
  end if;
  for v_action in select value from jsonb_array_elements(p_actions) loop
    v_currency := nullif(upper(btrim(coalesce(v_action->>'currency_iso_code',''))),'');
    if v_currency is not null and v_currency !~ '^[A-Z]{3}$' then
      raise exception 'Dispute currency must be a three-letter ISO code.' using errcode = '23514';
    end if;
    if v_action->>'action_type' = 'issue_buyer_credit_note' and v_currency is null then
      raise exception 'Verify the buyer invoice currency before saving a buyer credit.' using errcode = '23514';
    end if;
  end loop;
  v_id := public.save_dispute_workflow_draft_before_handoff(p_case,p_parties,p_actions,p_actor,p_event_note);
  for v_action in select value from jsonb_array_elements(p_actions) loop
    v_currency := nullif(upper(btrim(coalesce(v_action->>'currency_iso_code',''))),'');
    update public.dispute_beta_actions a set currency_iso_code = v_currency
    from public.dispute_workflow_parties p
    where a.case_id = v_id and p.id = a.party_id and p.case_id = v_id
      and p.account_key = v_action->>'party_account_key'
      and a.party_side = v_action->>'party_side';
  end loop;
  return v_id;
end;
$$;
revoke all on function public.save_dispute_workflow_draft(jsonb,jsonb,jsonb,jsonb,text)
  from public, anon, authenticated, service_role;
grant execute on function public.save_dispute_workflow_draft(jsonb,jsonb,jsonb,jsonb,text) to service_role;

-- Approval and its handoff commit before external Salesforce work.
create or replace function public.approve_dispute_workflow_case(
  p_case_id uuid,
  p_actor jsonb,
  p_note text,
  p_salesforce_status text
)
returns uuid
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_case public.dispute_beta_cases%rowtype;
  v_actor_id uuid := nullif(p_actor->>'id', '')::uuid;
  v_actor_email text := nullif(p_actor->>'email', '');
  v_now timestamptz := now();
  v_workflow_status text;
begin
  select * into v_case
  from public.dispute_beta_cases
  where id = p_case_id
  for update;

  if v_case.id is null then
    raise exception 'Dispute Workflow case not found.' using errcode = 'P0002';
  end if;
  if v_case.approval_status <> 'Pending Approval' then
    raise exception 'Only pending Dispute Workflow cases can be approved.' using errcode = '23514';
  end if;

  update public.dispute_beta_actions
  set execution_status = 'Pending Accounting',
      instruction_reference = null,
      instruction_date = null,
      instruction_amount = null,
      settlement_reference = null,
      settlement_date = null,
      settlement_amount = null,
      accounting_note = null,
      accounting_by = null,
      accounting_by_email = null,
      accounting_at = null,
      executed_by = null,
      executed_by_email = null,
      executed_at = null,
      execution_note = null,
      updated_by = v_actor_id,
      updated_by_email = v_actor_email,
      updated_at = v_now
  where case_id = p_case_id;

  update public.dispute_beta_actions
  set execution_status = 'Not Required',
      accounting_note = 'Approved with an explicit zero supplier recovery amount.',
      updated_at = v_now
  where case_id = p_case_id
    and action_type = 'resolve_supplier_dispute'
    and amount = 0;

  update public.dispute_workflow_supplier_instructions
  set status = 'Pending Accounting',
      recovery_method = null,
      target_supplier_invoice_id = null,
      target_supplier_invoice_name = null,
      target_stem_id = null,
      target_invoice_amount_snapshot = null,
      target_payable_amount_snapshot = null,
      target_invoice_snapshot = '{}'::jsonb,
      target_stem_snapshot = '{}'::jsonb,
      matched_salesforce_payment_id = null,
      matching_payment_snapshot = '{}'::jsonb,
      instruction_reference = null,
      instruction_date = null,
      instruction_amount = null,
      settlement_reference = null,
      settlement_date = null,
      settlement_amount = null,
      accounting_note = null,
      revision = revision + 1,
      updated_by = v_actor_id,
      updated_by_email = v_actor_email,
      updated_at = v_now
  where case_id = p_case_id
    and instruction_type = 'get_back_paid'
    and status <> 'Superseded';

  select case
    when exists (
      select 1 from public.dispute_beta_actions where case_id = p_case_id
    )
    and not exists (
      select 1
      from public.dispute_beta_actions
      where case_id = p_case_id
        and execution_status not in ('Settled', 'Not Required')
    )
    and not exists (
      select 1
      from public.dispute_workflow_supplier_instructions
      where case_id = p_case_id
        and status <> 'Superseded'
        and status not in ('Settled', 'Not Required')
    )
    then 'Settled - Ready to Close'
    else 'Approved - Pending Accounting'
  end into v_workflow_status;

  update public.dispute_beta_cases
  set workflow_status = v_workflow_status,
      approval_status = 'Approved',
      approved_by = v_actor_id,
      approved_by_email = v_actor_email,
      approved_at = v_now,
      rejection_reason = null,
      salesforce_writeback_status = 'not_started',
      salesforce_writeback_error = null,
      updated_at = v_now
  where id = p_case_id;

  insert into public.dispute_beta_events (
    case_id, stem_id, event_type, note, actor_user_id, actor_email
  ) values (
    p_case_id, v_case.stem_id, 'approved',
    coalesce(nullif(p_note, ''), 'Approved by dispute administrator.'),
    v_actor_id, v_actor_email
  );

  insert into public.dispute_beta_events (
    case_id, stem_id, event_type, note, metadata, actor_user_id, actor_email
  ) values (
    p_case_id, v_case.stem_id, 'salesforce_writeback',
    'Salesforce dispute status synchronization is pending.',
    jsonb_build_object('salesforceStatus', v_case.current_salesforce_status, 'requestedStatus', v_workflow_status, 'pending', true),
    v_actor_id, v_actor_email
  );

  return p_case_id;
end;
$$;

revoke all on function public.approve_dispute_workflow_case(uuid,jsonb,text,text)
  from public, anon, authenticated, service_role;
grant execute on function public.approve_dispute_workflow_case(uuid,jsonb,text,text) to service_role;

alter table public.dispute_beta_events drop constraint dispute_beta_events_event_type_check;
alter table public.dispute_beta_events add constraint dispute_beta_events_event_type_check
check(event_type in (
  'draft_saved','submitted','approved','rejected','revision_requested','action_executed',
  'accounting_updated','document_uploaded','closed','salesforce_writeback',
  'supplier_hold_created','supplier_hold_acknowledged','supplier_payment_reconciled',
  'supplier_recovery_adjusted','supplier_recovery_method_selected','supplier_recovery_settled',
  'compensation_claim_linked','external_closure_detected','external_closure_accepted',
  'buyer_amendment_requested'
));

create function public.request_dispute_buyer_amendment(
  p_action_id uuid,p_revised_amount numeric,p_currency_iso_code text,p_reason text,
  p_original_charge_id text,p_issued_invoice_id text,p_actor jsonb
) returns uuid language plpgsql security invoker set search_path = '' as $$
declare
  v_action public.dispute_beta_actions%rowtype;
  v_case public.dispute_beta_cases%rowtype;
  v_credit public.dispute_handoff_buyer_credits%rowtype;
  v_event uuid;
  v_metadata jsonb;
begin
  select * into v_action from public.dispute_beta_actions where id = p_action_id;
  if v_action.id is null or v_action.party_side <> 'buyer' or v_action.action_type <> 'issue_buyer_credit_note' then
    raise exception 'A buyer credit action is required.' using errcode = '23514';
  end if;
  select * into v_case from public.dispute_beta_cases where id = v_action.case_id for update;
  select * into v_action from public.dispute_beta_actions where id = p_action_id for update;
  select * into v_credit from public.dispute_handoff_buyer_credits
  where case_id = v_action.case_id and action_id = p_action_id
    and charge_id = p_original_charge_id and issued_invoice_id = p_issued_invoice_id
  for update;
  if v_case.approval_status <> 'Approved' or v_credit.credit_key is null
     or v_credit.approved_amount <> v_action.amount
     or v_credit.currency_iso_code is distinct from p_currency_iso_code
     or p_revised_amount is null or p_revised_amount < 0
     or p_revised_amount = v_credit.approved_amount or nullif(btrim(p_reason),'') is null then
    raise exception 'Verify the issued buyer credit, currency and amendment reason.' using errcode = '23514';
  end if;
  v_metadata := jsonb_build_object('originalAmount',v_credit.approved_amount,
    'revisedAmount',p_revised_amount,'difference',p_revised_amount-v_credit.approved_amount,
    'currencyIsoCode',v_credit.currency_iso_code,'originalChargeId',v_credit.charge_id,
    'issuedInvoiceId',v_credit.issued_invoice_id,'reason',btrim(p_reason));
  select id into v_event from public.dispute_beta_events
  where case_id = v_case.id and action_id = p_action_id and event_type = 'buyer_amendment_requested'
    and metadata = v_metadata order by created_at desc,id desc limit 1;
  if v_event is not null then return v_event; end if;
  insert into public.dispute_beta_events(case_id,action_id,stem_id,event_type,note,metadata,actor_user_id,actor_email)
  values(v_case.id,p_action_id,v_case.stem_id,'buyer_amendment_requested',btrim(p_reason),v_metadata,
    nullif(p_actor->>'id','')::uuid,nullif(p_actor->>'email','')) returning id into v_event;
  update public.dispute_handoff_buyer_credits set state = 'review_required'
  where credit_key = v_credit.credit_key;
  return v_event;
end;
$$;
revoke all on function public.request_dispute_buyer_amendment(uuid,numeric,text,text,text,text,jsonb)
  from public, anon, authenticated, service_role;
grant execute on function public.request_dispute_buyer_amendment(uuid,numeric,text,text,text,text,jsonb)
  to service_role;

insert into public.email_sender_purposes(purpose_key,label,description,module_id,enabled,sort_order)
values('dispute_updates','Dispute updates and Finance handoff',
  'Internal saved dispute updates and approved buyer credit instructions.','disputes',true,45)
on conflict(purpose_key) do nothing;
do $$
declare
  v_mailbox_id uuid;
  v_route_revision bigint;
begin
  -- Reuse the independently verified operational sender under the same transaction.
  select m.id into v_mailbox_id
  from public.email_sender_mailboxes m
  join public.email_sender_routes r on r.mailbox_id = m.id
  join public.email_sender_purposes p on p.purpose_key = r.purpose_key
  where m.id = '9e4d1521-dfb4-4231-bb51-41f0b97e291b'::uuid
    and m.active = true and m.verification_state = 'verified'
    and encode(sha256(convert_to(m.email_address,'UTF8')),'hex') =
      '0ee69f1d5d6b38912eebe02ca709f265d5e009684d4093bff6b53fcfdb127c0e'
    and r.purpose_key = 'outstanding_invoice_reports' and p.enabled = true
  for share of m,r,p;
  if v_mailbox_id is null then
    raise exception 'The reviewed operational sender requires verification.' using errcode = '23514';
  end if;

  insert into public.email_sender_routes(purpose_key,mailbox_id)
  values('dispute_updates',v_mailbox_id)
  on conflict(purpose_key) do nothing
  returning revision into v_route_revision;
  if v_route_revision is null then
    raise exception 'The dispute sender route already exists and requires review.' using errcode = '23514';
  end if;
  insert into public.email_sender_events(event_type,mailbox_id,purpose_key,reason,metadata)
  values('purpose_sender_assigned',v_mailbox_id,'dispute_updates',
    'Assign the reviewed operational sender for approved internal dispute updates.',
    jsonb_build_object('revision',v_route_revision,'source','reviewed_migration',
      'migration','20261231085500_dispute_settlement_handoffs.sql',
      'sourcePurpose','outstanding_invoice_reports'));
end;
$$;

commit;
