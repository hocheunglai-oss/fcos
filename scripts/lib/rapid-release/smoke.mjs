import { verifyDashboardSelectedYearDesktop } from './dashboard-selected-year-smoke.mjs';
import { verifyDashboardGpAxisDesktop } from './dashboard-gp-axis-smoke.mjs';
import { verifyDashboardExpectedProfitDesktop } from './dashboard-expected-profit-smoke.mjs';
import { releaseListDesktopRoute, releaseListReadPath, verifyReleaseListDesktop } from './release-list-smoke.mjs';
import { verifyDashboardGrossProfitChart } from './dashboard-gross-profit-smoke.mjs';
import { assertWeeklyActivationStage } from './nom-b-weekly-activation/activation-stage-admission.mjs';
import { verifyStagedWeeklyRuntime } from './nom-b-weekly-activation/runtime-smoke-evidence.mjs';
import { fixedExtraCostStemId, fixedExtraCostStemRoute, verifyFixedExtraCostDesktop } from './fixed-extra-cost-smoke.mjs';
import { assertAiModelAccessProof } from './ai-model-access-proof.mjs';
import { verifyOutlookStartupDelivery } from './outlook-startup-release.mjs';
import { usesContractRegister, isAiModelCatalogContinuation, requiresWorkNotificationsSmoke, requiresDashboardExpectedProfitSmoke, requiresDashboardGpAxisSmoke, requiresDashboardSelectedYearSmoke, requiresWeeklyOutcomeSmoke, requiresStaffPaymentStageBinding, requiresMonthlyOfficeWorkbookSmoke, requiresReleaseListSmoke, isDashboardReporterContinuation, isFixedExtraCostContinuation } from './trade-fx-runtime-profile.mjs';
import { unzipSync, strFromU8 } from 'fflate';
import { isFxBuildAdoption } from './fx-verified-build-adoption.mjs';
import { collectTradeFxStagedDenials } from './trade-fx-runtime-profile.mjs';
import { isReadOnlyHedgeDeskAction } from '../../../api/_deploymentReadActions.js';
import { mkdtemp, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { FCOS_CONNECTION_POLICY, fcosConnectionIdentifier } from '../../../config/fcosConnections.js';
import { FCOS_READ_ONLY_CI } from '../../../config/fcosCiIdentity.js';
import { BASELINE_NAVIGATION_CATEGORIES, READ_ONLY_CI_HANDLERS, isReadOnlyMarketAction, CI_DENIAL_PROBES } from './smoke-policy.mjs';
import { canonicalFcosE2eCandidateUrl } from '../../verify-e2e-candidate.mjs';
import { candidateAuthenticationState, writePrivateE2eState, removePrivateE2eState } from '../../e2e-private-state.mjs';
import { candidateProtectionState } from '../../e2e-protection-state.mjs';
import { digest, requiresCompanyFxHistorySmoke, requiresSupplierBucketSmoke, requiresGroupedPetroleumSmoke,
  requiresTradingFxSmoke, requiresExistingDraftSmoke } from './contract.mjs';
import { hasTradingFxSigningLocator } from './trading-fx-signing-config.mjs';
import { MODULE_READERS as moduleReaders, MODULE_SURFACES, NORMAL_NAVIGATION_READS, moduleReadBody, moduleReaderPayloadVerified as modulePayloadVerified } from './normal-role-readers.mjs';

const issuer = new URL(FCOS_CONNECTION_POLICY.integrations.fcunoIdentityFederation.issuer).origin;
const canonicalOrigin = new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).origin;
const supabaseOrigin = `https://${fcosConnectionIdentifier('supabase', 'Project ref')}.supabase.co`;
const baselineModules = ['dashboard', 'markets'];
const aiSettingsRoute = '/settings?section=ai';
const normalReadHandlers = new Set([...READ_ONLY_CI_HANDLERS, ...NORMAL_NAVIGATION_READS, ...Object.values(moduleReaders).map(reader => reader.path.split('/').pop())]);
const readHandlers = new Set(READ_ONLY_CI_HANDLERS);
const unsafeControl = /(?:create|update|delete|save|submit|approve|apply|sync|send|upload|execute|cancel|promote|write|mutation|refresh|reconcil|retry|resume|recover|finaliz|publish|process|rebuild|repair|reset|import|dispatch|trigger|invalidate|persist|rotate|provision)/i;
const exactKeys = (value, keys) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === keys.length && keys.every(key => Object.hasOwn(value, key));
const fail = code => Object.assign(new Error(code), { code });
function requireFact(value, code) { if (!value) throw fail(code); }
function exactPrompt(url) {
  const prompts = url.searchParams.getAll('prompt');
  return prompts.length === 1 && prompts[0] === 'login';
}

export async function requireStagedAuthContext(response, origin) {
  requireFact(response.url() === `${origin}/api/functions/authContext`, 'SMOKE_LOGIN_NOT_PROVEN');
  if (response.status() === 401) {
    const body = await response.json().catch(() => null);
    if (body?.code === 'FCUNO_IDENTITY_REAUTHENTICATION_REQUIRED') {
      throw fail('SMOKE_FCUNO_REAUTHENTICATION_REQUIRED');
    }
  }
  requireFact(response.status() === 200, 'SMOKE_LOGIN_NOT_PROVEN');
}

const unique = values => [...new Set(values)].sort();

function binding(manifest, staged) {
  requireFact(manifest?.targets?.repository === fcosConnectionIdentifier('github', 'Repository')
    && manifest.targets.projectId === fcosConnectionIdentifier('vercel', 'Project ID')
    && manifest.targets.teamId === fcosConnectionIdentifier('vercel', 'Team ID')
    && manifest.targets.origin === canonicalOrigin && manifest.targets.supabaseProject === fcosConnectionIdentifier('supabase', 'Project ref'), 'SMOKE_TARGET_MISMATCH');
  requireFact(/^dpl_[A-Za-z0-9]+$/.test(staged?.id || '') && staged.target === 'production'
    && staged.sha === manifest.candidate?.sha && /^[a-f0-9]{40}$/.test(staged.sha)
    && /^[a-f0-9]{64}$/.test(manifest.candidate?.sourceDigest || '')
    && staged.buildId === manifest.build?.buildId && /^[a-zA-Z0-9._:-]{1,160}$/.test(staged.buildId || ''), 'SMOKE_DEPLOYMENT_BINDING_MISMATCH');
  return canonicalFcosE2eCandidateUrl(staged.url);
}

// A correctly bound request without an assertion reaches the handler's JSON
// authentication denial. A missing runtime manifest binding returns 404.
export async function checkStaffPaymentStageBinding({ manifest, staged, fetchImpl, bypass }) {
  const origin = binding(manifest, staged);
  const manifestHash = digest(manifest);
  requireFact(requiresStaffPaymentStageBinding(manifest) && staged.manifestHash === manifestHash
    && (!bypass || /^[a-zA-Z0-9]{32}$/u.test(bypass)), 'STAFF_PAYMENT_STAGE_BINDING_INVALID');
  const response = await fetchImpl(new URL('/api/internal/staff-payment-readiness', origin), {
    method: 'POST', redirect: 'error', credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(20000),
    headers: { 'content-type': 'application/json', ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}) },
    body: JSON.stringify({ version: 1, purpose: 'staff-payment-readiness', deploymentId: staged.id,
      buildId: staged.buildId, manifestHash }),
  });
  requireFact(response.status === 401 && response.headers.get('content-type')?.includes('application/json'),
    'STAFF_PAYMENT_STAGE_BINDING_UNVERIFIED');
  const body = await response.json();
  requireFact(exactKeys(body, ['ok']) && body.ok === false, 'STAFF_PAYMENT_STAGE_BINDING_UNVERIFIED');
  return { deploymentId: staged.id, manifestHash, httpStatus: 401 };
}

async function publicJson(url, { fetchImpl, bypass, expectedStatus = 200 }) {
  let response;
  try {
    response = await fetchImpl(url, { method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit',
      headers: { accept: 'application/json', ...(bypass ? { 'x-vercel-protection-bypass': bypass } : {}) }, signal: AbortSignal.timeout(20000) });
  } catch { throw Object.assign(fail('SMOKE_BOUND_READ_FAILED'), { readKind: 'transport' }); }
  const status = Number.isInteger(response?.status) && response.status >= 100 && response.status <= 599 ? response.status : undefined;
  if (status !== expectedStatus || response.redirected || (response.url && response.url !== url)) {
    throw Object.assign(fail('SMOKE_BOUND_READ_FAILED'), { readKind: 'response', httpStatus: status });
  }
  try { return await response.json(); }
  catch { throw Object.assign(fail('SMOKE_BOUND_READ_FAILED'), { readKind: 'body', httpStatus: status }); }
}
async function verifyIdentity(origin, manifest, fetchImpl, bypass, setProbe = () => {}) {
  setProbe('runtime_identity');
  const receipt = await publicJson(`${origin}/api/release-identity`, { fetchImpl, bypass });
  requireFact(receipt?.schemaVersion === 1 && receipt.buildId === manifest.build.buildId && receipt.commit === manifest.candidate.sha
    && receipt.sourceDigest === manifest.candidate.sourceDigest, 'SMOKE_RUNTIME_IDENTITY_MISMATCH');
  setProbe('static_identity');
  const version = await publicJson(`${origin}/app-version.json`, { fetchImpl, bypass });
  requireFact(version?.buildId === receipt.buildId && version.commit === receipt.commit
    && (version.sourceDigest || version.provenance?.sourceDigest) === receipt.sourceDigest, 'SMOKE_STATIC_RUNTIME_IDENTITY_MISMATCH');
}

function safeBody(value, depth = 0) {
  if (depth > 8) return false;
  if (value === null || ['string', 'boolean'].includes(typeof value)) return true;
  if (typeof value === 'number') return Number.isFinite(value);
  if (Array.isArray(value)) return value.length <= 1000 && value.every(item => safeBody(item, depth + 1));
  if (!value || typeof value !== 'object' || Object.getPrototypeOf(value) !== Object.prototype) return false;
  return Object.entries(value).every(([key, item]) => !['__proto__', 'prototype', 'constructor'].includes(key)
    && !unsafeControl.test(key.replace(/[^a-z0-9]/gi, '')) && safeBody(item, depth + 1));
}
function bodyOf(request) { try { return JSON.parse(request.postData() || '{}'); } catch { return null; } }
function optionalReadExclusion(url, request) {
  if (request.method() !== 'GET' || url.protocol !== 'https:' || url.username || url.password) return null;
  const type = request.resourceType();
  if (url.origin === issuer) {
    if (type === 'image' && url.pathname === '/_next/image'
      && ['q,url,w', 'dpl,q,url,w'].includes([...url.searchParams.keys()].sort().join(','))) return 'issuer_images';
    if (['fetch', 'xhr'].includes(type) && ['/', '/admin'].includes(url.pathname)
      && /^\?_rsc=[A-Za-z0-9_-]+$/.test(url.search)) return 'issuer_prefetch';
    if (['fetch', 'xhr'].includes(type) && url.pathname === '/api/parser-reports'
      && [...url.searchParams.keys()].length === 3) return 'issuer_parser_reports';
    if (['fetch', 'xhr'].includes(type) && url.pathname === '/api/admin/dashboard-swatches'
      && !url.search) return 'issuer_dashboard_swatches';
  }
  if (url.origin === 'https://s3.tradingview.com' && type === 'script'
    && url.pathname === '/external-embedding/embed-widget-market-overview.js'
    && !url.search) return 'market_overview_embed';
  return null;
}
// Protected harness policy is independent of candidate dispatch metadata. The
// two issuer auth routes are the pinned FCUNO source's existing login contract.
// This candidate precedes the first publication. A generic 404, auth error or new snapshot requires review.
export async function verifyUnpublishedWeeklyDesktop({ page, origin }) {
  const route = origin + '/missing-nom-b/weekly';
  const [response] = await Promise.all([
    page.waitForResponse(r => r.url() === origin + '/api/functions/missingNomBWeeklySnapshot'
      && r.request().method() === 'POST', { timeout:30000 }),
    page.goto(route, { waitUntil:'domcontentloaded', timeout:30000 }),
  ]);
  requireFact(response.status() === 404 && await response.finished() === null && page.url() === route,
    'SMOKE_WEEKLY_READ_UNVERIFIED');
  const result = await response.json();
  requireFact(result?.code === 'NOM_B_WEEKLY_NOT_FOUND' && result.message === 'No weekly report has been published.'
    && !Object.hasOwn(result, 'snapshot') && !Object.hasOwn(result, 'data'), 'SMOKE_WEEKLY_OUTCOME_UNVERIFIED');
  await page.getByRole('heading', { name:'Weekly Missing Nom B report', exact:true }).waitFor({ state:'visible', timeout:30000 });
  await page.getByLabel('Week commencing Monday', { exact:true }).waitFor({ state:'visible', timeout:30000 });
  await page.getByRole('alert').filter({ hasText:result.message }).waitFor({ state:'visible', timeout:30000 });
  return { desktopVerified:true, unpublishedVerified:true };
}

