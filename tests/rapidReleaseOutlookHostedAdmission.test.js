import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyOrdinaryReporterSource } from '../scripts/lib/rapid-release/ordinary-reporter-source.mjs';
import { outlookStartupRelease, outlookStartupScope, reviewedRoutineReporterBlobs, routineReporterScope,
 routineReporterReleaseId } from '../scripts/lib/rapid-release/routine-reporter-scope.mjs';
import { createManifest, selectChecks, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import { OUTLOOK_DEVEE_PILOT_LIVE, RELEASE_LIST_REPORTER_RELEASE, STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE, OUTLOOK_NATIVE_HANDOFF_LIVE, OUTLOOK_AFTER_BIMCO_LIVE, carriesTermsPilot, assertOutlookTermsPilotDeployment, inheritsStemFixedReporter } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';
import { isOutlookStartupContinuation, isReleaseListControllerQualification, OUTLOOK_STARTUP_BASE_SOURCE, OUTLOOK_STARTUP_LIVE,
 OUTLOOK_STARTUP_RELEASE_QUALIFICATION_ID, requireTradeFxRuntimeAdmission, requiresMonthlyOfficeWorkbookSmoke,
 tradeFxRuntimeProfileArgs, weeklyActivationPaths, weeklyActivationReleaseId } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const old = '5add24401aa36a144452a3df217db0864ca150ce', first = 'a1ceddf6c6449d7bfad04d6e4585f471493aeeba';
const sha = '7609aed6194e06cd1d8513f5fb37d21e14233587';
const entries = reviewedRoutineReporterBlobs['outlook-hosted-nom-b'];
const file = (path, hash) => ({ path, sha:hash, mode:'100644', type:'blob' });
const directory = path => ({path,sha:'f'.repeat(40),mode:'040000',type:'tree'});
function fixture(startup = false) {
 const candidate = startup ? outlookStartupRelease.candidate : {sha};
 const oldSha = startup ? outlookStartupRelease.previousSha : old;
 const changed = startup ? reviewedRoutineReporterBlobs[outlookStartupScope] : entries;
 const pathToHead = startup ? [
  'e0535c3e65b4b6782183257640affa06160edced', '164c391b1000f50b00043fb6f1136e86b0f8b2f8',
  '8013487546e9eeed0b72497ad71ddb74d22866cf', candidate.sha,
 ] : [first, candidate.sha];
 const number = startup ? 514 : 3;
 const repo={full_name:'hocheunglai-oss/fcos',id:1278654816,owner:{login:'hocheunglai-oss'}};
 const pr={state:'open',draft:false,number,user:{login:'hocheunglai-oss',id:265701760},head:{sha:candidate.sha,repo},base:{sha:oldSha,repo,ref:'main'}};
 const baseTree='c'.repeat(40), newTree='d'.repeat(40), lock='e'.repeat(40);
 const unchanged = startup ? [] : [file('package.json',lock),file('package-lock.json',lock)];
 const directories = ['outlook','src/outlook','src/outlookFiling'].map(directory);
 const data={ repo, pr, before:{sha:baseTree,truncated:false,tree:[...(startup ? directories : []),...changed.filter(x=>x[1]).map(x=>file(x[0],x[1])),...unchanged]},
  after:{sha:newTree,truncated:false,tree:[...directories,...changed.map(x=>file(x[0],x[2])),...unchanged]},
  compare:{base_commit:{sha:oldSha},merge_base_commit:{sha:oldSha},status:'ahead',ahead_by:pathToHead.length,behind_by:0,total_commits:pathToHead.length,
   commits:pathToHead.map((sha,index)=>({sha,parents:[{sha:index===0 ? oldSha : pathToHead[index-1]}]})),
   files:changed.map(([filename,before])=>({filename,status:before?'modified':'added'}))} };
 const github={read:async route=>{
  if(route==='/repos/hocheunglai-oss/fcos')return data.repo;
  if(route.endsWith('/pulls?state=open&per_page=100&page=1'))return [data.pr];
  if(route.endsWith(`/pulls/${number}`))return data.pr;
  if(route.endsWith('/git/ref/heads/main'))return {ref:'refs/heads/main',object:{type:'commit',sha:oldSha}};
  if(route.endsWith(`/git/commits/${candidate.sha}`))return {sha:candidate.sha,parents:[{sha:pathToHead.at(-2)}],tree:{sha:newTree}};
  if(route.endsWith(`/git/commits/${oldSha}`))return {sha:oldSha,tree:{sha:baseTree}};
  if(route.includes('/compare/'))return data.compare;
  if(route.endsWith(`/git/trees/${baseTree}?recursive=1`))return data.before;
  if(route.endsWith(`/git/trees/${newTree}?recursive=1`))return data.after;
  throw Error(route);
 }};
 return {data,github,manifest:{candidate:{...candidate},previous:{sha:oldSha},paths:changed.map(x=>x[0]),releaseId:routineReporterReleaseId(candidate.sha)}};
}
test('exact reviewed hosted Outlook blobs and broad normal-role scope',async()=>{
 assert.equal(entries.length,19);
 assert.equal(createHash('sha256').update(JSON.stringify(entries)).digest('hex'),'6c8459a2a886e12cd3a70416c543fda56a81246ece06c529d2c937b96653a90d');
 const f=fixture(); assert.equal(routineReporterScope(f.manifest.paths),'outlook-hosted-nom-b');
 assert.equal((await verifyOrdinaryReporterSource(f)).candidate,sha);
 const selection=selectChecks(f.manifest.paths);
 assert.equal(selection.broad,true); assert.equal(selection.normalRole,true); assert.equal(selection.database,false); assert.equal(selection.salesforce,false);
 const manifest=createManifest({controllerSha:'a'.repeat(40),candidate:{sha,sourceDigest:'b'.repeat(64),lockDigest:RELEASE_LIST_REPORTER_RELEASE.candidate.lockDigest},previous:OUTLOOK_DEVEE_PILOT_LIVE,moduleInventory:[...DEFAULT_MODULE_INVENTORY,{id:'terms_management',path:'/terms-management'}],publicEnvironment:{VITE_SUPABASE_URL:`https://${targets().supabaseProject}.supabase.co`,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic_qualification_only'},paths:f.manifest.paths,releaseId:f.manifest.releaseId,runtimeProfile:TRADE_FX_DEDICATED_REPORTER_PROFILE,reportingActorHash:STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,reporterConfigDigest:STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest});
 assert.equal(inheritsStemFixedReporter(manifest),true); assert.equal(manifest.selection.broad,true); assert.equal(manifest.selection.normalRole,true);
});
test('refuses every altered before/after blob and unrelated paths',async()=>{
 for(const [path,before] of entries){
  const f=fixture(); f.data.after.tree.find(x=>x.path===path).sha='9'.repeat(40); await assert.rejects(verifyOrdinaryReporterSource(f),/ORDINARY_REPORTER_SOURCE_INVALID/);
  if(before){const b=fixture();b.data.before.tree.find(x=>x.path===path).sha='9'.repeat(40);await assert.rejects(verifyOrdinaryReporterSource(b),/ORDINARY_REPORTER_SOURCE_INVALID/);}
  else {const b=fixture();b.data.before.tree.push(file(path,'9'.repeat(40)));await assert.rejects(verifyOrdinaryReporterSource(b),/ORDINARY_REPORTER_SOURCE_INVALID/);}
 }
 const f=fixture(); f.data.after.tree.push(file('api/unrelated.js','9'.repeat(40))); await assert.rejects(verifyOrdinaryReporterSource(f),/ORDINARY_REPORTER_SOURCE_INVALID/);
 assert.equal(routineReporterScope([...f.manifest.paths,'api/unrelated.js']),null);
});

test('allows only new directories that contain reviewed added Outlook blobs',async()=>{
 for(const entry of [directory('unreviewed'),directory('outlook/empty'),file('outlook/private.json','9'.repeat(40))]){
  const f=fixture();
  f.data.after.tree.push(entry);
  await assert.rejects(verifyOrdinaryReporterSource(f),/ORDINARY_REPORTER_SOURCE_INVALID/);
 }
 const replaced=fixture();
 replaced.data.before.tree.push(file('outlook','9'.repeat(40)));
 await assert.rejects(verifyOrdinaryReporterSource(replaced),/ORDINARY_REPORTER_SOURCE_INVALID/);
});


test('native Outlook fix binds its exact candidate and carries the live Terms pilot', () => {
 const sha = 'a778db43dc2ea60677f052e9844d6e51d8308c90';
 const paths = reviewedRoutineReporterBlobs['outlook-native-handoff-fix'].map(([path]) => path);
 const options = {
  controllerSha:'a'.repeat(40),
  candidate:{sha,sourceDigest:'b'.repeat(64),lockDigest:'f74798f4d7b49a29d92341fe41346c5caaedbe4cf116e6218ab8d97f93e7ce23'},
  previous:OUTLOOK_NATIVE_HANDOFF_LIVE,
  moduleInventory:[...DEFAULT_MODULE_INVENTORY,{id:'terms_management',path:'/terms-management'}],
  publicEnvironment:{VITE_SUPABASE_URL:`https://${targets().supabaseProject}.supabase.co`,VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic_qualification_only'},
  paths,releaseId:routineReporterReleaseId(sha),runtimeProfile:TRADE_FX_DEDICATED_REPORTER_PROFILE,
  reportingActorHash:STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest:STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest,
 };
 const manifest = createManifest(options);
 assert.equal(carriesTermsPilot(manifest), true);
 const afterBimcoSha = '68f709ee89bb002eb5e75bc378c07d1bfb057dac';
 const afterBimcoOptions = {...options, candidate:{...options.candidate,sha:afterBimcoSha},releaseId:routineReporterReleaseId(afterBimcoSha)};
 assert.equal(carriesTermsPilot(createManifest({...afterBimcoOptions,previous:OUTLOOK_AFTER_BIMCO_LIVE})),true);
 assert.throws(() => createManifest(afterBimcoOptions), /OUTLOOK_NATIVE_HANDOFF_BASELINE_INVALID/);
 assert.throws(() => createManifest({...options,previous:OUTLOOK_AFTER_BIMCO_LIVE}), /OUTLOOK_NATIVE_HANDOFF_BASELINE_INVALID/);
 assert.equal(routineReporterScope([...paths, 'api/unrelated.js']), null);
 assert.throws(() => createManifest({...options, previous:OUTLOOK_DEVEE_PILOT_LIVE}), /OUTLOOK_NATIVE_HANDOFF_BASELINE_INVALID/);
 assert.throws(() => createManifest({...options, candidate:{...options.candidate,lockDigest:'c'.repeat(64)}}), /OUTLOOK_NATIVE_HANDOFF_BASELINE_INVALID/);
 const otherSha = 'c'.repeat(40);
 assert.throws(() => createManifest({...options, candidate:{...options.candidate,sha:otherSha},releaseId:routineReporterReleaseId(otherSha)}), /OUTLOOK_NATIVE_HANDOFF_BASELINE_INVALID/);
 assert.throws(() => assertOutlookTermsPilotDeployment(manifest,{meta:{githubCommitSha:sha},env:['FCOS_TERMS_MODE']}), /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/);
 assert.doesNotThrow(() => assertOutlookTermsPilotDeployment(manifest,{meta:{githubCommitSha:sha},env:['FCOS_TERMS_MODE','FCOS_TERMS_MANAGER_SHA256']}));
});

test('Outlook startup admits PR 514 and requires exact package and application blobs', async () => {
 const f = fixture(true);
 assert.equal(f.manifest.paths.length, 35);
 assert.equal(routineReporterScope(f.manifest.paths), outlookStartupScope);
 assert.equal(createHash('sha256').update(JSON.stringify(reviewedRoutineReporterBlobs[outlookStartupScope])).digest('hex'),
  '67fb4418a5afecb32f147e637f92c60701d4e5f53e254088d2a683c3e9d9ddb8');
 assert.equal((await verifyOrdinaryReporterSource(f)).prNumber, 514);
 for (const change of [
  ({data}) => { data.pr.number = 515; },
  ({data}) => { data.pr.base.sha = old; },
  ({data}) => { data.compare.commits[0].parents[0].sha = old; },
  ({data}) => { data.after.tree.push(file('api/unrelated.js', '9'.repeat(40))); },
  ({manifest}) => { manifest.candidate.sha = '9'.repeat(40); manifest.releaseId = routineReporterReleaseId(manifest.candidate.sha); },
  ({manifest}) => { manifest.candidate.lockDigest = OUTLOOK_STARTUP_BASE_SOURCE.lockDigest; },
 ]) {
  const altered = fixture(true);
  change(altered);
  await assert.rejects(verifyOrdinaryReporterSource(altered), /ORDINARY_REPORTER_SOURCE_INVALID/u);
 }
 for (const [path, oldBlob] of reviewedRoutineReporterBlobs[outlookStartupScope]) {
  const altered = fixture(true);
  altered.data.after.tree.find(entry => entry.path === path).sha = '9'.repeat(40);
  await assert.rejects(verifyOrdinaryReporterSource(altered), /ORDINARY_REPORTER_SOURCE_INVALID/u, path);
  const prior = fixture(true);
  if (oldBlob) prior.data.before.tree.find(entry => entry.path === path).sha = '9'.repeat(40);
  else prior.data.before.tree.push(file(path, '9'.repeat(40)));
  await assert.rejects(verifyOrdinaryReporterSource(prior), /ORDINARY_REPORTER_SOURCE_INVALID/u, path);
 }
 const ordinary = fixture();
 ordinary.data.after.tree = ordinary.data.after.tree.map(entry => entry.path === 'package-lock.json' ? {...entry,sha:'9'.repeat(40)} : entry);
 await assert.rejects(verifyOrdinaryReporterSource(ordinary), /ORDINARY_REPORTER_SOURCE_INVALID/u);
});

test('Startup carries Terms, signed reporting and the live module inventory through the normal release profile', async () => {
 const moduleInventory = [...DEFAULT_MODULE_INVENTORY.filter(module => module.id !== 'xero_portal'),
  {id:'terms_management',path:'/terms-management'}];
 const options = {...fixture(true).manifest, controllerSha:'a'.repeat(40), previous:OUTLOOK_STARTUP_LIVE, moduleInventory,
  publicEnvironment:{VITE_SUPABASE_URL:`https://${targets().supabaseProject}.supabase.co`,
   VITE_SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic_qualification_only'},
  runtimeProfile:TRADE_FX_DEDICATED_REPORTER_PROFILE, reportingActorHash:STAFF_PAYMENT_REPORTER_PREDECESSOR.reportingActorHash,
  reporterConfigDigest:STAFF_PAYMENT_REPORTER_PREDECESSOR.reporterConfigDigest};
 const manifest = createManifest(options);
 assert.ok(isOutlookStartupContinuation(manifest));
 assert.ok(inheritsStemFixedReporter(manifest));
 assert.ok(requiresMonthlyOfficeWorkbookSmoke(manifest));
 assert.ok(carriesTermsPilot(manifest));
 assert.equal(manifest.selection.normalRole, true);
 assert.equal(manifest.selection.database, false);
 assert.equal(manifest.selection.salesforce, false);
 assert.ok(tradeFxRuntimeProfileArgs(manifest, 'b'.repeat(64)).includes('FCOS_TERMS_MODE=pilot'));
 const env = ['FCOS_TERMS_MODE','FCOS_TERMS_MANAGER_SHA256'];
 for (const deployment of [{id:OUTLOOK_STARTUP_LIVE.deploymentId}, {meta:{githubCommitSha:options.candidate.sha}}]) {
  assert.throws(() => assertOutlookTermsPilotDeployment(manifest, {...deployment,env:env.slice(1)}), /OUTLOOK_TERMS_PILOT_DEPLOYMENT_MISMATCH/u);
  assert.doesNotThrow(() => assertOutlookTermsPilotDeployment(manifest, {...deployment,env}));
 }
 for (const altered of [
  {candidate:{...options.candidate,lockDigest:OUTLOOK_STARTUP_BASE_SOURCE.lockDigest}},
  {candidate:{...options.candidate,sourceDigest:'9'.repeat(64)}},
  {previous:{...options.previous,deploymentId:'dpl_Other'}},
  {releaseId:'rapid-e910e06374c4-ordinary-app'},
  {releaseId:weeklyActivationReleaseId(options.candidate.sha),paths:weeklyActivationPaths},
  {moduleInventory:moduleInventory.filter(module=>module.id!=='terms_management')},
 ]) assert.throws(() => createManifest({...options,...altered}), /OUTLOOK_STARTUP_RELEASE_SCOPE_INVALID/u);

 const qualification = {...options,candidate:OUTLOOK_STARTUP_BASE_SOURCE,paths:[],releaseId:OUTLOOK_STARTUP_RELEASE_QUALIFICATION_ID,
  runtimeProfile:undefined,reportingActorHash:undefined,reporterConfigDigest:undefined};
 const unchanged = createManifest(qualification);
 assert.ok(isReleaseListControllerQualification(unchanged));
 await assert.doesNotReject(requireTradeFxRuntimeAdmission({manifest:unchanged,phase:'handover-qualification'}));
 await assert.rejects(requireTradeFxRuntimeAdmission({manifest:unchanged,phase:'stage'}), /RELEASE_LIST_CONTROLLER_QUALIFICATION_ONLY/u);
 assert.throws(() => createManifest({...qualification,candidate:options.candidate}), /OUTLOOK_STARTUP_RELEASE_CONTROLLER_QUALIFICATION_SCOPE_INVALID/u);
});
