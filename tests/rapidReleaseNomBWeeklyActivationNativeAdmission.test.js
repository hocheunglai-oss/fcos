import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { createManifest,digest,targets } from '../scripts/lib/rapid-release/contract.mjs';
import { STAFF_PAYMENT_REPORTER_PREDECESSOR,TRADE_FX_DEDICATED_REPORTER_PROFILE,
  weeklyActivationPaths,weeklyActivationReleaseId } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';
import { verifyWeeklyNativeAdmission,verifyWeeklyQualitySource,weeklyActivationWorkflow,
  validateWeeklyActivationProposal } from '../scripts/lib/rapid-release/nom-b-weekly-activation/native-admission.mjs';

const pins=targets();
const repoId=1278654816;
const owner={id:265701760,login:pins.account};
const environment={id:12345,name:'fcos-production-release',can_admins_bypass:false,
  protection_rules:[{type:'required_reviewers',reviewers:[{reviewer:owner}]}]};

function fixture() {
  const candidate={sha:'a'.repeat(40),sourceDigest:'b'.repeat(64),lockDigest:'c'.repeat(64)};
  const controllerSha='d'.repeat(40);
  const previous={sha:'1'.repeat(40),deploymentId:'dpl_Previous',configurationDigest:'2'.repeat(64),schemaDigest:'3'.repeat(64)};
  const manifest=createManifest({candidate,controllerSha,previous,releaseId:weeklyActivationReleaseId(candidate.sha),paths:weeklyActivationPaths,
    runtimeProfile:TRADE_FX_DEDICATED_REPORTER_PROFILE,reportingActorHash:STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
    reporterConfigDigest:STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
    publicEnvironment:{VITE_SUPABASE_URL:`https://${pins.supabaseProject}.supabase.co`,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_'+ 'p'.repeat(24)}});
  const build={schemaVersion:1,candidateSha:candidate.sha,sourceDigest:candidate.sourceDigest,lockDigest:candidate.lockDigest,
    controllerSha,node:manifest.build.node,buildId:manifest.build.buildId,artifactDigest:'4'.repeat(64),qualityPassed:true,performancePassed:true};
  const privateInput={hashes:['a','b','c'].map(char=>char.repeat(64)),nonce:'a'.repeat(64)};
  const rosterCommitment=digest({rosterDigest:digest(privateInput.hashes),nonce:privateInput.nonce});
  const proposal={kind:'fcos_nom_b_weekly_activation_v1',controllerSha,candidateSha:candidate.sha,
    manifestDigest:digest(manifest),qualityRunId:50,artifactDigest:build.artifactDigest,baselineInventoryDigest:'5'.repeat(64),
    configurationDigest:previous.configurationDigest,rosterCommitment,reporterDigest:'7'.repeat(64),
    vercelActorId:'approved-principal',settingsWriteDeadline:'2026-12-14T11:00:00.000Z',
    promotionDeadline:'2026-12-14T11:20:00.000Z',publishReleaseLabel:true};
  const env={GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'github-hosted',GITHUB_REPOSITORY:pins.repository,
    GITHUB_RUN_ID:'90',GITHUB_RUN_ATTEMPT:'1',GITHUB_SHA:'e'.repeat(40),FCOS_NOM_B_PROPOSAL_HASH:digest(proposal),
    FCOS_RAPID_RELEASE_ENABLED:'true',FCOS_RAPID_RELEASE_HANDOVER_ID:'60'};
  const run={id:90,run_attempt:1,repository:{id:repoId},actor:owner,triggering_actor:owner,event:'workflow_dispatch',
    head_sha:env.GITHUB_SHA,head_branch:'main',status:'in_progress',path:weeklyActivationWorkflow,
    display_title:`FCOS Nom B weekly activation ${digest(proposal)} ${candidate.sha}`};
  const quality={...run,id:50,status:'completed',conclusion:'success',path:'.github/workflows/fcos-rapid-release.yml',
    display_title:`FCOS rapid qualify ${digest(manifest)} ${candidate.sha}`};
  const jobs={total_count:2,jobs:[{name:'preflight',run_id:90,run_attempt:1,conclusion:'success'},
    {name:'activate',run_id:90,run_attempt:1,status:'in_progress'}]};
  const handoverPlan={controllerSha,handoverId:4};
  const planHash=digest(handoverPlan);
  const record={id:60,creator:owner,payload:{kind:'fcos_rapid_release_handover',attestationContract:'fcos-owner-recorded-handover/v1',
    qualificationPublisher:{account:pins.account,method:'protected_controller_api'},controllerSha,plan:handoverPlan,planHash,handoverId:4,
    databaseReceiptId:8,repository:pins.repository,projectId:pins.projectId,teamId:pins.teamId,unresolvedProductionOperations:0,
    oldWritersRetired:true,hostedQualificationPassed:true,eventSubscribersReviewed:true,inventoryDigest:'8'.repeat(64),
    nativeCoordinatorReadbackDigest:'9'.repeat(64),qualificationDigest:'8'.repeat(64),
    nativeReview:{planHash,reviewer:pins.account,reviewerId:owner.id,state:'approved',environment:environment.name,
      environmentId:environment.id,runId:70,jobId:71,reviewDigest:'8'.repeat(64),protectionDigest:'8'.repeat(64),
      dispatcherSha:'a'.repeat(40),workflowBlobSha:'b'.repeat(40),workflowPath:'.github/workflows/fcos-rapid-handover.yml',
      observedAt:'2026-12-13T11:20:00.000Z'}}};
  const controls={main:env.GITHUB_SHA,blob:'f'.repeat(40),frozen:'f'.repeat(40),review:'approved',databaseReads:0};
  const productionEnvironment=structuredClone(environment);
  const github={identity:async()=>({user:owner,repo:{id:repoId,permissions:{admin:true}}}),
    async read(path) {
      if(path.endsWith('/actions/runs/90'))return run;
      if(path.endsWith('/actions/runs/50'))return quality;
      if(path.includes('/runs/90/attempts/1/jobs'))return jobs;
      if(path.includes('/runs/50/attempts/1/jobs'))return {total_count:1,jobs:[{name:'quality',conclusion:'success'}]};
      if(path.endsWith('/branches/main'))return {protected:true,commit:{sha:controls.main}};
      if(path.endsWith('/deployments/60'))return record;
      if(path.includes('/contents/.github/workflows/'))return {type:'file',sha:path.endsWith(controllerSha)?controls.frozen:controls.blob};
      if(path.endsWith('/environments/fcos-production-release'))return productionEnvironment;
      if(path.endsWith('/approvals'))return [{state:controls.review,user:owner,environments:[environment]}];
      throw Error('unexpected fixture read');
    }};
  const options={github,proposal,manifest,build,env,requireReview:true,privateRoster:JSON.stringify(privateInput),
    verifyActiveDatabase:async value=>{controls.databaseReads++;assert.equal(value.databaseReceiptId,8);}};
  return {options,controls,productionEnvironment,run,quality,jobs,record};
}

test('preflight needs the frozen workflow and exact successful native producer before protected review',async()=>{
  const f=fixture();
  await verifyWeeklyQualitySource(f.options);
  const prepared=await verifyWeeklyNativeAdmission({...f.options,requireReview:false});
  assert.equal(prepared.plan.runId,90);
  assert.equal(prepared.review,undefined);
  assert.equal(f.controls.databaseReads,0);
  f.quality.run_attempt=2;
  await assert.rejects(verifyWeeklyQualitySource(f.options),{code:'NOM_B_WEEKLY_QUALITY_RUN_MISMATCH'});
});

test('protected admission binds the owner review, current controller, exact build and active database',async()=>{
  const f=fixture();
  const result=await verifyWeeklyNativeAdmission(f.options);
  assert.equal(result.review.decision,'approved');
  assert.equal(result.review.planDigest,digest(result.plan));
  assert.equal(typeof result.plan.rosterNonce,'string');
  assert.equal(f.controls.databaseReads,1);
});

for(const [name,mutate] of [
  ['a different artifact',f=>{f.options.build.artifactDigest='f'.repeat(64);}],
  ['a changed runner attempt',f=>{f.run.run_attempt=2;}],
  ['a missing native activation pointer',f=>{delete f.options.env.FCOS_RAPID_RELEASE_HANDOVER_ID;}],
  ['an unsigned controller workflow change',f=>{f.controls.frozen='a'.repeat(40);}],
  ['a stale main dispatcher',f=>{f.controls.main='1'.repeat(40);}],
  ['a pending environment review',f=>{f.controls.review='pending';}],
  ['administrator override enabled',f=>{f.productionEnvironment.can_admins_bypass=true;}],
  ['preflight skipped',f=>{f.jobs.jobs[0].conclusion='skipped';}],
]) test('protects the native executor from '+name,async()=>{
  const f=fixture();
  mutate(f);
  await assert.rejects(verifyWeeklyNativeAdmission(f.options));
  assert.equal(f.controls.databaseReads,0);
});

test('a proposal cannot expose recipient values or bypass the exact allowed fields',()=>{
  const f=fixture();
  assert.throws(()=>validateWeeklyActivationProposal({...f.options.proposal,recipients:['fixture@example.invalid']}),
    {code:'NOM_B_WEEKLY_PROPOSAL_FIELDS_INVALID'});
});

test('workflow keeps provider secrets behind Production review and downloads exactly the preflight artifact',()=>{
  const workflow=readFileSync(new URL('../'+weeklyActivationWorkflow,import.meta.url),'utf8');
  const [preflight,apply]=workflow.split('\n  activate:\n');
  assert.match(preflight,/group: fcos-production-release[\s\S]*cancel-in-progress: false/u);
  assert.match(preflight,/github\.ref_protected/u);
  assert.match(preflight,/rapid-release-nom-b-weekly-activation\.mjs preflight/u);
  assert.doesNotMatch(preflight,/secrets\./u);
  assert.match(apply,/needs: preflight\n    environment: fcos-production-release/u);
  assert.match(apply,/run-id: \$\{\{ needs\.preflight\.outputs\.quality_run \}\}/u);
  assert.match(apply,/rapid-release-nom-b-weekly-activation\.mjs activate/u);
  assert.match(apply,/FCOS_RAPID_RELEASE_LABELS_DB_ACCESS_TOKEN:.*FCOS_RAPID_RELEASE_LABELS_ENABLED/u);
  assert.doesNotMatch(apply,/\n\s+FCOS_RAPID_SUPABASE_ACCESS_TOKEN:|SFDX_AUTH_URL|deploy --/u);
});

test('protected plan refuses a changed recipient roster before any native reads',async()=>{
  const f=fixture();
  const input=JSON.parse(f.options.privateRoster);
  input.hashes[1]='e'.repeat(64);
  await assert.rejects(verifyWeeklyNativeAdmission({...f.options,privateRoster:JSON.stringify(input)}),
    {code:'NOM_B_WEEKLY_PRIVATE_ROSTER_CHANGED'});
  assert.equal(f.controls.databaseReads,0);
});

function recoveryFixture() {
  const f=fixture();
  const {env,github,proposal}=f.options;
  const originalHead='b'.repeat(64);
  const original={...f.run,id:89,status:'completed',updated_at:'2026-12-14T11:08:43Z'};
  const priorReview={state:'approved',user:owner,environments:[environment]};
  const step={name:'Apply only the reviewed Nom B weekly activation',started_at:'2026-12-14T11:04:00Z'};
  Object.assign(env,{FCOS_NOM_B_ORIGINAL_RUN_ID:'89',FCOS_NOM_B_ORIGINAL_JOURNAL_HEAD:originalHead});
  f.run.display_title=`FCOS Nom B weekly recovery 89 ${originalHead} ${digest(proposal)} ${proposal.candidateSha}`;
  const read=github.read;
  github.read=async path=>{
    if(path.endsWith('/runs/89'))return original;
    if(path.endsWith('/runs/89/approvals'))return [priorReview];
    if(path.includes('/runs/89/attempts/1/jobs'))return {total_count:1,
      jobs:[{name:'activate',run_id:89,run_attempt:1,status:'completed',steps:[step]}]};
    return read(path);
  };
  return {...f,original,priorReview,step};
}

test('recovery binds the native terminal run and both approvals to the original plan',async()=>{
  const f=recoveryFixture();
  const prepared=await verifyWeeklyNativeAdmission({...f.options,requireReview:false});
  const admitted=await verifyWeeklyNativeAdmission(f.options);
  assert.equal(prepared.plan.runId,89);
  assert.deepEqual(prepared.recoveryLocator,{originalRunId:89,originalHead:'b'.repeat(64)});
  assert.equal(admitted.review.runId,89);
  assert.equal(admitted.recovery.runId,90);
  assert.equal(admitted.recovery.originalCompletedAt,'2026-12-14T11:08:43.000Z');
});

for(const [name,mutate] of [
  ['original job is still active',f=>{f.original.status='in_progress';}],
  ['original review is missing',f=>{f.priorReview.state='pending';}],
  ['original apply did not start',f=>{f.step.started_at=null;}],
  ['approval belongs to another proposal',f=>{f.original.display_title=f.run.display_title;}],
  ['journal head is malformed',f=>{f.options.env.FCOS_NOM_B_ORIGINAL_JOURNAL_HEAD='not-a-digest';}],
  ['recovery points at itself',f=>{f.options.env.FCOS_NOM_B_ORIGINAL_RUN_ID='90';}],
]) test('protected recovery refuses when '+name,async()=>{
  const f=recoveryFixture();
  mutate(f);
  await assert.rejects(verifyWeeklyNativeAdmission(f.options));
  assert.equal(f.controls.databaseReads,0);
});
