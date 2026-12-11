/** Private, actor-scoped working values for a new V2 invoice. No invoice is created here. */
public with sharing class FcosTradeInvoiceDraftController {
    public class DraftException extends Exception {}
    public class Draft {
        @AuraEnabled public String payload { get; set; }
        @AuraEnabled public Integer revision { get; set; }
        private Draft(String payload, Integer revision) { this.payload = payload; this.revision = revision; }
    }

    public static Draft loadDraft(Id stemId, String direction, Id supplierId, List<Id> lineIds) {
        String key = admit(stemId, direction, supplierId, lineIds);
        if (hasIssuedLines(stemId, direction, supplierId, lineIds, false)) return null;
        return new PrivateStore().load(key);
    }

    public static Draft saveDraft(Id stemId, String direction, Id supplierId, List<Id> lineIds,
        String payload, Integer expectedRevision) {
        String key = admit(stemId, direction, supplierId, lineIds);
        String canonicalPayload = validatePayload(direction, payload);
        if (expectedRevision != null && expectedRevision < 1) throw new DraftException('Invalid draft revision.');
        if (hasIssuedLines(stemId, direction, supplierId, lineIds, true)) {
            throw new DraftException('The selected invoice lines are no longer available for a draft.');
        }
        // Recheck V2 eligibility after acquiring the source row locks.
        if (admit(stemId, direction, supplierId, lineIds) != key) throw new DraftException('The selected invoice scope changed.');
        return new PrivateStore().save(key, canonicalPayload, expectedRevision);
    }

    private static String admit(Id stemId, String direction, Id supplierId, List<Id> lineIds) {
        if (!FcosTradeCurrencyService.v2EntryAllowed()) throw new DraftException('Trading FX Entry access is required.');
        Boolean eligible = direction == 'Buy'
            ? FcosTradeDocumentValuationV2.supplierUsesInvoiceDateRates(stemId, supplierId, lineIds)
            : FcosTradeDocumentValuationV2.buyerUsesInvoiceDateRates(stemId, lineIds);
        if ((direction != 'Buy' && direction != 'Sell') || (direction == 'Sell' && supplierId != null) || !eligible) {
            throw new DraftException('Choose an eligible invoice-date valuation side.');
        }
        List<String> ids = new List<String>();
        for (Id item : lineIds) ids.add(String.valueOf(item));
        ids.sort();
        String scope = JSON.serialize(new List<Object>{UserInfo.getUserId(), stemId, direction, supplierId, ids});
        return EncodingUtil.convertToHex(Crypto.generateDigest('SHA-256', Blob.valueOf(scope)));
    }

    // IDs and visibility have already been validated by the V2 service. Rebind to the same side,
    // and lock the source on save so issuance cannot race this check and draft write.
    private static Boolean hasIssuedLines(Id stemId, String direction, Id supplierId, List<Id> lineIds, Boolean lockRows) {
        for (Boolean fuel : new List<Boolean>{true, false}) {
            Set<Id> ids = new Set<Id>();
            for (Id item : lineIds) if (item.getSObjectType() == (fuel ? STEM_Line_Item__c.SObjectType : STEM_Extra_Cost__c.SObjectType)) ids.add(item);
            if (ids.isEmpty()) continue;
            Boolean buy = direction == 'Buy';
            String invoiceField = buy ? 'Supplier_Invoice__c' : 'Buyer_Invoice__c';
            String lineageField = buy ? 'Reissue_Of_Supplier_Invoice__c' : 'Reissue_Of_Buyer_Invoice__c';
            String objectName = fuel ? 'STEM_Line_Item__c' : 'STEM_Extra_Cost__c';
            List<SObject> rows = Database.query('SELECT Id, ' + invoiceField + ', ' + lineageField + ' FROM ' + objectName +
                ' WHERE Id IN :ids AND STEM__c = :stemId AND Cancelled__c = false' +
                (buy ? (fuel ? ' AND Original_Supplier__c = :supplierId' : ' AND Supplier__c = :supplierId') : '') +
                (lockRows ? ' FOR UPDATE' : ''), AccessLevel.SYSTEM_MODE);
            if (rows.size() != ids.size()) throw new DraftException('The selected invoice lines are no longer available.');
            for (SObject row : rows) if (row.get(invoiceField) != null || row.get(lineageField) != null) return true;
        }
        return false;
    }

    private static String validatePayload(String direction, String payload) {
        if (String.isBlank(payload) || payload.length() > 8192) throw new DraftException('Invalid draft values.');
        Map<String,Object> values;
        try { values = (Map<String,Object>)JSON.deserializeUntyped(payload); }
        catch (Exception e) { throw new DraftException('Invalid draft values.'); }
        if (values == null) throw new DraftException('Invalid draft values.');
        Set<String> allowed = direction == 'Sell'
            ? new Set<String>{'invoiceDate','deliveryDate','invoiceDueDate'}
            : new Set<String>{'invoiceDate','deliveryDate','reference','bankDetails','fcbsReference'};
        if (values.size() != allowed.size() || !allowed.containsAll(values.keySet())) throw new DraftException('Invalid draft fields.');
        if (values.get('invoiceDate') == null || (direction == 'Sell' && values.get('invoiceDueDate') == null))
            throw new DraftException('Invoice date and required due date must be supplied.');
        for (String key : allowed) {
            Object value = values.get(key);
            if (value != null && !(value instanceof String)) throw new DraftException('Invalid draft field value.');
            if (value != null && (key == 'invoiceDate' || key == 'invoiceDueDate' || key == 'deliveryDate')) {
                String dateText = (String)value;
                try {
                    if (!Pattern.matches('\\d{4}-\\d{2}-\\d{2}', dateText))
                        throw new DraftException('Invalid draft date.');
                    Date.newInstance(Integer.valueOf(dateText.substring(0,4)), Integer.valueOf(dateText.substring(5,7)),
                        Integer.valueOf(dateText.substring(8,10)));
                } catch (Exception e) { throw new DraftException('Invalid draft date.'); }
            }
        }
        String normalized = JSON.serialize(values);
        if (normalized.length() > 8192) throw new DraftException('Draft values are too large.');
        return normalized;
    }

    // The unique digest includes the current actor; there are deliberately no object CRUD grants.
    private without sharing class PrivateStore {
        Draft load(String key) {
            List<Fcos_Trade_Invoice_Draft__c> rows = [SELECT Payload__c, Revision__c FROM Fcos_Trade_Invoice_Draft__c WHERE Scope_Key__c = :key WITH SYSTEM_MODE LIMIT 1];
            return rows.isEmpty() ? null : new Draft(rows[0].Payload__c, rows[0].Revision__c.intValue());
        }
        Draft save(String key, String payload, Integer expectedRevision) {
            List<Fcos_Trade_Invoice_Draft__c> rows = [SELECT Id, Payload__c, Revision__c FROM Fcos_Trade_Invoice_Draft__c WHERE Scope_Key__c = :key WITH SYSTEM_MODE LIMIT 1 FOR UPDATE];
            if (rows.isEmpty()) {
                if (expectedRevision != null) throw new DraftException('Draft changed. Reload before saving.');
                Fcos_Trade_Invoice_Draft__c row = new Fcos_Trade_Invoice_Draft__c(Scope_Key__c=key, Payload__c=payload, Revision__c=1);
                try { insert as system row; } catch (DmlException e) {
                    if (e.getDmlStatusCode(0) == String.valueOf(StatusCode.DUPLICATE_VALUE)) throw new DraftException('Draft changed. Reload before saving.');
                    throw e;
                }
                return new Draft(payload, 1);
            }
            Fcos_Trade_Invoice_Draft__c row = rows[0];
            if (expectedRevision == null || row.Revision__c.intValue() != expectedRevision) throw new DraftException('Draft changed. Reload before saving.');
            row.Revision__c += 1; row.Payload__c = payload; update as system row;
            return new Draft(payload, row.Revision__c.intValue());
        }
    }
}
