@IsTest
private class FcosStemChargeCurrencyStoreTest {
    private static final Date DAY = Date.newInstance(2026, 12, 4);

    @IsTest static void writesIndependentApprovedPricesAndKeepsTheirOriginalAmounts() {
        STEM__c parent = new STEM__c();
        STEM_Extra_Cost__c row = new STEM_Extra_Cost__c(Unit_Cost__c=780, Unit_Price__c=100, Fixed__c=false);
        Map<String,FcosTradeValuation.ApprovedRate> approvals = new Map<String,FcosTradeValuation.ApprovedRate>{
            'HKD'=>new FcosTradeValuation.ApprovedRate('USD/HKD', 'hkd-1', 7.8, DAY, DAY),
            'EUR'=>new FcosTradeValuation.ApprovedRate('EUR/USD', 'eur-1', 1.25, DAY, DAY)
        };
        FcosStemChargeCurrencyStore.apply(row, null, parent, 'Buy', 'HKD', DAY, approvals);
        FcosStemChargeCurrencyStore.apply(row, null, parent, 'Sell', 'EUR', DAY, approvals);
        System.assertEquals(100, row.Unit_Cost__c);
        System.assertEquals(125, row.Unit_Price__c);
        System.assertEquals(100, row.Buy_USD_Unit_Price_Precise__c);
        System.assertEquals(125, row.Sell_USD_Unit_Price_Precise__c);
        FcosTradeChargePricing.Review buy = (FcosTradeChargePricing.Review)JSON.deserialize(
            row.Buy_Charge_Pricing__c, FcosTradeChargePricing.Review.class
        );
        System.assertEquals('HKD', buy.currencyCode);
        System.assertEquals(780, buy.original.unitPrice);
        System.assertEquals('hkd-1', buy.approval.rateId);
        System.assert(row.Sell_Charge_Pricing__c.contains('eur-1'));
    }

    @IsTest static void excludedTransportPricesOnlyTheApplicableSide() {
        STEM_Extra_Cost__c row = new STEM_Extra_Cost__c(Fixed__c=true, Nundination_Type__c='Buy', Lumpsum_Cost__c=780);
        Map<String,FcosTradeValuation.ApprovedRate> approvals = new Map<String,FcosTradeValuation.ApprovedRate>{
            'HKD'=>new FcosTradeValuation.ApprovedRate('USD/HKD', 'hkd-1', 7.8, DAY, DAY)
        };
        try {
            FcosStemChargeCurrencyStore.apply(row, null, new STEM__c(), 'Sell', 'HKD', DAY, approvals);
            System.assert(false, 'Opposite transport side cannot be priced.');
        } catch (FcosStemChargeCurrencyStore.ChargeException expected) {
            System.assert(expected.getMessage().contains('its own side'));
        }
        FcosStemChargeCurrencyStore.apply(row, null, new STEM__c(), 'Buy', 'HKD', DAY, approvals);
        System.assertEquals(100, row.Lumpsum_Cost__c);
        System.assertEquals(null, row.Sell_Charge_Pricing__c);
    }

    @IsTest static void rejectsDirectEvidenceWritesAndAllowsUnrelatedEdits() {
        STEM_Extra_Cost__c oldRow = new STEM_Extra_Cost__c(Unit_Cost__c=100, Fixed__c=false, Buy_Charge_Pricing__c='saved');
        STEM_Extra_Cost__c unchanged = oldRow.clone();
        unchanged.Quantity__c = 4;
        System.assertEquals(false, FcosStemChargeCurrencyStore.verifyManagedTerms(unchanged, oldRow, 'Buy'));
        System.assertEquals(false, unchanged.hasErrors());
        STEM_Extra_Cost__c modified = oldRow.clone();
        modified.Unit_Cost__c = 101;
        System.assertEquals(false, FcosStemChargeCurrencyStore.verifyManagedTerms(modified, oldRow, 'Buy'));
        System.assert(modified.hasErrors());
        STEM_Extra_Cost__c forged = new STEM_Extra_Cost__c(Buy_Charge_Pricing__c='forged');
        System.assertEquals(false, FcosStemChargeCurrencyStore.verifyManagedTerms(forged, null, 'Buy'));
        System.assert(forged.hasErrors());
    }

