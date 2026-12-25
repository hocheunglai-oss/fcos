@IsTest
private class FcosTradeCurrencyV2LineageTest {
    private static final Date VALUATION_DAY = Date.newInstance(2026, 11, 30);
    private static final Datetime CONFIRMED_AT = Datetime.newInstanceGmt(2026, 11, 30, 13, 0, 0);
    private static final String APPROVAL_ID = '12345678-abcd-4321-9876-123456789abc';
    private static final String DIGEST = 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';

    private class Evidence {
        FcosTradeCurrencyService.Context source;
        FcosTradeCurrencyService.Context target;
        Trade_Currency_Side__c side;
    }

    @IsTest static void bidToOfferCarriesExactNativePriceAndOriginalRate() {
        Evidence evidence = bidToOffer(false);
        FcosTradeCurrencyV2Lineage.Proposal inherited = plan(evidence, null);
        System.assertEquals(evidence.source.row.Id, inherited.sourceRowId);
        System.assertEquals(evidence.side.Id, inherited.sourceSideId);
        System.assertEquals(evidence.target.key, inherited.targetSideKey);
        System.assertEquals('EUR', inherited.currencyCode);
        System.assertEquals(VALUATION_DAY, inherited.originalValuationDate);
        System.assertEquals(CONFIRMED_AT, inherited.originalConfirmationTime);
        System.assertEquals(APPROVAL_ID, inherited.approvedRateId);
        System.assertEquals(1.25, inherited.approvedRate);
        System.assertEquals(100.12345678, inherited.nativePrices.unitPrice);
        System.assertEquals(125.15432098, inherited.usdPrices.unitPrice);
        System.assertEquals(null, evidence.target.row.get('Buy_Native_Unit_Price__c'), 'Planning does not stamp the target.');
    }

    @IsTest static void bidChargesCarryTheirOwnAmountsAndNulls() {
        Evidence evidence = bidToOffer(true);
        FcosTradeCurrencyV2Lineage.Proposal inherited = plan(evidence, null);
        System.assertEquals(Decimal.valueOf('0'), inherited.nativePrices.minimum);
        System.assertEquals(11.123456, inherited.nativePrices.lumpSum);
        System.assertEquals(13.904320, inherited.usdPrices.lumpSum);
        System.assertEquals(evidence.source.row.Id, inherited.sourceRowId);
    }

    @IsTest static void offerToStemKeepsOriginalBuyerEvidenceAndUsdNeedsNoRate() {
        Evidence evidence = offerToStem();
        evidence.side.FX_Native_Currency__c = 'USD';
        evidence.side.FX_Rate__c = null;
        evidence.side.FX_Revision__c = null;
        FcosTradeCurrencyV2Lineage.Proposal inherited = plan(evidence, null);
        System.assertEquals('USD', inherited.currencyCode);
        System.assertEquals(null, inherited.approvedRateId);
        System.assertEquals(Decimal.valueOf('100'), inherited.nativePrices.unitPrice);
        System.assertEquals(Decimal.valueOf('100'), inherited.usdPrices.unitPrice);
        System.assertEquals(VALUATION_DAY, inherited.originalValuationDate);

        evidence.source.row.put('Sell_Native_Minimum__c', 1);
        assertRejected(evidence, null, 'cannot inherit native charge');
    }

    @IsTest static void groupedOfferLinesReuseOnlyTheirOwnCompatibleStemSide() {
        Evidence evidence = offerToStem();
        FcosTradeCurrencyV2Lineage.Proposal first = plan(evidence, null);
        Trade_Currency_Side__c occupied = FcosTradeCurrencyV2Lineage.targetSide(first, evidence.target, evidence.side);
        occupied.Id = demoId(Trade_Currency_Side__c.SObjectType, 2);
        String before = JSON.serialize(occupied);

        Id secondId = demoId(QuoteLineItem.SObjectType, 2);
        evidence.source.row.put('Id', secondId);
        evidence.source.row.put('Sell_Native_Unit_Price__c', 120);
        evidence.target.row.put('Offer_Line_Item__c', secondId);
        FcosTradeCurrencyV2Lineage.Proposal second = plan(evidence, occupied);
        System.assertEquals(secondId, second.sourceRowId);
        System.assertEquals(evidence.side.Id, second.sourceSideId);
        System.assertEquals(120, second.nativePrices.unitPrice);
        System.assertEquals(150, second.usdPrices.unitPrice);
        System.assertEquals(1.25, second.approvedRate);
        System.assertEquals(APPROVAL_ID, second.approvedRateId);
        System.assertEquals(before, JSON.serialize(occupied), 'Planning a later line must not overwrite the occupied side.');

        evidence.target.row.put('Offer_Line_Item__c', demoId(QuoteLineItem.SObjectType, 3));
        assertAnyRejected(evidence, occupied);
        evidence.target.row.put('Offer_Line_Item__c', secondId);
        occupied.Source_Side__c = demoId(Trade_Currency_Side__c.SObjectType, 3);
        assertAnyRejected(evidence, occupied);
        occupied.Source_Side__c = evidence.side.Id;
        occupied.FX_Rate__c = 1.30;
        assertAnyRejected(evidence, occupied);
        occupied.FX_Rate__c = 1.25;
        evidence.target.row.put('Sell_Native_Unit_Price__c', 1);
        assertAnyRejected(evidence, occupied);
        assertAnyRejected(bidToOffer(false), occupied);
    }

