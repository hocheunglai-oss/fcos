import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { extname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const [controllerPath, artifactPath, reportPath] = process.argv.slice(2);
assert.ok(controllerPath && artifactPath && reportPath, 'Expected controller, artifact and report paths.');
const controller = resolve(controllerPath);
const artifact = resolve(artifactPath);
const output = resolve(artifact, 'candidate/.vercel/output');
const staticRoot = resolve(output, 'static');
const location = relative => pathToFileURL(resolve(controller, relative)).href;
const { chromium } = await import(location('node_modules/playwright/index.mjs'));
const { stagedBrowserRequestAllowed } = await import(location('scripts/lib/rapid-release/smoke.mjs'));
const { MODULE_SURFACES } = await import(location('scripts/lib/rapid-release/normal-role-readers.mjs'));
const { digest, validateManifest } = await import(location('scripts/lib/rapid-release/contract.mjs'));
const { assertBuildReceipt } = await import(location('scripts/lib/rapid-release/engine.mjs'));
const { assertBuildArtifact } = await import(location('scripts/lib/rapid-release/build.mjs'));
const required = {
  candidate: 'cfc000d18e492c6cff095ea8afc177b56bdb098c',
  controller: '5b99ffc6e39200082053a180f5250ab98911ca14',
  manifest: '0df2902502a9f7c4913edb81395b523a7c314b8dc71a8eedeadbc68f8fe423dc',
  output: 'd15f06f802e2816cb7f9e183723168348dc97e51433507d020260c7f5887d258',
  run: 47260379988,
  artifact: 15806179170,
};
assert.equal(execFileSync('git', ['rev-parse', 'HEAD'], { cwd: controller, encoding: 'utf8' }).trim(), required.controller);
const manifest = JSON.parse(await readFile(resolve(artifact, 'manifest.json'), 'utf8'));
const build = JSON.parse(await readFile(resolve(artifact, 'build.json'), 'utf8'));
validateManifest(manifest);
assert.equal(manifest.controllerSha, required.controller);
assert.equal(manifest.candidate.sha, required.candidate);
assert.equal(digest(manifest), required.manifest);
assert.equal(build.artifactDigest, required.output);
assertBuildReceipt(build, manifest);
assertBuildArtifact(resolve(artifact, 'candidate'), build, manifest);
const version = JSON.parse(await readFile(resolve(staticRoot, 'app-version.json'), 'utf8'));
const { default: releaseIdentity } = await import(pathToFileURL(resolve(output, 'functions/api/release-identity.func/api/release-identity.js')).href);
const origin = 'https://fcos-rehearsal.invalid';
const releaseHeaders = {};
let runtimeIdentity;
const identityResponse = { setHeader(name, value) { releaseHeaders[name.toLowerCase()] = value; }, end(body) { runtimeIdentity = JSON.parse(body); } };
await releaseIdentity({ method: 'GET', headers: { host: 'fcos-rehearsal.invalid' } }, identityResponse);
assert.equal(identityResponse.statusCode, 200);
assert.deepEqual(runtimeIdentity, { schemaVersion: 1, commit: version.commit, buildId: version.buildId, sourceDigest: version.sourceDigest });
assert.deepEqual([version.commit, version.buildId, version.sourceDigest], [manifest.candidate.sha, manifest.build.buildId, manifest.candidate.sourceDigest]);
assert.equal(releaseHeaders['x-fcos-handler-mutation'], '0');

const user = { id: '20b9aece-024f-4497-93fa-de06d8afa8c7', email: 'rehearsal@example.invalid',
  aud: 'authenticated', role: 'authenticated', active: true, full_name: 'Synthetic Rehearsal', app_metadata: {}, user_metadata: {} };
const expiry = Math.floor(Date.now() / 1000) + 7200;
const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
const { fcosConnectionIdentifier } = await import(location('config/fcosConnections.js'));
const storageKey = 'sb-' + fcosConnectionIdentifier('supabase', 'Project ref') + '-auth-token';
const session = { access_token: [encode({ alg: 'HS256', typ: 'JWT' }),
  encode({ sub: user.id, session_id: user.id, exp: expiry }), 'local-rehearsal-only'].join('.'),
  refresh_token: 'never-sent-synthetic-rehearsal', expires_in: 7200, expires_at: expiry, token_type: 'bearer', user };
const mime = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml' };
const fixtures = [
  { name: 'normal_role_module_shells', matrix: true, manager: true, available: false },
  { name: 'staging_finance_manager', manager: true, available: false },
  { name: 'staging_dashboard_viewer', manager: false, available: false },
  { name: 'restricted_role', manager: false, available: false, restricted: true },
  { name: 'enabled_finance_positive_control', manager: true, available: true },
];
const browser = await chromium.launch({
  headless: true,
  env: Object.fromEntries(['HOME', 'PATH', 'TMPDIR', 'TMP', 'TEMP'].filter(key => process.env[key]).map(key => [key, process.env[key]])),
  args: ['--proxy-server=http://127.0.0.1:1', '--host-resolver-rules=MAP * ~NOTFOUND', '--disable-background-networking'],
});
const observations = [];
const began = performance.now();
try {
  for (const fixture of fixtures) {
    const context = await browser.newContext({ viewport: { width: 1440, height: 950 }, serviceWorkers: 'block', acceptDownloads: false });
    try {
      const calls = [];
      const mutations = [];
      const pageErrors = [];
      const blockedOrigins = new Map();
      const assertVisible = locator => locator.waitFor({ state: 'visible', timeout: 4500 });
      await context.addInitScript(({ key, value, expected }) => {
        if (location.origin === expected) localStorage.setItem(key, JSON.stringify(value));
      }, { key: storageKey, value: session, expected: origin });
      await context.routeWebSocket('**/*', socket => socket.close());
      // Fulfill or deny every browser request. The rehearsal never forwards traffic to a provider.
      await context.route('**/*', async route => {
        const request = route.request();
        const url = new URL(request.url());
        if (url.origin !== origin) {
          blockedOrigins.set(url.hostname, (blockedOrigins.get(url.hostname) || 0) + 1);
          return route.abort('blockedbyclient');
        }
        const send = (json, status = 200) => route.fulfill({ status, json });
        if (url.pathname === '/api/release-identity') return send(runtimeIdentity);
        if (url.pathname.startsWith('/api/functions/') || url.pathname === '/api/work-notifications') {
          const handler = url.pathname.split('/').at(-1);
          const allowed = stagedBrowserRequestAllowed(request, { origin, normal: !fixture.restricted, credentials: {} });
          let pagePath = '';
          try { pagePath = new URL(request.frame().url()).pathname; } catch { /* The request may be ending with its navigation. */ }
          calls.push({ handler, allowed, pagePath });
          if (!allowed && !(fixture.available && handler === 'companyFxRangeSuggestions')) {
            if (/save|update|delete|approve|publish|write|setthreshold/i.test(handler)) mutations.push(handler);
            return send({ error: 'Outside the local read fixture' }, 403);
          }
          if (handler === 'authContext') return send({
            user: { ...user, user_type: fixture.matrix ? 'administrator' : fixture.manager ? 'finance' : 'viewer', read_only_ci: fixture.restricted === true },
            moduleAccess: fixture.matrix ? Object.fromEntries(manifest.moduleInventory.map(module => [module.id, true]))
              : fixture.restricted ? { dashboard: true, markets: true }
              : { dashboard: true, markets: true, settings: true, ...(fixture.manager ? { admin: true } : {}) },
            capabilities: { financial_report_settings_manage: fixture.manager },
            deploymentCapabilities: { mutationsAllowed: fixture.available },
          });
          if (handler === 'hedgeDeskEntity') {
            const action = request.postDataJSON()?.action;
            return send({ data: action === 'snapshot'
              ? { physicals: [], swaps: [], expiryAutomation: { readOnly: true } } : [] });
          }
          if (handler === 'masterContractsList') return send({ contracts: [], setting: { featureEnabled: false, canManage: false } });
          if (handler === 'financeSettingsGet') return send({
            settings: { annualInterestRatePct: 5, bankChargesUsd: { UBS: 12, DBS: 16 }, revision: 1 },
            permissions: { canManageSettings: fixture.manager }, tradeFxRangesAvailable: fixture.available,
          });
          if (handler === 'companyFxRangeSuggestions') return send({
            market: { benchmarks: {
              'EUR/USD': { status: 'available', rate: '1.15', observationDate: '2026-11-27' },
              'USD/HKD': { status: 'stale', rate: '7.8', observationDate: '2026-11-23', calculation: 'derived_cross' },
            } },
            threshold: { thresholdPercent: '0.5', revision: 1 },
          });
          return send({ items: [], notifications: [], data: [], rows: [], accounts: [], payments: [], users: [], buyers: [], recentStems: [], terms: [] });
        }
        if (url.pathname.startsWith('/api/')) return send({ error: 'Not present in the read-only rehearsal' }, 403);
        if (request.method() !== 'GET') {
          mutations.push(url.pathname);
          return send({ error: 'Method denied by local fixture' }, 405);
        }
        const isAsset = url.pathname.startsWith('/assets/') || ['/app-version.json', '/favicon.svg', '/manifest.json'].includes(url.pathname);
        if (request.resourceType() !== 'document' && !isAsset) return route.abort('blockedbyclient');
        const path = resolve(staticRoot, isAsset ? '.' + url.pathname : 'index.html');
        assert.ok(path.startsWith(staticRoot + '/'));
        return route.fulfill({ status: 200, contentType: mime[extname(path)] || 'application/octet-stream', body: await readFile(path) });
      });
      const page = await context.newPage();
      page.on('pageerror', error => pageErrors.push(error.message));
      const cases = [];
      if (fixture.matrix) {
        const modules = [...manifest.moduleInventory];
        const markets = modules.findIndex(module => module.id === 'markets');
        assert.ok(markets >= 0, 'Markets module is missing from the exact manifest.');
        modules.unshift(...modules.splice(markets, 1));
        for (const selected of modules) {
          const { id } = selected;
          const path = MODULE_SURFACES[id]?.route ?? selected.path;
          const before = calls.length;
          await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
          const heading = MODULE_SURFACES[id]?.heading ?? { dashboard: /Dashboard/i, markets: /Markets/i }[id];
          assert.ok(heading, 'Missing module fixture heading for ' + id);
          try {
            await assertVisible(page.getByRole('heading', { name: heading }).first());
          } catch (error) {
            throw new Error('Module shell ' + id + ' did not render: ' + await page.getByRole('heading', { level: 1 }).allTextContents(), { cause: error });
          }
          cases.push({ id, path, requests: calls.slice(before).map(call => call.handler) });
        }
      } else if (fixture.restricted) {
        const paths = [...new Set(manifest.moduleInventory
          .filter(module => !['dashboard', 'markets'].includes(module.id))
          .map(module => MODULE_SURFACES[module.id]?.route ?? module.path))];
        for (const path of paths) {
          await page.goto(origin + path, { waitUntil: 'domcontentloaded' });
          await assertVisible(page.getByRole('heading', { name: /^Access denied$/i }));
          cases.push(path);
        }
      } else {
        const financeRead = page.waitForResponse(response => response.url() === origin + '/api/functions/financeSettingsGet', { timeout: 7500 });
        await page.goto(origin + '/settings?section=finance', { waitUntil: 'domcontentloaded' });
        assert.equal((await financeRead).status(), 200);
        const field = page.getByLabel('Annual financing rate (%)');
        await assertVisible(field);
        assert.equal(await field.inputValue(), '5.00');
        assert.equal(await field.isEnabled(), fixture.manager);
        const card = page.getByRole('heading', { name: 'Trade FX rates', exact: true });
        if (fixture.available) {
          await assertVisible(card);
          await assertVisible(page.getByRole('button', { name: 'Use EUR/USD suggestion' }));
          await assertVisible(page.getByText('Stale', { exact: true }));
        } else {
          await page.getByRole('button', { name: 'Refresh Finance settings' }).click();
          await page.waitForFunction(() => document.querySelector('#annual-financing-rate')?.value === '5.00');
          assert.equal(await card.count(), 0);
        }
        cases.push('/settings?section=finance');
      }
      assert.equal(calls.some(call => call.handler === 'authContext' && call.allowed), true);
      assert.equal(calls.some(call => call.handler === 'companyFxRangeSuggestions'), fixture.available);
      if (!fixture.restricted) assert.ok(calls.some(call => call.handler === 'financeSettingsGet' && call.allowed));
      const deniedHandlers = [...new Set(calls.filter(call => !call.allowed).map(call => call.handler))];
      if (fixture.matrix) assert.ok(deniedHandlers.every(handler => handler === 'marketBookContext'), deniedHandlers.join(','));
      else assert.deepEqual(deniedHandlers, fixture.available ? ['companyFxRangeSuggestions'] : []);
      assert.deepEqual(mutations, []);
      assert.deepEqual(pageErrors, []);
      observations.push({ scenario: fixture.name, paths: cases, functionRequests: calls, blockedExternalRequests: [...blockedOrigins.values()].reduce((a, b) => a + b, 0) });
    } finally { await context.close(); }
  }
} finally { await browser.close(); }
const report = { qualification: 'isolated_staging_rehearsal', promotable: false, sourceRunId: required.run, artifactId: required.artifact,
  manifestHash: required.manifest, artifactDigest: required.output, runtimeIdentity, observedAt: new Date().toISOString(),
  elapsedMs: Math.round(performance.now() - began), externalRequestsForwarded: 0, businessWrites: 0, observations };
await writeFile(resolve(reportPath), JSON.stringify(report, null, 2) + '\n', { mode: 0o600 });
console.log(JSON.stringify({ scenarios: observations.map(({ scenario, paths }) => [scenario, paths.length]), elapsedMs: report.elapsedMs }));