// Opening the global panel refreshes only the default, read-only notification list.
export async function verifyWorkNotificationsDesktop({ page, origin }) {
  const bell = page.getByRole('button', { name: /^(?:\d+ unread )?work notifications$/i });
  // Approach from outside the sidebar, including when captions expand on hover.
  await page.mouse.move(400, 20);
  const [response] = await Promise.all([
    page.waitForResponse(result => result.url() === origin + '/api/work-notifications'
      && result.request().method() === 'POST'
      && result.request().headers()['x-fcos-function-name'] === 'workNotificationsList', { timeout: 30000 })
      .catch(() => { throw fail('SMOKE_WORK_NOTIFICATIONS_LIST_RESPONSE_MISSING'); }),
    bell.click({ timeout: 30000 })
      .catch(() => { throw fail('SMOKE_WORK_NOTIFICATIONS_BELL_UNAVAILABLE'); }),
  ]);
  requireFact(response.status() === 200 && await response.finished() === null && new URL(page.url()).origin === origin,
    'SMOKE_WORK_NOTIFICATIONS_READ_UNVERIFIED');
  const data = await response.json().catch(() => { throw fail('SMOKE_WORK_NOTIFICATIONS_READ_UNVERIFIED'); });
  requireFact(Array.isArray(data?.notifications) && !data.error && Number.isSafeInteger(data.unreadCount)
    && data.unreadCount >= 0, 'SMOKE_WORK_NOTIFICATIONS_READ_UNVERIFIED');
  await page.getByRole('combobox', { name: 'Filter notification source', exact: true })
    .waitFor({ state: 'visible', timeout: 30000 })
    .catch(() => { throw fail('SMOKE_WORK_NOTIFICATIONS_PANEL_NOT_OPEN'); });
  return { desktopVerified: true, listReadVerified: true };
}

export function stagedBrowserRequestAllowed(request, { origin, credentials, normal = false, monthlyOfficeYear, manifest, releaseListRequired = false }) {
  try {
    const url = new URL(request.url()), method = request.method(), type = request.resourceType();
    if (url.protocol !== 'https:' || url.username || url.password || url.pathname.includes('%')) return false;
    const staticResource = ['script', 'stylesheet', 'image', 'font'].includes(type);
    if (url.origin === origin) {
      if (url.pathname === '/missing-nom-b/weekly' || url.pathname === '/api/functions/missingNomBWeeklySnapshot') {
        if (!normal || !manifest || !requiresWeeklyOutcomeSmoke(manifest) || url.search) return false;
        if (url.pathname === '/missing-nom-b/weekly') return method === 'GET' && type === 'document';
        return method === 'POST' && ['fetch', 'xhr'].includes(type) && request.postData() != null
          && !Object.hasOwn(request.headers(), 'x-fcos-function-name') && Boolean(exactKeys(bodyOf(request), []));
      }
      if (url.pathname === releaseListReadPath) {
        const headers = request.headers();
        const body = bodyOf(request);
        return releaseListRequired && normal && method === 'POST' && !url.search && ['fetch','xhr'].includes(type)
          && headers['x-fcos-function-name'] === 'releaseList' && exactKeys(body,['action']) && body.action === 'list';
      }
      if (url.pathname + url.search === aiSettingsRoute) return isAiModelCatalogContinuation(manifest)
        && normal && method === 'GET' && type === 'document';
      if (url.pathname + url.search === releaseListDesktopRoute) return releaseListRequired && normal
        && method === 'GET' && type === 'document';
      if (url.pathname === fixedExtraCostStemRoute) {
        return normal && isFixedExtraCostContinuation(manifest) && method === 'GET' && type === 'document' && !url.search;
      }
      if (url.pathname.startsWith('/api/functions/')) {
        const name = url.pathname.split('/').pop(), body = bodyOf(request);
        if (name === 'stemWorkspaceActivity') {
          return normal && isFixedExtraCostContinuation(manifest) && method === 'POST' && !url.search
            && ['fetch', 'xhr'].includes(type) && exactKeys(body, ['stemId']) && body.stemId === fixedExtraCostStemId;
        }
        if (name === 'marketAssistantSettingsGet') return normal && isAiModelCatalogContinuation(manifest)
          && method === 'POST' && !url.search && ['fetch', 'xhr'].includes(type) && exactKeys(body, []);
        if (name === 'dashboardMonthlyOfficeReportExport') return normal && method === 'POST' && !url.search
          && ['fetch', 'xhr'].includes(type) && requiresMonthlyOfficeWorkbookSmoke(manifest) && Number.isInteger(monthlyOfficeYear)
          && exactKeys(body, ['year']) && body.year === monthlyOfficeYear;
        if (name === 'hedgeDeskEntity') return normal && method === 'POST' && !url.search && isReadOnlyHedgeDeskAction(body) && (body.action === 'snapshot'
            || body.action === 'list' && body.entity === 'AppConfig' && body.sort === '-created_date' && body.limit === 1000);
        if (name === 'masterContractDetail') return normal && method === 'POST' && !url.search
          && exactKeys(body, ['contractId', 'includeLive', 'force'])
          && /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i.test(body.contractId)
          && body.includeLive === true && body.force === false;
        if (name === 'xeroFinancialSyncLatest') return normal && method === 'POST' && !url.search && exactKeys(body, []);
        if (normal && name === 'xeroPortalStatus' && exactKeys(body, ['forceRefresh'])) return method === 'POST' && !url.search && body.forceRefresh === false;
        return method === 'POST' && !url.search && safeBody(body)
          && ((normal ? normalReadHandlers : readHandlers).has(name) || name === 'hedgeMarkets' && isReadOnlyMarketAction(body));
      }
      if (url.pathname === '/api/work-notifications') {
        const headers = Object.fromEntries(Object.entries(request.headers()).map(([key, value]) => [key.toLowerCase(), value]));
        const body = bodyOf(request);
        return method === 'POST' && !url.search && headers['x-fcos-function-name'] === 'workNotificationsList'
          && exactKeys(body, ['limit', 'state', 'source']) && Number.isSafeInteger(body.limit) && body.limit >= 10 && body.limit <= 100
          && body.state === 'active' && body.source === 'all';
      }
      if (['/api/release-label', '/api/app-version-history'].includes(url.pathname)) return method === 'GET' && !url.search && ['fetch', 'xhr'].includes(type) && !request.postData();
      if (url.pathname.startsWith('/api/')) return method === 'GET' && url.pathname === '/api/release-identity' && !url.search;
      if (url.pathname === '/app-version.json' && ['fetch', 'xhr'].includes(type)
        && /^\?t=\d{13}$/.test(url.search)) return method === 'GET';
      const loginQuery = url.pathname === '/login' && url.search === '?federated=1';
      if (normal && type === 'document' && Object.values(MODULE_SURFACES).some(surface => `${url.pathname}${url.search}` === surface.route)) return method === 'GET';
      return method === 'GET' && (!url.search || loginQuery) && (type === 'document' && ['/', '/login', '/markets', '/settings', '/email-router'].includes(url.pathname)
        || staticResource && /^\/(?:assets\/|favicon\.|manifest\.)/.test(url.pathname)
        || ['/app-version.json', '/manifest.json'].includes(url.pathname));
    }
    if (url.origin === issuer) {
      if (url.pathname === '/api/admin/login') {
        const body = bodyOf(request);
        return method === 'POST' && ['fetch', 'xhr'].includes(type) && !url.search && exactKeys(body, ['username', 'password'])
          && body.username === credentials.email && body.password === credentials.password;
      }
      if (url.pathname === '/api/admin/session') return method === 'GET' && ['fetch', 'xhr'].includes(type) && !url.search;
      return method === 'GET' && (type === 'document' && ['/admin', '/api/oidc/authorize'].includes(url.pathname)
        || staticResource && /^(?:\/(?:assets\/|_next\/static\/|favicon\.)|\/[^?]+\.(?:png|svg|jpg|webp|woff2?|css|js|ico)$)/.test(url.pathname));
    }
    if (url.origin === supabaseOrigin) {
      if (method === 'OPTIONS' && url.pathname === '/auth/v1/user' && !url.search) {
        const headers = Object.fromEntries(Object.entries(request.headers()).map(([key, value]) => [key.toLowerCase(), value]));
        const requested = String(headers['access-control-request-headers'] || '').toLowerCase().split(',').map(value => value.trim()).filter(Boolean);
        return headers.origin === origin && headers['access-control-request-method'] === 'GET' && requested.length > 0
          && requested.every(value => ['apikey', 'authorization', 'x-client-info', 'x-supabase-api-version'].includes(value));
      }
      if (method !== 'GET') return false; // Includes every RPC, write and refresh token exchange.
      if (url.pathname === '/auth/v1/user') return !url.search;
      if (url.pathname === '/auth/v1/authorize') return url.searchParams.get('provider') === FCOS_READ_ONLY_CI.provider
        && url.searchParams.get('redirect_to') === `${origin}/login?federated=1`;
      return url.pathname === '/auth/v1/callback';
    }
    return false;
  } catch { return false; }
}

function credentialsFor(env, normal) {
  if (!normal) {
    requireFact(env.FCOS_AUTH_E2E_ENABLED === 'true' && String(env.FCOS_E2E_EMAIL || '').trim().toLowerCase() === FCOS_READ_ONLY_CI.email
      && typeof env.FCOS_E2E_PASSWORD === 'string' && env.FCOS_E2E_PASSWORD.length > 0, 'GOVERNED_CI_CREDENTIALS_MISSING');
    return { email: FCOS_READ_ONLY_CI.email, password: env.FCOS_E2E_PASSWORD, role: 'viewer' };
  }
  const email = String(env.FCOS_RAPID_NORMAL_EMAIL || '').trim().toLowerCase();
  const approved = String(env.FCOS_RAPID_NORMAL_APPROVED_EMAIL || env.FCOS_NORMAL_ROLE_APPROVED_EMAIL || '').trim().toLowerCase();
  const role = env.FCOS_RAPID_NORMAL_EXPECTED_ROLE || env.FCOS_HOSTED_NORMAL_EXPECTED_ROLE;
  requireFact(email && email !== FCOS_READ_ONLY_CI.email && email === approved && typeof env.FCOS_RAPID_NORMAL_PASSWORD === 'string'
    && env.FCOS_RAPID_NORMAL_PASSWORD.length > 0 && typeof role === 'string' && /^[a-z_]{2,40}$/.test(role), 'NORMAL_ROLE_COVERAGE_MISSING');
  return { email, password: env.FCOS_RAPID_NORMAL_PASSWORD, role };
}
function assertIdentity(auth, credentials, normal, modules) {
  const user = auth?.user;
  requireFact(user?.active === true && String(user.email || '').toLowerCase() === credentials.email && user.user_type === credentials.role, 'SMOKE_AUTHORIZATION_IDENTITY_MISMATCH');
  if (normal) requireFact(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(user.id || '')
    && user.read_only_ci === false && modules.every(module => auth.moduleAccess?.[module] === true), 'NORMAL_ROLE_MODULE_COVERAGE_MISSING');
  else {
    const allowed = Object.entries(auth.moduleAccess || {}).filter(([, value]) => value === true).map(([module]) => module).sort();
    requireFact(user.read_only_ci === true && JSON.stringify(allowed) === JSON.stringify([...FCOS_READ_ONLY_CI.modules].sort())
      && Object.keys(auth.capabilities || {}).length > 0 && Object.values(auth.capabilities).every(value => value === false), 'SMOKE_CI_SCOPE_MISMATCH');
  }
}
const cleanLaunchEnvironment = env => Object.fromEntries(['PATH', 'HOME', 'TMPDIR', 'TMP', 'TEMP', 'LANG', 'LC_ALL', 'TZ', 'DISPLAY', 'XAUTHORITY', 'PLAYWRIGHT_BROWSERS_PATH']
  .filter(key => typeof env[key] === 'string').map(key => [key, env[key]]));

