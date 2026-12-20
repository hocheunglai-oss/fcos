@IsTest
private class FcosTradeCashValuationV2Test {
    private static final Date PAYMENT_DATE = Date.newInstance(2026, 11, 29);

    private static final String SETTLEMENT_ACTOR = 'Cash v2 settlement test';
    private static final String PRICING_ACTOR = 'Cash v2 pricing fixture';
    private static final String REPORTING_ACTOR = 'Cash v2 reporting fixture';
    private static final String OPERATION_ID = 'a3000000-0000-4000-8000-000000000001';

    @TestSetup static void scopedSettlementActor() {
        Profile trader = [SELECT Id FROM Profile WHERE Name='FCB Trader' AND PermissionsModifyAllData=false LIMIT 1];
        User actor = new User(Alias='v2cash', LastName=SETTLEMENT_ACTOR, Email='v2cash@example.invalid',
            Username='v2cash.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=trader.Id);
        User pricer = new User(Alias='cashfxp', LastName=PRICING_ACTOR, Email='cashfxp@example.invalid',
            Username='cashfxp.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=UserInfo.getProfileId());
        User reporter = new User(Alias='cashrpt', LastName=REPORTING_ACTOR, Email='cashrpt@example.invalid',
            Username='cashrpt.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=trader.Id);
        insert new List<User>{actor, pricer, reporter};
        Set<String> settlementSets = new Set<String>{'Fcos_Trading_FX_Settlement','Fcos_Trading_FX_Data','FCOS_Variable_Charges_User'};
        Set<String> pricingSets = new Set<String>{'Fcos_Trading_FX_Access','Fcos_Trading_FX_Amend_Access','FCOS_Variable_Charges_User'};
        Set<String> allSets = settlementSets.clone();
        allSets.addAll(pricingSets);
        allSets.add('Fcos_Trading_FX_Reporting_Read');
        List<PermissionSetAssignment> assignments = new List<PermissionSetAssignment>();
        for (PermissionSet permission : [SELECT Id, Name FROM PermissionSet WHERE Name IN :allSets]) {
            if (settlementSets.contains(permission.Name)) {
                assignments.add(new PermissionSetAssignment(AssigneeId=actor.Id, PermissionSetId=permission.Id));
            }
            if (pricingSets.contains(permission.Name)) {
                assignments.add(new PermissionSetAssignment(AssigneeId=pricer.Id, PermissionSetId=permission.Id));
            }
            if (permission.Name == 'Fcos_Trading_FX_Reporting_Read') {
                assignments.add(new PermissionSetAssignment(AssigneeId=reporter.Id, PermissionSetId=permission.Id));
            }
        }
        System.assertEquals(7, assignments.size());
        insert assignments;
        System.runAs(actor) {
            Fcos_Trading_FX_Setting__c setting = Fcos_Trading_FX_Setting__c.getOrgDefaults();
            setting.SetupOwnerId = UserInfo.getOrganizationId();
            setting.Enabled__c = true;
            setting.Cash_Enabled__c = true;
            setting.Valuation_V2_Enabled__c = true;
            setting.Valuation_V2_Entry_Enabled__c = true;
            upsert setting;
            Test.startTest();
            FcosBuyerInvoiceForeignV2Fixtures.prepareNominationConfirmationStem();
            Id sourceId = fixtureLine().Id;
            STEM_Line_Item__c source = [SELECT STEM__c, Original_Supplier__c, Product__c, Payment_Term__c
                FROM STEM_Line_Item__c WHERE Id = :sourceId WITH SYSTEM_MODE];
            STEM_Line_Item__c cancelled = TestDataFactory.createTestStemLineItem('Cancelled cash fixture',
                source.STEM__c, source.Original_Supplier__c, source.Product__c, 10, 150, 120, 10,
                source.Payment_Term__c, false);
            cancelled.Cancelled__c = true;
            Database.insert(cancelled, true, AccessLevel.SYSTEM_MODE);
            System.runAs(pricer) {
                Test.setMock(HttpCalloutMock.class, new RateResponse('pricing'));
                System.enqueueJob(new ConfirmEurFixtureSide(sourceId));
            }
            Test.stopTest();
        }
    }

    private class RateResponse implements HttpCalloutMock {
        private String mode;
        RateResponse(String mode) { this.mode = mode; }

        public HttpResponse respond(HttpRequest request) {
            Map<String,Object> body = (Map<String,Object>)JSON.deserializeUntyped(request.getBody());
            System.assertEquals('EUR/USD', body.get('pair'));
            if (mode != 'pricing') System.assertEquals('2026-11-29', body.get('valuationDate'));
            Map<String,Object> rate = new Map<String,Object>{'rateId'=>'11111111-1111-4111-8111-111111111111',
                'rate'=>mode == 'pricing' ? '1.25' : '1.2', 'effectiveFrom'=>body.get('valuationDate'),
                'effectiveTo'=>mode == 'wrong-coverage' ? '2026-11-28' : body.get('valuationDate')};
            HttpResponse response = new HttpResponse();
            response.setStatusCode(200);
            response.setBody(JSON.serialize(new Map<String,Object>{'ok'=>true, 'version'=>2, 'purpose'=>'valuation',
                'environment'=>'devee', 'orgId'=>request.getHeader('x-salesforce-org-id'),
                'requestId'=>request.getHeader('x-salesforce-event-id'),
                'pair'=>mode == 'wrong-pair' ? 'USD/HKD' : body.get('pair'),
                'valuationDate'=>body.get('valuationDate'), 'rate'=>mode == 'missing' ? null : rate}));
            return response;
        }
    }

    @IsTest static void settlementMayReadOnlyWithinTheExactVisibleScope() {
        User actor = fixtureActor(SETTLEMENT_ACTOR);
        Id stemId = [SELECT Id FROM STEM__c WITH SYSTEM_MODE LIMIT 1].Id;
        System.runAs(actor) {
            Test.startTest();
            System.assert(FeatureManagement.checkPermission('Fcos_Trading_FX_Settlement'));
            System.assertEquals(false, FeatureManagement.checkPermission('Fcos_Trading_FX_Entry'));
            try {
                FcosTradeCashService.reportedV2CashEvents(fakeId(STEM__c.SObjectType, '000000000009'));
                System.assert(false, 'Reporting must not expose a different or unavailable STEM.');
            } catch (AuraHandledException expected) {
                System.assertNotEquals(null, expected.getMessage());
            }
            try {
                FcosCompanyFxRateService.forValuationDate('EUR', PAYMENT_DATE);
                System.assert(false, 'Settlement does not give authority to use the FX Entry interface.');
            } catch (FcosCompanyFxRateService.FxException expected) {
                System.assert(expected.getMessage().contains('FX Entry access'));
            }
            try {
                FcosCompanyFxRateService.forCashValuationDate(fakeId(STEM__c.SObjectType, '000000000009'), 'EUR', PAYMENT_DATE);
                System.assert(false, 'An unavailable STEM cannot authorize lookup.');
            } catch (AuraHandledException expected) {
                System.assertNotEquals(null, expected.getMessage());
            }
            System.assertEquals(0, Limits.getCallouts());
            Test.setMock(HttpCalloutMock.class, new RateResponse('missing'));
            System.assertEquals(null, FcosCompanyFxRateService.forCashValuationDate(stemId, 'EUR', PAYMENT_DATE));
            Test.setMock(HttpCalloutMock.class, new RateResponse('available'));
            System.assertEquals(1.2, FcosCompanyFxRateService.forCashValuationDate(stemId, 'EUR', PAYMENT_DATE).rate);
            assertTransportRejected(stemId, 'wrong-pair');
            assertTransportRejected(stemId, 'wrong-coverage');
            Test.stopTest();
        }
    }

    @IsTest static void cancelledAnchorCannotReachRateLookup() {
        User actor = fixtureActor(SETTLEMENT_ACTOR);
        STEM_Line_Item__c cancelled = [SELECT Id FROM STEM_Line_Item__c
            WHERE Name = 'Cancelled cash fixture' AND Cancelled__c = true WITH SYSTEM_MODE];
        System.runAs(actor) {
            Test.startTest();
            try {
                FcosTradeCashValuationV2.prepareCapture(cancelled.Id, 'Sell', PAYMENT_DATE, 25.00,
                    'Bank 1', 'EUR', 25.00, 'cancelled-anchor-test');
                System.assert(false, 'Cancelled bank-cash anchors cannot be reviewed.');
            } catch (FcosTradeCashValuationV2.CashValuationException expected) {
                System.assert(expected.getMessage().contains('cancelled or unavailable'));
            }
            System.assertEquals(0, Limits.getCallouts());
            Test.stopTest();
        }
    }

    private static User fixtureActor(String name) {
        return [SELECT Id FROM User WHERE LastName=:name WITH SYSTEM_MODE LIMIT 1];
    }

    private static STEM_Line_Item__c fixtureLine() {
        return [SELECT Id, STEM__c, Cancelled__c FROM STEM_Line_Item__c
            WHERE Cancelled__c=false AND Master_Contract_Source__c=false WITH SYSTEM_MODE ORDER BY Id LIMIT 1];
    }

    private class ConfirmEurFixtureSide implements Queueable, Database.AllowsCallouts {
        private Id sourceId;

        ConfirmEurFixtureSide(Id sourceId) {
            this.sourceId = sourceId;
        }

        public void execute(QueueableContext ignored) {
            STEM_Line_Item__c source = [SELECT Id, STEM__c FROM STEM_Line_Item__c WHERE Id=:sourceId WITH SYSTEM_MODE];
            FcosTradeCurrencyService.V2PricingRequest pricing = new FcosTradeCurrencyService.V2PricingRequest();
            pricing.recordId = source.Id;
            pricing.direction = 'Sell';
            pricing.currencyCode = 'EUR';
            pricing.amendmentReason = 'Retain any confirmed USD history in the cash valuation fixture';
            pricing.nativePricesById = new Map<Id,FcosTradeSideValuation.Prices>();
            for (STEM_Line_Item__c line : [SELECT Id, Unit_Sell_At__c, Sell_USD_Unit_Price_Precise__c
                FROM STEM_Line_Item__c WHERE STEM__c=:source.STEM__c AND Cancelled__c=false WITH SYSTEM_MODE]) {
                Decimal price = line.Sell_USD_Unit_Price_Precise__c ?? line.Unit_Sell_At__c;
                pricing.nativePricesById.put(line.Id, new FcosTradeSideValuation.Prices(price * 0.8, null, null));
            }
            for (STEM_Extra_Cost__c charge : [SELECT Id, Fixed__c, Unit_Price__c, Sell_USD_Unit_Price_Precise__c,
                Minimum_Sell_At__c, Lumpsum_Price__c FROM STEM_Extra_Cost__c
                WHERE STEM__c=:source.STEM__c AND Cancelled__c=false WITH SYSTEM_MODE]) {
                Decimal price = charge.Sell_USD_Unit_Price_Precise__c ?? (charge.Fixed__c ? 0 : charge.Unit_Price__c);
                pricing.nativePricesById.put(charge.Id, new FcosTradeSideValuation.Prices(toEur(price),
                    toEur(charge.Minimum_Sell_At__c), toEur(charge.Lumpsum_Price__c)));
            }
            FcosTradeCurrencyService.V2Review reviewed = FcosTradeCurrencyService.reviewV2(pricing);
            System.assertNotEquals(null, FcosTradeCurrencyService.confirmV2(pricing, reviewed.fingerprint));
        }
    }

    private static Decimal toEur(Decimal amount) {
        return amount == null ? null : amount * 0.8;
    }

    private static String configuredBank() {
        for (Schema.PicklistEntry bank : Payment__c.Bank__c.getDescribe().getPicklistValues()) {
            if (bank.isActive()) return bank.getValue();
        }
        return 'Bank 1';
    }

    @IsTest static void reviewedNativeCaptureReplaysAndLaterAppendsOnlyOnce() {
        STEM_Line_Item__c source = fixtureLine();
        User actor = fixtureActor(SETTLEMENT_ACTOR);
        Id eventId;
        Test.startTest();
        System.runAs(actor) {
            FcosTradeCashService.EntryContext entry = FcosTradeCashService.entryContext(source.STEM__c);
            Boolean foundEur = false;
            for (FcosTradeCashService.SideOption side : entry.sides) {
                if (side.direction == 'Sell' && side.valuationV2) {
                    System.assertEquals('EUR', side.currencyCode);
                    System.assertEquals(false, side.needsConfirmation);
                    foundEur = true;
                }
            }
            System.assert(foundEur, 'The confirmed v2 side must display its native currency.');
            FcosTradeCashService.V2CaptureRequest request = new FcosTradeCashService.V2CaptureRequest();
            request.anchorId = source.Id;
            request.direction = 'Sell';
            request.paymentDate = PAYMENT_DATE;
            request.nativeAmount = 125.10;
            request.bankName = configuredBank();
            request.bankCurrencyCode = 'EUR';
            request.bankNativeAmount = 125.10;
            request.bankEvidence = 'native bank event from the EUR statement';
            Test.setMock(HttpCalloutMock.class, new RateResponse('missing'));
            FcosTradeCashService.CashRequest legacy = new FcosTradeCashService.CashRequest();
            legacy.tradeRecordId=source.Id; legacy.direction='Sell'; legacy.kind='Payment'; legacy.paymentDate=PAYMENT_DATE;
            legacy.nativeAmount=125.10; legacy.bankName=request.bankName; legacy.bankCurrencyCode='USD';
            legacy.bankNativeAmount=125.10; legacy.bankEvidence=request.bankEvidence;
            Integer beforeLegacy=Limits.getCallouts();
            try {
                FcosTradeCashService.previewCash(JSON.serialize(legacy));
                System.assert(false, 'Legacy capture must reject a v2 marker.');
            } catch (AuraHandledException expected) { System.assertNotEquals(null, expected.getMessage()); }
            System.assertEquals(beforeLegacy, Limits.getCallouts());
            String requestJson=JSON.serialize(request);
            FcosTradeCashService.V2CashReview reviewed = FcosTradeCashService.previewV2CashForEditor(requestJson);
            System.assertEquals(null, reviewed.cashUsd);
            System.assertEquals(true, reviewed.pending);
            System.assertEquals('EUR', reviewed.currencyCode);
            eventId = FcosTradeCashService.recordV2CashForEditor(requestJson, reviewed.fingerprint, OPERATION_ID);
            Trade_Cash_Event__c original = FcosTradeCashStore.v2Event(source.STEM__c, eventId, false);
            System.assertEquals(125.10, original.Cash_Native_Amount__c);
            System.assertEquals('EUR', original.Bank_Currency__c);
            System.assertEquals(null, original.Cash_USD_Amount__c);
            System.assertEquals(PAYMENT_DATE, original.Payment_Date__c);
            try {
                FcosTradeCashStore.event(eventId, false);
                System.assert(false, 'Legacy allocation logic must not read a v2 original.');
            } catch (AuraHandledException expected) {
                System.assertNotEquals(null, expected.getMessage());
            }

            Integer beforeReplay = Limits.getCallouts();
            System.assertEquals(eventId, FcosTradeCashService.recordV2Cash(request, reviewed.fingerprint, OPERATION_ID));
            request.bankEvidence = 'different bank evidence';
            try {
                FcosTradeCashService.recordV2Cash(request, reviewed.fingerprint, OPERATION_ID);
                System.assert(false, 'Conflicting operation retry must fail before a rate read.');
            } catch (AuraHandledException expected) {
                System.assertNotEquals(null, expected.getMessage());
            }
            System.assertEquals(beforeReplay, Limits.getCallouts());

            Database.SaveResult attemptedEdit = Database.update(
                new Trade_Cash_Event__c(Id=eventId, Cash_USD_Amount__c=999), false, AccessLevel.SYSTEM_MODE);
            System.assertEquals(false, attemptedEdit.isSuccess());
            System.assert(attemptedEdit.getErrors()[0].getMessage().contains('immutable'));

            Test.setMock(HttpCalloutMock.class, new RateResponse('available'));
            Integer beforeReport = Limits.getCallouts();
            System.assertEquals(null, FcosTradeCashService.reportedV2CashCompletion(source.STEM__c, eventId));
            List<FcosTradeCashService.V2CashReportRow> pendingReport = FcosTradeCashService.reportedV2CashEvents(source.STEM__c);
            System.assertEquals(1, pendingReport.size());
            System.assertEquals('Pending', pendingReport[0].valuationStatus);
            System.assertEquals(null, pendingReport[0].cashUsd);
            System.assertEquals('EUR', pendingReport[0].currencyCode);
            System.assertEquals(PAYMENT_DATE, pendingReport[0].paymentDate);
            System.assertEquals(beforeReport, Limits.getCallouts());
            System.enqueueJob(new CompleteReviewedCash(source.STEM__c, eventId));
        }
        Test.stopTest();

        Trade_Cash_Event__c frozen = [SELECT Cash_USD_Amount__c, Cash_Native_Amount__c FROM Trade_Cash_Event__c
            WHERE Id=:eventId WITH SYSTEM_MODE];
        List<Trade_Cash_Valuation__c> appended = [SELECT Cash_Event__c, Cash_USD_Amount__c, Rate__c
            FROM Trade_Cash_Valuation__c WHERE Cash_Event__c=:eventId WITH SYSTEM_MODE];
        System.assertEquals(null, frozen.Cash_USD_Amount__c);
        System.assertEquals(125.10, frozen.Cash_Native_Amount__c);
        System.assertEquals(1, appended.size());
        System.assertEquals(150.12, appended[0].Cash_USD_Amount__c);
        System.assertEquals(1.2, appended[0].Rate__c);

        User reporter = fixtureActor(REPORTING_ACTOR);
        assertCompletionReportAccess(reporter, eventId, false);
        Trade_Cash_Event__Share reportingShare = new Trade_Cash_Event__Share(
            ParentId=eventId, UserOrGroupId=reporter.Id, AccessLevel='Read',
            RowCause=Schema.Trade_Cash_Event__Share.RowCause.Manual);
        insert reportingShare;
        assertCompletionReportAccess(reporter, eventId, true);
        delete reportingShare;
        assertCompletionReportAccess(reporter, eventId, false);

        Database.DeleteResult parentDelete = Database.delete(new Trade_Cash_Event__c(Id=eventId),
            false, AccessLevel.SYSTEM_MODE);
        System.assertEquals(false, parentDelete.isSuccess());
        System.assert(parentDelete.getErrors()[0].getMessage().contains('immutable'));
        System.assertEquals(1, [SELECT COUNT() FROM Trade_Cash_Valuation__c
            WHERE Cash_Event__c=:eventId WITH SYSTEM_MODE]);
    }

    private static void assertCompletionReportAccess(User reporter, Id eventId, Boolean sharedToReporter) {
        System.runAs(reporter) {
            System.assertEquals(false, FeatureManagement.checkPermission('Fcos_Trading_FX_Settlement'));
            System.assertEquals(false, Schema.sObjectType.Trade_Cash_Valuation__c.isCreateable());
            System.assertEquals(false, Schema.sObjectType.Trade_Cash_Valuation__c.isUpdateable());
            System.assertEquals(false, Schema.sObjectType.Trade_Cash_Valuation__c.isDeletable());
            List<Trade_Cash_Event__c> events = [
                SELECT Id, (SELECT Cash_Event__c, Event_Key__c, Original_Fingerprint__c,
                    Completion_Fingerprint__c, Cash_USD_Amount__c, Rate_Id__c, Rate__c,
                    Effective_From__c, Effective_To__c FROM CashValuations__r)
                FROM Trade_Cash_Event__c WHERE Id=:eventId WITH USER_MODE
            ];
            System.assertEquals(sharedToReporter ? 1 : 0, events.size());
            if (sharedToReporter) {
                System.assertEquals(1, events[0].CashValuations__r.size());
                Trade_Cash_Valuation__c child = events[0].CashValuations__r[0];
                System.assertEquals(eventId, child.Cash_Event__c);
                System.assertEquals(150.12, child.Cash_USD_Amount__c);
                System.assertEquals(PAYMENT_DATE, child.Effective_From__c);
            }
        }
    }

    private class CompleteReviewedCash implements Queueable, Database.AllowsCallouts {
        private Id stemId;
        private Id eventId;

        CompleteReviewedCash(Id stemId, Id eventId) {
            this.stemId = stemId;
            this.eventId = eventId;
        }

        public void execute(QueueableContext ignored) {
            FcosTradeCashService.V2CompletionReview reviewed = FcosTradeCashService.previewV2CompletionForEditor(stemId, eventId);
            System.assertEquals(150.12, reviewed.cashUsd);
            System.assertEquals(PAYMENT_DATE, reviewed.paymentDate);
            System.assertEquals('EUR', reviewed.currencyCode);
            System.assertEquals(false, reviewed.pending);
            Id valuationId = FcosTradeCashService.completeV2CashForEditor(stemId, eventId, reviewed.fingerprint);
            Integer beforeReplay = Limits.getCallouts();
            System.assertEquals(valuationId, FcosTradeCashService.completeV2CashForEditor(stemId, eventId, reviewed.fingerprint));
            System.assertEquals(reviewed.fingerprint, FcosTradeCashService.previewV2Completion(stemId, eventId).fingerprint);
            FcosTradeCashValuationV2.Completion reported = FcosTradeCashService.reportedV2CashCompletion(stemId, eventId);
            System.assertEquals(reviewed.fingerprint, reported.fingerprint);
            System.assertEquals(150.12, reported.valuation.accountingUsd);
            List<FcosTradeCashService.V2CashReportRow> rows = FcosTradeCashService.reportedV2CashEvents(stemId);
            System.assertEquals(1, rows.size());
            System.assertEquals('Valued', rows[0].valuationStatus);
            System.assertEquals(150.12, rows[0].cashUsd);
            System.assertEquals(beforeReplay, Limits.getCallouts());
            Database.SaveResult edit = Database.update(new Trade_Cash_Valuation__c(Id=valuationId, Cash_USD_Amount__c=999),
                false, AccessLevel.SYSTEM_MODE);
            System.assertEquals(false, edit.isSuccess());
            System.assert(edit.getErrors()[0].getMessage().contains('immutable'));
        }
    }

    private static void assertTransportRejected(Id stemId, String mode) {
        Test.setMock(HttpCalloutMock.class, new RateResponse(mode));
        try {
            FcosCompanyFxRateService.forCashValuationDate(stemId, 'EUR', PAYMENT_DATE);
            System.assert(false, 'Unverifiable provider rates must not become pending cash.');
        } catch (FcosCompanyFxRateService.FxException expected) {
            System.assert(expected.getMessage().contains('could not be verified'));
        }
    }

    private static Id fakeId(Schema.SObjectType objectType, String suffix) {
        return Id.valueOf(objectType.getDescribe().getKeyPrefix() + suffix);
    }

    private static Trade_Cash_Event__c pendingOriginal() {
        return new Trade_Cash_Event__c(
            Id=fakeId(Trade_Cash_Event__c.SObjectType, '000000000001'),
            STEM__c=fakeId(STEM__c.SObjectType, '000000000001'),
            Trade_FX_Side__c=fakeId(Trade_Currency_Side__c.SObjectType, '000000000001'),
            Party__c=fakeId(Account.SObjectType, '000000000001'),
            Direction__c='Sell', Kind__c='Payment', FX_Valuation_Basis__c='cash-date-v2',
            Currency__c='EUR', FX_Native_Currency__c='EUR', Cash_Native_Amount__c=125.10, Payment_Date__c=PAYMENT_DATE,
            Bank__c='Bank 1', Bank_Currency__c='EUR', Bank_Native_Amount__c=125.10, Bank_Evidence__c='bank-receipt-001',
            Operation_Id__c='operation-001', Request_Fingerprint__c='a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1a1'
        );
    }

    @IsTest static void nativeReceiptCanReconcileWhileUsdIsPending() {
        FcosTradeValuation.Result pending = FcosTradeCashValuationV2.nativeCash('EUR', PAYMENT_DATE, 25.75,
            'Bank 1', 'EUR', 25.75, 'bank-receipt-001');
        System.assertEquals(25.75, pending.nativeAmount);
        System.assertEquals(PAYMENT_DATE, pending.businessDate);
        System.assertEquals(null, pending.accountingUsd);
        System.assertEquals(true, pending.pending);

        FcosTradeValuation.Result usd = FcosTradeCashValuationV2.nativeCash('USD', PAYMENT_DATE, 25.75,
            'Bank 1', 'USD', 25.75, 'bank-receipt-001');
        System.assertEquals(25.75, usd.accountingUsd);
        System.assertEquals(false, usd.pending);
    }

    @IsTest static void rejectsDifferentBankCurrencyAmountsAndFractionalCents() {
        assertNotMatchingBank('HKD', 25.75, 25.75);
        assertNotMatchingBank('EUR', 25.74, 25.75);
        assertNotMatchingBank('EUR', 25.755, 25.755);
    }

    private static void assertNotMatchingBank(String bankCurrencyCode, Decimal bankNativeAmount, Decimal nativeAmount) {
        try {
            FcosTradeCashValuationV2.nativeCash('EUR', PAYMENT_DATE, nativeAmount,
                'Bank 1', bankCurrencyCode, bankNativeAmount, 'bank-receipt-001');
            System.assert(false, 'Mismatched bank cash requires reconciliation.');
        } catch (FcosTradeCashValuationV2.CashValuationException expected) {
            System.assert(expected.getMessage().contains('same currency and exact amount'));
        }
    }

    @IsTest static void markerMustMatchTheExactConfirmedLine() {
        FcosTradeCurrencyService.Context scope = new FcosTradeCurrencyService.Context();
        scope.scopeType = 'STEM';
        scope.scopeId = fakeId(STEM__c.SObjectType, '000000000001');
        scope.partyId = fakeId(Account.SObjectType, '000000000001');
        List<Schema.SObjectType> portTypes = Trade_Currency_Side__c.Port__c.getDescribe().getReferenceTo();
        scope.portId = fakeId(portTypes[0], '000000000001');
        scope.direction = 'Sell';
        Id sideId = fakeId(Trade_Currency_Side__c.SObjectType, '000000000001');
        Datetime confirmedAt = Datetime.newInstanceGmt(2026, 11, 28, 2, 0, 0);
        scope.row = new STEM_Line_Item__c(Sell_FX_Side__c=sideId, Sell_FX_Confirmed_At__c=confirmedAt);
        Trade_Currency_Side__c marker = new Trade_Currency_Side__c(
            Id=sideId, Scope_Type__c='STEM', Scope_Id__c=String.valueOf(scope.scopeId), Direction__c=scope.direction,
            Party__c=scope.partyId, Port__c=scope.portId, Currency__c='USD', FX_Native_Currency__c='EUR',
            FX_Valuation_Date__c=PAYMENT_DATE.addDays(-1), Confirmed_At__c=confirmedAt,
            FX_Rate__c=1.2, FX_Revision__c='11111111-1111-4111-8111-111111111111', Version__c=2,
            Review_Fingerprint__c=pendingOriginal().Request_Fingerprint__c
        );
        FcosTradeCashValuationV2.verifyMarker(scope, marker);
        marker.Confirmed_At__c = confirmedAt.addSeconds(1);
        try {
            FcosTradeCashValuationV2.verifyMarker(scope, marker);
            System.assert(false, 'The marker must match the active confirmed side attached to the line.');
        } catch (FcosTradeCashValuationV2.CashValuationException expected) {
            System.assert(expected.getMessage().contains('confirmed current v2 cash scope'));
        }
    }

    @IsTest static void completionUsesOriginalDateAndBindsExactApprovalRevision() {
        Trade_Cash_Event__c original = pendingOriginal();
        String fingerprint = FcosTradeCashValuationV2.pendingOriginalFingerprint(original);
        FcosTradeCashValuationV2.Completion pending = FcosTradeCashValuationV2.completionFor(original, fingerprint, null);
        System.assertEquals(true, pending.valuation.pending);
        System.assertEquals(null, pending.fingerprint);
        System.assertEquals(null, pending.valuation.accountingUsd);

        FcosTradeValuation.ApprovedRate first = new FcosTradeValuation.ApprovedRate('EUR/USD',
            '11111111-1111-4111-8111-111111111111', 1.2, PAYMENT_DATE.addDays(-1), PAYMENT_DATE);
        FcosTradeCashValuationV2.Completion ready = FcosTradeCashValuationV2.completionFor(original, fingerprint, first);
        System.assertEquals(original.Id, ready.cashEventId);
        System.assertEquals(fingerprint, ready.originalFingerprint);
        System.assertEquals(150.12, ready.valuation.accountingUsd);
        System.assertEquals(fingerprint, FcosTradeCashValuationV2.pendingOriginalFingerprint(original));
        System.assertEquals(null, original.Cash_USD_Amount__c);
        FcosTradeCashValuationV2.assertReadyCompletion(original, ready);
        assertCannotAppend(original, pending);
        System.assertEquals(ready.fingerprint, FcosTradeCashValuationV2.completionFor(original, fingerprint, first).fingerprint);

        FcosTradeValuation.ApprovedRate replacement = new FcosTradeValuation.ApprovedRate('EUR/USD',
            '22222222-2222-4222-8222-222222222222', 1.2, PAYMENT_DATE, PAYMENT_DATE.addDays(1));
        System.assertNotEquals(ready.fingerprint,
            FcosTradeCashValuationV2.completionFor(original, fingerprint, replacement).fingerprint);

        FcosTradeValuation.ApprovedRate later = new FcosTradeValuation.ApprovedRate('EUR/USD',
            first.rateId, 1.2, PAYMENT_DATE.addDays(1), PAYMENT_DATE.addDays(2));
        original.Payment_Date__c = PAYMENT_DATE.addDays(1);
        assertCannotAppend(original, ready);
        original.Payment_Date__c = PAYMENT_DATE;
        try {
            FcosTradeCashValuationV2.completionFor(original, fingerprint, later);
            System.assert(false, 'A later approved rate cannot value the original event.');
        } catch (FcosTradeValuation.InvalidValuationException expected) {
            System.assertNotEquals(null, expected.getMessage());
        }
    }

    private static void assertCannotAppend(Trade_Cash_Event__c original, FcosTradeCashValuationV2.Completion result) {
        try {
            FcosTradeCashValuationV2.assertReadyCompletion(original, result);
            System.assert(false, 'Only an unchanged original with approved valuation can be appended.');
        } catch (FcosTradeCashValuationV2.CashValuationException expected) {
            System.assert(expected.getMessage().contains('date-covering approved rate'));
        }
    }

    @IsTest static void exactPersistedCompletionReplaysAndConflictsFailClosed() {
        Trade_Cash_Event__c original = pendingOriginal();
        String fingerprint = FcosTradeCashValuationV2.pendingOriginalFingerprint(original);
        FcosTradeValuation.ApprovedRate rate = new FcosTradeValuation.ApprovedRate('EUR/USD',
            '11111111-1111-4111-8111-111111111111', 1.2, PAYMENT_DATE, PAYMENT_DATE);
        FcosTradeCashValuationV2.Completion expected = FcosTradeCashValuationV2.completionFor(original, fingerprint, rate);
        Trade_Cash_Valuation__c stored = new Trade_Cash_Valuation__c(
            Id=fakeId(Trade_Cash_Valuation__c.SObjectType, '000000000001'), Cash_Event__c=original.Id, Event_Key__c=String.valueOf(original.Id),
            Original_Fingerprint__c=fingerprint, Completion_Fingerprint__c=expected.fingerprint,
            Cash_USD_Amount__c=150.12, Rate_Id__c=rate.rateId, Rate__c=Decimal.valueOf('1.200000'),
            Effective_From__c=PAYMENT_DATE, Effective_To__c=PAYMENT_DATE);
        System.assertEquals(150.12, FcosTradeCashService.projectV2CashReport(original, stored).cashUsd);
        Trade_Cash_Event__c immediate = pendingOriginal();
        immediate.Cash_USD_Amount__c = 150.12;
        System.assertEquals('Valued', FcosTradeCashService.projectV2CashReport(immediate, null).valuationStatus);
        System.assertEquals(150.12, FcosTradeCashService.projectV2CashReport(immediate, null).cashUsd);
        System.assertEquals(stored.Id, FcosTradeCashService.exactV2Replay(original, stored, expected.fingerprint));
        System.assertEquals(0, Limits.getCallouts());
        try {
            FcosTradeCashService.exactV2Replay(original, stored, fingerprint);
            System.assert(false, 'A different reviewed intent cannot replay.');
        } catch (AuraHandledException error) {
            System.assertNotEquals(null, error.getMessage());
        }
        stored.Cash_USD_Amount__c = 999;
        try {
            FcosTradeCashService.projectV2CashReport(original, stored);
            System.assert(false, 'Reporting must reject a mismatched persisted amount.');
        } catch (FcosTradeCashValuationV2.CashValuationException expectedError) {
            System.assert(expectedError.getMessage().contains('could not be verified'));
        }
        try {
            FcosTradeCashService.exactV2Replay(original, stored, expected.fingerprint);
            System.assert(false, 'Changed persisted evidence cannot replay.');
        } catch (FcosTradeCashValuationV2.CashValuationException error) {
            System.assert(error.getMessage().contains('could not be verified'));
        }
        System.assertEquals(null, original.Cash_USD_Amount__c);
    }

    @IsTest static void managedGuardsRejectUnreviewedInsertAndMutation() {
        Trade_Cash_Event__c original = pendingOriginal();
        Trade_Cash_Valuation__c valuation = new Trade_Cash_Valuation__c();
        FcosTradeCashService.guardLedger(new List<SObject>{original}, true);
        FcosTradeCashService.guardCashValuation(new List<Trade_Cash_Valuation__c>{valuation}, true);
        System.assert(original.hasErrors());
        System.assert(valuation.hasErrors());

        original = pendingOriginal();
        valuation = new Trade_Cash_Valuation__c();
        FcosTradeCashService.guardLedger(new List<SObject>{original}, false);
        FcosTradeCashService.guardCashValuation(new List<Trade_Cash_Valuation__c>{valuation}, false);
        System.assert(original.hasErrors());
        System.assert(valuation.hasErrors());
    }

    @IsTest static void originalEvidenceIsBoundAndNonPendingHistoryIsRejected() {
        Trade_Cash_Event__c original = pendingOriginal();
        String fingerprint = FcosTradeCashValuationV2.pendingOriginalFingerprint(original);
        original.Direction__c = 'Buy';
        System.assertNotEquals(fingerprint, FcosTradeCashValuationV2.pendingOriginalFingerprint(original));
        original.Payment_Date__c = PAYMENT_DATE.addDays(1);
        System.assertNotEquals(fingerprint, FcosTradeCashValuationV2.pendingOriginalFingerprint(original));

        original.Cash_USD_Amount__c = 0;
        assertNotPendingOriginal(original);
        original.Cash_USD_Amount__c = null;
        original.Kind__c = 'Refund';
        assertNotPendingOriginal(original);
        original.Kind__c = 'Payment';
        original.FX_Valuation_Basis__c = null;
        assertNotPendingOriginal(original);
    }

    private static void assertNotPendingOriginal(Trade_Cash_Event__c original) {
        try {
            FcosTradeCashValuationV2.pendingOriginalFingerprint(original);
            System.assert(false, 'Only the exact pending payment original is eligible.');
        } catch (FcosTradeCashValuationV2.CashValuationException expected) {
            System.assert(expected.getMessage().contains('immutable pending v2 payment original'));
        }
    }
}
