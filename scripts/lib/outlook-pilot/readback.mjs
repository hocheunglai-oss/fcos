import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = value => hash(JSON.stringify(value));
const sha = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

// Salesforce returns the receipt at whole-second precision and ContentVersion
// at millisecond precision. Round-trip UTC to reject normalized invalid dates.
function matchesFilingTime(marker, receipt, version, { initialReceipt, observedAt }) {
  if (!Number.isSafeInteger(marker.reservedAt) || marker.reservedAt < 0
      || !Number.isSafeInteger(observedAt) || observedAt > Date.now()
      || typeof receipt.createdAt !== 'string' || typeof version.CreatedDate !== 'string'
      || version.PublishStatus !== 'P') return false;
  const utc = version.CreatedDate.replace(/\+0000$/, 'Z');
  const created = Date.parse(utc);
  const accepted = Date.parse(receipt.createdAt);
  if (!Number.isFinite(created) || !Number.isFinite(accepted)
      || new Date(created).toISOString() !== utc
      || new Date(accepted).toISOString() !== receipt.createdAt.replace(/Z$/, '.000Z')) return false;
  return marker.reservedAt <= created && created < accepted + 1000 && created <= observedAt
    && accepted <= observedAt && ['key', 'salesforceUserId', 'recordId', 'slot', 'contentDocumentId',
      'contentVersionId', 'sha256', 'snapshotFingerprint', 'createdAt', 'mock', 'slotVerified',
      'receivedVerified', 'receivedStatus', 'versionNumber', 'title', 'fileName', 'mime', 'size',
    ].every(k => initialReceipt?.[k] === receipt[k]);
}

// Local comparison only. The operator supplies the original reservation and
// preparation, original receipt, authenticated GET /receipt, local observation
// time (epoch ms), and independent, unfiltered-by-actor
// admin reads for that one DEVEE document. Never accept this evidence from HTTP.
// The pilot request must use the reserved plan hash as its Request_Hash__c.
// Missing or uncertain evidence never unlocks a retry or removes the marker.
export function comparePilotReadback(marker, intent, result, evidence) {
  try {
    const org = fcosSalesforceEnvironment('devee');
    const { destination, salesforceUserId: actor, file } = intent;
    const { recordId, slot } = destination;
    if (!org.isSandbox || evidence.orgId !== org.orgId || evidence.isSandbox !== true
        || evidence.instanceUrl !== org.instanceUrl || destination.environment !== 'devee'
        || !/^005[a-zA-Z0-9]{15}$/.test(actor) || !/^[a-zA-Z0-9]{18}$/.test(recordId)
        || slot !== 'NOM B' || marker.schema !== 1 || !sha(marker.planHash) || !sha(marker.requestKey)
        || marker.slot !== digest([org.orgId, recordId.slice(0,15), slot])
        || marker.intentDigest !== digest(intent) || marker.requestKey !== intent.requestKey
        || marker.planHash !== intent.planHash || result.requestHash !== marker.planHash) return false;

    const { receipt: r, snapshot: s } = result;
    const doc = r.contentDocumentId;
    const version = r.contentVersionId;
    if (!/^069[a-zA-Z0-9]{15}$/.test(doc) || !/^068[a-zA-Z0-9]{15}$/.test(version)
        || r.mock !== false || r.key !== marker.requestKey || r.slotVerified !== true
        || r.receivedVerified !== true || r.receivedStatus !== '🟢' || s.receivedStatus !== r.receivedStatus
        || ![r,s].every(x => x.salesforceUserId === actor && x.recordId === recordId
          && x.slot === slot && x.versionNumber === 1)
        || s.documentId !== doc || s.versionId !== version || !sha(s.fingerprint)
        || s.fingerprint !== r.snapshotFingerprint || s.fingerprint === intent.expectedSnapshot
        || s.ownerId !== actor || s.sharingPrivacy !== 'N' || s.sharingOption !== 'A'
        || s.recordAudience !== 'AllUsers:V' || s.recordTypeDeveloperName !== 'Buyer'
        || !s.stemName || s.slotBase !== s.stemName + ' - NOM B'
        || r.title !== s.slotBase + '.pdf' || s.latestName !== file.name || s.currentMime !== file.mime
        || r.fileName !== file.name || r.mime !== file.mime || r.size !== file.size
        || r.sha256 !== file.sha256 || !(evidence.bytes instanceof Uint8Array)
        || evidence.bytes.length !== file.size || hash(evidence.bytes) !== file.sha256) return false;

    const { documents, links, versions, distributions } = evidence;
    for (const query of [documents,links,versions,distributions]) {
      if (query.done !== true || !Array.isArray(query.records)
          || query.totalSize !== query.records.length || query.nextRecordsUrl) return false;
    }
    if (evidence.documentId !== doc || distributions.totalSize !== 0 || versions.totalSize !== 1) return false;
    // The pilot first publishes privately to the actor, then links to the nomination.
    if (documents.totalSize !== 1) return false;
    const [document] = documents.records;
    if (document.Id !== doc || document.OwnerId !== actor || document.LatestPublishedVersionId !== version
        || document.SharingPrivacy !== 'N' || document.SharingOption !== 'A') return false;
    const [v] = versions.records;
    if (!matchesFilingTime(marker, r, v, evidence) || v.Id !== version || v.ContentDocumentId !== doc || v.VersionNumber !== '1'
        || v.IsLatest !== true || v.CreatedById !== actor || v.FirstPublishLocationId !== actor || v.ContentSize !== file.size
        || v.PathOnClient !== file.name || v.Title !== r.title) return false;
    const parent = links.records.filter(x => x.LinkedEntityId === recordId);
    return parent.length === 1 && parent[0].ShareType === 'V' && parent[0].Visibility === 'AllUsers'
      && links.records.every(x => x.ContentDocumentId === doc)
      && links.records.filter(x => x.LinkedEntityId === actor).length === links.totalSize - 1
      && links.totalSize <= 2;
  } catch {
    return false;
  }
}