const hongKongDate = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Hong_Kong', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());

// Inspect only fixed presentation metadata; workbook data never leaves this process.
export function verifyMonthlyOfficeWorkbook(bytes, year, dates) {
  let zip;
  try {
    zip = unzipSync(bytes, { filter: entry => ['xl/workbook.xml', 'xl/worksheets/sheet1.xml', 'xl/styles.xml'].includes(entry.name) });
  } catch {
    throw fail('SMOKE_MONTHLY_OFFICE_WORKBOOK_ZIP_INVALID');
  }
  const xml = path => {
    requireFact(zip[path]?.length, 'SMOKE_MONTHLY_OFFICE_WORKBOOK_PACKAGE_INCOMPLETE');
    return strFromU8(zip[path]);
  };
  const book = xml('xl/workbook.xml'), sheet = xml('xl/worksheets/sheet1.xml'), styles = xml('xl/styles.xml');
  const names = [...book.matchAll(/<sheet\b[^>]*\bname="([^"]+)"/g)].map(m => m[1]);
  requireFact(JSON.stringify(names) === JSON.stringify(['Monthly Report', 'FCOS STEMs', 'Method']), 'SMOKE_MONTHLY_OFFICE_WORKBOOK_TABS_INVALID');
  const date = /Peach marks months still open on (\d{4}-\d{2}-\d{2}) in Hong Kong/.exec(sheet)?.[1];
  requireFact(dates.includes(date) && Number(date.slice(0, 4)) === year, 'SMOKE_MONTHLY_OFFICE_WORKBOOK_DATE_INVALID');
  const fillSection = /<fills\b[^>]*>([\s\S]*?)<\/fills>/.exec(styles)?.[1] || '';
  const fills = [...fillSection.matchAll(/<fill>([\s\S]*?)<\/fill>/g)].map(m => m[1]);
  const peach = fills.findIndex(v => /fgColor rgb="FFFCE4D6"/.test(v));
  const styleSection = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '';
  const xfs = [...styleSection.matchAll(/<xf\b([^>]*?)(?:\/>|>[\s\S]*?<\/xf>)/g)].map(m => m[1]);
  requireFact(peach >= 0 && xfs.length > 0, 'SMOKE_MONTHLY_OFFICE_WORKBOOK_STYLES_INVALID');
  requireFact(/<outlinePr\b[^>]*summaryBelow="0"/.test(sheet), 'SMOKE_MONTHLY_OFFICE_WORKBOOK_KOREA_OUTLINE_INVALID');
  const months = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
  const row = n => new RegExp(`<row r="${n}"([^>]*)>([\\s\\S]*?)</row>`).exec(sheet);
  const cell = (r, col) => new RegExp(`<c r="${col}${r}"([^>]*)>([\\s\\S]*?)</c>`).exec(row(r)?.[2] || '');
  for (let i = 0; i < 12; i++) {
    for (const [n, office] of [[5 + i, 'HK'], [17 + 3 * i, 'KOREA']]) {
      const a = cell(n, 'A'), b = cell(n, 'B');
      requireFact(a && b && a[2].includes(`>${office}<`) && b[2].includes(`>${months[i]}<`), 'SMOKE_MONTHLY_OFFICE_WORKBOOK_MONTH_ROWS_INVALID');
      const style = Number(/\bs="(\d+)"/.exec(a[1])?.[1] || 0);
      requireFact(style < xfs.length, 'SMOKE_MONTHLY_OFFICE_WORKBOOK_STYLES_INVALID');
      const fill = Number(/\bfillId="(\d+)"/.exec(xfs[style])?.[1] || 0);
      const nextMonth = `${i === 11 ? year + 1 : year}-${String(i === 11 ? 1 : i + 2).padStart(2, '0')}-01`;
      requireFact((fill === peach) === (nextMonth > date), 'SMOKE_MONTHLY_OFFICE_WORKBOOK_HK_CUTOFF_INVALID');
    }
    const n = 17 + 3 * i;
    const details = [[n + 1, 'Delivery in Korea'], [n + 2, 'Delivery outside Korea']];
    requireFact(/\bcollapsed="1"/.test(row(n)?.[1] || '') && details.every(([index, label]) =>
      /\bhidden="1"/.test(row(index)?.[1] || '') && /\boutlineLevel="1"/.test(row(index)?.[1] || '')
      && cell(index, 'A')?.[2].includes(`>${label}<`)), 'SMOKE_MONTHLY_OFFICE_WORKBOOK_KOREA_OUTLINE_INVALID');
  }
  return { tabsVerified: true, monthlyRowsVerified: true, hongKongCutoffVerified: true, outlinesVerified: true };
}

export async function verifyMonthlyOfficeDownload(download, year, dates) {
  let bytes;
  try {
    bytes = await readFile(await download.path());
  } catch {
    throw fail('SMOKE_MONTHLY_OFFICE_WORKBOOK_DOWNLOAD_UNREADABLE');
  }
  return { ...verifyMonthlyOfficeWorkbook(bytes, year, dates), downloadVerified: true };
}

