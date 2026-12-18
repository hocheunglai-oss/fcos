@IsTest
private class FcosTradeDocumentLineValuationV2Test {
    private static final Date ACTUAL_DATE = Date.newInstance(2026, 11, 30);
    private static final String RATE_ID = '12345678-abcd-4321-9876-123456789abc';

    private static FcosTradeDocumentService.Line source(String suffix, Decimal nativeAmount) {
        FcosTradeDocumentService.Line line = new FcosTradeDocumentService.Line();
        line.id = Id.valueOf(STEM_Line_Item__c.SObjectType.getDescribe().getKeyPrefix() + suffix);
        line.name = 'Reviewed fuel line';
        line.nativeAmount = nativeAmount;
        line.nativeUnitPrice = nativeAmount;
        line.quantity = 1;
        line.unit = 'MT';
        line.pricingMode = 'Unit';
        return line;
    }

    private static FcosTradeDocumentValuationV2.Review review(
        String direction, String currencyCode, Decimal total, List<FcosTradeDocumentService.Line> lines
    ) {
        FcosTradeDocumentValuationV2.Review result = new FcosTradeDocumentValuationV2.Review();
        result.direction = direction;
        result.nativeCurrency = currencyCode;
        result.invoiceDate = ACTUAL_DATE;
        result.nativeTotal = total;
        result.lines = lines;
        String pair = FcosTradeValuation.pairForCurrency(currencyCode);
        if (pair != null) {
            result.approvedRate = new FcosTradeValuation.ApprovedRate(pair, RATE_ID,
                'EUR'.equals(currencyCode) ? 1.25 : 7.8, ACTUAL_DATE.addDays(-2), ACTUAL_DATE);
        }
        result.lockedUsdTotal = FcosTradeValuation.invoice(currencyCode, total, ACTUAL_DATE, result.approvedRate).accountingUsd;
        return result;
    }

    @IsTest static void canonicalEurLinesReconcileToSealedInvoiceCents() {
        List<FcosTradeDocumentService.Line> lines = new List<FcosTradeDocumentService.Line>{
            source('000000000001', 0.335), source('000000000002', 0.335), source('000000000003', 0.33)};
        FcosTradeDocumentValuationV2.Review prepared = review('Sell', 'EUR', 1, lines);
        List<Trade_Document_Line__c> stored = FcosTradeDocumentLineService.projectV2Lines(prepared);
        System.assertEquals(3, stored.size());
        System.assertEquals(0.43, stored[0].Accounting_USD__c);
        System.assertEquals(0.41, stored[1].Accounting_USD__c);
        System.assertEquals(0.41, stored[2].Accounting_USD__c);
        System.assertEquals(prepared.lockedUsdTotal,
            stored[0].Accounting_USD__c + stored[1].Accounting_USD__c + stored[2].Accounting_USD__c);
        for (Integer index = 0; index < stored.size(); index++) {
            Trade_Document_Line__c line = stored[index];
            System.assertEquals(String.valueOf(lines[index].id), line.Source_Record_Id__c);
            System.assertEquals(lines[index].nativeAmount, line.Native_Amount__c);
            System.assertEquals('USD', line.Currency__c);
            System.assertEquals('EUR', line.FX_Native_Currency__c);
            System.assertEquals('invoice-date-v2', line.FX_Valuation_Basis__c);
            System.assertEquals(ACTUAL_DATE, line.FX_Valuation_Date__c);
            System.assertEquals(RATE_ID, line.FX_Revision__c);
            System.assertEquals(1.25, line.FX_Rate__c);
        }
        System.assertEquals(0, Limits.getCallouts());
    }

    @IsTest static void hkdAndSignedLineUseTheSameApprovedHeaderRate() {
        List<Trade_Document_Line__c> stored = FcosTradeDocumentLineService.projectV2Lines(review('Buy', 'HKD', 156,
            new List<FcosTradeDocumentService.Line>{source('000000000001', 234), source('000000000002', -78)}));
        System.assertEquals(30, stored[0].Accounting_USD__c);
        System.assertEquals(-10, stored[1].Accounting_USD__c);
        System.assertEquals(-78, stored[1].Native_Amount__c);
        System.assertEquals(7.8, stored[0].FX_Rate__c);
    }

    @IsTest static void rejectsDuplicateNonCanonicalAndUnreconciledEvidence() {
        FcosTradeDocumentService.Line first = source('000000000001', 1);
        FcosTradeDocumentService.Line second = source('000000000002', 2);
        assertRejected(review('Sell', 'USD', 3, new List<FcosTradeDocumentService.Line>{second, first}));
        assertRejected(review('Sell', 'USD', 2, new List<FcosTradeDocumentService.Line>{first, first}));
        assertRejected(review('Sell', 'USD', 4, new List<FcosTradeDocumentService.Line>{first, second}));
        FcosTradeDocumentValuationV2.Review changed = review('Sell', 'USD', 3, new List<FcosTradeDocumentService.Line>{first, second});
        changed.lockedUsdTotal = 4;
        assertRejected(changed);
    }

    @IsTest static void unstagedLinesAndHeadersCannotBePersisted() {
        Trade_Document_Line__c unreviewed = new Trade_Document_Line__c(FX_Valuation_Basis__c='invoice-date-v2');
        FcosTradeDocumentLineService.guard(new List<Trade_Document_Line__c>{unreviewed}, true);
        System.assert(unreviewed.hasErrors());
        try {
            FcosTradeDocumentLineService.persistStagedV2Lines(new Invoice__c());
            System.assert(false, 'Only the exact staged and admitted header can persist reviewed v2 lines.');
        } catch (FcosTradeDocumentLineService.LineValuationException expected) {
            System.assert(expected.getMessage().contains('exact staged'));
        }
    }

    private static void assertRejected(FcosTradeDocumentValuationV2.Review prepared) {
        try {
            FcosTradeDocumentLineService.projectV2Lines(prepared);
            System.assert(false, 'Invalid source sequence or header totals must fail closed.');
        } catch (FcosTradeDocumentLineService.LineValuationException expected) {
            System.assertNotEquals(null, expected.getMessage());
        }
    }

    @IsTest static void persistedConvertedAmountReplaysTheInvoiceDateRates() {
        Date day = Date.newInstance(2026, 12, 4);
        FcosTradeValuation.ApprovedRate hkd = new FcosTradeValuation.ApprovedRate('USD/HKD', 'hkd-1', 7.8, day, day);
        FcosTradeValuation.ApprovedRate eur = new FcosTradeValuation.ApprovedRate('EUR/USD', 'eur-1', 1.25, day, day);
        FcosTradeChargeInvoiceFx.Result conversion = FcosTradeChargeInvoiceFx.convert('HKD', 780, 'EUR', day, hkd, eur);
        Trade_Document_Line__c line = new Trade_Document_Line__c(
            Currency__c='USD', FX_Native_Currency__c='EUR', FX_Valuation_Date__c=day, Pricing_Mode__c='ConvertedCharge',
            Native_Amount__c=80, Charge_Conversion__c=JSON.serialize(conversion));
        System.assertEquals(80, FcosTradeDocumentLineService.nativeAmount(line));
        line.Native_Amount__c = 81;
        try {
            FcosTradeDocumentLineService.nativeAmount(line);
            System.assert(false, 'Changing the settlement total must invalidate the saved evidence.');
        } catch (FcosTradeDocumentLineService.LineValuationException expected) {
            System.assert(expected.getMessage().contains('does not match'));
        }
    }
}
