import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { load } from 'js-yaml';
import { readOutlookNomBPreviewRuntime } from '../scripts/lib/rapid-release/outlook-nom-b-preview-runtime.mjs';
import { artifactDigest } from '../scripts/lib/rapid-release/build.mjs';
import { executeOutlookNomBPreviewUpload, prepareOutlookNomBPreviewUpload, readOutlookNomBPreviewOperation } from '../scripts/lib/rapid-release/outlook-nom-b-preview-upload.mjs';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { prepareOutlookNomBPreview, verifyOutlookNomBPreviewReadback } from '../scripts/lib/rapid-release/outlook-nom-b-preview-plan.mjs';

const now = Date.parse('2026-12-20T03:00:00.000Z');
const id = digit => digit.repeat(8) + '-' + digit.repeat(4) + '-' + digit.repeat(4) + '-' + digit.repeat(4) + '-' + digit.repeat(12);
const refused = /OUTLOOK_NOM_B_PROTECTED_PREVIEW_REFUSED/u;

test('credential-free Preview preflight installs locked controller dependencies before starting the CLI', () => {
  const workflow = load(readFileSync(new URL('../.github/workflows/fcos-outlook-nom-b-preview.yml', import.meta.url), 'utf8'));
  const { steps } = workflow.jobs.preflight;
  const install = steps.findIndex(step => step.run === 'npm ci --include=dev --ignore-scripts --no-audit --no-fund'
    && step['working-directory'] === 'controller');
  const verify = steps.findIndex(step => step.run === 'node controller/scripts/rapid-release-outlook-nom-b-preview.mjs preflight');
  assert.ok(install >= 0 && verify > install);
});

function inputs() {
  const pins = targets();
  return {
    now, expiresAt: new Date(now + 60_000).toISOString(),
    operationId: 'nom-b-outlook-preview-2d5721678314-' + id('a'),
    candidate: { sha: '2d57216783149cb0368d624e2ef4db954bdd994d', sourceDigest: '1'.repeat(64), lockDigest: '2'.repeat(64) },
    build: { target: 'preview', candidateSha: '2d57216783149cb0368d624e2ef4db954bdd994d',
      sourceDigest: '1'.repeat(64), lockDigest: '2'.repeat(64), buildId: '4'.repeat(64),
      artifactDigest: '5'.repeat(64), qualityPassed: true },
    live: { id: 'dpl_Live', sha: '59882ea38f608fe89ee5cd234f34ce631dee1e4b' },
    project: { id: pins.projectId, accountId: pins.teamId, autoAssignCustomDomains: false,
      ssoProtection: { deploymentType: 'all_except_custom_domains' } },
    enrollment: { tenantId: id('c'), applicationId: id('d'), productionApplicationId: id('e'), mailboxId: id('f'),
      fcosUserId: id('b'), mailbox: 'fcos-outlook-pilot@cosulich.com.hk', scope: 'NomB.PreviewIdentity',
      singleTenant: true, assignmentRequired: true, accessTokenVersion: 2, activeFcosPilot: true, fcosAdmin: false,
      assignedPrincipalIds: [id('f')], graphScopes: [], clientSecrets: 0 },
  };
}

test('generates a short-lived deployment-only plan that disables filing and uses a separate pilot app', () => {
  const input = inputs();
  const plan = prepareOutlookNomBPreview(input);
  assert.equal(plan.target, 'preview');
  assert.equal(plan.environment.FCOS_ENABLE_NOMINATION_FILING, 'false');
  assert.equal(plan.environment.SUPABASE_URL, `https://${targets().supabaseProject}.supabase.co`);
  assert.equal(plan.environment.FCOS_ENABLE_FCUNO_FEDERATION, 'true');
  assert.equal(plan.environment.FCOS_NOM_B_PREVIEW_IDENTITY_APP_ID, input.enrollment.applicationId);
  for (const alter of [
    value => { value.project.autoAssignCustomDomains = true; },
    value => { value.project.ssoProtection = null; },
    value => { delete value.build; },
    value => { value.build.target = 'production'; },
    value => { value.build.qualityPassed = false; },
    value => { value.build.lockDigest = '9'.repeat(64); },
    value => { value.live.sha = 'c'.repeat(40); },
    value => { value.enrollment.fcosAdmin = true; },
    value => { value.enrollment.productionApplicationId = value.enrollment.applicationId; },
    value => { value.enrollment.assignedPrincipalIds.push(id('a')); },
    value => { value.enrollment.graphScopes.push('Mail.Read'); },
    value => { value.expiresAt = new Date(now + 24 * 60 * 60 * 1000 + 1).toISOString(); },
  ]) {
    const changed = inputs();
    alter(changed);
    assert.throws(() => prepareOutlookNomBPreview(changed), refused);
  }
});

