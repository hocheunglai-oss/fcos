@IsTest
private class FcosTradeSideValuationTest {
    private static final Date CONFIRMED_DAY = Date.newInstance(2026, 11, 30);

    @IsTest
    static void preservesUsdAndNativeEvidence() {
        FcosTradeSideValuation.Prices nativeTerms =
            new FcosTradeSideValuation.Prices(1.23456789, 0, null);
        FcosTradeSideValuation.Prices usd =
            FcosTradeSideValuation.project(nativeTerms, 'USD', CONFIRMED_DAY, null);
        System.assertEquals(1.23456789, usd.unitPrice);
        System.assertEquals(Decimal.valueOf('0'), usd.minimum);
        System.assertEquals(null, usd.lumpSum);
    }

    @IsTest
    static void projectsConfirmedEurAndHkdAtIndependentPricePrecisions() {
        FcosTradeSideValuation.Prices eurTerms =
            new FcosTradeSideValuation.Prices(1.23456789, 3.123456, null);
        FcosTradeSideValuation.Prices eur =
            FcosTradeSideValuation.project(eurTerms, 'EUR', CONFIRMED_DAY, approved('EUR/USD', 2));
        System.assertEquals(2.46913578, eur.unitPrice);
        System.assertEquals(6.246912, eur.minimum);
        System.assertEquals(null, eur.lumpSum);
        System.assertEquals(1.23456789, eurTerms.unitPrice, 'Native evidence remains exact.');

        FcosTradeSideValuation.Prices hkdTerms =
            new FcosTradeSideValuation.Prices(1.00000004, 16.000004, -8.000004);
        FcosTradeSideValuation.Prices hkd =
            FcosTradeSideValuation.project(hkdTerms, 'HKD', CONFIRMED_DAY, approved('USD/HKD', 8));
        System.assertEquals(0.12500001, hkd.unitPrice);
        System.assertEquals(2.000001, hkd.minimum);
        System.assertEquals(-1.000001, hkd.lumpSum);
    }

    @IsTest
    static void rejectsUncoveredOrUnusableRateEvidence() {
        FcosTradeSideValuation.Prices terms = new FcosTradeSideValuation.Prices(1, null, null);
        assertRejected(terms, 'EUR', null, 'must cover');
        assertRejected(terms, 'EUR', approved('USD/HKD', 7.8), 'must cover');
        assertRejected(terms, 'EUR', new FcosTradeValuation.ApprovedRate(
            'EUR/USD', 'expired', 1.1, CONFIRMED_DAY.addDays(-2), CONFIRMED_DAY.addDays(-1)), 'must cover');
        assertRejected(terms, 'EUR', approved('EUR/USD', 1.1234567), 'must be positive');
        assertRejected(terms, 'HKD', approved('USD/HKD', 0), 'must be positive');
    }

    @IsTest
    static void rejectsDestructiveRoundingAndOverflow() {
        assertRejected(new FcosTradeSideValuation.Prices(1.123456789, null, null), 'USD', null, 'native price');
        assertRejected(new FcosTradeSideValuation.Prices(1, 1.0000001, null), 'USD', null, 'native price');
        assertRejected(new FcosTradeSideValuation.Prices(-1, null, null), 'USD', null, 'non-negative');
        assertRejected(new FcosTradeSideValuation.Prices(9999999999.99999999, null, null), 'EUR',
            approved('EUR/USD', 2), 'converted price');
    }

    private static FcosTradeValuation.ApprovedRate approved(String pair, Decimal exchangeRate) {
        return new FcosTradeValuation.ApprovedRate(pair, 'rate-id', exchangeRate, CONFIRMED_DAY, CONFIRMED_DAY);
    }

    private static void assertRejected(FcosTradeSideValuation.Prices terms, String currencyCode,
        FcosTradeValuation.ApprovedRate approval, String expectedMessage) {
        try {
            FcosTradeSideValuation.project(terms, currencyCode, CONFIRMED_DAY, approval);
            System.assert(false, 'Expected an invalid trade-side valuation.');
        } catch (FcosTradeSideValuation.InvalidSideValuationException error) {
            System.assert(error.getMessage().contains(expectedMessage), error.getMessage());
        }
    }
}
