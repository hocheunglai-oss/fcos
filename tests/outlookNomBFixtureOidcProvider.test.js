import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { isolatedNomBJwtScope } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs';
import { isolatedNomBHostPlan, rollbackHostKind } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-host-provision.mjs';
import { createIsolatedNomBVercelProvider } from '../scripts/lib/rapid-release/outlook-nom-b-isolated-vercel-provider.mjs';

const pin = targets();
// These are source-scope IDs and digests from the original run, without its
// private fixture, operator, PDF, or signing material.
const plan = {
  kind: 'fcos-outlook-nom-b-isolated-host/v1', controller: 'cd6cd7d5598a20ae98b452327921da515522dbc9',
  project: pin.projectId, team: pin.teamId, filingOff: true, originalPreviewsProtected: 2,
  ...isolatedNomBJwtScope,
  sourceDigest: '60ccc6bf9db5f337e48d614c10a33b94be9cec1aaf1378e677447765ca3bd83c',
  artifactDigest: '35de4ae2dc38675096857151ade43a50f43c43743d3afde77459652dfcd709a4',
  signerDigest: 'bc5e5861f1cbeed05217f2c0a3e342e23ad8084294a351b46a50f1bbdfbd7de2',
  fixturePlanDigest: '8ef9c44a700ccb28602f5e84f20917b61c947c04a7a16dae3d8c0c8f79005645',
  nominationPrefix: 'a03',
};
const { planHash, storeName } = isolatedNomBHostPlan(plan);
const input = { operationId: digest({ action: 'claim-store', planHash }), planHash,
  id: 'store_KrdwVHhN8QwfU8kP', name: storeName };
const legacyNames = ['BLOB_READ_WRITE_TOKEN'];
const oidcNames = ['BLOB_STORE_ID', 'BLOB_WEBHOOK_PUBLIC_KEY'];

function harness({ oidc = false, uncertain = false, missing = false, fenceDenied = false } = {}) {
  const commands = [], fences = [];
  let submits = 0;
  const store = { id: input.id, name: storeName, type: 'blob', status: 'available', ownerId: pin.teamId,
    access: 'private', totalConnectedProjects: 1, projectsMetadata: [{ projectId: pin.projectId,
      environments: ['production'], environmentVariables: oidc ? [...oidcNames] : [...legacyNames] }] };
  let rows = store.projectsMetadata[0].environmentVariables.map((key, i) => ({ key, id: 'env_' + i, target: ['production'] }));
  const projection = { action: 'update', dryRun: true, applied: false,
    store: { id: store.id, name: store.name, type: 'blob', product: 'Vercel Blob' },
    projects: [{ id: pin.projectId, name: 'fcos' }], environments: ['production'], envVarPrefix: 'BLOB',
    auth: { requested: 'oidc', effective: 'oidc', readWriteToken: false },
    envVars: { add: [...oidcNames], remove: [...legacyNames], keep: [], source: 'computed', notes: [] } };
  const provider = createIsolatedNomBVercelProvider({ plan,
    env: { VERCEL_TOKEN: 'synthetic-never-submitted', VERCEL_PROJECT_ID: pin.projectId, VERCEL_ORG_ID: pin.teamId },
    directory: '/unused',
    owner: { async assertExclusive(scope) {
      fences.push(scope);
      assert.deepEqual(scope, { planHash, phase: 'isolated-host-provision' });
      if (fenceDenied) throw Error('owner changed');
    } }, execute(command, args) {
      assert.equal(command, 'vercel');
      commands.push(args);
      assert.deepEqual(args.slice(-3), ['--scope', pin.team, '--no-color']);
      if (args[0] === 'blob') {
        assert.deepEqual(args.slice(0, -3), ['blob', 'list-stores', '--all', '--json']);
        return JSON.stringify({ stores: missing ? [] : [{ id: store.id, name: store.name }] });
      }
      if (args[0] === 'api') {
        assert.deepEqual(args.slice(2, -3), ['--method', 'GET', '--raw']);
        if (args[1] === '/storage/stores/' + input.id + '?teamId=' + pin.teamId) return JSON.stringify({ store });
        assert.equal(args[1], '/v10/projects/' + pin.projectId + '/env?decrypt=false&teamId=' + pin.teamId);
        return JSON.stringify({ envs: rows, pagination: { next: null } });
      }
      assert.deepEqual(args.slice(0, -3), ['storage', 'update', input.id, '--project', pin.projectId,
        '--environment', 'production', '--auth', 'oidc', args.includes('--dry-run') ? '--dry-run' : '--yes', '--json']);
      if (args.includes('--dry-run')) return JSON.stringify(projection);
      submits += 1;
      store.projectsMetadata[0].environmentVariables = [...oidcNames];
      rows = oidcNames.map((key, i) => ({ key, id: 'env_new_' + i, target: ['production'] }));
      if (uncertain) throw Error('provider may have applied; private diagnostic must not leak');
      return JSON.stringify({ applied: true });
    } });
  return { provider, commands, fences, store, projection, rows: () => rows, submits: () => submits };
}

