import { execFileSync } from 'node:child_process';
import { canonical, digest, requireCondition as check, targets } from '../contract.mjs';
import { RAPID_VERCEL_CLI_VERSION } from '../providers.mjs';
import { normalizedSigningEnvironment } from '../trading-fx-signing-setup-vercel.mjs';
import { verifyWeeklyConfigurationProgress, verifyWeeklyVariableValue, weeklyEnabledKey, weeklyRosterKey } from './configuration-evidence.mjs';
import { deriveWeeklyIntents } from './operation-journal.mjs';
import { environmentOperationComment, verifyAppliedWeeklyVariable } from './provider-operation-proof.mjs';

const keys = new Set([weeklyRosterKey,weeklyEnabledKey]);
const catalogLimit = 20;
const requestTimeoutMs = 30000;
const providerId = /^[A-Za-z0-9_-]{1,160}$/u;

// The protected workflow must own the exclusive transition and verify native
// approval. This adapter supports only the two reviewed create-once requests.
export function createWeeklyVercelSettings({plan,manifest,baseline,vercel,env=process.env,execute=execFileSync,fetchImpl=fetch,now=Date.now}) {
  const pins = targets();
  const projectPath = '/v10/projects/'+pins.projectId+'/env';
  check(typeof env.VERCEL_TOKEN === 'string' && env.VERCEL_TOKEN.length > 0
    && providerId.test(plan.vercelActorId || ''),'NOM_B_WEEKLY_VERCEL_AUTH_REQUIRED');
  const deadline = Date.parse(plan.settingsWriteDeadline);
  check(Number.isFinite(deadline) && new Date(deadline).toISOString() === plan.settingsWriteDeadline,
    'NOM_B_WEEKLY_SETTINGS_DEADLINE_INVALID');
  const intents = deriveWeeklyIntents(plan);
  const commandEnv = {PATH:env.PATH,HOME:env.HOME,CI:'1',VERCEL_TOKEN:env.VERCEL_TOKEN,
    VERCEL_PROJECT_ID:pins.projectId,VERCEL_ORG_ID:pins.teamId};
  const cli = args => execute('vercel',args,
    {env:commandEnv,encoding:'utf8',stdio:['ignore','pipe','pipe'],timeout:requestTimeoutMs,maxBuffer:4<<20}).trim();
  const get = (route,parameters={}) => {
    const query = new URLSearchParams({...parameters,teamId:pins.teamId});
    return JSON.parse(cli(['api',route+'?'+query,'--method','GET','--raw','--scope',pins.team,'--no-color']));
  };

  async function readTarget(promoted) {
    const project = await vercel.project();
    check(cli(['--version']).replace(/^Vercel CLI /u,'') === RAPID_VERCEL_CLI_VERSION,
      'NOM_B_WEEKLY_VERCEL_CLI_MISMATCH');
    const {user} = get('/v2/user');
    check(user?.id === plan.vercelActorId && user.username === pins.vercelAccount,'NOM_B_WEEKLY_VERCEL_ACTOR_MISMATCH');
    const live = await vercel.currentProduction();
    check(project?.id === pins.projectId && project.accountId === pins.teamId && project.autoAssignCustomDomains === false
      && live.id === (promoted?.deploymentId ?? plan.baselineDeployment)
      && live.sha === (promoted ? manifest.candidate.sha : manifest.previous.sha) && live.state === 'READY'
      && live.tradeFxReporterDigest === plan.reporterDigest,'NOM_B_WEEKLY_VERCEL_TARGET_CHANGED');
    if (promoted) check(promoted.planDigest === digest(plan) && promoted.manifestDigest === plan.manifestDigest
      && promoted.artifactDigest === plan.artifactDigest && live.artifactDigest === plan.artifactDigest
      && live.manifestHash === plan.manifestDigest && live.buildId === manifest.build.buildId,
    'NOM_B_WEEKLY_VERCEL_PROMOTED_TARGET_CHANGED');
    return {project,live};
  }

  function readCatalog(project) {
    const local = get(projectPath,{decrypt:'false'});
    const shared = get('/v1/env',{projectId:pins.projectId});
    check(local.pagination?.next == null && shared.pagination?.next == null,'NOM_B_WEEKLY_CATALOG_INCOMPLETE');
    return normalizedSigningEnvironment(project,local.envs,shared.data).environment;
  }

  function readValue(row) {
    check(providerId.test(row?.id || '') && keys.has(row.key) && row.type === 'encrypted'
      && canonical(row.target) === canonical(['production']) && !row.gitBranch && !row.customEnvironmentIds.length,
    'NOM_B_WEEKLY_ENVIRONMENT_SCOPE_CHANGED');
    const value = get('/v1/projects/'+pins.projectId+'/env/'+row.id);
    check(value.id === row.id && value.key === row.key && value.type === row.type && value.updatedAt === row.updatedAt
      && canonical(value.target) === canonical(row.target) && !value.gitBranch && !value.customEnvironmentIds?.length,
    'NOM_B_WEEKLY_ENVIRONMENT_VALUE_CHANGED');
    verifyWeeklyVariableValue(row.key,value.value,plan.rosterDigest);
    return value.value;
  }

  function readActivity(parameters) {
    const page = get('/v3/events',{projectIds:pins.projectId,types:'env-variable-add',withPayload:'true',
      limit:String(catalogLimit),...parameters});
    check(Array.isArray(page.events) && page.events.length<catalogLimit && page.pagination?.next == null,
      'NOM_B_WEEKLY_ACTIVITY_READ_INCOMPLETE');
    return page.events;
  }

  async function verifyActivityCapability() {
    const {project} = await readTarget();
    const catalog = readCatalog(project);
    const until=now();
    const since=until-30*86400000;
    const events=readActivity({since:new Date(since).toISOString(),until:new Date(until).toISOString()});
    const candidate=events.find(event=>event.type==='env-variable-add'
      && event.payload?.projectId===pins.projectId && providerId.test(event.id || '')
      && providerId.test(event.requestId || '') && providerId.test(event.principalId || '')
      && catalog.some(row=>row.id===event.payload.id && Number.isSafeInteger(row.createdAt)
        && row.updatedAt===row.createdAt && row.createdAt>=since && row.createdAt<=until));
    check(candidate,'NOM_B_WEEKLY_ACTIVITY_CAPABILITY_UNVERIFIED');
    const match=readActivity({entityId:candidate.payload.id,since:new Date(since).toISOString(),until:new Date(until).toISOString()});
    check(match.length===1 && canonical(match[0])===canonical(candidate),'NOM_B_WEEKLY_ACTIVITY_ENTITY_FILTER_CHANGED');
  }

  function assertIntent(intent,recordedAt) {
    check(intents.some(expected=>canonical(expected)===canonical(intent))
      && Number.isSafeInteger(recordedAt) && recordedAt>0 && recordedAt<=now() && recordedAt<deadline,
    'NOM_B_WEEKLY_VERCEL_INTENT_MISMATCH');
  }

  async function readConfigurationFor(promoted) {
    const {project,live} = await readTarget(promoted);
    const environment = readCatalog(project);
    const weeklyRows = environment.filter(row=>keys.has(row.key));
    check(new Set(weeklyRows.map(row=>row.key)).size === weeklyRows.length,'NOM_B_WEEKLY_DUPLICATE_ENVIRONMENT_KEY');
    const values = Object.fromEntries(weeklyRows.map(row=>[row.key,readValue(row)]));
    const {id,accountId,autoAssignCustomDomains,nodeVersion,framework,rootDirectory,buildCommand,installCommand,outputDirectory} = project;
    return { observed:{project:{id,accountId,autoAssignCustomDomains,nodeVersion,framework,rootDirectory,
      buildCommand,installCommand,outputDirectory},environment,catalogComplete:true,linkedSharedEnvironment:[],
      liveCommit:live.sha,liveDeployment:live.id}, values };
  }

  return {
    verifyActivityCapability,
    readConfiguration: () => readConfigurationFor(),
    readLiveConfiguration: promoted => readConfigurationFor(promoted),
    async createOnlySetting({intent,recordedAt,value}) {
      assertIntent(intent,recordedAt);
      verifyWeeklyVariableValue(intent.key,value,plan.rosterDigest);
      const preimage = await readConfigurationFor();
      const state = verifyWeeklyConfigurationProgress({baseline,...preimage,plan:{
        liveCommit:manifest.previous.sha,liveDeployment:plan.baselineDeployment,configurationDigest:plan.configurationDigest,
        approvedRosterDigest:plan.rosterDigest,
      }});
      const expected = intent.key === weeklyEnabledKey ? [weeklyRosterKey] : [];
      check(canonical(state.keyNames) === canonical(expected) && now()+requestTimeoutMs <= deadline,
        'NOM_B_WEEKLY_CREATE_ONLY_PRECONDITION_CHANGED');
      const response = await fetchImpl('https://api.vercel.com'+projectPath+'?'+new URLSearchParams({teamId:pins.teamId}),{
        method:'POST',redirect:'error',signal:AbortSignal.timeout(requestTimeoutMs),
        headers:{authorization:'Bearer '+env.VERCEL_TOKEN,'content-type':'application/json'},
        body:JSON.stringify({key:intent.key,value,type:'encrypted',target:['production'],comment:environmentOperationComment(intent)}),
      });
      await response.body?.cancel();
      check(response.status===201 && !response.redirected,'NOM_B_WEEKLY_WRITE_ACKNOWLEDGEMENT_UNCERTAIN');
    },
    async readOriginalOperation({intent,recordedAt}) {
      assertIntent(intent,recordedAt);
      const {project} = await readTarget();
      const rows = readCatalog(project).filter(row=>row.key===intent.key);
      if (rows.length===0) return null;
      check(rows.length===1 && rows[0].comment===environmentOperationComment(intent),'NOM_B_WEEKLY_ORIGINAL_ENVIRONMENT_ROW_CHANGED');
      const [row] = rows;
      const privateValue = readValue(row);
      const events=readActivity({since:new Date(recordedAt).toISOString(),until:plan.settingsWriteDeadline,entityId:row.id});
      const matchingActivity = events.filter(event=>event.payload?.id===row.id);
      if (matchingActivity.length===0) return null;
      return verifyAppliedWeeklyVariable({intent,row,matchingActivity,privateValue,plan,
        authority:{projectId:pins.projectId,teamId:pins.teamId,completeActivityRead:true,principalId:plan.vercelActorId,
          recordedIntentAt:recordedAt,intentExpiresAt:deadline}});
    },
  };
}
