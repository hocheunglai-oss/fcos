import { fcosConnectionIdentifier, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { digest, validateManifest, assertAuthorization } from '../scripts/lib/rapid-release/contract.mjs';
import { assertSmokeProof } from '../scripts/lib/rapid-release/engine.mjs';
import { validateChain } from '../scripts/lib/rapid-release/journal.mjs';

import { SALESFORCE_RELEASE_LIST_ENVIRONMENT, SALESFORCE_RELEASE_LIST_TASK } from '../scripts/lib/salesforce-release-list-evidence.mjs';

const repository = fcosConnectionIdentifier('github', 'Repository');
const mirror = fcosConnectionIdentifier('salesforce', 'Shared Salesforce repository');
const sha256 = /^[a-f0-9]{64}$/;
const deploymentId = /^dpl_[a-zA-Z0-9]+$/;
const jobId = /^0Af[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/;
const actionsUrl = id => `https://github.com/${repository}/actions/runs/${id}`;
const link = (label, url) => ({ label, url });

function appProjection(chain, target, manifest) {
  const first = (type, match = () => true) => chain.find(({ payload }) => payload.event === type && match(payload.data));
  const stage = first('stage.result', data => data?.outcome === 'applied')?.payload.data.result;
  const smoke = first('smoke.passed', data => data?.deploymentId === stage?.id)
    || first('prerequisites.smoke_passed', data => data?.deploymentId === stage?.id);
  if (!deploymentId.test(stage?.id || '') || !smoke || stage.sha !== target.revision || stage.buildId !== manifest.build.buildId) return null;
  assertSmokeProof(smoke.payload.data, manifest, stage);
  const result = {
    evidenceFingerprint: digest({ target: 'fcos', revision: target.revision, deploymentId: stage.id }),
    evidence: [link('Verified FCOS staging deployment', `https://vercel.com/${fcosConnectionIdentifier('vercel', 'Target')}/${stage.id}`)],
    approved: false, released: false,
  };
  const approval = first('approval.accepted')?.payload.data;
  if (!approval) return result;
  assertAuthorization(approval, manifest, stage, Date.parse(approval.approvedAt));
  result.approved = true;
  result.evidence.push(link('Production approval', actionsUrl(approval.runId)));
  const promoted = first('promote.result', data => data?.outcome === 'applied' && data.result?.id === stage.id);
  const live = first('live.passed', data => data?.passed === true && data.deploymentId === stage.id && data.buildId === stage.buildId && data.observationMs >= 300000);
  const complete = first('release.complete', data => data?.deploymentId === stage.id);
  const rollback = first('rollback.intent');
  result.released = !!(promoted && live && complete && !rollback
    && promoted.payload.sequence < live.payload.sequence && live.payload.sequence < complete.payload.sequence);
  return result;
}

function salesforceProjection(records, target, actors) {
  const verifiedJob = (data, stage) => {
    const org = fcosSalesforceEnvironment(stage);
    return data?.orgId === org.orgId && data.status === 'Succeeded' && data.checkOnly === false
      && data.rollbackOnError === true && jobId.test(data.jobId || '') && sha256.test(data.inventoryEvidenceSha256 || '')
      ? link(`${org.label} deployment ${data.jobId}`, `${org.instanceUrl}/lightning/setup/DeployStatus/home`) : null;
  };
  for (const record of records) {
    if (record.sha !== target.journalSha || !actors.has(record.creator?.id)
      || record.environment !== SALESFORCE_RELEASE_LIST_ENVIRONMENT || record.task !== SALESFORCE_RELEASE_LIST_TASK) continue;
    const { evidenceHash, ...receipt } = record.payload || {};
    if (receipt.schemaVersion !== 1 || receipt.sourceTreeHash !== target.revision || receipt.releaseId !== target.releaseId
      || digest(receipt) !== evidenceHash) continue;
    const devee = verifiedJob(receipt.devee, 'devee');
    const qat = verifiedJob(receipt.qat, 'qat');
    const publication = receipt.mirror;
    if (!devee || !qat || publication?.repository !== mirror || publication.sourceTreeHash !== target.revision
      || publication.deveeJobId !== receipt.devee.jobId || !/^[a-f0-9]{40}$/.test(publication.commit || '')) continue;
    const production = verifiedJob(receipt.production, 'production');
    const released = !!production && sha256.test(receipt.production.authorizationSha256 || '');
    const evidence = [devee, link('Verified shared mirror', `https://github.com/${mirror}/commit/${publication.commit}`), qat];
    if (released) evidence.push(production);
    return {
      evidenceFingerprint: digest({ target: 'salesforce', revision: target.revision, orgId: receipt.qat.orgId, jobId: receipt.qat.jobId }),
      evidence, approved: released, released,
    };
  }
  return null;
}

export function projectReleaseEvidence(records, target, allowedActors) {
  try {
    if (target.target === 'salesforce') return salesforceProjection(records, target, allowedActors);
    const sha = target.revision;
    const own = records.filter(record => record.payload?.releaseId === target.releaseId);
    if (!own.length || own.some(record => record.sha !== sha || !allowedActors.has(record.creator?.id)
      || record.environment !== 'fcos-release-journal-v1' || record.task !== 'fcos-release-journal')) return null;
    const chain = validateChain(own, own[0].payload.manifestHash, target.releaseId);
    const manifest = chain[0]?.payload.event === 'release.prepared' ? chain[0].payload.data.manifest : null;
    if (!manifest || validateManifest(manifest) !== chain[0].payload.manifestHash || manifest.candidate.sha !== sha
      || manifest.releaseId !== target.releaseId) return null;
    return appProjection(chain, target, manifest);
  } catch {
    return null;
  }
}

export function createReleaseEvidenceReader({ env = process.env, fetcher = fetch } = {}) {
  const credentials = env.FCOS_RELEASE_LIST_GITHUB_READ_TOKEN;
  const actors = new Set(String(env.FCOS_RELEASE_LIST_JOURNAL_ACTOR_IDS || '').split(',').map(Number).filter(id => Number.isSafeInteger(id) && id > 0));
  const reads = new Map();
  return async target => {
    const sha = target.target === 'salesforce' ? target.journalSha : target.revision;
    if (!credentials || !actors.size || !target.releaseId || !/^[a-f0-9]{40}$/.test(sha || '')) return null;
    const environment = target.target === 'salesforce' ? SALESFORCE_RELEASE_LIST_ENVIRONMENT : 'fcos-release-journal-v1';
    const key = `${environment}:${sha}`;
    if (!reads.has(key)) reads.set(key, (async () => {
      try {
        const records = [];
        for (let page = 1; page <= 5; page += 1) {
          const query = new URLSearchParams({ environment, sha, page: String(page), per_page: '100' });
          const response = await fetcher(`https://api.github.com/repos/${repository}/deployments?${query}`, {
            headers: { Authorization: `Bearer ${credentials}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' },
            redirect: 'error', signal: AbortSignal.timeout(3500),
          });
          if (!response.ok) return [];
          const batch = await response.json();
          if (!Array.isArray(batch)) return [];
          records.push(...batch);
          if (!response.headers.get('link')?.includes('rel="next"')) return records;
        }
        return [];
      } catch {
        return [];
      }
    })());
    return projectReleaseEvidence(await reads.get(key), target, actors);
  };
}
