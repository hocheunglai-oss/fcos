import { isDigest, requireCondition as check } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';

const refusal = 'OUTLOOK_NOM_B_SANDBOX_EVIDENCE_REFUSED';
const source = '3dc467884e8f06c9fdbdbe3fbe15d9a8b77566c4';
const fingerprint = 'de502aff9b5fb53b8bcd248c70265882a852950950c9ec02bb3c0ac4271e3f16';
const releaseId = 'nom-b-qat-invoice-fixture-continuation-dec21';
const salesforceJobId = /^0Af[A-Za-z0-9]{15}$/u;

// Read the complete native chain for the exact reviewed Salesforce source; a
// caller-supplied receipt ID or terminal event alone is never sufficient.
export async function verifyCurrentNomBSandboxEvidence({ github, receipt }) {
  check(Number.isSafeInteger(receipt?.id) && receipt.id > 0 && isDigest(receipt.manifestHash), refusal);
  const scoped = { pages: path => github.pages(path), candidateSha: source };
  const journal = new DeploymentJournal({ github: scoped, releaseId, manifestHash: receipt.manifestHash, actorIds: [41898282] });
  const chain = await journal.read();
  const last = chain.at(-1), data = last?.payload?.data;
  check(last?.id === receipt.id && last.sha === source && last.payload.event === 'release.complete'
    && data?.state === 'salesforce_nom_b_schema_sandbox_verified' && data.candidateSha === source
    && data.fingerprint === fingerprint && data.controllerSha === '6e33789086de632ab2f0950ac61d2c7c4b09f801'
    && data.environment === 'fcos-salesforce-sandbox-release' && /^[a-f0-9]{40}$/u.test(data.dispatcherSha || '')
    && Number.isSafeInteger(data.runId) && data.runId > 0
    && [data.devee?.validation, data.devee?.deployment, data.qat?.validation, data.qat?.deployment]
      .every(jobId => salesforceJobId.test(jobId ?? ''))
    && data.mirror?.pullRequest === 9
    && /^[a-f0-9]{40}$/u.test(data.mirror?.commit || '') && pendingOperations(chain).length === 0
    && !chain.some(row => row.payload.data?.stage === 'production'), refusal);
  const run = await github.read('/repos/hocheunglai-oss/fcos/actions/runs/' + data.runId);
  check(run.id === data.runId && run.repository?.id === 1278654816 && run.run_attempt === 1
    && run.status === 'completed' && run.conclusion === 'success' && run.event === 'workflow_dispatch' && run.head_branch === 'main'
    && run.display_title === 'FCOS Salesforce metadata sandbox ' + receipt.manifestHash && run.head_sha === data.dispatcherSha
    && nativeWorkflowPath(run) === '.github/workflows/fcos-salesforce-metadata-release.yml'
    && run.actor?.id === 265701760 && run.triggering_actor?.id === 265701760, refusal);
  return { id: last.id, recordHash: last.payload.recordHash };
}
