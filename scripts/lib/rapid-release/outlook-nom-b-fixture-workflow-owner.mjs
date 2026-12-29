import { digest, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations } from './journal.mjs';
import { assertOutlookPilotDeveeQualification } from './outlook-nom-b-pilot-fixtures.mjs';
import { outlookFixtureRelease as release } from './outlook-nom-b-fixture-qualification.mjs';
import { nomBFixtureDeveeValidation } from './nom-b-fixture-devee-adoption.mjs';

const windowEvent = 'outlook_nom_b_protected_fixture.window';
const repo = '/repos/' + targets().repository;

export async function verifyRetainedNomBRollback({ github, reviewed }) {
  const prior = [
    [8893527016, 'outlook_devee_rollback_rehearsal.result', 'd39cfb721976e961f1edec97d2c0d9f6bf54dcb0a23d69525c9212a327e6eb36'],
    [8893634424, 'outlook_devee_rollback_metadata.result', '1427b079191314c7ef26689d3e0c6e19d2ed81aee6432477d54bacf4136fc5ca'],
  ];
  const records = await Promise.all(prior.map(([id]) => github.read(repo + '/deployments/' + id)));
  for (let i = 0; i < records.length; i += 1) {
    const { payload, id, creator, sha } = records[i];
    const { recordHash, ...content } = payload;
    check(id === prior[i][0] && payload.event === prior[i][1] && recordHash === prior[i][2]
      && digest(content) === recordHash && creator?.id === 265701760
      && sha === '1e30b4b3470bb8952b9ca49e0a46c8f78c19dc02'
      && payload.releaseId === 'outlook-devee-rollback-16ce479176655c59ffbe2a32',
    'NOM_B_FIXTURE_RETAINED_ROLLBACK_CHANGED');
  }
  const probe = records[0].payload.data.result;
  const cleanup = records[1].payload.data;
  check(probe.passed === true && probe.rolledBack === true && probe.swappedRefused === true && probe.unrelatedRefused === true
    && probe.cases?.length === 2 && new Set(probe.cases.map(row => row.nominationId)).size === 2
    && digest(probe.cases.map(row => row.sha256).sort()) === digest(reviewed.map(row => row.reviewedPdfSha256).sort())
    && cleanup.kind === 'remove' && cleanup.outcome === 'verified', 'NOM_B_FIXTURE_RETAINED_ROLLBACK_SCOPE_CHANGED');
  return { rollbackReceipt: records[0].id, cleanupReceipt: records[1].id };
}

