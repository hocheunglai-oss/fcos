/** Pure invoice-date conversion of an independently denominated charge. */
public with sharing class FcosTradeChargeInvoiceFx {
    public class Result {
        public String sourceCurrency { get; private set; }
        public Decimal sourceAmount { get; private set; }
        public String settlementCurrency { get; private set; }
        public Decimal settlementAmount { get; private set; }
        public Date invoiceDate { get; private set; }
        public String basis { get; private set; }
        public FcosTradeValuation.ApprovedRate sourceRate { get; private set; }
        public FcosTradeValuation.ApprovedRate settlementRate { get; private set; }
        public Boolean pending { get; private set; }
    }

    /** Converts the saved original charge terms; no rate or record is fetched or modified. */
    public static Result fromCharge(STEM_Extra_Cost__c row, String direction, Date invoiceDate,
        String settlementCurrency, FcosTradeValuation.ApprovedRate sourceRate,
        FcosTradeValuation.ApprovedRate settlementRate) {
        if (row == null || (direction != 'Buy' && direction != 'Sell') || invoiceDate == null) {
            throw new FcosTradeValuation.InvalidValuationException('A charge, invoice side and date are required.');
        }
        String chargeSide = row.Nundination_Type__c;
        if (chargeSide != null && chargeSide != 'Buy' && chargeSide != 'Sell') {
            throw new FcosTradeValuation.InvalidValuationException('The charge side is invalid.');
        }
        if (chargeSide != null && chargeSide != direction) {
            return convert(settlementCurrency, 0, settlementCurrency, invoiceDate, null, null);
        }
        String saved = direction == 'Buy' ? row.Buy_Charge_Pricing__c : row.Sell_Charge_Pricing__c;
        if (String.isBlank(saved)) {
            throw new FcosTradeValuation.InvalidValuationException('Original charge pricing evidence is required.');
        }
        FcosTradeChargePricing.Review review;
        try {
            review = (FcosTradeChargePricing.Review)JSON.deserialize(saved, FcosTradeChargePricing.Review.class);
        } catch (Exception invalidEvidence) {
            throw new FcosTradeValuation.InvalidValuationException('Original charge pricing evidence is invalid.');
        }
        if (review == null || review.original == null || review.usd == null || review.pricingDate == null
            || String.isBlank(review.currencyCode) || String.isBlank(review.fingerprint) || row.Fixed__c == null) {
            throw new FcosTradeValuation.InvalidValuationException('Original charge pricing evidence is incomplete.');
        }
        FcosTradeValuation.pairForCurrency(review.currencyCode);
        FcosTradeChargePricing.Terms original = review.original;
        Decimal quantity = row.Quantity_Delivered_Per_BDN__c == null ? row.Quantity__c : row.Quantity_Delivered_Per_BDN__c;
        if (row.Fixed__c ? original.lumpSum == null || original.unitPrice != null || original.minimum != null
            : quantity == null || original.unitPrice == null || original.unitPrice < 0 || original.lumpSum != null) {
            throw new FcosTradeValuation.InvalidValuationException('Complete original charge terms are required.');
        }
        FcosTradeDocumentService.Line line = new FcosTradeDocumentService.Line();
        line.quantity = quantity;
        line.nativeUnitPrice = original.unitPrice;
        line.nativeMinimum = original.minimum;
        line.nativeLumpsum = original.lumpSum;
        FcosTradeDocumentService.priceNativeLine(row, line, direction);
        return convert(review.currencyCode, line.nativeAmount, settlementCurrency, invoiceDate, sourceRate, settlementRate);
    }

    public static Result convert(String sourceCurrency, Decimal sourceAmount, String settlementCurrency,
        Date invoiceDate, FcosTradeValuation.ApprovedRate sourceRate,
        FcosTradeValuation.ApprovedRate settlementRate) {
        if (sourceAmount == null || invoiceDate == null) {
            throw new FcosTradeValuation.InvalidValuationException('A charge amount and invoice date are required.');
        }
        FcosTradeValuation.pairForCurrency(sourceCurrency);
        FcosTradeValuation.pairForCurrency(settlementCurrency);
        Result result = new Result();
        result.sourceCurrency = sourceCurrency;
        result.sourceAmount = sourceAmount;
        result.settlementCurrency = settlementCurrency;
        result.invoiceDate = invoiceDate;
        result.basis = FcosTradeValuation.INVOICE_BASIS;
        if (sourceCurrency == settlementCurrency) {
            result.settlementAmount = FcosTradeValuation.invoice('USD', sourceAmount, invoiceDate, null).accountingUsd;
            result.pending = false;
            return result;
        }
        Boolean sourceNeedsRate = sourceCurrency != 'USD';
        Boolean targetNeedsRate = settlementCurrency != 'USD';
        // The existing valuation rules validate pair, date, rate ID and precision.
        if (sourceNeedsRate && sourceRate != null) {
            FcosTradeValuation.invoice(sourceCurrency, 0, invoiceDate, sourceRate);
            result.sourceRate = sourceRate;
        }
        if (targetNeedsRate && settlementRate != null) {
            FcosTradeValuation.invoice(settlementCurrency, 0, invoiceDate, settlementRate);
            result.settlementRate = settlementRate;
        }
        if ((sourceNeedsRate && sourceRate == null) || (targetNeedsRate && settlementRate == null)) {
            result.pending = true;
            return result;
        }
        // Construct one numerator and denominator; only the final line is rounded.
        Decimal numerator = sourceAmount;
        Decimal denominator = 1;
        if (sourceCurrency == 'EUR') numerator *= sourceRate.rate;
        if (sourceCurrency == 'HKD') denominator *= sourceRate.rate;
        if (settlementCurrency == 'EUR') denominator *= settlementRate.rate;
        if (settlementCurrency == 'HKD') numerator *= settlementRate.rate;
        Decimal amount = numerator.divide(denominator, 2, RoundingMode.HALF_UP);
        result.settlementAmount = FcosTradeValuation.invoice('USD', amount, invoiceDate, null).accountingUsd;
        result.pending = false;
        return result;
    }
}
