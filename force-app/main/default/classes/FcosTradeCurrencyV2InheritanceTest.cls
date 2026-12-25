@IsTest
private class FcosTradeCurrencyV2InheritanceTest {
    private static final String ACTOR_NAME = 'V2 inheritance operator';
    private static final String STANDARD_TRADER_NAME = 'V2 inheritance standard trader';
    private static final String QUOTE_NAME = 'V2 inheritance target';
    private static final String GROUP_QUOTE = 'V2 grouped lineage offer';
    private static final String GROUP_STEM = 'V2 grouped lineage stem';
    private static final String CHARGE_STEM = 'V2 grouped charge stem';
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
            Opportunity groupedEnquiry = TestDataFactory.createTestEnquiry('V2 grouped lineage enquiry', buyer.Id, null,
                'Offer Sent & Negotiation', Date.today(), false, Time.newInstance(1,2,3,4), 10000);
            groupedEnquiry.Pricebook2Id = pricebook.Id;
            insert groupedEnquiry;
            Quote grouped = TestDataFactory.createTestQuote(GROUP_QUOTE, groupedEnquiry.Id, port.Id, false);
            grouped.Quote_Buyer__c = buyer.Id;
            grouped.Status = 'Offer Sent & Negotiation';
            grouped.Pricebook2Id = pricebook.Id;
            if (Quote.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode')) grouped.put('CurrencyIsoCode', 'USD');
            insert grouped;
            Id supplierTerm = [SELECT Id FROM Payment_Term__c WHERE Name='2 P' LIMIT 1].Id;
            Id buyerTerm = [SELECT Id FROM Payment_Term__c WHERE Name='7' LIMIT 1].Id;
            List<QuoteLineItem> groupedLines = new List<QuoteLineItem>();
            for (Integer i=0; i<3; i++) {
                groupedLines.add(TestDataFactory.createTestQuoteLineItem(grouped.Id, port.Id, productId,
                    2, 150, supplier.Id, Date.today().addDays(1), pricebook.Id, supplierTerm, buyerTerm, false, false));
            }
            insert groupedLines;
            Product2 chargeProduct = TestDataFactory.insertTestProduct('V2 lineage product charge', pricebook.Id, 'NON-PETROLEUM', true);
            QuoteLineItem chargeLine = TestDataFactory.createTestQuoteLineItem(grouped.Id, port.Id, chargeProduct.Id,
                2, 10, supplier.Id, Date.today().addDays(1), pricebook.Id, supplierTerm, buyerTerm, false, false);
            chargeLine.Product_Line_Item__c = groupedLines[0].Id;
            insert chargeLine;
            STEM__c stem = TestDataFactory.createTestSTEM('HISTORICAL', GROUP_STEM, buyer.Id, groupedEnquiry.Id,
                grouped.Id, port.Id, null, null, null, 0, 0, Date.today(), Date.today(), '7', false);
            if (STEM__c.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode')) stem.put('CurrencyIsoCode', 'USD');
            insert stem;
            STEM__c chargeStem = TestDataFactory.createTestSTEM('HISTORICAL', CHARGE_STEM, buyer.Id, groupedEnquiry.Id,
                grouped.Id, port.Id, null, null, null, 0, 0, Date.today(), Date.today(), '7', false);
            if (STEM__c.SObjectType.getDescribe().fields.getMap().containsKey('CurrencyIsoCode')) chargeStem.put('CurrencyIsoCode', 'USD');
            insert chargeStem;
            System.enqueueJob(new PrepareConfirmedGroup());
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

    private class ConfirmedGroup {
        Id stemId;
        Id sourceSide;
        List<QuoteLineItem> source;
        QuoteLineItem chargeSource;
    }

    private static ConfirmedGroup confirmGroupedOffer() {
        List<QuoteLineItem> source = [SELECT Id, Supplier__c, Product2Id FROM QuoteLineItem
            WHERE Quote.Name=:GROUP_QUOTE AND Product2.Name='V2 lineage petroleum' ORDER BY Id];
        System.assertEquals(3, source.size());
        QuoteLineItem chargeSource = [SELECT Id, Supplier__c, Product2Id, Product_Line_Item__c FROM QuoteLineItem
            WHERE Quote.Name=:GROUP_QUOTE AND Product2.Name='V2 lineage product charge' LIMIT 1];
        STEM__c stem = [SELECT Id FROM STEM__c WHERE Name=:GROUP_STEM LIMIT 1];
        settings(true);
        Test.setMock(HttpCalloutMock.class, new ApprovedRateMock());
        List<Object> terms = new List<Object>();
        for (Integer i=0; i<source.size(); i++) terms.add(new Map<String,Object>{
            'rowId'=>source[i].Id, 'unitPrice'=>String.valueOf(100 + i * 10), 'minimum'=>null, 'lumpSum'=>null
        });
        terms.add(new Map<String,Object>{'rowId'=>chargeSource.Id, 'unitPrice'=>'10', 'minimum'=>null, 'lumpSum'=>null});
        String termsJson = JSON.serialize(terms);
        Map<String,Object> review = (Map<String,Object>)JSON.deserializeUntyped(
            FcosTradeCurrencyController.reviewOfferV2(source[0].Id, 'Sell', 'EUR', termsJson));
        Map<String,Object> confirmation = (Map<String,Object>)JSON.deserializeUntyped(
            FcosTradeCurrencyController.confirmOfferV2(source[0].Id, 'Sell', 'EUR', termsJson, (String)review.get('fingerprint')));
        Id sourceSide = (Id)(String)confirmation.get('sideId');
        ConfirmedGroup fixture = new ConfirmedGroup();
        fixture.stemId=stem.Id; fixture.sourceSide=sourceSide; fixture.source=source; fixture.chargeSource=chargeSource;
        return fixture;
    }

    // Seed the approved Offer in its own request. A real charge save remains synchronous:
    // it enqueues both nomination and bundle work and therefore cannot be tested as a Queueable.
    private class PrepareConfirmedGroup implements Queueable, Database.AllowsCallouts {
        public void execute(QueueableContext context) {
            ConfirmedGroup fixture = confirmGroupedOffer();
            Id chargeStemId = [SELECT Id FROM STEM__c WHERE Name=:CHARGE_STEM LIMIT 1].Id;
            for (QuoteLineItem fuel : fixture.source) {
                if (fuel.Id == fixture.chargeSource.Product_Line_Item__c) {
                    insert groupedStemLine(chargeStemId, fuel);
                    return;
                }
            }
            System.assert(false, 'The charge fixture needs a directly linked fuel line.');
        }
    }

    private static ConfirmedGroup storedGroup(String targetName) {
        settings(true);
        ConfirmedGroup fixture = new ConfirmedGroup();
        fixture.stemId=[SELECT Id FROM STEM__c WHERE Name=:targetName LIMIT 1].Id;
        fixture.source=[SELECT Id, Supplier__c, Product2Id, Sell_FX_Side__c FROM QuoteLineItem
            WHERE Quote.Name=:GROUP_QUOTE AND Product2.Name='V2 lineage petroleum' ORDER BY Id];
        fixture.sourceSide=fixture.source[0].Sell_FX_Side__c;
        fixture.chargeSource=[SELECT Id, Supplier__c, Product2Id, Product_Line_Item__c FROM QuoteLineItem
            WHERE Quote.Name=:GROUP_QUOTE AND Product2.Name='V2 lineage product charge' LIMIT 1];
        System.assertNotEquals(null,fixture.sourceSide);
        return fixture;
    }

    @IsTest static void groupedOfferLinesFlowThroughStemTriggerWithoutReplacingSide() {
        System.runAs(actor()) {
            Test.startTest();
            ConfirmedGroup fixture = storedGroup(GROUP_STEM);
            Id stemId=fixture.stemId;
            List<QuoteLineItem> source=fixture.source;
            Integer callouts = Limits.getCallouts();
            List<STEM_Line_Item__c> first = new List<STEM_Line_Item__c>{
                groupedStemLine(stemId, source[0]), groupedStemLine(stemId, source[1])
            };
            insert first;
            Id firstId = first[0].Id;
            Id initialTargetSide = [SELECT Sell_FX_Side__c FROM STEM_Line_Item__c WHERE Id=:firstId].Sell_FX_Side__c;
            Trade_Currency_Side__c beforeLater = [SELECT Id, Source_Side__c, FX_Native_Currency__c, FX_Rate__c,
                FX_Revision__c, FX_Valuation_Date__c, Confirmed_At__c, Review_Fingerprint__c, Version__c
                FROM Trade_Currency_Side__c WHERE Id=:initialTargetSide];
            System.assertEquals(callouts, Limits.getCallouts(), 'The grouped fuel insertion reuses the approved rate.');
            // Later desktop requests get fresh governor limits; preserve that separation in the fixture.
            System.enqueueJob(new VerifyGroupedContinuation(stemId, source, first,
                fixture.sourceSide, initialTargetSide, beforeLater));
            Test.stopTest();
        }
    }

    private class VerifyGroupedContinuation implements Queueable {
        private Id stemId;
        private List<QuoteLineItem> source;
        private List<STEM_Line_Item__c> first;
        private Id sourceSide;
        private Id initialTargetSide;
        private Trade_Currency_Side__c beforeLater;

        VerifyGroupedContinuation(Id stemId, List<QuoteLineItem> source,
            List<STEM_Line_Item__c> first, Id sourceSide, Id targetSide, Trade_Currency_Side__c beforeLater
        ) {
            this.stemId=stemId; this.source=source;
            this.first=first; this.sourceSide=sourceSide; this.initialTargetSide=targetSide; this.beforeLater=beforeLater;
        }

        public void execute(QueueableContext context) {
            settings(true);
            STEM_Line_Item__c later = groupedStemLine(stemId, source[2]);
            insert later;
            Database.SaveResult duplicate = Database.insert(groupedStemLine(stemId, source[0]), false);
            System.assertEquals(false, duplicate.isSuccess(), 'A source line cannot be inherited twice.');
            System.assertEquals(0, Limits.getCallouts(), 'Inheritance reuses the approved rate without another lookup.');

            Set<Id> ids = new Set<Id>{first[0].Id, first[1].Id, later.Id};
            Map<Id,STEM_Line_Item__c> stored = new Map<Id,STEM_Line_Item__c>([SELECT Id, Offer_Line_Item__c,
                Sell_FX_Side__c, Sell_Native_Unit_Price__c, Sell_USD_Unit_Price_Precise__c
                FROM STEM_Line_Item__c WHERE Id IN :ids]);
            Id targetSide = stored.get(first[0].Id).Sell_FX_Side__c;
            System.assertNotEquals(null, targetSide);
            List<Id> orderedIds = new List<Id>{first[0].Id, first[1].Id, later.Id};
            for (Integer i=0; i<3; i++) {
                STEM_Line_Item__c row = stored.get(orderedIds[i]);
                System.assertEquals(source[i].Id, row.Offer_Line_Item__c);
                System.assertEquals(targetSide, row.Sell_FX_Side__c);
                System.assertEquals(100 + i * 10, row.Sell_Native_Unit_Price__c);
                System.assertEquals((100 + i * 10) * 1.25, row.Sell_USD_Unit_Price_Precise__c);
            }
            String stemScope = String.valueOf(stemId);
            List<Trade_Currency_Side__c> sides = [SELECT Id, Source_Side__c, FX_Native_Currency__c, FX_Rate__c,
                FX_Revision__c, FX_Valuation_Date__c, Confirmed_At__c, Review_Fingerprint__c, Version__c
                FROM Trade_Currency_Side__c WHERE Scope_Id__c=:stemScope AND Direction__c='Sell'];
            System.assertEquals(1, sides.size());
            System.assertEquals(JSON.serialize(beforeLater), JSON.serialize(sides[0]), 'Later insertion must preserve the existing side.');
            System.assertEquals(targetSide, sides[0].Id);
            System.assertEquals(sourceSide, sides[0].Source_Side__c);
            System.assertEquals('EUR', sides[0].FX_Native_Currency__c);
            System.assertEquals(1.25, sides[0].FX_Rate__c);
            System.assertEquals(APPROVED_RATE_ID, sides[0].FX_Revision__c);
        }
    }

    @IsTest static void linkedChargeAndBdnRetainConfirmedFx() {
        User salesSupport = actor();
        grantBundleReadAccess(salesSupport.Id);
        System.runAs(salesSupport) {
            ConfirmedGroup fixture = storedGroup(CHARGE_STEM);
            Id stemId=fixture.stemId;
            STEM_Line_Item__c target=[SELECT Id,Sell_FX_Side__c FROM STEM_Line_Item__c WHERE STEM__c=:stemId LIMIT 1];
            Id chargedFuelId=target.Id, initialTargetSide=target.Sell_FX_Side__c;
            QuoteLineItem chargeSource=fixture.chargeSource;
            Test.startTest();
            STEM_Extra_Cost__c charge = TestDataFactory.createTestStemExtraCost(stemId, chargedFuelId,
                2, 0, 0, null, null, null, 'Product Charge', false);
            charge.Supplier__c = chargeSource.Supplier__c;
            charge.Offer_Line_Item__c = chargeSource.Id;
            insert charge;
            STEM_Extra_Cost__c savedCharge = [SELECT Offer_Line_Item__c, Sell_FX_Side__c, Sell_Native_Unit_Price__c,
                Sell_USD_Unit_Price_Precise__c, Line_Total__c, Line_Total_Buy__c FROM STEM_Extra_Cost__c WHERE Id=:charge.Id];
            System.assertEquals(chargeSource.Id, savedCharge.Offer_Line_Item__c);
            System.assertEquals(initialTargetSide, savedCharge.Sell_FX_Side__c);
            System.assertEquals(10, savedCharge.Sell_Native_Unit_Price__c);
            System.assertEquals(12.5, savedCharge.Sell_USD_Unit_Price_Precise__c);
            STEM_Line_Item__c rolled = [SELECT Total_Price__c, Total_Cost__c, Total_Extra_Sell_At__c,
                Total_Extra_Buy_At__c, Subtotal_Sell_At__c, Subtotal_Buy_At__c FROM STEM_Line_Item__c WHERE Id=:chargedFuelId];
            System.assertEquals(savedCharge.Line_Total__c, rolled.Total_Extra_Sell_At__c);
            System.assertEquals(savedCharge.Line_Total_Buy__c, rolled.Total_Extra_Buy_At__c);
            System.assertEquals(rolled.Total_Price__c + savedCharge.Line_Total__c, rolled.Subtotal_Sell_At__c);
            System.assertEquals(rolled.Total_Cost__c + savedCharge.Line_Total_Buy__c, rolled.Subtotal_Buy_At__c);
            new VerifyBdnOnGroupedLine(chargedFuelId, charge.Id, initialTargetSide).verify();
            Test.stopTest();
        }
    }

    private static void grantBundleReadAccess(Id actorId) {
        // Give this synthetic user the existing Production reads used by the charge bundle queueable.
        System.runAs(new User(Id = UserInfo.getUserId())) {
            PermissionSet bundleReads = new PermissionSet(
                Name = 'TradingFxInheritanceTestBundleReads',
                Label = 'Trading FX Inheritance Test Bundle Reads');
            insert bundleReads;
            insert new ObjectPermissions(ParentId = bundleReads.Id,
                SobjectType = 'Account', PermissionsRead = true);
            insert new ObjectPermissions(ParentId = bundleReads.Id,
                SobjectType = 'STEM__c', PermissionsRead = true);
            insert new ObjectPermissions(ParentId = bundleReads.Id,
                SobjectType = 'STEM_Extra_Cost__c', PermissionsRead = true);
            List<FieldPermissions> fields = new List<FieldPermissions>();
            for (String field : new List<String>{'Buyer_Invoice__c', 'Supplier_Invoice__c', 'Unit_of_Measure__c'}) {
                fields.add(new FieldPermissions(ParentId = bundleReads.Id,
                    SobjectType = 'STEM_Extra_Cost__c', Field = 'STEM_Extra_Cost__c.' + field,
                    PermissionsRead = true, PermissionsEdit = false));
            }
            insert fields;
            insert new PermissionSetAssignment(AssigneeId = actorId, PermissionSetId = bundleReads.Id);
        }
    }

    private class VerifyBdnOnGroupedLine {
        private Id fuelId;
        private Id chargeId;
        private Id sideId;

        VerifyBdnOnGroupedLine(Id fuelId, Id chargeId, Id sideId) {
            this.fuelId = fuelId;
            this.chargeId = chargeId;
            this.sideId = sideId;
        }

        public void verify() {
            settings(true);
            STEM_Line_Item__c before = [SELECT Id, Sell_Native_Unit_Price__c FROM STEM_Line_Item__c WHERE Id=:fuelId];
            Date deliveryDay = Date.newInstance(2026, 12, 1);
            update new STEM_Line_Item__c(Id=fuelId, BDN_Number__c='FX synthetic BDN',
                BDN_Delivery_Date__c=deliveryDay, Quantity_Delivered_Per_BDN__c=3);
            StemProcessingController.updateProductExtraCosts(fuelId);
            STEM_Line_Item__c after = [SELECT BDN_Number__c, BDN_Delivery_Date__c,
                Quantity_Delivered_Per_BDN__c, Sell_Native_Unit_Price__c, Sell_FX_Side__c,
                Total_Extra_Sell_At__c FROM STEM_Line_Item__c WHERE Id=:fuelId];
            STEM_Extra_Cost__c charge = [SELECT Quantity_Delivered_Per_BDN__c, Sell_FX_Side__c,
                Sell_Native_Unit_Price__c, Line_Total__c FROM STEM_Extra_Cost__c WHERE Id=:chargeId];
            System.assertEquals('FX synthetic BDN', after.BDN_Number__c);
            System.assertEquals(deliveryDay, after.BDN_Delivery_Date__c);
            System.assertEquals(3, after.Quantity_Delivered_Per_BDN__c);
            System.assertEquals(sideId, after.Sell_FX_Side__c);
            System.assertEquals(before.Sell_Native_Unit_Price__c, after.Sell_Native_Unit_Price__c);
            System.assertEquals(3, charge.Quantity_Delivered_Per_BDN__c);
            System.assertEquals(sideId, charge.Sell_FX_Side__c);
            System.assertEquals(10, charge.Sell_Native_Unit_Price__c);
            System.assertEquals(charge.Line_Total__c, after.Total_Extra_Sell_At__c);
            Database.SaveResult tampered = Database.update(new STEM_Line_Item__c(Id=fuelId,
                BDN_Number__c='Changed BDN', Sell_Native_Unit_Price__c=1), false);
            System.assertEquals(false, tampered.isSuccess(), 'A BDN update cannot rewrite native price evidence.');
            System.assertEquals(0, Limits.getCallouts());
        }
    }

    private static STEM_Line_Item__c groupedStemLine(Id stemId, QuoteLineItem source) {
        STEM_Line_Item__c row = TestDataFactory.createTestStemLineItem('V2 grouped fuel', stemId,
            source.Supplier__c, source.Product2Id, 2, 0, 0, 2, '7', false);
        row.Offer_Line_Item__c = source.Id;
        return row;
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
