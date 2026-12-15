import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { externalActionGates, isExternalActionEnabled, requireExternalActionGate, summarizeExternalActionGates } from '../api/_externalActionGates.js';
import { sfRequest } from '../api/_salesforce.js';

test('established FCOS integrations stay live while new actions remain UAT gated', () => {
  const gates = externalActionGates({});
  assert.deepEqual(Object.values(gates).map((gate) => gate.enabled), [true, true, true, false, false, false, false, false, false, false, false]);
  assert.equal(isExternalActionEnabled('salesforce_write', { FCOS_DISABLE_SALESFORCE_WRITE: 'TRUE' }), false);
  assert.equal(isExternalActionEnabled('salesforce_write', { FCOS_DISABLE_SALESFORCE_WRITE: 'yes' }), true);
  assert.equal(isExternalActionEnabled('outlook_calendar', {}), false);
  assert.equal(isExternalActionEnabled('outlook_calendar', { FCOS_ENABLE_OUTLOOK_CALENDAR: 'true' }), true);
  assert.equal(isExternalActionEnabled('growth_coaching_email', {}), false);
  assert.equal(isExternalActionEnabled('growth_coaching_email', { FCOS_ENABLE_GROWTH_COACHING_EMAIL: 'true' }), true);
  assert.equal(isExternalActionEnabled('bank_execution', { FCOS_ENABLE_BANK_EXECUTION: 'TRUE' }), true);
  assert.equal(isExternalActionEnabled('xero_contact_sync', {}), false);
  assert.equal(isExternalActionEnabled('xero_contact_sync', { FCOS_ENABLE_XERO_CONTACT_SYNC: 'true' }), true);
  assert.equal(gates.xero_contact_sync.expectedState, 'live');
  assert.equal(gates.xero_financial_sync.expectedState, 'uat_gated');
  assert.equal(isExternalActionEnabled('xero_financial_sync', {}), false);
  assert.equal(isExternalActionEnabled('xero_financial_sync', { FCOS_ENABLE_XERO_FINANCIAL_SYNC: 'true' }), true);
  assert.equal(isExternalActionEnabled('xero_trading_fx_writes', { FCOS_ENABLE_XERO_FINANCIAL_SYNC: 'true' }), false);
});

test('System Health does not report self-hosted interface fonts as an external connection', async () => {
  const source = await readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8');
  assert.doesNotMatch(source, /googleFontsHealthRow|fonts\.googleapis\.com|Loads Inter and DM Sans/);
});

test('System Health treats the hosted Xero suspension as expected and still warns about enabled transport', () => {
  const flags = {
    FCOS_ENABLE_XERO_CONTACT_SYNC: 'true',
    FCOS_ENABLE_XERO_FINANCIAL_SYNC: 'true',
    FCOS_ENABLE_XERO_TRADING_FX_WRITES: 'true',
  };
  for (const host of [{ VERCEL_ENV: 'production' }, { VERCEL_TARGET_ENV: 'preview', FCOS_ENABLE_READ_ONLY_CI: 'true' }, { VERCEL: '1' }]) {
    const xero = Object.fromEntries(Object.entries(externalActionGates({ ...flags, ...host })).filter(([key]) => key.startsWith('xero_')));
    assert.equal(Object.keys(xero).length, 3);
    const summary = summarizeExternalActionGates(xero);
    assert.deepEqual(summary.unexpected, []);
    for (const gate of Object.values(xero)) {
      assert.equal(gate.enabled, false);
      assert.equal(gate.expectedState, 'operator_suspended');
      assert.equal(summary.details[gate.label], 'Suspended by operator');
    }
    xero.xero_contact_sync.enabled = true;
    const invalid = summarizeExternalActionGates(xero);
    assert.deepEqual(invalid.unexpected.map(gate => gate.key), ['xero_contact_sync']);
    assert.equal(invalid.details[xero.xero_contact_sync.label], 'Enabled despite operator suspension');
  }
  const local = externalActionGates({ FCOS_ENABLE_XERO_CONTACT_SYNC: 'true' });
  assert.equal(summarizeExternalActionGates(local).details[local.xero_contact_sync.label], 'Enabled (existing live function)');
  assert.deepEqual(summarizeExternalActionGates(local).unexpected, []);
});

