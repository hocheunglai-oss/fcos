import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { setTimeout as delay } from 'node:timers/promises';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { digest, git, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { handoverDigest } from './lib/rapid-release/handover.mjs';
import { assertPermanentHandover, githubClient } from './lib/rapid-release/providers.mjs';
import { readReviewedInventory } from './lib/salesforce-reviewed-release.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { executeSharedMirror, readSharedMirrorSuccessor, sourceInventory } from './sync-salesforce-shared-repository.mjs';
import { assertDesktopReceipt, createSandboxJournal, readRetainedFixture } from './release-hk2627965t-sandbox.mjs';
import { baseline, candidate as originalCandidate, metadata, sourceHash as originalHash } from './lib/rapid-release/hk2627965t-source.mjs';
import { fixtureCandidate, fixtureComponentFiles, fixtureQatScope, fixtureQatXml, fixtureSourceHash,
  fixtureValidationJob, materializeFixtureSource, verifyFixtureReadback } from './lib/rapid-release/hk2627965t-fixture-source.mjs';
import { fixturePromotion, runProformaFixturePromotion } from './lib/rapid-release/hk2627965t-fixture-promotion.mjs';

const controller='74d14fd216c2e7265d643bad846938e3a17b61b4', predecessor='dfe4bcbc6d258e8bf35e1dd3a96067ed89114536';
const firstFixtureDispatcher='2aadaf02aae9d165305a0768b45d872bfa9ba915';
const owner=265701760, bot=41898282, repoId=1278654816, handoverId=8410004136, databaseReceiptId=176, gateId=23178773471;
const workflow='.github/workflows/fcos-hk2627965t-sandbox.yml';
const reviewComment='Approve HK2627965T fixture sandbox continuation for '+fixtureCandidate;
const api='/repos/'+targets().repository;
const originalDeveeReceipt=8406716371, originalDesktopReceipt=8407438061;
const ownerActor=actor=>actor?.id===owner && actor.login===targets().account;
const sourcePaths=[workflow,'config/hk2627965t/fixture.commit','config/hk2627965t/fixture.patch.b64',
  'scripts/lib/rapid-release/hk2627965t-fixture-promotion.mjs','scripts/lib/rapid-release/hk2627965t-fixture-source.mjs',
  'scripts/release-hk2627965t-fixture.mjs','scripts/release-hk2627965t-sandbox.mjs','scripts/sync-salesforce-shared-repository.mjs',
  'tests/hk2627965tFixturePromotion.test.js','tests/hk2627965tFixtureSource.test.js','tests/hk2627965tSandbox.test.js'];

export function assertFixtureDispatcher({parents,paths}) {
  const original=parents[0]===predecessor && paths.includes(workflow) && paths.every(path=>sourcePaths.includes(path));
  const recovery=parents[0]===firstFixtureDispatcher
    && paths.every(path=>['scripts/release-hk2627965t-fixture.mjs','tests/hk2627965tFixturePromotion.test.js'].includes(path));
  check(parents.length===2 && (original||recovery) && paths.includes('scripts/release-hk2627965t-fixture.mjs'),
  'PROFORMA_FIXTURE_DISPATCHER_CHANGED');
}

export async function verifyFixtureParentChain({handover,active,read,db}) {
  let record=handover, current=active;
  while(record.id!==8406571816){
    const parent=record.payload.plan.supersedes;
    check(Number.isSafeInteger(parent?.deploymentId) && parent.databaseReceiptId<current.databaseReceiptId,
      'PROFORMA_FIXTURE_PARENT_CHANGED');
    try {
      record=await read(api+'/deployments/'+parent.deploymentId);
    } catch {
      check(false,'PROFORMA_FIXTURE_PARENT_READBACK_FAILED');
    }
    check(record.id===parent.deploymentId,'PROFORMA_FIXTURE_PARENT_CHANGED');
    current=assertPermanentHandover(record,{controllerSha:parent.controllerSha},owner);
    const rows=(await db.query("select receipt_id,plan_hash,evidence from fcos_release_coordination.rapid_handover_receipts where receipt_id=$1 and phase='finalized'",[parent.databaseReceiptId])).rows;
    check(rows.length===1 && Number(rows[0].receipt_id)===current.databaseReceiptId && rows[0].plan_hash===current.planHash
      && handoverDigest(rows[0].evidence)===current.nativeCoordinatorReadbackDigest,'PROFORMA_FIXTURE_PARENT_CHANGED');
  }
}

function archive(cwd,revision,destination) {
  mkdirSync(destination);
  const bytes=execFileSync('git',['archive',revision,metadata,'sfdx-project.json'],{cwd,maxBuffer:96<<20});
  execFileSync('tar',['-xf','-','-C',destination],{input:bytes,stdio:['pipe','ignore','ignore']});
}

export function fixtureSalesforceCli({env,cwd:defaultCwd,run=spawnSync}) {
  return (stage,args,{cwd=defaultCwd,allowFailed=false,timeout=90000}={})=>{
    check(['devee','qat'].includes(stage) && (!allowFailed || args.slice(0,3).join(' ')==='project deploy report'),
      'PROFORMA_FIXTURE_SALESFORCE_CALL_REFUSED');
    const environment=fcosSalesforceEnvironment(stage);
    const result=run('sf',[...args,'--target-org',environment.alias,'--json'],{cwd,env,encoding:'utf8',
      timeout,maxBuffer:24<<20,stdio:['ignore','pipe','pipe']});
    check(!result.error && (result.status===0 || allowFailed && result.status===1),'PROFORMA_FIXTURE_SALESFORCE_COMMAND_FAILED');
    let reply;
    try { reply=JSON.parse(result.stdout); } catch { check(false,'PROFORMA_FIXTURE_SALESFORCE_RESPONSE_INVALID'); }
    check(reply.status===result.status && reply.result && (result.status===0 || reply.result.status==='Failed'),
      'PROFORMA_FIXTURE_SALESFORCE_RESPONSE_INVALID');
    return reply.result;
  };
}

export async function main(env) {
  const cwd=process.cwd(), revision=env.GITHUB_SHA, runId=Number(env.GITHUB_RUN_ID);
  check(env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted'
    && env.GITHUB_REPOSITORY===targets().repository && env.GITHUB_REF==='refs/heads/main'
    && env.GITHUB_REF_PROTECTED==='true' && env.GITHUB_RUN_ATTEMPT==='1' && env.GITHUB_WORKFLOW_SHA===revision
    && env.FCOS_HK2627965T_PHASE==='fixture' && env.FCOS_HK2627965T_DEVEE_RECEIPT===String(originalDeveeReceipt)
    && env.FCOS_HK2627965T_DESKTOP_RECEIPT===String(originalDesktopReceipt)
    && env.FCOS_RAPID_RELEASE_ENABLED==='true' && env.FCOS_RAPID_RELEASE_HANDOVER_ID===String(handoverId)
    && !Object.keys(env).some(key=>key.startsWith('FCOS_RAPID_SALESFORCE_PRODUCTION_'))
    && isSha(revision) && Number.isSafeInteger(runId) && runId>0 && git(cwd,['rev-parse','HEAD'])===revision
    && !git(cwd,['status','--porcelain','--untracked-files=no']), 'PROFORMA_FIXTURE_PROTECTED_RUN_REQUIRED');
  const parents=git(cwd,['show','-s','--format=%P',revision]).split(' ');
  assertFixtureDispatcher({parents,paths:git(cwd,['diff','--name-only',parents[0],revision]).split('\n')});
  const github=githubClient({token:env.GITHUB_TOKEN,candidateSha:baseline,actions:true});
  const [{user,repo},handover]=await Promise.all([github.identity(),github.read(api+'/deployments/'+handoverId)]);
  check(user.id===bot && repo.id===repoId && ownerActor(repo.owner)
    && handover.id===handoverId,'PROFORMA_FIXTURE_IDENTITY_CHANGED');
  const active=assertPermanentHandover(handover,{controllerSha:controller},owner);
  check(active.databaseReceiptId===databaseReceiptId,'PROFORMA_FIXTURE_HANDOVER_CHANGED');
  const journal=createSandboxJournal(github);

  return withPinnedReadOnlyDatabase({env,lockStage:true},async db=>{
    const route=api+'/actions/runs/'+runId;
    const assertOwner=async()=>{
      // The hosted token cannot read repository variables. The job's pinned
      // handover variable and the latest finalized receipt establish ownership.
      const read=async (path,code)=>{
        try { return await github.read(path); } catch { check(false,code); }
      };
      const [run,reviews,branch,protection,native]=await Promise.all([
        read(route,'PROFORMA_FIXTURE_RUN_READBACK_FAILED'),
        read(route+'/approvals','PROFORMA_FIXTURE_REVIEW_READBACK_FAILED'),
        read(api+'/branches/main','PROFORMA_FIXTURE_BRANCH_READBACK_FAILED'),
        read(api+'/environments/fcos-production-release','PROFORMA_FIXTURE_GATE_READBACK_FAILED'),
        verifyNativeHandoverDatabase(db,active),
      ]);
      check(run.id===runId && run.repository?.id===repoId && run.head_sha===revision && run.head_branch==='main'
        && run.event==='workflow_dispatch' && run.run_attempt===1 && run.status==='in_progress'
        && run.path?.split('@')[0]===workflow
        && run.display_title?.trim()==='FCOS HK2627965T sandbox fixture 8406716371 8407438061'
        && ownerActor(run.actor) && ownerActor(run.triggering_actor) && branch.protected===true
        && branch.commit.sha===revision && native.databaseReceiptId===databaseReceiptId
        && protection.id===gateId && protection.can_admins_bypass===false && protection.deployment_branch_policy?.protected_branches===true,
      'PROFORMA_FIXTURE_NATIVE_OWNER_CHANGED');
      const approved=reviews.filter(review=>review.environments?.some(gate=>gate.id===gateId && gate.name==='fcos-production-release'));
      check(approved.length===1 && approved[0].state==='approved' && ownerActor(approved[0].user)
        && approved[0].comment===reviewComment,'PROFORMA_FIXTURE_EXACT_REVIEW_REQUIRED');
      const live=await fetch(targets().origin+'/app-version.json',{redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)});
      check(live.ok && (await live.json()).commit===baseline,'PROFORMA_FIXTURE_LIVE_BASELINE_CHANGED');
      return digest({runId,revision,review:approved[0],databaseReceiptId,fixtureCandidate});
    };
    await assertOwner();
    await journal.assertNoUnresolvedOtherRelease();
    const [desktop,originalReceipt]=await Promise.all([
      github.read(api+'/deployments/'+originalDesktopReceipt),github.read(api+'/deployments/'+originalDeveeReceipt),
    ]);
    assertDesktopReceipt(desktop,originalDesktopReceipt,originalReceipt);
    const temp=mkdtempSync(join(env.RUNNER_TEMP,'fcos-proforma-fixture-'));
    try {
      materializeFixtureSource(cwd);
      const original=join(temp,'original'), revised=join(temp,'revised');
      archive(cwd,originalCandidate,original);
      archive(cwd,fixtureCandidate,revised);
      const roots={original:join(original,metadata),revised:join(revised,metadata)};
      const assertSource=()=>{
        check(sourceInventory(roots.original).sourceTreeHash===originalHash
          && sourceInventory(roots.revised).sourceTreeHash===fixtureSourceHash,'PROFORMA_FIXTURE_OWNED_SOURCE_CHANGED');
      };
      assertSource();
      writeFileSync(join(revised,'package.xml'),fixtureQatXml,{mode:0o600,flag:'wx'});
      const plan={manifestPath:'package.xml',manifest:fixtureQatScope,
        review:{components:fixtureQatScope.map(id=>({id,files:fixtureComponentFiles[id]}))},
        binding:{manifestSha256:digest(fixtureQatXml),testPlan:fixturePromotion.testPlan},
        finalInventory:readReviewedInventory(roots.revised)};
      const auth=authenticateHostedSalesforce({directory:temp,cwd:revised,env:{...env,HOME:temp},sandboxOnly:true});
      const provider=cliSalesforceProvider({cwd:revised,commandEnvironment:auth});
      const sf=fixtureSalesforceCli({env:auth,cwd:revised});
      const sandbox=stage=>{
        check(['devee','qat'].includes(stage),'PROFORMA_FIXTURE_NON_SANDBOX_REFUSED');
        return fcosSalesforceEnvironment(stage);
      };
      const verifySandboxJobs=async stage=>{
        const recent=stage==='devee'?'2026-12-09T02:42:50Z':'2026-12-09T13:24:54Z';
        const expected=new Set(stage==='devee'?[
          '0AfHF000007NnnB0AS','0AfHF000007NoGH0A0','0AfHF000007Ns5J0AS','0AfHF000007NsOg0AK',
          '0AfHF000007NtHa0AK','0AfHF000007Nw480AC',fixtureValidationJob,
        ]:['0AfBh000006qXfeKAE']);
        for(const row of await journal.readSalesforceCheckpoints(fixturePromotion.fingerprint)){
          if(row.stage===stage && row.job?.id) expected.add(row.job.id);
        }
        const response=sf(stage,['data','query','--use-tooling-api','--query',
          'SELECT Id,Status FROM DeployRequest WHERE CreatedDate >= '+recent+' LIMIT 30']);
        check(response.done===true && response.totalSize===expected.size && response.records?.length===expected.size
          && response.records.every(row=>expected.delete(row.Id) && ['Succeeded','Failed','Canceled'].includes(row.Status)),
        'PROFORMA_FIXTURE_SALESFORCE_LINEAGE_CHANGED');
      };
      const native={
        verifyIdentity(stage){
          const environment=sandbox(stage);
          const display=provider.verifyIdentity(environment);
          check(display.instanceUrl===environment.instanceUrl,'PROFORMA_FIXTURE_SALESFORCE_IDENTITY_CHANGED');
        },
        report(stage,id,{allowFailed=false}={}){
          return sf(stage,['project','deploy','report','--job-id',id,'--wait','5'],{allowFailed,timeout:360000});
        },
        async readInstalled(stage,phase){
          this.verifyIdentity(stage);
          await verifySandboxJobs(stage);
          const directory=mkdtempSync(join(temp,'native-inventory-'));
          try {
            mkdirSync(join(directory,'force-app'));
            cpSync(join(revised,'sfdx-project.json'),join(directory,'sfdx-project.json'));
            const revision=phase==='after'?fixtureCandidate:stage==='devee'?originalCandidate:baseline;
            const proof=await verifyFixtureReadback({cwd,revision,retrieve:({components,files})=>{
              const reply=sf(stage,['project','retrieve','start',...components.flatMap(component=>['--metadata',component]),
                '--output-dir','readback','--wait','5'],{cwd:directory,timeout:360000});
              check(reply.done===true && reply.success===true && reply.status==='Succeeded' && !reply.messages?.length,
                'PROFORMA_FIXTURE_METADATA_READBACK_FAILED');
              const readback=join(directory,'readback');
              const walk=path=>readdirSync(join(readback,path),{withFileTypes:true})
                .flatMap(entry=>entry.isDirectory()?walk(join(path,entry.name)):[join(path,entry.name)]);
              const actual=walk('');
              check(actual.length===files.length && files.every(file=>actual.includes(file)),
                'PROFORMA_FIXTURE_METADATA_READBACK_SCOPE_CHANGED');
              return Object.fromEntries(files.map(file=>[file,readFileSync(join(readback,file))]));
            }});
            if(stage==='devee' && phase==='after'){
              const retained=readRetainedFixture(query=>sf(stage,['data','query','--query',query]));
              check(digest(retained)===desktop.payload.fixtureDigest,'PROFORMA_FIXTURE_DESKTOP_RESULT_CHANGED');
            }
            return digest(proof);
          } finally { rmSync(directory,{recursive:true,force:true}); }
        },
        deploy(stage,id){ return provider.deploy(sandbox(stage),id); },
        prepareQatValidation(){ return provider.prepareValidation(sandbox('qat'),plan); },
      };

      const verifyAncestry=async()=>{
        const [originalRun,oldQat,preflight]=await Promise.all([
          github.read(api+'/actions/runs/48282761551'),github.read(api+'/actions/runs/48311484006'),
          github.read(api+'/deployments/8410718081'),
        ]);
        check(originalRun.status==='completed' && originalRun.conclusion==='success'
          && oldQat.status==='completed' && oldQat.conclusion==='failure' && oldQat.head_sha===predecessor
          && preflight.creator.id===bot && preflight.payload.data.outcome==='resolved'
          && preflight.payload.data.mirror?.commit===fixturePromotion.originalMirror.commit
          && originalReceipt.payload.data.validationJob==='0AfHF000007NtHa0AK'
          && originalReceipt.payload.data.deploymentJob==='0AfHF000007Nw480AC',
        'PROFORMA_FIXTURE_ORIGINAL_EFFECT_CHANGED');
        await verifyFixtureParentChain({handover,active,read:github.read,db});
      };
      await verifyAncestry();
      const executeMirror=(mode,which,expectedHead,deploymentJobId)=>{
        assertSource();
        return executeSharedMirror({mode,metadataRoot:roots[which],expectedHead,
          assertPublicationCurrent:assertSource,proofResolver:inventory=>{
            const expected=which==='original'?originalHash:fixtureSourceHash;
            check(inventory.sourceTreeHash===expected,'PROFORMA_FIXTURE_MIRROR_SOURCE_CHANGED');
            return {releaseMode:'reviewed-manifest-incremental-v1',sourceTreeHash:expected,deploymentJobId};
          }});
      };
      const readPublishedHead=async()=>{
        for(let attempt=0;attempt<5;attempt++){
          try {
            return readSharedMirrorSuccessor({pullRequest:9,parent:fixturePromotion.originalMirror.commit,
              files:['.fcos-salesforce-mirror.json','src/classes/FcosBuyerInvoiceValuationV2Test.cls']});
          } catch {
            if(attempt<4) await delay(2500);
          }
        }
        check(false,'PROFORMA_FIXTURE_ORIGINAL_MIRROR_READBACK_REQUIRED');
      };
      const mirror={
        check(which,head,deploymentJobId){
          return executeMirror('check',which,head,which==='original'?'0AfHF000007Nw480AC':deploymentJobId);
        },
        async publish(head,devee){
          try {
            return executeMirror('publish','revised',head,devee.deploymentJob);
          } catch {
            const published=await readPublishedHead();
            return {changed:true,pullRequestNumber:published.pullRequest,commit:published.commit};
          }
        },
        recover:readPublishedHead,
      };

      check(fixturePromotion.deveeValidationId===fixtureValidationJob && fixturePromotion.candidate===fixtureCandidate,
        'PROFORMA_FIXTURE_VALIDATION_BINDING_CHANGED');
      return await runProformaFixturePromotion({journal,assertOwner,assertSource,native,mirror,runId,revision,
        deveeReceiptId:originalDeveeReceipt,desktopReceiptId:originalDesktopReceipt});
    } finally { rmSync(temp,{recursive:true,force:true}); }
  });
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url){
  main(process.env).then(result=>console.log(JSON.stringify(result))).catch(error=>{
    const code=error.code || error.message;
    console.error(/^[A-Z][A-Z0-9_]+$/u.test(code)?code:'PROFORMA_FIXTURE_SANDBOX_STOPPED');
    process.exitCode=1;
  });
}
