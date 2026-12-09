import ExcelJS from 'exceljs';
import JSZip from 'jszip';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const scale = 1_000_000_000n;
const colors = { header: 'FFDFE7EF', peach: 'FFFCE4D6', yellow: 'FFFFF2CC', grey: 'FFF2F2F2', white: 'FFFFFFFF' };
const decimal = value => {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) throw new Error('Report contains a non-finite number');
  // Parse the fixed-point representation directly, without an unsafe large integer
  // multiplication; retain nine decimal places before aggregation.
  if (Math.abs(n) >= 1e21) throw new Error('Report number exceeds supported precision');
  const [whole, fraction] = Math.abs(n).toFixed(9).split('.');
  const result = BigInt(whole) * scale + BigInt(fraction);
  return n < 0 ? -result : result;
};
const asNumber = value => Number(value) / Number(scale);
const away = (value, unit) => value < 0n ? -((-value + unit - 1n) / unit) : (value + unit - 1n) / unit;
const nearest = (value, unit) => value < 0n ? -((-value + unit / 2n) / unit) : (value + unit / 2n) / unit;
const validDate = value => {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
};
const totals = () => ({ quantity: 0n, profit: 0n, expected: 0 });
const add = (target, row) => {
  target.quantity += decimal(row.quantity);
  target.profit += decimal(row.profit);
  if (row.dateBasis === 'Expected') target.expected++;
};
const transfer = sum => ({ quantity: away(sum.quantity, scale), profit: away(nearest(sum.profit, scale / 100n), 100n) });
const metric = sum => [asNumber(sum.quantity), asNumber(sum.profit)];
const rate = (quantity, profit) => quantity === 0 ? 0 : profit / quantity;

function applyTable(sheet, lastColumn) {
  sheet.views = [{ state: 'frozen', ySplit: 4, showGridLines: false }];
  sheet.eachRow(row => {
    row.height = 16;
    row.eachCell(cell => {
      cell.font = { name: 'Arial', size: 10 };
      cell.alignment = { vertical: 'middle' };
      cell.border = { bottom: { style: 'hair', color: { argb: 'FFD9D9D9' } } };
    });
  });
  const title = sheet.getCell('A1');
  title.font = { name: 'Arial', size: 14, bold: true };
  for (let c = 1; c <= lastColumn; c++) {
    const cell = sheet.getRow(4).getCell(c);
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: colors.header } };
    cell.font = { name: 'Arial', size: 10, bold: true };
    cell.alignment = { vertical: 'middle', wrapText: true };
  }
  sheet.getRow(4).height = 30;
}
function fill(row, color, columns) {
  for (let c = 1; c <= columns; c++) row.getCell(c).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: color } };
}