test('native connection names distinguish the original legacy effect from OIDC admission', async () => {
  const h = harness();
  const found = await h.provider.readOriginalStoreConnection(input);
  assert.deepEqual(found, { id: input.id, name: storeName, team: pin.teamId, project: pin.projectId,
    private: true, oidc: false, staticToken: true, mode: 'legacy-token', environments: ['production'] });
  await assert.rejects(h.provider.readClaimStore(input), /NOM_B_HOST_VERCEL_STORE_OIDC_BINDING_CHANGED/u);
  assert.equal(h.submits(), 0);
});

test('OIDC readback uses native variable names and allows the reviewed optional public webhook key', async () => {
  for (const names of [['BLOB_STORE_ID'], oidcNames]) {
    const h = harness({ oidc: true });
    h.store.projectsMetadata[0].environmentVariables = [...names];
    h.rows().splice(0, h.rows().length, ...names.map(key => ({ key, id: 'unrelated_catalog_id', target: ['production'] })));
    const found = await h.provider.readClaimStore(input);
    assert.equal(found.oidc, true);
    assert.equal(found.staticToken, false);
    assert.equal(h.submits(), 0);
  }
});

test('one explicit OIDC update follows exact dry-run projection and ownership fences', async () => {
  const h = harness();
  await h.provider.upgradeOriginalStoreConnection(input);
  assert.equal(h.submits(), 1);
  assert.equal(h.fences.length, 2);
  assert.equal(h.commands.filter(args => args[0] === 'storage' && args.includes('--dry-run')).length, 1);
  const found = await h.provider.readOriginalStoreConnection(input);
  assert.equal(found.oidc, true);
  assert.equal(found.staticToken, false);
  await assert.rejects(h.provider.upgradeOriginalStoreConnection(input), /NOM_B_HOST_VERCEL_STORE_UPGRADE_ALREADY_SUBMITTED/u);
  assert.equal(h.submits(), 1);
});

test('lost acknowledgement is sanitized and the original native effect is read without resubmission', async () => {
  const h = harness({ uncertain: true });
  await assert.rejects(h.provider.upgradeOriginalStoreConnection(input), { message: 'NOM_B_HOST_VERCEL_COMMAND_REQUIRES_READBACK' });
  assert.equal((await h.provider.readOriginalStoreConnection(input)).oidc, true);
  await assert.rejects(h.provider.upgradeOriginalStoreConnection(input), /NOM_B_HOST_VERCEL_STORE_UPGRADE_ALREADY_SUBMITTED/u);
  assert.equal(h.submits(), 1);
});

test('original store methods reject altered store, operation, name and plan before provider access', async () => {
  for (const changed of [{ id: 'store_Other' }, { name: storeName + '-other' },
    { operationId: digest('another-operation') }, { planHash: digest('another-plan') }]) {
    for (const method of ['readOriginalStoreConnection', 'upgradeOriginalStoreConnection']) {
      const h = harness();
      await assert.rejects(h.provider[method]({ ...input, ...changed }), /NOM_B_HOST_VERCEL_ORIGINAL_STORE_SCOPE_CHANGED/u);
      assert.deepEqual(h.commands, []);
    }
  }
});

test('native link, ownership and environment catalog drift stop before any update', async () => {
  const changes = [
    h => { h.store.access = 'public'; },
    h => { h.store.ownerId = 'team_Other'; },
    h => { h.store.projectsMetadata[0].projectId = 'prj_Other'; },
    h => { h.store.projectsMetadata[0].environments.push('preview'); },
    h => { h.store.projectsMetadata[0].environmentVariables = ['env_0']; },
    h => { h.store.projectsMetadata[0].environmentVariables.push('BLOB_STORE_ID'); },
    h => { h.rows()[0].target.push('preview'); },
    h => { h.rows().push({ ...h.rows()[0], id: 'duplicate' }); },
    h => { h.rows().push({ key: 'BLOB_STORE_ID', target: ['production'] }); },
  ];
  for (const change of changes) {
    const h = harness();
    change(h);
    await assert.rejects(h.provider.upgradeOriginalStoreConnection(input), /NOM_B_HOST_VERCEL_STORE_(?:LINK|OIDC_BINDING)_CHANGED/u);
    assert.equal(h.submits(), 0);
    assert.equal(h.commands.filter(args => args[0] === 'storage').length, 0);
  }
});

