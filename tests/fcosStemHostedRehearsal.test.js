import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import test from 'node:test';
import { stageUnderActiveController, assertStageWorkflow, verifyDispatch } from '../scripts/stage-fcos-stem-rehearsal.mjs';

// The rehearsal job installs dependencies in its separate frozen checkout.
const worker = new URL('../controller/', import.meta.url);
const controllerRoot = existsSync(new URL('package.json', worker)) ? worker : new URL('../', import.meta.url);
const [contract, engine, journalLibrary] = await Promise.all(['contract', 'engine', 'journal'].map(name =>
  import(new URL(`scripts/lib/rapid-release/${name}.mjs`, controllerRoot))));
const { createManifest, digest, targets } = contract;
const { stageRelease } = engine;
const { MemoryJournal } = journalLibrary;

const owner = 'hocheunglai-oss';
const path = '.github/workflows/fcos-stem-staging-rehearsal.yml';
const dispatcherSha = 'f'.repeat(40);
const stageCommand = 'node scripts/stage-fcos-stem-rehearsal.mjs controller qualified-build hosted-stage-result.json';

function workflowFixture() {
  return { on: { workflow_dispatch: { inputs: { hosted_stage: { default: false } } } },
    concurrency: {
      group: "${{ github.event_name == 'workflow_dispatch' && inputs.hosted_stage && 'fcos-production-release' || 'fcos-stem-read-only-rehearsal' }}",
      'cancel-in-progress': false,
    },
    jobs: { rehearsal: {}, 'hosted-stage': { name: 'hosted-stage', environment: 'fcos-hosted-preview',
      concurrency: { group: 'fcos-unaliased-staging', 'cancel-in-progress': false },
      steps: [{ run: stageCommand, env: { VERCEL_TOKEN: '${{ secrets.FCOS_RAPID_VERCEL_STAGE_TOKEN }}',
        FCOS_RAPID_DATABASE_URL: '${{ secrets.FCOS_RAPID_READONLY_DATABASE_URL }}',
        FCOS_STEM_REHEARSAL_ENVIRONMENT: 'fcos-hosted-preview' } }],
    } },
  };
}

test('hosted staging requires separate stage authority and excludes go-live', () => {
  assert.doesNotThrow(() => assertStageWorkflow(workflowFixture()));
  const production = workflowFixture();
  production.jobs['hosted-stage'].environment = 'fcos-production-release';
  assert.throws(() => assertStageWorkflow(production), /STEM_REHEARSAL_WORKFLOW_SCOPE/u);
  const broad = workflowFixture();
  broad.jobs['hosted-stage'].steps[0].env.VERCEL_TOKEN = '${{ secrets.FCOS_HOSTED_VERCEL_TOKEN }}';
  assert.throws(() => assertStageWorkflow(broad), /STEM_REHEARSAL_WORKFLOW_SCOPE/u);
  const goLive = workflowFixture();
  goLive.jobs['go-live'] = {};
  assert.throws(() => assertStageWorkflow(goLive), /STEM_REHEARSAL_WORKFLOW_SCOPE/u);
});

function nativeDispatchFixture() {
  const env = { GITHUB_ACTIONS: 'true', GITHUB_EVENT_NAME: 'workflow_dispatch', GITHUB_REPOSITORY: `${owner}/fcos`,
    GITHUB_REPOSITORY_ID: '1278654816', GITHUB_ACTOR: owner, GITHUB_TRIGGERING_ACTOR: owner, GITHUB_JOB: 'hosted-stage',
    GITHUB_REF: 'refs/heads/main', GITHUB_REF_PROTECTED: 'true', GITHUB_SHA: dispatcherSha, GITHUB_WORKFLOW_SHA: dispatcherSha,
    GITHUB_WORKFLOW_REF: `${owner}/fcos/${path}@refs/heads/main`, FCOS_STEM_REHEARSAL_ENVIRONMENT: 'fcos-hosted-preview',
    GITHUB_RUN_ID: '42', GITHUB_RUN_ATTEMPT: '1', FCOS_RAPID_RELEASE_ENABLED: 'true', FCOS_RAPID_RELEASE_HANDOVER_ID: '8265411762' };
  const event = { repository: { id: 1278654816 }, sender: { login: owner }, inputs: { hosted_stage: 'true' } };
  const run = { id: 42, event: 'workflow_dispatch', status: 'in_progress', repository: { id: 1278654816 }, head_branch: 'main',
    head_sha: dispatcherSha, path, run_attempt: 1, actor: { login: owner, id: 123 }, triggering_actor: { login: owner } };
  const job = { name: 'hosted-stage', status: 'in_progress' };
  const content = Buffer.from(JSON.stringify(workflowFixture()));
  const blobSha = createHash('sha1').update(`blob ${content.length}\0`).update(content).digest('hex');
  const record = { id: 8265411762 };
  const calls = [];
  const github = { identity: async () => ({ repo: { id: 1278654816, owner: { login: owner }, default_branch: 'main' },
    user: { login: 'github-actions[bot]', id: 456 } }), async read(route) {
    calls.push(route);
    if (route.endsWith('/actions/runs/42')) return run;
    if (route.includes('/attempts/1/jobs')) return { total_count: 1, jobs: [job] };
    if (route.endsWith(`/contents/${path}?ref=${dispatcherSha}`)) {
      return { type: 'file', encoding: 'base64', content: content.toString('base64'), sha: blobSha };
    }
    if (route.includes('/deployments/')) return record;
    assert.match(route, /fcos-rapid-handover.yml\?ref=b63d44a4/u);
    return { type: 'file', sha: 'c'.repeat(40) };
  } };
  const assertPermanentHandover = (observed, manifest, actor) => {
    assert.equal(observed, record);
    assert.equal(manifest.controllerSha, 'b63d44a4d7e097e1a804f6da40d841377475e4e0');
    assert.equal(actor, 123);
    return { nativeReview: { workflowPath: '.github/workflows/fcos-rapid-handover.yml', workflowBlobSha: 'c'.repeat(40) } };
  };
  return { env, event, run, job, record, calls, github, parseYaml: JSON.parse, dispatcherSha, assertPermanentHandover };
}