/** Build a snapshot report. Dates must be Hong Kong calendar dates, not UTC timestamps. */
export async function createMonthlyOfficeReportWorkbook({ year, asOfDate, rows }) {
  if (!Number.isInteger(year) || year < 1900 || year > 9998 || !validDate(asOfDate) || !Array.isArray(rows)) throw new Error('Invalid monthly report arguments');
  const groups = Array.from({ length: 12 }, () => ({ geographicHK: totals(), domestic: totals(), outside: totals(), ports: new Set() }));
  const included = [];
  for (const source of rows) {
    if (!validDate(source.date) || !['Actual', 'Expected'].includes(source.dateBasis)) throw new Error('Invalid STEM reporting date or date basis');
    if (Number(source.date.slice(0, 4)) !== year) continue;
    const row = { ...source };
    for (const field of ['quantity', 'revenue', 'billedSupplier', 'unbilledSupplier', 'commission', 'profit']) {
      row[field] = Number(row[field] ?? 0);
      if (!Number.isFinite(row[field])) throw new Error(`Invalid ${field}`);
    }
    const domestic = String(row.country ?? '').trim().toUpperCase() === 'KOREA';
    const outside = !domestic && row.koreaDesk === true;
    const group = groups[Number(row.date.slice(5, 7)) - 1];
    if (domestic) add(group.domestic, row);
    else {
      add(group.geographicHK, row);
      if (outside) {
        add(group.outside, row);
        if (row.port) group.ports.add(row.port === row.country ? row.port : `${row.port}, ${row.country}`);
      }
    }
    included.push({ ...row, allocation: domestic ? 'Korea in Korea' : outside ? 'Korea outside Korea' : 'HK', office: domestic || outside ? 'KOREA' : 'HK' });
  }
  const book = new ExcelJS.Workbook();
  book.creator = 'FCOS';
  book.calcProperties.fullCalcOnLoad = true;
  const report = book.addWorksheet('Monthly Report', { properties: { outlineLevelRow: 1, outlineProperties: { summaryBelow: false } } });
  report.columns = [{ width: 23 }, { width: 12 }, { width: 20 }, { width: 20 }, { width: 24 }, { width: 48 }, { width: 16 }];
  report.addRow([`${year} monthly office report`]);
  report.addRow(['Expand a Korea month using + to see deliveries in and outside Korea.']);
  report.addRow([`Peach marks months still open on ${asOfDate} in Hong Kong. Months with expected STEMs include provisional figures.`]);
  report.addRow(['Office', 'Month', 'Quantity (MT)', 'Profit (USD)', 'Profit per MT (USD)', 'Delivery ports outside Korea', 'Expected STEMs']);
  const monthOpen = index => `${index === 11 ? year + 1 : year}-${String(index === 11 ? 1 : index + 2).padStart(2, '0')}-01` > asOfDate;
  const summaryRow = (office, index, quantity, profit, expected) => {
    const row = report.addRow([office, months[index], quantity, profit, rate(quantity, profit), null, expected]);
    if (monthOpen(index)) fill(row, colors.peach, 7);
    else if (quantity === 0 && profit === 0) fill(row, colors.grey, 7);
  };
  for (let i = 0; i < 12; i++) {
    const g = groups[i], t = transfer(g.outside), [q, p] = metric(g.geographicHK);
    summaryRow('HK', i, q - Number(t.quantity), p - Number(t.profit), g.geographicHK.expected - g.outside.expected);
  }
  for (let i = 0; i < 12; i++) {
    const g = groups[i], t = transfer(g.outside), [q, p] = metric(g.domestic);
    summaryRow('KOREA', i, q + Number(t.quantity), p + Number(t.profit), g.domestic.expected + g.outside.expected);
    const inside = report.addRow(['Delivery in Korea', null, q, p, rate(q, p), null, g.domestic.expected]);
    const outsideQ = Number(t.quantity), outsideP = Number(t.profit);
    const outside = report.addRow(['Delivery outside Korea', null, outsideQ, outsideP, rate(outsideQ, outsideP), [...g.ports].sort().join(' / '), g.outside.expected]);
    for (const detail of [inside, outside]) { detail.outlineLevel = 1; detail.hidden = true; }
    if (q === 0 && p === 0) fill(inside, colors.grey, 7);
    fill(outside, g.ports.size || outsideQ || outsideP ? colors.yellow : colors.grey, 7);
  }
  applyTable(report, 7);
  for (let r = 5; r <= report.rowCount; r++) {
    for (const c of [3, 4]) report.getCell(r, c).numFmt = '#,##0;(#,##0);0';
    report.getCell(r, 5).numFmt = '#,##0.00;(#,##0.00);0';
    const office = report.getCell(r, 1).value;
    if (office === 'HK' || office === 'KOREA') report.getRow(r).eachCell(cell => { cell.font = { name: 'Arial', size: 10, bold: true }; });
    if (office === 'KOREA') {
      for (let c = 1; c <= 7; c++) report.getCell(r, c).border = { top: { style: 'thin', color: { argb: 'FFB8B8B8' } } };
    }
  }
  const stems = book.addWorksheet('FCOS STEMs');
  stems.columns = [22, 17, 14, 12, 25, 22, 20, 18, 22, 22, 24, 20, 20].map(width => ({ width }));
  stems.addRow(['FCOS STEM source and calculation']);
  stems.addRow([`Hong Kong reporting date: ${asOfDate}. Source values retain their precision.`]);
  stems.addRow(['Expected delivery dates and their associated numbers are provisional.']);
  stems.addRow(['STEM', 'Delivery date', 'Date basis', 'Office', 'Allocation', 'Port', 'Country', 'Quantity (MT)', 'Buyer revenue (USD)', 'Supplier billed (USD)', 'Supplier unbilled (USD)', 'Commission (USD)', 'Profit (USD)']);
  included.sort((a, b) => a.date.localeCompare(b.date) || String(a.reference ?? '').localeCompare(String(b.reference ?? '')));
  for (const row of included) {
    const out = stems.addRow([row.reference, row.date, row.dateBasis, row.office, row.allocation, row.port, row.country, row.quantity, row.revenue, row.billedSupplier, row.unbilledSupplier, row.commission, row.profit]);
    if (row.allocation === 'Korea outside Korea') fill(out, colors.yellow, 13);
    for (let c = 8; c <= 13; c++) out.getCell(c).numFmt = '#,##0.#########;[Red](#,##0.#########);0';
  }
  applyTable(stems, 13);
  stems.autoFilter = { from: 'A4', to: 'M4' };
  const method = book.addWorksheet('Method');
  method.columns = [{ width: 25 }, { width: 115 }];
  method.addRow(['Sources and calculation basis']);
  method.addRow(['Snapshot', `${asOfDate} Hong Kong time`]);
  method.addRow(['']);
  method.addRow(['Topic', 'Method']);
  method.addRow(['Scope', 'Only STEMs visible to the exporting user are included.']);
  method.addRow(['Reporting month', 'Actual delivery date where available, otherwise expected delivery date. Expected-date numbers are provisional.']);
  method.addRow(['Quantity', 'Active product lines use BDN quantity where available and ordered quantity otherwise. FCOS converts to metric tons and uses the midpoint for expected quantity ranges.']);
  method.addRow(['Gross profit', 'Native USD buyer invoices and sales estimates less supplier bills, unbilled product and charge costs, and broker commissions. Finance costs and bank charges are excluded.']);
  method.addRow(['Office allocation', 'Deliveries in Korea and Korea Desk deliveries outside Korea are reported under Korea; all other deliveries are reported under HK.']);
  method.addRow(['Whole-unit transfer', 'For each month, sum outside-Korea Korea Desk quantities and profits; normalize profit to cents and ROUNDUP each monthly total away from zero to whole MT and USD. Subtract this same amount from geographic HK and add it to Korea.']);
  method.addRow(['Source precision', 'FCOS STEMs retains the supplied source quantities and amounts; summary transfer rounding does not change source details.']);
  method.addRow(['Calendar highlighting', 'Peach marks the current and future reporting months in Hong Kong. Yellow marks outside-Korea deliveries. Light grey marks zero rows.']);
  method.addRow(['Profit per MT', 'Monthly profit divided by quantity; shown as zero when quantity is zero.']);
  applyTable(method, 2);
  for (let r = 5; r <= method.rowCount; r++) { method.getCell(r, 2).alignment = { vertical: 'middle', wrapText: true }; method.getRow(r).height = 30; }
  // ExcelJS exposes collapsed as a read-only property and attaches it to detail rows.
  // OOXML places the expand control on the summary row when summaryBelow is false.
  const zip = await JSZip.loadAsync(await book.xlsx.writeBuffer());
  let xml = await zip.file('xl/worksheets/sheet1.xml').async('string');
  for (let i = 0; i < 12; i++) {
    const rowNumber = 17 + i * 3;
    xml = xml.replace(new RegExp('<row r="' + rowNumber + '"([^>]*)>'), (_, attrs) => `<row r="${rowNumber}"${attrs.replace(/ collapsed="1"/g, '')} collapsed="1">`);
    for (const detail of [rowNumber + 1, rowNumber + 2]) {
      xml = xml.replace(new RegExp('<row r="' + detail + '"([^>]*)>'), (_, attrs) => `<row r="${detail}"${attrs.replace(/ collapsed="1"/g, '')}>`);
    }
  }
  zip.file('xl/worksheets/sheet1.xml', xml);
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
}
