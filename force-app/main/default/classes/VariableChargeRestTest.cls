@IsTest
private class VariableChargeRestTest {
    @TestSetup
    static void makeData() {
        TestDataFactory.prepareDataForVariableChargeReadiness();
    }

    private static Map<String, Id> prepareRequiredSupplier() {
        STEM__c stem = [SELECT Id FROM STEM__c LIMIT 1];
        STEM_Line_Item__c line = [
            SELECT Id, Original_Supplier__c
            FROM STEM_Line_Item__c
            WHERE STEM__c = :stem.Id AND Cancelled__c = false
            LIMIT 1
        ];
        ContextManager.skipTriggers = true;
        try {
            update new STEM__c(
                Id = stem.Id,
                Delivery_Date__c = Date.today().addDays(-1),
                Variable_Charges_Confirmed__c = false
            );
            update new Account(Id = line.Original_Supplier__c, Is_Agent__c = true);
        } finally {
            ContextManager.skipTriggers = false;
        }
        STEM_Variable_Charge_Supplier__c stage = new STEM_Variable_Charge_Supplier__c(
            STEM__c = stem.Id,
            Supplier__c = line.Original_Supplier__c,
            Manual_Review_Required__c = false,
            Supplier_Status__c = 'Pending'
        );
        insert stage;
        return new Map<String, Id>{
            'stem' => stem.Id,
            'supplier' => line.Original_Supplier__c,
            'stage' => stage.Id
        };
    }

    private static String iso(Datetime value) {
        return value.formatGmt('yyyy-MM-dd\'T\'HH:mm:ss.SSS\'Z\'');
    }

    private static String restIso(Datetime value) {
        return value.formatGmt('yyyy-MM-dd\'T\'HH:mm:ss.SSS+0000');
    }

    private static void approveBothSidesDirectly(Map<String, Id> ids) {
        STEM_Variable_Charge_Supplier__c stage = [
            SELECT Id, Supplier_Status__c, Verified_At__c, Verified_By_Email__c,
                Reviewed_Source_Fingerprint__c, Buyer_Charge_Status__c,
                Buyer_Charge_Confirmed_At__c, Buyer_Charge_Confirmed_By_Email__c,
                Buyer_Charge_Reviewed_Source_Fingerprint__c
            FROM STEM_Variable_Charge_Supplier__c
            WHERE Id = :ids.get('stage')
        ];
        stage.Supplier_Status__c = 'Verified';
        stage.Verified_At__c = System.now();
        stage.Verified_By_Email__c = 'supplier.trader@example.com';
        stage.Reviewed_Source_Fingerprint__c = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
        stage.Buyer_Charge_Status__c = 'Verified';
        stage.Buyer_Charge_Confirmed_At__c = System.now();
        stage.Buyer_Charge_Confirmed_By_Email__c = 'buyer.trader@example.com';
        stage.Buyer_Charge_Reviewed_Source_Fingerprint__c = 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
        update stage;
        ContextManager.skipTriggers = true;
        try {
            update new STEM__c(Id = ids.get('stem'), Variable_Charges_Confirmed__c = true);
        } finally {
            ContextManager.skipTriggers = false;
        }
    }

    private static void request(String method, String suffix, Object body) {
        RestRequest request = new RestRequest();
        request.httpMethod = method;
        request.requestUri = '/services/apexrest/fcos/variable-charges/' + suffix;
        if (body != null) request.requestBody = Blob.valueOf(JSON.serialize(body));
        RestContext.request = request;
        RestContext.response = new RestResponse();
    }

