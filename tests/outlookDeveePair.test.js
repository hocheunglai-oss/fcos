import test from 'node:test';
import assert from 'node:assert/strict';
import { generateKeyPairSync } from 'node:crypto';
import { assertClosedPairAttempt, assertPairParent, pair, pairHash, verifyPairHistory } from '../scripts/lib/rapid-release/outlook-devee-pair.mjs';
import { checkProviders } from '../scripts/lib/rapid-release/devee-pair/lease.mjs';
import { asHostedOwnerProof, sendOperatorCommand, signOperatorCommand } from '../scripts/lib/rapid-release/devee-pair/operator.mjs';
import { caseFlags, hashText, hostedLeaseDigest, kinds, pinnedFiles, proofFlags } from '../scripts/lib/rapid-release/devee-pair/protocol.mjs';
import { rollbackScopeHash, pr542DeveeRehearsalScopeHash, advanceProtectedDeveeRollback } from '../scripts/lib/rapid-release/outlook-devee-rollback-owner.mjs';
import { targets } from '../scripts/lib/rapid-release/contract.mjs';
const deploymentId = 'dpl_DevOnly', operationId = 'capture-1';
const ids = ['a00000000000001AAA','a00000000000002AAA','a00000000000003AAA'];
const controllerSha = 'a'.repeat(40), clientId = 'testonly'.repeat(4);
const scope = { pilotUserId: '00000000-0000-4000-8000-000000000001', controllerSha, clientIdSha256: hashText(clientId),
  filingSourceSha256: pair.workerSha256, expiresAt: 1800000000000, unrelatedNominationId: ids[2],
  nominations: pair.cases.map((sha256,i)=>({nominationId:ids[i],sha256})) };
const wire = {deploymentId,operationId,scope};
const leaseDigest = hostedLeaseDigest(wire);
const flags = names => Object.fromEntries(names.map(k => [k,true]));
const proof = {...flags(proofFlags),cases:kinds.map(kind=>({kind,...flags(caseFlags),
  sha256:pinnedFiles[kind].sha256,bytes:pinnedFiles[kind].size}))};

test('hosted rehearsal is isolated from older grants, unverified workers and other releases',async()=>{
  for(const prior of [rollbackScopeHash,pr542DeveeRehearsalScopeHash])assert.notEqual(pairHash,prior);
  for (const digest of [pairHash,pair.workerSha256,pair.metadata.validationDigest,pair.metadata.installSha256,
    pair.metadata.removeSha256,...Object.values(pair.metadata.classHashes)]) assert.match(digest,/^[a-f0-9]{64}$/);
  const previous = {plan:{candidateSha:pair.live.sha,previousProductionId:pair.live.deploymentId}};
  assertPairParent(pair.predecessor,previous);
  for(const k of Object.keys(pair.predecessor))assert.throws(()=>assertPairParent({...pair.predecessor,[k]:null},previous));
  await assert.rejects(verifyPairHistory({read:async()=>null}),/EVIDENCE_CHANGED/);
  const owner = {pr578:true,scopeHash:pairHash,assertFilingOff:async()=>{}};
  await assert.rejects(advanceProtectedDeveeRollback({mode:'rehearse',owner}),/PROTECTED_HOST_REQUIRED/);
  await assert.rejects(advanceProtectedDeveeRollback({mode:'rehearse',owner:{...owner,scopeHash:rollbackScopeHash},hosted:()=>{}}),/SCOPE_MISMATCH/);
});

test('signature covers deployment, operation, the two exact PDFs, grants, deadline and designated actor',async()=>{
  const {privateKey} = generateKeyPairSync('ed25519');
  const input = {...wire,privateKey,action:'execute',leaseDigest,clientId,assertion:'aaa.bbb.ccc'};
  assert.ok(signOperatorCommand(input).signature);
  for(const patch of [{operationId:'other'},{deploymentId:'dpl_else'},{clientId:'othertest'.repeat(4)},
    {scope:{...scope,expiresAt:scope.expiresAt+1}},{scope:{...scope,nominations:scope.nominations.toReversed()}},
    {scope:{...scope,unrelatedNominationId:ids[0]}}]) assert.throws(()=>signOperatorCommand({...input,...patch}));
  await assert.rejects(sendOperatorCommand({...input,fetchImpl:async(url,options)=>{
    assert.equal(new URL(url).origin,pair.origin);assert.equal(options.redirect,'error');throw new Error(input.assertion);
  }}),{message:'RELAY_OPERATOR_RESPONSE_UNAVAILABLE'});
});

test('the journal accepts a complete paired proof only after revocation and rollback',()=>{
  const result = {state:'succeeded',proof,leaseDigest};
  const accept = execution=>asHostedOwnerProof(execution,{...wire,orgId:'00D1m0000008kioEAA',actorId:pair.actorId});
  assert.deepEqual(accept(result).cases.map(x=>x.nominationId),ids.slice(0,2));
  for(const flag of proofFlags)assert.throws(()=>accept({...result,proof:{...proof,[flag]:false}}));
  for(const flag of caseFlags)assert.throws(()=>accept({...result,proof:{...proof,cases:[proof.cases[0],{...proof.cases[1],[flag]:false}]}}));
  for(const state of ['claimed','failed','ready','retired'])assert.throws(()=>accept({...result,state}));
  assert.throws(()=>accept({...result,leaseDigest:'0'.repeat(64)}));
});

