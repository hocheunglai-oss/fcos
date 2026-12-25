/**
 * Internal currency-side metadata and lineage checks. Callers must derive
 * exact keys or IDs from sharing-visible, authorized records. Lineage checks
 * expose occupancy and duplicate evidence without returning business rows.
 */
public without sharing class FcosTradeEvidenceStore {
    private static final String SIDE_FIELDS =
        'Id,External_Key__c,Currency__c,FX_Rate__c,FX_Revision__c,FX_Effective_At__c,' +
        'Confirmed_At__c,Version__c,Review_Fingerprint__c,Scope_Id__c,Scope_Type__c,' +
        'Party__c,Port__c,Direction__c,FX_Native_Currency__c,FX_Valuation_Date__c';

    public static List<Trade_Currency_Side__c> sidesByIds(Set<Id> sideIds) {
        if (sideIds == null || sideIds.isEmpty()) return new List<Trade_Currency_Side__c>();
        return sides('SELECT '+SIDE_FIELDS+' FROM Trade_Currency_Side__c WHERE Id IN :sideIds',
            new Map<String,Object>{'sideIds'=>sideIds}, true);
    }

    public static List<Trade_Currency_Side__c> sidesByKeys(Set<String> keys, Boolean lockRows) {
        if (keys == null || keys.isEmpty()) return new List<Trade_Currency_Side__c>();
        return sides('SELECT '+SIDE_FIELDS+' FROM Trade_Currency_Side__c WHERE External_Key__c IN :keys'+
            (lockRows == true ? ' FOR UPDATE' : ''),new Map<String,Object>{'keys'=>keys}, false);
    }

    /** Cash entry derives exact keys only after verifying the caller can read the business STEM. */
    public static List<Trade_Currency_Side__c> cashEntrySides(Id stemId, Set<String> keys) {
        if (keys == null || keys.isEmpty()) return new List<Trade_Currency_Side__c>();
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        return readSides('SELECT Id, External_Key__c, Currency__c, Confirmed_At__c, FX_Native_Currency__c, FX_Valuation_Date__c'
            + ' FROM Trade_Currency_Side__c WHERE Scope_Id__c = :scopeId AND Scope_Type__c = :scopeType'
            + ' AND External_Key__c IN :keys',
            new Map<String,Object>{'scopeId'=>String.valueOf(stemId), 'scopeType'=>'STEM', 'keys'=>keys});
    }

    // Inheritance supplies only IDs and keys derived from its sharing-visible source and destination rows.
    public static Map<Id,Trade_Currency_Side__c> lineageSources(Set<Id> ids) {
        if (ids.isEmpty()) return new Map<Id,Trade_Currency_Side__c>();
        return new Map<Id,Trade_Currency_Side__c>(readSides('SELECT ' + SIDE_FIELDS
            + ' FROM Trade_Currency_Side__c WHERE Id IN :ids', new Map<String,Object>{'ids'=>ids}));
    }

    public static Map<String,Trade_Currency_Side__c> lineageTargets(Set<String> keys) {
        Map<String,Trade_Currency_Side__c> result = new Map<String,Trade_Currency_Side__c>();
        if (keys.isEmpty()) return result;
        for (Trade_Currency_Side__c side : readSides('SELECT ' + SIDE_FIELDS + ',Source_Side__c'
            + ' FROM Trade_Currency_Side__c WHERE External_Key__c IN :keys', new Map<String,Object>{'keys'=>keys})) {
            result.put(side.External_Key__c, side);
        }
        return result;
    }

    public static Map<Id,Integer> bidLineageSourceCounts(Set<Id> bidSides) {
        Map<Id,Integer> counts = new Map<Id,Integer>();
        if (!bidSides.isEmpty()) {
            addLineageCounts(counts, [SELECT Buy_FX_Side__c sideId, COUNT(Id) total FROM Supplier_Bid__c
                WHERE Buy_FX_Side__c IN :bidSides GROUP BY Buy_FX_Side__c]);
            addLineageCounts(counts, [SELECT Buy_FX_Side__c sideId, COUNT(Id) total FROM Supplier_Bid_Extra_Cost__c
                WHERE Buy_FX_Side__c IN :bidSides GROUP BY Buy_FX_Side__c]);
        }
        return counts;
    }

    private static void addLineageCounts(Map<Id,Integer> counts, List<AggregateResult> groups) {
        for (AggregateResult groupItem : groups) {
            Id sideId = (Id)groupItem.get('sideId');
            counts.put(sideId, (counts.containsKey(sideId) ? counts.get(sideId) : 0) + (Integer)groupItem.get('total'));
        }
    }

    public static Set<String> occupiedOfferBuyTargets(Set<Id> quotes) {
        Set<String> occupied = new Set<String>();
        if (!quotes.isEmpty()) {
            for (AggregateResult item : [SELECT QuoteId, Port__c, Supplier__c FROM QuoteLineItem
                WHERE QuoteId IN :quotes GROUP BY QuoteId, Port__c, Supplier__c]) {
                occupied.add('Offer:' + item.get('QuoteId') + ':' + item.get('Port__c') + ':Buy:' + item.get('Supplier__c'));
            }
        }
        return occupied;
    }

    public class StemLineageTargets {
        private Map<String,Set<Id>> activeSidesByScope = new Map<String,Set<Id>>();
        private Map<Id,Set<Id>> activeOfferLinesByStem = new Map<Id,Set<Id>>();

        public Boolean acceptsSide(Id stemId, String direction, Id partyId, Id sideId) {
            Set<Id> activeSides = activeSidesByScope.get(scopeKey(stemId, direction, partyId));
            return activeSides == null || (sideId != null && activeSides.size() == 1 && activeSides.contains(sideId));
        }

        public Boolean includesOfferLine(Id stemId, Id offerLineId) {
            Set<Id> activeLines = activeOfferLinesByStem.get(stemId);
            return activeLines != null && activeLines.contains(offerLineId);
        }

        public void addRow(Id stemId, Id supplierId, Id offerLineId, Id buySideId, Id sellSideId) {
            if (offerLineId != null) {
                if (!activeOfferLinesByStem.containsKey(stemId)) activeOfferLinesByStem.put(stemId, new Set<Id>());
                activeOfferLinesByStem.get(stemId).add(offerLineId);
            }
            addSide(scopeKey(stemId, 'Buy', supplierId), offerLineId == null ? null : buySideId);
            addSide(scopeKey(stemId, 'Sell', null), offerLineId == null ? null : sellSideId);
        }

        private void addSide(String scope, Id sideId) {
            if (!activeSidesByScope.containsKey(scope)) activeSidesByScope.put(scope, new Set<Id>());
            activeSidesByScope.get(scope).add(sideId);
        }

        private String scopeKey(Id stemId, String direction, Id partyId) {
            return direction + ':' + stemId + (direction == 'Buy' ? ':' + partyId : '');
        }
    }

    // The caller holds the authorized STEM parent locks before invoking these checks.
    public static StemLineageTargets activeStemLineageTargets(Set<Id> stems) {
        StemLineageTargets targets = new StemLineageTargets();
        if (stems.isEmpty()) return targets;
        for (STEM_Line_Item__c row : [SELECT STEM__c, Original_Supplier__c, Offer_Line_Item__c, Buy_FX_Side__c, Sell_FX_Side__c
            FROM STEM_Line_Item__c WHERE STEM__c IN :stems AND Cancelled__c = false]) {
            targets.addRow(row.STEM__c, row.Original_Supplier__c, row.Offer_Line_Item__c, row.Buy_FX_Side__c, row.Sell_FX_Side__c);
        }
        for (STEM_Extra_Cost__c row : [SELECT STEM__c, Supplier__c, Offer_Line_Item__c, Buy_FX_Side__c, Sell_FX_Side__c
            FROM STEM_Extra_Cost__c WHERE STEM__c IN :stems AND Cancelled__c = false]) {
            targets.addRow(row.STEM__c, row.Supplier__c, row.Offer_Line_Item__c, row.Buy_FX_Side__c, row.Sell_FX_Side__c);
        }
        return targets;
    }

    public static List<Trade_Currency_Side__c> buySidesForScopes(Set<String> scopeIds, Set<Id> partyIds) {
        if (scopeIds == null || scopeIds.isEmpty() || partyIds == null || partyIds.isEmpty()) return new List<Trade_Currency_Side__c>();
        return sides('SELECT '+SIDE_FIELDS+' FROM Trade_Currency_Side__c WHERE Scope_Id__c IN :scopeIds '+
            'AND Scope_Type__c = :scopeType AND Direction__c = :direction AND Party__c IN :partyIds',
            new Map<String,Object>{'scopeIds'=>scopeIds,'scopeType'=>'STEM','direction'=>'Buy','partyIds'=>partyIds}, false);
    }

    public static Set<String> nativeScopes(Set<String> scopeIds) {
        Set<String> found=new Set<String>();
        if(scopeIds==null || scopeIds.isEmpty()) return found;
        for (Trade_Currency_Side__c side : [SELECT Scope_Id__c FROM Trade_Currency_Side__c
            WHERE Scope_Id__c IN :scopeIds AND (Currency__c = 'HKD' OR FX_Native_Currency__c != null OR FX_Valuation_Date__c != null)]) {
            found.add(side.Scope_Id__c);
        }
        return found;
    }

    public static void saveSide(Trade_Currency_Side__c side) {
        if (side == null) return;
        requireManagedWrite();
        Database.upsert(new List<Trade_Currency_Side__c>{side},Trade_Currency_Side__c.Fields.External_Key__c,true,AccessLevel.SYSTEM_MODE);
    }

    public static void insertSides(List<Trade_Currency_Side__c> sides) {
        if (sides == null || sides.isEmpty()) return;
        requireManagedWrite();
        Database.insert(sides,true,AccessLevel.SYSTEM_MODE);
    }

    public static void updateSide(Trade_Currency_Side__c side) {
        if (side == null) return;
        requireManagedWrite();
        Database.update(side,true,AccessLevel.SYSTEM_MODE);
    }

    private static List<Trade_Currency_Side__c> sides(String query, Map<String,Object> binds, Boolean allowManagedV2Check) {
        List<Trade_Currency_Side__c> result = readSides(query, binds);
        for (Trade_Currency_Side__c side : result) {
            if ((side.FX_Native_Currency__c != null || side.FX_Valuation_Date__c != null)
                && (!allowManagedV2Check || !FcosTradeCurrencyService.isManagedV2SideCheck(side.Id))) {
                throw new FcosTradeCurrencyService.TradeFxException('This trading side requires the v2 valuation workflow.');
            }
        }
        return result;
    }

    private static List<Trade_Currency_Side__c> readSides(String query, Map<String,Object> binds) {
        List<Trade_Currency_Side__c> result = new List<Trade_Currency_Side__c>();
        for (SObject row : Database.queryWithBinds(query,binds,AccessLevel.SYSTEM_MODE)) result.add((Trade_Currency_Side__c)row);
        return result;
    }

    private static void requireManagedWrite() {
        if (!FcosTradeCurrencyService.isManagedWrite()) {
            throw new FcosTradeCurrencyService.TradeFxException('Canonical trading currency sides require a managed reviewed write.');
        }
    }
}