    @IsTest
    static void supplierActionUsesTheCanonicalGate() {
        Map<String, Id> ids = prepareRequiredSupplier();
        STEM__c stem = [SELECT LastModifiedDate FROM STEM__c WHERE Id = :ids.get('stem')];
        STEM_Variable_Charge_Supplier__c stage = [
            SELECT LastModifiedDate
            FROM STEM_Variable_Charge_Supplier__c
            WHERE Id = :ids.get('stage')
        ];
        VariableChargeRest.RequestBody supplierBody = new VariableChargeRest.RequestBody();
        supplierBody.stemId = String.valueOf(ids.get('stem'));
        supplierBody.supplierId = String.valueOf(ids.get('supplier'));
        supplierBody.verifierEmail = 'gm@example.com';
        supplierBody.expectedFingerprint = VariableChargeInvoiceReadinessService.supplierFingerprint(
            ids.get('stem'), ids.get('supplier')
        );
        supplierBody.expectedStageLastModifiedAt = restIso(stage.LastModifiedDate);
        supplierBody.expectedStemLastModifiedAt = restIso(stem.LastModifiedDate);
        supplierBody.gmOverrideReason = 'Test GM override';
        request(
            'POST',
            String.valueOf(ids.get('stem')) + '/supplier/' + String.valueOf(ids.get('supplier')) + '/verify',
            supplierBody
        );

        Test.startTest();
        VariableChargeRest.ResponseBody verified = VariableChargeRest.post();
        Test.stopTest();
        System.assertEquals('Verified', verified.supplierStatus);
        System.assertEquals(String.valueOf(ids.get('supplier')), verified.supplierId);
    }

    @IsTest
    static void legacyBuyerActionRequiresPairedRefresh() {
        Map<String, Id> ids = prepareRequiredSupplier();
        STEM_Variable_Charge_Supplier__c stage = [
            SELECT Id, STEM__c, Supplier__c
            FROM STEM_Variable_Charge_Supplier__c
            WHERE Id = :ids.get('stage')
        ];
        stage.Supplier_Status__c = 'Verified';
        stage.Verified_At__c = System.now();
        stage.Verified_By_Email__c = 'supplier.trader@example.com';
        stage.Reviewed_Source_Fingerprint__c = VariableChargeInvoiceReadinessService.supplierFingerprint(
            ids.get('stem'), ids.get('supplier')
        );
        update stage;

        STEM__c stem = [SELECT LastModifiedDate FROM STEM__c WHERE Id = :ids.get('stem')];
        VariableChargeRest.RequestBody buyerBody = new VariableChargeRest.RequestBody();
        buyerBody.expectedStemLastModifiedAt = iso(stem.LastModifiedDate);
        request('POST', String.valueOf(ids.get('stem')) + '/buyer/confirm', buyerBody);
        Test.startTest();
        VariableChargeRest.ResponseBody rejected = VariableChargeRest.post();
        System.assertEquals(409, RestContext.response.statusCode);
        System.assertEquals(false, rejected.success);
        System.assert(rejected.message.contains('Refresh FCOS'));
        Test.stopTest();
    }

    @IsTest
    static void buyerSideCanConfirmBeforeSupplierCost() {
        Map<String, Id> ids = prepareRequiredSupplier();
        STEM__c stem = [SELECT LastModifiedDate FROM STEM__c WHERE Id = :ids.get('stem')];
        STEM_Variable_Charge_Supplier__c stage = [
            SELECT LastModifiedDate FROM STEM_Variable_Charge_Supplier__c WHERE Id = :ids.get('stage')
        ];
        VariableChargeRest.RequestBody body = new VariableChargeRest.RequestBody();
        body.stemId = String.valueOf(ids.get('stem'));
        body.supplierId = String.valueOf(ids.get('supplier'));
        body.verifierEmail = 'supplier.trader@example.com';
        String stable = VariableChargeInvoiceReadinessService.buyerChargeFingerprint(ids.get('stem'), ids.get('supplier'));
        body.expectedBuyerFingerprint = VariableChargeInvoiceReadinessService.buyerChargeFingerprintForVersion(ids.get('stem'), ids.get('supplier'), '68.0');
        System.assertNotEquals(stable, body.expectedBuyerFingerprint);
        body.expectedStageLastModifiedAt = iso(stage.LastModifiedDate);
        body.expectedStemLastModifiedAt = iso(stem.LastModifiedDate);
        request('POST', String.valueOf(ids.get('stem')) + '/supplier/' + String.valueOf(ids.get('supplier')) + '/buyer-charge/confirm', body);

        Test.startTest();
        VariableChargeRest.ResponseBody confirmed = VariableChargeRest.post();
        Test.stopTest();
        System.assertEquals('Verified', confirmed.buyerChargeStatus);
        System.assertEquals('Pending', confirmed.supplierStatus);
        System.assertEquals(true, confirmed.buyerConfirmed);
        System.assertEquals(stable, confirmed.buyerFingerprint);
    }

