@IsTest
private class FcosTradeCashAllocationPreviewV2Test {
    private static Id fakeId(Schema.SObjectType t) { return Id.valueOf(t.getDescribe().getKeyPrefix() + '000000000001'); }
    @IsTest static void unsupportedScopeIsRejectedWithoutCallout() {
        Test.startTest();
        Boolean rejected = false;
        try { FcosTradeCashAllocationPreviewV2.preview(null, null, null, 1); }
        catch (Exception expected) { rejected = true; }
        System.assert(rejected, 'A missing scoped STEM must not produce an eligibility preview.');
        System.assertEquals(0, Limits.getCallouts());
        Test.stopTest();
    }
    @IsTest static void emptyHistoryCheckIsScopedToExactIds() {
        Id eventId = fakeId(Trade_Cash_Event__c.SObjectType);
        Test.startTest();
        System.assertEquals(0, new FcosTradeCashAllocationPreviewV2.ScopedHistory().verifiedRows(eventId, fakeId(Invoice__c.SObjectType), false).size());
        System.assertEquals(0, new FcosTradeCashAllocationPreviewV2.ScopedHistory().verifiedRows(eventId, fakeId(Supplier_Invoice__c.SObjectType), true).size());
        System.assertEquals(0, Limits.getCallouts());
        Test.stopTest();
    }
    @IsTest static void exactApplicationEvidenceReducesNativeAndUsdSeparately() {
        Id eventId = fakeId(Trade_Cash_Event__c.SObjectType), invoiceId = fakeId(Invoice__c.SObjectType);
        Trade_Cash_Event__c cash = new Trade_Cash_Event__c(Id=eventId,
            Direction__c='Sell', FX_Native_Currency__c='EUR', Cash_Native_Amount__c=100);
        Trade_Cash_Allocation__c application = new Trade_Cash_Allocation__c(Id=fakeId(Trade_Cash_Allocation__c.SObjectType),
            Cash_Event__c=eventId, Buyer_Invoice__c=invoiceId, Kind__c='Applied', Event_Sequence__c=1,
            FX_Valuation_Basis__c=FcosTradeValuation.CASH_BASIS, FX_Native_Currency__c='EUR',
            Allocated_Native_Amount__c=40, Bank_Native_Allocation__c=40, Invoice_Carrying_USD__c=44,
            Operation_Id__c='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', Request_Fingerprint__c='a'.repeat(64));
        FcosTradeCashAllocationV2.Remaining pending = FcosTradeCashAllocationPreviewV2.projectPosition(cash, invoiceId, 80, 88,
            null, new List<Trade_Cash_Allocation__c>{application}).balances;
        System.assertEquals(60, pending.cashNative); System.assertEquals(null, pending.cashUsd);
        System.assertEquals(40, pending.invoiceNative); System.assertEquals(44, pending.invoiceCarryingUsd);
        FcosTradeCashAllocationV2.Remaining valued = FcosTradeCashAllocationPreviewV2.projectPosition(cash, invoiceId, 80, 88,
            125, new List<Trade_Cash_Allocation__c>{application}).balances;
        System.assertEquals(75, valued.cashUsd); System.assertEquals(44, valued.invoiceCarryingUsd);
    }
    @IsTest static void invoiceCanReceiveMultipleSameCurrencyCashEvents() {
        Id eventId = fakeId(Trade_Cash_Event__c.SObjectType), invoiceId = fakeId(Invoice__c.SObjectType);
        Trade_Cash_Event__c cash = new Trade_Cash_Event__c(Id=eventId, STEM__c=fakeId(STEM__c.SObjectType),
            Party__c=fakeId(Account.SObjectType), Trade_FX_Side__c=fakeId(Trade_Currency_Side__c.SObjectType),
            Direction__c='Sell', FX_Native_Currency__c='EUR', Cash_Native_Amount__c=100);
        Trade_Cash_Event__c another = cash.clone(false,false,false,false);
        another.Id=Id.valueOf(Trade_Cash_Event__c.SObjectType.getDescribe().getKeyPrefix()+'000000000002');
        another.Kind__c='Payment'; another.FX_Valuation_Basis__c=FcosTradeValuation.CASH_BASIS;
        Trade_Cash_Allocation__c prior = new Trade_Cash_Allocation__c(Id=fakeId(Trade_Cash_Allocation__c.SObjectType),
            Cash_Event__c=another.Id, Cash_Event__r=another, Buyer_Invoice__c=invoiceId, Kind__c='Applied', Event_Sequence__c=1,
            FX_Valuation_Basis__c=FcosTradeValuation.CASH_BASIS, FX_Native_Currency__c='EUR',
            Allocated_Native_Amount__c=40, Bank_Native_Allocation__c=40, Invoice_Carrying_USD__c=44,
            Operation_Id__c='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', Request_Fingerprint__c='a'.repeat(64));
        FcosTradeCashAllocationV2.Remaining balance = FcosTradeCashAllocationPreviewV2.projectPosition(
            cash, invoiceId, 80, 88, 125, new List<Trade_Cash_Allocation__c>{prior}).balances;
        System.assertEquals(100, balance.cashNative, 'Other receipts must not consume this bank event.');
        System.assertEquals(125, balance.cashUsd);
        System.assertEquals(40, balance.invoiceNative);
        System.assertEquals(44, balance.invoiceCarryingUsd);
        another.FX_Native_Currency__c='HKD';
        try {
            FcosTradeCashAllocationPreviewV2.projectPosition(cash, invoiceId, 80, 88, 125, new List<Trade_Cash_Allocation__c>{prior});
            System.assert(false,'Reject a mismatched earlier cash event.');
        } catch (FcosTradeCashAllocationPreviewV2.PreviewException expected) {
            System.assert(expected.getMessage().contains('trading side'));
        }
    }
}
