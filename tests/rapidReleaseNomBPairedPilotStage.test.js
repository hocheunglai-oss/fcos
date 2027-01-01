import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, targets, validateManifest } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import { nomBForwardLive } from '../scripts/lib/rapid-release/outlook-nom-b-forward-stage-pin.mjs';
import { verifyAlignedNomBPilotDeveeEvidence, verifyOrdinaryReporterSource } from '../scripts/lib/rapid-release/ordinary-reporter-source.mjs';
import {
  alignedNomBPilotStages, nomBForwardStage, nomBRevisionStage, gmDirectCharges, nomBDisabledAfterReview, nomBPairedPilotStage, reviewedRoutineReporterBlobs, routineReporterReleaseId,
} from '../scripts/lib/rapid-release/routine-reporter-scope.mjs';
import {
  ALIGNED_NOM_B_PILOT_LIVE, NOM_B_REVISION_STAGE_LIVE, NOM_B_REVISION_STAGE_QUALIFICATION_ID, NOM_B_PRIVATE_OWNED_MIRROR_QUALIFICATION_ID, NOM_B_PRIVATE_PRODUCTION_QUALIFICATION_ID, NOM_B_PRODUCTION_READINESS_QUALIFICATION_ID, ALIGNED_NOM_B_PILOT_QUALIFICATION_ID, NOM_B_PILOT_CSP_QUALIFICATION_ID,
  NOM_B_PRIVATE_ROLLBACK_SANDBOX_QUALIFICATION_ID, EXCEPTION_REVIEW_LIVE, NOM_B_REVISION_DEVEE_PDF_QUALIFICATION_ID, NOM_B_REVISION_DEVEE_URI_QUALIFICATION_ID,
  STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE,
  assertOutlookTermsPilotDeployment, isAlignedNomBPilotStage, requireTradeFxRuntimeAdmission, tradeFxRuntimeProfileArgs,
  tradeFxRuntimeProfileBinding, usesContractRegister,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const pilot = nomBPairedPilotStage;
const { candidate, previousSha, previousRef, intermediateRef, headRef } = pilot;
const intermediate = nomBDisabledAfterReview.candidate.sha;
const releaseId = routineReporterReleaseId(candidate.sha);
const reviewed = reviewedRoutineReporterBlobs[pilot.scope];
const paths = reviewed.map(([path]) => path);
const moduleInventory = [...DEFAULT_MODULE_INVENTORY.filter(({ id }) => id !== 'xero_portal'),
  { id: 'terms_management', path: '/terms-management' }];

for (const aligned of alignedNomBPilotStages) test(`${aligned.candidate.sha.slice(0, 8)} binds its live baseline and allows only disabled staging`, async () => {
  const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
  const live = aligned === nomBForwardStage ? nomBForwardLive
    : aligned === nomBRevisionStage ? NOM_B_REVISION_STAGE_LIVE : ALIGNED_NOM_B_PILOT_LIVE;
  const manifestInput = {
    controllerSha: 'a'.repeat(40),
    releaseId: routineReporterReleaseId(aligned.candidate.sha),
    candidate: aligned.candidate,
    previous: live,
    paths: reviewedRoutineReporterBlobs[aligned.scope].map(([path]) => path),
    moduleInventory,
    publicEnvironment: { VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' },
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE, reportingActorHash, reporterConfigDigest,
  };
  const manifest = createManifest(manifestInput);
  const manifestHash = validateManifest(manifest);
  assert.deepEqual(tradeFxRuntimeProfileArgs(manifest, manifestHash).filter(value =>
    value.startsWith('FCOS_ENABLE_NOMINATION_FILING=')), ['FCOS_ENABLE_NOMINATION_FILING=false']);
  assert.equal(manifest.selection.database, false);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.selection.modules.length, 18);
  assert.ok(usesContractRegister(manifest));
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote' }), /NOM_B_FILING_CLIENT_STAGE_ONLY/u);
  assert.throws(() => createManifest({ ...manifestInput, previous: EXCEPTION_REVIEW_LIVE }), /NOM_B_ALIGNED_PILOT_STAGE_SCOPE_INVALID/u);
  const otherConfig = live === NOM_B_REVISION_STAGE_LIVE ? ALIGNED_NOM_B_PILOT_LIVE : NOM_B_REVISION_STAGE_LIVE;
  assert.throws(() => createManifest({ ...manifestInput, previous: otherConfig }), /NOM_B_ALIGNED_PILOT_STAGE_SCOPE_INVALID/u);
});

test('the CSP handover has a distinct qualification identity on the unchanged live application', () => {
  const input = {
    candidate: gmDirectCharges.candidate, controllerSha: 'a'.repeat(40), previous: ALIGNED_NOM_B_PILOT_LIVE,
    paths: [], moduleInventory, publicEnvironment: {
      VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only',
    },
  };
  const historical = createManifest({ ...input, releaseId: ALIGNED_NOM_B_PILOT_QUALIFICATION_ID });
  const successor = createManifest({ ...input, releaseId: NOM_B_PILOT_CSP_QUALIFICATION_ID });
  assert.notEqual(historical.releaseId, successor.releaseId);
  assert.equal(historical.build.buildId, successor.build.buildId);
  assert.notEqual(validateManifest(historical), validateManifest(successor));
  assert.deepEqual(successor.candidate, historical.candidate);
});

test('corrected DEVEE native-route qualification keeps the retired qualification journal separate', () => {
  const input = {
    candidate: gmDirectCharges.candidate, controllerSha: 'a'.repeat(40), previous: ALIGNED_NOM_B_PILOT_LIVE,
    paths: [], moduleInventory, publicEnvironment: {
      VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only',
    },
  };
  const retired = createManifest({ ...input, releaseId: NOM_B_REVISION_DEVEE_PDF_QUALIFICATION_ID });
  const corrected = createManifest({ ...input, releaseId: NOM_B_REVISION_DEVEE_URI_QUALIFICATION_ID });
  const ownedMirrorQualification = createManifest({ ...input, previous: NOM_B_REVISION_STAGE_LIVE,
    releaseId: NOM_B_PRIVATE_OWNED_MIRROR_QUALIFICATION_ID });
  assert.equal(ownedMirrorQualification.releaseId, NOM_B_PRIVATE_OWNED_MIRROR_QUALIFICATION_ID);
  const readinessQualification = createManifest({ ...input, previous: NOM_B_REVISION_STAGE_LIVE,
    releaseId: NOM_B_PRODUCTION_READINESS_QUALIFICATION_ID });
  assert.equal(readinessQualification.releaseId, NOM_B_PRODUCTION_READINESS_QUALIFICATION_ID);
  const privateProduction = createManifest({ ...input, previous: NOM_B_REVISION_STAGE_LIVE,
    releaseId: NOM_B_PRIVATE_PRODUCTION_QUALIFICATION_ID });
  assert.notEqual(validateManifest(privateProduction), validateManifest(readinessQualification));
  assert.equal(privateProduction.build.buildId, readinessQualification.build.buildId);
  assert.throws(() => createManifest({ ...input, releaseId: NOM_B_PRIVATE_PRODUCTION_QUALIFICATION_ID }),
    /NOM_B_PRIVATE_PRODUCTION_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);

  assert.throws(() => createManifest({ ...input, releaseId: NOM_B_PRODUCTION_READINESS_QUALIFICATION_ID }),
    /NOM_B_PRODUCTION_READINESS_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  assert.throws(() => createManifest({ ...input, releaseId: NOM_B_PRIVATE_OWNED_MIRROR_QUALIFICATION_ID }),
    /NOM_B_PRIVATE_OWNED_MIRROR_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  const rollbackSandbox = createManifest({ ...input, previous: NOM_B_REVISION_STAGE_LIVE,
    releaseId: NOM_B_PRIVATE_ROLLBACK_SANDBOX_QUALIFICATION_ID });
  assert.notEqual(validateManifest(rollbackSandbox), validateManifest(privateProduction));
  assert.equal(rollbackSandbox.build.buildId, privateProduction.build.buildId);
  assert.throws(() => createManifest({ ...input, releaseId: NOM_B_PRIVATE_ROLLBACK_SANDBOX_QUALIFICATION_ID }),
    /NOM_B_PRIVATE_ROLLBACK_SANDBOX_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);

  assert.notEqual(corrected.releaseId, retired.releaseId);
  assert.notEqual(validateManifest(corrected), validateManifest(retired));
  assert.equal(corrected.build.buildId, retired.build.buildId);
  assert.deepEqual(corrected.candidate, retired.candidate);
  const stage = createManifest({
    ...input, previous: NOM_B_REVISION_STAGE_LIVE, releaseId: NOM_B_REVISION_STAGE_QUALIFICATION_ID,
  });
  assert.notEqual(validateManifest(stage), validateManifest(corrected));
  assert.throws(() => createManifest({
    ...input, releaseId: NOM_B_REVISION_STAGE_QUALIFICATION_ID,
  }), /NOM_B_REVISION_STAGE_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
  assert.equal(corrected.selection.salesforce, false);
  assert.equal(corrected.selection.database, false);
  assert.throws(() => createManifest({
    ...input, releaseId: corrected.releaseId, previous: EXCEPTION_REVIEW_LIVE,
  }), /NOM_B_REVISION_DEVEE_URI_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
});

test('baseline and generic smoke can classify a request before a manifest exists', () => {
  assert.equal(isAlignedNomBPilotStage(undefined), false);
  assert.equal(isAlignedNomBPilotStage({candidate:{sha:'0'.repeat(40)}}), false);
});

test('the aligned pilot cannot use a replacement DEVEE result or a changed cleanup receipt', async () => {
  const seen = [];
  await assert.rejects(verifyAlignedNomBPilotDeveeEvidence({
    route: '/repos/hocheunglai-oss/fcos',
    github: { read: async path => { seen.push(path); return null; } },
  }), /NOM_B_DEVEE_EVIDENCE_CHANGED/u);
  assert.deepEqual(seen, [
    '/repos/hocheunglai-oss/fcos/deployments/8893527016',
    '/repos/hocheunglai-oss/fcos/deployments/8893634424',
  ]);
});

function sourceFixture() {
  const root = '/repos/hocheunglai-oss/fcos';
  const repo = { full_name: 'hocheunglai-oss/fcos', id: 1278654816, owner: { login: 'hocheunglai-oss' } };
  const pr = (number, headSha, headBranch, baseSha, baseBranch) => ({
    state: 'open', draft: false, number, user: { login: 'hocheunglai-oss', id: 265701760 },
    head: { sha: headSha, ref: headBranch, repo }, base: { sha: baseSha, ref: baseBranch, repo },
  });
  const bottom = pr(576, intermediate, intermediateRef, previousSha, previousRef);
  const top = pr(578, candidate.sha, headRef, intermediate, intermediateRef);
  const file = (path, sha) => ({ path, sha, mode: '100644', type: 'blob' });
  const dependencies = [file('package.json', '1'.repeat(40)), file('package-lock.json', '2'.repeat(40))];
  const before = { sha: 'a'.repeat(40), truncated: false, tree: [...dependencies, ...reviewed
    .filter(([, old]) => old).map(([path, old]) => file(path, old))] };
  const after = { sha: 'b'.repeat(40), truncated: false, tree: [...dependencies, ...reviewed
    .map(([path, , next]) => file(path, next))] };
  const comparison = {
    base_commit: { sha: previousSha }, merge_base_commit: { sha: previousSha }, status: 'ahead',
    behind_by: 0, ahead_by: 3, total_commits: 3,
    commits: pilot.commits.map((sha, index) => ({ sha, parents: [{ sha: index ? pilot.commits[index - 1] : previousSha }] })),
    files: reviewed.map(([filename, old]) => ({ filename, status: old ? 'modified' : 'added' })),
  };
  const refs = Object.fromEntries([[previousRef, previousSha], [intermediateRef, intermediate], [headRef, candidate.sha]]
    .map(([branch, sha]) => [branch, { ref: 'refs/heads/' + branch, object: { type: 'commit', sha } }]));
  const responses = new Map([[root, repo], [root + '/pulls?state=open&per_page=100&page=1', [bottom, top]],
    [root + '/pulls/576', bottom], [root + '/pulls/578', top],
    [root + '/git/commits/' + previousSha, { sha: previousSha, tree: { sha: before.sha } }],
    [root + '/git/commits/' + candidate.sha, { sha: candidate.sha, tree: { sha: after.sha }, parents: comparison.commits[2].parents }],
    [root + '/compare/' + previousSha + '...' + candidate.sha, comparison],
    [root + '/git/trees/' + before.sha + '?recursive=1', before],
    [root + '/git/trees/' + after.sha + '?recursive=1', after],
    ...Object.entries(refs).map(([branch, ref]) => [root + '/git/ref/heads/' + branch, ref])]);
  const calls = [];
  const github = { read: async route => {
    calls.push(route);
    assert.ok(responses.has(route), 'unexpected GitHub fixture route: ' + route);
    return responses.get(route);
  } };
  return { github, manifest: { candidate: { ...candidate }, previous: { sha: previousSha }, paths: [...paths], releaseId },
    calls, root, responses, top, bottom, comparison, before, after, refs };
}

test('stage source admits both exact open PRs, the three linear commits, and 21 reviewed blobs', async () => {
  const f = sourceFixture();
  const result = await verifyOrdinaryReporterSource(f);
  assert.equal(result.prNumber, 578);
  assert.equal(result.previous, previousSha);
  assert.equal(result.candidate, candidate.sha);
  assert.equal(result.paths.length, 21);
  assert.deepEqual(result.paths, [...paths].sort());
  for (const branch of [previousRef, intermediateRef, headRef]) {
    assert.equal(f.calls.filter(path => path.endsWith('/git/ref/heads/' + branch)).length, 2);
  }
  assert.ok(f.calls.includes(f.root + '/pulls/576'));
  assert.ok(f.calls.includes(f.root + '/pulls/578'));
});

test('rejects source substitutions and changes in either stacked PR or its branches', async () => {
  const changes = [
    ['base owner', f => { f.bottom.base.repo = { ...f.bottom.base.repo, id: 123 }; }],
    ['base closed', f => { f.bottom.state = 'closed'; }],
    ['base changed on final read', f => { f.responses.set(f.root + '/pulls/576', { ...f.bottom, state: 'closed' }); }],
    ['head draft', f => { f.top.draft = true; }],
    ['head branch', f => { f.top.head.ref = 'codex/unreviewed'; }],
    ['head ref moved', f => { f.refs[headRef].object.sha = '3'.repeat(40); }],
    ['intermediate ref moved', f => { f.refs[intermediateRef].object.sha = previousSha; }],
    ['live base ref moved', f => { f.refs[previousRef].object.sha = intermediate; }],
    ['direct PR base instead of stacked', f => { f.top.base.sha = previousSha; }],
    ['wrong ancestry', f => { f.comparison.commits[1].parents[0].sha = previousSha; }],
    ['wrong middle commit', f => {
      f.comparison.commits[1].sha = '5'.repeat(40);
      f.comparison.commits[2].parents[0].sha = '5'.repeat(40);
    }],
    ['wrong candidate blob', f => { f.after.tree[2].sha = '9'.repeat(40); }],
    ['wrong live blob', f => { f.before.tree[2].sha = '9'.repeat(40); }],
    ['changed mode', f => { f.after.tree[2].mode = '100755'; }],
    ['additional path', f => { f.after.tree.push({ path: 'api/unreviewed.js', sha: '9'.repeat(40), mode: '100644', type: 'blob' }); }],
    ['wrong source digest', f => { f.manifest.candidate.sourceDigest = '9'.repeat(64); }],
    ['wrong lock digest', f => { f.manifest.candidate.lockDigest = '9'.repeat(64); }],
    ['missing path', f => { f.manifest.paths.pop(); }],
    ['wrong release ID', f => { f.manifest.releaseId += '-other'; }],
  ];
  for (const [name, mutate] of changes) {
    const f = sourceFixture();
    mutate(f);
    await assert.rejects(verifyOrdinaryReporterSource(f), /ORDINARY_REPORTER_SOURCE_INVALID/u, name);
  }
});

test('only the reviewed staging runtime and 18-module smoke are admitted with filing forcibly off', async () => {
  const { reportingActorHash, reporterConfigDigest } = STAFF_PAYMENT_REPORTER_PREDECESSOR;
  const options = {
    controllerSha: 'a'.repeat(40), releaseId, candidate, previous: EXCEPTION_REVIEW_LIVE, paths, moduleInventory,
    publicEnvironment: { VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' },
    runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE, reportingActorHash, reporterConfigDigest,
  };
  const manifest = createManifest(options);
  const manifestHash = validateManifest(manifest);
  const deployArgs = tradeFxRuntimeProfileArgs(manifest, manifestHash);
  assert.deepEqual(deployArgs.filter(value => value.startsWith('FCOS_ENABLE_NOMINATION_FILING=')),
    ['FCOS_ENABLE_NOMINATION_FILING=false']);
  assert.equal(manifest.selection.modules.length, 18);
  assert.equal(manifest.selection.salesforce, false);
  assert.equal(manifest.selection.database, false);
  assert.ok(usesContractRegister(manifest));
  assert.doesNotThrow(() => assertOutlookTermsPilotDeployment(manifest, {
    id: manifest.previous.deploymentId, env: ['FCOS_TERMS_MODE', 'FCOS_TERMS_MANAGER_SHA256', 'FCOS_CONTRACT_REGISTER'],
  }));
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, { id: manifest.previous.deploymentId, env: [] }),
    /CONTRACT_REGISTER_DISABLED/u);
  const stageProof = {
    manifestHash, phase: 'stage', profile: manifest.runtimeProfile, observedAt: new Date().toISOString(),
    ...tradeFxRuntimeProfileBinding(manifest), candidateSha: candidate.sha, buildId: manifest.build.buildId,
    previousDeploymentId: manifest.previous.deploymentId, businessWrites: 0,
  };
  await requireTradeFxRuntimeAdmission({ manifest, manifestHash, phase: 'stage', verify: async () => stageProof });
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, manifestHash, phase: 'stage',
    verify: async () => ({ ...stageProof, businessWrites: 1 }) }), /TRADE_FX_RUNTIME_ACTIVATION_NOT_ADMITTED/u);
  for (const phase of ['promote', 'pre-prerequisites', 'reporting-readiness', 'handover-qualification']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase }), /NOM_B_FILING_CLIENT_STAGE_ONLY/u);
  }
  for (const changes of [
    { candidate: { ...candidate, sha: intermediate } },
    { candidate: { ...candidate, sourceDigest: '9'.repeat(64) } },
    { candidate: { ...candidate, lockDigest: '9'.repeat(64) } },
    { previous: { ...EXCEPTION_REVIEW_LIVE, deploymentId: 'dpl_Other' } },
    { paths: paths.slice(1) },
    { moduleInventory: moduleInventory.filter(({ id }) => id !== 'terms_management') },
    { releaseId: releaseId + '-other' },
  ]) assert.throws(() => createManifest({ ...options, ...changes }), /NOM_B_PAIRED_PILOT_STAGE_SCOPE_INVALID/u);
});
