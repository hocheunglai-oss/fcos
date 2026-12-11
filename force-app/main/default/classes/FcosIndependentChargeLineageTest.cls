@IsTest
private class FcosIndependentChargeLineageTest {
    private static Id sampleId(Schema.SObjectType objectType) {
        return (Id)(objectType.getDescribe().getKeyPrefix() + '000000000001');
    }

    private static String pricing() {
        Date day = Date.newInstance(2026, 12, 4);
        return JSON.serialize(FcosTradeChargePricing.projectAtApprovedRate(
            sampleId(Supplier_Bid__c.SObjectType), null, 'Buy', 'EUR', false,
            new FcosTradeChargePricing.Terms(100, 150, null), day,
            new FcosTradeValuation.ApprovedRate('EUR/USD', 'fixture-1', 1.25, day, day)
        ));
    }

    @IsTest static void preservesOriginalTermsOnExactBidQuoteStemPath() {
        Id supplier = sampleId(Account.SObjectType);
        Id port = sampleId(Port__c.SObjectType);
        Id product = sampleId(Product2.SObjectType);
        Id bid = sampleId(Supplier_Bid__c.SObjectType);
        Id quote = sampleId(Quote.SObjectType);
        String original = pricing();
        Supplier_Bid_Extra_Cost__c source = new Supplier_Bid_Extra_Cost__c(
            Buy_Charge_Pricing__c=original, Supplier_Bid__c=bid, Quote__c=quote, Product__c=product,
            Supplier__c=supplier, Port__c=port, Fixed__c=false
        );
        QuoteLineItem offer = new QuoteLineItem(
            Supplier_Bid__c=bid, QuoteId=quote, Product2Id=product, Supplier__c=supplier, Port__c=port, Fixed__c=false
        );
        System.assert(FcosIndependentChargeLineage.copyDirection(offer, source, null, 'Buy', true));
        System.assertEquals(125, offer.Supplier_Unit_Price__c);
        System.assertEquals(original, offer.Buy_Charge_Pricing__c);
        STEM_Extra_Cost__c stemCharge = new STEM_Extra_Cost__c(Product2Id__c=product, Supplier__c=supplier, Fixed__c=false);
        System.assert(FcosIndependentChargeLineage.copyDirection(
            stemCharge, offer, new STEM__c(Port__c=port, Account__c=supplier), 'Buy', false));
        System.assertEquals(125, stemCharge.Unit_Cost__c);
        System.assertEquals(187.5, stemCharge.Minimum_Buy_At__c);
        System.assertEquals(original, stemCharge.Buy_Charge_Pricing__c);
        System.assertEquals(null, stemCharge.Sell_Charge_Pricing__c);
    }

    @IsTest static void rejectsMismatchedProductOrPricingSource() {
        Id supplier = sampleId(Account.SObjectType);
        Id port = sampleId(Port__c.SObjectType);
        Id product = sampleId(Product2.SObjectType);
        QuoteLineItem offer = new QuoteLineItem(
            Buy_Charge_Pricing__c=pricing(), Product2Id=product, Supplier__c=supplier, Port__c=port, Fixed__c=false
        );
        STEM_Extra_Cost__c differentProduct = new STEM_Extra_Cost__c(Supplier__c=supplier, Fixed__c=false);
        System.assertEquals(false, FcosIndependentChargeLineage.copyDirection(
            differentProduct, offer, new STEM__c(Port__c=port, Account__c=supplier), 'Buy', false));
        System.assert(differentProduct.hasErrors());
        STEM_Extra_Cost__c conflictingEvidence = new STEM_Extra_Cost__c(
            Product2Id__c=product, Supplier__c=supplier, Fixed__c=false, Buy_Charge_Pricing__c='conflict'
        );
        System.assertEquals(false, FcosIndependentChargeLineage.copyDirection(
            conflictingEvidence, offer, new STEM__c(Port__c=port, Account__c=supplier), 'Buy', false));
        System.assert(conflictingEvidence.hasErrors());
    }
}
