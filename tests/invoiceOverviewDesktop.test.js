import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const bundle = new URL('../force-app/main/default/lwc/fcbInvoiceOverview/', import.meta.url);
const client = readFileSync(new URL('fcbInvoiceOverview.js', bundle), 'utf8')
  .replace(/^import .+;$/gm, '')
  .replace(/@track\s+/g, '')
  .replace('export default class', 'class');
const template = readFileSync(new URL('fcbInvoiceOverview.html', bundle), 'utf8');

function overview(getQueuePage = async () => JSON.stringify({ rows: [], recentFrom: '2026-12-01', nextId: null })) {
  return runInNewContext(client + '\nnew FcbInvoiceOverview();', { LightningElement: class {}, FORM_FACTOR: 'Large', getQueuePage });
}

const row = (id, fields = {}) => ({ id, name: 'STEM ' + id, suppliers: [], ...fields });
const ids = result => Array.from(result, entry => entry.id);

test('urgency uses the recorded STEM due date and falls back to expected delivery without using estimates', () => {
  const page = overview();
  page.rows = [
    row('A', { expected: '2026-12-16', recordedDue: '2026-12-21', due: '2026-12-21' }),
    row('B', { expected: '2026-12-17', due: '2026-12-30', estimated: true }),
    row('C'),
    row('D', { expected: '2026-12-17', due: '2026-12-15', estimated: true }),
  ];
  assert.deepEqual(ids(page.visibleRows), ['B', 'D', 'A', 'C']);
  assert.equal(page.visibleRows[0].whyDate, 'Expected delivery 17/12/2026');
  assert.equal(page.visibleRows[2].whyDate, 'Due 21/12/2026');
  assert.equal(page.visibleRows[0].dueText, 'Est. due 30/12/2026');

  page.handleDesktopSort({ currentTarget: { dataset: { id: 'why' } } });
  assert.deepEqual(ids(page.visibleRows), ['A', 'B', 'D', 'C']);
  assert.equal(page.headers.find(header => header.id === 'why').sort, 'descending');
  page.reset();
  assert.deepEqual(ids(page.visibleRows), ['B', 'D', 'A', 'C']);
});

test('actual delivery wins both cutoffs and both boundary dates are inclusive', () => {
  const page = overview();
  page.rows = [
    row('old-actual', { actual: '2025-12-31', expected: '2026-12-14', recordedDue: '2026-12-31' }),
    row('old-expected', { expected: '2025-12-31' }),
    row('floor', { actual: '2026-01-01', expected: '2025-12-31' }),
    row('before-recent', { actual: '2026-11-30', expected: '2026-12-19' }),
    row('recent-actual', { actual: '2026-12-01', expected: '2026-11-25' }),
    row('recent-expected', { expected: '2026-12-01' }),
    row('future', { expected: '2026-12-20' }),
    row('undated', { cancelled: true, buyerAction: 'Issue buyer invoice' }),
  ];
  const kept = new Set(['floor', 'before-recent', 'recent-actual', 'recent-expected', 'future', 'undated']);
  assert.deepEqual(new Set(ids(page.filtered)), kept);
  page.recentFrom = '2026-12-01';
  page.handleRecent({ target: { checked: true } });
  assert.deepEqual(ids(page.filtered), ['recent-actual', 'recent-expected', 'future']);
  page.handleRecent({ target: { checked: false } });
  assert.deepEqual(new Set(ids(page.filtered)), kept);
});

test('one keyword search spans dates, parties, descriptions and products before calculating tab counts', () => {
  const page = overview();
  page.rows = [
    row('A', { vessel: 'North Wind', expected: '2026-12-21', products: ['VLSFO'],
      buyer: 'Example Trading', supplierAction: 'Awaiting supplier invoice',
      suppliers: [{ name: 'Example Marine', pending: ['Extra Inspection'] }] }),
    row('B', { vessel: 'North Wind', expected: '2026-12-21', products: ['VLSFO'], buyerAction: 'Issue buyer invoice' }),
  ];
  page.search = 'nOrTh inspection VLSFO 21/12/2026';
  assert.deepEqual(ids(page.visibleRows), ['A']);
  assert.deepEqual(Array.from(page.tabs, x => [x.id, x.count]), [['all', 1], ['buyer', 0], ['bdn', 0], ['supplier', 1]]);
  page.search = '  2026-12-21  marine ';
  assert.deepEqual(ids(page.visibleRows), ['A']);
  page.handleTab({ currentTarget: { dataset: { id: 'buyer' } } });
  assert.equal(page.empty, true);
});

test('desktop headers expose the selected direction and signed ages sort numerically with blanks last', () => {
  const page = overview();
  page.rows = [row('A', { age: 0 }), row('B', { age: -10 }), row('C', { age: -2 }), row('D')];
  for (const header of page.headers) {
    assert.match(header.id, /^(urgency|name|delivery|buyer|bdn|why)$/);
    assert.equal(template.includes('aria-sort={header.sort}'), true);
    page.handleDesktopSort({ currentTarget: { dataset: { id: header.id } } });
    assert.equal(page.headers.filter(x => x.sort).length, 1);
  }
  page.handleDesktopSort({ currentTarget: { dataset: { id: 'urgency' } } });
  assert.deepEqual(ids(page.visibleRows), ['B', 'C', 'A', 'D']);
  page.handleDesktopSort({ currentTarget: { dataset: { id: 'urgency' } } });
  assert.deepEqual(ids(page.visibleRows), ['A', 'C', 'B', 'D']);
  const desktop = template.split('<template lwc:else>')[1];
  assert.doesNotMatch(desktop, /\{row\.(vessel|port)\}|name="(?:account|actual|expected)"/);
});

test('a refresh across Hong Kong midnight retains the prior complete view', async () => {
  const pages = [
    { rows: [row('new')], recentFrom: '2026-12-01', nextId: 'next' },
    { rows: [row('other')], recentFrom: '2026-12-02', nextId: null },
  ];
  const page = overview(async () => JSON.stringify(pages.shift()));
  page.rows = [row('original')];
  page.recentFrom = '2026-11-30';
  await page.load();
  assert.match(page.error, /cutoff changed/i);
  assert.deepEqual(ids(page.rows), ['original']);
  assert.equal(page.recentFrom, '2026-11-30');
});
