trigger FCOSNominationReceiptGuard on FCOS_Nomination_Filing__c (before insert, before update, before delete) {
    if (!Trigger.isInsert || !FCOSNominationFilingRest.permitsReceiptInsert()) {
        List<FCOS_Nomination_Filing__c> receipts = Trigger.isDelete ? Trigger.old : Trigger.new;
        for (FCOS_Nomination_Filing__c receipt : receipts) {
            receipt.addError('BRIDGE_RECEIPT_IMMUTABLE: only the authenticated filing bridge may create receipts; updates and deletes are denied.');
        }
    }
}