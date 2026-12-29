import { digest, requireCondition as check } from './contract.mjs';
import { provisionIsolatedNomBHost } from './outlook-nom-b-isolated-host-provision.mjs';
import { qualifyOutlookFixturePrerequisites } from './outlook-nom-b-fixture-qualification.mjs';
import { rehearseOutlookNomBProtectedFixtures } from './outlook-nom-b-fixture-rehearsal.mjs';

export async function runProtectedNomBFixtureController({ github, owner, hosting, hostJournal, hostPlan,
  reviewedPlan, fixtureJournal, operatorJournal, fixtureProvider, operatorProvider, operator, connectHosted }) {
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
  await owner.assertReviewedFixture({ hostPlan, reviewedPlan });
  const installed = await provisionIsolatedNomBHost({ owner, journal: hostJournal, provider: hosting, plan: hostPlan });
  const retainedId = reviewedPlan.baseline.stagedDeployment;
  check(retainedId === undefined || retainedId === installed.deployment.id, 'NOM_B_HOST_FIXTURE_DEPLOYMENT_CHANGED');
  const plan = { ...reviewedPlan, baseline: { ...reviewedPlan.baseline, stagedDeployment: installed.deployment.id } };
  const hosted = connectHosted(installed.deployment);
  return rehearseOutlookNomBProtectedFixtures({ owner, fixtureJournal, operatorJournal, fixtureProvider, operatorProvider,
    hosted, plan, operator });
}