    private static STEM_Line_Item__c useRecordedBdnDates(Map<String, Id> ids) {
        Date delivered = Date.valueOf(System.now().format('yyyy-MM-dd', 'Asia/Hong_Kong')).addDays(-2);
        List<STEM_Line_Item__c> lines = [
            SELECT Id FROM STEM_Line_Item__c WHERE STEM__c = :ids.get('stem') AND Cancelled__c = false
        ];
        ContextManager.skipTriggers = true;
        try {
            update new STEM__c(Id = ids.get('stem'), Delivery_Date__c = null);
            for (STEM_Line_Item__c line : lines) line.BDN_Delivery_Date__c = delivered;
            update lines;
        } finally {
            ContextManager.skipTriggers = false;
        }
        return lines[0];
    }

    @IsTest
    static void bothSidesCanConfirmUsingTheRecordedBdnDate() {
        Map<String, Id> ids = prepareRequiredSupplier();
        useRecordedBdnDates(ids);
        STEM__c stem = [SELECT LastModifiedDate FROM STEM__c WHERE Id = :ids.get('stem')];
        STEM_Variable_Charge_Supplier__c stage = [
            SELECT LastModifiedDate FROM STEM_Variable_Charge_Supplier__c WHERE Id = :ids.get('stage')
        ];
        VariableChargeRest.RequestBody body = new VariableChargeRest.RequestBody();
        body.sides = new List<String>{'cost', 'buyer_charge'};
        body.verifierEmail = 'trader@example.com';
        body.expectedCostFingerprint = VariableChargeInvoiceReadinessService.supplierFingerprint(ids.get('stem'), ids.get('supplier'));
        body.expectedBuyerFingerprint = VariableChargeInvoiceReadinessService.buyerChargeFingerprint(ids.get('stem'), ids.get('supplier'));
        body.expectedStemLastModifiedAt = iso(stem.LastModifiedDate);
        body.expectedStageLastModifiedAt = iso(stage.LastModifiedDate);
        request('POST', String.valueOf(ids.get('stem')) + '/supplier/' + String.valueOf(ids.get('supplier')) + '/confirm', body);

        Test.startTest();
        VariableChargeRest.ResponseBody confirmed = VariableChargeRest.post();

        System.assertEquals(true, confirmed.success, 'Both sides should confirm. Response: ' + confirmed.message);
        System.assertEquals('Verified', confirmed.supplierStatus);
        System.assertEquals('Verified', confirmed.buyerChargeStatus);
        System.assertEquals(true, confirmed.buyerConfirmed);
        System.assertEquals(null, [SELECT Delivery_Date__c FROM STEM__c WHERE Id = :ids.get('stem')].Delivery_Date__c);

        Test.stopTest();
    }

