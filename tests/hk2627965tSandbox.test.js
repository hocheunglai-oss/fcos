import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { parseReviewedPackage } from '../scripts/lib/salesforce-reviewed-release.mjs';
import { assertDeveeSuccessor, assertDesktopReceipt, assertProformaSandboxController, checkHostedMirrorPreflight, fixtureKey, fixtureName, readRetainedFixture, assertSingleBundleJob, createSandboxJournal, preflightSandboxJournal, proformaValidationFailure, readSavedProformaMirror, sandboxPlanDigest, sandboxReleaseId } from '../scripts/release-hk2627965t-sandbox.mjs';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { baseline, candidate, fingerprint, materializeProformaSource, scope, sourceHash, xml } from '../scripts/lib/rapid-release/hk2627965t-source.mjs';

test('only the exact reviewed invoice bundle is packaged', () => {
  assert.deepEqual(parseReviewedPackage(xml),[scope]);
  assert.equal(materializeProformaSource(process.cwd()),candidate);
});

test('QAT requires owner-created literal desktop and PDF evidence for this DEVEE deployment', () => {
  const devee={id:123,created_at:'2026-12-09T08:00:00Z',payload:{data:{deploymentJob:'0AfHF000007NoGH0A0'}}};
  const receipt={id:456,created_at:'2026-12-09T08:10:00Z',sha:baseline,environment:'fcos-sandbox-desktop-acceptance-v1',
    creator:{id:265701760,login:'hocheunglai-oss'},payload:{kind:'fcos_hk2627965t_desktop_acceptance_v2',fingerprint,candidate,
      deveeReceiptId:devee.id,deveeDeploymentJob:devee.payload.data.deploymentJob,orgId:fcosSalesforceEnvironment('devee').orgId,
      synthetic:true,literalBrowser:true,reviewed:true,recorded:true,proformas:1,pdfFiles:1,operationIds:1,
      pdfVerified:true,settingsRestored:true,permissionsRestored:true,fixtureDisposition:'retained',fixtureKey,fixtureDigest:'b'.repeat(64),evidenceDigest:'a'.repeat(64)}};
  assert.doesNotThrow(()=>assertDesktopReceipt(receipt,456,devee));
  for (const change of [{pdfVerified:false},{pdfFiles:2},{fixtureDisposition:'removed'},{fixtureDigest:''},{permissionsRestored:false},{deveeReceiptId:999}]){
    assert.throws(()=>assertDesktopReceipt({...receipt,payload:{...receipt.payload,...change}},456,devee),/DESKTOP_ACCEPTANCE_REQUIRED/u);
  }
  assert.throws(()=>assertDesktopReceipt({...receipt,creator:{id:41898282,login:'github-actions[bot]'}},456,devee),/DESKTOP_ACCEPTANCE_REQUIRED/u);
});

test('Salesforce successful reports with extra metadata are rejected', () => {
  const id='0AfHF000007NoGH0A0';
  const report={id,done:true,status:'Succeeded',success:true,checkOnly:true,rollbackOnError:true,
    completedDate:'2026-12-09T08:00:00Z',numberComponentsTotal:1,numberComponentsDeployed:1,numberComponentErrors:0,
    numberTestsTotal:1,numberTestsCompleted:1,numberTestErrors:0,
    details:{componentSuccesses:[{success:true,componentType:'LightningComponentBundle',fullName:'fcbInvoiceForm'}],
      runTestResult:{successes:[{name:'FcosBuyerInvoiceValuationV2Test'}]}}};
  const environment=fcosSalesforceEnvironment('devee');
  assert.ok(assertSingleBundleJob(report,environment,id,true).apexTestProof);
  report.details.componentSuccesses.push({success:true,componentType:'Layout',fullName:'Payment__c-Payment Layout'});
  assert.throws(()=>assertSingleBundleJob(report,environment,id,true),/NATIVE_SCOPE_CHANGED/u);
});

