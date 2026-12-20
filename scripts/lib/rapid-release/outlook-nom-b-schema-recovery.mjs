import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertReviewedJobReport, reviewedJobExpectations } from '../salesforce-reviewed-release.mjs';
import { digest, requireCondition as check, targets } from './contract.mjs';
import { pendingOperations } from './journal.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';
import { NOM_B_REPAIRED_SCHEMA, isNomBRepairedSchemaCandidate } from './outlook-nom-b-schema-sandbox-plan.mjs';

const original = Object.freeze({
  runId: 50371317778,
  manifestHash: 'bc48edb173bf56857f8b5a49b144956719b4827d95a84e42d7f2d95fa92111d2',
  controllerSha: 'a8b59a1dfa130f0ef0db2f87510b3eb766f1de7f',
  dispatcherSha: '1c8002a28dfcae94edf4c0595dbfb0ea67af6245',
  candidateSha: '866b161c91c069199999a78260191b6e954635ba',
  releaseId: 'nom-b-pilot-schema-sandboxes-20261218',
  reviewedFingerprint: 'bd42a7935056db45acf70baa380f2c2d124e947d58e13acd55432f94669ee7bf',
  prepared: 8672742546,
  receipt: 8672783658,
  recordHash: 'cf06f432691ac0b2b675afd0ca8204a4392d0e56e341a9017b46f871231696cc',
  jobId: '0AfHF000007QZz00AG',
  submittedAt: '2026-12-18T19:30:21.133Z',
  completedAt: '2026-12-18T19:30:25.000Z',
  packageSha256: '16d769a97195bd1304bb05dd8740d7a440285e03e1c26516df7ce7b630958250',
});
const repo = '/repos/' + targets().repository;
const code = 'SALESFORCE_NOM_B_ORIGINAL_BOOTSTRAP_CHANGED';
const owner = user => user?.id === 265701760 && user.login === targets().account;

export function isOriginalNomBSchemaRelease(scope) {
  return ['manifestHash', 'controllerSha', 'candidateSha', 'releaseId'].every(key => scope[key] === original[key])
    && Boolean(scope.nomBSchemaSandbox);
}

export function assertNomBBootstrapJournal(scope, chain) {
  check(isOriginalNomBSchemaRelease(scope) && scope.phase === 'sandbox' && scope.sandboxReceiptId === null, code);
  const [first] = chain;
  const tip = chain.at(-1);
  // The original tip hash commits to the whole earlier chain. The generic
  // journal reader has independently authenticated the publisher and linkage.
  check(chain.map(record => record.id).join(',') === '8672742546,8672757482,8672766866,8672780394,8672781301,8672783658'
    && first.id === original.prepared && first.payload.event === 'release.prepared'
    && first.payload.data.runId === original.runId && first.payload.data.dispatcherSha === original.dispatcherSha
    && first.payload.data.fingerprint === scope.reviewedFingerprint
    && tip.id === original.receipt && tip.payload.recordHash === original.recordHash && tip.payload.event === 'salesforce.checkpoint'
    && tip.payload.data.fingerprint === scope.reviewedFingerprint && tip.payload.data.stage === 'devee'
    && tip.payload.data.operation === 'bootstrap' && tip.payload.data.outcome === 'resolved'
    && tip.payload.data.job?.id === original.jobId && tip.payload.data.job?.packageSha256 === original.packageSha256
    && tip.payload.data.job?.submittedAt === original.submittedAt && tip.payload.data.job?.validationId === null, code);
  return tip;
}

export async function verifyOriginalNomBSchemaRun({ github, scope, chain, workflow }) {
  const tip = assertNomBBootstrapJournal(scope, chain);
  const route = repo + '/actions/runs/' + original.runId;
  const [run, jobs, reviews, pending] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'),
    github.read(route + '/approvals'), github.read(route + '/pending_deployments'),
  ]);
  const sandbox = jobs.jobs?.filter(job => job.name === 'sandbox');
  check(run.id === original.runId && run.repository?.id === 1278654816 && run.repository.full_name === targets().repository
    && run.head_sha === original.dispatcherSha && run.head_branch === 'main' && run.run_attempt === 1
    && run.event === 'workflow_dispatch' && run.status === 'completed' && run.conclusion === 'failure'
    && run.display_title === 'FCOS Salesforce metadata sandbox ' + original.manifestHash
    && nativeWorkflowPath(run) === workflow && owner(run.actor) && owner(run.triggering_actor)
    && Array.isArray(reviews) && reviews.length === 0 && Array.isArray(pending) && pending.length === 0
    && sandbox?.length === 1 && sandbox[0].run_attempt === 1 && sandbox[0].run_id === run.id
    && sandbox[0].status === 'completed' && sandbox[0].conclusion === 'failure'
    && jobs.jobs.every(job => ['sandbox', 'preflight', 'sandbox-evidence'].includes(job.name)), code);
  await assertFrozenWorkflow({ github, controllerSha: original.controllerSha, dispatcherSha: original.dispatcherSha, path: workflow });
  return tip;
}

export const nomBRecoveryPredecessor = Object.freeze({
  originalScope: original,
  runId: 50567744592,
  controllerSha: '4a56d5f5021ab267d043aefa1d76670fd4c5ac56',
  dispatcherSha: 'a8592558a773e56c57f5d11dfbc2eef25b6bc8ab',
  adoption: 8697336314,
  failedValidation: '0AfHF000007QoTO0A0',
  resolved: 8697365898,
  recordHash: 'cf31368d99ffba008bdb6dc94fa1b97cbcdd9b910f0f8c321d8e0732706113c4',
});

