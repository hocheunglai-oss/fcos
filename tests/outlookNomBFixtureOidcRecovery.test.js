import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { collectRapidJournalState } from '../scripts/lib/rapid-release/handover-adapter.mjs';
import { NOM_B_STORE_OIDC_RECOVERY_QUALIFICATION_ID } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';
import { isOriginalNomBStoreContinuation, isOriginalNomBStorePendingChain, originalNomBStore, recoverOriginalNomBStore } from
  '../scripts/lib/rapid-release/outlook-nom-b-oidc-recovery.mjs';

const original = [
  {
    "creator": {
      "id": 41898282
    },
    "id": 8931788420,
    "payload": {
      "data": {
        "cleanupReceipt": 8893634424,
        "controllerSha": "cd6cd7d5598a20ae98b452327921da515522dbc9",
        "reviewDigest": "52d2aedf5cbdd073367e92fb140cd47e924471c73f511579f40d49b8c77c097e",
        "rollbackReceipt": 8893527016,
        "runId": 52530034233
      },
      "event": "outlook_nom_b_protected_fixture.run",
      "kind": "fcos_rapid_release_event",
      "manifestHash": "a2fb90922ad601dc7d4e94f764b35f582247c48a3062f668fb6276fd3c76c6e3",
      "previousHash": null,
      "recordHash": "e139ecc07403be15a1e1568ada1a5cc8a192b4a21c8c353d25d13d3cef6b137a",
      "releaseId": "nom-b-protected-fixture-a2fb90922ad601dc7d4e94f764b35f582247c48a3062f668fb6276fd3c76c6e3",
      "schemaVersion": 1,
      "sequence": 0
    },
    "sha": "cd6cd7d5598a20ae98b452327921da515522dbc9"
  },
  {
    "creator": {
      "id": 41898282
    },
    "id": 8931797925,
    "payload": {
      "data": {
        "action": "claim-store",
        "operationId": "867cca6dddb2ba502c9733ea6f14dcb5f59e44a57173efd7dafb945220075781",
        "planHash": "c3a36be6b2ced03cbcc2b21f721cacc87d0c933cbb631ab7d9176764c1bd1fee"
      },
      "event": "outlook_nom_b_isolated_host.intent",
      "kind": "fcos_rapid_release_event",
      "manifestHash": "a2fb90922ad601dc7d4e94f764b35f582247c48a3062f668fb6276fd3c76c6e3",
      "previousHash": "e139ecc07403be15a1e1568ada1a5cc8a192b4a21c8c353d25d13d3cef6b137a",
      "recordHash": "af15532c69cf31457ac5a5a03778356e5796bc1e953111c893bf4928e7e5edd0",
      "releaseId": "nom-b-protected-fixture-a2fb90922ad601dc7d4e94f764b35f582247c48a3062f668fb6276fd3c76c6e3",
      "schemaVersion": 1,
      "sequence": 1
    },
    "sha": "cd6cd7d5598a20ae98b452327921da515522dbc9"
  }
];

function harness({ applied = true } = {}) {
  const chain = structuredClone(original);
  const events = [];
  let upgrades = 0;
  let providerApplied = false;
  const initialRunId = originalNomBStore.run + 1;
  const journal = { async read() { return chain; }, async append(event, data, options) {
    events.push({ event, data, options });
    const previous = chain.at(-1);
    assert.equal(options.expectedPreviousHash, previous.payload.recordHash);
    const body = { ...previous.payload, previousHash: previous.payload.recordHash, sequence: chain.length, event, data };
    delete body.recordHash;
    const receipt = { ...previous, id: previous.id + 1, payload: { ...body, recordHash: digest(body) } };
    chain.push(receipt);
    return receipt;
  } };
  const runRecovery = previousRunId => recoverOriginalNomBStore({ journal, previousRunId,
    runId: previousRunId === undefined ? initialRunId : initialRunId + 2,
    authorize: async () => {}, wait: async () => {}, readConnection: async () => ({
      id: originalNomBStore.storeId, private: true, project: targets().projectId, team: targets().teamId,
      environments: ['production'], oidc: providerApplied, staticToken: !providerApplied,
    }), submitUpgrade: async () => { upgrades += 1; providerApplied = applied; throw Error('lost acknowledgement'); } });
  return { runRecovery, chain, events, initialRunId, upgrades: () => upgrades, finishOriginal: () => { providerApplied = true; } };
}

