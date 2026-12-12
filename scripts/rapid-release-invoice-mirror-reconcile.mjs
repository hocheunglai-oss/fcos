import { mkdtempSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fcosConnectionProvider } from '../config/fcosConnections.js';
import { assertReviewedInputsUnchanged, cliSalesforceProvider, loadReviewedSalesforcePlan } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror } from './sync-salesforce-shared-repository.mjs';
import { reviewedDeveePublicationProof } from './sync-salesforce-reviewed-repository.mjs';
import { assertReviewedMirror } from './lib/salesforce-reviewed-release.mjs';
import { assertNativeHandoverState, nativeCompatibilityReader } from './lib/rapid-release/compatibility.mjs';
import { assertAuthorization, digest, git, isDigest, requireCondition as check, targets, validateManifest } from './lib/rapid-release/contract.mjs';
import { assertSmokeProof } from './lib/rapid-release/engine.mjs';
import { DeploymentJournal, pendingOperations, validateChain } from './lib/rapid-release/journal.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';

const pins = Object.freeze({
  run: 47178379837, attempt: 2, job: 144528706076, handover: 8265411762,
  candidate: '16c0857eef558febed8b5db9b8b6dfb121e30cb2',
  controller: 'b63d44a4d7e097e1a804f6da40d841377475e4e0',
  manifest: '6f4ef6430f9e730b591bfebdfcd5ee327489fe4be5a0d3922eca3c7f5e4b6829',
  release: 'rapid-16c0857e-fx-uat-invoice-qat-fixture-recovery',
  fingerprint: '82c1f8002d39c35a9af353b0e79318bfbd17ea91d772e38c7d65a5574f1195d8',
  tree: '9f9bae5b0a61da268f2f5cd8b5d111873a5877c2b67ae4858823be1dca73028f',
  previousJournalHead: 'fac71aff5ad9575e62673efc0a1eec0945f0d5af1f339f248e912f0c34053b5c',
  intent: 8266662658, intentHash: 'c776c0f5bfe1364da3d77d4b415b1d110924ee025ea3ab24ab828e162cb13614',
  bootstrap: '0AfHF000007MVSZ0A4', validation: '0AfHF000007Meqn0AC', deployment: '0AfHF000007MexF0AS',
  mirror: '5b35a729a4b9f28d68a8814a4c76bb80e6eafd41', mirrorParent: '8fbbfe2b990a9c03ec3290689379bc9349b0bfe5',
  mirrorRepoId: 1318388488, pullRequest: 9, staged: 'dpl_FgfV9VYHWeRgJTvmuZKaRc9dDZXH',
  artifact: '062f2c4d3fbd1055e49d21ce9710398bdf76f41a2cb0a7cd10127424d995f385',
});
const repo = '/repos/' + targets().repository;
const repoId = 1278654816;
const ownerId = 265701760;
const botId = 41898282;
const environment = 'fcos-production-release';
const environmentId = 23178773471;
const journalEnvironment = 'fcos-release-journal-v1';
const workflow = '.github/workflows/fcos-rapid-invoice-mirror-reconcile.yml';
const title = 'Reconcile FCOS invoice mirror 47178379837';
const owner = user => user?.id === ownerId && user.login === targets().account;
const same = (left, right) => digest(left) === digest(right);
const approved = reviews => reviews.some(review => review.state === 'approved' && owner(review.user)
  && review.environments?.some(item => item.id === environmentId && item.name === environment));

function isMirrorOperation(row) {
  return row.event === 'salesforce.checkpoint' && row.data.stage === 'shared_mirror' && row.data.operation === 'publication'
    && row.data.fingerprint === pins.fingerprint;
}

export function assertInvoiceMirrorReadback({ repoRecord, commit, pullRequest, ref, intentAt, completedAt }) {
  const paths = ['.fcos-salesforce-mirror.json', 'src/classes/FcosTradeCurrencyV2InheritanceTest.cls',
    'src/classes/FcosTradeCurrencyV2Test.cls'];
  const time = Date.parse(commit.commit?.committer?.date);
  check(repoRecord.id === pins.mirrorRepoId && repoRecord.full_name === fcosConnectionProvider('salesforce').publication.repository
    && repoRecord.permissions?.push === true && !repoRecord.archived && commit.sha === pins.mirror
    && same(commit.parents?.map(entry => entry.sha), [pins.mirrorParent])
    && owner(commit.author) && owner(commit.committer) && Date.parse(intentAt) <= time && time <= Date.parse(completedAt)
    && same(commit.files?.map(file => file.filename).sort(), paths)
    && commit.files.every(file => file.status === 'modified' && !file.previous_filename)
    && pullRequest.number === pins.pullRequest && pullRequest.state === 'open' && pullRequest.draft === true
    && pullRequest.head?.repo?.id === pins.mirrorRepoId && pullRequest.base?.repo?.id === pins.mirrorRepoId
    && pullRequest.base.ref === repoRecord.default_branch && pullRequest.head.sha === pins.mirror
    && pullRequest.head.ref === ref.ref?.slice('refs/heads/'.length) && ref.object?.sha === pins.mirror,
  'INVOICE_MIRROR_NATIVE_READBACK_MISMATCH');
}

