import { isDeepStrictEqual } from 'node:util';
import { digest, requireCondition as check, targets } from './contract.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

export const nomBBridgeRecovery = Object.freeze({
  releaseId: 'nom-b-pilot-scoped-bridge-20261227',
  candidateSha: '11aed65660f7fdc6fd321c0066861b92df028efc',
  controllerSha: 'f2c07b3440cbad91966700ee99eed38e2b7ffdf0',
  reviewedFingerprint: 'a31734385aff6cd4b4ce9ddac581d2f8d59cfb44b5ca66199f7ee912d3de5e05',
  manifestHash: '9bdf7ee11e282c6a6dfc4be2129abd61485686dc00ffc84497a6c76f3661e02d',
  dispatcherSha: 'd17639cafb23b0af73193d53bf4a031c4fd947a9',
  packageSha256: '4c3ac132eee410d896bbc39ec86139ddc4378869972a4d57b8190cd9c8f38f20',
  runId: 52132287754,
  validationJob: '0AfHF000007SmTt0AK',
  deploymentJob: '0AfHF000007SmVV0A0',
  pendingId: 8883812930,
  pendingHash: '69074ee3b79132643f6b647504d137a915db21405c5ab25d42749f11e7f258b0',
});

const originalPrefix = [
  [8883788329, '64a66969e5c6beb5435834d0248b878f97561ff042550657b84239e3a4904d8c'],
  [8883795894, '53946d2386ec3fdd57c576b2f6c4c1b24b84efe30076a662ac719b1a27401876'],
  [8883796645, 'ed4d04de5b74b6adfff649f75d1bdbb490c71a536c3e644a5990dbc8a6f3861f'],
  [8883805052, '512301df2a7e20e1d169d7ff98d716cc8a6b0215cd72ec764565b607065fc8c6'],
  [8883812375, '12d9e5b34310abf3edcc1eb3af0e9a896bc4fd8e1dda1d7c097db0d6a72f8b14'],
  [8883812930, '69074ee3b79132643f6b647504d137a915db21405c5ab25d42749f11e7f258b0'],
];

// DEVEE retrieve witnessed only the terminal LF omission on these two class
// bodies. The 1,587-file resulting inventory matched the native readback.
const bodyPins = [
  ['classes/FCOSNominationFilingRest.cls',
    { sha256: '58504812801575269270547a86e0cc4c690b1262aff3d7de04476be32f0339e7', size: 37258 },
    { sha256: '279d6d8f2b62b70db718e4362e6d1c478bfb50d42634625168087f3885990ad6', size: 37257 }],
  ['classes/FCOSNominationFilingRestTest.cls',
    { sha256: 'aa5c35f2d872c50ad94effa5b5003a7f5013449735d29f069dbc58b4f2fcf8a1', size: 48002 },
    { sha256: '2183f2c97a8e41eee55961597f3518bf0a00d7c867c2d358af4377f7fd815605', size: 48001 }],
];
const installedDevee = '365d94adeecd16b570275dbd62be42c13ce170743e54f5d51ae6caef21bf1d38';
const repositoryRoute = () => '/repos/' + targets().repository;
const owner = user => user?.id === 265701760 && user.login === targets().account;

export function isNomBBridgeOriginal(scope) {
  const keys = ['releaseId', 'candidateSha', 'controllerSha', 'manifestHash', 'reviewedFingerprint'];
  return keys.every(key => scope?.[key] === nomBBridgeRecovery[key]);
}

export function assertNomBBridgeJournal(chain, scope) {
  const anchor = nomBBridgeRecovery;
  const prefix = chain.slice(0, originalPrefix.length);
  const first = prefix[0]?.payload;
  const pending = prefix.at(-1)?.payload;
  const validation = prefix[3]?.payload.data;
  check(isNomBBridgeOriginal(scope) && scope.convertedPackageSha256 === anchor.packageSha256
    && prefix.length === originalPrefix.length && prefix.every((row, index) => {
      const { recordHash, ...body } = row.payload;
      return row.id === originalPrefix[index][0] && recordHash === originalPrefix[index][1]
        && digest(body) === recordHash;
    })
    && first?.event === 'release.prepared' && first.data.runId === anchor.runId
    && first.data.dispatcherSha === anchor.dispatcherSha && pending.recordHash === anchor.pendingHash
    && prefix.slice(1).every(({ payload }) => payload.event === 'salesforce.checkpoint'
      && payload.data.fingerprint === anchor.reviewedFingerprint && payload.data.stage === 'devee')
    && validation.operation === 'validation' && validation.outcome === 'resolved'
    && validation.job?.id === anchor.validationJob && validation.job.packageSha256 === anchor.packageSha256
    && pending.data.operation === 'deployment' && pending.data.outcome === 'pending'
    && pending.data.job?.id === anchor.deploymentJob && pending.data.job.validationId === anchor.validationJob,
  'SALESFORCE_NOM_B_BRIDGE_ORIGINAL_JOURNAL_CHANGED');
  const suffix = chain.slice(originalPrefix.length);
  if (suffix.length) {
    const { event, data } = suffix[0].payload;
    check(event === 'salesforce.checkpoint' && data.stage === 'devee' && data.operation === 'deployment'
      && data.fingerprint === anchor.reviewedFingerprint && data.outcome === 'resolved' && data.job?.id === anchor.deploymentJob
      && data.job.validationId === anchor.validationJob && data.job.submittedAt === pending.data.job.submittedAt
      && suffix.slice(1).every(row => row.payload.data.stage !== 'devee'),
    'SALESFORCE_NOM_B_BRIDGE_RECOVERY_JOURNAL_CHANGED');
  }
}

