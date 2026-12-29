import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { createOutlookNomBHostedOwner } from '../scripts/lib/rapid-release/outlook-nom-b-fixture-hosted-owner.mjs';
import { bindPreparedNominations, digestPair } from '../scripts/lib/rapid-release/outlook-nom-b-pilot-admission.mjs';

function harness() {
  const org = '00D2x000000Ei4oEAC', actor = '005000000000009AAA';
  const installed = { planHash: digest('host plan'), storeId: 'store_Synthetic',
    deployment: { id: 'dpl_Isolated', hostname: 'synthetic.vercel.app' } };
  const hostPlan = { project: 'prj_Synthetic', team: 'team_Synthetic', liveDeployment: 'dpl_Original',
    artifactDigest: digest('artifact'), sourceDigest: digest('source'), signerDigest: digest('signer'),
    qualificationDigest: digest('qualified') };
  const reviewed = ['email_body', 'pdf_attachment'].map(sourceKind => ({ sourceKind,
    reviewedPdfSha256: digest(sourceKind), name: 'Synthetic ' + sourceKind, bytes: 128, recordType: 'Buyer', slot: 'NOM B' }));
  const plan = { org, reviewed, baseline: { actor }, nominationPrefix: 'a0N', fixtureIntent: digest('authorized') };
  const planHash = digest(plan);
  const operationId = digest({ planHash, action: 'create-isolated-outlook-pilot-fixtures' });
  const expected = { org, actor, manifestHash: planHash, stagedDeployment: installed.deployment.id };
  const parents = reviewed.map(({ sourceKind }, index) => ({ sourceKind, org, fixtureIntent: plan.fixtureIntent,
    stem: 'a0H00000000000' + (index + 1) + 'AAA', account: '001000000000001AAA' }));
  const rows = parents.map((parent, index) => ({ ...parent, id: 'a0N00000000000' + (index + 1) + 'AAA',
    name: reviewed[index].name, recordType: 'Buyer', deprecated: false, received: false, contentLinks: 0,
    filingReceipts: 0, stemStatusRows: 1, activeActorGrant: false }));
  const pairDigest = digestPair(bindPreparedNominations({ ...plan, preparedParents: parents, nativeRows: rows }));
  const journal = ['intent', 'result'].map(event => ({ payload: {
    event: 'outlook_nom_b_production_fixture.' + event, data: { planHash, operationId, pairDigest },
  } }));
  const state = { org, actor, actorHasAccountAccess: false, pilotGrants: 0, actorSessions: 0 };
  const host = { ...hostPlan, ...installed.deployment, target: 'production', state: 'READY',
    protectionVerified: true, productionAlias: false, switchedOff: true, claimStore: installed.storeId };
  const hosted = createOutlookNomBHostedOwner({
    owner: { async assertExclusive(observed) { assert.deepEqual(observed, { planHash, phase: 'rollback-readback', org }); } },
    hostPlan, installed, plan, fixtureJournal: { async read() { return journal; } },
    fixtureProvider: { async readOriginal(id) {
      assert.equal(id, operationId);
      return { operationId, rows, parents, fixtureIntent: plan.fixtureIntent, outcome: 'applied', transactionMode: 'all_or_none' };
    } },
    hosting: { async readBaseline() { return { ...hostPlan, filingOff: true, originalPreviewsProtected: 2,
      autoAssignCustomDomains: false, productionCredentialCount: 4, previewCredentialCount: 0 }; },
    async readDeployment() { return host; } },
    readNativeActor: () => state,
  });
  const recordId = rows[0].id, sourceKind = reviewed[0].sourceKind;
  const input = { expected, pairDigest, recordId, key: digest({ planHash, recordId, sourceKind, action: 'readback-key' }),
    requestHash: digest({ planHash, recordId, sourceKind, action: 'readback-request' }) };
  return { hosted, expected, rows, state, host, input };
}

test('the hosted owner binds the signed probe to both the native pair and retained journal', async () => {
  const h = harness();
  assert.equal((await h.hosted.readProtectedDeployment()).filingOff, true);
  assert.equal(await h.hosted.readHostedActorState(h.expected), 0);
  assert.equal((await h.hosted.assertBoundFixtureTuple(h.input)).sourceKind, 'email_body');
  await assert.rejects(h.hosted.assertBoundFixtureTuple({ ...h.input, key: digest('arbitrary') }),
    /NOM_B_HOSTED_OWNER_TUPLE_OUTSIDE_PAIR/u);
  h.rows[0].contentLinks = 1;
  await assert.rejects(h.hosted.assertBoundFixtureTuple(h.input), /PILOT_NATIVE_FIXTURE_MISMATCH/u);
});

test('the hosted owner fails closed on aliasing or reopened access', async () => {
  const h = harness();
  h.host.productionAlias = true;
  await assert.rejects(h.hosted.readProtectedDeployment(), /NOM_B_HOSTED_OWNER_DEPLOYMENT_CHANGED/u);
  h.state.pilotGrants = 1;
  await assert.rejects(h.hosted.readHostedActorState(h.expected), /NOM_B_HOSTED_OWNER_ACTOR_SCOPE_CHANGED/u);
});