function runtimeProof() {
  const input = inputs(), plan = prepareOutlookNomBPreview(input), pins = targets();
  const url = 'fcos-abcdef123-' + pins.team + '.vercel.app';
  const proof = { plan, live: input.live, project: input.project, now, deployment: {
    id: 'dpl_Preview', url, target: null, readyState: 'READY', projectId: pins.projectId,
    ownerId: pins.teamId, meta: { fcosNomBPreviewOperationId: plan.operationId,
      fcosNomBPreviewPlanHash: digest(plan), fcosNomBPreviewBuildId: plan.build.id,
      fcosNomBPreviewArtifactDigest: plan.build.artifactDigest, githubCommitSha: plan.candidate.sha },
  }, runtime: { commit: plan.candidate.sha, sourceDigest: plan.candidate.sourceDigest, buildId: plan.build.id,
    filingStatus: 'NOMINATION_FILING_NOT_ACTIVATED',
    mailboxAuth: { tenantId: id('c'), clientId: id('d'), scope: 'NomB.PreviewIdentity' } } };
  return { proof, url };
}

test('binds Outlook redirects to an immutable read-only Preview with a matching artifact', () => {
  const { proof, url } = runtimeProof();
  const verified = verifyOutlookNomBPreviewReadback(proof);
  assert.equal(verified.outlookBrokerRedirect, 'brk-multihub://' + url);
  assert.equal(verified.outlookSpaRedirect, 'https://' + url + '/outlook/nom-b.html');
  assert.equal(verified.mailboxAuthorizationPending, true);
  for (const alter of [
    value => { value.deployment.target = 'production'; },
    value => { value.deployment.id = value.live.id; },
    value => { value.deployment.meta.fcosNomBPreviewPlanHash = '3'.repeat(64); },
    value => { delete value.deployment.meta.fcosNomBPreviewArtifactDigest; },
    value => { value.deployment.meta.fcosNomBPreviewBuildId = '9'.repeat(64); },
    value => { value.deployment.url = 'fcos.fcuno.com'; },
    value => { value.project.ssoProtection = null; },
    value => { value.live.id = value.deployment.id; },
    value => { value.runtime.mailboxAuth.clientId = id('e'); },
    value => { value.runtime.filingStatus = 'enabled'; },
  ]) {
    const changed = structuredClone(proof);
    alter(changed);
    assert.throws(() => verifyOutlookNomBPreviewReadback(changed));
  }
});


function artifactFixture(t) {
  const input = inputs();
  const directory = mkdtempSync(join(tmpdir(), 'fcos-nom-b-preview-test-'));
  t.after(() => rmSync(directory, { recursive: true }));
  const target = targets();
  const output = join(directory, '.vercel/output');
  mkdirSync(join(output, 'static'), { recursive: true });
  writeFileSync(join(directory, '.vercel/project.json'), JSON.stringify({ projectId: target.projectId, orgId: target.teamId }));
  writeFileSync(join(output, 'config.json'), JSON.stringify({ version: 3 }));
  const nativeReceipt = join(output, 'builds.json');
  const nativeBuild = { target: 'preview', cliVersion: '68.2.0' };
  writeFileSync(nativeReceipt, JSON.stringify(nativeBuild));
  const version = join(output, 'static/app-version.json');
  writeFileSync(version, JSON.stringify({ buildId: input.build.buildId, commit: input.candidate.sha,
    sourceDigest: input.candidate.sourceDigest }));
  input.build.artifactDigest = artifactDigest(output);
  const request = { inputs: input, outputDirectory: directory, reviewedPlanHash: digest(prepareOutlookNomBPreview(input)),
    buildManifest: { candidate: input.candidate, build: { buildId: input.build.buildId } } };
  return { input, request, target, output, version, nativeReceipt, nativeBuild };
}

