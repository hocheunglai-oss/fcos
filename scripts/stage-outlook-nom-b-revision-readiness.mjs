import { createHash, createPublicKey } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { digest, git, isDigest, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { githubRequestDiagnostic } from './lib/rapid-release/github-request-diagnostic.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { isolatedNomBJwtScope } from './lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs';
import { originalNomBStore } from './lib/rapid-release/outlook-nom-b-oidc-recovery.mjs';
import { createNomBRevisionIdentityLifecycle, createNomBRevisionIdentityNativeAdapter } from
  './lib/rapid-release/outlook-nom-b-revision-identity-owner.mjs';
import { withNomBReadinessWorkflowOwner, nomBReadinessWorkflow, assertNomBReadinessLease } from
  './lib/rapid-release/outlook-nom-b-revision-readiness-workflow-owner.mjs';
import { verifyNomBProductionFilingOff } from './lib/rapid-release/outlook-nom-b-production-pilot-proof.mjs';
import { nomBForwardLive } from './lib/rapid-release/outlook-nom-b-forward-stage-pin.mjs';
import { nomBForwardStaging, readNomBForwardStagingJournal } from './lib/rapid-release/outlook-nom-b-forward-staging-proof.mjs';
import { readNomBPilotWorkflowAcceptance } from './lib/rapid-release/outlook-nom-b-pilot-workflow-acceptance.mjs';
import { readPrivateNomBRevisionProofs } from './lib/rapid-release/private-nom-b-sandbox-plan.mjs';
import { privateNomBProductionMetadata as revision, verifyPrivateNomBHostedJwtReceipt } from
  './lib/rapid-release/private-nom-b-production-metadata.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath } from './lib/rapid-release/providers.mjs';

const env = process.env;
const target = targets();
const repo = '/repos/' + target.repository;
const mode = process.argv[2];
const assertScope = (test, code = 'NOM_B_READINESS_STAGE_SCOPE_CHANGED') => check(test,code);
const exactKeys = (value, keys) => value && digest(Object.keys(value).sort()) === digest(keys.slice().sort());
const store = originalNomBStore.storeId;

async function main() {
  assertScope(['preflight','deploy','pilot-acceptance','forward-stage-readback'].includes(mode) && process.argv.length === 3);
  assertScope(env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_REPOSITORY === target.repository && env.GITHUB_REPOSITORY_ID === '1278654816'
    && env.GITHUB_REF === 'refs/heads/main' && env.GITHUB_REF_PROTECTED === 'true' && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_ACTOR === target.account && env.GITHUB_TRIGGERING_ACTOR === target.account
    && env.GITHUB_WORKFLOW_REF === target.repository+'/'+nomBReadinessWorkflow+'@refs/heads/main'
    && env.GITHUB_WORKFLOW_SHA === env.GITHUB_SHA);
  const review = JSON.parse(env.FCOS_NOM_B_READINESS_REQUEST || '{}');
  const requestDigest = env.FCOS_NOM_B_READINESS_REQUEST_DIGEST;
  const controllerSha = git(process.cwd(),['rev-parse','HEAD']);

  if (mode === 'forward-stage-readback') {
    assertScope(exactKeys(review, ['controllerSha','stageReceipt','smokeReceipt','manifestHash'])
      && review.controllerSha === controllerSha && review.stageReceipt === nomBForwardStaging.stageReceipt
      && review.smokeReceipt === nomBForwardStaging.smokeReceipt && review.manifestHash === nomBForwardStaging.manifestHash
      && digest(review) === requestDigest);
    const github = await readBoundReadinessJob({ controllerSha,
      title: 'FCOS NOM B forward stage readback ' + requestDigest });
    const [{ manifest, staged, smoke }] = await Promise.all([
      readNomBForwardStagingJournal({ github }),
      verifyNomBProductionFilingOff(nomBForwardLive.sha),
    ]);
    return { state: 'forward_stage_journal_verified', candidate: manifest.candidate.sha,
      deployment: staged.id, buildId: staged.buildId, stageReceipt: review.stageReceipt, smokeReceipt: review.smokeReceipt,
      businessWrites: smoke.businessWrites, filingOff: true, previewsProtected: 2, promotionAuthorized: false };
  }

  if (mode === 'pilot-acceptance') {
    assertScope(exactKeys(review, ['controllerSha','rehearsalReceipt','rehearsalRecordHash'])
      && review.controllerSha === controllerSha && Number.isSafeInteger(review.rehearsalReceipt)
      && review.rehearsalReceipt > 0 && isDigest(review.rehearsalRecordHash) && digest(review) === requestDigest);
    return readPilotAcceptance({ review, controllerSha, requestDigest });
  }
  assertScope(exactKeys(review,['application','sandboxReceipt','stageReceipt','controllerSha','artifactDigest',
    'sourceDigest','signerPublicKey','identityExpiresAt'])
    && review.application === revision.application && review.sandboxReceipt === revision.sandboxReceipt
    && review.stageReceipt === 8950792671 && review.controllerSha === controllerSha
    && isDigest(review.artifactDigest) && isDigest(review.sourceDigest) && digest(review) === requestDigest);
  const expiry = Date.parse(review.identityExpiresAt);
  assertScope(Number.isFinite(expiry) && expiry-Date.now() <= 900_000
    && new Date(expiry).toISOString() === review.identityExpiresAt);
  assertScope(typeof review.signerPublicKey === 'string' && review.signerPublicKey.length <= 1024
    && review.signerPublicKey.startsWith('-----BEGIN PUBLIC KEY-----\n'));
  const key = createPublicKey(review.signerPublicKey);
  assertScope(key.asymmetricKeyType === 'ed25519' && key.export({format:'pem',type:'spki'}) === review.signerPublicKey);
  const signerDigest = createHash('sha256').update(key.export({format:'der',type:'spki'})).digest('hex');
  const handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  assertScope(env.FCOS_RAPID_RELEASE_ENABLED === 'true' && Number.isSafeInteger(handoverId) && handoverId > 0);
  const github = githubClient({token:env.GITHUB_TOKEN,actions:true,candidateSha:review.application});
  const plan = {kind:'fcos-outlook-nom-b-isolated-host/v1',controller:controllerSha,project:target.projectId,team:target.teamId,
    liveDeployment:isolatedNomBJwtScope.liveDeployment,installedReceipt:isolatedNomBJwtScope.installedReceipt,
    qualificationDigest:isolatedNomBJwtScope.qualificationDigest,filingOff:true,originalPreviewsProtected:2,
    artifactDigest:review.artifactDigest,sourceDigest:review.sourceDigest,signerDigest,fixturePlanDigest:requestDigest,
    nominationPrefix:'a0N'};
  const planHash=digest(plan),operationId=digest({action:'protected-host',planHash});
  const releaseId='outlook-nom-b-revision-host-'+requestDigest;
  const originalJournal=new DeploymentJournal({github,releaseId,manifestHash:requestDigest,
    actorIds:[41898282],otherReleaseActorIds:[265701760,41898282]});
  assertNomBReadinessLease({expiresAt:review.identityExpiresAt,original:await originalJournal.read(),operationId,planHash});
  const readCurrent = async () => {
    const [native, sandbox, run, stage, smoke, branch] = await Promise.all([
      github.read(repo+'/deployments/'+handoverId),github.read(repo+'/deployments/'+revision.sandboxReceipt),
      github.read(repo+'/actions/runs/'+revision.sandboxRun),github.read(repo+'/deployments/'+review.stageReceipt),
      github.read(repo+'/deployments/8950886206'),github.read(repo+'/branches/main'),
    ]);
    assertScope(branch.protected === true && branch.commit.sha === env.GITHUB_SHA && native.id === handoverId);
    assertPermanentHandover(native,{controllerSha},265701760);
    await assertFrozenWorkflow({github,controllerSha,dispatcherSha:env.GITHUB_SHA,path:nomBReadinessWorkflow});
    for(const item of [stage,smoke,sandbox]){
      const { recordHash, ...entry } = item.payload;
      assertScope(item.sha === review.application && item.creator.id === 41898282 && digest(entry) === recordHash);
    }
    assertScope(sandbox.id === revision.sandboxReceipt && sandbox.payload.recordHash === revision.sandboxRecordHash
      && run.status === 'completed' && run.conclusion === 'success' && run.run_attempt === 1
      && stage.payload.event === 'stage.result' && stage.payload.data.result.id === 'dpl_2cxvDnViGJ6fTKjWh6p7aJiRmXKU'
      && smoke.payload.event === 'smoke.passed' && smoke.payload.data.deploymentId === stage.payload.data.result.id
      && smoke.payload.data.passed === true && smoke.payload.data.businessWrites === 0);
    // Build and deploy no Salesforce source. The immutable terminal receipt
    // already names and verifies the private mirror. There is no cross-repo
    // mirror secret in the protected Preview job.
    assertScope(sandbox.payload.data.mirror.commit === revision.mirror
      && sandbox.payload.data.mirror.pullRequest === 9);
    await verifyNomBProductionFilingOff('163e32fb499a451e1360d289ac406d6e76b37d41');
  };
  if(mode === 'preflight'){
    assertScope(!env.VERCEL_TOKEN && !env.FCOS_RAPID_DATABASE_URL);
    await readCurrent();
    return {state:'readiness_input_admitted',requestDigest,controllerSha,filingOff:true,previewsProtected:2};
  }

  await readCurrent();
  const directory = join(env.RUNNER_TEMP,'nom-b-identity-worker');
  const link=JSON.parse(readFileSync(join(directory,'.vercel/project.json'),'utf8'));
  assertScope(link.projectId===target.projectId && link.orgId===target.teamId && env.VERCEL_TOKEN);
  const cli=(args, alreadyScoped=false)=>execFileSync('vercel',
    alreadyScoped ? args : [...args,'--scope',target.team,'--no-color'],{
      env:{PATH:env.PATH,HOME:env.HOME,CI:'1',VERCEL_TOKEN:env.VERCEL_TOKEN,VERCEL_ORG_ID:target.teamId,
        VERCEL_PROJECT_ID:target.projectId},timeout:120_000,encoding:'utf8',stdio:['ignore','pipe','pipe'],
    }).trim();
  const nativeGet=path=>JSON.parse(cli(['api',path+(path.includes('?')?'&':'?')+'teamId='+target.teamId,
    '--method','GET','--raw']));
  function assertNativeProject(){
    assertScope(cli(['whoami'])===target.vercelAccount && cli(['--version']).replace(/^Vercel CLI /u,'')==='68.2.0');
    const project=nativeGet('/v9/projects/'+target.projectId);
    assertScope(project.id===target.projectId && project.accountId===target.teamId && project.autoAssignCustomDomains===false
      && project.ssoProtection?.deploymentType==='all_except_custom_domains' && project.oidcTokenConfig?.enabled===true);
    const catalog=nativeGet('/v10/projects/'+target.projectId+'/env?decrypt=false');
    const keys=['USERNAME','USER_ID','CLIENT_ID','PRIVATE_KEY'].map(key=>'FCOS_NOM_B_SALESFORCE_'+key);
    assertScope(Array.isArray(catalog.envs) && !catalog.pagination?.next
      && catalog.envs.every(row=>row.key!=='BLOB_READ_WRITE_TOKEN')
      && keys.every(key=>catalog.envs.filter(row=>row.key===key).length===1 && catalog.envs.some(row=>
        row.key===key && row.type==='sensitive' && digest(row.target)===digest(['production']))));
    const {store:claimStore}=nativeGet('/storage/stores/'+store);
    const link=claimStore.projectsMetadata?.[0];
    assertScope(claimStore.id===store && claimStore.ownerId===target.teamId && claimStore.status==='available'
      && claimStore.access==='private' && claimStore.totalConnectedProjects===1 && claimStore.projectsMetadata?.length===1
      && link.projectId===target.projectId && digest(link.environments)===digest(['production'])
      && Array.isArray(link.environmentVariables) && link.environmentVariables.includes('BLOB_STORE_ID')
      && link.environmentVariables.every(name=>['BLOB_STORE_ID','BLOB_WEBHOOK_PUBLIC_KEY'].includes(name)));
  }

  return withNomBReadinessWorkflowOwner({env,cwd:process.cwd(),requestDigest,candidateSha:review.application,
    execute:async ({github:api,assertOwner,runId})=>{
      const journal=new DeploymentJournal({github:api,releaseId,
        manifestHash:requestDigest,actorIds:[41898282],otherReleaseActorIds:[265701760,41898282]});
      await journal.assertNoUnresolvedOtherRelease();
      assertNativeProject();
      const owner={async assertExclusive(scope){
        assertScope(scope.phase==='isolated-host-provision' && scope.planHash===planHash);
        await assertOwner();
        await verifyNomBProductionFilingOff('163e32fb499a451e1360d289ac406d6e76b37d41');
      }};
      const input={directory,plan,store,operationId,review,signerPublicKey:review.signerPublicKey,
        identityExpiresAt:review.identityExpiresAt,nominationPrefix:plan.nominationPrefix};
      const native=createNomBRevisionIdentityNativeAdapter({...input,get:nativeGet,
        upload:args=>cli(args,true),remove:()=>{throw Error('NOM_B_READINESS_RETIREMENT_REQUIRES_EXACT_OWNER');},
        readProtection:async (_,hostname)=>{
          assertScope(/^[a-z0-9-]+\.vercel\.app$/u.test(hostname));
          const response=await fetch('https://'+hostname+'/api/outlook/nom-b-isolated-jwt',
            {method:'GET',redirect:'manual',cache:'no-store',signal:AbortSignal.timeout(10000)});
          return response.status===302 && response.headers.get('location')?.startsWith('https://vercel.com/sso-api');
        },
      });
      const lifecycle=createNomBRevisionIdentityLifecycle({...input,owner,journal,native});
      const host=await lifecycle.deployOrReconcile();
      await owner.assertExclusive({planHash,phase:'isolated-host-provision'});
      return {state:'identity_host_staged',runId,operationId,requestDigest,host:host.id,
        hostedJwtVerified:false,filingOff:true,previewsProtected:2};
    },
  });
}

async function readBoundReadinessJob({ controllerSha, title }) {
  const handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  assertScope(env.FCOS_RAPID_RELEASE_ENABLED === 'true' && Number.isSafeInteger(handoverId) && handoverId > 0
    && !env.VERCEL_TOKEN && !env.FCOS_RAPID_DATABASE_URL
    && !Object.keys(env).some(key => key.startsWith('FCOS_RAPID_SALESFORCE_PRODUCTION_')));
  const github = githubClient({token:env.GITHUB_TOKEN,actions:true,candidateSha:revision.application});
  const get = id => github.read(repo + '/deployments/' + id);
  const [identity, active, main, run] = await Promise.all([
    github.identity(), get(handoverId), github.read(repo + '/branches/main'),
    github.read(repo + '/actions/runs/' + env.GITHUB_RUN_ID),
  ]);
  assertScope(identity.user.id === 41898282 && identity.repo.id === 1278654816 && active.id === handoverId
    && main.protected === true && main.commit.sha === env.GITHUB_SHA
    && run.id === Number(env.GITHUB_RUN_ID) && run.run_attempt === 1 && run.event === 'workflow_dispatch'
    && run.status === 'in_progress' && run.repository?.id === 1278654816 && run.head_sha === env.GITHUB_SHA
    && run.head_branch === 'main' && nativeWorkflowPath(run) === nomBReadinessWorkflow && run.actor?.id === 265701760 && run.triggering_actor?.id === 265701760
    && run.display_title === title);
  assertPermanentHandover(active, {controllerSha}, 265701760);
  await assertFrozenWorkflow({github,controllerSha,dispatcherSha:env.GITHUB_SHA,path:nomBReadinessWorkflow});
  return github;
}

async function readPilotAcceptance({ review, controllerSha, requestDigest }) {
  const handoverId = Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID);
  const github = await readBoundReadinessJob({ controllerSha, title: 'FCOS NOM B signed pilot acceptance ' + requestDigest });
  const [production, jwt, outlook] = await Promise.all([8964015990, 8963691716, 8949962868]
    .map(id => github.read(repo + '/deployments/' + id)));
  await readPrivateNomBRevisionProofs(github);
  const {recordHash,...entry} = production.payload;
  assertScope(production.id === 8964015990 && production.creator?.id === 41898282 && production.sha === revision.application
    && production.environment === 'fcos-release-journal-v1' && recordHash === digest(entry)
    && entry.event === 'release.complete' && entry.releaseId === 'outlook-nom-b-private-production-v1'
    && entry.data.state === 'private_nom_b_production_verified' && entry.data.runId === 52791133751
    && entry.data.installed.packageSha256 === revision.archive && entry.data.hostedJwtReceipt === jwt.id
    && entry.data.filingOff === true && entry.data.bothPreviewsProtected === true);
  verifyPrivateNomBHostedJwtReceipt(jwt,8963691716);
  const reviewedPairDigest = digest(['email_body','pdf_attachment'].map(source =>
    outlook.payload.data.cases.find(row => row.source === source)?.pdfDigest));
  const evidence = {
    application:revision.application, archive:revision.archive, mirror:revision.mirror, sandboxReceipt:revision.sandboxReceipt,
    outlookReceipt:outlook.id, originalStageReceipt:8950792671, originalSmokeReceipt:8950886206,
    filingOff:true, previewsProtected:2, hostedJwtReceipt:jwt.id, controllerReceipt:handoverId, reviewedPairDigest,
  };
  await verifyNomBProductionFilingOff('163e32fb499a451e1360d289ac406d6e76b37d41');
  const plan = await readNomBPilotWorkflowAcceptance({github,review,evidence});
  return {state:'signed_pilot_acceptance_verified', planHash:digest(plan), receipt:plan.stage.rehearsal.receipt,
    filingOff:true, previewsProtected:2};
}

try {console.log(JSON.stringify(await main()));}
catch(error){
  const diagnostic = githubRequestDiagnostic(error);
  if (diagnostic) console.error(JSON.stringify(diagnostic));
  const code=error?.code??error?.message;
  console.error(/^[A-Z][A-Z_0-9]+$/u.test(code??'')?code:'NOM_B_READINESS_STAGE_REFUSED');
  process.exitCode=1;
}
