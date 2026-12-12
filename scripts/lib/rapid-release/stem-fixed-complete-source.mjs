import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { main as completeSalesforceRelease } from '../../deploy-salesforce-environments.mjs';
import { cliSalesforceProvider } from '../../deploy-salesforce-reviewed-manifest.mjs';
import { digest, requireCondition } from './contract.mjs';
import { githubClient } from './providers.mjs';
import { authenticateHostedSalesforce } from './salesforce-hosted-auth.mjs';
import { stemFixedValidation } from './stem-fixed-devee-preparation.mjs';
import { verifyStemFixedPreparation } from './stem-fixed-preparation-receipt.mjs';
import { restoreStemFixedPromotionState } from './stem-fixed-promotion-state.mjs';
import { verifyStemFixedBundle } from './stem-fixed-bundle-readback.mjs';
import { retainsStaffPaymentReporter } from './trade-fx-runtime-profile.mjs';

export async function applyReviewedPrerequisites({
  manifest, approval, env, salesforce, salesforceCandidateDirectory, plan,
}) {
  const { fingerprint, sourceTreeHash } = stemFixedValidation;
  requireCondition(retainsStaffPaymentReporter(manifest) && plan.salesforceFingerprint === fingerprint
    && plan.salesforceSourceTreeHash === sourceTreeHash && Number.isSafeInteger(plan.stemFixedMirrorReceiptId)
    && plan.stemFixedMirrorReceiptId > 0 && approval.nativeReviewVerified === true && approval.manifestHash === digest(manifest)
    && typeof salesforce?.ownership?.assert === 'function' && typeof salesforce?.journal?.readCheckpoints === 'function',
  'STEM_FIXED_PROMOTION_SCOPE_INVALID');
  const qat = fcosSalesforceEnvironment('qat'), production = fcosSalesforceEnvironment('production');
  await salesforce.ownership.assert({ fingerprint, stage: qat.key, orgId: qat.orgId, operation: 'validation' });
  const github = githubClient({ token: env.GITHUB_TOKEN, candidateSha: manifest.candidate.sha, actions: true });
  const preparation = await verifyStemFixedPreparation({
    github, manifest, handoverId: Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID),
  });
  requireCondition(preparation.mirrorReceiptId === plan.stemFixedMirrorReceiptId
    && preparation.sourceTreeHash === sourceTreeHash, 'STEM_FIXED_PROMOTION_PREPARATION_MISMATCH');
  const keyDirectory = mkdtempSync(join(tmpdir(), 'fcos-stem-fixed-promotion-jwt-'));
  let commandEnvironment;
  try {
    commandEnvironment = authenticateHostedSalesforce({ directory: keyDirectory, cwd: salesforceCandidateDirectory, env });
  } finally {
    rmSync(keyDirectory, { recursive: true, force: true });
  }
  const native = cliSalesforceProvider({ cwd: salesforceCandidateDirectory, commandEnvironment });
  const state = await restoreStemFixedPromotionState({
    preparation, checkpoints: await salesforce.journal.readCheckpoints(),
    readNativeJob(environment, jobId) {
      native.verifyIdentity(environment);
      return native.report(environment, jobId);
    },
  });
  const bundleProof = new Map();
  const promoted = await completeSalesforceRelease(['--complete-owned-tree', '--resume'], {
    resumePrepared: {
      candidateDirectory: salesforceCandidateDirectory,
      fingerprint, sourceTreeHash, state, adapter: salesforce, testedSandboxDeployment: true,
      expectedMirrorHead: { pullRequest: preparation.mirrorPullRequest, commit: preparation.mirrorCommit },
      verifyDeployment({ environment, sourceRoot }) {
        native.verifyIdentity(environment);
        bundleProof.set(environment.key, verifyStemFixedBundle({ environment, sourceRoot, commandEnvironment }));
      },
      async authorizeProduction(releasePlan) {
        const receipt = await salesforce.ownership.assert({
          fingerprint, stage: production.key, orgId: production.orgId, operation: 'deployment',
        });
        requireCondition(releasePlan.fingerprint === fingerprint && releasePlan.binding.sourceTreeHash === sourceTreeHash,
          'STEM_FIXED_PROMOTION_AUTHORIZATION_MISMATCH');
        return {
          productionMutation: true, fingerprint, manifestSha256: releasePlan.binding.manifestSha256,
          sourceTreeHash, orgIds: releasePlan.binding.orgIds, authorizedBy: approval.reviewer,
          evidence: digest({ approval, receiptId: receipt.receiptId }), expiresAt: receipt.expiresAt,
        };
      },
    },
  });
  requireCondition(promoted?.mode === 'complete-source-promoted' && promoted.sourceTreeHash === sourceTreeHash
    && promoted.environments?.devee?.deployment?.jobId === preparation.deploymentJobId
    && [qat, production].every(environment => promoted.environments?.[environment.key]?.deployment?.status === 'Succeeded')
    && promoted.finalMirror?.commit === preparation.mirrorCommit
    && ['devee', 'qat', 'production'].every(stage => bundleProof.has(stage)),
  'STEM_FIXED_PROMOTION_RESULT_UNVERIFIED');
  const completedOperations = [qat, production].flatMap(environment =>
    ['validation', 'deployment'].map(operation => ({
      operationId: 'salesforce:' + environment.key + ':' + operation,
      evidenceDigest: digest({ job: promoted.environments[environment.key][operation], bundleReadback: bundleProof.get(environment.key) }), verified: true, intentRecorded: true,
    })));
  return { passed: true, manifestHash: digest(manifest), backwardCompatible: true, completedOperations,
    salesforce: { order: 'devee-mirror-qat-production', mirrorVerified: true, sourceTreeHash, fingerprint } };
}
