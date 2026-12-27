// Immutable original check-only and Quick Deploy journal evidence. Only hashed release payloads and IDs.
const records = [
  {
    "id": 8883788329,
    "payload": {
      "data": {
        "candidateSha": "11aed65660f7fdc6fd321c0066861b92df028efc",
        "controllerSha": "f2c07b3440cbad91966700ee99eed38e2b7ffdf0",
        "dispatcherSha": "d17639cafb23b0af73193d53bf4a031c4fd947a9",
        "environment": "fcos-salesforce-sandbox-release",
        "fingerprint": "a31734385aff6cd4b4ce9ddac581d2f8d59cfb44b5ca66199f7ee912d3de5e05",
        "mirrorBranch": "codex/salesforce-metadata-sync-20260929-071213812",
        "ownerDigest": "1c666284185305b011c92fdc6b623ad56c9558a2f73c25283dd2b63371a2b5ec",
        "runId": 52132287754
      },
      "event": "release.prepared",
      "kind": "fcos_rapid_release_event",
      "manifestHash": "9bdf7ee11e282c6a6dfc4be2129abd61485686dc00ffc84497a6c76f3661e02d",
      "previousHash": null,
      "recordHash": "64a66969e5c6beb5435834d0248b878f97561ff042550657b84239e3a4904d8c",
      "releaseId": "nom-b-pilot-scoped-bridge-20261227",
      "schemaVersion": 1,
      "sequence": 0
    }
  },
  {
    "id": 8883795894,
    "payload": {
      "data": {
        "evidenceDigest": "7d987ea38e76c34a447e90df9edc769e6d57ba3bf3d68b15fb859276040ce3b5",
        "fingerprint": "a31734385aff6cd4b4ce9ddac581d2f8d59cfb44b5ca66199f7ee912d3de5e05",
        "job": {
          "id": null,
          "packageSha256": "4c3ac132eee410d896bbc39ec86139ddc4378869972a4d57b8190cd9c8f38f20",
          "submittedAt": "2026-12-27T15:49:01.726Z",
          "validationId": null
        },
        "operation": "validation",
        "outcome": "pending",
        "stage": "devee"
      },
      "event": "salesforce.checkpoint",
      "kind": "fcos_rapid_release_event",
      "manifestHash": "9bdf7ee11e282c6a6dfc4be2129abd61485686dc00ffc84497a6c76f3661e02d",
      "previousHash": "64a66969e5c6beb5435834d0248b878f97561ff042550657b84239e3a4904d8c",
      "recordHash": "53946d2386ec3fdd57c576b2f6c4c1b24b84efe30076a662ac719b1a27401876",
      "releaseId": "nom-b-pilot-scoped-bridge-20261227",
      "schemaVersion": 1,
      "sequence": 1
    }
  },
  {
    "id": 8883796645,
    "payload": {
      "data": {
        "evidenceDigest": "753a6399891296534ae949bf7941232e6da9700372b112b71de8498fe23c27f9",
        "fingerprint": "a31734385aff6cd4b4ce9ddac581d2f8d59cfb44b5ca66199f7ee912d3de5e05",
        "job": {
          "id": "0AfHF000007SmTt0AK",
          "packageSha256": "4c3ac132eee410d896bbc39ec86139ddc4378869972a4d57b8190cd9c8f38f20",
          "submittedAt": "2026-12-27T15:49:01.726Z",
          "validationId": null
        },
        "operation": "validation",
        "outcome": "pending",
        "stage": "devee"
      },
      "event": "salesforce.checkpoint",
      "kind": "fcos_rapid_release_event",
      "manifestHash": "9bdf7ee11e282c6a6dfc4be2129abd61485686dc00ffc84497a6c76f3661e02d",
      "previousHash": "53946d2386ec3fdd57c576b2f6c4c1b24b84efe30076a662ac719b1a27401876",
      "recordHash": "ed4d04de5b74b6adfff649f75d1bdbb490c71a536c3e644a5990dbc8a6f3861f",
      "releaseId": "nom-b-pilot-scoped-bridge-20261227",
      "schemaVersion": 1,
      "sequence": 2
    }
  },
  {
    "id": 8883805052,
    "payload": {
      "data": {
        "evidenceDigest": "88c38b2c0d624f18ff65a0d1ca5454bdc62776708475adcee4da90c375ea68ac",
        "fingerprint": "a31734385aff6cd4b4ce9ddac581d2f8d59cfb44b5ca66199f7ee912d3de5e05",
        "job": {
          "id": "0AfHF000007SmTt0AK",
          "packageSha256": "4c3ac132eee410d896bbc39ec86139ddc4378869972a4d57b8190cd9c8f38f20",
          "submittedAt": "2026-12-27T15:49:01.726Z",
          "validationId": null
        },
        "operation": "validation",
        "outcome": "resolved",
        "stage": "devee"
      },
      "event": "salesforce.checkpoint",
      "kind": "fcos_rapid_release_event",
      "manifestHash": "9bdf7ee11e282c6a6dfc4be2129abd61485686dc00ffc84497a6c76f3661e02d",
      "previousHash": "ed4d04de5b74b6adfff649f75d1bdbb490c71a536c3e644a5990dbc8a6f3861f",
      "recordHash": "512301df2a7e20e1d169d7ff98d716cc8a6b0215cd72ec764565b607065fc8c6",
      "releaseId": "nom-b-pilot-scoped-bridge-20261227",
      "schemaVersion": 1,
      "sequence": 3
    }
  },
  {
    "id": 8883812375,
    "payload": {
      "data": {
        "evidenceDigest": "de5bf03a00802d9638cf68d1acd49d89a81f1ed24da74d84d1f64de1b8adc045",
        "fingerprint": "a31734385aff6cd4b4ce9ddac581d2f8d59cfb44b5ca66199f7ee912d3de5e05",
        "job": {
          "id": null,
          "submittedAt": "2026-12-27T15:50:09.723Z",
          "validationId": "0AfHF000007SmTt0AK"
        },
        "operation": "deployment",
        "outcome": "pending",
        "stage": "devee"
      },
      "event": "salesforce.checkpoint",
      "kind": "fcos_rapid_release_event",
      "manifestHash": "9bdf7ee11e282c6a6dfc4be2129abd61485686dc00ffc84497a6c76f3661e02d",
      "previousHash": "512301df2a7e20e1d169d7ff98d716cc8a6b0215cd72ec764565b607065fc8c6",
      "recordHash": "12d9e5b34310abf3edcc1eb3af0e9a896bc4fd8e1dda1d7c097db0d6a72f8b14",
      "releaseId": "nom-b-pilot-scoped-bridge-20261227",
      "schemaVersion": 1,
      "sequence": 4
    }
  },
  {
    "id": 8883812930,
    "payload": {
      "data": {
        "evidenceDigest": "ad92f4f5db2a116fde7f52bb730633328dde60d737d84dc72c48dfbbd10c0df0",
        "fingerprint": "a31734385aff6cd4b4ce9ddac581d2f8d59cfb44b5ca66199f7ee912d3de5e05",
        "job": {
          "id": "0AfHF000007SmVV0A0",
          "submittedAt": "2026-12-27T15:50:09.723Z",
          "validationId": "0AfHF000007SmTt0AK"
        },
        "operation": "deployment",
        "outcome": "pending",
        "stage": "devee"
      },
      "event": "salesforce.checkpoint",
      "kind": "fcos_rapid_release_event",
      "manifestHash": "9bdf7ee11e282c6a6dfc4be2129abd61485686dc00ffc84497a6c76f3661e02d",
      "previousHash": "12d9e5b34310abf3edcc1eb3af0e9a896bc4fd8e1dda1d7c097db0d6a72f8b14",
      "recordHash": "69074ee3b79132643f6b647504d137a915db21405c5ab25d42749f11e7f258b0",
      "releaseId": "nom-b-pilot-scoped-bridge-20261227",
      "schemaVersion": 1,
      "sequence": 5
    }
  }
];

export const originalNomBBridgeChain = () => structuredClone(records);
