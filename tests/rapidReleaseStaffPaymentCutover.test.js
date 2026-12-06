import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { MemoryJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE,
  tradeFxRuntimeProfileArgs } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';
import { ensureStaffPaymentCutover, verifyStagedStaffPaymentReporter } from '../scripts/lib/rapid-release/staff-payment-cutover.mjs';
import { reviewedStaffPaymentSchedule, withStaffPaymentCutoverNative } from '../scripts/lib/rapid-release/staff-payment-cutover-native.mjs';
import { staffPaymentFinanceActorId as actorId, staffPaymentJobName as jobName } from '../scripts/lib/rapid-release/staff-payment-cutover-policy.mjs';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';

const hash = 'b'.repeat(64);
const activation = { financeActorId: actorId, dispatcherSha: 'c'.repeat(40), cronExpression: '0 15 * * * ?' };
const production = fcosSalesforceEnvironment('production');
const cron = { Id: '08e000000000000AAA', CronJobDetail: { Name: jobName, JobType: '7' }, OwnerId: actorId, CreatedById: actorId,
  TimeZoneSidKey: 'Asia/Hong_Kong', CronExpression: activation.cronExpression, State: 'WAITING', NextFireTime: '2099-01-01T01:15:00Z' };
const settingId = 'a00000000000000AAA';

async function fixture({ withPrerequisites = true, existingJob = false } = {}) {
  const predecessor = STAFF_PAYMENT_REPORTER_PREDECESSOR;
  const candidate = { sha: 'a'.repeat(40), sourceDigest: hash, lockDigest: hash };
  const prerequisites = { adapter: 'salesforce-reviewed-manifest', adapterDigest: hash, plan: {
    staffPaymentOption1: { candidateSha: candidate.sha, sourceDigest: candidate.sourceDigest, activation }, backwardCompatible: true,
    deferSchemaDependentSmoke: true, deferredModules: ['cashflow_forecast'], salesforceFingerprint: 'd'.repeat(64),
    salesforceSourceTreeHash: 'e'.repeat(64), bootstrapFingerprint: 'f'.repeat(64),
  } };
  const manifest = createManifest({ candidate, controllerSha: '8'.repeat(40), releaseId: 'rapid-aaaaaaaaaaaa-fx-staff-payment',
    reportingActorHash: predecessor.reportingActorHash, reporterConfigDigest: predecessor.reporterConfigDigest,
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE, prerequisites,
    previous: { deploymentId: predecessor.deploymentId, sha: predecessor.sha, schemaDigest: hash, configurationDigest: hash },
    paths: ['api/_tradeCashValuationReportService.js', 'api/_tradeFxReportingSalesforce.js', 'api/internal/staff-payment-readiness.js',
      'force-app/main/default/classes/FcosStaffPaymentRateReconciliation.cls',
      'force-app/main/default/objects/Fcos_Trading_FX_Setting__c/fields/Staff_Payment_FX_Enabled__c.field-meta.xml',
      'force-app/main/default/classes/FcosStaffPaymentReportRest.cls',
      'force-app/main/default/layouts/Payment__c-Payment Layout.layout-meta.xml', 'force-app/main/default/triggers/PaymentTrigger.trigger'],
    publicEnvironment: { VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + 'p'.repeat(25) } });
  const manifestHash = digest(manifest);
  const staged = { id: 'dpl_stage', buildId: manifest.build.buildId, manifestHash, sha: manifest.candidate.sha,
    url: `https://fcos-abcdef123-${targets().team}.vercel.app` };
  const approval = { manifestHash, candidateSha: candidate.sha, buildId: staged.buildId, deploymentId: staged.id,
    previousDeploymentId: predecessor.deploymentId, environment: 'fcos-production-release', reviewer: targets().account,
    nativeReviewVerified: true, runId: 42, approvedAt: new Date().toISOString() };
  const reporter = { version: 1, purpose: 'staff-payment-readiness', manifestHash, deploymentId: staged.id, buildId: staged.buildId,
    ok: true, orgId: production.orgId, reportingActorHash: manifest.reportingActorHash, positiveHttp: 200,
    negativeHttp: 401, returnedRows: 0, businessWrites: 0 };
  const journal = new MemoryJournal();
  if (withPrerequisites) {
    const result = { passed: true, manifestHash, salesforce: { order: 'devee-mirror-qat-production', mirrorVerified: true,
      fingerprint: prerequisites.plan.salesforceFingerprint, sourceTreeHash: prerequisites.plan.salesforceSourceTreeHash } };
    await journal.append('prerequisites.passed', result);
    await journal.append('prerequisites.smoke_passed', { passed: true, deploymentId: staged.id, buildId: staged.buildId,
      prerequisiteDigest: digest(result), businessWrites: 0 });
  }
  const state = { orgId: production.orgId, actorId, settings: { recordId: settingId, legacyFx: false, legacyCash: false,
    valuation: true, entry: true, staffPayment: false }, schedule: existingJob ? { id: cron.Id, classVerified: true } : null };
  let current = { id: predecessor.deploymentId, sha: predecessor.sha };
  const submissions = [];
  const provider = { currentProduction: async () => current,
    verifyApproval: async given => assert.deepEqual(given, approval),
    assertOwnership: async values => assert.equal(values.phase, 'prerequisites') };
  const native = { read: () => structuredClone(state), submit: async (operation) => {
    submissions.push(operation);
    if (operation === 'schedule') {
      state.schedule = { id: cron.Id, classVerified: false };
      return { scheduleId: cron.Id };
    }
    state.settings.staffPayment = true;
    return { enabled: true };
  } };
  return { manifest, approval, staged, journal, provider, native, verifyReporter: async () => reporter,
    state, submissions, reporter, setCurrent: value => { current = value; } };
}

