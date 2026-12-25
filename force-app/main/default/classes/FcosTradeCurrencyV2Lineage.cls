/** Plans v2 lineage using scoped source rows and the existing trade-side price projection. */
public with sharing class FcosTradeCurrencyV2Lineage {
    public class LineageException extends Exception {}

    public class Proposal {
        public Id sourceRowId;
        public Id sourceSideId;
        public String targetSideKey;
        public String currencyCode;
        public Date originalValuationDate;
        public Datetime originalConfirmationTime;
        public Decimal approvedRate;
        public String approvedRateId;
        public FcosTradeSideValuation.Prices nativePrices;
        public FcosTradeSideValuation.Prices usdPrices;
    }

    /** The conversion caller supplies sharing-scoped contexts and exact canonical source evidence. */
    public static Proposal plan(
        FcosTradeCurrencyService.Context source, SObject sourceTerms, Trade_Currency_Side__c sourceSide,
        FcosTradeCurrencyService.Context target, Trade_Currency_Side__c existingTarget
    ) {
        if (source == null || source.row == null || sourceTerms == null || sourceTerms.Id == null
            || sourceTerms.Id != source.row.Id || sourceSide == null || target == null
            || target.row == null || target.row.Id != null) {
            throw new LineageException('Exact source evidence and an unsaved destination line are required.');
        }
        requireScope(source, target);
        requireLineageLink(source, target);
        requireCleanTarget(target);
        requireSourceEvidence(source, sourceTerms, sourceSide);

        String currencyCode = sourceSide.FX_Native_Currency__c;
        if ('HKD'.equals(currencyCode) && !FcosTradeCurrencyService.hongKong(target.portName, target.portCountry)) {
            throw new LineageException('HKD lineage requires the matching Hong Kong delivery port.');
        }
        String fieldPrefix = source.direction + '_Native_';
        Map<String,Object> terms = sourceTerms.getPopulatedFieldsAsMap();
        FcosTradeSideValuation.Prices nativePrices = new FcosTradeSideValuation.Prices(
            (Decimal)terms.get(fieldPrefix + 'Unit_Price__c'),
            (Decimal)terms.get(fieldPrefix + 'Minimum__c'),
            (Decimal)terms.get(fieldPrefix + 'Lumpsum__c')
        );
        if (target.row.getSObjectType() == STEM_Line_Item__c.SObjectType
            && (nativePrices.minimum != null || nativePrices.lumpSum != null)) {
            throw new LineageException('A STEM fuel line cannot inherit native charge amounts.');
        }

        Proposal result = new Proposal();
        result.sourceRowId = sourceTerms.Id;
        result.sourceSideId = sourceSide.Id;
        result.targetSideKey = target.key;
        result.currencyCode = currencyCode;
        result.originalValuationDate = sourceSide.FX_Valuation_Date__c;
        result.originalConfirmationTime = sourceSide.Confirmed_At__c;
        result.approvedRate = sourceSide.FX_Rate__c;
        result.approvedRateId = sourceSide.FX_Revision__c;
        result.nativePrices = nativePrices;
        result.usdPrices = projectOriginal(nativePrices, sourceSide);
        if (existingTarget != null && (!'STEM'.equals(target.scopeType)
            || !matchesGroupedSide(existingTarget, targetSide(result, target, sourceSide)))) {
            throw new LineageException('The target trading side already has evidence. Use a separately reviewed transition.');
        }
        return result;
    }

    public static Trade_Currency_Side__c targetSide(Proposal proof, FcosTradeCurrencyService.Context target,
        Trade_Currency_Side__c source) {
        if (proof == null || target == null || source == null || proof.sourceSideId != source.Id
            || !proof.targetSideKey.equals(target.key)) {
            throw new LineageException('The planned native side must match the exact destination.');
        }
        List<Object> evidence;
        if ('STEM'.equals(target.scopeType)) {
            // The source review binds the original scope and its reviewed prices.
            // Each child independently proves its own direct source-line link.
            evidence = new List<Object>{'v2-grouped-stem-lineage', source.Id, source.External_Key__c,
                source.Version__c, source.Review_Fingerprint__c, proof.targetSideKey, proof.currencyCode,
                proof.originalValuationDate, proof.originalConfirmationTime, proof.approvedRateId, proof.approvedRate};
        } else {
            evidence = new List<Object>{'v2-lineage', source.Id, source.Review_Fingerprint__c, proof.sourceRowId,
                proof.targetSideKey, proof.currencyCode, proof.originalValuationDate, proof.originalConfirmationTime,
                proof.approvedRateId, proof.approvedRate, proof.nativePrices};
        }
        String fingerprint = EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(JSON.serialize(evidence))));
        return new Trade_Currency_Side__c(External_Key__c=target.key, Scope_Id__c=String.valueOf(target.scopeId),
            Scope_Type__c=target.scopeType, Party__c=target.partyId, Port__c=target.portId, Direction__c=target.direction,
            Currency__c='USD', FX_Native_Currency__c=proof.currencyCode, FX_Valuation_Date__c=proof.originalValuationDate,
            Confirmed_At__c=proof.originalConfirmationTime, FX_Revision__c=proof.approvedRateId, FX_Rate__c=proof.approvedRate,
            Source_Side__c=proof.sourceSideId, Version__c=1, Review_Fingerprint__c=fingerprint);
    }

    private static Boolean matchesGroupedSide(Trade_Currency_Side__c existing, Trade_Currency_Side__c expected) {
        return existing.Id != null && expected.External_Key__c.equals(existing.External_Key__c)
            && expected.Scope_Id__c.equals(existing.Scope_Id__c) && expected.Scope_Type__c.equals(existing.Scope_Type__c)
            && expected.Direction__c.equals(existing.Direction__c) && expected.Party__c == existing.Party__c
            && expected.Port__c == existing.Port__c && 'USD'.equals(existing.Currency__c)
            && expected.FX_Native_Currency__c.equals(existing.FX_Native_Currency__c)
            && expected.FX_Valuation_Date__c == existing.FX_Valuation_Date__c
            && expected.Confirmed_At__c == existing.Confirmed_At__c && expected.FX_Rate__c == existing.FX_Rate__c
            && (expected.FX_Revision__c == null ? existing.FX_Revision__c == null : expected.FX_Revision__c.equals(existing.FX_Revision__c))
            && existing.FX_Effective_At__c == null && existing.Version__c == 1 && existing.Source_Side__c == expected.Source_Side__c
            && expected.Review_Fingerprint__c.equals(existing.Review_Fingerprint__c);
    }

    private static void requireScope(FcosTradeCurrencyService.Context source, FcosTradeCurrencyService.Context target) {
        if (!hasCanonicalContext(source) || !hasCanonicalContext(target) || !source.direction.equals(target.direction)
            || source.portId != target.portId || source.partyId != target.partyId) {
            throw new LineageException('V2 lineage requires matching trade direction, counterparty and delivery port.');
        }
        if (formulaLinked(source) || formulaLinked(target)) {
            throw new LineageException('Formula-linked records remain in the existing USD workflow.');
        }
        requireSourceContext(source);
    }

    private static void requireSourceContext(FcosTradeCurrencyService.Context source) {
        Map<String,Object> fields = source.row.getPopulatedFieldsAsMap();
        if (fields.get('Port__c') != source.portId) {
            throw new LineageException('The source record does not match the delivery port.');
        }
        if (source.row.getSObjectType() == QuoteLineItem.SObjectType) {
            Quote parentQuote = (Quote)fields.get('Quote');
            Object sourceParty = 'Buy'.equals(source.direction) ? fields.get('Supplier__c')
                : parentQuote == null ? null : parentQuote.getPopulatedFieldsAsMap().get('Quote_Buyer__c');
            if (fields.get('QuoteId') == source.scopeId && sourceParty == source.partyId) return;
        } else if (fields.get('Supplier__c') == source.partyId) {
            if (source.row.getSObjectType() == Supplier_Bid__c.SObjectType && source.row.Id == source.scopeId) return;
            if (source.row.getSObjectType() == Supplier_Bid_Extra_Cost__c.SObjectType
                && fields.get('Supplier_Bid__c') == source.scopeId) return;
        }
        throw new LineageException('The source record must prove its exact parent and counterparty.');
    }

    private static void requireCleanTarget(FcosTradeCurrencyService.Context target) {
        Map<String,Object> values = target.row.getPopulatedFieldsAsMap();
        String p = target.direction + '_';
        String projectedCurrency = (String)values.get(p + 'Currency__c');
        if (values.get(p + 'FX_Side__c') != null || values.get(p + 'FX_Confirmed_At__c') != null
            || values.get(p + 'FX_Rate__c') != null || values.get(p + 'FX_Revision__c') != null
            || (!String.isBlank(projectedCurrency) && !'USD'.equals(projectedCurrency))
            || FcosTradeCurrencyGuard.hasV2NativePrices(target.row, target.direction)) {
            throw new LineageException('The target trading side already has evidence. Use a separately reviewed transition.');
        }
        for (String priceTerm : new List<String>{'Unit_Price','Minimum','Lumpsum'}) {
            if (values.get(p + 'HKD_' + priceTerm + '__c') != null) {
                throw new LineageException('The target trading side already has evidence. Use a separately reviewed transition.');
            }
        }
    }

    private static Boolean hasCanonicalContext(FcosTradeCurrencyService.Context ctx) {
        if (ctx.scopeId == null || ctx.portId == null || ctx.partyId == null
            || (!'Buy'.equals(ctx.direction) && !'Sell'.equals(ctx.direction))) return false;
        String expected = ctx.scopeType + ':' + ctx.scopeId + ':' + ctx.portId + ':' + ctx.direction + ':' + ctx.partyId;
        return expected.equals(ctx.key);
    }

    private static Boolean formulaLinked(FcosTradeCurrencyService.Context ctx) {
        return ctx.formulaPrice == true || ctx.row.getPopulatedFieldsAsMap().get('Master_Contract_Source__c') == true;
    }

    private static void requireLineageLink(FcosTradeCurrencyService.Context source, FcosTradeCurrencyService.Context target) {
        Schema.SObjectType sourceType = source.row.getSObjectType();
        Schema.SObjectType targetType = target.row.getSObjectType();
        Map<String,Object> targetFields = target.row.getPopulatedFieldsAsMap();
        if (targetType == QuoteLineItem.SObjectType && 'Bid'.equals(source.scopeType)
            && 'Offer'.equals(target.scopeType) && 'Buy'.equals(target.direction)
            && targetFields.get('QuoteId') == target.scopeId && targetFields.get('Port__c') == target.portId
            && targetFields.get('Supplier__c') == target.partyId) {
            Boolean matchingFuel = sourceType == Supplier_Bid__c.SObjectType && source.row.Id == source.scopeId
                && targetFields.get('Supplier_Bid__c') == source.row.Id && targetFields.get('Supplier_Bid_Extra_Cost__c') == null;
            Boolean matchingCharge = sourceType == Supplier_Bid_Extra_Cost__c.SObjectType
                && targetFields.get('Supplier_Bid_Extra_Cost__c') == source.row.Id
                && (targetFields.get('Supplier_Bid__c') == null || targetFields.get('Supplier_Bid__c') == source.scopeId);
            if (matchingFuel || matchingCharge) return;
        }
        if ((targetType == STEM_Line_Item__c.SObjectType || targetType == STEM_Extra_Cost__c.SObjectType)
            && sourceType == QuoteLineItem.SObjectType && 'Offer'.equals(source.scopeType)
            && 'STEM'.equals(target.scopeType) && targetFields.get('STEM__c') == target.scopeId
            && targetFields.get('Offer_Line_Item__c') == source.row.Id) {
            String supplierField = targetType == STEM_Line_Item__c.SObjectType ? 'Original_Supplier__c' : 'Supplier__c';
            if ('Sell'.equals(target.direction) || targetFields.get(supplierField) == target.partyId) return;
        }
        throw new LineageException('The destination must directly reference its scoped v2 source line.');
    }

    private static void requireSourceEvidence(
        FcosTradeCurrencyService.Context source, SObject sourceTerms, Trade_Currency_Side__c side
    ) {
        if (source.row.getSObjectType() != sourceTerms.getSObjectType() || side.Id == null
            || !source.key.equals(side.External_Key__c) || !String.valueOf(source.scopeId).equals(side.Scope_Id__c)
            || !source.scopeType.equals(side.Scope_Type__c) || !source.direction.equals(side.Direction__c)
            || source.partyId != side.Party__c || source.portId != side.Port__c) {
            throw new LineageException('The source rate evidence must belong to the canonical trading side.');
        }
        Map<String,Object> terms = sourceTerms.getPopulatedFieldsAsMap();
        String p = source.direction + '_';
        if (side.Currency__c != 'USD' || String.isBlank(side.FX_Native_Currency__c) || side.FX_Valuation_Date__c == null
            || side.Confirmed_At__c == null || String.isBlank(side.Review_Fingerprint__c)
            || !Pattern.matches('[0-9a-fA-F]{64}', side.Review_Fingerprint__c)
            || terms.get(p + 'FX_Side__c') != side.Id || terms.get(p + 'FX_Confirmed_At__c') != side.Confirmed_At__c
            || terms.get(p + 'Currency__c') != 'USD' || terms.get(p + 'FX_Rate__c') != null
            || terms.get(p + 'FX_Revision__c') != null || terms.get('Master_Contract_Source__c') == true) {
            throw new LineageException('The source line must have a confirmed v2 side and immutable pricing evidence.');
        }
        if (!FcosTradeCurrencyGuard.hasV2NativePrices(sourceTerms, source.direction)) {
            throw new LineageException('The original native trading prices are required.');
        }
    }

    private static FcosTradeSideValuation.Prices projectOriginal(
        FcosTradeSideValuation.Prices nativePrices, Trade_Currency_Side__c side
    ) {
        String pair = FcosTradeValuation.pairForCurrency(side.FX_Native_Currency__c);
        FcosTradeValuation.ApprovedRate approval;
        if (pair == null) {
            if (side.FX_Rate__c != null || side.FX_Revision__c != null) {
                throw new LineageException('USD lineage must have no approved exchange rate.');
            }
        } else {
            if (String.isBlank(side.FX_Revision__c)
                || !Pattern.matches('[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', side.FX_Revision__c)) {
                throw new LineageException('The original approved FX rate ID is required.');
            }
            // Reuse the frozen date and rate from the source side rather than resolving a new rate.
            Date valuationDate = side.FX_Valuation_Date__c;
            approval = new FcosTradeValuation.ApprovedRate(pair, side.FX_Revision__c, side.FX_Rate__c, valuationDate, valuationDate);
        }
        return FcosTradeSideValuation.project(nativePrices, side.FX_Native_Currency__c, side.FX_Valuation_Date__c, approval);
    }
}
