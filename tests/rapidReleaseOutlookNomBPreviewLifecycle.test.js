import test from 'node:test';
import assert from 'node:assert/strict';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { prepareOutlookNomBPreview, verifyOutlookNomBPreviewReadback } from '../scripts/lib/rapid-release/outlook-nom-b-preview-plan.mjs';
import { executeOutlookNomBPreviewUpload } from '../scripts/lib/rapid-release/outlook-nom-b-preview-upload.mjs';
import { executeOutlookNomBPreviewLifecycle } from '../scripts/lib/rapid-release/outlook-nom-b-preview-lifecycle.mjs';

const time = Date.parse('2026-12-20T03:00:00.000Z');
const uuid = ch => `${ch.repeat(8)}-${ch.repeat(4)}-${ch.repeat(4)}-${ch.repeat(4)}-${ch.repeat(12)}`;
function fixture() {
  const pins = targets(), sha = '2d57216783149cb0368d624e2ef4db954bdd994d';
  const live = { id: 'dpl_Live', sha: '59882ea38f608fe89ee5cd234f34ce631dee1e4b' };
  const project = { id: pins.projectId, accountId: pins.teamId, autoAssignCustomDomains: false,
    ssoProtection: { deploymentType: 'all_except_custom_domains' } };
  const plan = prepareOutlookNomBPreview({ now: time, expiresAt: new Date(time + 60000).toISOString(),
    operationId: `nom-b-outlook-preview-${sha.slice(0, 12)}-${uuid('a')}`,
    candidate: { sha, sourceDigest: '1'.repeat(64), lockDigest: '2'.repeat(64) },
    build: { target: 'preview', candidateSha: sha, sourceDigest: '1'.repeat(64), lockDigest: '2'.repeat(64),
      buildId: '4'.repeat(64), artifactDigest: '5'.repeat(64), qualityPassed: true }, live, project,
    enrollment: { tenantId: uuid('c'), applicationId: uuid('d'), productionApplicationId: uuid('e'),
      mailboxId: uuid('f'), fcosUserId: uuid('b'), mailbox: 'fcos-outlook-pilot@cosulich.com.hk',
      scope: 'NomB.PreviewIdentity', singleTenant: true, assignmentRequired: true, accessTokenVersion: 2,
      activeFcosPilot: true, fcosAdmin: false, assignedPrincipalIds: [uuid('f')], graphScopes: [], clientSecrets: 0 } });
  const planHash = digest(plan);
  const deployment = { id: 'dpl_Preview', url: `fcos-abcdef123-${pins.team}.vercel.app`, target: null,
    readyState: 'READY', projectId: pins.projectId, ownerId: pins.teamId, meta: {
      githubCommitSha: sha, fcosNomBPreviewOperationId: plan.operationId, fcosNomBPreviewPlanHash: planHash,
      fcosNomBPreviewBuildId: plan.build.id, fcosNomBPreviewArtifactDigest: plan.build.artifactDigest } };
  const records = [{ payload: { event: 'outlook_nom_b_preview.intent', data: { operationId: plan.operationId, planHash }, recordHash: 'a'.repeat(64) } }];
  let submissions = 0, inputReads = 0;
  const deps = { plan, reviewedPlanHash: planHash, now: () => time, sleep: async () => {}, maxReads: 2,
    readUploadInputs: async () => { inputReads++; throw Error('must not read upload inputs'); },
    withOwner: async (_plan, fn) => fn(async () => 'b'.repeat(64)),
    journal: { read: async () => records, append: async (event, data, opts) => {
      assert.equal(opts.expectedPreviousHash, records.at(-1).payload.recordHash);
      const record = { payload: { event, data, recordHash: digest({ event, data }) } }; records.push(record); return record;
    } },
    provider: { discover: async () => [deployment], submit: async () => { submissions++; }, verifyAbsent: async () => true },
    readLive: async () => live, readProject: async () => project, readDeployment: async () => deployment,
    readRuntime: async ({ plan: p, deployment: d, live: l, project: j }) => verifyOutlookNomBPreviewReadback({
      plan: p, deployment: d, live: l, project: j, now: time,
      runtime: { commit: sha, sourceDigest: p.candidate.sourceDigest, buildId: p.build.id,
        filingStatus: 'NOMINATION_FILING_NOT_ACTIVATED', mailboxAuth: { tenantId: uuid('c'), clientId: uuid('d'), scope: 'NomB.PreviewIdentity' } } }) };
  return { deps, records, deployment, live, project, stats: () => ({ submissions, inputReads }) };
}

