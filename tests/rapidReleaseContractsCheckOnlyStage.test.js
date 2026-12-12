import { readFileSync } from 'node:fs';
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { fcosSalesforceEnvironment, FCOS_CONNECTION_POLICY } from '../config/fcosConnections.js';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { contracts, held, repositoryId, stagePins, stageReceipt, stageTitle,
  verifyProtectedStageRun, verifyStageEvidence, workflow } from '../scripts/lib/rapid-release/contracts-check-only-stage.mjs';

const now = Date.parse('2026-12-11T18:00:00.000Z');
const stamp = new Date(now).toISOString();
const owner = { id: FCOS_CONNECTION_POLICY.providers.find(provider => provider.id === 'salesforce').publication.requiredAccountId,
  login: targets().account };
const sha = 'a'.repeat(40);

function evidence() {
  return {
    kind: contracts.kind, candidateSha: contracts.candidateSha, packageTreeSha256: contracts.packageTreeSha256,
    zipSha256: contracts.zipSha256, submissionEvidenceDigest: contracts.submissionEvidenceDigest, observedAt: stamp,
    holdReceiptId: held.receiptId, holdRecordHash: held.recordHash, mirror: { ...held.mirror },
    stages: Object.fromEntries(Object.entries(stagePins).map(([stage, pin]) => [stage, {
      orgId: fcosSalesforceEnvironment(stage).orgId, jobId: pin.jobId, reportSha256: 'c'.repeat(64), inventoryDigest: pin.inventoryDigest,
    }])),
  };
}

function nativeStage() {
  const evidenceDigest = digest(evidence());
  return { evidenceDigest, env: { GITHUB_ACTIONS: 'true', RUNNER_ENVIRONMENT: 'github-hosted', GITHUB_SHA: sha,
    GITHUB_REPOSITORY: targets().repository, GITHUB_REPOSITORY_ID: String(repositoryId), GITHUB_REF: 'refs/heads/main',
    GITHUB_REF_PROTECTED: 'true', GITHUB_RUN_ATTEMPT: '1', GITHUB_WORKFLOW_SHA: sha,
    GITHUB_WORKFLOW_REF: targets().repository + '/' + workflow + '@refs/heads/main', GITHUB_RUN_ID: '101',
    FCOS_RAPID_RELEASE_ENABLED: 'true', FCOS_RAPID_RELEASE_HANDOVER_ID: String(contracts.handoverId) },
  branch: { protected: true, commit: { sha } },
  run: { id: 101, repository: { id: repositoryId }, head_sha: sha, head_branch: 'main', run_attempt: 1,
    event: 'workflow_dispatch', status: 'in_progress', path: workflow, display_title: stageTitle(evidenceDigest),
    actor: owner, triggering_actor: owner } };
}

describe('Contracts check-only staging', () => {
  it('binds both original validations and issues an evidence-only receipt', () => {
    const proof = evidence();
    const evidenceDigest = digest(proof);
    const context = nativeStage();
    assert.equal(verifyProtectedStageRun(context), undefined);
    assert.deepEqual(verifyStageEvidence(proof, evidenceDigest, now), proof);
    const receipt = stageReceipt({ evidence: proof, evidenceDigest, run: context.run, now: stamp });
    assert.equal(receipt.kind, 'fcos-contracts-check-only-stage/v1');
    assert.equal(receipt.state, 'staged_waiting_on_deprecated_invoices_hold');
    assert.equal(receipt.checkOnly, true);
    assert.deepEqual(receipt.stages, proof.stages);
    assert.equal(receipt.holdReceiptId, 8476272332);
    assert.equal(Object.hasOwn(receipt, 'sandboxReceiptId'), false);
    assert.equal(Object.hasOwn(receipt, 'deploymentJob'), false);
  });

  for (const [name, mutate] of [
    ['attempt', context => { context.run.run_attempt = 2; }],
    ['other actor', context => { context.run.triggering_actor = { id: 5, login: 'unrelated' }; }],
    ['branch movement', context => { context.branch.commit.sha = 'b'.repeat(40); }],
    ['controller movement', context => { context.env.FCOS_RAPID_RELEASE_HANDOVER_ID = '1'; }],
    ['an unbound input', context => { context.run.display_title = stageTitle('e'.repeat(64)); }],
  ]) {
    it('rejects a changed ' + name, () => {
      const context = nativeStage();
      mutate(context);
      assert.throws(() => verifyProtectedStageRun(context), /CONTRACTS_CHECK_ONLY_PROTECTED_RUN_REQUIRED/);
    });
  }

  for (const [name, mutate] of [
    ['candidate SHA', proof => { proof.candidateSha = 'a'.repeat(40); }],
    ['package hash', proof => { proof.packageTreeSha256 = 'a'.repeat(64); }],
    ['submission evidence', proof => { proof.submissionEvidenceDigest = 'a'.repeat(64); }],
    ['mirror head', proof => { proof.mirror.commit = 'a'.repeat(40); }],
    ['tester hold receipt', proof => { proof.holdReceiptId++; }],
    ['QAT postimage', proof => { proof.stages.qat.inventoryDigest = 'a'.repeat(64); }],
    ['DEVEE job ID', proof => { proof.stages.devee.jobId = stagePins.qat.jobId; }],
    ['org identity', proof => { proof.stages.devee.orgId = proof.stages.qat.orgId; }],
    ['extra write scope', proof => { proof.stages.qat.deploymentJob = stagePins.qat.heldJobId; }],
  ]) {
    it('rejects a changed ' + name + ' even when the caller recomputes its digest', () => {
      const proof = evidence();
      mutate(proof);
      assert.throws(() => verifyStageEvidence(proof, digest(proof), now), /CONTRACTS_CHECK_ONLY_/);
    });
  }

  it('rejects stale or future observations and a digest mismatch', () => {
    const proof = evidence();
    assert.throws(() => verifyStageEvidence(proof, digest(proof), now + 16 * 60_000), /EVIDENCE_STALE/);
    assert.throws(() => verifyStageEvidence(proof, digest(proof), now - 1), /EVIDENCE_STALE/);
    assert.throws(() => verifyStageEvidence(proof, 'd'.repeat(64), now), /EVIDENCE_CHANGED/);
  });

  it('uses one read-only workflow job without an environment or provider credentials', () => {
    const yaml = readFileSync(workflow, 'utf8');
    assert.ok(yaml.includes('contents: read\n  actions: read\n  deployments: read'));
    assert.ok(yaml.includes('group: fcos-production-release'));
    assert.ok(yaml.includes('queue: max'));
    assert.doesNotMatch(yaml, /\b(?:environment|secrets|id-token):|:\s*write\b|\b(?:deploy|quick-deploy|publish)\b/u);
    assert.ok(yaml.includes('node scripts/stage-contracts-check-only.mjs record'));
    assert.ok(!yaml.includes('read-contracts-check-only-salesforce'));
  });
});
