@IsTest
private class FcosTradeCurrencyV2InheritanceTest {
    private static final String ACTOR_NAME = 'V2 inheritance operator';
    private static final String STANDARD_TRADER_NAME = 'V2 inheritance standard trader';
    private static final String QUOTE_NAME = 'V2 inheritance target';
    private static final String APPROVED_RATE_ID = '12345678-abcd-4321-9876-123456789abc';

    private class ApprovedRateMock implements HttpCalloutMock {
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
                    'rateId'=>APPROVED_RATE_ID, 'rate'=>'1.25',
                    'effectiveFrom'=>payload.get('valuationDate'), 'effectiveTo'=>payload.get('valuationDate')
                }
            }));
            return response;
        }
    }

    @TestSetup static void createBidAndEmptyOffer() {
        Map<String,Id> profiles = new Map<String,Id>();
        for (Profile entry : [SELECT Id,Name FROM Profile
            WHERE Name IN ('Sales Support','FCB Trader') AND PermissionsModifyAllData=false]) {
            profiles.put(entry.Name, entry.Id);
        }
        User actor = newActor('fxv2ln', ACTOR_NAME, profiles.get('Sales Support'));
        User trader = newActor('fxv2ltr', STANDARD_TRADER_NAME, profiles.get('FCB Trader'));
        insert new List<User>{actor, trader};
        Id entry = [SELECT Id FROM PermissionSet WHERE Name='Fcos_Trading_FX_Access' LIMIT 1].Id;
        insert new List<PermissionSetAssignment>{
            new PermissionSetAssignment(AssigneeId=actor.Id, PermissionSetId=entry),
            new PermissionSetAssignment(AssigneeId=trader.Id, PermissionSetId=entry)
        };
        Test.startTest();
        System.runAs(actor) {
            Account buyer = TestDataFactory.createTestAccount('V2 lineage buyer', 'BUYER', true);
            Account supplier = TestDataFactory.createTestAccount('V2 lineage supplier', 'SUPPLIER', true);
            Port__c port = TestDataFactory.createTestPort('Singapore', 'SINGAPORE', true);
            Pricebook2 pricebook = TestDataFactory.insertPricebook('Standard Price Book', true);
            Product2 product = TestDataFactory.insertTestProduct('V2 lineage petroleum', pricebook.Id, 'PETROLEUM', true);
            Id productId = product.Id;
            if ([SELECT COUNT() FROM PricebookEntry WHERE Pricebook2Id=:pricebook.Id AND Product2Id=:productId] == 0) {
                Id standardPricebook = Test.getStandardPricebookId();
                if ([SELECT COUNT() FROM PricebookEntry WHERE Pricebook2Id=:standardPricebook AND Product2Id=:productId] == 0) {
                    insert new PricebookEntry(Pricebook2Id=standardPricebook, Product2Id=productId, UnitPrice=100, IsActive=true);
                }
                insert new PricebookEntry(Pricebook2Id=pricebook.Id, Product2Id=productId, UnitPrice=100, IsActive=true);
            }
            TestDataFactory.createTestPaymentTerm('7', 'Buyer', true);
            TestDataFactory.createTestPaymentTerm('2 P', 'Supplier', true);
            Opportunity enquiry = TestDataFactory.createTestEnquiry('V2 lineage enquiry', buyer.Id, null,
                'Offer Sent & Negotiation', Date.today(), false, Time.newInstance(1,2,3,4), 10000);
            enquiry.Pricebook2Id = pricebook.Id;
            insert enquiry;
            Quote target = TestDataFactory.createTestQuote(QUOTE_NAME, enquiry.Id, port.Id, false);
            target.Quote_Buyer__c = buyer.Id;
            target.Status = 'Offer Sent & Negotiation';
            target.Pricebook2Id = pricebook.Id;
            if (Quote.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode')) target.put('CurrencyIsoCode','USD');
            insert target;
            TestDataFactory.createTestSupplierBid(target.Id, port.Id, productId, supplier.Id,
                2, 80, System.now().addDays(1), false, null, 0, true);
        }
        Test.stopTest();
    }

    private static User newActor(String aliasName, String label, Id profileId) {
        return new User(Alias=aliasName, LastName=label, Email=aliasName+'@example.invalid',
            Username=aliasName+'.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=profileId);
    }

    @IsTest static void standardTraderCannotUseManagedBidThroughReadinessOrWriter() {
        Id sourceId = bid().Id;
        User trader = [SELECT Id FROM User WHERE LastName=:STANDARD_TRADER_NAME LIMIT 1];
        settings(true);
        System.runAs(trader) {
            System.assert(FeatureManagement.checkPermission('Fcos_Trading_FX_Entry'));
            System.assertEquals(false, Supplier_Bid__c.SObjectType.getDescribe().isAccessible());
            Test.startTest();
            try {
                FcosTradeCurrencyController.previewBidStemEditor(sourceId, 'Buy');
                System.assert(false, 'Unqualified Bid data must not be exposed.');
            } catch (FcosTradeCurrencyService.TradeFxException refused) {
                System.assert(refused.getMessage().contains('unavailable'));
            }
            try {
                FcosTradeCurrencyService.reviewV2(bidRequest(sourceId));
                System.assert(false, 'FX Entry alone may not grant native Bid edit access.');
            } catch (FcosTradeCurrencyService.TradeFxException refused) {
                System.assert(refused.getMessage().contains('sharing parent'));
            }
            System.assertEquals(0, Limits.getCallouts());
            System.assertEquals(0, Limits.getDmlStatements());
            Test.stopTest();
        }
        System.assertEquals(null, [SELECT Buy_FX_Side__c FROM Supplier_Bid__c WHERE Id=:sourceId].Buy_FX_Side__c);
    }

    @IsTest static void scopedBidEvidenceCarriesToOfferWithoutAnotherRateLookup() {
        System.runAs(actor()) {
            Supplier_Bid__c source = bid();
            QuoteLineItem destination = line(source, true);
            settings(true);
            Test.startTest();
            Id sourceSideId = confirmBid(source.Id);
            Integer callouts = Limits.getCallouts();
            insert destination;
            System.assertEquals(callouts, Limits.getCallouts());
            Test.stopTest();

            QuoteLineItem stored = [SELECT Buy_Currency__c, Buy_Native_Unit_Price__c, Buy_USD_Unit_Price_Precise__c,
                Buy_FX_Side__c, Sell_Native_Unit_Price__c FROM QuoteLineItem WHERE Id=:destination.Id];
            System.assertEquals('USD', stored.Buy_Currency__c);
            System.assertEquals(80.12345678, stored.Buy_Native_Unit_Price__c);
            System.assertEquals(100.15432098, stored.Buy_USD_Unit_Price_Precise__c);
            System.assertEquals(null, stored.Sell_Native_Unit_Price__c);
            Trade_Currency_Side__c inherited = [SELECT Source_Side__c, FX_Native_Currency__c, FX_Revision__c, FX_Valuation_Date__c
                FROM Trade_Currency_Side__c WHERE Id=:stored.Buy_FX_Side__c];
            Trade_Currency_Side__c original = [SELECT FX_Valuation_Date__c FROM Trade_Currency_Side__c WHERE Id=:sourceSideId];
            System.assertEquals(sourceSideId, inherited.Source_Side__c);
            System.assertEquals('EUR', inherited.FX_Native_Currency__c);
            System.assertEquals(APPROVED_RATE_ID, inherited.FX_Revision__c);
            System.assertEquals(original.FX_Valuation_Date__c, inherited.FX_Valuation_Date__c);
            Database.SaveResult duplicate = Database.insert(line(source, true), false);
            System.assertEquals(false, duplicate.isSuccess());
            System.assert(duplicate.getErrors()[0].getMessage().contains('empty matching target side'));
        }
    }

    @IsTest static void disabledAdmissionBlocksOnlyMarkedOriginInMixedInsert() {
        System.runAs(actor()) {
            Supplier_Bid__c source = bid();
            QuoteLineItem destination = line(source, true);
            QuoteLineItem ordinary = line(source, false);
            settings(true);
            Test.startTest();
            confirmBid(source.Id);
            settings(false);
            Integer callouts = Limits.getCallouts();
            List<Database.SaveResult> outcome = Database.insert(new List<QuoteLineItem>{destination, ordinary}, false);
            System.assertEquals(callouts, Limits.getCallouts());
            Test.stopTest();
            System.assertEquals(false, outcome[0].isSuccess());
            System.assert(outcome[0].getErrors()[0].getMessage().contains('v2 lineage workflow'));
            System.assertEquals(true, outcome[1].isSuccess(), JSON.serialize(outcome[1].getErrors()));
        }
    }

    private static Id confirmBid(Id sourceId) {
        System.assert(Supplier_Bid__c.SObjectType.getDescribe().isUpdateable());
        System.assert(Supplier_Bid_Extra_Cost__c.SObjectType.getDescribe().isUpdateable());
        Test.setMock(HttpCalloutMock.class, new ApprovedRateMock());
        Map<String,Object> preview = (Map<String,Object>)JSON.deserializeUntyped(
            FcosTradeCurrencyController.previewBidStemEditor(sourceId, 'Buy'));
        Map<String,Object> scope = (Map<String,Object>)preview.get('v2');
        System.assertEquals(true, scope.get('entryAllowed'));
        String terms = JSON.serialize(new List<Object>{new Map<String,Object>{
            'rowId'=>sourceId, 'unitPrice'=>'80.12345678', 'minimum'=>null, 'lumpSum'=>null
        }});
        Map<String,Object> review = (Map<String,Object>)JSON.deserializeUntyped(
            FcosTradeCurrencyController.reviewBidStemV2(sourceId, 'Buy', 'EUR', terms));
        Map<String,Object> saved = (Map<String,Object>)JSON.deserializeUntyped(
            FcosTradeCurrencyController.confirmBidStemV2(sourceId, 'Buy', 'EUR', terms, (String)review.get('fingerprint')));
        return (Id)(String)saved.get('sideId');
    }

    private static FcosTradeCurrencyService.V2PricingRequest bidRequest(Id sourceId) {
        FcosTradeCurrencyService.V2PricingRequest request = new FcosTradeCurrencyService.V2PricingRequest();
        request.recordId = sourceId;
        request.direction = 'Buy';
        request.currencyCode = 'EUR';
        request.nativePricesById = new Map<Id,FcosTradeSideValuation.Prices>{
            sourceId=>new FcosTradeSideValuation.Prices(80.12345678, null, null)
        };
        return request;
    }

    private static void settings(Boolean entry) {
        Fcos_Trading_FX_Setting__c settings = new Fcos_Trading_FX_Setting__c(
            Enabled__c=false, Valuation_V2_Enabled__c=true, Valuation_V2_Entry_Enabled__c=entry);
        FcosCompanyFxRateService.settingsOverride = settings;
        FcosTradeCurrencyService.v2EntrySettingsOverride = settings;
    }

    private static User actor() { return [SELECT Id FROM User WHERE LastName=:ACTOR_NAME LIMIT 1]; }
    private static Supplier_Bid__c bid() {
        return [SELECT Id,Port__c,Supplier__c,Product__c FROM Supplier_Bid__c LIMIT 1];
    }

    private static QuoteLineItem line(Supplier_Bid__c source, Boolean linked) {
        Quote target = [SELECT Id,Pricebook2Id FROM Quote WHERE Name=:QUOTE_NAME LIMIT 1];
        Id supplierTerm = [SELECT Id FROM Payment_Term__c WHERE Name='2 P' LIMIT 1].Id;
        Id buyerTerm = [SELECT Id FROM Payment_Term__c WHERE Name='7' LIMIT 1].Id;
        QuoteLineItem row = TestDataFactory.createTestQuoteLineItem(target.Id, source.Port__c, source.Product__c,
            2, 150, source.Supplier__c, Date.today().addDays(1), target.Pricebook2Id,
            supplierTerm, buyerTerm, false, false);
        row.Supplier_Bid__c = linked ? source.Id : null;
        return row;
    }
}