    private static void assertAnyRejected(Evidence evidence, Trade_Currency_Side__c occupied) {
        Boolean rejected = false;
        try { plan(evidence, occupied); }
        catch (FcosTradeCurrencyV2Lineage.LineageException expected) { rejected = true; }
        System.assert(rejected, 'Conflicting or already populated evidence must be rejected.');
    }

    @IsTest static void refusesUnscopedAndIncompleteLinksWithoutUsdFallback() {
        Evidence evidence = bidToOffer(false);
        evidence.target.row.put('Supplier_Bid__c', demoId(Supplier_Bid__c.SObjectType, 22));
        assertRejected(evidence, null, 'directly reference');
        evidence.target.row.put('Supplier_Bid__c', evidence.source.row.Id);
        evidence.source.row.put('Buy_FX_Confirmed_At__c', null);
        assertRejected(evidence, null, 'confirmed v2 side');
        evidence.source.row.put('Buy_FX_Confirmed_At__c', CONFIRMED_AT);
        evidence.side.FX_Revision__c = 'unverified';
        assertRejected(evidence, null, 'approved FX rate ID');
        evidence.side.FX_Revision__c = APPROVAL_ID;
        evidence.source.row.put('Buy_Native_Unit_Price__c', null);
        assertRejected(evidence, null, 'original native trading prices');
    }

    @IsTest static void preservesExistingTargetsAndCommercialRestrictions() {
        Evidence evidence = offerToStem();
        assertRejected(evidence, new Trade_Currency_Side__c(Currency__c='USD'), 'already has evidence');
        evidence.target.row.put('Sell_Native_Unit_Price__c', 0);
        assertRejected(evidence, null, 'already has evidence');
        evidence.target.row.put('Sell_Native_Unit_Price__c', null);
        evidence.side.FX_Native_Currency__c = 'HKD';
        evidence.target.portName = 'Singapore';
        assertRejected(evidence, null, 'Hong Kong delivery port');
        evidence.target.portName = 'Hong Kong';
        evidence.target.formulaPrice = true;
        assertRejected(evidence, null, 'Formula-linked');
    }

    private static Evidence bidToOffer(Boolean charge) {
        Evidence evidence = new Evidence();
        Id portId = demoId(Port__c.SObjectType, 1);
        Id supplierId = demoId(Account.SObjectType, 1);
        Id bidId = demoId(Supplier_Bid__c.SObjectType, 1);
        Id quoteId = demoId(Quote.SObjectType, 1);
        Id sideId = demoId(Trade_Currency_Side__c.SObjectType, 1);
        Id extraId = demoId(Supplier_Bid_Extra_Cost__c.SObjectType, 1);
        SObject sourceRow = charge
            ? (SObject)new Supplier_Bid_Extra_Cost__c(Id=extraId, Port__c=portId, Supplier__c=supplierId,
                Supplier_Bid__c=bidId, Buy_Currency__c='USD', Buy_FX_Side__c=sideId, Buy_FX_Confirmed_At__c=CONFIRMED_AT,
                Buy_Native_Minimum__c=0, Buy_Native_Lumpsum__c=11.123456)
            : (SObject)new Supplier_Bid__c(Id=bidId, Port__c=portId, Supplier__c=supplierId, Buy_Currency__c='USD',
                Buy_FX_Side__c=sideId, Buy_FX_Confirmed_At__c=CONFIRMED_AT, Buy_Native_Unit_Price__c=100.12345678);
        QuoteLineItem target = new QuoteLineItem(QuoteId=quoteId, Port__c=portId, Supplier__c=supplierId,
            Supplier_Bid__c=bidId, Supplier_Bid_Extra_Cost__c=charge ? extraId : null);
        evidence.source = context(sourceRow, 'Bid', bidId, 'Buy', supplierId, portId);
        evidence.target = context(target, 'Offer', quoteId, 'Buy', supplierId, portId);
        evidence.side = side(evidence.source, sideId);
        return evidence;
    }

