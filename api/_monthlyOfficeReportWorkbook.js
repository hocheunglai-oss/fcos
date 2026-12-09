import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate';
import { utils, write } from 'xlsx';

const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const scale = 1_000_000_000n;
const fills = ['FFDFE7EF', 'FFFCE4D6', 'FFFFF2CC', 'FFF2F2F2'];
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

// The existing XLSX encoder handles value types, escaping, and package relationships.
// Add the report's styles and native outline metadata to the encoded worksheets.
function formatSheets(bytes, layouts) {
  const zip = unzipSync(bytes);
  const styles = [
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>',
  ];
  const styleIds = new Map();
  function style({ font = 0, fill = 0, top = false, format = 0, wrap = false }) {
    if (!font && !fill && !top && !format && !wrap) return 0;
    const key = [font, fill, top, format, wrap].join(',');
    if (!styleIds.has(key)) {
      styleIds.set(key, styles.length);
      styles.push(`<xf numFmtId="${format}" fontId="${font}" fillId="${fill}" borderId="${top ? 1 : 0}" xfId="0" applyAlignment="1" applyNumberFormat="${format ? 1 : 0}"><alignment vertical="center"${wrap ? ' wrapText="1"' : ''}/></xf>`);
    }
    return styleIds.get(key);
  }
  layouts.forEach((layout, index) => {
    const path = `xl/worksheets/sheet${index + 1}.xml`;
    let sheet = strFromU8(zip[path]);
    if (index === 0) {
      sheet = sheet.replace(/<sheetPr(?:\s[^>]*)?\/>|<sheetPr(?:\s[^>]*)?>[\s\S]*?<\/sheetPr>/, '');
      sheet = sheet.replace(/(<worksheet[^>]*>)/, '$1<sheetPr><outlinePr summaryBelow="0" showOutlineSymbols="1"/></sheetPr>');
      const format = '<sheetFormatPr defaultRowHeight="16" outlineLevelRow="1"/>';
      sheet = /<sheetFormatPr\b/.test(sheet)
        ? sheet.replace(/<sheetFormatPr\b[^>]*\/>/, format)
        : sheet.replace(/<(cols|sheetData)\b/, `${format}<$1`);
    }
    sheet = sheet.replace(/<sheetViews\b[^>]*>[\s\S]*?<\/sheetViews>/,
      '<sheetViews><sheetView showGridLines="0" showOutlineSymbols="1" workbookViewId="0"><pane ySplit="4" topLeftCell="A5" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft" activeCell="A5" sqref="A5"/></sheetView></sheetViews>');
    sheet = sheet.replace(/<row r="(\d+)"([^>]*)>/g, (_, number, attributes) => {
      const row = Number(number);
      const options = layout[row - 1] || {};
      const height = row === 4 ? 25 : options.height;
      return `<row r="${row}"${attributes}${height ? ` ht="${height}" customHeight="1"` : ''}${options.outline ? ' hidden="1" outlineLevel="1"' : ''}${options.collapsed ? ' collapsed="1"' : ''}>`;
    });
    sheet = sheet.replace(/<c r="([A-Z]+)(\d+)"([^>]*)>/g, (original, column, number, attributes) => {
      const row = Number(number);
      const options = layout[row - 1] || {};
      const format = options.numbers?.[column] || 0;
      const id = style({
        font: row === 1 ? 2 : row === 4 || options.bold ? 1 : 0,
        fill: row === 4 ? 2 : options.fill,
        top: options.collapsed,
        format,
        wrap: row === 4 || (options.wrap && column === 'B'),
      });
      return id ? `<c r="${column}${row}"${attributes.replace(/ s="\d+"/, '')} s="${id}">` : original;
    });
    zip[path] = strToU8(sheet);
  });
  const font = (size, bold = false) => `<font>${bold ? '<b/>' : ''}<sz val="${size}"/><name val="Arial"/><family val="2"/></font>`;
  zip['xl/styles.xml'] = strToU8(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">
<numFmts count="3"><numFmt numFmtId="164" formatCode="#,##0;(#,##0);0"/><numFmt numFmtId="165" formatCode="#,##0.00;(#,##0.00);0"/><numFmt numFmtId="166" formatCode="#,##0.#########;(#,##0.#########);0"/></numFmts>
<fonts count="3">${font(10)}${font(10, true)}${font(14, true)}</fonts>
<fills count="6"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>${fills.map(color => `<fill><patternFill patternType="solid"><fgColor rgb="${color}"/><bgColor indexed="64"/></patternFill></fill>`).join('')}</fills>
<borders count="2"><border><left/><right/><top/><bottom/><diagonal/></border><border><left/><right/><top style="thin"><color rgb="FFB8B8B8"/></top><bottom/><diagonal/></border></borders>
<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>
<cellXfs count="${styles.length}">${styles.join('')}</cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>
</styleSheet>`);
  return Buffer.from(zipSync(zip, { level: 6 }));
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
  const book = utils.book_new();
  const report = [
    [`${year} monthly office report`],
    ['Expand a Korea month using + to see deliveries in and outside Korea.'],
    [`Peach marks months still open on ${asOfDate} in Hong Kong. Months with expected STEMs include provisional figures.`],
    ['Office', 'Month', 'Quantity (MT)', 'Profit (USD)', 'Profit per MT (USD)', 'Delivery ports outside Korea', 'Expected STEMs'],
  ];
  const reportLayout = [{ height: 23 }, {}, {}, {}];
  const reportNumbers = { C: 164, D: 164, E: 165 };
  const monthOpen = index => `${index === 11 ? year + 1 : year}-${String(index === 11 ? 1 : index + 2).padStart(2, '0')}-01` > asOfDate;
  function reportRow(office, month, quantity, profit, ports, expected, options) {
    report.push([office, month, quantity, profit, rate(quantity, profit), ports, expected]);
    reportLayout.push({ numbers: reportNumbers, ...options });
  }
  for (let i = 0; i < 12; i++) {
    const group = groups[i];
    const move = transfer(group.outside);
    const [quantity, profit] = metric(group.geographicHK);
    reportRow('HK', months[i], quantity - Number(move.quantity), profit - Number(move.profit), '', group.geographicHK.expected - group.outside.expected,
      { bold: true, fill: monthOpen(i) ? 3 : undefined });
  }
  for (let i = 0; i < 12; i++) {
    const group = groups[i];
    const move = transfer(group.outside);
    const [quantity, profit] = metric(group.domestic);
    const movedQuantity = Number(move.quantity);
    const movedProfit = Number(move.profit);
    reportRow('KOREA', months[i], quantity + movedQuantity, profit + movedProfit, '', group.domestic.expected + group.outside.expected,
      { bold: true, collapsed: true, fill: monthOpen(i) ? 3 : undefined });
    reportRow('Delivery in Korea', '', quantity, profit, '', group.domestic.expected,
      { outline: true, fill: quantity || profit ? undefined : 5 });
    reportRow('Delivery outside Korea', '', movedQuantity, movedProfit, [...group.ports].sort().join(' / '), group.outside.expected,
      { outline: true, fill: group.ports.size || movedQuantity || movedProfit ? 4 : 5 });
  }
  const detail = [
    ['FCOS STEM source and calculation'],
    [`Hong Kong reporting date: ${asOfDate}. Source values retain their precision.`],
    ['Expected delivery dates and their associated numbers are provisional.'],
    ['STEM', 'Delivery date', 'Date basis', 'Office', 'Allocation', 'Port', 'Country', 'Quantity (MT)', 'Buyer revenue (USD)', 'Supplier billed (USD)', 'Supplier unbilled (USD)', 'Commission (USD)', 'Profit (USD)'],
  ];
  const detailLayout = [{ height: 23 }, {}, {}, {}];
  included.sort((left, right) => left.date.localeCompare(right.date) || String(left.reference).localeCompare(String(right.reference)));
  const sourceNumbers = { H: 166, I: 166, J: 166, K: 166, L: 166, M: 166 };
  for (const row of included) {
    detail.push([row.reference, row.date, row.dateBasis, row.office, row.allocation, row.port, row.country, row.quantity, row.revenue, row.billedSupplier, row.unbilledSupplier, row.commission, row.profit]);
    detailLayout.push({ numbers: sourceNumbers, fill: row.allocation === 'Korea outside Korea' ? 4 : undefined });
  }
  const method = [
    ['Sources and calculation basis'],
    ['Snapshot', `${asOfDate} Hong Kong time`],
    [],
    ['Topic', 'Method'],
    ['Scope', 'Only STEMs visible to the exporting user are included.'],
    ['Reporting month', 'Actual delivery date where available, otherwise expected delivery date. Expected-date numbers are provisional.'],
    ['Quantity', 'Active product lines use BDN quantity where available and ordered quantity otherwise. FCOS converts to metric tons and uses the midpoint for expected quantity ranges.'],
    ['Gross profit', 'Native USD buyer invoices and sales estimates less supplier bills, unbilled product and charge costs, and broker commissions. Finance costs and bank charges are excluded.'],
    ['Office allocation', 'Deliveries in Korea and Korea Desk deliveries outside Korea are reported under Korea. All other deliveries are reported under HK.'],
    ['Whole-unit transfer', 'Sum each month’s outside-Korea Korea Desk quantities and profits. Normalize profit to cents and round the transfer away from zero to whole MT and USD. Deduct it from geographic HK and add it to Korea.'],
    ['Calendar highlighting', 'Peach marks the current and future reporting months in Hong Kong. Yellow marks outside-Korea deliveries. Light grey marks zero detail rows.'],
    ['Profit per MT', 'Monthly profit divided by quantity. When quantity is zero, the report shows zero.'],
  ];
  const methodLayout = method.map((_, index) => index >= 4 ? { wrap: true, height: 30 } : index === 0 ? { height: 23 } : {});
  function append(name, data, widths, filter) {
    const sheet = utils.aoa_to_sheet(data);
    sheet['!cols'] = widths.map((wch) => ({ wch }));
    if (filter) sheet['!autofilter'] = { ref: filter };
    utils.book_append_sheet(book, sheet, name);
  }
  append('Monthly Report', report, [23, 12, 20, 20, 24, 48, 16]);
  append('FCOS STEMs', detail, [22, 17, 14, 12, 25, 22, 20, 18, 22, 22, 24, 20, 20], `A4:M${detail.length}`);
  append('Method', method, [25, 115]);
  return formatSheets(write(book, { bookType: 'xlsx', type: 'buffer' }), [reportLayout, detailLayout, methodLayout]);
}
