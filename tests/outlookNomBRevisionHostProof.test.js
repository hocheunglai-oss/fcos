import { generateKeyPairSync, verify } from 'node:crypto';
import { nomBRevisionRetry } from '../scripts/lib/rapid-release/outlook-nom-b-revision-retry.mjs';
import assert from 'node:assert/strict';
import test from 'node:test';
import { digest, targets } from '../scripts/lib/rapid-release/contract.mjs';
import { nomBRevisionDeveeAdmission } from '../scripts/lib/rapid-release/outlook-nom-b-revision-devee-admission.mjs';
import { commandBytes } from '../scripts/lib/rapid-release/devee-pair/protocol.mjs';
import { createNomBForwardCaptureReader } from '../scripts/lib/rapid-release/outlook-nom-b-forward-capture.mjs';
import { readNomBRevisionActiveHost } from '../scripts/lib/rapid-release/outlook-nom-b-revision-host-proof.mjs';

test('native Outlook host proof is tied to exact protected alias, worker files and PR head', async () => {
  const now = Date.parse('2026-12-29T18:05:00Z');
  const projectId = 'prj_dviygOrSrbDYtWgIJdkSUYr18ekr';
  const host = 'fcos-outlook-startup-pilot.vercel.app';
  const controllerSha = 'a'.repeat(40);
  const operatorPublicKey = 'example public key';
  const applicationSha = nomBRevisionDeveeAdmission.applicationSha;
  const lease = {
    ownerCommit: 'b'.repeat(40), deploymentId: 'dpl_FakePreview599', operation:'fcos-nom-b-devee-pair-revision-test',
    operationId:'nom-b-revision-599-test', expiresAt:new Date(now+600_000).toISOString(),
  };
  const proof = {operation:lease.operation,pilotProject:projectId,kind:'fcos-isolated-outlook-owner/v1'};
  const ref = 'refs/heads/codex/lease/fcos-outlook-isolated-review';
  const pr = {state:'open',draft:false,head:{repo:{id:1278654816},sha:applicationSha}};
  const project = {id:projectId,accountId:targets().teamId,link:null,ssoProtection:{deploymentType:'all_except_custom_domains'},
    oidcTokenConfig:{enabled:true}};
  const alias = {projectId,alias:host,deploymentId:lease.deploymentId};
  const deployment = {
    id:lease.deploymentId,projectId,ownerId:targets().teamId,readyState:'READY',createdAt:now-60_000,
    meta:{githubCommitSha:applicationSha,fcosOutlookStartupArtifactSha256:nomBRevisionRetry.correctedArtifact,
      fcosOutlookStartupOperationId:lease.operation,fcosHostedPairId:lease.operationId,fcosHostedController:controllerSha,
      fcosHostedOperator:digest(operatorPublicKey),fcosOutlookStartupExpiresAt:lease.expiresAt},
  };
  const github = {read:async path => {
    if (path.includes('matching-refs')) return [{ref,object:{sha:lease.ownerCommit}}];
    if (path.includes('/contents/')) return {encoding:'base64',content:Buffer.from(JSON.stringify(proof)).toString('base64')};
    assert(path.endsWith('/pulls/599'));
    return pr;
  }};
  const getVercel = async path => {
    if (path.startsWith('/v9/projects/')) return project;
    if (path.startsWith('/v4/aliases/')) return alias;
    assert.equal(path,'/v13/deployments/'+lease.deploymentId);
    return deployment;
  };
  const opts = {github,getVercel,lease,controllerSha,operatorPublicKey,now};
  assert.equal((await readNomBRevisionActiveHost(opts)).nativeScopeVerified,true);
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  deployment.meta.fcosHostedOperator = digest(publicKey.export({ type: 'spki', format: 'der' }).toString('base64'));
  const identity = { deployment: 'dpl_RollbackWorker', reviewDigest: digest('reviewed worker'), controllerReceipt: 91 };
  const actions = [];
  const captureReader = createNomBForwardCaptureReader({
    github, getVercel, lease, controllerSha, operatorKey: privateKey, now: () => now,
    assertExclusive: async observed => assert.deepEqual(observed, identity),
    fetchImpl: async (_url, request) => {
      const sent = JSON.parse(request.body);
      actions.push(sent.action);
      assert.equal(sent.deploymentId, lease.deploymentId);
      assert.equal(sent.operationId, lease.operationId);
      assert.equal(verify(null, commandBytes(sent), publicKey, Buffer.from(sent.signature, 'base64url')), true);
      assert.equal(sent.clientId, undefined);
      assert.equal(sent.assertion, undefined);
      return Response.json({ ok: true, closed: false, captures: [] });
    },
  });
  await assert.rejects(captureReader(identity), /SIGNED_CAPTURE_UNVERIFIED/u);
  assert.deepEqual(actions, ['read']);
  alias.deploymentId = 'dpl_2kaYf6Yet8KFuUwmZV73PY8Ec5oA';
  await assert.rejects(captureReader(identity), /ISOLATED_HOST_UNVERIFIED/u);
  assert.deepEqual(actions, ['read']);
  alias.deploymentId = lease.deploymentId;
  deployment.meta.fcosHostedOperator = digest(operatorPublicKey);
  await assert.rejects(readNomBRevisionActiveHost({...opts,operatorPublicKey:'another key'}), /HOST_UNVERIFIED/);
  const approvedArtifact = deployment.meta.fcosOutlookStartupArtifactSha256;
  deployment.meta.fcosOutlookStartupArtifactSha256 = '0d8b2ba6f0b8cfb612fcdbbbdfeb13f757bfbbc21274125a0dafbec83147ff9f';
  await assert.rejects(readNomBRevisionActiveHost(opts), /HOST_UNVERIFIED/);
  deployment.meta.fcosOutlookStartupArtifactSha256 = approvedArtifact;
  alias.deploymentId = 'dpl_2kaYf6Yet8KFuUwmZV73PY8Ec5oA';
  await assert.rejects(readNomBRevisionActiveHost(opts), /HOST_UNVERIFIED/);
});
