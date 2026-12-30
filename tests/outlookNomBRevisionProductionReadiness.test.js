import assert from 'node:assert/strict';
import test from 'node:test';
import { digest } from '../scripts/lib/rapid-release/contract.mjs';
import { verifyNomBRevisionHostedReadiness, runNomBRevisionHostedReadiness } from '../scripts/lib/rapid-release/outlook-nom-b-revision-production-readiness.mjs';

function rehearsal(overrides = {}) {
  const scope = {
    kind:'fcos-outlook-nom-b-revision-production-readiness/v1',
    application:'bf1fe71e8fcecc0bb2f1df92500e31a39f9ac67f', sandboxReceipt:8954653606, stageReceipt:8950792671,
    identityExpiresAt:new Date(Date.now()+840_000).toISOString(),
    stagedDeployment:'dpl_2cxvDnViGJ6fTKjWh6p7aJiRmXKU', hostDeployment:'dpl_IsolatedReview',
    hostArtifactDigest:'a'.repeat(64), signerDigest:'b'.repeat(64), claimStore:'store_KrdwVHhN8QwfU8kP', org:'00D2x000000Ei4oEAC', actor:'005000000000001AAA',
  };
  const state = {
    application:scope.application, sandboxReceipt:scope.sandboxReceipt, stageReceipt:scope.stageReceipt,
    deployment:scope.hostDeployment, artifactDigest:scope.hostArtifactDigest, manifestHash:digest(scope),
    org:scope.org, actor:scope.actor, dedicatedActor:true, filingOff:true, previewsProtected:2, hostProtected:true,
    productionAlias:false, actorSessions:0, activeGrants:0,
  };
  const calls = [];
  const owner = { async readReadinessState() { calls.push('read-state'); return {...state}; } };
  const hosted = {
    async readPreflight(input) {
      assert.deepEqual(input,{manifestHash:digest(scope),stagedDeployment:scope.hostDeployment,org:scope.org,actor:scope.actor});
      calls.push('identity');
      Object.assign(state,overrides.after ?? {});
      if (overrides.failure) throw Error(overrides.failure);
      return {
        deployment:scope.hostDeployment,manifestHash:digest(scope),org:scope.org,actor:scope.actor,
        sourceKind:'readiness',filingOff:true,identityOnly:true,identityExpiresAt:scope.identityExpiresAt,oauthIdentityVerified:true,protectionVerified:true,
        sessionRevoked:true,actorSessionsAfter:0,businessWrites:0,...overrides.proof,
      };
    },
  };
  return {scope,state,calls,owner,hosted};
}

test('the exact retained sandbox and stage permit only one hosted identity probe', async () => {
  const input = rehearsal();
  const result = await verifyNomBRevisionHostedReadiness(input);
  assert.equal(result.hostedJwtVerified,true);
  assert.equal(result.businessWrites,0);
  assert.deepEqual(input.calls,['read-state','identity','read-state']);
});

test('drift, a live or unprotected host and active grants stop before authentication', async () => {
  for (const changed of [{actor:'005000000000002AAA'},{hostProtected:false},{activeGrants:2},
    {productionAlias:true},{previewsProtected:1},{sandboxReceipt:4}]) {
    const input = rehearsal();
    Object.assign(input.state,changed);
    await assert.rejects(verifyNomBRevisionHostedReadiness(input),/NOT_CLOSED/u);
    assert.deepEqual(input.calls,['read-state']);
  }
});

test('failed and mismatched probes still verify session closure', async () => {
  for (const [changes,error] of [[{failure:'HOST_PROVIDER_UNAVAILABLE'},/HOST_PROVIDER_UNAVAILABLE/u],
    [{proof:{deployment:'dpl_Foreign'}},/HOSTED_PROOF_CHANGED/u],
    [{after:{actorSessions:1}},/NOT_CLOSED/u]]) {
    const input = rehearsal(changes);
    await assert.rejects(verifyNomBRevisionHostedReadiness(input),error);
    assert.deepEqual(input.calls,['read-state','identity','read-state']);
  }
});

test('a native preflight error leaves the identity journal empty', async () => {
  const input = rehearsal();
  input.owner.assertExclusive = async () => {};
  input.owner.readReadinessState = async () => { throw Error('HOST_PROTECTION_READ_FAILED'); };
  input.journal = {
    async read() { return []; },
    async append() { assert.fail('The provider intent must not precede local state checks.'); },
  };
  await assert.rejects(runNomBRevisionHostedReadiness(input), /HOST_PROTECTION_READ_FAILED/u);
  assert.deepEqual(input.calls, []);
});