test('sandbox workflow uses native protected serialization without Production credentials', () => {
  const workflow=readFileSync('.github/workflows/fcos-hk2627965t-sandbox.yml','utf8');
  assert.match(workflow,/group: fcos-production-release/u);
  assert.match(workflow,/github\.ref_protected/u);
  assert.match(workflow,/github\.run_attempt == '1'/u);
  assert.doesNotMatch(workflow,/FCOS_RAPID_SALESFORCE_PRODUCTION|VERCEL_TOKEN|SUPABASE_ACCESS_TOKEN/u);
  const [preflight,sandbox]=workflow.split('  sandbox:');
  assert.match(preflight,/^  preflight:/mu);
  assert.match(preflight,/deployments: read/u);
  assert.doesNotMatch(preflight,/environment:|FCOS_RAPID_DATABASE|FCOS_RAPID_SALESFORCE|MIRROR_TOKEN/u);
  assert.match(sandbox,/^    needs: preflight$/mu);
  assert.match(sandbox,/deployments: write/u);
});

function journalRecord(releaseId, creatorId, {manifestHash='fixture-manifest',event='release.complete',data={}}={}) {
  const content={schemaVersion:1,kind:'fcos_rapid_release_event',releaseId,manifestHash,sequence:0,previousHash:null,event,data};
  return {sha:baseline,creator:{id:creatorId},payload:{...content,recordHash:digest(content)}};
}

test('sandbox preflight accepts owner-authored prior journal entries but rejects unknown actors', async () => {
  const pages=async()=>[journalRecord('prior-release',265701760)];
  await assert.doesNotReject(()=>createSandboxJournal({pages}).assertNoUnresolvedOtherRelease());
  const untrustedPages=async()=>[journalRecord('prior-release',123456789)];
  await assert.rejects(()=>createSandboxJournal({pages:untrustedPages}).assertNoUnresolvedOtherRelease(),/JOURNAL_ACTOR_MISMATCH/u);
});

test('sandbox journal still rejects owner-authored records for its own workflow identity', async () => {
  const pages=async()=>[journalRecord(sandboxReleaseId,265701760)];
  await assert.rejects(()=>createSandboxJournal({pages}).read(),/JOURNAL_ACTOR_MISMATCH/u);
});

test('read-only preflight checks shared history and the exact sandbox journal under pinned identities', async () => {
  const paths=[];
  const rows=[journalRecord('prior-release',265701760),
    journalRecord(sandboxReleaseId,41898282,{manifestHash:sandboxPlanDigest,event:'release.prepared'})];
  const github={candidateSha:baseline,identity:async()=>({user:{id:41898282,login:'github-actions[bot]'},repo:{id:1278654816,owner:{id:265701760,login:'hocheunglai-oss'}}}),
    pages:async path=>{paths.push(path);return rows;}};
  const result=await preflightSandboxJournal(github,{actions:true});
  assert.equal(result.recordCount,1);
  assert.match(result.journalDigest,/^[a-f0-9]{64}$/u);
  assert.ok(paths.some(path=>path.includes('environment=fcos-release-journal-v1')));
  assert.ok(paths.some(path=>path.includes('sha='+baseline)));
});

test('read-only preflight stops on unresolved trusted history, invalid chains and wrong actors', async () => {
  const identity=async()=>({user:{id:41898282,login:'github-actions[bot]'},repo:{id:1278654816,owner:{id:265701760,login:'hocheunglai-oss'}}});
  const unresolved={identity,pages:async()=>[journalRecord('prior-release',265701760,{event:'stage.intent',data:{operationId:'intent-1'}})]};
  await assert.rejects(()=>preflightSandboxJournal(unresolved,{actions:true}),/EARLIER_RELEASE_OUTCOME_UNRESOLVED/u);
  const damaged=journalRecord('prior-release',265701760);damaged.payload.recordHash='0'.repeat(64);
  await assert.rejects(()=>preflightSandboxJournal({identity,pages:async()=>[damaged]},{actions:true}),/JOURNAL_DIGEST_INVALID/u);
  const wrongIdentity=async()=>({user:{id:123,login:'someone-else'},repo:{id:1278654816,owner:{id:265701760,login:'hocheunglai-oss'}}});
  await assert.rejects(()=>preflightSandboxJournal({identity:wrongIdentity,pages:async()=>[]},{actions:true}),/GITHUB_IDENTITY_CHANGED/u);
});