test('an unreviewed native projection cannot select token mode, expand scope or retain a legacy token', async () => {
  const changes = [
    p => { p.store.id = 'store_Other'; }, p => { p.store.name += '-other'; },
    p => { p.projects.push({ id: 'prj_Other' }); }, p => { p.environments.push('preview'); },
    p => { p.auth.effective = 'token'; }, p => { p.auth.readWriteToken = true; },
    p => { p.envVarPrefix = 'OTHER'; }, p => { p.envVars.add.push('BLOB_READ_WRITE_TOKEN'); },
    p => { p.envVars.keep.push('BLOB_READ_WRITE_TOKEN'); }, p => { p.envVars.remove = []; },
    p => { p.envVars.notes.push('unexpected provider caveat'); }, p => { p.applied = true; },
  ];
  for (const change of changes) {
    const h = harness();
    change(h.projection);
    await assert.rejects(h.provider.upgradeOriginalStoreConnection(input), /NOM_B_HOST_VERCEL_STORE_UPGRADE_PROJECTION_CHANGED/u);
    assert.equal(h.submits(), 0);
  }
});

test('missing original effect, OIDC preimage and denied ownership cannot submit an upgrade', async () => {
  for (const options of [{ missing: true }, { oidc: true }, { fenceDenied: true }]) {
    const h = harness(options);
    await assert.rejects(h.provider.upgradeOriginalStoreConnection(input), /NOM_B_HOST_VERCEL_STORE_UPGRADE_PREIMAGE_CHANGED|owner changed/u);
    assert.equal(h.submits(), 0);
  }
});

test('fresh creation refuses the legacy token-default command when explicit OIDC create is unavailable', async () => {
  const h = harness({ missing: true });
  // An empty project is necessary to reach creation capability admission.
  h.rows().splice(0);
  await assert.rejects(h.provider.createClaimStore({ ...input, project: pin.projectId, team: pin.teamId,
    access: 'private', environment: 'production' }), /NOM_B_HOST_VERCEL_EXPLICIT_OIDC_STORE_CREATION_UNAVAILABLE/u);
  assert.equal(h.submits(), 0);
  assert.equal(h.commands.filter(args => args[0] === 'storage').length, 0);
});

test('rollback deployment readback fences any attached alias and exposes the exact native review binding', async () => {
  const rollbackPlan = { ...plan, kind: rollbackHostKind, liveApp: 'a'.repeat(40), liveDeployment: 'dpl_Live',
    claimStore: input.id, rollbackInstalledReceipt: 8975974812, rollbackReviewDigest: plan.fixturePlanDigest };
  const { planHash } = isolatedNomBHostPlan(rollbackPlan);
  const operationId = digest({ action: 'protected-host', planHash });
  const id = 'dpl_Rollback';
  const host = { id, target: 'production', projectId: pin.projectId, ownerId: pin.teamId, readyState: 'READY',
    url: 'isolated-rollback.vercel.app', meta: { fcosNomBProbeOperation: operationId, fcosNomBProbePlan: planHash,
      fcosNomBProbeRollbackReview: rollbackPlan.rollbackReviewDigest } };
  const alias = { projectId: pin.projectId, alias: new URL(pin.origin).hostname, deploymentId: rollbackPlan.liveDeployment };
  let aliases = { aliases: [] };
  const provider = createIsolatedNomBVercelProvider({ plan: rollbackPlan, owner: {}, env: { VERCEL_TOKEN: 'synthetic' },
    fetchImpl: async () => new Response(null, { status: 302, headers: { location: 'https://vercel.com/sso-api' } }),
    execute(_command, args) {
      assert.equal(args[0], 'api');
      const path = args[1].split('?')[0];
      if (path === '/v6/deployments') return JSON.stringify({ deployments: [{ uid: id }], pagination: { next: null } });
      if (path === '/v13/deployments/' + id) return JSON.stringify(host);
      if (path.startsWith('/v4/aliases/')) return JSON.stringify(alias);
      if (path === '/v13/deployments/' + rollbackPlan.liveDeployment) return JSON.stringify({ ...host, id: rollbackPlan.liveDeployment });
      if (path === '/v2/deployments/' + id + '/aliases') return JSON.stringify(aliases);
      assert.fail('Unexpected read ' + path);
    },
  });
  const scope = { operationId, planHash };
  assert.equal((await provider.readDeployment(scope)).rollbackReviewDigest, rollbackPlan.rollbackReviewDigest);
  assert.equal((await provider.readDeployment(scope)).productionAlias, false);
  aliases = { aliases: [{ alias: 'another.fcuno.example' }] };
  assert.equal((await provider.readDeployment(scope)).productionAlias, true);
  aliases = { aliases: [], pagination: { next: 123 } };
  await assert.rejects(provider.readDeployment(scope), /ALIASES_UNKNOWN/);
  aliases = { aliases: [] };
  alias.deploymentId = id;
  assert.equal((await provider.readDeployment(scope)).productionAlias, true);
});
