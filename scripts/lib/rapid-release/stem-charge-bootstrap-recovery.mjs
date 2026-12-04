import { FCOS_CONNECTION_POLICY } from '../../../config/fcosConnections.js';
import { assertReviewedJobReport, reviewedJobExpectations, verifyReviewedOrgInventory } from '../salesforce-reviewed-release.mjs';
import { assertAuthorization, digest, git, isDigest, requireCondition as check, targets, validateManifest } from './contract.mjs';
import { pendingOperations, validateChain } from './journal.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

export const stemChargeOriginal = Object.freeze({
  runId: 47364975712,
  goLiveJobId: 145163291710,
  controller: '798965a8e4d5fc29f9065303ca8f6d8ef139fdc5',
  dispatcher: '798965a8e4d5fc29f9065303ca8f6d8ef139fdc5',
  workflowBlob: 'dd1f40249a0658e0fb012f580df2978e4f8e12f5',
  releaseId: 'rapid-61b883c04f0e-stem-charge-protected-stage',
  candidate: '61b883c04f0e7699fb9f9eb4109e6fc30d3a1ead',
  manifestHash: '37874bd0e168ffdf4aff9c490e6215559962c0b253babd8f3796bbf18a9a85a3',
  createdAt: '2026-12-04T15:24:41.180Z',
  repoId: 1278654816,
  ownerId: 265701760,
  botId: 41898282,
  activePointer: 8289317687,
  environmentId: 23178773471,
  intentId: 8290314697,
  chainHead: '120330cafac14299d1d404b23467fc8b104aaf8f72e8586cba95c2082350140b',
  chainIds: Object.freeze([
    8289958671, 8289959227, 8289966945, 8289969190, 8290118260, 8290308074, 8290314697,
    8290335962, 8290348957, 8290362521, 8290382023, 8290383006, 8290386005, 8290396199, 8290396700,
  ]),
  deveeCheckpoint: 8290386005,
  deveeJob: '0AfHF000007MxS10AK',
  deveeJobDigest: '43b4fa3792512932f617f483114e54a0eed452b4c32c71f48ba74a90f031d0d3',
  archiveId: 15858335745,
  archiveDigest: 'sha256:669b729788871270d1a58dd3b23ed02034a89a9c30e92794d9a87b1536445d8c',
  expiresAt: '2026-12-11T15:36:22Z',
  buildReceiptDigest: '274c32bcc58ba207556bb60be03b98d4080a523cff372a87a0b59022c2ef7c82',
  stagedDeployment: 'dpl_9SQcZ7WFkZwNJB2jL5pf9bF9AFXq',
  stagedResultDigest: '15d7ebc4b2aceab11d0fe149c8f7bca93f8148646b2a67e48a26bf405f00b20f',
  sourceTreeHash: '80769eca7b9adf49928d9edbe8c745713b747479d6ad731df013bd31d63ffa92',
  salesforceFingerprint: '09eeca8710e38d3faac199f919412853e99f1be6bbc0010727cae353cd89be5c',
});
export const stemChargeSuccessorReleaseId = stemChargeOriginal.releaseId + '-bootstrap-recovery';
const original = stemChargeOriginal;
const archivedAdapter = '3edb519e0fccdab049939aea24e0f312b687c73e53dbe6bfc6af7d1b4454a164';
const repoPath = '/repos/' + targets().repository;
const policy = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');
const owner = person => person?.id === original.ownerId && person.login === targets().account;