export function isOriginalNomBBridgePendingChain(chain) {
  if (!Array.isArray(chain) || chain.length !== originalPrefix.length) return false;
  try {
    assertNomBBridgeJournal(chain, { ...nomBBridgeRecovery, convertedPackageSha256: nomBBridgeRecovery.packageSha256 });
    return chain.every(({ payload }) => payload.releaseId === nomBBridgeRecovery.releaseId
      && payload.manifestHash === nomBBridgeRecovery.manifestHash);
  } catch {
    return false;
  }
}

export function assertNomBBridgeNativeOriginal({ run, jobs, reviews, pending, workflow, title }) {
  const anchor = nomBBridgeRecovery;
  check(run.id === anchor.runId && run.repository?.id === 1278654816 && run.head_sha === anchor.dispatcherSha
    && run.head_branch === 'main' && run.event === 'workflow_dispatch' && run.run_attempt === 1
    && run.status === 'completed' && run.conclusion === 'failure' && run.display_title === title
    && nativeWorkflowPath(run) === workflow && owner(run.actor) && owner(run.triggering_actor)
    && reviews.length === 0 && pending.length === 0
    && jobs.some(job => job.name === 'sandbox' && job.run_id === run.id && job.run_attempt === 1
      && job.status === 'completed' && job.conclusion === 'failure'),
  'SALESFORCE_NOM_B_BRIDGE_ORIGINAL_RUN_CHANGED');
}

export async function verifyNomBBridgeOriginal({ github, scope, chain, workflow, runId }) {
  const anchor = nomBBridgeRecovery;
  assertNomBBridgeJournal(chain, scope);
  const repo = repositoryRoute();
  const route = repo + '/actions/runs/' + anchor.runId;
  const title = 'FCOS Salesforce metadata sandbox ' + anchor.manifestHash;
  const [run, jobs, reviews, pending, attempts] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'),
    github.read(route + '/approvals'), github.read(route + '/pending_deployments'),
    github.read(repo + '/actions/workflows/fcos-salesforce-metadata-release.yml/runs?branch=main&event=workflow_dispatch&created=%3E%3D2026-12-27T00%3A00%3A00Z&per_page=100'),
  ]);
  assertNomBBridgeNativeOriginal({ run, jobs: jobs.jobs, reviews, pending, workflow, title });
  check(Array.isArray(attempts.workflow_runs) && attempts.total_count === attempts.workflow_runs.length,
    'SALESFORCE_NOM_B_BRIDGE_RECOVERY_HISTORY_INCOMPLETE');
  const expectedContinuation = scope.phase === 'sandbox' ? runId
    : chain.find(row => row.id === scope.sandboxReceiptId && row.payload.event === 'release.waiting')?.payload.data.runId;
  const sameTitle = attempts.workflow_runs.filter(row => row.display_title === title);
  check(Number.isSafeInteger(expectedContinuation) && expectedContinuation > anchor.runId
    && sameTitle.length === 2 && sameTitle.some(row => row.id === anchor.runId)
    && sameTitle.some(row => row.id === expectedContinuation && row.run_attempt === 1
      && owner(row.actor) && owner(row.triggering_actor)),
  'SALESFORCE_NOM_B_BRIDGE_RECOVERY_DISPATCH_AMBIGUOUS');
  await assertFrozenWorkflow({ github, controllerSha: anchor.controllerSha, dispatcherSha: anchor.dispatcherSha, path: workflow });
}

// Only adjust native-export inventory pins; source and the converted package
// continue to be bound by the original manifest and fingerprint.
export function withNomBBridgeNativeReadback(plan, scope) {
  const failure = 'SALESFORCE_NOM_B_BRIDGE_SERIALIZATION_SCOPE_CHANGED';
  check(isNomBBridgeOriginal(scope) && scope.convertedPackageSha256 === nomBBridgeRecovery.packageSha256
    && plan?.fingerprint === nomBBridgeRecovery.reviewedFingerprint
    && bodyPins.every(([path, submitted]) => isDeepStrictEqual(plan.finalInventory?.files?.[path], submitted)), failure);
  const inventoryManifests = { ...plan.review.inventoryManifests };
  const nativeInventories = Object.fromEntries(['devee', 'qat', 'production'].map(key => {
    const stage = plan.nativeInventories?.[key];
    const final = stage?.final;
    const retrieval = inventoryManifests[final?.inventoryHash];
    check(final?.verifyApexProjection === true && bodyPins.every(([path, submitted]) => isDeepStrictEqual(final.files?.[path], submitted))
      && digest(JSON.stringify(final.files)) === final.inventoryHash && retrieval?.apex, failure);
    const files = { ...final.files };
    for (const [path, , retrieved] of bodyPins) files[path] = { ...retrieved };
    const inventoryHash = digest(JSON.stringify(files));
    check(key !== 'devee' || Object.keys(files).length === 1587 && inventoryHash === installedDevee,
      'SALESFORCE_NOM_B_BRIDGE_DEVEE_POSTIMAGE_CHANGED');
    check(!inventoryManifests[inventoryHash] || digest(inventoryManifests[inventoryHash]) === digest(retrieval), failure);
    inventoryManifests[inventoryHash] = retrieval;
    return [key, { ...stage, final: { ...final, files, inventoryHash } }];
  }));
  return { ...plan, nativeInventories, review: { ...plan.review, inventoryManifests } };
}

export function refuseNomBBridgeDeveeResubmit() {
  check(false, 'SALESFORCE_NOM_B_BRIDGE_DEVEE_REDEPLOY_FORBIDDEN');
}
