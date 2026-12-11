/** Trade valuation rules for guarded v2 workflows. The caller resolves approved rates server-side. */
public with sharing class FcosTradeValuation {
    public static final String INVOICE_BASIS = 'invoice-date-v2';
    public static final String CASH_BASIS = 'cash-date-v2';

    // Number(18, 6) evidence on Trade_Document_Line__c allows twelve whole digits.
    private static final Decimal MAX_AMOUNT = 999999999999.99;

    public class InvalidValuationException extends Exception {}

    public class ApprovedRate {
        public String pair { get; private set; }
        public String rateId { get; private set; }
        public Decimal rate { get; private set; }
        public Date effectiveFrom { get; private set; }
        public Date effectiveTo { get; private set; }

        public ApprovedRate(String pair, String rateId, Decimal rate, Date effectiveFrom, Date effectiveTo) {
            this.pair = pair;
            this.rateId = rateId;
            this.rate = rate;
            this.effectiveFrom = effectiveFrom;
            this.effectiveTo = effectiveTo;
        }
    }

    public class Result {
        public String currencyCode { get; private set; }
        public Decimal nativeAmount { get; private set; }
        public Decimal accountingUsd { get; private set; }
        public Date businessDate { get; private set; }
        public String basis { get; private set; }
        public ApprovedRate approvedRate { get; private set; }
        public Boolean pending { get; private set; }

        public Result(
            String currencyCode,
            Decimal nativeAmount,
            Decimal accountingUsd,
            Date businessDate,
            String basis,
            ApprovedRate approvedRate
        ) {
            this.currencyCode = currencyCode;
            this.nativeAmount = nativeAmount;
            this.accountingUsd = accountingUsd;
            this.businessDate = businessDate;
            this.basis = basis;
            this.approvedRate = approvedRate;
            this.pending = accountingUsd == null;
        }
    }

    public static Date hongKongDate(Datetime instant) {
        if (instant == null) {
            throw new InvalidValuationException('A timestamp is required.');
        }
        TimeZone hongKong = TimeZone.getTimeZone('Asia/Hong_Kong');
        Integer offsetSeconds = hongKong.getOffset(instant) / 1000;
        return instant.addSeconds(offsetSeconds).dateGmt();
    }

    public static Result invoice(String currencyCode, Decimal nativeAmount, Date invoiceDate, ApprovedRate approvedRate) {
        return value(currencyCode, nativeAmount, invoiceDate, INVOICE_BASIS, approvedRate);
    }

    public static Result cash(String currencyCode, Decimal nativeAmount, Date paymentDate, ApprovedRate approvedRate) {
        return value(currencyCode, nativeAmount, paymentDate, CASH_BASIS, approvedRate);
    }

    private static Result value(
        String currencyCode, Decimal nativeAmount, Date businessDate, String basis, ApprovedRate approvedRate
    ) {
        if (businessDate == null || nativeAmount == null) {
            throw new InvalidValuationException('A native amount and Hong Kong business date are required.');
        }
        Decimal amount = cents(nativeAmount);
        if ('USD'.equals(currencyCode)) {
            return new Result(currencyCode, amount, amount, businessDate, basis, null);
        }

        String pair = pairForCurrency(currencyCode);
        if (approvedRate == null) {
            if (basis == CASH_BASIS) {
                return new Result(currencyCode, amount, null, businessDate, basis, null);
            }
            throw new InvalidValuationException('An approved exchange rate is required for the invoice date.');
        }

        requireRateCoverage(approvedRate, pair, businessDate);
        requireRatePrecision(approvedRate.rate);
        // EUR/USD quotes USD per EUR. USD/HKD quotes HKD per USD.
        Decimal usd = 'EUR'.equals(currencyCode)
            ? cents(amount * approvedRate.rate)
            : cents(amount.divide(approvedRate.rate, 2, RoundingMode.HALF_UP));
        return new Result(currencyCode, amount, usd, businessDate, basis, approvedRate);
    }

    public static String pairForCurrency(String currencyCode) {
        if ('USD'.equals(currencyCode)) {
            return null;
        }
        if ('EUR'.equals(currencyCode)) {
            return 'EUR/USD';
        }
        if ('HKD'.equals(currencyCode)) {
            return 'USD/HKD';
        }
        throw new InvalidValuationException('Trade currency must be USD, HKD, or EUR.');
    }

    private static Decimal cents(Decimal value) {
        Decimal amount = value.setScale(2, RoundingMode.HALF_UP);
        if (amount.abs() > MAX_AMOUNT) {
            throw new InvalidValuationException('Valuation exceeds the supported amount.');
        }
        return amount;
    }

    private static void requireRateCoverage(ApprovedRate approval, String pair, Date businessDate) {
        if (!pair.equals(approval.pair) || String.isBlank(approval.rateId)
            || approval.effectiveFrom == null || approval.effectiveTo == null
            || businessDate < approval.effectiveFrom || businessDate > approval.effectiveTo) {
            throw new InvalidValuationException('The approved exchange rate does not cover the pair and business date.');
        }
    }

    private static void requireRatePrecision(Decimal rate) {
        if (rate == null || rate <= 0 || rate > 100 || rate.setScale(6, RoundingMode.DOWN) != rate) {
            throw new InvalidValuationException('The approved exchange rate must be positive with at most six decimal places.');
        }
    }
}
