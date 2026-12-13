import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { variableChargeInternals } from '../api/_variableCharges.js';

// Run the list response and its filter against the same synthetic, already authorized cases.
const source = readFileSync(new URL('../api/_variableCharges.js', import.meta.url), 'utf8');
const start = source.indexOf('function viewCounts(');
const end = source.indexOf('async function liveCaseForStem(', start);
assert.ok(start >= 0 && end > start);
const list = vm.runInNewContext([
  source.match(/^const SIMPLE_QUEUE_NAMES = .*;$/m)[0],
  source.slice(start, end).replace('export async function', 'async function'),
  'listVariableCharges',
].join('\n'), {
  text: value => String(value ?? '').trim(),
  loadLiveCases: async ({ client }) => client.rows,
  serializeCases: async (_client, cases) => ({ cases, gm: {} }),
});

const views = ['my_tasks', 'waiting', 'ready_for_invoice', 'completed'];

test('every badge matches its filtered list even when a closed invoice has a pending review', async () => {
  const closed = { status: 'completed', pairedWorkflowEnabled: true, supplierRequirements: [{
    supplierId: 'fixture', sides: { cost: { status: 'pending', permissions: { canConfirm: true } },
      buyerCharge: { status: 'pending', permissions: {} } },
  }] };
  const rows = [
    { ...closed, ...variableChargeInternals.plainLanguageWorkflow(closed) },
    { status: 'completed', simplifiedQueue: 'completed' },
    { status: 'ready_for_invoice', simplifiedQueue: 'my_tasks' },
    { status: 'ready_for_invoice', simplifiedQueue: 'ready_for_invoice' },
    { status: 'needs_action', simplifiedQueue: 'waiting' },
    { status: 'awaiting_delivery', simplifiedQueue: 'waiting' },
    { status: 'post_invoice_changes', simplifiedQueue: 'my_tasks' },
  ];
  assert.equal(rows[0].simplifiedQueue, 'my_tasks');
  const context = { client: { rows } };
  const { counts } = await list({ view: 'all_cases' }, context);
  for (const view of Object.keys(counts)) {
    const reply = await list({ view }, context);
    assert.equal(counts[view], reply.cases.length, view);
    assert.deepEqual(reply.counts, counts);
  }
  assert.equal(views.reduce((total, view) => total + counts[view], 0), rows.length);
  assert.equal(counts.all_cases, rows.length);
  assert.equal(counts.my_tasks, 3);
  assert.equal(counts.waiting, 2);
  assert.equal(counts.completed, 1);
  assert.equal(counts.ready_for_invoice, 1);
  assert.equal(rows[0].status, 'completed');
});

test('empty queues keep all counts zero', async () => {
  const { counts, cases } = await list({}, { client: { rows: [] } });
  assert.equal(cases.length, 0);
  for (const view of [...views, 'all_cases']) assert.equal(counts[view], 0);
});
