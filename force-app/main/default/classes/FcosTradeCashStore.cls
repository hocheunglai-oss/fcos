/** Private cash ledger access always rechecks the sharing-visible business STEM. */
public without sharing class FcosTradeCashStore {
    private static final String EVENT_FIELDS='Id,Name,STEM__c,Party__c,Direction__c,Currency__c,Kind__c,Cash_HKD_Amount__c,Cash_USD_Amount__c,FX_Rate__c,FX_Revision__c,FX_Effective_At__c,Payment_Date__c,Bank__c,Bank_Currency__c,Bank_Native_Amount__c,Bank_Evidence__c,Reference__c,Trade_FX_Side__c,Buyer_Proforma__c,Supplier_Proforma__c,Original_Cash_Event__c,Original_Carrying_USD__c,Original_Bank_Allocation__c,Settlement_FX_USD__c,Operation_Id__c,Request_Fingerprint__c';
    private static final String V2_EVENT_FIELDS=EVENT_FIELDS+',FX_Valuation_Basis__c,FX_Native_Currency__c,Cash_Native_Amount__c';
    private static final String ALLOCATION_FIELDS='Id,Name,Cash_Event__c,Buyer_Invoice__c,Supplier_Invoice__c,Payment__c,Currency__c,Kind__c,Reverses_Allocation__c,Allocation_Date__c,Allocated_HKD__c,Allocated_Cash_USD__c,Invoice_Carrying_USD__c,Bank_Native_Allocation__c,Settlement_FX_USD__c,Operation_Id__c,Request_Fingerprint__c,FX_Valuation_Basis__c';
    @TestVisible private static void requireLegacyAllocations(List<Trade_Cash_Allocation__c> rows) {
        for (Trade_Cash_Allocation__c row : rows) {
            if (row.FX_Valuation_Basis__c != null) {
                throw new AuraHandledException('The cash allocation history requires a compatible valuation workflow.');
            }
        }
    }
    public static Trade_Cash_Event__c event(Id eventId,Boolean lockRow) {
        List<Trade_Cash_Event__c> rows=Database.query('SELECT '+EVENT_FIELDS+' FROM Trade_Cash_Event__c WHERE Id=:eventId AND FX_Valuation_Basis__c=null'+(lockRow?' FOR UPDATE':''));
        if(rows.isEmpty()) throw new AuraHandledException('The cash record is unavailable.');
        FcosTradeCashService.assertStemAccess(rows[0].STEM__c);return rows[0];
    }
    public static List<Trade_Cash_Event__c> events(Id stemId) {
        FcosTradeCashService.assertStemAccess(stemId);
        return Database.query('SELECT '+EVENT_FIELDS+' FROM Trade_Cash_Event__c WHERE STEM__c=:stemId AND FX_Valuation_Basis__c=null ORDER BY CreatedDate,Id');
    }
    public static List<Trade_Cash_Allocation__c> allocations(Id eventId) {
        event(eventId,false);
        List<Trade_Cash_Allocation__c> rows = Database.query('SELECT '+ALLOCATION_FIELDS+' FROM Trade_Cash_Allocation__c WHERE Cash_Event__c=:eventId ORDER BY CreatedDate,Id');
        requireLegacyAllocations(rows); return rows;
    }
    public static Trade_Cash_Allocation__c allocation(Id allocationId) {
        List<Trade_Cash_Allocation__c> rows=Database.query('SELECT '+ALLOCATION_FIELDS+' FROM Trade_Cash_Allocation__c WHERE Id=:allocationId');
        if(rows.isEmpty()) throw new AuraHandledException('The allocation is unavailable.');
        event(rows[0].Cash_Event__c,false); requireLegacyAllocations(rows); return rows[0];
    }
    public static SObject operation(String objectName,String operationId,String fingerprint) {
        if(objectName!='Trade_Cash_Event__c' && objectName!='Trade_Cash_Allocation__c') throw new AuraHandledException('Unsupported cash evidence.');
        List<SObject> rows=Database.query('SELECT Id,Request_Fingerprint__c,'+(objectName=='Trade_Cash_Event__c'?'STEM__c':'Cash_Event__c,FX_Valuation_Basis__c')+' FROM '+objectName+' WHERE Operation_Id__c=:operationId'+(objectName=='Trade_Cash_Event__c'?' AND FX_Valuation_Basis__c=null':'')+' LIMIT 1');
        if(rows.isEmpty()) return null;
        if(objectName=='Trade_Cash_Event__c') FcosTradeCashService.assertStemAccess((Id)rows[0].get('STEM__c'));
        else { event((Id)rows[0].get('Cash_Event__c'),false); requireLegacyAllocations(new List<Trade_Cash_Allocation__c>{(Trade_Cash_Allocation__c)rows[0]}); }
        if(rows[0].get('Request_Fingerprint__c')!=fingerprint) throw new AuraHandledException('This operation ID was already used for different cash details.');
        return rows[0];
    }

    // The two native triggers consume the reviewed service's one-use fingerprint before any insert.
    // Private evidence lookup access does not grant the settlement actor access to a pricing user's side.
    public static void insertV2Event(Trade_Cash_Event__c event) {
        FcosTradeCashService.assertV2StemReadAccess(event.STEM__c);
        Database.insert(event, true, AccessLevel.SYSTEM_MODE);
    }

    public static void insertV2Completion(Id stemId, Trade_Cash_Valuation__c entry) {
        v2Event(stemId, entry.Cash_Event__c, false);
        Database.insert(entry, true, AccessLevel.SYSTEM_MODE);
    }

    public static Trade_Cash_Event__c v2Event(Id stemId, Id eventId, Boolean lockRow) {
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        String basis = FcosTradeValuation.CASH_BASIS;
        List<Trade_Cash_Event__c> rows = Database.query('SELECT '+V2_EVENT_FIELDS+
            ' FROM Trade_Cash_Event__c WHERE Id=:eventId AND STEM__c=:stemId AND FX_Valuation_Basis__c=:basis'+
            (lockRow ? ' FOR UPDATE' : ''));
        if (rows.size() != 1) throw new AuraHandledException('The v2 cash original is unavailable in this STEM.');
        return rows[0];
    }

    public static List<Trade_Cash_Event__c> v2ReportEvents(Id stemId) {
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        String basis = FcosTradeValuation.CASH_BASIS;
        return Database.query('SELECT '+V2_EVENT_FIELDS+' FROM Trade_Cash_Event__c WHERE STEM__c=:stemId AND FX_Valuation_Basis__c=:basis ORDER BY CreatedDate,Id LIMIT 201');
    }

    public static Map<Id,Trade_Cash_Valuation__c> v2ReportCompletions(Id stemId, Set<Id> eventIds) {
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        Map<Id,Trade_Cash_Valuation__c> result = new Map<Id,Trade_Cash_Valuation__c>();
        if (eventIds.isEmpty()) return result;
        for (Trade_Cash_Valuation__c row : [SELECT Id,Cash_Event__c,Event_Key__c,Original_Fingerprint__c,Completion_Fingerprint__c,
            Cash_USD_Amount__c,Rate_Id__c,Rate__c,Effective_From__c,Effective_To__c
            FROM Trade_Cash_Valuation__c WHERE Cash_Event__c IN :eventIds AND Cash_Event__r.STEM__c=:stemId]) {
            if (result.containsKey(row.Cash_Event__c)) throw new AuraHandledException('Duplicate cash valuation evidence.');
            result.put(row.Cash_Event__c,row);
        }
        return result;
    }

    public static Trade_Cash_Event__c v2Operation(Id stemId, String operationId, String fingerprint) {
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        String basis = FcosTradeValuation.CASH_BASIS;
        List<Trade_Cash_Event__c> rows = [
            SELECT Id, STEM__c, Request_Fingerprint__c, FX_Valuation_Basis__c FROM Trade_Cash_Event__c
            WHERE Operation_Id__c=:operationId LIMIT 1
        ];
        if (rows.isEmpty()) return null;
        if (rows[0].STEM__c != stemId || !basis.equals(rows[0].FX_Valuation_Basis__c)
            || !fingerprint.equals(rows[0].Request_Fingerprint__c)) {
            throw new AuraHandledException('This operation ID was already used for different cash details.');
        }
        return rows[0];
    }

    public static Trade_Cash_Valuation__c completion(Id stemId, Id eventId) {
        FcosTradeCashService.assertV2StemReadAccess(stemId);
        String eventKey = String.valueOf(eventId);
        List<Trade_Cash_Valuation__c> rows = [
            SELECT Id, Cash_Event__c, Original_Fingerprint__c, Completion_Fingerprint__c, Cash_USD_Amount__c,
                Rate_Id__c, Rate__c, Effective_From__c, Effective_To__c
            FROM Trade_Cash_Valuation__c WHERE Event_Key__c=:eventKey AND Cash_Event__r.STEM__c=:stemId LIMIT 1
        ];
        return rows.isEmpty() ? null : rows[0];
    }

}
