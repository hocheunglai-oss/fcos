import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import { FCOS_CONNECTION_POLICY, fcosConnectionIdentifier } from '../config/fcosConnections.js';
import { APP_MODULES } from '../src/lib/authModules.js';
import { MODULE_READERS, MODULE_SURFACES, moduleReadBody, moduleReaderPayloadVerified } from '../scripts/lib/rapid-release/normal-role-readers.mjs';
import { isSafeSmokeBrowserDiagnostic } from '../scripts/lib/rapid-release/smoke-policy.mjs';
import { FCOS_READ_ONLY_CI as ci } from '../config/fcosCiIdentity.js';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { artifactDigest } from '../scripts/lib/rapid-release/build.mjs';
import { assertSmokeProof, publishCompletedLabel } from '../scripts/lib/rapid-release/engine.mjs';
import { MemoryJournal, pendingOperations } from '../scripts/lib/rapid-release/journal.mjs';
import { prepareWeeklyActivationStage } from '../scripts/lib/rapid-release/nom-b-weekly-activation/prepare-stage.mjs';
import { promoteWeeklyActivation, verifyWeeklyPromotionTime } from '../scripts/lib/rapid-release/nom-b-weekly-activation/promote-stage.mjs';
import { closeWeeklyConfigurationTransition, verifyWeeklyConfigurationLineage } from '../scripts/lib/rapid-release/nom-b-weekly-activation/configuration-lineage.mjs';
import { deriveWeeklyIntents } from '../scripts/lib/rapid-release/nom-b-weekly-activation/operation-journal.mjs';
import { verifyWeeklyConfigurationEvidence, weeklyEnabledKey, weeklyRosterKey } from '../scripts/lib/rapid-release/nom-b-weekly-activation/configuration-evidence.mjs';
import { weeklyRuntimeScopeDigest } from '../scripts/lib/rapid-release/nom-b-weekly-activation/runtime-smoke-evidence.mjs';
import { diagnoseStagedSmoke, runPreBootstrapSmoke, runStagedSmoke, runNomBWeeklyActivationSmoke, observeLive, stagedBrowserRequestAllowed, verifyMonthlyOfficeDownload, verifyWorkNotificationsDesktop, TRADING_FX_STAGED_DENIAL_HANDLERS } from '../scripts/lib/rapid-release/smoke.mjs';

const origin = 'https://fcos-a1b2c3d4e-hocheunglai-6535s-projects.vercel.app';
const issuer = new URL(FCOS_CONNECTION_POLICY.integrations.fcunoIdentityFederation.issuer).origin;
const liveOrigin = new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).origin;
const supabase = `https://${fcosConnectionIdentifier('supabase', 'Project ref')}.supabase.co`;
const manifest = (selection = {}) => ({
  targets: { repository: fcosConnectionIdentifier('github', 'Repository'), projectId: fcosConnectionIdentifier('vercel', 'Project ID'),
    teamId: fcosConnectionIdentifier('vercel', 'Team ID'), origin: liveOrigin, supabaseProject: fcosConnectionIdentifier('supabase', 'Project ref') },
  candidate: { sha: 'a'.repeat(40), sourceDigest: 'b'.repeat(64) }, build: { buildId: 'build-fixture-1' },
  selection: { modules: ['dashboard', 'markets'], normalRole: false, ...selection },
});
const staged = { id: 'dpl_fixtureOne', target: 'production', sha: 'a'.repeat(40), buildId: 'build-fixture-1', url: origin };
const env = { FCOS_AUTH_E2E_ENABLED: 'true', FCOS_E2E_EMAIL: ci.email, FCOS_E2E_PASSWORD: 'PRIVATE_CI_FIXTURE',
  FCOS_RAPID_NORMAL_EMAIL: 'normal@example.invalid', FCOS_RAPID_NORMAL_PASSWORD: 'PRIVATE_NORMAL_FIXTURE',
  FCOS_NORMAL_ROLE_APPROVED_EMAIL: 'normal@example.invalid', FCOS_HOSTED_NORMAL_EXPECTED_ROLE: 'manager' };
const jsonResponse = (url, body, status = 200) => ({ url, status, ok: status >= 200 && status < 300, redirected: false, json: async () => body });
function publicFetch({ mismatch = false, calls = [] } = {}) {
  return async (url, options) => {
    calls.push({ url, options });
    if (url.endsWith('/api/release-identity')) return jsonResponse(url, { schemaVersion: 1, buildId: mismatch ? 'wrong' : staged.buildId, commit: staged.sha, sourceDigest: 'b'.repeat(64) });
    if (url.endsWith('/app-version.json')) return jsonResponse(url, { buildId: staged.buildId, commit: staged.sha, sourceDigest: 'b'.repeat(64) });
    return jsonResponse(url, { error: 'Sign-in required.', code: 'FCOS_REQUEST_REJECTED' }, 401);
  };
}

const readPayloads = {
  dashboard: { complete: true, financials: [] },
  markets: { complete: true, reportCompleteness: { complete: true }, asOfDate: '2026-11-06', products: ['hsfo380', 'vlsfo', 'lsmgo'].map(productKey => ({ productKey, latestMops: { value: 1 } })) },
  review: { recentStems: [] }, disputes: { rows: [] },
  buyer_invoices: { rows: [], today: '2026-11-06', dueThrough: '2026-12-06', daysAhead: 30 },
  unofficial_compensation: { accounts: [] }, incoming_payments: { rows: [], schemaWarnings: [] }, cashflow_forecast: { rows: [] },
  pnl: { rows: [{ id: 'fixture-stem' }], totals: { count: 1 } }, brokers: { rows: [] },
  buyers_administrator: { accounts: [], users: [] }, terms_management: { manager: true, userId: 'm', users: [{ id: 'm' }], agreements: [], references: [] }, master_contracts: { contracts: [] }, special_terms: { terms: [] },
  hedge_desk: { ...Object.fromEntries(['physicals', 'swaps', 'mops', 'clearing', 'counterparties', 'invoices', 'auditLogs'].map(key => [key, []])), capabilities: {}, expiryAutomation: { status: 'not_run', reason: 'deployment_read_only', readOnly: true } },
  email_router: { mailbox: { id: 'fixture-mailbox' }, destinations: [], groups: [] },
  settings: { settings: { revision: 1, annualInterestRatePct: 3, bankChargesUsd: { UBS: 1, DBS: 2 } } },
  admin: { users: [{ id: 'fixture-user' }], modules: [{ id: 'dashboard' }], userTypes: [{ id: 'general_manager' }], typePermissions: {} },
  xero_portal: { xero: { configured: true, connected: true }, externalActions: { xero: { enabled: false } } },
};