test('the native upload request carries only the verified Preview artifact and recovers by exact metadata', t => {
  const { input, request, target, output, version, nativeReceipt, nativeBuild } = artifactFixture(t);
  const upload = prepareOutlookNomBPreviewUpload(request);
  assert.deepEqual(upload.args.slice(0, 5), ['deploy', '--prebuilt', '--environment', 'preview', '--no-wait']);
  assert.ok(!upload.args.includes('--skip-domain'));
  assert.ok(upload.args.includes('FCOS_ENABLE_NOMINATION_FILING=false'));
  assert.ok(!upload.args.some(arg => arg.startsWith('SUPABASE_SERVICE_ROLE_KEY=') || arg.startsWith('SUPABASE_SECRET_KEY=')));
  assert.ok(!upload.args.includes('--prod'));
  const deployment = { id: 'dpl_Preview', projectId: target.projectId, ownerId: target.teamId, target: null,
    readyState: 'BUILDING', meta: upload.metadata };
  assert.deepEqual(readOutlookNomBPreviewOperation({ upload, deployments: [] }), { outcome: 'unknown' });
  assert.deepEqual(readOutlookNomBPreviewOperation({ upload, deployments: [deployment] }),
    { outcome: 'found', id: deployment.id, state: 'BUILDING' });
  assert.throws(() => readOutlookNomBPreviewOperation({ upload, deployments: [deployment, deployment] }), /UPLOAD_REFUSED/);
  assert.throws(() => readOutlookNomBPreviewOperation({ upload, deployments: [{ ...deployment, target: 'production' }] }), /UPLOAD_REFUSED/);
  assert.throws(() => prepareOutlookNomBPreviewUpload({ ...request, reviewedPlanHash: '0'.repeat(64) }), /UPLOAD_REFUSED/);
  writeFileSync(version, JSON.stringify({ commit: '0'.repeat(40) }));
  assert.throws(() => prepareOutlookNomBPreviewUpload(request), /ARTIFACT_DIGEST_CHANGED/);
  writeFileSync(version, JSON.stringify({ buildId: input.build.buildId, commit: input.candidate.sha,
    sourceDigest: input.candidate.sourceDigest }));
  for (const invalid of [{ ...nativeBuild, error: {} }, { ...nativeBuild, target: 'production' },
    { ...nativeBuild, cliVersion: '54.20.1' }]) {
    writeFileSync(nativeReceipt, JSON.stringify(invalid));
    input.build.artifactDigest = artifactDigest(output);
    const reviewedPlanHash = digest(prepareOutlookNomBPreview(input));
    assert.throws(() => prepareOutlookNomBPreviewUpload({ ...request, reviewedPlanHash }), /UPLOAD_REFUSED/);
  }
});


test('a lost upload acknowledgement resolves the original native operation without another upload', async t => {
  const { request, target } = artifactFixture(t);
  const { plan, planHash, metadata } = prepareOutlookNomBPreviewUpload(request);
  const records = [];
  const diagnostics = [];
  let submissions = 0;
  let visible = false;
  const deployment = { id: 'dpl_Preview', projectId: target.projectId, ownerId: target.teamId, target: null,
    readyState: 'READY', meta: metadata };
  const deps = {
    plan, reviewedPlanHash: planHash, readUploadInputs: async () => request,
    withOwner: async (_plan, work) => work(async () => 'a'.repeat(64)), now: () => now, wait: async () => {},
    reportSubmissionFailure: code => diagnostics.push(code),
    journal: { read: async () => records, async append(event, data, { expectedPreviousHash }) {
      assert.equal(expectedPreviousHash, records.at(-1)?.payload.recordHash ?? null);
      const record = { payload: { event, data, recordHash: digest({ event, data }) } };
      records.push(record);
      return record;
    } },
    provider: { async verifyAbsent() { return true; }, async submit() {
      submissions += 1;
      throw new Error('NOM_B_PREVIEW_NATIVE_CLI_EXITED', { cause: new Error('private provider stderr') });
    },
      async discover() { return visible ? [deployment] : []; } },
  };
  await assert.rejects(executeOutlookNomBPreviewUpload({ ...deps, reconcileOnly: true }), /UPLOAD_REFUSED/);
  await assert.rejects(executeOutlookNomBPreviewUpload(deps), /OUTCOME_UNKNOWN/);
  await assert.rejects(executeOutlookNomBPreviewUpload(deps), /OUTCOME_UNKNOWN/);
  assert.equal(submissions, 1);
  visible = true;
  const resolved = await executeOutlookNomBPreviewUpload(deps);
  assert.equal(resolved.payload.data.deploymentId, deployment.id);
  assert.equal(await executeOutlookNomBPreviewUpload(deps), resolved);
  assert.equal(submissions, 1);
  assert.deepEqual(diagnostics, ['NOM_B_PREVIEW_NATIVE_CLI_EXITED']);
});


