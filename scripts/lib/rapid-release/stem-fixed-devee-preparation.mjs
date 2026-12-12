import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { completeOwnedSalesforcePlan, main as completeSalesforceRelease } from '../../deploy-salesforce-environments.mjs';
import { preflightSharedMirrorPublication, sourceInventory } from '../../sync-salesforce-shared-repository.mjs';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { requireCondition } from './contract.mjs';
import { createDeveeCompleteSourceAdapter } from './devee-complete-source-adapter.mjs';
import { materializeStemFixedSource } from './stem-fixed-source.mjs';
import { verifyStemFixedBundle } from './stem-fixed-bundle-readback.mjs';

export const stemFixedValidation = Object.freeze({
  // The original DEVEE job checked these exact bytes in the same sandbox.
  // Bind its adoption to the protected controller's current mirror policy.
  fingerprint: '726df06a794b212d1ea538091b8cfa4fc5b4e2bd4c5e3e08f755afe9167ef904',
  orgId: fcosSalesforceEnvironment('devee').orgId,
  sourceTreeHash: '689d922f7c21b9f60cf9551f897b2158b65172723a691b4ba27ad2f00c883e82',
  jobId: '0AfHF000007NIeY0AW',
  testLevel: 'RunLocalTests',
});

const expectedMirrorHead = Object.freeze({
  pullRequest: 9,
  commit: '62d731f1800fe927914e56801021bcc0bc3bba44',
});

// The protected caller supplies native admission and the release journal. Only
// Salesforce source is unpacked from the application. The controller executes
// its own scripts and stores state outside that unpacked tree.
export async function prepareStemFixedDevee({
  controllerDirectory, runId, attempt, verifyExecution, journal, commandEnvironment,
}) {
  requireCondition(typeof verifyExecution === 'function', 'STEM_FIXED_PROTECTED_EXECUTION_REQUIRED');
  const validation = stemFixedValidation;
  const adapter = createDeveeCompleteSourceAdapter({
    fingerprint: validation.fingerprint, orgId: validation.orgId, validationJobId: validation.jobId,
    runId, attempt, verifyExecution, readValidationReceipt: () => validation, journal,
  });
  await adapter.ownership.assert({
    fingerprint: validation.fingerprint, orgId: validation.orgId, stage: 'devee', operation: 'deployment',
  });

  await withCandidateSource(controllerDirectory, async ({ candidateDirectory }) => {
    preflightSharedMirrorPublication(expectedMirrorHead);
    await completeSalesforceRelease(['--complete-owned-tree', '--stop-after', 'shared-publication', '--resume'], {
      prepareDevee: {
        candidateDirectory, fingerprint: validation.fingerprint, sourceTreeHash: validation.sourceTreeHash,
        adapter, expectedMirrorHead, testedSandboxDeployment: true,
        verifyDeployment: ({ environment, sourceRoot }) => verifyStemFixedBundle({ environment, sourceRoot, commandEnvironment }),
      },
    });
  });
}

export async function withCandidateSource(controllerDirectory, work) {
  const candidate = materializeStemFixedSource(controllerDirectory);
  const candidateDirectory = mkdtempSync(join(tmpdir(), 'fcos-stem-fixed-devee-'));
  try {
    const archive = execFileSync('git', ['archive', candidate.sha, '--', 'sfdx-project.json', 'force-app/main/default'], {
      cwd: controllerDirectory, maxBuffer: 64 * 1024 * 1024,
      env: { PATH: process.env.PATH, HOME: process.env.HOME, GIT_NO_REPLACE_OBJECTS: '1' },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    execFileSync('tar', ['-xf', '-', '-C', candidateDirectory], {
      input: archive, stdio: ['pipe', 'pipe', 'pipe'],
    });

    return await work({ candidate, candidateDirectory });
  } finally {
    rmSync(candidateDirectory, { recursive: true, force: true });
  }
}

export function qualifyStemFixedDeveeSource(controllerDirectory) {
  return withCandidateSource(controllerDirectory, ({ candidate, candidateDirectory }) => {
    const { sourceTreeHash } = sourceInventory(join(candidateDirectory, 'force-app/main/default'));
    requireCondition(sourceTreeHash === stemFixedValidation.sourceTreeHash, 'STEM_FIXED_SOURCE_INVENTORY_CHANGED');
    requireCondition(completeOwnedSalesforcePlan(sourceTreeHash).fingerprint === stemFixedValidation.fingerprint,
      'STEM_FIXED_PROTECTED_PLAN_FINGERPRINT_CHANGED');
    return candidate;
  });
}
