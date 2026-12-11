@IsTest
private class FcosTradeChargeInvoiceFxTest {
    private static final Date DAY = Date.newInstance(2026, 12, 3);
    private static FcosTradeValuation.ApprovedRate rate(String pair, Decimal value) {
        return new FcosTradeValuation.ApprovedRate(pair, pair + '-id', value, DAY, DAY);
    }
    @IsTest static void crossCurrencyAndEvidence() {
        FcosTradeValuation.ApprovedRate eur = rate('EUR/USD', 1.25);
        FcosTradeValuation.ApprovedRate hkd = rate('USD/HKD', 7.8);
        FcosTradeChargeInvoiceFx.Result value = FcosTradeChargeInvoiceFx.convert('EUR', 100, 'HKD', DAY, eur, hkd);
        System.assertEquals(975, value.settlementAmount);
        System.assertEquals(100, value.sourceAmount);
        System.assertEquals('EUR/USD-id', value.sourceRate.rateId);
        System.assertEquals('USD/HKD-id', value.settlementRate.rateId);
        System.assertEquals(FcosTradeValuation.INVOICE_BASIS, value.basis);
        System.assertEquals(80, FcosTradeChargeInvoiceFx.convert('HKD', 780, 'EUR', DAY, hkd, eur).settlementAmount);
        System.assertEquals(125, FcosTradeChargeInvoiceFx.convert('EUR', 100, 'USD', DAY, eur, null).settlementAmount);
        System.assertEquals(780, FcosTradeChargeInvoiceFx.convert('USD', 100, 'HKD', DAY, null, hkd).settlementAmount);
    }
    @IsTest static void missingRateAndSingleRounding() {
        FcosTradeChargeInvoiceFx.Result pending = FcosTradeChargeInvoiceFx.convert('EUR', 3, 'HKD', DAY, null, rate('USD/HKD', 7.8));
        System.assertEquals(true, pending.pending);
        System.assertEquals(null, pending.settlementAmount);
        System.assertEquals('USD/HKD-id', pending.settlementRate.rateId);
        System.assertEquals(0.02, FcosTradeChargeInvoiceFx.convert('EUR', 0.01, 'HKD', DAY, rate('EUR/USD', 1.25), rate('USD/HKD', 1.5)).settlementAmount);
        System.assertEquals(-0.02, FcosTradeChargeInvoiceFx.convert('EUR', -0.01, 'HKD', DAY, rate('EUR/USD', 1.25), rate('USD/HKD', 1.5)).settlementAmount);
        System.assertEquals(12.35, FcosTradeChargeInvoiceFx.convert('EUR', 12.345, 'EUR', DAY, null, null).settlementAmount);
    }
    @IsTest static void invalidRateFailsClosed() {
        try {
            FcosTradeChargeInvoiceFx.convert('EUR', 10, 'USD', DAY, rate('USD/HKD', 7.8), null);
            System.assert(false, 'Wrong pair must fail');
        } catch (FcosTradeValuation.InvalidValuationException expected) { }
        try {
            FcosTradeChargeInvoiceFx.convert('USD', 10, 'EUR', DAY,
                null, new FcosTradeValuation.ApprovedRate('EUR/USD', 'old', 1.2, DAY.addDays(-1), DAY.addDays(-1)));
            System.assert(false, 'Expired rate must fail');
        } catch (FcosTradeValuation.InvalidValuationException expected) { }
    }
    private static STEM_Extra_Cost__c charge(Boolean fixedCharge, Decimal quantity, Decimal unitPrice, Decimal minimum, Decimal lumpSum) {
        FcosTradeChargePricing.Review saved = FcosTradeChargePricing.projectAtApprovedRate(
            null, null, 'Buy', 'EUR', fixedCharge,
            new FcosTradeChargePricing.Terms(unitPrice, minimum, lumpSum), DAY, rate('EUR/USD', 1.25));
        return new STEM_Extra_Cost__c(Fixed__c=fixedCharge, Quantity__c=quantity,
            Buy_Charge_Pricing__c=JSON.serialize(saved));
    }
    @IsTest static void originalChargeTermsAndPending() {
        STEM_Extra_Cost__c minimum = charge(false, 2, 3, 10, null);
        minimum.Quantity_Delivered_Per_BDN__c = 2;
        FcosTradeChargeInvoiceFx.Result a = FcosTradeChargeInvoiceFx.fromCharge(minimum, 'Buy', DAY, 'USD', rate('EUR/USD', 1.25), null);
        System.assertEquals(10, a.sourceAmount);
        System.assertEquals(12.50, a.settlementAmount);
        STEM_Extra_Cost__c fixedRow = charge(true, null, null, null, 20);
        FcosTradeChargeInvoiceFx.Result b = FcosTradeChargeInvoiceFx.fromCharge(fixedRow, 'Buy', DAY, 'USD', rate('EUR/USD', 1.25), null);
        System.assertEquals(20, b.sourceAmount);
        System.assertEquals(25, b.settlementAmount);
        FcosTradeChargeInvoiceFx.Result pending = FcosTradeChargeInvoiceFx.fromCharge(fixedRow, 'Buy', DAY, 'USD', null, null);
        System.assertEquals(true, pending.pending);
        System.assertEquals(null, pending.settlementAmount);
        fixedRow.Nundination_Type__c = 'Sell';
        fixedRow.Buy_Charge_Pricing__c = null;
        System.assertEquals(0, FcosTradeChargeInvoiceFx.fromCharge(fixedRow, 'Buy', DAY, 'USD', null, null).settlementAmount);
    }
}
