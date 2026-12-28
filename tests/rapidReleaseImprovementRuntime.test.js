import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, writeFile, rm, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { FCOS_CONNECTION_POLICY, fcosConnectionIdentifier } from '../config/fcosConnections.js';
import { handleReleaseObstacle, recordVerifiedLearning, releaseObstacleInputs } from '../scripts/lib/rapid-release/improvement-runtime.mjs';
const hash = value => createHash('sha256').update(value).digest('hex');
const canonical = value => JSON.stringify(value, (_, item) => item && typeof item === 'object' && !Array.isArray(item) ? Object.fromEntries(Object.entries(item).sort(([a], [b]) => a.localeCompare(b))) : item);
const digest = value => hash(canonical(value));
const controllerDirectory = resolve('.');
const manifest = { releaseId: 'release-fixture-one', targets: { repository: fcosConnectionIdentifier('github', 'Repository'), projectId: fcosConnectionIdentifier('vercel', 'Project ID'), teamId: fcosConnectionIdentifier('vercel', 'Team ID'), origin: new URL(FCOS_CONNECTION_POLICY.attestation.endpoint).origin }, candidate: { sha: 'a'.repeat(40) }, build: { buildId: 'fixture-build', publicEnvironment: {} } };
const registry = { schemaVersion: 1, recipes: [] };
const journal = () => { const records = []; return { records, read: async () => records, append: async (event, data) => records.push({ payload: { event, data } }) }; };
const recipe = (incident, patch = {}) => ({ schemaVersion: 1, id: 'reconcile-original-fixture', status: 'verified', kind: incident.kind, action: 'reconcile_original_operation', preconditions: incident.inputs, proof: { reproduced: true, regressionPassed: true, sourceDigest: incident.inputs.source, checkDigest: 'c'.repeat(64) }, ...patch });
async function fixture(run) { const directory = await mkdtemp(join(tmpdir(), 'fcos-improvement-test-')); try { await run({ directory, outputFile: join(directory, 'incident.json') }); } finally { await rm(directory, { recursive: true, force: true }); } }
const call = options => handleReleaseObstacle({ manifest, controllerDirectory, registry, phase: 'stage', ...options });

test('learning preconditions follow source rather than a new execution ID or timestamp', async () => {
  const first = await releaseObstacleInputs({ manifest, controllerDirectory });
  const repeated = await releaseObstacleInputs({ manifest: { ...manifest, releaseId: 'release-fixture-next', createdAt: new Date().toISOString() }, controllerDirectory });
  assert.deepEqual(first, repeated);
  const changed = await releaseObstacleInputs({ manifest: { ...manifest, candidate: { sha: 'b'.repeat(40) } }, controllerDirectory });
  assert.notEqual(first.source, changed.source);
});

test('unknown failures are captured once with no raw provider message, stack, credential or unowned code', async () => fixture(async ({ outputFile }) => {
  const error = { code: 'MALICIOUS_SECRET_CODE', message: 'Bearer PRIVATE_TOKEN password=PRIVATE_PASSWORD', stack: 'PRIVATE_STACK' };
  const first = await call({ error, outputFile, completedSteps: ['lint', 'password=PRIVATE_PASSWORD'] });
  const second = await call({ error, outputFile });
  assert.equal(first.state, 'supervisor_diagnosis');
  assert.equal(first.workRequest.type, 'supervisor_work_request');
  assert.equal(first.incident.code, 'UNCLASSIFIED_RELEASE_OBSTACLE');
  assert.equal(first.incident.signature, second.incident.signature);
  const stored = await readFile(outputFile, 'utf8');
  assert.equal(JSON.parse(stored).records.filter(record => record.payload.event === 'obstacle.detected').length, 1);
  assert.doesNotMatch(stored, /PRIVATE_|MALICIOUS|Bearer/);
}));