test('the new activation is part of the native approval and the exact staged deployment enables the staff source', async () => {
  const f = await fixture();
  assert.deepEqual(f.manifest.authorization.actions.slice(-2), ['schedule_staff_payment_reconciliation', 'enable_staff_payment_fx']);
  const manifestHash = digest(f.manifest);
  const args = tradeFxRuntimeProfileArgs(f.manifest, manifestHash);
  const key = 'FCOS_STAFF_PAYMENT_MANIFEST_HASH=';
  assert.deepEqual(args.filter(value => value.startsWith(key)), [key + manifestHash]);
  assert.equal(args[args.indexOf(key + manifestHash) - 1], '--env');
  assert.throws(() => tradeFxRuntimeProfileArgs(f.manifest), /STAFF_PAYMENT_STAGE_MANIFEST_HASH_REQUIRED/);
  assert.ok(args.includes('FCOS_ENABLE_TRADE_STAFF_PAYMENT_READ=true'));
  assert.ok(args.includes('FCOS_STAFF_PAYMENT_WORKFLOW_SHA=' + activation.dispatcherSha));
  const result = await ensureStaffPaymentCutover(f);
  assert.deepEqual(f.submissions, ['schedule', 'enable']);
  assert.equal(result.hourlyJobVerified && result.flagVerified && result.reporterGetVerified && result.reporterUnauthenticatedGetDenied, true);
  assert.deepEqual(f.journal.records.slice(-5).map(row => row.payload.event),
    ['staff_payment.schedule.intent', 'staff_payment.schedule.result', 'staff_payment.enable.intent', 'staff_payment.enable.result', 'staff_payment.cutover_verified']);
  f.setCurrent(f.staged);
  assert.deepEqual(await ensureStaffPaymentCutover(f), result);
  assert.deepEqual(f.submissions, ['schedule', 'enable']);
});

test('missing prerequisites, changed alias, wrong reporter, unknown prior job and different approval all block writes', async () => {
  const missing = await fixture({ withPrerequisites: false });
  const changed = await fixture();
  changed.setCurrent(changed.staged);
  const invalidReporter = await fixture();
  invalidReporter.reporter.reportingActorHash = hash;
  const job = await fixture({ existingJob: true });
  job.state.schedule.classVerified = false;
  const approval = await fixture();
  approval.approval.deploymentId = 'dpl_other';
  for (const f of [missing, changed, invalidReporter, job, approval]) {
    await assert.rejects(ensureStaffPaymentCutover(f), /STAFF_PAYMENT_PREALIAS_READINESS_UNVERIFIED|EXACT_PRODUCTION_AUTHORIZATION_REQUIRED/);
    assert.deepEqual(f.submissions, []);
  }
});

test('lost schedule acknowledgement uses only the original verified class readback', async () => {
  const f = await fixture();
  const submit = f.native.submit;
  f.native.submit = async operation => {
    const result = await submit(operation);
    if (operation === 'schedule') throw Error('network ended before evidence was returned');
    return result;
  };
  assert.equal((await ensureStaffPaymentCutover(f)).code, 'ORIGINAL_OPERATION_READBACK_REQUIRED');
  assert.equal((await ensureStaffPaymentCutover(f)).code, 'ORIGINAL_OPERATION_READBACK_REQUIRED');
  assert.deepEqual(f.submissions, ['schedule']);
  f.state.schedule.classVerified = true;
  assert.equal((await ensureStaffPaymentCutover(f)).flagVerified, true);
  assert.deepEqual(f.submissions, ['schedule', 'enable']);
});

test('reuse requires the exact already-live hourly job and only enables the flag', async () => {
  const f = await fixture({ existingJob: true });
  const result = await ensureStaffPaymentCutover(f);
  assert.equal(result.scheduleId, cron.Id);
  assert.deepEqual(f.submissions, ['enable']);
  assert.equal(f.journal.records.some(row => row.payload.event === 'staff_payment.schedule.intent'), false);
});

