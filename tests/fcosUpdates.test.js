import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import {
  buildFcosUpdateEmail,
  FCOS_UPDATE_SENDER_RECOVERY_MESSAGE,
  fcosUpdateMailConfig,
  fcosUpdateSenderFailureMessage,
  fcosUpdateSourceCandidates,
  inferFcosUpdateCategory,
} from '../api/_fcosUpdates.js';
import { APP_VERSION_HISTORY } from '../src/lib/appVersion.js';

test('FCOS update source import includes the five-day boundary and future releases', () => {
  const candidates = fcosUpdateSourceCandidates(APP_VERSION_HISTORY, '2026-07-27');
  assert.ok(candidates.length > 0);
  assert.ok(candidates.every((item) => item.source_release_date >= '2026-07-27'));
  assert.ok(candidates.some((item) => item.source_version === '2.0.51'));
  assert.ok(!candidates.some((item) => item.source_version === '2.0.41'));

  const keys = candidates.map((item) => `${item.source_version}:${item.source_change_index}`);
  assert.equal(new Set(keys).size, keys.length);
  assert.ok(candidates.every((item) => /^[a-f0-9]{64}$/.test(item.source_hash)));
});

test('FCOS update categories use conservative release wording defaults', () => {
  assert.equal(inferFcosUpdateCategory('Added a new shared queue.'), 'new_feature');
  assert.equal(inferFcosUpdateCategory('Corrected a major sending failure.'), 'major_bug_fix');
  assert.equal(inferFcosUpdateCategory('Updated the workflow ordering.'), 'improved_logic');
});

