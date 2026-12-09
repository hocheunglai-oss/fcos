import test from 'node:test';
import assert from 'node:assert/strict';
import { read } from "xlsx";
import { strFromU8, unzipSync } from "fflate";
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
  const book = read(buffer, { type: "buffer", cellStyles: true, cellNF: true });
  assert.deepEqual(book.SheetNames, ['Monthly Report', 'FCOS STEMs', 'Method']);
  const sheet = book.Sheets["Monthly Report"];
  assert.equal(sheet['C5'].v, 10); // geographic 11, less transfer 1
  assert.equal(sheet['D5'].v, 10);
  assert.equal(sheet['C17'].v, 3.25);
  assert.equal(sheet['D17'].v, 3.5);
  assert.equal(sheet['C19'].v, 1);
  assert.equal(sheet['D19'].v, 1);
  assert.equal(sheet['C22'].v, 2);
  assert.equal(sheet['D22'].v, -1); // -1.001 normalized to -1.00, away from zero
  assert.equal(sheet['E8'].v, 0);
  assert.equal(sheet.A5.s.fgColor, undefined); // past nonzero has no fill
  assert.equal(sheet['A6'].s.fgColor.rgb, 'FCE4D6');
  assert.equal(sheet['A7'].s.fgColor.rgb, 'FCE4D6');
  assert.equal(sheet['A19'].s.fgColor.rgb, 'FFF2CC');
  assert.equal(sheet['A25'].s.fgColor.rgb, 'F2F2F2');
  assert.equal(sheet.C19.z, '#,##0;(#,##0);0');
  assert.equal(sheet['G20'].v, 1);
  assert.equal(book.Sheets["FCOS STEMs"].H6.v, 0.2);
  assert.equal(book.Sheets["FCOS STEMs"]["!ref"], "A1:M9");
  const zip = unzipSync(buffer);
  const xml = strFromU8(zip["xl/worksheets/sheet1.xml"]);
  assert.match(strFromU8(zip["xl/styles.xml"]), /<top style="thin"/);
  assert.match(xml, /<outlinePr[^>]*summaryBelow="0"/);
  assert.match(xml, /<row r="17"[^>]*collapsed="1"/);
  assert.match(xml, /<row r="18"[^>]*hidden="1"[^>]*outlineLevel="1"/);
  assert.match(xml, /<row r="19"[^>]*hidden="1"[^>]*outlineLevel="1"/);
});

test('month-end boundary, zero quantities, and invalid dates', async () => {
  const make = async (date) => read(await createMonthlyOfficeReportWorkbook({ year: 2026, asOfDate: date, rows: [] }), { type: "buffer", cellStyles: true }).Sheets["Monthly Report"];
  const finalDay = await make("2026-01-31");
  assert.equal(finalDay.A5.s.fgColor.rgb, "FCE4D6");
  assert.equal(finalDay.E5.v, 0);
  const nextDay = await make("2026-02-01");
  assert.equal(nextDay.A5.s.fgColor, undefined);
  assert.equal(nextDay.A19.s.fgColor.rgb, "F2F2F2");
  await assert.rejects(createMonthlyOfficeReportWorkbook({ year: 2026, asOfDate: '2026-02-30', rows: [] }));
});
