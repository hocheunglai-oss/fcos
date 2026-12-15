import test from 'node:test';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { describeCliRequest, runCliRequest } from '../scripts/fcos-connections.mjs';
import { fcosSalesforceEnvironment, fcosConnectionIdentifier } from '../config/fcosConnections.js';

const org = fcosSalesforceEnvironment('qat');
const repo = fcosConnectionIdentifier('github', 'Repository');
const api = ['github', '--', 'api', 'repos/' + repo, '--method=GET'];
const report = provider => ({
  provider, identityVerified: true, identityStatus: 'verified', targetPin: 'verified',
  cliVersionStatus: 'approved', permissionStatus: 'verified', observedAt: new Date().toISOString(),
  permissions: ['repository.read', 'deployment.read'], observationMode: 'live',
});

test('ordinary reads derive the pinned environment and operation, including QAT', () => {
  for (const id of [org.orgId, org.alias]) {
    const { context } = describeCliRequest(['salesforce', '--', 'data', 'query', '-o', id, '-q', 'SELECT Id FROM Organization']);
    assert.equal(context.environment, 'qat');
    assert.equal(context.capability, 'data.query');
  }
  assert.equal(describeCliRequest(api).context.capability, 'repository.read');
  assert.equal(describeCliRequest(['vercel','--','dev']).context.environment, 'development');
});

test('reject ambiguous requests before verification, state access or execution', async () => {
  for (const request of [
    ['github','repo','view'], ['github','--environment','production','--','repo','view'],
    ['github','--','repo','view','other/repo'], [...api,'--jq=.name'],
    ['vercel','--','project','inspect','fcos','--cwd=/tmp'], ['vercel','--','dev','--cwd','/tmp'],
    ['supabase','--','projects','list','--workdir=/tmp'],
    ['salesforce','--','org','open','-o',org.alias],
    ['salesforce','--','data','query','-o',org.alias,'--target-org='+org.alias],
    ['salesforce','--','data','query','--query','SELECT Id FROM Organization'],
    ['salesforce','--','data','query','-o',org.alias],
    ['vercel','--','deploy'], ['supabase','--','db','push'],
  ]) {
    let touched = false;
    const unexpected = () => { touched = true; throw Error('unexpected provider call'); };
    await assert.rejects(runCliRequest(request, { verifier: unexpected, persist: unexpected, capture: unexpected }));
    assert.equal(touched, false, request.join(' '));
  }
});

test('ordinary API path keeps the original full CLI policy and rejects stale evidence', async () => {
  for (const override of [{permissionStatus:'missing'}, {targetPin:'missing',readTargetPinned:true},
    {observationMode:'cached'}, {credentialLifecycle:'expired'}, {permissions:[]}]) {
    let calls = 0;
    await assert.rejects(runCliRequest(api, {
      verifier: async () => ({...report('github'), ...override}),
      persist: () => {}, capture: () => { calls++; },
    }));
    assert.equal(calls, 0);
  }
});

test('resource ownership is checked before a deployment read', async () => {
  const events = [];
  await assert.rejects(runCliRequest(['vercel','--','inspect','dpl_abc'], {
    verifier: async () => report('vercel'), persist: () => {},
    verifyResource: async id => { events.push(id); return false; },
    capture: () => events.push('unexpected'),
  }), /ownership/);
  assert.deepEqual(events, ['dpl_abc']);
});

test('ordinary API output is projected and a single provider report is persisted', async () => {
  const writes = [], output = [];
  const result = await runCliRequest(api, {
    verifier: async () => report('github'), persist: rows => writes.push(rows.map(r=>r.provider)),
    capture: async () => ({ok:true,stdout:JSON.stringify({id:7,full_name:repo,unexpected:'private-marker'})}),
    print: value => output.push(value),
  });
  assert.equal(result,0);
  assert.deepEqual(writes,[['github']]);
  assert.equal(output.length,1);
  assert.equal(output[0].id,7);
  assert(!JSON.stringify(output).includes('private-marker'));
});

test('run rejects generic browser launches, ambiguous orgs and direct deploys before provider access', () => {
  const root = fileURLToPath(new URL('../', import.meta.url));
  const entry = fileURLToPath(new URL('../scripts/fcos-connections.mjs', import.meta.url));
  for (const [args, reason] of [
    [['salesforce', '--', 'org', 'open', '--target-org', org.alias], /environment-pinned Chrome profile/],
    [['salesforce', '--', 'data', 'query', '-o', org.alias, '--target-org', org.alias], /Multiple Salesforce target/],
    [['vercel', '--', 'deploy'], /controlled workflow/],
    [['github', '--', '--bootstrap-missing-salesforce-targets'], /only be used with the Salesforce provider/],
    [['salesforce', '--', '--bootstrap-missing-salesforce-targets', '--bootstrap-missing-salesforce-targets'], /exactly once/],
    [['salesforce', '--', '--bootstrap-missing-salesforce-targets', 'org', 'open', '--target-org', 'source-salesforce',
      '--browser', 'chrome', '--path', 'lightning/setup/Users/home'], /exact Production Sandbox Setup page/],
  ]) {
    const result = spawnSync(process.execPath, ['--permission', '--allow-fs-read=' + root, entry, 'run', ...args], {
      cwd: root, encoding: 'utf8', env: { PATH: '' }, timeout: 5000,
    });
    assert.equal(result.status, 1, result.stderr);
    assert.match(result.stderr, reason);
    assert.equal(result.stdout, '');
  }
});
