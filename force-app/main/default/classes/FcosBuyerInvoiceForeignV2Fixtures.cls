@IsTest
public class FcosBuyerInvoiceForeignV2Fixtures {
    private static final Date INVOICE_DATE = Date.newInstance(2026, 11, 30);
    private static final String RATE_ID = '11111111-1111-4111-8111-111111111111';

    private static final String SUPPLIER_RATE_ID = '22222222-2222-4222-8222-222222222222';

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
        List<PermissionSetAssignment> grants = new List<PermissionSetAssignment>();
        for (PermissionSet permission : [SELECT Id FROM PermissionSet WHERE Name IN
            ('Fcos_Trading_FX_Access','Fcos_Trading_FX_Amend_Access','FCOS_Variable_Charges_User')]) {
            grants.add(new PermissionSetAssignment(AssigneeId=actor.Id, PermissionSetId=permission.Id));
        }
        System.assertEquals(3, grants.size());
        insert grants;
        Test.startTest();
        System.runAs(actor) {
            Fcos_Trading_FX_Setting__c setting = Fcos_Trading_FX_Setting__c.getOrgDefaults();
            setting.SetupOwnerId=UserInfo.getOrganizationId();
            setting.Enabled__c=true;
            setting.Valuation_V2_Enabled__c=true;
            setting.Valuation_V2_Entry_Enabled__c=true;
            upsert setting;
            TestDataFactory.prepareDataForNominationConfirmationFlow();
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
        private Boolean invoiceRate;
        private String rateId=RATE_ID;
        RateResponse(String currencyCode, Boolean invoiceRate) { this.currencyCode=currencyCode; this.invoiceRate=invoiceRate; }
        public HttpResponse respond(HttpRequest request) {
            Map<String,Object> body=(Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            String pair=(String)body.get('pair');
            if (currencyCode != null) System.assertEquals(currencyCode == 'EUR' ? 'EUR/USD' : 'USD/HKD', pair);
            System.assert(new Set<String>{'EUR/USD','USD/HKD'}.contains(pair));
            if (invoiceRate) System.assertEquals('2026-11-30', body.get('valuationDate'));
            Map<String,Object> rate=new Map<String,Object>{'rateId'=>rateId,
                'rate'=>pair == 'EUR/USD' ? '1.25' : '7.8',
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
            Test.stopTest();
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
        }
    }

}