    private class ApprovedEurRate implements HttpCalloutMock {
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

    @TestSetup static void prepareStemAndActor() {
        Profile systemProfile = [SELECT Id FROM Profile WHERE PermissionsModifyAllData = true LIMIT 1];
        User actor = new User(Alias='chargefx', LastName='Charge FX Regression',
            Email='chargefx@example.invalid', Username='chargefx.'+UserInfo.getOrganizationId()+'.'+System.now().getTime()+'@example.invalid',
            EmailEncodingKey='UTF-8', LanguageLocaleKey='en_US', LocaleSidKey='en_US',
            TimeZoneSidKey='Asia/Hong_Kong', ProfileId=systemProfile.Id);
        insert actor;
        insert new PermissionSetAssignment(AssigneeId=actor.Id,
            PermissionSetId=[SELECT Id FROM PermissionSet WHERE Name='Fcos_Trading_FX_Access' LIMIT 1].Id);
        System.runAs(actor) {
            Test.startTest();
            TestDataFactory.prepareDataForNominationConfirmationFlow();
            Test.stopTest();
            STEM_Line_Item__c line = [SELECT Id, STEM__c, Original_Supplier__c FROM STEM_Line_Item__c LIMIT 1];
            STEM_Extra_Cost__c charge = TestDataFactory.createTestStemExtraCost(
                line.STEM__c, null, 20, 20, 20, null, null, 10, 'STEM Charge', false
            );
            charge.Supplier__c = line.Original_Supplier__c;
            charge.Payment_Term__c = '30 I';
            insert charge;
        }
    }

    @IsTest static void saveUsesLiveGuard() {
        User actor = [SELECT Id FROM User WHERE LastName='Charge FX Regression' LIMIT 1];
        System.runAs(actor) {
            Fcos_Trading_FX_Setting__c settings = new Fcos_Trading_FX_Setting__c(
                Valuation_V2_Enabled__c=true, Valuation_V2_Entry_Enabled__c=true
            );
            FcosTradeCurrencyService.v2EntrySettingsOverride = settings;
            FcosCompanyFxRateService.settingsOverride = settings;
            STEM_Extra_Cost__c charge = [
                SELECT Id, STEM__c, Supplier__c, Product2Id__c, Unit_Price__c
                FROM STEM_Extra_Cost__c WHERE Payment_Term__c = '30 I' AND Unit_Cost__c = 20 LIMIT 1
            ];
            STEM_Extra_Cost__c patch = new STEM_Extra_Cost__c(
                Id=charge.Id, STEM__c=charge.STEM__c, Supplier__c=charge.Supplier__c, Product2Id__c=charge.Product2Id__c,
                Fixed__c=false, Unit_Cost__c=100, Unit_Price__c=charge.Unit_Price__c
            );
            Test.setMock(HttpCalloutMock.class, new ApprovedEurRate());
            Test.startTest();
            FcosStemChargeCurrencyStore.save(new List<STEM_Extra_Cost__c>{patch}, '[{"Buy":"EUR"}]', null);
            System.assertEquals(1, Limits.getCallouts());
            Test.stopTest();
            STEM_Extra_Cost__c saved = [SELECT Buy_Charge_Pricing__c, Unit_Cost__c, Unit_Price__c FROM STEM_Extra_Cost__c WHERE Id = :charge.Id];
            System.assertEquals(125, saved.Unit_Cost__c);
            System.assertEquals(charge.Unit_Price__c, saved.Unit_Price__c);
            System.assert(saved.Buy_Charge_Pricing__c.contains('12345678-abcd-4321-9876-123456789abc'));
        }
    }
}
