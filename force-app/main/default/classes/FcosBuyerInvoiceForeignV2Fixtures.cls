@IsTest
public class FcosBuyerInvoiceForeignV2Fixtures {
    private static final Date INVOICE_DATE = Date.newInstance(2026, 11, 30);
    private static final Date PAYMENT_DATE = INVOICE_DATE.addDays(1);
    private static final String RATE_ID = '11111111-1111-4111-8111-111111111111';

    private static final String SUPPLIER_RATE_ID = '22222222-2222-4222-8222-222222222222';

    public static void prepareInvoiceStem() {
        TestDataFactory.prepareEnquiryToQuoteData();
        Vessel__c vessel = TestDataFactory.createTestVessel('TEST', '1234567', null, true);
        Quote offer = [SELECT Id, OpportunityId, Status FROM Quote LIMIT 1];
        update new Opportunity(Id=offer.OpportunityId, Vessel__c=vessel.Id);
        closeInvoiceQuote(offer);
    }

    public static void prepareNominationConfirmationStem() {
        Pricebook2 pricebook = TestDataFactory.insertPricebook('Standard Price Book', true);
        Product2 product = TestDataFactory.insertTestProduct('DMA ISO2017 S0.1%', pricebook.Id, 'PETROLEUM', true);
        Account supplier = TestDataFactory.createTestAccount('Test Supplier', 'SUPPLIER', true);
        Account buyer = TestDataFactory.createTestAccount('Test Buyer', 'BUYER', true);
        Payment_Term__c supplierTerm = TestDataFactory.createTestPaymentTerm('2 P', 'Supplier', true);
        Payment_Term__c buyerTerm = TestDataFactory.createTestPaymentTerm('7', 'Buyer', true);
        Vessel__c vessel = TestDataFactory.createTestVessel('TEST', '1234567', null, true);
        Opportunity enquiry = TestDataFactory.createTestEnquiry('Test Enquiry', buyer.Id, vessel.Id,
            'Offer Sent & Negotiation', Date.today(), true, Time.newInstance(1, 2, 3, 4), 10000);
        Port__c port = TestDataFactory.createTestPort('Test port', 'CHINA', true);
        Broker_Enquiry__c broker = TestDataFactory.createTestBrokerEnquiry(null, enquiry.Id, true, false);
        broker.Buyer__c = enquiry.AccountId;
        // Seed synthetic relationships before exercising the restricted actor.
        Database.insert(broker, true, AccessLevel.SYSTEM_MODE);
        Quote offer = [SELECT Id, Status FROM Quote WHERE OpportunityId = :enquiry.Id LIMIT 1];
        QuoteLineItem line = TestDataFactory.createTestQuoteLineItem(offer.Id, port.Id, product.Id, 100, 600,
            supplier.Id, Date.today(), pricebook.Id, supplierTerm.Id, buyerTerm.Id, true, true);
        Special_Term__c specialTerm = TestDataFactory.createTestSpecialTerm('Test special term 1', 'Test text 1', false);
        Database.insert(specialTerm, true, AccessLevel.SYSTEM_MODE);
        TestDataFactory.createTestEnquirySpecialTerm(enquiry.Id, specialTerm.Id, 'Test reason1', new List<String>{line.Id}, true);

        Boolean originalLocker = ContextManager.avoidLockerRecursion;
        try {
            ContextManager.avoidLockerRecursion = false;
            closeInvoiceQuote(offer);
        } finally {
            ContextManager.avoidLockerRecursion = originalLocker;
        }
    }

    private static void closeInvoiceQuote(Quote offer) {
        Map<Id, Quote> before = new Map<Id, Quote>{offer.Id=>offer.clone(true)};
        offer.Status = 'Closed Won';
        Map<Id, Quote> after = new Map<Id, Quote>{offer.Id=>offer};
        Boolean originalSkip = ContextManager.skipTriggers;
        Boolean originalRecursion = ContextManager.avoidStemRecursion;
        // The synthetic STEM needs pricing and a buyer confirmation. Skipping its creation triggers
        // keeps the separate vessel-report upload out of the test transaction.
        try {
            ContextManager.skipTriggers = true;
            update offer;
            QuoteTriggerHandler.createStemForPortAndStemLineItemForProducts(after, before);
        } finally {
            ContextManager.skipTriggers = originalSkip;
            ContextManager.avoidStemRecursion = originalRecursion;
        }
        QuoteTriggerHandler.createNominationForBuyer(before, new List<Quote>{offer});
    }