async function verifyMonthlyOfficeExport(page, origin, year) {
  await page.goto(`${origin}/`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  await page.getByRole('tab', { name: 'STEMs', exact: true }).click();
  await page.getByRole('button', { name: 'Export Monthly Office Report', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'Export Monthly Office Report' });
  await dialog.getByLabel('Reporting year').selectOption(String(year));
  const before = hongKongDate();
  const [response, download] = await Promise.all([
    page.waitForResponse(value => value.url() === `${origin}/api/functions/dashboardMonthlyOfficeReportExport` && value.request().method() === 'POST', { timeout: 120000 }),
    page.waitForEvent('download', { timeout: 120000 }),
    dialog.getByRole('button', { name: 'Download XLSX', exact: true }).click(),
  ]);
  try {
    requireFact(download.suggestedFilename() === `FCOS_Monthly_Office_Report_${year}.xlsx` && await download.failure() === null
      && response.status() === 200 && await response.finished() === null
      && (response.headers()['content-type'] || '').includes('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'), 'SMOKE_MONTHLY_OFFICE_EXPORT_FAILED');
    // Chromium may expose a different body over CDP after the browser saves the Blob.
    return await verifyMonthlyOfficeDownload(download, year, [before, hongKongDate()]);
  } finally {
    await download.delete();
  }
}

async function installGate(context, policy, onAuthRequest, signals) {
  function recordCdpFailure(command, error) {
    signals.cdp_failure = true;
    if (signals.cdp) return;
    const message = typeof error?.message === 'string' ? error.message.slice(0, 1024) : '';
    const reason = /session (?:with given id not found|closed|detached)/i.test(message) ? 'session_closed'
      : /target closed|target page, context or browser has been closed|browser has disconnected/i.test(message) ? 'target_closed'
      : /invalid interception ?id|no resource with given identifier|request is not paused/i.test(message) ? 'stale_request'
      : 'other';
    signals.cdp = { command, reason };
  }
  let page, gateFailed = false, blocked = 0, excludedTelemetry = 0, excludedBackgroundSync = 0, excludedAutoReconciliation = 0, excludedExternalMappings = 0;
  const excludedOptionalReads = new Set();
  const allowed = request => {
    try {
      const url = new URL(request.url());
      if (url.origin === policy.origin && url.pathname === '/_vercel/speed-insights/script.js' && request.method() === 'GET') { excludedTelemetry++; return false; }
      if (policy.normal && url.origin === policy.origin && url.pathname === '/api/email-router-background-sync' && !url.search
        && request.method() === 'POST' && exactKeys(bodyOf(request), [])) { excludedBackgroundSync++; return false; }
      if (policy.normal && url.origin === policy.origin && url.pathname === '/api/functions/paymentCollectionsReconcile'
        && !url.search && request.method() === 'POST') {
        const body = bodyOf(request);
        if (exactKeys(body, ['force']) && body.force === false) { excludedAutoReconciliation++; return false; }
      }
      // This desktop initializer can refresh the Xero credential. Keep it off
      // the network even though its handler is registered as a read.
      if (policy.normal && url.origin === policy.origin && url.pathname === '/api/functions/xeroFinancialMappingsGet'
        && !url.search && request.method() === 'POST' && exactKeys(bodyOf(request), [])) {
        excludedExternalMappings++; return false;
      }
      const exclusion = optionalReadExclusion(url, request);
      if (exclusion) { excludedOptionalReads.add(exclusion); return false; }
      if (stagedBrowserRequestAllowed(request, policy)) {
        if (url.origin === issuer && url.pathname === '/api/oidc/authorize' && request.method() === 'GET') {
          policy.onIssuerAuthorize?.(url);
        }
        return true;
      }
    } catch { /* Only fixed failure labels leave the harness. */ }
    blocked++; signals.gate_denial = true; return false;
  };
  await context.route('**/*', async route => {
    let ownPage = false;
    try { ownPage = Boolean(page && route.request().frame().page() === page); } catch { /* Worker/popup requests are refused. */ }
    if (!ownPage || !allowed(route.request())) return route.abort('blockedbyclient');
    if (route.request().url() === `${policy.origin}/api/functions/authContext` && route.request().method() === 'POST' && await onAuthRequest(route)) return;
    return route.continue();
  });
  await context.routeWebSocket('**/*', socket => { blocked++; signals.websocket = true; socket.close({ code: 1008, reason: 'Read-only release verification' }); });
  page = await context.newPage();
  page.on('pageerror', () => { gateFailed = true; signals.runtime_error = true; });
  let native;
  try { native = await context.newCDPSession(page); }
  catch (error) { recordCdpFailure('session', error); throw error; }
  native.on('Fetch.requestPaused', async event => {
    const request = { url: () => event.request.url, method: () => event.request.method, headers: () => event.request.headers,
      postData: () => event.request.postData, resourceType: () => String(event.resourceType).toLowerCase() };
    const permitted = allowed(request);
    try { await native.send(permitted ? 'Fetch.continueRequest' : 'Fetch.failRequest', permitted ? { requestId: event.requestId } : { requestId: event.requestId, errorReason: 'BlockedByClient' }); }
    catch (error) {
      gateFailed = true;
      recordCdpFailure(permitted ? 'continue_request' : 'fail_request', error);
      await context.close().catch(() => {});
    }
  });
  try { await native.send('Fetch.enable', { patterns: [{ urlPattern: '*', requestStage: 'Request' }] }); }
  catch (error) { recordCdpFailure('enable', error); throw error; }
  return { page, assertHealthy: () => requireFact(!gateFailed && blocked === 0, 'SMOKE_BROWSER_NETWORK_OR_RUNTIME_FAILURE'),
    summary: () => ({ blockedRequests: blocked, excludedTelemetry, excludedBackgroundSync, excludedAutoReconciliation, excludedExternalMappings,
      excludedFeatures: ['speed_insights', ...(excludedBackgroundSync ? ['automatic_mailbox_sync'] : []), ...(excludedAutoReconciliation ? ['automatic_payment_reconciliation'] : []), ...(excludedExternalMappings ? ['external_xero_mapping_options'] : []), ...[...excludedOptionalReads].sort()] }) };
}
async function routeRead(route, origin, path, body, expectedStatus = 200) {
  const url = `${origin}${path}`;
  const cashflow = path === moduleReaders.cashflow_forecast.path;
  // The complete one-day forecast can reach the normal 20s staging deadline.
  // Give only this reviewed read a larger window, with no added attempts.
  const options = { url, method: 'POST', postData: JSON.stringify(body), maxRedirects: 0, maxRetries: 0, timeout: cashflow ? 45000 : 20000 };
  for (let attempt = 0; attempt < 2; attempt++) {
    let response;
    try {
      response = await route.fetch(options);
      requireFact(response.url() === url && response.status() === expectedStatus, 'SMOKE_AUTHENTICATED_READ_FAILED');
      const data = await response.json();
      requireFact(data && typeof data === 'object' && !data.error, 'SMOKE_AUTHENTICATED_READ_FAILED');
      return { response: data, receipt: { path, status: expectedStatus, authenticated: true,
        ...(attempt ? { transportRetries: attempt } : {}) } };
    } catch (error) {
      // The bounded Cashflow read is safe to repeat once after a fetch timeout.
      // Once a response arrives, status, body and identity failures stay terminal.
      if (response || error?.name !== 'TimeoutError' || !cashflow || attempt !== 0) {
        throw fail('SMOKE_AUTHENTICATED_READ_FAILED');
      }
    } finally { await response?.dispose(); }
  }
}
async function denialProbes(route, origin) {
  const receipts = [];
  for (const probe of CI_DENIAL_PROBES) {
    let response;
    try {
      response = await route.fetch({ url: `${origin}${probe.path}`, method: 'POST', postData: JSON.stringify(probe.body), maxRedirects: 0, maxRetries: 0, timeout: 10000 });
      const body = await response.json();
      requireFact(response.url() === `${origin}${probe.path}` && response.status() === 403
        && ['FCOS_CI_READ_ONLY', 'FCOS_DEPLOYMENT_READ_ONLY'].includes(body?.code), 'SMOKE_RESTRICTED_ACCESS_NOT_PROVEN');
      receipts.push({ path: probe.path, status: 403, code: body.code });
    } catch { throw fail('SMOKE_RESTRICTED_ACCESS_NOT_PROVEN'); }
    finally { await response?.dispose(); }
  }
  return receipts;
}

async function verifyExistingDraftHeldDesktop(page) {
  const panel = page.getByRole('region', { name: 'Existing draft status authorisation', exact: true });
  await panel.getByRole('status').filter({ hasText: /^Draft authorisation is disabled on this deployment\.$/u })
    .waitFor({ state: 'visible', timeout: 15000 });
  requireFact(await panel.getByRole('button').count() === 0, 'SMOKE_EXISTING_DRAFT_DESKTOP_ACTION_VISIBLE');
}

export async function verifyModuleDesktop({ page, origin, module, manifest, groupedPetroleumRequired, tradingFxRequired, existingDraftRequired }) {
  const register = module === 'terms_management' && usesContractRegister(manifest);
  const spec = MODULE_SURFACES[module];
  requireFact(spec, 'MODULE_DESKTOP_COVERAGE_MISSING');
  const termsRead = module === 'terms_management' ? page.waitForResponse(value => value.url() === `${origin}${moduleReaders[module].path}` && value.request().method() === 'POST', { timeout: 45000 }) : null;
  await page.goto(`${origin}${spec.route}`, { waitUntil: 'domcontentloaded', timeout: 45000 });
  let termsData;
  if (termsRead) {
    const response = await termsRead;
    requireFact(response.status() === 200 && await response.finished() === null, 'SMOKE_MODULE_READ_FAILED');
    const payload = await response.json();
    requireFact(modulePayloadVerified(module, payload, register), 'SMOKE_MODULE_READ_FAILED');
    termsData = payload.data ?? payload;
  }
  requireFact(page.url() === `${origin}${spec.route}`, 'SMOKE_CANDIDATE_NAVIGATION_CHANGED');
  if (module === 'xero_portal' && groupedPetroleumRequired) {
    try {
      await page.getByRole('button', { name: 'Preserve verified documents', exact: true }).waitFor({ state: 'visible', timeout: 15000 });
    } catch { throw fail('SMOKE_GROUPED_PETROLEUM_DESKTOP_MISSING'); }
  }
  try {
    await page.getByRole('heading', { name: register ? /^Contract Register$/ : spec.heading }).first().waitFor({ state: 'visible', timeout: 30000 });
  } catch { throw fail('SMOKE_MODULE_DESKTOP_HEADING_MISSING'); }
  if (spec.readControl) {
    const [response] = await Promise.all([
      page.waitForResponse(value => value.url() === `${origin}${moduleReaders[module].path}` && value.request().method() === 'POST', { timeout: 45000 }),
      page.getByRole('button', { name: spec.readControl, exact: true }).click(),
    ]);
    requireFact(response.status() === 200 && await response.finished() === null
      && modulePayloadVerified(module, await response.json()), 'SMOKE_MODULE_READ_FAILED');
  }
  try {
    if (register) {
      await page.getByRole('textbox', { name: 'Search contracts', exact: true }).waitFor({state:'visible'});
      await page.getByText('No matching agreements.', {exact:true}).waitFor({state:'visible'});
      const table = page.getByRole('table');
      requireFact(await table.locator('tbody tr').count() === 0
        && await table.getByRole('columnheader', {name:'Notice deadline', exact:true}).isVisible()
        && await page.getByText('Register a signed agreement', {exact:true}).isVisible()
        && await page.getByLabel('Search agreements', {exact:true}).count() === 0
        && await page.getByRole('alert').count() === 0, 'SMOKE_REGISTER_SURFACE_INVALID');
    }
    else if (module === 'terms_management') {
      const search = page.getByLabel('Search agreements', { exact: true });
      await search.waitFor({ state: 'visible', timeout: 30000 });
      const panel = search.locator('..');
      const buttons = panel.locator('button');
      if (termsData.agreements.length === 0) {
        await panel.getByText('No agreements found.', { exact: true }).waitFor({ state: 'visible', timeout: 30000 });
        requireFact(await buttons.count() === 0, 'SMOKE_MODULE_DESKTOP_CONTENT_MISSING');
      } else {
        await buttons.first().waitFor({ state: 'visible', timeout: 30000 });
        requireFact(await buttons.count() === termsData.agreements.length, 'SMOKE_MODULE_DESKTOP_CONTENT_MISSING');
        for (const [index, agreement] of termsData.agreements.entries()) {
          const button = buttons.nth(index);
          const normalize = text => text.replace(/\s+/gu, ' ').trim();
          requireFact(typeof agreement.title === 'string' && typeof agreement.customer === 'string'
            && normalize(await button.locator('strong').innerText()) === normalize(agreement.title)
            && normalize(await button.locator('span').innerText()) === normalize(agreement.customer),
          'SMOKE_MODULE_DESKTOP_CONTENT_MISSING');
        }
      }
      requireFact(await page.getByRole('alert').count() === 0
        && await page.getByText('Unable to load agreements.', { exact: true }).count() === 0
        && await page.getByText('Loading agreements…', { exact: true }).count() === 0, 'SMOKE_MODULE_DESKTOP_CONTENT_MISSING');
    }
    else if (module === 'settings') await page.getByLabel(/Annual financing rate/i).waitFor({ state: 'visible', timeout: 30000 });
    else if (module === 'xero_portal') {
      if (tradingFxRequired) {
        await page.getByRole('tab', { name: 'Accounting', exact: true }).click();
        const panel = page.getByRole('region', { name: 'Trading FX document review', exact: true });
        await panel.waitFor({ state: 'visible', timeout: 15000 });
        requireFact(await panel.getByRole('button').count() === 0, 'SMOKE_TRADING_FX_DESKTOP_ACTION_VISIBLE');
      }
      if (existingDraftRequired) {
        if (!tradingFxRequired) await page.getByRole('tab', { name: 'Accounting', exact: true }).click();
        await verifyExistingDraftHeldDesktop(page);
      }
      await page.getByRole('tab', { name: 'Receipts', exact: true }).click();
      await page.locator('[aria-label="Receipt audit"] tbody tr').first().waitFor({ state: 'visible', timeout: 30000 });
    }
    else if (module === 'email_router') {
      await page.locator('button:has(time), :text-is("Inbox is clear")').first().waitFor({ state: 'visible', timeout: 30000 });
    }
    else if (module === 'admin') {
      await page.locator('[aria-label="Group details"]').first().waitFor({ state: 'visible', timeout: 30000 });
      await page.getByText('Group name', { exact: true }).first().waitFor({ state: 'visible', timeout: 30000 });
    }
    else {
      // Wait for populated rows or an explicit business empty state, including
      // when the table is mounted after the first React render.
      const surface = page.locator('table tbody tr, [role="rowgroup"] [role="row"]');
      const empty = page.getByText(/No (?:records|rows|items|invoices|payments|receipts|messages|contracts|terms|trades|positions|data|STEMs|matching|Accounts|Dispute Workflow|forecast rows)(?:\b)/i);
      await surface.or(empty).first().waitFor({ state: 'visible', timeout: 30000 });
    }
  } catch (error) {
    if (module === 'xero_portal' && tradingFxRequired && error?.code === 'SMOKE_TRADING_FX_DESKTOP_ACTION_VISIBLE') throw error;
    if (error?.code === 'SMOKE_EXISTING_DRAFT_DESKTOP_ACTION_VISIBLE') throw error;
    throw fail('SMOKE_MODULE_DESKTOP_CONTENT_MISSING');
  }
  const body = await page.locator('body').innerText();
  requireFact(!/Access denied|Something went wrong|temporarily unavailable|could not (?:load|read|verify)|No validator data loaded|Loading Hedge Desk/i.test(body), 'SMOKE_MODULE_DESKTOP_INCOMPLETE');
  return { module, route: spec.route, rendered: true, ...(register ? { contractRegister: true } : {}), dataSource: moduleReaders[module].path, businessSurface: true,
    ...(module === 'xero_portal' && groupedPetroleumRequired ? { groupedPetroleumControl: true } : {}),
    ...(module === 'xero_portal' && tradingFxRequired ? { tradingFxPanel: true } : {}),
    ...(module === 'xero_portal' && existingDraftRequired ? { existingDraftHeld: true } : {}),
    ...(spec.readControl ? { readControl: spec.readControl } : {}) };
}

async function verifyCompanyFxHistory(route, origin) {
  const { response } = await routeRead(route, origin, '/api/functions/companyFxHistoryGet', {});
  const history = response.data ?? response;
  requireFact(history.canSave === true && Array.isArray(history.rows) && history.rows.length <= 100
    && history.rows.some(row => typeof row.rateId === 'string' && row.rateId.length > 0
      && Number.isSafeInteger(row.revision) && row.revision > 0 && Number.isFinite(Date.parse(row.effectiveAt))
      && typeof row.usdHkdRate === 'number' && row.usdHkdRate > 0 && row.usdHkdRate <= 100), 'SMOKE_COMPANY_FX_HISTORY_READ_FAILED');
  const path = '/api/functions/companyFxHistorySave';
  let denial;
  try {
    // The empty body cannot create a rate even if staging admission regresses.
    denial = await route.fetch({ url: origin + path, method: 'POST', postData: '{}', maxRedirects: 0, maxRetries: 0, timeout: 10000 });
    requireFact(denial.url() === origin + path && denial.status() === 403
      && (await denial.json()).code === 'FCOS_DEPLOYMENT_READ_ONLY', 'SMOKE_COMPANY_FX_HISTORY_WRITE_NOT_DENIED');
  } finally { await denial?.dispose(); }
  return { readVerified: true, writeDenied: true };
}

export function tradingFxCurrentRateDigest(settings, history) {
  const { revision, usdHkdRate, updatedAt } = settings ?? {};
  requireFact(settings?.canSave === true && history?.canSave === true
    && Number.isSafeInteger(revision) && revision > 0 && Number.isFinite(usdHkdRate) && usdHkdRate > 0 && usdHkdRate <= 100
    && Array.isArray(history.rows) && history.rows.length <= 100, 'SMOKE_TRADING_FX_CURRENT_RATE_UNVERIFIED');
  const rows = history.rows.filter(row => row.revision === revision);
  const [rate] = rows;
  requireFact(rows.length === 1 && typeof rate.rateId === 'string' && /^[A-Za-z0-9-]+$/u.test(rate.rateId)
    && rate.usdHkdRate === usdHkdRate && typeof updatedAt === 'string' && typeof rate.effectiveAt === 'string'
    && Number.isFinite(Date.parse(updatedAt)) && Date.parse(rate.effectiveAt) === Date.parse(updatedAt),
  'SMOKE_TRADING_FX_CURRENT_RATE_UNVERIFIED');
  return digest(`${rate.rateId}|${revision}|${usdHkdRate.toFixed(6)}|${new Date(rate.effectiveAt).toISOString()}`);
}

async function verifySupplierBucketRoutes(route, origin, normal) {
  const probes = [
    { action: 'Read', status: normal ? 409 : 403,
      codes: normal ? ['XERO_SUPPLIER_FINANCIAL_WORKFLOW_INVALID'] : ['FCOS_CI_READ_ONLY'] },
    ...['Preview', 'Apply'].map(action => ({ action, status: 403,
      codes: normal ? ['FCOS_DEPLOYMENT_READ_ONLY'] : ['FCOS_DEPLOYMENT_READ_ONLY', 'FCOS_CI_READ_ONLY'] })),
  ];
  // An empty body cannot identify a review or select a financial operation.
  await Promise.all(probes.map(async ({ action, status, codes }) => {
    const url = `${origin}/api/functions/xeroSupplierFinancialBucket${action}`;
    let response;
    try {
      response = await route.fetch({ url, method: 'POST', postData: '{}', maxRedirects: 0, maxRetries: 0, timeout: 10000 });
      requireFact(response.url() === url && response.status() === status && codes.includes((await response.json()).code),
        'SMOKE_SUPPLIER_BUCKET_ROUTE_BOUNDARY_FAILED');
    } finally { await response?.dispose(); }
  }));
  return true;
}

async function verifyGroupedPetroleumRoutes(route, origin, normal) {
  for (const action of ['Preview', 'Run']) {
    const url = `${origin}/api/functions/xeroFinancialDocumentPreservation${action}`;
    let response;
    try {
      response = await route.fetch({ url, method: 'POST', postData: '{}', maxRedirects: 0, maxRetries: 0, timeout: 10000 });
      const code = (await response.json()).code;
      requireFact(response.url() === url && response.status() === 403
        && (code === 'FCOS_DEPLOYMENT_READ_ONLY' || !normal && code === 'FCOS_CI_READ_ONLY'), 'SMOKE_GROUPED_PETROLEUM_WRITE_NOT_DENIED');
    } finally { await response?.dispose(); }
  }
  return true;
}

function baselineNavigationCategory(reason, pageClosed) {
  if (pageClosed) return 'context_closed';
  if (reason?.name === 'TimeoutError') return 'timeout';
  const message = typeof reason?.message === 'string' ? reason.message : '';
  if (/^page\.goto: (?:net::ERR_ABORTED\b|Navigation [^\r\n]+ is interrupted by another navigation\b)/u.test(message)) return 'interrupted';
  if (/^page\.goto: Target page, context or browser has been closed\b/u.test(message)) return 'context_closed';
  if (/^page\.goto: net::ERR_TOO_MANY_REDIRECTS\b/u.test(message)) return 'redirect_limit';
  if (/^page\.goto: net::ERR_[A-Z_]+\b/u.test(message)) return 'network_error';
  return 'unclassified';
}

async function readStagedLabel(page, origin, manifest, staged) {
  try {
    const response = await page.waitForResponse(item => item.url() === origin + '/api/release-label'
      && item.request().method() === 'GET', { timeout: 45000 });
    if (response.status() !== 200 || await response.finished() !== null) return false;
    const label = await response.json();
    return label?.environment === 'staging' && label.build?.deploymentId === staged.id
      && label.build.commit === manifest.candidate.sha && label.build.sourceDigest === manifest.candidate.sourceDigest
      && label.build.buildId === manifest.build.buildId;
  } catch {
    return false;
  }
}

async function browserBaselineResponse(page, origin, module, reader) {
  const reject = code => Object.assign(fail(code), { smokeModule: module, smokeSurface: 'read' });
  for (let attempt = 0; attempt < 2; attempt++) {
    const [read, navigation] = await Promise.allSettled([
      page.waitForResponse(response => response.url() === `${origin}${reader.path}` && response.request().method() === 'POST', { timeout: 45000 }),
      page.goto(`${origin}${reader.route}`, { waitUntil: 'domcontentloaded', timeout: 45000 }),
    ]);
    if (navigation.status === 'rejected') {
      throw Object.assign(reject('SMOKE_BASELINE_NAVIGATION_FAILED'), {
        smokeNavigationCategory: baselineNavigationCategory(navigation.reason, page.isClosed()),
      });
    }
    if (new URL(page.url()).origin !== origin) throw reject('SMOKE_CANDIDATE_NAVIGATION_CHANGED');
    if (read.status === 'fulfilled') return read.value;
    if (read.reason?.name !== 'TimeoutError') throw reject('SMOKE_BASELINE_RESPONSE_FAILED');
    // Reload the same pinned read-only page once when its request never arrived.
    // An HTTP error, malformed result or failed navigation never triggers replay.
    if (module !== 'markets' || attempt !== 0) throw reject('SMOKE_BASELINE_RESPONSE_TIMEOUT');
  }
}

export const TRADING_FX_STAGED_DENIAL_HANDLERS = Object.freeze([
  'xeroFinancialSyncPreview', 'xeroFinancialPaymentApply',
  'xeroNativeDocumentApply', 'xeroNativeDocumentReconcile', 'xeroNativeDocumentRecoveryQueue',
  'xeroPrepaymentPreview', 'xeroPrepaymentApply', 'xeroPrepaymentReconcile', 'xeroPrepaymentPolicySave',
  'xeroCreditAllocationPreview', 'xeroCreditAllocationApply', 'xeroCreditAllocationReconcile', 'xeroCreditAllocationRecoveryQueue',
]);

const EXISTING_DRAFT_STAGED_DENIAL_HANDLERS = Object.freeze([
  'xeroExistingDraftAuthorisationPreview', 'xeroExistingDraftAuthorisationApply', 'xeroExistingDraftAuthorisationRecover',
]);

async function verifyWriteDenials(route, origin, normal, handlers, failureCode) {
  const results = await Promise.allSettled(handlers.map(async handler => {
    const url = `${origin}/api/functions/${handler}`;
    let response;
    try {
      response = await route.fetch({ url, method: 'POST', postData: '{}', maxRedirects: 0, maxRetries: 0, timeout: 10000 });
      const { code } = await response.json();
      requireFact(response.url() === url && response.status() === 403
        && (code === 'FCOS_DEPLOYMENT_READ_ONLY' || !normal && code === 'FCOS_CI_READ_ONLY'), failureCode);
    } finally { await response?.dispose(); }
  }));
  requireFact(results.every(result => result.status === 'fulfilled'), failureCode);
  return true;
}

async function browserRun({ origin, manifest, staged, credentials, normal, modules, env, browserFactory, diagnostic,
  historyRequired, supplierBucketRequired, groupedPetroleumRequired, tradingFxRequired, signingRateRequired, existingDraftRequired, releaseListRequired, weeklyActivation }) {
  async function checkModule(module, surface, check) {
    const start = performance.now();
    let receipt, code;
    try { receipt = await check(); }
    catch (error) {
      code = /^SMOKE_[A-Z0-9_]+$/.test(error?.code || '') ? error.code : 'SMOKE_MODULE_SURFACE_FAILED';
      if (!diagnostic) throw Object.assign(fail(code), { smokeModule: module, smokeSurface: surface });
    }
    diagnostic?.record({ module, surface, passed: Boolean(receipt), elapsedMs: Math.round(performance.now() - start), ...(code ? { code } : {}) });
    return receipt;
  }
  let phase = 'SETUP';
  const signals = { gate_denial: false, runtime_error: false, websocket: false, cdp_failure: false };
  let browser, context, gate, privateEnv, readNormalModules, companyFxHistory, supplierBucketVerified, groupedPetroleumVerified;
  let tradingFxVerified, signingRateDigest, existingDraftDenialsVerified, monthlyOfficeVerified, dashboardGrossProfit, cleanupFailed = false;
  const monthlyOfficeRequired = normal && requiresMonthlyOfficeWorkbookSmoke(manifest);
  const monthlyOfficeYear = monthlyOfficeRequired ? Number(hongKongDate().slice(0, 4)) : undefined;
  let aiModelAccess, aiSettingsDesktop, workNotifications, dashboardExpectedProfit, dashboardGpAxis, dashboardSelectedYear, fixedExtraCost, releaseList, weeklyOutcome, weeklyRuntime, denialReceipts = [], extraReads = [], desktopChecks = [], authProbed = false, probeError, rejectProbe, resolveProbe;
  let probeFailure, probeSettled, reauthenticationRequired = false, reauthenticationInProgress = false, freshPromptSeen = false;
  function resetSignInProbe() {
    authProbed = false;
    probeFailure = new Promise((_, reject) => { rejectProbe = reject; });
    probeFailure.catch(() => {});
    probeSettled = new Promise(resolve => { resolveProbe = resolve; });
  }
  resetSignInProbe();
  try {
    const directory = await mkdtemp(join(env.RUNNER_TEMP || tmpdir(), 'fcos-rapid-smoke-'));
    privateEnv = { FCOS_E2E_STATE_DIR: directory, FCOS_E2E_STORAGE_STATE: join(directory, 'auth.json'), FCOS_E2E_PROTECTION_STATE: join(directory, 'protection.json') };
    browser = await browserFactory({ headless: true, env: cleanLaunchEnvironment(env) });
    context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, serviceWorkers: 'block', baseURL: origin });
    if (env.FCOS_E2E_VERCEL_BYPASS) {
      const url = `${origin}/app-version.json`;
      const response = await context.request.get(url, { headers: { 'x-vercel-protection-bypass': env.FCOS_E2E_VERCEL_BYPASS, 'x-vercel-set-bypass-cookie': 'true' }, maxRedirects: 0, timeout: 20000 });
      requireFact(response.url() === url && response.status() === 307 && response.headers().location === '/app-version.json', 'SMOKE_PROTECTION_BOOTSTRAP_FAILED');
      await writePrivateE2eState({ env: privateEnv, path: privateEnv.FCOS_E2E_PROTECTION_STATE,
        state: candidateProtectionState(await context.storageState(), origin) });
      await response.dispose();
    }
    gate = await installGate(context, { origin, credentials, normal, monthlyOfficeYear, manifest, releaseListRequired,
      onIssuerAuthorize: url => {
        if (reauthenticationInProgress && exactPrompt(url)) freshPromptSeen = true;
      },
    }, async route => {
      if (authProbed) return false;
      authProbed = true;
      let actual;
      try {
        actual = await route.fetch({ maxRedirects: 0, maxRetries: 0, timeout: 20000 });
        try { await requireStagedAuthContext(actual, origin); }
        catch (error) {
          if (diagnostic || reauthenticationInProgress || error.code !== 'SMOKE_FCUNO_REAUTHENTICATION_REQUIRED') throw error;
          reauthenticationRequired = true;
          await route.fulfill({ response: actual });
          return true;
        }
        const authorization = await actual.json();
        assertIdentity(authorization, credentials, normal, modules);
        if (weeklyActivation) {
          try { weeklyRuntime = await verifyStagedWeeklyRuntime({ route, ...weeklyActivation }); }
          catch { throw fail('SMOKE_NOM_B_WEEKLY_RUNTIME_UNVERIFIED'); }
        }
        requireFact(!normal || authorization.workspacePreferences?.initialized !== false, 'NORMAL_ROLE_PREFERENCES_REQUIRE_INITIALIZATION');
        if (supplierBucketRequired) supplierBucketVerified = await verifySupplierBucketRoutes(route, origin, normal);
        if (groupedPetroleumRequired) groupedPetroleumVerified = await verifyGroupedPetroleumRoutes(route, origin, normal);
        if (tradingFxRequired) tradingFxVerified = await verifyWriteDenials(route, origin, normal,
          TRADING_FX_STAGED_DENIAL_HANDLERS, 'SMOKE_TRADING_FX_ROUTE_NOT_DENIED');
        if (existingDraftRequired) existingDraftDenialsVerified = await verifyWriteDenials(route, origin, normal,
          EXISTING_DRAFT_STAGED_DENIAL_HANDLERS, 'SMOKE_EXISTING_DRAFT_ROUTE_NOT_DENIED');
        if (!normal) denialReceipts = await denialProbes(route, origin);
        else {
          // No bearer extraction: all reads inherit this app-owned request in
          // memory. Only fixed source-reviewed read endpoints/body shapes pass.
          const mutation = CI_DENIAL_PROBES[0];
          let denial;
          try {
            denial = await route.fetch({ url: `${origin}${mutation.path}`, method: 'POST', postData: '{}', maxRedirects: 0, maxRetries: 0, timeout: 10000 });
            requireFact(denial.url() === `${origin}${mutation.path}` && denial.status() === 403 && (await denial.json()).code === 'FCOS_DEPLOYMENT_READ_ONLY', 'SMOKE_NORMAL_MUTATION_NOT_DENIED');
            denialReceipts = [{ path: mutation.path, status: 403, code: 'FCOS_DEPLOYMENT_READ_ONLY' }];
          } finally { await denial?.dispose(); }
          readNormalModules = async () => {
            if (isAiModelCatalogContinuation(manifest)) {
              const { response } = await routeRead(route, origin, '/api/functions/dashboardAiSettingsGet', {
                verifyStagedModelAccess: true,
              });
              aiModelAccess = response.data ?? response;
              assertAiModelAccessProof(aiModelAccess, staged);
            }
            if (historyRequired) companyFxHistory = await verifyCompanyFxHistory(route, origin);
            if (signingRateRequired) {
              const [settings, history] = await Promise.all([
                routeRead(route, origin, '/api/functions/variableChargesSettingsGet', {}),
                routeRead(route, origin, '/api/functions/companyFxHistoryGet', {}),
              ]);
              signingRateDigest = tradingFxCurrentRateDigest(settings.response.data ?? settings.response, history.response.data ?? history.response);
            }
            for (const module of modules.filter(value => !baselineModules.includes(value))) {
              const reader = moduleReaders[module];
              const receipt = await checkModule(module, 'read', async () => {
                const result = await routeRead(route, origin, reader.path, moduleReadBody(module, manifest));
                requireFact(modulePayloadVerified(module, result.response, usesContractRegister(manifest)), 'SMOKE_MODULE_PAYLOAD_INCOMPLETE');
                return { module, ...result.receipt, dataVerified: true, surface: 'authenticated_read_api', coverage: reader.coverage };
              });
              if (receipt) extraReads.push(receipt);
            }
          };
        }
        await route.fulfill({ response: actual });
      } catch (error) { probeError = error; rejectProbe(error); await route.abort('blockedbyclient'); }
      finally {
        try { await actual?.dispose(); }
        catch { rejectProbe(fail('SMOKE_AUTH_RESPONSE_CLEANUP_FAILED')); }
        finally { resolveProbe(); }
      }
      return true;
    }, signals);
    const page = gate.page;
    phase = 'ISSUER_NAVIGATION';
    await page.goto(`${origin}/login`, { waitUntil: 'domcontentloaded', timeout: 45000 });
    if (new URL(page.url()).origin !== issuer) {
      const button = page.getByRole('button', { name: 'Continue with FCUNO', exact: true });
      await Promise.race([page.waitForURL(url => url.origin === issuer, { timeout: 30000 }),
        button.waitFor({ state: 'visible', timeout: 30000 }).then(async () => {
          if (new URL(page.url()).origin === origin) await button.click();
          await page.waitForURL(url => url.origin === issuer, { timeout: 30000 });
        })]);
    }
    const atIssuer = () => requireFact(new URL(page.url()).origin === issuer && new URL(page.url()).pathname === '/admin', 'SMOKE_PINNED_ISSUER_REQUIRED');
    async function signInAtIssuer() {
      atIssuer(); await page.getByLabel('Username', { exact: true }).fill(credentials.email);
      atIssuer(); await page.getByLabel('Password', { exact: true }).fill(credentials.password);
      atIssuer();
      phase = 'SIGN_IN';
      const [response] = await Promise.all([
        Promise.race([page.waitForResponse(value => value.url() === `${origin}/api/functions/authContext` && value.request().method() === 'POST', { timeout: 90000 }), probeFailure]),
        page.getByRole('button', { name: 'Login', exact: true }).click(),
      ]);
      await Promise.race([probeSettled, probeFailure]);
      return response;
    }
    let authResponse = await signInAtIssuer();
    if (reauthenticationRequired) {
      requireFact(authResponse.status() === 401 && !probeError, 'SMOKE_LOGIN_NOT_PROVEN');
      await page.waitForURL(url => url.origin === origin && url.pathname === '/login' && url.search === '?federated=1', { timeout: 30000 });
      reauthenticationInProgress = true;
      await Promise.all([
        page.waitForURL(url => url.origin === issuer && url.pathname === '/admin', { timeout: 30000 }),
        page.getByRole('button', { name: 'Continue with FCUNO', exact: true }).click(),
      ]);
      requireFact(freshPromptSeen, 'SMOKE_FCUNO_FRESH_PROMPT_REQUIRED');
      resetSignInProbe();
      authResponse = await signInAtIssuer();
    }
    await page.waitForURL(url => url.origin === origin && url.pathname !== '/login', { timeout: 30000 });
    requireFact(authResponse.status() === 200 && authProbed && !probeError, probeError?.code || 'SMOKE_LOGIN_NOT_PROVEN');
    assertIdentity(await authResponse.json(), credentials, normal, modules);
    await writePrivateE2eState({ env: privateEnv, path: privateEnv.FCOS_E2E_STORAGE_STATE, state: candidateAuthenticationState(await context.storageState(), origin) });
    if (normal) {
      requireFact(readNormalModules, 'SMOKE_NORMAL_READS_NOT_BOUND');
      phase = 'NORMAL_MODULE_READS';
      await readNormalModules();
    }
    const reads = [...extraReads];
    const verifyLabel = manifest.paths?.includes('api/release-label.js');
    const browserBaseline = isFxBuildAdoption(manifest) ? ['markets', 'dashboard'] : baselineModules;
    for (const module of browserBaseline) {
      phase = `BASELINE_${module.toUpperCase()}`;
      const reader = moduleReaders[module];
      // The restricted role can read the signed-in label on Markets but cannot open Settings.
      const label = verifyLabel && module === 'markets' ? readStagedLabel(page, origin, manifest, staged) : null;
      const response = await browserBaselineResponse(page, origin, module, reader);
      if (label) requireFact(await label, 'SMOKE_RELEASE_LABEL_IDENTITY_MISMATCH');
      let data;
      try {
        requireFact(response.status() === 200 && await response.finished() === null, 'SMOKE_MODULE_READ_FAILED');
        data = await response.json();
      } catch {
        throw Object.assign(fail('SMOKE_MODULE_READ_FAILED'), { smokeModule: module, smokeSurface: 'read' });
      }
      if (!modulePayloadVerified(module, data, usesContractRegister(manifest))) {
        throw Object.assign(fail('SMOKE_MODULE_PAYLOAD_INCOMPLETE'), { smokeModule: module, smokeSurface: 'read' });
      }
      try {
        await page.getByRole('heading', { level: 1, name: reader.heading, exact: false }).first().waitFor({ state: 'visible', timeout: 30000 });
      } catch {
        throw Object.assign(fail('SMOKE_MODULE_DESKTOP_HEADING_MISSING'), { smokeModule: module, smokeSurface: 'desktop' });
      }
      requireFact(new URL(page.url()).origin === origin, 'SMOKE_CANDIDATE_NAVIGATION_CHANGED');
      reads.push({ module, path: reader.path, status: 200, authenticated: true, dataVerified: true, surface: 'browser' });
    }
    if (normal && diagnostic?.desktop !== false) for (const module of modules.filter(value => !baselineModules.includes(value)
      && (!diagnostic?.desktopModules || diagnostic.desktopModules.includes(value)))) {
      phase = `DESKTOP_${module.toUpperCase()}`;
      const receipt = await checkModule(module, 'desktop', () => verifyModuleDesktop({ page, origin, module, manifest, groupedPetroleumRequired, tradingFxRequired, existingDraftRequired }));
      if (receipt) desktopChecks.push(receipt);
    }
    if (normal && isFixedExtraCostContinuation(manifest)) {
      phase = 'DESKTOP_DASHBOARD';
      fixedExtraCost = await checkModule('dashboard', 'desktop', () => verifyFixedExtraCostDesktop({ page, origin }));
    }
    if (normal && isAiModelCatalogContinuation(manifest)) {
      phase = 'DESKTOP_AI_SETTINGS';
      await page.goto(origin + aiSettingsRoute, { waitUntil: 'domcontentloaded', timeout: 30000 });
      await page.getByRole('heading', { name: 'AI Models', exact: true }).waitFor({ state: 'visible', timeout: 30000 });
      await page.getByRole('heading', { name: 'Other automatic model choices', exact: true })
        .waitFor({ state: 'visible', timeout: 20000 });
      requireFact(page.url() === origin + aiSettingsRoute, 'SMOKE_AI_SETTINGS_WRONG_ROUTE');
      aiSettingsDesktop = { route: aiSettingsRoute, rendered: true };
    }
    if (normal && requiresWorkNotificationsSmoke(manifest)) {
      phase = 'DESKTOP_DASHBOARD';
      workNotifications = await checkModule('dashboard', 'desktop', () => verifyWorkNotificationsDesktop({ page, origin }));
    }
    if (normal && requiresDashboardExpectedProfitSmoke(manifest)) {
      phase = 'DESKTOP_DASHBOARD';
      dashboardExpectedProfit = await checkModule('dashboard', 'desktop', () =>
        verifyDashboardExpectedProfitDesktop({ page, origin }));
    }
    if (normal && requiresDashboardGpAxisSmoke(manifest)) {
      phase = 'DESKTOP_DASHBOARD';
      dashboardGpAxis = await checkModule('dashboard', 'desktop', () => verifyDashboardGpAxisDesktop({ page, origin }));
    }
    if (normal && requiresDashboardSelectedYearSmoke(manifest)) {
      phase = 'DESKTOP_DASHBOARD';
      dashboardSelectedYear = await checkModule('dashboard', 'desktop', () => verifyDashboardSelectedYearDesktop({ page, origin }));
    }
    if (normal && isDashboardReporterContinuation(manifest)) {
      phase = 'DESKTOP_DASHBOARD';
      dashboardGrossProfit = await checkModule('dashboard', 'desktop', () =>
        verifyDashboardGrossProfitChart({ page, origin, role: credentials.role }));
    }
    if (monthlyOfficeRequired) {
      phase = 'DESKTOP_DASHBOARD';
      monthlyOfficeVerified = await checkModule('dashboard', 'desktop', () => verifyMonthlyOfficeExport(page, origin, monthlyOfficeYear));
    }
    if (releaseListRequired) {
      phase = 'DESKTOP_RELEASE_LIST';
      releaseList = await checkModule('settings','desktop', () => verifyReleaseListDesktop({ page, origin, releasedInvoices:requiresWeeklyOutcomeSmoke(manifest) || isFixedExtraCostContinuation(manifest) || requiresDashboardExpectedProfitSmoke(manifest) }));
    }
    if (normal && requiresWeeklyOutcomeSmoke(manifest)) {
      phase = 'DESKTOP_WEEKLY_NOM_B';
      weeklyOutcome = await checkModule('dashboard', 'desktop', () => verifyUnpublishedWeeklyDesktop({ page, origin }));
    }
    if (normal && verifyLabel) {
      phase = 'BASELINE_RELEASE_LABEL';
      const settingsUrl = origin + MODULE_SURFACES.settings.route;
      if (page.url() !== settingsUrl) await page.goto(settingsUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
      requireFact(page.url() === settingsUrl, 'SMOKE_CANDIDATE_NAVIGATION_CHANGED');
      const releaseButton = page.getByRole('button', { name: 'Protected staging', exact: true }).first();
      await releaseButton.waitFor({ state: 'visible', timeout: 20000 });
      if (manifest.prerequisites?.adapter === 'release-audit-notes') {
        await releaseButton.click();
        const audit = page.getByRole('dialog', { name: 'Version Audit Trail' });
        await audit.getByText('Protected staging', { exact: true }).waitFor({ state: 'visible', timeout: 20000 });
        await audit.getByText('29 Nov 2026 · 10:05 HKT', { exact: true }).waitFor({ state: 'visible', timeout: 20000 });
        await audit.getByText('30 Nov 2026 · 00:16 HKT', { exact: true }).waitFor({ state: 'visible', timeout: 20000 });
        await audit.getByText('Version 2.0.288', { exact: true }).waitFor({ state: 'visible', timeout: 20000 });
        requireFact(await audit.getByText(/^Version \d+(?:\.\d+){2,3}$/).count() === 342, 'SMOKE_AUDIT_ARCHIVE_COUNT_MISMATCH');
        requireFact(await audit.getByText('Automatic release history', { exact: true }).count() === 0,
          'SMOKE_AUDIT_UNPUBLISHED_NOTE_VISIBLE');
        await page.keyboard.press('Escape');
      }
    }
    if (!normal) {
      phase = 'RESTRICTED_ACCESS';
      for (const route of ['/settings', '/email-router']) {
        await page.goto(`${origin}${route}`, { waitUntil: 'domcontentloaded', timeout: 30000 });
        await page.getByRole('heading', { name: /^Access denied$/i }).waitFor({ state: 'visible', timeout: 10000 });
      }
      requireFact(denialReceipts.length === CI_DENIAL_PROBES.length, 'SMOKE_RESTRICTED_ACCESS_NOT_PROVEN');
    }
    gate.assertHealthy();
    return { role: credentials.role, ...(workNotifications ? { workNotifications } : {}), ...(dashboardExpectedProfit ? { dashboardExpectedProfit } : {}), ...(dashboardGpAxis ? { dashboardGpAxis } : {}), ...(dashboardSelectedYear ? { dashboardSelectedYear } : {}), ...(fixedExtraCost ? { fixedExtraCost } : {}), requiredModules: unique(modules), modules: unique(reads.map(read => read.module)), reads, desktopChecks, denialReceipts,
      ...gate.summary(), candidateSha: manifest.candidate.sha, ...(verifyLabel ? {
        releaseLabelStagingVerified: true, releaseLabelSurface: normal ? 'settings-button' : 'settings-denied',
      } : {}), ...(companyFxHistory ? { companyFxHistory } : {}),
      ...(supplierBucketVerified ? { supplierBucketVerified } : {}), ...(groupedPetroleumVerified ? { groupedPetroleumVerified } : {}),
      ...(tradingFxVerified ? { tradingFxVerified } : {}), ...(signingRateDigest ? { signingRateDigest } : {}),
      ...(existingDraftDenialsVerified ? { existingDraftDenialsVerified } : {}),
      ...(reauthenticationInProgress ? { fcunoReauthenticated: true } : {}),
      ...(aiModelAccess ? { aiModelAccess } : {}),
      ...(aiSettingsDesktop ? { aiSettingsDesktop } : {}),
      ...(weeklyRuntime ? { weeklyRuntime } : {}), ...(weeklyOutcome ? { weeklyOutcome } : {}), ...(releaseList ? { releaseList } : {}), ...(monthlyOfficeVerified ? { monthlyOfficeVerified } : {}), ...(dashboardGrossProfit ? { dashboardGrossProfit } : {}) };
  } catch (error) {
    const cause = probeError || error;
    // A context deliberately closed by the request gate is a hard failure.
    // Keep it distinct from an interruption of a healthy, read-only browser.
    let effectiveCause = cause;
    if (isClosedMarketsNavigation(cause)) {
      try { gate.assertHealthy(); } catch (gateError) { effectiveCause = gateError; }
    }
    const failure = fail(/^(?:SMOKE_|NORMAL_ROLE_)[A-Z0-9_]+$/.test(effectiveCause?.code || '') ? effectiveCause.code : `SMOKE_BROWSER_${phase}_FAILED`);
    const kind = ['cdp_failure', 'runtime_error', 'websocket', 'gate_denial'].find(value => signals[value]) || 'unknown';
    const diagnosticPhase = phase.startsWith('BASELINE_') ? 'baseline' : phase.startsWith('DESKTOP_') ? 'desktop' : phase.toLowerCase();
    failure.smokeBrowserDiagnostic = { kind, role: normal ? 'normal' : 'restricted', phase: diagnosticPhase,
      ...(kind === 'cdp_failure' && signals.cdp && { cdp: { ...signals.cdp, gateDenial: signals.gate_denial,
        runtimeError: signals.runtime_error, websocket: signals.websocket } }),
    };
    if (Object.hasOwn(moduleReaders, cause?.smokeModule) && ['read', 'desktop'].includes(cause.smokeSurface)) {
      Object.assign(failure, { smokeModule: cause.smokeModule, smokeSurface: cause.smokeSurface });
      if (failure.code === 'SMOKE_BASELINE_NAVIGATION_FAILED' && BASELINE_NAVIGATION_CATEGORIES.includes(cause.smokeNavigationCategory)) {
        failure.smokeNavigationCategory = cause.smokeNavigationCategory;
      }
    }
    throw failure;
  } finally {
    try { await context?.close(); } catch { cleanupFailed = true; }
    try { await browser?.close(); } catch { cleanupFailed = true; }
    try { if (privateEnv) await removePrivateE2eState({ env: privateEnv }); } catch { cleanupFailed = true; }
    if (cleanupFailed) throw fail('SMOKE_PRIVATE_STATE_OR_BROWSER_CLEANUP_FAILED');
  }
}

