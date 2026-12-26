import { digest, requireCondition as check, targets } from './contract.mjs';
import { assertFrozenWorkflow, nativeWorkflowPath } from './providers.mjs';

export const invoiceTriggerRecovery = Object.freeze({
  releaseId: 'buyer-invoice-content-link-empty-stem-20261226',
  candidateSha: '7114035e773d187cf7a8991b31aef9939916bf68',
  controllerSha: 'de5a5b9878828e99a3d58ffdebc4603cd676bcfd',
  manifestHash: '3d360c746256dc6b6ff125e805bce64da4849f28dcdf7a55201ccac8f56a37a9',
  reviewedFingerprint: 'd5d8e6573ac25bb23fd37606167dce56e0c434b032ad24821980d4bfc8697011',
  dispatcherSha: '4a3741321bd1074c95fa5a5d727f41d40cc2bcea',
  packageSha256: '8aceac024ff3a4ddee5382e4a74dce6bc785325d90a60100b478c296e728cbaa',
  runId: 51912204784,
  validationJob: '0AfHF000007Sbjl0AC',
  deploymentJob: '0AfHF000007SblN0AS',
  pendingId: 8857721779,
  pendingHash: '1e3072b2cf5f887cc5e8aca074d505320293a2ea30cd5ef0eb8ef1604f6de64c',
});

const prefixIds = [8857704649, 8857711233, 8857711811, 8857713812, 8857721057, 8857721779];
const testBody = 'classes/InvoiceTriggerHandlerTest.cls';
const submitted = { sha256: '31bffa507c6c2c666210038668a035d990b018087b6a6e09831bda9dcd530fb5', size: 3316 };
const retrieved = { sha256: 'b64b365230b9813561a2a2e76ad27e4fb4bfa1b6224a8bb02647febf732198c6', size: 3315 };
const installedDevee = '52696e720aee2ac568547f8fe34334bfff6f83a9466e840260e22634d9c49888';
const repositoryRoute = () => '/repos/' + targets().repository;
const owner = user => user?.id === 265701760 && user.login === targets().account;

export function isInvoiceTriggerOriginal(scope) {
  const keys = ['releaseId', 'candidateSha', 'controllerSha', 'manifestHash', 'reviewedFingerprint'];
  return keys.every(key => scope?.[key] === invoiceTriggerRecovery[key]);
}

export function assertInvoiceTriggerJournal(chain, scope) {
  const anchor = invoiceTriggerRecovery;
  const prefix = chain.slice(0, prefixIds.length);
  const first = prefix[0]?.payload;
  const pending = prefix.at(-1)?.payload;
  const validation = prefix[3]?.payload.data;
  check(isInvoiceTriggerOriginal(scope) && scope.convertedPackageSha256 === anchor.packageSha256
    && prefix.length === prefixIds.length && prefix.every((row, i) => row.id === prefixIds[i])
    && first?.event === 'release.prepared' && first.data.runId === anchor.runId
    && first.data.dispatcherSha === anchor.dispatcherSha && pending.recordHash === anchor.pendingHash
    && prefix.slice(1).every(({ payload }) => payload.event === 'salesforce.checkpoint'
      && payload.data.fingerprint === anchor.reviewedFingerprint && payload.data.stage === 'devee')
    && validation.operation === 'validation' && validation.outcome === 'resolved'
    && validation.job?.id === anchor.validationJob && validation.job.packageSha256 === anchor.packageSha256
    && pending.data.operation === 'deployment' && pending.data.outcome === 'pending'
    && pending.data.job?.id === anchor.deploymentJob && pending.data.job.validationId === anchor.validationJob,
  'SALESFORCE_INVOICE_TRIGGER_ORIGINAL_JOURNAL_CHANGED');
  const suffix = chain.slice(prefixIds.length);
  if (suffix.length) {
    const { event, data } = suffix[0].payload;
    check(event === 'salesforce.checkpoint' && data.stage === 'devee' && data.operation === 'deployment'
      && data.outcome === 'resolved' && data.job?.id === anchor.deploymentJob
      && data.job.validationId === anchor.validationJob
      && suffix.slice(1).every(row => row.payload.data.stage !== 'devee'),
    'SALESFORCE_INVOICE_TRIGGER_RECOVERY_JOURNAL_CHANGED');
  }
}

export function isOriginalInvoiceTriggerPendingChain(chain) {
  if (chain.length !== prefixIds.length) return false;
  try {
    assertInvoiceTriggerJournal(chain, { ...invoiceTriggerRecovery, convertedPackageSha256: invoiceTriggerRecovery.packageSha256 });
    return chain.every(({ payload }) => payload.releaseId === invoiceTriggerRecovery.releaseId
      && payload.manifestHash === invoiceTriggerRecovery.manifestHash);
  } catch {
    return false;
  }
}