test('retained fixture proves one labeled proforma, unchanged source and exact initial PDF', () => {
  const id=n=>'a'.repeat(17)+n;
  const [stem,product,invoice,valuation,doc,version]=[1,2,3,4,5,6].map(id);
  const [request,fx]=['a'.repeat(64),'b'.repeat(64)];
  const rows=[
    {Id:stem,Name:fixtureName}, {Id:product,Issued__c:false},
    {Id:invoice,Proforma__c:true,Document_Operation_Id__c:'11111111-1111-4111-8111-111111111111',
      Document_Request_Fingerprint__c:request,Document_FX_Fingerprint__c:fx,File__c:'https://example.invalid/'+doc},
    {Id:valuation,Source_Record_Id__c:product}, {ContentDocumentId:doc},
    {Id:version,ContentSize:4096,FileExtension:'pdf',FirstPublishLocationId:invoice,VersionNumber:'1',
      Description:'FCOS buyer proforma v2 '+invoice+' '+request+' '+fx},
  ];
  const verify=(overrides={})=>{
    let read=0;
    return readRetainedFixture(()=>{
      const n=read++;
      return {done:true,totalSize:1,records:[{...rows[n],...overrides[n]}]};
    });
  };
  assert.equal(verify().invoiceId,invoice);
  for (const changed of [{0:{Name:'Real STEM'}},{1:{Issued__c:true}},{3:{Source_Record_Id__c:stem}},{5:{VersionNumber:'2'}}])
    assert.throws(()=>verify(changed),/PROFORMA_RETAINED_FIXTURE_CHANGED/u);
});

test('QAT mirror preflight gives a safe diagnostic when the scoped credential has expired', () => {
  const env={GITHUB_ACTIONS:'true',RUNNER_ENVIRONMENT:'github-hosted',GITHUB_REPOSITORY:'hocheunglai-oss/fcos',
    GITHUB_REF:'refs/heads/main',GITHUB_REF_PROTECTED:'true',FCOS_HK2627965T_PHASE:'qat'};
  let calls=0;
  assert.throws(()=>checkHostedMirrorPreflight(env,()=>{
    calls++; throw new Error('HTTP 401 Bad credentials: provider detail');
  }),/^Error: PROFORMA_HOSTED_MIRROR_PREFLIGHT_FAILED$/u);
  assert.equal(calls,1);
  assert.doesNotThrow(()=>checkHostedMirrorPreflight(env,()=>{calls++;}));
  assert.equal(calls,2);
  assert.throws(()=>checkHostedMirrorPreflight({...env,FCOS_HK2627965T_PHASE:'devee'},()=>{calls++;}),
    /PROTECTED_MIRROR_PREFLIGHT_REQUIRED/u);
  assert.equal(calls,2);
  const workflow=readFileSync('.github/workflows/fcos-hk2627965t-sandbox.yml','utf8');
  assert.ok(workflow.indexOf('--mirror-preflight')<workflow.indexOf('npm install --global @salesforce/cli'));
  assert.match(workflow,/name: Verify hosted mirror credential before Salesforce work\s+if: inputs.phase == 'qat'/u);
});

