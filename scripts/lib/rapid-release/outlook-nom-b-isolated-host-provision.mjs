import { setTimeout as delay } from 'node:timers/promises';
import { digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { isolatedNomBJwtScope as scope } from './outlook-nom-b-isolated-jwt-scope.mjs';
import { originalNomBStore } from './outlook-nom-b-oidc-recovery.mjs';

const prefix = 'outlook_nom_b_isolated_host';
const protection = 'all_except_custom_domains';
const isId = (value, prefix) => typeof value === 'string'
  && new RegExp('^' + prefix + '_[A-Za-z0-9]+$', 'u').test(value);

export const rollbackHostKind = 'fcos-outlook-nom-b-isolated-rollback-host/v1';

export function isolatedNomBHostPlan(plan) {
  const pin = targets();
  const rollback = plan?.kind === rollbackHostKind;
  const devee = plan?.salesforceEnvironment === 'devee';
  const rollbackBound = rollback && isSha(plan.liveApp) && isId(plan.liveDeployment, 'dpl')
    && plan.claimStore === originalNomBStore.storeId && plan.rollbackInstalledReceipt === 8975974812
    && isDigest(plan.rollbackReviewDigest) && plan.rollbackReviewDigest === plan.fixturePlanDigest;
  check((rollbackBound || plan?.kind === 'fcos-outlook-nom-b-isolated-host/v1'
      && plan.liveDeployment === scope.liveDeployment && plan.rollbackReviewDigest === undefined)
    && (plan.salesforceEnvironment === undefined || rollback && devee)
    && isSha(plan.controller) && plan.project === pin.projectId && plan.team === pin.teamId
    && plan.filingOff === true && plan.originalPreviewsProtected === 2
    && plan.installedReceipt === scope.installedReceipt && plan.qualificationDigest === scope.qualificationDigest
    && isDigest(plan.artifactDigest) && isDigest(plan.sourceDigest) && isDigest(plan.signerDigest)
    && isDigest(plan.fixturePlanDigest) && /^[A-Za-z0-9]{3}$/u.test(plan.nominationPrefix),
  'NOM_B_HOST_PROVISION_PLAN_INVALID');
  const planHash = digest(plan);
  return { planHash, storeName: 'fcos-nom-b-claim-' + (rollback ? originalNomBStore.planHash : planHash).slice(0, 20),
    purpose: devee ? 'isolated-nom-b-jwt-devee-rollback' : rollback ? 'isolated-nom-b-jwt-rollback' : 'isolated-nom-b-jwt-readback' };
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
  const rollback = plan.kind === rollbackHostKind;
  const fence = async () => {
    await owner.assertExclusive({ planHash, phase: 'isolated-host-provision' });
    if (rollback) {
      check(typeof owner.assertReviewedRollbackHost === 'function', 'NOM_B_HOST_ROLLBACK_REVIEW_REQUIRED');
      await owner.assertReviewedRollbackHost({ planHash, reviewDigest: plan.rollbackReviewDigest,
        installedReceipt: plan.rollbackInstalledReceipt, store: plan.claimStore });
    }
    const native = await provider.readBaseline();
    check(native.project === plan.project && native.team === plan.team && native.liveDeployment === plan.liveDeployment
      && native.protection === protection && native.autoAssignCustomDomains === false
      && native.filingOff === true && native.originalPreviewsProtected === 2 && (!rollback || native.liveApp === plan.liveApp)
      && native.productionCredentialCount === 4 && native.previewCredentialCount === 0
      && (plan.salesforceEnvironment !== 'devee' || native.deveeRuntimeSecretCount === 0),
    'NOM_B_HOST_PROVISION_NATIVE_BASELINE_CHANGED');
  };
  const step = (action, operations) => {
    const operationId = digest({ action, planHash });
    return converge({ journal, fence, action, planHash, operationId, wait, pending: resource => resource.pending === true,
      ...operations(operationId) });
  };
  await fence();
  // This rollback host uses the already-linked OIDC store. An absent or
  // changed link is never repaired by provisioning a second store.
  const adopted = rollback ? await provider.readClaimStore({ operationId: digest({ action: 'claim-store', planHash }), name: storeName }) : null;
  if (rollback) check(adopted?.id === plan.claimStore && adopted.name === storeName
    && adopted.team === plan.team && adopted.project === plan.project && adopted.private === true
    && adopted.oidc === true && adopted.staticToken === false && adopted.environments?.length === 1
    && adopted.environments[0] === 'production', 'NOM_B_HOST_ROLLBACK_STORE_UNVERIFIED');
  const store = rollback ? { id: adopted.id, name: adopted.name } : await step('claim-store', operationId => ({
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
        && resource.qualificationDigest === plan.qualificationDigest && resource.signerDigest === plan.signerDigest
        && (!rollback || resource.rollbackReviewDigest === plan.rollbackReviewDigest)
        && resource.rollbackEnvironment === plan.salesforceEnvironment,
      'NOM_B_HOST_PROVISION_DEPLOYMENT_SCOPE_CHANGED');
      return { id: resource.id, hostname: resource.hostname };
    },
  }));
  await fence();
  return { planHash, storeId: store.id, deployment };
}
