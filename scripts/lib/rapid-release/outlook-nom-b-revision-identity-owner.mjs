import { setTimeout as delay } from 'node:timers/promises';
import { digest, requireCondition as check, targets } from './contract.mjs';
import { isolatedNomBJwtScope } from './outlook-nom-b-isolated-jwt-scope.mjs';
import { originalNomBStore } from './outlook-nom-b-oidc-recovery.mjs';
import { isolatedNomBDeploymentArgs } from './outlook-nom-b-isolated-vercel-command.mjs';
import { nomBRevisionReadinessBinding } from './outlook-nom-b-revision-production-readiness.mjs';

const credentialKeys = ['USERNAME', 'USER_ID', 'CLIENT_ID', 'PRIVATE_KEY'].map(key => 'FCOS_NOM_B_SALESFORCE_' + key);
const productionOnly = row => row?.target?.length === 1 && row.target[0] === 'production';
const sameNames = (actual, expected) => Array.isArray(actual) && digest(actual.slice().sort()) === digest(expected.slice().sort());

export function nomBRevisionIdentityDeploymentArgs(input) {
  const review = input.review;
  check(review?.application === 'bf1fe71e8fcecc0bb2f1df92500e31a39f9ac67f'
    && review.sandboxReceipt === 8954653606 && review.stageReceipt === 8950792671
    && input.store === originalNomBStore.storeId && input.plan?.fixturePlanDigest === digest(review)
    && input.review.identityExpiresAt === input.identityExpiresAt && Number.isFinite(Date.parse(input.identityExpiresAt)) && Date.parse(input.identityExpiresAt)-Date.now() <= 900_000, 'NOM_B_REVISION_IDENTITY_DEPLOY_SCOPE_CHANGED');
  return [...isolatedNomBDeploymentArgs(input),
    '--meta', 'fcosNomBProbeIdentityOnly=true',
    '--meta', 'fcosNomBProbeExpiresAt=' + input.identityExpiresAt,
    '--meta', 'fcosNomBRevisionApplication=' + review.application,
    '--meta', 'fcosNomBRevisionSandbox=' + review.sandboxReceipt,
    '--meta', 'fcosNomBRevisionStage=' + review.stageReceipt,
    '--env', 'FCOS_NOM_B_PROBE_IDENTITY_ONLY=true',
    '--env', 'FCOS_NOM_B_PROBE_EXPIRES_AT=' + input.identityExpiresAt];
}

