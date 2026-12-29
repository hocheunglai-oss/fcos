import { createPrivateKey, createPublicKey } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';
import { createJwtBearerAssertion } from '../../../api/_salesforce.js';
import { digest, isDigest, requireCondition as check } from './contract.mjs';
import { readNomBRevisionActiveHost } from './outlook-nom-b-revision-host-proof.mjs';
import { nomBRevisionDeveePlanHash } from './outlook-nom-b-revision-devee-metadata.mjs';

const refuse = 'NOM_B_REVISION_HOST_OPERATION_UNVERIFIED';
const org = fcosSalesforceEnvironment('devee');
const pilotUsername = 'fcos-nom-b-filing@cosulich.com.hk.devee';
const actorId = '005HF000006agBlYAI';

export function connectNomBRevisionHost({ owner, github, getVercel, lease, pilotUserId, pins, protocol, operator,
  operatorKey, signer, readSupervisedRetirement, now = Date.now }) {
  check(digest(pilotUserId ?? '') === '71a0352ac433830998d545ebafa276b22aa3c8f19619cdc790ddc78520bf4016'
    && digest(signer?.clientId ?? '') === '740dffb16c9166021279f02cb49a4dd803abef2dfdfdad0af6ed49f20efa00df', refuse);
  const privateKey = createPrivateKey(operatorKey);
  check(privateKey.asymmetricKeyType === 'ed25519'
    && typeof protocol?.hostedLeaseDigest === 'function' && typeof protocol?.validHostedProof === 'function'
    && typeof operator?.sendOperatorCommand === 'function' && typeof readSupervisedRetirement === 'function', refuse);
  const operatorPublicKey = createPublicKey(privateKey).export({type:'spki',format:'der'}).toString('base64');
  const active = () => readNomBRevisionActiveHost({github,getVercel,lease,controllerSha:owner.controllerSha,operatorPublicKey,now:now()});
  const command = (action, fields = {}) => operator.sendOperatorCommand({ action,
    deploymentId:lease.deploymentId,operationId:lease.operationId,privateKey,...fields });
  const expected = witness => witness?.operation === lease.operation && witness.deploymentId === lease.deploymentId
    && witness.ownerCommit === lease.ownerCommit && isDigest(witness.supervisedIntentDigest);
  const closeoutDigest = digest({planHash:nomBRevisionDeveePlanHash,operationId:lease.operationId,
    deploymentId:lease.deploymentId,ownerCommit:lease.ownerCommit,supervisedIntentDigest:lease.supervisedIntentDigest});

  return {
    readActive:active,
    async readCaptures(binding) {
      const live = await active();
      check(binding?.deploymentId === live.deploymentId && binding.operationId === live.operationId, refuse);
      return command('read');
    },
    async prepareExecution({ active:observed,enrollment,expiresAt }) {
      const current = await active();
      check(observed.deploymentId === current.deploymentId && observed.operationId === current.operationId
        && enrollment.orgId === org.orgId && enrollment.actorId === actorId && enrollment.noAccountAccess === true
        && expiresAt > now() && expiresAt <= current.expiresAt, refuse);
      const scope = {
        controllerSha:owner.controllerSha,pilotUserId,clientIdSha256:digest(signer.clientId),
        filingSourceSha256:current.artifactDigest,expiresAt,unrelatedNominationId:enrollment.unrelatedNominationId,
        nominations:enrollment.nominationIds.map((nominationId,index) => ({
          nominationId,sha256:pins[index === 0 ? 'body' : 'attachment'].sha256,
        })),
      };
      return {scope,leaseDigest:protocol.hostedLeaseDigest({deploymentId:current.deploymentId,operationId:current.operationId,scope})};
    },
    async submitExecution({ authorization,binding }) {
      const current = await active();
      check(current.deploymentId === binding.hostDeployment && current.operationId === binding.hostOperation
        && authorization.leaseDigest === binding.leaseDigest && authorization.scope.expiresAt === binding.expiresAt
        && binding.expiresAt - now() >= 75_000, refuse);
      const assertion = createJwtBearerAssertion({ ...signer,username:pilotUsername,loginUrl:org.instanceUrl });
      return command('execute',{scope:authorization.scope,leaseDigest:binding.leaseDigest,clientId:signer.clientId,assertion});
    },
    async readStatus(binding) {
      check(binding.hostDeployment === lease.deploymentId && binding.hostOperation === lease.operationId, refuse);
      return command('status');
    },
    validHostedProof:protocol.validHostedProof,
    async readCloseout({planHash}) {
      check(planHash === nomBRevisionDeveePlanHash && isDigest(lease.supervisedIntentDigest), refuse);
      const witness = await readSupervisedRetirement(lease);
      if (witness && expected(witness) && witness.supervisedIntentDigest === lease.supervisedIntentDigest
        && witness.isolatedVercelAliasRestored === true && witness.microsoftPilotRestored === true
        && witness.privateUploadsAbsent === true && witness.operatorRetired === true) {
        return {closeoutDigest,pilotHostRetired:true,cleanupEligible:true,originalNotAccepted:witness.originalNotAccepted === true};
      }
      return {closeoutDigest,pilotHostRetired:false,cleanupEligible:true};
    },
    async retireAndVerify({planHash,cleanupIntent}) {
      check(planHash === nomBRevisionDeveePlanHash && cleanupIntent.closeoutDigest === closeoutDigest, refuse);
      const status = await command('status');
      check(status.execution?.state !== 'claimed', refuse);
      if (!status.closed) check((await command('close')).closed === true, refuse);
      const result = await command('delete');
      check(result.verifiedAbsent === true && result.closed === true, refuse);
      // The independently supervised Entra and alias restoration is verified
      // by the readback before native access or data cleanup can continue.
    },
  };
}