test('fixed browser failures retain their diagnostic code without accepting unknown smoke codes', async () => fixture(async ({ outputFile }) => {
  const known = await call({ error: { code: 'SMOKE_BROWSER_BASELINE_DASHBOARD_FAILED', message: 'PRIVATE_DETAILS' }, outputFile });
  const unknown = await call({ error: { code: 'SMOKE_PRIVATE_PROVIDER_DETAIL', message: 'PRIVATE_DETAILS' }, outputFile });
  assert.equal(known.incident.code, 'SMOKE_BROWSER_BASELINE_DASHBOARD_FAILED');
  assert.equal(known.incident.kind, 'test_failure');
  assert.equal(unknown.incident.code, 'UNCLASSIFIED_RELEASE_OBSTACLE');
  assert.doesNotMatch(await readFile(outputFile, 'utf8'), /PRIVATE_DETAILS|PRIVATE_PROVIDER_DETAIL/);
}));

test('real original-operation discovery records only a matching applied native result and never submits', async () => fixture(async ({ outputFile }) => {
  const j = journal(), request = { buildId: manifest.build.buildId, candidateSha: manifest.candidate.sha, artifactDigest: 'd'.repeat(64) };
  await j.append('stage.intent', { operationId: `${manifest.releaseId}-stage`, request, requestHash: digest(request) });
  const incident = (await call({ error: { code: 'ORIGINAL_OPERATION_READBACK_REQUIRED' }, outputFile })).incident;
  let discoveries = 0, ownerships = 0;
  const provider = { assertOwnership: async () => { ownerships++; }, discover: async context => {
    discoveries++; assert.deepEqual(context.request, request); assert.equal(context.operationId, `${manifest.releaseId}-stage`);
    return { outcome: 'applied', result: { id: 'dpl_fixtureOne', url: 'https://fcos-a1b2c3d4e-hocheunglai-6535s-projects.vercel.app', target: 'production', state: 'READY', operationId: context.operationId, manifestHash: digest(manifest), sha: manifest.candidate.sha, buildId: manifest.build.buildId, artifactDigest: request.artifactDigest, token: 'PRIVATE_IGNORED' } };
  }, stage: async () => { throw Error('must never submit'); } };
  const result = await call({ error: { code: 'ORIGINAL_OPERATION_READBACK_REQUIRED' }, journal: j, provider, outputFile, registry: { schemaVersion: 1, recipes: [recipe(incident)] } });
  assert.equal(result.state, 'resume_checkpoint');
  assert.equal(discoveries, 1); assert.equal(ownerships, 1);
  assert.equal(j.records.filter(record => record.payload.event === 'stage.result').length, 1);
  assert.equal(result.measuredSavings, null);
  assert.equal(result.proof.measurement.providerMethodCalls, 2);
  assert.equal(JSON.stringify(j.records).includes('PRIVATE_'), false);
  const repeated = await call({ error: { code: 'ORIGINAL_OPERATION_READBACK_REQUIRED' }, journal: j, provider, outputFile, registry: { schemaVersion: 1, recipes: [recipe(incident)] } });
  assert.equal(repeated.state, 'already_verified'); assert.equal(discoveries, 1);
}));

test('unknown original readback remains pending and preserves the original intent', async () => fixture(async ({ outputFile }) => {
  const j = journal(), request = { buildId: manifest.build.buildId };
  await j.append('stage.intent', { operationId: `${manifest.releaseId}-stage`, request, requestHash: digest(request) });
  const incident = (await call({ error: { code: 'ORIGINAL_OPERATION_READBACK_REQUIRED' }, outputFile })).incident;
  const provider = { assertOwnership: async () => {}, discover: async () => ({ outcome: 'unknown' }) };
  const result = await call({ error: { code: 'ORIGINAL_OPERATION_READBACK_REQUIRED' }, journal: j, provider, outputFile, registry: { schemaVersion: 1, recipes: [recipe(incident)] } });
  assert.equal(result.state, 'awaiting_original_outcome');
  assert.equal(j.records.filter(record => record.payload.event === 'stage.intent').length, 1);
  assert.equal(j.records.some(record => ['stage.result', 'repair.verified', 'repair.disabled'].includes(record.payload.event)), false);
}));