test('QAT adopts exact DEVEE receipts through verified finalized handovers and refuses a broken link',async()=>{
  const original={controllerSha:'bd8497c7f1fa3ac1847cece042aee08a052cbda0',deploymentId:8406571816,
    databaseReceiptId:170,planHash:'d33cf627efca05b2a773408777c9f3f486d0e0a4a18d9efd5265595620fede3e',
    handoverId:'original-devee',nativeCoordinatorReadbackDigest:'a'.repeat(64)};
  const intermediate={controllerSha:'8c679601f8d7757d7b3e6409d9fdf4a4c1800b80',deploymentId:8407844281,
    databaseReceiptId:172,planHash:'b'.repeat(64),handoverId:'intermediate-controller',nativeCoordinatorReadbackDigest:'c'.repeat(64)};
  const active={databaseReceiptId:174,plan:{supersedes:intermediate}};
  const initial={payload:{data:{revision:original.controllerSha,handoverId:original.deploymentId,runId:48282761551,
    baseline,scope,sourceHash}}};
  const prepared={id:8406716371,payload:{data:{revision:original.controllerSha,runId:48282761551,candidate,
    sourceHash,fingerprint,validationJob:'0AfHF000007NtHa0AK',deploymentJob:'0AfHF000007Nw480AC',state:'awaiting_desktop_acceptance'}}};
  const reads=[];
  const verifyParent=async ref=>{
    reads.push(ref.deploymentId);
    return ref===intermediate ? {...intermediate,plan:{supersedes:original}} : original;
  };
  await assert.doesNotReject(()=>assertDeveeSuccessor(active,initial,prepared,verifyParent));
  assert.deepEqual(reads,[intermediate.deploymentId,original.deploymentId]);
  await assert.rejects(()=>assertDeveeSuccessor(active,initial,prepared,async ref=>({...ref,planHash:'d'.repeat(64)})),
    /PROFORMA_DEVEE_HANDOVER_LINEAGE_CHANGED/u);
  await assert.rejects(()=>assertDeveeSuccessor(active,initial,prepared,async ref=>({...ref,plan:{supersedes:intermediate}})),
    /PROFORMA_DEVEE_HANDOVER_LINEAGE_CHANGED/u);
  const wrong={...prepared,id:99};
  await assert.rejects(()=>assertDeveeSuccessor(active,initial,wrong,verifyParent),/PROFORMA_DEVEE_SUCCESSOR_REQUIRED/u);
});


