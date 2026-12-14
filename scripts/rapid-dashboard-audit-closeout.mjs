import { resolve } from 'node:path';
import { digest, git, isSha, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { dashboardAuditCloseout as pin, readDashboardAuditOriginal } from './lib/rapid-release/dashboard-audit-closeout.mjs';
import { assertFrozenWorkflow, assertPermanentHandover, githubClient, nativeWorkflowPath, vercelProvider } from './lib/rapid-release/providers.mjs';
import { SCHEMA_FINGERPRINT_SQL, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { lockStagingTransition } from './lib/rapid-release/staging-ownership.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { publishCompletedLabel } from './lib/rapid-release/engine.mjs';
import { publishReleaseLabelRecord, releaseAuditNotes } from './lib/rapid-release/release-label-publication.mjs';
import { assertPinnedDatabaseIdentity, openPinnedDatabase } from './lib/rapid-release/database-connection.mjs';
import { createDatabaseCredentialIntentStore } from './lib/rapid-release/database-intent.mjs';
import { githubRequestDiagnostic } from './lib/rapid-release/github-request-diagnostic.mjs';
import { assertTradeFxRuntimeDeployment } from './lib/rapid-release/trade-fx-runtime-profile.mjs';

const [mode] = process.argv.slice(2);
const env = process.env;
const ownerId = 265701760;
const botId = 41898282;
const pins = targets();
const base = '/repos/' + pins.repository;
const path = '.github/workflows/fcos-rapid-dashboard-audit-closeout.yml';
const title = 'Close Dashboard audit label 49312726928';
const controllerDirectory = resolve('controller');
const identitySql = "select session_user,current_user,current_database() as database,current_setting('transaction_read_only') as read_only";
const closedLabelSql = 'select deployment_id,build_id,commit_sha,artifact_digest,activated_at,released_at,notes from public.fcos_release_labels where deployment_id = $1';

async function main() {
  check(['preflight','publish'].includes(mode) && env.GITHUB_ACTIONS === 'true' && env.RUNNER_ENVIRONMENT === 'github-hosted'
    && env.GITHUB_RUN_ATTEMPT === '1'
    && env.GITHUB_REPOSITORY === pins.repository && /^[1-9][0-9]*$/u.test(env.GITHUB_RUN_ID || '')
    && /^[1-9][0-9]*$/u.test(env.FCOS_RAPID_RELEASE_HANDOVER_ID || '') && env.FCOS_RAPID_RELEASE_ENABLED === 'true'
    && isSha(env.GITHUB_SHA), 'DASHBOARD_AUDIT_EXECUTION_REFUSED');
  const github = githubClient({ token:env.GITHUB_TOKEN,candidateSha:pin.candidate });
  const owner = mode === 'publish'
    ? githubClient({token:env.FCOS_RAPID_RELEASE_LABELS_GH_OWNER_TOKEN,actions:false})
    : undefined;
  const runRoute = base + '/actions/runs/' + env.GITHUB_RUN_ID;
  const expectedJob = mode === 'publish' ? 'publish' : 'preflight';
  async function authorize() {
    const [run, repo, branch, handover, jobs] = await Promise.all([
      github.read(runRoute),github.read(base),github.read(base+'/branches/main'),
      github.read(base+'/deployments/'+env.FCOS_RAPID_RELEASE_HANDOVER_ID),
      github.read(runRoute+'/attempts/1/jobs?per_page=100'),
    ]);
    check(repo.id === 1278654816 && repo.full_name === pins.repository && repo.default_branch === 'main'
      && branch.protected && branch.commit.sha === env.GITHUB_SHA && run.status === 'in_progress'
      && run.run_attempt === 1 && run.id === Number(env.GITHUB_RUN_ID) && run.actor?.id === ownerId
      && run.triggering_actor?.id === ownerId && run.event === 'workflow_dispatch' && run.head_branch === 'main'
      && run.repository?.id === repo.id && run.head_sha === env.GITHUB_SHA
      && nativeWorkflowPath(run) === path && run.display_title === title
      && jobs.total_count === jobs.jobs.length
      && jobs.jobs.every(job=>job.run_id===run.id&&job.run_attempt===1)
      && jobs.jobs.filter(job=>job.name===expectedJob && job.status==='in_progress').length === 1,
    'DASHBOARD_AUDIT_RUN_CHANGED');
    check(handover.id === Number(env.FCOS_RAPID_RELEASE_HANDOVER_ID),
      'DASHBOARD_AUDIT_CONTROLLER_CHANGED');
    const controllerSha = handover.payload?.controllerSha;
    const active = assertPermanentHandover(handover,{controllerSha},ownerId);
    check(git(controllerDirectory,['rev-parse','HEAD']) === controllerSha
      && !git(controllerDirectory,['status','--porcelain','--untracked-files=no']), 'DASHBOARD_AUDIT_CHECKOUT_CHANGED');
    await assertFrozenWorkflow({github,controllerSha,dispatcherSha:run.head_sha,path});
    if (owner) {
      const [{user,repo:ownerRepo},pointer,gate,reviews]=await Promise.all([
        owner.identity(),
        owner.read(base+'/actions/variables/FCOS_RAPID_RELEASE_HANDOVER_ID'),
        owner.read(base+'/environments/fcos-production-release'),
        owner.read(runRoute+'/approvals'),
      ]);
      check(user.id===ownerId && user.login===pins.account && ownerRepo.id===repo.id && ownerRepo.permissions?.admin===true
        && pointer.value===env.FCOS_RAPID_RELEASE_HANDOVER_ID && gate.name==='fcos-production-release'
        && Number.isSafeInteger(gate.id) && gate.can_admins_bypass===false
        && gate.protection_rules.some(rule=>rule.type==='required_reviewers'&&rule.reviewers.some(row=>row.reviewer?.id===ownerId)),
      'DASHBOARD_AUDIT_REVIEW_GATE_CHANGED');
      check(reviews.length===1 && reviews[0].state==='approved' && reviews[0].user?.id===ownerId
        && reviews[0].environments?.length===1 && reviews[0].environments[0].id===gate.id
        && jobs.jobs.some(j=>j.name==='preflight'&&j.status==='completed'&&j.conclusion==='success'),
      'DASHBOARD_AUDIT_NATIVE_APPROVAL_REQUIRED');
    }
    return active;
  }
  const active=await authorize();
  const journal=new DeploymentJournal({github,releaseId:pin.releaseId,manifestHash:pin.manifestHash,
    actorIds:[botId],otherReleaseActorIds:[ownerId,botId]});
  const original=await github.read(base+'/actions/runs/'+pin.originalRunId+'/attempts/1');
  const evidence=async()=>readDashboardAuditOriginal(await journal.read(),original);
  const {manifest,staged,stamp}=await evidence();
  await journal.assertNoUnresolvedOtherRelease();
  if (mode==='preflight') return {state:'protected_review_ready',deploymentId:staged.id,activatedAt:stamp.activatedAt,providerWrites:0};
  check(env.FCOS_RAPID_RELEASE_LABELS_ENABLED==='true' && env.FCOS_RAPID_DATABASE_URL && env.FCOS_RAPID_DATABASE_CA
    && env.FCOS_RAPID_RELEASE_LABELS_DB_ACCESS_TOKEN && env.FCOS_RAPID_RELEASE_LABELS_GH_OWNER_TOKEN,
  'DASHBOARD_AUDIT_PROTECTED_INPUTS_REQUIRED');

  const provider=vercelProvider({manifest,github,env});
  return withPinnedReadOnlyDatabase({env},async reader=>{
    await lockStagingTransition(reader);
    async function verifyCurrent(){
      const now=await authorize();
      check(digest(now)===digest(active),'DASHBOARD_AUDIT_CONTROLLER_CHANGED');
      await verifyNativeHandoverDatabase(reader,now);
      const witnessed=await evidence();
      check(digest(witnessed.stamp)===digest(stamp),'DASHBOARD_AUDIT_ORIGINAL_EVIDENCE_REFUSED');
      await journal.assertNoUnresolvedOtherRelease();
      const schema=(await reader.query(SCHEMA_FINGERPRINT_SQL)).rows[0]?.digest;
      const [current,configuration]=await Promise.all([provider.currentProduction(),provider.nativeConfiguration()]);
      assertTradeFxRuntimeDeployment(manifest,current);
      check(schema===manifest.previous.schemaDigest && digest(configuration)===manifest.previous.configurationDigest
        && current.id===staged.id && current.sha===staged.sha && current.buildId===staged.buildId
        && current.artifactDigest===staged.artifactDigest && current.state==='READY','DASHBOARD_AUDIT_LIVE_DEPLOYMENT_CHANGED');
    }
    await verifyCurrent();
    const current=await fetch(new URL('/app-version.json',pins.origin),{
      redirect:'error',cache:'no-store',signal:AbortSignal.timeout(12000),
    });
    check(current.ok,'DASHBOARD_AUDIT_RUNTIME_RECEIPT_REFUSED');
    const notes=releaseAuditNotes(await current.json(),manifest);
    check(digest(notes)===pin.runtimeNotesDigest,'DASHBOARD_AUDIT_NOTES_CHANGED');
    const expected=[staged.id,staged.buildId,manifest.candidate.sha,staged.artifactDigest,stamp.activatedAt];
    const publishReleaseLabel=async facts=>{
      check(digest({manifestHash:facts.manifestHash,deploymentId:facts.deploymentId,buildId:facts.buildId,activatedAt:facts.activatedAt})===digest(stamp),
        'DASHBOARD_AUDIT_ORIGINAL_EVIDENCE_REFUSED');
      await verifyCurrent();
      const credential={kind:'supabase_management',token:env.FCOS_RAPID_RELEASE_LABELS_DB_ACCESS_TOKEN};
      const intentStore=await createDatabaseCredentialIntentStore({
        credential,directory:controllerDirectory,source:{sha:active.controllerSha},purpose:'rapid_dashboard_audit_closeout',
        github:owner,
      });
      const {db,connection}=await openPinnedDatabase({credential,intentStore,caFile:env.FCOS_RAPID_DATABASE_CA});
      try{
        assertPinnedDatabaseIdentity((await db.query(identitySql)).rows[0],connection,{readOnly:false});
        await db.query("set lock_timeout = '5s'; set statement_timeout = '15s'");
        await publishReleaseLabelRecord({db,expected,notes,preserveOriginal:true,assertWrite:verifyCurrent});
      }finally{await db.end();}
    };
    const label=await publishCompletedLabel({manifest,journal,staged,publishReleaseLabel});
    if(label.status!=='published') return {state:'label_pending',label};
    // The read-only connection holds the transition lock throughout publication.
    // Read the publisher's committed row through a fresh read-only connection.
    const observed=await withPinnedReadOnlyDatabase({env},db=>db.query(closedLabelSql,[staged.id]));
    const rows=observed.rows;
    check(rows.length===1 && digest([rows[0].deployment_id,rows[0].build_id,rows[0].commit_sha,rows[0].artifact_digest,
      new Date(rows[0].activated_at).toISOString()])===digest(expected)
      && new Date(rows[0].released_at).toISOString()===stamp.activatedAt && digest(rows[0].notes)===pin.runtimeNotesDigest,
    'DASHBOARD_AUDIT_LABEL_READBACK_REQUIRED');
    return {state:'label_verified',deploymentId:staged.id,activatedAt:stamp.activatedAt};
  });
}

try {
  const result=await main();
  console.log(JSON.stringify(result));
  if(mode==='publish'&&result.state!=='label_verified') process.exitCode=1;
} catch(error){
  const github=githubRequestDiagnostic(error);
  const code=/^(?:DASHBOARD_AUDIT_|GITHUB_|RELEASE_LABEL_|DATABASE_AUTH_|CURRENT_PERMANENT_HANDOVER_)[A-Z0-9_]+$/u.test(error?.code || '')
    ? error.code:'DASHBOARD_AUDIT_CLOSEOUT_REFUSED';
  console.error(JSON.stringify({code,...(github?{github}:{})}));
  process.exitCode=1;
}