    public static void fixture(String currencyCode) {
        fixture(currencyCode, false);
    }

    public static void fixture(String currencyCode, Boolean mixed) {
        Profile trader = [SELECT Id FROM Profile WHERE Name='FCB Trader' AND PermissionsModifyAllData=false LIMIT 1];
        User actor = new User(Alias='buyfxv2', LastName='Foreign buyer invoice v2', Email='buyfxv2@example.invalid',
            Username='buyfxv2.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=trader.Id);
        insert actor;
        Set<String> names = new Set<String>{'Fcos_Trading_FX_Access','Fcos_Trading_FX_Amend_Access','FCOS_Variable_Charges_User'};
        if (mixed) names.addAll(new Set<String>{'Fcos_Trading_FX_Settlement','Fcos_Trading_FX_Data'});
        List<PermissionSetAssignment> grants = new List<PermissionSetAssignment>();
        for (PermissionSet permission : [SELECT Id FROM PermissionSet WHERE Name IN :names]) {
            grants.add(new PermissionSetAssignment(AssigneeId=actor.Id, PermissionSetId=permission.Id));
        }
        System.assertEquals(names.size(), grants.size());
        insert grants;
        Test.startTest();
        System.runAs(actor) {
            Fcos_Trading_FX_Setting__c setting = Fcos_Trading_FX_Setting__c.getOrgDefaults();
            setting.SetupOwnerId=UserInfo.getOrganizationId();
            setting.Enabled__c=false;
            setting.Cash_Enabled__c=false;
            setting.Valuation_V2_Enabled__c=true;
            setting.Valuation_V2_Entry_Enabled__c=true;
            upsert setting;
            prepareInvoiceStem();
            STEM_Line_Item__c line = [SELECT Id, STEM__c FROM STEM_Line_Item__c
                WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
            STEM__c stem = [SELECT Account__c, Port__c FROM STEM__c WHERE Id=:line.STEM__c WITH SYSTEM_MODE];
            update new Account(Id=stem.Account__c, Banking_Preference__c='DBS');
            Database.update(new Port__c(Id=stem.Port__c, Country__c='HONG KONG'), true, AccessLevel.SYSTEM_MODE);
            DBS_Bank__c bank = DBS_Bank__c.getOrgDefaults();
            if (bank == null) bank = new DBS_Bank__c(SetupOwnerId=UserInfo.getOrganizationId());
            bank.Beneficiary_Bank__c='Synthetic bank';
            bank.Beneficiary__c='Synthetic beneficiary';
            bank.Account_No__c='Synthetic account';
            upsert bank;
            Test.setMock(HttpCalloutMock.class, new RateResponse(mixed ? null : currencyCode, false));
            System.enqueueJob(new ConfirmSide(line.Id, currencyCode));
            if (mixed) System.enqueueJob(new ConfirmHkdSupplier(line.Id));
        }
        Test.stopTest();
    }

    private class ConfirmSide implements Queueable, Database.AllowsCallouts {
        private Id lineId;
        private String currencyCode;
        ConfirmSide(Id lineId, String currencyCode) {
            this.lineId = lineId;
            this.currencyCode = currencyCode;
        }
        public void execute(QueueableContext context) {
            confirmSide(lineId, currencyCode);
        }
    }

    private class ConfirmHkdSupplier implements Queueable, Database.AllowsCallouts {
        private Id lineId;
        ConfirmHkdSupplier(Id lineId) { this.lineId=lineId; }
        public void execute(QueueableContext context) {
            STEM_Line_Item__c selected=[SELECT STEM__c, Original_Supplier__c FROM STEM_Line_Item__c
                WHERE Id=:lineId WITH SYSTEM_MODE];
            Id stemId=selected.STEM__c;
            Id supplierId=selected.Original_Supplier__c;
            FcosTradeCurrencyService.V2PricingRequest proposed=new FcosTradeCurrencyService.V2PricingRequest();
            proposed.recordId=lineId;
            proposed.direction='Buy';
            proposed.currencyCode='HKD';
            proposed.amendmentReason='Synthetic HKD supplier on the mixed currency STEM';
            proposed.nativePricesById=new Map<Id,FcosTradeSideValuation.Prices>();
            for (STEM_Line_Item__c row : [SELECT Id, Buy_USD_Unit_Price_Precise__c, Unit_Buy_At__c FROM STEM_Line_Item__c
                WHERE STEM__c=:stemId AND Original_Supplier__c=:supplierId AND Cancelled__c=false WITH SYSTEM_MODE]) {
                Decimal price=row.Buy_USD_Unit_Price_Precise__c ?? row.Unit_Buy_At__c;
                proposed.nativePricesById.put(row.Id, new FcosTradeSideValuation.Prices(price, null, null));
            }
            for (STEM_Extra_Cost__c row : [SELECT Id, Fixed__c, Buy_USD_Unit_Price_Precise__c, Unit_Cost__c,
                Minimum_Buy_At__c, Lumpsum_Cost__c FROM STEM_Extra_Cost__c
                WHERE STEM__c=:stemId AND Supplier__c=:supplierId AND Cancelled__c=false WITH SYSTEM_MODE]) {
                Decimal price=row.Buy_USD_Unit_Price_Precise__c ?? (row.Fixed__c ? 0 : row.Unit_Cost__c);
                proposed.nativePricesById.put(row.Id, new FcosTradeSideValuation.Prices(price, row.Minimum_Buy_At__c, row.Lumpsum_Cost__c));
            }
            FcosTradeCurrencyService.V2Review reviewed=FcosTradeCurrencyService.reviewV2(proposed);
            System.assertNotEquals(null, FcosTradeCurrencyService.confirmV2(proposed, reviewed.fingerprint));
        }
    }

    private class RateResponse implements HttpCalloutMock {
        private String currencyCode;
        private Date expectedDate;
        private String rateId=RATE_ID;
        private String agreedRate;
        RateResponse(String currencyCode, Boolean invoiceRate) {
            this.currencyCode=currencyCode;
            this.expectedDate=invoiceRate ? INVOICE_DATE : null;
        }
        public HttpResponse respond(HttpRequest request) {
            Map<String,Object> body=(Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            String pair=(String)body.get('pair');
            if (currencyCode != null) System.assertEquals(currencyCode == 'EUR' ? 'EUR/USD' : 'USD/HKD', pair);
            System.assert(new Set<String>{'EUR/USD','USD/HKD'}.contains(pair));
            if (expectedDate != null) System.assertEquals(String.valueOf(expectedDate), body.get('valuationDate'));
            Map<String,Object> rate=new Map<String,Object>{'rateId'=>rateId,
                'rate'=>agreedRate ?? (pair == 'EUR/USD' ? '1.25' : '7.8'),
                'effectiveFrom'=>body.get('valuationDate'), 'effectiveTo'=>body.get('valuationDate')};
            HttpResponse response=new HttpResponse();
            response.setStatusCode(200);
            response.setBody(JSON.serialize(new Map<String,Object>{'ok'=>true, 'version'=>2, 'purpose'=>'valuation',
                'environment'=>'devee', 'orgId'=>request.getHeader('x-salesforce-org-id'),
                'requestId'=>request.getHeader('x-salesforce-event-id'), 'pair'=>pair,
                'valuationDate'=>body.get('valuationDate'), 'rate'=>rate}));
            return response;
        }
    }

    private static void confirmSide(Id sourceId, String currencyCode) {
        STEM_Line_Item__c source=[SELECT STEM__c FROM STEM_Line_Item__c WHERE Id=:sourceId WITH SYSTEM_MODE];
        FcosTradeCurrencyService.V2PricingRequest pricing=new FcosTradeCurrencyService.V2PricingRequest();
        pricing.recordId=sourceId; pricing.direction='Sell'; pricing.currencyCode=currencyCode;
        pricing.amendmentReason='Retain confirmed history for foreign invoice fixture';
        pricing.nativePricesById=new Map<Id,FcosTradeSideValuation.Prices>();
        for (STEM_Line_Item__c line : [SELECT Id, Unit_Sell_At__c, Sell_USD_Unit_Price_Precise__c
            FROM STEM_Line_Item__c WHERE STEM__c=:source.STEM__c AND Cancelled__c=false WITH SYSTEM_MODE]) {
            Decimal price=line.Sell_USD_Unit_Price_Precise__c ?? line.Unit_Sell_At__c;
            pricing.nativePricesById.put(line.Id, new FcosTradeSideValuation.Prices(price, null, null));
        }
        for (STEM_Extra_Cost__c line : [SELECT Id, Fixed__c, Unit_Price__c, Sell_USD_Unit_Price_Precise__c,
            Minimum_Sell_At__c, Lumpsum_Price__c FROM STEM_Extra_Cost__c
            WHERE STEM__c=:source.STEM__c AND Cancelled__c=false WITH SYSTEM_MODE]) {
            Decimal price=line.Sell_USD_Unit_Price_Precise__c ?? (line.Fixed__c ? 0 : line.Unit_Price__c);
            pricing.nativePricesById.put(line.Id, new FcosTradeSideValuation.Prices(price, line.Minimum_Sell_At__c, line.Lumpsum_Price__c));
        }
        FcosTradeCurrencyService.V2Review review=FcosTradeCurrencyService.reviewV2(pricing);
        System.assertNotEquals(null, FcosTradeCurrencyService.confirmV2(pricing, review.fingerprint));
    }

    public static void exercise(String currencyCode, String operationId) {
        User actor=[SELECT Id FROM User WHERE LastName='Foreign buyer invoice v2' LIMIT 1];
        STEM_Line_Item__c source=[SELECT Id, STEM__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            Test.setMock(HttpCalloutMock.class, new RateResponse(currencyCode, true));
            Test.startTest();
            FcosBuyerInvoiceValuationV2.Request request=new FcosBuyerInvoiceValuationV2.Request();
            request.stemId=source.STEM__c; request.lineIds=new List<Id>{source.Id};
            request.invoiceDate=INVOICE_DATE; request.deliveryDate=INVOICE_DATE.addDays(-1);
            request.invoiceDueDate=INVOICE_DATE.addDays(30);
            Integer beforeReview=Limits.getDmlStatements();
            FcosBuyerInvoiceValuationV2.Review review=FcosBuyerInvoiceValuationV2.review(request);
            System.assertEquals(beforeReview, Limits.getDmlStatements());
            System.assertEquals(currencyCode, review.currencyCode);
            System.assertEquals(INVOICE_DATE, review.invoiceDate);
            System.assertEquals(RATE_ID, review.approvedRateId);
            Decimal expected=(currencyCode == 'EUR' ? review.nativeAmount * 1.25 : review.nativeAmount / 7.8).setScale(2, RoundingMode.HALF_UP);
            System.assertEquals(expected, review.accountingUsd);
            Id invoiceId=FcosBuyerInvoiceValuationV2.record(request, review.fxFingerprint, review.intentFingerprint, operationId);
            Test.stopTest();
            Invoice__c invoice=[SELECT FX_Native_Currency__c, FX_Valuation_Date__c, FX_Valuation_Basis__c,
                Document_Native_Amount__c, Amount__c, Document_FX_Rate__c, Document_FX_Revision__c,
                Document_Currency__c, Document_HKD_Amount__c FROM Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(currencyCode, invoice.FX_Native_Currency__c);
            System.assertEquals(INVOICE_DATE, invoice.FX_Valuation_Date__c);
            System.assertEquals('invoice-date-v2', invoice.FX_Valuation_Basis__c);
            System.assertEquals(review.nativeAmount, invoice.Document_Native_Amount__c);
            System.assertEquals(expected, invoice.Amount__c);
            System.assertEquals(review.approvedRate, invoice.Document_FX_Rate__c);
            System.assertEquals(RATE_ID, invoice.Document_FX_Revision__c);
            System.assertEquals('USD', invoice.Document_Currency__c);
            System.assertEquals(null, invoice.Document_HKD_Amount__c);
            List<Trade_Document_Line__c> lines=[SELECT Source_Record_Id__c, Native_Amount__c, Accounting_USD__c
                FROM Trade_Document_Line__c WHERE Buyer_Invoice__c=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(1, lines.size());
            System.assertEquals(String.valueOf(source.Id), lines[0].Source_Record_Id__c);
            System.assertEquals(review.nativeAmount, lines[0].Native_Amount__c);
            System.assertEquals(expected, lines[0].Accounting_USD__c);
        }
    }
    public static void exerciseProformaAndFinal(String currencyCode) {
        User actor=[SELECT Id FROM User WHERE LastName='Foreign buyer invoice v2' LIMIT 1];
        STEM_Line_Item__c source=[SELECT Id, STEM__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        System.runAs(actor) {
            Date proformaDate=INVOICE_DATE.addDays(-2);
            RateResponse rates=new RateResponse(currencyCode, false);
            rates.expectedDate=proformaDate;
            Test.setMock(HttpCalloutMock.class, rates);
            Test.startTest();
            FcosBuyerInvoiceValuationV2.Request proforma=buyerDocument(source, proformaDate);
            proforma.proforma=true;
            proforma.deliveryDate=null;
            FcosBuyerInvoiceValuationV2.Review preview=FcosBuyerInvoiceValuationV2.review(proforma);
            System.assertEquals(currencyCode, preview.currencyCode);
            Id proformaId=FcosBuyerInvoiceValuationV2.record(proforma, preview.fxFingerprint, preview.intentFingerprint,
                '00000000-abcd-4123-8123-000000000304');
            String originalPdf=FcosBuyerInvoicePdfV2.attach(proformaId);
            System.assertEquals(originalPdf, FcosBuyerInvoicePdfV2.attach(proformaId));
            rates=new RateResponse(currencyCode, true);
            rates.rateId='33333333-3333-4333-8333-333333333333';
            rates.agreedRate=currencyCode=='EUR' ? '1.30' : '7.75';
            Test.setMock(HttpCalloutMock.class, rates);
            System.enqueueJob(new IssueFinalFromProforma(source, proformaId, originalPdf, preview.accountingUsd, preview.approvedRate));
            Test.stopTest();
        }
    }

    private static FcosBuyerInvoiceValuationV2.Request buyerDocument(STEM_Line_Item__c source, Date dateValue) {
        FcosBuyerInvoiceValuationV2.Request request=new FcosBuyerInvoiceValuationV2.Request();
        request.stemId=source.STEM__c;
        request.lineIds=new List<Id>{source.Id};
        request.invoiceDate=dateValue;
        request.deliveryDate=INVOICE_DATE.addDays(-1);
        request.invoiceDueDate=INVOICE_DATE.addDays(30);
        return request;
    }

    private class IssueFinalFromProforma implements Queueable, Database.AllowsCallouts {
        private STEM_Line_Item__c source;
        private Id proformaId;
        private String originalPdf;
        private Decimal originalUsd;
        private Decimal originalRate;
        IssueFinalFromProforma(STEM_Line_Item__c source, Id proformaId, String originalPdf, Decimal originalUsd, Decimal originalRate) {
            this.source=source;
            this.proformaId=proformaId;
            this.originalPdf=originalPdf;
            this.originalUsd=originalUsd;
            this.originalRate=originalRate;
        }
        public void execute(QueueableContext context) {
            FcosBuyerInvoiceValuationV2.Request finalRequest=buyerDocument(source, INVOICE_DATE);
            FcosBuyerInvoiceValuationV2.Review reviewed=FcosBuyerInvoiceValuationV2.review(finalRequest);
            System.assertNotEquals(originalRate, reviewed.approvedRate);
            System.assertNotEquals(originalUsd, reviewed.accountingUsd);
            String operationId='00000000-abcd-4123-8123-000000000305';
            Id finalId=FcosBuyerInvoiceValuationV2.record(finalRequest, reviewed.fxFingerprint, reviewed.intentFingerprint, operationId);
            System.assertEquals(finalId, FcosBuyerInvoiceValuationV2.record(finalRequest, reviewed.fxFingerprint, reviewed.intentFingerprint, operationId));
            Invoice__c issued=[SELECT Amount__c, FX_Valuation_Date__c, Document_FX_Rate__c, Final_Of_Proforma__c
                FROM Invoice__c WHERE Id=:finalId WITH SYSTEM_MODE];
            Invoice__c retained=[SELECT Name, File__c, Amount__c, FX_Valuation_Date__c, Document_FX_Rate__c
                FROM Invoice__c WHERE Id=:proformaId WITH SYSTEM_MODE];
            System.assertEquals(retained.Name, reviewed.proformaReference);
            System.assertEquals(proformaId, issued.Final_Of_Proforma__c);
            System.assertEquals(INVOICE_DATE, issued.FX_Valuation_Date__c);
            System.assertEquals(reviewed.approvedRate, issued.Document_FX_Rate__c);
            System.assertEquals(reviewed.accountingUsd, issued.Amount__c);
            System.assertEquals(INVOICE_DATE.addDays(-2), retained.FX_Valuation_Date__c);
            System.assertEquals(originalRate, retained.Document_FX_Rate__c);
            System.assertEquals(originalUsd, retained.Amount__c);
            System.assertEquals(originalPdf, retained.File__c);
        }
    }

    public static void exerciseMixedSupplier() {
        User actor=[SELECT Id FROM User WHERE LastName='Foreign buyer invoice v2' LIMIT 1];
        STEM_Line_Item__c source=[SELECT Id, STEM__c, Original_Supplier__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
        String scopeId=String.valueOf(source.STEM__c);
        System.runAs(actor) {
            Map<String,String> sides=new Map<String,String>();
            for (Trade_Currency_Side__c side : [SELECT Direction__c, FX_Native_Currency__c FROM Trade_Currency_Side__c
                WHERE Scope_Id__c=:scopeId AND Scope_Type__c='STEM' AND Confirmed_At__c!=null WITH SYSTEM_MODE]) {
                sides.put(side.Direction__c, side.FX_Native_Currency__c);
            }
            System.assertEquals('EUR', sides.get('Sell'));
            System.assertEquals('HKD', sides.get('Buy'));
            RateResponse rates=new RateResponse('HKD',true);
            rates.rateId=SUPPLIER_RATE_ID;
            Test.setMock(HttpCalloutMock.class,rates);
            Test.startTest();
            List<Id> lines=new List<Id>{source.Id};
            Map<String,Object> reviewed=FcosTradeDocumentService.reviewSupplierInvoiceV2(
                source.STEM__c,source.Original_Supplier__c,lines,INVOICE_DATE,INVOICE_DATE.addDays(-1),
                'Mixed synthetic supplier invoice','Synthetic supplier bank',null);
            System.assertEquals('HKD',reviewed.get('currencyCode'));
            Decimal nativeAmount=(Decimal)reviewed.get('nativeTotal');
            Decimal lockedUsd=(nativeAmount/7.8).setScale(2,RoundingMode.HALF_UP);
            System.assert(nativeAmount>0);
            System.assertEquals(lockedUsd,reviewed.get('usdTotal'));
            String operationId='00000000-abcd-4123-8123-000000000103';
            Id invoiceId=FcosTradeDocumentService.recordSupplierInvoiceV2(
                source.STEM__c,source.Original_Supplier__c,lines,INVOICE_DATE,INVOICE_DATE.addDays(-1),
                'Mixed synthetic supplier invoice','Synthetic supplier bank',null,
                (String)reviewed.get('fxFingerprint'),(String)reviewed.get('intentFingerprint'),operationId);
            Supplier_Invoice__c invoice=[SELECT STEM__c, Supplier__c, FX_Native_Currency__c, FX_Valuation_Date__c,
                FX_Valuation_Basis__c, Document_Native_Amount__c, Invoice_Amount__c, Document_FX_Revision__c
                FROM Supplier_Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(source.STEM__c,invoice.STEM__c);
            System.assertEquals(source.Original_Supplier__c,invoice.Supplier__c);
            System.assertEquals('HKD',invoice.FX_Native_Currency__c);
            System.assertEquals(INVOICE_DATE,invoice.FX_Valuation_Date__c);
            System.assertEquals('invoice-date-v2',invoice.FX_Valuation_Basis__c);
            System.assertEquals(nativeAmount,invoice.Document_Native_Amount__c);
            System.assertEquals(lockedUsd,invoice.Invoice_Amount__c);
            System.assertEquals(SUPPLIER_RATE_ID,invoice.Document_FX_Revision__c);

            ContentVersion file = new ContentVersion(Title='Synthetic supplier invoice',
                PathOnClient='supplier.pdf', VersionData=Blob.valueOf('Synthetic supplier evidence'));
            insert file;
            Id documentId=[SELECT ContentDocumentId FROM ContentVersion WHERE Id=:file.Id].ContentDocumentId;
            FcosTradeDocumentService.attachSupplierInvoiceV2File(invoiceId, documentId);
            FcosTradeDocumentService.attachSupplierInvoiceV2File(invoiceId, documentId);
            Supplier_Invoice__c issued = [SELECT Invoice_File__c FROM Supplier_Invoice__c WHERE Id=:invoiceId WITH SYSTEM_MODE];
            System.assertEquals(URL.getOrgDomainURL().toExternalForm()+'/'+documentId, issued.Invoice_File__c);
            System.assertEquals(1, [SELECT count() FROM ContentDocumentLink
                WHERE LinkedEntityId=:invoiceId AND ContentDocumentId=:documentId WITH SYSTEM_MODE]);
            System.enqueueJob(new VerifySupplierPaymentDate(source.Id, source.STEM__c, invoiceId, lockedUsd));
            Test.stopTest();
        }
    }

    private class VerifySupplierPaymentDate implements Queueable, Database.AllowsCallouts {
        private Id anchorId;
        private Id stemId;
        private Id invoiceId;
        private Decimal expectedInvoiceUsd;

        VerifySupplierPaymentDate(Id anchorId, Id stemId, Id invoiceId, Decimal expectedInvoiceUsd) {
            this.anchorId=anchorId;
            this.stemId=stemId;
            this.invoiceId=invoiceId;
            this.expectedInvoiceUsd=expectedInvoiceUsd;
        }

        public void execute(QueueableContext context) {
            FcosTradeCashService.EntryContext entry=FcosTradeCashService.entryContext(stemId);
            System.assertEquals(false,entry.legacyCashEnabled);
            System.assertEquals(true,entry.versionedCashEnabled);
            System.assertEquals(2,entry.sides.size());
            for (FcosTradeCashService.SideOption side : entry.sides) System.assertEquals(true,side.valuationV2);
            System.assertEquals(0,entry.events.size());
            System.assertEquals(0,entry.invoices.size());
            try {
                FcosTradeCashService.previewCash('{}');
                System.assert(false,'V2 activation must not enable legacy cash entry.');
            } catch (AuraHandledException expected) {
                System.assertNotEquals(null,expected);
            }
            RateResponse rates=new RateResponse('HKD',false);
            rates.expectedDate=PAYMENT_DATE;
            rates.rateId='33333333-3333-4333-8333-333333333333';
            rates.agreedRate='7.5';
            Test.setMock(HttpCalloutMock.class,rates);
            FcosTradeCashService.V2CaptureRequest payment=new FcosTradeCashService.V2CaptureRequest();
            payment.anchorId=anchorId;
            payment.direction='Buy';
            payment.paymentDate=PAYMENT_DATE;
            payment.nativeAmount=7.5;
            payment.bankCurrencyCode='HKD';
            payment.bankNativeAmount=payment.nativeAmount;
            payment.bankEvidence='Synthetic supplier cash paid in HKD';
            for (Schema.PicklistEntry bank : Payment__c.Bank__c.getDescribe().getPicklistValues()) {
                if (bank.isActive()) { payment.bankName=bank.getValue(); break; }
            }
            FcosTradeCashValuationV2.Capture capture=FcosTradeCashService.previewV2Cash(payment);
            System.assertEquals(1,capture.valuation.accountingUsd);
            Id eventId=FcosTradeCashService.recordV2Cash(payment,capture.fingerprint,
                '00000000-abcd-4123-8123-000000000104');
            FcosTradeCashAllocationPreviewV2.Preview reviewed=FcosTradeCashService.reviewInvoiceApplication(
                stemId,eventId,invoiceId,payment.nativeAmount,null);
            Map<String,Object> recorded=FcosTradeCashService.recordInvoiceApplication(
                stemId,eventId,invoiceId,payment.nativeAmount,null,reviewed.fingerprint,
                '00000000-abcd-4123-8123-000000000105');
            System.assertEquals('recorded', recorded.get('state'));
            FcosTradePaidInvoiceReportV2.Result report=FcosTradeCashService.invoiceCashReport(stemId,invoiceId);
            System.assertEquals('Buy',report.invoiceDirection);
            System.assertEquals('HKD',report.invoiceCurrencyCode);
            System.assertEquals(INVOICE_DATE,report.invoiceDate);
            System.assertEquals(expectedInvoiceUsd,report.invoiceUsdAmount);
            System.assertEquals(false,report.pending);
            System.assertEquals(1,report.cashLines.size());
            System.assertEquals(PAYMENT_DATE,report.cashLines[0].cashDate);
            System.assertEquals(payment.nativeAmount,report.nativeTotal);
            System.assertEquals(1,report.cashUsdTotal);
            System.assertEquals(1,report.cashLines[0].cashUsd);
        }
    }

}
