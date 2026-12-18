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

    private static FCOS_NomB_Pilot_Scope__c enrollment(Id recordId, String digest, Datetime expiry) {
        return new FCOS_NomB_Pilot_Scope__c(
            Organization_Id__c = UserInfo.getOrganizationId(), Actor_Id__c = UserInfo.getUserId(),
            Nomination_Id__c = String.valueOf(recordId), File_SHA256__c = digest, Expires_At__c = expiry
        );
    }

    private static void assertPilotRefused(Id recordId, String slot, FCOSNominationFilingRest.FileInput file) {
        try {
            FCOSNominationFilingRest.requirePilotFile(recordId, slot, file);
        } catch (Exception expected) {
            System.assert(expected.getMessage().startsWith('PILOT_'), expected.getMessage());
            return;
        }
        System.assert(false, 'The non-enrolled pilot request was accepted');
    }

    @IsTest static void pilotRefusesMissingExpiredAmbiguousAndForeignEnrollment() {
        Nomination__c nomination = fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput request = intent(nomination, 'NOM B', 'pilot.pdf', '%PDF-pilot', 'pilot-scope');
        assertPilotRefused(nomination.Id, 'NOM B', request.file);
        insert enrollment(nomination.Id, request.file.sha256, System.now().addMinutes(-1));
        assertPilotRefused(nomination.Id, 'NOM B', request.file);
        FCOS_NomB_Pilot_Scope__c active = enrollment(nomination.Id, request.file.sha256, System.now().addMinutes(5));
        active.Actor_Id__c = '005000000000001AAA';
        insert active;
        assertPilotRefused(nomination.Id, 'NOM B', request.file);
        active.Actor_Id__c = UserInfo.getUserId();
        active.Organization_Id__c = '00D000000000001AAA';
        update active;
        assertPilotRefused(nomination.Id, 'NOM B', request.file);
        active.Organization_Id__c = UserInfo.getOrganizationId();
        active.Expires_At__c = System.now().addMinutes(16);
        update active;
        assertPilotRefused(nomination.Id, 'NOM B', request.file);
        active.Expires_At__c = System.now().addMinutes(5);
        update active;
        assertPilotRefused(nomination.Id, 'Others', request.file);
        insert enrollment(nomination.Id, request.file.sha256, System.now().addMinutes(5));
        assertPilotRefused(nomination.Id, 'NOM B', request.file);
    }

    @IsTest static void pilotFilesOnlyEnrolledBytesOnceAndReplaysOriginalReceipt() {
        Nomination__c nomination = fixtureNomination('Buyer');
        FCOSNominationFilingRest.RequestInput request = intent(nomination, 'NOM B', 'pilot.pdf', '%PDF-pilot', 'pilot-file');
        insert enrollment(nomination.Id, request.file.sha256, System.now().addMinutes(5));
        FCOSNominationFilingRest.RequestInput changed = intent(nomination, 'NOM B', 'pilot.pdf', '%PDF-changed', 'pilot-changed');
        assertPilotRefused(nomination.Id, 'NOM B', changed.file);
        Map<String,Object> first = FCOSNominationFilingRest.commitAuthorizedFile(request, true);
        Map<String,Object> replay = FCOSNominationFilingRest.commitAuthorizedFile(request, true);
        Map<String,Object> receipt = (Map<String,Object>)first.get('receipt');
        System.assertEquals(receipt.get('contentVersionId'), ((Map<String,Object>)replay.get('receipt')).get('contentVersionId'));
        System.assertEquals(1, [SELECT COUNT() FROM FCOS_Nomination_Filing__c WHERE Nomination__c = :nomination.Id WITH SYSTEM_MODE]);
        FCOSNominationFilingRest.RequestInput second = intent(nomination, 'NOM B', 'pilot.pdf', '%PDF-pilot', 'pilot-second');
        try {
            FCOSNominationFilingRest.commitAuthorizedFile(second, true);
            System.assert(false, 'The used pilot slot accepted a second request');
        } catch (Exception expected) {
            System.assertEquals('PILOT_DESTINATION_ALREADY_USED', expected.getMessage());
        }
    }

}