@IsTest
private class FCOSNominationFilingRestTest {
    private static Nomination__c fixtureNomination(String developerName) {
        // Suppress unrelated setup automation only while creating synthetic test fixtures.
        Boolean previous=ContextManager.skipTriggers;ContextManager.skipTriggers=true;
        try {
            // Both roles are used below; use the verified active combined type and an eligible synthetic account.
            Id accountRecordTypeId=Schema.SObjectType.Account.getRecordTypeInfosByDeveloperName().get('Buyer_Supplier').getRecordTypeId();
            Account account=new Account(Name='FCOS Filing Test Account',RecordTypeId=accountRecordTypeId,Inactive_Suspended__c=false);insert account;
            Port__c port=new Port__c(Name='FCOS Filing Test Port',Port_Area__c='SINGAPORE',Country__c='SINGAPORE');insert port;
            STEM__c stem=new STEM__c(Name='FCOSFILING'+developerName,Account__c=account.Id,Delivery_Date__c=Date.today());insert stem;
            if(developerName=='Supplier') {
                Product2 product=new Product2(Name='FCOS Filing Test Product',IsActive=true);insert product;
                insert new STEM_Line_Item__c(Name='FCOS Filing Test Line',STEM__c=stem.Id,Original_Supplier__c=account.Id,Product__c=product.Id,Quantity__c=1,Unit_Sell_At__c=1,Unit_Buy_At__c=1,Quantity_Delivered_Per_BDN__c=1);
            }
            Id recordTypeId=Schema.SObjectType.Nomination__c.getRecordTypeInfosByDeveloperName().get(developerName).getRecordTypeId();
            Nomination__c nomination=new Nomination__c(Name='FCOS Filing Test',Account__c=account.Id,STEM__c=stem.Id,RecordTypeId=recordTypeId,Port__c=port.Id,Expected_Delivery_Date__c=Date.today(),Received__c='🔴',Deprecated__c=false);
            insert nomination;return nomination;
        } finally {ContextManager.skipTriggers=previous;}
    }
    private static FCOSNominationFilingRest.RequestInput intent(Nomination__c n,String slot,String name,String data,String key) {
        FCOSNominationFilingRest.RequestInput input=new FCOSNominationFilingRest.RequestInput();
        input.destination=new FCOSNominationFilingRest.Destination();input.destination.recordId=n.Id;input.destination.slot=slot;input.salesforceUserId=UserInfo.getUserId();
        input.requestKey=EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',Blob.valueOf(key)));input.requestHash=EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',Blob.valueOf(key+'manifest')));
        input.expectedSnapshot=(String)FCOSNominationFilingRest.snapshot(FCOSNominationFilingRest.nomination(n.Id,slot,false),slot,false).get('fingerprint');
        Blob bytes=Blob.valueOf(data);input.file=new FCOSNominationFilingRest.FileInput();input.file.name=name;input.file.mime='application/pdf';input.file.size=bytes.size();input.file.base64=EncodingUtil.base64Encode(bytes);input.file.sha256=EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',bytes));
        return input;
    }
    private static void assertExistingServiceAudience(Nomination__c n,Map<String,Object> receipt) {
        Id documentId=(Id)(String)receipt.get('contentDocumentId');
        ContentDocument document=[SELECT OwnerId FROM ContentDocument WHERE Id=:documentId WITH USER_MODE];
        Integer nominationLinks=0;
        for(ContentDocumentLink link:[SELECT LinkedEntityId,Visibility,ShareType FROM ContentDocumentLink WHERE ContentDocumentId=:documentId WITH USER_MODE]) {
            if(link.LinkedEntityId==n.Id) {
                nominationLinks++;System.assertEquals('V',link.ShareType);System.assertEquals('AllUsers',link.Visibility);
            } else {System.assertEquals(document.OwnerId,link.LinkedEntityId);}
        }
        System.assertEquals(1,nominationLinks);
    }
    @IsTest static void binderAcceptsPrivateTemporaryFileWithoutNominationLink() {
        Nomination__c n=fixtureNomination('Buyer');
        Map<String,String> temp=FileUploadBinderController.uploadFileWithoutDialog('private.pdf',EncodingUtil.base64Encode(Blob.valueOf('%PDF-private')),null,null,'.pdf,.png,.jpg,.jpeg');
        Id documentId=(Id)temp.get('documentId');Id versionId=(Id)temp.get('contentVersionId');
        ContentVersion version=[SELECT FirstPublishLocationId,ContentDocument.OwnerId FROM ContentVersion WHERE Id=:versionId WITH USER_MODE];
        System.assertEquals(UserInfo.getUserId(),version.FirstPublishLocationId);System.assertEquals(UserInfo.getUserId(),version.ContentDocument.OwnerId);
        for(ContentDocumentLink link:[SELECT LinkedEntityId FROM ContentDocumentLink WHERE ContentDocumentId=:documentId WITH USER_MODE]) {System.assertEquals(UserInfo.getUserId(),link.LinkedEntityId);}
        System.assertEquals(0,[SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId=:n.Id]);
    }
    @IsTest static void receiptFailureRollsBackFilesAndReceived() {
        Nomination__c n=fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput input=intent(n,'NOM B','rollback.pdf','%PDF-rollback','rollback');
        // Guarded test-only seed, hidden from this actor's receipt read, forces failure after filing.
        FCOSNominationFilingRest.writingReceipt=true;
        try {Database.insert(new FCOS_Nomination_Filing__c(Request_Key__c=input.requestKey,Result__c='{}'),AccessLevel.SYSTEM_MODE);}
        finally {FCOSNominationFilingRest.writingReceipt=false;}
        Integer before=[SELECT COUNT() FROM ContentVersion];Savepoint point=Database.setSavepoint();Boolean rejected=false;
        try {FCOSNominationFilingRest.commitAuthorizedFile(input);}
        catch(Exception failure) {rejected=true;System.assert(failure.getMessage().contains('DUPLICATE_VALUE'),failure.getMessage());}
        finally {Database.rollback(point);}
        System.assert(rejected);System.assertEquals(before,[SELECT COUNT() FROM ContentVersion]);
        System.assertEquals(0,[SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId=:n.Id]);
        System.assertEquals('🔴',[SELECT Received__c FROM Nomination__c WHERE Id=:n.Id].Received__c);
    }
    @IsTest static void realBinderVersionsAndReceiptReadbackPreserveOriginalBytes() {
        Nomination__c n=fixtureNomination('Buyer');
        Integer beforeDocuments=[SELECT COUNT() FROM ContentDocument];
        FCOSNominationFilingRest.RequestInput first=intent(n,'NOM B','first.pdf','%PDF-first','first');
        Map<String,Object> one=FCOSNominationFilingRest.commitAuthorizedFile(first);Map<String,Object> receipt=(Map<String,Object>)one.get('receipt');
        System.assertEquals(1,receipt.get('versionNumber'));System.assertEquals('🟢',receipt.get('receivedStatus'));System.assertEquals(first.file.sha256,receipt.get('sha256'));assertExistingServiceAudience(n,receipt);
        Map<String,Object> retried=FCOSNominationFilingRest.commitAuthorizedFile(first);
        System.assertEquals(receipt.get('contentVersionId'),((Map<String,Object>)retried.get('receipt')).get('contentVersionId'));assertExistingServiceAudience(n,(Map<String,Object>)retried.get('receipt'));
        FCOSNominationFilingRest.RequestInput second=intent(n,'NOM B','second.pdf','%PDF-second','second');
        Map<String,Object> two=FCOSNominationFilingRest.commitAuthorizedFile(second);Map<String,Object> newer=(Map<String,Object>)two.get('receipt');
        System.assertEquals(2,newer.get('versionNumber'));System.assertEquals(receipt.get('contentDocumentId'),newer.get('contentDocumentId'));
        assertExistingServiceAudience(n,newer);Id documentId=(Id)(String)newer.get('contentDocumentId');
        System.assertEquals(2,[SELECT COUNT() FROM ContentVersion WHERE ContentDocumentId=:documentId]);
        System.assertEquals(beforeDocuments+1,[SELECT COUNT() FROM ContentDocument]);
        Map<String,Object> historical=FCOSNominationFilingRest.saved(first.requestKey);
        System.assertEquals(first.file.sha256,((Map<String,Object>)historical.get('receipt')).get('sha256'));
        System.assertEquals(2,((Map<String,Object>)historical.get('snapshot')).get('versionNumber'));
        update new Nomination__c(Id=n.Id,Received__c='🔴');
        Map<String,Object> current=FCOSNominationFilingRest.saved(first.requestKey);
        System.assertEquals('🔴',((Map<String,Object>)current.get('receipt')).get('receivedStatus'));
        second.requestHash=first.requestHash;Boolean rejected=false;
        // This final replay is a separate POST in production, with a fresh governor budget.
        // Keep the preceding create/version/history assertions; reset only this request boundary.
        Test.startTest();
        try{FCOSNominationFilingRest.commitAuthorizedFile(second);}
        catch(Exception expected){rejected=true;System.assert(expected.getMessage().contains('INTENT_CHANGED'),expected.getMessage());}
        Test.stopTest();
        System.assert(rejected);
    }
    @IsTest static void othersPreservesReceivedAndSupplierUsesItsOwnSlot() {
        Nomination__c buyer=fixtureNomination('Buyer');
        Map<String,Object> other=FCOSNominationFilingRest.commitAuthorizedFile(intent(buyer,'Others','other.pdf','%PDF-other','other'));
        System.assertEquals('🔴',((Map<String,Object>)other.get('receipt')).get('receivedStatus'));
        Nomination__c supplier=fixtureNomination('Supplier');
        Map<String,Object> supplied=FCOSNominationFilingRest.commitAuthorizedFile(intent(supplier,'CON S','supplier.pdf','%PDF-supplier','supplier'));
        System.assertEquals('🟢',((Map<String,Object>)supplied.get('receipt')).get('receivedStatus'));
        Boolean rejected=false;
        try{FCOSNominationFilingRest.nomination(supplier.Id,'NOM B',false);}catch(Exception expected){rejected=true;}
        System.assert(rejected);
    }
    @IsTest static void existingBinderAudienceIsPreservedAcrossSuccessiveVersion() {
        Nomination__c n=fixtureNomination('Buyer');
        Map<String,Object> empty=FCOSNominationFilingRest.snapshot(FCOSNominationFilingRest.nomination(n.Id,'NOM B',false),'NOM B',false);
        Map<String,String> legacy=FileUploadBinderController.uploadFileWithoutDialog('legacy.pdf',EncodingUtil.base64Encode(Blob.valueOf('%PDF-legacy')),n.Id,null,'.pdf,.png,.jpg,.jpeg');
        FileUploadBinderController.updateContractFileName((String)empty.get('slotBase'),legacy.get('documentId'),'legacy.pdf',n.Id);
        Id documentId=(Id)legacy.get('documentId');
        ContentDocumentLink baseline=[SELECT ShareType,Visibility FROM ContentDocumentLink WHERE ContentDocumentId=:documentId AND LinkedEntityId=:n.Id WITH USER_MODE];
        System.assertEquals('V',baseline.ShareType);System.assertEquals('AllUsers',baseline.Visibility);
        Map<String,Object> before=FCOSNominationFilingRest.snapshot(FCOSNominationFilingRest.nomination(n.Id,'NOM B',false),'NOM B',false);
        Integer documentCount=[SELECT COUNT() FROM ContentDocument];
        Map<String,Object> result=FCOSNominationFilingRest.commitAuthorizedFile(intent(n,'NOM B','next.pdf','%PDF-next','legacy-next'));
        Map<String,Object> after=(Map<String,Object>)result.get('snapshot');
        System.assertEquals(legacy.get('documentId'),after.get('documentId'));System.assertEquals(2,after.get('versionNumber'));
        System.assertEquals(before.get('audienceFingerprint'),after.get('audienceFingerprint'));
        System.assertEquals(documentCount,[SELECT COUNT() FROM ContentDocument]);
        assertExistingServiceAudience(n,(Map<String,Object>)result.get('receipt'));
    }
    @IsTest static void changedSharingPrivacyInvalidatesReviewedSnapshotBeforeFiling() {
        Nomination__c n=fixtureNomination('Buyer');
        FCOSNominationFilingRest.commitAuthorizedFile(intent(n,'NOM B','initial.pdf','%PDF-initial','privacy-initial'));
        FCOSNominationFilingRest.RequestInput reviewed=intent(n,'NOM B','next.pdf','%PDF-next','privacy-next');
        Map<String,Object> before=FCOSNominationFilingRest.snapshot(FCOSNominationFilingRest.nomination(n.Id,'NOM B',false),'NOM B',false);
        Id documentId=(Id)(String)before.get('documentId');
        Database.update(new ContentVersion(Id=(Id)(String)before.get('versionId'),SharingPrivacy='P'),AccessLevel.USER_MODE);
        Integer versions=[SELECT COUNT() FROM ContentVersion WHERE ContentDocumentId=:documentId];Boolean rejected=false;
        try {FCOSNominationFilingRest.commitAuthorizedFile(reviewed);}
        catch(Exception failure) {rejected=true;System.assert(failure.getMessage().contains('SLOT_CHANGED'),failure.getMessage());}
        System.assert(rejected);System.assertEquals(versions,[SELECT COUNT() FROM ContentVersion WHERE ContentDocumentId=:documentId]);
        System.assertEquals('P',[SELECT SharingPrivacy FROM ContentDocument WHERE Id=:documentId WITH USER_MODE].SharingPrivacy);
    }
    @IsTest static void onlyVerifiedRecordTypesCanUseTheirSlots() {
        System.assertEquals(true,FCOSNominationFilingRest.eligibleRecordType('Buyer','NOM B'));
        System.assertEquals(true,FCOSNominationFilingRest.eligibleRecordType('Buyer','Others'));
        System.assertEquals(true,FCOSNominationFilingRest.eligibleRecordType('Supplier','CON S'));
        System.assertEquals(false,FCOSNominationFilingRest.eligibleRecordType('Buyer','CON S'));
        System.assertEquals(false,FCOSNominationFilingRest.eligibleRecordType('Supplier','NOM B'));
        System.assertEquals(false,FCOSNominationFilingRest.eligibleRecordType('Supplier','Others'));
        System.assertEquals(false,FCOSNominationFilingRest.eligibleRecordType('Buyer Nomination','NOM B'));
        System.assertEquals(false,FCOSNominationFilingRest.eligibleRecordType('Master','NOM B'));
        System.assertEquals(false,FCOSNominationFilingRest.eligibleRecordType('Buyer','unknown'));
    }
    @IsTest static void rejectsWrongHashAndUnsupportedTypes() {
        FCOSNominationFilingRest.FileInput file=new FCOSNominationFilingRest.FileInput();
        Blob bytes=Blob.valueOf('%PDF-test');
        file.name='fixture.pdf'; file.mime='application/pdf'; file.size=bytes.size(); file.base64=EncodingUtil.base64Encode(bytes); file.sha256=EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',bytes));
        System.assertEquals(bytes,FCOSNominationFilingRest.validateFile(file));
        file.sha256='wrong'; Boolean rejected=false;
        try {FCOSNominationFilingRest.validateFile(file);} catch(Exception expected) {rejected=true;}
        System.assert(rejected); file.name='fixture.docx'; rejected=false;
        try {FCOSNominationFilingRest.validateFile(file);} catch(Exception expected) {rejected=true;}
        System.assert(rejected);
        for(String mime:new List<String>{'image/png','image/jpeg'}) {
            Blob signature=EncodingUtil.convertFromHex(mime=='image/png'?'89504e470d0a1a0a':'ffd8ff');
            file.name=mime=='image/png'?'fixture.png':'fixture.jpg';file.mime=mime;file.size=signature.size();file.base64=EncodingUtil.base64Encode(signature);file.sha256=EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',signature));
            System.assertEquals(signature,FCOSNominationFilingRest.validateFile(file));
            file.base64=EncodingUtil.base64Encode(bytes);file.size=bytes.size();file.sha256=EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',bytes));
            rejected=false;try{FCOSNominationFilingRest.validateFile(file);}catch(Exception expected){rejected=true;}
            System.assert(rejected);
        }
    }
    @IsTest static void provisionalMaxSizeSingleVersionRequestBudget() {
        Nomination__c n=fixtureNomination('Buyer');
        // Seed an existing slot outside this request budget; the measured operation is one version POST core.
        FCOSNominationFilingRest.commitAuthorizedFile(intent(n,'NOM B','seed.pdf','%PDF-seed','budget-seed'));
        String padding='x';while(padding.length()<262144) padding+=padding;
        String data='%PDF-'+padding+padding.substring(0,262139);padding=null;
        FCOSNominationFilingRest.RequestInput prepared=intent(n,'NOM B','boundary.pdf',data,'budget-boundary');data=null;
        System.assertEquals(524288,prepared.file.size);
        RestRequest request=new RestRequest();request.httpMethod='POST';request.requestURI='/services/apexrest/fcos/nomination-filing/v1';
        request.requestBody=Blob.valueOf(JSON.serialize(prepared));prepared=null;
        System.assert(request.requestBody.size()<=1048576);
        RestContext.request=request;RestContext.response=new RestResponse();
        // Deserialization, the incoming body, savepoint, one filing and response coexist as they do in POST.
        // The private core bypasses the custom-permission gate; this is not permission-positive HTTP evidence.
        Test.startTest();
        Savepoint point=Database.setSavepoint();
        FCOSNominationFilingRest.RequestInput input=(FCOSNominationFilingRest.RequestInput)JSON.deserializeStrict(request.requestBody.toString(),FCOSNominationFilingRest.RequestInput.class);
        Map<String,Object> result=FCOSNominationFilingRest.commitAuthorizedFile(input);
        RestContext.response.responseBody=Blob.valueOf(JSON.serialize(result));
        Integer queries=Limits.getQueries();Integer heap=Limits.getHeapSize();
        // Keep 20 queries of headroom in this synthetic fixture; automatic platform limits still enforce peak heap.
        System.assert(queries<=80,'ONE_REQUEST_QUERY_BUDGET: '+queries);
        System.assert(heap<Limits.getLimitHeapSize(),'ONE_REQUEST_HEAP_BUDGET: '+heap);
        Map<String,Object> receipt=(Map<String,Object>)result.get('receipt');
        System.assertEquals(2,receipt.get('versionNumber'));System.assertEquals(524288,receipt.get('size'));System.assertEquals(input.file.sha256,receipt.get('sha256'));
        Test.stopTest();
    }
    @IsTest static void provisionalLimitIsEnforcedBeforeDecode() {
        FCOSNominationFilingRest.FileInput file=new FCOSNominationFilingRest.FileInput();
        file.name='fixture.pdf';file.mime='application/pdf';file.size=524289;file.base64='JVBERg==';
        Boolean rejected=false;try{FCOSNominationFilingRest.validateFile(file);}catch(Exception expected){rejected=true;}
        System.assert(rejected);
    }
    @IsTest static void noOriginatingUserMeansNoFileWrite() {
        RestRequest req=new RestRequest();req.requestURI='/services/apexrest/fcos/nomination-filing/v1';req.httpMethod='POST';
        req.requestBody=Blob.valueOf('{"destination":{"recordId":null,"slot":"NOM B"},"salesforceUserId":null}');
        RestContext.request=req;RestContext.response=new RestResponse();Integer before=[SELECT COUNT() FROM ContentVersion];
        FCOSNominationFilingRest.post();
        System.assertEquals(409,RestContext.response.statusCode);System.assertEquals(before,[SELECT COUNT() FROM ContentVersion]);
        System.assertEquals('application/json',RestContext.response.headers.get('Content-Type'));
        Map<String,Object> error=(Map<String,Object>)JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals('FCOS_FILING_ROLLED_BACK',error.get('errorCode'));
        req.httpMethod='GET';RestContext.response=new RestResponse();FCOSNominationFilingRest.get();
        System.assertEquals(403,RestContext.response.statusCode);System.assertEquals(before,[SELECT COUNT() FROM ContentVersion]);
        System.assertEquals('application/json',RestContext.response.headers.get('Content-Type'));
        error=(Map<String,Object>)JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        System.assertEquals('FILING_READ_REJECTED',error.get('code'));
    }

    @IsTest static void principalCannotFabricateOrMutateBridgeReceipt() {
        FCOS_Nomination_Filing__c forged=new FCOS_Nomination_Filing__c(Request_Key__c='forged',Actor__c=UserInfo.getUserId(),Result__c='{"receipt":{"slotVerified":true,"receivedVerified":true,"receivedStatus":"🟢"}}');
        Database.SaveResult denied=Database.insert(forged,false,AccessLevel.SYSTEM_MODE);
        System.assertEquals(false,denied.isSuccess());
        System.assert(denied.getErrors()[0].getMessage().contains('BRIDGE_RECEIPT_IMMUTABLE'),denied.getErrors()[0].getMessage());
        // Test-only access seeds the private bridge store; production has no setter.
        FCOS_Nomination_Filing__c stored=new FCOS_Nomination_Filing__c(Request_Key__c='fixture',Actor__c=UserInfo.getUserId(),Result__c='{}');
        FCOSNominationFilingRest.writingReceipt=true;
        try {Database.insert(stored,AccessLevel.SYSTEM_MODE);} finally {FCOSNominationFilingRest.writingReceipt=false;}
        stored.Result__c=forged.Result__c;
        Database.SaveResult editDenied=Database.update(stored,false,AccessLevel.SYSTEM_MODE);
        System.assertEquals(false,editDenied.isSuccess());
        System.assert(editDenied.getErrors()[0].getMessage().contains('BRIDGE_RECEIPT_IMMUTABLE'));
        Database.DeleteResult deleteDenied=Database.delete(stored,false,AccessLevel.SYSTEM_MODE);
        System.assertEquals(false,deleteDenied.isSuccess());
        System.assert(deleteDenied.getErrors()[0].getMessage().contains('BRIDGE_RECEIPT_IMMUTABLE'));
        System.assertEquals('{}',[SELECT Result__c FROM FCOS_Nomination_Filing__c WHERE Id=:stored.Id WITH SYSTEM_MODE].Result__c);
    }

    private static final String BRIDGE = '/services/apexrest/fcos/nomination-filing/v1';
    private static final String PILOT_BYTES = '%PDF-1.5\nFCOS synthetic scoped filing';

    private static final String QAT_SANDBOX_ORG = '00D1s0000008lFEEAY';
    private static Profile pilotFixtureProfile;
    private static Id pilotFixtureIntegrationLicense;
    private static Id pilotFixtureBridgePermission;

    private static void loadPilotFixture() {
        if (pilotFixtureProfile != null) return;
        Id orgId = UserInfo.getOrganizationId();
        Boolean qatWithoutIntegrations = QAT_SANDBOX_ORG.equals(String.valueOf(orgId));
        List<Profile> integration = [SELECT Id, PermissionsViewAllData, PermissionsModifyAllData,
            PermissionsApiEnabled, PermissionsApiUserOnly FROM Profile
            WHERE Name = 'Minimum Access - API Only Integrations' AND UserLicense.Name = 'Salesforce Integration' LIMIT 2];
        List<PermissionSetLicense> apiLicenses = [SELECT Id FROM PermissionSetLicense
            WHERE MasterLabel = 'Salesforce API Integration' LIMIT 2];
        if (qatWithoutIntegrations) {
            System.assert([SELECT IsSandbox FROM Organization WHERE Id = :orgId].IsSandbox,
                'The ordinary fixture is permitted only in the pinned QAT sandbox');
            System.assert(integration.isEmpty() && apiLicenses.isEmpty()
                && [SELECT COUNT() FROM UserLicense WHERE Name = 'Salesforce Integration'] == 0,
                'QAT integration entitlements changed; review the fixture instead of using the ordinary actor');
            List<Profile> restricted = [SELECT Id, PermissionsViewAllData, PermissionsModifyAllData,
                PermissionsApiEnabled, PermissionsApiUserOnly FROM Profile
                WHERE Name = 'Minimum Access - Salesforce' AND UserLicense.Name = 'Salesforce' LIMIT 2];
            System.assertEquals(1, restricted.size(), 'Require one exact QAT minimum-access Salesforce profile');
            pilotFixtureProfile = restricted[0];
        } else {
            System.assertEquals(1, integration.size(), 'Require one exact minimum-access integration profile');
            System.assertEquals(1, apiLicenses.size(), 'Require one exact Salesforce API Integration permission-set license');
            pilotFixtureProfile = integration[0];
            pilotFixtureIntegrationLicense = apiLicenses[0].Id;
        }
        System.assert(!pilotFixtureProfile.PermissionsViewAllData && !pilotFixtureProfile.PermissionsModifyAllData,
            'The filing fixture must have neither View All Data nor Modify All Data');
        System.assertEquals(!qatWithoutIntegrations, pilotFixtureProfile.PermissionsApiEnabled,
            'Only the true integration fixture may have API access');
        System.assertEquals(!qatWithoutIntegrations, pilotFixtureProfile.PermissionsApiUserOnly,
            'Only the true integration fixture is API-only');
    }

    private static User pilotActor(Boolean granted) {
        loadPilotFixture();
        String marker = 'fcos.nom-b.' + (granted ? 'pilot' : 'declined');
        User actor = new User(LastName=marker, Alias='nombtest', ProfileId=pilotFixtureProfile.Id,
            Username=marker+'.'+UserInfo.getOrganizationId()+'.'+Crypto.getRandomInteger()+'@example.invalid', Email='test@example.invalid',
            TimeZoneSidKey='Asia/Hong_Kong', LocaleSidKey='en_US', EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US');
        System.runAs(new User(Id=UserInfo.getUserId())) {
            insert actor;
            if (granted) {
                if (pilotFixtureIntegrationLicense != null) {
                    insert new PermissionSetLicenseAssign(AssigneeId=actor.Id, PermissionSetLicenseId=pilotFixtureIntegrationLicense);
                }
                if (pilotFixtureBridgePermission == null) {
                    pilotFixtureBridgePermission = [SELECT Id FROM PermissionSet WHERE Name = 'FCOS_Nomination_Filing'].Id;
                }
                insert new PermissionSetAssignment(AssigneeId=actor.Id, PermissionSetId=pilotFixtureBridgePermission);
            }
        }
        if (pilotFixtureIntegrationLicense == null) {
            System.runAs(actor) {
                System.assertEquals(granted, FeatureManagement.checkPermission('FCOS_Nomination_Filing'));
                assertNoFixtureObjectAccess(Account.SObjectType.getDescribe());
                assertNoFixtureObjectAccess(STEM__c.SObjectType.getDescribe());
                assertNoFixtureObjectAccess(Nomination__c.SObjectType.getDescribe());
                assertNoFixtureObjectAccess(FCOS_Nomination_Filing__c.SObjectType.getDescribe());
                assertNoFixtureObjectAccess(FCOS_NomB_Pilot_Scope__c.SObjectType.getDescribe());
            }
        }
        return actor;
    }

    private static void assertNoFixtureObjectAccess(Schema.DescribeSObjectResult description) {
        System.assert(!description.isAccessible() && !description.isCreateable()
            && !description.isUpdateable() && !description.isDeletable(), description.getName());
    }

    private static FCOS_NomB_Pilot_Scope__c enrollment(Id recordId, Id actorId, String digest, Datetime expiry) {
        return new FCOS_NomB_Pilot_Scope__c(
            Organization_Id__c = UserInfo.getOrganizationId(), Actor_Id__c = String.valueOf(actorId),
            Nomination_Id__c = String.valueOf(recordId), File_SHA256__c = digest, Expires_At__c = expiry
        );
    }

    private static Map<String,Object> snapshotRequest(Id recordId, String slot, Id actorId, Integer status) {
        RestRequest request = new RestRequest();
        request.requestURI = BRIDGE + '/snapshot';
        request.httpMethod = 'GET';
        request.addParameter('recordId', String.valueOf(recordId));
        request.addParameter('slot', slot);
        request.addParameter('userId', String.valueOf(actorId));
        RestContext.request = request;
        RestContext.response = new RestResponse();
        FCOSNominationFilingRest.get();
        System.assertEquals(status, RestContext.response.statusCode, RestContext.response.responseBody.toString());
        return (Map<String,Object>)JSON.deserializeUntyped(RestContext.response.responseBody.toString());
    }

    private static Map<String,Object> receiptRequest(String key, Integer status) {
        RestRequest request = new RestRequest();
        request.requestURI = BRIDGE + '/receipt';
        request.httpMethod = 'GET';
        request.addParameter('key', key);
        RestContext.request = request;
        RestContext.response = new RestResponse();
        FCOSNominationFilingRest.get();
        System.assertEquals(status, RestContext.response.statusCode, RestContext.response.responseBody.toString());
        return (Map<String,Object>)JSON.deserializeUntyped(RestContext.response.responseBody.toString());
    }

    private static Map<String,Object> receiptStatusRequest(String key, String requestHash, Id recordId, Integer status) {
        RestRequest request = new RestRequest();
        request.requestURI = BRIDGE + '/receipt-status';
        request.httpMethod = 'GET';
        request.addParameter('key', key);
        request.addParameter('requestHash', requestHash);
        request.addParameter('recordId', String.valueOf(recordId));
        RestContext.request = request;
        RestContext.response = new RestResponse();
        FCOSNominationFilingRest.get();
        System.assertEquals(status, RestContext.response.statusCode, RestContext.response.responseBody.toString());
        return (Map<String,Object>)JSON.deserializeUntyped(RestContext.response.responseBody.toString());
    }

    private static Map<String,Object> postRequest(FCOSNominationFilingRest.RequestInput input, Integer status) {
        RestRequest request = new RestRequest();
        request.requestURI = BRIDGE;
        request.httpMethod = 'POST';
        request.requestBody = Blob.valueOf(JSON.serialize(input));
        RestContext.request = request;
        RestContext.response = new RestResponse();
        FCOSNominationFilingRest.post();
        String diagnostic = FCOSNominationFilingRest.postTestFailure;
        System.assertEquals(status, RestContext.response.statusCode, diagnostic == null ? 'Filing REST status' : diagnostic);
        Map<String,Object> payload = (Map<String,Object>)JSON.deserializeUntyped(RestContext.response.responseBody.toString());
        if (status == 409) {
            System.assertEquals('FCOS_FILING_ROLLED_BACK', payload.get('errorCode'));
            System.assertEquals('FCOS_FILING_ROLLED_BACK', payload.get('code'));
        }
        return payload;
    }

    private static Integer documentCount() {
        return [SELECT COUNT() FROM ContentDocument WITH SYSTEM_MODE];
    }

    private static Set<Id> actorOwnedDocuments(Id actorId) {
        return new Map<Id,ContentDocument>([SELECT Id FROM ContentDocument WHERE OwnerId = :actorId WITH SYSTEM_MODE]).keySet();
    }

    private static void assertNoFiling(Id recordId, Integer documents, String status) {
        System.assertEquals(documents, documentCount());
        System.assertEquals(0, [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId = :recordId WITH SYSTEM_MODE]);
        System.assertEquals(0, [SELECT COUNT() FROM FCOS_Nomination_Filing__c WHERE Nomination__c = :recordId WITH SYSTEM_MODE]);
        System.assertEquals(status, [SELECT Received__c FROM Nomination__c WHERE Id = :recordId WITH SYSTEM_MODE].Received__c);
    }

    @IsTest static void pilotRefusesMissingExpiredAmbiguousAndForeignEnrollment() {
        User actor = pilotActor(true);
        Nomination__c target = fixtureNomination('Buyer');
        Nomination__c unrelated = fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput input = intent(target, 'NOM B', 'pilot.pdf', PILOT_BYTES, 'pilot-scope');
        input.salesforceUserId = actor.Id;
        Integer documents = documentCount();
        System.runAs(actor) { postRequest(input,409); }
        insert enrollment(target.Id, actor.Id, input.file.sha256, System.now().addMinutes(-1));
        System.runAs(actor) { postRequest(input,409); }

        FCOS_NomB_Pilot_Scope__c scope = enrollment(target.Id, UserInfo.getUserId(), input.file.sha256, System.now().addMinutes(5));
        insert scope;
        System.runAs(actor) { postRequest(input,409); }
        scope.Actor_Id__c = String.valueOf(actor.Id);
        scope.Organization_Id__c = '00D000000000001AAA';
        update scope;
        System.runAs(actor) { postRequest(input,409); }
        scope.Organization_Id__c = UserInfo.getOrganizationId();
        scope.Expires_At__c = System.now().addMinutes(16);
        update scope;
        System.runAs(actor) { postRequest(input,409); }
        scope.Expires_At__c = System.now().addMinutes(5);
        update scope;
        insert enrollment(unrelated.Id, actor.Id, input.file.sha256, System.now().addMinutes(5));
        System.runAs(actor) {
            snapshotRequest(target.Id, 'NOM B', actor.Id, 200);
            snapshotRequest(unrelated.Id, 'NOM B', actor.Id, 200);
        }
        insert enrollment(target.Id, actor.Id, input.file.sha256, System.now().addMinutes(5));
        System.runAs(actor) {
            postRequest(input,409);
            snapshotRequest(target.Id, 'NOM B', actor.Id, 403);
            snapshotRequest(unrelated.Id, 'NOM B', actor.Id, 200);
        }
        assertNoFiling(target.Id, documents, '🔴');
        assertNoFiling(unrelated.Id, documents, '🔴');
    }

    @IsTest static void pilotRejectsWrongActorPermissionDestinationAndScopeEdits() {
        User actor = pilotActor(true);
        User denied = pilotActor(false);
        Nomination__c target = fixtureNomination('Buyer');
        Nomination__c unrelated = fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput input = intent(target, 'NOM B', 'pilot.pdf', PILOT_BYTES, 'pilot-actor');
        Integer documents = documentCount();
        insert enrollment(target.Id, denied.Id, input.file.sha256, System.now().addMinutes(5));
        FCOS_NomB_Pilot_Scope__c scope = enrollment(target.Id, actor.Id, input.file.sha256, System.now().addMinutes(5));
        insert scope;
        scope = [SELECT Expires_At__c FROM FCOS_NomB_Pilot_Scope__c WHERE Id = :scope.Id WITH SYSTEM_MODE];
        input.salesforceUserId = denied.Id;
        System.runAs(denied) {
            System.assert(!FeatureManagement.checkPermission('FCOS_Nomination_Filing'));
            postRequest(input,409);
            snapshotRequest(target.Id, 'NOM B', denied.Id, 403);
        }
        System.runAs(actor) {
            System.assert(FeatureManagement.checkPermission('FCOS_Nomination_Filing'));
            postRequest(input,409);
            snapshotRequest(target.Id, 'NOM B', denied.Id, 403);
            input.salesforceUserId = actor.Id;
            input.destination.recordId = unrelated.Id;
            postRequest(input,409);
            snapshotRequest(unrelated.Id, 'NOM B', actor.Id, 403);
            input.destination.recordId = target.Id;
            input.destination.slot = 'Others';
            postRequest(input,409);
            snapshotRequest(target.Id, 'Others', actor.Id, 403);
            input.destination.slot = 'NOM B';
            snapshotRequest(target.Id, 'NOM B', actor.Id, 200);
            System.assert(!Schema.sObjectType.FCOS_NomB_Pilot_Scope__c.isUpdateable());
            Boolean scopeEditDenied;
            try {
                Database.SaveResult edit = Database.update(new FCOS_NomB_Pilot_Scope__c(
                    Id=scope.Id, Expires_At__c=System.now().addMinutes(4)), false, AccessLevel.USER_MODE);
                scopeEditDenied = !edit.isSuccess();
            } catch (DmlException accessDenied) {
                scopeEditDenied = true;
            }
            System.assert(scopeEditDenied, 'The pilot cannot edit the independent enrollment');
            snapshotRequest(target.Id, 'NOM B', actor.Id, 200);
        }
        FCOS_NomB_Pilot_Scope__c unchanged = [SELECT CreatedById, LastModifiedById, Expires_At__c
            FROM FCOS_NomB_Pilot_Scope__c WHERE Id = :scope.Id WITH SYSTEM_MODE];
        System.assertEquals(scope.Expires_At__c, unchanged.Expires_At__c);
        System.assert(FCOSNominationFilingRest.hasIndependentScopeProvenance(actor.Id, unchanged.CreatedById, unchanged.LastModifiedById));
        System.assert(!FCOSNominationFilingRest.hasIndependentScopeProvenance(actor.Id, actor.Id, unchanged.LastModifiedById));
        System.assert(!FCOSNominationFilingRest.hasIndependentScopeProvenance(actor.Id, unchanged.CreatedById, actor.Id));
        assertNoFiling(target.Id, documents, '🔴');
        assertNoFiling(unrelated.Id, documents, '🔴');
    }

    @IsTest static void pilotRejectsSubstitutedBytesMimeDigestAndSnapshot() {
        User actor = pilotActor(true);
        Nomination__c target = fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput input = intent(target, 'NOM B', 'pilot.pdf', PILOT_BYTES, 'pilot-tamper');
        input.salesforceUserId = actor.Id;
        Integer documents = documentCount();
        String approved = input.file.sha256;
        String approvedBase64 = input.file.base64;
        insert enrollment(target.Id, actor.Id, approved, System.now().addMinutes(5));
        System.runAs(actor) {
            input.file.sha256 = EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256',Blob.valueOf('%PDF-other')));
            postRequest(input,409);
            System.assert(FCOSNominationFilingRest.postTestFailure.contains('PILOT_FILE_NOT_ENROLLED'));
            input.file.sha256 = approved;
            input.file.base64 = EncodingUtil.base64Encode(Blob.valueOf(PILOT_BYTES.replace('scoped', 'shared')));
            postRequest(input,409);
            System.assert(FCOSNominationFilingRest.postTestFailure.contains('FILE_CHANGED'));
            input.file.base64 = approvedBase64;
            input.file.mime = 'image/png';
            postRequest(input,409);
            input.file.mime = 'application/pdf';
            input.expectedSnapshot = input.requestHash;
            postRequest(input,409);
            System.assert(FCOSNominationFilingRest.postTestFailure.contains('SLOT_CHANGED'));
        }
        assertNoFiling(target.Id, documents, '🔴');
    }

    @IsTest static void pilotFilesOnlyEnrolledBytesOnceAndReplaysOriginalReceipt() {
        User actor = pilotActor(true);
        User other = pilotActor(true);
        Nomination__c target = fixtureNomination('Buyer');
        Nomination__c unrelated = fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput input = intent(target, 'NOM B', 'pilot.pdf', PILOT_BYTES, 'pilot-file');
        FCOSNominationFilingRest.RequestInput second = intent(target, 'NOM B', 'pilot.pdf', PILOT_BYTES, 'pilot-second');
        input.salesforceUserId = actor.Id;
        second.salesforceUserId = actor.Id;
        FCOS_NomB_Pilot_Scope__c firstScope = enrollment(target.Id, actor.Id, input.file.sha256, System.now().addMinutes(5));
        insert firstScope;
        insert enrollment(target.Id, other.Id, input.file.sha256, System.now().addMinutes(5));
        Set<Id> ownerDocumentsBefore;
        Id documentId;
        Id versionId;
        Test.startTest();
        System.runAs(actor) {
            ownerDocumentsBefore = actorOwnedDocuments(actor.Id);
            System.assert(FeatureManagement.checkPermission('FCOS_Nomination_Filing'));
            System.assert(!Schema.sObjectType.Account.isAccessible());
            System.assert(!Schema.sObjectType.Nomination__c.isAccessible() && !Schema.sObjectType.Nomination__c.isUpdateable());
            System.assert(!Schema.sObjectType.STEM__c.isAccessible());
            System.assert(!Schema.sObjectType.FCOS_Nomination_Filing__c.isAccessible());
            System.assert(!ContextManager.skipTriggers && !ContextManager.avoidNominationFiring);
            System.assertEquals(null, receiptRequest(input.requestKey, 200));
            Map<String,Object> before = snapshotRequest(target.Id, 'NOM B', actor.Id, 200);
            System.assertEquals(input.expectedSnapshot, before.get('fingerprint'));
            System.assertEquals('🔴', before.get('receivedStatus'));
            System.assertEquals(null, before.get('documentId'));
            Map<String,Object> first = postRequest(input,200);
            Map<String,Object> receipt = (Map<String,Object>)first.get('receipt');
            Map<String,Object> after = (Map<String,Object>)first.get('snapshot');
            documentId = (Id)(String)receipt.get('contentDocumentId');
            versionId = (Id)(String)receipt.get('contentVersionId');
            System.assertEquals(input.file.sha256, receipt.get('sha256'));
            System.assertEquals(input.file.name, receipt.get('fileName'));
            System.assertEquals(input.file.size, receipt.get('size'));
            System.assertEquals('🟢', receipt.get('receivedStatus'));
            System.assertEquals(true, receipt.get('receivedVerified'));
            System.assertEquals(true, receipt.get('slotVerified'));
            System.assertEquals(1, receipt.get('versionNumber'));
            System.assertEquals(String.valueOf(actor.Id), receipt.get('salesforceUserId'));
            System.assertEquals(String.valueOf(target.Id), receipt.get('recordId'));
            System.assertEquals(after.get('fingerprint'), receipt.get('snapshotFingerprint'));
            System.assertEquals(after, snapshotRequest(target.Id, 'NOM B', actor.Id, 200));
            System.assertEquals(receipt, ((Map<String,Object>)receiptRequest(input.requestKey,200).get('receipt')));
            System.assertEquals(receipt, ((Map<String,Object>)postRequest(input,200).get('receipt')));
            postRequest(second,409);
            System.assert(FCOSNominationFilingRest.postTestFailure.contains('PILOT_DESTINATION_ALREADY_USED'));
            System.assertEquals(0, Limits.getEmailInvocations());
            System.assertEquals(0, Limits.getQueueableJobs());
            System.assertEquals(0, Limits.getFutureCalls());
            System.assertEquals(0, Limits.getCallouts());
        }
        System.runAs(other) {
            System.assert(FeatureManagement.checkPermission('FCOS_Nomination_Filing'));
            System.assertEquals(null, receiptRequest(input.requestKey,200));
            snapshotRequest(target.Id, 'NOM B', other.Id, 403);
        }
        Test.stopTest();
        System.assertEquals('🟢', [SELECT Received__c FROM Nomination__c WHERE Id = :target.Id WITH SYSTEM_MODE].Received__c);
        System.assert(!ownerDocumentsBefore.contains(documentId), 'The receipt identifies a new document');
        System.runAs(actor) {
            Set<Id> ownerDocumentsAfter = actorOwnedDocuments(actor.Id);
            System.assert(ownerDocumentsAfter.containsAll(ownerDocumentsBefore), 'Prior documents remain');
            System.assert(ownerDocumentsAfter.contains(documentId), 'The original receipt document remains');
            System.assertEquals(ownerDocumentsBefore.size() + 1, ownerDocumentsAfter.size(), 'No duplicate or orphaned document');
            ContentDocument document = [SELECT OwnerId, LatestPublishedVersionId FROM ContentDocument
                WHERE Id = :documentId WITH SYSTEM_MODE];
            System.assertEquals(actor.Id, document.OwnerId);
            System.assertEquals(versionId, document.LatestPublishedVersionId);
            List<ContentVersion> versions = [SELECT Id, FirstPublishLocationId, VersionData, Title, PathOnClient, VersionNumber
                FROM ContentVersion WHERE ContentDocumentId = :documentId WITH SYSTEM_MODE];
            System.assertEquals(1, versions.size());
            System.assertEquals(versionId, versions[0].Id);
            System.assertEquals(actor.Id, versions[0].FirstPublishLocationId);
            System.assertEquals(PILOT_BYTES, versions[0].VersionData.toString());
            System.assertEquals('FCOSFILINGBuyer - NOM B.pdf', versions[0].Title);
            System.assertEquals(input.file.name, versions[0].PathOnClient);
            System.assertEquals('1', versions[0].VersionNumber);
            System.assertEquals(0, [SELECT COUNT() FROM ContentDistribution WHERE ContentDocumentId = :documentId WITH SYSTEM_MODE]);
            Integer nominationLinks = 0;
            for (ContentDocumentLink link : [SELECT LinkedEntityId, ShareType, Visibility FROM ContentDocumentLink
                WHERE ContentDocumentId = :documentId WITH SYSTEM_MODE]) {
                if (link.LinkedEntityId == target.Id) {
                    nominationLinks++;
                    System.assertEquals('V', link.ShareType);
                    System.assertEquals('AllUsers', link.Visibility);
                } else {
                    System.assertEquals(actor.Id, link.LinkedEntityId);
                }
            }
            System.assertEquals(1, nominationLinks);
        }
        List<FCOS_Nomination_Filing__c> stored = [SELECT Actor__c, Request_Key__c, Slot__c
            FROM FCOS_Nomination_Filing__c WHERE Nomination__c = :target.Id WITH SYSTEM_MODE];
        System.assertEquals(1, stored.size());
        System.assertEquals(actor.Id, stored[0].Actor__c);
        System.assertEquals(input.requestKey, stored[0].Request_Key__c);
        System.assertEquals('NOM B', stored[0].Slot__c);
        firstScope.Expires_At__c = System.now().addMinutes(-1);
        update firstScope;
        System.runAs(actor) {
            receiptRequest(input.requestKey, 403);
            snapshotRequest(target.Id, 'NOM B', actor.Id, 403);
            Integer dmlBefore = Limits.getDmlStatements();
            System.assertEquals(new Map<String,Object>{'committed' => true},
                receiptStatusRequest(input.requestKey, input.requestHash, target.Id, 200));
            System.assertEquals(new Map<String,Object>{'committed' => false},
                receiptStatusRequest(input.requestKey, second.requestHash, target.Id, 200));
            System.assertEquals(new Map<String,Object>{'committed' => false},
                receiptStatusRequest(second.requestKey, input.requestHash, target.Id, 200));
            System.assertEquals(new Map<String,Object>{'committed' => false},
                receiptStatusRequest(input.requestKey, input.requestHash, unrelated.Id, 200));
            receiptStatusRequest('invalid', input.requestHash, target.Id, 403);
            receiptStatusRequest(input.requestKey, input.requestHash, actor.Id, 403);
            System.assertEquals(dmlBefore, Limits.getDmlStatements());
            postRequest(input, 409);
        }
        System.runAs(other) {
            System.assertEquals(new Map<String,Object>{'committed' => false},
                receiptStatusRequest(input.requestKey, input.requestHash, target.Id, 200));
        }
        delete firstScope;
        System.runAs(actor) {
            System.assertEquals(new Map<String,Object>{'committed' => true},
                receiptStatusRequest(input.requestKey, input.requestHash, target.Id, 200));
            receiptRequest(input.requestKey, 403);
        }
    }

    @IsTest static void pilotAcceptsTwoSeparatelyEnrolledPdfDigestsWithoutSwappingDestinations() {
        User actor = pilotActor(true);
        Nomination__c bodyTarget = fixtureNomination('Buyer');
        Nomination__c attachmentTarget = fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput body = intent(bodyTarget, 'NOM B', 'body.pdf', PILOT_BYTES, 'pilot-email-body');
        FCOSNominationFilingRest.RequestInput attachment = intent(attachmentTarget, 'NOM B', 'attachment.pdf',
            '%PDF-distinct synthetic Outlook attachment', 'pilot-attachment');
        body.salesforceUserId = actor.Id;
        attachment.salesforceUserId = actor.Id;
        Datetime expires = System.now().addMinutes(5);
        insert new List<FCOS_NomB_Pilot_Scope__c>{
            enrollment(bodyTarget.Id, actor.Id, body.file.sha256, expires),
            enrollment(attachmentTarget.Id, actor.Id, attachment.file.sha256, expires)
        };

        FCOSNominationFilingRest.FileInput enrolledAttachment = attachment.file;
        Test.startTest();
        System.runAs(actor) {
            attachment.file = body.file;
            postRequest(attachment, 409);
            System.assert(FCOSNominationFilingRest.postTestFailure.contains('PILOT_FILE_NOT_ENROLLED'));
            attachment.file = enrolledAttachment;
            Map<String,Object> bodyReceipt = (Map<String,Object>)postRequest(body, 200).get('receipt');
            Map<String,Object> attachmentReceipt = (Map<String,Object>)postRequest(attachment, 200).get('receipt');
            System.assertEquals(String.valueOf(bodyTarget.Id), bodyReceipt.get('recordId'));
            System.assertEquals(String.valueOf(attachmentTarget.Id), attachmentReceipt.get('recordId'));
            System.assertEquals(body.file.sha256, bodyReceipt.get('sha256'));
            System.assertEquals(attachment.file.sha256, attachmentReceipt.get('sha256'));
            System.assertNotEquals(bodyReceipt.get('contentDocumentId'), attachmentReceipt.get('contentDocumentId'));
        }
        Test.stopTest();
    }

    @IsTest static void pilotRollsBackFileLinkAndStatusWhenGuardedReceiptInsertFails() {
        User actor = pilotActor(true);
        Nomination__c target = fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput input = intent(target, 'NOM B', 'pilot.pdf', PILOT_BYTES, 'pilot-rollback');
        input.salesforceUserId = actor.Id;
        insert enrollment(target.Id, actor.Id, input.file.sha256, System.now().addMinutes(5));
        // Force the unique receipt insert to fail after the file, link, and Received update.
        FCOSNominationFilingRest.writingReceipt = true;
        try {
            Database.insert(new FCOS_Nomination_Filing__c(Request_Key__c=input.requestKey, Result__c='{}'), AccessLevel.SYSTEM_MODE);
        }
        finally { FCOSNominationFilingRest.writingReceipt = false; }
        Integer documents = documentCount();
        System.runAs(actor) {
            Set<Id> ownerDocuments = actorOwnedDocuments(actor.Id);
            Integer ownerVersions = [SELECT COUNT() FROM ContentVersion WHERE CreatedById = :actor.Id WITH SYSTEM_MODE];
            postRequest(input,409);
            System.assert(FCOSNominationFilingRest.postTestFailure.contains('DUPLICATE_VALUE'), FCOSNominationFilingRest.postTestFailure);
            System.assertEquals(null, receiptRequest(input.requestKey,200));
            System.assertEquals(ownerDocuments, actorOwnedDocuments(actor.Id), 'Rollback leaves no actor-owned document');
            System.assertEquals(ownerVersions, [SELECT COUNT() FROM ContentVersion WHERE CreatedById = :actor.Id WITH SYSTEM_MODE]);
        }
        assertNoFiling(target.Id, documents, '🔴');
    }

    @IsTest static void pilotRejectsOccupiedSlotEvenWhenTheActorHasNoFileAccess() {
        User actor = pilotActor(true);
        Nomination__c target = fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput input = intent(target, 'NOM B', 'pilot.pdf', PILOT_BYTES, 'pilot-occupied');
        input.salesforceUserId = actor.Id;
        insert enrollment(target.Id, actor.Id, input.file.sha256, System.now().addMinutes(5));
        ContentVersion existing = new ContentVersion(Title='FCOSFILINGBuyer - NOM B.pdf', PathOnClient='original.pdf',
            VersionData=Blob.valueOf('%PDF-authored by staff'));
        insert existing;
        Id docId = [SELECT ContentDocumentId FROM ContentVersion WHERE Id=:existing.Id].ContentDocumentId;
        insert new ContentDocumentLink(ContentDocumentId=docId, LinkedEntityId=target.Id, ShareType='V', Visibility='AllUsers');
        Integer documents = documentCount();
        System.runAs(actor) {
            System.assertEquals(0, [SELECT COUNT() FROM ContentVersion WHERE Id = :existing.Id WITH USER_MODE]);
            postRequest(input,409);
            System.assert(FCOSNominationFilingRest.postTestFailure.contains('PILOT_DESTINATION_ALREADY_USED'), FCOSNominationFilingRest.postTestFailure);
            snapshotRequest(target.Id, 'NOM B', actor.Id, 403);
        }
        System.assertEquals(documents, documentCount());
        System.assertEquals(1, [SELECT COUNT() FROM ContentDocumentLink WHERE LinkedEntityId = :target.Id WITH SYSTEM_MODE]);
        System.assertEquals(1, [SELECT COUNT() FROM ContentVersion WHERE ContentDocumentId = :docId WITH SYSTEM_MODE]);
        System.assertEquals(0, [SELECT COUNT() FROM FCOS_Nomination_Filing__c WHERE Nomination__c = :target.Id WITH SYSTEM_MODE]);
        System.assertEquals('🔴', [SELECT Received__c FROM Nomination__c WHERE Id = :target.Id WITH SYSTEM_MODE].Received__c);
    }

    @IsTest static void pilotRejectsIneligibleRoleAndNonRedStatusBeforeCreatingFile() {
        User actor = pilotActor(true);
        Nomination__c buyer = fixtureNomination('Buyer');
        Nomination__c supplier = fixtureNomination('Supplier');
        FCOSNominationFilingRest.RequestInput wrongStatus = intent(buyer, 'NOM B', 'pilot.pdf', PILOT_BYTES, 'pilot-status');
        wrongStatus.salesforceUserId = actor.Id;
        FCOSNominationFilingRest.RequestInput wrongRole = intent(supplier, 'CON S', 'pilot.pdf', PILOT_BYTES, 'pilot-role');
        wrongRole.salesforceUserId = actor.Id;
        wrongRole.destination.slot = 'NOM B';
        update new Nomination__c(Id=buyer.Id, Received__c='🟡');
        insert new List<FCOS_NomB_Pilot_Scope__c>{
            enrollment(buyer.Id, actor.Id, wrongStatus.file.sha256, System.now().addMinutes(5)),
            enrollment(supplier.Id, actor.Id, wrongRole.file.sha256, System.now().addMinutes(5))
        };
        Integer documents = documentCount();
        System.runAs(actor) {
            postRequest(wrongRole,409);
            System.assert(FCOSNominationFilingRest.postTestFailure.contains('INELIGIBLE_NOMINATION'), FCOSNominationFilingRest.postTestFailure);
            System.assertEquals('🟡', snapshotRequest(buyer.Id, 'NOM B', actor.Id, 200).get('receivedStatus'));
            postRequest(wrongStatus,409);
            System.assert(FCOSNominationFilingRest.postTestFailure.contains('PILOT_DESTINATION_ALREADY_USED'), FCOSNominationFilingRest.postTestFailure);
        }
        assertNoFiling(buyer.Id, documents, '🟡');
        assertNoFiling(supplier.Id, documents, '🔴');
    }

}