    @IsTest
    static void anotherInvoiceUserCanReadTheApprovedReviewWithoutReconfirming() {
        Map<String, Id> ids = prepareRequiredSupplier();
        Id stemId = ids.get('stem'), supplierId = ids.get('supplier');
        User reader = new User(LastName = 'Test Invoice Reader', Alias = 'invrdr',
            Email = 'invoice.reader@example.invalid', EmailEncodingKey = 'UTF-8',
            LanguageLocaleKey = 'en_US', LocaleSidKey = 'en_US',
            ProfileId = [SELECT Id FROM Profile WHERE Name = 'Sales Support' LIMIT 1].Id,
            TimeZoneSidKey = 'Asia/Hong_Kong', Username = 'invoice.reader.' + UserInfo.getOrganizationId()
                + '.' + DateTime.now().getTime() + '@example.invalid');
        // Model the authorized invoice reader, including the parent and cancellation
        // reads used by InvoiceControllerTest. All setup is local to this test.
        System.runAs(new User(Id = UserInfo.getUserId())) {
            insert reader;
            PermissionSet reads = new PermissionSet(Name = 'ChargeInvoiceReaderTest', Label = 'Charge Invoice Reader Test');
            insert reads;
            for (String objectName : new List<String>{'Account','STEM__c','STEM_Line_Item__c','STEM_Extra_Cost__c'}) {
                insert new ObjectPermissions(ParentId = reads.Id, SobjectType = objectName, PermissionsRead = true);
            }
            List<FieldPermissions> fields = new List<FieldPermissions>();
            for (String field : new List<String>{'STEM_Line_Item__c.Cancelled__c', 'STEM_Extra_Cost__c.Cancelled__c',
                'STEM_Line_Item__c.BDN_Delivery_Date__c'}) {
                fields.add(new FieldPermissions(ParentId = reads.Id, SobjectType = field.substringBefore('.'),
                    Field = field, PermissionsRead = true, PermissionsEdit = false));
            }
            insert fields;
            Id charges = [SELECT Id FROM PermissionSet WHERE Name = 'FCOS_Variable_Charges_User' LIMIT 1].Id;
            insert new List<PermissionSetAssignment>{
                new PermissionSetAssignment(AssigneeId = reader.Id, PermissionSetId = charges),
                new PermissionSetAssignment(AssigneeId = reader.Id, PermissionSetId = reads.Id)
            };
        }
        VariableChargeRest.RequestBody body = new VariableChargeRest.RequestBody();
        body.verifierEmail = 'trader@example.invalid';
        body.sides = new List<String>{'cost', 'buyer_charge'};
        body.expectedCostFingerprint = VariableChargeInvoiceReadinessService.supplierFingerprint(stemId, supplierId);
        body.expectedBuyerFingerprint = VariableChargeInvoiceReadinessService.buyerChargeFingerprint(stemId, supplierId);
        body.expectedStemLastModifiedAt = iso([SELECT LastModifiedDate FROM STEM__c WHERE Id = :stemId].LastModifiedDate);
        body.expectedStageLastModifiedAt = iso([SELECT LastModifiedDate FROM STEM_Variable_Charge_Supplier__c
            WHERE Id = :ids.get('stage')].LastModifiedDate);
        request('POST', stemId + '/supplier/' + supplierId + '/confirm', body);
        VariableChargeRest.ResponseBody confirmed = VariableChargeRest.post();
        System.assertEquals(true, confirmed.buyerConfirmed, 'Approval response: ' + confirmed.message);

        Test.startTest();
        System.runAs(reader) {
            request('GET', stemId + '/buyer-readiness', null);
            Integer writes = Limits.getDmlStatements();
            VariableChargeInvoiceReadinessService.assertFinalBuyerInvoiceAllowed(stemId);
            VariableChargeRest.ResponseBody result = VariableChargeRest.get();
            System.assertEquals(true, result.success, 'Readiness response: ' + result.message);
            System.assertEquals(true, result.buyerInvoiceReady, 'Buyer Invoice blocker: ' + result.message);
            System.assertEquals(String.valueOf(stemId), result.stemId);
            System.assertEquals(true, InvoiceController.getBuyerInvoiceTabReadiness(String.valueOf(stemId)).ready);
            System.assertEquals(writes, Limits.getDmlStatements(), 'Opening the invoice check must not change the review.');
        }
        Test.stopTest();
        STEM_Variable_Charge_Supplier__c saved = [SELECT Supplier_Status__c, Buyer_Charge_Status__c,
            Buyer_Charge_Confirmed_By_Email__c, Buyer_Charge_Revision__c FROM STEM_Variable_Charge_Supplier__c
            WHERE Id = :ids.get('stage')];
        System.assertEquals('Verified', saved.Supplier_Status__c);
        System.assertEquals('Verified', saved.Buyer_Charge_Status__c);
        System.assertEquals('trader@example.invalid', saved.Buyer_Charge_Confirmed_By_Email__c);
        System.assertEquals(confirmed.buyerChargeRevision, saved.Buyer_Charge_Revision__c);
    }

