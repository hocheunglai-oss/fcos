import { digest, git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { SCHEMA_FINGERPRINT_SQL, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { observeLive } from './lib/rapid-release/smoke.mjs';
import { lockStagingTransition } from './lib/rapid-release/staging-ownership.mjs';
import { verifyTradeFxRuntimeContinuation } from './lib/rapid-release/trade-fx-runtime-continuation-evidence.mjs';
import { checkedFxObservation, fxObservation as pin, readFxObservationHistory } from './lib/rapid-release/trade-fx-observation-closure.mjs';

const workflow = '.github/workflows/fcos-rapid-trade-fx-observation-closure.yml';
const name = 'Close FCOS Trading FX observation 47466240570';
const repoPath = '/repos/' + targets().repository;
const environment = 'fcos-production-release';
const owner = identity=>identity?.id===pin.ownerId && identity.login===targets().account;
const approved = (reviews, gate)=>reviews.some(review=>review.state==='approved' && owner(review.user)
  && review.environments?.some(item=>item.id===gate.id && item.name===gate.name));

async function verifyExecution(env, github) {
  check(env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted' && env.GITHUB_REPOSITORY===targets().repository
    && env.GITHUB_RUN_ATTEMPT==='1' && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID||'')
    && /^[a-f0-9]{40}$/u.test(env.GITHUB_SHA||'') && git(process.cwd(),['rev-parse','HEAD'])===env.GITHUB_SHA,
  'FX_OBSERVATION_CLOSURE_HOSTED_RUNNER_REQUIRED');
  const current=repoPath+'/actions/runs/'+env.GITHUB_RUN_ID;
  const original=repoPath+'/actions/runs/'+pin.originalRunId;
  const [identity,run,branch,gate,reviews,previous,previousReviews,pointer,enabled]=await Promise.all([
    github.identity(),github.read(current),github.read(repoPath+'/branches/main'),
    github.read(repoPath+'/environments/'+environment),github.read(current+'/approvals'),github.read(original),
    github.read(original+'/approvals'),github.read(repoPath+'/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
    github.read(repoPath+'/actions/variables/FCOS_RAPID_RELEASE_ENABLED'),
  ]);
  check(owner(identity.user) && identity.repo.id===pin.repositoryId && identity.repo.default_branch==='main'
    && identity.repo.permissions?.admin===true && branch.protected===true && branch.commit.sha===env.GITHUB_SHA
    && run.id===Number(env.GITHUB_RUN_ID) && run.repository?.id===pin.repositoryId && run.status==='in_progress'
    && run.event==='workflow_dispatch' && owner(run.actor) && owner(run.triggering_actor)
    && run.run_attempt===1 && run.head_branch==='main' && run.head_sha===env.GITHUB_SHA
    && nativeWorkflowPath(run)===workflow && run.display_title===name && enabled.value==='true'
    && pointer.value===String(pin.handoverId),'FX_OBSERVATION_CLOSURE_EXECUTION_MISMATCH');
  const reviewers=gate.protection_rules?.find(rule=>rule.type==='required_reviewers');
  check(gate.id===pin.environmentId && gate.name===environment && gate.can_admins_bypass===false
    && reviewers?.reviewers.some(item=>owner(item.reviewer)) && approved(reviews,gate),'FX_OBSERVATION_CLOSURE_NATIVE_APPROVAL_REQUIRED');
  check(previous.id===pin.originalRunId && previous.repository?.id===pin.repositoryId
    && previous.head_sha===pin.controller && previous.head_branch==='main' && previous.event==='workflow_dispatch'
    && nativeWorkflowPath(previous)==='.github/workflows/fcos-rapid-release.yml' && owner(previous.actor) && owner(previous.triggering_actor)
    && previous.display_title===`FCOS rapid resume ${pin.manifestHash} ${pin.sha}`
    && previous.run_attempt===pin.originalAttempt && previous.status==='completed' && previous.conclusion==='failure'
    && approved(previousReviews,gate),'FX_OBSERVATION_CLOSURE_ORIGINAL_EXECUTION_MISMATCH');
  return run;
}

async function main(env) {
  check(env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted','FX_OBSERVATION_CLOSURE_HOSTED_RUNNER_REQUIRED');
  const github=githubClient({token:env.FCOS_RAPID_CLOSURE_GITHUB_TOKEN,candidateSha:pin.sha,actions:false});
  const run=await verifyExecution(env,github);
  const bot=githubClient({token:env.GITHUB_TOKEN,candidateSha:pin.sha,actions:true});
  const identity=await bot.identity();
  check(identity.user.id===pin.botId && identity.repo.id===pin.repositoryId,'FX_OBSERVATION_CLOSURE_JOURNAL_WRITER_REQUIRED');
  const journal=new DeploymentJournal({github:{...github,write:bot.write},actorIds:[pin.ownerId,pin.botId],
    releaseId:pin.releaseId,manifestHash:pin.manifestHash});
  const history=readFxObservationHistory(await journal.read());
  const {manifest,staged}=history;
  const handover=assertPermanentHandover(await github.read(repoPath+'/deployments/'+pin.handoverId),manifest,pin.ownerId);
  const provider=vercelProvider({manifest,env});
  const verifyLive=async()=>{
    const current=await provider.currentProduction();
    check(current.id===staged.id && current.state==='READY' && current.sha===staged.sha
      && current.buildId===staged.buildId && current.artifactDigest===staged.artifactDigest
      && current.manifestHash===pin.manifestHash && current.tradeFxRuntimeDigest===staged.tradeFxRuntimeDigest,
    'FX_OBSERVATION_CLOSURE_PRODUCTION_MOVED');
  };
  await verifyLive();
  let evidence=history.live;
  if(!evidence){
    const observation=await observeLive({manifest,staged,durationMs:300000,env});
    const signed=await verifyTradeFxRuntimeContinuation({manifest,github,provider,env,phase:'live',staged});
    evidence=checkedFxObservation(history,{...observation,tradeFxRuntimeContinuation:signed,closeoutRunId:run.id});
  }
  await withPinnedReadOnlyDatabase({env},async db=>{
    await lockStagingTransition(db);
    await verifyNativeHandoverDatabase(db,handover);
    const schema=(await db.query(SCHEMA_FINGERPRINT_SQL)).rows[0]?.digest;
    check(schema===manifest.previous.schemaDigest && digest(await provider.nativeConfiguration())===manifest.previous.configurationDigest,
      'FX_OBSERVATION_CLOSURE_BASELINE_CHANGED');
    await verifyExecution(env,github);
    await journal.assertNoUnresolvedOtherRelease();
    await verifyLive();
    const current=readFxObservationHistory(await journal.read());
    check(current.lastHash===history.lastHash,'FX_OBSERVATION_CLOSURE_JOURNAL_ADVANCED');
    checkedFxObservation(current,evidence);
    let lastHash=current.lastHash;
    if(!current.live) lastHash=(await journal.append('live.passed',evidence,{expectedPreviousHash:lastHash})).payload.recordHash;
    if(!current.complete) await journal.append('release.complete',{deploymentId:staged.id,closeoutRunId:run.id},{expectedPreviousHash:lastHash});
    const verified=readFxObservationHistory(await journal.read());
    check(verified.complete && digest(verified.live)===digest(evidence),'FX_OBSERVATION_CLOSURE_READBACK_REQUIRED');
    console.log(JSON.stringify({state:'complete',deploymentId:staged.id,observationMs:evidence.observationMs,
      signedReportingReadVerified:true,paymentWrites:0,cashWitnessPending:true,completionReceipt:verified.complete.id}));
  });
}

main(process.env).catch(error=>{
  console.error(/^[A-Z0-9_]+$/u.test(error?.message||'')?error.message:'FX_OBSERVATION_CLOSURE_FAILED');
  process.exitCode=1;
});
