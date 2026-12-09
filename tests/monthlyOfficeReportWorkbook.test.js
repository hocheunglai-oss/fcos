import test from 'node:test';
import assert from 'node:assert/strict';
import ExcelJS from 'exceljs';
import JSZip from 'jszip';
import { createMonthlyOfficeReportWorkbook } from '../api/_monthlyOfficeReportWorkbook.js';

const stem = (reference, date, country, koreaDesk, quantity, profit, dateBasis = 'Actual') => ({ reference, date, dateBasis, country, koreaDesk, quantity, profit, port: 'PORT', revenue: 123.456, billedSupplier: 4, unbilledSupplier: 5, commission: 6 });

test('monthly report allocates, rounds and preserves source precision with native collapsed outlines', async () => {
  const buffer = await createMonthlyOfficeReportWorkbook({ year: 2026, asOfDate: '2026-02-01', rows: [
    stem('A', '2026-01-31', 'China', true, 0.1, 0.1),
    stem('B', '2026-01-31', 'China', true, 0.2, 0.2),
    stem('C', '2026-01-31', 'China', false, 10.7, 10.7),
    stem('D', '2026-01-31', 'korea', false, 2.25, 2.5),
    stem('E', '2026-02-01', 'China', true, 1.000000001, -1.001, 'Expected'),
    stem('F', '2027-01-01', 'KOREA', true, 999, 999),
  ] });
  const book = new ExcelJS.Workbook();
  await book.xlsx.load(buffer);
  assert.deepEqual(book.worksheets.map(s => s.name), ['Monthly Report', 'FCOS STEMs', 'Method']);
  const sheet = book.getWorksheet('Monthly Report');
  assert.equal(sheet.getCell('C5').value, 10); // geographic 11, less transfer 1
  assert.equal(sheet.getCell('D5').value, 10);
  assert.equal(sheet.getCell('C17').value, 3.25);
  assert.equal(sheet.getCell('D17').value, 3.5);
  assert.equal(sheet.getCell('C19').value, 1);
  assert.equal(sheet.getCell('D19').value, 1);
  assert.equal(sheet.getCell('C22').value, 2);
  assert.equal(sheet.getCell('D22').value, -1); // -1.001 normalized to -1.00, away from zero
  assert.equal(sheet.getCell('E8').value, 0);
  assert.equal(sheet.getCell('A5').fill.fgColor, undefined); // past nonzero has no fill
  assert.equal(sheet.getCell('A6').fill.fgColor.argb, 'FFFCE4D6');
  assert.equal(sheet.getCell('A7').fill.fgColor.argb, 'FFFCE4D6');
  assert.equal(sheet.getCell('A19').fill.fgColor.argb, 'FFFFF2CC');
  assert.equal(sheet.getCell('A25').fill.fgColor.argb, 'FFF2F2F2');
  assert.equal(sheet.getCell('A17').border.top.style, 'thin');
  assert.equal(sheet.getCell('C19').numFmt, '#,##0;(#,##0);0');
  assert.equal(sheet.getCell('G20').value, 1);
  assert.equal(book.getWorksheet('FCOS STEMs').getCell('H6').value, 0.2);
  assert.equal(book.getWorksheet('FCOS STEMs').rowCount, 9);
  const zip = await JSZip.loadAsync(buffer);
  const xml = await zip.file('xl/worksheets/sheet1.xml').async('string');
  assert.match(xml, /<outlinePr[^>]*summaryBelow="0"/);
  assert.match(xml, /<row r="17"[^>]*collapsed="1"/);
  assert.match(xml, /<row r="18"[^>]*hidden="1"[^>]*outlineLevel="1"/);
  assert.match(xml, /<row r="19"[^>]*hidden="1"[^>]*outlineLevel="1"/);
});

test('month-end boundary, zero quantities, and invalid dates', async () => {
  const b = new ExcelJS.Workbook();
  await b.xlsx.load(await createMonthlyOfficeReportWorkbook({ year: 2026, asOfDate: '2026-01-31', rows: [] }));
  assert.equal(b.getWorksheet('Monthly Report').getCell('A5').fill.fgColor.argb, 'FFFCE4D6');
  assert.equal(b.getWorksheet('Monthly Report').getCell('E5').value, 0);
  const c = new ExcelJS.Workbook();
  await c.xlsx.load(await createMonthlyOfficeReportWorkbook({ year: 2026, asOfDate: '2026-02-01', rows: [] }));
  assert.equal(c.getWorksheet('Monthly Report').getCell('A5').fill.fgColor.argb, 'FFF2F2F2');
  await assert.rejects(createMonthlyOfficeReportWorkbook({ year: 2026, asOfDate: '2026-02-30', rows: [] }));
});
