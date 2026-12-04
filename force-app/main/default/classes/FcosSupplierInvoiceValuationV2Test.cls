@IsTest
private class FcosSupplierInvoiceValuationV2Test {
    private static final String ACTOR_NAME = 'Supplier invoice v2 caller test';
    private static final String OPERATION_ID = '36a71e98-ad9b-4ac0-b338-40a365dc62c1';

    @TestSetup static void baseSupplierFixture() {
        Profile trader = [SELECT Id FROM Profile WHERE Name='FCB Trader' AND PermissionsModifyAllData=false LIMIT 1];
        User actor = new User(Alias='fxv2sup', LastName=ACTOR_NAME, Email='fxv2sup@example.invalid',
            Username='fxv2sup.' + UserInfo.getOrganizationId() + '.' + System.now().getTime() + '@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=trader.Id);
        insert actor;
        List<PermissionSetAssignment> assignments = new List<PermissionSetAssignment>();
        for (PermissionSet permission : [SELECT Id FROM PermissionSet
            WHERE Name IN ('Fcos_Trading_FX_Access','Fcos_Trading_FX_Amend_Access','FCOS_Variable_Charges_User')]) {
            assignments.add(new PermissionSetAssignment(AssigneeId=actor.Id, PermissionSetId=permission.Id));
        }
        System.assertEquals(3, assignments.size());
        insert assignments;
        System.runAs(actor) {
            Fcos_Trading_FX_Setting__c configured = Fcos_Trading_FX_Setting__c.getOrgDefaults();
            configured.SetupOwnerId = UserInfo.getOrganizationId();
            configured.Enabled__c = true;
            configured.Valuation_V2_Enabled__c = true;
            configured.Valuation_V2_Entry_Enabled__c = true;
            upsert configured;
            Test.startTest();
            TestDataFactory.prepareDataForNominationConfirmationFlow();
            Test.stopTest();
        }
    }

    private static FcosSupplierInvoiceValuationV2.Request request(Id stemId, Id supplierId, List<Id> lineIds) {
        FcosSupplierInvoiceValuationV2.Request result = new FcosSupplierInvoiceValuationV2.Request();
        result.stemId = stemId;
        result.supplierId = supplierId;
        result.lineIds = lineIds;
        result.invoiceDate = FcosTradeValuation.hongKongDate(System.now());
        result.deliveryDate = result.invoiceDate.addDays(-1);
        result.reference = 'Supplier invoice native test 01';
        result.bankDetails = 'Synthetic supplier bank reference';
        return result;
    }

    // Confirm one USD side using the existing pricing workflow before resetting test limits.
    private static void confirmSupplier(STEM_Line_Item__c source) {
        FcosTradeCurrencyService.V2PricingRequest proposed = new FcosTradeCurrencyService.V2PricingRequest();
        proposed.recordId = source.Id;
        proposed.direction = 'Buy';
        proposed.currencyCode = 'USD';
        proposed.amendmentReason = 'Retain confirmed supplier projections in the invoice test fixture';
        proposed.nativePricesById = new Map<Id,FcosTradeSideValuation.Prices>();
        Id stemId = source.STEM__c;
        Id supplierId = source.Original_Supplier__c;
        for (STEM_Line_Item__c line : [SELECT Id, Buy_USD_Unit_Price_Precise__c, Unit_Buy_At__c FROM STEM_Line_Item__c
            WHERE STEM__c=:stemId AND Original_Supplier__c=:supplierId AND Cancelled__c=false WITH SYSTEM_MODE]) {
            Decimal price = line.Buy_USD_Unit_Price_Precise__c ?? line.Unit_Buy_At__c;
            proposed.nativePricesById.put(line.Id, new FcosTradeSideValuation.Prices(price, null, null));
        }
        for (STEM_Extra_Cost__c line : [SELECT Id, Fixed__c, Buy_USD_Unit_Price_Precise__c, Unit_Cost__c,
            Minimum_Buy_At__c, Lumpsum_Cost__c FROM STEM_Extra_Cost__c
            WHERE STEM__c=:stemId AND Supplier__c=:supplierId AND Cancelled__c=false WITH SYSTEM_MODE]) {
            Decimal price = line.Buy_USD_Unit_Price_Precise__c ?? (line.Fixed__c ? 0 : line.Unit_Cost__c);
            proposed.nativePricesById.put(line.Id, new FcosTradeSideValuation.Prices(price, line.Minimum_Buy_At__c, line.Lumpsum_Cost__c));
        }
        FcosTradeCurrencyService.V2Review reviewed = FcosTradeCurrencyService.reviewV2(proposed);
        System.assertNotEquals(null, FcosTradeCurrencyService.confirmV2(proposed, reviewed.fingerprint));
    }

    @IsTest static void savesAndReopensNeutralDraftsWithoutIssuingAnInvoice() {
        User actor = [SELECT Id FROM User WHERE LastName=:ACTOR_NAME LIMIT 1];
        STEM_Line_Item__c source = [SELECT Id, STEM__c, Original_Supplier__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false WITH SYSTEM_MODE ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            confirmSupplier(source);
            List<Id> lines = new List<Id>{source.Id};
            Id stemId = source.STEM__c, supplierId = source.Original_Supplier__c;
            String form = '{"invoiceDate":"2026-12-01","deliveryDate":null,"reference":"Draft reference",'
                + '"bankDetails":null,"fcbsReference":null}';
            Integer beforeInvoices = [SELECT count() FROM Supplier_Invoice__c WHERE STEM__c=:stemId WITH SYSTEM_MODE];
            System.assertEquals(null, FcosTradeInvoiceDraftController.loadDraft(stemId,'Buy',supplierId,lines));
            FcosTradeInvoiceDraftController.Draft initial =
                FcosTradeInvoiceDraftController.saveDraft(stemId,'Buy',supplierId,lines,form,null);
            System.assertEquals(1, initial.revision);
            FcosTradeInvoiceDraftController.Draft reopened =
                FcosTradeInvoiceDraftController.loadDraft(stemId,'Buy',supplierId,lines);
            System.assertEquals(1, reopened.revision);
            System.assertEquals('Draft reference', ((Map<String,Object>)JSON.deserializeUntyped(reopened.payload)).get('reference'));
            System.assertEquals(2, FcosTradeInvoiceDraftController.saveDraft(stemId,'Buy',supplierId,lines,form,1).revision);
            try {
                FcosTradeInvoiceDraftController.saveDraft(stemId,'Buy',supplierId,lines,form,1);
                System.assert(false, 'A stale revision cannot overwrite the saved draft.');
            } catch(FcosTradeInvoiceDraftController.DraftException expected) {
                System.assert(expected.getMessage().contains('changed'));
            }
            System.assertEquals(beforeInvoices, [SELECT count() FROM Supplier_Invoice__c WHERE STEM__c=:stemId WITH SYSTEM_MODE]);
            System.assertEquals(0, Limits.getCallouts());
        }
    }

    @IsTest static void recordsExactReviewedHeaderAndLinesAndRecoversTheOriginalOperation() {
        Id originalTestUser = UserInfo.getUserId();
        User actor = [SELECT Id FROM User WHERE LastName=:ACTOR_NAME LIMIT 1];
        STEM_Line_Item__c source = [SELECT Id, STEM__c, Original_Supplier__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false WITH SYSTEM_MODE ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            confirmSupplier(source);
            FcosSupplierInvoiceValuationV2.Request details = request(source.STEM__c, source.Original_Supplier__c, new List<Id>{source.Id});
            Test.startTest();
            Integer beforeReview = Limits.getDmlStatements();
            System.assert(FcosTradeDocumentService.supplierUsesInvoiceDateRates(details.stemId, details.supplierId, details.lineIds));
            Map<String,Object> desktopReview = FcosTradeDocumentService.reviewSupplierInvoiceV2(details.stemId, details.supplierId,
                details.lineIds, details.invoiceDate, details.deliveryDate, details.reference, details.bankDetails, details.fcbsReference);
            FcosSupplierInvoiceValuationV2.Review reviewed = FcosSupplierInvoiceValuationV2.review(details);
            System.assertEquals(reviewed.fxFingerprint, (String)desktopReview.get('fxFingerprint'));
            System.assertEquals(reviewed.intentFingerprint, (String)desktopReview.get('intentFingerprint'));
            System.assertEquals(beforeReview, Limits.getDmlStatements(), 'The draft review has no writes.');
            System.assertEquals(details.invoiceDate, reviewed.invoiceDate);
            System.assertEquals('USD', reviewed.currencyCode);
            System.assertEquals(reviewed.nativeAmount, reviewed.accountingUsd);
            Id invoiceId = FcosTradeDocumentService.recordSupplierInvoiceV2(details.stemId, details.supplierId, details.lineIds,
                details.invoiceDate, details.deliveryDate, details.reference, details.bankDetails, details.fcbsReference,
                (String)desktopReview.get('fxFingerprint'), (String)desktopReview.get('intentFingerprint'), OPERATION_ID);
            System.assertEquals(invoiceId,
                FcosSupplierInvoiceValuationV2.record(details, reviewed.fxFingerprint, reviewed.intentFingerprint, OPERATION_ID));
            details.reference = 'Different supplier reference';
            try {
                FcosSupplierInvoiceValuationV2.record(details, reviewed.fxFingerprint, reviewed.intentFingerprint, OPERATION_ID);
                System.assert(false, 'Changed operation details must not reuse the posted invoice.');
            } catch (FcosSupplierInvoiceValuationV2.SupplierInvoiceException expected) {
                System.assert(expected.getMessage().contains('different invoice details'));
            }
            System.assertEquals(0, Limits.getCallouts());
            Test.stopTest();

            Supplier_Invoice__c invoice = [SELECT Invoice_Amount__c, FX_Native_Currency__c, FX_Valuation_Date__c,
                Document_Native_Amount__c, Invoice_File__c, Supplier__c FROM Supplier_Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(reviewed.accountingUsd, invoice.Invoice_Amount__c);
            System.assertEquals(reviewed.nativeAmount, invoice.Document_Native_Amount__c);
            System.assertEquals(details.supplierId, invoice.Supplier__c);
            System.assertEquals(details.invoiceDate, invoice.FX_Valuation_Date__c);
            System.assertEquals(null, invoice.Invoice_File__c);

            Integer beforeReadback = Limits.getDmlStatements();
            List<Supplier_Invoice__c> pending = FcosTradeDocumentService.pendingSupplierInvoiceV2Attachments(details.stemId);
            System.assertEquals(1, pending.size());
            System.assertEquals(invoiceId, pending[0].Id);
            System.assertEquals('Supplier invoice native test 01', pending[0].Name);
            System.assertEquals(beforeReadback, Limits.getDmlStatements(), 'Refreshing attachments must not write.');
            try {
                FcosTradeDocumentService.pendingSupplierInvoiceV2Attachments(fakeId(STEM__c.SObjectType, '000000000001'));
                System.assert(false, 'An unavailable STEM must not return attachment candidates.');
            } catch (FcosSupplierInvoiceValuationV2.SupplierInvoiceException expected) {
                System.assert(expected.getMessage().contains('STEM is unavailable'));
            }

            System.runAs(new User(Id=originalTestUser)) {
                System.assertEquals(0, FcosTradeDocumentService.pendingSupplierInvoiceV2Attachments(details.stemId).size(),
                    'Another issuer must not recover a pending supplier invoice.');
            }

            ContentVersion file = new ContentVersion(Title='Supplier attachment test', PathOnClient='supplier.pdf',
                VersionData=Blob.valueOf('Synthetic test PDF'));
            insert file;
            Id fileId = [SELECT ContentDocumentId FROM ContentVersion WHERE Id=:file.Id].ContentDocumentId;
            FcosTradeDocumentService.attachSupplierInvoiceV2File(invoiceId, fileId);
            System.assertEquals(0, FcosTradeDocumentService.pendingSupplierInvoiceV2Attachments(details.stemId).size(),
                'A completed invoice must disappear from the pending attachment list.');

            List<Trade_Document_Line__c> lines = [SELECT Source_Record_Id__c, FX_Valuation_Basis__c,
                Native_Amount__c, Accounting_USD__c, FX_Valuation_Date__c
                FROM Trade_Document_Line__c WHERE Supplier_Invoice__c=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(1, lines.size());
            System.assertEquals(source.Id, Id.valueOf(lines[0].Source_Record_Id__c));
            System.assertEquals('invoice-date-v2', lines[0].FX_Valuation_Basis__c);
            System.assertEquals(details.invoiceDate, lines[0].FX_Valuation_Date__c);
            System.assertEquals(reviewed.accountingUsd, lines[0].Accounting_USD__c);
            STEM_Line_Item__c linked = [SELECT Supplier_Invoice__c, Supplier_Issued__c FROM STEM_Line_Item__c
                WHERE Id=:source.Id WITH SYSTEM_MODE];
            System.assertEquals(invoiceId, linked.Supplier_Invoice__c);
            System.assertEquals(true, linked.Supplier_Issued__c);
        }
    }

    @IsTest static void exactIntentBindsDatesReferenceTermsAndSealedFx() {
        Id stemId = fakeId(STEM__c.SObjectType, '000000000001');
        Id supplierId = fakeId(Account.SObjectType, '000000000001');
        Id first = fakeId(STEM_Line_Item__c.SObjectType, '000000000001');
        Id second = fakeId(STEM_Line_Item__c.SObjectType, '000000000002');
        FcosSupplierInvoiceValuationV2.Request details = request(stemId, supplierId, new List<Id>{first, second});
        String original = FcosSupplierInvoiceValuationV2.intentFingerprint(details, 'fx-review', '7', 'presentation');
        details.lineIds = new List<Id>{second, first};
        System.assertEquals(original, FcosSupplierInvoiceValuationV2.intentFingerprint(details, 'fx-review', '7', 'presentation'));
        System.assertNotEquals(original, FcosSupplierInvoiceValuationV2.intentFingerprint(details, 'new-fx', '7', 'presentation'));
        System.assertNotEquals(original, FcosSupplierInvoiceValuationV2.intentFingerprint(details, 'fx-review', '14', 'presentation'));
        System.assertNotEquals(original, FcosSupplierInvoiceValuationV2.intentFingerprint(details, 'fx-review', '7', 'changed presentation'));
        details.invoiceDate = details.invoiceDate.addDays(1);
        System.assertNotEquals(original, FcosSupplierInvoiceValuationV2.intentFingerprint(details, 'fx-review', '7', 'presentation'));
        details.invoiceDate = details.invoiceDate.addDays(-1);
        details.reference = 'Changed reference';
        System.assertNotEquals(original, FcosSupplierInvoiceValuationV2.intentFingerprint(details, 'fx-review', '7', 'presentation'));
        details.bankDetails = '  ';
        try {
            FcosSupplierInvoiceValuationV2.validateRequest(details);
            System.assert(false, 'Missing required bank details must fail before invoice review.');
        } catch (FcosSupplierInvoiceValuationV2.SupplierInvoiceException expected) {
            System.assert(expected.getMessage().contains('bank details'));
        }
        details.bankDetails = 'Synthetic supplier bank reference';
        details.lineIds.add(first);
        try {
            FcosSupplierInvoiceValuationV2.validateRequest(details);
            System.assert(false, 'Duplicate selected source lines cannot be approved.');
        } catch (FcosSupplierInvoiceValuationV2.SupplierInvoiceException expected) {
            System.assert(expected.getMessage().contains('unique invoice lines'));
        }
    }

    private static Id fakeId(Schema.SObjectType type, String suffix) {
        return Id.valueOf(type.getDescribe().getKeyPrefix() + suffix);
    }

    private class MixedChargeRate implements HttpCalloutMock {
        public HttpResponse respond(HttpRequest request) {
            Map<String,Object> payload = (Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            System.assertEquals('EUR/USD', payload.get('pair'));
            HttpResponse response = new HttpResponse();
            response.setStatusCode(200);
            response.setBody(JSON.serialize(new Map<String,Object>{
                'ok'=>true, 'version'=>2, 'purpose'=>'valuation', 'environment'=>'devee',
                'orgId'=>request.getHeader('x-salesforce-org-id'), 'requestId'=>request.getHeader('x-salesforce-event-id'),
                'pair'=>payload.get('pair'), 'valuationDate'=>payload.get('valuationDate'),
                'rate'=>new Map<String,Object>{
                    'rateId'=>'12345678-abcd-4321-9876-123456789abc', 'rate'=>'1.25',
                    'effectiveFrom'=>payload.get('valuationDate'), 'effectiveTo'=>payload.get('valuationDate')
                }
            }));
            return response;
        }
    }

    @IsTest static void recordsConfirmedUsdInvoiceWithIndependentlyPricedEurCharge() {
        assertMixedUsdInvoice(true);
    }

    @IsTest static void recordsOrdinaryUsdInvoiceWithIndependentlyPricedEurCharge() {
        assertMixedUsdInvoice(false);
    }

    private static void assertMixedUsdInvoice(Boolean confirmed) {
        User actor = [SELECT Id FROM User WHERE LastName=:ACTOR_NAME LIMIT 1];
        System.runAs(actor) {
            STEM_Line_Item__c fuel = [SELECT Id, STEM__c, Original_Supplier__c, Payment_Term__c
                FROM STEM_Line_Item__c WHERE Cancelled__c=false AND Master_Contract_Source__c=false WITH SYSTEM_MODE LIMIT 1];
            if (confirmed) confirmSupplier(fuel);
            Date day = FcosTradeValuation.hongKongDate(System.now());
            STEM_Extra_Cost__c charge = TestDataFactory.createTestStemExtraCost(
                fuel.STEM__c, null, 1, 120, 0, null, null, null, 'STEM Charge', false);
            charge.Supplier__c = fuel.Original_Supplier__c;
            charge.Payment_Term__c = fuel.Payment_Term__c;
            charge.Fixed__c = false;
            charge.Unit_Cost__c = 120;
            charge.Buy_USD_Unit_Price_Precise__c = Decimal.valueOf('120').setScale(8);
            FcosTradeValuation.ApprovedRate pricingRate = new FcosTradeValuation.ApprovedRate(
                'EUR/USD', 'fixture-confirmation-rate', 1.2, day, day
            );
            charge.Buy_Charge_Pricing__c = JSON.serialize(FcosTradeChargePricing.projectAtApprovedRate(
                fuel.STEM__c, null, 'Buy', 'EUR', false,
                new FcosTradeChargePricing.Terms(100, null, null), day, pricingRate
            ));
            FcosStemChargeCurrencyStore.managedTerms.add(FcosStemChargeCurrencyStore.writeKey(charge, 'Buy'));
            Boolean oldExtraCostTriggerState = ContextManager.avoidSTEMExtraCostFiring;
            try {
                // Keep the price guard active but do not schedule unrelated bundle jobs for the synthetic seed.
                ContextManager.avoidSTEMExtraCostFiring = true;
                Database.insert(charge, true, AccessLevel.SYSTEM_MODE);
            } finally {
                ContextManager.avoidSTEMExtraCostFiring = oldExtraCostTriggerState;
                FcosStemChargeCurrencyStore.managedTerms.clear();
            }
            Test.setMock(HttpCalloutMock.class, new MixedChargeRate());
            FcosSupplierInvoiceValuationV2.Request details = request(
                fuel.STEM__c, fuel.Original_Supplier__c, new List<Id>{fuel.Id, charge.Id}
            );

            Test.startTest();
            FcosSupplierInvoiceValuationV2.Review reviewed = FcosSupplierInvoiceValuationV2.review(details);
            System.assertEquals(false, reviewed.requiresSettlementEvidence);
            System.assertEquals('USD', reviewed.currencyCode);
            Id invoiceId;
            Id reused;
            try {
                // The source-link guard still runs. This test covers invoice evidence and replay,
                // with background bundle reconciliation exercised by the separate bundle suite.
                ContextManager.avoidSTEMExtraCostFiring = true;
                invoiceId = FcosSupplierInvoiceValuationV2.record(
                    details, reviewed.fxFingerprint, reviewed.intentFingerprint, OPERATION_ID
                );
                reused = FcosSupplierInvoiceValuationV2.record(
                    details, reviewed.fxFingerprint, reviewed.intentFingerprint, OPERATION_ID
                );
            } finally {
                ContextManager.avoidSTEMExtraCostFiring = oldExtraCostTriggerState;
            }
            Test.stopTest();
            System.assertEquals(invoiceId, reused);
            Supplier_Invoice__c invoice = [
                SELECT Id, Invoice_Amount__c, Document_Currency__c, Document_FX_Side__c, Document_FX_Fingerprint__c,
                    Document_FX_Confirmed_At__c, FX_Valuation_Basis__c, FX_Native_Currency__c, FX_Valuation_Date__c,
                    Document_Native_Amount__c, Legacy_USD_Charge_Proof__c
                FROM Supplier_Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE
            ];
            System.assertEquals(confirmed, FcosTradeDocumentService.isManagedDocument(invoice));
            System.assertEquals(!confirmed, FcosTradeDocumentValuationV2.hasPostedLegacyUsdChargeProof(invoice));
            System.assert(FcosTradeDocumentValuationV2.hasEvidence(invoice));
            System.assertEquals('USD', invoice.Document_Currency__c);
            if (!confirmed) {
                System.assertEquals(null, invoice.FX_Valuation_Basis__c);
                System.assertEquals(null, invoice.FX_Native_Currency__c);
                System.assertEquals(null, invoice.FX_Valuation_Date__c);
                System.assertEquals(null, invoice.Document_Native_Amount__c);
                System.assertEquals(null, invoice.Document_FX_Side__c);
                System.assertEquals(invoiceId, FcosSupplierInvoiceValuationV2.pendingAttachments(fuel.STEM__c)[0].Id);
                Database.SaveResult removal = Database.update(
                    new Supplier_Invoice__c(Id=invoiceId, Legacy_USD_Charge_Proof__c=null), false, AccessLevel.SYSTEM_MODE);
                System.assertEquals(false, removal.isSuccess(), 'The invoice-bound proof is immutable.');
            }
            Id chargeId = charge.Id;
            STEM_Extra_Cost__c linked = [SELECT Supplier_Invoice__c, Buy_FX_Side__c, Buy_Charge_Pricing__c
                FROM STEM_Extra_Cost__c WHERE Id=:chargeId WITH SYSTEM_MODE];
            System.assertEquals(invoiceId, linked.Supplier_Invoice__c);
            System.assertEquals(null, linked.Buy_FX_Side__c);
            System.assertEquals(charge.Buy_Charge_Pricing__c, linked.Buy_Charge_Pricing__c);
            String sourceId = String.valueOf(chargeId);
            Trade_Document_Line__c evidence = [
                SELECT Native_Amount__c, Currency__c, Pricing_Mode__c, FX_Native_Currency__c,
                    FX_Valuation_Date__c, Charge_Conversion__c
                FROM Trade_Document_Line__c WHERE Supplier_Invoice__c=:invoiceId AND Source_Record_Id__c=:sourceId WITH SYSTEM_MODE
            ];
            System.assertEquals(125, FcosTradeDocumentLineService.nativeAmount(evidence));
            FcosTradeChargeInvoiceFx.Result converted = (FcosTradeChargeInvoiceFx.Result)JSON.deserialize(
                evidence.Charge_Conversion__c, FcosTradeChargeInvoiceFx.Result.class
            );
            System.assertEquals('EUR', converted.sourceCurrency);
            System.assertEquals(100, converted.sourceAmount);
            System.assertEquals('USD', converted.settlementCurrency);
        }
    }
}