export function assertInvoiceTriggerNativeOriginal({ run, jobs, reviews, pending, workflow, title }) {
  const anchor = invoiceTriggerRecovery;
  check(run.id === anchor.runId && run.repository?.id === 1278654816 && run.head_sha === anchor.dispatcherSha
    && run.head_branch === 'main' && run.event === 'workflow_dispatch' && run.run_attempt === 1
    && run.status === 'completed' && run.conclusion === 'failure' && run.display_title === title
    && nativeWorkflowPath(run) === workflow && owner(run.actor) && owner(run.triggering_actor)
    && reviews.length === 0 && pending.length === 0
    && jobs.some(job => job.name === 'sandbox' && job.run_id === run.id && job.run_attempt === 1
      && job.status === 'completed' && job.conclusion === 'failure'),
  'SALESFORCE_INVOICE_TRIGGER_ORIGINAL_RUN_CHANGED');
}

export async function verifyInvoiceTriggerOriginal({ github, scope, chain, workflow, runId }) {
  const anchor = invoiceTriggerRecovery;
  assertInvoiceTriggerJournal(chain, scope);
  const repo = repositoryRoute();
  const route = repo + '/actions/runs/' + anchor.runId;
  const title = 'FCOS Salesforce metadata sandbox ' + anchor.manifestHash;
  const [run, jobs, reviews, pending, attempts] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'),
    github.read(route + '/approvals'), github.read(route + '/pending_deployments'),
    github.read(repo + '/actions/workflows/fcos-salesforce-metadata-release.yml/runs?branch=main&event=workflow_dispatch&created=%3E%3D2026-12-26T06%3A56%3A29Z&per_page=100'),
  ]);
  assertInvoiceTriggerNativeOriginal({ run, jobs: jobs.jobs, reviews, pending, workflow, title });
  check(Array.isArray(attempts.workflow_runs) && attempts.total_count === attempts.workflow_runs.length,
    'SALESFORCE_INVOICE_TRIGGER_RECOVERY_HISTORY_INCOMPLETE');
  const expectedContinuation = scope.phase === 'sandbox' ? runId
    : chain.find(row => row.id === scope.sandboxReceiptId && row.payload.event === 'release.waiting')?.payload.data.runId;
  const sameTitle = attempts.workflow_runs.filter(row => row.display_title === title);
  check(Number.isSafeInteger(expectedContinuation) && expectedContinuation > anchor.runId
    && sameTitle.length === 2 && sameTitle.some(row => row.id === anchor.runId)
    && sameTitle.some(row => row.id === expectedContinuation && row.run_attempt === 1
      && owner(row.actor) && owner(row.triggering_actor)),
  'SALESFORCE_INVOICE_TRIGGER_RECOVERY_DISPATCH_AMBIGUOUS');
  await assertFrozenWorkflow({ github, controllerSha: anchor.controllerSha, dispatcherSha: anchor.dispatcherSha, path: workflow });
}

// Preserve the original review and fingerprint. The recovery controller pins the
// exact Salesforce-exported class bytes witnessed after the installed Quick Deploy.
export function withInvoiceTriggerNativeReadback(plan, scope) {
  check(isInvoiceTriggerOriginal(scope) && plan.fingerprint === invoiceTriggerRecovery.reviewedFingerprint
    && digest(plan.finalInventory.files[testBody]) === digest(submitted),
  'SALESFORCE_INVOICE_TRIGGER_SERIALIZATION_SCOPE_CHANGED');
  const inventoryManifests = { ...plan.review.inventoryManifests };
  const nativeInventories = Object.fromEntries(['devee', 'qat', 'production'].map(key => {
    const stage = plan.nativeInventories[key];
    const { final } = stage;
    check(digest(final.files[testBody]) === digest(submitted) && digest(JSON.stringify(final.files)) === final.inventoryHash
      && inventoryManifests[final.inventoryHash], 'SALESFORCE_INVOICE_TRIGGER_SERIALIZATION_SCOPE_CHANGED');
    const files = { ...final.files, [testBody]: retrieved };
    const inventoryHash = digest(JSON.stringify(files));
    check(key !== 'devee' || inventoryHash === installedDevee, 'SALESFORCE_INVOICE_TRIGGER_DEVEE_POSTIMAGE_CHANGED');
    inventoryManifests[inventoryHash] = inventoryManifests[final.inventoryHash];
    return [key, { ...stage, final: { ...final, files, inventoryHash } }];
  }));
  return { ...plan, nativeInventories, review: { ...plan.review, inventoryManifests } };
}

export function refuseInvoiceTriggerDeveeResubmit() {
  check(false, 'SALESFORCE_INVOICE_TRIGGER_DEVEE_REDEPLOY_FORBIDDEN');
}
