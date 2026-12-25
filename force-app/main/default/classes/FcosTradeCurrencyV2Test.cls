@IsTest
private class FcosTradeCurrencyV2Test {
    private static final String ACTOR_NAME = 'Trade v2 pricing test';
    private static final String RATE_ID = '12345678-abcd-4321-9876-123456789abc';

    private class ValuationRateMock implements HttpCalloutMock {
        private String rateId;
        ValuationRateMock(String rateId) { this.rateId = rateId; }

        public HttpResponse respond(HttpRequest request) {
            Map<String,Object> payload = (Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            System.assertEquals('valuation', payload.get('purpose'));
            System.assertEquals('EUR/USD', payload.get('pair'));
            HttpResponse response = new HttpResponse();
            response.setStatusCode(200);
            response.setBody(JSON.serialize(new Map<String,Object>{
                'ok'=>true, 'version'=>2, 'purpose'=>'valuation', 'environment'=>'devee',
                'orgId'=>request.getHeader('x-salesforce-org-id'), 'requestId'=>request.getHeader('x-salesforce-event-id'),
                'pair'=>payload.get('pair'), 'valuationDate'=>payload.get('valuationDate'),
                'rate'=>new Map<String,Object>{
                    'rateId'=>rateId, 'rate'=>'1.25',
                    'effectiveFrom'=>payload.get('valuationDate'), 'effectiveTo'=>payload.get('valuationDate')
                }
            }));
            return response;
        }
    }

