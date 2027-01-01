import { nomBForwardCandidateSha, nomBForwardReleaseId } from '../scripts/lib/rapid-release/outlook-nom-b-forward-stage-pin.mjs';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { assertDisputeRecipientDeployment, disputeRecipientDeploymentArgs, parseBoundDisputeRecipients }
  from '../scripts/lib/rapid-release/dispute-recipient-binding.mjs';
import { DISPUTE_ROUTING_RELEASE_ID } from '../scripts/lib/rapid-release/dispute-handoff-release-scope.mjs';

const settings = {
  FCOS_DISPUTE_FINANCE_TO: 'synthetic-finance-a@cosulich.com.hk,synthetic-finance-b@cosulich.com.hk',
  FCOS_DISPUTE_TRADING_CC: 'synthetic-trading@cosulich.com.hk',
};
const manifest = { releaseId: DISPUTE_ROUTING_RELEASE_ID, candidate: { sha: 'a'.repeat(40) } };
const ready = {
  readyState: 'READY',
  meta: {
    githubCommitSha: manifest.candidate.sha,
    fcosRapidDisputeRecipientDigest: 'e043e905fda7e5231232e92b72bea9162cafbdd6ca727eb7a83edfc9e879a705',
  },
  env: Object.keys(settings),
};
test('private recipient input is restricted to the reviewed exact envelope', () => {
  assert.deepEqual(parseBoundDisputeRecipients(JSON.stringify(settings), digest(settings)), settings);
  for (const modified of [
    { ...settings, extra: 'unreviewed' },
    { ...settings, FCOS_DISPUTE_FINANCE_TO: 'single@cosulich.com.hk' },
    { ...settings, FCOS_DISPUTE_TRADING_CC: 'external@example.org' },
    { ...settings, FCOS_DISPUTE_TRADING_CC: 'synthetic-finance-a@cosulich.com.hk' },
  ]) assert.throws(() => parseBoundDisputeRecipients(JSON.stringify(modified), digest(settings)), /DISPUTE_RECIPIENT_CONFIGURATION_UNVERIFIED/);
  assert.throws(() => disputeRecipientDeploymentArgs(manifest, {}), /DISPUTE_RECIPIENT_CONFIGURATION_UNVERIFIED/);
  assert.throws(() => disputeRecipientDeploymentArgs(manifest, { FCOS_RAPID_DISPUTE_RECIPIENTS_JSON: JSON.stringify(settings) }),
    /DISPUTE_RECIPIENT_CONFIGURATION_UNVERIFIED/);
  assert.deepEqual(disputeRecipientDeploymentArgs({ releaseId: 'other' }, {}), []);
});
test('READY candidate must retain both deployment-only keys and the reviewed digest', () => {
  assert.doesNotThrow(() => assertDisputeRecipientDeployment(manifest, ready));
  assert.throws(() => assertDisputeRecipientDeployment(manifest, { ...ready, env: [ready.env[0]] }), /DISPUTE_RECIPIENT_DEPLOYMENT_MISMATCH/);
  assert.throws(() => assertDisputeRecipientDeployment(manifest, { ...ready, meta: { githubCommitSha: manifest.candidate.sha } }),
    /DISPUTE_RECIPIENT_DEPLOYMENT_MISMATCH/);
  assert.doesNotThrow(() => assertDisputeRecipientDeployment(manifest, { ...ready, env: [], meta: { githubCommitSha: 'b'.repeat(40) } }));
});
test('workflow exposes the private recipient slot only to this protected stage job', () => {
  const yaml = readFileSync(new URL('../.github/workflows/fcos-rapid-release.yml', import.meta.url), 'utf8');
  const stage = yaml.split('\n  stage-and-smoke:\n')[1].split('\n  go-live:\n')[0];
  assert.ok(stage.includes('environment: fcos-hosted-preview'));
  assert.ok(stage.includes("releaseId == '" + DISPUTE_ROUTING_RELEASE_ID + "'"));
  assert.ok(stage.includes("releaseId == '" + nomBForwardReleaseId + "' && inputs.candidate_sha == '" + nomBForwardCandidateSha + "'"));
  const goLive = yaml.split('\n  go-live:\n')[1];
  assert.ok(goLive.includes("inputs.candidate_sha != '" + nomBForwardCandidateSha + "'"));
  assert.equal(yaml.match(/secrets\.FCOS_RAPID_DISPUTE_RECIPIENTS_JSON/g)?.length, 1);
});

test('the forward stage requires the same dispute envelope and fails on an altered scope', () => {
  const forward = { releaseId: nomBForwardReleaseId, candidate: { sha: nomBForwardCandidateSha } };
  const deployed = { ...ready, meta: { ...ready.meta, githubCommitSha: nomBForwardCandidateSha } };
  assert.doesNotThrow(() => assertDisputeRecipientDeployment(forward, deployed));
  assert.throws(() => assertDisputeRecipientDeployment(forward, { ...deployed, env: [] }), /DEPLOYMENT_MISMATCH/);
  assert.throws(() => disputeRecipientDeploymentArgs(forward, {}), /CONFIGURATION_UNVERIFIED/);
  assert.throws(() => disputeRecipientDeploymentArgs({ ...forward, releaseId: 'changed' }, {}), /CONFIGURATION_UNVERIFIED/);
});
