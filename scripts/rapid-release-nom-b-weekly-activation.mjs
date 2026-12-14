import { readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { digest, git, requireCondition as check, targets } from './lib/rapid-release/contract.mjs';
import { assertBuildArtifact } from './lib/rapid-release/build.mjs';
import { githubClient, vercelProvider } from './lib/rapid-release/providers.mjs';
import { nativeCompatibilityReader, verifyNativeHandoverDatabase, withPinnedReadOnlyDatabase } from './lib/rapid-release/compatibility.mjs';
import { lockStagingTransition } from './lib/rapid-release/staging-ownership.mjs';
import { DeploymentJournal } from './lib/rapid-release/journal.mjs';
import { observeLive } from './lib/rapid-release/smoke.mjs';
import { publishCompletedLabel } from './lib/rapid-release/engine.mjs';
import { releaseLabelPublisher } from './lib/rapid-release/release-label-publication.mjs';
import { readVerifiedReporterPredecessor, readStemFixedReporterPredecessor } from './lib/rapid-release/monthly-office-reporter-lineage.mjs';
import { assertTradeFxRuntimeDeployment } from './lib/rapid-release/trade-fx-runtime-profile.mjs';
import { bindDedicatedReporterConfig, readDedicatedReporterPermissionScope, verifyDedicatedReporterLive } from './lib/rapid-release/trade-fx-dedicated-reporter-read.mjs';
import { verifyDedicatedReporterPermissionLineage } from './lib/rapid-release/trade-fx-dedicated-permission-lineage.mjs';
import { verifyWeeklyNativeAdmission, verifyWeeklyQualitySource, verifyPrivateWeeklyRoster } from './lib/rapid-release/nom-b-weekly-activation/native-admission.mjs';
import { createWeeklyVercelSettings } from './lib/rapid-release/nom-b-weekly-activation/vercel-settings.mjs';
import { weeklyEnabledKey, weeklyRosterKey, verifyWeeklyVariableValue } from './lib/rapid-release/nom-b-weekly-activation/configuration-evidence.mjs';
import { executeWeeklySettings } from './lib/rapid-release/nom-b-weekly-activation/execute-settings.mjs';
import { promoteWeeklyActivation, verifyWeeklyPromotionTime } from './lib/rapid-release/nom-b-weekly-activation/promote-stage.mjs';
import { admitWeeklyPromotionRecovery, weeklyRecoveryLocator, weeklyRecoveryReader } from './lib/rapid-release/nom-b-weekly-activation/recover-promotion.mjs';
import { closeWeeklyConfigurationTransition } from './lib/rapid-release/nom-b-weekly-activation/configuration-lineage.mjs';

const mode=process.argv[2];
const env=process.env;
const botId=41898282;
const ownerId=265701760;
const controller=resolve('controller');
const root=resolve('artifact');
const artifactDirectory=resolve(root,'candidate');
const read=name=>JSON.parse(readFileSync(resolve(root,name),'utf8'));

async function reconcileCurrentRun(work,canReconcile) {
  let result=await work();
  for (const duration of [4000,8000,15000]) {
    if (!canReconcile(result)) break;
    await delay(duration);
    result=await work();
  }
  return result;
}

async function main() {
  check(['preflight','activate'].includes(mode),'NOM_B_WEEKLY_EXECUTION_MODE_INVALID');
  const proposal=JSON.parse(env.FCOS_NOM_B_PROPOSAL_JSON);
  const manifest=read('manifest.json');
  const build=read('build.json');
  check(git(controller,['rev-parse','HEAD'])===proposal.controllerSha && !git(controller,['status','--porcelain']),
    'NOM_B_WEEKLY_CONTROLLER_CHECKOUT_CHANGED');
  const token=mode==='activate'?env.FCOS_NOM_B_OWNER_TOKEN:env.GITHUB_TOKEN;
  const github=githubClient({token,candidateSha:manifest.candidate.sha,actions:mode==='preflight'});
  await verifyWeeklyQualitySource({github,proposal,manifest,build});
  const input={github,proposal,manifest,build,env};
  const admitted=await verifyWeeklyNativeAdmission({...input,requireReview:false});
  assertBuildArtifact(artifactDirectory,build,manifest);
  const journalGithub=githubClient({token:env.GITHUB_TOKEN,candidateSha:manifest.candidate.sha});
  const journal=new DeploymentJournal({github:journalGithub,releaseId:manifest.releaseId,manifestHash:digest(manifest),
    actorIds:[botId],otherReleaseActorIds:[botId,ownerId]});
  if (mode==='preflight') {
    if (admitted.recovering) weeklyRecoveryLocator({chain:await journal.read(),recovery:admitted.recoveryLocator});
    return {state:'protected_review_ready',candidate:manifest.candidate.sha,
      proposalHash:admitted.proposalHash,artifactDigest:build.artifactDigest,recovery:admitted.recovering,providerWrites:0};
  }

  const privateRoster=env.FCOS_NOM_B_WEEKLY_ROSTER_INPUT;
  const roster=verifyPrivateWeeklyRoster(privateRoster,proposal.rosterCommitment);
  const privateValues={[weeklyRosterKey]:roster.rosterValue,[weeklyEnabledKey]:'true'};
  for(const [key,value] of Object.entries(privateValues)) verifyWeeklyVariableValue(key,value,roster.rosterDigest);
  check(!env.FCOS_RAPID_SUPABASE_ACCESS_TOKEN && env.FCOS_RAPID_DATABASE_URL && env.FCOS_RAPID_DATABASE_CA
    && env.FCOS_E2E_EMAIL && env.FCOS_E2E_PASSWORD && env.FCOS_RAPID_NORMAL_EMAIL && env.FCOS_RAPID_NORMAL_PASSWORD
    && env.FCOS_HOSTED_NORMAL_EXPECTED_ROLE==='general_manager' && env.FCOS_RAPID_RELEASE_LABELS_ENABLED==='true'
    && env.FCOS_RAPID_RELEASE_LABELS_DB_ACCESS_TOKEN && env.FCOS_RAPID_RELEASE_LABELS_GH_OWNER_TOKEN,
  'NOM_B_WEEKLY_PROTECTED_INPUTS_MISSING');
  return withPinnedReadOnlyDatabase({env},async db=>{
    await lockStagingTransition(db);
    const verifyActiveDatabase = handover => verifyNativeHandoverDatabase(db,handover);
    const nativeAdmission=()=>verifyWeeklyNativeAdmission({...input,requireReview:true,verifyActiveDatabase,privateRoster});
    const {plan,recovery}=await nativeAdmission();
    const authorizeNativeReview=async ()=>{
      const actual=await nativeAdmission();
      check(digest(actual.recovery ?? null)===digest(recovery ?? null),'NOM_B_WEEKLY_RECOVERY_APPROVAL_CHANGED');
      return actual.review;
    };
    const {projectId,teamId:orgId}=targets();
    writeFileSync(resolve(artifactDirectory,'.vercel/project.json'),JSON.stringify({projectId,orgId}),{flag:'wx',mode:0o600});
    const vercel=vercelProvider({manifest,github,env,outputDirectory:artifactDirectory,ownershipVerifier:authorizeNativeReview});
    const provider=recovery ? weeklyRecoveryReader(vercel,authorizeNativeReview) : {...vercel,verifyApproval:async approval=>{
      check(digest(await authorizeNativeReview())===digest(approval),'NOM_B_WEEKLY_NATIVE_APPROVAL_CHANGED');
    }};
    const compatibility=nativeCompatibilityReader({provider,env});
    const readLiveCompatibility=()=>compatibility({manifest});
    const config=await provider.dedicatedTradeFxReporterConfiguration();
    check(bindDedicatedReporterConfig(config)===manifest.reporterConfigDigest,'NOM_B_WEEKLY_REPORTER_CONFIGURATION_CHANGED');
    const native=await readLiveCompatibility();
    check(native.schemaDigest===manifest.previous.schemaDigest,'NOM_B_WEEKLY_SCHEMA_CHANGED');
    assertTradeFxRuntimeDeployment(manifest,native);
    const chain=await journal.read();
    const hasPromotion=chain.some(row=>row.payload.event==='promote.intent');
    check(!recovery || hasPromotion,'NOM_B_WEEKLY_RECOVERY_REQUIRES_PROMOTION');
    const stage=chain.find(row=>row.payload.event==='nom_b_weekly_stage.verified')?.payload.data.proof;
    if (!hasPromotion && native.configurationDigest===manifest.previous.configurationDigest) {
      await readVerifiedReporterPredecessor({github,manifest,current:native});
    } else {
      check(chain.some(row=>row.payload.event==='nom_b_weekly_activation.intent'),'NOM_B_WEEKLY_PREDECESSOR_CHANGED');
    }
    const productionManifest=await readStemFixedReporterPredecessor({github,manifest});
    const permission=()=>verifyDedicatedReporterPermissionLineage({github,productionManifest,
      readCurrentPermissionScope:()=>readDedicatedReporterPermissionScope({manifest,env,cwd:controller})});
    await permission();

    const readAdapter=createWeeklyVercelSettings({plan,manifest,vercel:provider,env});
    const current=native.currentDeploymentId===stage?.deploymentId && hasPromotion
      ? await readAdapter.readLiveConfiguration(stage) : await readAdapter.readConfiguration();
    const baseline={...current.observed,liveDeployment:manifest.previous.deploymentId,liveCommit:manifest.previous.sha,
      environment:current.observed.environment.filter(row=>row.key!==weeklyRosterKey&&row.key!==weeklyEnabledKey)};
    check(digest(baseline)===proposal.baselineInventoryDigest,'NOM_B_WEEKLY_REVIEWED_CATALOG_CHANGED');
    if (recovery) {
      await admitWeeklyPromotionRecovery({recovery,plan,manifest,build,journal,provider,authorize:authorizeNativeReview});
    }
    const settings=createWeeklyVercelSettings({plan,manifest,baseline,vercel:provider,env});
    if (!hasPromotion && !chain.some(row=>row.payload.event==='nom_b_weekly_activation.intent')) {
      const now=Date.now();
      verifyWeeklyPromotionTime({now,deadline:plan.promotionDeadline});
      check(Date.parse(plan.settingsWriteDeadline)-now>=60000,'NOM_B_WEEKLY_SETTINGS_WINDOW_CLOSED');
      await settings.verifyActivityCapability();
    }
    const settingsReceipt=hasPromotion?undefined:await reconcileCurrentRun(
      ()=>executeWeeklySettings({plan,manifest,build,baseline,privateValues,journal,
        withExclusiveTransition:work=>work(),authorizeNativeReview,...settings}),
      receipt=>receipt.state==='read-original-operation');
    if (!hasPromotion && settingsReceipt.state!=='settings_verified') return settingsReceipt;
    const result=await reconcileCurrentRun(()=>promoteWeeklyActivation({
      stageOptions:{plan,manifest,build,baseline,settingsReceipt,journal,provider,authorizeNativeReview,
        readConfiguration:settings.readConfiguration,smokeOptions:{env},artifactDirectory},
      readLiveConfiguration:settings.readLiveConfiguration,
      observe:values=>observeLive({...values,sleep:async ms=>{
        await new Promise(resolve=>setTimeout(resolve,ms));
        await db.query('select 1');
      }}),
      verifyReporter:async values=>verifyDedicatedReporterLive({...values,provider,env,permissionScopeDigest:(await permission()).scopeDigest}),
    }),value=>value.waiting===true || value.state==='weekly_live_readback_required');
    if (result.state!=='weekly_live_verified_pending_closeout') return result;
    const closed=await closeWeeklyConfigurationTransition({manifest,plan,journal,authorizeNativeReview,readLiveCompatibility});
    const staged=await provider.currentProduction();
    check(staged.id===closed.deploymentId,'NOM_B_WEEKLY_LABEL_DEPLOYMENT_CHANGED');
    const approval=await authorizeNativeReview();
    const publishReleaseLabel=releaseLabelPublisher({manifest,approval,staged,journal,provider,controllerDirectory:controller,env});
    const label=await publishCompletedLabel({manifest,journal,staged,publishReleaseLabel});
    return {...closed,label};
  });
}

try {
  const result=await main();
  console.log(JSON.stringify(result));
  if (mode==='activate' && (result.state!=='weekly_activation_closed' || result.label?.status!=='published')) process.exitCode=1;
} catch (error) {
  const code=/^(?:NOM_B_WEEKLY_|JOURNAL_|RAPID_|TRADE_FX_|ARTIFACT_|PRIOR_NATIVE_)[A-Z0-9_]+$/u.test(error?.code || '')
    ? error.code : 'NOM_B_WEEKLY_PROTECTED_EXECUTION_REFUSED';
  console.error(code);
  process.exitCode=1;
}
