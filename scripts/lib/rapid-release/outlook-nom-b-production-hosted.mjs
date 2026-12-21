import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { FCOS_CONNECTION_POLICY, fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { assertReviewedInputsUnchanged, cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { assertSharedMirrorHead, executeSharedMirror } from '../../sync-salesforce-shared-repository.mjs';
import { requireCondition as check, targets } from './contract.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { assertSalesforceSandboxAvailable, salesforceSandboxEvidenceProof } from './salesforce-metadata-release-plan.mjs';
import { readNomBProductionSandbox } from './outlook-nom-b-production-evidence.mjs';
import { assertNomBProductionFilingDisabled, verifyNomBProductionOutlook } from './outlook-nom-b-production-pilot-proof.mjs';
import { applyNomBProduction } from './outlook-nom-b-production-apply.mjs';

const policy = FCOS_CONNECTION_POLICY.providers.find(item => item.id === 'salesforce');

export async function readNomBProductionPrerequisites({ github, scope, journal }) {
  check(scope.phase === 'production' && scope.nomBProduction, 'SALESFORCE_NOM_B_PRODUCTION_PHASE_REQUIRED');
  const base = '/repos/' + targets().repository;
  const [sandbox, outlook, records] = await Promise.all([
    readNomBProductionSandbox({ github }), verifyNomBProductionOutlook(github),
    github.pages(base + '/deployments?environment=fcos-release-journal-v1&sha=' + scope.candidateSha + '&per_page=100'),
    assertNomBProductionFilingDisabled(scope), journal.assertNoUnresolvedOtherRelease(),
  ]);
  assertSalesforceSandboxAvailable(records, scope);
  return { sandbox, outlook };
}

export async function runNomBProductionHosted({ env, cwd, source, ownership, scope, journal, evidenceOnly, verifyInventories }) {
  const { github, runId, dispatcherSha, assertOwner } = ownership;
  const { candidate, plan } = source;
  const chain = await journal.read();
  check(!chain.some(row => row.payload.event === 'release.complete')
    && (!evidenceOnly || chain.length === 0), 'SALESFORCE_NOM_B_PRODUCTION_ORIGINAL_RUN_EXISTS');
  const evidence = await readNomBProductionPrerequisites({ github, scope, journal });
  const proof = salesforceSandboxEvidenceProof({ scope, sandbox: evidence, ownership });
  if (!evidenceOnly) check(env.FCOS_METADATA_SANDBOX_EVIDENCE === proof, 'SALESFORCE_METADATA_RELEASE_SANDBOX_EVIDENCE_CHANGED');

  const directory = mkdtempSync(join(env.RUNNER_TEMP, 'fcos-nom-b-production-'));
  try {
    const auth = authenticateHostedSalesforce({ directory, cwd, env: { ...env, HOME: directory }, sandboxOnly: evidenceOnly });
    const unchanged = () => assertReviewedInputsUnchanged(plan, { cwd: candidate, policy });
    const { mirror, devee, qat } = evidence.sandbox.data;
    const mirrorHead = () => assertSharedMirrorHead({ pullRequest: mirror.pullRequest, commit: mirror.commit });
    const mirrorBytes = () => {
      const result = executeSharedMirror({
        mode: 'check', metadataRoot: join(candidate, policy.publication.sourceRoot),
        proofResolver: actual => {
          check(actual.sourceTreeHash === scope.ownedSourceSha256, 'SALESFORCE_NOM_B_PRODUCTION_MIRROR_SOURCE_CHANGED');
          return { sourceTreeHash: scope.ownedSourceSha256, releaseMode: 'reviewed-composite-devee-inventory-v1',
            deploymentJobId: devee.deployment };
        },
        assertPublicationCurrent: unchanged,
        expectedHead: { commit: mirror.commit, pullRequest: mirror.pullRequest },
      });
      check(result.commit === mirror.commit && result.pullRequest?.number === mirror.pullRequest,
        'SALESFORCE_NOM_B_PRODUCTION_MIRROR_HEAD_CHANGED');
    };
    await verifyInventories({ candidate, plan, auth, installed: true, prepare: mirrorBytes,
      ...(evidenceOnly && { nomBSandbox: evidence.sandbox.data }) });
    unchanged();
    await assertNomBProductionFilingDisabled(scope);
    if (evidenceOnly) return { proof, candidate: scope.candidateSha, manifestHash: scope.manifestHash,
      sandboxReceiptId: scope.sandboxReceiptId, mirror, devee: devee.deployment, qat: qat.deployment };

    const own = async () => { unchanged(); return assertOwner(); };
    const productionOrg = fcosSalesforceEnvironment('production');
    const zeroRows = (query, tooling = false) => {
      const result = JSON.parse(execFileSync('sf', ['data', 'query', '--target-org', productionOrg.alias,
        ...(tooling ? ['--use-tooling-api'] : []), '--query', query, '--json'],
      { cwd, env: auth, encoding: 'utf8', timeout: 20000, maxBuffer: 1 << 20, stdio: ['ignore', 'pipe', 'pipe'] }));
      check(result.status === 0 && result.result?.done === true && result.result.totalSize === 0
        && result.result.records?.length === 0, 'SALESFORCE_NOM_B_PRODUCTION_ACCESS_OR_DEPLOYMENT_CHANGED');
    };
    const noOtherDeployment = () => zeroRows(
      "SELECT Id FROM DeployRequest WHERE Status NOT IN ('Succeeded','Failed','Canceled','SucceededPartial') LIMIT 2", true);
    const access = ({ phase }) => {
      zeroRows("SELECT Id FROM PermissionSetAssignment WHERE PermissionSet.Name = 'FCOS_Nomination_Filing' LIMIT 1");
      if (phase === 'before') {
        zeroRows("SELECT QualifiedApiName FROM EntityDefinition WHERE QualifiedApiName IN ('FCOS_NomB_Pilot_Scope__c','FCOS_Nomination_Filing__c') LIMIT 2");
      } else {
        zeroRows('SELECT Id FROM FCOS_NomB_Pilot_Scope__c LIMIT 1');
        zeroRows('SELECT Id FROM FCOS_Nomination_Filing__c LIMIT 1');
      }
    };
    const provider = cliSalesforceProvider({ cwd: candidate, policy, commandEnvironment: auth });
    const state = { runId, dispatcherSha, controllerSha: scope.controllerSha, candidateSha: scope.candidateSha,
      fingerprint: scope.reviewedFingerprint, environment: scope.decision.environment,
      adoptedSandboxReceiptId: evidence.sandbox.id, outlookReceiptId: evidence.outlook.receiptId };
    if (!chain.length) {
      await journal.append('release.prepared', { ...state, ownerDigest: await own() }, { expectedPreviousHash: null });
    }
    const production = await applyNomBProduction({ scope, plan, provider, journal, runId, assertOwner: own,
      verifyMirror: mirrorHead, assertFilingDisabled: () => assertNomBProductionFilingDisabled(scope),
      assertAccessUnchanged: access, assertNoOtherDeployment: noOtherDeployment });
    mirrorBytes();
    await assertNomBProductionFilingDisabled(scope);
    const completed = await journal.read();
    return journal.append('release.complete', { ...state, state: 'salesforce_nom_b_production_verified',
      mirror, production, filingDisabled: true, ownerDigest: await own() },
    { expectedPreviousHash: completed.at(-1)?.payload.recordHash });
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
}
