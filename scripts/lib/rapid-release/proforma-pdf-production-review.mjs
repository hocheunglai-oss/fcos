import { validateChain, pendingOperations } from './journal.mjs';
import { correctedComponents, fixtureCandidate } from './proforma-pdf-qat-fixture-source.mjs';
import { correctedProductionPreimage, fixtureInventoryTargetDigest } from './proforma-pdf-qat-fixture-inventory.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { digest, isDigest, isSha, requireCondition as check, targets } from './contract.mjs';
import { assertPermanentHandover, nativeWorkflowPath } from './providers.mjs';
import { readProformaPdfQatReceipt } from './proforma-pdf-qat-receipt.mjs';
import { inventoryPins } from './proforma-pdf-inventory.mjs';
import { candidateSha, components } from './proforma-pdf-promotion-source.mjs';
import { liveSha } from './proforma-date-devee-source.mjs';

const api = '/repos/' + targets().repository;
const qatWorkflow = '.github/workflows/fcos-proforma-pdf-qat.yml';
const repositoryId = 1278654816;
const ownerId = 265701760;
const botId = 41898282;
const isId = id => Number.isSafeInteger(id) && id > 0;
export const productionPreimage = digest(inventoryPins.qatPreimage);

const correctedReceipt = {
  runId: 48597613870, id: 8447823399, hash: '22e359dbae662f10722d948ccd2ecf264fc55ed46405bd445a95be771d0f52c0',
  revision: 'a5c9dd97cbc28611c079936315c53ff6f379e832', handoverId: 8447589682,
  controller: 'f4334c1fd5ca8e2a78baf5cf80380620d087d011',
  workflow: '.github/workflows/fcos-proforma-pdf-qat-fixture-recovery.yml',
  releaseId: 'salesforce-buyer-proforma-pdf-qat-fixture-recovery',
  fingerprint: 'b71168b8ffa607586aba78bc4400216e484337d7d3d68b3fbbbd72750630486a',
};

async function readCorrectedPdfSource(github, runId, receiptId) {
  const pin = correctedReceipt;
  check(runId === pin.runId && receiptId === pin.id, 'PROFORMA_PDF_CORRECTED_RECEIPT_CHANGED');
  const route = api + '/actions/runs/' + runId;
  const [run, jobs, approval, rows, handover] = await Promise.all([
    github.read(route), github.read(route + '/attempts/1/jobs?per_page=100'), github.read(route + '/approvals'),
    github.pages(api + '/deployments?environment=fcos-release-journal-v1&sha=' + liveSha + '&per_page=100'),
    github.read(api + '/deployments/' + pin.handoverId),
  ]);
  const active = assertPermanentHandover(handover, { controllerSha: pin.controller }, ownerId);
  check(handover.id === pin.handoverId && active.nativeReview.dispatcherSha === pin.revision && active.plan.financialAuthority === false
    && run.id === runId && run.repository?.id === repositoryId && run.head_sha === pin.revision && run.run_attempt === 1
    && run.actor?.id === ownerId && run.triggering_actor?.id === ownerId && run.event === 'workflow_dispatch'
    && run.status === 'completed' && run.conclusion === 'success' && nativeWorkflowPath(run) === pin.workflow
    && jobs.total_count === 2 && jobs.jobs.map(job => job.name).sort().join(',') === 'preflight,qat'
    && jobs.jobs.every(job => job.run_id === runId && job.run_attempt === 1 && job.conclusion === 'success')
    && approval.length === 1 && approval[0].user?.id === ownerId && approval[0].state === 'approved'
    && approval[0].environments.some(environment => environment.id === 23178773471),
  'PROFORMA_PDF_CORRECTED_RUN_CHANGED');
  const chain = validateChain(rows.filter(row => row.payload?.releaseId === pin.releaseId), pin.fingerprint, pin.releaseId);
  const record = chain.at(-1);
  check(record?.id === pin.id && record.payload.recordHash === pin.hash && record.payload.event === 'release.waiting'
    && pendingOperations(chain).length === 0 && chain.every(row => row.creator?.id === botId
      && row.sha === liveSha && row.environment === 'fcos-release-journal-v1'),
  'PROFORMA_PDF_CORRECTED_JOURNAL_CHANGED');
  const data = record.payload.data;
  check(data.runId === runId && data.revision === pin.revision && data.handoverId === pin.handoverId
    && data.candidate === fixtureCandidate && data.baseline === liveSha && data.state === 'awaiting_exact_production_approval'
    && data.qat.inventoryDigest === fixtureInventoryTargetDigest('qat', 'after'), 'PROFORMA_PDF_CORRECTED_RECEIPT_CHANGED');
  return { ...data.qat, corrected: true, runId, receiptId, receiptHash: pin.hash, mirror: data.mirror, candidate: data.candidate,
    baseline: liveSha, finalHash: data.sourceHash, installedDigest: fixtureInventoryTargetDigest('production', 'after'),
    deveeDeploymentJob: data.devee.deploymentJob };
}

