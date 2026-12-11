import { fcosConnectionIdentifier } from '../../config/fcosConnections.js';
import { digest } from './rapid-release/contract.mjs';

export const SALESFORCE_RELEASE_LIST_ENVIRONMENT = 'fcos-salesforce-release-evidence-v1';
export const SALESFORCE_RELEASE_LIST_TASK = 'fcos-salesforce-release-evidence';

// Called only after the reviewed runner has re-read every required native
// deployment, verified the current org inventories and checked the DEVEE mirror.
export function salesforceReleaseListReceipt({ plan, stages, inventories, authorizationSha256 = null }) {
  const releaseId = plan.fingerprint;
  const sourceTreeHash = plan.binding.sourceTreeHash;
  const publication = stages.shared_mirror.publication.result;
  const job = environment => {
    const deployment = stages[environment].deployment;
    return { orgId: deployment.orgId, jobId: deployment.jobId, status: deployment.status,
      checkOnly: deployment.checkOnly, rollbackOnError: deployment.rollbackOnError,
      inventoryEvidenceSha256: inventories[environment].evidenceSha256 };
  };
  const evidence = {
    schemaVersion: 1, releaseId, sourceTreeHash, devee: job('devee'), qat: job('qat'),
    mirror: { repository: publication.repository, commit: publication.commit,
      sourceTreeHash: publication.sourceTreeHash, deveeJobId: publication.sourceDeploymentJobId },
    ...(authorizationSha256 ? { production: { ...job('production'), authorizationSha256 } } : {}),
  };
  return { ...evidence, evidenceHash: digest(evidence) };
}

// The adapter supplies the existing authenticated deployment journal client.
export function createSalesforceReleaseListPublisher({ github, sha }) {
  const repository = fcosConnectionIdentifier('github', 'Repository');
  if (!/^[a-f0-9]{40}$/.test(sha)) throw new Error('Release List publication requires an exact repository commit.');
  return async payload => {
    const { repo } = await github.identity();
    if (repo.full_name !== repository) throw new Error('Release List publication repository mismatch.');
    const route = `/repos/${repository}/deployments`;
    const query = `${route}?environment=${SALESFORCE_RELEASE_LIST_ENVIRONMENT}&sha=${sha}&per_page=100`;
    const existing = await github.pages(query);
    if (existing.some(record => record.task === SALESFORCE_RELEASE_LIST_TASK && record.payload?.evidenceHash === payload.evidenceHash)) return;
    await github.write(route, { ref: sha, auto_merge: false, required_contexts: [],
      environment: SALESFORCE_RELEASE_LIST_ENVIRONMENT, task: SALESFORCE_RELEASE_LIST_TASK,
      production_environment: false, transient_environment: false, payload });
  };
}