// Fixtures replace browser/provider transports. They simulate the app-owned
// bootstrap response and actual response events; they never establish live proof.
function browserFixture({ labelOverride, missingLabelButton, badIdentity = false, badRead = false, badDenial = false, unexpected = false, missingModule = false, background = false, optionalRequest = null, badPayload = false, badDesktop = false, deniedModule = null, role = 'manager', companyFxRows = undefined, supplierBoundaryRegression = null, groupedBoundaryRegression = false, groupedDesktopMissing = false, tradingFxRouteRegression = false, tradingFxActionVisible = false, existingDraftActionVisible = false, existingDraftRouteRegression = false, marketReadTimeouts = 0, marketResponseStatus = 200, marketNavigationError = null, marketPageClosed = false, closeFirstMarketsFor = null, nativeGateFailure = false, blockCommandFailure = false, runtimeFailure = false, websocketFailure = false, failContextCleanup = false, moduleReadTimeouts = {}, weeklyRuntimeResponse, fcunoChallenges = 0, missingFreshPrompt = false } = {}) {
  const observations = { labelChecks: [], launches: [], reads: [], contextsClosed: 0, browsersClosed: 0, nativeAborts: 0 };
  let remainingFcunoChallenges = fcunoChallenges;
  observations.freshFcunoPrompts = [];
  const remainingTimeouts = { ...moduleReadTimeouts };
  let firstClosure = Boolean(closeFirstMarketsFor);
  const browserFactory = async options => {
    observations.launches.push(options);
    let routeHandler, pausedHandler, websocketHandler, pageErrorHandler, location = 'about:blank', email = '', password = '';
    const responseWaiters = [], urlWaiters = [];
    let challengePending = false;
    const changeLocation = value => { location = value; for (const waiter of urlWaiters.splice(0)) { if (waiter.predicate(new URL(location))) waiter.resolve(); else urlWaiters.push(waiter); } };
    const requestOf = (url, method = 'GET', body = {}, type = 'fetch') => ({ url: () => url, method: () => method,
      resourceType: () => type, postData: () => JSON.stringify(body), headers: () => ({ 'content-type': 'application/json' }), frame: () => ({ page: () => page }) });
    const emit = response => { for (const waiter of responseWaiters.splice(0)) { if (waiter.predicate(response)) waiter.resolve(response); else responseWaiters.push(waiter); } };
    const auth = () => email === ci.email ? { user: { email, user_type: 'viewer', active: true, read_only_ci: true },
      moduleAccess: { dashboard: true, markets: true, settings: false }, capabilities: { write: false } } : {
      user: { id: '11111111-1111-4111-8111-111111111111', email, user_type: badIdentity ? 'administrator' : role, active: true, read_only_ci: false },
      moduleAccess: { ...Object.fromEntries(APP_MODULES.map(({ id }) => [id, true])), markets: !missingModule }, capabilities: { write: false },
    };
    const apiResponse = (url, body, status = 200, request = requestOf(url, 'POST')) => ({ url: () => url, status: () => status,
      request: () => request, json: async () => body, finished: async () => null, dispose: async () => {} });
    const simulate = async request => {
      if (pausedHandler) await pausedHandler({ requestId: 'fixture-request', request: { url: request.url(), method: request.method(), postData: request.postData(), headers: request.headers() }, resourceType: request.resourceType() });
      const route = { request: () => request,
        continue: async () => {},
        abort: async () => { throw Object.assign(Error('PRIVATE_REQUEST_DETAIL'), { code: 'FIXTURE_NETWORK_ABORT' }); },
        fulfill: async ({ response }) => {
          if (response.status() === 401 && response.url() === `${origin}/api/functions/authContext`) {
            challengePending = true;
            changeLocation(`${origin}/login?federated=1`);
          }
          emit(response);
        },
        fetch: async (overrides = {}) => {
          const url = overrides.url || request.url();
          observations.reads.push({ url, method: overrides.method || request.method(), body: overrides.postData, timeout: overrides.timeout });
          if (url.endsWith('/authContext')) {
            if (remainingFcunoChallenges > 0) {
              remainingFcunoChallenges -= 1;
              return apiResponse(url, { code: 'FCUNO_IDENTITY_REAUTHENTICATION_REQUIRED' }, 401, request);
            }
            return apiResponse(url, auth(), 200, request);
          }
          if (weeklyRuntimeResponse && url.endsWith('/missingNomBWeeklyRuntimeProof')) {
            observations.weeklyRuntimeRole = auth().user.user_type;
            assert.equal(overrides.maxRedirects,0);
            assert.equal(overrides.maxRetries,0);
            return { ...apiResponse(url,weeklyRuntimeResponse), headers: () => ({
              'cache-control':'no-store','x-fcos-handler-mutation':'0','x-fcos-external-action':'0',
            }) };
          }
          if (url.endsWith('/companyFxHistoryGet')) return apiResponse(url, { canSave: true, rows: companyFxRows });
          if (groupedBoundaryRegression && url.endsWith('/xeroFinancialDocumentPreservationRun')) return apiResponse(url, {});
          if (tradingFxRouteRegression && email !== ci.email && url.endsWith('/xeroNativeDocumentApply')) return apiResponse(url, {});
          if (existingDraftRouteRegression && url.endsWith('/xeroExistingDraftAuthorisationApply')) return apiResponse(url, {});
          const supplierAction = /\/xeroSupplierFinancialBucket(Read|Preview|Apply)$/.exec(url)?.[1];
          if (supplierAction) {
            const restricted = email === ci.email;
            if (supplierBoundaryRegression === (restricted ? 'restricted' : 'normal') + supplierAction) return apiResponse(url, {});
            if (supplierAction === 'Read') return restricted
              ? apiResponse(url, { code: 'FCOS_CI_READ_ONLY' }, 403)
              : apiResponse(url, { code: 'XERO_SUPPLIER_FINANCIAL_WORKFLOW_INVALID' }, 409);
            return apiResponse(url, { code: 'FCOS_DEPLOYMENT_READ_ONLY' }, 403);
          }
          const module = Object.keys(MODULE_READERS).find(key => url.endsWith(MODULE_READERS[key].path));
          if (module && remainingTimeouts[module] > 0) {
            remainingTimeouts[module]--;
            throw Object.assign(Error('PRIVATE_FIXTURE_TIMEOUT'), { name: 'TimeoutError' });
          }
          if (module) return apiResponse(url, badPayload ? {} : readPayloads[module], module === deniedModule ? 403 : 200);
          return apiResponse(url, { code: 'FCOS_DEPLOYMENT_READ_ONLY' }, badDenial ? 200 : 403);
        },
      };
      await routeHandler(route);
    };
    const locator = (role, name) => ({
      first() { return this; },
      getByRole: childRole => {
        if (childRole === 'status' && name === 'Existing draft status authorisation') return {
          filter({ hasText }) {
            assert.match('Draft authorisation is disabled on this deployment.', hasText);
            return { async waitFor({ state }) { assert.equal(state, 'visible'); } };
          },
        };
        return { count: async () => name === 'Existing draft status authorisation'
          ? Number(existingDraftActionVisible) : Number(tradingFxActionVisible) };
      },
      waitFor: async () => {
        if (name === 'Protected staging') {
          observations.labelChecks.push([email === ci.email ? 'restricted' : 'normal', new URL(location).pathname]);
          if (email === ci.email || new URL(location).pathname !== '/settings' || missingLabelButton) throw Error('LABEL_HIDDEN');
        }
        if (groupedDesktopMissing && name === 'Preserve verified documents') throw Error('MISSING_PRESERVATION_CONTROL');
      },
      fill: async value => { if (name === 'Username') email = value; if (name === 'Password') password = value; },
      click: async () => {
        if (name === 'Receipts' || name === 'Accounting') return;
        if (name === 'Run') { emit(apiResponse(`${origin}/api/functions/stemPnl`, readPayloads.pnl)); return; }
        if (name === 'Continue with FCUNO') {
          if (challengePending) {
            const prompt = missingFreshPrompt ? 'none' : 'login';
            await simulate(requestOf(`${issuer}/api/oidc/authorize?prompt=${prompt}`, 'GET', {}, 'document'));
            observations.freshFcunoPrompts.push(prompt);
            challengePending = false;
          }
          changeLocation(`${issuer}/admin`);
          return;
        }
        assert.equal(name, 'Login');
        assert.ok(password.startsWith('PRIVATE_'));
        if (runtimeFailure) pageErrorHandler(Error('PRIVATE_RUNTIME_DETAIL'));
        if (websocketFailure) websocketHandler({ close() {} });
        if (unexpected) await pausedHandler({ requestId: 'unexpected-redirect', request: { url: 'https://unexpected.invalid/collect', method: 'POST', headers: {}, postData: '{}' }, resourceType: 'fetch' });
        if (optionalRequest) await pausedHandler({ requestId: 'optional-read', request: optionalRequest, resourceType: optionalRequest.type || 'XHR' });
        if (background && email !== ci.email) await pausedHandler({ requestId: 'automatic-mailbox-sync', request: { url: `${origin}/api/email-router-background-sync`, method: 'POST', headers: {}, postData: '{}' }, resourceType: 'fetch' });
        await simulate(requestOf(`${origin}/api/functions/authContext`, 'POST'));
        if (!challengePending) changeLocation(`${origin}/`);
      },
    });
    const page = {
      url: () => location,
      isClosed: () => marketPageClosed,
      on: (name, handler) => { if (name === 'pageerror') pageErrorHandler = handler; },
      waitForLoadState: async () => {}, waitForFunction: async () => {},
      locator: () => ({ or() { return this; }, count: async () => badDesktop ? 0 : 1, first() { return this; }, waitFor: async () => { if (badDesktop) throw Error('MISSING_DESKTOP_SURFACE'); }, innerText: async () => badDesktop ? 'Something went wrong' : 'Verified fixture business surface' }),
      getByText: () => ({ first() { return this; }, waitFor: async () => { if (badDesktop) throw Error('MISSING_DESKTOP_SURFACE'); } }),
      getByRole: (role, options) => locator(role, options.name),
      getByLabel: name => locator('label', name),
      waitForURL: predicate => new Promise(resolve => { if (location !== 'about:blank' && predicate(new URL(location))) resolve(); else urlWaiters.push({ predicate, resolve }); }),
      waitForResponse: predicate => new Promise((resolve, reject) => responseWaiters.push({ predicate, resolve, reject })),
      goto: async url => {
        changeLocation(url);
        if (new URL(url).pathname === '/markets') {
          const endpoint = origin + '/api/release-label';
          const build = { deploymentId: staged.id, commit: staged.sha, buildId: staged.buildId,
            sourceDigest: 'b'.repeat(64), ...labelOverride };
          emit(apiResponse(endpoint, { environment: 'staging', build }, 200, requestOf(endpoint)));
        }
        if (new URL(url).pathname === '/login') return;
        const handler = new URL(url).pathname === '/' ? 'dashboardSummary' : new URL(url).pathname === '/markets' ? 'marketPulseSnapshot' : null;
        if (handler === 'marketPulseSnapshot') {
          observations.marketNavigations = (observations.marketNavigations || 0) + 1;
          const roleName = email === ci.email ? 'restricted' : 'normal';
          if (firstClosure && roleName === closeFirstMarketsFor) {
            firstClosure = false;
            responseWaiters.shift().reject(Error('PRIVATE_FIXTURE_READ_FAILURE'));
            throw Error('page.goto: Target page, context or browser has been closed');
          }
          if (marketNavigationError) {
            responseWaiters.shift().reject(Error('PRIVATE_FIXTURE_READ_FAILURE'));
            throw marketNavigationError;
          }
          if (observations.marketNavigations <= marketReadTimeouts) {
            responseWaiters.shift().reject(Object.assign(new Error('PRIVATE_FIXTURE_TIMEOUT'), { name: 'TimeoutError' }));
            return;
          }
        }
        if (handler) emit(apiResponse(`${origin}/api/functions/${handler}`, badPayload ? {} : handler === 'dashboardSummary'
          ? { complete: true, financials: [] }
          : { complete: true, reportCompleteness: { complete: true }, asOfDate: '2026-11-06', products: ['hsfo380', 'vlsfo', 'lsmgo'].map(productKey => ({ productKey, latestMops: { value: 1 } })) }, badRead ? 503 : handler === 'marketPulseSnapshot' ? marketResponseStatus : 200));
      },
    };
    const context = {
      route: async (_pattern, handler) => { routeHandler = handler; },
      routeWebSocket: async (_pattern, handler) => { websocketHandler = handler; assert.equal(typeof websocketHandler, 'function'); },
      newPage: async () => page,
      newCDPSession: async () => ({ on: (_name, handler) => { pausedHandler = handler; }, send: async command => {
        if (command === 'Fetch.failRequest') {
          observations.nativeAborts++;
          if (blockCommandFailure) throw Error('Protocol error (Fetch.failRequest): Invalid InterceptionId. PRIVATE_CDP_BLOCK');
        }
        if (nativeGateFailure && command === 'Fetch.continueRequest') throw Error('Target closed PRIVATE_CDP_CONTINUE');
      } }),
      storageState: async () => ({ cookies: [], origins: [{ origin, localStorage: [{ name: 'opaque-fixture', value: 'opaque-fixture-state' }] }] }),
      close: async () => { observations.contextsClosed++; if (failContextCleanup) throw Error('PRIVATE_CLEANUP_FAILURE'); },
    };
    return { newContext: async config => { assert.equal(config.serviceWorkers, 'block'); return context; }, close: async () => { observations.browsersClosed++; } };
  };
  return { browserFactory, observations };
}
const request = (url, method = 'GET', body = {}, type = 'fetch', headers = {}) => ({ url: () => url, method: () => method, postData: () => JSON.stringify(body), resourceType: () => type, headers: () => headers });

test('controller handover verifies normal-role access with no application changes', async () => {
  const fixture = browserFixture();
  const proof = await runStagedSmoke({ manifest: manifest({ modules: [] }), staged, env,
    fetchImpl: publicFetch(), browserFactory: fixture.browserFactory, requireNormalRole: true });
  assert.equal(proof.normalRole, true);
  assert.deepEqual(proof.normalRoleEvidence.modules, ['dashboard', 'markets']);
  assert.equal(proof.businessWrites, 0);
  await assert.rejects(runStagedSmoke({ manifest: manifest({ modules: [] }), staged,
    env: { ...env, FCOS_RAPID_NORMAL_PASSWORD: '' }, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory,
    requireNormalRole: true }), { code: 'NORMAL_ROLE_COVERAGE_MISSING' });
});

test('restricted smoke proves actual browser reads and API/UI denials without widening CI coverage', async () => {
  const fixture = browserFixture(), calls = [];
  const proof = await runStagedSmoke({ manifest: manifest(), staged, env: { ...env, VERCEL_TOKEN: 'PRIVATE_ADMIN_TOKEN' }, fetchImpl: publicFetch({ calls }), browserFactory: fixture.browserFactory });
  assert.equal(proof.passed, true);
  assert.equal(proof.businessWrites, 0);
  assert.equal(proof.login, true);
  assert.equal(proof.restrictedAccess, true);
  assert.deepEqual(proof.modules, ['dashboard', 'markets']);
  assert.equal(proof.normalRole, undefined);
  assert.equal(proof.restrictedEvidence.denialReceipts.length, 14);
  assert.equal(fixture.observations.contextsClosed, 1);
  assert.equal(fixture.observations.browsersClosed, 1);
  assert.equal(fixture.observations.launches[0].env.VERCEL_TOKEN, undefined);
  assert.equal(calls.length, 2);
  assert.equal(JSON.stringify(proof).includes('PRIVATE_'), false);
});

test('Markets retries one missing read on the same pinned read-only page', async () => {
  const fixture = browserFixture({ marketReadTimeouts: 1 });
  const proof = await runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
  assert.deepEqual(proof.modules, ['dashboard', 'markets']);
  assert.equal(proof.businessWrites, 0);
  assert.equal(fixture.observations.marketNavigations, 2);
  assert.equal(fixture.observations.contextsClosed, 1);
});

test('Markets fails after two read timeouts and does not retry an HTTP rejection', async () => {
  for (const [options, code, navigations] of [
    [{ marketReadTimeouts: 2 }, 'SMOKE_BASELINE_RESPONSE_TIMEOUT', 2],
    [{ marketResponseStatus: 503 }, 'SMOKE_MODULE_READ_FAILED', 1],
  ]) {
    const fixture = browserFixture(options);
    await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory }),
      { code, smokeModule: 'markets', smokeSurface: 'read' });
    assert.equal(fixture.observations.marketNavigations, navigations);
    assert.equal(fixture.observations.contextsClosed, 1);
  }
});