export function runStagedSmoke(options) {
  return stagedSmoke(options);
}

// The protected activation executor supplies fresh native review, build and
// stage evidence. The ordinary smoke entry point has no activation request.
export async function runNomBWeeklyActivationSmoke(options, { plan, reviewed, build } = {}) {
  const { manifest, staged } = options;
  try { assertWeeklyActivationStage({ plan, manifest, reviewed, build, staged }); }
  catch { throw fail('SMOKE_NOM_B_WEEKLY_STAGE_BINDING_INVALID'); }
  const deployment = { id: staged.id, url: staged.url, buildId: staged.buildId, aliasAssigned: staged.aliasAssigned };
  const review = { deploymentId: staged.id, buildId: staged.buildId, stageMode: 'activation', rosterDigest: plan.rosterDigest, rosterNonce: plan.rosterNonce };
  return stagedSmoke(options, undefined, [], { deployment, review });
}

export async function runPreBootstrapSmoke(options, verifiedBootstrapFingerprint) {
  const { manifest, staged } = options;
  const plan = manifest.prerequisites?.plan;
  const deferred = plan?.deferredModules;
  const selected = manifest.selection.modules;
  requireFact((manifest.selection.salesforce || manifest.selection.database) && plan?.deferSchemaDependentSmoke === true
    && /^[a-f0-9]{64}$/u.test(verifiedBootstrapFingerprint || '') && verifiedBootstrapFingerprint === plan.bootstrapFingerprint
    && Array.isArray(deferred) && deferred.length > 0 && new Set(deferred).size === deferred.length
    && deferred.every(module => selected.includes(module) && !baselineModules.includes(module)), 'PREBOOTSTRAP_STAGE_PROOF_REQUIRED');
  const proof = await stagedSmoke(options, undefined, deferred);
  const completedModules = selected.filter(module => !deferred.includes(module));
  requireFact(completedModules.every(module => proof.modules.includes(module))
    && (!manifest.selection.normalRole || proof.normalRole === true), 'PREBOOTSTRAP_STAGE_PROOF_REQUIRED');
  return { passed: true, mode: 'pre_bootstrap', deploymentId: staged.id, buildId: staged.buildId,
    manifestHash: digest(manifest), bootstrapFingerprint: verifiedBootstrapFingerprint, isolationVerified: true, businessWrites: proof.businessWrites,
    completedChecks: ['runtime_identity', 'authenticated_login', 'authentication_denials', 'request_isolation'],
    completedModules, deferredChecks: deferred, ...(proof.normalRole === true ? { normalRole: true } : {}),
    ...(proof.tradingFx ? { tradingFx: proof.tradingFx } : {}),
    ...(proof.tradeFxStagedDenials ? { tradeFxStagedDenials: proof.tradeFxStagedDenials } : {}) };
}

