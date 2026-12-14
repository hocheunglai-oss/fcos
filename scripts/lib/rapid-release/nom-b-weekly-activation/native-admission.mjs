import { digest, isDigest, isSha, requireCondition as check, targets, validateManifest } from '../contract.mjs';
import { assertBuildReceipt } from '../engine.mjs';
import { assertFrozenWorkflow, assertNativeQualityProducer, assertPermanentHandover, nativeWorkflowPath } from '../providers.mjs';
import { isNomBWeeklyActivationContinuation } from '../trade-fx-runtime-profile.mjs';

export const weeklyActivationWorkflow = '.github/workflows/fcos-rapid-nom-b-weekly-activation.yml';
const qualityWorkflow = '.github/workflows/fcos-rapid-release.yml';
const repositoryId = 1278654816;
const ownerId = 265701760;
const environmentName = 'fcos-production-release';
const exact = (value,keys) => value && Object.keys(value).length===keys.length && keys.every(key=>Object.hasOwn(value,key));
const positive = value => Number.isSafeInteger(value) && value>0;
const iso = value => Number.isFinite(Date.parse(value)) && new Date(value).toISOString()===value;

export function validateWeeklyActivationProposal(proposal,manifest,build) {
  check(exact(proposal,['kind','controllerSha','candidateSha','manifestDigest','qualityRunId','artifactDigest',
    'baselineInventoryDigest','configurationDigest','rosterCommitment','reporterDigest','vercelActorId',
    'settingsWriteDeadline','promotionDeadline','publishReleaseLabel']),'NOM_B_WEEKLY_PROPOSAL_FIELDS_INVALID');
  check(proposal.kind==='fcos_nom_b_weekly_activation_v1'
    && isSha(proposal.controllerSha) && isSha(proposal.candidateSha) && positive(proposal.qualityRunId)
    && ['manifestDigest','artifactDigest','baselineInventoryDigest','configurationDigest','rosterCommitment','reporterDigest']
      .every(key=>isDigest(proposal[key]))
    && /^[A-Za-z0-9_-]{1,160}$/u.test(proposal.vercelActorId)
    && proposal.publishReleaseLabel===true && iso(proposal.settingsWriteDeadline) && iso(proposal.promotionDeadline)
    && Date.parse(proposal.promotionDeadline)>=Date.parse(proposal.settingsWriteDeadline)
    && Date.parse(proposal.promotionDeadline)-Date.parse(proposal.settingsWriteDeadline)<=3600000,
  'NOM_B_WEEKLY_PROPOSAL_SCOPE_INVALID');
  if (manifest !== undefined) {
    validateManifest(manifest);
    assertBuildReceipt(build,manifest);
    check(isNomBWeeklyActivationContinuation(manifest) && proposal.controllerSha===manifest.controllerSha
      && proposal.candidateSha===manifest.candidate.sha && proposal.manifestDigest===digest(manifest)
      && proposal.artifactDigest===build.artifactDigest && proposal.configurationDigest===manifest.previous.configurationDigest,
    'NOM_B_WEEKLY_PROPOSAL_ARTIFACT_CHANGED');
  }
  return digest(proposal);
}

export async function verifyWeeklyQualitySource({github,proposal,manifest,build}) {
  validateWeeklyActivationProposal(proposal,manifest,build);
  const pins = targets();
  const path = '/repos/'+pins.repository+'/actions/runs/'+proposal.qualityRunId;
  const [run,jobs] = await Promise.all([github.read(path),github.read(path+'/attempts/1/jobs?per_page=100')]);
  check(run.id === proposal.qualityRunId && run.run_attempt===1 && run.repository?.id===repositoryId
    && run.actor?.id===ownerId && run.triggering_actor?.id===ownerId && run.head_branch==='main'
    && run.conclusion==='success' && run.display_title===`FCOS rapid qualify ${proposal.manifestDigest} ${proposal.candidateSha}`
    && jobs.total_count===jobs.jobs?.length && jobs.jobs.filter(job=>job.name==='quality' && job.conclusion==='success').length===1,
  'NOM_B_WEEKLY_QUALITY_RUN_MISMATCH');
  const proof = await assertFrozenWorkflow({github,controllerSha:proposal.controllerSha,dispatcherSha:run.head_sha,path:qualityWorkflow});
  assertNativeQualityProducer(run,jobs,manifest,proof);
  return proof;
}

