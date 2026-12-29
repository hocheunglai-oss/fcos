import { createHash, createPublicKey } from 'node:crypto';
import { digest, requireCondition as check } from './contract.mjs';
import { inspectOutlookFixtureRunnerInputs } from './outlook-nom-b-fixture-runner-admission.mjs';
import { createOutlookNomBNativeActorReadback } from './outlook-nom-b-fixture-native-readback.mjs';
import { createOutlookNomBHostedOwner } from './outlook-nom-b-fixture-hosted-owner.mjs';
import { createIsolatedNomBJwtClient } from './outlook-nom-b-isolated-jwt-client.mjs';
import { provisionIsolatedNomBHost } from './outlook-nom-b-isolated-host-provision.mjs';
import { qualifyOutlookFixturePrerequisites } from './outlook-nom-b-fixture-qualification.mjs';
import { rehearseOutlookNomBProtectedFixtures } from './outlook-nom-b-fixture-rehearsal.mjs';

export async function runProtectedNomBFixtureController({ github, owner, hosting, hostJournal, hostPlan,
  reviewedPlan, fixtureJournal, operatorJournal, fixtureProvider, operatorProvider, operator, hostedAccess,
  salesforceRuntime, runnerInputs }) {
  const evidence = await qualifyOutlookFixturePrerequisites({ github });
  check(hostPlan.installedReceipt === evidence.binding.installedReceipt
    && hostPlan.qualificationDigest === evidence.evidenceDigest
    && reviewedPlan.installedReceipt === evidence.binding.installedReceipt
    && reviewedPlan.deveePackageSha256 === evidence.binding.packageSha256
    && reviewedPlan.baseline.controller === hostPlan.controller
    && reviewedPlan.baseline.liveDeployment === hostPlan.liveDeployment
    && reviewedPlan.nominationPrefix === hostPlan.nominationPrefix
    && hostPlan.fixturePlanDigest === digest(reviewedPlan),
  'NOM_B_HOST_FIXTURE_REVIEW_CHANGED');
  // The owner verifies the expiring reviewed plan and both private proofs
  // before provisioning anything. The deployment ID comes only from Vercel.
  const admission = await inspectOutlookFixtureRunnerInputs({ ...runnerInputs, github, hostPlan, reviewedPlan, operator });
  await owner.assertReviewedFixture({ hostPlan, reviewedPlan, operator, admission });
  check(hostedAccess?.signer && typeof hostedAccess.automationAccess === 'string' && hostedAccess.automationAccess.length > 0,
    'NOM_B_HOST_FIXTURE_AUTOMATION_ACCESS_UNAVAILABLE');
  const key = createPublicKey(hostedAccess.signer);
  check(key.asymmetricKeyType === 'ed25519'
    && createHash('sha256').update(key.export({ type: 'spki', format: 'der' })).digest('hex') === hostPlan.signerDigest,
  'NOM_B_HOST_FIXTURE_SIGNER_CHANGED');
  const readNativeActor = createOutlookNomBNativeActorReadback(salesforceRuntime);
  const before = readNativeActor();
  check(before.org === reviewedPlan.org && before.actor === reviewedPlan.baseline.actor
    && before.actorHasAccountAccess === false && before.pilotGrants === 0 && before.actorSessions === 0,
  'NOM_B_HOST_FIXTURE_NATIVE_ACTOR_NOT_CLOSED');
  const installed = await provisionIsolatedNomBHost({ owner, journal: hostJournal, provider: hosting, plan: hostPlan });
  check(Date.parse(reviewedPlan.prepareExpiresAt) > Date.now(), 'NOM_B_HOST_FIXTURE_WINDOW_ELAPSED');
  const plan = { ...reviewedPlan, baseline: { ...reviewedPlan.baseline, stagedDeployment: installed.deployment.id } };
  const hostedOwner = createOutlookNomBHostedOwner({ owner, hostPlan, installed, hosting, plan,
    fixtureJournal, fixtureProvider, readNativeActor });
  const hosted = createIsolatedNomBJwtClient({ owner: hostedOwner, hostname: installed.deployment.hostname,
    deployment: installed.deployment.id, qualificationDigest: hostPlan.qualificationDigest,
    signer: hostedAccess.signer, automationAccess: hostedAccess.automationAccess });
  return rehearseOutlookNomBProtectedFixtures({ owner, fixtureJournal, operatorJournal, fixtureProvider, operatorProvider,
    hosted, plan, operator });
}