test('FCOS update email escapes editable copy and never includes recipient addresses', () => {
  const batch = {
    subject: 'FCOS updates',
    introduction: 'Hello <team>',
    closing: 'Regards & thanks',
    fcos_update_batch_items: [
      {
        sort_order: 0,
        category: 'major_bug_fix',
        email_title: 'Corrected <script>alert(1)</script>',
        email_body: 'No raw HTML & no address user@example.com.',
        fcos_update_items: {
          source_version: '2.0.51',
          source_release_date: '2026-07-31',
        },
      },
    ],
  };
  const email = buildFcosUpdateEmail(batch, 'https://fcos.example.com/');
  assert.equal(email.subject, 'FCOS updates');
  assert.match(email.html, /Hello &lt;team&gt;/);
  assert.match(email.html, /&lt;script&gt;alert\(1\)&lt;\/script&gt;/);
  assert.doesNotMatch(email.html, /<script>/);
  assert.match(email.html, /https:\/\/fcos\.example\.com\//);
  assert.match(email.text, /Major Bug Fix/);
});

test('FCOS Updates uses the shared Microsoft Graph application and no workflow sender', () => {
  const config = fcosUpdateMailConfig({
    FCOS_MICROSOFT_TENANT_ID: 'tenant-id',
    FCOS_MICROSOFT_CLIENT_ID: 'client-id',
  });

  assert.equal(config.deliveryMethod, 'microsoft_graph_oidc');
  assert.equal(config.graph.configured, true);
  assert.equal(config.senderAddress, null);
  assert.equal(Object.hasOwn(config, 'requiresSendAs'), false);
  assert.equal(config.configurationIssue, '');
  assert.equal(Object.hasOwn(config, 'from'), false);
});

test('FCOS Updates fails closed on partial Microsoft Graph application configuration', () => {
  const partial = fcosUpdateMailConfig({
    FCOS_MICROSOFT_TENANT_ID: 'tenant-id',
  });
  assert.match(partial.configurationIssue, /Complete the Microsoft Graph/);
});

test('FCOS Updates treats Microsoft Graph mailbox authorization as a sender-wide failure', () => {
  const authorizationError = Object.assign(new Error('Microsoft Graph mailbox authorization failed.'), {
    mailDeliveryGlobal: true,
  });
  assert.equal(
    fcosUpdateSenderFailureMessage(authorizationError),
    'Microsoft Graph mailbox authorization failed.',
  );
  assert.equal(fcosUpdateSenderFailureMessage(new Error('550 recipient rejected')), '');
  assert.doesNotMatch(FCOS_UPDATE_SENDER_RECOVERY_MESSAGE, /@/);
});

test('Settings manages Graph mailboxes and purpose assignments', async () => {
  const [settingsSource, handlerSource, methodologySource] = await Promise.all([
    readFile(new URL('../src/pages/Settings.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8'),
    readFile(new URL('../src/lib/pageMethodologies.js', import.meta.url), 'utf8'),
  ]);

  assert.match(settingsSource, /Microsoft Graph Email Senders/);
  assert.match(settingsSource, /Purpose assignments/);
  assert.match(settingsSource, /emailSenderStatus/);
  assert.doesNotMatch(settingsSource, /Every user sends through the same mailbox and sender identity/);
  assert.match(handlerSource, /emailSenderStatus: \['settings'\]/);
  assert.match(handlerSource, /configuredEmailSenderStatus\(context\.client/);
  assert.match(handlerSource, /microsoft-graph-email/);
  assert.match(handlerSource, /verifyGraphEmailApplication/);
  assert.match(handlerSource, /without sending email/);
  assert.match(methodologySource, /Every FCOS email purpose uses one approved Microsoft 365 mailbox/);
});

test('FCOS update migration creates service-only workflow and General Manager controls', async () => {
  const sql = await readFile(
    new URL('../supabase/migrations/20260731044413_admin_controlled_fcos_update_emails.sql', import.meta.url),
    'utf8',
  );
  for (const table of [
    'fcos_update_settings',
    'fcos_update_items',
    'fcos_update_batches',
    'fcos_update_batch_items',
    'fcos_update_deliveries',
  ]) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${table}`));
    assert.match(sql, new RegExp(`alter table public\\.${table} enable row level security`));
    assert.match(sql, new RegExp(`revoke all on table public\\.${table} from public, anon, authenticated`));
    assert.match(sql, new RegExp(`grant all on table public\\.${table} to service_role`));
  }
  assert.match(sql, /create table if not exists public\.fcos_update_events/);
  assert.match(sql, /alter table public\.fcos_update_events enable row level security/);
  assert.match(sql, /revoke all on table public\.fcos_update_events from public, anon, authenticated/);
  assert.match(sql, /revoke all on table public\.fcos_update_events from service_role/);
  assert.match(sql, /grant select, insert on table public\.fcos_update_events to service_role/);
  assert.match(sql, /role_row\.role = 'general_manager'/);
  assert.match(sql, /collaboration_roles_one_active_general_manager_idx/);
  assert.match(sql, /for update skip locked/i);
  assert.match(sql, /start_fcos_update_delivery/);
  assert.match(sql, /cancel_fcos_update_batch/);
  assert.match(sql, /finalize_fcos_update_delivery/);
  assert.match(sql, /default date '2026-07-27'/);
  assert.match(sql, /'Pending Approval'/);
  assert.match(sql, /'Partial Failure'/);
  assert.match(sql, /'Uncertain'/);
});

test('FCOS update workflow protects saved revisions and interrupted delivery', async () => {
  const [server, handlers, panel, recipientMigration, simplifiedMigration] = await Promise.all([
    readFile(new URL('../api/_fcosUpdates.js', import.meta.url), 'utf8'),
    readFile(new URL('../api/functions/[name].js', import.meta.url), 'utf8'),
    readFile(new URL('../src/components/admin/FcosUpdatesPanel.jsx', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20260731083127_fcos_update_saved_recipients.sql', import.meta.url), 'utf8'),
    readFile(new URL('../supabase/migrations/20260731132551_simplify_fcos_update_email_sending.sql', import.meta.url), 'utf8'),
  ]);

  assert.match(server, /function requireExpectedBatchRevision/);
  assert.match(server, /recoverInterruptedFcosUpdateDeliveries/);
  assert.match(server, /let \[senderResult, recoveredBatchCount, itemsResult, batchesResult, recipientsResult, settings, generalManager\] = await Promise\.all/);
  assert.match(server, /includePreparation[\s\S]*resolveGraphEmailSender/);
  assert.match(server, /includePreparation[\s\S]*recoverInterruptedFcosUpdateDeliveries/);
  assert.match(server, /includePreparation[\s\S]*from\('user_profiles'\)/);
  assert.match(server, /includePreparation \? isGeneralManager\(client, profile\) : Promise\.resolve\(false\)/);
  assert.match(server, /preparationReady: includePreparation/);
  assert.match(server, /if \(recoveredBatchCount > 0\) batchesResult = await loadBatches\(\)/);
  assert.match(server, /rpc\('save_fcos_update_batch_with_recipients'/);
  assert.match(server, /rpc\('start_fcos_update_saved_delivery'/);
  assert.match(server, /rpc\('finalize_fcos_update_delivery'/);
  assert.match(server, /const statuses = includeUncertain \? \['Uncertain'\] : \['Failed'\]/);
  assert.match(server, /result\.accepted\.length !== 1/);
  assert.match(server, /sender:[\s\S]*senderResult\.emailAddress/);
  assert.match(server, /sendGraphPurposeMail/);
  assert.match(server, /purposeKey: 'fcos_updates'/);
  assert.doesNotMatch(server, /FCOS_UPDATE_FROM_EMAIL/);
  assert.doesNotMatch(server, /createSmtpTransport/);
  assert.match(server, /batch\.status !== 'Draft'/);
  assert.match(server, /item\.revision[\s\S]*batchItem\.item_revision_snapshot/);
  assert.doesNotMatch(server, /export async function (submit|approve|return)FcosUpdateBatch/);
  assert.doesNotMatch(handlers, /adminFcosUpdateBatch(Submit|Approve|Return)/);

  assert.match(panel, /const batchIsDirty = useMemo/);
  assert.match(panel, /recipients: batchDraft\.recipients/);
  assert.match(panel, /Save all recipient changes before the General Manager sends/);
  assert.match(panel, /Sender: \{model\.sender\?\.name/);
  assert.match(panel, /expectedRevision: sendConfirmation\.revision/);
  assert.match(panel, /expectedRecipientCount: sendConfirmation\.recipientCount/);
  assert.match(panel, /current\.status !== 'Draft'/);
  assert.match(panel, /disabled=\{Boolean\(working\) \|\| batchIsDirty\}/);
  assert.match(panel, /Discard unsaved changes\?/);
  assert.match(panel, /includePreparation: false,[\s\S]*\}\)\.then\(\(\) => syncReleases\(\)\)/);
  assert.match(panel, /adminFcosUpdatesSync/);
  assert.match(panel, /The saved queue remains available/);
  assert.match(panel, /model\.authority\?\.canControl === true && model\.preparationReady === true/);
  assert.match(panel, /const ITEMS_PER_PAGE = 50/);
  assert.match(panel, /visibleItems\.map/);
  assert.match(panel, /Page \{boundedItemPage\} of \{itemPageCount\}/);
  assert.doesNotMatch(panel, /load\(\{ force: true, sync: true \}\)/);
  assert.doesNotMatch(panel, />\s*(Submit|Approve|Return)\s*</);

  assert.match(recipientMigration, /create table if not exists public\.fcos_update_batch_recipients/);
  assert.match(recipientMigration, /function public\.save_fcos_update_batch_with_recipients[\s\S]*security invoker/);
  assert.match(recipientMigration, /function public\.start_fcos_update_saved_delivery[\s\S]*security invoker/);
  assert.match(recipientMigration, /alter table public\.fcos_update_batch_recipients enable row level security/);
  assert.match(recipientMigration, /revoke all on table public\.fcos_update_batch_recipients from public, anon, authenticated/);
  assert.match(recipientMigration, /grant all on table public\.fcos_update_batch_recipients to service_role/);
  assert.doesNotMatch(recipientMigration, /security definer/i);

  assert.match(simplifiedMigration, /where status in \('Pending Approval', 'Revision Requested', 'Approved'\)/);
  assert.match(simplifiedMigration, /check \(status in \([\s\S]*'Draft'[\s\S]*'Sending'[\s\S]*'Sent'[\s\S]*'Partial Failure'[\s\S]*'Cancelled'/);
  assert.match(simplifiedMigration, /v_batch\.status <> 'Draft'/);
  assert.match(simplifiedMigration, /item\.assigned_batch_id is distinct from p_batch_id/);
  assert.match(simplifiedMigration, /item\.revision is distinct from batch_item\.item_revision_snapshot/);
  assert.match(simplifiedMigration, /fcos_update_is_general_manager\(p_actor_id\)/);
  assert.match(simplifiedMigration, /revoke all on function public\.start_fcos_update_delivery[\s\S]*from service_role/);
  assert.doesNotMatch(simplifiedMigration, /security definer/i);
});


test('FCOS Updates shows the verified release and the historical queue check separately', async () => {
  const panel = await readFile(new URL('../src/components/admin/FcosUpdatesPanel.jsx', import.meta.url), 'utf8');
  assert.match(panel, /Running FCOS · <CurrentReleaseDescription \/>/);
  assert.match(panel, /formatReleaseLabel\(model\.settings\?\.lastSyncedAt\)/);
  assert.match(panel, /Historical release email queue from/);
  assert.match(panel, /No queue check recorded/);
  assert.doesNotMatch(panel, /APP_VERSION|lastSyncedVersion/);
  assert.match(panel, /Select version \$\{item\.sourceVersion\} update/);
});
