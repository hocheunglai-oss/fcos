import { execFileSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror, preflightSharedMirrorPublication, sourceInventory } from './sync-salesforce-shared-repository.mjs';
import { readReviewedInventory } from './lib/salesforce-reviewed-release.mjs';
import { withPinnedReadOnlyDatabase, verifyNativeHandoverDatabase } from './lib/rapid-release/compatibility.mjs';
import { digest, git, isDigest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal, pendingOperations } from './lib/rapid-release/journal.mjs';
import { assertPermanentHandover, githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { baseline, baselineHash, metadata } from './lib/rapid-release/hk2627965t-source.mjs';
import { fixtureCandidate as candidate, fixtureSourceHash as sourceHash, fixtureReadbackFiles as files,
  fixtureQatScope as scope, fixtureQatXml as xml, fixtureComponentFiles, materializeFixtureSource, verifyFixtureReadback
} from './lib/rapid-release/hk2627965t-fixture-source.mjs';
import { fixturePromotion } from './lib/rapid-release/hk2627965t-fixture-promotion.mjs';
import { readProductionAdoption } from './lib/rapid-release/hk2627965t-production-adoption.mjs';
import { applyProductionInvoiceForm } from './lib/rapid-release/hk2627965t-production-writer.mjs';

const controller='74d14fd216c2e7265d643bad846938e3a17b61b4', handoverId=8410004136, databaseReceiptId=176;
const { fingerprint, testPlan }=fixturePromotion;
const recoveryPredecessor='dfe4bcbc6d258e8bf35e1dd3a96067ed89114536';
const owner=265701760, bot=41898282, repoId=1278654816, gateId=23178773471;
const environmentName='fcos-production-release';
const workflow='.github/workflows/fcos-hk2627965t-production.yml';
const api='/repos/'+targets().repository;
const ownPaths=new Set([workflow,'scripts/release-hk2627965t-production.mjs',
  'scripts/lib/rapid-release/hk2627965t-production-adoption.mjs','scripts/lib/rapid-release/hk2627965t-production-writer.mjs',
  'tests/hk2627965tProductionAdoption.test.js','tests/hk2627965tProductionWriter.test.js','tests/hk2627965tProductionApproval.test.js']);

export function productionReview(adoption,revision) {
  return {adoption,controller,handoverId,databaseReceiptId,revision,baseline,candidate,sourceHash,fingerprint,scope,
    files,manifestDigest:digest(xml),testPlan,orgId:fcosSalesforceEnvironment('production').orgId};
}

export function exactApprovalComment(scopeDigest) {
  check(isDigest(scopeDigest),'PROFORMA_PRODUCTION_SCOPE_INVALID');
  return 'Approve HK2627965T Salesforce Production scope '+scopeDigest;
}

export function verifyProductionDecision({run,jobs,reviews,gate,runId,revision,scopeDigest,now=Date.now()}) {
  const title='FCOS HK2627965T Salesforce Production '+scopeDigest;
  check(run.id===runId && run.repository?.id===repoId && run.head_sha===revision && run.head_branch==='main'
    && run.run_attempt===1 && run.actor?.id===owner && run.triggering_actor?.id===owner
    && run.path?.split('@')[0]===workflow && run.event==='workflow_dispatch' && run.status==='in_progress'
    && run.display_title===title,'PROFORMA_PRODUCTION_RUN_MISMATCH');
  check(jobs.total_count===2 && jobs.jobs?.length===2 && jobs.jobs.every(job=>job.run_id===runId && job.run_attempt===1)
    && jobs.jobs.some(job=>job.name==='qualify'&&job.status==='completed'&&job.conclusion==='success')
    && jobs.jobs.some(job=>job.name==='go-live'&&job.status==='in_progress'),'PROFORMA_PRODUCTION_JOB_MISMATCH');
  check(gate.id===gateId && gate.name===environmentName && gate.can_admins_bypass===false
    && gate.deployment_branch_policy?.protected_branches===true
    && gate.protection_rules?.some(rule=>rule.type==='required_reviewers'&&rule.reviewers?.some(item=>item.reviewer?.id===owner)),
  'PROFORMA_PRODUCTION_GATE_MISMATCH');
  const exact=reviews.filter(review=>review.environments?.some(env=>env.id===gateId&&env.name===environmentName));
  check(exact.length===1 && exact[0].state==='approved' && exact[0].user?.id===owner
    && exact[0].comment===exactApprovalComment(scopeDigest)
    && Date.parse(run.created_at)<=now && now-Date.parse(run.created_at)<86400000,'PROFORMA_PRODUCTION_EXACT_APPROVAL_REQUIRED');
  return digest(exact[0]);
}

function archive(commit,out,cwd) {
  execFileSync('mkdir',['-p',out],{stdio:'ignore'});
  const buffer=execFileSync('git',['archive',commit,metadata,'sfdx-project.json'],{cwd,maxBuffer:96<<20});
  execFileSync('tar',['-xf','-','-C',out],{input:buffer,stdio:['pipe','ignore','ignore']});
}

async function main(mode,env) {
  check(['qualify','execute'].includes(mode) && env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted'
    && env.GITHUB_REF==='refs/heads/main' && env.GITHUB_REF_PROTECTED==='true' && env.GITHUB_RUN_ATTEMPT==='1'
    && env.GITHUB_REPOSITORY===targets().repository && env.GITHUB_SHA===env.GITHUB_WORKFLOW_SHA
    && env.FCOS_RAPID_RELEASE_ENABLED==='true' && env.FCOS_RAPID_RELEASE_HANDOVER_ID===String(handoverId),
  'PROFORMA_PROTECTED_PRODUCTION_REQUIRED');
  const cwd=process.cwd(), revision=env.GITHUB_SHA, runId=Number(env.GITHUB_RUN_ID), qatRunId=Number(env.FCOS_PROFORMA_QAT_RUN);
  check(Number.isSafeInteger(runId) && runId>0 && git(cwd,['rev-parse','HEAD'])===revision
    && !git(cwd,['status','--porcelain','--untracked-files=no']),'PROFORMA_PRODUCTION_CHECKOUT_CHANGED');
  const qatRevision=git(cwd,['rev-parse',revision+'^1']);
  check(git(cwd,['rev-parse',qatRevision+'^1'])===recoveryPredecessor
    && git(cwd,['merge-base',controller,qatRevision])===controller
    && git(cwd,['diff','--name-only',qatRevision,revision]).split('\n').filter(Boolean).every(path=>ownPaths.has(path)),
  'PROFORMA_PRODUCTION_CONTROLLER_SOURCE_CHANGED');
  check(!env.FCOS_RAPID_SALESFORCE_DEVEE_CLIENT_ID && !env.FCOS_RAPID_SALESFORCE_QAT_CLIENT_ID
    && !env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN,'PROFORMA_PRODUCTION_CREDENTIAL_SCOPE');
  if(mode==='qualify') check(!env.FCOS_RAPID_SALESFORCE_PRODUCTION_CLIENT_ID
    && !env.FCOS_RAPID_SALESFORCE_MIRROR_TOKEN && !env.FCOS_RAPID_DATABASE_URL,'PROFORMA_QUALIFICATION_CREDENTIAL_SCOPE');

  const github=githubClient({token:env.GITHUB_TOKEN,candidateSha:baseline,actions:true});
  const {user,repo}=await github.identity();
  check(user.id===bot && repo.id===repoId && repo.owner?.id===owner,'PROFORMA_PRODUCTION_GITHUB_IDENTITY');
  const adoption=await readProductionAdoption(github,qatRunId,controller,qatRevision);
  const review=productionReview(adoption,revision);
  const scopeDigest=digest(review);
  check(scopeDigest===env.FCOS_PROFORMA_APPROVED_SCOPE,'PROFORMA_PRODUCTION_SCOPE_CHANGED');
  const temp=mkdtempSync(join(env.RUNNER_TEMP,'hk2627965t-production-'));
  try {
    materializeFixtureSource(cwd);
    const before=join(temp,'before'),after=join(temp,'after');
    archive(baseline,before,cwd); archive(candidate,after,cwd);
    const roots={before:join(before,metadata),after:join(after,metadata)};
    const verifySource=()=>check(sourceInventory(roots.before).sourceTreeHash===baselineHash
      && sourceInventory(roots.after).sourceTreeHash===sourceHash,'PROFORMA_PRODUCTION_SOURCE_CHANGED');
    verifySource();
    const expectedReading=commit=>digest({candidate:commit,components:[...scope],files:[...files]});
    const beforeDigest=expectedReading(baseline), afterDigest=expectedReading(candidate);
    check(afterDigest===adoption.qatInstalledDigest && afterDigest===adoption.deveeInstalledDigest,
      'PROFORMA_PRODUCTION_QAT_BUNDLE_CHANGED');
    if(mode==='qualify'){
      console.log(JSON.stringify({scopeDigest,scope,candidate,qatRunId,mirrorCommit:adoption.mirrorCommit}));
      return;
    }
    writeFileSync(join(after,'package.xml'),xml,{mode:0o600,flag:'wx'});
    const plan={manifestPath:'package.xml',manifest:scope,review:{components:scope.map(id=>({id,files:fixtureComponentFiles[id]}))},
      binding:{manifestSha256:digest(xml),testPlan},finalInventory:readReviewedInventory(roots.after)};
    const journal=new DeploymentJournal({github,releaseId:'salesforce-hk2627965t-production',
      manifestHash:scopeDigest,actorIds:[bot],otherReleaseActorIds:[bot,owner]});
    const handoverRecord=await github.read(api+'/deployments/'+handoverId);
    check(handoverRecord.id===handoverId,'PROFORMA_PRODUCTION_HANDOVER_CHANGED');
    const active=assertPermanentHandover(handoverRecord,{controllerSha:controller},owner);
    check(active.databaseReceiptId===databaseReceiptId,'PROFORMA_PRODUCTION_HANDOVER_CHANGED');

    await withPinnedReadOnlyDatabase({env,lockStage:true},async db=>{
      let verifyNativeLineage;
      let mirrorVerified=false;
      const assertOwner=async()=>{
        const [run,jobs,reviews,gate,main,pointer,native,version]=await Promise.all([
          github.read(api+'/actions/runs/'+runId),github.read(api+'/actions/runs/'+runId+'/jobs?filter=all&per_page=100'),
          github.read(api+'/actions/runs/'+runId+'/approvals'),github.read(api+'/environments/'+environmentName),
          github.read(api+'/branches/main'),github.read(api+'/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
          verifyNativeHandoverDatabase(db,active),fetch(targets().origin+'/app-version.json',
            {redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000)}),
        ]);
        check(main.protected===true && main.commit.sha===revision && pointer.value===String(handoverId)
          && native.databaseReceiptId===databaseReceiptId && version.ok && (await version.json()).commit===baseline,
        'PROFORMA_PRODUCTION_BASELINE_CHANGED');
        verifySource();
        if (mirrorVerified) preflightSharedMirrorPublication({pullRequest:9,commit:adoption.mirrorCommit});
        if (verifyNativeLineage) await verifyNativeLineage();
        return verifyProductionDecision({run,jobs,reviews,gate,runId,revision,scopeDigest});
      };
      const ownerDigest=await assertOwner();
      await journal.assertNoUnresolvedOtherRelease();
      const records=await journal.read();
      check(!records.some(row=>row.payload.event==='release.complete'),'PROFORMA_PRODUCTION_ALREADY_COMPLETE');
      check(pendingOperations(records).every(({event,data})=>event==='salesforce.checkpoint'
        && data.stage==='production' && data.fingerprint===fingerprint),'PROFORMA_PRODUCTION_PENDING_OPERATION');
      executeSharedMirror({mode:'check',metadataRoot:roots.after,expectedHead:{pullRequest:9,commit:adoption.mirrorCommit},
        proofResolver:inventory=>{
          check(inventory.sourceTreeHash===sourceHash,'PROFORMA_PRODUCTION_MIRROR_CHANGED');
          return {releaseMode:'reviewed-manifest-incremental-v1',sourceTreeHash:sourceHash,deploymentJobId:adoption.deveeFixtureDeployment};
        }});
      mirrorVerified=true;
      const auth=authenticateHostedSalesforce({directory:temp,cwd:after,env:{...env,HOME:temp},
        onlyProductionForSigningRead:true,requireMirrorCredential:false});
      const environment=fcosSalesforceEnvironment('production');
      const native=cliSalesforceProvider({cwd:after,commandEnvironment:auth});
      const sfQuery=soql=>JSON.parse(execFileSync('sf',['data','query','--target-org',environment.alias,'--use-tooling-api',
        '--query',soql,'--json'],{cwd:after,env:auth,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:90000,maxBuffer:6<<20}));
      verifyNativeLineage=async()=>{
        native.verifyIdentity(environment);
        const since=new Date(Math.floor(Date.parse(active.nativeReview.observedAt)/1000)*1000).toISOString().replace('.000Z','Z');
        const report=sfQuery('SELECT Id, Status FROM DeployRequest WHERE CreatedDate >= '+since+' LIMIT 50');
        const recorded=new Set((await journal.readSalesforceCheckpoints(fingerprint))
          .filter(row=>row.stage==='production' && row.job?.id).map(row=>row.job.id));
        check(report.status===0 && report.result.done===true && report.result.totalSize===report.result.records.length
          && report.result.totalSize<50 && report.result.records.every(row=>recorded.has(row.Id)),'PROFORMA_PRODUCTION_DEPLOY_LINEAGE_CHANGED');
      };
      const readBundle=async (target,which)=>{
        check(target.key===environment.key && target.orgId===environment.orgId,'PROFORMA_PRODUCTION_ORG_CHANGED');
        native.verifyIdentity(environment);
        const directory=mkdtempSync(join(temp,'production-metadata-retrieval-'));
        try {
          mkdirSync(join(directory,'force-app'));
          cpSync(join(after,'sfdx-project.json'),join(directory,'sfdx-project.json'));
          const proof=await verifyFixtureReadback({cwd,revision:which==='before'?baseline:candidate,retrieve:({components,files})=>{
            const reply=JSON.parse(execFileSync('sf',['project','retrieve','start','--target-org',environment.alias,
              ...components.flatMap(component=>['--metadata',component]),'--output-dir','readback','--wait','5','--json'],
            {cwd:directory,env:auth,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:360000,maxBuffer:8<<20}));
            check(reply.status===0 && reply.result?.done===true && reply.result.success===true
              && reply.result.status==='Succeeded' && !reply.result.messages?.length,'PROFORMA_PRODUCTION_READBACK_FAILED');
            const root=join(directory,'readback');
            const walk=path=>readdirSync(join(root,path),{withFileTypes:true})
              .flatMap(entry=>entry.isDirectory()?walk(join(path,entry.name)):[join(path,entry.name)]);
            const actual=walk('');
            check(actual.length===files.length && files.every(file=>actual.includes(file)),'PROFORMA_PRODUCTION_READBACK_SCOPE_CHANGED');
            return Object.fromEntries(files.map(file=>[file,readFileSync(join(root,file))]));
          }});
          return digest(proof);
        } finally {rmSync(directory,{recursive:true,force:true});}
      };
      await assertOwner();
      if(!records.length) await journal.append('release.prepared',{...review,scopeDigest,runId,ownerDigest});
      const installed=await applyProductionInvoiceForm({native,environment,plan,journal,fingerprint,assertOwner,readBundle,beforeDigest,afterDigest,packageSha256:adoption.packageSha256});
      await assertOwner();
      const result=await journal.append('release.complete',{...installed,scopeDigest,runId,candidate,scope,mirrorCommit:adoption.mirrorCommit});
      console.log(JSON.stringify({scopeDigest,receiptId:result.id,...installed}));
    });
  } finally {rmSync(temp,{recursive:true,force:true});}
}

if(process.argv[1]&&pathToFileURL(process.argv[1]).href===import.meta.url) {
  main(process.argv[2],process.env).catch(error=>{
    const code=error.code || error.message;
    console.error(/^[A-Z][A-Z0-9_]+$/u.test(code)?code:'PROFORMA_PRODUCTION_STOPPED');
    process.exitCode=1;
  });
}
