@IsTest
private class FcosTradeCurrencyControllerTest {
    private static final Id OFFER_ONE = '0QL000000000001';
    private static final Id OFFER_TWO = '0QL000000000002';
    private static final String TRADER_NAME = 'Trade v2 Offer editor test';

    private class OfferRateMock implements HttpCalloutMock {
        public HttpResponse respond(HttpRequest request) {
            Map<String,Object> body = (Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            System.assertEquals('EUR/USD', body.get('pair'));
            System.assertEquals('valuation', body.get('purpose'));
            HttpResponse response = new HttpResponse();
            response.setStatusCode(200);
            response.setBody(JSON.serialize(new Map<String,Object>{
                'ok'=>true, 'version'=>2, 'purpose'=>'valuation', 'environment'=>'devee',
                'orgId'=>request.getHeader('x-salesforce-org-id'), 'requestId'=>request.getHeader('x-salesforce-event-id'),
                'pair'=>body.get('pair'), 'valuationDate'=>body.get('valuationDate'),
                'rate'=>new Map<String,Object>{'rateId'=>'12345678-abcd-4321-9876-123456789abc', 'rate'=>'1.25',
                    'effectiveFrom'=>body.get('valuationDate'), 'effectiveTo'=>body.get('valuationDate')}
            }));
            return response;
        }
    }

