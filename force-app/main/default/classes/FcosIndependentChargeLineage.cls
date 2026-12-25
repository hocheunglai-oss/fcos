/** Carries protected charge pricing through an exact bid-to-quote or quote-to-STEM link. */
public with sharing class FcosIndependentChargeLineage {
    public static Map<Integer,Set<String>> inherit(List<SObject> rows) {
        Map<Integer,Set<String>> admitted = new Map<Integer,Set<String>>();
        if (rows.isEmpty()) return admitted;
        Schema.SObjectType targetType = rows[0].getSObjectType();
        Boolean quoteTarget = targetType == QuoteLineItem.SObjectType;
        if (!quoteTarget && targetType != STEM_Extra_Cost__c.SObjectType) return admitted;
        String linkField = quoteTarget ? 'Supplier_Bid_Extra_Cost__c' : 'Offer_Line_Item__c';
        Set<Id> linked = new Set<Id>();
        Set<Id> stemIds = new Set<Id>();
        for (SObject row : rows) {
            if (row.get(linkField) == null) continue;
            linked.add((Id)row.get(linkField));
            if (!quoteTarget && row.get('STEM__c') != null) stemIds.add((Id)row.get('STEM__c'));
        }
        if (linked.isEmpty()) return admitted;
        List<SObject> records = new List<SObject>();
        if (quoteTarget) {
            records.addAll([
                SELECT Id, Buy_Charge_Pricing__c, Product__c, Supplier__c, Port__c, Supplier_Bid__c, Quote__c, Fixed__c
                FROM Supplier_Bid_Extra_Cost__c WHERE Id IN :linked
            ]);
        } else {
            records.addAll([
                SELECT Id, Buy_Charge_Pricing__c, Sell_Charge_Pricing__c, Product2Id, Supplier__c, Port__c, QuoteId,
                    Quote.Quote_Buyer__c, Nundination_Type__c, Fixed__c
                FROM QuoteLineItem WHERE Id IN :linked
            ]);
        }
        Map<Id,SObject> sources = new Map<Id,SObject>(records);
        Map<Id,STEM__c> stems = stemIds.isEmpty() ? new Map<Id,STEM__c>() : new Map<Id,STEM__c>([
            SELECT Id, Port__c, Account__c FROM STEM__c WHERE Id IN :stemIds
        ]);
        for (Integer index = 0; index < rows.size(); index++) {
            SObject row = rows[index];
            SObject source = sources.get((Id)row.get(linkField));
            if (source == null) continue;
            Set<String> directions = new Set<String>();
            for (String direction : (quoteTarget ? new List<String>{'Buy'} : new List<String>{'Buy','Sell'})) {
                if (copyDirection(row, source, stems.get(quoteTarget ? null : (Id)row.get('STEM__c')), direction, quoteTarget)) {
                    directions.add(direction);
                }
            }
            if (!directions.isEmpty()) admitted.put(index, directions);
        }
        return admitted;
    }

    @TestVisible private static Boolean copyDirection(SObject row, SObject source, STEM__c stem, String direction, Boolean quoteTarget) {
        String field = direction + '_Charge_Pricing__c';
        String originalEvidence = (String)source.get(field);
        if (String.isBlank(originalEvidence)) return false;
        if (row.get(field) != null || row.get(direction + '_FX_Side__c') != null || source.get('Fixed__c') != row.get('Fixed__c')) {
            row.addError('The promoted charge must retain its original pricing mode and use one pricing source.');
            return false;
        }
        Id targetPort = quoteTarget ? (Id)row.get('Port__c') : stem?.Port__c;
        Boolean exact = targetPort != null && targetPort == source.get('Port__c') && row.get('Supplier__c') == source.get('Supplier__c');
        if (quoteTarget) {
            exact = exact && row.get('Product2Id') == source.get('Product__c')
                && row.get('Supplier_Bid__c') == source.get('Supplier_Bid__c')
                && (source.get('Quote__c') == null || row.get('QuoteId') == source.get('Quote__c'));
        } else {
            exact = exact && row.get('Product2Id__c') == source.get('Product2Id')
                && row.get('Nundination_Type__c') == source.get('Nundination_Type__c')
                && (direction != 'Sell' || stem?.Account__c == source.getSObject('Quote')?.get('Quote_Buyer__c'));
        }
        if (!exact) {
            row.addError('The promoted charge does not match the reviewed source product, party and port.');
            return false;
        }
        FcosTradeChargePricing.Review evidence = (FcosTradeChargePricing.Review)JSON.deserialize(
            originalEvidence, FcosTradeChargePricing.Review.class
        );
        if (evidence == null || evidence.usd == null || evidence.original == null
            || String.isBlank(evidence.fingerprint) || evidence.currencyCode == 'USD') {
            row.addError('The original charge pricing evidence is incomplete.');
            return false;
        }
        Boolean buy = direction == 'Buy';
        String unit = quoteTarget ? (buy ? 'Supplier_Unit_Price__c' : 'UnitPrice') : (buy ? 'Unit_Cost__c' : 'Unit_Price__c');
        String lump = quoteTarget ? 'Lumpsum_' + direction + '_At__c' : (buy ? 'Lumpsum_Cost__c' : 'Lumpsum_Price__c');
        row.put(unit, evidence.usd.unitPrice == null ? 0 : evidence.usd.unitPrice.setScale(2, RoundingMode.HALF_UP));
        row.put('Minimum_' + direction + '_At__c', evidence.usd.minimum);
        row.put(lump, evidence.usd.lumpSum);
        if (!quoteTarget) row.put(direction + '_USD_Unit_Price_Precise__c', evidence.usd.unitPrice == null ? 0 : evidence.usd.unitPrice);
        row.put(field, originalEvidence);
        return true;
    }
}