export function verifyPrivateWeeklyRoster(input,commitment) {
  let roster;
  try { roster=JSON.parse(input); }
  catch { throw Object.assign(new Error('NOM_B_WEEKLY_PRIVATE_ROSTER_INVALID'),{code:'NOM_B_WEEKLY_PRIVATE_ROSTER_INVALID'}); }
  check(exact(roster,['hashes','nonce']) && isDigest(roster.nonce) && Array.isArray(roster.hashes)
    && roster.hashes.length===3 && roster.hashes.every(isDigest) && new Set(roster.hashes).size===3,
  'NOM_B_WEEKLY_PRIVATE_ROSTER_INVALID');
  const rosterDigest=digest([...roster.hashes].sort());
  check(digest({rosterDigest,nonce:roster.nonce})===commitment,'NOM_B_WEEKLY_PRIVATE_ROSTER_CHANGED');
  return {rosterValue:roster.hashes.join(','),rosterDigest,rosterNonce:roster.nonce};
}

export function weeklyActivationPlan({proposal,manifest,runId,roster}) {
  check(positive(runId),'NOM_B_WEEKLY_RUN_ID_INVALID');
  return {...proposal,runId,attempt:1,sourceCommit:manifest.candidate.sha,baselineDeployment:manifest.previous.deploymentId,
    ...(roster ? {rosterDigest:roster.rosterDigest,rosterNonce:roster.rosterNonce} : {})};
}

