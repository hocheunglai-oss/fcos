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

export async function readApprovedPdfSource(github, { runId, receiptId, expectedRevision }) {
  check(github.candidateSha === liveSha && isId(runId) && isId(receiptId) && isSha(expectedRevision),
    'PROFORMA_PDF_QAT_PROOF_REQUIRED');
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
  check(isSha(revision) && adoption.candidate === candidateSha && adoption.baseline === liveSha
    && isId(adoption.receiptId) && isId(adoption.runId) && isDigest(adoption.receiptHash)
    && isDigest(adoption.packageSha256) && isDigest(adoption.installedDigest)
    && adoption.mirror?.pullRequest === 9 && isSha(adoption.mirror.commit),
  'PROFORMA_PDF_PRODUCTION_REVIEW_INVALID');
  const environment = fcosSalesforceEnvironment('production');
  return {
    kind: 'salesforce-buyer-proforma-pdf-production/v1',
    revision,
    candidate: candidateSha,
    baseline: liveSha,
    environment: { key: environment.key, orgId: environment.orgId, username: environment.username },
    components: components.map(component => component.id),
    qatRunId: adoption.runId,
    qatReceiptId: adoption.receiptId,
    qatReceiptHash: adoption.receiptHash,
    qatValidationJob: adoption.validationJob,
    qatDeploymentJob: adoption.deploymentJob,
    mirror: adoption.mirror,
    sourceTreeHash: adoption.finalHash,
    packageSha256: adoption.packageSha256,
    beforeDigest: productionPreimage,
    afterDigest: adoption.installedDigest,
  };
}
