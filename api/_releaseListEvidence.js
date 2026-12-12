import { fcosConnectionIdentifier, fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { canonical, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { assertPublicPayload, EVENT_TYPES } from '../scripts/lib/rapid-release/journal.mjs';

import { SALESFORCE_RELEASE_LIST_ENVIRONMENT, SALESFORCE_RELEASE_LIST_TASK } from '../scripts/lib/salesforce-release-list-evidence.mjs';

const repository = fcosConnectionIdentifier('github', 'Repository');
const mirror = fcosConnectionIdentifier('salesforce', 'Shared Salesforce repository');
const sha256 = /^[a-f0-9]{64}$/;
const deploymentId = /^dpl_[a-zA-Z0-9]+$/;
const jobId = /^0Af[a-zA-Z0-9]{12}(?:[a-zA-Z0-9]{3})?$/;
const actionsUrl = id => `https://github.com/${repository}/actions/runs/${id}`;
const link = (label, url) => ({ label, url });

// The running application can predate the controller that wrote these records.
// Project the stable v1 evidence envelope without re-running an older admission policy.
const projectedEvents = new Set([...EVENT_TYPES, 'approval.reconfirmed', 'prerequisites.database_submitting',
  'production.activated', 'label.publish_requested', 'label.published', 'release.terminated',
  'trade_fx.reporting_readiness', 'trade_fx.live_readiness', 'trade_fx.entry_activation.intent',
  'trade_fx.entry_activation.result', 'trade_fx.reporting_grant.intent', 'trade_fx.reporting_grant.result',
  'trade_fx.staff_grants.intent', 'trade_fx.staff_grants.result', 'trade_fx.finance_wait', 'trade_fx.cash_witness_verified',
  'staff_payment.schedule.intent', 'staff_payment.schedule.result', 'staff_payment.enable.intent',
  'staff_payment.enable.result', 'staff_payment.cutover_verified', 'signing_setup.intent', 'signing_setup.result',
  'signing_provider.intent', 'signing_provider.result']);

function chainForProjection(records, releaseId) {
  const manifestHash = records[0]?.payload.manifestHash;
  if (!sha256.test(manifestHash || '')) return [];
  const byHash = new Map();
  for (const record of records) {
    const { recordHash, ...content } = record.payload;
    if (content.kind !== 'fcos_rapid_release_event' || content.schemaVersion !== 1
      || content.releaseId !== releaseId || content.manifestHash !== manifestHash
      || !projectedEvents.has(content.event) || digest(content) !== recordHash) return [];
    assertPublicPayload(record.payload);
    if (byHash.has(recordHash) && canonical(byHash.get(recordHash).payload) !== canonical(record.payload)) return [];
    if (!byHash.has(recordHash)) byHash.set(recordHash, record);
  }
  const chain = [...byHash.values()].sort((a, b) => a.payload.sequence - b.payload.sequence);
  return chain.every(({ payload }, index) => payload.sequence === index
    && payload.previousHash === (chain[index - 1]?.payload.recordHash ?? null)) ? chain : [];
}

function validAppManifest(manifest, manifestHash, target) {
  const candidate = manifest?.candidate;
  const previous = manifest?.previous;
  const selection = manifest?.selection;
  const modules = selection?.modules;
  const pinned = targets();
  return manifest?.contract === 'fcos-rapid-release/v1' && manifest.schemaVersion === 1
    && manifest.releaseId === target.releaseId && candidate?.sha === target.revision
    && /^[a-f0-9]{40}$/.test(manifest.controllerSha || '') && /^[a-f0-9]{40}$/.test(previous?.sha || '')
    && deploymentId.test(previous?.deploymentId || '') && sha256.test(candidate?.sourceDigest || '')
    && sha256.test(candidate?.lockDigest || '') && sha256.test(manifest.build?.buildId || '')
    && typeof selection?.normalRole === 'boolean' && Array.isArray(modules) && modules.length > 0
    && modules.every(name => typeof name === 'string' && /^[a-z][a-z0-9_]{0,60}$/.test(name))
    && new Set(modules).size === modules.length && manifest.authorization?.financialAuthority === false
    && Object.entries(pinned).every(([key, value]) => Object.hasOwn(manifest.targets || {},key)
      && canonical(manifest.targets[key]) === canonical(value))
    && digest(manifest) === manifestHash;
}

function validAppApproval(approval, manifest, stage, hash) {
  return approval.manifestHash === hash && approval.candidateSha === manifest.candidate.sha
    && approval.buildId === manifest.build.buildId && approval.deploymentId === stage.id
    && approval.previousDeploymentId === manifest.previous.deploymentId && approval.environment === 'fcos-production-release'
    && approval.reviewer === targets().account && approval.nativeReviewVerified === true
    && Number.isSafeInteger(approval.runId) && approval.runId > 0 && Number.isFinite(Date.parse(approval.approvedAt));
}

function stagingOrigin(value) {
  const project = fcosConnectionIdentifier('vercel', 'Project');
  const team = fcosConnectionIdentifier('vercel', 'Team');
  const prefix = `https://${project}-`;
  const suffix = `-${team}.vercel.app`;
  return typeof value === 'string' && value.startsWith(prefix) && value.endsWith(suffix)
    && /^[a-z0-9]{9}$/.test(value.slice(prefix.length, -suffix.length)) ? value : null;
}

function appProjection(chain, target, manifest) {
  const first = (type, match = () => true) => chain.find(({ payload }) => payload.event === type && match(payload.data));
  const stageRecord = first('stage.result', data => data?.outcome === 'applied')?.payload;
  const stage = stageRecord?.data.result;
  const smoke = first('smoke.passed', data => data?.deploymentId === stage?.id)
    || first('prerequisites.smoke_passed', data => data?.deploymentId === stage?.id);
  if (!deploymentId.test(stage?.id || '') || !smoke || stage.sha !== target.revision || stage.buildId !== manifest.build.buildId) return null;
  const stageProof = smoke.payload.data;
  if (stageRecord.sequence >= smoke.payload.sequence || stageProof.passed !== true
    || stageProof.buildId !== manifest.build.buildId || stageProof.login !== true
    || stageProof.restrictedAccess !== true || stageProof.businessWrites !== 0
    || !Array.isArray(stageProof.modules) || !manifest.selection.modules.every(module => stageProof.modules.includes(module))
    || (manifest.selection.normalRole && stageProof.normalRole !== true)) return null;
  const withdrawn = !!(first('rollback.intent') || first('release.terminated'));
  const result = {
    withdrawn, testingUrl: withdrawn ? null : stagingOrigin(stage.url),
    evidenceFingerprint: digest({ target: 'fcos', revision: target.revision, deploymentId: stage.id }),
    evidence: [link('Verified FCOS staging deployment', `https://vercel.com/${fcosConnectionIdentifier('vercel', 'Target')}/${stage.id}`)],
    approved: false, released: false,
  };
  const approvalRecord = first('approval.accepted')?.payload;
  if (!approvalRecord) return result;
  const approval = approvalRecord.data;
  if (approvalRecord.sequence <= stageRecord.sequence
    || !validAppApproval(approval, manifest, stage, approvalRecord.manifestHash)) return null;
  result.approved = true;
  result.evidence.push(link('Production approval', actionsUrl(approval.runId)));
  const promoted = first('promote.result', data => data?.outcome === 'applied' && data.result?.id === stage.id);
  const live = first('live.passed', data => data?.passed === true && data.deploymentId === stage.id && data.buildId === stage.buildId && data.observationMs >= 300000);
  const complete = first('release.complete', data => data?.deploymentId === stage.id);
  const rollback = first('rollback.intent') || first('release.terminated');
  result.released = !!(promoted && live && complete && !rollback
    && approvalRecord.sequence < promoted.payload.sequence && smoke.payload.sequence < promoted.payload.sequence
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
// A recovery can adopt a completed sandbox under a different controller.
// Keep both journals independently authenticated and preserve the original QAT identity.
function adoptedProductionChain(records, sandbox, target, actors) {
  const claims = records.filter(({ payload }) => payload?.event === 'release.prepared'
    && payload.data?.adoptedSandboxReceiptId === sandbox.id);
  if (claims.length !== 1) return [];
  const releaseId = claims[0].payload.releaseId;
  if (!releaseId || releaseId === target.releaseId) return [];
  const own = records.filter(row => row.payload?.releaseId === releaseId);
  if (own.some(row => row.sha !== target.journalSha || !actors.has(row.creator?.id)
    || row.task !== 'fcos-release-journal' || row.environment !== 'fcos-release-journal-v1')) return [];
  const chain = chainForProjection(own, releaseId);
  if (chain.length < 4 || chain[0].id !== claims[0].id || chain[0].id <= sandbox.id) return [];
  const first = chain[0].payload;
  const anchor = first.data;
  const last = chain.at(-1).payload;
  if (anchor.adoptedSandboxManifestHash !== sandbox.payload.manifestHash
    || first.manifestHash === sandbox.payload.manifestHash || !/^[a-f0-9]{40}$/.test(anchor.controllerSha || '')
    || last.event !== 'release.complete' || last.data?.state !== 'salesforce_metadata_live'
    || last.data.sandboxReceiptId !== sandbox.id) return [];
  for (const data of [anchor, last.data]) {
    if (data.environment !== 'fcos-production-release' || data.candidateSha !== target.journalSha
      || data.fingerprint !== target.revision || data.controllerSha !== anchor.controllerSha
      || !sha256.test(data.ownerDigest || '') || !Number.isSafeInteger(data.runId) || data.runId < 1) return [];
  }
  const checkpoints = chain.slice(1, -1);
  if (checkpoints.some(({ payload: { event, data } }) => event !== 'salesforce.checkpoint'
    || data.stage !== 'production' || data.fingerprint !== target.revision
    || !['validation', 'deployment'].includes(data.operation)
    || !['pending', 'resolved'].includes(data.outcome)
    || ![anchor.runId, last.data.runId].includes(data.productionRunId))) return [];
  const resolved = checkpoints.filter(row => row.payload.data.outcome === 'resolved');
  if (resolved.length !== 2 || resolved.some(row => row.payload.data.productionRunId !== last.data.runId)) return [];
  return chain;
}

function nativeSalesforceProjection(chain, target, records, actors) {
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

  const checkpoint = (stage, operation, until, source = chain) => source.slice(0, until).findLast(({ payload }) => payload.event === 'salesforce.checkpoint'
    && payload.data?.fingerprint === target.revision && payload.data.stage === stage && payload.data.operation === operation)?.payload;
  function verifyStage(stage, receipt, until, source = chain) {
    if (!jobId.test(receipt?.deploymentJob || '') || !jobId.test(receipt?.validationJob || '') || receipt.deploymentJob === receipt.validationJob
      || ![receipt.inventoryDigest, receipt.packageSha256, receipt.deploymentReportDigest, receipt.validationReportDigest].every(hash => sha256.test(hash || ''))) return null;
    const validated = checkpoint(stage, 'validation', until, source);
    const deployed = checkpoint(stage, 'deployment', until, source);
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
  const adoption = chain.at(-1) === sandbox ? adoptedProductionChain(records, sandbox, target, actors) : [];
  const completion = live || adoption.at(-1);
  const production = completion && (adoption.length || completion.payload.sequence > until)
    && completion.payload.data.production?.packageSha256 === data.qat.packageSha256
    && completion.payload.data.mirror?.commit === data.mirror.commit
    && completion.payload.data.mirror.pullRequest === data.mirror.pullRequest
    ? verifyStage('production', completion.payload.data.production, completion.payload.sequence, live ? chain : adoption) : null;
  if (production) evidence.push(production.evidence, link('Protected Production workflow', actionsUrl(completion.payload.data.runId)));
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
    const chain = chainForProjection(own, target.releaseId);
    if (salesforce) return nativeSalesforceProjection(chain, target, records, allowedActors);
    const manifest = chain[0]?.payload.event === 'release.prepared' ? chain[0].payload.data.manifest : null;
    if (!validAppManifest(manifest, chain[0]?.payload.manifestHash, target)) return null;
    return appProjection(chain, target, manifest);
  } catch {
    return null;
  }
}

const publicRepositoryId = 1278654816;
const actionsPublisherId = 41898282;
const publicJournalCache = new Map();
const publicCacheMs = 60000;
const publicCacheLimit = 64;

export function createReleaseEvidenceReader({ env = process.env, fetcher = fetch, cachePublicReads = false } = {}) {
  const credentials = env.FCOS_RELEASE_LIST_GITHUB_READ_TOKEN;
  const actors = credentials
    ? new Set(String(env.FCOS_RELEASE_LIST_JOURNAL_ACTOR_IDS || '').split(',').map(Number).filter(id => Number.isSafeInteger(id) && id > 0))
    : new Set([actionsPublisherId]);
  const reads = new Map();
  const cache = !credentials && cachePublicReads && fetcher === fetch ? publicJournalCache : null;
  function read(sha, environment, since = null) {
    const key = `${environment}:${sha}:${since}`;
    if (reads.has(key)) return reads.get(key);
    const cached = cache?.get(key);
    if (cached?.expiresAt > Date.now()) {
      reads.set(key, cached.promise);
      return cached.promise;
    }
    const promise = (async () => {
      try {
        const records = [];
        for (let page = 1; page <= 5; page += 1) {
          const query = new URLSearchParams({ environment, ...(sha && { sha }), page: String(page), per_page: '100' });
          const headers = { Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' };
          if (credentials) headers.Authorization = `Bearer ${credentials}`;
          const response = await fetcher(`https://api.github.com/repositories/${publicRepositoryId}/deployments?${query}`, {
            headers, redirect: 'error', signal: AbortSignal.timeout(3500),
          });
          if (!response.ok) return null;
          const batch = await response.json();
          if (!Array.isArray(batch)) return null;
          records.push(...batch);
          if (since !== null && batch.some(row => Date.parse(row.created_at) < since)) return records;
          if (!response.headers.get('link')?.includes('rel="next"')) return records;
        }
        return null;
      } catch {
        return null;
      }
    })();
    reads.set(key, promise);
    if (cache) {
      cache.delete(key);
      if (cache.size >= publicCacheLimit) cache.delete(cache.keys().next().value);
      cache.set(key, { promise, expiresAt:Date.now() + publicCacheMs });
    }
    return promise;
  }
  const verify = async target => {
    const salesforce = target.target === 'salesforce';
    const sha = salesforce ? target.journalSha : target.revision;
    if (!actors.size || !target.releaseId || !/^[a-f0-9]{40}$/.test(sha || '')) return null;
    const environments = salesforce ? [SALESFORCE_RELEASE_LIST_ENVIRONMENT, 'fcos-release-journal-v1'] : ['fcos-release-journal-v1'];
    const records = await Promise.all(environments.map(environment => read(sha, environment)));
    if (records.some(batch => !batch)) return null;
    return projectReleaseEvidence(records.flat(), target, actors);
  };

  // Optional display copy, never a source of release authority.
  verify.subject = async target => {
    const sha = target.journalSha || target.revision;
    if (!/^[a-f0-9]{40}$/.test(sha || '')) return null;
    try {
      const headers = { Accept:'application/vnd.github+json' };
      if (credentials) headers.Authorization = 'Bearer ' + credentials;
      const response = await fetcher(`https://api.github.com/repositories/${publicRepositoryId}/commits/${sha}`, {
        headers, redirect:'error', signal:AbortSignal.timeout(3500),
      });
      if (!response.ok) return null;
      const commit = await response.json();
      if (commit.sha !== sha || typeof commit.commit?.message !== 'string') return null;
      const subject = commit.commit.message.split(/\r?\n/)[0].trim().slice(0,140);
      assertPublicPayload(subject);
      return subject || null;
    } catch { return null; }
  };

  // Discovery supplies hints only. Re-read the entire pinned SHA before admitting a target.
  verify.discover = async since => {
    if (!actors.size || !Number.isFinite(since)) throw new Error('Invalid release discovery configuration');
    const feeds = await Promise.all([read(null, 'fcos-release-journal-v1', since),
      read(null, SALESFORCE_RELEASE_LIST_ENVIRONMENT, since)]);
    if (feeds.some(batch => !batch)) throw new Error('Release journal scan incomplete');
    const candidates = new Map();
    for (const record of feeds.flat()) {
      if (!(Date.parse(record.created_at) >= since) || !actors.has(record.creator?.id)
        || !/^[a-f0-9]{40}$/.test(record.sha || '')) continue;
      const { event, releaseId, data, sourceTreeHash } = record.payload || {};
      if (typeof releaseId !== 'string' || !/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,119}$/.test(releaseId)) continue;
      let candidate;
      if (record.environment === SALESFORCE_RELEASE_LIST_ENVIRONMENT && record.task === SALESFORCE_RELEASE_LIST_TASK) {
        candidate = { target:'salesforce', releaseId, journalSha:record.sha, revision:sourceTreeHash };
      } else if (record.environment === 'fcos-release-journal-v1' && record.task === 'fcos-release-journal') {
        if (event === 'release.waiting' && data?.state === 'salesforce_metadata_awaiting_production') {
          candidate = { target:'salesforce', releaseId, journalSha:record.sha, revision:data.fingerprint };
        } else if (event === 'smoke.passed' || event === 'prerequisites.smoke_passed') {
          candidate = { target:'fcos', releaseId, revision:record.sha };
        }
      }
      if (!candidate || typeof candidate.revision !== 'string' || (candidate.target === 'salesforce' && !sha256.test(candidate.revision))) continue;
      candidates.set(canonical(candidate), candidate);
    }
    const verified = [];
    for (const candidate of candidates.values()) {
      const proof = await verify(candidate);
      if (proof?.evidenceFingerprint && !proof.withdrawn) verified.push(candidate);
    }
    if ((await Promise.all(reads.values())).some(batch => !batch)) throw new Error('Release proof read incomplete');
    return verified;
  };
  return verify;
}