    @IsTest
    static void buyerReadinessRejectsStaleProofAndInvalidTargets() {
        Map<String, Id> ids = prepareRequiredSupplier();
        approveBothSidesDirectly(ids);
        Test.startTest();
        request('GET', ids.get('stem') + '/buyer-readiness', null);
        VariableChargeRest.ResponseBody stale = VariableChargeRest.get();
        System.assertEquals(true, stale.success);
        System.assertEquals(false, stale.buyerInvoiceReady);
        System.assertEquals(String.valueOf(ids.get('supplier')), stale.supplierId);
        System.assert(stale.message.contains('fingerprint'), stale.message);
        request('GET', ids.get('supplier') + '/buyer-readiness', null);
        System.assertEquals(false, VariableChargeRest.get().success);
        request('GET', ids.get('stem') + '/buyer-readiness/extra', null);
        System.assertEquals(false, VariableChargeRest.get().success);
        Test.stopTest();
    }

    @IsTest
    static void correctingBdnDateInvalidatesBothSidesWhenItSuppliesDeliveryEvidence() {
        Map<String, Id> ids = prepareRequiredSupplier();
        STEM_Line_Item__c line = useRecordedBdnDates(ids);
        approveBothSidesDirectly(ids);
        String costBefore = VariableChargeInvoiceReadinessService.supplierFingerprint(ids.get('stem'), ids.get('supplier'));
        String buyerBefore = VariableChargeInvoiceReadinessService.buyerChargeFingerprint(ids.get('stem'), ids.get('supplier'));

        Test.startTest();
        update new STEM_Line_Item__c(Id = line.Id, BDN_Delivery_Date__c = line.BDN_Delivery_Date__c.addDays(-1));
        Test.stopTest();

        System.assertNotEquals(costBefore, VariableChargeInvoiceReadinessService.supplierFingerprint(ids.get('stem'), ids.get('supplier')));
        System.assertNotEquals(buyerBefore, VariableChargeInvoiceReadinessService.buyerChargeFingerprint(ids.get('stem'), ids.get('supplier')));
        STEM_Variable_Charge_Supplier__c stage = [
            SELECT Supplier_Status__c, Buyer_Charge_Status__c, Reviewed_Source_Fingerprint__c, Buyer_Charge_Reviewed_Source_Fingerprint__c
            FROM STEM_Variable_Charge_Supplier__c WHERE Id = :ids.get('stage')
        ];
        System.assertEquals('Invalidated', stage.Supplier_Status__c);
        System.assertEquals('Invalidated', stage.Buyer_Charge_Status__c);
        System.assertEquals(null, stage.Reviewed_Source_Fingerprint__c);
        System.assertEquals(null, stage.Buyer_Charge_Reviewed_Source_Fingerprint__c);
        System.assertEquals(false, [SELECT Variable_Charges_Confirmed__c FROM STEM__c WHERE Id = :ids.get('stem')].Variable_Charges_Confirmed__c);
        request('GET', ids.get('stem') + '/buyer-readiness', null);
        VariableChargeRest.ResponseBody blocked = VariableChargeRest.get();
        System.assertEquals(true, blocked.success);
        System.assertEquals(false, blocked.buyerInvoiceReady);
        System.assertEquals(String.valueOf(ids.get('supplier')), blocked.supplierId);
        System.assert(blocked.message.contains('buyer charges in FCOS'), blocked.message);
    }

