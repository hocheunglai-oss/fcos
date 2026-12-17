/** Local candidate. Requires reviewed deployment plus the existing FileUploadBinderController. */
@RestResource(urlMapping='/fcos/nomination-filing/v1/*')
global with sharing class FCOSNominationFilingRest {
    private static final Integer MAX_BYTES = 524288;
    // Keep this exact org ID in parity with fcosSalesforceEnvironment('devee').orgId.
    private static final Id ROLLBACK_FIXTURE_ORG = '00D1m0000008kioEAA';
    private static final String FIXTURE_NAME = 'FCOS OUTLOOK ROLLBACK PILOT';
    private static final Map<String,String> FIXTURE_FILENAMES = new Map<String,String>{
        'attachment'=>'FCOS-DEVEE-synthetic-NOM-B.pdf', 'body'=>'FCOS-DEVEE-synthetic-body-NOM-B.pdf'
    };
    @TestVisible private static Boolean writingReceipt = false;
    @TestVisible private static String fixtureTestDiagnostic;
    public static Boolean permitsReceiptInsert() { return writingReceipt; }
    global class Destination { public Id recordId; public String slot; public String environment; }
    global class FileInput { public String id; public String sourceId; public String name; public String mime; public Integer size; public String sha256; public String base64; }
    global class RequestInput { public String requestKey; public String requestHash; public Destination destination; public Id salesforceUserId; public String expectedSnapshot; public FileInput file; }
    private class FixtureInput {
        public String requestKey;
        public String requestHash;
        public Id salesforceUserId;
        public String sourceKind;
        public FileInput file;
    }
    private class FilingRejectedException extends Exception {}

    private static void requireUser(Id userId) {
        if (!FeatureManagement.checkPermission('FCOS_Nomination_Filing') || userId == null || userId != UserInfo.getUserId()) {
            throw new FilingRejectedException('ORIGINATING_USER_NOT_AUTHORIZED');
        }
        if (!Schema.sObjectType.ContentVersion.isCreateable() || !Schema.sObjectType.ContentVersion.isAccessible()
            || !Schema.sObjectType.ContentDocument.isAccessible() || !Schema.sObjectType.ContentDocument.isUpdateable() || !Schema.sObjectType.ContentDocument.isDeletable()
            || !Schema.sObjectType.ContentDocumentLink.isAccessible() || !Schema.sObjectType.ContentDocumentLink.isCreateable()
            || !Schema.sObjectType.ContentDocumentLink.fields.ContentDocumentId.isCreateable() || !Schema.sObjectType.ContentDocumentLink.fields.LinkedEntityId.isCreateable()
            || !Schema.sObjectType.ContentDocumentLink.fields.ShareType.isCreateable() || !Schema.sObjectType.ContentDocumentLink.fields.Visibility.isCreateable()
            || !Schema.sObjectType.ContentDistribution.isAccessible() || !Schema.sObjectType.ContentDistribution.fields.ContentDocumentId.isAccessible()
            || !Schema.sObjectType.Nomination__c.isAccessible() || !Schema.sObjectType.Nomination__c.isUpdateable()
            || !Schema.sObjectType.ContentVersion.fields.Title.isCreateable() || !Schema.sObjectType.ContentVersion.fields.PathOnClient.isCreateable()
            || !Schema.sObjectType.ContentVersion.fields.VersionData.isCreateable() || !Schema.sObjectType.ContentVersion.fields.ContentDocumentId.isCreateable()
            || !Schema.sObjectType.ContentVersion.fields.FirstPublishLocationId.isCreateable() || !Schema.sObjectType.ContentDocument.fields.Title.isUpdateable()) {
            throw new FilingRejectedException('FILES_OR_FIELD_PERMISSION_DENIED');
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
        String base=n.STEM__r.Name+' - '+slot;
        if(base.contains('%') || base.contains('_') || base.contains('\\')) throw new FilingRejectedException('LEGACY_SLOT_PATTERN_UNSAFE');
        String legacyPattern='%'+base.replace('\\','\\\\').replace('%','\\%').replace('_','\\_')+'%';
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
        String fingerprint=digest(Blob.valueOf(JSON.serialize(new List<Object>{n.Id,n.Name,n.STEM__c,n.STEM__r.Name,n.RecordType.Name,n.RecordType.DeveloperName,n.Received__c,slot,documentId,versionId,versionNumber,mime,audience,audienceFingerprint})));
        return new Map<String,Object>{'fingerprint'=>fingerprint,'audienceFingerprint'=>audienceFingerprint,'recordAudience'=>audience,'ownerId'=>ownerId,'sharingPrivacy'=>privacy,'sharingOption'=>sharingOption,'documentId'=>documentId,'versionId'=>versionId,'versionNumber'=>versionNumber,'currentMime'=>mime,'latestName'=>latestName,'receivedStatus'=>n.Received__c,'slotBase'=>base,'recordName'=>n.Name,'recordType'=>n.RecordType.Name,'recordTypeDeveloperName'=>n.RecordType.DeveloperName,'stemName'=>n.STEM__r.Name,'recordId'=>n.Id,'slot'=>slot,'salesforceUserId'=>UserInfo.getUserId()};
    }
    @TestVisible private static Map<String,Object> saved(String key) {
        return saved(key,null);
    }
    private static Map<String,Object> saved(String key,Id allowedRecord) {
        Id actor=UserInfo.getUserId();
        // Narrow system read of bridge-private immutable receipts. Actor/record/file checks follow.
        List<FCOS_Nomination_Filing__c> rows=[SELECT Request_Key__c,Request_Hash__c,Actor__c,Nomination__c,Slot__c,Result__c FROM FCOS_Nomination_Filing__c WHERE Request_Key__c=:key AND Actor__c=:actor WITH SYSTEM_MODE LIMIT 2];
        if(rows.isEmpty() || (allowedRecord != null && rows[0].Nomination__c != allowedRecord)) return null;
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
    private static void writeJson(Integer statusCode,Object value) {
        RestContext.response.statusCode=statusCode;
        RestContext.response.addHeader('Content-Type','application/json');
        RestContext.response.responseBody=Blob.valueOf(JSON.serialize(value));
    }
    @TestVisible private static FCOS_Outlook_Pilot_Scope__c requirePilotScope() {
        String orgHost = URL.getOrgDomainUrl().getHost().toLowerCase();
        if (!orgHost.endsWith('.sandbox.my.salesforce.com')) {
            throw new FilingRejectedException('PILOT_SCOPE_REQUIRED');
        }
        List<FCOS_Outlook_Pilot_Scope__c> scopes = [
            SELECT Organization_Id__c, Actor_Id__c, Nomination_Id__c, File_SHA256__c, Stem_Digest__c, Expires_At__c
            FROM FCOS_Outlook_Pilot_Scope__c WHERE Name = 'ActivePilot' WITH SYSTEM_MODE LIMIT 1
        ];
        if (scopes.isEmpty()) {
            throw new FilingRejectedException('PILOT_SCOPE_REQUIRED');
        }
        FCOS_Outlook_Pilot_Scope__c scope = scopes[0];
        if (scope.Expires_At__c == null
            || scope.Expires_At__c <= System.now() || scope.Expires_At__c > System.now().addMinutes(15)
            || (Id)scope.Organization_Id__c != (Id)UserInfo.getOrganizationId() || (Id)scope.Actor_Id__c != UserInfo.getUserId()
            || String.isBlank(scope.Nomination_Id__c) || String.isBlank(scope.File_SHA256__c)
            || !Pattern.matches('[a-f0-9]{64}', scope.File_SHA256__c)) {
            throw new FilingRejectedException('PILOT_SCOPE_REQUIRED');
        }
        return scope;
    }

    private static void requirePilotDestination(FCOS_Outlook_Pilot_Scope__c scope, Id recordId, String slot) {
        if (recordId == null || recordId != (Id)scope.Nomination_Id__c || slot != 'NOM B') {
            throw new FilingRejectedException('PILOT_DESTINATION_NOT_AUTHORIZED');
        }
    }

    // Setup reads the generated reference independently. Only the digest is enrolled.
    // The actor must still see the same STEM and title prefix in user mode.
    private static void requirePilotReference(Nomination__c n, String enrolled) {
        String title=n.STEM__r.Name;
        if (String.isBlank(title) || String.isBlank(enrolled)) {
            throw new FilingRejectedException('PILOT_STEM_REFERENCE_MISMATCH');
        }
        String reference=title.split(' - ')[0].trim().toUpperCase();
        String actual=digest(Blob.valueOf(String.valueOf(n.STEM__c)+'|'+reference));
        if (String.isBlank(reference) || !(title+' - NOM B').toUpperCase().startsWith(reference+' - ')
            || !actual.equals(enrolled)) throw new FilingRejectedException('PILOT_STEM_REFERENCE_MISMATCH');
    }

    @HttpGet global static void get() {
        try {
            requireUser((Id)(RestContext.request.params.get('userId')==null?UserInfo.getUserId():RestContext.request.params.get('userId')));
            FCOS_Outlook_Pilot_Scope__c scope = requirePilotScope();
            if(RestContext.request.requestURI.endsWith('/receipt')) {
                writeJson(200,saved(RestContext.request.params.get('key'),(Id)scope.Nomination_Id__c)); return;
            }
            String slot=RestContext.request.params.get('slot');
            Id recordId=(Id)RestContext.request.params.get('recordId');
            requirePilotDestination(scope,recordId,slot);
            Nomination__c current=nomination(recordId,slot,false);
            requirePilotReference(current,scope.Stem_Digest__c);
            writeJson(200,snapshot(current,slot,false));
        } catch(Exception failure) { writeJson(403,new Map<String,Object>{'code'=>'FILING_READ_REJECTED'}); }
    }
    // Both public paths check requireUser before entering the private filing operation.
    // Tests exercise real binder/snapshot/receipt behavior without assigning any permissions.
    @TestVisible private static Map<String,Object> commitAuthorizedFile(RequestInput input) {
            return commitScopedFile(input, false, null);
    }
    private static Map<String,Object> commitScopedFile(RequestInput input, Boolean requireEmpty, String enrolled) {
            if(!Pattern.matches('[a-f0-9]{64}',input.requestKey) || !Pattern.matches('[a-f0-9]{64}',input.requestHash)) throw new FilingRejectedException('INVALID_INTENT');
            Nomination__c n=nomination(input.destination.recordId,input.destination.slot,true);
            Map<String,Object> existing=saved(input.requestKey,n.Id);
            if(existing!=null) {
                if(existing.get('requestHash')!=input.requestHash) throw new FilingRejectedException('INTENT_CHANGED');
                return existing;
            }
            if(requireEmpty) requirePilotReference(n,enrolled);
            Map<String,Object> before=snapshot(n,input.destination.slot,true);
            // The pilot permits receipt recovery but never a second filing into an occupied slot.
            if(requireEmpty && before.get('documentId')!=null) throw new FilingRejectedException('PILOT_SLOT_OCCUPIED');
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
            // The pilot has no receipt-object CRUD. Only this guarded insert uses system DML.
            writingReceipt=true;
            try { Database.insert(new FCOS_Nomination_Filing__c(Request_Key__c=input.requestKey,Request_Hash__c=input.requestHash,Actor__c=UserInfo.getUserId(),Nomination__c=n.Id,Slot__c=input.destination.slot,Result__c=JSON.serialize(result)),AccessLevel.SYSTEM_MODE); }
            finally { writingReceipt=false; }
            return result;
    }

    private static void requireRollbackEnrollment(FixtureInput input) {
        if ((Id)UserInfo.getOrganizationId() != ROLLBACK_FIXTURE_ORG
            || [SELECT COUNT() FROM Organization WHERE Id=:ROLLBACK_FIXTURE_ORG AND IsSandbox=true WITH SYSTEM_MODE] != 1) {
            throw new FilingRejectedException('FIXTURE_DEVEE_REQUIRED');
        }
        requireUser(input.salesforceUserId);
        List<FCOS_Outlook_Pilot_Scope__c> scopes = [
            SELECT Name, CreatedById, LastModifiedById, Organization_Id__c, Actor_Id__c, Nomination_Id__c,
                File_SHA256__c, Stem_Digest__c, Expires_At__c
            FROM FCOS_Outlook_Pilot_Scope__c WITH SYSTEM_MODE LIMIT 2 FOR UPDATE
        ];
        if (scopes.size() != 1 || !'RollbackPilot'.equals(scopes[0].Name)) {
            throw new FilingRejectedException('FIXTURE_SCOPE_REQUIRED');
        }
        FCOS_Outlook_Pilot_Scope__c scope = scopes[0];
        Datetime now = System.now();
        if (scope.Expires_At__c == null || scope.Expires_At__c <= now || scope.Expires_At__c > now.addMinutes(15)
            || (Id)scope.Organization_Id__c != ROLLBACK_FIXTURE_ORG || (Id)scope.Actor_Id__c != UserInfo.getUserId()
            || !String.isBlank(scope.Nomination_Id__c) || scope.CreatedById != scope.LastModifiedById
            || [SELECT COUNT() FROM User WHERE Id=:scope.CreatedById AND IsActive=true
                AND Profile.PermissionsModifyAllData=true WITH SYSTEM_MODE] != 1) {
            throw new FilingRejectedException('FIXTURE_SCOPE_REQUIRED');
        }
        String fileName = FIXTURE_FILENAMES.get(input.sourceKind);
        if (String.isBlank(input.requestHash) || !Pattern.matches('[a-f0-9]{64}',input.requestHash)
            || !input.requestHash.equals(scope.Stem_Digest__c) || input.file == null || fileName == null
            || !fileName.equals(input.file.name) || !'application/pdf'.equals(input.file.mime)
            || String.isBlank(input.file.sha256) || !Pattern.matches('[a-f0-9]{64}',input.file.sha256)
            || !input.file.sha256.equals(scope.File_SHA256__c)) {
            throw new FilingRejectedException('FIXTURE_FILE_NOT_AUTHORIZED');
        }
        String expectedKey = digest(Blob.valueOf('fcos-outlook-devee-rollback-v1|'
            + input.requestHash + '|' + input.sourceKind + '|' + input.file.sha256));
        if (!expectedKey.equals(input.requestKey)) throw new FilingRejectedException('FIXTURE_KEY_NOT_AUTHORIZED');
        validateFile(input.file);
    }

    private static List<Integer> outboundUsage() {
        return new List<Integer>{Limits.getCallouts(), Limits.getEmailInvocations(), Limits.getPublishImmediateDML(),
            Limits.getMobilePushApexCalls(), Limits.getFutureCalls(), Limits.getQueueableJobs()};
    }

    private static Map<String,Object> createAndFileFixture(FixtureInput fixture, List<Integer> beforeOutbound) {
        Account account;
        Port__c port;
        STEM__c stem;
        Nomination__c destination;
        // Only fixture graph creation uses fixed system DML. Reenable existing triggers before filing.
        Boolean previous = ContextManager.skipTriggers;
        ContextManager.skipTriggers = true;
        try {
            Id accountType = Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName().get('Buyer_Supplier').getRecordTypeId();
            account = new Account(Name=FIXTURE_NAME, RecordTypeId=accountType, Inactive_Suspended__c=false, OwnerId=UserInfo.getUserId());
            Database.insert(account, AccessLevel.SYSTEM_MODE);
            port = new Port__c(Name=FIXTURE_NAME, Port_Area__c='SINGAPORE', Country__c='SINGAPORE');
            Database.insert(port, AccessLevel.SYSTEM_MODE);
            // The minimal API profile has no default STEM record type.
            stem = new STEM__c(Name=FIXTURE_NAME, RecordTypeId=FCBStatic.ORIGINATED_STEM_RT_ID,
                Account__c=account.Id, Port__c=port.Id, Delivery_Date__c=Date.today());
            Database.insert(stem, AccessLevel.SYSTEM_MODE);
            Id buyerType = Schema.SObjectType.Nomination__c.getRecordTypeInfosByDeveloperName().get('Buyer').getRecordTypeId();
            destination = new Nomination__c(Name=FIXTURE_NAME, OwnerId=UserInfo.getUserId(), Account__c=account.Id,
                STEM__c=stem.Id, RecordTypeId=buyerType, Port__c=port.Id, Expected_Delivery_Date__c=Date.today(),
                Received__c='🔴', Deprecated__c=false);
            Database.insert(destination, AccessLevel.SYSTEM_MODE);
        } finally {
            ContextManager.skipTriggers = previous;
        }
        if (!beforeOutbound.equals(outboundUsage())) throw new FilingRejectedException('FIXTURE_OUTBOUND_ACTIVITY');

        // SetNameAndKeyStem owns the Originated STEM title. Verify its fresh reference and fixed synthetic parents.
        STEM__c named = [SELECT Name, Account__c, Port__c, Enquiry__c, RefCode__c FROM STEM__c WHERE Id=:stem.Id WITH SYSTEM_MODE];
        if (named.Account__c != account.Id || named.Port__c != port.Id || named.Enquiry__c != null) {
            throw new FilingRejectedException('FIXTURE_STEM_PARENT_CHANGED');
        }
        String reference = named.RefCode__c;
        if (String.isBlank(reference) || String.isBlank(named.Name) || !named.Name.startsWith(reference + ' - ')) {
            throw new FilingRejectedException('FIXTURE_REFERENCE_UNAVAILABLE');
        }
        Nomination__c current = nomination(destination.Id, 'NOM B', false);
        if (current.STEM__c != stem.Id || !named.Name.equals(current.STEM__r.Name)) {
            throw new FilingRejectedException('FIXTURE_NOMINATION_STEM_CHANGED');
        }
        if (current.Received__c != '🔴') throw new FilingRejectedException('FIXTURE_NOMINATION_STATUS_CHANGED');
        Map<String,Object> before = snapshot(current, 'NOM B', false);
        if (before.get('documentId') != null) throw new FilingRejectedException('FIXTURE_NOMINATION_SLOT_OCCUPIED');
        RequestInput input = new RequestInput();
        input.requestKey = fixture.requestKey;
        input.requestHash = fixture.requestHash;
        input.salesforceUserId = fixture.salesforceUserId;
        input.destination = new Destination();
        input.destination.recordId = destination.Id;
        input.destination.slot = 'NOM B';
        input.destination.environment = 'devee';
        input.expectedSnapshot = (String)before.get('fingerprint');
        input.file = fixture.file;
        String enrolled = digest(Blob.valueOf(String.valueOf(stem.Id) + '|' + reference.trim().toUpperCase()));
        Map<String,Object> result = commitScopedFile(input, true, enrolled);
        if (!beforeOutbound.equals(outboundUsage())) throw new FilingRejectedException('FIXTURE_OUTBOUND_ACTIVITY');

        Map<String,Object> receipt = (Map<String,Object>)result.get('receipt');
        Id documentId = (Id)(String)receipt.get('contentDocumentId');
        Id versionId = (Id)(String)receipt.get('contentVersionId');
        verifyFixtureFiling(destination.Id, documentId, versionId);
        Id actor = UserInfo.getUserId();
        FCOS_Nomination_Filing__c audit = [SELECT Id FROM FCOS_Nomination_Filing__c
            WHERE Actor__c=:actor AND Nomination__c=:destination.Id AND Request_Key__c=:fixture.requestKey
                AND Request_Hash__c=:fixture.requestHash AND Slot__c='NOM B' WITH SYSTEM_MODE];
        // Deliberately omit the domain receipt and its URLs. These IDs are for independent absence verification.
        return new Map<String,Object>{'orgId'=>ROLLBACK_FIXTURE_ORG, 'salesforceUserId'=>actor,
            'requestKey'=>fixture.requestKey, 'requestHash'=>fixture.requestHash, 'sourceKind'=>fixture.sourceKind,
            'sha256'=>fixture.file.sha256, 'accountId'=>account.Id, 'portId'=>port.Id, 'stemId'=>stem.Id,
            'nominationId'=>destination.Id, 'contentDocumentId'=>documentId, 'contentVersionId'=>versionId, 'receiptId'=>audit.Id};
    }

    private static void verifyFixtureFiling(Id nominationId, Id documentId, Id versionId) {
        Id actor = UserInfo.getUserId();
        ContentVersion version = [SELECT CreatedById, FirstPublishLocationId, IsLatest, ContentDocumentId, PublishStatus
            FROM ContentVersion WHERE Id=:versionId WITH SYSTEM_MODE];
        if (version.CreatedById != actor || version.FirstPublishLocationId != actor || !version.IsLatest
            || version.ContentDocumentId != documentId || version.PublishStatus != 'P'
            || [SELECT COUNT() FROM ContentVersion WHERE ContentDocumentId=:documentId WITH SYSTEM_MODE] != 1
            || [SELECT COUNT() FROM ContentDistribution WHERE ContentDocumentId=:documentId WITH SYSTEM_MODE] != 0) {
            throw new FilingRejectedException('FIXTURE_FILE_TOPOLOGY_CHANGED');
        }
        Integer parentLinks = 0;
        for (ContentDocumentLink link : [SELECT LinkedEntityId, ShareType, Visibility
            FROM ContentDocumentLink WHERE ContentDocumentId=:documentId WITH SYSTEM_MODE]) {
            if (link.LinkedEntityId == nominationId && link.ShareType == 'V' && link.Visibility == 'AllUsers') {
                parentLinks++;
            } else if (link.LinkedEntityId != actor) {
                throw new FilingRejectedException('FIXTURE_FILE_TOPOLOGY_CHANGED');
            }
        }
        if (parentLinks != 1 || [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId=:nominationId WITH SYSTEM_MODE] != 1) {
            throw new FilingRejectedException('FIXTURE_FILE_TOPOLOGY_CHANGED');
        }
    }

    private static void postFixture() {
        if (Test.isRunningTest()) fixtureTestDiagnostic = null;
        try {
            Blob body = RestContext.request.requestBody;
            if (body == null || body.size() > 1048576) throw new FilingRejectedException('REQUEST_TOO_LARGE');
            FixtureInput input = (FixtureInput)JSON.deserializeStrict(body.toString(), FixtureInput.class);
            requireRollbackEnrollment(input);
            List<Integer> beforeOutbound = outboundUsage();
            Map<String,Object> result;
            Savepoint point = Database.setSavepoint();
            try {
                result = createAndFileFixture(input, beforeOutbound);
            } finally {
                Database.rollback(point);
            }
            result.put('rolledBack', true);
            writeJson(200, result);
        } catch (Exception failure) {
            if (Test.isRunningTest()) {
                fixtureTestDiagnostic = failure.getTypeName() + ' at line ' + failure.getLineNumber() + ': ' + failure.getMessage();
            }
            writeJson(409, new Map<String,Object>{'errorCode'=>'FCOS_FIXTURE_REJECTED'});
        }
    }

    @HttpPost global static void post() {
        if (RestContext.request.requestURI.endsWith('/fcos/nomination-filing/v1/fixture')) {
            postFixture();
            return;
        }
        Savepoint point=Database.setSavepoint();
        try {
            if(RestContext.request.requestBody.size()>1048576) throw new FilingRejectedException('REQUEST_TOO_LARGE');
            RequestInput input=(RequestInput)JSON.deserializeStrict(RestContext.request.requestBody.toString(),RequestInput.class);
            requireUser(input.salesforceUserId);
            FCOS_Outlook_Pilot_Scope__c scope = requirePilotScope();
            requirePilotDestination(scope,input.destination.recordId,input.destination.slot);
            if (input.file == null || input.file.sha256 != scope.File_SHA256__c) {
                throw new FilingRejectedException('PILOT_FILE_NOT_AUTHORIZED');
            }
            writeJson(200,commitScopedFile(input, true, scope.Stem_Digest__c));
        } catch(Exception failure) {
            Database.rollback(point);
            writeJson(409,new Map<String,Object>{'errorCode'=>'FCOS_FILING_ROLLED_BACK','message'=>'Filing was rejected and rolled back. Refresh or retry the exact reviewed file.'});
        }
    }
}
