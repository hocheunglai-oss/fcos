import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, createManifest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { verifySalesforceMetadataReleasePlan } from '../scripts/lib/rapid-release/salesforce-metadata-release-plan.mjs';
import {
  INVOICE_ACCEPTANCE_QUALIFICATION_ID, INVOICE_ACCEPTANCE_LIVE, AUTOMATION_REPORTER_RELEASE,
  isReleaseListControllerQualification,
} from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const original = {
  "kind": "fcos-salesforce-metadata-release/v1",
  "releaseId": "deprecated-invoice-status-recovery-dec11-after-trial",
  "candidateSha": "8bd43d0b16564d3578cf0948d40bbca24bc6df65",
  "controllerSha": "b6d9779ffd61d73b6c4df1a8c12cbfaaaf1718f5",
  "liveAppSha": "aa715cdab5fedd6d9db501d2b0f00b8ca9dca393",
  "priorMirror": {
    "pullRequest": 9,
    "commit": "a59b970361479259e85c0ee9c514cef3e1015e0c",
    "ownedSourceSha256": "59f7415939b2f630ab3d055b4412b4b7d921149220f3fa4eba69a949e84ee01b"
  },
  "manifestPath": "manifest/deprecated-status-recovery.xml",
  "reviewPath": "manifest/deprecated-status-recovery-review.json",
  "reviewedFingerprint": "2bb231fe9f95678ab67d046e2a43b53f0778cd97a653098b4f14c4cf02a3e13d",
  "ownedSourceSha256": "ee372beab691f7e618c08b5bf5d5209643e95c88ef50c0f6225418da3af524b5",
  "convertedPackageSha256": "9ebf1b87049717379755a75052422bd75e09e45a9401fd8e5b9b7bcf603e35f2"
};
const controllerSha = 'a'.repeat(40);
const adoptedSandbox = {
  "releaseId": "deprecated-invoice-status-recovery-dec11-after-trial",
  "controllerSha": "b6d9779ffd61d73b6c4df1a8c12cbfaaaf1718f5",
  "manifestHash": "98284287799e3dbf381d41214fcf519e3729747f69789a42b27ffaba51199e18",
  "sandboxReceiptId": 8476272332
};
const next = { ...original, controllerSha, releaseId: 'deprecated-invoice-status-accepted-dec13',
  liveAppSha: INVOICE_ACCEPTANCE_LIVE.sha, adoptedSandbox };
const verify = manifest => verifySalesforceMetadataReleasePlan({ manifest, manifestHash: digest(manifest),
  activeController: controllerSha, candidateSha: manifest.candidateSha });

test('accepted invoice sandbox survives only the reviewed app transition', () => {
  assert.equal(digest(original), adoptedSandbox.manifestHash);
  assert.deepEqual(verify(next).adoptedSandbox, adoptedSandbox);
  for (const change of [
    { liveAppSha: 'b'.repeat(40) }, { candidateSha: 'c'.repeat(40) }, { releaseId: 'another-release' },
    { convertedPackageSha256: 'f'.repeat(64) }, { reviewedFingerprint: 'e'.repeat(64) },
    { priorMirror: { ...original.priorMirror, commit: 'f'.repeat(40) } },
    { adoptedSandbox: { ...adoptedSandbox, sandboxReceiptId: 8476272333 } },
    { adoptedSandbox: { ...adoptedSandbox, manifestHash: 'd'.repeat(64) } },
  ]) assert.throws(() => verify({ ...next, ...change }));
});

test('invoice controller qualification pins the unchanged live app', () => {
  const input = { releaseId: INVOICE_ACCEPTANCE_QUALIFICATION_ID, controllerSha, paths: [],
    previous: INVOICE_ACCEPTANCE_LIVE, candidate: AUTOMATION_REPORTER_RELEASE.candidate,
    publicEnvironment: { VITE_SUPABASE_URL: 'https://' + targets().supabaseProject + '.supabase.co',
      VITE_SUPABASE_PUBLISHABLE_KEY: 'sb_publishable_synthetic_qualification_only' } };
  assert.ok(isReleaseListControllerQualification(createManifest(input)));
  assert.throws(() => createManifest({ ...input, previous: { ...input.previous, sha: original.liveAppSha } }));
});