export async function readApprovedPdfSource(github, { runId, receiptId, expectedRevision }) {
  check(github.candidateSha === liveSha && isId(runId) && isId(receiptId) && isSha(expectedRevision),
    'PROFORMA_PDF_QAT_PROOF_REQUIRED');
  if (runId === correctedReceipt.runId || receiptId === correctedReceipt.id) return readCorrectedPdfSource(github, runId, receiptId);
  const [record, branchInstall] = await Promise.all([
    github.read(api + '/deployments/' + receiptId),
    github.read(api + '/git/commits/' + expectedRevision),
  ]);
  const handoverId = record?.payload?.data?.handoverId;
  check(record.id === receiptId && record.creator?.id === botId && record.payload?.data?.runId === runId
    && record.payload.data.revision === expectedRevision && record.sha === liveSha && isId(handoverId)
    && branchInstall.sha === expectedRevision && isSha(branchInstall.tree?.sha),
  'PROFORMA_PDF_QAT_CONTROLLER_INSTALLATION_CHANGED');

  const handover = await github.read(api + '/deployments/' + handoverId);
  const controller = handover.payload?.controllerSha;
  check(isSha(controller) && (controller === expectedRevision
    || branchInstall.parents?.length === 2 && branchInstall.parents[1].sha === controller),
  'PROFORMA_PDF_QAT_CONTROLLER_INSTALLATION_CHANGED');
  const active = assertPermanentHandover(handover, { controllerSha: controller }, ownerId);
  const [qualifiedSource, dispatchWorkflow, qualifiedWorkflow, activateRun] = await Promise.all([
    github.read(api + '/git/commits/' + controller),
    github.read(api + '/contents/' + qatWorkflow + '?ref=' + expectedRevision),
    github.read(api + '/contents/' + qatWorkflow + '?ref=' + controller),
    github.read(api + '/actions/runs/' + active.nativeReview.runId),
  ]);
  check(handover.id === handoverId && handover.creator?.id === ownerId && handover.environment === 'fcos-rapid-handover'
    && handover.sha === controller && active.nativeReview.dispatcherSha === expectedRevision
    && active.nativeReview.environmentId === 23178773471 && active.plan?.financialAuthority === false
    && qualifiedSource.sha === controller && qualifiedSource.tree?.sha === branchInstall.tree.sha
    && activateRun.id === active.nativeReview.runId && activateRun.head_sha === expectedRevision
    && activateRun.repository?.id === repositoryId && activateRun.run_attempt === 1
    && activateRun.status === 'completed' && activateRun.conclusion === 'success'
    && nativeWorkflowPath(activateRun) === '.github/workflows/fcos-rapid-handover.yml'
    && [dispatchWorkflow, qualifiedWorkflow].every(file => file.type === 'file' && file.path === qatWorkflow)
    && isSha(dispatchWorkflow.sha) && dispatchWorkflow.sha === qualifiedWorkflow.sha,
  'PROFORMA_PDF_QAT_HANDOVER_EVIDENCE_CHANGED');
  return readProformaPdfQatReceipt({ github, runId, receiptId, verifiedOwner: {
    revision: expectedRevision, handoverId, controllerSha: controller, databaseReceiptId: active.databaseReceiptId,
    handoverPlanHash: active.planHash, workflowBlob: dispatchWorkflow.sha,
  } });
}

export function proformaPdfProductionReview(adoption, revision) {
  check(isSha(revision) && adoption.candidate === (adoption.corrected ? fixtureCandidate : candidateSha) && adoption.baseline === liveSha
    && isId(adoption.receiptId) && isId(adoption.runId) && isDigest(adoption.receiptHash)
    && isDigest(adoption.packageSha256) && isDigest(adoption.installedDigest)
    && adoption.mirror?.pullRequest === 9 && isSha(adoption.mirror.commit),
  'PROFORMA_PDF_PRODUCTION_REVIEW_INVALID');
  const environment = fcosSalesforceEnvironment('production');
  return {
    kind: adoption.corrected ? 'salesforce-buyer-proforma-pdf-production/v2' : 'salesforce-buyer-proforma-pdf-production/v1',
    revision,
    candidate: adoption.candidate,
    baseline: liveSha,
    environment: { key: environment.key, orgId: environment.orgId, username: environment.username },
    components: (adoption.corrected ? correctedComponents : components).map(component => component.id),
    qatRunId: adoption.runId,
    qatReceiptId: adoption.receiptId,
    qatReceiptHash: adoption.receiptHash,
    qatValidationJob: adoption.validationJob,
    qatDeploymentJob: adoption.deploymentJob,
    mirror: adoption.mirror,
    sourceTreeHash: adoption.finalHash,
    packageSha256: adoption.packageSha256,
    beforeDigest: adoption.corrected ? correctedProductionPreimage : productionPreimage,
    afterDigest: adoption.installedDigest,
  };
}
