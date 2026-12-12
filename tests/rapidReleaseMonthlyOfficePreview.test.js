import test from 'node:test';
import assert from 'node:assert/strict';
import { zipSync, strToU8 } from 'fflate';
import { stagedBrowserRequestAllowed, verifyMonthlyOfficeWorkbook } from '../scripts/lib/rapid-release/smoke.mjs';
import { MONTHLY_OFFICE_REPORTER_RELEASE, TRADE_FX_DEDICATED_REPORTER_PROFILE } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const manifest = { ...MONTHLY_OFFICE_REPORTER_RELEASE, runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE };
const origin = 'https://candidate.example';
const req = (body, method = 'POST', suffix = '', type = 'fetch') => ({ url: () => `${origin}/api/functions/dashboardMonthlyOfficeReportExport${suffix}`, method: () => method, resourceType: () => type, postData: () => JSON.stringify(body) });
const allowed = (request, overrides = {}) => stagedBrowserRequestAllowed(request, { origin, normal: true, monthlyOfficeYear: 2026, manifest, ...overrides });

test('export gate is restricted to exact reviewed continuation, role and request', () => {
  assert.equal(allowed(req({ year: 2026 })), true);
  for (const [request, override] of [[req({ year: 2025 }), {}], [req({ year: 2026, other: true }), {}], [req({ year: 2026 }, 'GET'), {}], [req({ year: 2026 }, 'POST', '?x=1'), {}], [req({ year: 2026 }, 'POST', '', 'document'), {}], [req({ year: 2026 }), { normal: false }], [req({ year: 2026 }), { manifest: { ...manifest, candidate: { ...manifest.candidate, sha: 'a'.repeat(40) } } }], [req({ year: 2026 }), { manifest: undefined }]]) assert.equal(allowed(request, override), false);
});

function workbook({ brokenFill = false, brokenOutline = false } = {}) {
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const cell = (col, row, text, style) => `<c r="${col}${row}" s="${style}"><v>${text}</v></c>`;
  let rows = '<row r="3"><c r="A3"><v>Peach marks months still open on 2026-02-01 in Hong Kong.</v></c></row>';
  for (let i = 0; i < 12; i++) { const n = 5 + i; rows += `<row r="${n}">${cell('A', n, 'HK', i === 0 || brokenFill && i === 1 ? 0 : 1)}${cell('B', n, months[i], 0)}</row>`; }
  for (let i = 0; i < 12; i++) { const n = 17 + i * 3; rows += `<row r="${n}" collapsed="1">${cell('A', n, 'KOREA', i === 0 ? 0 : 1)}${cell('B', n, months[i], 0)}</row><row r="${n+1}" hidden="1" outlineLevel="1">${cell('A', n+1, 'Delivery in Korea', 0)}</row><row r="${n+2}" ${brokenOutline && i === 0 ? '' : 'hidden="1" outlineLevel="1"'}>${cell('A', n+2, 'Delivery outside Korea', 0)}</row>`; }
  return zipSync(Object.fromEntries(Object.entries({ 'xl/workbook.xml': '<sheets><sheet name="Monthly Report"/><sheet name="FCOS STEMs"/><sheet name="Method"/></sheets>', 'xl/worksheets/sheet1.xml': `<worksheet><outlinePr summaryBelow="0"/>${rows}</worksheet>`, 'xl/styles.xml': '<fills><fill><patternFill/></fill><fill><fgColor rgb="FFFCE4D6"/></fill></fills><cellXfs><xf fillId="0"/><xf fillId="1"/></cellXfs>' }).map(([key, value]) => [key, strToU8(value)])));
}
test('workbook proves both office rows, HKT cutoff and every outline', () => {
  assert.deepEqual(verifyMonthlyOfficeWorkbook(workbook(), 2026, ['2026-02-01']), { tabsVerified: true, monthlyRowsVerified: true, hongKongCutoffVerified: true, outlinesVerified: true });
  assert.throws(() => verifyMonthlyOfficeWorkbook(workbook({ brokenFill: true }), 2026, ['2026-02-01']), { code: 'SMOKE_MONTHLY_OFFICE_WORKBOOK_HK_CUTOFF_INVALID' });
  assert.throws(() => verifyMonthlyOfficeWorkbook(workbook({ brokenOutline: true }), 2026, ['2026-02-01']), { code: 'SMOKE_MONTHLY_OFFICE_WORKBOOK_KOREA_OUTLINE_INVALID' });
  assert.throws(() => verifyMonthlyOfficeWorkbook(workbook(), 2026, ['2026-01-31']), { code: 'SMOKE_MONTHLY_OFFICE_WORKBOOK_DATE_INVALID' });
});
