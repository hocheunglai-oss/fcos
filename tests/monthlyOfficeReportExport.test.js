import test from 'node:test';
import assert from 'node:assert/strict';
import { downloadMonthlyOfficeReport, monthlyOfficeReportSource } from '../api/_monthlyOfficeReportExport.js';
import { registeredHandlerBehavior } from '../api/_handlerPolicyRegistry.js';
import { read } from 'xlsx';

const fieldNames = [
  'Id', 'Name', 'KeyStem__c', 'Delivery_Date__c', 'Expected_Delivery_Date__c',
  'Delivery_Date_Or_Expected__c', 'Port__c', 'Port_Country__c', 'Korea_Desk_Member__c',
  'Sell_Currency__c', 'Total_Invoice_Amount__c', 'Total_Invoiced_Amount_From_Suppliers__c', 'Invoice_Status__c',
];
const describe = (names = fieldNames) => ({ fields: names.map((name) => ({ name })) });
const restricted = "Account__r.Group_Name__c != 'Restricted Group'";

function dependencies(overrides = {}) {
  return {
    now: new Date('2026-12-31T16:00:00Z'),
    describeStems: async () => describe(),
    currencyInfo: async () => ({ singleCurrency: true, corporateCurrency: 'USD' }),
    scopedCondition: async () => restricted,
    query: async () => ({ records: [], totalSize: 0 }),
    ...overrides,
  };
}

test('the export date turns over at Hong Kong midnight and limits the annual read to authorised active STEMs', async () => {
  const stems = [{ Id: 'a00000000000001AAA' }];
  let soql;
  const source = await monthlyOfficeReportSource({ year: 2027 }, dependencies({
    query: async (sql) => {
      soql = sql;
      return { records: stems, totalSize: stems.length };
    },
  }));
  assert.deepEqual(source, { year: 2027, asOfDate: '2027-01-01', stems });
  assert.match(soql, /Delivery_Date__c >= 2027-01-01 AND Delivery_Date__c <= 2027-12-31/);
  assert.match(soql, /Delivery_Date__c = null AND Expected_Delivery_Date__c >= 2027-01-01/);
  assert.ok(soql.includes(`(${restricted})`));
  assert.match(soql, /Invoice_Status__c != 'Cancelled'/);
  assert.doesNotMatch(soql, /QLIK/i);
  await assert.rejects(monthlyOfficeReportSource({ year: 2027 }, dependencies({
    now: new Date('2026-12-31T15:59:59Z'),
  })), { status: 400, code: 'MONTHLY_OFFICE_REPORT_YEAR_INVALID' });
});

test('missing schema or currency verification prevents report reads', async () => {
  const query = async () => assert.fail('A missing prerequisite must stop the source query');
  await assert.rejects(monthlyOfficeReportSource({ year: 2026, filters: {} }, dependencies({ query })), { status: 400 });
  await assert.rejects(monthlyOfficeReportSource({ year: 2026 }, dependencies({
    currencyInfo: async () => ({ singleCurrency: false, corporateCurrency: 'USD' }), query,
  })), { code: 'MONTHLY_OFFICE_REPORT_CURRENCY_UNVERIFIED' });
  await assert.rejects(monthlyOfficeReportSource({ year: 2026 }, dependencies({
    describeStems: async () => describe(fieldNames.filter((field) => field !== 'Korea_Desk_Member__c')), query,
  })), { code: 'MONTHLY_OFFICE_REPORT_STEM_SCHEMA' });
});

test('handler is registered as an uncached read', () => {
  const behavior = registeredHandlerBehavior('dashboardMonthlyOfficeReportExport');
  assert.equal(behavior.cache, 'none');
  assert.equal(behavior.mutation, false);
  assert.equal(behavior.externalAction, false);
});

test('the download handler sends XLSX headers and writes no file for partial Salesforce reads', async () => {
  const headers = new Map();
  const reply = { setHeader: (key, value) => headers.set(key, value), end: (bytes) => { reply.bytes = bytes; } };
  const deps = {
    ...dependencies(),
    telemetryHeaders: () => ({ 'x-test-read': '1' }),
    querySalesforce: async (_soql, options) => {
      assert.equal(options.limit, Number.MAX_SAFE_INTEGER);
      return { records: [], totalSize: 0 };
    },
  };
  await downloadMonthlyOfficeReport({ year: 2025 }, reply, deps);
  assert.equal(reply.statusCode, 200);
  assert.equal(headers.get('cache-control'), 'no-store');
  assert.match(headers.get('content-disposition'), /FCOS_Monthly_Office_Report_2025\.xlsx/);
  assert.deepEqual(read(reply.bytes, { type: 'buffer' }).SheetNames, ['Monthly Report', 'FCOS STEMs', 'Method']);
  await assert.rejects(downloadMonthlyOfficeReport({ year: 2025 }, {
    setHeader: () => assert.fail('An incomplete query must not start a download'),
    end: () => assert.fail('An incomplete query must not send a workbook'),
  }, {
    ...deps, querySalesforce: async () => ({ records: [], totalSize: 1 }),
  }), { code: 'MONTHLY_OFFICE_REPORT_INCOMPLETE' });
});