export async function verifyNomBRecoveryPredecessor({ github, scope, chain, workflow }) {
  const predecessor = nomBRecoveryPredecessor;
  const tip = chain.at(-1);
  const adoption = chain[6];
  // The pinned tip commits to every predecessor record. Read this chain by
  // the original candidate SHA and validate links and publishers before here.
  check(github.candidateSha === original.candidateSha
    && chain.map(row => row.id).join(',') === '8672742546,8672757482,8672766866,8672780394,8672781301,8672783658,8697336314,8697340691,8697348438,8697354912,8697356685,8697363425,8697363974,8697365898'
    && adoption?.id === predecessor.adoption && adoption.payload.event === 'salesforce.nom_b_bootstrap_adopted'
    && adoption.payload.data.runId === predecessor.runId
    && adoption.payload.data.executorControllerSha === predecessor.controllerSha
    && adoption.payload.data.originalBootstrapReceiptId === original.receipt
    && tip?.id === predecessor.resolved && tip.payload.recordHash === predecessor.recordHash
    && tip.payload.event === 'salesforce.checkpoint' && tip.payload.data.stage === 'devee'
    && tip.payload.data.operation === 'validation' && tip.payload.data.outcome === 'resolved'
    && tip.payload.data.job?.id === predecessor.failedValidation
    && !pendingOperations(chain).length, code);
  const bootstrap = await verifyOriginalNomBSchemaRun({ github, scope, chain: chain.slice(0, 6), workflow });
  const route = repo + '/actions/runs/' + predecessor.runId;
  const [run, jobs, reviews, pending] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'),
    github.read(route + '/approvals'), github.read(route + '/pending_deployments'),
  ]);
  const sandbox = jobs.jobs?.filter(job => job.name === 'sandbox');
  check(run.id === predecessor.runId && run.repository?.id === 1278654816
    && run.repository.full_name === targets().repository && run.head_sha === predecessor.dispatcherSha
    && run.head_branch === 'main' && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'completed' && run.conclusion === 'failure'
    && run.display_title === 'FCOS Salesforce metadata sandbox ' + original.manifestHash
    && nativeWorkflowPath(run) === workflow && owner(run.actor) && owner(run.triggering_actor)
    && Array.isArray(reviews) && reviews.length === 0 && Array.isArray(pending) && pending.length === 0
    && sandbox?.length === 1 && sandbox[0].run_attempt === 1 && sandbox[0].run_id === run.id
    && sandbox[0].status === 'completed' && sandbox[0].conclusion === 'failure'
    && jobs.jobs.every(job => ['sandbox', 'preflight', 'sandbox-evidence'].includes(job.name)), code);
  await assertFrozenWorkflow({ github, controllerSha: predecessor.controllerSha, dispatcherSha: predecessor.dispatcherSha, path: workflow });
  return { bootstrap, adoption, failedValidation: tip };
}

export async function reconcileNomBBootstrap({ provider, scope, environment, jobId, context, predecessor, now = () => new Date() }) {
  const devee = fcosSalesforceEnvironment('devee');
  const { plan, operation, packageSha256, submittedAt, validationJobId } = context;
  const repaired = isNomBRepairedSchemaCandidate(scope.candidateSha)
    && scope.nomBSchemaSandbox?.bridgeSourceSha === NOM_B_REPAIRED_SCHEMA.candidateSha
    && scope.phase === 'sandbox' && scope.sandboxReceiptId === null
    && scope.reviewedFingerprint === NOM_B_REPAIRED_SCHEMA.reviewedFingerprint
    && scope.ownedSourceSha256 === NOM_B_REPAIRED_SCHEMA.sourceTreeHash
    && predecessor?.bootstrap.id === original.receipt
    && predecessor.bootstrap.payload.recordHash === original.recordHash
    && predecessor.failedValidation.payload.recordHash === nomBRecoveryPredecessor.recordHash;
  check((isOriginalNomBSchemaRelease(scope) || repaired) && environment.key === devee.key && environment.orgId === devee.orgId
    && environment.isSandbox === true && jobId === original.jobId && operation === 'bootstrap' && validationJobId === null
    && packageSha256 === original.packageSha256 && packageSha256 === scope.nomBSchemaSandbox.convertedBootstrapSha256
    && submittedAt === original.submittedAt && plan.fingerprint === scope.reviewedFingerprint
    && plan.binding.sourceTreeHash === scope.ownedSourceSha256, code);
  await provider.verifyIdentity(environment);
  const report = await provider.report(environment, jobId);
  const expected = reviewedJobExpectations(plan, environment, operation);
  const proof = assertReviewedJobReport(report, { environment, jobId, ...expected });
  const members = report.details.componentSuccesses.filter(row => row.componentType)
    .map(row => row.componentType + ':' + row.fullName).sort();
  check(digest(members) === digest([...expected.expectedComponents].sort()) && report.rollbackOnError === true
    && report.completedDate === original.completedAt
    && Date.parse(report.createdDate) >= Date.parse(original.submittedAt), code);
  return { fingerprint: plan.fingerprint, orgId: environment.orgId, operation, jobId,
    sourceTreeHash: plan.binding.sourceTreeHash, manifestSha256: plan.binding.manifestSha256,
    evidenceSha256: digest({ originalReceipt: original.receipt, packageSha256, reportSha256: proof.reportSha256 }),
    verifiedAt: now().toISOString() };
}