// Diagnostics share the request guard and identity checks, but never produce
// release evidence, even when every module succeeds.
export async function diagnoseStagedSmoke(options, { desktop = true, desktopModules, onOutcome } = {}) {
  const outcomes = [];
  let code;
  try {
    await stagedSmoke(options, {
      record(outcome) { outcomes.push(outcome); onOutcome?.(outcome); },
      desktop, desktopModules,
    });
  }
  catch (error) {
    code = /^(?:SMOKE_|NORMAL_ROLE_|MODULE_)[A-Z0-9_]+$/.test(error?.code || '') ? error.code : 'SMOKE_DIAGNOSTIC_FAILED';
  }
  return { passed: false, outcomes, ...(code ? { code } : {}) };
}

function isClosedMarketsNavigation(error) {
  return error?.code === 'SMOKE_BASELINE_NAVIGATION_FAILED' && error.smokeModule === 'markets'
    && error.smokeSurface === 'read' && error.smokeNavigationCategory === 'context_closed';
}

async function stagedSmoke({ manifest, staged, env = process.env, fetchImpl = fetch, browserFactory, afterPrerequisites = false, requireNormalRole = false } = {}, diagnostic, deferredModules = [], weeklyActivation) {
  const origin = binding(manifest, staged);
  const selected = unique(manifest.selection?.modules || []).filter(module => !deferredModules.includes(module));
  const expanded = String(env.FCOS_RAPID_NORMAL_REQUIRED_MODULES || '').split(',').map(value => value.trim())
    .filter(module => module && !deferredModules.includes(module));
  const normalModules = unique([...baselineModules, ...selected, ...expanded]);
  const missingModules = normalModules.filter(module => !Object.hasOwn(moduleReaders, module));
  if (missingModules.length) throw Object.assign(fail('MODULE_SAFE_READER_COVERAGE_MISSING'), { missingModules });
  if (manifest.moduleInventory !== undefined) {
    requireFact(Array.isArray(manifest.moduleInventory), 'SMOKE_MODULE_PATH_BINDING_MISMATCH');
    const entries = manifest.moduleInventory;
    requireFact(new Set(entries.map(entry => entry?.id)).size === entries.length, 'SMOKE_MODULE_PATH_BINDING_MISMATCH');
    for (const module of normalModules) {
      const reviewed = module === 'settings' ? ['/settings', '/settings?section=finance']
        : [moduleReaders[module].route || MODULE_SURFACES[module]?.route];
      requireFact(entries.some(entry => entry?.id === module && reviewed.includes(entry.path)), 'SMOKE_MODULE_PATH_BINDING_MISMATCH');
    }
  }

  const monthlyOfficeRequired = requiresMonthlyOfficeWorkbookSmoke(manifest);
  const normalRoleRequired = requireNormalRole || manifest.selection?.normalRole === true;
  if (manifest.paths?.includes('api/release-label.js')) {
    requireFact(normalRoleRequired && normalModules.includes('settings'), 'SMOKE_RELEASE_LABEL_ROLE_REQUIRED');
  }
  requireFact(!monthlyOfficeRequired || normalRoleRequired, 'SMOKE_MONTHLY_OFFICE_NORMAL_ROLE_REQUIRED');
  requireFact([...selected, ...expanded].every(module => baselineModules.includes(module)) || normalRoleRequired, 'NORMAL_ROLE_COVERAGE_MISSING');
  const ci = credentialsFor(env, false);
  const normal = normalRoleRequired ? credentialsFor(env, true) : null;
  const dashboardRequired = isDashboardReporterContinuation(manifest);
  requireFact(!dashboardRequired || normal?.role === 'general_manager', 'SMOKE_DASHBOARD_GROSS_PROFIT_ROLE_REQUIRED');
  requireFact(!weeklyActivation || normal?.role === 'general_manager' && normalModules.includes('admin'),
    'SMOKE_NOM_B_WEEKLY_ADMIN_REQUIRED');
  const releaseListRequired = requiresReleaseListSmoke(manifest, afterPrerequisites);
  requireFact(!releaseListRequired || normal?.role === 'general_manager', 'SMOKE_RELEASE_LIST_ADMIN_REQUIRED');
  const historyRequired = afterPrerequisites && requiresCompanyFxHistorySmoke(manifest);
  const signingRateRequired = afterPrerequisites && hasTradingFxSigningLocator(manifest.prerequisites?.plan);
  const supplierBucketRequired = requiresSupplierBucketSmoke(manifest);
  const groupedPetroleumRequired = requiresGroupedPetroleumSmoke(manifest);
  const tradingFxRequired = requiresTradingFxSmoke(manifest);
  const existingDraftRequired = requiresExistingDraftSmoke(manifest);
  requireFact(!existingDraftRequired || normal && normalModules.includes('xero_portal'), 'SMOKE_EXISTING_DRAFT_NORMAL_ROLE_REQUIRED');
  requireFact(!(historyRequired || signingRateRequired) || normal?.role === 'general_manager', 'SMOKE_COMPANY_FX_HISTORY_GM_REQUIRED');
  requireFact(!supplierBucketRequired || normal && normalModules.includes('xero_portal'), 'SMOKE_SUPPLIER_BUCKET_NORMAL_ROLE_REQUIRED');
  requireFact(!groupedPetroleumRequired || normal && normalModules.includes('xero_portal'), 'SMOKE_GROUPED_PETROLEUM_NORMAL_ROLE_REQUIRED');
  requireFact(!tradingFxRequired || normal && normalModules.includes('xero_portal'), 'SMOKE_TRADING_FX_NORMAL_ROLE_REQUIRED');
  requireFact(!normalModules.includes('admin') || normal?.role === 'general_manager', 'NORMAL_ROLE_ADMIN_REQUIRES_APPROVED_GM');
  requireFact(!env.FCOS_E2E_VERCEL_BYPASS || /^[a-zA-Z0-9]{32}$/.test(env.FCOS_E2E_VERCEL_BYPASS), 'SMOKE_PROTECTION_CREDENTIAL_INVALID');
  await verifyIdentity(origin, manifest, fetchImpl, env.FCOS_E2E_VERCEL_BYPASS);
  const outlookStartup = await verifyOutlookStartupDelivery({ manifest, origin, fetchImpl, bypass: env.FCOS_E2E_VERCEL_BYPASS });
  const staffPaymentBinding = requiresStaffPaymentStageBinding(manifest)
    ? await checkStaffPaymentStageBinding({ manifest, staged, fetchImpl, bypass: env.FCOS_E2E_VERCEL_BYPASS }) : undefined;
  const launch = browserFactory || (async options => (await import('@playwright/test')).chromium.launch(options));
  let browserRecovery;
  async function runRole(options) {
    try {
      return await browserRun(options);
    } catch (error) {
      if (diagnostic || browserRecovery || !isClosedMarketsNavigation(error)) throw error;
      // A fresh gated browser reruns the interrupted role in full. The other
      // role and the staged deployment are untouched. Cleanup failure cannot retry.
      const started = performance.now();
      browserRecovery = { module: 'markets', category: 'context_closed', role: options.normal ? 'normal' : 'restricted' };
      const evidence = await browserRun(options);
      browserRecovery.elapsedMs = Math.round(performance.now() - started);
      return evidence;
    }
  }
  const restricted = await runRole({ origin, manifest, staged, credentials: ci, normal: false, modules: baselineModules, env, browserFactory: launch,
    supplierBucketRequired, groupedPetroleumRequired, tradingFxRequired, existingDraftRequired });
  const ordinary = normal ? await runRole({ origin, manifest, staged, credentials: normal, normal: true, modules: normalModules, env, browserFactory: launch,
    diagnostic, historyRequired, supplierBucketRequired, groupedPetroleumRequired, tradingFxRequired, signingRateRequired, existingDraftRequired,
    releaseListRequired, weeklyActivation }) : null;
  if (weeklyActivation) requireFact(ordinary?.weeklyRuntime, 'SMOKE_NOM_B_WEEKLY_RUNTIME_UNVERIFIED');
  const tradeFxStagedDenials = await collectTradeFxStagedDenials({ manifest, staged, fetchImpl, bypass:env.FCOS_E2E_VERCEL_BYPASS });
  return { passed: true, deploymentId: staged.id, buildId: staged.buildId, login: true, restrictedAccess: true, businessWrites: 0,
    modules: unique([...restricted.modules, ...(ordinary?.modules || [])]), restrictedEvidence: restricted,
    ...(staffPaymentBinding ? { staffPaymentBinding } : {}),
    ...(outlookStartup ? { outlookStartup } : {}),
    ...(ordinary ? { normalRole: true, normalRoleEvidence: ordinary } : {}),
    ...(browserRecovery ? { browserRecovery } : {}),
    ...(tradeFxStagedDenials ? { tradeFxStagedDenials } : {}),
    ...(supplierBucketRequired ? { supplierBucket: { restrictedVerified: restricted.supplierBucketVerified === true,
      normalVerified: ordinary?.supplierBucketVerified === true } } : {}),
    ...(groupedPetroleumRequired ? { groupedPetroleum: { restrictedVerified: restricted.groupedPetroleumVerified === true,
      normalVerified: ordinary?.groupedPetroleumVerified === true,
      desktopVerified: ordinary?.desktopChecks.some(check => check.groupedPetroleumControl === true) === true } } : {}),
    ...(tradingFxRequired ? { tradingFx: { restrictedVerified: restricted.tradingFxVerified === true,
      normalVerified: ordinary?.tradingFxVerified === true,
      desktopVerified: ordinary?.desktopChecks.some(check => check.tradingFxPanel === true) === true } } : {}),
    ...(existingDraftRequired ? { existingDraft: {
      restrictedVerified: restricted.existingDraftDenialsVerified === true,
      normalVerified: ordinary?.existingDraftDenialsVerified === true,
      desktopHeldVerified: ordinary?.desktopChecks.some(check => check.existingDraftHeld === true) === true,
    } } : {}),
    ...(releaseListRequired ? { releaseList: ordinary?.releaseList } : {}),
    ...(weeklyActivation ? { weeklyRuntime: ordinary.weeklyRuntime } : {}),
    ...(requiresWeeklyOutcomeSmoke(manifest) ? { weeklyOutcome: ordinary?.weeklyOutcome } : {}),
    ...(monthlyOfficeRequired ? { monthlyOffice: ordinary?.monthlyOfficeVerified } : {}),
    ...(dashboardRequired ? { dashboardGrossProfit: ordinary?.dashboardGrossProfit } : {}),
    ...(requiresDashboardExpectedProfitSmoke(manifest) ? { dashboardExpectedProfit: ordinary?.dashboardExpectedProfit } : {}),
    ...(requiresWorkNotificationsSmoke(manifest) ? { workNotifications: ordinary?.workNotifications } : {}),
    ...(requiresDashboardGpAxisSmoke(manifest) ? { dashboardGpAxis: ordinary?.dashboardGpAxis } : {}),
    ...(requiresDashboardSelectedYearSmoke(manifest) ? { dashboardSelectedYear: ordinary?.dashboardSelectedYear } : {}),
    ...(isFixedExtraCostContinuation(manifest) ? { fixedExtraCost: ordinary?.fixedExtraCost } : {}),
    ...(ordinary?.companyFxHistory ? { companyFxHistory: ordinary.companyFxHistory } : {}),
    ...(ordinary?.signingRateDigest ? { signingRateDigest: ordinary.signingRateDigest } : {}) };
}