test('hosted Preview readback uses the exact protected origin and refuses an enabled filing route', async () => {
  const { proof, url } = runtimeProof();
  const requested = [];
  const bodies = {
    '/app-version.json': [200, proof.runtime],
    '/api/outlook/nomination-filing': [503, { code: proof.runtime.filingStatus }],
    '/api/outlook/nom-b-preview-identity': [200, { mailboxAuth: proof.runtime.mailboxAuth }],
  };
  const deps = { ...proof, automationAccess: 'fixture-only', now: () => now, async fetchImpl(target, options) {
    requested.push(target.pathname);
    assert.equal(target.origin, 'https://' + url);
    if (options.redirect === 'manual') {
      assert.equal(target.pathname, '/app-version.json');
      assert.deepEqual(options.headers, { accept: 'application/json' });
      return { status: 401, url: target.href, headers: new Headers() };
    }
    assert.equal(options.redirect, 'error');
    assert.equal(options.headers['x-vercel-protection-bypass'], 'fixture-only');
    const [status, body] = bodies[target.pathname];
    return { status, url: target.href, headers: new Headers({ 'content-type': 'application/json' }),
      text: async () => JSON.stringify(body) };
  } };
  await assert.rejects(readOutlookNomBPreviewRuntime({ ...deps, deployment: { ...proof.deployment, target: 'production' } }), refused);
  assert.deepEqual(requested, []);
  const result = await readOutlookNomBPreviewRuntime(deps);
  assert.equal(result.mailboxAuthorizationPending, true);
  assert.equal(requested.length, 4);
  assert.equal(JSON.stringify(result).includes('fixture-only'), false);
  await assert.rejects(readOutlookNomBPreviewRuntime({
    ...deps,
    async fetchImpl(url) {
      return { status: 200, url: url.href, headers: new Headers() };
    },
  }), /RUNTIME_REFUSED/);
  bodies['/api/outlook/nomination-filing'] = [200, { ok: true }];
  await assert.rejects(readOutlookNomBPreviewRuntime(deps), /PREVIEW_RUNTIME_REFUSED/);
});

test('current live baseline is bound to its deployment and a Salesforce sandbox receipt', () => {
  const changed = inputs();
  changed.candidate.sha = changed.live.sha = changed.build.candidateSha = 'bdfa3d053388bba5ddc9f11db32d8350966990ba';
  changed.live.id = 'dpl_93HWiFQYk2ShcTTRUoRKinoc4Dhv';
  changed.operationId = 'nom-b-outlook-preview-bdfa3d053388-' + id('a');
  assert.throws(() => prepareOutlookNomBPreview(changed), refused);
  changed.sandboxReceipt = { id: 123, manifestHash: 'a'.repeat(64) };
  const plan = prepareOutlookNomBPreview(changed);
  assert.equal(plan.environment.FCOS_ENABLE_NOMINATION_FILING, 'false');
  assert.deepEqual(plan.sandboxReceipt, changed.sandboxReceipt);
  changed.live.id = 'dpl_Other';
  assert.throws(() => prepareOutlookNomBPreview(changed), refused);
});
