import { buildDashboardDateScopeWhere } from './_dashboardDateScope.js';
import { hongKongDateOnly } from '../src/lib/exceptionReviewSchedule.js';

const STEM_FIELDS = [
  'Id', 'Name', 'KeyStem__c', 'Delivery_Date__c', 'Expected_Delivery_Date__c',
  'Delivery_Date_Or_Expected__c', 'Port_Country__c', 'Korea_Desk_Member__c',
  'Sell_Currency__c', 'Total_Invoice_Amount__c', 'Total_Invoiced_Amount_From_Suppliers__c',
];

function reportError(message, code, status) {
  return Object.assign(new Error(message), { code, status, expose: true });
}

export async function monthlyOfficeReportSource(body, {
  now = new Date(), describeStems, currencyInfo, scopedCondition, query,
}) {
  const asOfDate = hongKongDateOnly(now);
  const year = body?.year;
  if (!Number.isInteger(year) || year < 2000 || year > Number(asOfDate.slice(0, 4)) || Object.keys(body).length !== 1) {
    throw reportError('Select a valid reporting year.', 'MONTHLY_OFFICE_REPORT_YEAR_INVALID', 400);
  }

  const [description, currency] = await Promise.all([describeStems(), currencyInfo()]);
  if (currency?.singleCurrency !== true || currency.corporateCurrency !== 'USD') {
    throw reportError('FCOS could not verify that the source amounts are in USD.', 'MONTHLY_OFFICE_REPORT_CURRENCY_UNVERIFIED', 503);
  }
  const available = new Set((description?.fields || []).map((field) => field.name));
  if (![...STEM_FIELDS, 'Port__c', 'Invoice_Status__c'].every((field) => available.has(field))) {
    throw reportError('One or more STEM reporting fields are unavailable in Salesforce.', 'MONTHLY_OFFICE_REPORT_STEM_SCHEMA', 503);
  }
  const dateWhere = buildDashboardDateScopeWhere([{ startDate: `${year}-01-01`, endDate: `${year}-12-31` }], [...available]);
  const accessWhere = await scopedCondition(available);
  const where = [
    dateWhere, accessWhere, "Invoice_Status__c = null OR Invoice_Status__c != 'Cancelled'",
  ].filter(Boolean).map((condition) => `(${condition})`).join(' AND ');
  const result = await query(`SELECT ${[...STEM_FIELDS, 'Port__r.Name', 'Port__r.Country__c'].join(', ')} FROM STEM__c WHERE ${where} ORDER BY Id`);
  return { year, asOfDate, stems: result.records };
}

export async function downloadMonthlyOfficeReport(body, res, {
  querySalesforce, telemetryHeaders, describeStems, currencyInfo, scopedCondition,
}) {
  const queryAll = async (soql) => {
    const result = await querySalesforce(soql, { clean: true, limit: Number.MAX_SAFE_INTEGER });
    if (!Array.isArray(result.records) || result.records.length !== result.totalSize) {
      throw reportError('Salesforce returned an incomplete report selection.', 'MONTHLY_OFFICE_REPORT_INCOMPLETE', 503);
    }
    return { ...result, done: true };
  };
  const source = await monthlyOfficeReportSource(body, { describeStems, currencyInfo, scopedCondition, query: queryAll });
  const [{ loadMonthlyOfficeReport }, { createMonthlyOfficeReportWorkbook }] = await Promise.all([
    import('./_monthlyOfficeReport.js'), import('./_monthlyOfficeReportWorkbook.js'),
  ]);
  const report = await loadMonthlyOfficeReport({ ...source, queryAll });
  const bytes = await createMonthlyOfficeReportWorkbook(report);
  res.statusCode = 200;
  res.setHeader('cache-control', 'no-store');
  res.setHeader('content-type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  res.setHeader('content-disposition', `attachment; filename="FCOS_Monthly_Office_Report_${source.year}.xlsx"`);
  for (const [name, value] of Object.entries(telemetryHeaders())) res.setHeader(name, value);
  res.end(bytes);
}
