@IsTest
private class FcosTradeValuationTest {
    private static final Date INVOICE_DATE = Date.newInstance(2026, 11, 30);
    private static final Date PAYMENT_DATE = Date.newInstance(2026, 12, 1);

    @IsTest
    static void valuesInvoiceAndCashOnTheirOwnHongKongDates() {
        Datetime beforeMidnight = Datetime.newInstanceGmt(2026, 11, 30, 15, 59, 59);
        Datetime midnight = Datetime.newInstanceGmt(2026, 11, 30, 16, 0, 0);
        System.assertEquals(INVOICE_DATE, FcosTradeValuation.hongKongDate(beforeMidnight));
        System.assertEquals(PAYMENT_DATE, FcosTradeValuation.hongKongDate(midnight));

        FcosTradeValuation.ApprovedRate invoiceRate = rate('EUR/USD', 'invoice-range', 1.125, INVOICE_DATE);
        FcosTradeValuation.ApprovedRate paymentRate = rate('EUR/USD', 'payment-range', 1.250, PAYMENT_DATE);
        FcosTradeValuation.Result invoice = FcosTradeValuation.invoice('EUR', 100, INVOICE_DATE, invoiceRate);
        FcosTradeValuation.Result payment = FcosTradeValuation.cash('EUR', 100, PAYMENT_DATE, paymentRate);

        System.assertEquals(FcosTradeValuation.INVOICE_BASIS, invoice.basis);
        System.assertEquals(INVOICE_DATE, invoice.businessDate);
        System.assertEquals('invoice-range', invoice.approvedRate.rateId);
        System.assertEquals(112.50, invoice.accountingUsd);
        System.assertEquals(FcosTradeValuation.CASH_BASIS, payment.basis);
        System.assertEquals(PAYMENT_DATE, payment.businessDate);
        System.assertEquals('payment-range', payment.approvedRate.rateId);
        System.assertEquals(125.00, payment.accountingUsd);
        System.assertEquals(false, invoice.pending);
        System.assertEquals(false, payment.pending);
    }

    @IsTest
    static void honorsQuoteDirectionAndRoundsHalfUp() {
        FcosTradeValuation.ApprovedRate eur = rate('EUR/USD', 'eur-range', 1.005, INVOICE_DATE);
        FcosTradeValuation.ApprovedRate hkd = rate('USD/HKD', 'hkd-range', 8.000000, INVOICE_DATE);
        System.assertEquals(1.01, FcosTradeValuation.invoice('EUR', 1, INVOICE_DATE, eur).accountingUsd);
        System.assertEquals(-1.01, FcosTradeValuation.invoice('EUR', -1, INVOICE_DATE, eur).accountingUsd);
        System.assertEquals(1.01, FcosTradeValuation.invoice('HKD', 8.04, INVOICE_DATE, hkd).accountingUsd);
        System.assertEquals(-1.01, FcosTradeValuation.invoice('HKD', -8.04, INVOICE_DATE, hkd).accountingUsd);
        FcosTradeValuation.Result usd = FcosTradeValuation.invoice('USD', 12.345, INVOICE_DATE, null);
        System.assertEquals(12.35, usd.nativeAmount);
        System.assertEquals(12.35, usd.accountingUsd);
        System.assertEquals(null, usd.approvedRate);
    }

    @IsTest
    static void capturesPendingForeignCashButNeverPendingFinalInvoice() {
        for (String currencyCode : new List<String>{'EUR', 'HKD'}) {
            FcosTradeValuation.Result pending = FcosTradeValuation.cash(currencyCode, 79.995, PAYMENT_DATE, null);
            System.assertEquals(currencyCode, pending.currencyCode);
            System.assertEquals(80.00, pending.nativeAmount);
            System.assertEquals(null, pending.accountingUsd);
            System.assertEquals(null, pending.approvedRate);
            System.assertEquals(true, pending.pending);
            assertInvalidInvoice(currencyCode, 80.00, INVOICE_DATE, null);
        }
        FcosTradeValuation.Result usdCash = FcosTradeValuation.cash('USD', 12, PAYMENT_DATE, null);
        System.assertEquals(12.00, usdCash.accountingUsd);
        System.assertEquals(false, usdCash.pending);
    }

    @IsTest
    static void rejectsInconsistentEvidenceAndInvalidAmounts() {
        assertInvalidInvoice('GBP', 1, INVOICE_DATE, null);
        assertInvalidInvoice('USD', null, INVOICE_DATE, null);
        assertInvalidInvoice('USD', 1, null, null);
        assertInvalidInvoice('USD', 999999999999.995, INVOICE_DATE, null);
        assertInvalidInvoice('EUR', 1, INVOICE_DATE, rate('USD/EUR', 'reversed', 0.9, INVOICE_DATE));
        assertInvalidInvoice('EUR', 1, INVOICE_DATE, rate('EUR/USD', ' ', 1, INVOICE_DATE));
        assertInvalidInvoice('EUR', 1, INVOICE_DATE, rate('EUR/USD', 'future', 1, PAYMENT_DATE));
        assertInvalidInvoice('EUR', 1, PAYMENT_DATE, rate('EUR/USD', 'expired', 1, INVOICE_DATE));
        for (Decimal invalid : new List<Decimal>{null, 0, -1, 100.000001, 1.1234567}) {
            assertInvalidInvoice('EUR', 1, INVOICE_DATE, rate('EUR/USD', 'invalid-rate', invalid, INVOICE_DATE));
        }
        try {
            FcosTradeValuation.cash('HKD', 8, PAYMENT_DATE, rate('USD/HKD', 'expired', 8, INVOICE_DATE));
            System.assert(false, 'Invalid supplied evidence must fail instead of entering pending valuation.');
        } catch (FcosTradeValuation.InvalidValuationException expected) {
            System.assert(expected.getMessage().contains('business date'));
        }
    }

    @IsTest
    static void acceptsBothEndsOfAnApprovedRange() {
        FcosTradeValuation.ApprovedRate twoDays = new FcosTradeValuation.ApprovedRate(
            'USD/HKD', 'both-days', 7.812345, INVOICE_DATE, PAYMENT_DATE
        );
        System.assertEquals(12.80, FcosTradeValuation.invoice('HKD', 100, INVOICE_DATE, twoDays).accountingUsd);
        System.assertEquals(12.80, FcosTradeValuation.cash('HKD', 100, PAYMENT_DATE, twoDays).accountingUsd);
    }

    private static FcosTradeValuation.ApprovedRate rate(String pair, String id, Decimal rate, Date day) {
        return new FcosTradeValuation.ApprovedRate(pair, id, rate, day, day);
    }

    private static void assertInvalidInvoice(
        String currencyCode, Decimal amount, Date businessDate, FcosTradeValuation.ApprovedRate approval
    ) {
        try {
            FcosTradeValuation.invoice(currencyCode, amount, businessDate, approval);
            System.assert(false, 'Expected invalid invoice valuation for ' + currencyCode);
        } catch (FcosTradeValuation.InvalidValuationException expected) {
            System.assert(String.isNotBlank(expected.getMessage()));
        }
    }
}