test('version mismatch cannot reuse a recipe, two prior attempts escalate and failed deterministic repair disables its recipe', async () => fixture(async ({ outputFile }) => {
  const incident = (await call({ error: { code: 'BUILD_FAILED' }, outputFile })).incident;
  let actions = 0;
  const known = recipe(incident, { action: 'repair_fixture', deterministic: true });
  const configured = { schemaVersion: 1, recipes: [known], trustedHandlers: { repair_fixture: async () => { actions++; throw Error('PRIVATE_PROVIDER_ERROR'); } }, authority: async () => {} };
  const mismatch = await call({ error: { code: 'BUILD_FAILED' }, outputFile, registry: { ...configured, recipes: [{ ...known, preconditions: { ...incident.inputs, tools: 'e'.repeat(64) } }] } });
  assert.equal(mismatch.state, 'supervisor_diagnosis'); assert.equal(actions, 0);
  const j = journal();
  for (let attempt = 0; attempt < 2; attempt++) await j.append('repair.attempted', { signature: incident.signature, approach: 'event-driven-recovery' });
  const escalated = await call({ error: { code: 'BUILD_FAILED' }, outputFile, journal: j, registry: configured });
  assert.equal(escalated.state, 'escalate_analysis'); assert.equal(actions, 0);
  const other = journal();
  const failed = await call({ error: { code: 'BUILD_FAILED' }, outputFile, journal: other, registry: configured });
  assert.equal(failed.recipeDisabled, true); assert.equal(actions, 1);
  await call({ error: { code: 'BUILD_FAILED' }, outputFile, journal: other, registry: configured });
  assert.equal(actions, 1);
}));

test('learning requires proof, exact input preconditions, authority and a separate version-controlled worktree', async () => fixture(async ({ directory, outputFile }) => {
  const repo = join(directory, 'repo'), worktree = join(directory, 'worktree'); await mkdir(repo);
  const git = (args, cwd = repo) => execFileSync('git', args, { cwd, stdio: 'pipe' });
  git(['init']); git(['config', 'user.email', 'fixture@example.invalid']); git(['config', 'user.name', 'Fixture']);
  await writeFile(join(repo, 'recipes.json'), '{"schemaVersion":1,"recipes":[]}\n'); git(['add', 'recipes.json']); git(['commit', '-m', 'fixture']); git(['worktree', 'add', '-b', 'codex/fixture', worktree]);
  const incident = (await call({ error: { code: 'BUILD_FAILED' }, outputFile })).incident;
  const known = recipe(incident);
  const proof = { ...known.proof, originalOperationsPreserved: true, authorityExpanded: false };
  await assert.rejects(recordVerifiedLearning({ registryFile: join(worktree, 'recipes.json'), controllerDirectory, recipe: known, incident, proof: { ...proof, regressionPassed: false }, authority: async () => {} }), { code: 'LEARNING_VERIFIED_REPRODUCTION_REQUIRED' });
  const result = await recordVerifiedLearning({ registryFile: join(worktree, 'recipes.json'), controllerDirectory, recipe: known, incident, proof, authority: async () => {} });
  assert.equal(result.recorded, true);
  const stored = JSON.parse(await readFile(join(worktree, 'recipes.json'), 'utf8'));
  assert.equal(stored.recipes[0].proof.checkDigest, proof.checkDigest);
  await assert.rejects(recordVerifiedLearning({ registryFile: join(worktree, 'recipes.json'), controllerDirectory: worktree, recipe: known, incident, proof, authority: async () => {} }), { code: 'LEARNING_REQUIRES_SEPARATE_ISOLATED_WORKTREE' });
}));

test('smoke obstacles keep allowlisted attribution and distinct module signatures', async () => fixture(async ({ outputFile }) => {
  const log = journal();
  for (const smokeModule of ['review', 'hedge_desk', 'private-value']) {
    await call({ outputFile, journal: log, error: { code: 'SMOKE_AUTHENTICATED_READ_FAILED', smokeModule, smokeSurface: 'read' } });
  }
  const obstacles = log.records.filter(({ payload }) => payload.event === 'obstacle.detected').map(({ payload }) => payload.data);
  assert.equal(new Set(obstacles.map(item => item.signature)).size, 3);
  assert.deepEqual(obstacles.map(item => item.inputs.smokeModule), ['review', 'hedge_desk', undefined]);
  assert.ok(!JSON.stringify(obstacles).includes('private-value'));
  const original = obstacles[0];
  const resumed = await call({ outputFile, journal: log, error: {
    code: original.code, smokeModule: original.inputs.smokeModule, smokeSurface: original.inputs.smokeSurface,
  } });
  assert.equal(resumed.incident.signature, original.signature);
  assert.equal(log.records.filter(({ payload }) => payload.event === 'obstacle.detected').length, 3);
}));