    private static Evidence offerToStem() {
        Evidence evidence = new Evidence();
        Id portId = demoId(Port__c.SObjectType, 1);
        Id buyerId = demoId(Account.SObjectType, 2);
        Id quoteId = demoId(Quote.SObjectType, 1);
        Id quoteLineId = demoId(QuoteLineItem.SObjectType, 1);
        Id stemId = demoId(STEM__c.SObjectType, 1);
        Id sideId = demoId(Trade_Currency_Side__c.SObjectType, 1);
        QuoteLineItem sourceRow = (QuoteLineItem)JSON.deserialize(JSON.serialize(new Map<String,Object>{
            'Id'=>quoteLineId, 'QuoteId'=>quoteId, 'Port__c'=>portId, 'Sell_Currency__c'=>'USD',
            'Sell_FX_Side__c'=>sideId, 'Sell_FX_Confirmed_At__c'=>CONFIRMED_AT, 'Sell_Native_Unit_Price__c'=>100,
            'Quote'=>new Quote(Id=quoteId, Quote_Buyer__c=buyerId)
        }), QuoteLineItem.class);
        evidence.source = context(sourceRow, 'Offer', quoteId, 'Sell', buyerId, portId);
        evidence.target = context(new STEM_Line_Item__c(STEM__c=stemId, Offer_Line_Item__c=quoteLineId),
            'STEM', stemId, 'Sell', buyerId, portId);
        evidence.side = side(evidence.source, sideId);
        return evidence;
    }

    private static FcosTradeCurrencyService.Context context(
        SObject row, String scopeType, Id scopeId, String direction, Id partyId, Id portId
    ) {
        FcosTradeCurrencyService.Context context = new FcosTradeCurrencyService.Context();
        context.row = row;
        context.scopeType = scopeType;
        context.scopeId = scopeId;
        context.direction = direction;
        context.partyId = partyId;
        context.portId = portId;
        context.portName = 'Singapore';
        context.key = scopeType + ':' + scopeId + ':' + portId + ':' + direction + ':' + partyId;
        return context;
    }

    private static Trade_Currency_Side__c side(FcosTradeCurrencyService.Context source, Id sideId) {
        return new Trade_Currency_Side__c(Id=sideId, External_Key__c=source.key, Scope_Id__c=String.valueOf(source.scopeId),
            Scope_Type__c=source.scopeType, Party__c=source.partyId, Port__c=source.portId, Direction__c=source.direction,
            Currency__c='USD', FX_Native_Currency__c='EUR', FX_Rate__c=1.25, FX_Revision__c=APPROVAL_ID,
            FX_Valuation_Date__c=VALUATION_DAY, Confirmed_At__c=CONFIRMED_AT, Review_Fingerprint__c=DIGEST);
    }

    private static Id demoId(Schema.SObjectType objectType, Integer suffix) {
        String value = String.valueOf(suffix);
        return Id.valueOf(objectType.getDescribe().getKeyPrefix() + '000000000000'.substring(0, 12 - value.length()) + value);
    }

    private static FcosTradeCurrencyV2Lineage.Proposal plan(Evidence evidence, Trade_Currency_Side__c existingTarget) {
        return FcosTradeCurrencyV2Lineage.plan(evidence.source, evidence.source.row, evidence.side, evidence.target, existingTarget);
    }

    private static void assertRejected(Evidence evidence, Trade_Currency_Side__c existingTarget, String explanation) {
        try {
            plan(evidence, existingTarget);
            System.assert(false, 'The lineage plan must not fall back to ordinary USD.');
        } catch (FcosTradeCurrencyV2Lineage.LineageException error) {
            System.assert(error.getMessage().contains(explanation), error.getMessage());
        }
    }
}
