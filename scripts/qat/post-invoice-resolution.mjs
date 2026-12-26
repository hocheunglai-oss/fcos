import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { runInNewContext } from 'node:vm';
import { digest, sourceSnapshot } from '../lib/rapid-release/contract.mjs';
import { postInvoiceGmReasonMigration, readPostInvoiceGmReasonCatalog } from '../lib/rapid-release/post-invoice-gm-reason-adapter.mjs';
import { POST_INVOICE_GM_REASON_RELEASE } from '../lib/rapid-release/trade-fx-runtime-profile.mjs';

const candidate = resolve(process.argv[2]);
const { files, ...source } = sourceSnapshot(candidate);
assert.deepEqual(source, POST_INVOICE_GM_REASON_RELEASE.candidate);
const requireCandidate = createRequire(join(candidate, 'package.json'));
const { PGlite } = requireCandidate('@electric-sql/pglite');
const { chromium } = requireCandidate('@playwright/test');
const { isFinalBuyerInvoice } = await import(join(candidate, 'api/_buyerInvoiceApproval.js'));
const origin = 'http://127.0.0.1:5179';
const stem = 'a0H2x0000000001AAA';
const gm = { id: '10000000-0000-4000-8000-000000000001', email: 'gm@example.test', user_type: 'general_manager' };
const trader = { id: '10000000-0000-4000-8000-000000000002', email: 'trader@example.test', user_type: 'trader' };
const fingerprint = 'synthetic-buyer-fingerprint';
const db = new PGlite();

async function fixture() {
  await db.exec(`
    create role anon;
    create role authenticated;
    create role service_role;
    create table public.user_profiles(id uuid primary key, email text, active boolean, user_type text);
    create table public.collaboration_roles(user_id uuid, role text, active boolean);
  `);
  for (const file of [
    '20260807163729_ship_agent_final_charges.sql',
    '20260818145155_variable_charges_two_stage_cutover.sql',
    '20260904160812_variable_charge_resolution_optional_reference.sql',
  ]) {
    const sql = await readFile(join(candidate, 'supabase/migrations', file), 'utf8');
    await db.exec(sql.replace('create extension if not exists pgcrypto;', ''));
  }
  assert.equal((await readPostInvoiceGmReasonCatalog(db)).state, 'baseline');
  const migration = await readFile(join(candidate, postInvoiceGmReasonMigration.path));
  assert.equal(digest(migration), postInvoiceGmReasonMigration.digest);
  await db.exec(migration.toString('utf8'));
  assert.equal((await readPostInvoiceGmReasonCatalog(db)).state, 'migrated');
  await db.query(`insert into public.user_profiles values ($1,$2,true,$3),($4,$5,true,$6)`,
    [gm.id, gm.email, gm.user_type, trader.id, trader.email, trader.user_type]);
  await db.query("insert into public.collaboration_roles values ($1,'general_manager',true)", [gm.id]);
  await db.query(`insert into public.variable_charge_cases(stem_id,stem_name,workflow_status,invoice_state,assigned_buyer_user_id,source_fingerprint)
    values ($1,'NEW GLOBAL test fixture','post_invoice_change','invoiced',$2,$3)`, [stem, trader.id, fingerprint]);
}

async function resolutionService() {
  const service = await readFile(join(candidate, 'api/_variableCharges.js'), 'utf8');
  const extract = (name, next) => {
    const start = service.indexOf(name);
    const end = service.indexOf(next, start);
    assert.ok(start >= 0 && end > start, name);
    return service.slice(start, end).trim().replace(/^export /u, '');
  };
  const declarations = [
    ['function operationIdentity(', '\nasync function reserveOperation('],
    ['function effectiveAssignee(', '\nasync function activeGeneralManager('],
    ['function currentCaseRow(', '\nfunction numeric('],
    ['function expectedRevision(', '\nfunction findExtra('],
    ['export async function resolveVariableChargePostInvoiceChange(', '\nfunction syncPayload('],
  ].map(([name, next]) => extract(name, next));
  return runInNewContext(declarations.join('\n') + '\nresolveVariableChargePostInvoiceChange;', {
    VIEW_ONLY_USER_TYPES: new Set(['finance', 'administrator', 'general_manager']),
    text: (value, limit) => String(value ?? '').trim().slice(0, limit),
    httpError: (message, status, code) => Object.assign(new Error(message), { status, code }),
    activeGeneralManager: async (_client, id) => {
      const { rows } = await db.query(`select 1 from public.collaboration_roles r
        join public.user_profiles u on u.id = r.user_id
        where r.user_id = $1 and r.role = 'general_manager' and r.active and u.active
          and u.user_type = 'general_manager'`, [id]);
      return { isGeneralManager: rows.length === 1 };
    },
    pairedWorkflowEnabled: () => true,
    liveCaseForStem: async id => {
      assert.equal(id, stem);
      return { buyerFingerprint: fingerprint, invoices: [{ Id: 'synthetic-final-invoice', Proforma__c: false, Deprecated__c: false }] };
    },
    storedCases: async (_client, ids) => (await db.query('select * from public.variable_charge_cases where stem_id = any($1::text[])', [ids])).rows,
    finalInvoice: isFinalBuyerInvoice,
    sha256: value => createHash('sha256').update(JSON.stringify(value)).digest('hex'),
  });
}

