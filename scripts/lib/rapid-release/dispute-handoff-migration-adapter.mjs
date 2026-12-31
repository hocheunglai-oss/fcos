import { digest, requireCondition } from './contract.mjs';
import { reviewedMigrationAdapter } from './reviewed-migration-adapter.mjs';
import { runReviewedMigrationTransaction } from './reviewed-migration-transaction.mjs';
export const disputeHandoffMigration = Object.freeze({
 path:'supabase/migrations/20261231085500_dispute_settlement_handoffs.sql',
 digest:'e6aabb8f06ee386740741e15de7b97b6af2fa3236a9a9d9fb2a418fafb967cc4',transactionEnvelope:true,
});
const errorPrefix='DISPUTE_HANDOFF_MIGRATION';
const functionNames=['approve_dispute_workflow_case','capture_dispute_handoff','protect_dispute_handoff_evidence',
 'request_dispute_buyer_amendment','save_dispute_workflow_draft','save_dispute_workflow_draft_before_handoff'];
const baselineFunctions=[
  [
    "approve_dispute_workflow_case",
    "uuid, jsonb, text, text",
    "plpgsql",
    "uuid",
    "ccd0b032aceba70d9109c33d1884cc602814048c1e140f0c7c4a9bdac5421feb",
    "v",
    false,
    [
      "search_path=\"\""
    ],
    true,
    true,
    true,
    [
      [
        "service_role",
        "EXECUTE",
        false
      ]
    ]
  ],
  [
    "save_dispute_workflow_draft",
    "jsonb, jsonb, jsonb, jsonb, text",
    "plpgsql",
    "uuid",
    "47b9b570860519b6dd6214ff13df1ba34d748707edae30f803c24ad289f1f8d8",
    "v",
    false,
    [
      "search_path=\"\""
    ],
    true,
    true,
    true,
    [
      [
        "service_role",
        "EXECUTE",
        false
      ]
    ]
  ]
];
const migratedFunctions=[
  [
    "approve_dispute_workflow_case",
    "uuid, jsonb, text, text",
    "plpgsql",
    "uuid",
    "84e6f6070accaf9c6514ef9632e361bd8f103cb775ef2322e9ffe9a7004399ef",
    "v",
    false,
    [
      "search_path=\"\""
    ],
    true,
    true,
    true,
    [
      [
        "service_role",
        "EXECUTE",
        false
      ]
    ]
  ],
  [
    "capture_dispute_handoff",
    "",
    "plpgsql",
    "trigger",
    "e19503176f9d496bc892113c28f465b99caec048fa78253ca6db1d83b5d4d187",
    "v",
    false,
    [
      "search_path=\"\""
    ],
    false,
    true,
    true,
    []
  ],
  [
    "protect_dispute_handoff_evidence",
    "",
    "plpgsql",
    "trigger",
    "0eca8de646ebf070d9c723f069fdbc9187fee140ae1f16a41aa575b47a0c3fc4",
    "v",
    false,
    [
      "search_path=\"\""
    ],
    false,
    true,
    true,
    []
  ],
  [
    "request_dispute_buyer_amendment",
    "uuid, numeric, text, text, text, text, jsonb",
    "plpgsql",
    "uuid",
    "082e8b42201d7596910ae33a2b36fe96ee486f28e6b41cfc0fdabfa7cb4fc0a1",
    "v",
    false,
    [
      "search_path=\"\""
    ],
    true,
    true,
    true,
    [
      [
        "service_role",
        "EXECUTE",
        false
      ]
    ]
  ],
  [
    "save_dispute_workflow_draft",
    "jsonb, jsonb, jsonb, jsonb, text",
    "plpgsql",
    "uuid",
    "c3050f75fd41c4149663ad85ca9482eb1e7e0c79cd3dc354227eda8015320d83",
    "v",
    true,
    [
      "search_path=\"\""
    ],
    true,
    true,
    true,
    [
      [
        "service_role",
        "EXECUTE",
        false
      ]
    ]
  ],
  [
    "save_dispute_workflow_draft_before_handoff",
    "jsonb, jsonb, jsonb, jsonb, text",
    "plpgsql",
    "uuid",
    "47b9b570860519b6dd6214ff13df1ba34d748707edae30f803c24ad289f1f8d8",
    "v",
    false,
    [
      "search_path=\"\""
    ],
    false,
    true,
    true,
    []
  ]
];
const postimage={
  "originalEventConstraintDigest": "93ae99dfe48e671bdb417f74be5f34a7103ad50492437ded6282ad58031d457a",
  "tablesDigest": "7e389def33ca9fc36c44a0f2841655a4db7181fedea49ce92a950e2c501cc75f",
  "currencyConstraintsDigest": "9842987c72bbf6ae473f51964257ae764d57bf82077ca536c1d20543efc706f3",
  "eventConstraintDigest": "e0f7a9be62c8784bcbefcd9579f21299fc0166df2b5cff0aea194d098240560f",
  "eventTriggersDigest": "0b4ad609e0b1dc18f70fef1bf99e7764d403fb519c1fdb137060e6f9c3fc7cc4",
  "sequenceDigest": "01ceb357fa1f874293704714c5391a526b5781caa2307f8a764a78b19103ed1b",
  "purposeDigest": "6c3f7cba1a6fb8146fa992eb00f1c56d5a35bfa79da03f2a2c43ed8172aea5e3"
};
const catalogSql=`with owned as (
 select c.* from pg_catalog.pg_class c join pg_catalog.pg_namespace n on n.oid=c.relnamespace
 where n.nspname='public' and c.relname=any(array['dispute_handoff_outbox','dispute_handoff_buyer_credits'])
), routines as (
 select p.*,l.lanname from pg_catalog.pg_proc p join pg_catalog.pg_namespace n on n.oid=p.pronamespace
 join pg_catalog.pg_language l on l.oid=p.prolang
 where n.nspname='public' and p.proname::text=any($1::text[])
), approved_sender as (
 select m.id from public.email_sender_mailboxes m
 join public.email_sender_routes r on r.mailbox_id=m.id
 join public.email_sender_purposes p on p.purpose_key=r.purpose_key
 where m.id='9e4d1521-dfb4-4231-bb51-41f0b97e291b'::uuid and m.active
 and m.verification_state='verified' and p.purpose_key='outstanding_invoice_reports' and p.enabled
 and encode(sha256(convert_to(m.email_address,'UTF8')),'hex')='0ee69f1d5d6b38912eebe02ca709f265d5e009684d4093bff6b53fcfdb127c0e'
)
select (
 to_regclass('public.dispute_beta_cases') is not null and to_regclass('public.dispute_beta_actions') is not null
 and to_regclass('public.dispute_beta_events') is not null and to_regclass('public.dispute_workflow_parties') is not null
 and to_regclass('public.dispute_workflow_supplier_instructions') is not null
 and to_regclass('public.email_sender_purposes') is not null and to_regclass('public.email_sender_routes') is not null
) as dependencies,
exists(select 1 from approved_sender) as "senderAvailable",
(select coalesce(jsonb_agg(jsonb_build_object(
 'name',c.relname,'kind',c.relkind,'rls',c.relrowsecurity,'forceRls',c.relforcerowsecurity,
 'browserDenied',not has_table_privilege('anon',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER')
 and not has_table_privilege('authenticated',c.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE,REFERENCES,TRIGGER'),
 'service',jsonb_build_array(has_table_privilege('service_role',c.oid,'SELECT'),has_table_privilege('service_role',c.oid,'INSERT'),
 has_table_privilege('service_role',c.oid,'UPDATE'),has_table_privilege('service_role',c.oid,'DELETE'),has_table_privilege('service_role',c.oid,'TRUNCATE')),
 'restrictedAcl',not exists(select 1 from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a
 where a.grantee not in(c.relowner,'service_role'::regrole::oid)),
 'columnAclEmpty',not exists(select 1 from pg_attribute a where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped and a.attacl is not null),
 'acl',(select coalesce(jsonb_agg(jsonb_build_array(coalesce(r.rolname,'PUBLIC'),a.privilege_type,a.is_grantable) order by coalesce(r.rolname,'PUBLIC'),a.privilege_type),'[]'::jsonb) from aclexplode(coalesce(c.relacl,acldefault('r',c.relowner))) a left join pg_roles r on r.oid=a.grantee where a.grantee<>c.relowner),
 'columns',(select coalesce(jsonb_agg(jsonb_build_array(a.attname,format_type(a.atttypid,a.atttypmod),a.attnotnull,
 a.attidentity,pg_get_expr(d.adbin,d.adrelid)) order by a.attnum),'[]'::jsonb)
 from pg_attribute a left join pg_attrdef d on d.adrelid=c.oid and d.adnum=a.attnum
 where a.attrelid=c.oid and a.attnum>0 and not a.attisdropped),
 'constraints',(select coalesce(jsonb_agg(pg_get_constraintdef(x.oid) order by pg_get_constraintdef(x.oid) collate "C"),'[]'::jsonb)
 from pg_constraint x where x.conrelid=c.oid and x.contype<>'n' and x.convalidated),
 'unvalidated',(select count(*)::int from pg_constraint x where x.conrelid=c.oid and not x.convalidated),
 'indexes',(select coalesce(jsonb_agg(jsonb_build_array(i.relname,pg_get_indexdef(x.indexrelid),x.indisvalid,x.indisready)
 order by i.relname::text collate "C"),'[]'::jsonb) from pg_index x join pg_class i on i.oid=x.indexrelid where x.indrelid=c.oid),
 'triggers',(select coalesce(jsonb_agg(jsonb_build_array(x.tgname,x.tgenabled,pg_get_triggerdef(x.oid))
 order by x.tgname::text collate "C"),'[]'::jsonb) from pg_trigger x where x.tgrelid=c.oid and not x.tgisinternal),
 'policies',(select count(*)::int from pg_policy x where x.polrelid=c.oid)
) order by c.relname::text collate "C"),'[]'::jsonb) from owned c) as tables,
(select coalesce(jsonb_agg(jsonb_build_array(p.proname,oidvectortypes(p.proargtypes),p.lanname,pg_get_function_result(p.oid),
 encode(sha256(convert_to(p.prosrc,'UTF8')),'hex'),p.provolatile::text,p.prosecdef,p.proconfig,
 has_function_privilege('service_role',p.oid,'EXECUTE'),
 not has_function_privilege('anon',p.oid,'EXECUTE') and not has_function_privilege('authenticated',p.oid,'EXECUTE'),
 not exists(select 1 from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a
 where a.grantee not in(p.proowner,'service_role'::regrole::oid)),
 (select coalesce(jsonb_agg(jsonb_build_array(coalesce(r.rolname,'PUBLIC'),a.privilege_type,a.is_grantable) order by coalesce(r.rolname,'PUBLIC'),a.privilege_type),'[]'::jsonb) from aclexplode(coalesce(p.proacl,acldefault('f',p.proowner))) a left join pg_roles r on r.oid=a.grantee where a.grantee<>p.proowner))
 order by p.proname::text collate "C",oidvectortypes(p.proargtypes)),'[]'::jsonb) from routines p) as functions,
(select jsonb_build_array(format_type(a.atttypid,a.atttypmod),a.attnotnull,pg_get_expr(d.adbin,d.adrelid))
 from pg_attribute a left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
 where a.attrelid=to_regclass('public.dispute_beta_actions') and a.attname='currency_iso_code' and not a.attisdropped) as currency,
(select coalesce(jsonb_agg(pg_get_constraintdef(c.oid) order by pg_get_constraintdef(c.oid) collate "C"),'[]'::jsonb)
 from pg_constraint c where c.conrelid=to_regclass('public.dispute_beta_actions') and c.contype='c'
 and pg_get_constraintdef(c.oid) like '%currency_iso_code%' and c.convalidated) as "currencyConstraints",
(select pg_get_expr(c.conbin,c.conrelid) from pg_constraint c
 where c.conrelid=to_regclass('public.dispute_beta_events') and c.conname='dispute_beta_events_event_type_check'
 and c.contype='c' and c.convalidated) as "eventConstraint",
(select coalesce(jsonb_agg(jsonb_build_array(t.tgname,t.tgenabled,pg_get_triggerdef(t.oid)) order by t.tgname::text collate "C"),'[]'::jsonb)
 from pg_trigger t where t.tgrelid=to_regclass('public.dispute_beta_events') and not t.tgisinternal
 and (t.tgname='capture_dispute_handoff_event' or t.tgfoid=to_regprocedure('public.capture_dispute_handoff()'))) as "eventTriggers",
(select jsonb_build_array(p.purpose_key,p.label,p.description,p.module_id,p.enabled,p.sort_order)
 from public.email_sender_purposes p where p.purpose_key='dispute_updates') as purpose,
(select jsonb_build_object('registered',true,'configured',
  exists(select 1 from approved_sender m where m.id=r.mailbox_id))
 from public.email_sender_routes r where r.purpose_key='dispute_updates') as route,
(select jsonb_build_array(c.relkind,
 not has_sequence_privilege('anon',c.oid,'USAGE,SELECT,UPDATE') and not has_sequence_privilege('authenticated',c.oid,'USAGE,SELECT,UPDATE'),
 has_sequence_privilege('service_role',c.oid,'USAGE'),has_sequence_privilege('service_role',c.oid,'SELECT'),
 has_sequence_privilege('service_role',c.oid,'UPDATE'),not exists(select 1 from aclexplode(coalesce(c.relacl,acldefault('s',c.relowner))) a
 where a.grantee not in(c.relowner,'service_role'::regrole::oid)))
 from pg_class c where c.oid=to_regclass('public.dispute_handoff_outbox_event_sequence_seq')) as sequence`;