export function stemChargeBootstrapClosure(evidence) {
  const digests = ['alias', 'deveeReport', 'deveeInventory', 'deveeObservedInventory', 'qatInventory', 'productionInventory'];
  check(evidence && Object.keys(evidence).length === digests.length + 1
    && digests.every(key => isDigest(evidence[key])) && Number.isFinite(Date.parse(evidence.observedAt)),
  'STEM_BOOTSTRAP_CLOSURE_EVIDENCE_INVALID');
  return {
    operationId: original.releaseId + '-prerequisites', outcome: 'devee_bootstrap_verified_before_promotion',
    originalRunId: original.runId, originalGoLiveJobId: original.goLiveJobId, originalIntentId: original.intentId,
    originalBootstrapCheckpoint: original.deveeCheckpoint, originalSalesforceJobId: original.deveeJob,
    salesforceFingerprint: original.salesforceFingerprint, salesforceSourceTreeHash: original.sourceTreeHash,
    evidence, evidenceDigest: digest(evidence),
  };
}

export async function readStemChargeBootstrapHistory(github) {
  const endpoint = repoPath + '/actions/runs/' + original.runId;
  const [run, attempt, approvals, records, requests, workflow] = await Promise.all([
    github.read(endpoint), github.read(endpoint + '/attempts/1/jobs?per_page=100'), github.read(endpoint + '/approvals'),
    github.pages(repoPath + '/deployments?environment=fcos-release-journal-v1&sha=' + original.candidate + '&per_page=100'),
    github.pages(repoPath + '/deployments?environment=fcos-release-mirror-handoff-v1&sha=' + original.candidate + '&per_page=100'),
    assertFrozenWorkflow({github, controllerSha: original.controller, dispatcherSha: original.dispatcher}),
  ]);
  check(run.id === original.runId && run.repository?.id === original.repoId && owner(run.actor)
    && owner(run.triggering_actor) && run.status === 'completed' && run.conclusion === 'failure' && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && run.head_branch === 'main' && run.head_sha === original.dispatcher
    && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml' && workflow.blobSha === original.workflowBlob
    && run.display_title === `FCOS rapid release ${original.manifestHash} ${original.candidate}`,
  'STEM_BOOTSTRAP_ORIGINAL_RUN_CHANGED');
  const job = attempt.jobs?.find(item => item.name === 'go-live');
  check(job?.id === original.goLiveJobId && job.run_id === original.runId && job.run_attempt === 1
    && job.status === 'completed' && job.conclusion === 'failure'
    && ['quality','stage-and-smoke'].every(name => attempt.jobs.some(item => item.name === name && item.conclusion === 'success'))
    && approvals.filter(item => item.state === 'approved' && owner(item.user)
      && item.environments?.some(environment => environment.id === original.environmentId
        && environment.name === 'fcos-production-release')).length === 1,
  'STEM_BOOTSTRAP_ORIGINAL_APPROVAL_CHANGED');
  check(!requests.some(row => row.payload?.runId === original.runId || row.payload?.manifestHash === original.manifestHash),
    'STEM_BOOTSTRAP_ORIGINAL_MIRROR_HISTORY_CHANGED');

  const chain = validateChain(records.filter(row => row.payload?.releaseId === original.releaseId),
    original.manifestHash, original.releaseId);
  const length = original.chainIds.length;
  check([length, length + 1].includes(chain.length)
    && original.chainIds.every((id,i) => chain[i].id === id && chain[i].sha === original.candidate
      && chain[i].environment === 'fcos-release-journal-v1' && chain[i].creator?.id === original.botId
      && chain[i].creator.login === 'github-actions[bot]')
    && chain[length - 1].payload.recordHash === original.chainHead, 'STEM_BOOTSTRAP_ORIGINAL_HISTORY_CHANGED');
  const manifest = chain[0].payload.data.manifest;
  const stage = chain[3].payload.data.result;
  const approval = chain[5].payload.data;
  const intent = chain[6].payload.data;
  const checkpoint = chain.find(row => row.id === original.deveeCheckpoint).payload.data;
  check(validateManifest(manifest) === original.manifestHash && manifest.controllerSha === original.controller
    && manifest.authorization.financialAuthority === false && manifest.selection.salesforce && !manifest.selection.database
    && manifest.prerequisites.plan.salesforceFingerprint === original.salesforceFingerprint
    && manifest.prerequisites.plan.salesforceSourceTreeHash === original.sourceTreeHash
    && chain[6].id === original.intentId && intent.operationId === original.releaseId + '-prerequisites'
    && approval.runId === original.runId && stage.id === original.stagedDeployment && digest(stage) === original.stagedResultDigest
    && digest(chain[1].payload.data) === original.buildReceiptDigest
    && checkpoint.stage === 'devee' && checkpoint.operation === 'bootstrap' && checkpoint.outcome === 'resolved'
    && digest(checkpoint.job) === original.deveeJobDigest
    && Date.parse(job.started_at) <= Date.parse(checkpoint.job.submittedAt)
    && Date.parse(checkpoint.job.submittedAt) <= Date.parse(job.completed_at),
  'STEM_BOOTSTRAP_ORIGINAL_CHECKPOINT_CHANGED');
  assertAuthorization(approval, manifest, stage, Date.parse(job.started_at));
  const pending = pendingOperations(chain);
  const receipt = chain[length];
  if (receipt) {
    const payload = receipt.payload;
    check(owner(receipt.creator) && receipt.sha === original.candidate
      && receipt.environment === 'fcos-release-journal-v1' && payload.event === 'prerequisites.result'
      && digest(payload.data) === digest(stemChargeBootstrapClosure(payload.data.evidence))
      && payload.data.evidence.alias === digest(manifest.previous) && pending.length === 0, 'STEM_BOOTSTRAP_CLOSURE_CHANGED');
  } else {
    check(pending.length === 1 && pending[0].event === 'prerequisites.intent'
      && digest(pending[0].data) === digest(intent), 'STEM_BOOTSTRAP_ORIGINAL_PENDING_SCOPE_CHANGED');
  }
  return { manifest, job: checkpoint.job, stage, receipt, completedAt: job.completed_at };
}