    @IsTest
    static void approvedSideCanReopenBeforeInvoiceCreation() {
        Map<String, Id> ids = prepareRequiredSupplier();
        approveBothSidesDirectly(ids);
        STEM__c stem = [SELECT LastModifiedDate FROM STEM__c WHERE Id = :ids.get('stem')];
        STEM_Variable_Charge_Supplier__c stage = [SELECT LastModifiedDate FROM STEM_Variable_Charge_Supplier__c WHERE Id = :ids.get('stage')];
        VariableChargeRest.RequestBody reopen = new VariableChargeRest.RequestBody();
        reopen.stemId = String.valueOf(ids.get('stem'));
        reopen.supplierId = String.valueOf(ids.get('supplier'));
        reopen.verifierEmail = 'buyer.trader@example.com';
        reopen.sides = new List<String>{'buyer_charge'};
        reopen.expectedStageLastModifiedAt = restIso(stage.LastModifiedDate);
        reopen.expectedStemLastModifiedAt = restIso(stem.LastModifiedDate);
        request('POST', String.valueOf(ids.get('stem')) + '/supplier/' + String.valueOf(ids.get('supplier')) + '/reopen', reopen);

        Test.startTest();
        VariableChargeRest.ResponseBody reopened = VariableChargeRest.post();
        Test.stopTest();
        System.assertEquals(true, reopened.success);
        System.assertEquals('Verified', reopened.supplierStatus);
        System.assertEquals('Invalidated', reopened.buyerChargeStatus);
        System.assertEquals(false, reopened.buyerConfirmed);
    }

    @IsTest
    static void approvedSidesCannotReopenAfterTheirInvoiceCreation() {
        Map<String, Id> ids = prepareRequiredSupplier();
        approveBothSidesDirectly(ids);
        ContextManager.avoidSupplierInvoiceFiring = true;
        try {
            insert new Supplier_Invoice__c(
                STEM__c = ids.get('stem'),
                Supplier__c = ids.get('supplier'),
                Payment_Term__c = '2 P',
                Supplier_Delivery_Date__c = Date.today(),
                Bank_Details__c = 'Not Provided'
            );
        } finally {
            ContextManager.avoidSupplierInvoiceFiring = false;
        }
        ContextManager.avoidInvoiceFiring = true;
        try {
            insert new Invoice__c(Name = '00001T-INV-AMEND-BLOCK', STEM__c = ids.get('stem'), Proforma__c = false);
        } finally {
            ContextManager.avoidInvoiceFiring = false;
        }
        STEM__c stem = [SELECT LastModifiedDate FROM STEM__c WHERE Id = :ids.get('stem')];
        STEM_Variable_Charge_Supplier__c stage = [SELECT LastModifiedDate FROM STEM_Variable_Charge_Supplier__c WHERE Id = :ids.get('stage')];

        VariableChargeRest.RequestBody reopenCost = new VariableChargeRest.RequestBody();
        reopenCost.stemId = String.valueOf(ids.get('stem'));
        reopenCost.supplierId = String.valueOf(ids.get('supplier'));
        reopenCost.verifierEmail = 'supplier.trader@example.com';
        reopenCost.sides = new List<String>{'cost'};
        reopenCost.expectedStageLastModifiedAt = restIso(stage.LastModifiedDate);
        reopenCost.expectedStemLastModifiedAt = restIso(stem.LastModifiedDate);
        request('POST', String.valueOf(ids.get('stem')) + '/supplier/' + String.valueOf(ids.get('supplier')) + '/reopen', reopenCost);
        VariableChargeRest.ResponseBody supplierBlocked = VariableChargeRest.post();
        System.assertEquals(409, RestContext.response.statusCode);
        System.assert(supplierBlocked.message.contains('supplier invoice'));

        VariableChargeRest.RequestBody reopenBuyer = new VariableChargeRest.RequestBody();
        reopenBuyer.stemId = String.valueOf(ids.get('stem'));
        reopenBuyer.supplierId = String.valueOf(ids.get('supplier'));
        reopenBuyer.verifierEmail = 'buyer.trader@example.com';
        reopenBuyer.sides = new List<String>{'buyer_charge'};
        reopenBuyer.expectedStageLastModifiedAt = restIso(stage.LastModifiedDate);
        reopenBuyer.expectedStemLastModifiedAt = restIso(stem.LastModifiedDate);
        request('POST', String.valueOf(ids.get('stem')) + '/supplier/' + String.valueOf(ids.get('supplier')) + '/reopen', reopenBuyer);
        VariableChargeRest.ResponseBody buyerBlocked = VariableChargeRest.post();
        System.assertEquals(409, RestContext.response.statusCode);
        System.assert(buyerBlocked.message.contains('Buyer Invoice'));
    }