export function createFixtureWorkflowOwner({ authorize, journal, admission, readNativeActor, hostPlan, reviewedPlan,
  deveeProof, hostBaseline, readNominationPair, now = Date.now }) {
  const hostHash = digest(hostPlan);
  let plan;
  let installed;
  const phaseFor = phase => ['fixture-bind', 'rollback-readback'].includes(phase);
  async function assertExclusive({ planHash, phase, org }) {
    check(phase === 'isolated-host-provision' ? planHash === hostHash
      : plan && phaseFor(phase) && planHash === digest(plan) && org === plan.org,
    'NOM_B_FIXTURE_WORKFLOW_OWNER_SCOPE_CHANGED');
    const live = await authorize();
    check(live.runId === admission.runId && live.reviewDigest === admission.reviewDigest
      && live.handover.databaseReceiptId === admission.handover.databaseReceiptId,
    'NOM_B_FIXTURE_WORKFLOW_OWNER_CHANGED');
  }
  async function readClosedState() {
    check(plan && installed, 'NOM_B_FIXTURE_WORKFLOW_WINDOW_MISSING');
    const [actor, baseline] = await Promise.all([readNativeActor(), hostBaseline()]);
    check(actor.org === plan.org && actor.actor === plan.baseline.actor
      && baseline.liveDeployment === plan.baseline.liveDeployment && baseline.filingOff === true
      && baseline.originalPreviewsProtected === 2, 'NOM_B_FIXTURE_WORKFLOW_CLOSED_STATE_CHANGED');
    return { ...plan.baseline, ...actor, filingOff: baseline.filingOff, originalPreviewsProtected: baseline.originalPreviewsProtected };
  }
  return {
    assertExclusive,
    async assertReviewedFixture(input) {
      await assertExclusive({ planHash: hostHash, phase: 'isolated-host-provision' });
      check(digest(input.hostPlan) === hostHash && digest(input.reviewedPlan) === hostPlan.fixturePlanDigest
        && input.admission.reviewDigest === admission.requestHash, 'NOM_B_FIXTURE_WORKFLOW_REVIEW_CHANGED');
    },
    async openFixtureWindow(input) {
      await assertExclusive({ planHash: hostHash, phase: 'isolated-host-provision' });
      check(!plan && digest(input.reviewedPlan) === digest(reviewedPlan)
        && input.installed.planHash === hostHash, 'NOM_B_FIXTURE_WORKFLOW_WINDOW_CHANGED');
      const chain = await journal.read();
      check(!chain.some(row => row.payload.event === windowEvent) && !pendingOperations(chain).length,
        'NOM_B_FIXTURE_WORKFLOW_WINDOW_ALREADY_USED');
      installed = input.installed;
      const prepareExpiresAt = new Date(Math.floor(now() / 1000) * 1000 + 600_000).toISOString();
      plan = { ...reviewedPlan, prepareExpiresAt, baseline: { ...reviewedPlan.baseline, stagedDeployment: installed.deployment.id } };
      await journal.append(windowEvent, { runId: admission.runId, reviewDigest: admission.reviewDigest,
        planHash: digest(plan), deploymentId: installed.deployment.id, prepareExpiresAt }, {
        expectedPreviousHash: chain.at(-1)?.payload.recordHash ?? null,
      });
      return structuredClone(plan);
    },
    async assertInstalledFixturePackage({ planHash, org, packageSha256 }) {
      await assertExclusive({ planHash, phase: 'fixture-bind', org });
      check(packageSha256 === release.packageSha256 && plan.installedReceipt === release.installedReceipt,
        'NOM_B_FIXTURE_WORKFLOW_INSTALLED_PACKAGE_CHANGED');
    },
    async assertFixtureIntent({ planHash, phase, org, operationId }) {
      await assertExclusive({ planHash, phase, org });
      const pending = pendingOperations(await journal.read());
      check(pending.filter(row => row.event === 'outlook_nom_b_production_fixture.intent'
        && row.data.operationId === operationId && row.data.planHash === planHash).length === 1,
      'NOM_B_FIXTURE_WORKFLOW_NATIVE_INTENT_MISSING');
    },
    readClosedState,
    async readDeveeQualification(input) {
      check(digest(input) === digest(plan) && deveeProof.jobId === nomBFixtureDeveeValidation.id,
        'NOM_B_FIXTURE_WORKFLOW_DEVEE_JOB_CHANGED');
      assertOutlookPilotDeveeQualification(plan, deveeProof);
      return deveeProof;
    },
    async readRollbackState({ pairDigest, planHash }) {
      await assertExclusive({ planHash, phase: 'rollback-readback', org: plan.org });
      const history = await journal.read();
      const state = await readClosedState();
      const seen = await readNominationPair(plan);
      windowCheck(history, seen, planHash, pairDigest);
      return { ...state, fixtureDigest: pairDigest, journalReconciled: true, publicLinks: 0,
        activeRecordingLease: state.pilotGrants !== 0, receiptHistoryPreserved: true, pairSnapshotsRestored: true };
    },
  };
}

function windowCheck(history, seen, planHash, pairDigest) {
  check(pendingOperations(history).length === 0 && seen?.rows?.length === 2
    && seen.rows.every(row => row.contentLinks === 0 && row.filingReceipts === 0 && row.received === false)
    && history.some(row => row.payload.event === 'outlook_nom_b_production_fixture.result'
      && row.payload.data.planHash === planHash && row.payload.data.pairDigest === pairDigest),
  'NOM_B_FIXTURE_WORKFLOW_ROLLBACK_READBACK_CHANGED');
}