export async function verifyStemChargeDeveeBootstrap({history, reviewed, provider, now = () => new Date()}) {
  const reference = history.job;
  const environment = policy.environments.find(item => item.key === 'devee');
  check(reviewed.fingerprint === original.salesforceFingerprint && reviewed.binding.sourceTreeHash === original.sourceTreeHash
    && reference.id === original.deveeJob && digest(reference) === original.deveeJobDigest,
  'STEM_BOOTSTRAP_REVIEW_CHANGED');
  await provider.verifyIdentity(environment);
  const prepared = await provider.prepareBootstrap(environment, reviewed);
  try {
    check(prepared.packageSha256 === reference.packageSha256, 'STEM_BOOTSTRAP_PACKAGE_CHANGED');
  } finally { await prepared.cleanup(); }
  const report = await provider.report(environment, reference.id);
  const proof = assertReviewedJobReport(report, { environment, jobId: reference.id,
    ...reviewedJobExpectations(reviewed, environment, 'bootstrap') });
  const successes = [report.details.componentSuccesses].flat();
  const descriptors = successes.filter(entry => entry.componentType === '' && entry.fullName === 'package.xml'
    && entry.success === true && ['package.xml','zip/package.xml'].includes(entry.fileName));
  const components = successes.filter(entry => !descriptors.includes(entry));
  const ids = components.map(({componentType,fullName}) => componentType + ':' + fullName).sort();
  const completed = Date.parse(proof.completedAt);
  check(report.checkOnly === false && report.rollbackOnError === true && descriptors.length === 1
    && digest(ids) === digest([...reviewed.review.bootstrap.components].sort())
    && components.every(item => item.created === true && item.changed === true && item.deleted === false && item.success === true)
    && completed >= Date.parse(reference.submittedAt) - 30000 && completed <= Date.parse(history.completedAt),
  'STEM_BOOTSTRAP_EFFECT_CHANGED');
  const inventory = await verifyReviewedOrgInventory({ provider, environment, plan: reviewed,
    expected: reviewed.nativeInventories.devee.bootstrap, now });
  check(isDigest(inventory.observedNativeInventoryHash), 'STEM_BOOTSTRAP_NATIVE_INVENTORY_REQUIRED');
  const { files: _localPaths, ...native } = report;
  return { proof, inventory, reportFactsSha256: digest(native) };
}

