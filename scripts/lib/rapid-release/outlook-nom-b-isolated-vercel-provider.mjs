import { execFileSync } from 'node:child_process';
import { digest, requireCondition as check, targets } from './contract.mjs';
import { outlookFixtureRelease } from './outlook-nom-b-fixture-qualification.mjs';
import { isolatedNomBHostPlan } from './outlook-nom-b-isolated-host-provision.mjs';
import { isolatedNomBDeploymentArgs, isolatedNomBStoreArgs } from './outlook-nom-b-isolated-vercel-command.mjs';
import { verifyNomBProductionFilingOff } from './outlook-nom-b-production-pilot-proof.mjs';
import { vercelProvider } from './providers.mjs';

const credentialKeys = ['USERNAME', 'USER_ID', 'CLIENT_ID', 'PRIVATE_KEY'].map(name => 'FCOS_NOM_B_SALESFORCE_' + name);
const protection = 'all_except_custom_domains';
const isProductionOnly = row => row.target?.length === 1 && row.target[0] === 'production';

export function createIsolatedNomBVercelProvider({ plan, owner, env, directory, signerPublicKey, nominationPrefix,
  execute = execFileSync, fetchImpl = fetch, inspectFiling = verifyNomBProductionFilingOff }) {
  const pin = targets();
  const { planHash, storeName } = isolatedNomBHostPlan(plan);
  const platform = vercelProvider({ env, execute });
  const run = args => {
    try {
      return execute('vercel', args, { env: {
        PATH: env.PATH, HOME: env.HOME, CI: '1', VERCEL_TOKEN: env.VERCEL_TOKEN,
        VERCEL_ORG_ID: pin.teamId, VERCEL_PROJECT_ID: pin.projectId,
      }, encoding: 'utf8', timeout: 120_000, maxBuffer: 8 << 20, stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    } catch {
      throw Error('NOM_B_HOST_VERCEL_COMMAND_REQUIRES_READBACK');
    }
  };
  const cli = args => run([...args, '--scope', pin.team, '--no-color']);
  const get = path => JSON.parse(cli(['api', path + (path.includes('?') ? '&' : '?') + 'teamId=' + pin.teamId,
    '--method', 'GET', '--raw']));
  const listVars = () => {
    const listing = get('/v10/projects/' + pin.projectId + '/env?decrypt=false');
    check(Array.isArray(listing.envs) && listing.pagination?.next == null, 'NOM_B_HOST_VERCEL_ENV_LIST_INCOMPLETE');
    return listing.envs;
  };
  const fence = () => owner.assertExclusive({ planHash, phase: 'isolated-host-provision' });
  const operation = action => digest({ action, planHash });
  const readClaimStore = async ({ operationId, name }) => {
    check(operationId === operation('claim-store') && name === storeName, 'NOM_B_HOST_VERCEL_STORE_SCOPE_CHANGED');
    const { stores: rows } = JSON.parse(cli(['blob', 'list-stores', '--all', '--json']));
    check(Array.isArray(rows), 'NOM_B_HOST_VERCEL_STORE_LIST_INCOMPLETE');
    const matches = rows.filter(row => row.name === name);
    if (!matches.length) return null;
    check(matches.length === 1 && /^store_[A-Za-z0-9]+$/u.test(matches[0].id), 'NOM_B_HOST_VERCEL_STORE_AMBIGUOUS');
    const { store } = get('/storage/stores/' + matches[0].id);
    const link = store?.projectsMetadata?.[0];
    check(store?.id === matches[0].id && store.name === name && store.type === 'blob'
      && store.status === 'available' && store.ownerId === pin.teamId && store.totalConnectedProjects === 1
      && store.projectsMetadata.length === 1 && link.projectId === pin.projectId && Array.isArray(link.environmentVariables),
    'NOM_B_HOST_VERCEL_STORE_LINK_CHANGED');
    const rowsInProject = listVars();
    const binding = rowsInProject.filter(row => row.key === 'BLOB_STORE_ID');
    check(binding.length === 1 && isProductionOnly(binding[0]) && link.environmentVariables.includes(binding[0].id)
      && rowsInProject.every(row => row.key !== 'BLOB_READ_WRITE_TOKEN' || !link.environmentVariables.includes(row.id)),
    'NOM_B_HOST_VERCEL_STORE_OIDC_BINDING_CHANGED');
    return { id: store.id, name, team: store.ownerId, project: link.projectId, private: store.access === 'private',
      oidc: true, environments: link.environments };
  };
  return {
    async readBaseline() {
      const project = await platform.project();
      const live = await platform.currentProduction();
      await inspectFiling(outlookFixtureRelease.liveApp);
      check(project.ssoProtection?.deploymentType === protection && project.oidcTokenConfig?.enabled === true
        && live.id === plan.liveDeployment && live.sha === outlookFixtureRelease.liveApp,
      'NOM_B_HOST_VERCEL_PROJECT_BASELINE_CHANGED');
      const env = listVars();
      const nativeSlots = env.filter(row => credentialKeys.includes(row.key));
      return { project: project.id, team: project.accountId, liveDeployment: live.id, filingOff: true,
        protection: project.ssoProtection.deploymentType, autoAssignCustomDomains: project.autoAssignCustomDomains,
        originalPreviewsProtected: 2, previewCredentialCount: nativeSlots.filter(row => row.target?.includes('preview')).length,
        productionCredentialCount: credentialKeys.filter(key => {
          const rows = nativeSlots.filter(row => row.key === key);
          return rows.length === 1 && rows[0].type === 'sensitive' && isProductionOnly(rows[0]);
        }).length };
    },
    readClaimStore,
    async createClaimStore({ operationId, name, project, team, access, environment }) {
      check(operationId === operation('claim-store') && project === pin.projectId && team === pin.teamId
        && access === 'private' && environment === 'production', 'NOM_B_HOST_VERCEL_STORE_SUBMIT_CHANGED');
      await fence();
      check(listVars().every(row => row.key !== 'BLOB_STORE_ID') && await readClaimStore({ operationId, name }) === null,
      'NOM_B_HOST_VERCEL_STORE_PREIMAGE_CHANGED');
      run(isolatedNomBStoreArgs({ plan, name }));
    },
    async readDeployment({ operationId, planHash: expected }) {
      check(expected === planHash && operationId === operation('protected-host'), 'NOM_B_HOST_VERCEL_DEPLOY_SCOPE_CHANGED');
      const query = new URLSearchParams({ projectId: pin.projectId, includeIncomplete: 'true', limit: '100',
        'meta-fcosNomBProbeOperation': operationId });
      const listing = get('/v6/deployments?' + query);
      check(Array.isArray(listing.deployments) && listing.deployments.length <= 1 && listing.pagination?.next === null,
        'NOM_B_HOST_VERCEL_DEPLOY_LIST_INCOMPLETE');
      if (!listing.deployments.length) return null;
      const id = listing.deployments[0].uid;
      check(/^dpl_[A-Za-z0-9]+$/u.test(id), 'NOM_B_HOST_VERCEL_DEPLOY_ID_INVALID');
      const found = await platform.rawDeployment(id);
      check(found.meta?.fcosNomBProbeOperation === operationId && found.meta?.fcosNomBProbePlan === planHash
        && /^[a-z0-9-]+\.vercel\.app$/u.test(found.url), 'NOM_B_HOST_VERCEL_DEPLOY_READBACK_CHANGED');
      if (['QUEUED', 'INITIALIZING', 'BUILDING'].includes(found.readyState)) {
        return { id, state: found.readyState, pending: true };
      }
      const response = await fetchImpl('https://' + found.url + '/', {
        redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(12_000),
      });
      return { id, project: found.projectId, team: found.ownerId, state: found.readyState, target: found.target,
        productionAlias: found.aliasAssigned, hostname: found.url, switchedOff: found.meta.fcosNomBProbeFiling === 'off',
        protectionVerified: response.status === 302 && response.headers.get('location')?.startsWith('https://vercel.com/sso-api'),
        claimStore: found.meta.fcosNomBProbeStore, artifactDigest: found.meta.fcosNomBProbeArtifact,
        sourceDigest: found.meta.fcosNomBProbeSource, qualificationDigest: found.meta.fcosNomBProbeQualification,
        signerDigest: found.meta.fcosNomBProbeSigner };
    },
    async createDeployment({ operationId, planHash: expected, store, plan: input }) {
      check(expected === planHash && digest(input) === planHash, 'NOM_B_HOST_VERCEL_DEPLOY_SUBMIT_CHANGED');
      await fence();
      const linked = await readClaimStore({ operationId: operation('claim-store'), name: storeName });
      check(linked?.id === store && linked.private && linked.oidc && linked.environments?.length === 1
        && linked.environments[0] === 'production', 'NOM_B_HOST_VERCEL_DEPLOY_STORE_PREIMAGE_CHANGED');
      run(isolatedNomBDeploymentArgs({ directory, plan, store, operationId, signerPublicKey, nominationPrefix }));
    },
  };
}