test('emergency-disabled legacy integrations return a stable conflict without exposing their environment variable', () => {
  assert.throws(
    () => requireExternalActionGate('google_drive', { FCOS_DISABLE_GOOGLE_DRIVE: 'true' }),
    (error) => error.status === 409
      && error.code === 'EXTERNAL_ACTION_GATE_DISABLED'
      && error.gate === 'google_drive'
      && !error.message.includes('FCOS_DISABLE_'),
  );
});

test('an emergency Salesforce pause rejects mutations before authentication or network access', async () => {
  const previous = process.env.FCOS_DISABLE_SALESFORCE_WRITE;
  process.env.FCOS_DISABLE_SALESFORCE_WRITE = 'true';
  try {
    await assert.rejects(
      sfRequest('/sobjects/stem__c/001000000000000', { method: 'PATCH', body: { Name: 'blocked' } }),
      (error) => error.status === 409 && error.gate === 'salesforce_write',
    );
  } finally {
    if (previous == null) delete process.env.FCOS_DISABLE_SALESFORCE_WRITE;
    else process.env.FCOS_DISABLE_SALESFORCE_WRITE = previous;
  }
});

test('retained live paths include emergency controls at their server boundary', async () => {
  const source = await readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8');
  const graphSource = await readFile(new URL('../api/_microsoftGraphMail.js', import.meta.url), 'utf8');
  const operationalSource = await readFile(new URL('../api/_operationalMail.js', import.meta.url), 'utf8');
  assert.match(source, /async function googleDriveMarketAccessToken\(signal\) \{\s*requireExternalActionGate\('google_drive'\)/);
  assert.doesNotMatch(source, /async function googleDriveAccessToken\(\)/);
  assert.match(source, /from '\.\.\/_operationalMail\.js'/);
  assert.match(operationalSource, /sendGraphPurposeMail/);
  assert.doesNotMatch(operationalSource, /smtp/i);
  assert.match(graphSource, /export async function createMicrosoftGraphMailTransport[\s\S]*requireExternalActionGate\('email_delivery'/);
  assert.match(source, /async function outstandingBuyerInvoicesEmailCron[\s\S]*isExternalActionEnabled\('email_delivery'\)/);
  assert.match(source, /async function disputeWorkflowUploadDocument[\s\S]*requireExternalActionGate\('salesforce_write'\)/);
});

test('FCOS keeps its dedicated Supabase extension and scheduled email cadence', async () => {
  const source = await readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8');
  const vercel = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  assert.match(source, /serverSupabaseConfig\(\)/);
  assert.match(source, /createClient\(config\.url, config\.key/);
  assert.deepEqual(vercel.crons, [
    { path: '/api/functions/termsReviewCron', schedule: '*/5 * * * *' },
    { path: '/api/functions/releaseListSyncCron', schedule: '*/10 * * * *' },
    { path: '/api/functions/missingNomBReminderCron', schedule: '*/5 * * * *' },
    { path: '/api/functions/missingNomBWeeklyCron', schedule: '*/5 3-5 * * 1' },
    { path: '/api/functions/outstandingBuyerInvoicesEmailCron', schedule: '0 0 * * 1-5' },
    { path: '/api/functions/outstandingBuyerInvoicesEmailCron', schedule: '0 6 * * 1-5' },
    { path: '/api/functions/paymentCollectionsReconcileCron', schedule: '30 23 * * 0-4' },
    { path: '/api/functions/portalEntitlementSyncCron', schedule: '30 18 * * *' },
    { path: '/api/functions/collaborationDailyCron', schedule: '0 1 * * *' },
    { path: '/api/functions/growthCoachingDailyCron', schedule: '30 0 * * 1-5' },
    { path: '/api/functions/hedgeDeskMaintenanceCron', schedule: '30 0 * * *' },
    { path: '/api/functions/marketReportDriveSyncCron', schedule: '0 * * * *' },
    { path: '/api/functions/masterContractReconcileCron', schedule: '15 * * * *' },
    { path: '/api/functions/emailRouterMaintenanceCron', schedule: '*/5 * * * *' },
  ]);
});