test('both provider checks bind the dedicated alias and owner to the exact compiled worker', async()=>{
  const lease={candidateAlias:deploymentId,ownerCommit:'f'.repeat(40),operation:'original',expiresAt:'test'};
  const descriptor={operatorPublicKey:'public',operationId};
  const meta={fcosHostedPairId:operationId,fcosHostedOperator:hashText('public'),fcosHostedController:controllerSha,
    fcosOutlookStartupOperationId:lease.operation,fcosOutlookStartupExpiresAt:lease.expiresAt,
    fcosOutlookStartupArtifactSha256:pair.workerSha256,githubCommitSha:pair.applicationSha};
  const ref='refs/heads/codex/lease/fcos-outlook-isolated-review';
  const body={operation:lease.operation,pilotProject:pair.projectId,kind:'fcos-isolated-outlook-owner/v1'};
  const github={read:async path=>path.includes('/matching-refs/')?[{ref,object:{sha:lease.ownerCommit}}]
    :path.includes('/contents/')?{encoding:'base64',content:Buffer.from(JSON.stringify(body)).toString('base64')}
    :{head:{sha:pair.applicationSha,repo:{id:1278654816}}}};
  const check = (patch={},alias=deploymentId)=>checkProviders({github,controllerSha,descriptor,lease,
    getVercel:async path=>path.includes('/projects/')?{id:pair.projectId,accountId:targets().teamId,oidcTokenConfig:{enabled:true}}
      :path.includes('/aliases/')?{projectId:pair.projectId,deploymentId:alias,alias:new URL(pair.origin).hostname}
      :{projectId:pair.projectId,id:deploymentId,readyState:'READY',meta:{...meta,...patch}}});
  await check();
  for (const k of Object.keys(meta))await assert.rejects(check({[k]:'changed'}),/HOST_DRIFT/);
  await assert.rejects(check({},'dpl_changed'),/HOST_DRIFT/);
});

test('DEVEE route correction requires the exact previous exchange, revocation and cleanup before a fresh claim', () => {
  assert.notEqual(pairHash, pair.priorAttempt.manifestHash);
  const chain = Array.from({ length: 26 }, () => ({ payload: { data: {} } }));
  const effect = (id, name, data = {}) => ({ id, payload: {
    event: 'outlook_devee_rollback_rehearsal.result', data: { operationId: 'op:' + name, ...data },
  } });
  const clean = { exactFixtureIdsRemoved: true, noOpenSession: true, noResidualFiles: true, noResidualGrants: true,
    noResidualLicenses: true, noResidualScopes: true, pilotInactive: true };
  chain[14] = effect(8892696392, 'enroll', { result: { status: 'complete', noAccountAccess: true } });
  chain[16] = effect(8892728634, 'jwt', { result: { passed: false } });
  chain[19] = effect(8892750857, 'access-off');
  chain[21] = effect(8892780857, 'data-off');
  chain[22] = effect(8892789809, 'fixtures-cleanup', { result: clean });
  chain[25] = effect(pair.priorAttempt.removalReceipt, 'remove', { outcome: 'verified', jobId: '0AfHF000007Srq90AC' });
  chain[25].payload.recordHash = pair.priorAttempt.terminalHash;
  chain[25].payload.event = 'outlook_devee_rollback_metadata.result';
  assertClosedPairAttempt(chain);
  const refused = rows => assert.throws(() => assertClosedPairAttempt(rows), /PREVIOUS_ATTEMPT_UNRESOLVED/);
  refused(chain.slice(0, -1));
  refused([...chain, chain[0]]);
  for (const n of [14,16,19,21,22,25]) {
    for (const field of ['id', 'event', 'operationId']) {
      const next = structuredClone(chain);
      const where = field === 'id' ? next[n] : field === 'event' ? next[n].payload : next[n].payload.data;
      where[field] = 'wrong';
      refused(next);
    }
  }
  for (const flag of Object.keys(clean)) {
    clean[flag] = false;
    refused(chain);
    clean[flag] = true;
  }
  for (const mutate of [
    rows => { rows[14].payload.data.result.noAccountAccess = false; },
    rows => { rows[16].payload.data.result.passed = true; },
    rows => { rows[25].payload.data.jobId = 'wrong'; },
    rows => { rows[25].payload.recordHash = 'wrong'; },
  ]) {
    const next = structuredClone(chain);
    mutate(next);
    refused(next);
  }
});

test('an identity refusal with verified revocation is not a filing or rollback receipt', () => {
  const options = { ...wire, orgId: '00D1m0000008kioEAA', actorId: pair.actorId };
  for (const stage of ['organization', 'identity-path', 'identity-body', 'identity-params',
    'identity-method', 'identity-unclassified']) {
    const execution = { state: 'failed', leaseDigest, error: {
      code: 'DEVEE_ROLLBACK_UNVERIFIED', diagnostic: { stage, httpStatus: 400, revocation: 'verified' },
    } };
    assert.throws(() => asHostedOwnerProof(execution, options));
    assert.throws(() => asHostedOwnerProof({ ...execution, proof }, options));
  }
});
