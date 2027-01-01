import { digest, isDigest, requireCondition as check } from './outlook-devee-wire.mjs';
import { createOutlookDeveePilotJwtRollback, createOutlookPilotJwtRollback } from './outlook-nom-b-pilot-jwt-transport.mjs';

const sourceKinds = ['email_body', 'pdf_attachment'];
const exact = (value, fields) => value && typeof value === 'object' && !Array.isArray(value)
  && Object.keys(value).length === fields.length && fields.every(field => Object.hasOwn(value, field));

export const isRollbackAction = value => ['rollback', 'rollback-receipt', 'rollback-close', 'rollback-close-receipt'].includes(value);

export function createNomBHostedRollback({ env, store, liveDeployment, createTransport,
  now = Date.now }) {
  const planHash = env.FCOS_NOM_B_ROLLBACK_REVIEW_DIGEST;
  const environment = env.FCOS_NOM_B_ROLLBACK_ENVIRONMENT;
  check(environment === undefined || environment === 'devee', 'NOM_B_HOST_ROLLBACK_CONFIG_REFUSED');
  const actor = environment === 'devee' ? env.FCOS_NOM_B_DEVEE_SALESFORCE_USER_ID : env.FCOS_NOM_B_SALESFORCE_USER_ID;
  const username = environment === 'devee' ? env.FCOS_NOM_B_DEVEE_SALESFORCE_USERNAME : env.FCOS_NOM_B_SALESFORCE_USERNAME;
  const create = createTransport ?? (environment === 'devee'
    ? createOutlookDeveePilotJwtRollback : createOutlookPilotJwtRollback);
  check(isDigest(planHash) && typeof store?.claim === 'function' && typeof store.complete === 'function'
    && typeof store.read === 'function' && typeof store.close === 'function' && typeof store.isClosed === 'function'
    && typeof store.readClose === 'function',
  'NOM_B_HOST_ROLLBACK_CONFIG_REFUSED');

  return async scope => {
    const { action, sourceKind, operationId } = scope;
    const closing = action === 'rollback-close' || action === 'rollback-close-receipt';
    const write = action === 'rollback';
    const fields = closing ? ['action', 'planHash']
      : ['action', 'planHash', 'sourceKind', 'operationId', ...(write ? ['scope', 'pdf', ...(environment === 'devee' ? ['delegated'] : [])] : [])];
    check(isRollbackAction(action) && exact(scope, fields) && scope.planHash === planHash
      && (closing || (sourceKinds.includes(sourceKind) && isDigest(operationId))), 'NOM_B_HOST_ROLLBACK_SCOPE_REFUSED');

    if (closing) return action === 'rollback-close' ? store.close(planHash) : store.readClose(planHash);
    if (!write) return store.read(planHash, sourceKind, operationId);
    const bytes = typeof scope.pdf === 'string' && scope.pdf.length <= 4608 ? Buffer.from(scope.pdf, 'base64') : null;
    const reviewedCase = Array.isArray(scope.scope?.cases) && scope.scope.cases.find(item => item?.source === sourceKind);
    check(bytes && bytes.toString('base64') === scope.pdf && scope.scope?.deployment === env.VERCEL_DEPLOYMENT_ID
      && scope.scope.installedReceipt === 8975974812 && Number.isSafeInteger(scope.scope.controllerReceipt)
      && scope.scope.controllerReceipt > 0 && reviewedCase && reviewedCase.pdfDigest === digest(bytes),
    'NOM_B_HOST_ROLLBACK_SCOPE_REFUSED');
    const assertExclusive = async () => {
      check(!await store.isClosed(planHash), 'NOM_B_HOST_ROLLBACK_SWITCHED_OFF');
    };
    await assertExclusive();
    if (environment === 'devee') check(exact(scope.delegated, ['assertion', 'clientId']), 'NOM_B_HOST_ROLLBACK_SCOPE_REFUSED');
    const invoke = create({ scope: scope.scope, expected: {
      scopeDigest: digest(scope.scope), org: scope.scope.org, actor,
      username, stagedHostname: env.VERCEL_URL, liveDeployment,
    }, env, assertExclusive, now, delegated: scope.delegated });
    // Delegated credentials authenticate the one request. The durable claim
    // binds its business inputs only and never stores the assertion or its hash.
    const claim = await store.claim(planHash, sourceKind, operationId,
      digest({ action, planHash, sourceKind, operationId, scope: scope.scope, pdf: scope.pdf }));
    // Keep an unresolved claim if the provider outcome or session revocation
    // cannot be attested. Closing the host then blocks cleanup and admission.
    const result = await invoke({ source: sourceKind, bytes, operationId });
    check(result?.rolledBack === true && result.noResidue === true && result.transition?.newVersion === 2
      && result.receipt?.receipt?.recordId === reviewedCase.nominationId && result.receipt.receipt.sha256 === reviewedCase.pdfDigest,
    'NOM_B_HOST_ROLLBACK_PROOF_REFUSED');
    const proof = { operationId, sourceKind, receiptObservedAt: new Date(now()).toISOString(), result,
      deployment: env.VERCEL_DEPLOYMENT_ID, reviewDigest: planHash, controllerReceipt: scope.scope.controllerReceipt,
      installedReceipt: scope.scope.installedReceipt, terminal: true, sessionRevoked: true, serverSavepointVerified: true };
    await store.complete(claim, proof);
    return proof;
  };
}
