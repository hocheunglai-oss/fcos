/** Projects one charge direction without changing its parent trade's settlement currency. */
public with sharing class FcosTradeChargePricing {
    public class PriceException extends Exception {}

    public class Terms {
        public Decimal unitPrice;
        public Decimal minimum;
        public Decimal lumpSum;

        public Terms(Decimal unitPrice, Decimal minimum, Decimal lumpSum) {
            this.unitPrice = unitPrice;
            this.minimum = minimum;
            this.lumpSum = lumpSum;
        }
    }

    public class Review {
        public String currencyCode;
        public Date pricingDate;
        public FcosTradeValuation.ApprovedRate approval;
        public Terms original;
        public Terms usd;
        public String fingerprint;
    }

    public static Review review(
        Id parentId, Id chargeId, String direction, String currencyCode, Boolean fixedCharge,
        Terms original, String portName, String portCountry
    ) {
        if (!FcosTradeCurrencyService.v2EntryAllowed()) {
            throw new PriceException('Charge currency entry requires Trading FX Entry access.');
        }
        Date pricingDate = FcosTradeValuation.hongKongDate(System.now());
        validate(parentId, direction, currencyCode, fixedCharge, original, portName, portCountry);
        FcosTradeValuation.ApprovedRate approval = FcosCompanyFxRateService.forValuationDate(currencyCode, pricingDate);
        return projectAtApprovedRate(parentId, chargeId, direction, currencyCode, fixedCharge, original, pricingDate, approval);
    }

    public static void validate(
        Id parentId, String direction, String currencyCode, Boolean fixedCharge,
        Terms original, String portName, String portCountry
    ) {
        if (parentId == null || (direction != 'Buy' && direction != 'Sell') || fixedCharge == null
            || original == null) {
            throw new PriceException('A charge parent, side and pricing terms are required.');
        }
        if (currencyCode == 'HKD' && !FcosTradeCurrencyService.hongKong(portName, portCountry)) {
            throw new PriceException('HKD is available only for Hong Kong deliveries.');
        }
        if (fixedCharge
            ? original.lumpSum == null || original.unitPrice != null || original.minimum != null
            : original.unitPrice == null || original.lumpSum != null) {
            throw new PriceException('Enter either a fixed lump sum or a unit price with an optional minimum.');
        }
    }

    public static Review projectAtApprovedRate(
        Id parentId, Id chargeId, String direction, String currencyCode, Boolean fixedCharge,
        Terms original, Date pricingDate, FcosTradeValuation.ApprovedRate approval
    ) {
        FcosTradeSideValuation.Prices usd = FcosTradeSideValuation.project(
            new FcosTradeSideValuation.Prices(original.unitPrice, original.minimum, original.lumpSum),
            currencyCode, pricingDate, approval
        );
        Review result = new Review();
        result.currencyCode = currencyCode;
        result.pricingDate = pricingDate;
        result.approval = approval;
        result.original = original;
        result.usd = new Terms(usd.unitPrice, usd.minimum, usd.lumpSum);
        List<Object> evidence = new List<Object>{
            parentId, chargeId, direction, currencyCode, fixedCharge, pricingDate,
            original.unitPrice, original.minimum, original.lumpSum,
            usd.unitPrice, usd.minimum, usd.lumpSum,
            approval == null ? null : new List<Object>{
                approval.pair, approval.rateId, approval.rate, approval.effectiveFrom, approval.effectiveTo
            }
        };
        result.fingerprint = EncodingUtil.convertToHex(
            Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(evidence)))
        );
        return result;
    }
}
