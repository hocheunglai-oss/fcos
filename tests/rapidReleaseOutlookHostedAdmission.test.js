import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { verifyOrdinaryReporterSource } from '../scripts/lib/rapid-release/ordinary-reporter-source.mjs';
import { reviewedRoutineReporterBlobs, routineReporterScope, routineReporterReleaseId } from '../scripts/lib/rapid-release/routine-reporter-scope.mjs';
import { createManifest, selectChecks, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { DEFAULT_MODULE_INVENTORY } from '../scripts/lib/rapid-release/modules.mjs';
import { OUTLOOK_DEVEE_PILOT_LIVE, RELEASE_LIST_REPORTER_RELEASE, STAFF_PAYMENT_REPORTER_PREDECESSOR, TRADE_FX_DEDICATED_REPORTER_PROFILE, OUTLOOK_NATIVE_HANDOFF_LIVE, OUTLOOK_AFTER_BIMCO_LIVE, carriesTermsPilot, assertOutlookTermsPilotDeployment, inheritsStemFixedReporter } from '../scripts/lib/rapid-release/trade-fx-runtime-profile.mjs';

const old = '5add24401aa36a144452a3df217db0864ca150ce', first = 'a1ceddf6c6449d7bfad04d6e4585f471493aeeba';
const sha = '7609aed6194e06cd1d8513f5fb37d21e14233587';
const entries = reviewedRoutineReporterBlobs['outlook-hosted-nom-b'];
const file = (path, hash) => ({ path, sha:hash, mode:'100644', type:'blob' });
const directory = path => ({path,sha:'f'.repeat(40),mode:'040000',type:'tree'});
function fixture() {
 const repo={full_name:'hocheunglai-oss/fcos',id:1278654816,owner:{login:'hocheunglai-oss'}};
 const pr={state:'open',draft:false,number:3,user:{login:'hocheunglai-oss',id:265701760},head:{sha,repo},base:{sha:old,repo,ref:'main'}};
 const baseTree='c'.repeat(40), newTree='d'.repeat(40), lock='e'.repeat(40);
 const data={ repo, pr, before:{sha:baseTree,truncated:false,tree:[...entries.filter(x=>x[1]).map(x=>file(x[0],x[1])),file('package.json',lock),file('package-lock.json',lock)]},
  after:{sha:newTree,truncated:false,tree:[...['outlook','src/outlook','src/outlookFiling'].map(directory),...entries.map(x=>file(x[0],x[2])),file('package.json',lock),file('package-lock.json',lock)]},
  compare:{base_commit:{sha:old},merge_base_commit:{sha:old},status:'ahead',ahead_by:2,behind_by:0,total_commits:2,commits:[{sha:first,parents:[{sha:old}]},{sha,parents:[{sha:first}]}],files:entries.map(([filename,before])=>({filename,status:before?'modified':'added'}))} };
 const github={read:async route=>{
  if(route==='/repos/hocheunglai-oss/fcos')return data.repo;
  if(route.endsWith('/pulls?state=open&per_page=100&page=1'))return [data.pr];
  if(route.endsWith('/pulls/3'))return data.pr;
  if(route.endsWith('/git/ref/heads/main'))return {ref:'refs/heads/main',object:{type:'commit',sha:old}};
  if(route.endsWith(`/git/commits/${sha}`))return {sha,parents:[{sha:first}],tree:{sha:newTree}};
  if(route.endsWith(`/git/commits/${old}`))return {sha:old,tree:{sha:baseTree}};
  if(route.includes('/compare/'))return data.compare;
  if(route.endsWith(`/git/trees/${baseTree}?recursive=1`))return data.before;
  if(route.endsWith(`/git/trees/${newTree}?recursive=1`))return data.after;
  throw Error(route);
 }};
 return {data,github,manifest:{candidate:{sha},previous:{sha:old},paths:entries.map(x=>x[0]),releaseId:routineReporterReleaseId(sha)}};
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
