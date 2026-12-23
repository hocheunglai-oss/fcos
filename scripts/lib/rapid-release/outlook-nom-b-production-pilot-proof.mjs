import { digest, requireCondition as check, targets } from './contract.mjs';
import { nativeWorkflowPath } from './providers.mjs';
import { nomBProductionEvidence } from './outlook-nom-b-production-evidence.mjs';

export const nomBOutlookProof = Object.freeze({
  receiptId: 8734410686,
  payloadHash: 'f0b52cdec44f91824228c34f9c0d6051aeda4f2ac890670347de6d31d6b6d390',
  previewRunId: 50851752691,
  previewUploadReceiptId: 8733248486,
  previewId: 'dpl_81ukPrdcbd5ULo7W3X3Q83QegTyS',
  liveDeployment: 'dpl_93HWiFQYk2ShcTTRUoRKinoc4Dhv',
});

export async function verifyNomBProductionOutlook(github) {
  const pins = nomBOutlookProof;
  const { repository, account } = targets();
  const base = '/repos/' + repository;
  const [record, upload, run] = await Promise.all([
    github.read(base + '/deployments/' + pins.receiptId),
    github.read(base + '/deployments/' + pins.previewUploadReceiptId),
    github.read(base + '/actions/runs/' + pins.previewRunId),
  ]);
  const payload = record?.payload;
  check(record?.id === pins.receiptId && record.creator?.login === account && record.creator?.id === 265701760
    && record.sha === nomBProductionEvidence.liveAppSha && record.environment === 'fcos-outlook-startup-staging-journal-v1'
    && payload && digest(payload) === pins.payloadHash && payload.kind === 'fcos-nom-b-production-outlook-evidence/v1'
    && payload.sandboxReceiptId === nomBProductionEvidence.sandboxReceiptId && payload.appSha === record.sha
    && payload.previewRunId === pins.previewRunId && payload.previewUploadReceiptId === pins.previewUploadReceiptId
    && payload.protectedPreviewId === pins.previewId && payload.liveDeployment === pins.liveDeployment
    && payload.signedPreviewMailboxVerified === true && payload.startupFilesMatched === 14
    && payload.emailBodyReview === true && payload.pdfAttachmentReview === true && payload.cleanupVerified === true
    && payload.filingDisabled === true && payload.bothPreviewsProtected === true
    && upload?.id === pins.previewUploadReceiptId && upload.creator?.id === 41898282 && upload.sha === record.sha
    && upload.payload?.event === 'outlook_nom_b_preview.result' && upload.payload.data?.deploymentId === pins.previewId
    && run?.id === pins.previewRunId && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'success'
    && run.repository?.id === 1278654816 && run.event === 'workflow_dispatch'
    && nativeWorkflowPath(run) === '.github/workflows/fcos-outlook-nom-b-preview.yml',
  'SALESFORCE_NOM_B_PRODUCTION_OUTLOOK_EVIDENCE_CHANGED');
  return { receiptId: record.id, payloadHash: pins.payloadHash, deploymentId: pins.previewId };
}

export async function assertNomBProductionFilingDisabled(scope) {
  check(scope.liveAppSha === nomBProductionEvidence.liveAppSha, 'SALESFORCE_NOM_B_PRODUCTION_FILING_MUST_REMAIN_DISABLED');
  return verifyNomBProductionFilingOff(scope.liveAppSha);
}

export async function verifyNomBProductionFilingOff(liveAppSha) {
  const origin = targets().origin;
  const previews = [
    'https://fcos-hgo4knxz9-hocheunglai-6535s-projects.vercel.app',
    'https://fcos-af0lyscxt-hocheunglai-6535s-projects.vercel.app',
  ];
  const get = url => fetch(url, { redirect: 'manual', cache: 'no-store', signal: AbortSignal.timeout(12000) });
  const [identity, filing, ...protectedResponses] = await Promise.all([
    get(origin + '/app-version.json'), get(origin + '/api/outlook/nomination-filing'),
    ...previews.map(url => get(url + '/outlook/nom-b.html')),
  ]);
  check(identity.ok && (await identity.json()).commit === liveAppSha
    && filing.status === 503 && (await filing.json()).code === 'NOMINATION_FILING_NOT_ACTIVATED'
    && protectedResponses.every(response => response.status === 302
      && response.headers.get('location')?.startsWith('https://vercel.com/sso-api')),
  'SALESFORCE_NOM_B_PRODUCTION_FILING_MUST_REMAIN_DISABLED');
}