    @TestSetup
    static void fixtures() {
        Id profileId = [SELECT Id FROM Profile WHERE Name='FCB Trader' AND PermissionsModifyAllData=false LIMIT 1].Id;
        User actor = new User(Alias='fxv2side', LastName=ACTOR_NAME, Email='fxv2side@example.invalid',
            Username='fxv2side.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=profileId);
        insert actor;
        List<PermissionSetAssignment> assignments = new List<PermissionSetAssignment>();
        for (PermissionSet permission : [SELECT Id FROM PermissionSet
            WHERE Name IN ('Fcos_Trading_FX_Access','Fcos_Trading_FX_Amend_Access','FCOS_Variable_Charges_User')]) {
            assignments.add(new PermissionSetAssignment(AssigneeId=actor.Id, PermissionSetId=permission.Id));
        }
        System.assertEquals(3, assignments.size());
        insert assignments;
        System.runAs(actor) {
            settings(false, false);
            Test.startTest();
            FcosBuyerInvoiceForeignV2Fixtures.prepareNominationConfirmationStem();
            Test.stopTest();
            Id recordId = anchor().Id;
            FcosTradeCurrencyService.Review pending = FcosTradeCurrencyService.review(recordId, 'Sell', null);
            FcosTradeCurrencyService.Review confirmed =
                FcosTradeCurrencyService.save(recordId, 'Sell', 'USD', 125, pending.fingerprint, null, true);
            System.assertEquals(false, confirmed.needsConfirmation);
        }
    }

    private static User actor() { return [SELECT Id FROM User WHERE LastName=:ACTOR_NAME LIMIT 1]; }

    private static STEM_Line_Item__c anchor() {
        return [SELECT Id,STEM__c,Original_Supplier__c,Buy_FX_Side__c,Buy_Native_Unit_Price__c,Buy_USD_Unit_Price_Precise__c,
            Sell_FX_Side__c,Sell_Native_Unit_Price__c,Sell_USD_Unit_Price_Precise__c
            FROM STEM_Line_Item__c WHERE Cancelled__c=false AND Master_Contract_Source__c=false ORDER BY Id LIMIT 1];
    }

    private static void settings(Boolean supportEnabled, Boolean entryEnabled) {
        Fcos_Trading_FX_Setting__c configured = new Fcos_Trading_FX_Setting__c(
            Enabled__c=true, Valuation_V2_Enabled__c=supportEnabled, Valuation_V2_Entry_Enabled__c=entryEnabled
        );
        FcosCompanyFxRateService.settingsOverride = configured;
        FcosTradeCurrencyService.v2EntrySettingsOverride = configured;
    }

    private static FcosTradeCurrencyService.V2PricingRequest pricing(STEM_Line_Item__c selected, String direction) {
        FcosTradeCurrencyService.V2PricingRequest request = new FcosTradeCurrencyService.V2PricingRequest();
        request.recordId = selected.Id;
        request.direction = direction;
        request.currencyCode = 'EUR';
        request.amendmentReason = direction == 'Sell' ? 'Buyer agreed to equivalent EUR terms' : null;
        request.nativePricesById = new Map<Id,FcosTradeSideValuation.Prices>();
        for (STEM_Line_Item__c fuel : [SELECT Id,Original_Supplier__c,Sell_USD_Unit_Price_Precise__c
            FROM STEM_Line_Item__c WHERE STEM__c=:selected.STEM__c AND Cancelled__c=false]) {
            if (direction == 'Buy' && fuel.Original_Supplier__c != selected.Original_Supplier__c) continue;
            Decimal unitPrice = direction == 'Buy' ? 100 : fuel.Sell_USD_Unit_Price_Precise__c * 0.8;
            request.nativePricesById.put(fuel.Id, new FcosTradeSideValuation.Prices(unitPrice, null, null));
        }
        for (STEM_Extra_Cost__c charge : [SELECT Id,Supplier__c,Fixed__c,Sell_USD_Unit_Price_Precise__c,Minimum_Sell_At__c,Lumpsum_Price__c
            FROM STEM_Extra_Cost__c WHERE STEM__c=:selected.STEM__c AND Cancelled__c=false]) {
            if (direction == 'Buy') {
                if (charge.Supplier__c != selected.Original_Supplier__c) continue;
                request.nativePricesById.put(charge.Id, charge.Fixed__c
                    ? new FcosTradeSideValuation.Prices(0, null, 100) : new FcosTradeSideValuation.Prices(100, null, null));
            } else {
                request.nativePricesById.put(charge.Id, new FcosTradeSideValuation.Prices(
                    equivalentEur(charge.Sell_USD_Unit_Price_Precise__c), equivalentEur(charge.Minimum_Sell_At__c),
                    equivalentEur(charge.Lumpsum_Price__c)));
            }
        }
        return request;
    }

    private static Decimal equivalentEur(Decimal usd) { return usd == null ? null : usd * 0.8; }

    @IsTest
    static void normalSaveCommitsBothDisplayedSides() {
        System.runAs(actor()) {
            settings(true, true);
            STEM_Line_Item__c selected = anchor();
            Test.startTest();
            Test.setMock(HttpCalloutMock.class, new ValuationRateMock(RATE_ID));
            FcosTradeCurrencyService.V2PricingRequest buy = pricing(selected, 'Buy');
            FcosTradeCurrencyService.V2PricingRequest sell = pricing(selected, 'Sell');
            String buyHash = FcosTradeCurrencyService.reviewV2(buy).fingerprint;
            String sellHash = FcosTradeCurrencyService.reviewV2(sell).fingerprint;
            List<Id> sides = FcosTradeCurrencyService.confirmReviewedSides(
                new List<FcosTradeCurrencyService.V2PricingRequest>{buy, sell},
                new List<String>{buyHash, sellHash});
            Test.stopTest();
            STEM_Line_Item__c saved = anchor();
            System.assertEquals(sides[0], saved.Buy_FX_Side__c);
            System.assertEquals(sides[1], saved.Sell_FX_Side__c);
        }
    }

    @IsTest
    static void twoReviewedSidesRejectAStaleSecondSideBeforeWritingEither() {
        System.runAs(actor()) {
            settings(true, true);
            STEM_Line_Item__c selected = anchor();
            Test.startTest();
            Test.setMock(HttpCalloutMock.class, new ValuationRateMock(RATE_ID));
            FcosTradeCurrencyService.V2PricingRequest buy = pricing(selected, 'Buy');
            FcosTradeCurrencyService.V2PricingRequest sell = pricing(selected, 'Sell');
            String buyHash = FcosTradeCurrencyService.reviewV2(buy).fingerprint;
            Boolean refused = false;
            try {
                FcosTradeCurrencyService.confirmReviewedSides(
                    new List<FcosTradeCurrencyService.V2PricingRequest>{buy, sell},
                    new List<String>{buyHash, 'changed'});
            } catch (FcosTradeCurrencyService.TradeFxException failure) {
                refused = failure.getMessage().contains('Review again');
            }
            Test.stopTest();
            System.assert(refused, 'The changed second side must reject the save.');
            STEM_Line_Item__c afterSave = anchor();
            System.assertEquals(selected.Buy_FX_Side__c, afterSave.Buy_FX_Side__c);
            System.assertEquals(selected.Sell_FX_Side__c, afterSave.Sell_FX_Side__c);
        }
    }

    @IsTest
    static void confirmedTermsKeepDistinctNativeAndLegacyUsdProjection() {
        System.runAs(actor()) {
            settings(true, true);
            STEM_Line_Item__c selected = anchor();
            Id oldSideId = selected.Sell_FX_Side__c;
            Trade_Currency_Side__c historical = [SELECT Id,Review_Fingerprint__c,Confirmed_At__c,Version__c
                FROM Trade_Currency_Side__c WHERE Id=:oldSideId];
            FcosTradeCurrencyService.V2PricingRequest request = pricing(selected, 'Sell');
            Test.startTest();
            Test.setMock(HttpCalloutMock.class, new ValuationRateMock(RATE_ID));
            FcosTradeCurrencyService.V2Review review = FcosTradeCurrencyService.reviewV2(request);
            Id confirmedId = FcosTradeCurrencyService.confirmV2(request, review.fingerprint);
            Test.stopTest();

            Trade_Currency_Side__c marker = [SELECT FX_Native_Currency__c,FX_Valuation_Date__c,Currency__c,FX_Rate__c,FX_Revision__c,
                Source_Side__c,Review_Fingerprint__c,Version__c FROM Trade_Currency_Side__c WHERE Id=:confirmedId];
            Trade_Currency_Side__c archived = [SELECT Review_Fingerprint__c,Confirmed_At__c,External_Key__c,FX_Native_Currency__c
                FROM Trade_Currency_Side__c WHERE Id=:oldSideId];
            System.assertEquals('USD', marker.Currency__c);
            System.assertEquals('EUR', marker.FX_Native_Currency__c);
            System.assertEquals(review.confirmationDate, marker.FX_Valuation_Date__c);
            System.assertEquals(1.25, marker.FX_Rate__c);
            System.assertEquals(RATE_ID, marker.FX_Revision__c);
            System.assertEquals(oldSideId, marker.Source_Side__c);
            System.assertEquals(review.fingerprint, marker.Review_Fingerprint__c);
            System.assertEquals(historical.Version__c + 1, marker.Version__c);
            System.assertEquals(historical.Review_Fingerprint__c, archived.Review_Fingerprint__c);
            System.assertEquals(historical.Confirmed_At__c, archived.Confirmed_At__c);
            System.assertEquals(null, archived.FX_Native_Currency__c);
            System.assert(archived.External_Key__c.endsWith(':v' + String.valueOf(historical.Version__c)));

            selected = anchor();
            System.assertEquals(Decimal.valueOf('100'), selected.Sell_Native_Unit_Price__c);
            System.assertEquals(Decimal.valueOf('125'), selected.Sell_USD_Unit_Price_Precise__c);
            System.assertEquals(confirmedId, selected.Sell_FX_Side__c);
            settings(true, false);
            FcosTradeCurrencyService.V2PricingScope saved = FcosTradeCurrencyService.describeV2PricingScope(selected.Id, 'Sell');
            System.assertEquals(true, saved.confirmedV2);
            System.assertEquals(false, saved.entryAllowed);
            System.assertEquals('EUR', saved.nativeCurrencyCode);
            for (FcosTradeCurrencyService.V2ScopeRow row : saved.rows) {
                if (row.rowId == selected.Id) {
                    System.assertEquals('100', row.unitPrice);
                    System.assertEquals('125', row.usdUnitPrice);
                }
            }
            try {
                FcosTradeCurrencyService.review(selected.Id, 'Sell', null);
                System.assert(false, 'Legacy review must refuse v2 evidence.');
            } catch (FcosTradeCurrencyService.TradeFxException error) {
                System.assert(error.getMessage().contains('v2 valuation workflow'));
            }
        }
    }

    @IsTest
    static void controllerReadinessReturnsExactScopedRowsAndDecimalText() {
        System.runAs(actor()) {
            settings(false, true);
            Integer queries = Limits.getQueries();
            Map<String,Object> disabled = (Map<String,Object>)JSON.deserializeUntyped(
                FcosTradeCurrencyController.describeV2PricingScope(null, 'invalid'));
            System.assertEquals(false, disabled.get('supported'));
            System.assertEquals(queries, Limits.getQueries());

            settings(true, true);
            STEM_Line_Item__c selected = anchor();
            Map<String,Object> scope = (Map<String,Object>)JSON.deserializeUntyped(
                FcosTradeCurrencyController.describeV2PricingScope(selected.Id, 'Sell'));
            System.assertEquals(true, scope.get('supported'));
            System.assertEquals(false, STEM_Line_Item__c.SObjectType.getDescribe().isUpdateable());
            System.assertEquals(true, Account.SObjectType.getDescribe().isUpdateable());
            System.assertEquals(true, scope.get('entryAllowed'));
            System.assertEquals(true, scope.get('amendmentRequired'));
            System.assertEquals('USD', scope.get('nativeCurrencyCode'));
            System.assertEquals(new List<Object>{'USD', 'EUR'}, (List<Object>)scope.get('allowedCurrencies'));
            Set<Id> actualIds = new Set<Id>();
            for (Object entry : (List<Object>)scope.get('rows')) {
                Map<String,Object> fields = (Map<String,Object>)entry;
                Id currentId = (Id)(String)fields.get('rowId');
                actualIds.add(currentId);
                if (currentId == selected.Id) {
                    System.assertEquals(false, fields.get('supportsCharges'));
                    System.assertEquals('125', fields.get('unitPrice'));
                    System.assertEquals('125', fields.get('usdUnitPrice'));
                }
            }
            System.assertEquals(pricing(selected, 'Sell').nativePricesById.keySet(), actualIds);
            System.assertEquals(0, Limits.getCallouts());
        }
    }

    @IsTest
    static void fxEntryWithReadOnlyBuyerAccountCannotReviewOrConfirm() {
        List<ObjectPermissions> readOnlyProfiles = [
            SELECT Parent.ProfileId FROM ObjectPermissions
            WHERE SObjectType = 'Account' AND Parent.IsOwnedByProfile = true
                AND Parent.Profile.Name IN ('Read Only', 'Read Only1')
                AND Parent.Profile.UserLicense.LicenseDefinitionKey = 'SFDC'
                AND Parent.Profile.PermissionsModifyAllData = false
                AND PermissionsRead = true AND PermissionsEdit = false AND PermissionsModifyAllRecords = false
            ORDER BY Parent.Profile.Name LIMIT 1
        ];
        System.assertEquals(1, readOnlyProfiles.size(), 'The fixture requires a profile with Account read access and no Account edit access.');
        User readonlyActor = new User(Alias='fxv2ro', LastName='FX v2 read-only anchor', Email='fxv2ro@example.invalid',
            Username='fxv2ro.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=readOnlyProfiles[0].Parent.ProfileId);
        insert readonlyActor;
        insert new PermissionSetAssignment(AssigneeId=readonlyActor.Id,
            PermissionSetId=[SELECT Id FROM PermissionSet WHERE Name='Fcos_Trading_FX_Access' LIMIT 1].Id);

        STEM_Line_Item__c selected = anchor();
        Account buyerAccount = [SELECT Account__r.Id, Account__r.OwnerId FROM STEM__c WHERE Id = :selected.STEM__c].Account__r;
        Id accountId = buyerAccount.Id;
        Boolean accountReadable;
        System.runAs(readonlyActor) {
            accountReadable = [SELECT COUNT() FROM Account WHERE Id = :accountId WITH USER_MODE] == 1;
        }
        if (!accountReadable) {
            User accountOwner = new User(Id = buyerAccount.OwnerId);
            System.runAs(accountOwner) {
                insert new AccountShare(
                    AccountId = accountId, UserOrGroupId = readonlyActor.Id, RowCause = Schema.AccountShare.RowCause.Manual,
                    AccountAccessLevel = 'Read', OpportunityAccessLevel = 'None', CaseAccessLevel = 'None'
                );
            }
        }
        FcosTradeCurrencyService.V2PricingRequest request = pricing(selected, 'Buy');
        settings(true, true);
        System.runAs(readonlyActor) {
            System.assert(FeatureManagement.checkPermission('Fcos_Trading_FX_Entry'));
            System.assert(Account.SObjectType.getDescribe().isAccessible());
            System.assertEquals(false, Account.SObjectType.getDescribe().isUpdateable());
            List<UserRecordAccess> access = [SELECT RecordId,HasReadAccess,HasEditAccess FROM UserRecordAccess
                WHERE UserId=:readonlyActor.Id AND RecordId=:accountId];
            System.assertEquals(1, access.size());
            System.assertEquals(true, access[0].HasReadAccess);
            System.assertEquals(false, access[0].HasEditAccess);
            Test.startTest();
            FcosTradeCurrencyService.V2PricingScope scope = FcosTradeCurrencyService.describeV2PricingScope(selected.Id, 'Buy');
            System.assertEquals(true, scope.supported);
            System.assertEquals(false, scope.entryAllowed);
            System.assert(scope.allowedCurrencies.isEmpty());
            try {
                FcosTradeCurrencyService.reviewV2(request);
                System.assert(false, 'A managed review needs edit access on the exact buyer account.');
            } catch (FcosTradeCurrencyService.TradeFxException refused) {
                System.assert(refused.getMessage().contains('sharing parent'));
            }
            try {
                FcosTradeCurrencyService.confirmV2(request, 'untrusted-review-hash');
                System.assert(false, 'An exact scoped record read does not authorize a managed write.');
            } catch (FcosTradeCurrencyService.TradeFxException refused) {
                System.assert(refused.getMessage().contains('sharing parent'));
            }
            System.assertEquals(0, Limits.getCallouts());
            System.assertEquals(0, Limits.getDmlStatements());
            Test.stopTest();
        }
        System.assertEquals(selected.Buy_FX_Side__c, anchor().Buy_FX_Side__c);
    }

    @IsTest
    static void readinessDoesNotRevealRowsWithoutFxEntryPermission() {
        Id operatorProfile = [SELECT ProfileId FROM User WHERE LastName=:ACTOR_NAME LIMIT 1].ProfileId;
        User unassigned = new User(Alias='fxv2no', LastName='FX v2 no permission', Email='fxv2no@example.invalid',
            Username='fxv2no.' + UserInfo.getOrganizationId() + '.' + System.now().getTime() + '@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=operatorProfile);
        insert unassigned;
        System.runAs(unassigned) {
            settings(true, true);
            System.assertEquals(false, FeatureManagement.checkPermission('Fcos_Trading_FX_Entry'));
            Integer queries = Limits.getQueries();
            FcosTradeCurrencyService.V2PricingScope scope = FcosTradeCurrencyService.describeV2PricingScope(null, 'Buy');
            System.assertEquals(false, scope.supported);
            System.assert(scope.rows.isEmpty());
            System.assertEquals(queries, Limits.getQueries());
        }
    }

    @IsTest
    static void firstConfirmationProjectsPricesWithoutPriorConfirmedEvidence() {
        System.runAs(actor()) {
            settings(true, true);
            STEM_Line_Item__c selected = anchor();
            FcosTradeCurrencyService.V2PricingRequest request = pricing(selected, 'Buy');
            Test.startTest();
            Test.setMock(HttpCalloutMock.class, new ValuationRateMock(RATE_ID));
            FcosTradeCurrencyService.V2Review review = FcosTradeCurrencyService.reviewV2(request);
            Id confirmedId = FcosTradeCurrencyService.confirmV2(request, review.fingerprint);
            Test.stopTest();
            STEM_Line_Item__c stored = anchor();
            System.assertEquals(confirmedId, stored.Buy_FX_Side__c);
            System.assertEquals(Decimal.valueOf('100'), stored.Buy_Native_Unit_Price__c);
            System.assertEquals(Decimal.valueOf('125'), stored.Buy_USD_Unit_Price_Precise__c);
            System.assertEquals(selected.Sell_FX_Side__c, stored.Sell_FX_Side__c);
        }
    }

    @IsTest
    static void staleRateAndChangedTermsRejectBeforeAnyWrite() {
        System.runAs(actor()) {
            settings(true, true);
            STEM_Line_Item__c selected = anchor();
            FcosTradeCurrencyService.V2PricingRequest request = pricing(selected, 'Buy');
            Test.startTest();
            Test.setMock(HttpCalloutMock.class, new ValuationRateMock(RATE_ID));
            String reviewed = FcosTradeCurrencyService.reviewV2(request).fingerprint;
            Test.setMock(HttpCalloutMock.class, new ValuationRateMock('12345678-abcd-4321-9876-123456789aaa'));
            assertRejected(request, reviewed, 'approved rate changed');
            Test.setMock(HttpCalloutMock.class, new ValuationRateMock(RATE_ID));
            request.nativePricesById.put(selected.Id, new FcosTradeSideValuation.Prices(101, null, null));
            assertRejected(request, reviewed, 'approved rate changed');
            request.nativePricesById.remove(selected.Id);
            assertRejected(request, reviewed, 'Review every row');
            Test.stopTest();
            System.assertEquals(null, anchor().Buy_Native_Unit_Price__c);
            System.assertEquals(selected.Buy_FX_Side__c, anchor().Buy_FX_Side__c);
        }
    }

    @IsTest
    static void entryAndSupportGatesIndependentlyRefuseReview() {
        System.runAs(actor()) {
            FcosTradeCurrencyService.V2PricingRequest request = pricing(anchor(), 'Sell');
            settings(true, false);
            assertReviewRejected(request, 'requires valuation support, entry enablement');
            settings(false, true);
            assertReviewRejected(request, 'requires valuation support, entry enablement');
            System.assertEquals(0, Limits.getCallouts());
            settings(true, false);
            Test.startTest();
            Test.setMock(HttpCalloutMock.class, new ValuationRateMock(RATE_ID));
            FcosTradeValuation.ApprovedRate recoveryRate = FcosCompanyFxRateService.forValuationDate(
                'EUR', FcosTradeValuation.hongKongDate(System.now()));
            Test.stopTest();
            System.assertEquals(RATE_ID, recoveryRate.rateId, 'Disabling admission keeps supported rate lookups available.');
        }
    }

    @IsTest
    static void confirmedUsdRejectsEconomicChangeAndMissingReason() {
        System.runAs(actor()) {
            settings(true, true);
            STEM_Line_Item__c selected = anchor();
            FcosTradeCurrencyService.V2PricingRequest request = pricing(selected, 'Sell');
            Test.startTest();
            Test.setMock(HttpCalloutMock.class, new ValuationRateMock(RATE_ID));
            request.nativePricesById.put(selected.Id, new FcosTradeSideValuation.Prices(101, null, null));
            assertReviewRejected(request, 'must preserve the confirmed per-line USD values');
            request.amendmentReason = null;
            assertReviewRejected(request, 'requires amendment permission and a specific reason');
            Test.stopTest();
            System.assertEquals(selected.Sell_USD_Unit_Price_Precise__c, anchor().Sell_USD_Unit_Price_Precise__c);
        }
    }

    private static void assertReviewRejected(FcosTradeCurrencyService.V2PricingRequest request, String expectedMessage) {
        try {
            FcosTradeCurrencyService.reviewV2(request);
            System.assert(false, 'Expected the v2 review to be rejected.');
        } catch (FcosTradeCurrencyService.TradeFxException error) {
            System.assert(error.getMessage().contains(expectedMessage), error.getMessage());
        }
    }

    private static void assertRejected(FcosTradeCurrencyService.V2PricingRequest request, String reviewed, String expectedMessage) {
        try {
            FcosTradeCurrencyService.confirmV2(request, reviewed);
            System.assert(false, 'Expected the v2 confirmation to be rejected.');
        } catch (FcosTradeCurrencyService.TradeFxException error) {
            System.assert(error.getMessage().contains(expectedMessage), error.getMessage());
        }
    }
}