export async function verifyWeeklyNativeAdmission({github,proposal,manifest,build,env=process.env,
  requireReview,verifyActiveDatabase,privateRoster}) {
  const proposalHash = validateWeeklyActivationProposal(proposal,manifest,build);
  const pins = targets();
  check(env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted'
    && env.GITHUB_REPOSITORY===pins.repository && env.GITHUB_RUN_ATTEMPT==='1'
    && isSha(env.GITHUB_SHA) && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && env.FCOS_NOM_B_PROPOSAL_HASH===proposalHash,'NOM_B_WEEKLY_NATIVE_RUN_INVALID');
  const runId = Number(env.GITHUB_RUN_ID);
  const originalInput = env.FCOS_NOM_B_ORIGINAL_RUN_ID || '';
  const originalRunId = Number(originalInput);
  const originalHead = env.FCOS_NOM_B_ORIGINAL_JOURNAL_HEAD || '';
  const recovering = Boolean(originalInput);
  check(recovering ? /^[1-9][0-9]*$/u.test(originalInput) && positive(originalRunId) && originalRunId!==runId && isDigest(originalHead) : !originalHead,
    'NOM_B_WEEKLY_RECOVERY_LOCATOR_INVALID');
  const roster = requireReview ? verifyPrivateWeeklyRoster(privateRoster,proposal.rosterCommitment) : undefined;
  const plan = weeklyActivationPlan({proposal,manifest,runId:recovering?originalRunId:runId,roster});
  const repoPath = '/repos/'+pins.repository;
  const runPath = repoPath+'/actions/runs/'+runId;
  const [run,main,jobs] = await Promise.all([
    github.read(runPath),github.read(repoPath+'/branches/main'),github.read(runPath+'/attempts/1/jobs?per_page=100'),
  ]);
  const pointer = env.FCOS_RAPID_RELEASE_HANDOVER_ID;
  check(run.id===runId && run.run_attempt===1 && run.status==='in_progress' && run.event==='workflow_dispatch'
    && run.repository?.id===repositoryId && run.actor?.id===ownerId && run.actor.login===pins.account
    && run.triggering_actor?.id===ownerId && run.triggering_actor.login===pins.account && run.head_branch==='main'
    && run.head_sha===env.GITHUB_SHA && main.protected===true && main.commit?.sha===run.head_sha
    && nativeWorkflowPath(run)===weeklyActivationWorkflow
    && run.display_title===(recovering
      ? `FCOS Nom B weekly recovery ${originalRunId} ${originalHead} ${proposalHash} ${proposal.candidateSha}`
      : `FCOS Nom B weekly activation ${proposalHash} ${proposal.candidateSha}`)
    && env.FCOS_RAPID_RELEASE_ENABLED==='true' && /^[1-9][0-9]*$/u.test(pointer || '')
    && jobs.total_count===jobs.jobs?.length
    && jobs.jobs.every(job=>job.run_id===runId && job.run_attempt===1),'NOM_B_WEEKLY_NATIVE_WORKFLOW_SCOPE_CHANGED');

  const record = await github.read(repoPath+'/deployments/'+Number(pointer));
  check(record.id===Number(pointer),'NOM_B_WEEKLY_CONTROLLER_POINTER_CHANGED');
  const handover = assertPermanentHandover(record,manifest,ownerId);
  await assertFrozenWorkflow({github,controllerSha:proposal.controllerSha,dispatcherSha:run.head_sha,path:weeklyActivationWorkflow});
  let original;
  if (recovering) {
    const originalPath=repoPath+'/actions/runs/'+originalRunId;
    original=await github.read(originalPath);
    check(original.id===originalRunId && original.status==='completed' && original.run_attempt===1
      && original.event==='workflow_dispatch' && original.repository?.id===repositoryId
      && original.actor?.id===ownerId && original.actor.login===pins.account
      && original.triggering_actor?.id===ownerId && original.triggering_actor.login===pins.account
      && original.head_branch==='main' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/u.test(original.updated_at)
      && Number.isFinite(Date.parse(original.updated_at)) && nativeWorkflowPath(original)===weeklyActivationWorkflow
      && original.display_title===`FCOS Nom B weekly activation ${proposalHash} ${proposal.candidateSha}`,
    'NOM_B_WEEKLY_ORIGINAL_RUN_NOT_TERMINAL');
    await assertFrozenWorkflow({github,controllerSha:proposal.controllerSha,dispatcherSha:original.head_sha,path:weeklyActivationWorkflow});
  }
  if (!requireReview) return {plan,proposalHash,handover,recovering,
    recoveryLocator:recovering ? {originalRunId,originalHead} : undefined};
  const [{user,repo},environment,reviews] = await Promise.all([github.identity(),
    github.read(repoPath+'/environments/'+environmentName),github.read(runPath+'/approvals')]);
  check(user.id===ownerId && user.login===pins.account && repo.id===repositoryId && repo.permissions?.admin===true
    && jobs.jobs.filter(job=>job.name==='preflight' && job.conclusion==='success').length===1
    && jobs.jobs.filter(job=>job.name==='activate' && job.status==='in_progress').length===1
    && environment.name===environmentName && positive(environment.id) && environment.can_admins_bypass===false
    && environment.protection_rules?.some(rule=>rule.type==='required_reviewers'
      && rule.reviewers?.some(item=>item.reviewer?.id===ownerId && item.reviewer?.login===pins.account))
    && Array.isArray(reviews) && reviews.filter(review=>review.environments?.some(item=>item.id===environment.id
      && item.name===environmentName)).length===1
    && reviews.some(review=>review.state==='approved' && review.user?.id===ownerId && review.user.login===pins.account
      && review.environments?.some(item=>item.id===environment.id && item.name===environmentName)),
  'NOM_B_WEEKLY_NATIVE_APPROVAL_REQUIRED');
  check(typeof verifyActiveDatabase==='function','NOM_B_WEEKLY_ACTIVE_DATABASE_REQUIRED');
  let recovery;
  if (recovering) {
    const originalPath=repoPath+'/actions/runs/'+originalRunId;
    const [priorReviews,priorJobs]=await Promise.all([github.read(originalPath+'/approvals'),
      github.read(originalPath+'/attempts/1/jobs?per_page=100')]);
    const approvedByOwner=items=>items.filter(item=>item.state==='approved' && item.user?.id===ownerId
      && item.user.login===pins.account && item.environments?.some(scope=>scope.id===environment.id && scope.name===environmentName));
    check(Array.isArray(priorReviews) && approvedByOwner(priorReviews).length===1 && priorJobs.total_count===priorJobs.jobs.length
      && priorJobs.jobs.filter(job=>job.name==='activate' && job.status==='completed' && job.run_id===originalRunId
        && job.run_attempt===1 && job.steps?.some(step=>step.name==='Apply only the reviewed Nom B weekly activation'
          && Number.isFinite(Date.parse(step.started_at)))).length===1,'NOM_B_WEEKLY_ORIGINAL_REVIEW_MISMATCH');
    recovery={runId,originalRunId,originalHead,originalCompletedAt:new Date(original.updated_at).toISOString(),
      reviewDigest:digest({runId,originalRunId,originalHead,proposalHash,environmentId:environment.id,
        recoveryReviewId:approvedByOwner(reviews)[0].id ?? null,originalReviewId:approvedByOwner(priorReviews)[0].id ?? null})};
  }
  await verifyActiveDatabase(handover);
  return {plan,proposalHash,handover,recovery,review:{runId:plan.runId,attempt:1,manifestDigest:proposal.manifestDigest,
    planDigest:digest(plan),decision:'approved'}};
}