let server;
let browser;
try {
  await fixture();
  const resolveCase = await resolutionService();
  let rpcCalls = 0;
  const client = {
    async rpc(name, payload) {
      assert.equal(name, 'resolve_variable_charge_post_invoice_change');
      assert.equal(Object.hasOwn(payload, 'p_override_reason'), false);
      rpcCalls++;
      const { rows: [{ outcome }] } = await db.query(`select public.resolve_variable_charge_post_invoice_change(
        $1,$2,$3,$4,$5,$6,$7,$8,$9
      ) as outcome`, [
        payload.p_stem_id, payload.p_resolution, payload.p_reference, payload.p_note,
        payload.p_expected_revision, payload.p_operation_id, payload.p_request_fingerprint, payload.p_actor_user_id, payload.p_actor_email,
      ]);
      return { data: outcome };
    },
  };
  const revision = 1;
  const request = { stemId: stem, resolution: 'no_adjustment', note: null, expectedRevision: revision,
    expectedFingerprint: fingerprint, operationId: '10000000-0000-4000-8000-000000000111' };
  await assert.rejects(resolveCase({ ...request, expectedRevision: 0 }, { client, profile: gm }), { code: 'CASE_REVISION_CONFLICT' });
  await assert.rejects(resolveCase(request, { client, profile: { ...trader, id: '10000000-0000-4000-8000-000000000003' } }),
    { code: 'ASSIGNED_TRADER_REQUIRED' });
  assert.equal(rpcCalls, 0);

  server = spawn(process.execPath, [join(candidate, 'node_modules/vite/bin/vite.js'), '--host', '127.0.0.1', '--port', '5179', '--strictPort'],
    { cwd: candidate, env: { PATH: process.env.PATH, NODE_ENV: 'test' }, stdio: 'inherit' });
  for (let attempt = 0; attempt < 30; attempt++) {
    if (await fetch(origin).then(response => response.ok).catch(() => false)) break;
    assert.equal(server.exitCode, null);
    assert.ok(attempt < 29, 'Isolated UI did not start');
    await new Promise(done => setTimeout(done, 250));
  }
  browser = await chromium.launch({ headless: true });
  const page = await browser.newPage({ serviceWorkers: 'block' });
  await page.route('**/*', async route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    if (url.pathname === '/e2e/fixtures/variable-charge-review.jsx') {
      const original = await route.fetch();
      const script = await original.text();
      const before = 'return { data: { error: "Synthetic resolution captured; no external write performed." } };';
      const marker = 'appClient.functions.invoke = async';
      assert.equal(script.split(before).length, 2);
      assert.equal(script.split(marker).length, 2);
      const after = `const response = await fetch('/__qat_resolution', { method: 'POST', headers: {'Content-Type':'application/json'}, body: JSON.stringify(body) });
        if (!response.ok) throw Error('Isolated save failed');
        caseRow.status = 'completed';
        return { data: await response.json() };`;
      return route.fulfill({ response: original, body: script.replace(before, after)
        .replace(marker, `Object.assign(caseRow, ${JSON.stringify({ revision, fingerprint })});\n${marker}`) });
    }
    if (url.pathname === '/__qat_resolution') {
      const payload = route.request().postDataJSON();
      assert.equal(route.request().method(), 'POST');
      assert.deepEqual([payload.stemId, payload.resolution, payload.note], [stem, 'no_adjustment', null]);
      assert.equal(Object.hasOwn(payload, 'reason') || Object.hasOwn(payload, 'gmOverrideReason'), false);
      const outcome = await resolveCase(payload, { client, profile: gm });
      assert.equal(outcome.event.actor_user_id, gm.id);
      return route.fulfill({ json: { resolved: true } });
    }
    assert.equal(route.request().method(), 'GET');
    return route.continue();
  });
  await page.goto(origin + '/e2e/fixtures/variable-charge-review.html?scenario=post-invoice-gm');
  const note = page.getByRole('textbox', { name: 'Resolution Note (Optional)', exact: true });
  await note.waitFor();
  assert.equal(await note.inputValue(), '');
  assert.equal(await page.getByRole('textbox', { name: /General Manager override reason/ }).count(), 0);
  await page.getByRole('button', { name: 'Save Resolution', exact: true }).click();
  await note.waitFor({ state: 'hidden' });

  const { rows: [stored] } = await db.query(`select workflow_status,post_invoice_resolution,post_invoice_note,revision
    from public.variable_charge_cases where stem_id = $1`, [stem]);
  assert.deepEqual(stored, { workflow_status: 'completed', post_invoice_resolution: 'no_adjustment', post_invoice_note: null, revision: 2 });
  const { rows: events } = await db.query("select actor_user_id,metadata from public.variable_charge_events where event_type = 'post_invoice_resolved'");
  assert.equal(events.length, 1);
  assert.equal(events[0].actor_user_id, gm.id);
  assert.equal(events[0].metadata.reasonProvided, false);
  assert.equal(rpcCalls, 1);
  const observed = await page.evaluate(() => window.variableChargeFixture);
  assert.deepEqual([observed.requests, observed.gmReviews, observed.statutorySaves], [[], [], []]);
  const receipt = JSON.stringify({ candidate: source.sha, sourceDigest: source.sourceDigest, lockDigest: source.lockDigest,
    controller: execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim(), node: process.version,
    migrationDigest: postInvoiceGmReasonMigration.digest, fixture: 'synthetic-post-invoice', resolved: true, revision: stored.revision,
    resolutionNote: null, gmAuditVerified: true, deniedPaths: 2, saveCount: rpcCalls, chargeWrites: 0 });
  if (process.argv[3]) await writeFile(process.argv[3], receipt + '\n', { flag: 'wx', mode: 0o600 });
  console.log(receipt);
} finally {
  await browser?.close();
  server?.kill();
  await db.close();
}
