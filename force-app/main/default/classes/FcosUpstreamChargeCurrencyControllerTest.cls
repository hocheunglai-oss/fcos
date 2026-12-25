@IsTest
private class FcosUpstreamChargeCurrencyControllerTest {
    private static final String ACTOR = 'Upstream charge FX test';

    private class RateMock implements HttpCalloutMock {
        private Boolean available;
        RateMock(Boolean available) { this.available = available; }
        public HttpResponse respond(HttpRequest request) {
            HttpResponse response = new HttpResponse();
            if (!available) {
                response.setStatusCode(503);
                response.setBody('{"ok":false}');
                return response;
            }
            Map<String,Object> payload = (Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            System.assertEquals('EUR/USD', payload.get('pair'));
            response.setStatusCode(200);
            response.setBody(JSON.serialize(new Map<String,Object>{
                'ok'=>true, 'version'=>2, 'purpose'=>'valuation', 'environment'=>'devee',
                'orgId'=>request.getHeader('x-salesforce-org-id'), 'requestId'=>request.getHeader('x-salesforce-event-id'),
                'pair'=>payload.get('pair'), 'valuationDate'=>payload.get('valuationDate'),
                'rate'=>new Map<String,Object>{ 'rateId'=>'12345678-abcd-4321-9876-123456789abc',
                    'rate'=>'1.25', 'effectiveFrom'=>payload.get('valuationDate'), 'effectiveTo'=>payload.get('valuationDate') }
            }));
            return response;
        }
    }

