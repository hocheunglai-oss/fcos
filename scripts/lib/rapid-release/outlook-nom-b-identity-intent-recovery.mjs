import { digest, requireCondition as check } from './contract.mjs';

export const originalNomBIdentityIntent = Object.freeze({
  application: 'bf1fe71e8fcecc0bb2f1df92500e31a39f9ac67f',
  leaseExpiresAt: '2026-12-30T15:42:20.447Z',
  hostCreatedAt: '2026-12-30T15:30:08.114Z',
  host: 'dpl_3PXKdnfMeYdddbjBKfuyvsRoHsDg',
  stageReceipt: 8962463794,
  stageRun: 52780937258,
  stageHash: 'ecfec43efc5fe9fe22512f4e9049d46d6852bde788a0c3c87bfbada7517d8015',
  intentReceipt: 8962535771,
  intentHash: '1d2be66b0a32f9de01aef9ed57a677e034fe97d145c4f076efccc36ae7d60950',
  manifestHash: '7066d1b38ac2e4b72475855991ff7e1ab6486e0055c6094ee0df5eb2c865564c',
  operationId: '753161d095d6a9e2a70605a5d98ad787acae20973463f6e675245818351d0c98',
});

const p = originalNomBIdentityIntent;
const action = 'identity-readiness';

export function isOriginalNomBIdentityPendingChain(chain) {
  const row = chain?.[0];
  const { recordHash, ...entry } = row?.payload ?? {};
  return chain?.length === 1 && row.id === p.intentReceipt && row.sha === p.application
    && row.creator?.id === 265701760 && row.environment === 'fcos-release-journal-v1'
    && entry.sequence === 0 && entry.previousHash === null && entry.event === 'outlook_nom_b_isolated_host.intent'
    && entry.releaseId === 'outlook-nom-b-revision-jwt-' + p.manifestHash
    && entry.manifestHash === p.manifestHash && recordHash === p.intentHash && digest(entry) === recordHash
    && entry.data?.operationId === p.operationId && entry.data.action === action;
}

// Only the approved recovery owner can call this under the same shared
// staging lock as the original identity probe. No provider write is exposed.
export async function closeExpiredNomBIdentityIntent({ journal, assertOwner, readStage, readClosedHost, readPostAudit,
  now = Date.now }) {
  const expires = Date.parse(p.leaseExpiresAt);
  check(now() >= expires + 120_000, 'NOM_B_IDENTITY_CLOSURE_LEASE_OR_INGESTION_OPEN');
  await assertOwner();
  check(isOriginalNomBIdentityPendingChain(await journal.read()), 'NOM_B_IDENTITY_CLOSURE_ORIGINAL_CHANGED');
  const [stage,state,audit] = await Promise.all([readStage(),readClosedHost(),readPostAudit()]);
  const { recordHash, ...entry } = stage?.payload ?? {};
  check(stage?.id === p.stageReceipt && stage.sha === p.application && stage.creator?.id === 41898282
    && stage.environment === 'fcos-release-journal-v1' && recordHash === p.stageHash && digest(entry) === recordHash
    && entry.event === 'outlook_nom_b_isolated_host.result' && entry.data?.deploymentId === p.host
    && entry.data.action === 'revision-identity-host', 'NOM_B_IDENTITY_CLOSURE_STAGE_CHANGED');
  check(state?.deployment === p.host && state.stageRun === p.stageRun && state.stageRunSucceeded === true
    && state.identityExpiresAt === p.leaseExpiresAt && state.identityOnly === true && state.filingOff === true
    && state.previewsProtected === 2 && state.hostProtected === true && state.productionAlias === false
    && state.actorSessions === 0 && state.activeGrants === 0, 'NOM_B_IDENTITY_CLOSURE_HOST_CHANGED');
  check(audit?.deployment === p.host && audit.method === 'POST' && audit.complete === true
    && Date.parse(audit.from) <= Date.parse(p.hostCreatedAt)
    && Date.parse(audit.through) >= expires && Date.parse(audit.observedAt) >= expires + 120_000
    && Date.parse(audit.observedAt) <= now() && Array.isArray(audit.requests) && audit.requests.length === 0,
  'NOM_B_IDENTITY_CLOSURE_NATIVE_NO_EFFECT_UNPROVEN');
  await assertOwner();
  check(isOriginalNomBIdentityPendingChain(await journal.read()), 'NOM_B_IDENTITY_CLOSURE_ORIGINAL_CHANGED');
  const outcome = { operationId:p.operationId,manifestHash:p.manifestHash,action,terminalOutcome:'expired_without_exchange',
    originalIntent:p.intentReceipt,stageReceipt:p.stageReceipt,deployment:p.host,leaseExpiresAt:p.leaseExpiresAt,
    nativeEvidenceDigest:digest({stageHash:recordHash,state,audit}),hostedJwtVerified:false,businessWrites:0 };
  return journal.append('outlook_nom_b_isolated_host.result',outcome,{expectedPreviousHash:p.intentHash});
}