test('dispatch ties the protected job to the active owner and native workflow bytes', async () => {
  const fixture = nativeDispatchFixture();
  const receipt = await verifyDispatch(fixture);
  assert.equal(receipt.journalActor, 456);
  assert.equal(receipt.ownerActor, 123);
  const invalid = nativeDispatchFixture();
  invalid.event.inputs.hosted_stage = false;
  await assert.rejects(verifyDispatch(invalid), /STEM_REHEARSAL_NATIVE_DISPATCH_REQUIRED/u);
  assert.equal(invalid.calls.length, 0);
  fixture.job.status = 'completed';
  await assert.rejects(verifyDispatch(fixture), /STEM_REHEARSAL_NATIVE_JOB_MISMATCH/u);
  fixture.job.status = 'in_progress';
  fixture.record.id += 1;
  await assert.rejects(verifyDispatch(fixture), /STEM_REHEARSAL_ACTIVE_HANDOVER_CHANGED/u);
});

function stageFixture() {
  const sourceDigest = '1'.repeat(64);
  const configuration = { nodeVersion: '24.x', target: 'production' };
  const previous = { deploymentId: 'dpl_previous', sha: '2'.repeat(40), schemaDigest: '3'.repeat(64), configurationDigest: digest(configuration) };
  const manifest = createManifest({ candidate: { sha: '4'.repeat(40), sourceDigest, lockDigest: sourceDigest },
    controllerSha: '5'.repeat(40), previous, paths: ['docs/rapid-release.md'],
    publicEnvironment: { VITE_SUPABASE_URL: `https://${targets().supabaseProject}.supabase.co`,
      VITE_SUPABASE_PUBLISHABLE_KEY: `sb_publishable_${'x'.repeat(30)}` }, releaseId: 'rapid-stem-test-rehearsal' });
  const build = { schemaVersion: 1, ...manifest.build, candidateSha: manifest.candidate.sha, sourceDigest,
    lockDigest: sourceDigest, artifactDigest: sourceDigest, controllerSha: manifest.controllerSha,
    qualityPassed: true, performancePassed: true };
  const staged = { id: 'dpl_rehearsal', state: 'READY', target: 'production', buildId: build.buildId,
    artifactDigest: build.artifactDigest, sha: manifest.candidate.sha };
  const state = { locked: false, schema: previous.schemaDigest, aliasAssigned: false, ready: true, loseAcknowledgement: false,
    blockingOtherRelease: false, liveId: previous.deploymentId };
  const calls = [];
  const journal = new MemoryJournal();
  journal.assertNoUnresolvedOtherRelease = async () => {
    assert.equal(state.locked, true);
    if (state.blockingOtherRelease) throw new Error('EARLIER_RELEASE_OUTCOME_UNRESOLVED');
  };
  const nativeReceipt = { databaseReceiptId: 1 };
  const provider = { currentProduction: async () => ({ id: state.liveId, sha: previous.sha }),
    nativeConfiguration: async () => configuration, ready: async () => staged,
    assertOwnership: async () => assert.equal(state.locked, true),
    assertStageOperationAbsent: async () => { assert.equal(state.locked, true); calls.push('absence'); },
    rawDeployment: async () => ({ id: staged.id, aliasAssigned: state.aliasAssigned }),
    async stage() {
      assert.equal(state.locked, true);
      assert.equal((await journal.read()).at(-1).payload.event, 'stage.intent');
      calls.push('stage');
      if (state.loseAcknowledgement) throw new Error('provider disconnected');
      return staged;
    },
    async discover() { assert.equal(state.locked, true); calls.push('discover');
      return state.ready ? { outcome: 'applied', result: staged } : { outcome: 'unknown' }; },
    promote: () => assert.fail('The rehearsal must not promote'),
  };
  const tools = { digest, stageRelease, SCHEMA_FINGERPRINT_SQL: 'select current_schema_fingerprint',
    async withPinnedReadOnlyDatabase({ lockStage }, work) {
      assert.equal(lockStage, true);
      assert.equal(state.locked, false);
      state.locked = true;
      try { return await work({ query: async () => ({ rows: [{ digest: state.schema }] }) }); }
      finally { state.locked = false; }
    },
    async verifyNativeHandoverDatabase(db, receipt) { assert.equal(state.locked, true); assert.equal(receipt, nativeReceipt); },
    assertTradeFxSignedPredecessor(current) {
      if (current.id !== previous.deploymentId) throw new Error('TRADE_FX_STEM_PREDECESSOR_CHANGED');
    },
    async collectTradeFxStagedDenials() { assert.equal(state.locked, false); calls.push('denials'); },
    async runStagedSmoke() {
      assert.equal(state.locked, false);
      assert.equal(calls.at(-1), 'denials');
      calls.push('smoke');
      return { passed: true, deploymentId: staged.id, buildId: build.buildId, login: true, restrictedAccess: true, normalRole: true,
        businessWrites: 0, modules: manifest.selection.modules };
    },
  };
  const args = { manifest, build, provider, journal, admission: { receipt: nativeReceipt, attempt: 1 }, env: {}, tools };
  return { args, calls, state, journal };
}

