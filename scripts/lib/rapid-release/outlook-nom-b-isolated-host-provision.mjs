import { setTimeout as delay } from 'node:timers/promises';
import { digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { isolatedNomBJwtScope as scope } from './outlook-nom-b-isolated-jwt-scope.mjs';

const prefix = 'outlook_nom_b_isolated_host';
const protection = 'all_except_custom_domains';
const isId = (value, prefix) => typeof value === 'string'
  && new RegExp('^' + prefix + '_[A-Za-z0-9]+$', 'u').test(value);

export function isolatedNomBHostPlan(plan) {
  const pin = targets();
  check(plan?.kind === 'fcos-outlook-nom-b-isolated-host/v1' && isSha(plan.controller)
    && plan.project === pin.projectId && plan.team === pin.teamId
    && plan.filingOff === true && plan.originalPreviewsProtected === 2
    && plan.liveDeployment === scope.liveDeployment && plan.installedReceipt === scope.installedReceipt
    && plan.qualificationDigest === scope.qualificationDigest && isDigest(plan.artifactDigest)
    && isDigest(plan.sourceDigest) && isDigest(plan.signerDigest) && isDigest(plan.fixturePlanDigest)
    && /^[A-Za-z0-9]{3}$/u.test(plan.nominationPrefix),
  'NOM_B_HOST_PROVISION_PLAN_INVALID');
  const planHash = digest(plan);
  return { planHash, storeName: 'fcos-nom-b-claim-' + planHash.slice(0, 20) };
}

// An unresolved intent makes the provider read-only for that operation. A
// second execution may adopt the uniquely identified original effect.
async function converge({ journal, fence, action, operationId, planHash, discover, submit, verify, pending, wait }) {
  const chain = await journal.read();
  const events = name => chain.filter(({ payload }) => payload.event === prefix + '.' + name
    && payload.data.operationId === operationId);
  const [intent, result] = [events('intent'), events('result')];
  check(intent.length <= 1 && result.length <= intent.length
    && [...intent, ...result].every(({ payload }) => payload.data.planHash === planHash && payload.data.action === action),
  'NOM_B_HOST_PROVISION_JOURNAL_CONFLICT');
  if (!intent.length) {
    check(await discover() === null, 'NOM_B_HOST_PROVISION_UNOWNED_EFFECT');
    await fence();
    await journal.append(prefix + '.intent', { action, operationId, planHash }, {
      expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null, idempotent: true,
    });
    await fence();
    try {
      await submit();
    } catch {
      // A timeout or nonzero exit can follow a successful provider effect.
    }
  }
  let resource = await discover();
  if (wait) {
    for (const ms of [2000, 4000, 8000, 16000, 25000]) {
      if (resource !== null && !pending(resource)) break;
      await wait(ms);
      resource = await discover();
    }
  }
  check(resource !== null, 'NOM_B_HOST_PROVISION_ORIGINAL_EFFECT_UNRESOLVED');
  const proof = verify(resource);
  const proofHash = digest(proof);
  if (result.length) {
    check(result[0].payload.data.proofHash === proofHash, 'NOM_B_HOST_PROVISION_RECEIPT_DRIFT');
  } else {
    await fence();
    await journal.append(prefix + '.result', { action, operationId, planHash, proofHash }, { idempotent: true });
  }
  return proof;
}

export async function provisionIsolatedNomBHost({ owner, journal, provider, plan, wait = delay }) {
  const { planHash, storeName } = isolatedNomBHostPlan(plan);
  const fence = async () => {
    await owner.assertExclusive({ planHash, phase: 'isolated-host-provision' });
    const native = await provider.readBaseline();
    check(native.project === plan.project && native.team === plan.team && native.liveDeployment === plan.liveDeployment
      && native.protection === protection && native.autoAssignCustomDomains === false
      && native.filingOff === true && native.originalPreviewsProtected === 2
      && native.productionCredentialCount === 4 && native.previewCredentialCount === 0,
    'NOM_B_HOST_PROVISION_NATIVE_BASELINE_CHANGED');
  };
  const step = (action, operations) => {
    const operationId = digest({ action, planHash });
    return converge({ journal, fence, action, planHash, operationId, wait, pending: resource => resource.pending === true,
      ...operations(operationId) });
  };
  await fence();
  const store = await step('claim-store', operationId => ({
    discover: () => provider.readClaimStore({ operationId, name: storeName }),
    submit: () => provider.createClaimStore({ operationId, name: storeName, project: plan.project,
      team: plan.team, access: 'private', environment: 'production' }),
    verify(resource) {
      check(isId(resource.id, 'store') && resource.name === storeName && resource.team === plan.team
        && resource.project === plan.project && resource.private === true
        && resource.oidc === true && resource.environments?.length === 1 && resource.environments[0] === 'production',
      'NOM_B_HOST_PROVISION_STORE_SCOPE_CHANGED');
      return { id: resource.id, name: storeName };
    },
  }));
  const deployment = await step('protected-host', operationId => ({
    discover: () => provider.readDeployment({ operationId, planHash }),
    submit: () => provider.createDeployment({ operationId, planHash, store: store.id, plan }),
    verify(resource) {
      check(isId(resource.id, 'dpl') && resource.id !== plan.liveDeployment
        && resource.project === plan.project && resource.team === plan.team
        && resource.state === 'READY' && resource.target === 'production' && resource.productionAlias === false
        && /^[a-z0-9-]+\.vercel\.app$/u.test(resource.hostname) && resource.switchedOff === true
        && resource.protectionVerified === true && resource.claimStore === store.id
        && resource.artifactDigest === plan.artifactDigest && resource.sourceDigest === plan.sourceDigest
        && resource.qualificationDigest === plan.qualificationDigest && resource.signerDigest === plan.signerDigest,
      'NOM_B_HOST_PROVISION_DEPLOYMENT_SCOPE_CHANGED');
      return { id: resource.id, hostname: resource.hostname };
    },
  }));
  await fence();
  return { planHash, storeId: store.id, deployment };
}