test('one uncertain readiness claim recovers only by reading its original hosted receipt', async () => {
  const input = rehearsal();
  const rows = [];
  input.owner.assertExclusive = async () => {};
  input.journal = {
    async read() { return rows; },
    async append(event,data) { rows.push({payload:{event,data}}); },
  };
  const read = input.hosted.readPreflight;
  let exchanges = 0, readbacks = 0;
  input.hosted.readPreflight = async () => { exchanges += 1; throw Error('UNKNOWN_HOST_ACKNOWLEDGEMENT'); };
  input.hosted.readOriginalPreflight = async expected => { readbacks += 1; return read(expected); };
  await assert.rejects(runNomBRevisionHostedReadiness(input),/UNKNOWN_HOST_ACKNOWLEDGEMENT/u);
  assert.equal(rows.length,1);
  const result = await runNomBRevisionHostedReadiness(input);
  assert.equal(result.hostedJwtVerified,true);
  assert.equal(exchanges,1);
  assert.equal(readbacks,1);
  assert.equal(rows.length,2);
  assert.deepEqual(await runNomBRevisionHostedReadiness(input),result);
  assert.equal(exchanges,1);
  assert.equal(readbacks,1);
  Object.assign(input.state,{activeGrants:2});
  await assert.rejects(runNomBRevisionHostedReadiness(input),/NOT_CLOSED/u);
});

async function nativeOwner(overrides = {}) {
  const { createNomBRevisionIdentityOwner } = await import('../scripts/lib/rapid-release/outlook-nom-b-revision-identity-owner.mjs');
  const { targets } = await import('../scripts/lib/rapid-release/contract.mjs');
  const { isolatedNomBJwtScope } = await import('../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs');
  const input = rehearsal();
  const target = targets();
  const envs = ['USERNAME','USER_ID','CLIENT_ID','PRIVATE_KEY'].map(key => ({
    key:'FCOS_NOM_B_SALESFORCE_'+key,type:'sensitive',target:['production'],
  }));
  envs.push({key:'BLOB_STORE_ID',type:'encrypted',target:['production']});
  const data = {
    project:{id:target.projectId,accountId:target.teamId,autoAssignCustomDomains:false,
      ssoProtection:{deploymentType:'all_except_custom_domains'},oidcTokenConfig:{enabled:true}},
    deployment:{id:input.scope.hostDeployment,projectId:target.projectId,ownerId:target.teamId,
      readyState:'READY',target:'production',aliasAssigned:false,url:'identity-only-test.vercel.app',meta:{
        fcosNomBProbeExpiresAt:input.scope.identityExpiresAt,
        fcosNomBProbeIdentityOnly:'true',fcosNomBProbeFiling:'off',fcosNomBProbeArtifact:input.scope.hostArtifactDigest,
        fcosNomBProbeStore:input.scope.claimStore,fcosNomBProbeSigner:input.scope.signerDigest,
        fcosNomBProbeQualification:isolatedNomBJwtScope.qualificationDigest,
        fcosNomBRevisionApplication:input.scope.application,fcosNomBRevisionSandbox:String(input.scope.sandboxReceipt),
        fcosNomBRevisionStage:String(input.scope.stageReceipt),
      }},
    catalog:{envs}, store:{id:input.scope.claimStore,type:'blob',status:'available',access:'private',
      ownerId:target.teamId,totalConnectedProjects:1,projectsMetadata:[{projectId:target.projectId,
        environments:['production'],environmentVariables:['BLOB_STORE_ID']}]},
    actor:{org:input.scope.org,actor:input.scope.actor,dedicatedActor:true,actorHasAccountAccess:false,pilotGrants:0,actorSessions:0},
    baseline:{liveDeployment:isolatedNomBJwtScope.liveDeployment,filingOff:true,originalPreviewsProtected:2},protectedHost:true,
  };
  Object.assign(data,overrides);
  let ownershipReads = 0;
  const owner = createNomBRevisionIdentityOwner({scope:input.scope,assertOwner:async () => {ownershipReads += 1;},
    readProject:async()=>data.project,readDeployment:async()=>data.deployment,readCatalog:async()=>data.catalog,
    readStore:async()=>data.store,readActor:async()=>data.actor,readBaseline:async()=>data.baseline,
    readProtection:async()=>data.protectedHost});
  return {input,data,owner,ownershipReads:()=>ownershipReads};
}

test('native identity owner binds existing private OIDC store and current revision without fixture access', async () => {
  const h = await nativeOwner();
  const state = await h.owner.readReadinessState(h.input.scope);
  assert.equal(state.manifestHash,digest(h.input.scope));
  assert.equal(state.activeGrants,0);
  assert.equal((await h.owner.readProtectedDeployment()).protectionVerified,true);
  await assert.rejects(h.owner.assertBoundFixtureTuple(),/IDENTITY_ONLY/u);
  assert.ok(h.ownershipReads()>=4);
});