export async function observeLive({ manifest, staged, durationMs = 300000, fetchImpl = fetch, now = Date.now,
  sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  binding(manifest, staged);
  requireFact(Number.isFinite(durationMs) && durationMs >= 300000 && durationMs <= 3600000, 'LIVE_OBSERVATION_DURATION_INVALID');
  const modules = unique([...baselineModules, ...(manifest.selection?.modules || [])]);
  requireFact(modules.every(module => Object.hasOwn(moduleReaders, module)), 'MODULE_SAFE_READER_COVERAGE_MISSING');
  const started = now(); let last = started, samples = 0;
  requireFact(Number.isFinite(started), 'LIVE_OBSERVATION_CLOCK_INVALID');
  const probes = [];
  while (true) {
    requireFact(samples <= Math.ceil(durationMs / 30000) + 1, 'LIVE_OBSERVATION_CLOCK_NOT_ADVANCING');
    let probe = 'runtime_identity', moduleId;
    try {
      await verifyIdentity(canonicalOrigin, manifest, fetchImpl, undefined, step => { probe = step; });
      if (!samples) {
        probe = 'outlook_startup';
        await verifyOutlookStartupDelivery({ manifest, origin: canonicalOrigin, fetchImpl, live: true });
      }
      for (const module of modules) {
        probe = 'module_auth_boundary';
        moduleId = module;
        const path = moduleReaders[module].path;
        // Anonymous GETs exercise only the read route's authentication boundary;
        // no session, new private data, Xero admission or credential refresh occurs.
        await publicJson(`${canonicalOrigin}${path}`, { fetchImpl, expectedStatus: 401 });
        if (!samples) probes.push({ module, path, status: 401, authenticationRequired: true });
      }
    } catch (error) {
      const elapsed = now() - started;
      const elapsedMs = Number.isFinite(elapsed) && elapsed >= 0 ? Math.round(elapsed) : 0;
      const kind = ['transport', 'response', 'body'].includes(error?.readKind) ? error.readKind : 'identity';
      const code = ['SMOKE_RUNTIME_IDENTITY_MISMATCH', 'SMOKE_STATIC_RUNTIME_IDENTITY_MISMATCH'].includes(error?.code)
        ? error.code : 'SMOKE_BOUND_READ_FAILED';
      throw Object.assign(fail(code), { liveObservationFailure: {
        probe, sample: samples + 1, completedSamples: samples, elapsedMs, kind,
        ...(moduleId ? { module: moduleId } : {}), ...(error?.httpStatus ? { httpStatus: error.httpStatus } : {}),
      } });
    }
    samples++;
    const observed = now();
    requireFact(Number.isFinite(observed) && observed >= last, 'LIVE_OBSERVATION_CLOCK_INVALID');
    last = observed;
    if (observed - started >= durationMs) break;
    await sleep(Math.min(30000, durationMs - (observed - started)));
  }
  return { passed: true, deploymentId: staged.id, buildId: staged.buildId, observationMs: last - started, samples,
    businessWrites: 0, authenticatedDataCoverage: false, readProbes: probes, protectionBypassUsed: false };
}