export async function readDisputeHandoffCatalog(db) {
 await db.query("select set_config('search_path','public, pg_catalog',true)");
 const {rows:[row]}=await db.query(catalogSql,[functionNames]);
 requireCondition(row?.dependencies===true&&Array.isArray(row.functions)&&Array.isArray(row.tables),errorPrefix+'_DEPENDENCY_DRIFT');
 requireCondition(row.senderAvailable===true,errorPrefix+'_APPROVED_SENDER_DRIFT');
 const evidenceDigest=digest(row);
 if(row.tables.length===0&&row.currency===null&&row.currencyConstraints.length===0&&row.purpose===null
   &&row.route===null&&row.sequence===null&&row.eventTriggers.length===0
   &&digest(row.functions)===digest(baselineFunctions)&&digest(row.eventConstraint)===postimage.originalEventConstraintDigest){
   return {state:'baseline',evidenceDigest,senderConfigured:false};
 }
 requireCondition(digest(row.tables)===postimage.tablesDigest&&digest(row.functions)===digest(migratedFunctions)
   &&digest(row.currency)===digest(['text',false,null])&&digest(row.currencyConstraints)===postimage.currencyConstraintsDigest
   &&digest(row.eventConstraint)===postimage.eventConstraintDigest&&digest(row.eventTriggers)===postimage.eventTriggersDigest
   &&digest(row.sequence)===postimage.sequenceDigest&&digest(row.purpose)===postimage.purposeDigest
   &&row.route?.registered===true&&row.route.configured===true,errorPrefix+'_CATALOG_DRIFT');
 return {state:'migrated',evidenceDigest,senderConfigured:true};
}
export const runDisputeHandoffMigration=input=>runReviewedMigrationTransaction(input,{
 reviewedMigrations:[disputeHandoffMigration],readCatalog:readDisputeHandoffCatalog,errorPrefix,
});
export const applyReviewedPrerequisites=reviewedMigrationAdapter({
 migrations:[disputeHandoffMigration],workflowPaths:['api/_disputeHandoffs.js','api/_disputeBuyerCredit.js',
 'api/functions/[name].js','api/_graphEmail.js','src/pages/DisputeWorkflow.jsx'],
 transactMigration:runDisputeHandoffMigration,errorPrefix,credentialsPrefix:'DISPUTE_HANDOFF',
 purpose:'rapid_dispute_handoff_migration',requiredModule:'disputes',
});