export async function readOriginal(github) {
  const path = `${repo}/actions/runs/${pins.run}`;
  const [run, jobs, reviews, rows] = await Promise.all([github.read(path),
    github.read(path + '/attempts/2/jobs?per_page=100'), github.read(path + '/approvals'),
    github.pages(`${repo}/deployments?sha=${pins.candidate}&environment=${journalEnvironment}&per_page=100`)]);
  const job = jobs.jobs?.find(item => item.name === 'go-live');
  check(run.id === pins.run && run.run_attempt === pins.attempt && run.status === 'completed' && run.conclusion === 'failure'
    && run.repository?.id === repoId && run.head_sha === pins.controller && run.head_branch === 'main' && run.event === 'workflow_dispatch'
    && nativeWorkflowPath(run) === '.github/workflows/fcos-rapid-release.yml' && owner(run.actor) && owner(run.triggering_actor)
    && run.display_title === `FCOS rapid resume ${pins.manifest} ${pins.candidate}` && job?.id === pins.job && job.run_id === pins.run
    && job.run_attempt === pins.attempt && job.head_sha === pins.controller && job.status === 'completed' && job.conclusion === 'failure'
    && approved(reviews), 'INVOICE_MIRROR_ORIGINAL_RUN_MISMATCH');
  const chain = validateChain(rows.filter(row => row.payload?.releaseId === pins.release), pins.manifest, pins.release);
  const predecessor = chain.findIndex(row => row.payload.recordHash === pins.previousJournalHead);
  check(predecessor === 30 && [predecessor + 1, predecessor + 2].includes(chain.length)
    && chain.every(row => row.sha === pins.candidate && row.ref === pins.candidate && row.environment === journalEnvironment)
    && chain.slice(0, predecessor + 1).every(row => row.creator?.id === botId), 'INVOICE_MIRROR_JOURNAL_CHANGED');
  const original = chain.slice(0, predecessor + 1);
  const receipt = chain[predecessor + 1];
  const event = name => original.find(row => row.payload.event === name)?.payload.data;
  const { manifest } = event('release.prepared');
  const stage = event('stage.result')?.result;
  const requested = pendingOperations(original);
  const intent = original.find(row => row.id === pins.intent);
  check(validateManifest(manifest) === pins.manifest && manifest.candidate.sha === pins.candidate
    && manifest.controllerSha === pins.controller && manifest.prerequisites.plan.salesforceFingerprint === pins.fingerprint
    && manifest.prerequisites.plan.salesforceSourceTreeHash === pins.tree && stage?.id === pins.staged
    && stage.artifactDigest === pins.artifact && requested.length === 2
    && requested[0].event === 'prerequisites.intent' && requested[0].data.operationId === pins.release + '-prerequisites'
    && isMirrorOperation(requested[1]) && intent?.payload.recordHash === pins.intentHash
    && same(requested[1].data, intent.payload.data)
    && !original.some(row => ['promote.intent','rollback.intent'].includes(row.payload.event)
      || row.payload.event === 'salesforce.checkpoint' && (['qat','production'].includes(row.payload.data.stage))
      && ['validation','deployment'].includes(row.payload.data.operation)), 'INVOICE_MIRROR_ORIGINAL_INTENT_MISMATCH');
  assertSmokeProof(event('smoke.passed'), manifest, stage);
  assertAuthorization(event('approval.accepted'), manifest, stage);
  if (receipt) {
    const pending = pendingOperations(chain);
    check(owner(receipt.creator) && isMirrorOperation(receipt.payload) && receipt.payload.data.outcome === 'resolved'
      && pending.length === 1 && pending[0].event === 'prerequisites.intent'
      && same(receipt.payload.data.mirror, { commit: pins.mirror, pullRequest: pins.pullRequest }),
    'INVOICE_MIRROR_RECEIPT_MISMATCH');
  }
  const nativeJob = (id, operation, jobId, validationId = null) => {
    const row = original.find(entry => entry.id === id);
    const data = row?.payload.data;
    check(row?.payload.event === 'salesforce.checkpoint' && data.stage === 'devee' && data.operation === operation
      && data.outcome === 'resolved' && data.fingerprint === pins.fingerprint && data.job?.id === jobId
      && data.job.validationId === validationId && isDigest(data.evidenceDigest),
    'INVOICE_MIRROR_DEVEE_CHECKPOINT_MISMATCH');
    return { status: 'Succeeded', jobId, validationJobId: validationId, fingerprint: pins.fingerprint };
  };
  const devee = { bootstrap: nativeJob(8266484184, 'bootstrap', pins.bootstrap),
    validation: nativeJob(8266506497, 'validation', pins.validation),
    deployment: nativeJob(8266634205, 'deployment', pins.deployment, pins.validation) };
  return { manifest, receipt, intent, devee, job };
}

