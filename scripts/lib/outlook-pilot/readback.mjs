import { createHash } from 'node:crypto';
import { fcosSalesforceEnvironment } from '../../../config/fcosConnections.js';

const hash = bytes => createHash('sha256').update(bytes).digest('hex');
const digest = value => hash(JSON.stringify(value));
const sha = value => typeof value === 'string' && /^[0-9a-f]{64}$/.test(value);

// Local comparison only. The operator supplies the original reservation and
// preparation, authenticated GET /receipt, and independent, unfiltered-by-actor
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

    const { links, versions, distributions } = evidence;
    for (const query of [links,versions,distributions]) {
      if (query.done !== true || !Array.isArray(query.records)
          || query.totalSize !== query.records.length || query.nextRecordsUrl) return false;
    }
    if (evidence.documentId !== doc || distributions.totalSize !== 0 || versions.totalSize !== 1) return false;
    const [v] = versions.records;
    if (v.Id !== version || v.ContentDocumentId !== doc || v.VersionNumber !== '1'
        || v.IsLatest !== true || v.CreatedById !== actor || v.ContentSize !== file.size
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
