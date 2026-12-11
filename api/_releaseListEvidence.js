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

// The protected schema-free Salesforce runner records verified sandbox jobs
// directly in the native release journal. Its reviewed fingerprint binds the
// full metadata tree, manifest and per-org inventories.
function nativeSalesforceProjection(chain, target) {
  const initial = chain[0]?.payload;
  const anchor = initial?.data;
  if (initial?.event !== 'release.prepared' || anchor?.candidateSha !== target.journalSha
    || anchor.fingerprint !== target.revision || anchor.environment !== 'fcos-salesforce-sandbox-release'
    || !sha256.test(anchor.ownerDigest || '') || !/^[a-f0-9]{40}$/.test(anchor.controllerSha || '')) return null;
  const scopeMatches = data => data?.fingerprint === target.revision && data.candidateSha === target.journalSha
    && data.controllerSha === anchor.controllerSha && sha256.test(data.ownerDigest || '')
    && Number.isSafeInteger(data.runId) && data.runId > 0;
  const sandbox = chain.find(({ payload }) => payload.event === 'release.waiting'
    && payload.data?.state === 'salesforce_metadata_awaiting_production' && scopeMatches(payload.data));
  if (!sandbox) return null;
  const data = sandbox.payload.data;
  if (data.runId !== anchor.runId || data.environment !== anchor.environment
    || !/^[a-f0-9]{40}$/.test(data.mirror?.commit || '') || !Number.isSafeInteger(data.mirror?.pullRequest)
    || data.mirror.pullRequest < 1 || data.devee?.packageSha256 !== data.qat?.packageSha256) return null;

  const checkpoint = (stage, operation, until) => chain.slice(0, until).findLast(({ payload }) => payload.event === 'salesforce.checkpoint'
    && payload.data?.fingerprint === target.revision && payload.data.stage === stage && payload.data.operation === operation)?.payload;
  function verifyStage(stage, receipt, until) {
    if (!jobId.test(receipt?.deploymentJob || '') || !jobId.test(receipt?.validationJob || '') || receipt.deploymentJob === receipt.validationJob
      || ![receipt.inventoryDigest, receipt.packageSha256, receipt.deploymentReportDigest, receipt.validationReportDigest].every(hash => sha256.test(hash || ''))) return null;
    const validated = checkpoint(stage, 'validation', until);
    const deployed = checkpoint(stage, 'deployment', until);
    if (validated?.data.outcome !== 'resolved' || deployed?.data.outcome !== 'resolved' || validated.data.validationTerminal
      || validated.sequence >= deployed.sequence || validated.data.job?.id !== receipt.validationJob
      || validated.data.job.packageSha256 !== receipt.packageSha256 || deployed.data.job?.id !== receipt.deploymentJob
      || deployed.data.job.validationId !== receipt.validationJob) return null;
    const org = fcosSalesforceEnvironment(stage);
    return { validated: validated.sequence, deployed: deployed.sequence, evidence: link(`${org.label} deployment ${receipt.deploymentJob}`, `${org.instanceUrl}/lightning/setup/DeployStatus/home`) };
  }
  const until = sandbox.payload.sequence;
  const devee = verifyStage('devee', data.devee, until);
  const qat = verifyStage('qat', data.qat, until);
  const publication = checkpoint('shared_mirror', 'publication', until);
  if (!devee || !qat || publication?.data.outcome !== 'resolved'
    || publication.data.mirror?.commit !== data.mirror.commit || publication.data.mirror.pullRequest !== data.mirror.pullRequest
    || devee.deployed >= publication.sequence || publication.sequence >= qat.validated) return null;

  const evidence = [devee.evidence, link('Verified shared mirror', `https://github.com/${mirror}/commit/${data.mirror.commit}`),
    qat.evidence, link('Protected sandbox workflow', actionsUrl(data.runId))];
  const live = chain.find(({ payload }) => payload.event === 'release.complete' && payload.data?.state === 'salesforce_metadata_live'
    && payload.data.environment === 'fcos-production-release' && payload.data.sandboxReceiptId === sandbox.id && scopeMatches(payload.data));
  const production = live && live.payload.sequence > until
    && live.payload.data.production?.packageSha256 === data.qat.packageSha256
    && live.payload.data.mirror?.commit === data.mirror.commit
    ? verifyStage('production', live.payload.data.production, live.payload.sequence) : null;
  if (production) evidence.push(production.evidence, link('Protected Production workflow', actionsUrl(live.payload.data.runId)));
  return {
    evidenceFingerprint: digest({ target: 'salesforce', revision: target.revision,
      orgId: fcosSalesforceEnvironment('qat').orgId, jobId: data.qat.deploymentJob }),
    evidence, approved: !!production, released: !!production,
  };
}

export function projectReleaseEvidence(records, target, allowedActors) {
  try {
    const salesforce = target.target === 'salesforce';
    if (salesforce) {
      const published = salesforceProjection(records, target, allowedActors);
      if (published) return published;
    }
    const sha = salesforce ? target.journalSha : target.revision;
    const own = records.filter(record => record.environment === 'fcos-release-journal-v1'
      && record.payload?.releaseId === target.releaseId);
    if (!own.length || own.some(record => record.sha !== sha || !allowedActors.has(record.creator?.id)
      || record.environment !== 'fcos-release-journal-v1' || record.task !== 'fcos-release-journal')) return null;
    const chain = validateChain(own, own[0].payload.manifestHash, target.releaseId);
    if (salesforce) return nativeSalesforceProjection(chain, target);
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
  function read(sha, environment) {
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
    return reads.get(key);
  }
  return async target => {
    const salesforce = target.target === 'salesforce';
    const sha = salesforce ? target.journalSha : target.revision;
    if (!credentials || !actors.size || !target.releaseId || !/^[a-f0-9]{40}$/.test(sha || '')) return null;
    const environments = salesforce ? [SALESFORCE_RELEASE_LIST_ENVIRONMENT, 'fcos-release-journal-v1'] : ['fcos-release-journal-v1'];
    const records = await Promise.all(environments.map(environment => read(sha, environment)));
    return projectReleaseEvidence(records.flat(), target, actors);
  };
}