test('native identity owner rejects a legacy host, altered revision, foreign store and Preview credentials', async () => {
  for (const change of [
    h=>{h.data.deployment.meta.fcosNomBProbeIdentityOnly='false';},
    h=>{h.data.deployment.meta.fcosNomBRevisionSandbox='8929494744';},
    h=>{h.data.store.id='store_Foreign';},
    h=>{h.data.store.projectsMetadata[0].environmentVariables=['BLOB_READ_WRITE_TOKEN'];},
    h=>{h.data.catalog.envs[0].target.push('preview');},
    h=>{h.data.protectedHost=false;},
  ]) {
    const h = await nativeOwner();
    change(h);
    await assert.rejects(h.owner.readReadinessState(h.input.scope),/NOM_B_REVISION_IDENTITY_/u);
  }
});

async function identityDeploymentInput(t) {
  const {mkdtempSync,mkdirSync,writeFileSync,rmSync} = await import('node:fs');
  const {tmpdir} = await import('node:os');
  const {join,dirname} = await import('node:path');
  const {createHash,generateKeyPairSync} = await import('node:crypto');
  const {targets} = await import('../scripts/lib/rapid-release/contract.mjs');
  const {isolatedNomBJwtScope} = await import('../scripts/lib/rapid-release/outlook-nom-b-isolated-jwt-scope.mjs');
  const hash = input=>createHash('sha256').update(input).digest('hex');
  const directory = mkdtempSync(join(tmpdir(),'fcos-identity-args-'));
  t.after(()=>rmSync(directory,{recursive:true,force:true}));
  const files = ['config.json',...['.vc-config.json','index.cjs','worker.cjs'].map(name=>'functions/api/outlook/nom-b-isolated-jwt.func/'+name)];
  for(const name of files){
    mkdirSync(dirname(join(directory,'.vercel/output',name)),{recursive:true});
    writeFileSync(join(directory,'.vercel/output',name),name);
  }
  const artifactFiles = files.map(name=>[name,hash(name)]);
  const artifactDigest = hash(JSON.stringify(artifactFiles)+'\n');
  const {publicKey} = generateKeyPairSync('ed25519');
  const identityExpiresAt = new Date(Date.now()+840_000).toISOString();
  const review = {application:'bf1fe71e8fcecc0bb2f1df92500e31a39f9ac67f',sandboxReceipt:8954653606,stageReceipt:8950792671,identityExpiresAt};
  const plan = {kind:'fcos-outlook-nom-b-isolated-host/v1',controller:'a'.repeat(40),
    project:targets().projectId,team:targets().teamId,filingOff:true,originalPreviewsProtected:2,...isolatedNomBJwtScope,
    artifactDigest,sourceDigest:hash('source'),signerDigest:hash(publicKey.export({type:'spki',format:'der'})),
    fixturePlanDigest:digest(review),nominationPrefix:'a0N'};
  writeFileSync(join(directory,'build-receipt.json'),JSON.stringify({purpose:'isolated-nom-b-jwt-readback',
    path:'/api/outlook/nom-b-isolated-jwt',productionAlias:false,sourceDigest:plan.sourceDigest,artifactDigest,artifactFiles}));
  return {directory,plan,identityExpiresAt,store:'store_KrdwVHhN8QwfU8kP',operationId:digest({action:'protected-host',planHash:digest(plan)}),
    signerPublicKey:publicKey.export({type:'spki',format:'pem'}),nominationPrefix:'a0N',review};
}

test('identity deployment arguments bind the reviewed receipts and existing store to one verified artifact', async t => {
  const {nomBRevisionIdentityDeploymentArgs} = await import('../scripts/lib/rapid-release/outlook-nom-b-revision-identity-owner.mjs');
  const input = await identityDeploymentInput(t);
  const args = nomBRevisionIdentityDeploymentArgs(input);
  assert.deepEqual(args.slice(0,6),['deploy','--prebuilt','--prod','--skip-domain','--yes','--no-wait']);
  assert.ok(args.includes('FCOS_ENABLE_NOMINATION_FILING=false'));
  assert.ok(args.includes('FCOS_NOM_B_PROBE_IDENTITY_ONLY=true'));
  assert.ok(args.includes('fcosNomBRevisionSandbox=8954653606'));
  assert.throws(()=>nomBRevisionIdentityDeploymentArgs({...input,store:'store_Foreign'}),/DEPLOY_SCOPE_CHANGED/u);
  assert.throws(()=>nomBRevisionIdentityDeploymentArgs({...input,review:{...input.review,sandboxReceipt:8929494744}}),/DEPLOY_SCOPE_CHANGED/u);
});