test('baseline navigation incidents retain only allowlisted diagnostic categories', async () => fixture(async ({ outputFile }) => {
  const log = journal();
  const inputs = { code: 'SMOKE_BASELINE_NAVIGATION_FAILED', smokeModule: 'markets', smokeSurface: 'read' };
  const incidents = [];
  for (const category of ['timeout', 'interrupted', 'PRIVATE_BROWSER_DETAIL']) {
    const result = await call({ outputFile, journal: log, error: { ...inputs, smokeNavigationCategory: category } });
    incidents.push(result.incident);
  }
  assert.deepEqual(incidents.map(({ inputs }) => inputs.smokeNavigationCategory), ['timeout', 'interrupted', undefined]);
  assert.equal(new Set(incidents.map(({ signature }) => signature)).size, 3);
  assert.ok(!JSON.stringify(log.records).includes('PRIVATE_BROWSER_DETAIL'));
}));

test('browser failure classification survives persistence and never retains arbitrary diagnostic values', async () => fixture(async ({ outputFile }) => {
  const j = journal();
  const safe = { kind: 'gate_denial', role: 'normal', phase: 'desktop' };
  const captured = await call({ error: { code: 'SMOKE_BROWSER_NETWORK_OR_RUNTIME_FAILURE', smokeBrowserDiagnostic: safe,
    message: 'Bearer PRIVATE_CONTENT' }, outputFile, journal: j });
  assert.equal(captured.incident.inputs.smokeBrowserKind, 'gate_denial');
  assert.equal(captured.incident.inputs.smokeBrowserRole, 'normal');
  assert.equal(captured.incident.inputs.smokeBrowserPhase, 'desktop');
  const rejected = await call({ error: { code: 'SMOKE_BROWSER_NETWORK_OR_RUNTIME_FAILURE',
    smokeBrowserDiagnostic: { ...safe, url: 'https://private.invalid' } }, outputFile, journal: j });
  assert.equal(rejected.incident.inputs.smokeBrowserKind, undefined);
  assert.doesNotMatch(await readFile(outputFile, 'utf8'), /PRIVATE_CONTENT|private\.invalid/);
  assert.doesNotMatch(JSON.stringify(j.records), /PRIVATE_CONTENT|private\.invalid/);
}));


test('only the bounded CDP command, category and gate flags reach the incident journal', async () => fixture(async ({ outputFile }) => {
  const j = journal();
  const safe = { kind: 'cdp_failure', role: 'normal', phase: 'baseline', cdp: {
    command: 'fail_request', reason: 'stale_request', gateDenial: true, runtimeError: false, websocket: false,
  } };
  const report = smokeBrowserDiagnostic => call({ error: { code: 'SMOKE_BROWSER_NETWORK_OR_RUNTIME_FAILURE',
    smokeBrowserDiagnostic, message: 'Bearer PRIVATE_CONTENT' }, outputFile, journal: j });
  const { incident } = await report(safe);
  assert.deepEqual(Object.fromEntries(Object.entries(incident.inputs).filter(([key]) => key.startsWith('smokeCdp'))), {
    smokeCdpCommand: 'fail_request', smokeCdpReason: 'stale_request',
    smokeCdpGateDenial: 'true', smokeCdpRuntimeError: 'false', smokeCdpWebsocket: 'false',
  });
  const rejected = await report({ ...safe, cdp: { ...safe.cdp, reason: 'Bearer PRIVATE_CDP_REASON' } });
  assert.equal(rejected.incident.inputs.smokeCdpCommand, undefined);
  assert.doesNotMatch(JSON.stringify(j.records), /PRIVATE_CONTENT|PRIVATE_CDP_REASON/);
}));
