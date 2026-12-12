import { test } from 'node:test';
import assert from 'node:assert/strict';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { publishSalesforceMetadataMirror } from '../scripts/lib/rapid-release/salesforce-metadata-release-mirror.mjs';

const parent = 'a'.repeat(40), next = 'b'.repeat(40), fingerprint = 'c'.repeat(64);
const locator = { pullRequest: 9, branch: 'codex/mirror', parent };
function fixture({ pending = false, failAck = false } = {}) {
  let row = pending ? { stage: 'shared_mirror', operation: 'publication', outcome: 'pending',
    mirrorIntent: { ...locator, changedPathsDigest: digest(['src/a']) } } : undefined;
  let head = pending ? next : parent, writes = 0; const checks = [];
  const journal = { async readSalesforceCheckpoints() { return row ? [row] : []; }, async checkpoint({ record }) {
    row = record.status === 'submitting' ? { stage: 'shared_mirror', operation: 'publication', outcome: 'pending', mirrorIntent: record.mirrorIntent }
      : { stage: 'shared_mirror', operation: 'publication', outcome: 'resolved', mirror: { pullRequest: 9, commit: record.result.commit } };
  } };
  const transport = {
    async readTarget() { return { pullRequest: 9, branch: 'codex/mirror', head, state: 'OPEN', isDraft: true }; },
    async readSuccessor(input) { assert.deepEqual(input, { pullRequest: 9, parent, files: ['src/a'] }); return { pullRequest: 9, commit: head }; },
    async execute({ mode, expectedHead, metadataRoot, proofResolver }) {
      checks.push({ mode, metadataRoot, proofResolver });
      assert.equal(expectedHead.commit, head);
      if (mode === 'publish') { writes++; head = next; if (failAck) throw Error('acknowledgement lost'); }
      return { commit: head, pullRequest: { number: 9, headRefOid: head, headRefName: 'codex/mirror', state: 'OPEN', isDraft: true } };
    },
  };
  const args = { journal, fingerprint, locator, changedPaths: ['src/a'], metadataRoot: '/verified', proofResolver() {}, baselineMetadataRoot: '/baseline', baselineProofResolver() {},
    async assertOwner() { return 'd'.repeat(64); }, async assertPublicationCurrent() {}, transport };
  return { args, checks, get writes() { return writes; }, get row() { return row; }, setHead(value) { head = value; } };
}
test('one publication, verified and safely re-read', async () => {
  const f = fixture(); assert.equal((await publishSalesforceMetadataMirror(f.args)).commit, next);
  assert.deepEqual(f.checks.map(item => [item.mode, item.metadataRoot]), [['check', '/baseline'], ['publish', '/verified'], ['check', '/verified']]);
  assert.equal(f.checks[0].proofResolver, f.args.baselineProofResolver);
  assert.equal(f.checks[1].proofResolver, f.args.proofResolver);
  await publishSalesforceMetadataMirror(f.args); assert.equal(f.writes, 1);
});
test('lost acknowledgement resolves original successor without a second write', async () => {
  const f = fixture({ failAck: true }); await publishSalesforceMetadataMirror(f.args); assert.equal(f.writes, 1);
});
test('pending intent only reads original successor', async () => {
  const f = fixture({ pending: true }); await publishSalesforceMetadataMirror(f.args); assert.equal(f.writes, 0);
});
test('changed locator, missing successor and changed branch fail closed', async () => {
  const f = fixture({ pending: true });
  await assert.rejects(publishSalesforceMetadataMirror({ ...f.args, locator: { ...locator, parent: 'e'.repeat(40) } }), /MIRROR_INTENT_CHANGED/);
  f.setHead(parent); await assert.rejects(publishSalesforceMetadataMirror(f.args), /MIRROR_SUCCESSOR_CHANGED/);
  const g = fixture(); g.args.transport.readTarget = async () => ({ pullRequest: 9, branch: 'wrong', head: parent, state: 'OPEN', isDraft: true });
  await assert.rejects(publishSalesforceMetadataMirror(g.args), /MIRROR_TARGET_CHANGED/); assert.equal(g.writes, 0);
});
test('extra changed paths cannot resolve an earlier intent', async () => {
  const f = fixture({ pending: true });
  await assert.rejects(publishSalesforceMetadataMirror({ ...f.args, changedPaths: ['src/a', 'src/b'] }), /MIRROR_INTENT_CHANGED/);
});