test('ISO dates, matching owner, native job type, exact cron and uniqueness qualify the scheduled job', () => {
  assert.equal(reviewedStaffPaymentSchedule([], activation), null);
  assert.equal(reviewedStaffPaymentSchedule([cron], activation).id, cron.Id);
  for (const rows of [[cron, cron], [{ ...cron, OwnerId: '005000000000000AAA' }], [{ ...cron, CronExpression: '0 15 6 * * ?' }],
    [{ ...cron, CronJobDetail: { Name: jobName, JobType: '9' } }], [{ ...cron, NextFireTime: 'bad' }]]) {
    assert.throws(() => reviewedStaffPaymentSchedule(rows, activation), /STAFF_PAYMENT_NATIVE_CUTOVER_UNVERIFIED/);
  }
});

test('native adapter reads a pinned Salesforce identity and produces only the single reviewed administrative operation', async () => {
  const calls = [];
  const writeIds = [];
  const execute = (_, args, options) => {
    assert.equal(options.env.HOME, '/proof');
    assert.deepEqual(args.slice(-3), ['--target-org', production.alias, '--json']);
    calls.push(args[0]);
    if (args[0] === 'apex') {
      writeIds.push(args[args.indexOf('--file') + 1]);
      return JSON.stringify({ status: 0, result: { compiled: true, success: true,
        logs: '00:00:00.0 (0)|USER_DEBUG|[42]|ERROR|FCOS_STAFF_PAYMENT_SCHEDULE_ID=' + cron.Id } });
    }
    const soql = args[args.indexOf('--query') + 1];
    const rows = soql.includes(' FROM User ') ? [{ Id: actorId, IsActive: true, Username: production.username,
      TimeZoneSidKey: 'Asia/Hong_Kong', Profile: { PermissionsAuthorApex: true } }]
      : soql.includes(' FROM PermissionSetAssignment ') ? [{ AssigneeId: actorId, IsActive: true,
        PermissionSet: { Name: 'Fcos_Trading_FX_Settlement' } }]
        : soql.includes(' FROM Fcos_Trading_FX_Setting__c ') ? [{ Id: settingId, SetupOwnerId: production.orgId,
          Enabled__c: false, Cash_Enabled__c: false, Valuation_V2_Enabled__c: true,
          Valuation_V2_Entry_Enabled__c: true, Staff_Payment_FX_Enabled__c: false }] : [];
    return JSON.stringify({ status: 0, result: { records: rows, totalSize: rows.length, done: true } });
  };
  await withStaffPaymentCutoverNative({ activation, execute, authenticate: () => ({ HOME: '/proof' }),
    makeSalesforce: () => ({ verifyIdentity(org) { assert.equal(org, production); return { username: org.username, instanceUrl: org.instanceUrl }; } }),
  }, async native => {
    assert.equal(native.verifyActor(), true);
    const state = native.read();
    assert.equal(state.schedule, null);
    assert.equal(state.settings.staffPayment, false);
    assert.deepEqual(native.submit('schedule', state), { scheduleId: cron.Id });
    assert.throws(() => native.submit('enable', state), /STAFF_PAYMENT_NATIVE_CUTOVER_UNVERIFIED/);
  });
  assert.equal(calls.filter(call => call === 'apex').length, 1);
  assert.equal(writeIds.length, 1);
});

test('the workflow assertion is scoped to the immutable artifact and validated reporter proof', async () => {
  const f = await fixture();
  const env = { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_SHA: activation.dispatcherSha,
    ACTIONS_ID_TOKEN_REQUEST_TOKEN: 'fake-request', ACTIONS_ID_TOKEN_REQUEST_URL: 'https://oidc.actions.githubusercontent.com/token?existing=1' };
  let n = 0;
  const fetchImpl = async (url, options) => {
    assert.equal(options.redirect, 'error');
    if (++n === 1) {
      assert.equal(url.searchParams.get('audience'), `fcos:staff-payment-readiness:${f.staged.id}:${f.staged.buildId}:${f.staged.manifestHash}`);
      assert.equal(options.headers.authorization, 'Bearer fake-request');
      return new Response(JSON.stringify({ value: 'fake.workflow.jwt' }), { status: 200 });
    }
    assert.equal(url.href, f.staged.url + '/api/internal/staff-payment-readiness');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.authorization, 'Bearer fake.workflow.jwt');
    assert.equal(JSON.parse(options.body).manifestHash, f.staged.manifestHash);
    return new Response(JSON.stringify(f.reporter), { status: 200 });
  };
  assert.deepEqual(await verifyStagedStaffPaymentReporter({ ...f, env, fetchImpl }), f.reporter);
  assert.equal(n, 2);
  await assert.rejects(verifyStagedStaffPaymentReporter({ ...f, env: { ...env,
    ACTIONS_ID_TOKEN_REQUEST_URL: 'https://invalid.example/token' }, fetchImpl }), /STAFF_PAYMENT_PREALIAS_READINESS_UNVERIFIED/);
  await assert.rejects(verifyStagedStaffPaymentReporter({ ...f, env: { ...env,
    GITHUB_SHA: '0'.repeat(40) }, fetchImpl }), /STAFF_PAYMENT_PREALIAS_READINESS_UNVERIFIED/);
  assert.equal(n, 2);
});
