import { isDeepStrictEqual } from 'node:util';
import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

const fixture = {
  name: 'FCOS-DEVEE-synthetic-NOM-B.pdf', mime: 'application/pdf', size: 618,
  sha256: '93739d082cacc9e4e82354188ea4dc0f276555e5da9d364297a8825b46f3fc2f',
};
const uuid = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/i;
const denied = () => { throw new Error('DEVEE pilot evidence mismatch.'); };

// Server-owned enrollment and plan must precede the request. Use the signed
// Entra verifier and SyntheticPilotGuard, never Office profile fields or a
// client-supplied approval. This local adapter has no persistence or commit path.
export function createPilotPreparation({ enrollment, plan, verifyMailbox, guardOptions, createGuard, now = Date.now }) {
  const { tenantId, objectId, snapshot, expiresAt, username, userId, mailbox } = structuredClone(enrollment);
  const scope = structuredClone(plan);
  const environment = fcosSalesforceEnvironment('devee');
  if (mailbox !== 'fcos-outlook-pilot@cosulich.com.hk'
    || typeof userId !== 'string' || !/^005[A-Za-z0-9]{15}$/.test(userId) || userId !== scope.salesforceUserId
    || typeof username !== 'string' || !username.endsWith('.devee') || scope.username !== username
    || ![tenantId, objectId, snapshot].every(value => typeof value === 'string')
    || !uuid.test(tenantId) || !uuid.test(objectId) || !/^[a-f0-9]{64}$/.test(snapshot)
    || !Number.isSafeInteger(expiresAt) || expiresAt <= now() || expiresAt > now() + 900000
    || scope.orgId !== environment.orgId || scope.instanceUrl !== environment.instanceUrl
    || scope.environment !== 'devee' || scope.origin !== 'https://localhost:9443'
    || !environment.isSandbox || !scope.username || scope.username === environment.username
    || scope.slot !== 'NOM B' || scope.file.sourceId !== 'FCOS-OUTLOOK-PILOT-' + snapshot
    || Object.entries(fixture).some(([key, value]) => scope.file[key] !== value)) denied();

  const { origin, environment: target, orgId, instanceUrl, fcosUserId, email, recordId, slot, expectedSnapshot } = scope;
  if (![fcosUserId,email,recordId,expectedSnapshot].every(v => typeof v === 'string' && v.trim())
    || !/^[a-zA-Z0-9]{18}$/.test(recordId) || !/^[a-f0-9]{64}$/.test(expectedSnapshot)) denied();
  // Reconstruct the approved plan and stable request identity independently of
  // the guard result. Do not pass through extra fields from an adapter.
  const digest = values => createHash('sha256').update(JSON.stringify(values)).digest('hex');
  const expected = {
    planHash: digest([origin,target,orgId,instanceUrl,username,fcosUserId,email,userId,recordId,slot,
      expectedSnapshot,fixture.name,fixture.mime,fixture.size,fixture.sha256,scope.file.sourceId]),
    requestKey: digest([fcosUserId,orgId,recordId,slot,fixture.name,fixture.sha256]),
    destination: { environment:target, recordId, slot },
    salesforceUserId:userId, expectedSnapshot, file:{ ...fixture, sourceId:scope.file.sourceId },
    requiresDurableIntentBeforeCommit:true,
  };
  return async function prepare({ handle, token, file, origin }) {
    if (origin !== scope.origin || expiresAt <= now() || file.sourceId !== snapshot
      || file.name !== fixture.name || file.mime !== fixture.mime || file.sha256 !== fixture.sha256
      || !(file.bytes instanceof Uint8Array) || file.bytes.length !== fixture.size) denied();
    const bytes = Buffer.from(file.bytes);
    if (createHash('sha256').update(bytes).digest('hex') !== fixture.sha256) denied();
    const actor = await verifyMailbox(token);
    function checkLifetime() {
      if (actor?.tenantId !== tenantId || actor.objectId !== objectId
        || !Number.isSafeInteger(actor.expiresAt) || Math.min(actor.expiresAt, expiresAt) <= now()) denied();
    }
    checkLifetime();
    const guard = createGuard({
      ...guardOptions, plan: structuredClone(scope), now,
      canonicalEnvironment: { ...environment, username },
      principal: async () => {
        const principal = await guardOptions.principal();
        if (principal?.isAdmin !== false || principal.active !== true) denied();
        return principal;
      },
    });
    const intent = await guard.prepare(handle, origin, bytes);
    checkLifetime();
    if (!isDeepStrictEqual(intent, expected)) denied();
    return structuredClone(expected);
  };
}