test('identity deployment and retirement recover lost acknowledgements from the original operation', async t => {
  const {createNomBRevisionIdentityLifecycle} = await import('../scripts/lib/rapid-release/outlook-nom-b-revision-identity-owner.mjs');
  const input = await identityDeploymentInput(t);
  const rows = [];
  const journal = {async read(){return rows;},async append(event,data){
    const existing=rows.find(row=>row.payload.event===event&&digest(row.payload.data)===digest(data));
    if(!existing)rows.push({payload:{event,data}});
  }};
  let host=null, uploads=0, retirements=0;
  const owner={async assertExclusive(){}};
  const native={
    async readDeployment(){return host;},
    async submitDeployment(args){
      assert.ok(args.includes('FCOS_NOM_B_PROBE_IDENTITY_ONLY=true'));
      uploads+=1;
      host={id:'dpl_TestIdentity',project:input.plan.project,team:input.plan.team,target:'production',productionAlias:false,
        operationId:input.operationId,planHash:digest(input.plan),identityOnly:true,identityExpiresAt:input.identityExpiresAt,filingOff:true,claimStore:input.store,
        artifactDigest:input.plan.artifactDigest,sourceDigest:input.plan.sourceDigest,signerDigest:input.plan.signerDigest,
        ...input.review,state:'BUILDING',hostname:'identity-readiness.vercel.app',protectionVerified:true};
      throw Error('upload acknowledgement lost');
    },
    async retireDeployment({id}){assert.equal(id,host.id);retirements+=1;host=null;throw Error('retirement acknowledgement lost');},
  };
  const lifecycle=createNomBRevisionIdentityLifecycle({...input,owner,journal,native,wait:async()=>{}});
  await assert.rejects(lifecycle.deployOrReconcile(),/ORIGINAL_PENDING/u);
  host.state='READY';
  const resolved=await lifecycle.deployOrReconcile();
  assert.equal(resolved.id,'dpl_TestIdentity');
  assert.equal(uploads,1);
  const retired=await lifecycle.retireOrReconcile();
  assert.equal(retired.removed,true);
  assert.equal(retired.claimStorePreserved,input.store);
  assert.deepEqual(await lifecycle.retireOrReconcile(),retired);
  assert.equal(retirements,1);
  await assert.rejects(lifecycle.deployOrReconcile(),/RETIRED/u);
});

test('native reader discovers the original operation and refuses alias retirement', async t => {
  const {createNomBRevisionIdentityNativeAdapter} = await import('../scripts/lib/rapid-release/outlook-nom-b-revision-identity-owner.mjs');
  const input = await identityDeploymentInput(t);
  const row = {id:'dpl_OriginalIdentity',projectId:input.plan.project,ownerId:input.plan.team,target:'production',
    aliasAssigned:true,readyState:'READY',url:'isolated-identity.vercel.app',meta:{
      fcosNomBProbeOperation:input.operationId,fcosNomBProbePlan:digest(input.plan),fcosNomBProbeIdentityOnly:'true',
      fcosNomBProbeExpiresAt:input.identityExpiresAt,
      fcosNomBProbeFiling:'off',fcosNomBProbeStore:input.store,fcosNomBProbeArtifact:input.plan.artifactDigest,
      fcosNomBProbeSource:input.plan.sourceDigest,fcosNomBProbeSigner:input.plan.signerDigest,
      fcosNomBRevisionApplication:input.review.application,fcosNomBRevisionSandbox:String(input.review.sandboxReceipt),
      fcosNomBRevisionStage:String(input.review.stageReceipt),
    }};
  let listing={deployments:[{uid:row.id}],pagination:{next:null}}, aliases=[], removed=0;
  const adapter=createNomBRevisionIdentityNativeAdapter({...input,
    get:async path=>path.startsWith('/v6/')?listing:path.startsWith('/v4/')
      ?{projectId:input.plan.project,alias:'fcos.fcuno.com',deploymentId:'dpl_9dKWa65yfGyvyqPZfAtGVUXQXhDm'}:path.startsWith('/v2/')?{aliases}:row,upload:async()=>assert.fail('unexpected upload'),
    remove:async value=>{assert.deepEqual(value,{id:row.id});removed+=1;},readProtection:async()=>true});
  const query={operationId:input.operationId,planHash:digest(input.plan),review:input.review};
  assert.equal((await adapter.readDeployment(query)).id,row.id);
  assert.equal((await adapter.readDeployment(query)).productionAlias,false);
  aliases=[{alias:'unexpected.example.test'}];
  const retirement={id:row.id,operationId:input.operationId,planHash:digest(input.plan)};
  await assert.rejects(adapter.retireDeployment(retirement),/RETIREMENT_CHANGED/u);
  aliases=[];
  await adapter.retireDeployment(retirement);
  assert.equal(removed,1);
  listing={deployments:[{uid:row.id}],pagination:{next:42}};
  await assert.rejects(adapter.readDeployment(query),/LIST_INCOMPLETE/u);
  assert.equal(removed,1);
});
