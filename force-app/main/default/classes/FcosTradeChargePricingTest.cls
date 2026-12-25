@IsTest
private class FcosTradeChargePricingTest {
    private static final Id PARENT_ID = '001000000000001AAA';
    private static final Date DAY = Date.newInstance(2026, 12, 4);

    @IsTest static void keepsIndependentBuyAndSellTerms() {
        FcosTradeValuation.ApprovedRate eur = new FcosTradeValuation.ApprovedRate('EUR/USD', 'eur1', 1.25, DAY, DAY);
        FcosTradeValuation.ApprovedRate hkd = new FcosTradeValuation.ApprovedRate('USD/HKD', 'hkd1', 7.8, DAY, DAY);
        FcosTradeChargePricing.Review buy = FcosTradeChargePricing.projectAtApprovedRate(
            PARENT_ID, null, 'Buy', 'HKD', true, new FcosTradeChargePricing.Terms(null, null, 780), DAY, hkd
        );
        FcosTradeChargePricing.Review sell = FcosTradeChargePricing.projectAtApprovedRate(
            PARENT_ID, null, 'Sell', 'EUR', false, new FcosTradeChargePricing.Terms(100, 120, null), DAY, eur
        );
        System.assertEquals(100, buy.usd.lumpSum);
        System.assertEquals(780, buy.original.lumpSum);
        System.assertEquals(125, sell.usd.unitPrice);
        System.assertEquals(150, sell.usd.minimum);
        System.assertNotEquals(buy.fingerprint, sell.fingerprint);
    }

    @IsTest static void bindsEvidenceToExactRateAndSide() {
        FcosTradeChargePricing.Terms terms = new FcosTradeChargePricing.Terms(100, null, null);
        FcosTradeValuation.ApprovedRate initial = new FcosTradeValuation.ApprovedRate('EUR/USD', 'eur1', 1.25, DAY, DAY);
        FcosTradeValuation.ApprovedRate revision = new FcosTradeValuation.ApprovedRate('EUR/USD', 'eur2', 1.25, DAY, DAY);
        FcosTradeChargePricing.Review first = FcosTradeChargePricing.projectAtApprovedRate(PARENT_ID, null, 'Buy', 'EUR', false, terms, DAY, initial);
        FcosTradeChargePricing.Review revised = FcosTradeChargePricing.projectAtApprovedRate(PARENT_ID, null, 'Buy', 'EUR', false, terms, DAY, revision);
        FcosTradeChargePricing.Review opposite = FcosTradeChargePricing.projectAtApprovedRate(PARENT_ID, null, 'Sell', 'EUR', false, terms, DAY, initial);
        System.assertEquals(first.usd.unitPrice, revised.usd.unitPrice);
        System.assertNotEquals(first.fingerprint, revised.fingerprint);
        System.assertNotEquals(first.fingerprint, opposite.fingerprint);
    }

    @IsTest static void usdNeedsNoRateAndForeignNeedsCoverage() {
        FcosTradeChargePricing.Terms terms = new FcosTradeChargePricing.Terms(100, null, null);
        System.assertEquals(100,
            FcosTradeChargePricing.projectAtApprovedRate(PARENT_ID, null, 'Buy', 'USD', false, terms, DAY, null).usd.unitPrice);
        try {
            FcosTradeChargePricing.projectAtApprovedRate(PARENT_ID, null, 'Buy', 'HKD', false, terms, DAY, null);
            System.assert(false, 'Missing coverage must fail.');
        } catch (FcosTradeSideValuation.InvalidSideValuationException expected) {
            System.assert(expected.getMessage().contains('approved rate'));
        }
    }

    @IsTest static void requiresEligiblePortAndActivePricingTerms() {
        FcosTradeChargePricing.Terms fixedTerms = new FcosTradeChargePricing.Terms(null, null, 780);
        FcosTradeChargePricing.validate(PARENT_ID, 'Buy', 'HKD', true, fixedTerms, 'Hong Kong', null);
        FcosTradeChargePricing.validate(PARENT_ID, 'Sell', 'EUR', false,
            new FcosTradeChargePricing.Terms(100, null, null), 'Singapore', null);
        try {
            FcosTradeChargePricing.validate(PARENT_ID, 'Buy', 'HKD', true, fixedTerms, 'Singapore', null);
            System.assert(false, 'The HKD port restriction must be enforced.');
        } catch (FcosTradeChargePricing.PriceException expected) {
            System.assert(expected.getMessage().contains('Hong Kong'));
        }
        try {
            FcosTradeChargePricing.validate(PARENT_ID, 'Sell', 'EUR', false, fixedTerms, 'Singapore', null);
            System.assert(false, 'Variable charges must not use a fixed lump sum.');
        } catch (FcosTradeChargePricing.PriceException expected) {
            System.assert(expected.getMessage().contains('unit price'));
        }
        try {
            FcosTradeChargePricing.validate(null, 'Unknown', 'EUR', false, fixedTerms, 'Singapore', null);
            System.assert(false, 'Invalid charge scope must be rejected.');
        } catch (FcosTradeChargePricing.PriceException expected) {
            System.assert(expected.getMessage().contains('parent'));
        }
    }
}
