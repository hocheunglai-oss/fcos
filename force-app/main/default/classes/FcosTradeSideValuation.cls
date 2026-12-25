/** Projects reviewed, fixed-price trade-side terms into USD at their storage precision. */
public with sharing class FcosTradeSideValuation {
    private static final Decimal MAX_UNIT_PRICE = 9999999999.99999999;
    private static final Decimal MAX_CHARGE = 999999999999.999999;

    public class InvalidSideValuationException extends Exception {}

    public class Prices {
        public Decimal unitPrice { get; private set; }
        public Decimal minimum { get; private set; }
        public Decimal lumpSum { get; private set; }

        public Prices(Decimal unitPrice, Decimal minimum, Decimal lumpSum) {
            this.unitPrice = unitPrice;
            this.minimum = minimum;
            this.lumpSum = lumpSum;
        }
    }

    /**
     * The caller checks commercial eligibility and scope, and binds the returned prices with
     * the existing trade-side fingerprint under the parent lock.
     */
    public static Prices project(
        Prices nativePrices, String currencyCode, Date confirmationDate, FcosTradeValuation.ApprovedRate approval
    ) {
        if (confirmationDate == null) {
            throw new InvalidSideValuationException('The Hong Kong confirmation date is required.');
        }
        requireNativePrices(nativePrices);
        String pair = FcosTradeValuation.pairForCurrency(currencyCode);
        if (pair == null) return nativePrices;
        requireConfirmedCoverage(approval, pair, confirmationDate);
        requireExactRate(approval.rate);
        return new Prices(
            convert(nativePrices.unitPrice, currencyCode, approval.rate, 8, MAX_UNIT_PRICE),
            convert(nativePrices.minimum, currencyCode, approval.rate, 6, MAX_CHARGE),
            convert(nativePrices.lumpSum, currencyCode, approval.rate, 6, MAX_CHARGE)
        );
    }

    private static void requireNativePrices(Prices nativePrices) {
        if (nativePrices == null) {
            throw new InvalidSideValuationException('Trade-side prices are required.');
        }
        if (nativePrices.unitPrice == null && nativePrices.minimum == null && nativePrices.lumpSum == null) {
            throw new InvalidSideValuationException('At least one native trading price is required.');
        }
        if (nativePrices.unitPrice != null && nativePrices.unitPrice < 0) {
            throw new InvalidSideValuationException('Enter a non-negative unit price.');
        }
        requireNativePrecision(nativePrices.unitPrice, 8, MAX_UNIT_PRICE);
        requireNativePrecision(nativePrices.minimum, 6, MAX_CHARGE);
        requireNativePrecision(nativePrices.lumpSum, 6, MAX_CHARGE);
    }

    private static void requireNativePrecision(Decimal input, Integer scale, Decimal maximum) {
        if (input != null && (input.abs() > maximum || input.setScale(scale, RoundingMode.DOWN) != input)) {
            throw new InvalidSideValuationException('A native price exceeds its supported precision.');
        }
    }

    private static void requireConfirmedCoverage(FcosTradeValuation.ApprovedRate approval, String pair, Date day) {
        if (approval == null || !pair.equals(approval.pair) || String.isBlank(approval.rateId)
            || approval.effectiveFrom == null || approval.effectiveTo == null
            || day < approval.effectiveFrom || day > approval.effectiveTo) {
            throw new InvalidSideValuationException('An approved rate must cover the pair and Hong Kong confirmation date.');
        }
    }

    private static void requireExactRate(Decimal exchangeRate) {
        if (exchangeRate == null || exchangeRate <= 0 || exchangeRate > 100
            || exchangeRate.setScale(6, RoundingMode.DOWN) != exchangeRate) {
            throw new InvalidSideValuationException('The approved exchange rate must be positive with at most six decimal places.');
        }
    }

    private static Decimal convert(Decimal input, String currencyCode, Decimal exchangeRate, Integer scale, Decimal maximum) {
        if (input == null) return null;
        Decimal usd = 'EUR'.equals(currencyCode)
            ? (input * exchangeRate).setScale(scale, RoundingMode.HALF_UP)
            : input.divide(exchangeRate, scale, RoundingMode.HALF_UP);
        if (usd.abs() > maximum) {
            throw new InvalidSideValuationException('A converted price exceeds its supported precision.');
        }
        return usd;
    }
}