// Readers come from the protected owner's verified native adapters. This object
// admits an existing host and store and exposes no resource mutation methods.
export function createNomBRevisionIdentityOwner({ scope, assertOwner, readProject, readDeployment, readCatalog,
  readStore, readActor, readBaseline, readProtection }) {
  const manifestHash = nomBRevisionReadinessBinding(scope);
  const target = targets();
  const expected = { manifestHash, stagedDeployment:scope.hostDeployment, org:scope.org, actor:scope.actor };
  const exclusive = () => assertOwner({ manifestHash, phase:'hosted-identity-readiness' });
  function checkActor(state) {
    check(state?.org === scope.org && state.actor === scope.actor && state.dedicatedActor === true
      && state.actorHasAccountAccess === false && state.pilotGrants === 0
      && Number.isSafeInteger(state.actorSessions) && state.actorSessions >= 0,
    'NOM_B_REVISION_IDENTITY_ACTOR_CHANGED');
    return state;
  }
  async function inspect() {
    await exclusive();
    const [project, deployment, catalog, store, actor, baseline, protectedHost] = await Promise.all([
      readProject(), readDeployment(scope.hostDeployment), readCatalog(), readStore(scope.claimStore),
      readActor(), readBaseline(), readProtection(scope.hostDeployment),
    ]);
    check(project?.id === target.projectId && project.accountId === target.teamId
      && project.autoAssignCustomDomains === false && project.ssoProtection?.deploymentType === 'all_except_custom_domains'
      && project.oidcTokenConfig?.enabled === true, 'NOM_B_REVISION_IDENTITY_PROJECT_CHANGED');
    check(baseline?.liveDeployment === isolatedNomBJwtScope.liveDeployment && baseline.filingOff === true
      && baseline.originalPreviewsProtected === 2, 'NOM_B_REVISION_IDENTITY_BASELINE_CHANGED');
    const metadata = deployment?.meta;
    check(deployment?.id === scope.hostDeployment && deployment.id !== baseline.liveDeployment
      && deployment.projectId === target.projectId && deployment.ownerId === target.teamId
      && deployment.readyState === 'READY' && deployment.target === 'production' && deployment.aliasAssigned === false
      && /^[a-z0-9-]+\.vercel\.app$/u.test(deployment.url ?? '') && protectedHost === true
      && metadata?.fcosNomBProbeExpiresAt === scope.identityExpiresAt && metadata.fcosNomBProbeIdentityOnly === 'true' && metadata.fcosNomBProbeFiling === 'off'
      && metadata.fcosNomBProbeArtifact === scope.hostArtifactDigest && metadata.fcosNomBProbeStore === scope.claimStore
      && metadata.fcosNomBProbeSigner === scope.signerDigest
      && metadata.fcosNomBProbeQualification === isolatedNomBJwtScope.qualificationDigest
      && metadata.fcosNomBRevisionApplication === scope.application
      && metadata.fcosNomBRevisionSandbox === String(scope.sandboxReceipt)
      && metadata.fcosNomBRevisionStage === String(scope.stageReceipt), 'NOM_B_REVISION_IDENTITY_HOST_CHANGED');
    check(Array.isArray(catalog?.envs) && !catalog.pagination?.next, 'NOM_B_REVISION_IDENTITY_CATALOG_INCOMPLETE');
    for (const key of credentialKeys) {
      const rows = catalog.envs.filter(row => row.key === key);
      check(rows.length === 1 && rows[0].type === 'sensitive' && productionOnly(rows[0]),
        'NOM_B_REVISION_IDENTITY_CREDENTIAL_SCOPE_CHANGED');
    }
    const link = store?.projectsMetadata?.[0];
    const names = link?.environmentVariables;
    check(store?.id === scope.claimStore && store.id === originalNomBStore.storeId
      && store.type === 'blob' && store.status === 'available' && store.access === 'private'
      && store.ownerId === target.teamId && store.totalConnectedProjects === 1 && store.projectsMetadata?.length === 1
      && link.projectId === target.projectId && sameNames(link.environments, ['production'])
      && (sameNames(names, ['BLOB_STORE_ID']) || sameNames(names, ['BLOB_STORE_ID', 'BLOB_WEBHOOK_PUBLIC_KEY']))
      && catalog.envs.every(row => row.key !== 'BLOB_READ_WRITE_TOKEN'
        && (!['BLOB_STORE_ID','BLOB_WEBHOOK_PUBLIC_KEY'].includes(row.key) || names.includes(row.key)))
      && names.every(key => {
        const rows = catalog.envs.filter(row => row.key === key);
        return rows.length === 1 && productionOnly(rows[0]);
      }), 'NOM_B_REVISION_IDENTITY_STORE_CHANGED');
    checkActor(actor);
    await exclusive();
    return { deployment, actor };
  }
  return {
    async assertExclusive(input) {
      check(digest(input) === digest({manifestHash,phase:'hosted-identity-readiness'}),
        'NOM_B_REVISION_IDENTITY_PLAN_CHANGED');
      await exclusive();
    },
    async readReadinessState(input) {
      check(digest(input) === manifestHash, 'NOM_B_REVISION_IDENTITY_PLAN_CHANGED');
      const { actor } = await inspect();
      return {
        application:scope.application, sandboxReceipt:scope.sandboxReceipt, stageReceipt:scope.stageReceipt,
        deployment:scope.hostDeployment, artifactDigest:scope.hostArtifactDigest, manifestHash,
        org:scope.org, actor:scope.actor, dedicatedActor:true, filingOff:true, previewsProtected:2,
        hostProtected:true, productionAlias:false, actorSessions:actor.actorSessions, activeGrants:actor.pilotGrants,
      };
    },
    async readProtectedDeployment() {
      const { deployment } = await inspect();
      return { id:deployment.id, hostname:deployment.url, qualificationDigest:isolatedNomBJwtScope.qualificationDigest,
        productionAlias:false, protectionVerified:true, originalPreviewsProtected:2, filingOff:true };
    },
    async readHostedActorState(input) {
      check(digest(input) === digest(expected), 'NOM_B_REVISION_IDENTITY_PLAN_CHANGED');
      await exclusive();
      return checkActor(await readActor()).actorSessions;
    },
    async assertBoundFixtureTuple() { check(false, 'NOM_B_REVISION_IDENTITY_ONLY'); },
  };
}


