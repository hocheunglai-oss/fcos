import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { liveSha } from '../scripts/lib/rapid-release/proforma-date-devee-source.mjs';
import { fixtureCandidate } from '../scripts/lib/rapid-release/proforma-pdf-qat-fixture-source.mjs';
import { correctedProductionPreimage, fixtureInventoryTargetDigest } from '../scripts/lib/rapid-release/proforma-pdf-qat-fixture-inventory.mjs';
import { verifyLifecyclePdfProduction } from '../scripts/lib/rapid-release/proforma-lifecycle-prerequisite.mjs';

const owner = { login: 'hocheunglai-oss', id: 265701760 };
const workflow = '.github/workflows/fcos-proforma-pdf-production.yml';
const review = { kind: 'salesforce-buyer-proforma-pdf-production/v2', baseline: liveSha, candidate: fixtureCandidate,
  revision: '1'.repeat(40), packageSha256: '0304f46b8e37891194534b9a9c338e8a67596524c1973d659bf81cb28db876c2',
  beforeDigest: correctedProductionPreimage,
  afterDigest: fixtureInventoryTargetDigest('production', 'after') };
const fingerprint = digest(review);
const runId = 48607899084;
const receiptId = 8449281490;
const data = { runId, revision: review.revision, review, fingerprint, state: 'production_metadata_verified',
  inventoryDigest: review.afterDigest, packageSha256: review.packageSha256, handoverId: 8, ownerDigest: '9'.repeat(64),
  validationJob: '0AfHF000007ODPu0AO', deploymentJob: '0AfHF000007OCoq0AG' };

function evidence() {
  const records = [];
  const append = (event, fields) => {
    const payload = { schemaVersion: 1, kind: 'fcos_rapid_release_event', manifestHash: fingerprint,
      releaseId: 'salesforce-buyer-proforma-pdf-production', event, sequence: records.length,
      previousHash: records.at(-1)?.payload.recordHash || null, data: fields };
    const row = { id: event === 'release.complete' ? receiptId : records.length + 20, creator: { id: 41898282 }, sha: liveSha, environment: 'fcos-release-journal-v1',
      payload: { ...payload, recordHash: digest(payload) } };
    records.push(row);
    return row;
  };
  append('release.prepared', { runId, review, fingerprint });
  append('salesforce.checkpoint', { stage: 'production', operation: 'validation', fingerprint, outcome: 'resolved',
    job: { id: data.validationJob, packageSha256: data.packageSha256 } });
  append('salesforce.checkpoint', { stage: 'production', operation: 'deployment', fingerprint, outcome: 'resolved',
    job: { id: data.deploymentJob, validationId: data.validationJob } });
  const receipt = append('release.complete', data);
  return { runId, receiptId: receipt.id, receipt, records,
    run: { id: runId, repository: { id: 1278654816 }, head_branch: 'main', head_sha: review.revision, run_attempt: 1,
      event: 'workflow_dispatch', status: 'completed', conclusion: 'success', path: workflow, actor: owner, triggering_actor: owner,
      display_title: 'FCOS buyer proforma PDF Production ' + fingerprint },
    jobs: { total_count: 2, jobs: ['preflight', 'production'].map((name, i) => ({
      name, id: i + 50, run_id: runId, run_attempt: 1, status: 'completed', conclusion: 'success',
    })) },
    installedWorkflow: { type: 'file', path: workflow, sha: '4'.repeat(40) },
    qualifiedWorkflow: { type: 'file', path: workflow, sha: '4'.repeat(40) },
    installedCommit: { sha: review.revision, tree: { sha: '5'.repeat(40) } },
    qualifiedCommit: { sha: '1483a1b6b50b78c7de22000013690d92b235f6c2', tree: { sha: '5'.repeat(40) } },
    reviews: [{ state: 'approved', user: owner,
      comment: 'Approve FCOS buyer proforma PDF Production scope ' + fingerprint,
      environments: [{ id: 23178773471, name: 'fcos-production-release' }] }] };
}

test('accepts only the completed PDF Production scope with the linked validation and deployment', () => {
  const proof = verifyLifecyclePdfProduction(evidence());
  assert.equal(proof.candidate, fixtureCandidate);
  assert.equal(proof.deploymentJob, data.deploymentJob);
});

test('refuses failed, unapproved, mismatched-tree, and incomplete journal evidence', () => {
  const unrelated = evidence();
  unrelated.receiptId -= 1;
  assert.throws(() => verifyLifecyclePdfProduction(unrelated), /PROFORMA_LIFECYCLE_PDF_EVIDENCE_REQUIRED/);
  const previousController = evidence();
  previousController.qualifiedCommit.sha = '5ce71fb57d83726beb5d59626888ee1e277c9d0d';
  assert.throws(() => verifyLifecyclePdfProduction(previousController), /PROFORMA_LIFECYCLE_PDF_WORKFLOW_SOURCE_CHANGED/);
  const failed = evidence();
  failed.run.conclusion = 'failure';
  assert.throws(() => verifyLifecyclePdfProduction(failed), /PROFORMA_LIFECYCLE_PDF_RUN_REQUIRED/);
  const missing = evidence();
  missing.reviews = [];
  assert.throws(() => verifyLifecyclePdfProduction(missing), /PROFORMA_LIFECYCLE_PDF_PRODUCTION_APPROVAL_REQUIRED/);
  const tree = evidence();
  tree.installedCommit.tree.sha = '6'.repeat(40);
  assert.throws(() => verifyLifecyclePdfProduction(tree), /PROFORMA_LIFECYCLE_PDF_WORKFLOW_SOURCE_CHANGED/);
  const journal = evidence();
  journal.records.pop();
  assert.throws(() => verifyLifecyclePdfProduction(journal), /PROFORMA_LIFECYCLE_PDF_JOURNAL_CHANGED/);
});

test('the redesign workflow keeps the PDF receipt dependency and provides only DEVEE Salesforce credentials', () => {
  const workflowSource = readFileSync(new URL('../.github/workflows/fcos-proforma-lifecycle-devee.yml', import.meta.url), 'utf8');
  const [preflight, apply] = workflowSource.split('\n  devee:\n');
  assert.match(preflight, /FCOS_PROFORMA_PDF_PRODUCTION_RECEIPT/);
  assert.doesNotMatch(preflight, /secrets\./u);
  assert.match(apply, /FCOS_RAPID_SALESFORCE_DEVEE_PRIVATE_KEY/);
  assert.doesNotMatch(apply, /FCOS_RAPID_SALESFORCE_(?:QAT|PRODUCTION|MIRROR)_/u);
});