test('resumes the original intent without upload inputs and waits for native READY', async () => {
  const f = fixture(); let reads = 0;
  f.deps.readDeployment = async () => ({ ...f.deployment, readyState: ++reads === 1 ? 'BUILDING' : 'READY' });
  const result = await executeOutlookNomBPreviewLifecycle(f.deps);
  assert.equal(result.runtime.deploymentId, f.deployment.id);
  assert.equal(reads, 2); assert.deepEqual(f.stats(), { submissions: 0, inputReads: 0 });
  assert.equal(f.records.length, 2);
});

test('fails closed on approval, live, project and deployment mismatches', async () => {
  for (const mutate of [
    f => { f.deps.reviewedPlanHash = '0'.repeat(64); },
    f => { f.live.id = 'dpl_Changed'; },
    f => { f.project.autoAssignCustomDomains = true; },
    f => { f.deployment.meta.githubCommitSha = '0'.repeat(40); },
  ]) {
    const f = fixture(); mutate(f); let runtime = 0;
    f.deps.readRuntime = async () => { runtime++; };
    await assert.rejects(executeOutlookNomBPreviewLifecycle(f.deps));
    assert.equal(runtime, 0); assert.deepEqual(f.stats(), { submissions: 0, inputReads: 0 });
  }
});

test('rechecks live immediately before runtime and preserves the resolved operation on failure', async () => {
  const f = fixture(); let runtime = 0;
  f.deps.readDeployment = async () => {
    f.live.id = 'dpl_Changed';
    return f.deployment;
  };
  f.deps.readRuntime = async () => { runtime++; };
  await assert.rejects(executeOutlookNomBPreviewLifecycle(f.deps), /LIFECYCLE_REFUSED/);
  assert.equal(runtime, 0); assert.equal(f.records.length, 2);
  assert.deepEqual(f.stats(), { submissions: 0, inputReads: 0 });
});

test('timeout and unknown outcome do not submit a replacement', async () => {
  const f = fixture(); f.deployment.readyState = 'BUILDING';
  await assert.rejects(executeOutlookNomBPreviewLifecycle(f.deps), /READY_TIMEOUT/);
  await assert.rejects(executeOutlookNomBPreviewLifecycle(f.deps), /READY_TIMEOUT/);
  assert.equal(f.records.length, 2); assert.deepEqual(f.stats(), { submissions: 0, inputReads: 0 });
  const g = fixture(); g.deps.provider.discover = async () => [];
  await assert.rejects(executeOutlookNomBPreviewLifecycle(g.deps), /OUTCOME_UNKNOWN/);
  assert.equal(g.records.length, 1); assert.deepEqual(g.stats(), { submissions: 0, inputReads: 0 });
});


test('reconciliation closes an expired intent without live reads or a replacement upload', async () => {
  const f = fixture();
  const recovered = await executeOutlookNomBPreviewUpload({
    ...f.deps, now: () => Date.parse(f.deps.plan.expiresAt) + 1000, reconcileOnly: true, wait: async () => {},
  });
  assert.equal(recovered.payload.data.deploymentId, f.deployment.id);
  assert.deepEqual(f.stats(), { submissions: 0, inputReads: 0 });
  assert.equal(f.records.length, 2);

  const g = fixture();
  g.records.length = 0;
  await assert.rejects(executeOutlookNomBPreviewUpload({ ...g.deps, reconcileOnly: true }), /UPLOAD_REFUSED/);
  assert.deepEqual(g.stats(), { submissions: 0, inputReads: 0 });
});
