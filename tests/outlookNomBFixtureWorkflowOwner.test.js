import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { MemoryJournal } from '../scripts/lib/rapid-release/journal.mjs';
import { createFixtureWorkflowOwner } from '../scripts/lib/rapid-release/outlook-nom-b-fixture-workflow-owner.mjs';
import { fixtureWorkflowDecision, verifyFixtureWorkflowAdmission } from
  '../scripts/lib/rapid-release/outlook-nom-b-fixture-workflow-admission.mjs';

const time = Date.parse('2026-12-29T15:00:00.750Z');
function harness() {
  const org = '00D2x000000Ei4oEAC', actor = '005000000000009AAA';
  const hostPlan = { controller: '0'.repeat(40) };
  const reviewedPlan = { org, fixtureWindowSeconds: 600,
    baseline: { org, actor, liveDeployment: 'dpl_Original', controller: hostPlan.controller } };
  hostPlan.fixturePlanDigest = digest(reviewedPlan);
  const hostHash = digest(hostPlan);
  const installed = { planHash: hostHash, deployment: { id: 'dpl_Isolated' } };
  const admission = { runId: 123, requestHash: digest('request'), reviewDigest: digest('review'), handover: { databaseReceiptId: 1 } };
  let active = admission;
  const journal = new MemoryJournal();
  const protectedOwner = createFixtureWorkflowOwner({
    authorize: async () => active, journal, admission, hostPlan, reviewedPlan, now: () => time,
    readNativeActor: () => ({ org, actor, actorHasAccountAccess: false, actorSessions: 0, pilotGrants: 0 }),
    hostBaseline: () => ({ liveDeployment: 'dpl_Original', filingOff: true, originalPreviewsProtected: 2 }),
  });
  return { protectedOwner, admission, journal, org, hostPlan, reviewedPlan, installed, hostHash,
    replaceHandover: () => { active = { ...admission, handover: { databaseReceiptId: 2 } }; } };
}

test('the approved dispatch binds the exact controller and fixture, and an untrusted runner stops before provider reads', async () => {
  const controller = 'a'.repeat(40), request = digest('private request');
  const decision = fixtureWorkflowDecision(request, controller);
  assert.ok(decision.title.endsWith(request + ' ' + controller));
  assert.ok(decision.comment.includes('Keep Production filing off'));
  const env = { FCOS_NOM_B_FIXTURE_CONTROLLER_SHA: controller, FCOS_NOM_B_FIXTURE_REQUEST_HASH: request };
  await assert.rejects(verifyFixtureWorkflowAdmission({ env, github: { read: () => assert.fail('provider read') } }),
    /NOM_B_FIXTURE_WORKFLOW_CONTEXT_INVALID/u);
});

test('the short native fixture window starts after host readback and cannot be opened twice', async () => {
  const h = harness();
  const plan = await h.protectedOwner.openFixtureWindow({ reviewedPlan: h.reviewedPlan, installed: h.installed });
  assert.equal(plan.prepareExpiresAt, '2026-12-29T15:10:00.000Z');
  assert.equal(plan.baseline.stagedDeployment, h.installed.deployment.id);
  assert.equal((await h.journal.read()).at(-1).payload.data.planHash, digest(plan));
  await assert.rejects(h.protectedOwner.openFixtureWindow({ reviewedPlan: h.reviewedPlan, installed: h.installed }),
    /NOM_B_FIXTURE_WORKFLOW_WINDOW_CHANGED/u);
  h.replaceHandover();
  await assert.rejects(h.protectedOwner.assertExclusive({ phase: 'fixture-bind', planHash: digest(plan), org: plan.org }),
    /NOM_B_FIXTURE_WORKFLOW_OWNER_CHANGED/u);
});

test('review drift or a pending earlier effect prevents a new provider window', async () => {
  const h = harness();
  await assert.rejects(h.protectedOwner.assertReviewedFixture({ hostPlan: h.hostPlan, reviewedPlan: h.reviewedPlan,
    admission: { reviewDigest: digest('another request') } }), /NOM_B_FIXTURE_WORKFLOW_REVIEW_CHANGED/u);
  await h.journal.append('outlook_nom_b_isolated_host.intent', { operationId: digest('pending') });
  await assert.rejects(h.protectedOwner.openFixtureWindow({ reviewedPlan: h.reviewedPlan, installed: h.installed }),
    /NOM_B_FIXTURE_WORKFLOW_WINDOW_ALREADY_USED/u);
});
