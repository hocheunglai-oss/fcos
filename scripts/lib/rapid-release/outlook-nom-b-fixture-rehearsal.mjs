import { digest, requireCondition as check } from './contract.mjs';
import { bindOutlookProductionFixtures, checkOutlookProductionRollback } from './outlook-nom-b-pilot-fixtures.mjs';
import { digestPair, verifyHostedJwt } from './outlook-nom-b-pilot-admission.mjs';
import { outlookFixtureRelease } from './outlook-nom-b-fixture-qualification.mjs';
import { withOutlookFixtureOperator } from './outlook-nom-b-fixture-operator.mjs';

export async function rehearseOutlookNomBProtectedFixtures({ owner, fixtureJournal, operatorJournal,
  fixtureProvider, operatorProvider, hosted, plan, operator }) {
  const planHash = digest(plan);
  const expected = { manifestHash: planHash, stagedDeployment: plan.baseline.stagedDeployment,
    org: plan.org, actor: plan.baseline.actor };
  check(plan.installedReceipt === outlookFixtureRelease.installedReceipt
    && plan.deveePackageSha256 === outlookFixtureRelease.packageSha256,
  'NOM_B_FIXTURE_REHEARSAL_INSTALLATION_CHANGED');
  await owner.assertExclusive({ planHash, phase: 'fixture-bind', org: plan.org });
  await owner.assertInstalledFixturePackage({ planHash, org: plan.org, packageSha256: plan.deveePackageSha256 });
  // Establish a protected, filing-disabled hosted diagnostic before creating
  // either nomination. A usable local JWT or a generic Preview is insufficient.
  const ready = await hosted.readPreflight(expected);
  check(ready?.deployment === expected.stagedDeployment && ready.manifestHash === planHash
    && ready.protectionVerified === true && ready.filingOff === true
    && ready.supportsScopedReceiptReadback === true && ready.hasDedicatedCredentials === true
    && ready.org === expected.org && ready.actor === expected.actor && ready.oauthIdentityVerified === true
    && ready.sessionRevoked === true && ready.actorSessionsAfter === 0 && ready.businessWrites === 0,
  'NOM_B_FIXTURE_HOSTED_PROBE_UNAVAILABLE');
  const bound = await withOutlookFixtureOperator({
    owner: {
      assertExclusive: claim => owner.assertExclusive({ ...claim, org: plan.org }),
      assertInstalledFixturePackage: () =>
        owner.assertInstalledFixturePackage({ planHash, org: plan.org, packageSha256: plan.deveePackageSha256 }),
    },
    journal: operatorJournal, provider: operatorProvider, planHash, operator, expiresAt: plan.prepareExpiresAt,
    bind: () => bindOutlookProductionFixtures({ owner, journal: fixtureJournal, provider: fixtureProvider, plan }),
  });
  check(bound.status === 'closed', 'NOM_B_FIXTURE_OPERATOR_RELEASE_UNVERIFIED');
  const denyCreate = () => { throw Error('NOM_B_FIXTURE_REHEARSAL_REQUIRES_ORIGINAL_PAIR'); };
  const readBinding = () => bindOutlookProductionFixtures({
    owner, journal: fixtureJournal, plan,
    provider: { readOriginal: fixtureProvider.readOriginal.bind(fixtureProvider),
      verifyCreatePreimage: denyCreate, createOnce: denyCreate },
  });
  const binding = bound.result ?? await readBinding();
  const pair = binding.pair;
  check(Array.isArray(pair) && pair.length === 2 && pair[0].id !== pair[1].id,
    'NOM_B_FIXTURE_BOUND_PAIR_UNAVAILABLE');
  const pairDigest = digestPair(pair);
  check(binding.pairDigest === pairDigest, 'NOM_B_FIXTURE_BOUND_PAIR_CHANGED');

  const hostedProof = [];
  for (const item of pair) {
    await owner.assertExclusive({ planHash, phase: 'rollback-readback', org: plan.org });
    const { id: recordId, sourceKind } = item;
    const key = digest({ planHash, recordId, sourceKind, action: 'readback-key' });
    const requestHash = digest({ planHash, recordId, sourceKind, action: 'readback-request' });
    const input = { expected, pairDigest, recordId, key, requestHash };
    let proof;
    try {
      proof = await hosted.readReceiptStatus(input);
    } catch (error) {
      if (typeof hosted.reconcileReceiptStatus !== 'function') throw error;
      proof = await hosted.reconcileReceiptStatus(input);
    }
    verifyHostedJwt(proof, expected);
    check(proof.pairDigest === pairDigest && proof.tupleDigest === digest({ recordId, key, requestHash }),
      'NOM_B_FIXTURE_HOSTED_TUPLE_MISMATCH');
    hostedProof.push({ sourceKind, digest: digest(proof) });
    await checkOutlookProductionRollback({ owner, plan, pair, hostedProof: proof });
  }
  const readback = await readBinding();
  check(readback.pairDigest === pairDigest, 'NOM_B_FIXTURE_PAIR_CHANGED_AFTER_HOSTED_READS');
  return { planHash, pairDigest, hostedProof, filingOff: true, rollbackReadbackVerified: true, rollbackExercised: false };
}
