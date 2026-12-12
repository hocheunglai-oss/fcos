import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join, basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { fcosSalesforceEnvironment } from '../config/fcosConnections.js';
import { cliSalesforceProvider } from './deploy-salesforce-reviewed-manifest.mjs';
import { executeSharedMirror, preflightSharedMirrorPublication, sourceInventory } from './sync-salesforce-shared-repository.mjs';
import { assertReviewedJobReport, readReviewedInventory } from './lib/salesforce-reviewed-release.mjs';
import { withPinnedReadOnlyDatabase, verifyNativeHandoverDatabase } from './lib/rapid-release/compatibility.mjs';
import { digest, git, isDigest, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { handoverDigest } from './lib/rapid-release/handover.mjs';
import { assertPermanentHandover, githubClient } from './lib/rapid-release/providers.mjs';
import { authenticateHostedSalesforce } from './lib/rapid-release/salesforce-hosted-auth.mjs';
import { baseline, baselineHash, bundle, candidate, files, fingerprint, materializeProformaSource, metadata,
  scope, sourceHash, testPlan, xml } from './lib/rapid-release/hk2627965t-source.mjs';

const owner = 265701760, bot = 41898282, repoId = 1278654816, gateId = 23178773471;
const api = '/repos/' + targets().repository;
const workflow = '.github/workflows/fcos-hk2627965t-sandbox.yml';
const predecessorHandoverId = 8403029223;
const oldMirror = { pullRequest:9, commit:'9b39eadc17f09a0198199914eb779f5cca1ee8ae' };
const baselineDeveeJob = '0AfHF000007NnnB0AS';
const baselineDeveeChecks = ['0AfHF000007NoGH0A0','0AfHF000007Ns5J0AS','0AfHF000007NsOg0AK'];
const receiptId = value => /^[1-9][0-9]{0,15}$/u.test(String(value)) && Number.isSafeInteger(Number(value));
const nativeJobId = value => /^0Af[A-Za-z0-9]{15}$/u.test(value || '');
const ownerActor = value => value?.id === owner && value.login === targets().account;
export const sandboxReleaseId = 'salesforce-hk2627965t-proforma-sandbox';
export const sandboxPlanDigest = digest({fingerprint, baselineDeveeJob, oldMirror, predecessorHandoverId});
export function createSandboxJournal(github) {
  return new DeploymentJournal({github,releaseId:sandboxReleaseId,manifestHash:sandboxPlanDigest,
    actorIds:[bot],otherReleaseActorIds:[bot,owner]});
}
export async function assertSandboxJournalReady(journal) {
  await journal.assertNoUnresolvedOtherRelease();
  const records=await journal.read();
  check(!records.some(row=>row.payload.event==='release.complete'),'PROFORMA_SANDBOX_ALREADY_COMPLETE');
  return records;
}
export async function preflightSandboxJournal(github,{actions=false}={}) {
  const {user,repo}=await github.identity();
  check(repo.id===repoId && ownerActor(repo.owner)
    && (actions ? user.id===bot && user.login==='github-actions[bot]' : ownerActor(user)),
  'PROFORMA_GITHUB_IDENTITY_CHANGED');
  const records=await assertSandboxJournalReady(createSandboxJournal(github));
  return {recordCount:records.length,journalDigest:digest(records.map(row=>row.payload.recordHash))};
}

export const fixtureKey = 'HK2699809T';
export const fixtureName = fixtureKey + ' - FCOS BUYER PROFORMA UI TEST ONLY';
const originalDevee = {
  revision:'bd8497c7f1fa3ac1847cece042aee08a052cbda0',
  handoverId:8406571816, databaseReceiptId:170, runId:48282761551, receiptId:8406716371,
  planHash:'d33cf627efca05b2a773408777c9f3f486d0e0a4a18d9efd5265595620fede3e',
  validationJob:'0AfHF000007NtHa0AK', deploymentJob:'0AfHF000007Nw480AC',
};

const mirrorRecovery = {
  revision:'74d14fd216c2e7265d643bad846938e3a17b61b4', runId:48307159841, jobId:148314909373,
  intentId:8410177819, intentHash:'f94c2b4f4e3add8aab27f054bce3b28a028493c8fe90c126daaee3a2849edd17',
  commit:'32a8806009c9c18dc39c98811437e43ab9cff90f',
};

const mirrorRecoveryHandoverId=8410004136;
const mirrorRecoveryPaths=[
  'scripts/release-hk2627965t-sandbox.mjs',
  'tests/hk2627965tSandbox.test.js',
];

export function assertProformaSandboxController({revision,controller,phase,handoverId,parents,changedPaths}) {
  if(revision===controller) return false;
  check(phase==='qat' && controller===mirrorRecovery.revision && handoverId===mirrorRecoveryHandoverId
    && parents.length===2 && parents[0]===controller
    && changedPaths.length===mirrorRecoveryPaths.length && mirrorRecoveryPaths.every(path=>changedPaths.includes(path)),
  'PROFORMA_MIRROR_RECOVERY_DISPATCHER_CHANGED');
  return true;
}

export async function readSavedProformaMirror({checkpoint,records,read,readMirror,recordMirror}) {
  if (!checkpoint) return null;
  if (checkpoint.outcome === 'resolved') {
    check(checkpoint.mirror?.pullRequest === oldMirror.pullRequest && isSha(checkpoint.mirror.commit),
      'PROFORMA_ORIGINAL_MIRROR_READBACK_REQUIRED');
    return readMirror(checkpoint.mirror);
  }

  const original=records.at(-1);
  check(checkpoint.outcome === 'pending' && original?.id === mirrorRecovery.intentId
    && original.payload.recordHash === mirrorRecovery.intentHash && original.payload.event === 'salesforce.checkpoint'
    && original.payload.data.fingerprint === fingerprint && original.payload.data.stage === 'shared_mirror'
    && original.payload.data.operation === 'publication' && original.payload.data.outcome === 'pending',
  'PROFORMA_ORIGINAL_MIRROR_READBACK_REQUIRED');
  const originalPath=api+'/actions/runs/'+mirrorRecovery.runId;
  const [run,jobs,reviews]=await Promise.all([
    read(originalPath),read(originalPath+'/attempts/1/jobs?per_page=100'),read(originalPath+'/approvals'),
  ]);
  const job=jobs.jobs?.find(row=>row.id===mirrorRecovery.jobId);
  const publication=job?.steps?.find(step=>step.name==='Publish mirror and run QAT phase');
  const reviewsForGate=reviews.filter(review=>review.environments?.some(env=>env.id===gateId && env.name==='fcos-production-release'));
  check(run.id===mirrorRecovery.runId && run.run_attempt===1 && run.repository?.id===repoId
    && run.event==='workflow_dispatch' && run.head_branch==='main' && run.head_sha===mirrorRecovery.revision
    && run.status==='completed' && run.conclusion==='failure' && run.path?.split('@')[0]===workflow
    && run.display_title?.trim()==='FCOS HK2627965T sandbox qat 8406716371 8407438061'
    && ownerActor(run.actor) && ownerActor(run.triggering_actor) && jobs.total_count===2
    && job?.name==='sandbox' && job.run_id===run.id && job.run_attempt===1 && job.conclusion==='failure'
    && publication?.conclusion==='failure'
    && Date.parse(publication.started_at)<=Date.parse(original.created_at)
    && Date.parse(original.created_at)<=Date.parse(publication.completed_at)
    && reviewsForGate.length===1 && reviewsForGate[0].state==='approved' && ownerActor(reviewsForGate[0].user),
  'PROFORMA_ORIGINAL_MIRROR_RUN_CHANGED');

  // The immutable commit was independently attributed to the original push.
  // Recheck the live draft head, author and all owned bytes before resolving it.
  const report=await readMirror({pullRequest:oldMirror.pullRequest,commit:mirrorRecovery.commit});
  check(report.commit===mirrorRecovery.commit && report.pullRequest?.number===oldMirror.pullRequest
    && report.pullRequest.headRefOid===mirrorRecovery.commit && report.sourceTreeHash===sourceHash,
  'PROFORMA_ORIGINAL_MIRROR_COMMIT_CHANGED');
  await recordMirror(report,{originalIntentId:original.id,originalIntentHash:mirrorRecovery.intentHash,
    originalRunId:run.id,originalJobId:job.id});
  return report;
}

export async function assertDeveeSuccessor(active, initialized, prepared, verifyParent) {
  const first=initialized?.payload.data, last=prepared?.payload.data;
  check(first?.revision===originalDevee.revision && first.handoverId===originalDevee.handoverId
    && first.runId===originalDevee.runId && first.baseline===baseline && first.scope===scope && first.sourceHash===sourceHash
    && prepared?.id===originalDevee.receiptId && last?.revision===originalDevee.revision && last.runId===originalDevee.runId
    && last.candidate===candidate && last.sourceHash===sourceHash && last.fingerprint===fingerprint
    && last.validationJob===originalDevee.validationJob && last.deploymentJob===originalDevee.deploymentJob
    && last.state==='awaiting_desktop_acceptance','PROFORMA_DEVEE_SUCCESSOR_REQUIRED');

  // Each parent must be the exact native handover referenced by its child, with a finalized database receipt.
  const visited=new Set([active.databaseReceiptId]);
  let child=active;
  for(let depth=0;depth<12;depth++){
    const parent=child.plan?.supersedes;
    check(receiptId(parent?.deploymentId) && Number.isSafeInteger(parent.databaseReceiptId)
      && parent.databaseReceiptId>0 && parent.databaseReceiptId<child.databaseReceiptId
      && !visited.has(parent.databaseReceiptId) && isSha(parent.controllerSha) && isDigest(parent.planHash),
    'PROFORMA_DEVEE_HANDOVER_LINEAGE_CHANGED');
    visited.add(parent.databaseReceiptId);
    const observed=await verifyParent(parent);
    check(observed.controllerSha===parent.controllerSha && observed.databaseReceiptId===parent.databaseReceiptId
      && observed.handoverId===parent.handoverId && observed.planHash===parent.planHash
      && observed.nativeCoordinatorReadbackDigest===parent.nativeCoordinatorReadbackDigest,
    'PROFORMA_DEVEE_HANDOVER_LINEAGE_CHANGED');
    if(parent.deploymentId===originalDevee.handoverId){
      check(parent.controllerSha===originalDevee.revision && parent.databaseReceiptId===originalDevee.databaseReceiptId
        && parent.planHash===originalDevee.planHash,'PROFORMA_DEVEE_HANDOVER_LINEAGE_CHANGED');
      return;
    }
    child=observed;
  }
  check(false,'PROFORMA_DEVEE_HANDOVER_LINEAGE_CHANGED');
}

export function assertDesktopReceipt(record, id, deveeRecord) {
  const p = record?.payload;
  check(receiptId(id) && record.id === Number(id) && ownerActor(record.creator)
    && record.sha === baseline && record.environment === 'fcos-sandbox-desktop-acceptance-v1'
    && p?.kind === 'fcos_hk2627965t_desktop_acceptance_v2' && p.fingerprint === fingerprint
    && p.candidate === candidate && p.deveeReceiptId === deveeRecord.id
    && p.deveeDeploymentJob === deveeRecord.payload.data.deploymentJob
    && p.orgId === fcosSalesforceEnvironment('devee').orgId && p.synthetic === true && p.literalBrowser === true
    && p.reviewed === true && p.recorded === true && p.proformas === 1 && p.pdfFiles === 1 && p.operationIds === 1
    && p.pdfVerified === true && p.settingsRestored === true && p.permissionsRestored === true && p.fixtureDisposition === 'retained'
    && p.fixtureKey === fixtureKey && isDigest(p.fixtureDigest) && isDigest(p.evidenceDigest)
    && Date.parse(record.created_at) > Date.parse(deveeRecord.created_at), 'PROFORMA_DESKTOP_ACCEPTANCE_REQUIRED');
}

export function readRetainedFixture(query) {
  const one=(soql)=> {
    const result=query(soql);
    check(result.done===true && result.totalSize===1 && result.records?.length===1,'PROFORMA_RETAINED_FIXTURE_CHANGED');
    return result.records[0];
  };
  const id=value=>{
    check(/^[a-zA-Z0-9]{18}$/u.test(value || ''),'PROFORMA_RETAINED_FIXTURE_CHANGED'); return value;
  };
  const stem=one("SELECT Id, Name FROM STEM__c WHERE KeyStem__c = '"+fixtureKey+"'");
  const product=one("SELECT Id, Issued__c FROM STEM_Line_Item__c WHERE STEM__c = '"+id(stem.Id)+"'");
  const invoice=one("SELECT Id, Proforma__c, Deprecated__c, Document_Operation_Id__c, Document_Request_Fingerprint__c, Document_FX_Fingerprint__c, File__c FROM Invoice__c WHERE STEM__c = '"+id(stem.Id)+"'");
  const valuation=one("SELECT Id, Source_Record_Id__c FROM Trade_Document_Line__c WHERE Buyer_Invoice__c = '"+id(invoice.Id)+"'");
  const link=one("SELECT ContentDocumentId FROM ContentDocumentLink WHERE LinkedEntityId = '"+id(invoice.Id)+"'");
  const attachment=one("SELECT Id, Title, ContentSize, FileExtension, FirstPublishLocationId, VersionNumber, Description FROM ContentVersion WHERE IsLatest = true AND ContentDocumentId = '"+id(link.ContentDocumentId)+"'");
  check(stem.Name===fixtureName && product.Issued__c===false && invoice.Proforma__c===true && invoice.Deprecated__c!==true
    && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/u.test(invoice.Document_Operation_Id__c)
    && isDigest(invoice.Document_Request_Fingerprint__c) && isDigest(invoice.Document_FX_Fingerprint__c)
    && invoice.File__c?.endsWith(link.ContentDocumentId) && valuation.Source_Record_Id__c===product.Id
    && attachment.FirstPublishLocationId===invoice.Id && String(attachment.VersionNumber)==='1'
    && attachment.FileExtension?.toLowerCase()==='pdf' && attachment.ContentSize>0
    && attachment.Description==='FCOS buyer proforma v2 '+invoice.Id+' '+invoice.Document_Request_Fingerprint__c+' '+invoice.Document_FX_Fingerprint__c,
  'PROFORMA_RETAINED_FIXTURE_CHANGED');
  return {stemId:stem.Id,productId:product.Id,invoiceId:invoice.Id,valuationId:valuation.Id,
    documentId:link.ContentDocumentId,versionId:attachment.Id,bytes:attachment.ContentSize,
    operationId:invoice.Document_Operation_Id__c,requestHash:invoice.Document_Request_Fingerprint__c,
    valuationHash:invoice.Document_FX_Fingerprint__c};
}

export function proformaValidationFailure(report,id) {
  if(!nativeJobId(id) || report?.id!==id || report.checkOnly!==true || report.rollbackOnError!==true
    || report.done!==true || report.success!==false || report.status!=='Failed') return null;
  const failures=[report.details?.runTestResult?.failures || []].flat();
  const uploadConfigurationUnavailable=failures.length>0 && failures.every(failure=>
    failure.name===testPlan.tests[0] && typeof failure.stackTrace==='string'
    && /^Class\.MovementCompanyQueueable\.getUploadToken: line [0-9]+, column [0-9]+/u.test(failure.stackTrace));
  return {
    code:uploadConfigurationUnavailable?'PROFORMA_VESSEL_UPLOAD_CONFIGURATION_UNAVAILABLE':'PROFORMA_NATIVE_VALIDATION_FAILED',
    jobId:id,testErrors:Number(report.numberTestErrors)||0,componentErrors:Number(report.numberComponentErrors)||0,
  };
}

export function assertSingleBundleJob(report, environment, id, validation, quickValidation) {
  const proof = assertReviewedJobReport(report,{environment,jobId:id,validation,testPlan,expectedComponents:[scope],quickValidation});
  const entries = [report.details?.componentSuccesses || []].flat().filter(entry =>
    entry.success === true && !(entry.fullName === 'package.xml' && entry.componentType === ''));
  check(report.rollbackOnError === true && Number(report.numberComponentsTotal) === 1 && entries.length === 1
    && entries[0].componentType+':'+entries[0].fullName === scope && entries[0].deleted !== true,'PROFORMA_NATIVE_SCOPE_CHANGED');
  return proof;
}

async function main(env) {
  const phase=env.FCOS_HK2627965T_PHASE, revision=env.GITHUB_SHA, runId=Number(env.GITHUB_RUN_ID);
  const handoverId=Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  const deveeId=env.FCOS_HK2627965T_DEVEE_RECEIPT || '', desktopId=env.FCOS_HK2627965T_DESKTOP_RECEIPT || '';
  check((phase === 'devee' && !deveeId && !desktopId || phase === 'qat' && receiptId(deveeId) && receiptId(desktopId))
    && env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_REPOSITORY === targets().repository && env.GITHUB_WORKFLOW_SHA === revision && isSha(revision)
    && env.FCOS_RAPID_RELEASE_ENABLED === 'true' && receiptId(handoverId) && handoverId !== predecessorHandoverId
    && !env.FCOS_RAPID_SALESFORCE_PRODUCTION_CLIENT_ID && !env.FCOS_RAPID_SALESFORCE_PRODUCTION_PRIVATE_KEY
    && git(process.cwd(),['rev-parse','HEAD']) === revision && !git(process.cwd(),['status','--porcelain','--untracked-files=no']),
  'PROFORMA_PROTECTED_SANDBOX_REQUIRED');
  const github=githubClient({token:env.GITHUB_TOKEN,candidateSha:baseline,actions:true});
  const journal=createSandboxJournal(github);
  const {user,repo}=await github.identity();
  check(user.id === bot && repo.id === repoId && ownerActor(repo.owner),'PROFORMA_GITHUB_IDENTITY_CHANGED');
  const route=api+'/actions/runs/'+runId;
  const nativeHandover=await github.read(api+'/deployments/'+handoverId);
  const candidateController=nativeHandover.payload?.controllerSha;
  const recovery=assertProformaSandboxController({
    revision,controller:candidateController,phase,handoverId,
    parents:git(process.cwd(),['show','-s','--format=%P',revision]).split(' '),
    changedPaths:revision===candidateController ? [] : git(process.cwd(),['diff','--name-only',mirrorRecovery.revision,revision]).split('\n'),
  });
  const active=assertPermanentHandover(nativeHandover,{controllerSha:recovery?mirrorRecovery.revision:revision},owner);
  async function assertOwner(db) {
    const [run, reviews, branch, protection, native] = await Promise.all([
      github.read(route),github.read(route+'/approvals'),github.read(api+'/branches/main'),
      github.read(api+'/environments/fcos-production-release'),
      verifyNativeHandoverDatabase(db,active),
    ]);
    check(run.id === runId && run.run_attempt === 1 && run.event === 'workflow_dispatch' && run.status === 'in_progress'
      && run.repository?.id === repoId && run.head_sha === revision && run.head_branch === 'main'
      && run.path?.split('@')[0] === workflow && run.display_title?.trim() === `FCOS HK2627965T sandbox ${phase} ${deveeId} ${desktopId}`.trim()
      && ownerActor(run.actor) && ownerActor(run.triggering_actor) && branch.protected === true && branch.commit.sha === revision
      && native.databaseReceiptId === active.databaseReceiptId && protection.id === gateId
      && (!recovery || active.databaseReceiptId===176)
      && protection.can_admins_bypass === false && protection.deployment_branch_policy?.protected_branches === true,
    'PROFORMA_NATIVE_OWNER_CHANGED');
    const approvals=reviews.filter(review=>review.environments?.some(g=>g.id === gateId && g.name === 'fcos-production-release'));
    check(approvals.length === 1 && approvals[0].state === 'approved' && ownerActor(approvals[0].user),
      'PROFORMA_NATIVE_REVIEW_REQUIRED');
    const live=await fetch(targets().origin+'/app-version.json',{cache:'no-store',redirect:'error',signal:AbortSignal.timeout(12000)});
    check(live.ok && (await live.json()).commit === baseline,'PROFORMA_LIVE_BASELINE_CHANGED');
    return digest({runId,revision,phase,handover:handoverId,review:digest(approvals[0]),fingerprint});
  }

  await withPinnedReadOnlyDatabase({env,lockStage:true},async db=>{
    const ownerDigest=await assertOwner(db);
    const records=await assertSandboxJournalReady(journal);
    if(recovery){
      check(records.some(row=>row.id===mirrorRecovery.intentId && row.payload.recordHash===mirrorRecovery.intentHash)
        && !records.some(row=>row.payload.event==='salesforce.checkpoint' && row.payload.data.stage==='production'),
      'PROFORMA_ORIGINAL_MIRROR_READBACK_REQUIRED');
    }
    let desktop;
    const initialized=records.find(row=>row.payload.event === 'release.prepared');
    // The DEVEE receipt uses the generic release.waiting event because this
    // boundary is an exact sandbox stop, not a completed Production release.
    const preparedDevee=records.find(row=>row.payload.event === 'release.waiting');
    if(phase === 'devee') check(!preparedDevee,'PROFORMA_DEVEE_ALREADY_VERIFIED');
    else {
      check(preparedDevee?.id === Number(deveeId) && preparedDevee.payload.data.fingerprint === fingerprint
        && preparedDevee.payload.data.sourceHash === sourceHash,'PROFORMA_DEVEE_RECEIPT_REQUIRED');
      await assertDeveeSuccessor(active,initialized,preparedDevee,async ref=>{
        const record=await github.read(api+'/deployments/'+ref.deploymentId);
        check(record.id===ref.deploymentId,'PROFORMA_DEVEE_HANDOVER_LINEAGE_CHANGED');
        const parent=assertPermanentHandover(record,{controllerSha:ref.controllerSha},owner);
        const {rows}=await db.query("select receipt_id,handover_id,plan_hash,evidence from fcos_release_coordination.rapid_handover_receipts where receipt_id=$1 and phase='finalized'",[ref.databaseReceiptId]);
        check(rows.length===1 && Number(rows[0].receipt_id)===parent.databaseReceiptId
          && rows[0].handover_id===parent.handoverId && rows[0].plan_hash===parent.planHash
          && handoverDigest(rows[0].evidence)===parent.nativeCoordinatorReadbackDigest,'PROFORMA_DEVEE_HANDOVER_LINEAGE_CHANGED');
        return parent;
      });
      const priorPath=api+'/actions/runs/'+preparedDevee.payload.data.runId;
      const prior=await github.read(priorPath);
      check(prior.id === preparedDevee.payload.data.runId && prior.head_sha === originalDevee.revision && prior.run_attempt === 1
        && prior.conclusion === 'success' && prior.status === 'completed' && prior.path?.split('@')[0] === workflow
        && ownerActor(prior.actor) && ownerActor(prior.triggering_actor),'PROFORMA_DEVEE_RUN_NOT_VERIFIED');
      desktop=await github.read(api+'/deployments/'+desktopId);
      assertDesktopReceipt(desktop,desktopId,preparedDevee);
    }
    if(!initialized) {
      check(phase === 'devee','PROFORMA_OWNER_RECEIPT_REQUIRED');
      await journal.append('release.prepared',{runId,revision,baseline,candidate,fingerprint,scope,sourceHash,ownerDigest,handoverId});
    } else {
      check(initialized.payload.data.candidate === candidate && initialized.payload.data.fingerprint === fingerprint
        && (phase === 'qat' || initialized.payload.data.revision === revision && initialized.payload.data.handoverId === handoverId),'PROFORMA_SOURCE_OWNERSHIP_CHANGED');
    }

    const temp=mkdtempSync(join(env.RUNNER_TEMP,'fcos-proforma-sandbox-'));
    try {
      const checkout=process.cwd();
      materializeProformaSource(checkout);
      const expand=(sha,directory)=>{
        mkdirSync(directory);
        const raw=execFileSync('git',['archive',sha,metadata,'sfdx-project.json'],{cwd:checkout,maxBuffer:96<<20});
        execFileSync('tar',['-xf','-','-C',directory],{input:raw});
      };
      const before=join(temp,'before'), after=join(temp,'after');
      expand(baseline,before); expand(candidate,after);
      const roots={ before:join(before,metadata), after:join(after,metadata) };
      const verifySource=()=>check(sourceInventory(roots.before).sourceTreeHash===baselineHash
        && sourceInventory(roots.after).sourceTreeHash===sourceHash,'PROFORMA_OWNED_TREE_CHANGED');
      verifySource();
      writeFileSync(join(after,'package.xml'),xml,{mode:0o600,flag:'wx'});
      const plan={manifestPath:'package.xml',manifest:[scope],review:{components:[{id:scope,files}]},
        binding:{manifestSha256:digest(xml),testPlan},finalInventory:readReviewedInventory(roots.after)};
      const auth=authenticateHostedSalesforce({directory:temp,cwd:after,env:{...env,HOME:temp},
        onlyDeveeForPreparation:phase==='devee',sandboxOnly:phase==='qat',requireMirrorCredential:phase==='qat'});
      const native=cliSalesforceProvider({cwd:after,commandEnvironment:auth});
      const devee=fcosSalesforceEnvironment('devee'), qat=fcosSalesforceEnvironment('qat');
      function sf(environment,...args){
        check([devee,qat].includes(environment),'PROFORMA_NON_SANDBOX_REFUSED');
        const reply=JSON.parse(execFileSync('sf',[...args,'--target-org',environment.alias,'--json'],{
          env:auth,cwd:after,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:90000,maxBuffer:6<<20,
        }));
        check(reply.status===0,'PROFORMA_NATIVE_READ_FAILED'); return reply.result;
      }
      function readBundle(environment, which) {
        const result=sf(environment,'data','query','--use-tooling-api','--query',
          "SELECT FilePath,Source FROM LightningComponentResource WHERE LightningComponentBundle.DeveloperName='"+bundle+"'");
        check(result.done === true && result.totalSize === files.length,'PROFORMA_NATIVE_RESOURCE_COUNT_CHANGED');
        const actual=new Map(result.records.map(row=>[basename(row.FilePath),row.Source]));
        check(actual.size === files.length,'PROFORMA_NATIVE_RESOURCE_COUNT_CHANGED');
        for(const file of files){
          const observed=actual.get(basename(file)), expected=readFileSync(join(roots[which],file),'utf8');
          check(typeof observed==='string' && (observed===expected || observed+'\n'===expected),'PROFORMA_NATIVE_RESOURCE_CHANGED');
        }
        return digest(files.map(file=>({file,hash:digest(readFileSync(join(roots[which],file)))})));
      }
      function verifyDeveeLineage(withJobs=[]) {
        native.verifyIdentity(devee);
        const base=native.report(devee,baselineDeveeJob);
        check(base.id===baselineDeveeJob && base.done===true && base.success===true && base.checkOnly===false
          && base.status==='Succeeded' && base.numberTestsCompleted>=1,'PROFORMA_DEVEE_BASELINE_FAILED');
        const rows=sf(devee,'data','query','--use-tooling-api','--query',
          'SELECT Id, Status, CreatedDate FROM DeployRequest WHERE CreatedDate >= 2026-12-09T02:42:50Z LIMIT 60');
        const allowed=new Set([baselineDeveeJob,...baselineDeveeChecks,...withJobs]);
        check(rows.done===true && rows.totalSize===rows.records.length && rows.records.length<60
          && rows.records.every(row=>allowed.has(row.Id)&&['Succeeded','Failed','Canceled'].includes(row.Status))
          && [...allowed].every(id=>rows.records.some(row=>row.Id===id)), 'PROFORMA_DEVEE_LINEAGE_CHANGED');
        for(const id of baselineDeveeChecks) check(native.report(devee,id).checkOnly===true,'PROFORMA_DEVEE_LINEAGE_CHANGED');
      }
      const checkpoints=async()=>journal.readSalesforceCheckpoints(fingerprint);
      const save=(stage,operation,record)=>journal.checkpoint({fingerprint,stage,operation,record});
      async function submit(environment,operation,validation,prepare) {
        const stage=environment.key, existing=(await checkpoints()).find(row=>row.stage===stage&&row.operation===operation);
        if(existing){
          check(nativeJobId(existing.job?.id) && existing.job.validationId===(validation?.id ?? null),'PROFORMA_ORIGINAL_JOB_READBACK_REQUIRED');
          return { id:existing.job.id, submittedAt:existing.job.submittedAt, packageSha256:existing.job.packageSha256, outcome:existing.outcome };
        }
        const packageReady=prepare?.();
        try {
          const freshOwner=await assertOwner(db);
          const intent={jobId:null,validationJobId:validation?.id??null,submittedAt:new Date().toISOString(),
            ownerDigest:freshOwner,...(packageReady&&{packageSha256:packageReady.packageSha256})};
          verifySource();
          await save(stage,operation,{...intent,status:'submitting'});
          const job=packageReady ? packageReady.submit() : native.deploy(environment,validation.id);
          check(nativeJobId(job?.id),'PROFORMA_ORIGINAL_JOB_READBACK_REQUIRED');
          await save(stage,operation,{...intent,jobId:job.id,status:'Submitted'});
          return { id:job.id,submittedAt:intent.submittedAt,packageSha256:intent.packageSha256 };
        } finally { packageReady?.cleanup(); }
      }
      async function promote(environment) {
        native.verifyIdentity(environment);
        const prior=await checkpoints();
        if(!prior.some(row=>row.stage===environment.key&&row.operation==='deployment')) readBundle(environment,'before');
        const validation=await submit(environment,'validation',null,()=>native.prepareValidation(environment,plan));
        const report=native.report(environment,validation.id);
        const failure=proformaValidationFailure(report,validation.id);
        if(failure){
          if(validation.outcome!=='resolved'){
            await assertOwner(db);
            await save(environment.key,'validation',{status:'Failed',jobId:validation.id,validationJobId:null,
              submittedAt:validation.submittedAt,...(validation.packageSha256&&{packageSha256:validation.packageSha256}),reportDigest:digest(report)});
          }
          console.error(JSON.stringify({environment:environment.key,...failure}));
          check(false,failure.code);
        }
        const validationProof=assertSingleBundleJob(report,environment,validation.id,true);
        const resolve=(operation,job,extras)=>save(environment.key,operation,{status:'Succeeded',jobId:job.id,submittedAt:job.submittedAt,
          validationJobId:operation==='validation'?null:validation.id,...(job.packageSha256&&{packageSha256:job.packageSha256}),...extras});
        if(validation.outcome!=='resolved') await resolve('validation',validation,{reportDigest:validationProof.reportSha256});
        const deployment=await submit(environment,'deployment',validation);
        const proof=assertSingleBundleJob(native.report(environment,deployment.id),environment,deployment.id,false,{id:validation.id,report});
        const bundleDigest=readBundle(environment,'after');
        if(deployment.outcome!=='resolved') await resolve('deployment',deployment,{reportDigest:proof.reportSha256,bundleDigest});
        return { validationJob:validation.id,deploymentJob:deployment.id,bundleDigest };
      }
      if(phase==='devee'){
        const saved=(await checkpoints()).filter(row=>row.stage==='devee');
        check(saved.every(row=>nativeJobId(row.job?.id)),'PROFORMA_ORIGINAL_JOB_READBACK_REQUIRED');
        verifyDeveeLineage(saved.map(row=>row.job.id));
        const jobs=await promote(devee);
        verifyDeveeLineage([jobs.validationJob,jobs.deploymentJob]);
        const row=await journal.append('release.waiting',{runId,revision,candidate,fingerprint,sourceHash,...jobs,
          state:'awaiting_desktop_acceptance'});
        console.log(JSON.stringify({phase,ownerDigest,receiptId:row.id,...jobs})); return;
      }
      native.verifyIdentity(qat);
      const { validationJob,deploymentJob,bundleDigest }=preparedDevee.payload.data;
      verifyDeveeLineage([validationJob,deploymentJob]);
      const validation=native.report(devee,validationJob);
      assertSingleBundleJob(validation,devee,validationJob,true);
      assertSingleBundleJob(native.report(devee,deploymentJob),devee,deploymentJob,false,{id:validationJob,report:validation});
      check(readBundle(devee,'after')===bundleDigest,'PROFORMA_DEVEE_READBACK_CHANGED');
      const fixture=readRetainedFixture(query=>sf(devee,'data','query','--query',query));
      check(digest(fixture)===desktop.payload.fixtureDigest,'PROFORMA_RETAINED_FIXTURE_DIGEST_MISMATCH');
      const mirror=(mode,which,expectedHead)=>{
        verifySource();
        return executeSharedMirror({mode,metadataRoot:roots[which],expectedHead,assertPublicationCurrent:verifySource,
          proofResolver:inventory=>{
            const isBefore=which==='before';
            check(inventory.sourceTreeHash===(isBefore?baselineHash:sourceHash),'PROFORMA_MIRROR_SOURCE_CHANGED');
            return {releaseMode:isBefore?'complete-owned-tree-v1':'reviewed-manifest-incremental-v1',
              sourceTreeHash:inventory.sourceTreeHash,deploymentJobId:isBefore?baselineDeveeJob:deploymentJob};
          }});
      };
      const mirrorCheckpoint=(await checkpoints()).find(row=>row.stage==='shared_mirror'&&row.operation==='publication');
      const checkMirror=expectedHead=>{
        try {
          return mirror('check','after',expectedHead);
        } catch {
          check(false,'PROFORMA_MIRROR_READBACK_FAILED');
        }
      };
      let mirrored=await readSavedProformaMirror({
        checkpoint:mirrorCheckpoint,records,read:github.read,readMirror:checkMirror,
        recordMirror:async (result,recovery)=>{
          await assertOwner(db);
          await save('shared_mirror','publication',{status:'Succeeded',result,recovery});
        },
      });
      if(!mirrored){
        check(!recovery,'PROFORMA_ORIGINAL_MIRROR_READBACK_REQUIRED');
        try {
          mirror('check','before',oldMirror);
        } catch {
          check(false,'PROFORMA_MIRROR_BASELINE_READBACK_FAILED');
        }
        const publicationOwner=await assertOwner(db);
        await save('shared_mirror','publication',{status:'submitting',ownerDigest:publicationOwner,expectedHead:oldMirror.commit,
          deveeReceiptId:preparedDevee.id,desktopReceiptId:Number(desktopId)});
        let published;
        try {
          published=mirror('publish','after',oldMirror);
        } catch {
          check(false,'PROFORMA_MIRROR_PUBLICATION_OUTCOME_REQUIRES_READBACK');
        }
        check(published.changed === true && published.pullRequestNumber===9 && isSha(published.commit),'PROFORMA_MIRROR_PUBLICATION_CHANGED');
        mirrored=checkMirror({pullRequest:9,commit:published.commit});
        await save('shared_mirror','publication',{status:'Succeeded',result:mirrored});
      }
      const jobs=await promote(qat);
      verifyDeveeLineage([validationJob,deploymentJob]);
      checkMirror({pullRequest:9,commit:mirrored.commit});
      const row=await journal.append('release.complete',{runId,revision,candidate,fingerprint,sourceHash,ownerDigest,
        deveeReceiptId:preparedDevee.id,desktopReceiptId:Number(desktopId),mirrorCommit:mirrored.commit,...jobs,
        productionWrites:0});
      console.log(JSON.stringify({phase,ownerDigest,receiptId:row.id,mirrorCommit:mirrored.commit,...jobs}));
    } finally { rmSync(temp,{recursive:true,force:true}); }
  });
}

export function checkHostedMirrorPreflight(env, checkMirror=preflightSharedMirrorPublication) {
  check(env.GITHUB_ACTIONS==='true' && env.RUNNER_ENVIRONMENT==='github-hosted'
    && env.GITHUB_REPOSITORY===targets().repository && env.GITHUB_REF==='refs/heads/main'
    && env.GITHUB_REF_PROTECTED==='true' && ['qat','fixture'].includes(env.FCOS_HK2627965T_PHASE),
  'PROFORMA_PROTECTED_MIRROR_PREFLIGHT_REQUIRED');
  try {
    // The existing publisher verifies the GitHub App's identity, installation, scope and draft.
    // The main job rechecks the expected draft head against its journal before any publication.
    checkMirror();
  } catch {
    check(false,'PROFORMA_HOSTED_MIRROR_PREFLIGHT_FAILED');
  }
}

async function journalPreflightCommand(env) {
  const actions=env.GITHUB_ACTIONS==='true';
  const token=actions ? env.GITHUB_TOKEN : execFileSync('gh',['auth','token'],{
    encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:15000,
  }).trim();
  const github=githubClient({token,candidateSha:baseline,actions});
  const result=await preflightSandboxJournal(github,{actions});
  console.log(JSON.stringify({mode:'journal-preflight',releaseId:sandboxReleaseId,manifestHash:sandboxPlanDigest,...result}));
}

if(process.argv[1] && pathToFileURL(process.argv[1]).href===import.meta.url) {
  const args=process.argv.slice(2);
  const command=args.length===0 ? main(process.env)
    : args.length===1 && args[0]==='--journal-preflight' ? journalPreflightCommand(process.env)
    : args.length===1 && args[0]==='--mirror-preflight'
      ? Promise.resolve().then(()=>checkHostedMirrorPreflight(process.env))
    : Promise.reject(Object.assign(new Error('PROFORMA_ARGUMENTS_REFUSED'),{code:'PROFORMA_ARGUMENTS_REFUSED'}));
  command.catch(error=>{
    const code=error.code || error.message;
    console.error(/^[A-Z][A-Z0-9_]+$/u.test(code) ? code : 'PROFORMA_SANDBOX_STOPPED');
    process.exitCode=1;
  });
}