// The caller supplies target-locked native reads, one exact upload and one exact
// retirement method. An existing intent always switches to original readback.
export function createNomBRevisionIdentityLifecycle({ owner, journal, native, wait = delay, ...input }) {
  const args = nomBRevisionIdentityDeploymentArgs(input);
  const { plan, review, store, operationId } = input;
  const planHash = digest(plan);
  const target = targets();
  const deploymentAction = 'revision-identity-host';
  const retirementAction = 'revision-identity-retire';
  const retirementId = digest({ action:retirementAction, operationId, planHash });
  const fence = () => owner.assertExclusive({ planHash, phase:'isolated-host-provision' });
  const events = (chain, id) => {
    const found = name => chain.filter(row => row.payload.event === 'outlook_nom_b_isolated_host.' + name
      && row.payload.data.operationId === id);
    const intents = found('intent'), results = found('result');
    check(intents.length <= 1 && results.length <= intents.length
      && [...intents,...results].every(row => row.payload.data.planHash === planHash
        && row.payload.data.action === (id === operationId ? deploymentAction : retirementAction)),
    'NOM_B_REVISION_IDENTITY_LIFECYCLE_JOURNAL_CHANGED');
    return { intent:intents[0]?.payload.data, result:results[0]?.payload.data };
  };
  async function discover() {
    await fence();
    const host = await native.readDeployment({ operationId, planHash, review });
    if (host === null) return null;
    check(host?.id !== isolatedNomBJwtScope.liveDeployment && /^dpl_[A-Za-z0-9]+$/u.test(host?.id ?? '')
      && host.project === target.projectId && host.team === target.teamId && host.target === 'production'
      && host.productionAlias === false && host.operationId === operationId && host.planHash === planHash
      && host.identityOnly === true && host.identityExpiresAt === input.identityExpiresAt && host.filingOff === true && host.claimStore === store
      && host.artifactDigest === plan.artifactDigest && host.signerDigest === plan.signerDigest
      && host.sourceDigest === plan.sourceDigest && host.application === review.application
      && host.sandboxReceipt === review.sandboxReceipt && host.stageReceipt === review.stageReceipt,
    'NOM_B_REVISION_IDENTITY_LIFECYCLE_HOST_CHANGED');
    return host;
  }
  async function pollOriginal(pending) {
    let host = await discover();
    for (const milliseconds of [2000,4000,8000,16000,25000]) {
      if (!pending(host)) break;
      await wait(milliseconds);
      host = await discover();
    }
    return host;
  }
  async function settle(host) {
    check(host?.state === 'READY' && host.protectionVerified === true
      && /^[a-z0-9-]+\.vercel\.app$/u.test(host.hostname ?? ''),
    'NOM_B_REVISION_IDENTITY_LIFECYCLE_ORIGINAL_PENDING');
    const result = { operationId, planHash, action:deploymentAction, deploymentId:host.id,
      hostname:host.hostname, artifactDigest:plan.artifactDigest };
    await fence();
    await journal.append('outlook_nom_b_isolated_host.result', result, { idempotent:true });
    return host;
  }
  return {
    async deployOrReconcile() {
      await fence();
      const chain = await journal.read();
      check(!events(chain,retirementId).intent, 'NOM_B_REVISION_IDENTITY_LIFECYCLE_RETIRED');
      const current = events(chain,operationId);
      if (!current.intent) {
        check(Date.parse(input.identityExpiresAt) - Date.now() >= 60_000, 'NOM_B_REVISION_IDENTITY_LEASE_EXPIRED');
        check(await discover() === null, 'NOM_B_REVISION_IDENTITY_LIFECYCLE_UNOWNED_HOST');
        await fence();
        await journal.append('outlook_nom_b_isolated_host.intent',
          {operationId,planHash,action:deploymentAction}, {expectedPreviousHash:chain.at(-1)?.payload.recordHash ?? null});
        await fence();
        try { await native.submitDeployment(args); }
        catch { /* Inspect the exact original upload after a lost acknowledgement. */ }
      }
      const host = await pollOriginal(value => value === null || ['QUEUED','INITIALIZING','BUILDING'].includes(value.state));
      if (current.result) {
        check(host?.id === current.result.deploymentId && host.hostname === current.result.hostname,
          'NOM_B_REVISION_IDENTITY_LIFECYCLE_RESULT_CHANGED');
      }
      return settle(host);
    },
    async retireOrReconcile() {
      await fence();
      const chain = await journal.read();
      const deployment = events(chain,operationId), removal = events(chain,retirementId);
      check(deployment.intent?.action === deploymentAction,
        'NOM_B_REVISION_IDENTITY_LIFECYCLE_ORIGINAL_REQUIRED');
      let host = await discover();
      if (!removal.intent) {
        check(host !== null && (!deployment.result || host.id === deployment.result.deploymentId),
          'NOM_B_REVISION_IDENTITY_LIFECYCLE_ORIGINAL_REQUIRED');
        await fence();
        await journal.append('outlook_nom_b_isolated_host.intent',
          {operationId:retirementId,planHash,action:retirementAction,deploymentId:host.id},
          {expectedPreviousHash:chain.at(-1)?.payload.recordHash ?? null});
        await fence();
        // The native adapter must remove only this ID and leave its store intact.
        try { await native.retireDeployment({id:host.id,operationId,planHash}); }
        catch { /* Acknowledgement is resolved solely by exact native readback. */ }
        host = await pollOriginal(value => value !== null);
      } else if (!removal.result) {
        host = await pollOriginal(value => value !== null);
      }
      check(host === null, 'NOM_B_REVISION_IDENTITY_LIFECYCLE_RETIREMENT_PENDING');
      const finalChain = await journal.read();
      const original = events(finalChain,retirementId).intent;
      const result = {operationId:retirementId,planHash,action:retirementAction,deploymentId:original.deploymentId,
        removed:true,claimStorePreserved:store};
      await fence();
      await journal.append('outlook_nom_b_isolated_host.result',result,{idempotent:true});
      return result;
    },
  };
}