export function sameStemChargeSuccessor(manifest) {
  const prerequisites = manifest.prerequisites;
  const { deveeBootstrapAdoption, ...plan } = prerequisites?.plan || {};
  if (manifest.releaseId !== stemChargeSuccessorReleaseId || manifest.controllerSha === original.controller
    || !isDigest(prerequisites?.adapterDigest) || prerequisites.adapterDigest === archivedAdapter
    || deveeBootstrapAdoption?.jobId !== original.deveeJob || !Number.isSafeInteger(deveeBootstrapAdoption.receiptId)
    || deveeBootstrapAdoption.receiptId <= 0 || Object.keys(deveeBootstrapAdoption).length !== 2) return false;
  const before = { ...manifest, releaseId: original.releaseId, controllerSha: original.controller, createdAt: original.createdAt,
    prerequisites: { ...prerequisites, adapterDigest: archivedAdapter, plan } };
  return digest(before) === original.manifestHash;
}

export async function recoverStemChargeDeveeBootstrap({adoption, manifest, reviewed, provider, github, now = () => new Date()}) {
  check(sameStemChargeSuccessor(manifest), 'STEM_BOOTSTRAP_SUCCESSOR_SCOPE_CHANGED');
  const history = await readStemChargeBootstrapHistory(github);
  check(history.receipt?.id === adoption.receiptId, 'STEM_BOOTSTRAP_CLOSURE_REQUIRED');
  const {proof, inventory, reportFactsSha256} = await verifyStemChargeDeveeBootstrap({history, reviewed, provider, now});
  const {evidence} = history.receipt.payload.data;
  check(inventory.observedNativeInventoryHash === evidence.deveeObservedInventory && reportFactsSha256 === evidence.deveeReport,
    'STEM_BOOTSTRAP_CLOSED_POSTIMAGE_CHANGED');
  const verifiedAt = now().toISOString();
  return { ...proof, fingerprint: reviewed.fingerprint, validationJobId: null, submittedAt: history.job.submittedAt,
    packageSha256: history.job.packageSha256, verifiedAt, reconciledAt: verifiedAt, reportFactsSha256,
    recoveredEvidenceDigest: digest({ closure: history.receipt.id, originalCheckpoint: original.deveeCheckpoint,
      reportFactsSha256, inventory: inventory.evidenceSha256 }) };
}

export async function verifyStemChargeBuildAdoption({github, sourceManifest, manifest, build, run, workflowProof, controller}) {
  check(validateManifest(sourceManifest) === original.manifestHash && validateManifest(manifest)
    && sameStemChargeSuccessor(manifest) && digest(build) === original.buildReceiptDigest
    && git(controller, ['rev-parse','HEAD']) === manifest.controllerSha && run.id === original.runId
    && run.head_sha === original.dispatcher && workflowProof.blobSha === original.workflowBlob, 'STEM_BUILD_ADOPTION_SCOPE_CHANGED');
  const [archive, history] = await Promise.all([
    github.read(repoPath + '/actions/artifacts/' + original.archiveId), readStemChargeBootstrapHistory(github),
  ]);
  check(history.receipt?.id === manifest.prerequisites.plan.deveeBootstrapAdoption.receiptId,
    'STEM_BUILD_ADOPTION_CLOSURE_REQUIRED');
  check(archive.id === original.archiveId && archive.digest === original.archiveDigest
    && archive.name === 'rapid-build-' + original.runId && archive.workflow_run?.id === original.runId
    && archive.workflow_run.head_sha === original.dispatcher && archive.expired === false
    && archive.expires_at === original.expiresAt && Date.parse(archive.expires_at) > Date.now(), 'STEM_BUILD_ADOPTION_ARCHIVE_CHANGED');
}
