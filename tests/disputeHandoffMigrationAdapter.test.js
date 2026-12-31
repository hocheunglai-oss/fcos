import test from 'node:test';
import assert from 'node:assert/strict';
import pg from 'pg';
import {readFile} from 'node:fs/promises';
import {digest} from '../scripts/lib/rapid-release/contract.mjs';
import {readDisputeHandoffCatalog,runDisputeHandoffMigration,disputeHandoffMigration} from '../scripts/lib/rapid-release/dispute-handoff-migration-adapter.mjs';
const baseline = {
  "dependencies": true,
  "senderAvailable": true,
  "tables": [],
  "functions": [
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
  ],
  "currency": null,
  "currencyConstraints": [],
  "eventConstraint": "(event_type = ANY (ARRAY['draft_saved'::text, 'submitted'::text, 'approved'::text, 'rejected'::text, 'revision_requested'::text, 'action_executed'::text, 'accounting_updated'::text, 'document_uploaded'::text, 'closed'::text, 'salesforce_writeback'::text, 'supplier_hold_created'::text, 'supplier_hold_acknowledged'::text, 'supplier_payment_reconciled'::text, 'supplier_recovery_adjusted'::text, 'supplier_recovery_method_selected'::text, 'supplier_recovery_settled'::text, 'compensation_claim_linked'::text, 'external_closure_detected'::text, 'external_closure_accepted'::text]))",
  "eventTriggers": [],
  "purpose": null,
  "route": null,
  "sequence": null
};
const migrated = {
  "dependencies": true,
  "senderAvailable": true,
  "tables": [
    {
      "acl": [
        [
          "service_role",
          "INSERT",
          false
        ],
        [
          "service_role",
          "SELECT",
          false
        ],
        [
          "service_role",
          "UPDATE",
          false
        ]
      ],
      "rls": true,
      "kind": "r",
      "name": "dispute_handoff_buyer_credits",
      "columns": [
        [
          "credit_key",
          "text",
          true,
          "",
          null
        ],
        [
          "case_id",
          "uuid",
          true,
          "",
          null
        ],
        [
          "stem_id",
          "text",
          true,
          "",
          null
        ],
        [
          "action_id",
          "uuid",
          true,
          "",
          null
        ],
        [
          "approved_amount",
          "numeric(18,2)",
          true,
          "",
          null
        ],
        [
          "currency_iso_code",
          "text",
          true,
          "",
          null
        ],
        [
          "state",
          "text",
          true,
          "",
          "'pending'::text"
        ],
        [
          "charge_id",
          "text",
          false,
          "",
          null
        ],
        [
          "issued_invoice_id",
          "text",
          false,
          "",
          null
        ],
        [
          "snapshot",
          "jsonb",
          true,
          "",
          null
        ],
        [
          "error",
          "text",
          false,
          "",
          null
        ],
        [
          "created_at",
          "timestamp with time zone",
          true,
          "",
          "now()"
        ],
        [
          "updated_at",
          "timestamp with time zone",
          true,
          "",
          "now()"
        ]
      ],
      "indexes": [
        [
          "dispute_handoff_buyer_credits_case_idx",
          "CREATE INDEX dispute_handoff_buyer_credits_case_idx ON public.dispute_handoff_buyer_credits USING btree (case_id, action_id)",
          true,
          true
        ],
        [
          "dispute_handoff_buyer_credits_pkey",
          "CREATE UNIQUE INDEX dispute_handoff_buyer_credits_pkey ON public.dispute_handoff_buyer_credits USING btree (credit_key)",
          true,
          true
        ]
      ],
      "service": [
        true,
        true,
        true,
        false,
        false
      ],
      "forceRls": false,
      "policies": 0,
      "triggers": [
        [
          "protect_dispute_handoff_buyer_credits",
          "O",
          "CREATE TRIGGER protect_dispute_handoff_buyer_credits BEFORE UPDATE ON public.dispute_handoff_buyer_credits FOR EACH ROW EXECUTE FUNCTION protect_dispute_handoff_evidence()"
        ]
      ],
      "constraints": [
        "CHECK (((length(credit_key) >= 1) AND (length(credit_key) <= 200)))",
        "CHECK ((approved_amount > (0)::numeric))",
        "CHECK ((currency_iso_code ~ '^[A-Z]{3}$'::text))",
        "CHECK ((jsonb_typeof(snapshot) = 'object'::text))",
        "CHECK ((state = ANY (ARRAY['pending'::text, 'processing'::text, 'complete'::text, 'failed'::text, 'uncertain'::text, 'review_required'::text])))",
        "FOREIGN KEY (case_id) REFERENCES dispute_beta_cases(id) ON DELETE RESTRICT",
        "PRIMARY KEY (credit_key)"
      ],
      "unvalidated": 0,
      "browserDenied": true,
      "restrictedAcl": true,
      "columnAclEmpty": true
    },
    {
      "acl": [
        [
          "service_role",
          "INSERT",
          false
        ],
        [
          "service_role",
          "SELECT",
          false
        ],
        [
          "service_role",
          "UPDATE",
          false
        ]
      ],
      "rls": true,
      "kind": "r",
      "name": "dispute_handoff_outbox",
      "columns": [
        [
          "event_id",
          "uuid",
          true,
          "",
          null
        ],
        [
          "event_sequence",
          "bigint",
          true,
          "a",
          null
        ],
        [
          "case_id",
          "uuid",
          true,
          "",
          null
        ],
        [
          "stem_id",
          "text",
          true,
          "",
          null
        ],
        [
          "event_type",
          "text",
          true,
          "",
          null
        ],
        [
          "semantic_hash",
          "text",
          true,
          "",
          null
        ],
        [
          "snapshot",
          "jsonb",
          true,
          "",
          null
        ],
        [
          "status_state",
          "text",
          true,
          "",
          "'pending'::text"
        ],
        [
          "notice_state",
          "text",
          true,
          "",
          "'pending'::text"
        ],
        [
          "status_receipt",
          "jsonb",
          false,
          "",
          null
        ],
        [
          "status_error",
          "text",
          false,
          "",
          null
        ],
        [
          "notice_error",
          "text",
          false,
          "",
          null
        ],
        [
          "notice_receipt",
          "jsonb",
          false,
          "",
          null
        ],
        [
          "created_at",
          "timestamp with time zone",
          true,
          "",
          "now()"
        ],
        [
          "updated_at",
          "timestamp with time zone",
          true,
          "",
          "now()"
        ]
      ],
      "indexes": [
        [
          "dispute_handoff_outbox_case_idx",
          "CREATE INDEX dispute_handoff_outbox_case_idx ON public.dispute_handoff_outbox USING btree (case_id, event_sequence DESC)",
          true,
          true
        ],
        [
          "dispute_handoff_outbox_event_sequence_key",
          "CREATE UNIQUE INDEX dispute_handoff_outbox_event_sequence_key ON public.dispute_handoff_outbox USING btree (event_sequence)",
          true,
          true
        ],
        [
          "dispute_handoff_outbox_pending_idx",
          "CREATE INDEX dispute_handoff_outbox_pending_idx ON public.dispute_handoff_outbox USING btree (event_sequence) WHERE ((status_state = 'pending'::text) OR (notice_state = 'pending'::text))",
          true,
          true
        ],
        [
          "dispute_handoff_outbox_pkey",
          "CREATE UNIQUE INDEX dispute_handoff_outbox_pkey ON public.dispute_handoff_outbox USING btree (event_id)",
          true,
          true
        ]
      ],
      "service": [
        true,
        true,
        true,
        false,
        false
      ],
      "forceRls": false,
      "policies": 0,
      "triggers": [
        [
          "protect_dispute_handoff_outbox",
          "O",
          "CREATE TRIGGER protect_dispute_handoff_outbox BEFORE UPDATE ON public.dispute_handoff_outbox FOR EACH ROW EXECUTE FUNCTION protect_dispute_handoff_evidence()"
        ]
      ],
      "constraints": [
        "CHECK ((jsonb_typeof(snapshot) = 'object'::text))",
        "CHECK ((notice_state = ANY (ARRAY['pending'::text, 'processing'::text, 'complete'::text, 'failed'::text, 'uncertain'::text, 'not_required'::text])))",
        "CHECK ((semantic_hash ~ '^[a-f0-9]{64}$'::text))",
        "CHECK ((status_state = ANY (ARRAY['pending'::text, 'processing'::text, 'complete'::text, 'failed'::text, 'uncertain'::text, 'not_required'::text])))",
        "FOREIGN KEY (case_id) REFERENCES dispute_beta_cases(id) ON DELETE RESTRICT",
        "FOREIGN KEY (event_id) REFERENCES dispute_beta_events(id) ON DELETE RESTRICT",
        "PRIMARY KEY (event_id)",
        "UNIQUE (event_sequence)"
      ],
      "unvalidated": 0,
      "browserDenied": true,
      "restrictedAcl": true,
      "columnAclEmpty": true
    }
  ],
  "functions": [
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
  ],
  "currency": [
    "text",
    false,
    null
  ],
  "currencyConstraints": [
    "CHECK (((currency_iso_code IS NULL) OR (currency_iso_code ~ '^[A-Z]{3}$'::text)))"
  ],
  "eventConstraint": "(event_type = ANY (ARRAY['draft_saved'::text, 'submitted'::text, 'approved'::text, 'rejected'::text, 'revision_requested'::text, 'action_executed'::text, 'accounting_updated'::text, 'document_uploaded'::text, 'closed'::text, 'salesforce_writeback'::text, 'supplier_hold_created'::text, 'supplier_hold_acknowledged'::text, 'supplier_payment_reconciled'::text, 'supplier_recovery_adjusted'::text, 'supplier_recovery_method_selected'::text, 'supplier_recovery_settled'::text, 'compensation_claim_linked'::text, 'external_closure_detected'::text, 'external_closure_accepted'::text, 'buyer_amendment_requested'::text]))",
  "eventTriggers": [
    [
      "capture_dispute_handoff_event",
      "O",
      "CREATE CONSTRAINT TRIGGER capture_dispute_handoff_event AFTER INSERT ON public.dispute_beta_events DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION capture_dispute_handoff()"
    ]
  ],
  "purpose": [
    "dispute_updates",
    "Dispute updates and Finance handoff",
    "Internal saved dispute updates and approved buyer credit instructions.",
    "disputes",
    true,
    45
  ],
  "route": {
    "configured": true,
    "registered": true
  },
  "sequence": [
    "S",
    true,
    true,
    true,
    false,
    true
  ]
};
const mock = row => ({query:async sql=>sql.startsWith('select set_config')?{rows:[]}:{rows:[structuredClone(row)]}});
test('exact old RPC code qualifies only the untouched baseline',async()=>{
 assert.equal((await readDisputeHandoffCatalog(mock(baseline))).state,'baseline');
 const changed=structuredClone(baseline);changed.functions[0][4]='a'.repeat(64);
 await assert.rejects(readDisputeHandoffCatalog(mock(changed)),{code:'DISPUTE_HANDOFF_MIGRATION_CATALOG_DRIFT'});
});
test('postimage requires the exact verified sender assignment',async()=>{
 const a=await readDisputeHandoffCatalog(mock(migrated));assert.equal(a.state,'migrated');assert.equal(a.senderConfigured,true);
 const invalid=structuredClone(migrated);invalid.route.configured=false;
 await assert.rejects(readDisputeHandoffCatalog(mock(invalid)),{code:'DISPUTE_HANDOFF_MIGRATION_CATALOG_DRIFT'});
 const unavailable=structuredClone(baseline);unavailable.senderAvailable=false;
 await assert.rejects(readDisputeHandoffCatalog(mock(unavailable)),{code:'DISPUTE_HANDOFF_MIGRATION_APPROVED_SENDER_DRIFT'});
});
for(const [name,change] of [
 ['exposed browser table grants',x=>x.tables[0].browserDenied=false],
 ['column level browser grants',x=>x.tables[0].columnAclEmpty=false],
 ['extra service delete authority',x=>x.tables[0].service[3]=true],
 ['inherited service truncate authority',x=>x.tables[0].service[4]=true],
 ['public execution of internal approval',x=>x.functions[0][11].push(['PUBLIC','EXECUTE',false])],
 ['disabled evidence trigger',x=>x.tables[0].triggers[0][1]='D'],
 ['added permissive RLS policy',x=>x.tables[0].policies=1],
 ['weakened constraint',x=>x.tables[0].constraints.pop()],
 ['unexpected function overload',x=>x.functions.push(x.functions[0])],
 ['changed old draft implementation',x=>x.functions.find(f=>f[0]==='save_dispute_workflow_draft_before_handoff')[4]='b'.repeat(64)],
 ['grantable function privilege',x=>x.functions[0][11][0][2]=true],
 ['nondeferred event snapshot',x=>x.eventTriggers[0][2]=x.eventTriggers[0][2].replace('DEFERRABLE INITIALLY DEFERRED','NOT DEFERRABLE')],
 ['changed sender purpose',x=>x.purpose[3]='admin'],
])test('catalog refuses '+name,async()=>{
 const row=structuredClone(migrated);change(row);
 await assert.rejects(readDisputeHandoffCatalog(mock(row)),{code:'DISPUTE_HANDOFF_MIGRATION_CATALOG_DRIFT'});
});
test('different migration bytes fail before any database call',async()=>{
 let calls=0;
 await assert.rejects(runDisputeHandoffMigration({db:{query:()=>{calls++;}},migrationBytes:[Buffer.from('different')]}),
 {code:'DISPUTE_HANDOFF_MIGRATION_MIGRATION_BYTES_CHANGED'});assert.equal(calls,0);
});
test('registry pins only the reviewed database adapter',async()=>{
 const {adapters}=JSON.parse(await readFile(new URL('../config/rapid-release-adapters.json',import.meta.url),'utf8'));
 const selected=adapters.find(x=>x.id==='dispute-handoff-migration');
 assert.ok(selected);assert.equal(selected.database,true);assert.equal(selected.databaseWrite,true);assert.equal(selected.salesforce,false);
 assert.equal(digest(await readFile(new URL('../'+selected.path,import.meta.url))),selected.sourceDigest);
 assert.match(disputeHandoffMigration.digest,/^[a-f0-9]{64}$/);
});
const url=process.env.FCOS_DISPUTE_HANDOFF_ADAPTER_TEST_DATABASE_URL;
test('native disposable catalog rejects a changed trigger',{skip:!url},async()=>{
 const parsed=new URL(url);assert.equal(parsed.hostname,'127.0.0.1');assert.equal(parsed.pathname,'/dispute_handoff_test');
 const db=new pg.Client({connectionString:url});await db.connect();
 try{
  await db.query('begin');assert.equal((await readDisputeHandoffCatalog(db)).state,'migrated');
  await db.query('alter table public.dispute_beta_events disable trigger capture_dispute_handoff_event');
  await assert.rejects(readDisputeHandoffCatalog(db),{code:'DISPUTE_HANDOFF_MIGRATION_CATALOG_DRIFT'});
  await db.query('rollback');
 }finally{await db.end();}
});
