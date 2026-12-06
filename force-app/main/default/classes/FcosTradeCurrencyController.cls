public with sharing class FcosTradeCurrencyController {
    private class InvalidOfferTermsException extends Exception {}
    @AuraEnabled
    public static String describeV2PricingScope(Id recordId, String direction) {
        // The separate JSON contract keeps precise prices as strings and v2 evidence outside legacy review events.
        return JSON.serialize(FcosTradeCurrencyService.describeV2PricingScope(recordId, direction));
    }

    @AuraEnabled
    public static String previewOfferEditor(Id recordId, String direction) {
        requireOfferScope(recordId, direction);
        return previewV2Editor(recordId, direction);
    }

    @AuraEnabled
    public static String previewBidStemEditor(Id recordId, String direction) {
        requireBidStemScope(recordId, direction);
        return previewV2Editor(recordId, direction);
    }

    private static String previewV2Editor(Id recordId, String direction) {
        FcosTradeCurrencyService.V2PricingScope scope;
        if (FcosTradeCurrencyService.v2SupportEnabled()) scope = FcosTradeCurrencyService.describeV2PricingScope(recordId, direction);
        return JSON.serialize(new Map<String,Object>{
            'legacy'=>scope != null && scope.confirmedV2 ? null : preview(recordId, direction),
            'v2'=>scope != null && scope.supported ? scope : null
        });
    }

    @AuraEnabled
    public static String reviewOfferV2(Id recordId, String direction, String currencyCode, String termsJson) {
        requireOfferScope(recordId, direction);
        return reviewV2Proposal(v2Proposal(recordId, direction, currencyCode, termsJson));
    }

    @AuraEnabled
    public static String reviewBidStemV2(Id recordId, String direction, String currencyCode, String termsJson) {
        requireBidStemScope(recordId, direction);
        return reviewV2Proposal(v2Proposal(recordId, direction, currencyCode, termsJson));
    }

    private static String reviewV2Proposal(FcosTradeCurrencyService.V2PricingRequest proposal) {
        FcosTradeCurrencyService.V2Review review = FcosTradeCurrencyService.reviewV2(proposal);
        Map<Id,Object> projections = new Map<Id,Object>();
        for (Id rowId : review.usdPricesById.keySet()) {
            FcosTradeSideValuation.Prices amounts = review.usdPricesById.get(rowId);
            projections.put(rowId, new Map<String,String>{
                'unitPrice'=>decimalText(amounts.unitPrice), 'minimum'=>decimalText(amounts.minimum), 'lumpSum'=>decimalText(amounts.lumpSum)
            });
        }
        return JSON.serialize(new Map<String,Object>{
            'fingerprint'=>review.fingerprint, 'currencyCode'=>proposal.currencyCode,
            'valuationDate'=>review.confirmationDate, 'rate'=>review.approvedRate == null ? null : decimalText(review.approvedRate.rate),
            'pair'=>review.approvedRate == null ? null : review.approvedRate.pair, 'usdPricesById'=>projections
        });
    }

    @AuraEnabled
    public static String confirmOfferV2(Id recordId, String direction, String currencyCode, String termsJson, String reviewedFingerprint) {
        requireOfferScope(recordId, direction);
        return confirmV2Proposal(v2Proposal(recordId, direction, currencyCode, termsJson), reviewedFingerprint);
    }

    @AuraEnabled
    public static String confirmBidStemV2(Id recordId, String direction, String currencyCode, String termsJson, String reviewedFingerprint) {
        requireBidStemScope(recordId, direction);
        return confirmV2Proposal(v2Proposal(recordId, direction, currencyCode, termsJson), reviewedFingerprint);
    }

    private class DisplayedPrice {
        public String direction;
        public String currencyCode;
        public String termsJson;
        public String reviewedFingerprint;
    }

    @AuraEnabled
    public static List<Id> saveDisplayedPrices(Id recordId, String sidesJson) {
        if (String.isBlank(sidesJson) || sidesJson.length() > 240000) throw new AuraHandledException('Review the displayed prices again.');
        List<DisplayedPrice> sides = (List<DisplayedPrice>)JSON.deserializeStrict(sidesJson, List<DisplayedPrice>.class);
        if (sides == null || sides.isEmpty() || sides.size() > 2) throw new AuraHandledException('Select a valid line and pricing side.');
        List<FcosTradeCurrencyService.V2PricingRequest> requests = new List<FcosTradeCurrencyService.V2PricingRequest>();
        List<String> fingerprints = new List<String>();
        for (DisplayedPrice item : sides) {
            if (item == null || recordId == null) throw new AuraHandledException('Select a saved trading line.');
            if (recordId.getSObjectType() == QuoteLineItem.SObjectType) requireOfferScope(recordId, item.direction);
            else requireBidStemScope(recordId, item.direction);
            requests.add(v2Proposal(recordId, item.direction, item.currencyCode, item.termsJson));
            fingerprints.add(item.reviewedFingerprint);
        }
        return FcosTradeCurrencyService.confirmReviewedSides(requests, fingerprints);
    }

    private static String confirmV2Proposal(FcosTradeCurrencyService.V2PricingRequest proposal, String reviewedFingerprint) {
        Id sideId = FcosTradeCurrencyService.confirmV2(proposal, reviewedFingerprint);
        return JSON.serialize(new Map<String,Object>{'recordId'=>proposal.recordId, 'direction'=>proposal.direction, 'sideId'=>sideId});
    }

    private static void requireOfferScope(Id recordId, String direction) {
        if (recordId == null || recordId.getSObjectType() != QuoteLineItem.SObjectType
            || (!'Buy'.equals(direction) && !'Sell'.equals(direction))) {
            throw new AuraHandledException('Select a saved Offer line and trading side.');
        }
    }

    private static void requireBidStemScope(Id recordId, String direction) {
        if (recordId != null && 'Buy'.equals(direction) && recordId.getSObjectType() == Supplier_Bid__c.SObjectType) return;
        if (recordId != null && ('Buy'.equals(direction) || 'Sell'.equals(direction))
            && recordId.getSObjectType() == STEM_Line_Item__c.SObjectType) return;
        throw new AuraHandledException('Select a saved Supplier Bid or STEM line and trading side.');
    }

    private static FcosTradeCurrencyService.V2PricingRequest v2Proposal(
        Id recordId, String direction, String currencyCode, String termsJson
    ) {
        if (!FcosTradeCurrencyService.v2EntryAllowed()) throw new AuraHandledException('V2 pricing is unavailable.');
        FcosTradeCurrencyService.V2PricingScope scope = FcosTradeCurrencyService.describeV2PricingScope(recordId, direction);
        if (!scope.entryAllowed || scope.amendmentRequired || !scope.allowedCurrencies.contains(currencyCode)) {
            throw new AuraHandledException('Select an available currency for an eligible unconfirmed trading side.');
        }
        FcosTradeCurrencyService.V2PricingRequest proposal = new FcosTradeCurrencyService.V2PricingRequest();
        proposal.recordId = recordId;
        proposal.direction = direction;
        proposal.currencyCode = currencyCode;
        proposal.nativePricesById = readOfferV2Terms(termsJson, scope.rows);
        return proposal;
    }

    @TestVisible private static Map<Id,FcosTradeSideValuation.Prices> readOfferV2Terms(
        String body, List<FcosTradeCurrencyService.V2ScopeRow> scopeRows
    ) {
        Map<Id,FcosTradeCurrencyService.V2ScopeRow> expected = new Map<Id,FcosTradeCurrencyService.V2ScopeRow>();
        for (FcosTradeCurrencyService.V2ScopeRow row : scopeRows) expected.put(row.rowId, row);
        Map<Id,FcosTradeSideValuation.Prices> prices = new Map<Id,FcosTradeSideValuation.Prices>();
        try {
            if (String.isBlank(body) || body.length() > 100000) throw new InvalidOfferTermsException();
            List<Object> requested = (List<Object>)JSON.deserializeUntyped(body);
            if (requested.size() != expected.size()) throw new InvalidOfferTermsException();
            for (Object item : requested) {
                Map<String,Object> fields = (Map<String,Object>)item;
                if (!fields.keySet().equals(new Set<String>{'rowId','unitPrice','minimum','lumpSum'})) throw new InvalidOfferTermsException();
                Id rowId = (Id)(String)fields.get('rowId');
                FcosTradeCurrencyService.V2ScopeRow scope = expected.get(rowId);
                if (scope == null || prices.containsKey(rowId)) throw new InvalidOfferTermsException();
                Decimal unit = readDecimal(fields.get('unitPrice'), false);
                Decimal minimum = readDecimal(fields.get('minimum'), true);
                Decimal lump = readDecimal(fields.get('lumpSum'), true);
                if ((!scope.fixedCharge && unit == null) || (scope.fixedCharge && lump == null)
                    || (!scope.supportsCharges && (minimum != null || lump != null))) throw new InvalidOfferTermsException();
                prices.put(rowId, new FcosTradeSideValuation.Prices(unit, minimum, lump));
            }
            return prices;
        } catch (Exception refused) {
            throw new AuraHandledException('Enter exact prices for every row in the reviewed trading side.');
        }
    }

    private static Decimal readDecimal(Object input, Boolean charge) {
        if (input == null) return null;
        if (!(input instanceof String)) throw new InvalidOfferTermsException();
        String textValue = (String)input;
        String priceRegex = charge ? '-?[0-9]{1,12}(\\.[0-9]{1,6})?' : '[0-9]{1,10}(\\.[0-9]{1,8})?';
        if (!Pattern.matches(priceRegex, textValue)) throw new InvalidOfferTermsException();
        return Decimal.valueOf(textValue);
    }

    private static String decimalText(Decimal value) {
        return value == null ? null : value.stripTrailingZeros().toPlainString();
    }

    @AuraEnabled
    public static FcosTradeCurrencyService.Review preview(Id recordId, String direction) {
        FcosTradeCurrencyService.Review existing = FcosTradeCurrencyService.review(recordId,direction,null);
        if (!existing.enabled || !existing.hongKong || existing.confirmedAt != null) return existing;
        Boolean agentDefault = FcosTradeCurrencyService.isInitialAgentHkdDefault(recordId,direction);
        try {
            FcosTradeCurrencyService.Review reviewed = FcosTradeCurrencyService.review(recordId,direction,FcosCompanyFxRateService.current());
            return agentDefault ? proposeCurrency(reviewed,'HKD') : reviewed;
        } catch(FcosCompanyFxRateService.FxException error) {
            // USD may continue without an FX authority; a marked HKD proposal may not.
            if (!agentDefault && existing.currencyCode == 'USD') return existing;
            throw error;
        }
    }
    private static FcosTradeCurrencyService.Review proposeCurrency(FcosTradeCurrencyService.Review review, String currencyCode) {
        if (currencyCode != 'HKD' || review.rate == null || review.rate <= 0) {
            throw new AuraHandledException('An authoritative Hong Kong company rate is required.');
        }
        Decimal economicUsd = review.currencyCode == 'HKD' ? review.nativeUnitPrice / review.rate : review.nativeUnitPrice;
        review.nativeUnitPrice = (economicUsd * review.rate).setScale(8,RoundingMode.HALF_UP);
        review.usdUnitPrice = economicUsd;
        review.currencyCode = currencyCode;
        return review;
    }
    @AuraEnabled
    public static FcosTradeCurrencyService.Review previewCurrency(Id recordId, String direction, String currencyCode) {
        if (currencyCode != 'USD' && currencyCode != 'HKD') throw new AuraHandledException('Choose USD or HKD.');
        return previewSelectedCurrency(preview(recordId,direction), currencyCode);
    }
    private static FcosTradeCurrencyService.Review previewSelectedCurrency(FcosTradeCurrencyService.Review result, String currencyCode) {
        if (result.confirmedAt != null && result.currencyCode != currencyCode) throw new AuraHandledException('Changing confirmed currency requires an amendment.');
        if (currencyCode == 'HKD' && (!result.hongKong || result.rate == null || result.rate <= 0)) throw new AuraHandledException('An authoritative Hong Kong company rate is required.');
        if (currencyCode == 'HKD') return proposeCurrency(result,currencyCode);
        Decimal economicUsd = result.currencyCode == 'HKD' ? result.nativeUnitPrice/result.rate : result.nativeUnitPrice;
        result.nativeUnitPrice = economicUsd.setScale(8,RoundingMode.HALF_UP);
        result.usdUnitPrice = economicUsd;
        result.currencyCode = currencyCode;
        return result;
    }
    @AuraEnabled
    public static FcosTradeCurrencyService.Review saveDraft(Id recordId, String direction, String currencyCode, Decimal nativeUnitPrice, String reviewedFingerprint, String reviewedRateId, Boolean confirmSide) {
        FcosTradeCurrencyService.Review existing = FcosTradeCurrencyService.review(recordId,direction,null);
        FcosCompanyFxRateService.Snapshot rate;
        if (existing.confirmedAt == null && (currencyCode == 'HKD' || existing.currencyCode == 'HKD')) {
            rate = FcosCompanyFxRateService.confirm(reviewedRateId);
        }
        return FcosTradeCurrencyService.save(recordId,direction,currencyCode,nativeUnitPrice,reviewedFingerprint,rate,confirmSide == true);
    }
    @AuraEnabled
    public static FcosTradeCurrencyService.Review amendCurrency(Id recordId,String direction,String currencyCode,Decimal nativeUnitPrice,String reviewedFingerprint,String reviewedRateId,String reason) {
        FcosCompanyFxRateService.Snapshot rate=FcosCompanyFxRateService.confirm(reviewedRateId);
        return FcosTradeCurrencyService.amend(recordId,direction,currencyCode,nativeUnitPrice,reviewedFingerprint,rate,reason);
    }
    @AuraEnabled
    public static FcosCompanyFxRateService.Snapshot previewAmendmentRate() {
        if (!FeatureManagement.checkPermission('Fcos_Trading_FX_Amend')) throw new AuraHandledException('FX amendment permission is required.');
        return FcosCompanyFxRateService.current();
    }

    @AuraEnabled
    public static FcosTradeCurrencyService.Review previewFixture(String fixtureId, Id recordId, String direction, String currencyCode) {
        if (currencyCode != null && currencyCode != 'USD' && currencyCode != 'HKD') throw new AuraHandledException('Choose USD or HKD.');
        FcosTradeCurrencyService.Review reviewed = FcosTradeCurrencyService.previewEditorFixture(fixtureId, recordId, direction);
        return currencyCode == null ? reviewed : previewSelectedCurrency(reviewed, currencyCode);
    }

    @AuraEnabled
    public static FcosTradeCurrencyService.Review saveFixture(String fixtureId, Id recordId, String direction,
        String currencyCode, Decimal nativeUnitPrice, String reviewedFingerprint, String reviewedRateId, Boolean confirmSide) {
        return FcosTradeCurrencyService.saveEditorFixture(fixtureId, recordId, direction, currencyCode,
            nativeUnitPrice, reviewedFingerprint, reviewedRateId, confirmSide == true);
    }

    @AuraEnabled
    public static void teardownFixture(String payload, String signature) {
        FcosTradeCurrencyService.teardownEditorFixture(payload, signature);
    }
}