test('only the exact original store intent is eligible for this handover', async () => {
  assert.equal(isOriginalNomBStorePendingChain(original), true);
  const foreign = structuredClone(original);
  foreign[1].payload.data.planHash = digest('unrelated store');
  assert.equal(isOriginalNomBStorePendingChain(foreign), false);
  const audit = releaseId => collectRapidJournalState({ pages: async () => original, actorIds: [41898282],
    qualification: { releaseId, manifestHash: digest('qualification') } });
  const scoped = await audit(NOM_B_STORE_OIDC_RECOVERY_QUALIFICATION_ID);
  const ordinary = await audit('ordinary-nom-b-release');
  assert.equal(scoped.unresolvedProduction, 0);
  assert.equal(ordinary.unresolvedProduction, 1);
  assert.equal(scoped.digest, ordinary.digest);
});

test('OIDC readback resolves one original command after lost acknowledgement', async () => {
  const h = harness();
  assert.deepEqual(await h.runRecovery(), { originalStore: originalNomBStore.storeId, oidc: true });
  assert.deepEqual(h.events.map(row => row.event), ['outlook_nom_b_isolated_host_oidc.intent', 'outlook_nom_b_isolated_host_oidc.result']);
  assert.equal(h.events[0].options.expectedPreviousHash, original.at(-1).payload.recordHash);
  await assert.rejects(h.runRecovery(), /NOM_B_OIDC_ORIGINAL_INTENT_CHANGED/u);
  assert.equal(h.upgrades(), 1);
});

test('an unresolved OIDC change retains its intent and refuses resubmission', async () => {
  const h = harness({ applied: false });
  await assert.rejects(h.runRecovery(), /NOM_B_OIDC_UPGRADE_OUTCOME_UNRESOLVED/u);
  assert.deepEqual(h.events.map(row => row.event), ['outlook_nom_b_isolated_host_oidc.intent']);
  await assert.rejects(h.runRecovery(), /NOM_B_OIDC_ORIGINAL_INTENT_CHANGED/u);
  assert.equal(h.upgrades(), 1);
});

test('a separately approved continuation reconciles a delayed OIDC upgrade by native readback alone', async () => {
  const h = harness({ applied: false });
  await assert.rejects(h.runRecovery(), /NOM_B_OIDC_UPGRADE_OUTCOME_UNRESOLVED/u);
  assert.equal(isOriginalNomBStoreContinuation(h.chain, h.initialRunId), true);
  await assert.rejects(h.runRecovery(h.initialRunId + 1), /NOM_B_OIDC_ORIGINAL_INTENT_CHANGED/u);
  await assert.rejects(h.runRecovery(h.initialRunId), /NOM_B_OIDC_UPGRADE_OUTCOME_UNRESOLVED/u);
  assert.equal(h.upgrades(), 1);
  h.finishOriginal();
  assert.deepEqual(await h.runRecovery(h.initialRunId), { originalStore: originalNomBStore.storeId, oidc: true });
  assert.equal(h.events.at(-1).data.runId, h.initialRunId);
  await h.runRecovery(h.initialRunId);
  assert.equal(h.events.length, 2);
  assert.equal(h.upgrades(), 1);
  h.chain[2].payload.data.storeId = 'another-store';
  await assert.rejects(h.runRecovery(h.initialRunId), /NOM_B_OIDC_ORIGINAL_INTENT_CHANGED/u);
});
