import { digest, requireCondition as check } from './outlook-devee-wire.mjs';

export function createNomBProbeClaimStore({ get, put, storeId, oidcToken, deployment }) {
  check(typeof get === 'function' && typeof put === 'function' && /^store_[A-Za-z0-9]+$/u.test(storeId)
    && typeof oidcToken === 'string' && oidcToken.length <= 8192 && /^[\w-]+\.[\w-]+\.[\w-]+$/u.test(oidcToken)
    && /^dpl_[A-Za-z0-9]+$/u.test(deployment), 'NOM_B_HOST_PRIVATE_STORE_REQUIRED');
  const options = { access: 'private', storeId, oidcToken };
  const path = lease => {
    check(lease?.deployment === deployment && ['readiness', 'email_body', 'pdf_attachment'].includes(lease.sourceKind),
      'NOM_B_HOST_CLAIM_SCOPE_CHANGED');
    return 'nom-b-jwt/' + deployment + '/' + lease.sourceKind + '.json';
  };
  const etag = value => {
    check(typeof value === 'string' && value.length <= 256 && /^"[^"\s]+"$/u.test(value), 'NOM_B_HOST_CLAIM_ETAG_REQUIRED');
    return value;
  };
  const expectedProof = lease => ({
    ...lease, oauthIdentityVerified: true, sessionRevoked: true, businessWrites: 0,
    ...(lease.sourceKind === 'readiness' ? { supportsScopedReceiptReadback: true, hasDedicatedCredentials: true }
      : { onlyReceiptStatusRead: true, receiptCommitted: false }),
  });
  async function read(lease) {
    const pathname = path(lease);
    const item = await get(pathname, { ...options, useCache: false });
    if (!item) return null;
    check(item.statusCode === 200 && item.blob.pathname === pathname && item.blob.size <= 4096,
      'NOM_B_HOST_CLAIM_READ_REFUSED');
    const content = await new Response(item.stream).json();
    check(content.leaseDigest === digest(lease) && ['claimed', 'verified'].includes(content.state),
      'NOM_B_HOST_CLAIM_SCOPE_CHANGED');
    check(content.state !== 'verified' || digest(content.proof) === digest(expectedProof(lease)),
      'NOM_B_HOST_STORED_PROOF_CHANGED');
    return { etag: etag(item.blob.etag), content };
  }
  return {
    async claim(lease) {
      const pathname = path(lease);
      const record = { leaseDigest: digest(lease), state: 'claimed' };
      await put(pathname, JSON.stringify(record), {
        ...options, addRandomSuffix: false, allowOverwrite: false, contentType: 'application/json',
      });
      const saved = await read(lease);
      check(saved?.content.state === 'claimed', 'NOM_B_HOST_CLAIM_REQUIRES_READBACK');
      return saved.etag;
    },
    async complete(lease, claimEtag, proof) {
      check(digest(proof) === digest(expectedProof(lease)), 'NOM_B_HOST_STORED_PROOF_CHANGED');
      const pathname = path(lease);
      const prior = await read(lease);
      check(prior?.etag === claimEtag && prior.content.state === 'claimed', 'NOM_B_HOST_CLAIM_CHANGED');
      const record = { leaseDigest: digest(lease), state: 'verified', proof };
      await put(pathname, JSON.stringify(record), {
        ...options, addRandomSuffix: false, allowOverwrite: true, ifMatch: etag(claimEtag), contentType: 'application/json',
      });
      const saved = await read(lease);
      check(saved?.content.state === 'verified' && digest(saved.content.proof) === digest(proof),
        'NOM_B_HOST_RECEIPT_REQUIRES_READBACK');
    },
    async read(lease) {
      const saved = await read(lease);
      return saved?.content.state === 'verified' ? saved.content.proof : null;
    },
  };
}