    @IsTest
    static void fingerprintAndUnsupportedPathsFailClosed() {
        Map<String, Id> ids = prepareRequiredSupplier();
        request(
            'GET',
            String.valueOf(ids.get('stem')) + '/supplier/' + String.valueOf(ids.get('supplier')) + '/fingerprint',
            null
        );
        VariableChargeRest.ResponseBody result = VariableChargeRest.get();
        System.assertEquals(
            VariableChargeInvoiceReadinessService.supplierFingerprint(ids.get('stem'), ids.get('supplier')),
            result.fingerprint
        );

        request('POST', String.valueOf(ids.get('stem')) + '/unsupported', new VariableChargeRest.RequestBody());
        VariableChargeRest.ResponseBody rejected = VariableChargeRest.post();
        System.assertEquals(409, RestContext.response.statusCode);
        System.assertEquals(false, rejected.success);
        System.assertEquals('VARIABLE_CHARGE_REQUEST_REJECTED', rejected.errorCode);
    }

    @IsTest
    static void staleStemTimestampReturnsStructuredConflict() {
        Map<String, Id> ids = prepareRequiredSupplier();
        STEM__c stem = [SELECT LastModifiedDate FROM STEM__c WHERE Id = :ids.get('stem')];
        STEM_Variable_Charge_Supplier__c stage = [
            SELECT LastModifiedDate FROM STEM_Variable_Charge_Supplier__c WHERE Id = :ids.get('stage')
        ];
        VariableChargeRest.RequestBody body = new VariableChargeRest.RequestBody();
        body.stemId = String.valueOf(ids.get('stem'));
        body.supplierId = String.valueOf(ids.get('supplier'));
        body.verifierEmail = 'gm@example.com';
        body.expectedFingerprint = VariableChargeInvoiceReadinessService.supplierFingerprint(ids.get('stem'), ids.get('supplier'));
        body.expectedStageLastModifiedAt = restIso(stage.LastModifiedDate);
        body.expectedStemLastModifiedAt = restIso(stem.LastModifiedDate.addSeconds(-1));
        body.gmOverrideReason = 'Test GM override';
        request(
            'POST',
            String.valueOf(ids.get('stem')) + '/supplier/' + String.valueOf(ids.get('supplier')) + '/verify',
            body
        );

        VariableChargeRest.ResponseBody rejected = VariableChargeRest.post();

        System.assertEquals(409, RestContext.response.statusCode);
        System.assertEquals(false, rejected.success);
        System.assertEquals('VARIABLE_CHARGE_REQUEST_REJECTED', rejected.errorCode);
        System.assertEquals('The STEM changed after it was opened.', rejected.message);
    }
}