    @TestSetup static void createSavedOffer() {
        Id profileId = [SELECT Id FROM Profile WHERE Name='FCB Trader' AND PermissionsModifyAllData=false LIMIT 1].Id;
        User actor = new User(Alias='fxv2ed', LastName=TRADER_NAME, Email='fxv2ed@example.invalid',
            Username='fxv2ed.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=profileId);
        insert actor;
        insert new PermissionSetAssignment(AssigneeId=actor.Id,
            PermissionSetId=[SELECT Id FROM PermissionSet WHERE Name='Fcos_Trading_FX_Access' LIMIT 1].Id);
        Test.startTest();
        System.runAs(actor) {
            TestDataFactory.prepareEnquiryToQuoteData();
        }
        Test.stopTest();
    }

    @IsTest static void savedOfferReviewAndConfirmationReturnSeparateScopedResponses() {
        User actor = [SELECT Id FROM User WHERE LastName=:TRADER_NAME LIMIT 1];
        System.runAs(actor) {
            Id recordId = [SELECT Id FROM QuoteLineItem LIMIT 1].Id;
            Fcos_Trading_FX_Setting__c settings = new Fcos_Trading_FX_Setting__c(
                Enabled__c=false, Valuation_V2_Enabled__c=true, Valuation_V2_Entry_Enabled__c=true);
            FcosTradeCurrencyService.v2EntrySettingsOverride = settings;
            FcosCompanyFxRateService.settingsOverride = settings;
            String proposal = JSON.serialize(new List<Object>{
                new Map<String,Object>{'rowId'=>recordId, 'unitPrice'=>'100.12345678', 'minimum'=>null, 'lumpSum'=>null}
            });
            Test.startTest();
            Test.setMock(HttpCalloutMock.class, new OfferRateMock());
            Map<String,Object> initial = decoded(FcosTradeCurrencyController.previewOfferEditor(recordId, 'Buy'));
            System.assertEquals('USD', ((Map<String,Object>)initial.get('v2')).get('nativeCurrencyCode'));
            Map<String,Object> review = decoded(FcosTradeCurrencyController.reviewOfferV2(recordId, 'Buy', 'EUR', proposal));
            System.assertEquals('EUR/USD', review.get('pair'));
            System.assertEquals('1.25', review.get('rate'));
            Map<String,Object> saved = decoded(FcosTradeCurrencyController.confirmOfferV2(
                recordId, 'Buy', 'EUR', proposal, (String)review.get('fingerprint')));
            Map<String,Object> current = decoded(FcosTradeCurrencyController.previewOfferEditor(recordId, 'Buy'));
            Test.stopTest();
            System.assertEquals(String.valueOf(recordId), saved.get('recordId'));
            System.assertEquals('Buy', saved.get('direction'));
            System.assertNotEquals(null, saved.get('sideId'));
            System.assertEquals(null, current.get('legacy'));
            System.assertEquals('EUR', ((Map<String,Object>)current.get('v2')).get('nativeCurrencyCode'));
            QuoteLineItem stored = [SELECT Buy_Currency__c, Buy_Native_Unit_Price__c, Sell_Native_Unit_Price__c
                FROM QuoteLineItem WHERE Id=:recordId];
            System.assertEquals('USD', stored.Buy_Currency__c);
            System.assertEquals(Decimal.valueOf('100.12345678'), stored.Buy_Native_Unit_Price__c);
            System.assertEquals(null, stored.Sell_Native_Unit_Price__c);
        }
    }

    @IsTest static void normalOfferSavePersistsBothDisplayedSides() {
        User trader = [SELECT Id FROM User WHERE LastName=:TRADER_NAME LIMIT 1];
        System.runAs(trader) {
            Id line = [SELECT Id FROM QuoteLineItem LIMIT 1].Id;
            Fcos_Trading_FX_Setting__c configuration = new Fcos_Trading_FX_Setting__c(
                Valuation_V2_Enabled__c=true, Valuation_V2_Entry_Enabled__c=true);
            FcosTradeCurrencyService.v2EntrySettingsOverride = configuration;
            FcosCompanyFxRateService.settingsOverride = configuration;
            Test.setMock(HttpCalloutMock.class, new OfferRateMock());
            List<Object> displayed = new List<Object>();
            for (String direction : new List<String>{'Buy', 'Sell'}) {
                String terms = JSON.serialize(new List<Object>{new Map<String,Object>{
                    'rowId'=>line, 'unitPrice'=>direction=='Buy'?'100':'110', 'minimum'=>null, 'lumpSum'=>null}});
                Map<String,Object> review = decoded(FcosTradeCurrencyController.reviewOfferV2(line, direction, 'EUR', terms));
                displayed.add(new Map<String,Object>{'direction'=>direction,'currencyCode'=>'EUR','termsJson'=>terms,
                    'reviewedFingerprint'=>review.get('fingerprint')});
            }
            Test.startTest();
            List<Id> saved = FcosTradeCurrencyController.saveDisplayedPrices(line, JSON.serialize(displayed));
            Test.stopTest();
            QuoteLineItem row = [SELECT Buy_FX_Side__c, Sell_FX_Side__c FROM QuoteLineItem WHERE Id=:line];
            System.assertEquals(saved[0], row.Buy_FX_Side__c);
            System.assertEquals(saved[1], row.Sell_FX_Side__c);
        }
    }

    private static Map<String,Object> decoded(String value) {
        return (Map<String,Object>)JSON.deserializeUntyped(value);
    }

    @IsTest static void acceptsExactScopeAndPreservesDecimalText() {
        List<FcosTradeCurrencyService.V2ScopeRow> rows = scopeRows();
        List<Object> submitted = terms();
        Map<Id,FcosTradeSideValuation.Prices> prices = FcosTradeCurrencyController.readOfferV2Terms(JSON.serialize(submitted), rows);
        System.assertEquals(new Set<Id>{OFFER_ONE, OFFER_TWO}, prices.keySet());
        System.assertEquals(Decimal.valueOf('1234567890.12345678'), prices.get(OFFER_ONE).unitPrice);
        System.assertEquals(null, prices.get(OFFER_ONE).minimum);
        System.assertEquals(null, prices.get(OFFER_TWO).unitPrice);
        System.assertEquals(Decimal.valueOf('0'), prices.get(OFFER_TWO).minimum);
        System.assertEquals(Decimal.valueOf('-11.123456'), prices.get(OFFER_TWO).lumpSum);
    }

    @IsTest static void rejectsAlternateScopesDuplicateIdsAndNumericPrices() {
        List<FcosTradeCurrencyService.V2ScopeRow> rows = scopeRows();
        List<Object> submitted = terms();
        Map<String,Object> first = (Map<String,Object>)submitted[0];
        first.put('rowId', OFFER_TWO);
        assertTermsRejected(submitted, rows);
        first.put('rowId', '0QL000000000003');
        assertTermsRejected(submitted, rows);
        first.put('rowId', OFFER_ONE);
        first.put('rate', '1.25');
        assertTermsRejected(submitted, rows);
        first.remove('rate');
        first.put('unitPrice', 1.23456789);
        assertTermsRejected(submitted, rows);
        first.put('unitPrice', '1.234567891');
        assertTermsRejected(submitted, rows);
        first.put('unitPrice', '1.12345678');
        first.put('minimum', '0');
        assertTermsRejected(submitted, rows);
    }

    @IsTest static void disabledEntryRejectsDraftReviewAndConfirmationBeforeScopedReads() {
        FcosTradeCurrencyService.v2EntrySettingsOverride = new Fcos_Trading_FX_Setting__c(
            Valuation_V2_Enabled__c=true, Valuation_V2_Entry_Enabled__c=false);
        Integer queries = Limits.getQueries();
        Integer dmlStatements = Limits.getDmlStatements();
        try {
            FcosTradeCurrencyController.reviewOfferV2(OFFER_ONE, 'Buy', 'EUR', JSON.serialize(terms()));
            System.assert(false, 'The inactive entry flag must block review.');
        } catch (AuraHandledException refused) {
            System.assertEquals(queries, Limits.getQueries());
        }
        try {
            FcosTradeCurrencyController.confirmOfferV2(OFFER_ONE, 'Sell', 'EUR', JSON.serialize(terms()), 'substituted-review');
            System.assert(false, 'The inactive entry flag must block confirmation.');
        } catch (AuraHandledException refused) {
            System.assertEquals(queries, Limits.getQueries());
        }
        System.assertEquals(0, Limits.getCallouts());
        System.assertEquals(dmlStatements, Limits.getDmlStatements());
    }

    @IsTest static void bidStemEndpointsRefuseWrongObjectsAndDirectionsBeforeTradingReads() {
        Id bid = syntheticId(Supplier_Bid__c.SObjectType);
        Id stemLine = syntheticId(STEM_Line_Item__c.SObjectType);
        Id bidCharge = syntheticId(Supplier_Bid_Extra_Cost__c.SObjectType);

        FcosTradeCurrencyService.v2EntrySettingsOverride = new Fcos_Trading_FX_Setting__c(
            Valuation_V2_Enabled__c=true, Valuation_V2_Entry_Enabled__c=false);
        Integer queries = Limits.getQueries();
        Integer dmlStatements = Limits.getDmlStatements();
        try {
            FcosTradeCurrencyController.previewBidStemEditor(OFFER_ONE, 'Buy');
            System.assert(false, 'Offer records have their own desktop endpoint.');
        } catch (AuraHandledException refused) {
            System.assertEquals(queries, Limits.getQueries());
        }
        try {
            FcosTradeCurrencyController.previewBidStemEditor(bid, 'Sell');
            System.assert(false, 'Supplier Bids have a Buy side only.');
        } catch (AuraHandledException refused) {
            System.assertEquals(queries, Limits.getQueries());
        }
        try {
            FcosTradeCurrencyController.confirmBidStemV2(bidCharge, 'Buy', 'EUR', '[]', 'wrong');
            System.assert(false, 'Extra costs are reviewed only through the saved parent line.');
        } catch (AuraHandledException refused) {
            System.assertEquals(queries, Limits.getQueries());
        }
        try {
            FcosTradeCurrencyController.previewBidStemEditor(stemLine, 'sell');
            System.assert(false, 'Only the canonical direction is accepted.');
        } catch (AuraHandledException refused) {
            System.assertEquals(queries, Limits.getQueries());
        }
        try {
            FcosTradeCurrencyController.reviewBidStemV2(stemLine, 'Sell', 'EUR', '[]');
            System.assert(false, 'An exact STEM scope is still unavailable while entry is off.');
        } catch (AuraHandledException refused) {
            System.assertEquals(queries, Limits.getQueries());
        }
        System.assertEquals(0, Limits.getCallouts());
        System.assertEquals(dmlStatements, Limits.getDmlStatements());
    }

    private static Id syntheticId(Schema.SObjectType typeToken) {
        return (Id)(typeToken.getDescribe().getKeyPrefix() + '000000000001');
    }

    private static List<FcosTradeCurrencyService.V2ScopeRow> scopeRows() {
        FcosTradeCurrencyService.V2ScopeRow first = new FcosTradeCurrencyService.V2ScopeRow();
        first.rowId = OFFER_ONE;
        first.supportsCharges = false;
        first.fixedCharge = false;
        FcosTradeCurrencyService.V2ScopeRow second = new FcosTradeCurrencyService.V2ScopeRow();
        second.rowId = OFFER_TWO;
        second.supportsCharges = true;
        second.fixedCharge = true;
        return new List<FcosTradeCurrencyService.V2ScopeRow>{first, second};
    }

    private static List<Object> terms() {
        return new List<Object>{
            new Map<String,Object>{'rowId'=>OFFER_ONE, 'unitPrice'=>'1234567890.12345678','minimum'=>null,'lumpSum'=>null},
            new Map<String,Object>{'rowId'=>OFFER_TWO, 'unitPrice'=>null,'minimum'=>'0','lumpSum'=>'-11.123456'}
        };
    }

    private static void assertTermsRejected(List<Object> submitted, List<FcosTradeCurrencyService.V2ScopeRow> rows) {
        try {
            FcosTradeCurrencyController.readOfferV2Terms(JSON.serialize(submitted), rows);
            System.assert(false, 'Unscoped or imprecise terms must be refused.');
        } catch (AuraHandledException refused) {
            System.assertEquals(0, Limits.getCallouts());
        }
    }
}
