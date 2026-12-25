@IsTest
private class FcosTradeDocumentValuationV2Test {
    private static final Date INVOICE_DATE = Date.newInstance(2026, 11, 30);
    private static final String APPROVAL_ID = '12345678-abcd-4321-9876-123456789abc';
    private static final String NEW_APPROVAL_ID = '12345678-abcd-4321-9876-123456789abd';

    private static final String ACTOR_NAME = 'Trade v2 invoice test';

    @TestSetup static void baseInvoiceFixtures() {
        Profile trader = [SELECT Id FROM Profile WHERE Name='FCB Trader' AND PermissionsModifyAllData=false LIMIT 1];
        User actor = new User(Alias='fxv2inv', LastName=ACTOR_NAME, Email='fxv2inv@example.invalid',
            Username='fxv2inv.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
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
            FcosBuyerInvoiceForeignV2Fixtures.prepareNominationConfirmationStem();
            Test.stopTest();
        }
    }

    private static User actor() {
        return [SELECT Id FROM User WHERE LastName=:ACTOR_NAME LIMIT 1];
    }

    private static STEM_Line_Item__c anchor() {
        return [SELECT Id,STEM__c,Original_Supplier__c
            FROM STEM_Line_Item__c WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
    }

    private static Id confirmUsdSide(STEM_Line_Item__c selected, String direction) {
        Boolean buy = 'Buy'.equals(direction);
        FcosTradeCurrencyService.V2PricingRequest request = new FcosTradeCurrencyService.V2PricingRequest();
        request.recordId = selected.Id;
        request.direction = direction;
        request.currencyCode = 'USD';
        request.amendmentReason = 'Retain existing confirmed USD amounts in the v2 invoice fixture';
        request.nativePricesById = new Map<Id,FcosTradeSideValuation.Prices>();
        for (STEM_Line_Item__c line : [SELECT Id,Original_Supplier__c,Unit_Sell_At__c,Sell_USD_Unit_Price_Precise__c
            FROM STEM_Line_Item__c WHERE STEM__c=:selected.STEM__c AND Cancelled__c=false]) {
            if (buy && line.Original_Supplier__c != selected.Original_Supplier__c) continue;
            Decimal unitPrice = buy ? 100 : line.Sell_USD_Unit_Price_Precise__c;
            if (unitPrice == null) unitPrice = line.Unit_Sell_At__c;
            request.nativePricesById.put(line.Id, new FcosTradeSideValuation.Prices(unitPrice, null, null));
        }
        for (STEM_Extra_Cost__c charge : [SELECT Id,Supplier__c,Fixed__c,Unit_Price__c,Sell_USD_Unit_Price_Precise__c,Minimum_Sell_At__c,Lumpsum_Price__c
            FROM STEM_Extra_Cost__c WHERE STEM__c=:selected.STEM__c AND Cancelled__c=false]) {
            if (buy && charge.Supplier__c != selected.Original_Supplier__c) continue;
            Decimal sellUnit = charge.Sell_USD_Unit_Price_Precise__c;
            if (sellUnit == null) sellUnit = charge.Fixed__c ? 0 : charge.Unit_Price__c;
            FcosTradeSideValuation.Prices prices = buy
                ? new FcosTradeSideValuation.Prices(charge.Fixed__c ? 0 : 100, null, charge.Fixed__c ? 100 : null)
                : new FcosTradeSideValuation.Prices(sellUnit,
                    charge.Minimum_Sell_At__c, charge.Lumpsum_Price__c);
            request.nativePricesById.put(charge.Id, prices);
        }
        FcosTradeCurrencyService.V2Review confirmed = FcosTradeCurrencyService.reviewV2(request);
        return FcosTradeCurrencyService.confirmV2(request, confirmed.fingerprint);
    }

    @IsTest static void scopedBuyerOrchestrationRequiresExactApprovalAndGuard() {
        System.runAs(actor()) {
            STEM_Line_Item__c source = anchor();
            Id sideId = confirmUsdSide(source, 'Sell');
            Date actualDate = INVOICE_DATE;
            List<Id> lines = new List<Id>{source.Id};

            Test.startTest();
            FcosTradeDocumentValuationV2.Review buyer = FcosTradeDocumentValuationV2.review(
                source.STEM__c, 'Sell', null, lines, actualDate);
            System.assertEquals(sideId, buyer.sideId);
            System.assertEquals(buyer.nativeTotal, buyer.lockedUsdTotal);
            System.assertEquals(null, buyer.approvedRate);

            Id unavailableLine = fakeId(STEM_Line_Item__c.SObjectType, '000000000009');
            try {
                FcosTradeDocumentValuationV2.review(source.STEM__c, 'Sell', null,
                    new List<Id>{source.Id, unavailableLine}, actualDate);
                System.assert(false, 'An unverified selection must be rejected before reading internal pricing.');
            } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) {
                System.assert(expected.getMessage().contains('must be readable'));
            }
            assertPrepareRejected(source.STEM__c, lines, actualDate, 'save-draft', buyer.fingerprint);
            assertPrepareRejected(source.STEM__c, lines, actualDate.addDays(1), buyer.action, buyer.fingerprint);

            FcosTradeDocumentValuationV2.prepareFinalization(source.STEM__c, 'Sell', null, lines, actualDate,
                buyer.action, buyer.fingerprint);
            Invoice__c invoice = new Invoice__c(STEM__c=source.STEM__c, Invoice_Date__c=actualDate);
            FcosTradeDocumentValuationV2.stagePreparedInvoice(invoice, buyer.fingerprint);
            System.assertEquals(buyer.lockedUsdTotal, invoice.Amount__c);
            System.assertEquals(actualDate, invoice.FX_Valuation_Date__c);
            FcosTradeDocumentService.guardDocuments(new List<SObject>{invoice}, null, false);
            System.assertEquals(false, invoice.hasErrors());
            try {
                FcosTradeDocumentValuationV2.stagePreparedInvoice(invoice, buyer.fingerprint);
                System.assert(false, 'A completed prepare token must be consumed.');
            } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) {
                System.assert(expected.getMessage().contains('not prepared'));
            }

            System.assertEquals(0, Limits.getDmlStatements());
            System.assertEquals(0, Limits.getCallouts());
            Test.stopTest();
        }
    }

    @IsTest static void supplierReviewAcceptsFuelAndExtraCharges() {
        STEM_Line_Item__c fuel = anchor();
        STEM_Extra_Cost__c charge = TestDataFactory.createTestStemExtraCost(
            fuel.STEM__c, null, 2, 20, 15, null, null, null, 'STEM Charge', false);
        charge.Supplier__c = fuel.Original_Supplier__c;
        insert charge;
        List<Id> selected = new List<Id>{fuel.Id, charge.Id};

        Test.startTest();
        Integer writes = Limits.getDmlStatements();
        System.assertEquals(false, FcosTradeDocumentService.supplierUsesInvoiceDateRates(
            fuel.STEM__c, fuel.Original_Supplier__c, selected));
        FcosTradeDocumentService.DocumentReview legacy = VariableChargeInvoiceReadinessService.previewSupplierTradingDocument(
            fuel.STEM__c, fuel.Original_Supplier__c, selected);
        System.assertEquals('USD', legacy.currencyCode);
        STEM_Line_Item__c storedFuel = [SELECT Total_Cost__c FROM STEM_Line_Item__c WHERE Id = :fuel.Id];
        STEM_Extra_Cost__c storedCharge = [SELECT Line_Total_Buy__c FROM STEM_Extra_Cost__c WHERE Id = :charge.Id];
        System.assertEquals((storedFuel.Total_Cost__c + storedCharge.Line_Total_Buy__c).setScale(2), legacy.usdTotal);
        System.assertEquals(writes, Limits.getDmlStatements());
        Test.stopTest();
    }

    @IsTest static void scopedSupplierOrchestrationStagesOnlyTheReviewedCounterparty() {
        System.runAs(actor()) {
            STEM_Line_Item__c source = anchor();
            Id sideId = confirmUsdSide(source, 'Buy');
            Date actualDate = INVOICE_DATE;
            List<Id> lines = new List<Id>{source.Id};

            Test.startTest();
            FcosTradeDocumentValuationV2.Review supplier = FcosTradeDocumentValuationV2.review(
                source.STEM__c, 'Buy', source.Original_Supplier__c, lines, actualDate);
            System.assertEquals(sideId, supplier.sideId);
            System.assertEquals(source.Original_Supplier__c, supplier.counterpartyId);
            System.assertEquals(supplier.nativeTotal, supplier.lockedUsdTotal);
            FcosTradeDocumentValuationV2.prepareFinalization(source.STEM__c, 'Buy', source.Original_Supplier__c,
                lines, actualDate, supplier.action, supplier.fingerprint);
            Supplier_Invoice__c bill = new Supplier_Invoice__c(STEM__c=source.STEM__c,
                Supplier__c=source.Original_Supplier__c, Invoice_Date__c=actualDate);
            FcosTradeDocumentValuationV2.stagePreparedInvoice(bill, supplier.fingerprint);
            System.assertEquals(supplier.lockedUsdTotal, bill.Invoice_Amount__c);
            FcosTradeDocumentService.guardDocuments(new List<SObject>{bill}, null, false);
            System.assertEquals(false, bill.hasErrors());
            System.assertEquals(0, Limits.getDmlStatements());
            System.assertEquals(0, Limits.getCallouts());
            Test.stopTest();
        }
    }

    private static void assertPrepareRejected(Id stemId, List<Id> lines, Date actualDate, String action, String fingerprint) {
        try {
            FcosTradeDocumentValuationV2.prepareFinalization(stemId, 'Sell', null, lines, actualDate, action, fingerprint);
            System.assert(false, 'Changing the actual date or action must invalidate review.');
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) {
            System.assertNotEquals(null, expected.getMessage());
        }
    }

    private static Id fakeId(Schema.SObjectType objectType, String digits) {
        return Id.valueOf(objectType.getDescribe().getKeyPrefix() + digits);
    }

    private static FcosTradeDocumentService.Line line(String idEnding, Decimal amount) {
        FcosTradeDocumentService.Line result = new FcosTradeDocumentService.Line();
        result.id = fakeId(STEM_Line_Item__c.SObjectType, idEnding);
        result.name = 'Approved native line';
        result.unit = 'MT';
        result.quantity = 1;
        result.nativeUnitPrice = amount;
        result.nativeAmount = amount;
        result.pricingMode = 'Unit';
        return result;
    }

    private static FcosTradeDocumentValuationV2.Scope scope(String direction, String currencyCode) {
        FcosTradeDocumentValuationV2.Scope fixture = new FcosTradeDocumentValuationV2.Scope();
        fixture.stemId = fakeId(STEM__c.SObjectType, '000000000001');
        fixture.partyId = fakeId(Account.SObjectType, '000000000001');
        fixture.direction = direction;
        fixture.marker = new Trade_Currency_Side__c(
            Id=fakeId(Trade_Currency_Side__c.SObjectType, '000000000001'), FX_Native_Currency__c=currencyCode, Version__c=2,
            Port__c=fakeId(Port__c.SObjectType, '000000000001'), Confirmed_At__c=Datetime.newInstanceGmt(2026, 11, 1, 0, 0, 0),
            FX_Valuation_Date__c=INVOICE_DATE.addDays(-29),
            Review_Fingerprint__c='00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'
        );
        fixture.lines.add(line('000000000001', 100.05));
        fixture.lines.add(line('000000000002', -10));
        return fixture;
    }

    private static FcosTradeValuation.ApprovedRate rate(String pair, String revision, Decimal value) {
        return new FcosTradeValuation.ApprovedRate(pair, revision, value, INVOICE_DATE, INVOICE_DATE);
    }

    @IsTest
    static void reviewBindsInvoiceDateActionApprovedRateAndCanonicalLines() {
        FcosTradeDocumentValuationV2.Scope buyer = scope('Sell', 'EUR');
        FcosTradeValuation.ApprovedRate approval = rate('EUR/USD', APPROVAL_ID, 1.1);
        FcosTradeDocumentValuationV2.Review review = FcosTradeDocumentValuationV2.project(buyer, INVOICE_DATE, approval);
        System.assertEquals('finalize-invoice-v2', review.action);
        System.assertEquals(90.05, review.nativeTotal);
        System.assertEquals(99.06, review.lockedUsdTotal);
        System.assertEquals(-10, review.lines[1].nativeAmount, 'Signed native line amounts remain signed.');
        FcosTradeDocumentService.Line first = buyer.lines.remove(0);
        buyer.lines.add(first);
        System.assertEquals(review.fingerprint, FcosTradeDocumentValuationV2.project(buyer, INVOICE_DATE, approval).fingerprint);
        first.nativeMinimum = 100.05;
        System.assertNotEquals(review.fingerprint, FcosTradeDocumentValuationV2.project(buyer, INVOICE_DATE, approval).fingerprint);
        first.nativeMinimum = null;
        FcosTradeDocumentValuationV2.Review changed = FcosTradeDocumentValuationV2.project(buyer, INVOICE_DATE, rate('EUR/USD', NEW_APPROVAL_ID, 1.1));
        try {
            FcosTradeDocumentValuationV2.requireReviewed(changed, review.fingerprint);
            System.assert(false, 'The same numerical rate with a different approval identity requires a new review.');
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) {
            System.assert(expected.getMessage().contains('changed'));
        }
        try {
            FcosTradeDocumentValuationV2.project(buyer, INVOICE_DATE.addDays(1), approval);
            System.assert(false, 'A confirmation-date rate cannot replace the actual invoice-date approval.');
        } catch (FcosTradeValuation.InvalidValuationException expected) {
            System.assert(expected.getMessage().contains('business date'));
        }
    }

    @IsTest
    static void pendingForeignInvoiceCanBeReviewedButCannotBeFinalized() {
        FcosTradeDocumentValuationV2.Scope supplier = scope('Buy', 'HKD');
        FcosTradeDocumentValuationV2.Review draft = FcosTradeDocumentValuationV2.project(supplier, INVOICE_DATE, null);
        System.assertEquals(90.05, draft.nativeTotal);
        System.assertEquals(null, draft.lockedUsdTotal);
        try {
            FcosTradeDocumentValuationV2.requireReviewed(draft, draft.fingerprint);
            System.assert(false, 'Missing approval must never finalize an invoice.');
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) {
            System.assert(expected.getMessage().contains('remains a draft'));
        }
        FcosTradeDocumentValuationV2.Review approved = FcosTradeDocumentValuationV2.project(
            supplier, INVOICE_DATE, rate('USD/HKD', APPROVAL_ID, 7.8));
        System.assertEquals(11.54, approved.lockedUsdTotal);
        System.assertNotEquals(draft.fingerprint, approved.fingerprint);
    }

    @IsTest
    static void buyerSnapshotStagesOnlyExactNewInvoiceAndProtectsItsHistory() {
        FcosTradeDocumentValuationV2.Scope buyer = scope('Sell', 'EUR');
        FcosTradeDocumentValuationV2.Review review = FcosTradeDocumentValuationV2.project(
            buyer, INVOICE_DATE, rate('EUR/USD', APPROVAL_ID, 1.1));
        Invoice__c wrongDate = new Invoice__c(STEM__c=buyer.stemId, Invoice_Date__c=INVOICE_DATE.addDays(1));
        try {
            FcosTradeDocumentValuationV2.stageSnapshot(wrongDate, review);
            System.assert(false, 'The invoice itself must use the reviewed actual date.');
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) {
            System.assert(expected.getMessage().contains('actual invoice date'));
        }

        Invoice__c invoice = new Invoice__c(STEM__c=buyer.stemId, Invoice_Date__c=INVOICE_DATE);
        FcosTradeDocumentValuationV2.stageSnapshot(invoice, review);
        System.assertEquals('EUR', invoice.FX_Native_Currency__c);
        System.assertEquals(INVOICE_DATE, invoice.FX_Valuation_Date__c);
        System.assertEquals(90.05, invoice.Document_Native_Amount__c);
        System.assertEquals(99.06, invoice.Amount__c);
        System.assertEquals(APPROVAL_ID, invoice.Document_FX_Revision__c);

        Invoice__c attemptedRewrite = invoice.clone(false, true, false, false);
        attemptedRewrite.Amount__c = 99.05;
        FcosTradeDocumentService.guardDocuments(new List<SObject>{attemptedRewrite}, null, false);
        System.assert(attemptedRewrite.hasErrors(), 'A changed amount cannot consume the staged authorization.');
        FcosTradeDocumentService.guardDocuments(new List<SObject>{invoice}, null, false);
        System.assertEquals(false, invoice.hasErrors());
        Invoice__c replay = invoice.clone(false, true, false, false);
        FcosTradeDocumentService.guardDocuments(new List<SObject>{replay}, null, false);
        System.assert(replay.hasErrors(), 'A staged snapshot can authorize only one document.');

        invoice.Id = fakeId(Invoice__c.SObjectType, '000000000005');
        Invoice__c edited = invoice.clone(true, true, false, false);
        edited.FX_Valuation_Date__c = INVOICE_DATE.addDays(1);
        FcosTradeDocumentService.guardDocuments(new List<SObject>{edited}, new Map<Id,SObject>{invoice.Id=>invoice}, false);
        System.assert(edited.hasErrors(), 'Posted valuation data is immutable.');
    }

    @IsTest
    static void supplierUsdSnapshotHasNoForeignRateAndRejectsCreditOrWrongCounterparty() {
        FcosTradeDocumentValuationV2.Scope seller = scope('Buy', 'USD');
        FcosTradeDocumentValuationV2.Review review = FcosTradeDocumentValuationV2.project(seller, INVOICE_DATE, null);
        Supplier_Invoice__c wrong = new Supplier_Invoice__c(
            STEM__c=seller.stemId, Invoice_Date__c=INVOICE_DATE, Supplier__c=fakeId(Account.SObjectType, '000000000002'));
        assertCannotStage(wrong, review);
        Supplier_Invoice__c credit = new Supplier_Invoice__c(
            STEM__c=seller.stemId, Invoice_Date__c=INVOICE_DATE, Supplier__c=seller.partyId,
            Original_Supplier_Invoice__c=fakeId(Supplier_Invoice__c.SObjectType, '000000000003'));
        assertCannotStage(credit, review);
        Supplier_Invoice__c invoice = new Supplier_Invoice__c(
            STEM__c=seller.stemId, Invoice_Date__c=INVOICE_DATE, Supplier__c=seller.partyId);
        Integer dmlBefore = Limits.getDmlStatements();
        FcosTradeDocumentValuationV2.stageSnapshot(invoice, review);
        System.assertEquals(90.05, invoice.Invoice_Amount__c);
        System.assertEquals(90.05, invoice.Document_Native_Amount__c);
        System.assertEquals(null, invoice.Document_FX_Rate__c);
        System.assertEquals(null, invoice.Document_FX_Revision__c);
        System.assertEquals(dmlBefore, Limits.getDmlStatements());
        System.assertEquals(0, Limits.getCallouts());
    }

    private static void assertCannotStage(Supplier_Invoice__c invoice, FcosTradeDocumentValuationV2.Review review) {
        try {
            FcosTradeDocumentValuationV2.stageSnapshot(invoice, review);
            System.assert(false, 'A different supplier or credit does not match a new-invoice review.');
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) {
            System.assert(expected.getMessage().contains('invoice identity'));
        }
    }
    @IsTest static void nativeInsertProofIgnoresOnlyInsignificantDecimalPadding() {
        Invoice__c staged = new Invoice__c(Document_FX_Rate__c=1.25, Document_Native_Amount__c=80.0, Amount__c=100.0);
        Invoice__c triggerShape = new Invoice__c(Document_FX_Rate__c=1.250000, Document_Native_Amount__c=80.00, Amount__c=100.000);
        String proof = FcosTradeDocumentValuationV2.snapshotDigest(staged, true);
        System.assertEquals(proof, FcosTradeDocumentValuationV2.snapshotDigest(triggerShape, true));
        triggerShape.Document_FX_Rate__c=1.250001;
        System.assertNotEquals(proof, FcosTradeDocumentValuationV2.snapshotDigest(triggerShape, true));
    }

    @IsTest static void previewsMixedChargesInTheExistingSettlementCurrency() {
        FcosTradeDocumentValuationV2.Scope invoice = scope('Sell', 'EUR');
        Id chargeId = fakeId(STEM_Extra_Cost__c.SObjectType, '000000000001');
        FcosTradeValuation.ApprovedRate hkd = rate('USD/HKD', 'hkd-invoice-date', 7.8);
        FcosTradeValuation.ApprovedRate eur = rate('EUR/USD', APPROVAL_ID, 1.25);
        String original = JSON.serialize(FcosTradeChargePricing.projectAtApprovedRate(
            invoice.stemId, chargeId, 'Sell', 'HKD', true, new FcosTradeChargePricing.Terms(null, null, 780), INVOICE_DATE, hkd));
        invoice.independentCharges.put(chargeId, new STEM_Extra_Cost__c(Id=chargeId, Fixed__c=true, Sell_Charge_Pricing__c=original));
        FcosTradeDocumentService.Line charge = new FcosTradeDocumentService.Line();
        charge.id = chargeId;
        charge.name = 'Synthetic excluded transport';
        invoice.lines.add(charge);
        FcosTradeDocumentValuationV2.Review review = FcosTradeDocumentValuationV2.project(
            invoice, INVOICE_DATE, eur, new Map<String,FcosTradeValuation.ApprovedRate>{'HKD'=>hkd});
        System.assertEquals('EUR', review.nativeCurrency);
        System.assertEquals(170.05, review.nativeTotal);
        System.assertEquals(212.56, review.lockedUsdTotal);
        System.assertEquals('HKD', charge.originalChargeCurrency);
        System.assertEquals(780, charge.originalChargeAmount);
        System.assertEquals(80, charge.nativeAmount);
        System.assertEquals('hkd-invoice-date', charge.chargeInvoiceRateId);
        String fingerprint = review.fingerprint;
        FcosTradeDocumentValuationV2.Review pending = FcosTradeDocumentValuationV2.project(
            invoice, INVOICE_DATE, eur, new Map<String,FcosTradeValuation.ApprovedRate>());
        System.assertEquals(null, pending.nativeTotal);
        System.assertEquals(null, pending.lockedUsdTotal);
        System.assertEquals(true, charge.chargeRatePending);
        System.assertNotEquals(fingerprint, pending.fingerprint);
    }
    @IsTest static void confirmedSideMixedChargeBindsRateTermsAndImmutableLine() {
        FcosTradeDocumentValuationV2.Scope scope = scope('Buy', 'USD');
        scope.lines.clear();
        FcosTradeDocumentService.Line fuel = line('000000000001', 100);
        FcosTradeDocumentService.Line chargeLine = new FcosTradeDocumentService.Line();
        Id chargeId = fakeId(STEM_Extra_Cost__c.SObjectType, '000000000002');
        chargeLine.id = chargeId;
        chargeLine.name = 'Independent charge';
        chargeLine.quantity = 2;
        chargeLine.unit = 'MT';
        FcosTradeChargePricing.Review original = FcosTradeChargePricing.projectAtApprovedRate(
            scope.stemId, chargeId, 'Buy', 'EUR', false,
            new FcosTradeChargePricing.Terms(3, 10, null), INVOICE_DATE, rate('EUR/USD', APPROVAL_ID, 1.25));
        STEM_Extra_Cost__c charge = new STEM_Extra_Cost__c(Id=chargeId, Fixed__c=false, Quantity__c=2,
            Buy_Charge_Pricing__c=JSON.serialize(original));
        scope.lines.add(fuel);
        scope.lines.add(chargeLine);
        scope.independentCharges.put(chargeId, charge);
        Map<String,FcosTradeValuation.ApprovedRate> rates = new Map<String,FcosTradeValuation.ApprovedRate>{
            'EUR'=>rate('EUR/USD', APPROVAL_ID, 1.25)};
        Integer dmlBefore = Limits.getDmlStatements();
        FcosTradeDocumentValuationV2.Review reviewed = FcosTradeDocumentValuationV2.project(scope, INVOICE_DATE, null, rates);
        System.assertEquals(112.50, reviewed.nativeTotal);
        System.assertEquals(112.50, reviewed.lockedUsdTotal);
        System.assertEquals(10, chargeLine.originalChargeAmount);
        System.assertEquals('ConvertedCharge', chargeLine.pricingMode);
        List<Trade_Document_Line__c> snapshots = FcosTradeDocumentLineService.projectV2Lines(reviewed);
        Trade_Document_Line__c stored;
        for (Trade_Document_Line__c item : snapshots) if (item.Source_Record_Id__c == String.valueOf(chargeId)) stored = item;
        System.assertNotEquals(null, stored);
        System.assertEquals(12.50, FcosTradeDocumentLineService.nativeAmount(stored));
        System.assertEquals(chargeLine.chargeConversionEvidence, stored.Charge_Conversion__c);
        String approvedFingerprint = reviewed.fingerprint;
        rates.put('EUR', rate('EUR/USD', NEW_APPROVAL_ID, 1.25));
        FcosTradeDocumentValuationV2.Review changedRate = FcosTradeDocumentValuationV2.project(scope, INVOICE_DATE, null, rates);
        System.assertNotEquals(approvedFingerprint, changedRate.fingerprint);
        try {
            FcosTradeDocumentValuationV2.requireReviewed(changedRate, approvedFingerprint);
            System.assert(false, 'Changed rate identity requires fresh review.');
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) { }
        original.original.minimum = 11;
        charge.Buy_Charge_Pricing__c = JSON.serialize(original);
        rates.put('EUR', rate('EUR/USD', APPROVAL_ID, 1.25));
        FcosTradeDocumentValuationV2.Review changedTerms = FcosTradeDocumentValuationV2.project(scope, INVOICE_DATE, null, rates);
        System.assertNotEquals(approvedFingerprint, changedTerms.fingerprint);
        try {
            FcosTradeDocumentValuationV2.requireReviewed(changedTerms, approvedFingerprint);
            System.assert(false, 'Changed terms require fresh review.');
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) { }
        FcosTradeDocumentValuationV2.Review pending = FcosTradeDocumentValuationV2.project(scope, INVOICE_DATE, null,
            new Map<String,FcosTradeValuation.ApprovedRate>());
        System.assertEquals(null, pending.lockedUsdTotal);
        try {
            FcosTradeDocumentValuationV2.requireReviewed(pending, pending.fingerprint);
            System.assert(false, 'Missing charge rate must prevent finalization.');
        } catch (FcosTradeDocumentValuationV2.InvoiceValuationException expected) { }
        System.assertEquals(dmlBefore, Limits.getDmlStatements(), 'Projection and staged line evidence must not write.');
        System.assertEquals(0, Limits.getCallouts());
    }
}
