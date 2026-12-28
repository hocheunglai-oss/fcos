/** Files one reviewed NOM B PDF per explicitly enrolled pilot destination. */
@RestResource(urlMapping='/fcos/nomination-filing/v1/*')
global with sharing class FCOSNominationFilingRest {
    private static final Integer MAX_BYTES = 524288;
    private static final String NOM_B = 'NOM B';
    private static final String PDF = 'application/pdf';
    private static final String REST_PATH = '/fcos/nomination-filing/v1';
    private static final String ROLLED_BACK = 'FCOS_FILING_ROLLED_BACK';
    @TestVisible private static Boolean writingReceipt = false;
    @TestVisible private static String postTestFailure;
    public static Boolean permitsReceiptInsert() { return writingReceipt; }
    global class Destination { public Id recordId; public String slot; public String environment; }
    global class FileInput { public String id; public String sourceId; public String name; public String mime; public Integer size; public String sha256; public String base64; }
    global class RequestInput { public String requestKey; public String requestHash; public Destination destination; public Id salesforceUserId; public String expectedSnapshot; public FileInput file; }
    private class FilingRejectedException extends Exception {}

    private static void requireUser(Id userId) {
        if (!FeatureManagement.checkPermission('FCOS_Nomination_Filing') || userId == null || userId != UserInfo.getUserId()) {
            throw new FilingRejectedException('ORIGINATING_USER_NOT_AUTHORIZED');
        }
    }
    @TestVisible private static Boolean eligibleRecordType(String developerName,String slot) {
        if(slot=='CON S') return developerName=='Supplier';
        if(slot=='NOM B' || slot=='Others') return developerName=='Buyer';
        return false;
    }
    @TestVisible private static Nomination__c nomination(Id recordId, String slot, Boolean lockRecord) {
        if (recordId == null || recordId.getSObjectType() != Nomination__c.SObjectType || !new Set<String>{'NOM B','CON S','Others'}.contains(slot)) throw new FilingRejectedException('INVALID_DESTINATION');
        Id actor = UserInfo.getUserId();
        List<UserRecordAccess> access = [SELECT RecordId,HasReadAccess,HasEditAccess FROM UserRecordAccess WHERE UserId=:actor AND RecordId=:recordId];
        if (access.isEmpty() || !access[0].HasReadAccess || !access[0].HasEditAccess) throw new FilingRejectedException('RECORD_ACCESS_DENIED');
        String query = 'SELECT Id,Name,STEM__c,STEM__r.Name,RecordType.Name,RecordType.DeveloperName,Received__c,Deprecated__c FROM Nomination__c WHERE Id=:recordId';
        if (lockRecord) query += ' FOR UPDATE';
        List<Nomination__c> records = Database.query(query,AccessLevel.USER_MODE);
        if (records.size()!=1 || records[0].Deprecated__c || records[0].STEM__c==null
            || !eligibleRecordType(records[0].RecordType.DeveloperName,slot)) throw new FilingRejectedException('INELIGIBLE_NOMINATION');
        if(slot!='Others' && !Schema.sObjectType.Nomination__c.fields.Received__c.isUpdateable()) throw new FilingRejectedException('RECEIVED_FIELD_PERMISSION_DENIED');
        return records[0];
    }
    private static String digest(Blob data) { return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',data)); }
    @TestVisible private static Blob validateFile(FileInput file) {
        if (file==null || String.isBlank(file.name) || file.name.length()>180 || Pattern.matches('.*[\\\\/\\x00-\\x1f\\x7f].*',file.name)
            || file.size==null || file.size<1 || file.size>MAX_BYTES || String.isBlank(file.base64) || file.base64.length()>699052) throw new FilingRejectedException('INVALID_FILE_LIMIT');
        String ext=file.name.substringAfterLast('.').toLowerCase();
        Map<String,String> types=new Map<String,String>{'pdf'=>'application/pdf','png'=>'image/png','jpg'=>'image/jpeg','jpeg'=>'image/jpeg'};
        if (!types.containsKey(ext) || types.get(ext)!=file.mime) throw new FilingRejectedException('UNSUPPORTED_FILE');
        Blob bytes=EncodingUtil.base64Decode(file.base64);
        if (bytes.size()!=file.size || EncodingUtil.base64Encode(bytes)!=file.base64 || digest(bytes)!=file.sha256) throw new FilingRejectedException('FILE_CHANGED');
        Integer prefixLength=10;
        if(file.mime=='image/png') prefixLength=16;
        else if(file.mime=='image/jpeg') prefixLength=6;
        String prefix=EncodingUtil.convertToHex(bytes).left(prefixLength).toLowerCase();
        if (prefix!=(file.mime=='image/png'?'89504e470d0a1a0a':file.mime=='image/jpeg'?'ffd8ff':'255044462d')) throw new FilingRejectedException('FILE_SIGNATURE_MISMATCH');
        return bytes;
    }
    @TestVisible private static Map<String,Object> snapshot(Nomination__c n,String slot,Boolean lockDocument) {
        String base=slotBase(n,slot);
        String legacyPattern='%'+base+'%';
        List<ContentDocumentLink> links=[SELECT Id,ContentDocumentId,Visibility,ShareType,ContentDocument.Title FROM ContentDocumentLink WHERE LinkedEntityId=:n.Id AND ContentDocument.Title LIKE :legacyPattern WITH USER_MODE];
        // The existing binder itself uses LIKE/LIMIT1. Refuse all ambiguous/substr matches before invoking it.
        if (links.size()>1 || (links.size()==1 && !links[0].ContentDocument.Title.startsWith(base+'.'))) throw new FilingRejectedException('AMBIGUOUS_SLOT');
        String documentId=null; String versionId=null; Integer versionNumber=0; String mime=null; String latestName=null; String audience=null; String audienceFingerprint=null; Id ownerId=null; String privacy=null; String sharingOption=null;
        if (!links.isEmpty()) {
            Id docId=links[0].ContentDocumentId;
            String query='SELECT Id,Title,OwnerId,LatestPublishedVersionId,SharingPrivacy,SharingOption FROM ContentDocument WHERE Id=:docId';
            if (lockDocument) query+=' FOR UPDATE';
            List<ContentDocument> documents=Database.query(query,AccessLevel.USER_MODE);
            if (documents.size()!=1) throw new FilingRejectedException('SLOT_DOCUMENT_UNAVAILABLE');
            ownerId=documents[0].OwnerId;privacy=documents[0].SharingPrivacy;sharingOption=documents[0].SharingOption;
            List<ContentDocumentLink> audiences=[SELECT LinkedEntityId,Visibility,ShareType FROM ContentDocumentLink WHERE ContentDocumentId=:docId WITH USER_MODE];
            List<String> topology=new List<String>();
            Boolean canVersion=documents[0].OwnerId==UserInfo.getUserId();
            for(ContentDocumentLink link:audiences) {
                if(link.LinkedEntityId!=n.Id && link.LinkedEntityId!=documents[0].OwnerId && link.LinkedEntityId!=UserInfo.getUserId()) throw new FilingRejectedException('UNVERIFIED_FILE_AUDIENCE');
                if(link.LinkedEntityId==UserInfo.getUserId() && link.ShareType=='C') canVersion=true;
                topology.add(String.valueOf(link.LinkedEntityId)+':'+link.Visibility+':'+link.ShareType);
            }
            if(!canVersion) throw new FilingRejectedException('FILE_VERSION_PERMISSION_NOT_VERIFIED');
            // Both values require file access; preserve the existing record link rather than rewrite its audience.
            if(links[0].ShareType!='V' || !new Set<String>{'AllUsers','InternalUsers'}.contains(links[0].Visibility)) throw new FilingRejectedException('UNVERIFIED_FILE_AUDIENCE');
            if([SELECT COUNT() FROM ContentDistribution WHERE ContentDocumentId=:docId WITH USER_MODE]!=0) throw new FilingRejectedException('PUBLIC_DISTRIBUTION_UNVERIFIED');
            topology.sort();
            audienceFingerprint=digest(Blob.valueOf(JSON.serialize(new List<Object>{documents[0].OwnerId,documents[0].SharingPrivacy,documents[0].SharingOption,topology})));
            ContentVersion current=[SELECT Id,VersionNumber,PathOnClient,FileExtension FROM ContentVersion WHERE Id=:documents[0].LatestPublishedVersionId WITH USER_MODE];
            documentId=String.valueOf(docId); versionId=String.valueOf(current.Id); versionNumber=Integer.valueOf(current.VersionNumber); latestName=current.PathOnClient;
            String ext=current.FileExtension.toLowerCase();
            mime=ext=='pdf'?'application/pdf':ext=='png'?'image/png':(ext=='jpg'||ext=='jpeg')?'image/jpeg':'unsupported';
            audience=links[0].Visibility+':'+links[0].ShareType;
        }
        return snapshotResult(n,slot,base,documentId,versionId,versionNumber,mime,latestName,audience,audienceFingerprint,ownerId,privacy,sharingOption);
    }
    private static String slotBase(Nomination__c nomination, String slot) {
        String base = nomination.STEM__r.Name + ' - ' + slot;
        if (base.contains('%') || base.contains('_') || base.contains('\\')) throw new FilingRejectedException('LEGACY_SLOT_PATTERN_UNSAFE');
        return base;
    }

    private static Map<String,Object> snapshotResult(Nomination__c n, String slot, String base, String documentId,
        String versionId, Integer versionNumber, String mime, String latestName, String audience,
        String audienceFingerprint, Id ownerId, String privacy, String sharingOption) {
        String fingerprint = digest(Blob.valueOf(JSON.serialize(new List<Object>{n.Id,n.Name,n.STEM__c,n.STEM__r.Name,
            n.RecordType.Name,n.RecordType.DeveloperName,n.Received__c,slot,documentId,versionId,versionNumber,mime,audience,audienceFingerprint})));
        return new Map<String,Object>{'fingerprint'=>fingerprint,'audienceFingerprint'=>audienceFingerprint,'recordAudience'=>audience,
            'ownerId'=>ownerId,'sharingPrivacy'=>privacy,'sharingOption'=>sharingOption,'documentId'=>documentId,'versionId'=>versionId,
            'versionNumber'=>versionNumber,'currentMime'=>mime,'latestName'=>latestName,'receivedStatus'=>n.Received__c,'slotBase'=>base,
            'recordName'=>n.Name,'recordType'=>n.RecordType.Name,'recordTypeDeveloperName'=>n.RecordType.DeveloperName,
            'stemName'=>n.STEM__r.Name,'recordId'=>n.Id,'slot'=>slot,'salesforceUserId'=>UserInfo.getUserId()};
    }

    @TestVisible private static Map<String,Object> saved(String key) {
        Id actor=UserInfo.getUserId();
        // Narrow system read of bridge-private immutable receipts. Actor/record/file checks follow.
        List<FCOS_Nomination_Filing__c> rows=[SELECT Request_Key__c,Request_Hash__c,Actor__c,Nomination__c,Slot__c,Result__c FROM FCOS_Nomination_Filing__c WHERE Request_Key__c=:key AND Actor__c=:actor WITH SYSTEM_MODE LIMIT 2];
        if(rows.isEmpty()) return null;
        if(rows.size()!=1 || rows[0].Actor__c!=UserInfo.getUserId()) throw new FilingRejectedException('RECEIPT_NOT_AUTHORIZED');
        Map<String,Object> result=(Map<String,Object>)JSON.deserializeUntyped(rows[0].Result__c);
        Map<String,Object> receipt=(Map<String,Object>)result.get('receipt');
        Id versionId=(Id)(String)receipt.get('contentVersionId');
        ContentVersion version=[SELECT Id,ContentDocumentId,VersionData,VersionNumber,PathOnClient,FileExtension,Title FROM ContentVersion WHERE Id=:versionId WITH USER_MODE];
        if(digest(version.VersionData)!=(String)receipt.get('sha256') || String.valueOf(version.ContentDocumentId)!=(String)receipt.get('contentDocumentId')
          || version.PathOnClient!=(String)receipt.get('fileName') || version.VersionData.size()!=(Decimal)receipt.get('size') || rows[0].Request_Key__c!=(String)receipt.get('key')) throw new FilingRejectedException('RECEIPT_FILE_CHANGED');
        Map<String,Object> current=snapshot(nomination(rows[0].Nomination__c,rows[0].Slot__c,false),rows[0].Slot__c,false);
        if(current.get('documentId')!=receipt.get('contentDocumentId')) throw new FilingRejectedException('RECEIPT_SLOT_CHANGED');
        String ext=version.FileExtension.toLowerCase();String actualMime=ext=='pdf'?'application/pdf':ext=='png'?'image/png':(ext=='jpg'||ext=='jpeg')?'image/jpeg':'unsupported';
        if(actualMime!=(String)receipt.get('mime')) throw new FilingRejectedException('RECEIPT_FORMAT_CHANGED');
        String baseUrl=URL.getOrgDomainUrl().toExternalForm();
        // Derive postconditions and provider identity from authoritative reads, never stored flags.
        receipt.put('key',rows[0].Request_Key__c);receipt.put('recordId',rows[0].Nomination__c);receipt.put('slot',rows[0].Slot__c);receipt.put('salesforceUserId',actor);
        receipt.put('contentDocumentId',version.ContentDocumentId);receipt.put('contentVersionId',version.Id);receipt.put('versionNumber',Integer.valueOf(version.VersionNumber));receipt.put('title',version.Title);
        receipt.put('fileName',version.PathOnClient);receipt.put('mime',actualMime);receipt.put('size',version.VersionData.size());receipt.put('sha256',digest(version.VersionData));
        receipt.put('slotVerified',true);receipt.put('receivedVerified',true);receipt.put('receivedStatus',current.get('receivedStatus'));receipt.put('mock',false);
        receipt.put('recordUrl',baseUrl+'/lightning/r/Nomination__c/'+rows[0].Nomination__c+'/view');receipt.put('fileUrl',baseUrl+'/lightning/r/ContentDocument/'+version.ContentDocumentId+'/view');
        result.put('snapshot',current);
        result.put('requestHash',rows[0].Request_Hash__c);
        return result;
    }

    private static Boolean validDigest(String value) {
        return value != null && Pattern.matches('[a-f0-9]{64}', value);
    }

    @TestVisible private static Boolean hasIndependentScopeProvenance(Id actorId, Id createdBy, Id modifiedBy) {
        return createdBy != actorId && modifiedBy != actorId;
    }

    private class VerifiedPilotFile {
        Map<String,Object> snapshot;
        ContentVersion version;
    }

    // The request principal has no Nomination, STEM, Account, or receipt grants. This class uses only
    // the enrolled Id, its canonical slot, and the file Ids Salesforce derives from that slot.
    private without sharing class ScopedNomB {
        private Id actorId;
        private Id nominationId;
        private String approvedSha;
        private Datetime expiresAt;

        ScopedNomB(Id recordId, String slot, Boolean lockScope) {
            actorId = UserInfo.getUserId();
            enroll(recordId, slot, lockScope);
        }

        ScopedNomB(String key) {
            actorId = UserInfo.getUserId();
            if (!validDigest(key)) throw new FilingRejectedException('INVALID_INTENT');
            // Resolve only an exact, actor-owned receipt target. This read returns no file, receipt body or nomination data.
            List<FCOS_Nomination_Filing__c> targets = [SELECT Nomination__c, Slot__c FROM FCOS_Nomination_Filing__c
                WHERE Request_Key__c = :key AND Actor__c = :actorId WITH SYSTEM_MODE LIMIT 2];
            if (targets.isEmpty()) return;
            if (targets.size() != 1) throw new FilingRejectedException('RECEIPT_NOT_AUTHORIZED');
            enroll(targets[0].Nomination__c, targets[0].Slot__c, false);
        }

        private void enroll(Id recordId, String slot, Boolean lockScope) {
            if (recordId == null || recordId.getSObjectType() != Nomination__c.SObjectType || !NOM_B.equals(slot)) {
                throw new FilingRejectedException('PILOT_DESTINATION_REFUSED');
            }
            String actor = String.valueOf(actorId);
            String recordKey = String.valueOf(recordId);
            String org = UserInfo.getOrganizationId();
            Datetime now = System.now();
            String query = 'SELECT Organization_Id__c, Actor_Id__c, Nomination_Id__c, File_SHA256__c, Expires_At__c, CreatedById, LastModifiedById'
                + ' FROM FCOS_NomB_Pilot_Scope__c WHERE Organization_Id__c = :org AND Actor_Id__c = :actor'
                + ' AND Nomination_Id__c = :recordKey AND Expires_At__c > :now WITH SYSTEM_MODE LIMIT 2';
            if (lockScope) query += ' FOR UPDATE';
            List<FCOS_NomB_Pilot_Scope__c> scopes = Database.query(query);
            if (scopes.size() != 1) throw new FilingRejectedException('PILOT_SCOPE_NOT_VERIFIED');
            FCOS_NomB_Pilot_Scope__c scope = scopes[0];
            if (!org.equals(scope.Organization_Id__c) || !actor.equals(scope.Actor_Id__c)
                || !hasIndependentScopeProvenance(actorId, scope.CreatedById, scope.LastModifiedById)
                || scope.Expires_At__c > now.addMinutes(15) || !validDigest(scope.File_SHA256__c)
                || !recordKey.equals(scope.Nomination_Id__c)) {
                throw new FilingRejectedException('PILOT_SCOPE_NOT_VERIFIED');
            }
            nominationId = recordId;
            approvedSha = scope.File_SHA256__c;
            expiresAt = scope.Expires_At__c;
            requireActive();
        }

        private void requireActive() {
            if (expiresAt == null || expiresAt <= System.now()) throw new FilingRejectedException('PILOT_SCOPE_NOT_VERIFIED');
        }

        private void requireDestination(Id requestedId, String requestedSlot) {
            if (requestedId != nominationId || !NOM_B.equals(requestedSlot)) throw new FilingRejectedException('PILOT_DESTINATION_REFUSED');
        }

        private Nomination__c readNomination(Boolean lockRecord) {
            requireActive();
            Id recordId = nominationId;
            String query = 'SELECT Id, Name, STEM__c, STEM__r.Name, RecordType.Name, RecordType.DeveloperName, Received__c, Deprecated__c'
                + ' FROM Nomination__c WHERE Id = :recordId WITH SYSTEM_MODE';
            if (lockRecord) query += ' FOR UPDATE';
            List<Nomination__c> rows = Database.query(query);
            if (rows.size() != 1 || rows[0].Deprecated__c || rows[0].STEM__c == null || rows[0].STEM__r == null
                || String.isBlank(rows[0].STEM__r.Name) || rows[0].RecordType == null || !'Buyer'.equals(rows[0].RecordType.DeveloperName)) {
                throw new FilingRejectedException('INELIGIBLE_NOMINATION');
            }
            return rows[0];
        }

        private List<ContentDocumentLink> slotLinks(String base) {
            // Same title boundary as the normal binder. Any existing match prevents a new filing.
            String pattern = '%' + base + '%';
            return [SELECT ContentDocumentId, Visibility, ShareType FROM ContentDocumentLink
                WHERE LinkedEntityId = :nominationId AND ContentDocument.Title LIKE :pattern WITH SYSTEM_MODE LIMIT 2];
        }

        private VerifiedPilotFile verifyFile(Nomination__c row, String base, List<ContentDocumentLink> links) {
            if (links.size() != 1 || !'🟢'.equals(row.Received__c)
                || links[0].ShareType != 'V' || links[0].Visibility != 'AllUsers') {
                throw new FilingRejectedException('NEW_FILE_AUDIENCE_NOT_VERIFIED');
            }
            Id documentId = links[0].ContentDocumentId;
            ContentDocument document = [SELECT Id, OwnerId, Title, LatestPublishedVersionId, SharingPrivacy, SharingOption
                FROM ContentDocument WHERE Id = :documentId WITH SYSTEM_MODE];
            if (document.OwnerId != actorId || !(base + '.pdf').equals(document.Title) || document.LatestPublishedVersionId == null
                || document.SharingPrivacy != 'N' || document.SharingOption != 'A'
                || [SELECT COUNT() FROM ContentDistribution WHERE ContentDocumentId = :documentId WITH SYSTEM_MODE] != 0) {
                throw new FilingRejectedException('NEW_FILE_AUDIENCE_NOT_VERIFIED');
            }
            List<String> topology = new List<String>();
            for (ContentDocumentLink link : [SELECT LinkedEntityId, Visibility, ShareType FROM ContentDocumentLink
                WHERE ContentDocumentId = :documentId WITH SYSTEM_MODE LIMIT 3]) {
                if (link.LinkedEntityId != nominationId && link.LinkedEntityId != actorId) {
                    throw new FilingRejectedException('NEW_FILE_AUDIENCE_NOT_VERIFIED');
                }
                topology.add(String.valueOf(link.LinkedEntityId) + ':' + link.Visibility + ':' + link.ShareType);
            }
            if (topology.isEmpty() || topology.size() > 2) throw new FilingRejectedException('NEW_FILE_AUDIENCE_NOT_VERIFIED');
            topology.sort();
            String audienceFingerprint = digest(Blob.valueOf(JSON.serialize(new List<Object>{document.OwnerId,
                document.SharingPrivacy, document.SharingOption, topology})));
            Id versionId = document.LatestPublishedVersionId;
            ContentVersion nativeVersion = [SELECT CreatedById, FirstPublishLocationId, IsLatest, PublishStatus, VersionNumber, FileExtension
                FROM ContentVersion WHERE Id = :versionId AND ContentDocumentId = :documentId WITH SYSTEM_MODE];
            if (nativeVersion.CreatedById != actorId || nativeVersion.FirstPublishLocationId != actorId || !nativeVersion.IsLatest
                || nativeVersion.PublishStatus != 'P' || nativeVersion.VersionNumber != '1' || !'pdf'.equalsIgnoreCase(nativeVersion.FileExtension)
                || [SELECT COUNT() FROM ContentVersion WHERE ContentDocumentId = :documentId WITH SYSTEM_MODE] != 1) {
                throw new FilingRejectedException('PILOT_VERSION_NOT_VERIFIED');
            }
            ContentVersion version = [SELECT Id, ContentDocumentId, VersionData, PathOnClient
                FROM ContentVersion WHERE Id = :versionId WITH USER_MODE];
            if (version.ContentDocumentId != documentId || !approvedSha.equals(digest(version.VersionData))) {
                throw new FilingRejectedException('COMMITTED_BYTES_NOT_VERIFIED');
            }
            VerifiedPilotFile proof = new VerifiedPilotFile();
            proof.version = version;
            proof.snapshot = snapshotResult(row,NOM_B,base,String.valueOf(documentId),String.valueOf(versionId),1,PDF,
                version.PathOnClient,'AllUsers:V',audienceFingerprint,actorId,document.SharingPrivacy,document.SharingOption);
            return proof;
        }

        Map<String,Object> readSnapshot() {
            Nomination__c row = readNomination(false);
            String base = slotBase(row, NOM_B);
            List<ContentDocumentLink> links = slotLinks(base);
            if (links.isEmpty()) return snapshotResult(row,NOM_B,base,null,null,0,null,null,null,null,null,null,null);
            return verifyFile(row, base, links).snapshot;
        }

        private FCOS_Nomination_Filing__c receiptRow(String key) {
            if (!validDigest(key)) throw new FilingRejectedException('INVALID_INTENT');
            requireActive();
            List<FCOS_Nomination_Filing__c> rows = [SELECT Request_Key__c, Request_Hash__c, Result__c
                FROM FCOS_Nomination_Filing__c WHERE Request_Key__c = :key AND Actor__c = :actorId
                AND Nomination__c = :nominationId AND Slot__c = :NOM_B WITH SYSTEM_MODE LIMIT 2];
            if (rows.isEmpty()) return null;
            if (rows.size() != 1) throw new FilingRejectedException('RECEIPT_NOT_AUTHORIZED');
            return rows[0];
        }

        private Map<String,Object> proofResult(String key, String createdAt, VerifiedPilotFile proof) {
            ContentVersion version = proof.version;
            String baseUrl = URL.getOrgDomainUrl().toExternalForm();
            Map<String,Object> receipt = new Map<String,Object>{'key'=>key,'fileName'=>version.PathOnClient,'mime'=>PDF,
                'size'=>version.VersionData.size(),'sha256'=>approvedSha,'recordId'=>nominationId,'slot'=>NOM_B,'salesforceUserId'=>actorId,
                'contentDocumentId'=>version.ContentDocumentId,'contentVersionId'=>version.Id,'versionNumber'=>1,'slotVerified'=>true,
                'receivedVerified'=>true,'receivedStatus'=>proof.snapshot.get('receivedStatus'),'mock'=>false,
                'snapshotFingerprint'=>proof.snapshot.get('fingerprint'),'title'=>proof.snapshot.get('slotBase')+'.pdf',
                'recordUrl'=>baseUrl+'/lightning/r/Nomination__c/'+nominationId+'/view',
                'fileUrl'=>baseUrl+'/lightning/r/ContentDocument/'+version.ContentDocumentId+'/view','createdAt'=>createdAt};
            return new Map<String,Object>{'receipt'=>receipt,'snapshot'=>proof.snapshot};
        }

        private Map<String,Object> replay(FCOS_Nomination_Filing__c stored, Nomination__c row, FileInput inputFile) {
            Map<String,Object> result = (Map<String,Object>)JSON.deserializeUntyped(stored.Result__c);
            Map<String,Object> original = (Map<String,Object>)result.get('receipt');
            if (!approvedSha.equals((String)original.get('sha256')) || !PDF.equals((String)original.get('mime'))
                || !stored.Request_Key__c.equals((String)original.get('key'))) throw new FilingRejectedException('RECEIPT_NOT_AUTHORIZED');
            Nomination__c current = row == null ? readNomination(false) : row;
            String base = slotBase(current, NOM_B);
            VerifiedPilotFile proof = verifyFile(current, base, slotLinks(base));
            ContentVersion version = proof.version;
            if (version.Id != (Id)(String)original.get('contentVersionId')
                || version.ContentDocumentId != (Id)(String)original.get('contentDocumentId')
                || !version.PathOnClient.equals((String)original.get('fileName'))
                || version.VersionData.size() != Integer.valueOf(String.valueOf(original.get('size')))
                || !((String)proof.snapshot.get('fingerprint')).equals((String)original.get('snapshotFingerprint'))
                || (inputFile != null && (!version.PathOnClient.equals(inputFile.name) || version.VersionData.size() != inputFile.size))) {
                throw new FilingRejectedException('RECEIPT_FILE_CHANGED');
            }
            result = proofResult(stored.Request_Key__c, (String)original.get('createdAt'), proof);
            result.put('requestHash', stored.Request_Hash__c);
            return result;
        }

        Map<String,Object> readReceipt(String key) {
            if (nominationId == null) return null;
            FCOS_Nomination_Filing__c stored = receiptRow(key);
            if (stored == null) return null;
            return replay(stored, null, null);
        }

        Map<String,Object> file(RequestInput input) {
            if (input.destination == null) throw new FilingRejectedException('PILOT_DESTINATION_REFUSED');
            requireDestination(input.destination.recordId, input.destination.slot);
            if (!validDigest(input.requestKey) || !validDigest(input.requestHash) || !validDigest(input.expectedSnapshot)) {
                throw new FilingRejectedException('INVALID_INTENT');
            }
            if (input.file == null || !PDF.equals(input.file.mime) || !approvedSha.equals(input.file.sha256)) {
                throw new FilingRejectedException('PILOT_FILE_NOT_ENROLLED');
            }
            Blob bytes = validateFile(input.file);
            Nomination__c row = readNomination(true);
            FCOS_Nomination_Filing__c stored = receiptRow(input.requestKey);
            if (stored != null) {
                if (!stored.Request_Hash__c.equals(input.requestHash)) throw new FilingRejectedException('INTENT_CHANGED');
                return replay(stored, row, input.file);
            }
            String base = slotBase(row, NOM_B);
            if (!'🔴'.equals(row.Received__c) || !slotLinks(base).isEmpty()
                || [SELECT COUNT() FROM FCOS_Nomination_Filing__c WHERE Nomination__c = :nominationId AND Slot__c = :NOM_B WITH SYSTEM_MODE] != 0) {
                throw new FilingRejectedException('PILOT_DESTINATION_ALREADY_USED');
            }
            Map<String,Object> before = snapshotResult(row,NOM_B,base,null,null,0,null,null,null,null,null,null,null);
            if (!input.expectedSnapshot.equals((String)before.get('fingerprint'))) throw new FilingRejectedException('SLOT_CHANGED');

            requireActive();
            ContentVersion version = new ContentVersion(Title = base + '.pdf', PathOnClient = input.file.name, VersionData = bytes);
            Database.insert(version, AccessLevel.USER_MODE);
            bytes = null;
            ContentVersion inserted = [SELECT ContentDocumentId FROM ContentVersion WHERE Id = :version.Id WITH USER_MODE];
            Database.insert(new ContentDocumentLink(ContentDocumentId = inserted.ContentDocumentId, LinkedEntityId = nominationId,
                ShareType = 'V', Visibility = 'AllUsers'), AccessLevel.SYSTEM_MODE);
            Database.update(new Nomination__c(Id = nominationId, Received__c = '🟢'), AccessLevel.SYSTEM_MODE);

            Nomination__c after = readNomination(false);
            VerifiedPilotFile proof = verifyFile(after, base, slotLinks(base));
            if (after.STEM__c != row.STEM__c || !base.equals(slotBase(after,NOM_B)) || proof.version.Id != version.Id
                || !input.file.name.equals(proof.version.PathOnClient) || input.file.size != proof.version.VersionData.size()) {
                throw new FilingRejectedException('COMMITTED_BYTES_NOT_VERIFIED');
            }
            Map<String,Object> result = proofResult(input.requestKey, Datetime.now().formatGMT('yyyy-MM-dd\'T\'HH:mm:ss\'Z\''), proof);
            requireActive();
            insertReceipt(input, nominationId, NOM_B, result);
            return result;
        }
    }

    private static void writeJson(Integer statusCode,Object value) {
        RestContext.response.statusCode=statusCode;
        RestContext.response.addHeader('Content-Type','application/json');
        RestContext.response.addHeader('Cache-Control','no-store');
        RestContext.response.responseBody=Blob.valueOf(JSON.serialize(value));
    }

    // The immutable receipt is inserted in the filing transaction. This check
    // confirms that transaction without reopening a scope or reading the file.
    private without sharing class FilingReceiptStatus {
        Boolean isCommitted(String key, String requestHash, Id recordId) {
            if (!validDigest(key) || !validDigest(requestHash) || recordId == null
                || recordId.getSObjectType() != Nomination__c.SObjectType) {
                throw new FilingRejectedException('INVALID_INTENT');
            }
            Id actor = UserInfo.getUserId();
            List<FCOS_Nomination_Filing__c> receipts = [SELECT Id FROM FCOS_Nomination_Filing__c
                WHERE Request_Key__c = :key AND Request_Hash__c = :requestHash AND Actor__c = :actor
                AND Nomination__c = :recordId AND Slot__c = :NOM_B WITH SYSTEM_MODE LIMIT 2];
            if (receipts.size() > 1) throw new FilingRejectedException('RECEIPT_NOT_AUTHORIZED');
            return receipts.size() == 1;
        }
    }

    @HttpGet global static void get() {
        try {
            requireUser((Id)(RestContext.request.params.get('userId')==null?UserInfo.getUserId():RestContext.request.params.get('userId')));
            String uri = RestContext.request.requestURI;
            if (uri.endsWith(REST_PATH + '/receipt-status')) {
                Map<String,String> params = RestContext.request.params;
                Boolean committed = new FilingReceiptStatus().isCommitted(params.get('key'),
                    params.get('requestHash'), (Id)params.get('recordId'));
                writeJson(200, new Map<String,Object>{'committed' => committed});
                return;
            }
            if (uri.endsWith(REST_PATH + '/receipt')) {
                String key = RestContext.request.params.get('key');
                writeJson(200, new ScopedNomB(key).readReceipt(key));
                return;
            }
            if (!uri.endsWith(REST_PATH + '/snapshot')) throw new FilingRejectedException('INVALID_PILOT_RESOURCE');
            String slot = RestContext.request.params.get('slot');
            Id recordId = (Id)RestContext.request.params.get('recordId');
            writeJson(200, new ScopedNomB(recordId,slot,false).readSnapshot());
        } catch(Exception failure) { writeJson(403,new Map<String,Object>{'code'=>'FILING_READ_REJECTED'}); }
    }
    // Tests preserve the normal user-mode binder, versioning and receipt behavior independently of the scoped REST path.
    @TestVisible private static Map<String,Object> commitAuthorizedFile(RequestInput input) {
            if(!Pattern.matches('[a-f0-9]{64}',input.requestKey) || !Pattern.matches('[a-f0-9]{64}',input.requestHash)) throw new FilingRejectedException('INVALID_INTENT');
            Nomination__c n=nomination(input.destination.recordId,input.destination.slot,true);
            Map<String,Object> existing=saved(input.requestKey);
            if(existing!=null) {
                if(existing.get('requestHash')!=input.requestHash) throw new FilingRejectedException('INTENT_CHANGED');
                return existing;
            }
            Map<String,Object> before=snapshot(n,input.destination.slot,true);
            if(before.get('fingerprint')!=input.expectedSnapshot) throw new FilingRejectedException('SLOT_CHANGED');
            Blob bytes=validateFile(input.file);
            if(before.get('currentMime')!=null && before.get('currentMime')!=input.file.mime) throw new FilingRejectedException('MIXED_FORMAT_UNVERIFIED');
            bytes=null;
            Map<String,String> temp=FileUploadBinderController.uploadFileWithoutDialog(input.file.name,input.file.base64,null,null,'.pdf,.png,.jpg,.jpeg');
            FileUploadBinderController.updateContractFileName((String)before.get('slotBase'),temp.get('documentId'),input.file.name,n.Id);
            if(before.get('documentId')==null) {
                Id newDocumentId=(Id)temp.get('documentId');
                // Match the verified existing binder's record-access Viewer link; no visibility fallback.
                Database.insert(new ContentDocumentLink(ContentDocumentId=newDocumentId,LinkedEntityId=n.Id,ShareType='V',Visibility='AllUsers'),AccessLevel.USER_MODE);
            }
            // Atomic with file filing: any exception rolls back temp file, new version, slot and Received together.
            if(input.destination.slot!='Others') { n.Received__c='🟢'; Database.update(new Nomination__c(Id=n.Id,Received__c='🟢'),AccessLevel.USER_MODE); }
            Nomination__c currentNomination=nomination(n.Id,input.destination.slot,false);
            if(input.destination.slot!='Others' && currentNomination.Received__c!='🟢') throw new FilingRejectedException('RECEIVED_NOT_VERIFIED');
            Map<String,Object> after=snapshot(currentNomination,input.destination.slot,false);
            if(before.get('documentId')!=null && before.get('audienceFingerprint')!=after.get('audienceFingerprint')) throw new FilingRejectedException('FILE_AUDIENCE_CHANGED');
            if(before.get('documentId')==null && (after.get('documentId')!=temp.get('documentId') || after.get('ownerId')!=UserInfo.getUserId()
                || after.get('recordAudience')!='AllUsers:V' || after.get('sharingPrivacy')!='N' || after.get('sharingOption')!='A')) throw new FilingRejectedException('NEW_FILE_AUDIENCE_NOT_VERIFIED');
            if((Integer)after.get('versionNumber')!=(Integer)before.get('versionNumber')+1) throw new FilingRejectedException('CONCURRENT_VERSION_CHANGE');
            Id committedVersionId=(Id)(String)after.get('versionId');
            ContentVersion committed=[SELECT VersionData,PathOnClient FROM ContentVersion WHERE Id=:committedVersionId WITH USER_MODE];
            if(digest(committed.VersionData)!=input.file.sha256 || committed.VersionData.size()!=input.file.size || committed.PathOnClient!=input.file.name) throw new FilingRejectedException('COMMITTED_BYTES_NOT_VERIFIED');
            String baseUrl=URL.getOrgDomainUrl().toExternalForm();
            Map<String,Object> receipt=new Map<String,Object>{'key'=>input.requestKey,'fileName'=>input.file.name,'mime'=>input.file.mime,'size'=>input.file.size,'sha256'=>input.file.sha256,'recordId'=>n.Id,'slot'=>input.destination.slot,
                'salesforceUserId'=>UserInfo.getUserId(),'contentDocumentId'=>after.get('documentId'),'contentVersionId'=>after.get('versionId'),'versionNumber'=>after.get('versionNumber'),'slotVerified'=>true,'receivedVerified'=>true,'receivedStatus'=>currentNomination.Received__c,'mock'=>false,
                'snapshotFingerprint'=>after.get('fingerprint'),'title'=>after.get('slotBase')+'.'+input.file.name.substringAfterLast('.').toLowerCase(),
                'recordUrl'=>baseUrl+'/lightning/r/Nomination__c/'+n.Id+'/view','fileUrl'=>baseUrl+'/lightning/r/ContentDocument/'+after.get('documentId')+'/view','createdAt'=>Datetime.now().formatGMT('yyyy-MM-dd\'T\'HH:mm:ss\'Z\'')};
            Map<String,Object> result=new Map<String,Object>{'receipt'=>receipt,'snapshot'=>after};
            insertReceipt(input, n.Id, input.destination.slot, result);
            return result;
    }

    private static void insertReceipt(RequestInput input, Id recordId, String slot, Map<String,Object> result) {
        writingReceipt = true;
        try {
            Database.insert(new FCOS_Nomination_Filing__c(Request_Key__c=input.requestKey, Request_Hash__c=input.requestHash,
                Actor__c=UserInfo.getUserId(), Nomination__c=recordId, Slot__c=slot, Result__c=JSON.serialize(result)), AccessLevel.SYSTEM_MODE);
        } finally { writingReceipt = false; }
    }

    @HttpPost global static void post() {
        if (Test.isRunningTest()) postTestFailure = null;
        Savepoint point=Database.setSavepoint();
        try {
            String uri = RestContext.request.requestURI;
            if (!uri.endsWith(REST_PATH) && !uri.endsWith(REST_PATH + '/')) throw new FilingRejectedException('INVALID_PILOT_RESOURCE');
            Blob body = RestContext.request.requestBody;
            if (body == null || body.size() > 1048576) throw new FilingRejectedException('REQUEST_TOO_LARGE');
            RequestInput input=(RequestInput)JSON.deserializeStrict(body.toString(),RequestInput.class);
            requireUser(input.salesforceUserId);
            if (input.destination == null) throw new FilingRejectedException('PILOT_DESTINATION_REFUSED');
            writeJson(200, new ScopedNomB(input.destination.recordId,input.destination.slot,true).file(input));
        } catch(Exception failure) {
            Database.rollback(point);
            if (Test.isRunningTest()) postTestFailure = failure.getTypeName() + ' at ' + failure.getLineNumber() + ': ' + failure.getMessage();
            writeJson(409,new Map<String,Object>{'code'=>ROLLED_BACK,'errorCode'=>ROLLED_BACK,
                'message'=>'Filing was rejected and rolled back. Refresh or retry the exact reviewed file.'});
        } finally {
            Database.releaseSavepoint(point);
        }
    }
}
