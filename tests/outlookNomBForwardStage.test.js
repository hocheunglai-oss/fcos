import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { createManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { promoteRelease } from '../scripts/lib/rapid-release/engine.mjs';
import { DISPUTE_HANDOFF_RELEASE } from '../scripts/lib/rapid-release/dispute-handoff-release-scope.mjs';
import { nomBForwardControllerQualificationId, nomBForwardLive, nomBForwardQualificationId, nomBForwardReleaseId }
  from '../scripts/lib/rapid-release/outlook-nom-b-forward-stage-pin.mjs';
import { nomBForwardDeveeClosureQualificationId } from '../scripts/lib/rapid-release/outlook-nom-b-forward-devee-closure-scope.mjs';
import { findAlignedNomBPilotStage, nomBForwardStage, nomBRevisionStage, reviewedRoutineReporterBlobs }
  from '../scripts/lib/rapid-release/routine-reporter-scope.mjs';
import { requireTradeFxRuntimeAdmission, STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE }
  from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const base = {
  controllerSha: 'a'.repeat(40),
  moduleInventory: [...DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
    { id: 'terms_management', path: '/terms-management' }],
  previous: nomBForwardLive,
  publicEnvironment: {
    VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
    VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_' + 'a'.repeat(30),
  },
};
const inputs = {
  ...base, candidate: nomBForwardStage.candidate, releaseId: nomBForwardReleaseId,
  runtimeProfile: TRADE_FX_DEDICATED_REPORTER_PROFILE,
  reportingActorHash: STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest: STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
  paths: reviewedRoutineReporterBlobs[nomBForwardStage.scope].map(([path]) => path),
};

test('the forward stage pins the verified live release without reusing the old candidate or promoting', async () => {
  const manifest = createManifest(inputs);
  assert.equal(findAlignedNomBPilotStage(nomBForwardStage.scope, manifest.candidate.sha, manifest.releaseId), nomBForwardStage);
  assert.equal(findAlignedNomBPilotStage(nomBRevisionStage.scope, nomBRevisionStage.candidate.sha), nomBRevisionStage);
  assert.equal(manifest.selection.modules.length, 18);
  assert.equal(manifest.selection.database || manifest.selection.salesforce, false);
  assert.throws(() => createManifest({ ...inputs, previous: { ...nomBForwardLive, schemaDigest: 'b'.repeat(64) } }),
    /NOM_B_ALIGNED_PILOT_STAGE_SCOPE_INVALID/);
  await assert.rejects(requireTradeFxRuntimeAdmission({ manifest, phase: 'promote', verify: assert.fail }), /STAGE_ONLY/);
  await assert.rejects(promoteRelease({ manifest, journal: { read: assert.fail } }), /STAGE_ONLY/);
});

test('the controller qualification is confined to the exact unchanged live application', async () => {
  const candidate = DISPUTE_HANDOFF_RELEASE.candidate;
  const qualification = createManifest({ ...base, candidate, paths: [], releaseId: nomBForwardQualificationId });
  assert.equal(qualification.candidate.sha, nomBForwardLive.sha);
  await assert.doesNotReject(requireTradeFxRuntimeAdmission({manifest: qualification, phase: 'handover-qualification'}));
  await assert.rejects(requireTradeFxRuntimeAdmission({manifest: qualification, phase: 'stage'}), /QUALIFICATION_ONLY/);
  assert.throws(() => createManifest({ ...base, candidate: nomBForwardStage.candidate, paths: [], releaseId: nomBForwardQualificationId }),
    /CONTROLLER_QUALIFICATION_SCOPE_INVALID/);
});

test('a successor qualification gets its own controller-bound journal ID and remains handover-only', async () => {
  const oldController = base.controllerSha;
  const controllerSha = 'b'.repeat(40);
  const candidate = DISPUTE_HANDOFF_RELEASE.candidate;
  const releaseId = nomBForwardControllerQualificationId(controllerSha);
  const qualificationInputs = { ...base, controllerSha, candidate, paths: [], releaseId };
  const qualification = createManifest(qualificationInputs);

  assert.notEqual(releaseId, nomBForwardQualificationId);
  assert.notEqual(releaseId, nomBForwardControllerQualificationId(oldController));
  assert.throws(() => createManifest({ ...qualificationInputs, controllerSha: oldController }),
    /NOM_B_FORWARD_QUALIFICATION_CONTROLLER_MISMATCH/);
  assert.throws(() => createManifest({ ...qualificationInputs, candidate: nomBForwardStage.candidate }),
    /NOM_B_FORWARD_STAGE_CONTROLLER_QUALIFICATION_SCOPE_INVALID/);
  assert.throws(() => createManifest({ ...qualificationInputs, paths: ['api/outlook/nomination-filing.js'] }),
    /NOM_B_FORWARD_STAGE_CONTROLLER_QUALIFICATION_SCOPE_INVALID/);
  await assert.doesNotReject(requireTradeFxRuntimeAdmission({ manifest: qualification, phase: 'handover-qualification' }));
  for (const phase of ['stage', 'promote']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({ manifest: qualification, phase }), /QUALIFICATION_ONLY/);
  }
});

test('the DEVEE cleanup controller qualifies only the unchanged application and cannot stage or promote it', async () => {
  const proposal = { ...base, candidate: DISPUTE_HANDOFF_RELEASE.candidate, paths: [],
    releaseId: nomBForwardDeveeClosureQualificationId(base.controllerSha) };
  const manifest = createManifest(proposal);
  assert.throws(() => createManifest({...proposal, controllerSha: 'c'.repeat(40)}), /QUALIFICATION_CONTROLLER_MISMATCH/);
  assert.throws(() => createManifest({...proposal, candidate: nomBForwardStage.candidate}), /QUALIFICATION_SCOPE_INVALID/);
  assert.throws(() => createManifest({...proposal, paths: ['api/outlook/nomination-filing.js']}), /QUALIFICATION_SCOPE_INVALID/);
  await assert.doesNotReject(requireTradeFxRuntimeAdmission({manifest, phase: 'handover-qualification'}));
  for (const phase of ['stage', 'promote']) {
    await assert.rejects(requireTradeFxRuntimeAdmission({manifest, phase}), /QUALIFICATION_ONLY/);
  }
});