test('recovers a closed Markets browser by rerunning only the interrupted role', async () => {
  const fixture = browserFixture({ closeFirstMarketsFor: 'normal' });
  const proof = await runStagedSmoke({ manifest: manifest({ normalRole: true }), staged, env,
    fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
  assert.equal(proof.normalRole, true);
  assert.equal(proof.businessWrites, 0);
  assert.deepEqual(proof.restrictedEvidence.modules, ['dashboard', 'markets']);
  assert.deepEqual(proof.normalRoleEvidence.modules, ['dashboard', 'markets']);
  assert.deepEqual(proof.browserRecovery, { module: 'markets', category: 'context_closed', role: 'normal',
    elapsedMs: proof.browserRecovery.elapsedMs });
  assert.equal(fixture.observations.launches.length, 3);
  assert.equal(fixture.observations.contextsClosed, 3);
  assert.equal(fixture.observations.browsersClosed, 3);
});

test('closed Markets browser does not retry a request gate or cleanup failure', async () => {
  for (const [options, code] of [
    [{ nativeGateFailure: true }, 'SMOKE_BROWSER_NETWORK_OR_RUNTIME_FAILURE'],
    [{ failContextCleanup: true }, 'SMOKE_PRIVATE_STATE_OR_BROWSER_CLEANUP_FAILED'],
  ]) {
    const fixture = browserFixture({ ...options, closeFirstMarketsFor: 'restricted' });
    await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env,
      fetchImpl: publicFetch(), browserFactory: fixture.browserFactory }), { code });
    assert.equal(fixture.observations.launches.length, 1);
  }
});

test('browser diagnostic persistence rejects extra or unrecognized data', () => {
  const valid = { kind: 'cdp_failure', role: 'restricted', phase: 'baseline' };
  assert.equal(isSafeSmokeBrowserDiagnostic(valid), true);
  for (const value of [null, {}, { ...valid, url: 'PRIVATE_URL' }, { ...valid, kind: 'PRIVATE_ERROR' },
    { ...valid, role: 'PRIVATE_ROLE' }, { ...valid, phase: 'PRIVATE_PHASE' }]) {
    assert.equal(isSafeSmokeBrowserDiagnostic(value), false);
  }
});

test('browser failure details contain only bounded non-sensitive signals', async () => {
  for (const [options, kind] of [
    [{ unexpected: true }, 'gate_denial'],
    [{ runtimeFailure: true }, 'runtime_error'],
    [{ websocketFailure: true }, 'websocket'],
    [{ nativeGateFailure: true }, 'cdp_failure'],
    [{ marketNavigationError: Error('PRIVATE_URL_TOKEN') }, 'unknown'],
  ]) {
    const fixture = browserFixture(options);
    await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env,
      fetchImpl: publicFetch(), browserFactory: fixture.browserFactory }), error => {
      assert.deepEqual(error.smokeBrowserDiagnostic, { kind, role: 'restricted',
        phase: kind === 'unknown' ? 'baseline' : 'restricted_access',
        ...(kind === 'cdp_failure' && { cdp: { command: 'continue_request', reason: 'target_closed',
          gateDenial: false, runtimeError: false, websocket: false } }),
      });
      assert.ok(!JSON.stringify(error).includes('PRIVATE_'));
      return true;
    });
  }
});

test('a failed native block remains a hard failure with only bounded diagnostics', async () => {
  const fixture = browserFixture({ unexpected: true, blockCommandFailure: true });
  await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env,
    fetchImpl: publicFetch(), browserFactory: fixture.browserFactory }), error => {
    assert.equal(error.code, 'SMOKE_BROWSER_NETWORK_OR_RUNTIME_FAILURE');
    assert.ok(isSafeSmokeBrowserDiagnostic(error.smokeBrowserDiagnostic));
    assert.deepEqual(error.smokeBrowserDiagnostic.cdp, { command: 'fail_request', reason: 'stale_request',
      gateDenial: true, runtimeError: false, websocket: false });
    assert.ok(!JSON.stringify(error).includes('PRIVATE_'));
    return true;
  });
  assert.equal(fixture.observations.launches.length, 1);
});

test('Markets reports safe categories and bounds recovery to a single closed-context retry', async () => {
  const secret = 'PRIVATE_BROWSER_DETAIL';
  for (const [reason, expected, marketPageClosed] of [
    [Object.assign(Error(secret), { name: 'TimeoutError' }), 'timeout'],
    [Error('page.goto: net::ERR_ABORTED at ' + secret), 'interrupted'],
    [Error('page.goto: net::ERR_ABORTED at ' + secret), 'context_closed', true],
    [Error('page.goto: Navigation to ' + secret + ' is interrupted by another navigation'), 'interrupted'],
    [Error('page.goto: Target page, context or browser has been closed ' + secret), 'context_closed'],
    [Error('page.goto: net::ERR_TOO_MANY_REDIRECTS at ' + secret), 'redirect_limit'],
    [Error('page.goto: net::ERR_CONNECTION_RESET at ' + secret), 'network_error'],
    [Error(secret), 'unclassified'],
  ]) {
    const fixture = browserFixture({ marketNavigationError: reason, marketPageClosed });
    await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory }), error => {
      assert.equal(error.code, 'SMOKE_BASELINE_NAVIGATION_FAILED');
      assert.equal(error.smokeModule, 'markets');
      assert.equal(error.smokeSurface, 'read');
      assert.equal(error.smokeNavigationCategory, expected);
      assert.ok(!String(error).includes(secret) && !JSON.stringify(error).includes(secret));
      return true;
    });
    const expectedAttempts = expected === 'context_closed' ? 2 : 1;
    assert.equal(fixture.observations.marketNavigations, expectedAttempts);
    assert.equal(fixture.observations.contextsClosed, expectedAttempts);
  }
});

test('normal-role proof requires a fresh real identity response and selected authenticated read receipts', async () => {
  const fixture = browserFixture({ background: true });
  const proof = await runStagedSmoke({ manifest: manifest({ normalRole: true, modules: ['settings'] }), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
  assert.equal(proof.normalRole, true);
  assert.equal(proof.normalRoleEvidence.role, 'manager');
  assert.equal(proof.normalRoleEvidence.excludedBackgroundSync, 1);
  assert.ok(proof.normalRoleEvidence.excludedFeatures.includes('automatic_mailbox_sync'));
  assert.deepEqual(proof.normalRoleEvidence.modules, ['dashboard', 'markets', 'settings']);
  assert.deepEqual(proof.normalRoleEvidence.reads.find(read => read.module === 'settings'), { module: 'settings', path: '/api/functions/financeSettingsGet', status: 200, authenticated: true, dataVerified: true, surface: 'authenticated_read_api', coverage: 'finance_configuration_read' });
  assert.equal(proof.normalRoleEvidence.denialReceipts[0].code, 'FCOS_DEPLOYMENT_READ_ONLY');
  assert.equal(proof.normalRoleEvidence.desktopChecks[0].module, 'settings');
  assert.equal(fixture.observations.launches.length, 2);
  assert.equal(fixture.observations.contextsClosed, 2);
  assert.deepEqual(proof.restrictedEvidence.modules, ['dashboard', 'markets']);
});

test('pre-bootstrap smoke runs the guarded browser for every non-deferred module', async () => {
  const fingerprint = 'c'.repeat(64);
  const candidate = { ...manifest({ salesforce: true, normalRole: true, modules: ['dashboard', 'markets', 'settings', 'hedge_desk'] }),
    prerequisites: { plan: { deferSchemaDependentSmoke: true, bootstrapFingerprint: fingerprint, deferredModules: ['hedge_desk'] } } };
  const fixture = browserFixture({ deniedModule: 'hedge_desk' });
  const options = { manifest: candidate, staged, env: { ...env, FCOS_RAPID_NORMAL_REQUIRED_MODULES: 'hedge_desk' },
    fetchImpl: publicFetch(), browserFactory: fixture.browserFactory };
  await assert.rejects(runPreBootstrapSmoke(options, 'd'.repeat(64)), { code: 'PREBOOTSTRAP_STAGE_PROOF_REQUIRED' });
  assert.equal(fixture.observations.launches.length, 0);
  const proof = await runPreBootstrapSmoke(options, fingerprint);
  assert.equal(proof.mode, 'pre_bootstrap');
  assert.equal(proof.businessWrites, 0);
  assert.deepEqual(proof.completedModules, ['dashboard', 'markets', 'settings']);
  assert.deepEqual(proof.deferredChecks, ['hedge_desk']);
  assert.equal(fixture.observations.contextsClosed, 2);
  await assert.rejects(runStagedSmoke(options));
});

test('missing normal-role credentials and unknown readers fail before any credential-bearing browser starts', async () => {
  let calls = 0;
  const noCalls = async () => { calls++; throw Error('must not start'); };
  for (const [candidate, variables, code] of [
    [manifest({ normalRole: true }), { ...env, FCOS_RAPID_NORMAL_PASSWORD: '' }, 'NORMAL_ROLE_COVERAGE_MISSING'],
    [manifest({ normalRole: true, modules: ['unreviewed_module'] }), env, 'MODULE_SAFE_READER_COVERAGE_MISSING'],
    [manifest({ normalRole: false, modules: ['settings'] }), env, 'NORMAL_ROLE_COVERAGE_MISSING'],
  ]) await assert.rejects(runStagedSmoke({ manifest: candidate, staged, env: variables, fetchImpl: noCalls, browserFactory: noCalls }), { code });
  assert.equal(calls, 0);
});

test('wrong normal role, missing module access, failed reads and failed API denials never produce passing proof', async () => {
  for (const patch of [{ badIdentity: true }, { missingModule: true }, { badRead: true }, { badPayload: true }, { badDenial: true }, { unexpected: true }]) {
    const fixture = browserFixture(patch);
    await assert.rejects(runStagedSmoke({ manifest: manifest({ normalRole: true }), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory }));
    assert.equal(fixture.observations.contextsClosed, fixture.observations.launches.length);
    assert.equal(fixture.observations.browsersClosed, fixture.observations.launches.length);
    if (patch.unexpected) assert.equal(fixture.observations.nativeAborts, 1);
  }
});

test('target and embedded identity mismatches fail before authentication without echoing secrets', async () => {
  const fixture = browserFixture();
  await assert.rejects(runStagedSmoke({ manifest: manifest(), staged: { ...staged, url: liveOrigin }, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory }), /immutable/);
  await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch({ mismatch: true }), browserFactory: fixture.browserFactory }), { code: 'SMOKE_RUNTIME_IDENTITY_MISMATCH' });
  await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: async () => { throw Error('PRIVATE_CREDENTIAL'); }, browserFactory: fixture.browserFactory }), error => !error.message.includes('PRIVATE_CREDENTIAL'));
  assert.equal(fixture.observations.launches.length, 0);
});

test('browser policy admits only pinned login and reviewed reads, blocking provider writes, refresh, unknown RPC and business controls', () => {
  const policy = { origin, credentials: { email: ci.email, password: 'fixture' } };
  for (const req of [request(`${supabase}/auth/v1/user`), request(`${issuer}/api/admin/session`),
    request(`${issuer}/api/admin/login`, 'POST', { username: ci.email, password: 'fixture' }),
    request(`${origin}/api/functions/authContext`, 'POST'),
    request(`${origin}/api/work-notifications`, 'POST', { limit: 40, state: 'active', source: 'all' }, 'fetch', { 'x-fcos-function-name': 'workNotificationsList' }), request(`${origin}/api/functions/hedgeMarkets`, 'POST', { action: 'snapshot' })]) {
    assert.equal(stagedBrowserRequestAllowed(req, policy), true, req.url());
  }
  for (const req of [request(`${supabase}/auth/v1/token?grant_type=refresh_token`, 'POST'),
    request(`${supabase}/rest/v1/user_profiles`, 'POST'), request(`${supabase}/rest/v1/rpc/fcos_effective_access`, 'POST'),
    request(`${supabase}/storage/v1/object/bucket/file`, 'PUT'), request(`${issuer}/api/admin/password-reset`, 'POST'),
    request(`${issuer}/api/admin/login`, 'POST', { username: ci.email, password: 'different' }),
    request(`${origin}/api/functions/futureRead`, 'POST'), request(`${origin}/api/functions/dashboardSummary`, 'POST', { sync: true }),
    request(`${origin}/api/functions/hedgeMarkets`, 'POST', { action: 'save_spreads' }), request(`${liveOrigin}/api/functions/authContext`, 'POST'),
    request('https://unexpected.invalid/collect', 'POST')]) {
    assert.equal(stagedBrowserRequestAllowed(req, policy), false, req.url());
  }
});

