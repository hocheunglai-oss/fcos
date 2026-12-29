import { digest, requireCondition as check } from './contract.mjs';
import { bindPreparedNominations, digestPair } from './outlook-nom-b-pilot-admission.mjs';

export function createOutlookNomBHostedOwner({ owner, hostPlan, installed, hosting, plan, fixtureJournal,
  fixtureProvider, readNativeActor }) {
  const planHash = digest(plan);
  const deploymentId = installed.deployment.id;
  const hostOperation = digest({ action: 'protected-host', planHash: installed.planHash });
  const fixtureOperation = digest({ planHash, action: 'create-isolated-outlook-pilot-fixtures' });
  const phase = 'rollback-readback';
  const exclusive = () => owner.assertExclusive({ planHash, phase, org: plan.org });

  function assertExpected(expected) {
    check(expected?.manifestHash === planHash && expected.stagedDeployment === deploymentId
      && expected.org === plan.org && expected.actor === plan.baseline.actor, 'NOM_B_HOSTED_OWNER_PLAN_CHANGED');
  }

  return {
    async readProtectedDeployment() {
      await exclusive();
      const baseline = await hosting.readBaseline();
      const host = await hosting.readDeployment({ operationId: hostOperation, planHash: installed.planHash });
      check(baseline.project === hostPlan.project && baseline.team === hostPlan.team
        && baseline.liveDeployment === hostPlan.liveDeployment && baseline.filingOff === true
        && baseline.originalPreviewsProtected === 2 && baseline.autoAssignCustomDomains === false
        && baseline.productionCredentialCount === 4 && baseline.previewCredentialCount === 0
        && host?.id === deploymentId && host.hostname === installed.deployment.hostname && host.state === 'READY'
        && host.project === hostPlan.project && host.team === hostPlan.team && host.target === 'production'
        && host.productionAlias === false && host.protectionVerified === true && host.switchedOff === true
        && host.claimStore === installed.storeId && host.artifactDigest === hostPlan.artifactDigest
        && host.sourceDigest === hostPlan.sourceDigest && host.signerDigest === hostPlan.signerDigest
        && host.qualificationDigest === hostPlan.qualificationDigest, 'NOM_B_HOSTED_OWNER_DEPLOYMENT_CHANGED');
      return { ...host, filingOff: true, originalPreviewsProtected: baseline.originalPreviewsProtected };
    },
    async readHostedActorState(expected) {
      assertExpected(expected);
      await exclusive();
      const state = await readNativeActor();
      check(state.org === expected.org && state.actor === expected.actor && state.actorHasAccountAccess === false
        && state.pilotGrants === 0 && Number.isSafeInteger(state.actorSessions),
      'NOM_B_HOSTED_OWNER_ACTOR_SCOPE_CHANGED');
      return state.actorSessions;
    },
    async assertBoundFixtureTuple({ expected, pairDigest, recordId, key, requestHash }) {
      assertExpected(expected);
      await exclusive();
      const chain = await fixtureJournal.read();
      const records = ['intent', 'result'].map(event => chain.filter(({ payload }) =>
        payload.event === 'outlook_nom_b_production_fixture.' + event));
      check(records.every(events => events.length === 1 && events[0].payload.data.planHash === planHash
        && events[0].payload.data.operationId === fixtureOperation)
        && records[1][0].payload.data.pairDigest === pairDigest, 'NOM_B_HOSTED_OWNER_PAIR_JOURNAL_CHANGED');
      const observed = await fixtureProvider.readOriginal(fixtureOperation, plan);
      check(observed?.operationId === fixtureOperation && observed.outcome === 'applied'
        && observed.transactionMode === 'all_or_none' && observed.fixtureIntent === plan.fixtureIntent,
      'NOM_B_HOSTED_OWNER_NATIVE_PAIR_CHANGED');
      const pair = bindPreparedNominations({ ...plan, preparedParents: observed.parents, nativeRows: observed.rows });
      const item = pair.find(entry => entry.id === recordId);
      const sourceKind = item?.sourceKind;
      check(item && digestPair(pair) === pairDigest
        && key === digest({ planHash, recordId, sourceKind, action: 'readback-key' })
        && requestHash === digest({ planHash, recordId, sourceKind, action: 'readback-request' }),
      'NOM_B_HOSTED_OWNER_TUPLE_OUTSIDE_PAIR');
      return { pairDigest, recordId, sourceKind };
    },
  };
}