async function assertProtectedExecution(env, github) {
  check(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_RUN_ATTEMPT === '1'
    && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || ''), 'INVOICE_MIRROR_PROTECTED_RUNNER_REQUIRED');
  const id = Number(env.GITHUB_RUN_ID);
  const path = `${repo}/actions/runs/${id}`;
  const { user, repo: repository } = await github.identity();
  check(owner(user) && repository.id === repoId && repository.default_branch === 'main' && repository.permissions?.admin === true,
    'INVOICE_MIRROR_OWNER_REQUIRED');
  const [run, reviews, gate, branch, handover, enabled, ...queue] = await Promise.all([
    github.read(path), github.read(path + '/approvals'), github.read(repo + '/environments/' + environment),
    github.read(repo + '/branches/main'), github.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repo + '/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
    ...['queued','in_progress','waiting','requested','pending'].map(status=>github.read(repo + '/actions/runs?status=' + status + '&per_page=100')),
  ]);
  check(run.id === id && run.run_attempt === 1 && run.status === 'in_progress' && run.conclusion == null && run.event === 'workflow_dispatch'
    && run.head_branch === 'main' && run.head_sha === env.GITHUB_SHA && nativeWorkflowPath(run) === workflow && run.display_title === title
    && owner(run.actor) && owner(run.triggering_actor) && run.repository?.id === repoId && branch.protected && branch.commit.sha === env.GITHUB_SHA
    && git(process.cwd(), ['rev-parse','HEAD']) === env.GITHUB_SHA && handover.value === String(pins.handover) && enabled.value === 'true'
    && gate.id === environmentId && gate.name === environment && gate.can_admins_bypass === false && approved(reviews)
    && gate.protection_rules?.find(rule=>rule.type==='required_reviewers')?.reviewers?.some(row=>owner(row.reviewer))
    && queue.every(page=>page.total_count === page.workflow_runs?.length && page.total_count < 100 && page.workflow_runs.every(row=>row.id===id)),
  'INVOICE_MIRROR_PROTECTION_OR_QUEUE_MISMATCH');
}

async function readMirror(env, publication, original) {
  const token = env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN;
  check(token?.trim(), 'INVOICE_MIRROR_SCOPED_CREDENTIAL_REQUIRED');
  const path = '/repos/' + publication.repository;
  const read = async suffix => {
    const response = await fetch('https://api.github.com'+path+suffix, { headers: { Authorization: 'Bearer '+token,
      Accept: 'application/vnd.github+json' }, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(20000) });
    check(response.ok,'INVOICE_MIRROR_REPOSITORY_READ_REFUSED');
    return response.json();
  };
  const [repoRecord,commit,pullRequest] = await Promise.all([read(''),read('/commits/'+pins.mirror),read('/pulls/'+pins.pullRequest)]);
  check(/^codex\/salesforce-metadata-sync-[0-9-]+$/u.test(pullRequest.head?.ref || ''), 'INVOICE_MIRROR_BRANCH_MISMATCH');
  const ref = await read('/git/ref/heads/'+pullRequest.head.ref);
  assertInvoiceMirrorReadback({repoRecord,commit,pullRequest,ref,intentAt:original.intent.created_at,completedAt:original.job.completed_at});
}