test('staged version polling permits only the observed cache-busting GET', () => {
  const policy = { origin, credentials: { email: ci.email, password: 'fixture' } };
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/app-version.json?t=1794025900000`), policy), true);
  for (const [query, method] of [['t=1794025900000&extra=1', 'GET'], ['t=abc', 'GET'], ['t=1794025900000', 'POST']]) {
    assert.equal(stagedBrowserRequestAllowed(request(`${origin}/app-version.json?${query}`, method), policy), false);
  }
});

test('issuer prefetch is blocked and reported, while a lookalike write fails the smoke', async () => {
  const optionalRequest = { url: `${issuer}/admin?_rsc=ab123`, method: 'GET', headers: {} };
  const fixture = browserFixture({ optionalRequest });
  const proof = await runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
  assert.ok(proof.restrictedEvidence.excludedFeatures.includes('issuer_prefetch'));
  assert.equal(fixture.observations.nativeAborts, 1);
  const unsafe = browserFixture({ optionalRequest: { ...optionalRequest, method: 'POST' } });
  await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch(), browserFactory: unsafe.browserFactory }),
    { code: 'SMOKE_BROWSER_NETWORK_OR_RUNTIME_FAILURE' });
});

test('the deployed issuer image optimization request is excluded without reaching the network', async () => {
  const optionalRequest = { url: `${issuer}/_next/image?url=%2Flogo.png&w=128&q=75&dpl=fixture`, method: 'GET', type: 'Image', headers: {} };
  const fixture = browserFixture({ optionalRequest });
  const proof = await runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
  assert.ok(proof.restrictedEvidence.excludedFeatures.includes('issuer_images'));
  assert.equal(fixture.observations.nativeAborts, 1);
});

test('incoming payment verification distinguishes the sign advisory from missing schema', () => {
  const advisory = 'Supplier-invoice-linked negative payments are classified as supplier refunds. Confirm if Salesforce uses the opposite sign.';
  assert.equal(moduleReaderPayloadVerified('incoming_payments', { rows: [], schemaWarnings: [advisory] }), true);
  assert.equal(moduleReaderPayloadVerified('incoming_payments', {
    rows: [], schemaWarnings: [advisory, 'No amount-like field was found on Payment__c.'],
  }), false);
  assert.equal(moduleReaderPayloadVerified('incoming_payments', { schemaWarnings: [advisory] }), false);
  assert.equal(moduleReaderPayloadVerified('brokers', { rows: [], schemaWarnings: [advisory] }), false);
});

test('Xero status accepts the staged refresh refusal only when every action is disabled by the stage fence', () => {
  const xero = { configured: true, connected: true, refreshError: 'This verification environment permits read-only operations.' };
  const gate = { enabled: false, control: 'deployment_read_only' };
  const verified = (status, action) => moduleReaderPayloadVerified('xero_portal', {
    xero: status, externalActions: { action },
  });
  assert.equal(verified(xero, gate), true);
  assert.equal(verified({ ...xero, refreshError: 'Unexpected token failure' }, gate), false);
  assert.equal(verified(xero, { ...gate, enabled: true }), false);
  assert.equal(verified(xero, { ...gate, control: 'emergency_kill_switch' }), false);
});

test('five-minute live observation checks native-bound receipt, static identity and anonymous affected read gates only', async () => {
  let time = 0; const sleeps = [], calls = [];
  const proof = await observeLive({ manifest: manifest({ modules: ['settings'] }), staged, durationMs: 300000, fetchImpl: publicFetch({ calls }), now: () => time,
    sleep: async ms => { sleeps.push(ms); time += ms; } });
  assert.equal(proof.passed, true);
  assert.equal(proof.observationMs, 300000);
  assert.equal(proof.samples, 11);
  assert.equal(proof.authenticatedDataCoverage, false);
  assert.equal(proof.protectionBypassUsed, false);
  assert.deepEqual(proof.readProbes.map(probe => probe.module), ['dashboard', 'markets', 'settings']);
  assert.ok(sleeps.every(ms => ms <= 30000));
  assert.ok(calls.every(call => call.url.startsWith(liveOrigin) && call.options.method === 'GET' && call.options.credentials === 'omit' && !call.options.headers.authorization && !call.options.headers['x-vercel-protection-bypass']));
});

test('a tenth-round identity body failure identifies the fixed probe without retaining provider text', async () => {
  let time = 0, identityReads = 0;
  const read = publicFetch();
  const fetchImpl = async (url, options) => {
    if (url.endsWith('/api/release-identity') && ++identityReads === 10) {
      time += 20000;
      return {status:200, url, json:async () => { throw Error('untrusted provider details'); }};
    }
    return read(url,options);
  };
  await assert.rejects(observeLive({ manifest: manifest(), staged, fetchImpl, now: () => time,
    sleep: async ms => { time += ms; } }), {
    code: 'SMOKE_BOUND_READ_FAILED',
    liveObservationFailure: { probe:'runtime_identity', sample:10, completedSamples:9, elapsedMs:290000, kind:'body', httpStatus:200 },
  });
});

test('live observation rejects shortened windows, identity drift, auth bypass and nonadvancing clocks', async () => {
  await assert.rejects(observeLive({ manifest: manifest(), staged, durationMs: 299999 }), { code: 'LIVE_OBSERVATION_DURATION_INVALID' });
  await assert.rejects(observeLive({ manifest: manifest(), staged, fetchImpl: publicFetch({ mismatch: true }) }), { code: 'SMOKE_RUNTIME_IDENTITY_MISMATCH' });
  await assert.rejects(observeLive({ manifest: manifest(), staged, fetchImpl: async (url, options) => url.includes('/api/functions/') ? jsonResponse(url, {}, 200) : publicFetch()(url, options), now: () => 0, sleep: async () => {} }), { code: 'SMOKE_BOUND_READ_FAILED' });
  await assert.rejects(observeLive({ manifest: manifest(), staged, fetchImpl: publicFetch(), now: () => 0, sleep: async () => {} }), { code: 'LIVE_OBSERVATION_CLOCK_NOT_ADVANCING' });
});

test('trusted smoke uses opaque private state and every-hop interception without token extraction or tracing', async () => {
  const source = await readFile(new URL('../scripts/lib/rapid-release/smoke.mjs', import.meta.url), 'utf8');
  assert.match(source, /candidateAuthenticationState/);
  assert.match(source, /writePrivateE2eState/);
  assert.match(source, /removePrivateE2eState/);
  assert.match(source, /Fetch\.requestPaused/);
  assert.match(source, /routeWebSocket/);
  assert.doesNotMatch(source, /localStorage|sessionStorage|access_token|\.tracing|\.screenshot|recordVideo|console\./);
});

test('all maintained modules require actual read contracts and affected desktop surfaces with approved GM identity', async () => {
  const modules = APP_MODULES.map(({ id }) => id), fixture = browserFixture({ role: 'general_manager' });
  const proof = await runStagedSmoke({ manifest: manifest({ normalRole: true, modules }), staged,
    env: { ...env, FCOS_HOSTED_NORMAL_EXPECTED_ROLE: 'general_manager' }, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
  assert.deepEqual(proof.normalRoleEvidence.requiredModules, [...modules].sort());
  assert.deepEqual(proof.normalRoleEvidence.modules, [...modules].sort());
  assert.equal(proof.normalRoleEvidence.desktopChecks.length, modules.length - 2);
  for (const { module, businessSurface, rendered } of proof.normalRoleEvidence.desktopChecks) {
    assert.ok(MODULE_SURFACES[module]); assert.equal(businessSurface, true); assert.equal(rendered, true);
  }
  const hedge = fixture.observations.reads.find(read => read.url.endsWith('/hedgeDeskEntity'));
  assert.deepEqual(JSON.parse(hedge.body), { action: 'snapshot' });
  const pnl = fixture.observations.reads.find(read => read.url.endsWith('/stemPnl'));
  assert.equal(JSON.parse(pnl.body).limit, 1);
  assert.equal(proof.normalRoleEvidence.reads.find(read => read.module === 'hedge_desk').coverage, 'book_snapshot_read');
  assert.equal(JSON.stringify(proof).includes('fixture-stem'), false);
});

test('denied module reads, heading-only pages, unsafe snapshots and partial data never prove coverage', async () => {
  for (const options of [{ badDesktop: true }, { deniedModule: 'settings' }]) {
    const fixture = browserFixture(options);
    const run = runStagedSmoke({ manifest: manifest({ normalRole: true, modules: [options.badDesktop ? 'brokers' : 'settings'] }), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
    if (options.badDesktop) await assert.rejects(run, { code: 'SMOKE_MODULE_DESKTOP_CONTENT_MISSING' });
    else await assert.rejects(run);
    assert.equal(fixture.observations.contextsClosed, fixture.observations.launches.length);
  }
  const hedge = structuredClone(readPayloads.hedge_desk); delete hedge.expiryAutomation;
  assert.equal(moduleReaderPayloadVerified('hedge_desk', hedge), false);
  assert.equal(moduleReaderPayloadVerified('incoming_payments', { rows: [], schemaWarnings: ['not queryable'] }), false);
  assert.equal(moduleReaderPayloadVerified('pnl', { rows: [], totals: { count: 1 } }), false);
  let calls = 0; const noCall = async () => { calls++; };
  await assert.rejects(runStagedSmoke({ manifest: manifest({ normalRole: true, modules: ['admin'] }), staged, env, fetchImpl: noCall, browserFactory: noCall }), { code: 'NORMAL_ROLE_ADMIN_REQUIRES_APPROVED_GM' });
  await assert.rejects(runStagedSmoke({ manifest: manifest({ normalRole: true, modules: ['future_module'] }), staged, env, fetchImpl: noCall, browserFactory: noCall }), error => error.code === 'MODULE_SAFE_READER_COVERAGE_MISSING' && error.missingModules.includes('future_module'));
  assert.equal(calls, 0);
});

test('normal-only snapshot and saved Xero reads keep all mutation selectors and direct provider routes denied', () => {
  const normal = { origin, credentials: { email: env.FCOS_RAPID_NORMAL_EMAIL, password: 'fixture' }, normal: true };
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/hedgeDeskEntity`, 'POST', { action: 'snapshot' }), normal), true);
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/hedgeDeskEntity`, 'POST', { action: 'snapshot' }), { ...normal, normal: false }), false);
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/hedgeDeskEntity`, 'POST',
    { action: 'list', entity: 'AppConfig', sort: '-created_date', limit: 1000 }), normal), true);
  for (const body of [{ action: 'list', entity: 'PhysicalTrade' }, { action: 'snapshot', force: false }, { action: 'snapshot', entity: 'Invoice' }, { action: 'save' }])
    assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/hedgeDeskEntity`, 'POST', body), normal), false);
  const detail = { contractId: '26de2e57-7d65-49ed-a91f-ed97d9ba169a', includeLive: true, force: false };
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/masterContractDetail`, 'POST', detail), normal), true);
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/masterContractDetail`, 'POST', { ...detail, force: true }), normal), false);
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/xeroFinancialSyncLatest`, 'POST', {}), normal), true);
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/xeroFinancialMappingsGet`, 'POST', {}), normal), false);
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/xeroPortalStatus`, 'POST', { forceRefresh: false }), normal), true);
  assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/xeroPortalStatus`, 'POST', { forceRefresh: true }), normal), false);
  for (const handler of ['xeroPortalContactLifecyclePreview', 'xeroPortalReceiptSync', 'paymentCollectionsReconcile', 'workspacePreferencesSave'])
    assert.equal(stagedBrowserRequestAllowed(request(`${origin}/api/functions/${handler}`, 'POST'), normal), false);
  for (const url of [`${supabase}/rest/v1/rpc/unreviewed_read`, `${supabase}/storage/v1/object/sign/private`, 'https://api.xero.com/api.xro/2.0/Invoices'])
    assert.equal(stagedBrowserRequestAllowed(request(url, 'POST'), normal), false);
});

test('reviewed registry has genuine response contracts and deterministic bounded read bodies for every maintained ID', () => {
  // The controller must support the pilot candidate before its application registry ships.
  const candidateIds = new Set(APP_MODULES.map(({ id }) => id));
  candidateIds.add('terms_management');
  assert.deepEqual(Object.keys(MODULE_READERS).sort(), [...candidateIds].sort());
  assert.equal(MODULE_SURFACES.terms_management.route, '/terms-management');
  for (const module of Object.keys(MODULE_READERS)) {
    assert.equal(moduleReaderPayloadVerified(module, readPayloads[module]), true, module);
    for (const data of [{}, { error: 'denied' }, { status: 'unavailable' }, { complete: false }, null])
      assert.equal(moduleReaderPayloadVerified(module, data), false, `${module}: invalid response`);
  }
  const m = { createdAt: '2026-11-06T00:00:00.000Z' };
  assert.deepEqual(moduleReadBody('pnl', m), { dateWindows: [{ startDate: '2026-10-07', endDate: '2026-11-06' }], limit: 1 });
  assert.deepEqual(moduleReadBody('incoming_payments', m), { dateFrom: '2026-11-06', dateTo: '2026-11-06', limit: 100 });
  assert.deepEqual(moduleReadBody('hedge_desk', m), { action: 'snapshot' });
});

test('candidate-declared module paths must match source-reviewed desktop routes before any credentialed browser', async () => {
  const candidate = manifest({ normalRole: true, modules: ['settings'] });
  candidate.moduleInventory = APP_MODULES.map(({ id, path }) => ({ id, path }));
  const fixture = browserFixture();
  await runStagedSmoke({ manifest: candidate, staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
  let calls = 0; const noCall = async () => { calls++; throw Error('must not start'); };
  for (const inventory of [candidate.moduleInventory.map(entry => entry.id === 'settings' ? { ...entry, path: '/new-settings' } : entry),
    candidate.moduleInventory.filter(entry => entry.id !== 'settings'), [...candidate.moduleInventory, candidate.moduleInventory[0]]]) {
    await assert.rejects(runStagedSmoke({ manifest: { ...candidate, moduleInventory: inventory }, staged, env, fetchImpl: noCall, browserFactory: noCall }), { code: 'SMOKE_MODULE_PATH_BINDING_MISMATCH' });
  }
  assert.equal(calls, 0);
});

test('diagnostic records subsequent module outcomes after a denied read without granting release proof', async () => {
  const { browserFactory, observations } = browserFixture({ deniedModule: 'review' });
  const report = await diagnoseStagedSmoke({
    manifest: manifest({ modules: ['review', 'settings'], normalRole: true }),
    staged, env, fetchImpl: publicFetch(), browserFactory,
  });
  assert.equal(report.passed, false);
  assert.deepEqual(report.outcomes.map(({ module, surface, passed }) => [module, surface, passed]), [
    ['review', 'read', false], ['settings', 'read', true],
    ['review', 'desktop', true], ['settings', 'desktop', true],
  ]);
  assert.equal(observations.contextsClosed, 2);
});

test('native smoke identifies the reviewed module and surface that failed', async () => {
  const { browserFactory, observations } = browserFixture({ deniedModule: 'review' });
  await assert.rejects(runStagedSmoke({
    manifest: manifest({ modules: ['review', 'settings'], normalRole: true }),
    staged, env, fetchImpl: publicFetch(), browserFactory,
  }), { code: 'SMOKE_AUTHENTICATED_READ_FAILED', smokeModule: 'review', smokeSurface: 'read' });
  assert.equal(observations.contextsClosed, 2);
});

test('Cashflow Forecast replays only a fetch timeout and retains the same authenticated read', async () => {
  const run = (module, fixture) => runStagedSmoke({
    manifest: manifest({ modules: [module], normalRole: true }),
    staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory,
  });
  const reads = (module, fixture) => fixture.observations.reads.filter(item => item.url.endsWith(MODULE_READERS[module].path));
  const transient = browserFixture({ moduleReadTimeouts: { cashflow_forecast: 1 } });
  const proof = await run('cashflow_forecast', transient);
  const attempts = reads('cashflow_forecast', transient);
  assert.equal(attempts.length, 2);
  assert.deepEqual(attempts[0], attempts[1]);
  assert.equal(attempts[0].timeout, 45000);
  assert.equal(proof.normalRoleEvidence.reads.find(item => item.module === 'cashflow_forecast').transportRetries, 1);
  assert.equal(proof.businessWrites, 0);
  for (const [module, options, count] of [
    ['cashflow_forecast', { moduleReadTimeouts: { cashflow_forecast: 2 } }, 2],
    ['cashflow_forecast', { deniedModule: 'cashflow_forecast' }, 1],
    ['review', { moduleReadTimeouts: { review: 1 } }, 1],
  ]) {
    const fixture = browserFixture(options);
    await assert.rejects(run(module, fixture), { code: 'SMOKE_AUTHENTICATED_READ_FAILED', smokeModule: module, smokeSurface: 'read' });
    assert.equal(reads(module, fixture).length, count);
    assert.ok(reads(module, fixture).every(read => read.timeout === (module === 'cashflow_forecast' ? 45000 : 20000)));
  }
});


test('Company FX history smoke runs only after its prerequisite and verifies seeded read and write denial', async () => {
  const candidate = { ...manifest({ normalRole: true, modules: ['incoming_payments'] }),
    prerequisites: { adapter: 'company-fx-history', plan: { historySmoke: true } } };
  const variables = { ...env, FCOS_HOSTED_NORMAL_EXPECTED_ROLE: 'general_manager' };
  const seeded = [{ rateId: 'synthetic-rate', revision: 4, effectiveAt: '2026-11-10T00:00:00Z', usdHkdRate: 7.84, reason: 'PRIVATE_FIXTURE_REASON' }];
  const fixture = browserFixture({ role: 'general_manager', companyFxRows: seeded });
  const options = { manifest: candidate, staged, env: variables, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory };
  const before = await runStagedSmoke(options);
  assert.equal(before.companyFxHistory, undefined);
  assert.equal(fixture.observations.reads.filter(row => row.url.includes('/companyFxHistory')).length, 0);
  const after = await runStagedSmoke({ ...options, afterPrerequisites: true });
  assert.deepEqual(after.companyFxHistory, { readVerified: true, writeDenied: true });
  assert.equal(JSON.stringify(after).includes('PRIVATE_FIXTURE_REASON'), false);
  assert.deepEqual(fixture.observations.reads.filter(row => row.url.includes('/companyFxHistory'))
    .map(row => [new URL(row.url).pathname, row.body]), [
    ['/api/functions/companyFxHistoryGet', '{}'], ['/api/functions/companyFxHistorySave', '{}'],
  ]);
  const incomplete = browserFixture({ role: 'general_manager', companyFxRows: [] });
  await assert.rejects(runStagedSmoke({ ...options, afterPrerequisites: true, browserFactory: incomplete.browserFactory }),
    { code: 'SMOKE_COMPANY_FX_HISTORY_READ_FAILED' });
});

test('supplier bucket smoke covers both identities with empty bodies before and after prerequisites', async () => {
  const candidate = { ...manifest({ normalRole: true, modules: ['xero_portal'] }),
    prerequisites: { adapter: 'supplier-bucket-migrations' } };
  const fixture = browserFixture();
  const options = { manifest: candidate, staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory };
  for (const afterPrerequisites of [false, true]) {
    const result = await runStagedSmoke({ ...options, afterPrerequisites });
    assert.deepEqual(result.supplierBucket, { restrictedVerified: true, normalVerified: true });
    assert.equal(result.businessWrites, 0);
  }
  const requests = fixture.observations.reads.filter(row => row.url.includes('/xeroSupplierFinancialBucket'));
  assert.equal(requests.length, 12);
  assert.ok(requests.every(({ body, method }) => body === '{}' && method === 'POST'));
  for (const supplierBoundaryRegression of ['restrictedRead', 'normalRead', 'normalApply', 'normalPreview']) {
    await assert.rejects(runStagedSmoke({ ...options, browserFactory: browserFixture({ supplierBoundaryRegression }).browserFactory }),
      { code: 'SMOKE_SUPPLIER_BUCKET_ROUTE_BOUNDARY_FAILED' });
  }
  await assert.rejects(runStagedSmoke({ ...options, manifest: { ...candidate, selection: { ...candidate.selection, normalRole: false,
    modules: ['dashboard'] } } }), { code: 'SMOKE_SUPPLIER_BUCKET_NORMAL_ROLE_REQUIRED' });
});

test('grouped petroleum requires both staged write denials and the desktop preservation control', async () => {
  const candidate = { ...manifest({ normalRole: true, modules: ['xero_portal'] }),
    prerequisites: { adapter: 'grouped-petroleum-migration' } };
  const fixture = browserFixture();
  const options = { manifest: candidate, staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory };
  for (const afterPrerequisites of [false, true]) {
    const result = await runStagedSmoke({ ...options, afterPrerequisites });
    assert.deepEqual(result.groupedPetroleum, { restrictedVerified: true, normalVerified: true, desktopVerified: true });
    assert.equal(result.businessWrites, 0);
  }
  const calls = fixture.observations.reads.filter(row => row.url.includes('/xeroFinancialDocumentPreservation'));
  assert.equal(calls.length, 8);
  assert.ok(calls.every(({ body, method }) => body === '{}' && method === 'POST'));
  await assert.rejects(runStagedSmoke({ ...options, browserFactory: browserFixture({ groupedBoundaryRegression: true }).browserFactory }),
    { code: 'SMOKE_GROUPED_PETROLEUM_WRITE_NOT_DENIED' });
  await assert.rejects(runStagedSmoke({ ...options, browserFactory: browserFixture({ groupedDesktopMissing: true }).browserFactory }),
    { code: 'SMOKE_GROUPED_PETROLEUM_DESKTOP_MISSING' });
});

test('Trading FX verifies fixed Finance route denials and the inactive desktop panel before and after prerequisites', async () => {
  const bootstrapFingerprint = 'c'.repeat(64);
  const candidate = { ...manifest({ normalRole: true, modules: ['xero_portal', 'buyer_invoices'], database: true, salesforce: true }),
    prerequisites: { adapter: 'trading-fx-prerequisites', plan: {
      deferSchemaDependentSmoke: true, deferredModules: ['buyer_invoices'], bootstrapFingerprint,
    } } };
  const fixture = browserFixture();
  const options = { manifest: candidate, staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory };
  const before = await runPreBootstrapSmoke(options, bootstrapFingerprint);
  const after = await runStagedSmoke({ ...options, afterPrerequisites: true });
  const proof = { restrictedVerified: true, normalVerified: true, desktopVerified: true };
  assert.deepEqual(before.tradingFx, proof);
  assert.deepEqual(after.tradingFx, proof);
  assert.equal(after.businessWrites, 0);
  const calls = fixture.observations.reads.filter(({ url }) => TRADING_FX_STAGED_DENIAL_HANDLERS.includes(url.split('/').at(-1)));
  assert.equal(calls.length, 4 * TRADING_FX_STAGED_DENIAL_HANDLERS.length);
  assert.ok(calls.every(({ body, method }) => body === '{}' && method === 'POST'));
  await assert.rejects(runPreBootstrapSmoke({ ...options, browserFactory: browserFixture({ tradingFxRouteRegression: true }).browserFactory },
    bootstrapFingerprint), { code: 'SMOKE_TRADING_FX_ROUTE_NOT_DENIED' });
  await assert.rejects(runStagedSmoke({ ...options, browserFactory: browserFixture({ tradingFxActionVisible: true }).browserFactory }),
    { code: 'SMOKE_TRADING_FX_DESKTOP_ACTION_VISIBLE' });
});

test('existing draft smoke requires the held desktop and denies each execution route for both roles', async () => {
  const candidate = { ...manifest({ normalRole: true, modules: ['xero_portal'] }),
    prerequisites: { adapter: 'existing-draft-migrations' } };
  const fixture = browserFixture();
  const options = { manifest: candidate, staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory };
  const result = await runStagedSmoke(options);
  assert.deepEqual(result.existingDraft, { restrictedVerified: true, normalVerified: true, desktopHeldVerified: true });
  assert.equal(result.businessWrites, 0);
  const calls = fixture.observations.reads.filter(({ url }) => url.includes('/xeroExistingDraftAuthorisation'));
  assert.equal(calls.length, 6);
  assert.ok(calls.every(({ body, method }) => body === '{}' && method === 'POST'));
  await assert.rejects(runStagedSmoke({ ...options, browserFactory: browserFixture({ existingDraftActionVisible: true }).browserFactory }),
    { code: 'SMOKE_EXISTING_DRAFT_DESKTOP_ACTION_VISIBLE' });
  await assert.rejects(runStagedSmoke({ ...options, browserFactory: browserFixture({ existingDraftRouteRegression: true }).browserFactory }),
    { code: 'SMOKE_EXISTING_DRAFT_ROUTE_NOT_DENIED' });
});

test('Monthly Office smoke validates the downloaded workbook and reports bounded failures', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'fcos-workbook-smoke-'));
  try {
    const file = join(dir, 'download.xlsx');
    const download = { path: async () => file };
    const date = '2026-12-09';
    const cell = (ref, value, style = '') => `<c r="${ref}"${style}><v>${value}</v></c>`;
    const monthRow = (index, office, month, open) => `<row r="${index}"${office === 'KOREA' ? ' collapsed="1"' : ''}>${cell(`A${index}`, office, open ? ' s="1"' : '')}${cell(`B${index}`, month)}</row>`;
    const detailRow = (index, label) => `<row r="${index}" hidden="1" outlineLevel="1">${cell(`A${index}`, label)}</row>`;
    const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const sheet = `<worksheet><outlinePr summaryBelow="0"/><sheetData>Peach marks months still open on ${date} in Hong Kong
      ${months.map((month, i) => monthRow(5 + i, 'HK', month, i === 11)).join('')}
      ${months.map((month, i) => {
        const row = 17 + 3 * i;
        return monthRow(row, 'KOREA', month, i === 11) + detailRow(row + 1, 'Delivery in Korea') + detailRow(row + 2, 'Delivery outside Korea');
      }).join('')}</sheetData></worksheet>`;
    const writeWorkbook = workbookSheet => writeFile(file, zipSync({
      'xl/workbook.xml': strToU8('<workbook><sheet name="Monthly Report"/><sheet name="FCOS STEMs"/><sheet name="Method"/></workbook>'),
      'xl/worksheets/sheet1.xml': strToU8(workbookSheet),
      'xl/styles.xml': strToU8('<styleSheet><fills><fill></fill><fill><fgColor rgb="FFFCE4D6"/></fill></fills><cellXfs><xf fillId="0"/><xf fillId="1"><alignment/></xf></cellXfs></styleSheet>'),
    }));
    await assert.rejects(verifyMonthlyOfficeDownload(download, 2026, [date]), { code: 'SMOKE_MONTHLY_OFFICE_WORKBOOK_DOWNLOAD_UNREADABLE' });
    await writeFile(file, 'not an XLSX file');
    await assert.rejects(verifyMonthlyOfficeDownload(download, 2026, [date]), { code: 'SMOKE_MONTHLY_OFFICE_WORKBOOK_ZIP_INVALID' });
    await writeWorkbook(sheet);
    assert.deepEqual(await verifyMonthlyOfficeDownload(download, 2026, [date]), {
      tabsVerified: true, monthlyRowsVerified: true, hongKongCutoffVerified: true, outlinesVerified: true, downloadVerified: true,
    });
    await assert.rejects(verifyMonthlyOfficeDownload(download, 2026, ['2026-12-10']), { code: 'SMOKE_MONTHLY_OFFICE_WORKBOOK_DATE_INVALID' });
    await writeWorkbook(sheet.replace('r="A16" s="1"', 'r="A16"'));
    await assert.rejects(verifyMonthlyOfficeDownload(download, 2026, [date]), { code: 'SMOKE_MONTHLY_OFFICE_WORKBOOK_HK_CUTOFF_INVALID' });
    await writeWorkbook(sheet.replace('Delivery outside Korea', 'Unexpected detail'));
    await assert.rejects(verifyMonthlyOfficeDownload(download, 2026, [date]), { code: 'SMOKE_MONTHLY_OFFICE_WORKBOOK_KOREA_OUTLINE_INVALID' });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

function weeklyActivationFixture(overrides = {}) {
  const base = manifest({modules:['dashboard','markets','admin'],normalRole:true,broad:true,database:false,salesforce:false});
  const shape = { ...base, controllerSha:'1'.repeat(40), prerequisites:null,
    candidate:{...base.candidate,lockDigest:'2'.repeat(64)},
    previous:{sha:'4'.repeat(40),deploymentId:'dpl_Previous',configurationDigest:'3'.repeat(64)} };
  const {candidate,controllerSha} = shape;
  const build = { candidateSha:candidate.sha,controllerSha,sourceDigest:candidate.sourceDigest,lockDigest:candidate.lockDigest,
    buildId:staged.buildId,artifactDigest:'5'.repeat(64),qualityPassed:true,performancePassed:true };
  const plan = { runId:100,attempt:1,manifestDigest:digest(shape),sourceCommit:candidate.sha,
    baselineDeployment:shape.previous.deploymentId,configurationDigest:shape.previous.configurationDigest,
    reporterDigest:'6'.repeat(64),rosterDigest:'7'.repeat(64),artifactDigest:build.artifactDigest };
  const reviewed = { runId:plan.runId,attempt:plan.attempt,manifestDigest:plan.manifestDigest,
    planDigest:digest(plan),decision:'approved' };
  const runtime = {deploymentId:staged.id,weeklyConfigured:true,rosterMatches:true,readOnly:true,outboundAllowed:false,
    ...overrides};
  const fixture = browserFixture({role:'general_manager',weeklyRuntimeResponse:runtime});
  const options = {manifest:shape,staged:{...staged,state:'READY',aliasAssigned:false,artifactDigest:build.artifactDigest,
    tradeFxReporterDigest:plan.reporterDigest,manifestHash:plan.manifestDigest},
    env:{...env,FCOS_HOSTED_NORMAL_EXPECTED_ROLE:'general_manager'},fetchImpl:publicFetch(),browserFactory:fixture.browserFactory};
  return {options,activation:{plan,reviewed,build},fixture};
}

test('Nom B activation borrows only the verified GM session for a single unaliased runtime read',async()=>{
  const {options,activation,fixture}=weeklyActivationFixture();
  const proof=await runNomBWeeklyActivationSmoke(options,activation);
  const reads=fixture.observations.reads.filter(read=>read.url.endsWith('/missingNomBWeeklyRuntimeProof'));
  assert.equal(reads.length,1);
  assert.equal(fixture.observations.weeklyRuntimeRole,'general_manager');
  assert.deepEqual(JSON.parse(reads[0].body),{deploymentId:staged.id,rosterDigest:activation.plan.rosterDigest});
  assert.equal(proof.weeklyRuntime.scopeDigest,weeklyRuntimeScopeDigest({deploymentId:staged.id,buildId:staged.buildId,
    rosterDigest:activation.plan.rosterDigest,stageMode:'activation'}));
  assert.equal(proof.weeklyRuntime.outboundDenied,true);
  assert.equal(proof.businessWrites,0);
  assert.equal(JSON.stringify(proof).includes(activation.plan.rosterDigest),false);
});

test('ordinary smoke does not accept a Nom B runtime callback in its options',async()=>{
  const {options,activation,fixture}=weeklyActivationFixture();
  const proof=await runStagedSmoke({...options,weeklyActivation:activation});
  assert.equal(proof.weeklyRuntime,undefined);
  assert.equal(fixture.observations.reads.some(read=>read.url.endsWith('/missingNomBWeeklyRuntimeProof')),false);
});

test('Nom B activation refuses a non-GM or an aliased deployment before launching a browser',async()=>{
  const {options,activation,fixture}=weeklyActivationFixture();
  await assert.rejects(runNomBWeeklyActivationSmoke({...options,env:{...options.env,FCOS_HOSTED_NORMAL_EXPECTED_ROLE:'manager'}},activation),
    {code:'SMOKE_NOM_B_WEEKLY_ADMIN_REQUIRED'});
  await assert.rejects(runNomBWeeklyActivationSmoke({...options,staged:{...options.staged,aliasAssigned:true}},activation),
    {code:'SMOKE_NOM_B_WEEKLY_STAGE_BINDING_INVALID'});
  assert.equal(fixture.observations.launches.length,0);
});

test('Nom B activation refuses a response with outbound delivery open and no retry',async()=>{
  const {options,activation,fixture}=weeklyActivationFixture({outboundAllowed:true});
  await assert.rejects(runNomBWeeklyActivationSmoke(options,activation),{code:'SMOKE_NOM_B_WEEKLY_RUNTIME_UNVERIFIED'});
  assert.equal(fixture.observations.reads.filter(read=>read.url.endsWith('/missingNomBWeeklyRuntimeProof')).length,1);
  assert.equal(fixture.observations.contextsClosed,2);
});

async function preparedWeeklyStage(t) {
  const pin=targets();
  const {projectId,teamId:accountId}=pin;
  const project={id:projectId,accountId,autoAssignCustomDomains:false,nodeVersion:'24.x'};
  const oldRow={id:'baseline-the-only-entry',key:'FCOS_EXISTING_SETTING',updatedAt:1,target:['production'],type:'encrypted'};
  const previous={sha:'2'.repeat(40),schemaDigest:'3'.repeat(64),deploymentId:'dpl_WeeklyBaseline',
    configurationDigest:digest({projectId,accountId,nodeVersion:'24.x',environment:[oldRow]})};
  const candidate={sha:staged.sha,sourceDigest:'b'.repeat(64),lockDigest:'5'.repeat(64)};
  const m=createManifest({candidate,controllerSha:'6'.repeat(40),previous,paths:['api/_missingNomBWeekly.js'],
    moduleInventory:['dashboard','markets','admin'].map(id=>({id,path:MODULE_READERS[id].route || MODULE_SURFACES[id].route})),
    publicEnvironment:{VITE_SUPABASE_URL:supabase,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_'+ 'p'.repeat(26)},
    releaseId:'rapid-nom-b-activation-test'});
  const directory=await mkdtemp(join(tmpdir(),'weekly-stage-test-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const output=join(directory,'.vercel','output');
  await mkdir(join(output,'static'),{recursive:true});
  await writeFile(join(output,'config.json'),'{"version":3}');
  await writeFile(join(output,'static','app-version.json'),JSON.stringify({commit:candidate.sha,
    buildId:m.build.buildId,sourceDigest:candidate.sourceDigest}));
  const build={schemaVersion:1,candidateSha:candidate.sha,controllerSha:m.controllerSha,sourceDigest:candidate.sourceDigest,
    lockDigest:candidate.lockDigest,node:m.build.node,buildId:m.build.buildId,artifactDigest:artifactDigest(output),
    qualityPassed:true,performancePassed:true};
  const hashes=['c','d','e'].map(letter=>letter.repeat(64));
  const plan={runId:123,attempt:1,manifestDigest:digest(m),sourceCommit:candidate.sha,baselineDeployment:previous.deploymentId,
    configurationDigest:previous.configurationDigest,reporterDigest:'7'.repeat(64),rosterDigest:digest(hashes),artifactDigest:build.artifactDigest,
    promotionDeadline:'2026-12-14T12:00:00.000Z'};
  const journal=new MemoryJournal();
  await journal.append('release.prepared',{manifest:m});
  await journal.append('build.passed',build);
  await journal.append('nom_b_weekly_activation.intent',{operationId:digest(plan),planDigest:digest(plan),manifestDigest:digest(m),runId:123,attempt:1});
  const environment=[oldRow];
  for(const [index,intent] of deriveWeeklyIntents(plan).entries()) {
    const id='setting-'+index;
    environment.push({id,key:intent.key,target:['production'],type:'encrypted',updatedAt:2+index});
    await journal.append('nom_b_weekly_setting.intent',intent);
    await journal.append('nom_b_weekly_setting.result',{...intent,kind:'applied',rowId:id,updatedAt:2+index,providerOperationId:'request-'+id});
  }
  const common={project,catalogComplete:true,linkedSharedEnvironment:[],liveCommit:previous.sha,liveDeployment:previous.deploymentId};
  const baseline={...common,environment:[oldRow]};
  const observed={...common,environment};
  const values={[weeklyRosterKey]:hashes.join(','),[weeklyEnabledKey]:'true'};
  const configuration=verifyWeeklyConfigurationEvidence({baseline,observed,values,plan:{
    liveCommit:previous.sha,liveDeployment:previous.deploymentId,approvedRosterDigest:plan.rosterDigest,
    configurationDigest:plan.configurationDigest,
  }});
  const ready = {...staged,state:'READY',buildId:build.buildId,artifactDigest:build.artifactDigest,manifestHash:digest(m),
    operationId:m.releaseId+'-stage',tradeFxReporterDigest:plan.reporterDigest};
  const runtime={deploymentId:staged.id,weeklyConfigured:true,rosterMatches:true,readOnly:true,outboundAllowed:false};
  const fixture=browserFixture({role:'general_manager',weeklyRuntimeResponse:runtime});
  const counts={stage:0,auth:0,discovery:0,absence:0,ready:0,promotions:0,promotionDiscovery:0,observation:0};
  const simulate={unknown:false,observed:false,alias:false,promotionAckLost:false,promoted:false,reporterUnverified:false};
  const provider={
    async assertOwnership({phase}) { assert.ok(['stage','promote'].includes(phase)); },
    async assertStageOperationAbsent(id) { counts.absence++; assert.equal(id,ready.operationId); },
    async stage(context) {
      counts.stage++;
      assert.equal(context.operationId,ready.operationId);
      assert.equal(context.manifestHash,ready.manifestHash);
      assert.equal(context.request.configurationDigest,configuration.resultingConfigurationDigest);
      if(simulate.unknown) throw Error('fixture provider ACK lost');
      return ready;
    },
    async discover(context) {
      if (context.phase==='promote') {
        counts.promotionDiscovery++;
        return simulate.promoted?{outcome:'applied',result:ready}:{outcome:'unknown'};
      }
      counts.discovery++;
      assert.equal(context.operationId,ready.operationId);
      return simulate.observed?{outcome:'applied',result:ready}:{outcome:'unknown'};
    },
    async ready(id) { counts.ready++; assert.equal(id,staged.id); return ready; },
    async rawDeployment(id) { assert.equal(id,staged.id); return {id,aliasAssigned:simulate.alias||simulate.promoted}; },
    async currentProduction() { return simulate.promoted?ready:{id:previous.deploymentId,sha:previous.sha,tradeFxReporterDigest:plan.reporterDigest}; },
    async promote(context) {
      ++counts.promotions;
      assert.equal(context.staged.id,ready.id);
      simulate.promoted=true;
      if (simulate.promotionAckLost) throw Error('fixture alias acknowledgement lost');
      return ready;
    },
  };
  const options={plan,manifest:m,build,baseline,journal,provider,artifactDirectory:directory,
    settingsReceipt:{state:'settings_verified',planDigest:digest(plan),configuration},
    authorizeNativeReview:async expected=>{ counts.auth++;return expected; },
    readConfiguration:async()=>({observed,values}),
    smokeOptions:{env:{...env,FCOS_HOSTED_NORMAL_EXPECTED_ROLE:'general_manager'},browserFactory:fixture.browserFactory,
      fetchImpl:url=>String(url).endsWith('/app-version.json')
        ? jsonResponse(url,{buildId:build.buildId,commit:candidate.sha,sourceDigest:candidate.sourceDigest})
        : String(url).endsWith('/api/release-identity')
          ? jsonResponse(url,{schemaVersion:1,buildId:build.buildId,commit:candidate.sha,sourceDigest:candidate.sourceDigest})
          : publicFetch()(url)},
  };
  const promotion={stageOptions:options,now:()=>Date.parse('2026-12-14T10:00:00.000Z'),
    async observe({staged,durationMs}) {
      counts.observation++;
      assert.equal(durationMs,300000);
      return {passed:true,deploymentId:staged.id,buildId:staged.buildId,observationMs:durationMs,businessWrites:0};
    },
    async verifyReporter({manifest,staged}) {
      return {manifestHash:digest(manifest),deploymentId:staged.id,buildId:staged.buildId,signedReadVerified:true,
        candidateSha:manifest.candidate.sha,actorHash:'8'.repeat(64),permissionScopeDigest:'9'.repeat(64),
        observedAt:'2026-12-14T10:05:00.000Z',permissionsReadOnlyVerified:!simulate.reporterUnverified,reportReadComplete:true,businessWrites:0};
    },
    async readLiveConfiguration(proof) {
      assert.equal(proof.deploymentId,ready.id);
      return {observed:{...observed,liveDeployment:ready.id,liveCommit:ready.sha},values};
    },
  };
  return {options,promotion,ready,simulate,counts,fixture,output};
}

test('records a verified stage for the exact build and reuses smoke only after fresh provider readback',async t=>{
  const scene=await preparedWeeklyStage(t);
  const result=await prepareWeeklyActivationStage(scene.options);
  assert.equal(result.state,'weekly_stage_verified');
  assert.equal(result.stage.deploymentId,scene.ready.id);
  assert.deepEqual(pendingOperations(await scene.options.journal.read()).map(item=>item.event),['nom_b_weekly_activation.intent']);
  assert.equal(scene.counts.stage,1);
  assert.equal(scene.fixture.observations.launches.length,2);
  assert.deepEqual(await prepareWeeklyActivationStage(scene.options),result);
  assert.equal(scene.counts.stage,1);
  assert.equal(scene.fixture.observations.launches.length,2);
  scene.simulate.alias=true;
  await assert.rejects(prepareWeeklyActivationStage(scene.options));
});

test('an unknown stage acknowledgement only reconciles the original immutable operation',async t=>{
  const scene=await preparedWeeklyStage(t);
  scene.simulate.unknown=true;
  const first=await prepareWeeklyActivationStage(scene.options);
  assert.equal(first.waiting,true);
  assert.deepEqual(await prepareWeeklyActivationStage(scene.options),first);
  assert.equal(scene.counts.stage,1);
  assert.equal(scene.counts.absence,1);
  assert.equal(scene.counts.discovery,1);
  scene.simulate.observed=true;
  assert.equal((await prepareWeeklyActivationStage(scene.options)).state,'weekly_stage_verified');
  assert.equal(scene.counts.stage,1);
});

test('refuses a changed artifact before upload or browser login',async t=>{
  const scene=await preparedWeeklyStage(t);
  await writeFile(join(scene.output,'static','tampered.json'),'{}');
  await assert.rejects(prepareWeeklyActivationStage(scene.options),{code:'ARTIFACT_DIGEST_CHANGED'});
  assert.equal(scene.counts.stage,0);
  assert.equal(scene.fixture.observations.launches.length,0);
});

test('promotes once and verifies five-minute observation, reporter, settings and exact alias',async t=>{
  const scene=await preparedWeeklyStage(t);
  const result=await promoteWeeklyActivation(scene.promotion);
  assert.equal(result.state,'weekly_live_verified_pending_closeout');
  assert.equal(result.live.observationMs,300000);
  assert.equal(scene.counts.promotions,1);
  assert.equal(scene.counts.observation,1);
  const chain=await scene.options.journal.read();
  assert.deepEqual(pendingOperations(chain).map(row=>row.event),['nom_b_weekly_activation.intent']);
  assert.equal(chain.filter(row=>row.payload.event==='nom_b_weekly_live.verified').length,1);
});

test('an uncertain alias acknowledgement only reads the original promotion',async t=>{
  const scene=await preparedWeeklyStage(t);
  scene.simulate.promotionAckLost=true;
  assert.equal((await promoteWeeklyActivation(scene.promotion)).waiting,true);
  assert.equal(scene.counts.promotions,1);
  assert.equal(scene.counts.observation,0);
  const recovered=await promoteWeeklyActivation(scene.promotion);
  assert.equal(recovered.state,'weekly_live_verified_pending_closeout');
  assert.equal(scene.counts.promotionDiscovery,1);
  assert.equal(scene.counts.promotions,1);
});

test('a failed reporter proof keeps closeout pending without attempting another alias write',async t=>{
  const scene=await preparedWeeklyStage(t);
  scene.simulate.reporterUnverified=true;
  const blocked=await promoteWeeklyActivation(scene.promotion);
  assert.equal(blocked.state,'weekly_live_readback_required');
  assert.equal(blocked.pendingCheck,'reporter');
  assert.equal(scene.counts.promotions,1);
  assert.equal((await scene.options.journal.read()).some(row=>row.payload.event==='nom_b_weekly_live.verified'),false);
  scene.simulate.reporterUnverified=false;
  assert.equal((await promoteWeeklyActivation(scene.promotion)).state,'weekly_live_verified_pending_closeout');
  assert.equal(scene.counts.promotions,1);
});

test('promotion is refused when its observation could overlap the Monday Hong Kong send window',()=>{
  const deadline='2026-12-14T14:00:00.000Z';
  for(const time of ['2026-12-14T02:56:00.000Z','2026-12-14T03:45:00.000Z','2026-12-14T05:25:00.000Z']) {
    assert.throws(()=>verifyWeeklyPromotionTime({now:Date.parse(time),deadline}),/NOM_B_WEEKLY_PROMOTION_WINDOW_CLOSED/);
  }
  verifyWeeklyPromotionTime({now:Date.parse('2026-12-14T10:00:00.000Z'),deadline});
});

test('a catalog timeout preserves the verified observation for read-only recovery',async t=>{
  const scene=await preparedWeeklyStage(t);
  const readLiveConfiguration=scene.promotion.readLiveConfiguration;
  let failRead=true;
  scene.promotion.readLiveConfiguration=async proof=>{
    if(failRead) throw Error('fixture catalog timeout');
    return readLiveConfiguration(proof);
  };
  const pending=await promoteWeeklyActivation(scene.promotion);
  assert.equal(pending.pendingCheck,'configuration');
  assert.equal(scene.counts.observation,1);
  assert.equal(scene.counts.promotions,1);
  failRead=false;
  const recovered=await promoteWeeklyActivation(scene.promotion);
  assert.equal(recovered.state,'weekly_live_verified_pending_closeout');
  assert.deepEqual(await promoteWeeklyActivation(scene.promotion),recovered);
  assert.equal(scene.counts.observation,1);
  assert.equal(scene.counts.promotions,1);
  const chain=await scene.options.journal.read();
  assert.equal(chain.filter(row=>row.payload.event==='nom_b_weekly_observation.verified').length,1);
  assert.equal(chain.filter(row=>row.payload.event==='nom_b_weekly_live.verified').length,1);
});

test('weekly closeout makes one exact configuration edge available to the next release',async t=>{
  const scene=await preparedWeeklyStage(t);
  assert.equal((await promoteWeeklyActivation(scene.promotion)).state,'weekly_live_verified_pending_closeout');
  const {manifest,plan,journal,settingsReceipt}=scene.options;
  const current={sha:manifest.candidate.sha,currentDeploymentId:scene.ready.id,schemaDigest:manifest.previous.schemaDigest,
    configurationDigest:settingsReceipt.configuration.resultingConfigurationDigest,observedAt:'2026-12-14T10:09:20.000Z'};
  const close={manifest,plan,journal,authorizeNativeReview:scene.options.authorizeNativeReview,
    readLiveCompatibility:async()=>current,now:()=>Date.parse('2026-12-14T10:10:00.000Z')};
  const rejected={...close,readLiveCompatibility:async()=>({...current,configurationDigest:'1'.repeat(64)})};
  await assert.rejects(closeWeeklyConfigurationTransition(rejected));
  assert.equal(pendingOperations(await journal.read()).length,1);
  const result=await closeWeeklyConfigurationTransition(close);
  assert.equal(result.state,'weekly_activation_closed');
  const chain=await journal.read();
  assert.equal(chain.at(-1).payload.event,'nom_b_weekly_activation.result');
  assert.deepEqual(pendingOperations(chain),[]);
  const successorPrevious={sha:current.sha,deploymentId:current.currentDeploymentId,configurationDigest:current.configurationDigest,
    schemaDigest:current.schemaDigest};
  const transition=verifyWeeklyConfigurationLineage({manifest,chain,successorPrevious});
  assert.equal(result.transitionDigest,digest(transition));
  assert.equal(transition.previousConfigurationDigest,manifest.previous.configurationDigest);
  assert.equal(transition.configurationDigest,successorPrevious.configurationDigest);
  assert.equal(JSON.stringify(transition).includes(plan.rosterDigest),false);
  assert.throws(()=>verifyWeeklyConfigurationLineage({manifest,chain,successorPrevious:{...successorPrevious,schemaDigest:'9'.repeat(64)}}));
  assert.throws(()=>verifyWeeklyConfigurationLineage({manifest,chain:chain.slice(0,-1),successorPrevious}));
  const forged=structuredClone(chain);
  forged.find(row=>row.payload.event==='nom_b_weekly_configuration.verified').payload.data.settingsDigest='1'.repeat(64);
  assert.throws(()=>verifyWeeklyConfigurationLineage({manifest,chain:forged,successorPrevious}));
  assert.deepEqual(await closeWeeklyConfigurationTransition(close),result);
  assert.equal((await journal.read()).filter(row=>row.payload.event==='release.complete').length,1);
});

test('the weekly label reuses the first verified live stamp after closeout',async t=>{
  const scene=await preparedWeeklyStage(t);
  const result=await promoteWeeklyActivation(scene.promotion);
  assert.equal(result.state,'weekly_live_verified_pending_closeout');
  const {manifest,plan,journal,settingsReceipt}=scene.options;
  const stamp=(await journal.read()).find(row=>row.payload.event==='production.activated')?.payload.data;
  assert.equal(stamp.deploymentId,scene.ready.id);
  assert.equal(stamp.manifestHash,digest(manifest));
  const observedAt=new Date().toISOString();
  await closeWeeklyConfigurationTransition({manifest,plan,journal,authorizeNativeReview:scene.options.authorizeNativeReview,
    readLiveCompatibility:async()=>({sha:manifest.candidate.sha,currentDeploymentId:scene.ready.id,
      configurationDigest:settingsReceipt.configuration.resultingConfigurationDigest,schemaDigest:manifest.previous.schemaDigest,observedAt})});
  const calls=[];
  const label=()=>publishCompletedLabel({manifest,journal,staged:scene.ready,publishReleaseLabel:async value=>calls.push(value)});
  assert.deepEqual(await label(),{status:'published'});
  assert.deepEqual(await label(),{status:'published'});
  assert.deepEqual(calls,[{manifest,...stamp}]);
});

test('notification desktop smoke opens the panel and requires a valid read-only list response', async () => {
  let status = 200, payload = { notifications: [], unreadCount: 0 };
  let panelOpens = true;
  const observed = [];
  const response = {
    url: () => origin + '/api/work-notifications',
    request: () => ({ method: () => 'POST', headers: () => ({ 'x-fcos-function-name': 'workNotificationsList' }) }),
    status: () => status, finished: async () => null, json: async () => payload,
  };
  const page = {
    url: () => origin + '/settings',
    mouse: { move: async (x, y) => { assert.deepEqual([x, y], [400, 20]); observed.push('outside'); } },
    waitForResponse: async predicate => {
      assert.equal(predicate(response), true);
      assert.equal(predicate({ ...response, request: () => ({
        method: () => 'POST', headers: () => ({ 'x-fcos-function-name': 'workNotificationsRead' }),
      }) }), false);
      return response;
    },
    getByRole: (role, selector) => {
      if (role === 'button') {
        assert(selector.name.test('3 unread work notifications'));
        return { click: async () => observed.push('open') };
      }
      assert.equal(role, 'combobox');
      assert.equal(selector.name, 'Filter notification source');
      return { waitFor: async ({ state }) => {
        if (!panelOpens) throw Error('private browser trace');
        observed.push(state);
      } };
    },
  };
  assert.deepEqual(await verifyWorkNotificationsDesktop({ page, origin }), { desktopVerified: true, listReadVerified: true });
  assert.deepEqual(observed, ['outside', 'open', 'visible']);
  panelOpens = false;
  await assert.rejects(verifyWorkNotificationsDesktop({ page, origin }), { code: 'SMOKE_WORK_NOTIFICATIONS_PANEL_NOT_OPEN' });
  panelOpens = true;
  payload = { notifications: [], unreadCount: -1 };
  await assert.rejects(verifyWorkNotificationsDesktop({ page, origin }), /SMOKE_WORK_NOTIFICATIONS_READ_UNVERIFIED/);
  status = 403;
  payload = { notifications: [], unreadCount: 0 };
  await assert.rejects(verifyWorkNotificationsDesktop({ page, origin }), /SMOKE_WORK_NOTIFICATIONS_READ_UNVERIFIED/);
});

test('release label proves both staged identities and only checks the button in authorized Settings', async () => {
  const plan = { ...manifest({ normalRole: true, modules: ['dashboard', 'markets', 'settings'] }), paths: ['api/release-label.js'] };
  const run = (fixture, candidate = plan) => runStagedSmoke({ manifest: candidate, staged, env,
    fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
  const fixture = browserFixture();
  const proof = await run(fixture);
  assert.deepEqual(fixture.observations.labelChecks, [['normal', '/settings']]);
  assert.equal(proof.businessWrites, 0);
  assertSmokeProof(proof, plan, staged);
  for (const role of ['restrictedEvidence', 'normalRoleEvidence']) {
    assert.throws(() => assertSmokeProof({ ...proof, [role]: {} }, plan, staged), { code: 'SMOKE_RELEASE_LABEL_ROLE_REQUIRED' });
  }
  for (const field of ['commit', 'sourceDigest', 'deploymentId', 'buildId']) {
    await assert.rejects(run(browserFixture({ labelOverride: { [field]: 'wrong' } })), { code: 'SMOKE_RELEASE_LABEL_IDENTITY_MISMATCH' });
  }
  await assert.rejects(run(browserFixture({ missingLabelButton: true })), { code: 'SMOKE_BROWSER_BASELINE_RELEASE_LABEL_FAILED' });
  await assert.rejects(run(browserFixture(), { ...plan, selection: { normalRole: false, modules: [] } }),
    { code: 'SMOKE_RELEASE_LABEL_ROLE_REQUIRED' });
});

test('Updates recovery requires the exact candidate, separate journal and pinned quality receipt', async () => {
  const { matchesRoutineRelease, updatesRecoveryId, updatesRecoveryCandidate, routineReporterReleaseId } =
    await import('../scripts/lib/rapid-release/routine-reporter-scope.mjs');
  const { fxBuildAdoptionRunId, sameRecoveredFxBuild } = await import('../scripts/lib/rapid-release/fx-verified-build-adoption.mjs');
  const plan = { releaseId: updatesRecoveryId, candidate: { sha: updatesRecoveryCandidate } };
  assert.notEqual(updatesRecoveryId, routineReporterReleaseId(updatesRecoveryCandidate));
  assert.equal(matchesRoutineRelease(updatesRecoveryCandidate, updatesRecoveryId), true);
  assert.equal(matchesRoutineRelease('1'.repeat(40), updatesRecoveryId), false);
  assert.equal(matchesRoutineRelease(updatesRecoveryCandidate, updatesRecoveryId + '-another'), false);
  assert.equal(fxBuildAdoptionRunId(plan), 49587738995);
  assert.equal(fxBuildAdoptionRunId({ releaseId: routineReporterReleaseId(updatesRecoveryCandidate) }), null);
  assert.equal(sameRecoveredFxBuild({ candidateSha: updatesRecoveryCandidate, qualityPassed: true }, plan), false);
});


test('staged auth reports a fixed FCUNO reauthentication code without exposing response details', async () => {
  const { requireStagedAuthContext } = await import('../scripts/lib/rapid-release/smoke.mjs');
  const origin = 'https://fcos-fixture.vercel.app';
  const url = () => `${origin}/api/functions/authContext`;
  const status = () => 401;
  const body = { code: 'FCUNO_IDENTITY_REAUTHENTICATION_REQUIRED', message: 'private detail' };
  await assert.rejects(requireStagedAuthContext({ url, status, json: async () => body }, origin),
    { code: 'SMOKE_FCUNO_REAUTHENTICATION_REQUIRED', message: 'SMOKE_FCUNO_REAUTHENTICATION_REQUIRED' });
  await assert.rejects(requireStagedAuthContext({ url: () => 'https://elsewhere.example', status,
    json: async () => assert.fail('Unexpected origin response was read') }, origin),
  { code: 'SMOKE_LOGIN_NOT_PROVEN' });
  await assert.rejects(requireStagedAuthContext({ url, status, json: async () => ({ code: 'OTHER' }) }, origin),
    { code: 'SMOKE_LOGIN_NOT_PROVEN' });
  await requireStagedAuthContext({ url, status: () => 200 }, origin);
});


test('one exact FCUNO challenge permits a fresh restricted sign-in on the same staged origin', async () => {
  const fixture = browserFixture({ fcunoChallenges: 1 });
  const proof = await runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory });
  assert.equal(proof.restrictedEvidence.fcunoReauthenticated, true);
  assert.equal(proof.restrictedEvidence.role, 'viewer');
  assert.equal(proof.businessWrites, 0);
  assert.deepEqual(fixture.observations.freshFcunoPrompts, ['login']);
  assert.equal(fixture.observations.contextsClosed, 1);
});

test('a repeated FCUNO challenge never triggers a third sign-in', async () => {
  const fixture = browserFixture({ fcunoChallenges: 2 });
  await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory }),
    { code: 'SMOKE_FCUNO_REAUTHENTICATION_REQUIRED' });
  assert.deepEqual(fixture.observations.freshFcunoPrompts, ['login']);
  assert.equal(fixture.observations.contextsClosed, 1);
});


test('the first-party FCUNO retry must send the pinned issuer a fresh-login prompt', async () => {
  const fixture = browserFixture({ fcunoChallenges: 1, missingFreshPrompt: true });
  await assert.rejects(runStagedSmoke({ manifest: manifest(), staged, env, fetchImpl: publicFetch(), browserFactory: fixture.browserFactory }),
    { code: 'SMOKE_FCUNO_FRESH_PROMPT_REQUIRED' });
  assert.deepEqual(fixture.observations.freshFcunoPrompts, ['none']);
});