// get is a verified target-locked Vercel reader. upload and remove are the
// protected workflow's exact provider mutations, invoked only by the lifecycle.
export function createNomBRevisionIdentityNativeAdapter({ get, upload, remove, readProtection, ...input }) {
  const args = nomBRevisionIdentityDeploymentArgs(input);
  const target = targets();
  const planHash = digest(input.plan);
  const readDeployment = async query => {
    check(query?.operationId === input.operationId && query.planHash === planHash
      && digest(query.review) === digest(input.review), 'NOM_B_REVISION_IDENTITY_NATIVE_SCOPE_CHANGED');
    const parameters = new URLSearchParams({projectId:target.projectId,includeIncomplete:'true',limit:'100',
      'meta-fcosNomBProbeOperation':input.operationId});
    const listing = await get('/v6/deployments?' + parameters);
    check(Array.isArray(listing?.deployments) && listing.deployments.length <= 1 && listing.pagination?.next == null,
      'NOM_B_REVISION_IDENTITY_NATIVE_LIST_INCOMPLETE');
    if (listing.deployments.length === 0) return null;
    const id = listing.deployments[0].uid ?? listing.deployments[0].id;
    check(/^dpl_[A-Za-z0-9]+$/u.test(id ?? ''), 'NOM_B_REVISION_IDENTITY_NATIVE_ID_CHANGED');
    const row = await get('/v13/deployments/' + id);
    check(row?.id === id && row.projectId === target.projectId && row.ownerId === target.teamId,
      'NOM_B_REVISION_IDENTITY_NATIVE_TARGET_CHANGED');
    const alias = await get('/v4/aliases/' + new URL(target.origin).hostname + '?projectId=' + target.projectId);
    check(alias?.projectId === target.projectId && alias.alias === new URL(target.origin).hostname
      && !alias.redirect && alias.deploymentId === isolatedNomBJwtScope.liveDeployment && alias.deploymentId !== row.id,
    'NOM_B_REVISION_IDENTITY_NATIVE_ALIAS_CHANGED');
    const assigned = row.readyState === 'READY' ? await get('/v2/deployments/' + id + '/aliases') : null;
    check(assigned === null || Array.isArray(assigned.aliases), 'NOM_B_REVISION_IDENTITY_NATIVE_ALIASES_UNKNOWN');
    const metadata = row.meta ?? {};
    return {
      id:row.id,project:row.projectId,team:row.ownerId,target:row.target,
      productionAlias:assigned === null ? false : assigned.aliases.length !== 0,
      state:row.readyState,hostname:row.url,operationId:metadata.fcosNomBProbeOperation,
      planHash:metadata.fcosNomBProbePlan,identityExpiresAt:metadata.fcosNomBProbeExpiresAt,identityOnly:metadata.fcosNomBProbeIdentityOnly === 'true',
      filingOff:metadata.fcosNomBProbeFiling === 'off',claimStore:metadata.fcosNomBProbeStore,
      artifactDigest:metadata.fcosNomBProbeArtifact,sourceDigest:metadata.fcosNomBProbeSource,
      signerDigest:metadata.fcosNomBProbeSigner,application:metadata.fcosNomBRevisionApplication,
      sandboxReceipt:Number(metadata.fcosNomBRevisionSandbox),stageReceipt:Number(metadata.fcosNomBRevisionStage),
      protectionVerified:row.readyState === 'READY' && await readProtection(row.id,row.url),
    };
  };
  return {
    readDeployment,
    async submitDeployment(supplied) {
      check(digest(supplied) === digest(args), 'NOM_B_REVISION_IDENTITY_NATIVE_ARGUMENTS_CHANGED');
      return upload(args);
    },
    async retireDeployment(scope) {
      check(scope?.operationId === input.operationId && scope.planHash === planHash,
        'NOM_B_REVISION_IDENTITY_NATIVE_SCOPE_CHANGED');
      const original = await readDeployment({operationId:input.operationId,planHash,review:input.review});
      check(original?.id === scope.id && original.productionAlias === false && original.identityOnly === true
        && original.operationId === input.operationId && original.planHash === planHash
        && original.claimStore === input.store && original.artifactDigest === input.plan.artifactDigest
        && original.sourceDigest === input.plan.sourceDigest && original.signerDigest === input.plan.signerDigest
        && original.application === input.review.application && original.sandboxReceipt === input.review.sandboxReceipt
        && original.stageReceipt === input.review.stageReceipt,
      'NOM_B_REVISION_IDENTITY_NATIVE_RETIREMENT_CHANGED');
      return remove({id:original.id});
    },
  };
}
