import test from 'node:test';
import assert from 'node:assert/strict';
import { vercelProvider, RAPID_VERCEL_CLI_VERSION } from '../scripts/lib/rapid-release/providers.mjs';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';

function fixture({ existing = false, protection = 'all_except_custom_domains', alias = 'dpl_live', filing = 'false' } = {}) {
  const pins = targets(), calls = [];
  const plan = { kind:'fcos-outlook-nom-b-protected-preview/v1', target:'preview',
    operationId:'nom-b-outlook-preview-2d5721678314-12345678-1234-1234-1234-123456789abc',
    candidate:{sha:'2d57216783149cb0368d624e2ef4db954bdd994d'},
    build:{id:'a'.repeat(64),artifactDigest:'b'.repeat(64)}, live:{id:'dpl_live',sha:'c'.repeat(40)},
    project:{id:pins.projectId,accountId:pins.teamId}, protection:'all_except_custom_domains',
    expiresAt:new Date(Date.now()+60000).toISOString(), environment:{TEST:'value',FCOS_ENABLE_NOMINATION_FILING:filing} };
  const hash = digest(plan);
  const args = ['deploy','--prebuilt','--environment','preview','--no-wait','--yes','--cwd','/tmp/preview',
    ...Object.entries({githubCommitSha:plan.candidate.sha,fcosNomBPreviewOperationId:plan.operationId,
      fcosNomBPreviewPlanHash:hash,fcosNomBPreviewBuildId:plan.build.id,fcosNomBPreviewArtifactDigest:plan.build.artifactDigest})
      .flatMap(([k,v])=>['--meta',`${k}=${v}`]), '--env','FCOS_ENABLE_NOMINATION_FILING=false','--env','TEST=value'];
  const execute = (_cmd, argv) => {
    calls.push(argv);
    if (argv[0] === '--version') return RAPID_VERCEL_CLI_VERSION;
    if (argv[0] === 'whoami') return pins.vercelAccount;
    if (argv[0] === 'deploy') return 'submitted';
    const path = argv[1];
    if (path.startsWith('/v9/projects/')) return JSON.stringify({id:pins.projectId,accountId:pins.teamId,autoAssignCustomDomains:false,ssoProtection:{deploymentType:protection}});
    if (path.startsWith('/v4/aliases/')) return JSON.stringify({projectId:pins.projectId,alias:new URL(pins.origin).hostname,deploymentId:alias});
    if (path.startsWith('/v13/deployments/dpl_live')) return JSON.stringify({id:'dpl_live',projectId:pins.projectId,ownerId:pins.teamId,target:'production',meta:{githubCommitSha:plan.live.sha}});
    if (path.startsWith('/v6/deployments?')) return JSON.stringify({deployments:existing ? [{uid:'dpl_found',meta:{fcosNomBPreviewOperationId:plan.operationId}}] : [],pagination:{next:null}});
    if (path.startsWith('/v13/deployments/dpl_found')) return JSON.stringify({id:'dpl_found',projectId:pins.projectId,ownerId:pins.teamId,target:null,meta:{fcosNomBPreviewOperationId:plan.operationId}});
    throw Error('unexpected mock route');
  };
  const adapter = vercelProvider({env:{VERCEL_TOKEN:'fixture'},execute}).outlookNomBPreview({plan,reviewedPlanHash:hash,outputDirectory:'/tmp/preview'});
  return {plan,args,calls,adapter};
}

test('native Preview adapter checks absence and submits exactly once', async () => {
  const f=fixture(); assert.equal(await f.adapter.verifyAbsent(f.plan.operationId),true);
  await f.adapter.submit(f.args);
  assert.equal(f.calls.filter(x=>x[0]==='deploy').length,1);
  await assert.rejects(f.adapter.submit(f.args),/REFUSED/);
});
test('native Preview adapter refuses changed arguments, existing operation or changed protection', async () => {
  for (const [options, alter] of [[{},true],[{existing:true},false],[{protection:'none'},false],[{alias:'dpl_other'},false]]) {
    const f=fixture(options); await assert.rejects(f.adapter.submit(alter ? [...f.args,'--prod'] : f.args));
    assert.equal(f.calls.filter(x=>x[0]==='deploy').length,0);
  }
});

test('native Preview adapter refuses to enable filing', () => {
  assert.throws(() => fixture({ filing: 'true' }), /REFUSED/);
});

test('native Preview adapter refuses the production-only skip-domain flag before invoking Vercel', async () => {
  const f = fixture();
  await assert.rejects(f.adapter.submit([...f.args, '--skip-domain']), /PRECHECK_REFUSED/);
  assert.equal(f.calls.filter(args => args[0] === 'deploy').length, 0);
});