async function verifyPreimage(env, github, original) {
  const { manifest } = original;
  const handover = assertPermanentHandover(await github.read(repo+'/deployments/'+pins.handover),manifest,ownerId);
  const [live] = await Promise.all([
    nativeCompatibilityReader({provider:vercelProvider({manifest,env}),env})({manifest}),
    assertNativeHandoverState({handover,env}),
    assertFrozenWorkflow({github,controllerSha:pins.controller,dispatcherSha:env.GITHUB_SHA}),
  ]);
  check(same({sha:live.sha,deploymentId:live.currentDeploymentId,configurationDigest:live.configurationDigest,schemaDigest:live.schemaDigest},
    {sha:manifest.previous.sha,deploymentId:manifest.previous.deploymentId,configurationDigest:manifest.previous.configurationDigest,
      schemaDigest:manifest.previous.schemaDigest}), 'INVOICE_MIRROR_LIVE_BASELINE_CHANGED');
  const cwd = join(process.cwd(),'original-application');
  const policy = fcosConnectionProvider('salesforce');
  check(git(cwd,['rev-parse','HEAD'])===pins.candidate && !git(cwd,['status','--porcelain']), 'INVOICE_MIRROR_SOURCE_CHANGED');
  const locator = manifest.prerequisites.plan;
  const plan = loadReviewedSalesforcePlan({cwd,policy,manifestPath:locator.salesforceManifestPath,reviewPath:locator.salesforceReviewPath});
  check(plan.fingerprint===pins.fingerprint && plan.binding.sourceTreeHash===pins.tree,'INVOICE_MIRROR_SALESFORCE_SOURCE_CHANGED');
  const directory = mkdtempSync(join(env.RUNNER_TEMP,'invoice-mirror-readback-'));
  try {
    const commandEnvironment = authenticateHostedSalesforce({directory,cwd,env:{...env,HOME:directory}});
    const provider = cliSalesforceProvider({cwd,policy,commandEnvironment});
    const state = {fingerprint:plan.fingerprint,binding:plan.binding,stages:{devee:original.devee}};
    for (const item of [state.stages.devee.validation,state.stages.devee.deployment]) item.orgId=policy.environments[0].orgId;
    const proof = await reviewedDeveePublicationProof({plan,state,policy,provider,
      assertUnchanged:()=>assertReviewedInputsUnchanged(plan,{cwd,policy})});
    await readMirror(env,policy.publication,original);
    const mirror = executeSharedMirror({mode:'check',metadataRoot:join(cwd,policy.publication.sourceRoot),
      expectedHead:{commit:pins.mirror,pullRequest:pins.pullRequest},proofResolver(inventory){
        check(inventory.sourceTreeHash===proof.sourceTreeHash,'INVOICE_MIRROR_INVENTORY_CHANGED');
        return proof;
      }});
    return {mirror:assertReviewedMirror(mirror,plan,policy,pins.deployment),proof};
  } finally {
    rmSync(directory,{recursive:true,force:true});
  }
}

async function phase(name, action) {
  console.log(JSON.stringify({phase:name,status:'checking'}));
  try {
    const result = await action();
    console.log(JSON.stringify({phase:name,status:'verified'}));
    return result;
  } catch (error) {
    if (typeof error?.code==='string' && /^[A-Z][A-Z_]+$/u.test(error.code)) throw error;
    throw Object.assign(new Error('INVOICE_MIRROR_PHASE_FAILED'),{code:'INVOICE_MIRROR_PHASE_FAILED'});
  }
}

async function main(env) {
  const github=githubClient({token:env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN,candidateSha:pins.candidate,actions:false});
  await phase('protected_execution',()=>assertProtectedExecution(env,github));
  const original=await phase('original_journal',()=>readOriginal(github));
  if (original.receipt) return {receiptId:original.receipt.id,journalWrites:0,providerWrites:0};
  const verified=await phase('native_readback',()=>verifyPreimage(env,github,original));
  await phase('protected_recheck',()=>assertProtectedExecution(env,github));
  const checked=await phase('journal_recheck',()=>readOriginal(github));
  if (checked.receipt) return {receiptId:checked.receipt.id,journalWrites:0,providerWrites:0};
  const result={fingerprint:pins.fingerprint,stage:'shared_mirror',operation:'publication',outcome:'resolved',
    evidenceDigest:digest({originalIntent:pins.intent,originalIntentHash:pins.intentHash,proof:verified.proof,mirror:verified.mirror}),
    mirror:{commit:pins.mirror,pullRequest:pins.pullRequest}};
  const journal=new DeploymentJournal({github,releaseId:pins.release,manifestHash:pins.manifest,actorIds:[ownerId,botId]});
  try { await journal.append('salesforce.checkpoint',result,{expectedPreviousHash:pins.previousJournalHead}); }
  catch { /* An uncertain append is read back on its original chain. */ }
  const {receipt}=await phase('receipt_readback',()=>readOriginal(github));
  check(receipt && same(receipt.payload.data,result),'INVOICE_MIRROR_APPEND_UNCERTAIN');
  return {receiptId:receipt.id,journalWrites:1,providerWrites:0};
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  main(process.env).then(result=>console.log(JSON.stringify(result))).catch(error=>{
    console.error(error.code || 'INVOICE_MIRROR_RECONCILIATION_STOPPED');
    process.exitCode=1;
  });
}
