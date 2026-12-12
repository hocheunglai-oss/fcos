import { digest, requireCondition as check } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { candidateSha, liveSha, planFingerprint } from './proforma-date-devee-source.mjs';

const dateJournalId = 'salesforce-buyer-proforma-date-devee';
const dateReceiptId = 8433883992;
const dateReceiptHash = '21d8c26732f00374f7d1267e7c224e205ec9d83595c7fbb16d35dc03e22aa6b9';
const dateRunId = 48493767422;
const dateValidation = '0AfHF000007ODPu0AO';
const dateDeployment = '0AfHF000007OCoq0AG';
const dateBundle = '4fba112578d0b45ed2a32a014922759d1a3c48338c8d5eaf51f056041736167a';
const botId = 41898282;

export async function readProformaPdfDatePrerequisite(github) {
  check(github.candidateSha === liveSha, 'PROFORMA_PDF_DATE_JOURNAL_TARGET_CHANGED');
  const journal = new DeploymentJournal({
    github, releaseId: dateJournalId, manifestHash: planFingerprint, actorIds: [botId],
  });
  const chain = await journal.read();
  const receipt = chain.at(-1);
  const data = receipt?.payload.data;
  check(receipt?.id === dateReceiptId && receipt?.payload.event === 'release.waiting'
    && receipt.payload.recordHash === dateReceiptHash && receipt.sha === liveSha
    && data.runId === dateRunId && data.candidate === candidateSha && data.baseline === liveSha
    && data.validationJob === dateValidation && data.deploymentJob === dateDeployment
    && data.bundleDigest === dateBundle && data.state === 'awaiting_desktop_acceptance'
    && pendingOperations(chain).length === 0,
  'PROFORMA_PDF_DATE_PREREQUISITE_CHANGED');
  for (const [operation, id, validationId] of [
    ['validation', dateValidation, null],
    ['deployment', dateDeployment, dateValidation],
  ]) {
    const checkpoint = chain.findLast(row => row.payload.event === 'salesforce.checkpoint'
      && row.payload.data.fingerprint === planFingerprint && row.payload.data.stage === 'devee'
      && row.payload.data.operation === operation)?.payload.data;
    check(checkpoint?.outcome === 'resolved' && checkpoint.job?.id === id
      && checkpoint.job.validationId === validationId, 'PROFORMA_PDF_DATE_PROVIDER_CHAIN_CHANGED');
  }
  return {
    receiptId: dateReceiptId,
    chainDigest: digest(chain.map(row => row.payload.recordHash)),
    validationJob: dateValidation,
    deploymentJob: dateDeployment,
    bundleDigest: dateBundle,
  };
}
