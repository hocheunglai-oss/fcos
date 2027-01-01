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

// The private store allows a single immutable submission claim per source.
// Its close marker fences new provider calls even if a response was lost.
export function createNomBRollbackClaimStore({ get, put, storeId, oidcToken, deployment, now = Date.now }) {
  const options = { access: 'private', storeId, oidcToken };
  check(/^store_[A-Za-z0-9]+$/u.test(storeId) && /^[\w-]+\.[\w-]+\.[\w-]+$/u.test(oidcToken)
    && /^dpl_[A-Za-z0-9]+$/u.test(deployment), 'NOM_B_HOST_PRIVATE_STORE_REQUIRED');
  const sources = ['email_body', 'pdf_attachment'];
  const pathFor = source => 'nom-b-rollback/' + deployment + '/' + source + '.json';
  const read = async source => {
    const pathname = pathFor(source);
    const value = await get(pathname, { ...options, useCache: false });
    if (!value) return null;
    check(value.statusCode === 200 && value.blob.pathname === pathname && value.blob.size <= 32_768
      && /^"[^"\s]+"$/u.test(value.blob.etag), 'NOM_B_HOST_ROLLBACK_STORE_READ_REFUSED');
    return { record: await new Response(value.stream).json(), etag: value.blob.etag };
  };
  const write = (source, record, etag) => put(pathFor(source), JSON.stringify(record),
    { ...options, addRandomSuffix: false, allowOverwrite: Boolean(etag), contentType: 'application/json',
      ...(etag && { ifMatch: etag }) });
  const matches = (stored, planHash, operationId) => stored?.record.planHash === planHash
    && stored.record.operationId === operationId;
  const readClosed = async planHash => {
    const saved = await read('closed');
    check(!saved || (saved.record.planHash === planHash && saved.record.state === 'closed'),
      'NOM_B_HOST_ROLLBACK_STORE_SCOPE_CHANGED');
    return saved?.record ?? null;
  };
  const isClosed = async planHash => await readClosed(planHash) !== null;
  async function readClose(planHash) {
    const marker = await readClosed(planHash);
    if (!marker) return null;
    check(Number.isFinite(Date.parse(marker.closedAt)) && Date.parse(marker.closedAt) <= now(),
      'NOM_B_HOST_ROLLBACK_CLOSE_UNRESOLVED');
    const rows = await Promise.all(sources.map(read));
    if (rows.some(row => !row)) return null;
    check(rows.every(row => row.record.planHash === planHash
      && ['sealed', 'claimed', 'verified'].includes(row.record.state)), 'NOM_B_HOST_ROLLBACK_STORE_SCOPE_CHANGED');
    const pendingClaims = rows.filter(row => row.record.state === 'claimed').length;
    const unclaimedSources = sources.filter((_source, index) => rows[index].record.state === 'sealed');
    return { switchedOff: true, pendingClaims, unclaimedSources, closedAt: marker.closedAt, deployment, reviewDigest: planHash,
      newRequestsRejected: true, lateEnrollmentDenied: pendingClaims === 0 };
  }
  return {
    isClosed,
    readClose,
    async claim(planHash, source, operationId, requestDigest) {
      check(sources.includes(source) && !await isClosed(planHash), 'NOM_B_HOST_ROLLBACK_SWITCHED_OFF');
      const record = { planHash, operationId, requestDigest, state: 'claimed' };
      await write(source, record);
      const saved = await read(source);
      check(digest(saved?.record ?? null) === digest(record), 'NOM_B_HOST_ROLLBACK_CLAIM_UNRESOLVED');
      return { source, record, etag: saved.etag };
    },
    async complete({ source, record, etag }, proof) {
      const observed = await read(source);
      check(sources.includes(source) && observed?.etag === etag && digest(observed.record) === digest(record)
        && record.state === 'claimed' && proof.operationId === record.operationId && proof.sourceKind === source,
      'NOM_B_HOST_ROLLBACK_CLAIM_UNRESOLVED');
      await write(source, { ...record, state: 'verified', proof }, etag);
      const saved = await read(source);
      check(saved?.record.state === 'verified' && digest(saved.record.proof) === digest(proof),
        'NOM_B_HOST_ROLLBACK_RECEIPT_UNRESOLVED');
    },
    async read(planHash, source, operationId) {
      check(sources.includes(source), 'NOM_B_HOST_ROLLBACK_STORE_SCOPE_CHANGED');
      const saved = await read(source);
      check(!saved || matches(saved, planHash, operationId)
        || (saved.record.planHash === planHash && saved.record.state === 'sealed'),
      'NOM_B_HOST_ROLLBACK_STORE_SCOPE_CHANGED');
      return saved?.record.state === 'verified' ? saved.record.proof : null;
    },
    async close(planHash) {
      if (!await isClosed(planHash)) {
        try { await write('closed', { planHash, state: 'closed', closedAt: new Date(now()).toISOString() }); }
        catch { /* Concurrent or lost write must resolve to this same marker. */ }
      }
      check(await isClosed(planHash), 'NOM_B_HOST_ROLLBACK_CLOSE_UNRESOLVED');
      await Promise.all(sources.map(async source => {
        if (!await read(source)) {
          try { await write(source, { planHash, state: 'sealed' }); }
          catch { /* A claim may already have won this exact slot. */ }
        }
      }));
      const receipt = await readClose(planHash);
      check(receipt, 'NOM_B_HOST_ROLLBACK_CLOSE_UNRESOLVED');
      return receipt;
    },
  };
}
