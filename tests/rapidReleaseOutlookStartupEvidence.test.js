import assert from 'node:assert/strict';
import test from 'node:test';
import { assertOutlookStartupArtifact, assertOutlookStartupSmoke, readOutlookStartupPilotEvidence,
  verifyOutlookStartupDelivery } from '../scripts/lib/rapid-release/outlook-startup-release.mjs';

const manifest = { candidate: { sha: 'e910e06374c4b40b2ed3b2202ad7791c0c4c9bf5' } };
const review = { previewPages: 1, reviewReached: true, filingDisabled: true };
const deployment = {
  id: 8717815809, sha: '8013487546e9eeed0b72497ad71ddb74d22866cf',
  creator: { login: 'hocheunglai-oss', id: 265701760 },
  environment: 'fcos-outlook-startup-staging-journal-v1',
  payload: {
    kind: 'isolated-outlook-startup-pilot-result/v1', intentId: 8717694907,
    commit: '8013487546e9eeed0b72497ad71ddb74d22866cf',
    deploymentId: 'dpl_2kaYf6Yet8KFuUwmZV73PY8Ec5oA',
    artifactDigest: 'eeb27195ed80ffe2ca10386bc7d060b09909e855e908a5fb5897073c8e7e1d9c',
    hostedNativeReview: { signedMailboxVerifiedSeparately: true, emailBody: review, pdfAttachment: review },
    cleanup: { temporaryEntraAppDisabled: true, temporaryAddinsAbsentAfterRefresh: true },
    originalPreviewAnonymousStatus: 302, productionFilingStatus: 503,
  },
};
const failure = { code: 'OUTLOOK_STARTUP_RELEASE_EVIDENCE_INVALID' };

test('only both signed pilot outcomes from the exact owner receipt are reusable', async () => {
  const read = async route => {
    assert.equal(route, '/repos/hocheunglai-oss/fcos/deployments/8717815809');
    return deployment;
  };
  await readOutlookStartupPilotEvidence({ read }, manifest);
  for (const alter of [
    result => { result.creator.id = 1; },
    result => { delete result.payload.hostedNativeReview.emailBody; },
    result => { result.payload.hostedNativeReview.pdfAttachment = { ...review, filingDisabled: false }; },
    result => { result.payload.artifactDigest = '0'.repeat(64); },
  ]) {
    const result = structuredClone(deployment);
    alter(result);
    await assert.rejects(readOutlookStartupPilotEvidence({ read: async () => result }, manifest), failure);
  }
});

test('the protected artifact and saved stage must carry their own Outlook evidence', () => {
  assert.doesNotThrow(() => assertOutlookStartupArtifact([], { candidate: { sha: 'another-candidate' } }));
  assert.throws(() => assertOutlookStartupArtifact([], manifest), failure);
  const outlookStartup = { pilotReceipt: 8717815809, pagesVerified: 2,
    filingDisabled: true, identityDisabled: true, originalPreviewProtected: true };
  assert.doesNotThrow(() => assertOutlookStartupSmoke({ outlookStartup }, manifest));
  assert.throws(() => assertOutlookStartupSmoke({ outlookStartup: { ...outlookStartup, identityDisabled: false } }, manifest), failure);
});

test('staging fails closed if either protected Outlook entry becomes anonymous', async () => {
  const origin = 'https://fcos-nomrt9rst-hocheunglai-6535s-projects.vercel.app';
  for (const openPage of [1, 2]) {
    let calls = 0;
    const fetchImpl = async (_url, options) => {
      assert.equal(options.headers, undefined);
      return ++calls === openPage ? new Response('page') : Response.redirect('https://vercel.com/sso-api', 302);
    };
    await assert.rejects(verifyOutlookStartupDelivery({ manifest, origin, fetchImpl, bypass: 'x'.repeat(32) }), failure);
    assert.equal(calls, openPage);
  }
});