    @TestSetup static void setup() {
        Profile admin = [SELECT Id FROM Profile WHERE PermissionsModifyAllData = true LIMIT 1];
        User actor = new User(Alias='upfx', LastName=ACTOR, Email='upfx@example.invalid',
            Username='upfx.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=admin.Id);
        insert actor;
        User denied = actor.clone(false, false, false, false);
        denied.LastName = 'Upstream charge FX denied';
        denied.Alias = 'updeny';
        denied.Username = 'updeny.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid';
        insert denied;
        insert new PermissionSetAssignment(AssigneeId=actor.Id,
            PermissionSetId=[SELECT Id FROM PermissionSet WHERE Name='Fcos_Trading_FX_Access' LIMIT 1].Id);
        System.runAs(actor) {
            Test.startTest();
            TestDataFactory.prepareEnquiryToQuoteData();
            Test.stopTest();
            QuoteLineItem fuel = [SELECT Id,QuoteId,Port__c,Product2Id,Supplier__c,PricebookEntryId,
                Supplier_Payment_Term__c,Buyer_Payment_Term__c FROM QuoteLineItem LIMIT 1];
            Supplier_Bid__c bid = TestDataFactory.createTestSupplierBid(fuel.QuoteId, fuel.Port__c, fuel.Product2Id,
                fuel.Supplier__c, 10, 20, null, false, null, 0, true);
            TestDataFactory.createTestSupplierBidExtraCost(fuel.QuoteId, fuel.Product2Id, 1, false, null,
                20, null, null, false, '1.', bid.Id, Date.today(), fuel.Supplier__c, fuel.Port__c, true);
            QuoteLineItem charge = new QuoteLineItem(QuoteId=fuel.QuoteId, PricebookEntryId=fuel.PricebookEntryId,
                Product2Id=fuel.Product2Id, Product_Line_Item__c=fuel.Id, Port__c=fuel.Port__c,
                Supplier__c=fuel.Supplier__c, Quantity=1, UnitPrice=30, Supplier_Unit_Price__c=20,
                Fixed__c=false, Unit_of_Measure__c='1.', Expected_Delivery_Date__c=Date.today(),
                Supplier_Payment_Term__c=fuel.Supplier_Payment_Term__c, Buyer_Payment_Term__c=fuel.Buyer_Payment_Term__c);
            insert charge;
        }
    }

    private static void enableEntry(Boolean enabled) {
        Fcos_Trading_FX_Setting__c settings = new Fcos_Trading_FX_Setting__c(
            Valuation_V2_Enabled__c=true, Valuation_V2_Entry_Enabled__c=enabled
        );
        FcosTradeCurrencyService.v2EntrySettingsOverride = settings;
        FcosCompanyFxRateService.settingsOverride = settings;
    }

    private static Supplier_Bid_Extra_Cost__c bidPatch() {
        Supplier_Bid_Extra_Cost__c row = [SELECT Id,Supplier_Bid__c,Product__c,Supplier__c,Port__c,Quote__c
            FROM Supplier_Bid_Extra_Cost__c LIMIT 1];
        return new Supplier_Bid_Extra_Cost__c(Id=row.Id, Supplier_Bid__c=row.Supplier_Bid__c,
            Product__c=row.Product__c, Supplier__c=row.Supplier__c, Port__c=row.Port__c, Quote__c=row.Quote__c,
            Fixed__c=false, Unit_Cost__c=100);
    }

    private static QuoteLineItem quotePatch() {
        QuoteLineItem row = [SELECT Id,QuoteId,Product2Id,Product_Line_Item__c,Supplier__c,Port__c
            FROM QuoteLineItem WHERE Product_Line_Item__c != null LIMIT 1];
        return new QuoteLineItem(Id=row.Id, QuoteId=row.QuoteId, Product2Id=row.Product2Id,
            Product_Line_Item__c=row.Product_Line_Item__c, Supplier__c=row.Supplier__c, Port__c=row.Port__c,
            Fixed__c=false, Supplier_Unit_Price__c=100, UnitPrice=40);
    }

    @IsTest static void savesBidEurAndRetainsOriginalEvidence() {
        User authorized = [SELECT Id FROM User WHERE LastName=:ACTOR LIMIT 1];
        System.runAs(authorized) {
            enableEntry(true);
            Supplier_Bid_Extra_Cost__c patch = bidPatch();
            Test.setMock(HttpCalloutMock.class, new RateMock(true));
            Test.startTest();
            FcosUpstreamChargeCurrencyController.saveBidChargePricing(
                new List<Supplier_Bid_Extra_Cost__c>{patch}, '[{"Buy":"EUR"}]', null);
            Test.stopTest();
            Supplier_Bid_Extra_Cost__c saved = [SELECT Unit_Cost__c,Buy_Charge_Pricing__c FROM Supplier_Bid_Extra_Cost__c WHERE Id=:patch.Id];
            FcosTradeChargePricing.Review review = (FcosTradeChargePricing.Review)JSON.deserialize(saved.Buy_Charge_Pricing__c, FcosTradeChargePricing.Review.class);
            System.assertEquals(125, saved.Unit_Cost__c);
            System.assertEquals('EUR', review.currencyCode);
            System.assertEquals(100, review.original.unitPrice);
            System.assertEquals('12345678-abcd-4321-9876-123456789abc', review.approval.rateId);
        }
    }

    @IsTest static void savesQuoteIndependentUsdAndEur() {
        User authorized = [SELECT Id FROM User WHERE LastName=:ACTOR LIMIT 1];
        System.runAs(authorized) {
            enableEntry(true);
            QuoteLineItem patch = quotePatch();
            Test.setMock(HttpCalloutMock.class, new RateMock(true));
            Test.startTest();
            FcosUpstreamChargeCurrencyController.saveQuoteChargePricing(
                new List<QuoteLineItem>{patch}, '[{"Buy":"EUR","Sell":"USD"}]', null);
            Test.stopTest();
            QuoteLineItem saved = [SELECT Supplier_Unit_Price__c,UnitPrice,Buy_Charge_Pricing__c,Sell_Charge_Pricing__c
                FROM QuoteLineItem WHERE Id=:patch.Id];
            System.assertEquals(125, saved.Supplier_Unit_Price__c);
            System.assertEquals(40, saved.UnitPrice);
            System.assert(saved.Buy_Charge_Pricing__c.contains('12345678-abcd-4321-9876-123456789abc'));
            System.assertEquals(null, saved.Sell_Charge_Pricing__c);
        }
    }

    @IsTest static void deniesActorWithoutTradingFxEntryPermission() {
        Supplier_Bid_Extra_Cost__c patch;
        User authorized = [SELECT Id FROM User WHERE LastName=:ACTOR LIMIT 1];
        System.runAs(authorized) { patch = bidPatch(); }
        User restricted = [SELECT Id FROM User WHERE LastName='Upstream charge FX denied' LIMIT 1];
        System.runAs(restricted) {
            enableEntry(true);
            System.assertEquals(false, FcosTradeCurrencyService.v2EntryAllowed());
            Boolean denied = false;
            try { FcosUpstreamChargeCurrencyController.saveBidChargePricing(new List<Supplier_Bid_Extra_Cost__c>{patch}, '[{"Buy":"EUR"}]', null); }
            catch (Exception expected) { denied = true; }
            System.assert(denied, 'Entry permission is required before pricing.');
        }
    }

    @IsTest static void deniesDisabledEntryAndUnavailableRateWithoutWriting() {
        User authorized = [SELECT Id FROM User WHERE LastName=:ACTOR LIMIT 1];
        System.runAs(authorized) {
            Supplier_Bid_Extra_Cost__c patch = bidPatch();
            enableEntry(false);
            Boolean denied = false;
            try { FcosUpstreamChargeCurrencyController.saveBidChargePricing(new List<Supplier_Bid_Extra_Cost__c>{patch}, '[{"Buy":"EUR"}]', null); }
            catch (Exception expected) { denied = true; }
            System.assert(denied, 'Disabled entry must deny pricing.');
            enableEntry(true);
            Test.setMock(HttpCalloutMock.class, new RateMock(false));
            Test.startTest();
            Integer beforeCallouts = Limits.getCallouts();
            String unavailable;
            try { FcosUpstreamChargeCurrencyController.saveBidChargePricing(new List<Supplier_Bid_Extra_Cost__c>{patch}, '[{"Buy":"EUR"}]', null); }
            catch (Exception expected) { unavailable = expected.getMessage(); }
            System.assertNotEquals(null, unavailable, 'Unavailable approved rate must reject the write.');
            System.assertEquals(beforeCallouts + 1, Limits.getCallouts(), 'The test must reach the rate service. ' + unavailable);
            Test.stopTest();
            Supplier_Bid_Extra_Cost__c saved = [SELECT Unit_Cost__c,Buy_Charge_Pricing__c FROM Supplier_Bid_Extra_Cost__c WHERE Id=:patch.Id];
            System.assertEquals(20, saved.Unit_Cost__c);
            System.assertEquals(null, saved.Buy_Charge_Pricing__c);
        }
    }

    @IsTest static void loadsExactBidAndQuoteChargeContexts() {
        User authorized = [SELECT Id FROM User WHERE LastName=:ACTOR LIMIT 1];
        System.runAs(authorized) {
            enableEntry(true);
            Supplier_Bid_Extra_Cost__c bid = bidPatch();
            QuoteLineItem offer = quotePatch();
            FcosUpstreamChargeCurrencyController.BidChargePricing bidContext =
                FcosUpstreamChargeCurrencyController.loadBidChargePricing(new List<Id>{bid.Supplier_Bid__c});
            System.assertEquals(1, bidContext.bids.size());
            System.assertEquals(bid.Supplier_Bid__c, bidContext.bids[0].bidId);
            System.assert(new Map<Id,Supplier_Bid_Extra_Cost__c>(bidContext.charges).containsKey(bid.Id));
            FcosUpstreamChargeCurrencyController.QuoteChargePricing offerContext =
                FcosUpstreamChargeCurrencyController.loadQuoteChargePricing(offer.QuoteId);
            System.assert(offerContext.entryAllowed);
            System.assert(new Map<Id,QuoteLineItem>(offerContext.charges).containsKey(offer.Id));
        }
    }
}