test('a verified push with a lost result is read back exactly once before QAT', async () => {
  const revision='74d14fd216c2e7265d643bad846938e3a17b61b4';
  const commit='32a8806009c9c18dc39c98811437e43ab9cff90f';
  const actor={id:265701760,login:'hocheunglai-oss'};
  const checkpoint={fingerprint,stage:'shared_mirror',operation:'publication',outcome:'pending'};
  const original={id:8410177819,created_at:'2026-12-09T13:03:13Z',payload:{
    recordHash:'f94c2b4f4e3add8aab27f054bce3b28a028493c8fe90c126daaee3a2849edd17',
    event:'salesforce.checkpoint',data:checkpoint,
  }};
  const job={id:148314909373,run_id:48307159841,run_attempt:1,name:'sandbox',conclusion:'failure',steps:[
    {name:'Publish mirror and run QAT phase',conclusion:'failure',started_at:'2026-12-09T13:02:00Z',completed_at:'2026-12-09T13:03:26Z'},
  ]};
  const run={id:48307159841,run_attempt:1,repository:{id:1278654816},event:'workflow_dispatch',head_branch:'main',
    head_sha:revision,status:'completed',conclusion:'failure',path:'.github/workflows/fcos-hk2627965t-sandbox.yml',
    display_title:'FCOS HK2627965T sandbox qat 8406716371 8407438061',actor,triggering_actor:actor};
  const reviews=[{state:'approved',user:actor,environments:[{id:23178773471,name:'fcos-production-release'}]}];
  const path='/repos/hocheunglai-oss/fcos/actions/runs/48307159841';
  const answers=new Map([[path,run],[path+'/attempts/1/jobs?per_page=100',{total_count:2,jobs:[job]}],[path+'/approvals',reviews]]);
  const read=async route=>structuredClone(answers.get(route));
  const report={commit,sourceTreeHash:sourceHash,pullRequest:{number:9,headRefOid:commit}};
  const calls=[];
  const readMirror=async pinned=>{
    assert.deepEqual(pinned,{pullRequest:9,commit});
    calls.push('read');
    return report;
  };
  const recordMirror=async (result,evidence)=>{
    assert.deepEqual(result,report);
    assert.deepEqual(evidence,{originalIntentId:original.id,originalIntentHash:original.payload.recordHash,originalRunId:run.id,originalJobId:job.id});
    calls.push('record');
  };
  const args={checkpoint,records:[original],read,readMirror,recordMirror};

  assert.equal(await readSavedProformaMirror(args),report);
  assert.deepEqual(calls,['read','record']);
  calls.length=0;
  await assert.rejects(readSavedProformaMirror({...args,records:[{...original,id:1}]}),/READBACK_REQUIRED/u);
  answers.set(path,{...run,head_sha:'a'.repeat(40)});
  await assert.rejects(readSavedProformaMirror(args),/RUN_CHANGED/u);
  answers.set(path,run);
  await assert.rejects(readSavedProformaMirror({...args,readMirror:async()=>({...report,sourceTreeHash:'b'.repeat(64)})}),/COMMIT_CHANGED/u);
  assert.deepEqual(calls,[]);
  assert.equal(await readSavedProformaMirror({...args,checkpoint:{outcome:'resolved',mirror:{pullRequest:9,commit}}}),report);
  assert.deepEqual(calls,['read']);
  assert.equal(await readSavedProformaMirror({...args,checkpoint:undefined}),null);
});


test('the mirror recovery dispatcher is limited to the active controller and sandbox paths', () => {
  const controller='74d14fd216c2e7265d643bad846938e3a17b61b4';
  const release={revision:'a'.repeat(40),controller,phase:'qat',handoverId:8410004136,
    parents:[controller,'b'.repeat(40)],
    changedPaths:['scripts/release-hk2627965t-sandbox.mjs','tests/hk2627965tSandbox.test.js']};
  assert.equal(assertProformaSandboxController(release),true);
  assert.equal(assertProformaSandboxController({...release,revision:controller}),false);
  for(const drift of [
    {phase:'devee'},{handoverId:1},{parents:['b'.repeat(40),controller]},
    {changedPaths:[...release.changedPaths,'.github/workflows/fcos-rapid-handover.yml']},
  ]) assert.throws(()=>assertProformaSandboxController({...release,...drift}),/RECOVERY_DISPATCHER_CHANGED/u);
});


test('a terminal failed validation retains its native job and reports the test dependency without raw logs', () => {
  const id='0AfBh000006qXfeKAE';
  const report={id,checkOnly:true,rollbackOnError:true,done:true,success:false,status:'Failed',numberTestErrors:6,
    details:{runTestResult:{failures:[{name:'FcosBuyerInvoiceValuationV2Test',
      stackTrace:'Class.MovementCompanyQueueable.getUploadToken: line 160, column 1\nClass.MovementCompanyQueueable.execute: line 59, column 1',
      message:'provider details that must not be printed'}]}}};
  assert.deepEqual(proformaValidationFailure(report,id),{code:'PROFORMA_VESSEL_UPLOAD_CONFIGURATION_UNAVAILABLE',jobId:id,testErrors:6,componentErrors:0});
  assert.equal(proformaValidationFailure({...report,done:false},id),null);
  assert.equal(proformaValidationFailure({...report,checkOnly:false},id),null);
  assert.equal(proformaValidationFailure(report,'0AfBh000006qXffKAE'),null);
  assert.equal(proformaValidationFailure({...report,details:{}},id).code,'PROFORMA_NATIVE_VALIDATION_FAILED');
});