test('stage records intent under the native lock and only reads back a lost upload acknowledgement', async () => {
  const { args, calls, journal, state } = stageFixture();
  state.loseAcknowledgement = true;
  const first = await stageUnderActiveController(args);
  assert.equal(first.code, 'ORIGINAL_OPERATION_READBACK_REQUIRED');
  assert.deepEqual(calls, ['absence', 'stage']);
  args.admission.attempt = 2;
  state.ready = false;
  assert.equal((await stageUnderActiveController(args)).waiting, true);
  state.ready = true;
  assert.equal((await stageUnderActiveController(args)).state, 'ready_for_decision');
  assert.deepEqual(calls, ['absence', 'stage', 'discover', 'discover', 'denials', 'smoke']);
  assert.equal((await journal.read()).filter(entry => entry.payload.event === 'stage.intent').length, 1);
  assert.equal((await journal.read()).some(entry => entry.payload.event === 'promote.intent'), false);
});

test('a changed baseline, prior unknown operation or new submission on rerun stops before the journal and upload', async () => {
  const { args, calls, journal, state } = stageFixture();
  const expectedSchema = state.schema;
  state.schema = 'changed';
  await assert.rejects(stageUnderActiveController(args), /STEM_REHEARSAL_BASELINE_CHANGED/u);
  state.schema = expectedSchema;
  state.blockingOtherRelease = true;
  await assert.rejects(stageUnderActiveController(args), /EARLIER_RELEASE_OUTCOME_UNRESOLVED/u);
  state.blockingOtherRelease = false;
  args.admission.attempt = 2;
  await assert.rejects(stageUnderActiveController(args), /STEM_REHEARSAL_SINGLE_SUBMISSION_REQUIRED/u);
  assert.deepEqual(calls, []);
  assert.deepEqual(await journal.read(), []);
});

test('alias assignment stops the rehearsal before credentials are used for smoke', async () => {
  const { args, calls, state } = stageFixture();
  state.aliasAssigned = true;
  await assert.rejects(stageUnderActiveController(args), /STEM_REHEARSAL_ALIAS_ASSIGNED/u);
  assert.deepEqual(calls, ['absence', 'stage']);
});

test('a changed Production alias after smoke prevents staging acceptance', async () => {
  const { args, calls, journal, state } = stageFixture();
  const smoke = args.tools.runStagedSmoke;
  args.tools.runStagedSmoke = async () => {
    const result = await smoke();
    state.liveId = 'dpl_other';
    return result;
  };
  await assert.rejects(stageUnderActiveController(args), /TRADE_FX_STEM_PREDECESSOR_CHANGED/u);
  assert.deepEqual(calls, ['absence', 'stage', 'denials', 'smoke']);
  assert.equal((await journal.read()).some(entry => entry.payload.event === 'smoke.passed'), false);
});
