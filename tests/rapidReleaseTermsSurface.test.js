import test from 'node:test';
import assert from 'node:assert/strict';
import { verifyModuleDesktop } from '../scripts/lib/rapid-release/smoke.mjs';

function fixture(agreements, { status = 200, displayed = agreements, loading = false } = {}) {
  const locator = (kind = '') => ({
    first() { return this; }, nth(i) { return locator(`button:${i}`); },
    locator(selector) { if (kind.startsWith('button:')) return locator(kind + ':' + selector); return selector === '..' ? locator('panel') : locator('buttons'); },
    getByText(text) { return locator(text); },
    async waitFor() { if (kind === 'No agreements found.' && displayed.length) throw Error('not empty'); },
    async count() { if (kind === 'buttons') return displayed.length; if (kind === 'Loading agreements…') return Number(loading); return 0; },
    async innerText() { if (kind.startsWith('button:')) { const a = displayed[Number(kind.split(':')[1])]; return kind.endsWith(':strong') ? a.title : a.customer; } return ''; },
  });
  return { goto: async () => {}, url: () => 'https://candidate.test/terms-management',
    waitForResponse: async predicate => { const response = { url: () => 'https://candidate.test/api/functions/termsReviewList', request: () => ({ method: () => 'POST' }), status: () => status, finished: async () => null, json: async () => ({ manager: true, userId: 'u', users: [{ id: 'u' }], agreements, references: [] }) }; assert.ok(predicate(response)); return response; },
    getByRole: () => locator(), getByLabel: () => locator(), getByText: text => locator(text), locator: () => locator() };
}
const run = page => verifyModuleDesktop({ page, origin: 'https://candidate.test', module: 'terms_management' });
test('terms desktop accepts empty and populated lists', async () => {
  await run(fixture([]));
  await run(fixture([{ title: 'Agreement', customer: 'Customer' }]));
});
test('terms desktop rejects read failure, mismatch and loading', async () => {
  await assert.rejects(run(fixture([], { status: 500 })), /SMOKE_MODULE_READ_FAILED/);
  await assert.rejects(run(fixture([{ title: 'A', customer: 'B' }], { displayed: [{ title: 'Wrong', customer: 'B' }] })), /SMOKE_MODULE_DESKTOP_CONTENT_MISSING/);
  await assert.rejects(run(fixture([], { loading: true })), /SMOKE_MODULE_DESKTOP_CONTENT_MISSING/);
});
