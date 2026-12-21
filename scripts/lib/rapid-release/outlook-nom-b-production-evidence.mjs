import { requireCondition as check } from './contract.mjs';
import { DeploymentJournal, pendingOperations } from './journal.mjs';
import { nativeWorkflowPath } from './providers.mjs';

export const nomBProductionEvidence = Object.freeze({
  candidateSha: '3dc467884e8f06c9fdbdbe3fbe15d9a8b77566c4',
  sandboxReceiptId: 8732773744,
  sandboxRunId: 50844342657,
  sandboxManifestHash: 'c350499ff794b3ded2b4b7738bb19062e363ec7d9275cd3dbea83b612cdf3840',
  sandboxRecordHash: '0a50ff7ff782b1c9deb7758a59b10034eba659b030f638a4856604658e0874fb',
  controllerSha: '6e33789086de632ab2f0950ac61d2c7c4b09f801',
  dispatcherSha: '1108f0ff35744107272db7eb8d6052275a4b1c8e',
  mirrorCommit: '2171b87338707a86d88216760954f2b5bdd082da',
  liveAppSha: 'bdfa3d053388bba5ddc9f11db32d8350966990ba',
  releaseId: 'nom-b-salesforce-production-dec21',
  sourceSandboxReleaseId: 'nom-b-qat-invoice-fixture-continuation-dec21',
});
const pin = nomBProductionEvidence;
const refusal = 'OUTLOOK_NOM_B_PRODUCTION_SANDBOX_EVIDENCE_REFUSED';
const fingerprint = 'de502aff9b5fb53b8bcd248c70265882a852950950c9ec02bb3c0ac4271e3f16';

// This checks receipt contents, not the live org, mirror, account, or production state.
export function assertNomBProductionReceiptContents(data, run) {
  check(data?.state === 'salesforce_nom_b_schema_sandbox_verified'
    && data.candidateSha === pin.candidateSha && data.fingerprint === fingerprint
    && data.controllerSha === pin.controllerSha && data.runId === pin.sandboxRunId
    && data.environment === 'fcos-salesforce-sandbox-release'
    && data.dispatcherSha === pin.dispatcherSha
    && data.adopted?.originalClosure === 8699342131
    && data.adopted?.deveeBridge === '0AfHF000007Qpaj0AC'
    && data.adopted?.qatBootstrap === '0AfBh000006t837KAA'
    && data.adopted?.qatDiagnostic === '0AfBh000006tKM3KAM'
    && data.devee?.bootstrap === '0AfHF000007QZz00AG'
    && data.devee?.validation === '0AfHF000007RFLW0A4'
    && data.devee?.deployment === '0AfHF000007REME0A4'
    && data.qat?.bootstrap === '0AfBh000006t837KAA'
    && data.qat?.validation === '0AfBh000006tT2jKAE'
    && data.qat?.deployment === '0AfBh000006tTIrKAM'
    && data.mirror?.pullRequest === 9 && data.mirror?.commit === pin.mirrorCommit, refusal);
  check(run?.id === pin.sandboxRunId && run.repository?.id === 1278654816
    && run.run_attempt === 1 && run.status === 'completed' && run.conclusion === 'success'
    && run.event === 'workflow_dispatch' && run.head_branch === 'main'
    && run.display_title === 'FCOS Salesforce metadata sandbox ' + pin.sandboxManifestHash
    && run.head_sha === data.dispatcherSha
    && nativeWorkflowPath(run) === '.github/workflows/fcos-salesforce-metadata-release.yml'
    && run.actor?.id === 265701760 && run.triggering_actor?.id === 265701760, refusal);
}

export async function readNomBProductionSandbox({ github }) {
  const scoped = { pages: path => github.pages(path), candidateSha: pin.candidateSha };
  const journal = new DeploymentJournal({ github: scoped, releaseId: pin.sourceSandboxReleaseId,
    manifestHash: pin.sandboxManifestHash, actorIds: [41898282] });
  const chain = await journal.read();
  const last = chain.at(-1);
  check(last?.id === pin.sandboxReceiptId && last.sha === pin.candidateSha
    && last.payload.event === 'release.complete' && last.payload.recordHash === pin.sandboxRecordHash
    && chain.every(row => row.sha === pin.candidateSha)
    && pendingOperations(chain).length === 0
    && !chain.some(row => row.payload.data?.stage === 'production'
      || ['promote.intent', 'promote.result', 'production.activated'].includes(row.payload.event)), refusal);
  const run = await github.read('/repos/hocheunglai-oss/fcos/actions/runs/' + pin.sandboxRunId);
  assertNomBProductionReceiptContents(last.payload.data, run);
  return { id: last.id, recordHash: last.payload.recordHash, manifestHash: pin.sandboxManifestHash,
    runId: pin.sandboxRunId, data: last.payload.data };
}
