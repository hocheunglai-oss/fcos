import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { artifactDigest, assertBuildArtifact, credentialFreeBuildEnvironment } from '../scripts/lib/rapid-release/build.mjs';
import { createManifest, digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { githubClient, verifyExecution, nativeApproval, vercelProvider, assertNativeQualityProducer, assertFrozenWorkflow, RAPID_VERCEL_CLI_VERSION } from '../scripts/lib/rapid-release/providers.mjs';
import { editorDesktopCaseSetDigest } from '../scripts/lib/rapid-release/salesforce-devee-desktop-checkpoint.mjs';
const h = 'b'.repeat(64), sha = 'a'.repeat(40);
test('handover absence requires complete pagination including incomplete deployments', async () => {
  const observe = (pages) => {
    const requests = [];
    const provider = vercelProvider({ manifest: manifest(), env: { VERCEL_TOKEN: 'fixture-only' },
      execute(_command, args) {
        const url = new URL(args[1], 'https://api.vercel.com');
        assert.equal(url.searchParams.get('includeIncomplete'), 'true');
        requests.push(url.searchParams.get('until'));
        return JSON.stringify(pages.shift());
      } });
    const result = provider.discover({ phase: 'stage', operationId: 'qualification-stage',
      manifestHash: h, requireAbsentHandoverPlanHash: h });
    return { result, requests };
  };
  const first = { deployments: [{ meta: { fcosRapidOperationId: 'qualification-stage', fcosRapidManifestHash: 'older' } }], pagination: { next: 1234 } };
  const terminalPage = { deployments: [], pagination: { next: null } };
  const accepted = observe([first, terminalPage]);
  assert.deepEqual(await accepted.result, { outcome: 'absent' });
  assert.deepEqual(accepted.requests, [null, '1234']);
  await assert.rejects(observe([{ deployments: [] }]).result, /STAGE_PAGINATION_INCOMPLETE/u);
  await assert.rejects(observe([first, first]).result, /STAGE_PAGINATION_INCOMPLETE/u);
  const incomplete = { ...terminalPage, deployments: [{ state: 'INITIALIZING', meta: { fcosHandoverPlanHash: h } }] };
  await assert.rejects(observe([first, incomplete]).result, /STAGE_SUBMISSION_EXISTS/u);
});

function manifest(desktop = false) { return createManifest({candidate:{sha,sourceDigest:h,lockDigest:h},controllerSha:'c'.repeat(40),
 previous:{deploymentId:'dpl_old',sha:'d'.repeat(40),schemaDigest:h,configurationDigest:h},
 paths:desktop?['force-app/main/default/classes/FcosTradeCurrencyService.cls']:['src/components/dashboard/Table.jsx'],
 ...(desktop?{prerequisites:{adapter:'salesforce-reviewed-manifest',adapterDigest:h,
   plan:{mirrorPublication:'local-collaborator',deveeDesktopCaseSetDigest:editorDesktopCaseSetDigest}}}:{}),
 publicEnvironment:{VITE_SUPABASE_URL:`https://${targets().supabaseProject}.supabase.co`,VITE_SUPABASE_PUBLISHABLE_KEY:`sb_publishable_${'p'.repeat(25)}`},releaseId:'rapid-provider-tests'}); }
test('credential-free builder drops provider and private variables',()=>{
 const m=manifest(), env=credentialFreeBuildEnvironment(m,{PATH:'/bin',FCOS_RAPID_BUILD_HOME:'/tmp/private-home',VERCEL_TOKEN:'hidden',GITHUB_TOKEN:'hidden',SUPABASE_SERVICE_ROLE_KEY:'hidden',VITE_SECRET:'hidden'});
 for(const key of ['VERCEL_TOKEN','GITHUB_TOKEN','SUPABASE_SERVICE_ROLE_KEY','VITE_SECRET']) assert.equal(Object.hasOwn(env,key),false);
 assert.equal(env.FCOS_RAPID_BUILD_ID,m.build.buildId);
});
test('self-contained prebuilt references are bound; traversal/external references fail before credentials',()=>{
 const root=mkdtempSync(join(tmpdir(),'rapid-artifact-')),m=manifest(),out=join(root,'.vercel/output');
 try {
  mkdirSync(join(out,'functions/api.func'),{recursive:true});mkdirSync(join(out,'static'),{recursive:true});mkdirSync(join(out,'shared'),{recursive:true});
  writeFileSync(join(out,'config.json'),'{"version":3}');
  writeFileSync(join(out,'static/app-version.json'),JSON.stringify({buildId:m.build.buildId,commit:sha,sourceDigest:h}));
  writeFileSync(join(out,'shared/index.js'),'export default 1');
  const config=join(out,'functions/api.func/.vc-config.json');
  writeFileSync(config,JSON.stringify({runtime:'nodejs24.x',filePathMap:{'index.js':'.vercel/output/shared/index.js'}}));
  assertBuildArtifact(root,{artifactDigest:artifactDigest(out)},m);
  for(const ref of ['../../private.pem','/proc/self/environ','node_modules/private.js','.vercel/output/shared/../shared/index.js']){
   writeFileSync(config,JSON.stringify({filePathMap:{'index.js':ref}}));
   assert.throws(()=>assertBuildArtifact(root,{artifactDigest:artifactDigest(out)},m),/ARTIFACT_EXTERNAL_REFERENCE_FORBIDDEN/);
  }
 } finally {rmSync(root,{recursive:true,force:true});}
});
function nativeFixture(desktop = false) {
 const m=manifest(desktop),p=targets(),review={state:'approved',user:{login:p.account},environments:[{id:9,name:'fcos-production-release'}]};
 const plan={controllerSha:m.controllerSha,candidateSha:sha,handoverId:'native-fixture'};
 const setup={plan,attestationContract:'fcos-owner-recorded-handover/v1',qualificationPublisher:{account:p.account,method:'protected_controller_api'},handoverId:'native-fixture',databaseReceiptId:1,qualificationDigest:h,kind:'fcos_rapid_release_handover',controllerSha:m.controllerSha,candidateSha:sha,repository:p.repository,projectId:p.projectId,teamId:p.teamId,
 unresolvedProductionOperations:0,oldWritersRetired:true,hostedQualificationPassed:true,eventSubscribersReviewed:true,inventoryDigest:h,nativeCoordinatorReadbackDigest:h,
 finalApprovalEnvironment:'fcos-production-release',planHash:digest(plan),nativeReview:{runId:77,jobId:78,reviewDigest:digest(review),planHash:digest(plan),reviewer:p.account,reviewerId:7,state:'approved',environment:'fcos-production-release',environmentId:9,protectionDigest:h,dispatcherSha:m.controllerSha,workflowPath:'.github/workflows/fcos-rapid-handover.yml',workflowBlobSha:'e'.repeat(40),observedAt:new Date().toISOString()}};
 const run={id:88,head_sha:m.controllerSha,repository:{full_name:p.repository},event:'workflow_dispatch',path:'.github/workflows/fcos-rapid-release.yml',status:'in_progress',head_branch:'main',actor:{login:p.account,id:7},run_attempt:1,display_title:`FCOS rapid release ${digest(m)} ${sha}`,created_at:new Date().toISOString()};
 const environment={id:9,name:'fcos-production-release',can_admins_bypass:false,protection_rules:[{type:'required_reviewers',reviewers:[{reviewer:{login:p.account}}]}]};
 const gh={pages:async()=>[],identity:async()=>({user:{login:'github-actions[bot]',id:1},repo:{default_branch:'main'}}),read:async path=>{
  if(path.includes('/contents/.github/workflows/'))return{type:'file',sha:'e'.repeat(40)};
  if(path.endsWith('/deployments/100'))return{id:100,creator:{login:p.account},payload:setup};
  if(path.endsWith('/runs/88'))return run;
  if(path.endsWith('/runs/77'))return{id:77,head_sha:m.controllerSha,path:'.github/workflows/fcos-rapid-handover.yml',event:'workflow_dispatch',actor:{login:p.account},conclusion:'success',run_attempt:1,display_title:`FCOS rapid handover ${setup.planHash} ${sha}`};
  if(path.includes('/runs/77/jobs'))return{jobs:[{id:78,name:'handover-apply',conclusion:'success'}]};
  if(path.includes('/runs/88/jobs'))return{jobs:[{name:'go-live',status:'in_progress',started_at:new Date().toISOString(),run_id:run.id,run_attempt:run.run_attempt}]};
  if(path.endsWith('/approvals'))return[review];
  if(path.includes('/environments/'))return environment;
  throw Error(`unexpected native read ${path}`);
 }};
 return{m,gh,run,setup,env:{FCOS_RAPID_RELEASE_ENABLED:'true',FCOS_RAPID_RELEASE_HANDOVER_ID:'100',GITHUB_ACTIONS:'true',GITHUB_RUN_ID:'88',GITHUB_RUN_ATTEMPT:'1',GITHUB_REPOSITORY:p.repository,GITHUB_SHA:m.controllerSha}};
}
test('trusted activation values require the exact native Deployment ID', async () => {
 const fixture=nativeFixture();
 for(const pointer of ['', '12/../100', '9007199254740992']) {
  const env={...fixture.env,FCOS_RAPID_RELEASE_HANDOVER_ID:pointer};
  await assert.rejects(verifyExecution({github:fixture.gh,manifest:fixture.m,env,phase:'stage'}),/RAPID_RELEASE_HANDOVER_POINTER_REQUIRED/);
 }
 const read=fixture.gh.read;
 fixture.gh.read=async path=>path.endsWith('/deployments/100')?{...(await read(path)),id:101}:read(path);
 await assert.rejects(verifyExecution({github:fixture.gh,manifest:fixture.m,env:fixture.env,phase:'stage'}),/RAPID_RELEASE_HANDOVER_POINTER_CHANGED/);
});
test('native admission requires durable owner-recorded qualification and exact current manifest',async()=>{
 const f=nativeFixture();await verifyExecution({github:f.gh,manifest:f.m,env:f.env,phase:'stage'});
 f.setup.nativeReview.reviewer='unapproved-publisher';
 await assert.rejects(verifyExecution({github:f.gh,manifest:f.m,env:f.env,phase:'stage'}),/PERMANENT_HANDOVER_ATTESTATION_REQUIRED/);
});
test('rerun cannot renew old review and elapsed approval window is preserved',async()=>{
 const f=nativeFixture();f.run.run_attempt=2;
 await assert.rejects(nativeApproval({github:f.gh,manifest:f.m,staged:{id:'dpl_new'},env:f.env}),/FRESH_NATIVE_APPROVAL_REQUIRED/);
 f.run.run_attempt=1;f.run.created_at=new Date(Date.now()-25*60*60*1000).toISOString();
 await assert.rejects(nativeApproval({github:f.gh,manifest:f.m,staged:{id:'dpl_new'},env:f.env}),/EXACT_PRODUCTION_AUTHORIZATION_REQUIRED/);
});
test('installation journal identity does not require code push permission',async()=>{
 const p=targets(),gh=githubClient({token:'fake-test-token-123',actions:true,fetchImpl:async url=>({ok:true,redirected:false,json:async()=>url.endsWith('/users/github-actions%5Bbot%5D')?{login:'github-actions[bot]'}:{full_name:p.repository,archived:false,permissions:{pull:true,push:false}}})});
 assert.equal((await gh.identity()).user.login,'github-actions[bot]');
});
test('GitHub refusals retain only the safe route class, method, status and native request ID', async () => {
 const token='fixture-not-a-provider-credential';
 const path='/repos/'+targets().repository+'/actions/runs/49312726928/approvals?private=unexpected-query-content';
 let bodyRead=false;
 const gh=githubClient({token,actions:true,fetchImpl:async () => ({
   ok:false,redirected:false,status:403,
   headers:new Headers({'x-github-request-id':'A19C:BB1122:CC3344:DD5566:EE7788'}),
   json:async()=>{bodyRead=true;return {error:'provider response body'};}
 })});
 await assert.rejects(gh.read(path),error=>{
   assert.equal(error.code,'GITHUB_REQUEST_REFUSED');
   assert.deepEqual(error.diagnostic,{route:'workflow-approvals',method:'GET',status:403,requestId:'A19C:BB1122:CC3344:DD5566:EE7788'});
   assert.doesNotMatch(JSON.stringify(error.diagnostic),/unexpected-query-content|fixture-not-a-provider-credential|49312726928|provider response body/);
   return true;
 });
 assert.equal(bodyRead,false);
 const unknown=githubClient({token,actions:true,fetchImpl:async () => ({
   ok:false,redirected:false,status:503,headers:new Headers({'x-github-request-id':'private response header'})
 })});
 await assert.rejects(unknown.read('/repos/'+targets().repository+'/unrecognized/private-name'),error=>{
   assert.deepEqual(error.diagnostic,{route:'other',method:'GET',status:503});
   return true;
 });
});
test('valid durable native approval survives a job interruption without refreshing its age',async()=>{
 const f=nativeFixture(),approvedAt=new Date(Date.now()-7200000).toISOString();
 const saved={manifestHash:digest(f.m),candidateSha:f.m.candidate.sha,buildId:f.m.build.buildId,deploymentId:'dpl_new',previousDeploymentId:'dpl_old',
  environment:'fcos-production-release',reviewer:targets().account,nativeReviewVerified:true,runId:88,approvedAt};
 const content={schemaVersion:1,kind:'fcos_rapid_release_event',releaseId:f.m.releaseId,manifestHash:digest(f.m),sequence:0,previousHash:null,event:'approval.accepted',data:saved};
 f.gh.pages=async()=>[{creator:{id:1},payload:{...content,recordHash:digest(content)}}];f.run.run_attempt=2;
 const actual=await nativeApproval({github:f.gh,manifest:f.m,staged:{id:'dpl_new'},env:f.env});
 assert.equal(actual.approvedAt,approvedAt);assert.deepEqual(actual,saved);
});
test('DEVEE desktop verifies the entire native receipt and blocks attempt two even with saved approval', async () => {
 const f = nativeFixture(true), staged = { id: 'dpl_new' };
 f.env.VERCEL_TOKEN = 'fixture-only';
 const provider = vercelProvider({ github: f.gh, manifest: f.m, env: f.env });
 const native = await nativeApproval({ github: f.gh, manifest: f.m, env: f.env, staged });
 await provider.verifyApproval(native, { staged });
 await assert.rejects(provider.verifyApproval({ ...native, approvedAt: new Date(Date.now() - 60_000).toISOString() }, { staged }), /APPROVAL_CHANGED/);
 const content = { schemaVersion: 1, kind: 'fcos_rapid_release_event', releaseId: f.m.releaseId, manifestHash: digest(f.m),
   sequence: 0, previousHash: null, event: 'approval.accepted', data: native };
 f.gh.pages = async () => [{ creator: { id: 1 }, payload: { ...content, recordHash: digest(content) } }];
 f.run.run_attempt = 2;
 f.env.GITHUB_RUN_ATTEMPT = '2';
 await assert.rejects(provider.verifyApproval(native, { staged }), /FRESH_NATIVE_APPROVAL_REQUIRED/);
});
test('successful quality survives downstream failure or cancellation; failed quality is never reused',async()=>{
 const f=nativeFixture();f.run.status='completed';f.run.path += '@main';
 const proof=await assertFrozenWorkflow({github:f.gh,controllerSha:f.m.controllerSha,dispatcherSha:f.run.head_sha});
 for(const conclusion of ['success','failure','cancelled','timed_out']) {
  f.run.conclusion=conclusion;
  assertNativeQualityProducer(f.run,{jobs:[{name:'quality',conclusion:'success'}]},f.m,proof);
 }
 assert.throws(()=>assertNativeQualityProducer(f.run,{jobs:[{name:'quality',conclusion:'failure'}]},f.m,proof),/PRIOR_NATIVE_QUALITY_REQUIRED/);
});

test('Vercel target pins default only for absent or empty overrides; explicit mismatches fail closed',async()=>{
 const p=targets();
 for(const overrides of [{},{VERCEL_ORG_ID:'',VERCEL_PROJECT_ID:''}]){
  let calls=0;
  const provider=vercelProvider({manifest:manifest(),env:{VERCEL_TOKEN:'fixture-only',...overrides},execute:(_command,args,options)=>{
   calls++;assert.equal(options.env.VERCEL_ORG_ID,p.teamId);assert.equal(options.env.VERCEL_PROJECT_ID,p.projectId);
   if(args[0]==='--version')return '68.2.0';if(args[0]==='whoami')return p.vercelAccount;
   return JSON.stringify({id:p.projectId,accountId:p.teamId,autoAssignCustomDomains:false});
  }});
  assert.equal((await provider.project()).id,p.projectId);assert.equal(calls,3);
 }
 for(const overrides of [{VERCEL_ORG_ID:'other'},{VERCEL_PROJECT_ID:'other'},{VERCEL_ORG_ID:' '},{VERCEL_PROJECT_ID:null}])
  assert.throws(()=>vercelProvider({manifest:manifest(),env:{VERCEL_TOKEN:'fixture-only',...overrides}}),/VERCEL_TARGET_CREDENTIAL_REQUIRED/);
});

test('stage uses existing governed secret slots without moving private values or requiring target variables',()=>{
 const workflow=readFileSync(new URL('../.github/workflows/fcos-rapid-release.yml',import.meta.url),'utf8');
 const stage=workflow.slice(workflow.indexOf('  stage-and-smoke:'),workflow.indexOf('  go-live:'));
 for(const name of ['secrets.FCOS_E2E_EMAIL','secrets.FCOS_E2E_PASSWORD','secrets.FCOS_HOSTED_RUNTIME_EMAIL','secrets.FCOS_HOSTED_RUNTIME_PASSWORD'])assert.ok(stage.includes(name));
 assert.ok(stage.includes('secrets.FCOS_RAPID_VERCEL_STAGE_TOKEN || secrets.FCOS_HOSTED_VERCEL_TOKEN'));
 assert.doesNotMatch(stage,/FCOS_HOSTED_RESTRICTED|vars\.FCOS_VERCEL_TEAM_ID|vars\.FCOS_VERCEL_PROJECT_ID/);
 const live=workflow.slice(workflow.indexOf('  go-live:'));assert.ok(live.includes('secrets.FCOS_HOSTED_NORMAL_EMAIL'));
 assert.doesNotMatch(live,/secrets\.FCOS_HOSTED_RUNTIME_EMAIL/);
});

test('activation of a newer controller immediately fences the previous controller source', async()=>{
 const f=nativeFixture(); f.setup.controllerSha='e'.repeat(40);
 await assert.rejects(verifyExecution({github:f.gh,manifest:f.m,env:f.env,phase:'stage'}),/PERMANENT_HANDOVER_ATTESTATION_REQUIRED/);
});

test('expired setup Actions history is unnecessary; a bot copy cannot replace the owner receipt',async()=>{
 const f=nativeFixture(),original=f.gh.read;let historicalReads=0;
 f.gh.read=async path=>{if(/\/runs\/77(?:\/|$)/.test(path)){historicalReads++;throw Error('historical run expired');}return original(path);};
 await verifyExecution({github:f.gh,manifest:f.m,env:f.env,phase:'stage'});assert.equal(historicalReads,0);
 f.gh.read=async path=>path.endsWith('/deployments/100')?{id:100,creator:{login:'github-actions[bot]'},payload:f.setup}:original(path);
 await assert.rejects(verifyExecution({github:f.gh,manifest:f.m,env:f.env,phase:'stage'}),/PERMANENT_HANDOVER_ATTESTATION_REQUIRED/);
});

test('ordinary dispatcher source changes reuse frozen controller only with identical admitted workflow bytes',async()=>{
 const f=nativeFixture();f.run.head_sha='f'.repeat(40);f.env.GITHUB_SHA=f.run.head_sha;
 await verifyExecution({github:f.gh,manifest:f.m,env:f.env,phase:'stage'});
 const original=f.gh.read;f.gh.read=async path=>path.includes('/contents/')&&path.endsWith('f'.repeat(40))?{type:'file',sha:'9'.repeat(40)}:original(path);
 await assert.rejects(verifyExecution({github:f.gh,manifest:f.m,env:f.env,phase:'stage'}),/DISPATCHER_WORKFLOW_CHANGED/);
});

function recoveryFixture() {
  const { m, gh, run } = nativeFixture();
  const owner = { login: targets().account, id: 7 };
  const repo = { id: 456, owner, default_branch: 'main' };
  const read = gh.read;
  Object.assign(run, { triggering_actor: owner, repository: { ...run.repository, id: repo.id }, status: 'waiting' });
  const qualityRun = { ...run, id: 89, status: 'completed', conclusion: 'success' };
  gh.identity = async () => ({ user: owner, repo });
  const staged = { target: 'production', id: 'dpl_stage', state: 'READY', sha: m.candidate.sha,
    buildId: m.build.buildId, artifactDigest: h, manifestHash: digest(m) };
  const build = { schemaVersion: 1, buildId: m.build.buildId, candidateSha: m.candidate.sha, sourceDigest: m.candidate.sourceDigest,
    lockDigest: m.candidate.lockDigest, artifactDigest: h, controllerSha: m.controllerSha, qualityPassed: true, performancePassed: true, node: m.build.node };
  const records = [
    { payload: { event: 'build.passed', data: build } },
    { payload: { event: 'stage.result', data: { outcome: 'applied', result: staged } } },
    { payload: { event: 'smoke.passed', data: { passed: true, deploymentId: staged.id, buildId: staged.buildId,
      businessWrites: 0, normalRole: true, login: true, restrictedAccess: true, modules: m.selection.modules } } },
  ];
  const archive = { id: 101, name: 'rapid-build-89', expired: false, workflow_run: { id: 89 }, digest: `sha256:${h}` };
  const activeRuns = [];
  gh.read = async path => {
    if (path.endsWith('_ENABLED')) return { value: 'true' };
    if (path.endsWith('_HANDOVER_ID')) return { value: '100' };
    if (path.endsWith('/branches/main')) return { protected: true, commit: { sha: m.controllerSha } };
    if (path.endsWith('/runs/89')) return qualityRun;
    if (path.includes('/runs/89/jobs')) return { jobs: [{ name: 'quality', conclusion: 'success' }] };
    if (path.includes('/runs/89/artifacts')) return { artifacts: [archive] };
    if (path.includes('/runs?event=')) return { workflow_runs: activeRuns };
    if (path.includes('/runs/88/attempts/1/jobs')) return { jobs: [
      { name: 'quality', conclusion: 'success' }, { name: 'stage-and-smoke', conclusion: 'success' },
      { name: 'go-live', status: 'waiting' },
    ] };
    if (path.endsWith('/pending_deployments')) return [{ current_user_can_approve: true, environment: { id: 9, name: 'fcos-production-release' } }];
    if (path.endsWith('/approvals')) return [];
    if (path.includes('/environments/')) {
      const environment = await read(path);
      environment.protection_rules[0].reviewers[0].reviewer.id = owner.id;
      return environment;
    }
    return read(path);
  };
  const live = { ...m.previous, currentDeploymentId: m.previous.deploymentId };
  const journal = { read: async () => records, assertNoUnresolvedOtherRelease: async () => {} };
  return { run, m, records, archive, live, activeRuns, staged, args: { github: gh, manifest: m, runId: 88,
    buildRunId: 89, journal, provider: { ready: async () => staged }, readCompatibility: async () => live } };
}

test('approval preflight exposes only the eligible first attempt and rejects an expired run', async () => {
  const { checkApprovalReadiness } = await import('../scripts/lib/rapid-release/recovery.mjs');
  const f = recoveryFixture();
  const ready = await checkApprovalReadiness(f.args);
  assert.deepEqual([ready.state, ready.attempt, ready.runId, ready.deploymentId],
    ['ready_for_exact_approval', 1, 88, 'dpl_stage']);
  f.run.run_attempt = 2;
  assert.equal((await checkApprovalReadiness(f.args)).state, 'fresh_attempt_one_required');
  f.records.push({ payload: { event: 'approval.accepted', data: { runId: 88, manifestHash: digest(f.m),
    candidateSha: f.m.candidate.sha, buildId: f.m.build.buildId, deploymentId: f.staged.id,
    previousDeploymentId: f.m.previous.deploymentId, environment: 'fcos-production-release',
    reviewer: targets().account, nativeReviewVerified: true, approvedAt: f.run.created_at } } });
  assert.equal((await checkApprovalReadiness(f.args)).state, 'reuse_original_approval');
  f.records.pop();
  f.run.run_attempt = 1;
  f.run.created_at = '2020-01-01T00:00:00Z';
  assert.equal((await checkApprovalReadiness(f.args)).reason, 'review_window_expired');
});

test('fresh-run recovery binds the original archive, deployment and retained checks without dispatching', async () => {
  const { planReleaseRecovery } = await import('../scripts/lib/rapid-release/recovery.mjs');
  const f = recoveryFixture();
  Object.assign(f.run, { run_attempt: 2, status: 'completed', conclusion: 'failure' });
  const plan = await planReleaseRecovery(f.args);
  assert.deepEqual([plan.state, plan.deploymentId, plan.originalBuildRunId, plan.retainedSmoke, plan.dispatched, plan.requiresExactApproval],
    ['fresh_attempt_one_required', 'dpl_stage', 89, true, false, true]);
  assert.deepEqual(plan.request, { ref: 'main', inputs: { mode: 'resume', candidate_sha: f.m.candidate.sha,
    resume_build_run_id: '89', manifest_json: JSON.stringify(f.m), manifest_hash: digest(f.m) } });

  f.archive.expired = true;
  await assert.rejects(planReleaseRecovery(f.args), /PRIOR_QUALITY_ARTIFACT_REQUIRED/);
  f.archive.expired = false;
  f.staged.artifactDigest = 'e'.repeat(64);
  await assert.rejects(planReleaseRecovery(f.args), /STAGED_ACCEPTANCE_CHANGED/);
  f.staged.artifactDigest = h;
  f.live.sha = 'e'.repeat(40);
  await assert.rejects(planReleaseRecovery(f.args), /PRODUCTION_BASELINE_CHANGED/);
  f.live.sha = f.m.previous.sha;
  f.activeRuns.push({ status: 'queued' });
  await assert.rejects(planReleaseRecovery(f.args), /COMPETING_RELEASE_RUN/);
  f.activeRuns.pop();
  f.records.push({ payload: { event: 'promote.intent', data: { operationId: 'original' } } });
  await assert.rejects(planReleaseRecovery(f.args), /ORIGINAL_OPERATION_READBACK_REQUIRED/);
  f.records.pop();
  f.records.push({ payload: { event: 'approval.accepted', data: { runId: 88 } } });
  await assert.rejects(planReleaseRecovery(f.args), /ORIGINAL_APPROVED_EXECUTION_REQUIRED/);
});

test('recovery requires fresh proof of the one protected-main handover fence', async () => {
  const { planReleaseRecovery } = await import('../scripts/lib/rapid-release/recovery.mjs');
  const f = recoveryFixture();
  Object.assign(f.run, { status: 'completed', conclusion: 'failure' });
  const github = f.args.github;
  const originalRead = github.read;
  const fence = 'cb50c7e1e0faea9239b511fcc37307228afa438c';
  const dispatcher = 'd58824f6b0a817fc93e94ed8e0b586e391eae487';
  const oldRun = { ...f.run, id: 47900090452, run_attempt: 1, status: 'queued', head_sha: dispatcher,
    path: '.github/workflows/fcos-rapid-handover.yml' };
  const observations = {
    jobs: { total_count: 0, jobs: [] }, pending: [], approvals: [],
    artifacts: { total_count: 0, artifacts: [] },
    workflow: { type: 'file', sha: 'eca1b01b028525f34bec6687e790f4efa6161a2b' },
    lineage: { status: 'ahead', merge_base_commit: { sha: fence } },
    protection: { enforce_admins: { enabled: true }, allow_force_pushes: { enabled: false }, allow_deletions: { enabled: false } },
  };
  github.read = async path => {
    if (path.includes('/fcos-rapid-handover.yml/runs?event=')) return { workflow_runs: [oldRun] };
    if (path.endsWith('/runs/47900090452')) return oldRun;
    if (path.includes('/runs/47900090452/attempts/1/jobs')) return observations.jobs;
    if (path.includes('/runs/47900090452/pending_deployments')) return observations.pending;
    if (path.includes('/runs/47900090452/approvals')) return observations.approvals;
    if (path.includes('/runs/47900090452/artifacts')) return observations.artifacts;
    if (path.includes(`/contents/${oldRun.path}?ref=${dispatcher}`)) return observations.workflow;
    if (path.includes(`/compare/${fence}...${f.m.controllerSha}`)) return observations.lineage;
    if (path.endsWith('/branches/main/protection')) return observations.protection;
    return originalRead(path);
  };
  assert.equal((await planReleaseRecovery(f.args)).deploymentId, f.staged.id);
  for (const [key, value] of Object.entries({
    jobs: { total_count: 1, jobs: [{}] }, pending: [{}], approvals: [{}], artifacts: { total_count: 1, artifacts: [{}] },
    workflow: { type: 'file', sha: '1'.repeat(40) }, lineage: { status: 'diverged', merge_base_commit: { sha: fence } },
    protection: { ...observations.protection, allow_force_pushes: { enabled: true } },
  })) {
    const saved = observations[key];
    observations[key] = value;
    await assert.rejects(planReleaseRecovery(f.args), /COMPETING_RELEASE_RUN/);
    observations[key] = saved;
  }
  oldRun.run_attempt = 2;
  await assert.rejects(planReleaseRecovery(f.args), /COMPETING_RELEASE_RUN/);
  oldRun.run_attempt = 1;
  f.activeRuns.push({ status: 'queued' });
  await assert.rejects(planReleaseRecovery(f.args), /COMPETING_RELEASE_RUN/);
});

test('rapid release and successor workflows install the exact provider CLI pin', async () => {
  for (const [path, count] of [['release', 3], ['handover', 1], ['handover-recovery', 1]]) {
    const workflow = readFileSync(new URL('../.github/workflows/fcos-rapid-' + path + '.yml', import.meta.url), 'utf8');
    assert.deepEqual([...workflow.matchAll(/npm install --global vercel@(\S+)/g)].map(match => match[1]),
      Array(count).fill(RAPID_VERCEL_CLI_VERSION));
  }
  const attempted = [];
  const provider = vercelProvider({ env: { VERCEL_TOKEN: 'fixture-only' }, execute: (_command, args) => {
    attempted.push(args[0]);
    return '54.20.1';
  } });
  await assert.rejects(provider.project(), /VERCEL_ACCOUNT_OR_VERSION_MISMATCH/);
  assert.deepEqual(attempted, ['--version']);
});
